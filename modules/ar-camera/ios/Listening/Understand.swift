import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

// Apple's language model on the phone (Apple Intelligence, iOS 26 and up): free, no key, nothing is
// sent anywhere. It fills in a small form about what was said; what to ask and what the answers mean
// are in src/voice/understand.ts. scripts/voice-test runs this same file on a Mac.
enum Understand {
  // One line of the form, filled in from the top. `choices`: the only answers allowed; none: any words.
  struct Field: Decodable {
    let name: String
    let about: String
    let choices: [String]?
  }

  struct Failure: LocalizedError { let errorDescription: String? }

  // 'ready', 'off' (Apple Intelligence is turned off), 'loading' (still downloading) or 'missing'.
  static var state: String {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, macOS 26.0, *) {
      switch SystemLanguageModel.default.availability {
      case .available: return "ready"
      case .unavailable(.appleIntelligenceNotEnabled): return "off"
      case .unavailable(.modelNotReady): return "loading"
      default: return "missing"
      }
    }
    #endif
    return "missing"
  }

  // Loads the model ahead of the first question, which would otherwise wait for it.
  static func warmUp(_ instructions: String) {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, macOS 26.0, *), SystemLanguageModel.default.isAvailable {
      Next.shared.prepare(instructions)
    }
    #endif
  }

  // The filled-in form as JSON. `form`: a JSON list of fields.
  static func ask(_ instructions: String, _ prompt: String, _ form: String) async throws -> String {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, macOS 26.0, *) {
      guard SystemLanguageModel.default.isAvailable else { throw Failure(errorDescription: "Apple Intelligence is \(state)") }
      let fields = try JSONDecoder().decode([Field].self, from: Data(form.utf8))
      let schema = try GenerationSchema(
        root: DynamicGenerationSchema(name: "Request", properties: fields.map { field in
          DynamicGenerationSchema.Property(
            name: field.name,
            description: field.about,
            schema: field.choices.map { DynamicGenerationSchema(name: field.name, anyOf: $0) } ?? DynamicGenerationSchema(type: String.self)
          )
        }),
        dependencies: []
      )
      // Each question on its own: what was asked before must not colour the next answer.
      let session = Next.shared.take(instructions)
      defer { Next.shared.prepare(instructions) }
      let answer = try await session.respond(
        to: Prompt(prompt),
        schema: schema,
        options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 120)
      )
      return answer.content.jsonString
    }
    #endif
    throw Failure(errorDescription: "Apple Intelligence is missing")
  }

  #if canImport(FoundationModels)
  // A session with the instructions already read, ready for the next question.
  @available(iOS 26.0, macOS 26.0, *)
  private final class Next: @unchecked Sendable {
    static let shared = Next()
    private let lock = NSLock()
    private var ready: (instructions: String, session: LanguageModelSession)?

    func prepare(_ instructions: String) {
      lock.lock()
      defer { lock.unlock() }
      if ready?.instructions == instructions { return }
      let session = LanguageModelSession(instructions: instructions)
      session.prewarm()
      ready = (instructions, session)
    }

    func take(_ instructions: String) -> LanguageModelSession {
      lock.lock()
      defer { lock.unlock() }
      let session = ready?.instructions == instructions ? ready?.session : nil
      ready = nil
      return session ?? LanguageModelSession(instructions: instructions)
    }
  }
  #endif
}
