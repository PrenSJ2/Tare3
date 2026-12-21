import SwiftUI
import WidgetKit

/// The Needs you count on the watch face. The watch app reloads it whenever the phone sends a
/// new snapshot, so the timeline holds one entry and never schedules its own refresh.
struct NeedsYouEntry: TimelineEntry {
  let date: Date
  let count: Int
  let first: NeedsYouItem?
}

struct NeedsYouProvider: TimelineProvider {
  func placeholder(in context: Context) -> NeedsYouEntry {
    NeedsYouEntry(date: .now, count: 2, first: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (NeedsYouEntry) -> Void) {
    completion(context.isPreview ? placeholder(in: context) : current())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<NeedsYouEntry>) -> Void) {
    completion(Timeline(entries: [current()], policy: .never))
  }

  private func current() -> NeedsYouEntry {
    let snapshot = NeedsYouStore.load()
    return NeedsYouEntry(date: .now, count: snapshot.count, first: snapshot.items.first)
  }
}

struct NeedsYouComplicationView: View {
  let entry: NeedsYouEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    switch family {
    case .accessoryInline:
      Text(entry.count == 0 ? "Nothing needs you" : "\(entry.count) need you")
    case .accessoryCorner:
      Text("\(entry.count)")
        .font(.title3.bold())
        .widgetAccentable()
        .widgetLabel("Needs you")
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        HStack(spacing: 4) {
          Text("t³").font(.headline).foregroundStyle(TareColors.teal).widgetAccentable()
          Text("Needs you").font(.headline)
          Spacer(minLength: 0)
          Text("\(entry.count)").font(.headline).foregroundStyle(TareColors.teal)
            .widgetAccentable()
        }
        Text(entry.first?.title ?? "Nothing waiting")
          .font(.caption)
          .lineLimit(2)
          .foregroundStyle(.secondary)
      }
    default:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: -2) {
          Text("\(entry.count)")
            .font(.system(size: 22, weight: .bold, design: .rounded))
            .foregroundStyle(entry.count == 0 ? .secondary : TareColors.teal)
            .widgetAccentable()
          Text("t³")
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(.secondary)
        }
      }
      .accessibilityLabel(entry.count == 0 ? "Nothing needs you" : "\(entry.count) need you")
    }
  }
}

@main
struct NeedsYouComplication: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "NeedsYouCount", provider: NeedsYouProvider()) { entry in
      NeedsYouComplicationView(entry: entry)
        .containerBackground(TareColors.navy, for: .widget)
    }
    .configurationDisplayName("Needs you")
    .description("How many conversations and decisions wait for you.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
  }
}
