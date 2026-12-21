import Foundation
import WatchConnectivity
import WidgetKit

/// The watch's end of the link: takes Needs you from the phone and sends answers back. An answer
/// goes as a message when the phone is reachable, and is queued for it otherwise.
final class WatchSession: NSObject, ObservableObject, WCSessionDelegate {
  static let shared = WatchSession()

  @Published private(set) var snapshot: NeedsYouSnapshot
  /// Items answered from the watch whose answer the phone has not yet acted on.
  @Published private(set) var sent: Set<String> = []
  /// The item each reply in flight answers, by reply id.
  private var pending: [String: String] = [:]

  override init() {
    snapshot = NeedsYouStore.load()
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
    guard let json = reply.json() else { return }
    pending[reply.replyId] = item.id
    sent.insert(item.id)
    let payload = [WatchKeys.reply: json]
    let session = WCSession.default
    guard session.activationState == .activated else {
      activate()
      return queue(payload)
    }
    if session.isReachable {
      session.sendMessage(payload, replyHandler: { _ in }) { [weak self] _ in
        self?.queue(payload)
      }
    } else {
      queue(payload)
    }
  }

  private func queue(_ payload: [String: Any]) {
    guard WCSession.isSupported() else { return }
    WCSession.default.transferUserInfo(payload)
  }

  private func apply(json: String) {
    guard let next = NeedsYouStore.save(json) else { return }
    WidgetCenter.shared.reloadAllTimelines()
    let update = { [weak self] in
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
    }
    if Thread.isMainThread { update() } else { DispatchQueue.main.async(execute: update) }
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
