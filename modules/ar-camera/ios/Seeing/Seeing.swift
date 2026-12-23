import ARKit
import RealityKit
import Vision

// Finds what is in the camera's picture, once for everything that needs it: the hands, the body and the
// person's outline. Two that look for the same hand get the same answer, and it is paid for once.
// On every other camera frame, off the main thread, and not while the last look is still running, so the
// picture never waits for it. Only what somebody needs is looked for.
final class Seeing {
  enum Need { case hands, body, person }

  struct Found {
    let started: TimeInterval
    var hands: [VNHumanHandPoseObservation] = []
    var bodies: [VNHumanBodyPoseObservation] = []
    // How surely a point of the screen shows the person, 0 to 1. nil: not looked for, or not found.
    var person: ((SIMD2<Float>) -> Float)?
  }
  // Works out what was found, off the main thread; what it returns is then done on the main thread.
  typealias Reader = (Found) -> () -> Void

  private var busy = false
  private var frames = 0
  private let queue = DispatchQueue(label: "anima.seeing", qos: .userInteractive)
  private let bodyRequest = VNDetectHumanBodyPoseRequest()
  private let personRequest = PersonMask.request()
  private let handRequest: VNDetectHumanHandPoseRequest = {
    let r = VNDetectHumanHandPoseRequest()
    // Both hands: the raised one holds the fireball (not the one hanging by the side).
    r.maximumHandCount = 2
    return r
  }()

  // Every camera frame, on the main thread.
  func update(_ frame: ARFrame, in arView: ARView, for watchers: [Watcher?]) {
    frames += 1
    guard !busy, frames % 2 == 0 else { return }
    let asking = watchers.compactMap { $0 }.filter { !$0.needs.isEmpty }
    guard !asking.isEmpty else { return }
    let needs = asking.reduce(into: Set<Need>()) { $0.formUnion($1.needs) }
    let picture = Picture(frame, in: arView)
    let readers = asking.compactMap { $0.reader(of: picture, frame.camera) }
    guard !readers.isEmpty else { return }
    busy = true

    queue.async { [weak self, handRequest, bodyRequest, personRequest] in
      var found = Found(started: CACurrentMediaTime())
      var requests: [VNRequest] = []
      if needs.contains(.hands) { requests.append(handRequest) }
      if needs.contains(.body) { requests.append(bodyRequest) }
      if needs.contains(.person) { requests.append(personRequest) }
      try? VNImageRequestHandler(cvPixelBuffer: picture.buffer, orientation: picture.turn).perform(requests)
      if needs.contains(.hands) { found.hands = handRequest.results ?? [] }
      if needs.contains(.body) { found.bodies = bodyRequest.results ?? [] }
      if needs.contains(.person) { found.person = PersonMask(personRequest)?.onScreen(picture) }
      let readings = readers.map { $0(found) }
      DispatchQueue.main.async {
        self?.busy = false
        readings.forEach { $0() }
      }
    }
  }
}

// Whoever needs something found.
protocol Watcher: AnyObject {
  var needs: Set<Seeing.Need> { get }
  // On the main thread, as a look starts: how what it finds will be read. nil: not this time.
  func reader(of picture: Picture, _ camera: ARCamera) -> Seeing.Reader?
}
