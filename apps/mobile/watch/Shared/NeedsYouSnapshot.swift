import Foundation
import SwiftUI

/// Needs you as the phone sends it (packages/client-runtime/src/state/watchNeedsYou.ts):
/// already translated, most urgent first, cut to fit.
struct NeedsYouSnapshot: Codable, Equatable {
  static let version = 1
  static let empty = NeedsYouSnapshot(
    v: version, count: 0, items: [], handled: nil, sentAt: nil, conversations: nil, talk: nil)

  let v: Int
  /// Everything waiting, including what did not fit in `items`.
  let count: Int
  let items: [NeedsYouItem]
  /// The watch's latest replies the phone has finished with, whatever came of them.
  let handled: [String]?
  let sentAt: String?
  /// Conversations to talk to. Nil from a phone app too old to take a spoken message.
  let conversations: [TalkConversation]?
  /// Where the last spoken message stands.
  let talk: TalkStatus?

  var sentDate: Date? { sentAt.flatMap(Self.parseDate) }

  static func parseDate(_ value: String) -> Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return fractional.date(from: value) ?? ISO8601DateFormatter().date(from: value)
  }

  static func decode(_ json: String) -> NeedsYouSnapshot? {
    guard let data = json.data(using: .utf8),
      let snapshot = try? JSONDecoder().decode(NeedsYouSnapshot.self, from: data),
      snapshot.v == version
    else { return nil }
    return snapshot
  }
}

struct NeedsYouItem: Codable, Equatable, Identifiable, Hashable {
  enum Kind: String, Codable { case approval, question, waiting, decision }

  let id: String
  let kind: Kind
  let project: String?
  let title: String
  let text: String
  let since: String
  let urgent: Bool
  let actions: [NeedsYouAction]
  let note: String?

  var sinceDate: Date? { NeedsYouSnapshot.parseDate(since) }
}

struct NeedsYouAction: Codable, Equatable, Identifiable, Hashable {
  let id: String
  let label: String
  let tone: String

  var isPrimary: Bool { tone == "primary" }
  /// Asks for a typed line rather than sending a fixed answer.
  var isText: Bool { id == "text" }
}

/// A conversation the watch can talk to.
struct TalkConversation: Codable, Equatable, Identifiable, Hashable {
  let id: String
  let project: String?
  let title: String
  /// The project's general conversation.
  let general: Bool
}

/// Where a spoken message stands, as the phone knows it.
struct TalkStatus: Codable, Equatable {
  enum State: String { case queued, working, waiting, done, failed }

  /// The `replyId` the message was sent with.
  let id: String
  let conversationId: String
  let state: String
  /// Translated: the reply when done, what it waits on, or a status.
  let text: String
  /// The reply was cut to fit.
  let more: Bool
  /// The Needs you item to answer while waiting.
  let itemId: String?

  /// A state this version does not know is still under way.
  var known: State { State(rawValue: state) ?? .working }
  var isFinished: Bool { known == .done || known == .failed }
}

/// The answer the watch sends the phone, under `WatchKeys.reply`. For a conversation, `itemId` is
/// its id and `actionId` is `talk` (with `text`) or `follow` (asks where message `replyId` stands).
struct NeedsYouReply: Codable {
  let v: Int
  /// Names this reply; the phone lists it in `handled` once it is done with it.
  let replyId: String
  let itemId: String
  let actionId: String
  let text: String?

  func json() -> String? {
    guard let data = try? JSONEncoder().encode(self) else { return nil }
    return String(data: data, encoding: .utf8)
  }
}

/// WatchConnectivity keys; the phone's T3WatchSessionHub uses the same.
enum WatchKeys {
  static let snapshot = "needsYou"
  static let reply = "reply"
}

/// The last snapshot, shared with the complication through the app group.
enum NeedsYouStore {
  private static let key = "needsYouSnapshot"

  private static var defaults: UserDefaults {
    let group = Bundle.main.object(forInfoDictionaryKey: "TareAppGroup") as? String
    return group.flatMap { UserDefaults(suiteName: $0) } ?? .standard
  }

  static func load() -> NeedsYouSnapshot {
    defaults.string(forKey: key).flatMap(NeedsYouSnapshot.decode) ?? .empty
  }

  /// Keeps `json` when it decodes, and returns what it decoded to.
  @discardableResult
  static func save(_ json: String) -> NeedsYouSnapshot? {
    guard let snapshot = NeedsYouSnapshot.decode(json) else { return nil }
    defaults.set(json, forKey: key)
    return snapshot
  }
}

/// Tare3's brand: navy ground, teal accents (assets/tare3/README.md).
enum TareColors {
  static let navy = Color(red: 0x0F / 255, green: 0x17 / 255, blue: 0x2A / 255)
  static let slate = Color(red: 0x1E / 255, green: 0x29 / 255, blue: 0x3B / 255)
  static let teal = Color(red: 0x14 / 255, green: 0xB8 / 255, blue: 0xA6 / 255)
  static let amber = Color(red: 0xF5 / 255, green: 0x9E / 255, blue: 0x0B / 255)
  static let muted = Color(red: 0x94 / 255, green: 0xA3 / 255, blue: 0xB8 / 255)
}
