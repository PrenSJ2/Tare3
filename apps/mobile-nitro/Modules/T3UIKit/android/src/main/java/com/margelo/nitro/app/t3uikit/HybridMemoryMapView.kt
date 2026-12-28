package com.margelo.nitro.app.t3uikit

import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callAndForget
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class HybridMemoryMapView
private constructor(
  private val canvasView: MemoryMapCanvasView,
  override val nativeState: ViewState,
) : HybridMemoryMapViewSpec(), NativeView, ViewOperations by nativeState {
  private var appliedSceneJson = ""

  override var sceneJson: String = ""
  override var minZoom: Double = 0.5
  override var maxZoom: Double = 12.0

  override fun afterUpdate() {
    nativeState.afterUpdate()
    canvasView.minZoom = minZoom.toFloat()
    canvasView.maxZoom = maxZoom.toFloat()
    if (sceneJson != appliedSceneJson) {
      appliedSceneJson = sceneJson
      canvasView.update(sceneJson)
    }
  }

  override fun setOnResize(listener: Callback<(width: Double, height: Double) -> Unit>?) {
    canvasView.onResize = listener
    canvasView.reportSize(force = true)
  }

  override fun setOnMove(listener: Callback<(x: Double, y: Double, k: Double) -> Unit>?) {
    canvasView.onMove = listener
  }

  override fun setOnTap(listener: Callback<(x: Double, y: Double, k: Double) -> Unit>?) {
    canvasView.onTap = listener
  }

  override fun moveTo(x: Double, y: Double, k: Double) {
    canvasView.moveTo(x.toFloat(), y.toFloat(), k.toFloat())
  }

  init {
    nativeState.bind(this)
  }

  companion object : HybridMemoryMapViewSpec.Companion {
    override fun constructor(): HybridMemoryMapView {
      val view = MemoryMapCanvasView(AndroidHost.context)
      return HybridMemoryMapView(view, ViewState(view))
    }
  }
}

private sealed interface MapShape

private class MapCircle(
  val x: Float,
  val y: Float,
  val r: Float,
  val fill: Int?,
  val stroke: Int?,
  val width: Float,
  val dash: DashPathEffect?,
) : MapShape

private class MapLine(
  val x: Float,
  val y: Float,
  val x2: Float,
  val y2: Float,
  val stroke: Int,
  val width: Float,
  val dash: DashPathEffect?,
) : MapShape

private class MapRect(
  val frame: RectF,
  val radius: Float,
  val fill: Int?,
  val stroke: Int?,
  val width: Float,
) : MapShape

private class MapText(
  val x: Float,
  val y: Float,
  val text: String,
  /** The drawing's units to the size the text is measured and drawn at. */
  val scale: Float,
  val medium: Boolean,
  val color: Int,
  val anchor: Int,
  val centered: Boolean,
  val clip: Float?,
  val measured: Float,
) : MapShape

private class MemoryMapCanvasView(context: Context) : View(context) {
  private val density = resources.displayMetrics.density
  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val textPaint =
    Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply { textSize = TEXT_SIZE }
  private val regular = Typeface.DEFAULT
  private val medium =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      Typeface.create(Typeface.DEFAULT, 500, false)
    } else {
      Typeface.DEFAULT_BOLD
    }
  private val oval = RectF()
  private val seen = Rect()

  var minZoom = 0.5f
  var maxZoom = 12f
  var onResize: Callback<(width: Double, height: Double) -> Unit>? = null
  var onMove: Callback<(x: Double, y: Double, k: Double) -> Unit>? = null
  var onTap: Callback<(x: Double, y: Double, k: Double) -> Unit>? = null

  private var sceneWidth = 0f
  private var sceneHeight = 0f
  private var shapes: List<MapShape> = emptyList()
  // In dp from the view's middle, as JavaScript counts them.
  private var movedX = 0f
  private var movedY = 0f
  private var zoom = 1f
  private var reportedZoom = 1f
  private var reportedWidth = 0
  private var reportedHeight = 0

  private val scaleDetector =
    ScaleGestureDetector(
      context,
      object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(detector: ScaleGestureDetector): Boolean {
          val focusX = (detector.focusX - width / 2f) / density
          val focusY = (detector.focusY - height / 2f) / density
          val next = min(maxZoom, max(minZoom, zoom * detector.scaleFactor))
          // Keep what is under the fingers under them.
          movedX = focusX - (focusX - movedX) / zoom * next
          movedY = focusY - (focusY - movedY) / zoom * next
          zoom = next
          invalidate()
          if (abs(ln(zoom / reportedZoom)) >= REDRAW_STEP) reportMove()
          return true
        }
      },
    )

  private val gestureDetector =
    GestureDetector(
      context,
      object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(event: MotionEvent): Boolean = true

        override fun onScroll(
          first: MotionEvent?,
          current: MotionEvent,
          distanceX: Float,
          distanceY: Float,
        ): Boolean {
          movedX -= distanceX / density
          movedY -= distanceY / density
          invalidate()
          return true
        }

        override fun onSingleTapUp(event: MotionEvent): Boolean {
          onTap?.callAndForget(
            (((event.x - width / 2f) / density - movedX) / zoom).toDouble(),
            (((event.y - height / 2f) / density - movedY) / zoom).toDouble(),
            zoom.toDouble(),
          )
          return true
        }
      },
    )

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
  }

  fun reportSize(force: Boolean) {
    val dpWidth = (width / density).roundToInt()
    val dpHeight = (height / density).roundToInt()
    if (dpWidth <= 0 || dpHeight <= 0) return
    if (!force && dpWidth == reportedWidth && dpHeight == reportedHeight) return
    reportedWidth = dpWidth
    reportedHeight = dpHeight
    onResize?.callAndForget(dpWidth.toDouble(), dpHeight.toDouble())
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    reportSize(force = false)
  }

  fun moveTo(x: Float, y: Float, k: Float) {
    movedX = x
    movedY = y
    zoom = k
    reportedZoom = k
    invalidate()
  }

  private fun reportMove() {
    reportedZoom = zoom
    onMove?.callAndForget(movedX.toDouble(), movedY.toDouble(), zoom.toDouble())
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    // The map takes every drag, so a screen that scrolls or swipes back does not steal it.
    parent?.requestDisallowInterceptTouchEvent(true)
    scaleDetector.onTouchEvent(event)
    gestureDetector.onTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        parent?.requestDisallowInterceptTouchEvent(false)
        reportMove()
      }
    }
    return true
  }

  fun update(sceneJson: String) {
    val parsed = ArrayList<MapShape>()
    var nextWidth = 0f
    var nextHeight = 0f
    runCatching {
      val scene = JSONObject(sceneJson)
      nextWidth = scene.optDouble("w", 0.0).toFloat()
      nextHeight = scene.optDouble("h", 0.0).toFloat()
      val items = scene.optJSONArray("items") ?: return@runCatching
      for (index in 0 until items.length()) {
        val item = items.getJSONObject(index)
        val x = item.optDouble("x", 0.0).toFloat()
        val y = item.optDouble("y", 0.0).toFloat()
        val width = item.optDouble("w", 0.0).toFloat()
        val dash =
          item.optJSONArray("d")?.let { lengths ->
            if (lengths.length() < 2) {
              null
            } else {
              DashPathEffect(FloatArray(lengths.length()) { lengths.getDouble(it).toFloat() }, 0f)
            }
          }
        when (item.optString("t")) {
          "c" ->
            parsed.add(
              MapCircle(
                x,
                y,
                item.optDouble("r", 0.0).toFloat(),
                color(item, "f"),
                color(item, "s"),
                width,
                dash,
              ),
            )
          "l" -> {
            val stroke = color(item, "s") ?: continue
            parsed.add(
              MapLine(
                x,
                y,
                item.optDouble("x2", 0.0).toFloat(),
                item.optDouble("y2", 0.0).toFloat(),
                stroke,
                width,
                dash,
              ),
            )
          }
          "r" ->
            parsed.add(
              MapRect(
                RectF(
                  x,
                  y,
                  x + item.optDouble("w2", 0.0).toFloat(),
                  y + item.optDouble("h2", 0.0).toFloat(),
                ),
                item.optDouble("q", 0.0).toFloat(),
                color(item, "f"),
                color(item, "s"),
                width,
              ),
            )
          "t" -> {
            val fill = color(item, "f") ?: continue
            val text = item.optString("v")
            val isMedium = item.optDouble("b", 0.0) > 0
            textPaint.typeface = if (isMedium) medium else regular
            parsed.add(
              MapText(
                x,
                y,
                text,
                item.optDouble("z", 0.0).toFloat() / TEXT_SIZE,
                isMedium,
                fill,
                item.optInt("a", 0),
                item.optDouble("m", 0.0) > 0,
                if (item.has("c")) item.optDouble("c", 0.0).toFloat() else null,
                textPaint.measureText(text),
              ),
            )
          }
        }
      }
    }
    sceneWidth = nextWidth
    sceneHeight = nextHeight
    shapes = parsed
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (sceneWidth <= 0f || sceneHeight <= 0f || width <= 0 || height <= 0) return
    // The drawing's own units to a pixel: the whole drawing fits the view at zoom 1.
    val fit = max(sceneWidth / width, sceneHeight / height)
    val scale = zoom / fit
    canvas.save()
    canvas.translate(width / 2f + movedX * density, height / 2f + movedY * density)
    canvas.scale(scale, scale)
    canvas.translate(-sceneWidth / 2f, -sceneHeight / 2f)
    // What is on screen, in the drawing's units; nothing outside it is drawn.
    canvas.getClipBounds(seen)

    for (shape in shapes) {
      when (shape) {
        is MapCircle -> {
          val reach = shape.r + shape.width
          if (unseen(shape.x - reach, shape.y - reach, shape.x + reach, shape.y + reach)) continue
          oval.set(shape.x - shape.r, shape.y - shape.r, shape.x + shape.r, shape.y + shape.r)
          shape.fill?.let {
            fillPaint.color = it
            canvas.drawOval(oval, fillPaint)
          }
          val stroke = shape.stroke
          if (stroke != null && shape.width > 0f) {
            strokePaint.color = stroke
            strokePaint.strokeWidth = shape.width
            strokePaint.pathEffect = shape.dash
            canvas.drawOval(oval, strokePaint)
          }
        }
        is MapLine -> {
          strokePaint.color = shape.stroke
          strokePaint.strokeWidth = shape.width
          strokePaint.pathEffect = shape.dash
          canvas.drawLine(shape.x, shape.y, shape.x2, shape.y2, strokePaint)
        }
        is MapRect -> {
          shape.fill?.let {
            fillPaint.color = it
            canvas.drawRoundRect(shape.frame, shape.radius, shape.radius, fillPaint)
          }
          val stroke = shape.stroke
          if (stroke != null && shape.width > 0f) {
            strokePaint.color = stroke
            strokePaint.strokeWidth = shape.width
            strokePaint.pathEffect = null
            canvas.drawRoundRect(shape.frame, shape.radius, shape.radius, strokePaint)
          }
        }
        is MapText -> {
          textPaint.typeface = if (shape.medium) medium else regular
          textPaint.color = shape.color
          val metrics = textPaint.fontMetrics
          val textWidth = shape.measured * shape.scale
          val left =
            when (shape.anchor) {
              1 -> shape.x - textWidth / 2f
              2 -> shape.x - textWidth
              else -> shape.x
            }
          // `ascent` is negative: the distance up from the baseline.
          val baseline =
            if (shape.centered) {
              shape.y - (metrics.ascent + metrics.descent) / 2f * shape.scale
            } else {
              shape.y
            }
          val top = baseline + metrics.ascent * shape.scale
          val bottom = baseline + metrics.descent * shape.scale
          if (unseen(left, top, left + textWidth, bottom)) continue
          canvas.save()
          shape.clip?.let { canvas.clipRect(shape.x, top, shape.x + it, bottom) }
          canvas.translate(left, baseline)
          canvas.scale(shape.scale, shape.scale)
          canvas.drawText(shape.text, 0f, 0f, textPaint)
          canvas.restore()
        }
      }
    }
    canvas.restore()
  }

  private fun unseen(left: Float, top: Float, right: Float, bottom: Float) =
    right < seen.left || left > seen.right || bottom < seen.top || top > seen.bottom

  /** A 0xRRGGBBAA number as Android's ARGB; null when the shape has none. */
  private fun color(item: JSONObject, key: String): Int? {
    if (!item.has(key)) return null
    val rgba = item.optLong(key, 0L)
    return (((rgba and 0xFF) shl 24) or ((rgba shr 8) and 0xFFFFFF)).toInt()
  }

  private companion object {
    /** Text is measured once at this size and scaled when drawn. */
    const val TEXT_SIZE = 16f

    /** The zoom a pinch covers before JavaScript is asked to draw again. */
    val REDRAW_STEP = ln(1.15f)
  }
}
