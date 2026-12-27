import SwiftUI

/// The count, then each thing waiting: its project, its title and the question, or that it is
/// waiting for you.
struct NeedsYouList: View {
  private enum Screen: Hashable {
    case item(String)
    case conversations
    case conversation(TalkConversation)
  }

  @EnvironmentObject private var session: WatchSession
  @State private var path: [Screen] = []

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        if session.snapshot.items.isEmpty {
          if canTalk {
            ScrollView {
              EmptyNeedsYou(updated: session.snapshot.sentDate)
              NavigationLink(value: Screen.conversations) { talkLabel }
                .buttonStyle(TareButtonStyle(primary: true))
            }
          } else {
            EmptyNeedsYou(updated: session.snapshot.sentDate)
          }
        } else {
          List {
            if canTalk {
              NavigationLink(value: Screen.conversations) { talkLabel }
                .listRowBackground(
                  RoundedRectangle(cornerRadius: 14, style: .continuous).fill(TareColors.slate))
            }
            Section {
              ForEach(session.snapshot.items) { item in
                NavigationLink(value: Screen.item(item.id)) {
                  NeedsYouRow(item: item, sent: session.sent.contains(item.id))
                }
                .listRowBackground(
                  RoundedRectangle(cornerRadius: 14, style: .continuous).fill(TareColors.slate))
              }
            } header: {
              CountHeader(count: session.snapshot.count)
            } footer: {
              if let updated = session.snapshot.sentDate {
                UpdatedFooter(date: updated, hidden: session.snapshot.count - session.snapshot.items.count)
              }
            }
          }
        }
      }
      .navigationDestination(for: Screen.self) { screen in
        switch screen {
        case .item(let id):
          NeedsYouDetail(itemId: id)
        case .conversations:
          ConversationList(
            conversations: session.snapshot.conversations ?? [],
            open: { path.append(.conversation($0)) })
        case .conversation(let conversation):
          TalkView(conversation: conversation, openItem: { path.append(.item($0)) })
        }
      }
      .navigationTitle("Needs you")
      .containerBackground(TareColors.navy.gradient, for: .navigation)
    }
    #if DEBUG
      // `-TareWatchOpenItem <id>` opens one row, for screenshots.
      .onAppear {
        if let id = UserDefaults.standard.string(forKey: "TareWatchOpenItem"),
          let item = session.snapshot.items.first(where: { $0.id == id })
        {
          path = [.item(item.id)]
        }
      }
    #endif
  }

  private var canTalk: Bool { session.snapshot.conversations?.isEmpty == false }

  private var talkLabel: some View {
    Label("Talk", systemImage: "waveform")
      .frame(maxWidth: .infinity)
  }
}

private struct CountHeader: View {
  let count: Int

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      Text("\(count)")
        .font(.system(size: 34, weight: .bold, design: .rounded))
        .foregroundStyle(TareColors.teal)
        .contentTransition(.numericText())
      Text("waiting")
        .font(.footnote)
        .foregroundStyle(TareColors.muted)
    }
    .textCase(nil)
    .accessibilityElement(children: .combine)
  }
}

private struct UpdatedFooter: View {
  let date: Date
  let hidden: Int

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      if hidden > 0 {
        Text("\(hidden) more on your phone")
      }
      Text("Updated \(date, style: .relative) ago")
    }
    .font(.caption2)
    .foregroundStyle(TareColors.muted)
  }
}

struct NeedsYouRow: View {
  let item: NeedsYouItem
  let sent: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(spacing: 4) {
        if item.urgent {
          Circle().fill(TareColors.amber).frame(width: 6, height: 6)
            .accessibilityLabel("Blocked")
        }
        Text(item.project ?? item.title)
          .font(.caption2.weight(.semibold))
          .foregroundStyle(item.urgent ? TareColors.amber : TareColors.teal)
          .lineLimit(1)
      }
      if item.project != nil {
        Text(item.title)
          .font(.headline)
          .lineLimit(2)
      }
      Text(sent ? "Sent to your phone" : item.text)
        .font(.footnote)
        .foregroundStyle(sent ? TareColors.teal : TareColors.muted)
        .lineLimit(3)
    }
    .padding(.vertical, 4)
  }
}

private struct EmptyNeedsYou: View {
  let updated: Date?

  var body: some View {
    VStack(spacing: 8) {
      Image("TareMark")
        .resizable()
        .scaledToFit()
        .frame(width: 44, height: 44)
        .accessibilityHidden(true)
      Text("Nothing needs you")
        .font(.headline)
      Text(
        updated == nil
          ? "Open Tare3 on your iPhone to connect."
          : "Questions and requests from your conversations show here."
      )
      .font(.footnote)
      .foregroundStyle(TareColors.muted)
      .multilineTextAlignment(.center)
    }
    .padding(.horizontal, 8)
  }
}
