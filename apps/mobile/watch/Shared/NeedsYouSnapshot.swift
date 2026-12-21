import Foundation
import SwiftUI

/// Needs you as the phone sends it (apps/mobile/src/features/needsYou/watchSnapshot.ts):
/// already translated, most urgent first, cut to fit.
struct NeedsYouSnapshot: Codable, Equatable {
  static let version = 1
  static let empty = NeedsYouSnapshot(v: version, count: 0, items: [], handled: nil, sentAt: nil)

  let v: Int
  /// Everything waiting, including what did not fit in `items`.
  let count: Int
  let items: [NeedsYouItem]
  /// The watch's latest replies the phone has finished with, whatever came of them.
  let handled: [String]?
  let sentAt: String?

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

/// The answer the watch sends the phone, under `WatchKeys.reply`.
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
