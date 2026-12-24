import ARKit
import ExpoModulesCore

public class ArCameraModule: Module {
  // Dictation outside Live FX (the Describe sheet's microphone button).
  private var dictation: SpeechListener?

  public func definition() -> ModuleDefinition {
    Name("ArCamera")

    // { text, segment } as words are recognized; { state } when listening starts, is refused or stops.
    Events("onDictation")

    Function("startDictation") {
      DispatchQueue.main.async {
        self.dictation?.stop()
        let listener = SpeechListener()
        listener.onText = { [weak self] text, segment in self?.sendEvent("onDictation", ["text": text, "segment": segment]) }
        listener.onState = { [weak self] state in self?.sendEvent("onDictation", ["state": state]) }
        self.dictation = listener
        listener.start()
      }
    }

    Function("stopDictation") {
      DispatchQueue.main.async {
        self.dictation?.stop()
        self.dictation = nil
      }
    }

    // World tracking needs an A12 chip or later; every iPhone since the XS has one.
    Function("isSupported") { () -> Bool in
      ARWorldTrackingConfiguration.isSupported
    }

    // Face tracking needs the TrueDepth front camera (iPhone X and later, not SE).
    Function("isFaceSupported") { () -> Bool in
      ARFaceTrackingConfiguration.isSupported
    }

    // Writes a copy of a video played at `rate` (0.5 = half speed) and resolves with its file:// URL.
    AsyncFunction("slowMotion") { (uri: String, rate: Double) async throws -> String in
      guard let source = URL(string: uri) else { throw SlowMotion.Failure(errorDescription: "That video could not be found.") }
      return try await SlowMotion.export(source, rate: rate).absoluteString
    }

    // Cuts the main object out of a photo, on the phone; resolves with a see-through PNG's file:// URL.
    AsyncFunction("cutOut") { (uri: String) throws -> String in
      try CutOut.make(uri).absoluteString
    }

    // Apple's language model on the phone, for requests the phrase list doesn't know (Understand.swift).
    Function("understandState") { () -> String in
      Understand.state
    }

    Function("understandWarmUp") { (instructions: String) in
      Understand.warmUp(instructions)
    }

    // Fills in `form` (a JSON list of {name, about, choices?}) about `prompt`; resolves with JSON.
    AsyncFunction("understand") { (instructions: String, prompt: String, form: String) async throws -> String in
      try await Understand.ask(instructions, prompt, form)
    }

    View(ArCameraView.self) {
      Events("onPlaced", "onTrackingChange", "onFxStats", "onTurn", "onSpeech", "onSpeechState")

      // Voice commands: listen on the microphone (on-device speech recognition) and report
      // the running transcript in onSpeech.
      Prop("listening") { (view: ArCameraView, listening: Bool) in
        view.listening = listening
      }

      // Words to expect: the parts of the body, the names of the props.
      Prop("voiceHints") { (view: ArCameraView, hints: [String]) in
        view.voiceHints = hints
      }

      // Selfie effects on the front camera: "mask" (fire mask on the face), "fireball" (in the hand).
      // An empty list is the world AR camera.
      Prop("effects") { (view: ArCameraView, effects: [String]) in
        view.effects = effects
      }

      // The artwork (file:// URI) the "art" effect wears on the face.
      Prop("art") { (view: ArCameraView, art: String) in
        view.art = art
      }

      // "front" or "back": which camera the effects use.
      Prop("camera") { (view: ArCameraView, camera: String) in
        view.camera = camera
      }

      // The prop picture (file:// or data: URI) the "prop" effect holds in the hand.
      Prop("prop") { (view: ArCameraView, prop: String) in
        view.prop = prop
      }

      // The fireball's colours, "core,start,end" in hex; empty = natural orange fire.
      Prop("fireColors") { (view: ArCameraView, fireColors: String) in
        view.fireColors = fireColors
      }

      // Things worn on parts of the body, any number: JSON [{id, place, thing, colors, size}].
      Prop("pins") { (view: ArCameraView, pins: String) in
        view.pins = pins
      }

      // Which character the "plum" effect is: JSON {ears, eyes, horns, and hex colors}; empty = Plum.
      Prop("look") { (view: ArCameraView, look: String) in
        view.look = look
      }

      // The painting behind the person (file:// URI), in place of the real background; empty = none.
      Prop("backdrop") { (view: ArCameraView, backdrop: String) in
        view.backdrop = backdrop
      }

      // How big what is in the hand is, 1 = as usual.
      Prop("handSize") { (view: ArCameraView, handSize: Double) in
        view.handSize = Float(handSize)
      }

      // Which object a tap places: "plane" (built in code) or a model file name in the
      // module's assets, e.g. "pigeon".
      Prop("model") { (view: ArCameraView, model: String) in
        view.model = model
      }

      AsyncFunction("clear") { (view: ArCameraView) in
        view.clear()
      }

      // Throws the fireball in the hand across the picture. Nothing happens without one.
      AsyncFunction("throwFireball") { (view: ArCameraView) in
        view.throwFireball()
      }

      // Records what the AR view shows (camera plus 3D objects, no buttons).
      // Resolves with whether it has sound: false when the microphone can't be used.
      AsyncFunction("startRecording") { (view: ArCameraView) throws -> Bool in
        try view.startRecording()
      }

      // Resolves with the file:// URL of the finished .mp4.
      AsyncFunction("stopRecording") { (view: ArCameraView, promise: Promise) in
        view.stopRecording { url in
          if let url {
            promise.resolve(url.absoluteString)
          } else {
            promise.reject("ERR_NO_RECORDING", "Nothing was recorded.")
          }
        }
      }
    }
  }
}
