import AVFoundation
import Speech

// Listens for spoken commands with Apple's speech recognizer, on the phone (no network when the
// device supports on-device recognition, which all recent iPhones do). Reports the running
// transcript; the app looks for "Anima, …" commands in it. A recognition task ends after a
// while or on silence, so it restarts itself; each restart starts a new `segment`.
// The same microphone feeds recordings (`onAudio`), so it keeps running between segments, and also
// runs for a recording while voice commands are off (`startCapture`).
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

  private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
  private let engine = AVAudioEngine()
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var wanted = false
  private var segment = 0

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
  var audioFormat: AVAudioFormat? { engine.isRunning ? engine.inputNode.outputFormat(forBus: 0) : nil }

  private func ensureEngine() throws {
    guard !engine.isRunning else { return }
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .measurement, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothHFP])
    try session.setActive(true, options: .notifyOthersOnDeactivation)
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, time in
      guard let self else { return }
      self.lock.lock()
      let request = self.liveRequest, audio = self.audioHandler
      self.lock.unlock()
      request?.append(buffer)
      audio?(buffer, time)
    }
    engine.prepare()
    try engine.start()
  }

  private func stopEngine() {
    if engine.isRunning { engine.stop() }
    engine.inputNode.removeTap(onBus: 0)
  }

  private func begin() {
    guard wanted, let recognizer, recognizer.isAvailable else {
      onState?("unavailable")
      return
    }
    end()
    do {
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.shouldReportPartialResults = true
      if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
      request.contextualStrings = ["Anima", "Hey Anima", "fire mask", "Shiv", "Shiv's mask", "fireball", "give me a fireball", "throw it", "fire on my head", "give me an avatar", "Plum", "action", "cut"]
      self.request = request
      try ensureEngine()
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
      onState?("error: \(error.localizedDescription)")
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
