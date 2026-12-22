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

    View(ArCameraView.self) {
      Events("onPlaced", "onTrackingChange", "onFxStats", "onSpeech", "onSpeechState")

      // Voice commands: listen on the microphone (on-device speech recognition) and report
      // the running transcript in onSpeech.
      Prop("listening") { (view: ArCameraView, listening: Bool) in
        view.listening = listening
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

      // The artwork (file:// or data: URI) the "shirt" effect wears; empty = the fire artwork.
      Prop("shirtArt") { (view: ArCameraView, shirtArt: String) in
        view.shirtArt = shirtArt
      }

      // The painting (file:// or data: URI) the "strokes" effect covers the body with.
      Prop("strokesArt") { (view: ArCameraView, strokesArt: String) in
        view.strokesArt = strokesArt
      }

      // "apple" or "mediapipe": who finds the body's joints on the front camera.
      Prop("bodyTracker") { (view: ArCameraView, bodyTracker: String) in
        view.bodyTracker = bodyTracker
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
      AsyncFunction("startRecording") { (view: ArCameraView) in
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
