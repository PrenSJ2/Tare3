import Foundation
import WatchConnectivity
import WidgetKit

/// The last thing said to a conversation from this watch, kept so its reply is still heard after
/// the system ends the app.
struct TalkTurn: Codable, Equatable {
  enum Delivery: String, Codable { case sending, queued, phone, failed }

  let id: String
  let conversationId: String
  let text: String
  var delivery: Delivery
  /// What was last read aloud for it, so nothing is read twice.
  var spoken: String?
}

/// The watch's end of the link: takes Needs you from the phone and sends answers and spoken
/// messages back. They go as a message when the phone is reachable, and are queued for it otherwise.
final class WatchSession: NSObject, ObservableObject, WCSessionDelegate {
  static let shared = WatchSession()

  @Published private(set) var snapshot: NeedsYouSnapshot
  /// Items answered from the watch whose answer the phone has not yet acted on.
  @Published private(set) var sent: Set<String> = []
  /// The item each reply in flight answers, by reply id.
  private var pending: [String: String] = [:]
  @Published private(set) var isReachable = false
  @Published private(set) var turn: TalkTurn? {
    didSet { UserDefaults.standard.set(try? JSONEncoder().encode(turn), forKey: Self.turnKey) }
  }
  private static let turnKey = "TareWatchTalkTurn"

  override init() {
    snapshot = NeedsYouStore.load()
    turn = UserDefaults.standard.data(forKey: Self.turnKey)
      .flatMap { try? JSONDecoder().decode(TalkTurn.self, from: $0) }
    super.init()
    #if DEBUG
      // `-TareWatchSampleData YES` shows made-up rows, for screenshots without a phone.
      if UserDefaults.standard.bool(forKey: "TareWatchSampleData") {
        apply(json: NeedsYouSample.json)
      }
    #endif
  }

  func activate() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    if session.delegate !== self { session.delegate = self }
    if session.activationState == .notActivated { session.activate() }
  }

  func send(item: NeedsYouItem, action: NeedsYouAction, text: String? = nil) {
    let reply = NeedsYouReply(
      v: NeedsYouSnapshot.version, replyId: UUID().uuidString, itemId: item.id,
      actionId: action.id, text: text)
    pending[reply.replyId] = item.id
    sent.insert(item.id)
    deliver(reply)
  }

  /// Sends what was said. The phone runs a message it gets twice once, by the turn's id.
  func talk(to conversation: TalkConversation, text: String) {
    let next = TalkTurn(
      id: UUID().uuidString, conversationId: conversation.id, text: text, delivery: .sending)
    turn = next
    deliver(next)
  }

  /// Asks where a spoken message stands. Also wakes the phone app, which iOS suspends in a pocket.
  func follow(id: String, conversationId: String) {
    let session = WCSession.default
    guard session.activationState == .activated, session.isReachable,
      let json = NeedsYouReply(
        v: NeedsYouSnapshot.version, replyId: id, itemId: conversationId, actionId: "follow",
        text: nil
      ).json()
    else { return }
    session.sendMessage([WatchKeys.reply: json], replyHandler: nil, errorHandler: { _ in })
  }

  func markSpoken(_ key: String) {
    turn?.spoken = key
  }

  private func deliver(_ turn: TalkTurn) {
    let reply = NeedsYouReply(
      v: NeedsYouSnapshot.version, replyId: turn.id, itemId: turn.conversationId,
      actionId: "talk", text: turn.text)
    deliver(reply) { [weak self] in self?.setDelivery($0, of: turn.id) }
  }

  private func deliver(
    _ reply: NeedsYouReply, report: @escaping (TalkTurn.Delivery) -> Void = { _ in }
  ) {
    guard let json = reply.json() else { return report(.failed) }
    let payload = [WatchKeys.reply: json]
    let session = WCSession.default
    guard session.activationState == .activated else {
      activate()
      queue(payload)
      return report(.queued)
    }
    if session.isReachable {
      session.sendMessage(payload, replyHandler: { _ in report(.phone) }) { [weak self] _ in
        report(.queued)
        self?.queue(payload)
      }
    } else {
      report(.queued)
      queue(payload)
    }
  }

  private func setDelivery(_ delivery: TalkTurn.Delivery, of id: String) {
    onMain { [weak self] in
      if self?.turn?.id == id { self?.turn?.delivery = delivery }
    }
  }

  private func onMain(_ update: @escaping () -> Void) {
    if Thread.isMainThread { update() } else { DispatchQueue.main.async(execute: update) }
  }

  private func queue(_ payload: [String: Any]) {
    guard WCSession.isSupported() else { return }
    WCSession.default.transferUserInfo(payload)
  }

  private func apply(json: String) {
    guard let next = NeedsYouStore.save(json) else { return }
    WidgetCenter.shared.reloadAllTimelines()
    onMain { [weak self] in
      guard let self else { return }
      let ids = Set(next.items.map(\.id))
      let handled = Set(next.handled ?? [])
      // A row the phone answered drops out; a reply it finished with any other way (failed, or
      // an action that leaves the row listed) gives the row its buttons back.
      self.pending = self.pending.filter { replyId, itemId in
        ids.contains(itemId) && !handled.contains(replyId)
      }
      self.sent = Set(self.pending.values)
      self.snapshot = next
      if let talk = next.talk, talk.id == self.turn?.id, self.turn?.delivery != .phone {
        self.turn?.delivery = .phone
      }
    }
  }

  private func receive(_ payload: [String: Any]) {
    if let json = payload[WatchKeys.snapshot] as? String { apply(json: json) }
  }

  // MARK: WCSessionDelegate

  func session(
    _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    receive(session.receivedApplicationContext)
    updateReachable(session)
    onMain { [weak self] in
      // The app ended before it learned what came of this one.
      if let turn = self?.turn, turn.delivery == .sending { self?.deliver(turn) }
    }
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    updateReachable(session)
  }

  private func updateReachable(_ session: WCSession) {
    let reachable = session.activationState == .activated && session.isReachable
    onMain { [weak self] in self?.isReachable = reachable }
  }

  /// A queued reply reached the phone, or never will.
  func session(
    _ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?
  ) {
    guard let json = userInfoTransfer.userInfo[WatchKeys.reply] as? String,
      let reply = try? JSONDecoder().decode(NeedsYouReply.self, from: Data(json.utf8))
    else { return }
    setDelivery(error == nil ? .phone : .failed, of: reply.replyId)
  }

  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any])
  {
    receive(applicationContext)
  }

  /// The phone's complication transfers arrive here.
  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    receive(userInfo)
  }
}
