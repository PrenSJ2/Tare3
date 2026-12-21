import ExpoModulesCore
import WatchConnectivity

/// JavaScript's view of the watch link: whether a watch with the app is there, a way to send it
/// Needs you, and the answers it sends back. See T3WatchSessionHub for the wire format.
public class T3WatchConnectivityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("T3WatchConnectivity")

    Events("onReply", "onStateChange")

    OnCreate {
      T3WatchSessionHub.shared.activate()
    }

    OnStartObserving { [weak self] in
      T3WatchSessionHub.shared.observeState {
        self?.sendEvent("onStateChange", T3WatchSessionHub.shared.state)
      }
    }

    OnStopObserving {
      T3WatchSessionHub.shared.observeState(nil)
      T3WatchSessionHub.shared.stopReplies()
    }

    // Call after adding an onReply listener: returns what came in before, then sends events.
    Function("takeReplies") { [weak self] () -> [String] in
      T3WatchSessionHub.shared.takeReplies { reply in
        self?.sendEvent("onReply", ["reply": reply])
      }
    }

    Function("stopReplies") {
      T3WatchSessionHub.shared.stopReplies()
    }

    Function("getState") {
      T3WatchSessionHub.shared.state
    }

    Function("pushSnapshot") { (snapshot: String, count: Int) throws -> Bool in
      try T3WatchSessionHub.shared.push(snapshot: snapshot, count: count)
    }
  }
}
