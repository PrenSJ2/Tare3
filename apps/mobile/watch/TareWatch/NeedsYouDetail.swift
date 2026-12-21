import SwiftUI

/// One thing waiting, with the answers the phone offers for it.
struct NeedsYouDetail: View {
  let itemId: String
  @EnvironmentObject private var session: WatchSession
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    if let item = session.snapshot.items.first(where: { $0.id == itemId }) {
      content(item)
    } else {
      // Answered, here or elsewhere: nothing left to do on this screen.
      VStack(spacing: 6) {
        Image(systemName: "checkmark.circle.fill")
          .font(.title)
          .foregroundStyle(TareColors.teal)
        Text("Done")
          .font(.headline)
      }
      .task {
        try? await Task.sleep(for: .seconds(1))
        dismiss()
      }
    }
  }

  private func content(_ item: NeedsYouItem) -> some View {
    let sent = session.sent.contains(item.id)
    return ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        if let project = item.project {
          Text(project)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(item.urgent ? TareColors.amber : TareColors.teal)
        }
        Text(item.title)
          .font(.headline)
        Text(item.text)
          .font(item.kind == .approval ? .system(.footnote, design: .monospaced) : .body)
          .foregroundStyle(item.kind == .waiting ? TareColors.muted : .primary)
        if let since = item.sinceDate {
          Text("Waiting \(since, style: .relative)")
            .font(.caption2)
            .foregroundStyle(TareColors.muted)
        }
        if let note = item.note {
          Text(note)
            .font(.footnote)
            .foregroundStyle(TareColors.amber)
        }
        if sent {
          Label("Sent to your phone", systemImage: "iphone.and.arrow.forward")
            .font(.footnote)
            .foregroundStyle(TareColors.teal)
        } else {
          ForEach(item.actions) { action in
            ActionButton(item: item, action: action)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .navigationTitle(item.kind == .decision ? "Decide" : "Needs you")
    .containerBackground(TareColors.navy.gradient, for: .navigation)
  }
}

private struct ActionButton: View {
  let item: NeedsYouItem
  let action: NeedsYouAction
  @EnvironmentObject private var session: WatchSession

  var body: some View {
    if action.isText {
      TextFieldLink(prompt: Text(item.text)) {
        Label(action.label, systemImage: "mic.fill")
          .frame(maxWidth: .infinity)
      } onSubmit: { text in
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        session.send(item: item, action: action, text: text)
      }
      .buttonStyle(TareButtonStyle(primary: action.isPrimary))
    } else {
      Button {
        session.send(item: item, action: action)
      } label: {
        Text(action.label)
          .frame(maxWidth: .infinity)
      }
      .buttonStyle(TareButtonStyle(primary: action.isPrimary))
    }
  }
}

struct TareButtonStyle: ButtonStyle {
  let primary: Bool

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.body.weight(.semibold))
      .lineLimit(2)
      .multilineTextAlignment(.center)
      .padding(.vertical, 9)
      .padding(.horizontal, 10)
      .foregroundStyle(primary ? TareColors.navy : .white)
      .background(
        RoundedRectangle(cornerRadius: 12, style: .continuous)
          .fill(primary ? TareColors.teal : TareColors.slate)
      )
      .opacity(configuration.isPressed ? 0.7 : 1)
  }
}
