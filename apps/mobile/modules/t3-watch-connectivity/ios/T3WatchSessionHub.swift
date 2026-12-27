import Foundation
import UIKit
import WatchConnectivity

/// The phone's end of the link to the Tare3 watch app. Activated at launch, so a reply the watch
/// sends while the app is in the background is kept until JavaScript listens for it.
///
/// Keys match apps/mobile/watch/Shared/NeedsYouSnapshot.swift: the phone sends Needs you as a JSON
/// string under `needsYou` in the application context; the watch sends each answer as a JSON
/// string under `reply`, by message when the phone is reachable and by user info otherwise.
final class T3WatchSessionHub: NSObject, WCSessionDelegate {
  static let shared = T3WatchSessionHub()
  static let snapshotKey = "needsYou"
  static let replyKey = "reply"

  private let lock = NSLock()
  private var pendingReplies: [String] = []
  private var replyHandler: ((String) -> Void)?
  private var stateHandler: (() -> Void)?
  private var lastComplicationCount: Int?
  @MainActor private var awakeTask = UIBackgroundTaskIdentifier.invalid
  @MainActor private var awakeEnd: Task<Void, Never>?

  func activate() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    if session.delegate !== self { session.delegate = self }
    if session.activationState == .notActivated { session.activate() }
  }

  var state: [String: Any] {
    guard WCSession.isSupported() else {
      return ["supported": false, "paired": false, "installed": false, "reachable": false]
    }
    let session = WCSession.default
    let activated = session.activationState == .activated
    return [
      "supported": true,
      "paired": activated && session.isPaired,
      "installed": activated && session.isWatchAppInstalled,
      "reachable": activated && session.isReachable,
    ]
  }

  /// Replaces what the watch shows. The complication gets its own transfer, from a small daily
  /// budget, only when the count it shows changes.
  func push(snapshot: String, count: Int) throws -> Bool {
    guard WCSession.isSupported() else { return false }
    let session = WCSession.default
    guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled
    else { return false }
    try session.updateApplicationContext([Self.snapshotKey: snapshot])
    lock.lock()
    let countChanged = lastComplicationCount != count
    lock.unlock()
    if countChanged, session.isComplicationEnabled, session.remainingComplicationUserInfoTransfers > 0 {
      session.transferCurrentComplicationUserInfo([Self.snapshotKey: snapshot])
      lock.lock()
      lastComplicationCount = count
      lock.unlock()
    }
    return true
  }

  func observeState(_ handler: (() -> Void)?) {
    lock.lock()
    stateHandler = handler
    lock.unlock()
  }

  /// Returns the replies that arrived with nobody listening, and hands every later one to
  /// `handler` until `stopReplies`.
  func takeReplies(then handler: @escaping (String) -> Void) -> [String] {
    lock.lock()
    defer { lock.unlock() }
    replyHandler = handler
    let queued = pendingReplies
    pendingReplies.removeAll()
    return queued
  }

  func stopReplies() {
    lock.lock()
    replyHandler = nil
    lock.unlock()
  }

  private func deliver(_ payload: [String: Any]) {
    guard let reply = payload[Self.replyKey] as? String else { return }
    stayAwake()
    lock.lock()
    let handler = replyHandler
    if handler == nil { pendingReplies.append(reply) }
    lock.unlock()
    handler?(reply)
  }

  /// The system wakes a suspended app for the watch only briefly. This holds it long enough to
  /// connect and send; a later message starts the time again.
  private func stayAwake() {
    Task { @MainActor in
      let previous = awakeTask
      awakeEnd?.cancel()
      awakeTask = UIApplication.shared.beginBackgroundTask(withName: "Watch message") {
        [weak self] in self?.endAwake()
      }
      if previous != .invalid { UIApplication.shared.endBackgroundTask(previous) }
      awakeEnd = Task {
        try? await Task.sleep(for: .seconds(25))
        if !Task.isCancelled { endAwake() }
      }
    }
  }

  @MainActor private func endAwake() {
    awakeEnd?.cancel()
    guard awakeTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(awakeTask)
    awakeTask = .invalid
  }

  private func stateChanged() {
    lock.lock()
    let handler = stateHandler
    lock.unlock()
    handler?()
  }

  // MARK: WCSessionDelegate

  func session(
    _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    stateChanged()
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  /// Called when the user switches to another watch; the new one needs a fresh session.
  func sessionDidDeactivate(_ session: WCSession) {
    lock.lock()
    lastComplicationCount = nil
    lock.unlock()
    session.activate()
  }

  func sessionWatchStateDidChange(_ session: WCSession) {
    stateChanged()
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    stateChanged()
  }

  func session(
    _ session: WCSession, didReceiveMessage message: [String: Any],
    replyHandler: @escaping ([String: Any]) -> Void
  ) {
    deliver(message)
    // Received, not answered: the outcome reaches the watch with the next snapshot.
    replyHandler(["received": true])
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    deliver(message)
  }

  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    deliver(userInfo)
  }
}
