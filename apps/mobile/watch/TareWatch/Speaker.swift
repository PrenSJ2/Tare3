import AVFoundation
import SwiftUI

/// Reads text aloud on the watch, one thing at a time.
final class Speaker: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
  static let shared = Speaker()
  private static let mutedKey = "TareWatchMuted"

  @Published private(set) var isSpeaking = false
  /// Replies are not read on their own; Play still reads one.
  @Published var isMuted = UserDefaults.standard.bool(forKey: mutedKey) {
    didSet {
      UserDefaults.standard.set(isMuted, forKey: Self.mutedKey)
      if isMuted { stop() }
    }
  }

  private let synthesizer = AVSpeechSynthesizer()
  private var current: AVSpeechUtterance?
  // Dictation reports when it submits but not when it is cancelled, so the hold also runs out.
  private var listeningUntil = Date.distantPast

  override init() {
    super.init()
    // The system then ducks other audio and gives it back.
    synthesizer.usesApplicationAudioSession = false
    synthesizer.delegate = self
  }

  var isListening: Bool { listeningUntil > .now }

  func speak(_ text: String) {
    stop()
    let utterance = AVSpeechUtterance(string: text)
    current = utterance
    isSpeaking = true
    synthesizer.speak(utterance)
  }

  func stop() {
    current = nil
    isSpeaking = false
    synthesizer.stopSpeaking(at: .immediate)
  }

  func startListening() {
    listeningUntil = .now + 30
    stop()
  }

  func endListening() {
    listeningUntil = .distantPast
    stop()
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance)
  {
    ended(utterance)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance)
  {
    ended(utterance)
  }

  private func ended(_ utterance: AVSpeechUtterance) {
    DispatchQueue.main.async { [self] in
      if current === utterance {
        current = nil
        isSpeaking = false
      }
    }
  }
}

/// Reads `text`, or stops what is being read. Not a `TareButtonStyle`: that one stops speech on
/// press, so Stop would start it again.
struct PlayButton: View {
  let title: String
  let text: String
  @ObservedObject private var speaker = Speaker.shared

  var body: some View {
    Button {
      if speaker.isSpeaking { speaker.stop() } else { speaker.speak(text) }
    } label: {
      Label(
        speaker.isSpeaking ? "Stop" : title,
        systemImage: speaker.isSpeaking ? "stop.fill" : "play.fill"
      )
      .frame(maxWidth: .infinity)
    }
    .buttonStyle(.bordered)
  }
}
