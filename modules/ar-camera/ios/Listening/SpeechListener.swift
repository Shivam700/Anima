import AVFoundation
import ExpoModulesCore
import Speech

// Listens for spoken commands with Apple's speech recognizer, on the phone (no network when the
// device supports on-device recognition, which all recent iPhones do). Reports the running
// transcript; the app looks for "Anima, …" commands in it. A recognition task ends after a
// while or on silence, so it restarts itself; each restart starts a new `segment`.
// Apple's newer SpeechAnalyzer (iOS 26) is not used: its new model takes no words to expect
// (`contextualStrings`), and the part of it that does, DictationTranscriber, hears with the same model
// as this one.
// The same microphone feeds recordings (`onAudio`), so it keeps running between segments, and also
// runs for a recording while voice commands are off (`startCapture`).
// The microphone can be missing or change at any moment (a call, AirPods, another app). That never
// ends the app: `onState` says "error: …", and it is tried again by itself.
final class SpeechListener {
  var onText: ((_ text: String, _ segment: Int) -> Void)?
  var onState: ((_ state: String) -> Void)?
  // Every microphone buffer, on the audio thread.
  var onAudio: ((_ buffer: AVAudioPCMBuffer, _ time: AVAudioTime) -> Void)? {
    get { lock.lock(); defer { lock.unlock() }; return audioHandler }
    set { lock.lock(); audioHandler = newValue; lock.unlock() }
  }
  private var audioHandler: ((_ buffer: AVAudioPCMBuffer, _ time: AVAudioTime) -> Void)?
  private let lock = NSLock()
  private var liveRequest: SFSpeechAudioBufferRecognitionRequest?
  private var capturing = false
  // Words to expect besides the usual ones: the parts of the body, the names of the person's own props.
  // Apple's limit is 100 phrases in all.
  var hints: [String] = [] {
    didSet {
      guard hints != oldValue, wanted, task != nil else { return }
      begin()
    }
  }
  private static let usual = ["Anima", "Hey Anima", "fire mask", "Shiv", "Shiv's mask", "fireball", "give me a fireball", "throw it", "fire on my head", "give me an avatar", "Plum", "action", "cut"]

  private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
  private var engine = AVAudioEngine()
  // Puts the tap on the microphone and starts it. Tests replace it.
  var openMicrophone = SpeechListener.tapAndStart
  // The sound's format as it was tapped, while the microphone runs.
  private var tapped: AVAudioFormat?
  private var retry: DispatchWorkItem?
  private var failures = 0
  private var observers: [NSObjectProtocol] = []
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var wanted = false
  private var segment = 0

  init() {
    let center = NotificationCenter.default
    // The sound's route changed (AirPods in or out): the engine has stopped itself.
    observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] note in
      guard let self, note.object as? AVAudioEngine === self.engine else { return }
      self.recover()
    })
    // A call or an alarm is over, or iOS restarted its sound service.
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      if type == AVAudioSession.InterruptionType.ended.rawValue { self?.recover() }
    })
    observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      self?.stopEngine()
      self?.recover()
    })
  }

  deinit {
    retry?.cancel()
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
  }

  func start() {
    guard !wanted else { return }
    wanted = true
    SFSpeechRecognizer.requestAuthorization { status in
      Self.askForMicrophone { micAllowed in
        DispatchQueue.main.async {
          guard self.wanted else { return }
          guard status == .authorized, micAllowed else {
            self.onState?("denied")
            return
          }
          self.begin()
        }
      }
    }
  }

  private static func askForMicrophone(_ done: @escaping (Bool) -> Void) {
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: done)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(done)
    }
  }

  func stop() {
    wanted = false
    retry?.cancel()
    failures = 0
    end()
    if !capturing { stopEngine() }
    onState?("off")
  }

  // The microphone for a recording. Starts at once when the microphone is already allowed.
  func startCapture() {
    capturing = true
    if AVAudioSession.sharedInstance().recordPermission == .granted {
      try? ensureEngine()
    }
  }

  func stopCapture() {
    capturing = false
    if !wanted { stopEngine() }
  }

  // The microphone's format once it is running (for the recording's sound track).
  var audioFormat: AVAudioFormat? { engine.isRunning ? tapped : nil }

  struct MicrophoneError: LocalizedError { let errorDescription: String? }

  private func ensureEngine() throws {
    guard !engine.isRunning else { return }
    // A fresh engine: one that stopped can keep the format of a microphone that is gone.
    stopEngine()
    let session = AVAudioSession.sharedInstance()
    // The phone's own microphone, also with AirPods in (they keep playing sound): switching to theirs
    // changes the sound's format a moment later, which stopped the app.
    try session.setCategory(.playAndRecord, mode: .measurement, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
    try session.setActive(true, options: .notifyOthersOnDeactivation)
    guard session.isInputAvailable else { throw MicrophoneError(errorDescription: "no microphone") }
    do {
      tapped = try openMicrophone(engine) { [weak self] buffer, time in
        guard let self else { return }
        self.lock.lock()
        let request = self.liveRequest, audio = self.audioHandler
        self.lock.unlock()
        request?.append(buffer)
        audio?(buffer, time)
      }
    } catch {
      stopEngine()
      throw error
    }
  }

  // AVAudioEngine raises Objective-C exceptions, which Swift can't catch, when the microphone isn't
  // as it expects: they are turned into errors here.
  private static func tapAndStart(_ engine: AVAudioEngine, _ heard: @escaping AVAudioNodeTapBlock) throws -> AVAudioFormat {
    var found: (tap: AVAudioFormat, hardware: AVAudioFormat)?
    try EXUtilities.catchException {
      let input = engine.inputNode
      found = (input.outputFormat(forBus: 0), input.inputFormat(forBus: 0))
    }
    guard let (format, hardware) = found, format.sampleRate > 0, format.channelCount > 0,
          format.sampleRate == hardware.sampleRate else {
      throw MicrophoneError(errorDescription: "microphone not ready (\(found?.tap.sampleRate ?? 0) / \(found?.hardware.sampleRate ?? 0) Hz, \(AVAudioSession.sharedInstance().currentRoute.inputs.first?.portType.rawValue ?? "none"))")
    }
    var failed: Error?
    try EXUtilities.catchException {
      engine.inputNode.installTap(onBus: 0, bufferSize: 1024, format: format, block: heard)
      engine.prepare()
      do { try engine.start() } catch { failed = error }
    }
    if let failed { throw failed }
    return format
  }

  private func stopEngine() {
    if engine.isRunning { engine.stop() }
    engine = AVAudioEngine()
    tapped = nil
  }

  // The microphone stopped by itself: start it again, unless it is running after all.
  private func recover() {
    guard wanted || capturing, !engine.isRunning else { return }
    tryAgain(after: 0.3)
  }

  private func tryAgain(after seconds: Double) {
    retry?.cancel()
    let next = DispatchWorkItem { [weak self] in
      guard let self else { return }
      if self.wanted { self.begin() } else if self.capturing { try? self.ensureEngine() }
    }
    retry = next
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: next)
  }

  // Not private for the tests, which have no microphone to ask for.
  func begin() {
    retry?.cancel()
    // Switched off while it waited to start again.
    guard wanted else { return }
    guard let recognizer, recognizer.isAvailable else {
      onState?("unavailable")
      tryAgain(after: 5)
      return
    }
    end()
    do {
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.shouldReportPartialResults = true
      if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
      request.contextualStrings = Array((Self.usual + hints).prefix(100))
      self.request = request
      try ensureEngine()
      failures = 0
      lock.lock()
      liveRequest = request
      lock.unlock()

      segment += 1
      let current = segment
      task = recognizer.recognitionTask(with: request) { [weak self] result, error in
        guard let self else { return }
        if let result {
          let text = result.bestTranscription.formattedString
          DispatchQueue.main.async { self.onText?(text, current) }
        }
        if error != nil || result?.isFinal == true {
          DispatchQueue.main.async {
            guard self.wanted, self.segment == current else { return }
            self.end()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.begin() }
          }
        }
      }
      onState?(recognizer.supportsOnDeviceRecognition ? "listening" : "listening-online")
    } catch {
      end()
      onState?("error: \(error.localizedDescription)")
      failures += 1
      tryAgain(after: min(15, 2 * Double(failures)))
    }
  }

  private func end() {
    task?.cancel()
    task = nil
    lock.lock()
    liveRequest = nil
    lock.unlock()
    request?.endAudio()
    request = nil
  }
}
