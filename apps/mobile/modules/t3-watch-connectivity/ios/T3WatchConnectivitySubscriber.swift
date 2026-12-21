import ExpoModulesCore
import UIKit

/// Activates the watch session at launch, before JavaScript runs, so the system can wake the app
/// for a reply from the watch and the reply is not lost.
public final class T3WatchConnectivitySubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    T3WatchSessionHub.shared.activate()
    return true
  }
}
