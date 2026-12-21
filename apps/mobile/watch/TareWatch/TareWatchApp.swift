import SwiftUI
import WatchConnectivity

@main
struct TareWatchApp: App {
  @StateObject private var session = WatchSession.shared

  init() {
    WatchSession.shared.activate()
  }

  var body: some Scene {
    WindowGroup {
      NeedsYouList()
        .environmentObject(session)
        .tint(TareColors.teal)
    }
    .backgroundTask(.watchConnectivity) {
      // Woken for an update from the phone: stay up until the session has handed it over.
      WatchSession.shared.activate()
      for _ in 0..<20 where WCSession.default.hasContentPending {
        try? await Task.sleep(for: .milliseconds(250))
      }
    }
  }
}
