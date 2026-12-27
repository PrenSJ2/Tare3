import SwiftUI

/// The conversations the phone offers to talk to.
struct ConversationList: View {
  let conversations: [TalkConversation]
  let open: (TalkConversation) -> Void

  var body: some View {
    List {
      section("Recent", conversations.filter { !$0.general })
      section("General conversations", conversations.filter(\.general))
    }
    .navigationTitle("Talk to")
    .containerBackground(TareColors.navy.gradient, for: .navigation)
  }

  @ViewBuilder
  private func section(_ title: String, _ rows: [TalkConversation]) -> some View {
    if !rows.isEmpty {
      Section(title) {
        ForEach(rows) { conversation in
          Button {
            open(conversation)
          } label: {
            VStack(alignment: .leading, spacing: 3) {
              if let project = conversation.project {
                Text(project)
                  .font(.caption2.weight(.semibold))
                  .foregroundStyle(TareColors.teal)
                  .lineLimit(1)
              }
              Text(conversation.title)
                .font(.headline)
                .lineLimit(2)
            }
            .padding(.vertical, 4)
          }
          .listRowBackground(
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(TareColors.slate))
        }
      }
    }
  }
}

/// One conversation: say something, then hear the reply.
struct TalkView: View {
  let conversation: TalkConversation
  let openItem: (String) -> Void
  @EnvironmentObject private var session: WatchSession
  @ObservedObject private var speaker = Speaker.shared
  @Environment(\.scenePhase) private var scenePhase

  /// What this watch last said here, unless it has since talked to another conversation.
  private var turn: TalkTurn? {
    session.turn.flatMap { $0.conversationId == conversation.id ? $0 : nil }
  }

  /// What the phone says of that turn, or of its own last one here when the watch kept none.
  private var status: TalkStatus? {
    guard let talk = session.snapshot.talk, talk.conversationId == conversation.id,
      turn == nil || turn?.id == talk.id
    else { return nil }
    return talk
  }

  /// The message to ask after: the phone has it, and it is not finished.
  private var followed: String? {
    if let status { return status.isFinished ? nil : status.id }
    return turn?.delivery == .phone ? turn?.id : nil
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        if let project = conversation.project {
          Text(project)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(TareColors.teal)
        }
        Text(conversation.title)
          .font(.headline)
        if let turn {
          Text("“\(turn.text)”")
            .font(.footnote)
            .foregroundStyle(TareColors.muted)
        }
        progress
        if !session.isReachable, turn?.delivery != .queued || status != nil {
          Text("Your phone is out of reach. What you say is queued until it is back.")
            .font(.footnote)
            .foregroundStyle(TareColors.amber)
        }
        // A question or approval is answered on its own screen, not by a message beside it.
        if let itemId = waitingItem {
          Button {
            openItem(itemId)
          } label: {
            Text("Answer").frame(maxWidth: .infinity)
          }
          .buttonStyle(TareButtonStyle(primary: true))
        } else {
          talkButton
        }
        if let status, status.known == .done || status.known == .waiting {
          PlayButton(title: "Play", text: status.text)
        }
        Button {
          speaker.isMuted.toggle()
        } label: {
          Label(
            speaker.isMuted ? "Unmute" : "Mute",
            systemImage: speaker.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill"
          )
          .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .navigationTitle("Talk")
    .containerBackground(TareColors.navy.gradient, for: .navigation)
    .onChange(of: status, initial: true) { speakOnce() }
    .onChange(of: scenePhase) { speakOnce() }
    .onDisappear { speaker.stop() }
    .task(id: followed) {
      guard let followed else { return }
      while !Task.isCancelled {
        session.follow(id: followed, conversationId: conversation.id)
        try? await Task.sleep(for: .seconds(20))
      }
    }
  }

  private var waitingItem: String? {
    status?.known == .waiting ? status?.itemId : nil
  }

  private var talkButton: some View {
    TextFieldLink(prompt: Text(conversation.title)) {
      Label("Talk", systemImage: "mic.fill")
        .frame(maxWidth: .infinity)
    } onSubmit: { text in
      speaker.endListening()
      guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
      session.talk(to: conversation, text: text)
    }
    .buttonStyle(TareButtonStyle(primary: true, listens: true))
  }

  @ViewBuilder
  private var progress: some View {
    if let status {
      Text(status.text)
        .font(status.known == .done ? .body : .footnote)
        .foregroundStyle(color(of: status.known))
      if status.more {
        Text("More on your phone")
          .font(.caption2)
          .foregroundStyle(TareColors.muted)
      }
    } else if let turn {
      switch turn.delivery {
      case .sending:
        Text("Sending…").font(.footnote).foregroundStyle(TareColors.teal)
      case .phone:
        Label("Sent to your phone", systemImage: "iphone.and.arrow.forward")
          .font(.footnote)
          .foregroundStyle(TareColors.teal)
      case .queued:
        Text("Queued. It sends when your phone is back in reach.")
          .font(.footnote)
          .foregroundStyle(TareColors.amber)
      case .failed:
        Text("That did not reach your phone. Say it again.")
          .font(.footnote)
          .foregroundStyle(TareColors.amber)
      }
    }
  }

  private func color(of state: TalkStatus.State) -> Color {
    switch state {
    case .done: return .primary
    case .working: return TareColors.teal
    case .queued, .waiting, .failed: return TareColors.amber
    }
  }

  /// Reads a reply, or what the agent waits on, the first time this screen shows it.
  private func speakOnce() {
    guard scenePhase == .active, let turn, let status,
      status.known == .done || status.known == .waiting
    else { return }
    let key = "\(status.state):\(status.itemId ?? "")"
    guard turn.spoken != key, !speaker.isListening else { return }
    session.markSpoken(key)
    if !speaker.isMuted { speaker.speak(status.text) }
  }
}
