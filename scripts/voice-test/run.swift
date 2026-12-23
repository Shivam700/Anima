import AVFoundation
import Foundation
import Speech

// Runs the voice tests on a Mac with Apple Intelligence (macOS 27, the same model as iOS 27). No window,
// no microphone, no permission asked: it reads files and prints. See README.md.
//   understand questions.json   what the phone's language model makes of each phrase
//   hear a.m4a b.m4a …          what Apple's recognizer writes down for each clip
struct Questions: Decodable {
  struct One: Decodable { let i: Int; let prompt: String }
  let instructions: String
  let form: String
  let questions: [One]
}

func line(_ values: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: values, options: [.sortedKeys])
  print(String(decoding: data, as: UTF8.self))
  fflush(stdout)
}

func understand(_ path: String) async throws {
  let all = try JSONDecoder().decode(Questions.self, from: Data(contentsOf: URL(fileURLWithPath: path)))
  Understand.warmUp(all.instructions)
  try await Task.sleep(for: .seconds(2))
  for one in all.questions {
    let start = Date()
    do {
      let answer = try await Understand.ask(all.instructions, one.prompt, all.form)
      line(["i": one.i, "ms": Int(Date().timeIntervalSince(start) * 1000), "answer": answer])
    } catch {
      line(["i": one.i, "ms": Int(Date().timeIntervalSince(start) * 1000), "answer": "", "error": "\(error)"])
    }
    // As far apart as people speak, so the next session is ready.
    try await Task.sleep(for: .milliseconds(500))
  }
}

// DictationTranscriber is the same recognizer as the app's (SFSpeechRecognizer), but reads a file without
// asking for permission. `hints`: words to expect, as the app gives them.
func hear(_ clips: [String], hints: [String]) async throws {
  let locale = Locale(identifier: "en-US")
  for clip in clips {
    let transcriber = DictationTranscriber(locale: locale, preset: .longDictation)
    // Nothing is downloaded to the Mac without its owner knowing.
    guard try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) == nil else {
      print("Apple's English speech model is not on this Mac")
      return
    }
    let context = AnalysisContext()
    context.contextualStrings[.general] = hints
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    try await analyzer.setContext(context)
    let heard = Task {
      var text = ""
      for try await result in transcriber.results where result.isFinal { text += String(result.text.characters) }
      return text
    }
    let start = Date()
    if let last = try await analyzer.analyzeSequence(from: AVAudioFile(forReading: URL(fileURLWithPath: clip))) {
      try await analyzer.finalizeAndFinish(through: last)
    } else {
      await analyzer.cancelAndFinishNow()
    }
    let text = try await heard.value
    line(["clip": (clip as NSString).lastPathComponent, "ms": Int(Date().timeIntervalSince(start) * 1000), "text": text])
  }
}

@main struct Run {
  static func main() async throws {
    let rest = Array(CommandLine.arguments.dropFirst())
    print("Apple Intelligence: \(Understand.state)")
    switch rest.first {
    case "understand": try await understand(rest[1])
    case "hear":
      let hints = try String(contentsOfFile: rest[1], encoding: .utf8).split(separator: "\n").map(String.init)
      try await hear(Array(rest.dropFirst(2)), hints: hints)
    default: print("understand questions.json | hear hints.txt clips…")
    }
  }
}
