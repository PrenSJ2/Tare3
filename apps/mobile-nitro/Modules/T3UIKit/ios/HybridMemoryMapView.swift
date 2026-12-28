internal import CoreGraphics
internal import CoreText
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridMemoryMapView: HybridMemoryMapViewSpec {
  typealias AllowedChildrenType = Never

  let view = MemoryMapCanvasView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var sceneJson: String = ""
  var minZoom: Double = 0.5
  var maxZoom: Double = 12

  private var appliedSceneJson = ""

  func afterUpdate() throws {
    view.minZoom = CGFloat(minZoom)
    view.maxZoom = CGFloat(maxZoom)
    if sceneJson != appliedSceneJson {
      appliedSceneJson = sceneJson
      view.update(sceneJson: sceneJson)
    }
  }

  func setOnResize(listener: (any Callback<(Double, Double), Void>)?) throws {
    view.onResize = listener
    view.reportSize(force: true)
  }

  func setOnMove(listener: (any Callback<(Double, Double, Double), Void>)?) throws {
    view.onMove = listener
  }

  func setOnTap(listener: (any Callback<(Double, Double, Double), Void>)?) throws {
    view.onTap = listener
  }

  func moveTo(x: Double, y: Double, k: Double) throws {
    view.moveTo(x: CGFloat(x), y: CGFloat(y), k: CGFloat(k))
  }
}

private enum MapShape {
  case circle(
    center: CGPoint, radius: CGFloat, fill: CGColor?, stroke: CGColor?, width: CGFloat,
    dash: [CGFloat])
  case line(from: CGPoint, to: CGPoint, stroke: CGColor, width: CGFloat, dash: [CGFloat])
  case rect(
    frame: CGRect, radius: CGFloat, fill: CGColor?, stroke: CGColor?, width: CGFloat)
  case text(
    at: CGPoint, line: CTLine, lineWidth: CGFloat, ascent: CGFloat, descent: CGFloat,
    scale: CGFloat, anchor: Int, centered: Bool, clip: CGFloat?)
}

final class MemoryMapCanvasView: UIView, UIGestureRecognizerDelegate {
  /// Text is laid out once at this size and scaled when drawn, so a name a fraction of a point
  /// tall in the drawing's units keeps its glyph metrics.
  private static let textSize: CGFloat = 16
  /// The zoom a pinch covers before JavaScript is asked to draw again.
  private static let redrawStep = log(1.15)

  var minZoom: CGFloat = 0.5
  var maxZoom: CGFloat = 12
  var onResize: (any Callback<(Double, Double), Void>)?
  var onMove: (any Callback<(Double, Double, Double), Void>)?
  var onTap: (any Callback<(Double, Double, Double), Void>)?

  private var sceneSize = CGSize.zero
  private var shapes: [MapShape] = []
  private var moved = CGPoint.zero
  private var zoom: CGFloat = 1
  private var reportedZoom: CGFloat = 1
  private var reportedSize = CGSize.zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isOpaque = false
    contentMode = .redraw
    clipsToBounds = true
    isAccessibilityElement = false
    accessibilityElementsHidden = true

    let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
    let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
    pan.maximumNumberOfTouches = 2
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
    for recognizer in [pinch, pan, tap] {
      recognizer.delegate = self
      addGestureRecognizer(recognizer)
    }
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool {
    other.view === self
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    reportSize(force: false)
  }

  func reportSize(force: Bool) {
    let size = CGSize(width: bounds.width.rounded(), height: bounds.height.rounded())
    guard size.width > 0, size.height > 0, force || size != reportedSize else { return }
    reportedSize = size
    onResize?.callAndForget(Double(size.width), Double(size.height))
  }

  func moveTo(x: CGFloat, y: CGFloat, k: CGFloat) {
    moved = CGPoint(x: x, y: y)
    zoom = k
    reportedZoom = k
    setNeedsDisplay()
  }

  private var middle: CGPoint { CGPoint(x: bounds.midX, y: bounds.midY) }

  private func reportMove() {
    reportedZoom = zoom
    onMove?.callAndForget(Double(moved.x), Double(moved.y), Double(zoom))
  }

  @objc private func pinched(_ recognizer: UIPinchGestureRecognizer) {
    switch recognizer.state {
    case .changed:
      let place = recognizer.location(in: self)
      let focus = CGPoint(x: place.x - middle.x, y: place.y - middle.y)
      let next = min(maxZoom, max(minZoom, zoom * recognizer.scale))
      recognizer.scale = 1
      // Keep what is under the fingers under them.
      moved = CGPoint(
        x: focus.x - (focus.x - moved.x) / zoom * next,
        y: focus.y - (focus.y - moved.y) / zoom * next)
      zoom = next
      setNeedsDisplay()
      if abs(log(zoom / reportedZoom)) >= Self.redrawStep { reportMove() }
    case .ended, .cancelled, .failed:
      reportMove()
    default:
      break
    }
  }

  @objc private func panned(_ recognizer: UIPanGestureRecognizer) {
    switch recognizer.state {
    case .changed:
      let by = recognizer.translation(in: self)
      recognizer.setTranslation(.zero, in: self)
      moved = CGPoint(x: moved.x + by.x, y: moved.y + by.y)
      setNeedsDisplay()
    case .ended, .cancelled, .failed:
      reportMove()
    default:
      break
    }
  }

  @objc private func tapped(_ recognizer: UITapGestureRecognizer) {
    guard recognizer.state == .ended else { return }
    let place = recognizer.location(in: self)
    onTap?.callAndForget(
      Double((place.x - middle.x - moved.x) / zoom),
      Double((place.y - middle.y - moved.y) / zoom),
      Double(zoom))
  }

  func update(sceneJson: String) {
    shapes = []
    sceneSize = .zero
    defer { setNeedsDisplay() }
    guard let data = sceneJson.data(using: .utf8),
      let scene = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      let items = scene["items"] as? [[String: Any]]
    else { return }
    sceneSize = CGSize(width: Self.number(scene["w"]), height: Self.number(scene["h"]))
    shapes.reserveCapacity(items.count)
    for item in items {
      let at = CGPoint(x: Self.number(item["x"]), y: Self.number(item["y"]))
      let width = Self.number(item["w"])
      let dash = (item["d"] as? [NSNumber])?.map { CGFloat(truncating: $0) } ?? []
      switch item["t"] as? String {
      case "c":
        shapes.append(
          .circle(
            center: at, radius: Self.number(item["r"]), fill: Self.color(item["f"]),
            stroke: Self.color(item["s"]), width: width, dash: dash))
      case "l":
        guard let stroke = Self.color(item["s"]) else { continue }
        shapes.append(
          .line(
            from: at, to: CGPoint(x: Self.number(item["x2"]), y: Self.number(item["y2"])),
            stroke: stroke, width: width, dash: dash))
      case "r":
        shapes.append(
          .rect(
            frame: CGRect(
              x: at.x, y: at.y, width: Self.number(item["w2"]), height: Self.number(item["h2"])),
            radius: Self.number(item["q"]), fill: Self.color(item["f"]),
            stroke: Self.color(item["s"]), width: width))
      case "t":
        guard let text = item["v"] as? String, let color = Self.color(item["f"]) else { continue }
        let font = UIFont.systemFont(
          ofSize: Self.textSize, weight: Self.number(item["b"]) > 0 ? .medium : .regular)
        let line = CTLineCreateWithAttributedString(
          NSAttributedString(
            string: text,
            attributes: [.font: font, .foregroundColor: UIColor(cgColor: color)]))
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        let lineWidth = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, nil))
        let size = Self.number(item["z"])
        shapes.append(
          .text(
            at: at, line: line, lineWidth: lineWidth, ascent: ascent, descent: descent,
            scale: size / Self.textSize, anchor: Int(Self.number(item["a"])),
            centered: Self.number(item["m"]) > 0,
            clip: item["c"] == nil ? nil : Self.number(item["c"])))
      default:
        continue
      }
    }
  }

  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext(), sceneSize.width > 0, sceneSize.height > 0,
      bounds.width > 0, bounds.height > 0
    else { return }
    // The drawing's own units to a point: the whole drawing fits the view at zoom 1.
    let fit = max(sceneSize.width / bounds.width, sceneSize.height / bounds.height)
    let scale = zoom / fit
    context.saveGState()
    context.translateBy(x: middle.x + moved.x, y: middle.y + moved.y)
    context.scaleBy(x: scale, y: scale)
    context.translateBy(x: -sceneSize.width / 2, y: -sceneSize.height / 2)
    // What is on screen, in the drawing's units; nothing outside it is drawn.
    let seen = context.boundingBoxOfClipPath

    for shape in shapes {
      switch shape {
      case let .circle(center, radius, fill, stroke, width, dash):
        let reach = radius + width
        guard seen.intersects(
          CGRect(x: center.x - reach, y: center.y - reach, width: 2 * reach, height: 2 * reach))
        else { continue }
        let frame = CGRect(
          x: center.x - radius, y: center.y - radius, width: 2 * radius, height: 2 * radius)
        if let fill {
          context.setFillColor(fill)
          context.fillEllipse(in: frame)
        }
        if let stroke, width > 0 {
          context.setStrokeColor(stroke)
          context.setLineWidth(width)
          context.setLineDash(phase: 0, lengths: dash)
          context.strokeEllipse(in: frame)
        }
      case let .line(from, to, stroke, width, dash):
        context.setStrokeColor(stroke)
        context.setLineWidth(width)
        context.setLineDash(phase: 0, lengths: dash)
        context.move(to: from)
        context.addLine(to: to)
        context.strokePath()
      case let .rect(frame, radius, fill, stroke, width):
        guard seen.intersects(frame.insetBy(dx: -width, dy: -width)) else { continue }
        let path = UIBezierPath(roundedRect: frame, cornerRadius: radius).cgPath
        if let fill {
          context.setFillColor(fill)
          context.addPath(path)
          context.fillPath()
        }
        if let stroke, width > 0 {
          context.setStrokeColor(stroke)
          context.setLineWidth(width)
          context.setLineDash(phase: 0, lengths: [])
          context.addPath(path)
          context.strokePath()
        }
      case let .text(at, line, lineWidth, ascent, descent, scale, anchor, centered, clip):
        let width = lineWidth * scale
        let left = anchor == 1 ? at.x - width / 2 : anchor == 2 ? at.x - width : at.x
        let baseline = centered ? at.y + (ascent - descent) / 2 * scale : at.y
        guard seen.intersects(
          CGRect(
            x: left, y: baseline - ascent * scale, width: width,
            height: (ascent + descent) * scale))
        else { continue }
        context.saveGState()
        if let clip {
          context.clip(
            to: CGRect(
              x: at.x, y: baseline - ascent * scale, width: clip,
              height: (ascent + descent) * scale))
        }
        context.translateBy(x: left, y: baseline)
        // Core Text draws with y up; the view's context has y down.
        context.scaleBy(x: scale, y: -scale)
        context.textMatrix = .identity
        context.textPosition = .zero
        CTLineDraw(line, context)
        context.restoreGState()
      }
    }
    context.restoreGState()
  }

  private static func number(_ value: Any?) -> CGFloat {
    (value as? NSNumber).map { CGFloat(truncating: $0) } ?? 0
  }

  /// A 0xRRGGBBAA number as a colour; nil when the shape has none.
  private static func color(_ value: Any?) -> CGColor? {
    guard let number = value as? NSNumber else { return nil }
    let rgba = number.uint32Value
    return UIColor(
      red: CGFloat((rgba >> 24) & 0xFF) / 255,
      green: CGFloat((rgba >> 16) & 0xFF) / 255,
      blue: CGFloat((rgba >> 8) & 0xFF) / 255,
      alpha: CGFloat(rgba & 0xFF) / 255
    ).cgColor
  }
}
