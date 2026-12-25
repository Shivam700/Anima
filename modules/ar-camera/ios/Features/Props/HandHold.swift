import ARKit
import RealityKit
import Vision

// What is in the hand that is raised, or burns on the head:
// - "fireball": the fireball (Fireball.swift) stands on the hand, placed in 3D at the hand's real distance.
//   Without a hand in view it dies down, and lights again when a hand comes back.
// - "headfire": the same fire, bigger, burning on top of the head (front camera).
// - "prop": a prop held in the hand's grip, the fingers in front of it (HandGrip.swift).
// Things on a hand that was named ("in my left hand") are BodyPins.swift's.
final class HandHold: Watcher {
  // What there is to hold. The same again changes nothing.
  struct Wanted: Equatable {
    let prop: String  // empty: none
    let fireball: Bool
    let headfire: Bool
    let rear: Bool  // the other camera has another world: what was where in this one means nothing there
    init(effects: [String], prop: String, rear: Bool) {
      self.rear = rear
      self.prop = effects.contains("prop") ? prop : ""
      fireball = self.prop.isEmpty && effects.contains("fireball")
      headfire = self.prop.isEmpty && effects.contains("headfire")
    }
  }
  let wanted: Wanted
  private weak var arView: ARView?
  var handSize: Float  // "bigger", "smaller": of what is in the hand
  var wearsPlum = false  // fire on the head burns higher up on Plum's, which is taller
  // Where the person's face is, while it is seen: a blade keeps off it.
  var face: () -> SIMD3<Float>? = { nil }
  private var inHand: Bool { wanted.fireball || !wanted.prop.isEmpty }
  private let hangProp: Bool

  private let root = AnchorEntity(world: .zero)
  private let bag = Entity()  // a carried bag, which hangs below the hand
  private var fire: Fireball?  // told where the hand is
  private var held: HeldProp?  // a prop in the grip
  private var ballPosition: SIMD3<Float>?
  private var lastHandSeen: TimeInterval = 0
  private var lastPalm: CGPoint?
  private var lastFaceSeen: TimeInterval = 0
  private var heldSide: Float = 0  // which hand holds the prop, by Vision's looks so far: 1 right, -1 left
  // Hands that have something of their own on them (BodyPins.swift): not for what is held here.
  var takenHands: [SIMD3<Float>] = []
  var isHolding: Bool { inHand && CACurrentMediaTime() - lastHandSeen < 1 }

  // Since the last report: hand detections, and the time they took.
  private(set) var hands = 0
  private(set) var visionMs: Double = 0
  // How loading the held prop went (dev stats).
  private(set) var propStatus = ""

  init(arView: ARView, _ wanted: Wanted, fire: Fireball?, handSize: Float) {
    self.arView = arView
    self.wanted = wanted
    self.handSize = handSize
    self.fire = wanted.fireball || wanted.headfire ? fire : nil
    // "…#hang": carried, not held up (a bag hangs below the hand, the arm down or up).
    hangProp = wanted.prop.hasSuffix("#hang")
    guard inHand else { return }
    if !wanted.prop.isEmpty {
      // "…#hold=loops": how it is held.
      let parts = wanted.prop.components(separatedBy: "#hold=")
      if hangProp { loadBag(String(wanted.prop.dropLast(5))) } else { loadHeld(parts[0], Hold(rawValue: parts.count > 1 ? parts[1] : "") ?? .auto) }
    }
    bag.isEnabled = false
    root.addChild(bag)
    arView.scene.addAnchor(root)
  }

  // Taking over from what was there before: the fireball stays in the same hand.
  func takeFire(from old: HandHold) {
    if fire != nil, old.fire != nil {
      ballPosition = old.ballPosition
      lastHandSeen = old.lastHandSeen
      lastPalm = old.lastPalm
      lastFaceSeen = old.lastFaceSeen
    }
    old.fire = nil
  }

  func remove() { root.removeFromParent() }

  func resetCounts() {
    hands = 0
    visionMs = 0
  }

  // Fire on the head.
  func update(face anchor: ARFaceAnchor) {
    guard anchor.isTracked else { return }
    // Also without fire on the head: whoever takes the fire over from here goes by it.
    lastFaceSeen = CACurrentMediaTime()
    guard wanted.headfire else { return }
    // From the middle of the face up to the top of the hair, whichever way the head leans.
    // And back from the face to the crown, or it slides over the forehead as the head turns.
    let spot = anchor.transform * SIMD4<Float>(wearsPlum ? PlumHead.crown : [0, 0.18, -0.07], 1)
    fire?.hold(at: SIMD3(spot.x, spot.y, spot.z), scale: wearsPlum ? 2.2 : 1.8)
  }

  // MARK: - Its pictures

  private func loadHeld(_ uri: String, _ hold: Hold) {
    let held = HeldProp()
    self.held = held
    root.addChild(held.root)
    if PropModel.isModel(uri) {
      propStatus = held.load(model: uri) ? "ready (3D, \(uri))" : "failed: no \(uri)"
      return
    }
    propStatus = "loading"
    PictureMaterial.load(uri, eyeHoles: false, lift: true) { [weak self] result in
      guard let self else { return }
      switch result {
      case .failure(let why): self.propStatus = "failed: " + why.message
      case .success(let (art, material)):
        held.load(art, material, hold: hold)
        self.propStatus = "ready (\(Int(art.solid * 100))% solid, \(art.width)x\(art.height), \(hold.rawValue))"
      }
    }
  }

  // The picture of a carried bag, its long side about 14 cm, its top edge at the hand.
  private func loadBag(_ uri: String) {
    propStatus = "loading"
    PictureMaterial.load(uri, eyeHoles: false, lift: true) { [weak self] result in
      guard let self else { return }
      guard case .success(let (art, material)) = result else {
        if case .failure(let why) = result { self.propStatus = "failed: " + why.message }
        return
      }
      self.propStatus = "ready (\(Int(art.solid * 100))% solid, \(art.width)x\(art.height))"
      let long: Float = 0.14, aspect = Float(art.height) / Float(art.width)
      let width = aspect > 1 ? long / aspect : long, height = width * aspect
      let card = ModelEntity(mesh: .generatePlane(width: width, height: height), materials: [material])
      card.position = [0, -height / 2 + 0.01, 0]
      self.bag.addChild(card)
    }
  }

  // Turns the held thing to face the camera, upright (a flat card is only drawn from the front).
  private func faceCamera() {
    guard let arView, let at = ballPosition else { return }
    let toCamera = simd_normalize(arView.cameraTransform.translation - at)
    let worldUp = SIMD3<Float>(0, 1, 0)
    let up = simd_normalize(worldUp - simd_dot(worldUp, toCamera) * toCamera)
    bag.orientation = simd_quatf(simd_float3x3(columns: (simd_cross(up, toCamera), up, toCamera)))
  }

  // MARK: - The hands (found by Seeing.swift)

  // The person's outline trims the fingers in front of a prop. Over a paw there are none.
  var needs: Set<Seeing.Need> { !inHand ? [] : held == nil || overBody != nil ? [.hands] : [.hands, .person] }

  func reader(of picture: Picture, _ camera: ARCamera) -> Seeing.Reader? {
    guard let arView else { return nil }
    let hang = hangProp, tray = fire != nil, grips = held != nil
    let sky = Picture.sky(in: arView)
    // How much a hand points up: 1 straight up, -1 hanging straight down.
    func lift(_ up: CGPoint) -> CGFloat { (up.x * sky.x + up.y * sky.y) / max(hypot(up.x, up.y), 1) }
    // The hand that had it last (screen points): it stays in that hand while that hand is seen.
    let lastPalm = CACurrentMediaTime() - lastHandSeen < 0.5 ? self.lastPalm : nil
    let heldSide = lastPalm == nil ? 0 : self.heldSide
    let taken = takenHands.compactMap { arView.project($0) }
    let image = picture.size, viewSize = picture.view

    return { [weak self] seen in
      let person = grips ? seen.person : nil
      // Vision: normalized, origin bottom-left. ARKit display transform: origin top-left.
      func toView(_ p: CGPoint) -> CGPoint {
        let n = CGPoint(x: p.x, y: 1 - p.y).applying(picture.display)
        return CGPoint(x: n.x * viewSize.width, y: n.y * viewSize.height)
      }
      var found: (palm: CGPoint, up: CGPoint, depth: Float, seen: HandSeen)?
      var near: (palm: CGPoint, up: CGPoint, depth: Float, seen: HandSeen, distance: CGFloat)?
      for hand in seen.hands {
        let joints = hand.joints
        let points = joints.mapValues { (location: Picture.unturn($0.location, picture.turn), confidence: $0.confidence) }
        guard let wrist = points[.wrist], let middle = points[.middleMCP],
              wrist.confidence > 0.3, middle.confidence > 0.3 else { continue }
        let palmNames: [VNHumanHandPoseObservation.JointName] = [.wrist, .indexMCP, .middleMCP, .ringMCP, .littleMCP]
        let palmJoints = palmNames.compactMap { points[$0] }.filter { $0.confidence > 0.3 }.map(\.location)
        if palmJoints.count >= 4 {
          let cx = palmJoints.map(\.x).reduce(0, +) / CGFloat(palmJoints.count)
          let cy = palmJoints.map(\.y).reduce(0, +) / CGFloat(palmJoints.count)
          let palm = toView(CGPoint(x: cx, y: cy))
          if taken.contains(where: { hypot($0.x - palm.x, $0.y - palm.y) < viewSize.width * 0.15 }) { continue }
          let wristView = toView(wrist.location), middleView = toView(middle.location)
          // "Up" from the palm: from the wrist toward the knuckles, so the ball sits over the palm
          // whichever way the hand is turned.
          let up = CGPoint(x: middleView.x - wristView.x, y: middleView.y - wristView.y)
          // Distance from the camera: a palm (wrist to middle knuckle) is about 8.5 cm long.
          let lengthPx = hypot((wrist.location.x - middle.location.x) * image.width,
                               (wrist.location.y - middle.location.y) * image.height)
          var perMetre = lengthPx / 0.085
          // A palm held up like a tray points at the camera and looks short, so it would seem far
          // away. For the fireball the knuckles count too: index to little is about 6 cm.
          if tray || grips, let index = points[.indexMCP], let little = points[.littleMCP], index.confidence > 0.3, little.confidence > 0.3 {
            let across = hypot((index.location.x - little.location.x) * image.width,
                               (index.location.y - little.location.y) * image.height)
            perMetre = max(perMetre, across / 0.06)
          }
          let shape = HandSeen(joints, looksRight: hand.chirality == .right, flipped: picture.flipped, person: person, toView: picture.onScreen)
          let depth = min(1.2, max(0.15, picture.focal / Float(max(perMetre, 1))))
          // A hand with its fingers pointing down is hanging by the side, not holding anything.
          let pointingDown = lift(up) <= -0.5
          if let lastPalm {
            let d = hypot(palm.x - lastPalm.x, palm.y - lastPalm.y)
            // A prop never hops to the other hand when its own drops out of the picture.
            let other = grips && abs(heldSide) > 0.4 && (heldSide > 0) != shape.looksRight
            if d < viewSize.width * (other ? 0.1 : 0.25), near == nil || d < near!.distance { near = (palm, up, depth, shape, d) }
          }
          // A carried bag hangs from a lowered hand (preferred); anything else needs a raised one.
          if hang {
            let foundDown = found.map { lift($0.up) <= -0.5 } ?? false
            if found == nil || (pointingDown && !foundDown) { found = (palm, up, depth, shape) }
            continue
          }
          // The fireball takes any hand there is.
          guard !pointingDown || tray else { continue }
          // Of two raised hands, the higher one.
          func height(_ p: CGPoint) -> CGFloat { p.x * sky.x + p.y * sky.y }
          if found == nil || height(palm) > height(found!.palm) { found = (palm, up, depth, shape) }
        }
      }
      if grips, lastPalm != nil { found = nil }
      if let near, hang || tray || lift(near.up) > -0.5 { found = (near.palm, near.up, near.depth, near.seen) }
      let ms = (CACurrentMediaTime() - seen.started) * 1000
      return {
        guard let self else { return }
        self.visionMs += ms
        if let found { self.hands += 1; self.lastPalm = found.palm; self.place(found.palm, found.up, found.depth, found.seen, sky) }
      }
    }
  }

  // Plum's body, while it is worn: what is in the hand goes in front of the paw.
  weak var overBody: PlumBody?

  private func place(_ palm: CGPoint, _ up: CGPoint, _ seenDepth: Float, _ seen: HandSeen, _ sky: CGPoint) {
    guard let arView else { return }
    var depth = seenDepth
    if let overBody, let ray = arView.ray(through: palm) { depth = overBody.front(of: ray.origin + simd_normalize(ray.direction) * depth, depth) }
    if let held {
      // With a paw over the hand: only the hand under the paw that holds it.
      guard held.takes(arView.ray(through: palm).flatMap { overBody?.paw(at: $0.origin + $0.direction) }) else { return }
      if let at = held.update(seen, depth: depth, size: HeldProp.usual * handSize, sky: sky, face: face(), in: arView) {
        let side: Float = seen.looksRight ? 1 : -1
        heldSide = CACurrentMediaTime() - lastHandSeen > 0.5 ? side : heldSide + (side - heldSide) * 0.2
        ballPosition = at
        lastHandSeen = CACurrentMediaTime()
      }
      return
    }
    // The fireball stands on the hand (raised below), so the hand stays in view. A bag hangs a little below it.
    let reach: CGFloat = fire != nil ? 0 : 0.2
    let top = fire == nil ? 0 : CGFloat(HandSeen.top(seen.points, sky: [Float(sky.x), Float(sky.y)]))
    let target = CGPoint(x: palm.x + up.x * reach + sky.x * top, y: palm.y + up.y * reach + sky.y * top)
    guard let ray = arView.ray(through: target) else { return }
    let dir = simd_normalize(ray.direction)
    var p = ray.origin + dir * (depth - 0.03)
    // Real size next to the hand, a little bigger far away so it still shows.
    let fireScale = max(0.85, min(1.1, depth / 0.6)) * handSize
    if fire != nil { p.y += Fireball.radius * fireScale * 1.15 }
    if let old = ballPosition, simd_distance(old, p) < 0.25 {
      ballPosition = old + (p - old) * (fire == nil ? 0.35 : 0.55)
    } else {
      ballPosition = p
    }
    bag.position = ballPosition!
    let scale = max(0.6, min(1.6, depth / 0.4)) * handSize  // keep it about palm-sized as the hand moves away
    bag.scale = [scale, scale, scale]
    fire?.hold(at: ballPosition!, scale: fireScale)
    faceCamera()
    lastHandSeen = CACurrentMediaTime()
    bag.isEnabled = true
  }

  // Every rendered frame: what was in the hand goes away when no hand is in view.
  func tick() {
    let now = CACurrentMediaTime()
    if wanted.headfire, now - lastFaceSeen > 1 { fire?.lost() }
    guard inHand else { return }
    if let held, let arView, let at = held.follow(overBody, in: arView), held.root.isEnabled {
      // It is where the paw is, whether Vision sees the hand or not.
      ballPosition = at
      lastPalm = arView.project(at)
      lastHandSeen = now
    }
    held?.tick(gone: now - lastHandSeen)
    // The fireball is kept a little longer where it was: finding the hand can fail for a moment.
    guard now - lastHandSeen > (fire == nil ? 0.35 : 1) else { return }
    bag.isEnabled = false
    held?.root.isEnabled = false
    fire?.lost()
  }
}
