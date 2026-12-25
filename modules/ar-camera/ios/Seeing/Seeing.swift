import ARKit
import RealityKit
import Vision

// Finds what is in the camera's picture: the hands, the body and the person's outline.
// - The hands are looked for once in a picture, for everything that needs them there.
// - What else a watcher needs is found beside that, on a lane of its own: the fire in the raised hand never
//   waits for the body and the outline that a prop on a named hand needs. (Two things on named hands are one
//   watcher, BodyPins, and wait for each other.)
// - On every other camera frame, off the main thread, and a watcher is left out while its last look is still
//   running, so the picture never waits. Only what somebody needs is looked for.
final class Seeing {
  enum Need { case hands, body, person }

  struct Hand {
    let joints: [VNHumanHandPoseObservation.JointName: VNRecognizedPoint]
    let chirality: VNChirality
  }
  struct Found {
    let started: TimeInterval
    var hands: [Hand] = []
    var bodies: [VNHumanBodyPoseObservation] = []
    // How surely a point of the screen shows the person, 0 to 1. nil: not looked for, or not found.
    var person: ((SIMD2<Float>) -> Float)?
  }
  // Works out what was found, off the main thread; what it returns is then done on the main thread.
  typealias Reader = (Found) -> () -> Void

  // One look for the hands, waited for by everyone who needs it. `hands` is only read once it is `ready`.
  private final class HandLook {
    let ready = DispatchGroup()
    var hands: [Hand] = []
  }

  // One for each place in the list of watchers.
  private final class Lane {
    let queue = DispatchQueue(label: "anima.seeing.lane", qos: .userInteractive)
    let bodyRequest = VNDetectHumanBodyPoseRequest()
    let personRequest = PersonMask.request()
    var running = Running()  // main thread
  }
  private var lanes: [Lane] = []

  private final class HandFinder {
    let queue = DispatchQueue(label: "anima.seeing.hands", qos: .userInteractive)
    let request = VNDetectHumanHandPoseRequest()
    // Both hands: the raised one holds the fireball (not the one hanging by the side).
    init() { request.maximumHandCount = 2 }
  }
  private var handFinder = HandFinder()
  private var handsRunning = Running()
  private var frames = 0

  // Every camera frame, on the main thread. The same watcher always in the same place.
  func update(_ frame: ARFrame, in arView: ARView, for watchers: [Watcher?]) {
    frames += 1
    guard frames % 2 == 0 else { return }
    while lanes.count < watchers.count { lanes.append(Lane()) }
    let asking = zip(lanes, watchers).compactMap { lane, watcher -> (lane: Lane, watcher: Watcher, needs: Set<Need>)? in
      guard !lane.running.isBusy, let watcher else { return nil }
      let needs = watcher.needs
      return needs.isEmpty || (needs.contains(.hands) && handsRunning.isBusy) ? nil : (lane: lane, watcher: watcher, needs: needs)
    }
    guard !asking.isEmpty else { return }
    let picture = Picture(frame, in: arView), started = CACurrentMediaTime()
    let readers = asking.compactMap { one in
      one.watcher.reader(of: picture, frame.camera).map { (lane: one.lane, needs: one.needs, read: $0) }
    }
    let look = readers.contains { $0.needs.contains(.hands) } ? findHands(in: picture) : nil

    for (given, needs, read) in readers {
      var lane = given
      let number: Int
      switch lane.running.start() {
      case .wait: continue
      case .go(let n): number = n
      case .afresh(let n):
        number = n
        let new = Lane()
        new.running = lane.running
        if let i = lanes.firstIndex(where: { $0 === given }) { lanes[i] = new }
        lane = new
      }
      lane.queue.async { [lane] in
        var found = Found(started: started)
        var requests: [VNRequest] = []
        if needs.contains(.body) { requests.append(lane.bodyRequest) }
        if needs.contains(.person) { requests.append(lane.personRequest) }
        if !requests.isEmpty {
          try? VNImageRequestHandler(cvPixelBuffer: picture.buffer, orientation: picture.turn).perform(requests)
        }
        if needs.contains(.body) { found.bodies = lane.bodyRequest.results ?? [] }
        if needs.contains(.person) { found.person = PersonMask(lane.personRequest)?.onScreen(picture) }
        if needs.contains(.hands), let look {
          // Not for good: a look for the hands can hang.
          if look.ready.wait(timeout: .now() + 10) == .success { found.hands = look.hands }
        }
        let reading = read(found)
        DispatchQueue.main.async {
          if lane.running.ended(number) { reading() }
        }
      }
    }
  }

  private func findHands(in picture: Picture) -> HandLook {
    let look = HandLook()
    let number: Int
    switch handsRunning.start() {
    case .wait: return look
    case .go(let n): number = n
    case .afresh(let n):
      number = n
      handFinder = HandFinder()
    }
    look.ready.enter()
    handFinder.queue.async { [weak self, handFinder] in
      try? VNImageRequestHandler(cvPixelBuffer: picture.buffer, orientation: picture.turn).perform([handFinder.request])
      look.hands = (handFinder.request.results ?? []).compactMap { hand in
        (try? hand.recognizedPoints(.all)).map { Hand(joints: $0, chirality: hand.chirality) }
      }
      look.ready.leave()
      DispatchQueue.main.async { _ = self?.handsRunning.ended(number) }
    }
    return look
  }
}

// Whoever needs something found.
protocol Watcher: AnyObject {
  var needs: Set<Seeing.Need> { get }
  // On the main thread, as a look starts: how what it finds will be read. nil: not this time.
  func reader(of picture: Picture, _ camera: ARCamera) -> Seeing.Reader?
}
