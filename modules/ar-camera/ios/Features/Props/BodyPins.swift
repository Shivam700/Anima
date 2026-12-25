import ARKit
import RealityKit
import Vision

// One thing put on the person by voice: fire, or a prop's picture, on a named part of the body.
struct Pin: Decodable, Equatable {
  let id: String
  var place: String  // a name in `BodyPins.fits`
  let thing: String  // "fire", or the picture's file:// URI
  let colors: String  // the fire's, "core,start,end" in hex; empty = natural
  let size: Float  // 1 = the usual size for that part of the body
  var hold: String?  // how a picture is held in a hand: a `Hold` (HandGrip.swift)
  var grip: Hold { hold.flatMap { Hold(rawValue: $0) } ?? .auto }
}

// Things on any part of the body, any number at once. Every part has a place in one table; what is
// put there never matters. Where the parts are:
// - Front camera: head and face parts from ARKit's face. The rest from Vision's body pose, at about
//   the face's distance; in a close selfie, where it finds no shoulders, they are worked out from the
//   face (shoulders, neck, chest, stomach).
// - Back camera: everything from Vision's body pose, the distance from the person's proportions.
// - Hands: Vision's hand pose, left and right. A picture there is held in the grip (HandGrip.swift).
// Left and right: the front camera's picture is a mirror, so the person's left hand is on the left of
// it, where a person facing the camera has their right one. In here everything goes by how it looks in
// the picture; the names are changed over on the way in (`set`) and out (`state`).
final class BodyPins: Watcher {
  private struct Fit {
    var fire: Float = 1  // the flames' size, 1 = as in the hand
    var card: Float = 0.14  // a picture's long side, metres
    var raise: Float = 0  // a picture sits this much higher, metres
    var stands = false  // things stand on it; otherwise they sit in the middle of it
    var ofFace = false  // turns with the head
    var face: SIMD3<Float>?  // from the middle of the face: x to the right of the picture, y up, z forward
  }

  private static let fits: [String: Fit] = [
    "head": Fit(fire: 1.8, card: 0.2, raise: 0.03, stands: true, ofFace: true, face: [0, 0.11, -0.07]),
    "forehead": Fit(fire: 0.7, card: 0.07, ofFace: true, face: [0, 0.07, 0.05]),
    "eyes": Fit(fire: 0.8, card: 0.15, ofFace: true, face: [0, 0.03, 0.05]),
    "leftEye": Fit(fire: 0.4, card: 0.05, ofFace: true, face: [0.032, 0.03, 0.04]),
    "rightEye": Fit(fire: 0.4, card: 0.05, ofFace: true, face: [-0.032, 0.03, 0.04]),
    "nose": Fit(fire: 0.5, card: 0.05, ofFace: true, face: [0, 0, 0.07]),
    "mouth": Fit(fire: 0.6, card: 0.08, ofFace: true, face: [0, -0.045, 0.06]),
    "chin": Fit(fire: 0.6, card: 0.08, ofFace: true, face: [0, -0.085, 0.045]),
    "leftCheek": Fit(fire: 0.5, card: 0.05, ofFace: true, face: [0.045, -0.015, 0.045]),
    "rightCheek": Fit(fire: 0.5, card: 0.05, ofFace: true, face: [-0.045, -0.015, 0.045]),
    "leftEar": Fit(fire: 0.6, card: 0.06, ofFace: true, face: [0.078, 0.005, -0.03]),
    "rightEar": Fit(fire: 0.6, card: 0.06, ofFace: true, face: [-0.078, 0.005, -0.03]),
    "neck": Fit(fire: 1, card: 0.12),
    "leftShoulder": Fit(fire: 1.4, card: 0.16, stands: true),
    "rightShoulder": Fit(fire: 1.4, card: 0.16, stands: true),
    "chest": Fit(fire: 1.8, card: 0.2),
    "stomach": Fit(fire: 1.8, card: 0.2),
    "leftElbow": Fit(fire: 1.2, card: 0.12), "rightElbow": Fit(fire: 1.2, card: 0.12),
    "leftWrist": Fit(fire: 0.9, card: 0.08), "rightWrist": Fit(fire: 0.9, card: 0.08),
    "hand": Fit(fire: 1, card: 0.14, stands: true),  // whichever is seen
    "leftHand": Fit(fire: 1, card: 0.14, stands: true), "rightHand": Fit(fire: 1, card: 0.14, stands: true),
    "leftHip": Fit(fire: 1.4, card: 0.14), "rightHip": Fit(fire: 1.4, card: 0.14),
    "leftKnee": Fit(fire: 1.4, card: 0.14), "rightKnee": Fit(fire: 1.4, card: 0.14),
    "leftFoot": Fit(fire: 1.4, card: 0.16), "rightFoot": Fit(fire: 1.4, card: 0.16),
  ]
  private static let joints: [(String, VNHumanBodyPoseObservation.JointName)] = [
    ("leftShoulder", .leftShoulder), ("rightShoulder", .rightShoulder), ("leftElbow", .leftElbow), ("rightElbow", .rightElbow),
    ("leftWrist", .leftWrist), ("rightWrist", .rightWrist), ("leftHip", .leftHip), ("rightHip", .rightHip),
    ("leftKnee", .leftKnee), ("rightKnee", .rightKnee), ("leftFoot", .leftAnkle), ("rightFoot", .rightAnkle),
    ("neck", .neck), ("hips", .root), ("nose", .nose), ("leftEye", .leftEye), ("rightEye", .rightEye),
    ("leftEar", .leftEar), ("rightEar", .rightEar),
  ]

  // Something worn: its fire, or its picture on a card.
  private final class Item {
    var pin: Pin
    var fire: Fireball?
    let anchor = AnchorEntity(world: .zero)
    let card = ModelEntity()
    // In a hand: the same picture in the grip, and where the hand was when it was last placed.
    let held = HeldProp()
    var model: PropModel?  // a 3D one, for the other parts of the body
    var heldFrom: SIMD3<Float>?
    var heldSeen: TimeInterval = 0
    var inHand: Bool { fire == nil && (pin.place == "hand" || pin.place.hasSuffix("Hand")) }
    var aspect: Float = 0  // of the picture, 0 until it is ready
    var failed = false
    var solid = false  // its card leaves a depth
    var at: SIMD3<Float>?
    // The person's head, which hides the far side of a crown.
    let head = ModelEntity(mesh: .generateSphere(radius: 1), materials: [OcclusionMaterial()])
    init(_ pin: Pin) {
      self.pin = pin
      head.isEnabled = false
    }
  }

  private weak var arView: ARView?
  private let rear: Bool
  private var onPlum = false  // Plum's head is on: things sit on it, not on the face inside it
  // Plum's body, while it is worn: things sit on its fur, not on the person inside.
  weak var overBody: PlumBody?
  // A character's body is asked for, also while it isn't there yet or is lost for a moment.
  var bodyWorn = false
  private var items: [Item] = []
  private var leaving: [Fireball] = []  // taken off or thrown: they die down on their own
  private var spots: [String: (at: SIMD3<Float>, seen: TimeInterval)] = [:]
  private var face: (transform: simd_float4x4, seen: TimeInterval)?
  // How far the top of each hand is above the middle of its palm, metres: fire stands there.
  private var tops: [String: Float] = [:]

  init(arView: ARView, rear: Bool) {
    self.arView = arView
    self.rear = rear
  }

  // The things to wear, as JSON. What was there already stays as it is, moves or changes size.
  func set(_ json: String) {
    guard let arView else { return }
    var pins = (json.data(using: .utf8).flatMap { try? JSONDecoder().decode([Pin].self, from: $0) }) ?? []
    for i in pins.indices { pins[i].place = mirrored(pins[i].place) }
    for item in items where !pins.contains(where: { $0.id == item.pin.id && $0.thing == item.pin.thing }) { drop(item) }
    items = pins.compactMap { pin in
      guard Self.fits[pin.place] != nil else { return nil }
      let old = items.first { $0.pin.id == pin.id && $0.pin.thing == pin.thing }
      let item = old ?? Item(pin)
      if let old, old.pin.place != pin.place { old.at = nil; old.heldFrom = nil; old.held.forget() }
      if let old, old.pin.hold != pin.hold { old.held.hold(as: pin.grip) }
      item.pin = pin
      if pin.thing == "fire" {
        if item.fire == nil { item.fire = Fireball(arView: arView) }
        item.fire?.light(pin.colors)
      } else if old == nil {
        item.card.isEnabled = false
        item.anchor.addChild(item.card)
        item.anchor.addChild(item.held.root)
        arView.scene.addAnchor(item.anchor)
        if PropModel.isModel(pin.thing) {
          item.model = PropModel.make(pin.thing)
          item.failed = item.model == nil || !item.held.load(model: pin.thing)
          if let model = item.model {
            model.entity.isEnabled = false
            item.anchor.addChild(model.entity)
            item.anchor.addChild(item.head)
            item.aspect = 1
          }
          return item
        }
        PictureMaterial.load(pin.thing, eyeHoles: false, lift: true) { [weak item] result in
          guard let item else { return }
          guard case .success(let (art, material)) = result else { item.failed = true; return }
          item.aspect = Float(art.height) / Float(art.width)
          item.card.model = ModelComponent(mesh: .generatePlane(width: 1, height: 1), materials: [material])
          item.held.load(art, material, hold: item.pin.grip)
        }
      }
      return item
    }
  }

  // The person's own left and right <-> how it looks in the picture.
  private func mirrored(_ place: String) -> String { rear ? place : Self.otherSide(place) }
  private static func otherSide(_ place: String) -> String {
    if place.hasPrefix("left") { return "right" + place.dropFirst(4) }
    if place.hasPrefix("right") { return "left" + place.dropFirst(5) }
    return place
  }

  private func drop(_ item: Item) {
    item.anchor.removeFromParent()
    if let fire = item.fire {
      fire.putOut()
      leaving.append(fire)
    }
  }

  func remove() {
    items.forEach { $0.anchor.removeFromParent(); $0.fire?.remove() }
    leaving.forEach { $0.remove() }
    items = []
    leaving = []
  }

  // "Throw it": the fire put on last flies off. False without one.
  func throwLast() -> Bool {
    guard let fire = items.last(where: { $0.fire != nil })?.fire else { return false }
    fire.launch(clearOf: face.map { Self.position($0.transform) })
    return true
  }

  // For the dev stats, and for telling the person what to bring into the picture: "leftKnee:unseen".
  var state: String {
    let now = CACurrentMediaTime()
    return items.map { item in
      let place = mirrored(item.pin.place)
      if item.failed { return "\(place):failed" }
      guard let spot = spots[item.pin.place], now - spot.seen < 1 else { return "\(place):unseen" }
      return "\(place):on"
    }.joined(separator: " ")
  }

  // MARK: - Where the body is

  func update(face anchor: ARFaceAnchor, plum: PlumHead?) {
    guard anchor.isTracked, !items.isEmpty else { return }
    let now = CACurrentMediaTime()
    face = (anchor.transform, now)
    onPlum = plum?.isOn == true
    for (name, fit) in Self.fits {
      guard var offset = fit.face else { continue }
      if onPlum, let spot = plum?.spot(name) {
        put(name, spot, now)
        continue
      }
      // ARKit knows where each eye is.
      if name == "leftEye" || name == "rightEye" {
        let eyes = [Self.position(anchor.leftEyeTransform), Self.position(anchor.rightEyeTransform)]
        if let eye = eyes.first(where: { ($0.x > 0) == (name == "leftEye") }) { offset = eye + [0, 0, 0.015] }
      }
      let p = anchor.transform * SIMD4<Float>(offset, 1)
      put(name, [p.x, p.y, p.z], now)
    }
    if let overBody {
      for (name, fit) in Self.fits where !fit.ofFace { if let spot = overBody.spot(name) { put(name, spot, now) } }
    } else {
      guessBody(from: Self.position(anchor.transform), now)
    }
  }

  // From the face alone, for what Vision hasn't found in the last half second. A person's shoulders
  // face the phone more or less, whichever way they turn their head.
  private func guessBody(from head: SIMD3<Float>, _ now: TimeInterval) {
    guard let eye = arView?.cameraTransform.translation else { return }
    var toCamera = eye - head
    toCamera.y = 0
    guard simd_length(toCamera) > 0.05 else { return }
    toCamera = simd_normalize(toCamera)
    let left = simd_cross(SIMD3<Float>(0, 1, 0), toCamera)
    let guesses: [(String, SIMD3<Float>)] = [
      ("neck", [0, -0.15, -0.02]), ("leftShoulder", [0.18, -0.18, -0.05]), ("rightShoulder", [-0.18, -0.18, -0.05]),
      ("chest", [0, -0.32, 0]), ("stomach", [0, -0.52, 0.02]),
    ]
    for (name, o) in guesses {
      if let known = measured[name], now - known < 0.5 { continue }
      var p = head + left * o.x + toCamera * o.z
      p.y += o.y
      put(name, p, now)
    }
  }
  private var measured: [String: TimeInterval] = [:]  // when Vision last found it

  // Vision's reading is a little unsteady: each one moves the spot part of the way.
  private func put(_ name: String, _ p: SIMD3<Float>, _ now: TimeInterval) {
    let steady: Float = Self.fits[name]?.ofFace == true && !rear ? 1 : 0.45
    if let old = spots[name], now - old.seen < 0.5, simd_distance(old.at, p) < 0.3 {
      spots[name] = (old.at + (p - old.at) * steady, now)
    } else {
      spots[name] = (p, now)
    }
  }

  // Only what something is worn on is looked for (Seeing.swift).
  private var wantHands: Bool {
    items.contains { $0.pin.place.lowercased().hasSuffix("hand") || $0.pin.place.hasSuffix("Wrist") }
  }
  // The body also says which hand is the left one. Not with a character's body on, which has joints and paws of its
  // own: looking for a second one only warms the phone, and its first look can hold up all the others for seconds.
  private var wantBody: Bool {
    !bodyWorn && items.contains { $0.pin.place != "hand" && (rear || Self.fits[$0.pin.place]?.ofFace == false) }
  }
  var needs: Set<Seeing.Need> {
    var needs: Set<Seeing.Need> = []
    if wantHands { needs.insert(.hands) }
    if wantBody { needs.insert(.body) }
    // To trim the fingers in front of it. Over a paw there are none.
    if overBody == nil, items.contains(where: { $0.inHand }) { needs.insert(.person) }
    return needs
  }

  func reader(of picture: Picture, _ camera: ARCamera) -> Seeing.Reader? {
    let needs = self.needs, image = picture.size, focal = picture.focal, turn = picture.turn, flipped = picture.flipped
    let display = picture.display, view = picture.view
    let faceDepth = face.flatMap { CACurrentMediaTime() - $0.seen < 1 ? Self.depth(of: Self.position($0.transform), from: camera) : nil }

    return { [weak self] found in
      let person = needs.contains(.person) ? found.person : nil
      // In pixels of the camera's own picture, from its bottom left.
      func pixels(_ p: CGPoint) -> SIMD2<Float> {
        let q = Picture.unturn(p, turn)
        return [Float(q.x * image.width), Float(q.y * image.height)]
      }
      var body: [String: SIMD2<Float>] = [:]
      // The biggest person: the one in front.
      for person in needs.contains(.body) ? found.bodies : [] {
        guard let points = try? person.recognizedPoints(.all) else { continue }
        var found: [String: SIMD2<Float>] = [:]
        for (name, joint) in Self.joints { if let p = points[joint], p.confidence > 0.35 { found[name] = pixels(p.location) } }
        if Self.spread(found) > Self.spread(body) { body = found }
      }
      // Hands: the palm, and how far away (a palm is about 8.5 cm long and its knuckles 6 cm wide).
      var hands: [(palm: SIMD2<Float>, wrist: SIMD2<Float>, depth: Float, left: Bool, seen: HandSeen)] = []
      for hand in needs.contains(.hands) ? found.hands : [] {
        let points = hand.joints
        func at(_ j: VNHumanHandPoseObservation.JointName) -> SIMD2<Float>? {
          points[j].flatMap { $0.confidence > 0.3 ? pixels($0.location) : nil }
        }
        // The wrist is often cut off by the edge of the picture: the knuckles alone will do.
        let index = at(.indexMCP), middle = at(.middleMCP), little = at(.littleMCP), wrist = at(.wrist)
        let knuckles = [index, middle, at(.ringMCP), little].compactMap { $0 }
        guard knuckles.count >= (wrist == nil ? 3 : 1) else { continue }
        let palm = knuckles + [wrist].compactMap { $0 }
        var perMetre: Float = 0
        if let wrist { perMetre = simd_distance(wrist, middle ?? knuckles[0]) / 0.085 }
        if let index, let little { perMetre = max(perMetre, simd_distance(index, little) / 0.06) }
        // Three knuckles in a row are two thirds of that at least.
        if perMetre == 0 { perMetre = simd_distance(knuckles[0], knuckles[knuckles.count - 1]) / 0.04 }
        let middleOfPalm = palm.reduce(.zero, +) / Float(palm.count)
        let seen = HandSeen(points, looksRight: hand.chirality == .right, flipped: flipped, person: person, toView: picture.onScreen)
        let depth = min(3, max(0.15, focal / max(perMetre, 1)))
        hands.append((middleOfPalm, wrist ?? middleOfPalm, depth, hand.chirality == .left, seen))
      }
      // Which hand is which: the nearer wrist of the body when both are seen, or the one it is at, else
      // Vision's own guess.
      let l = body["leftWrist"], r = body["rightWrist"]
      for i in hands.indices {
        let toLeft = l.map { simd_distance(hands[i].wrist, $0) }, toRight = r.map { simd_distance(hands[i].wrist, $0) }
        let near = 0.08 * focal / hands[i].depth  // 8 cm
        if let toLeft, let toRight { hands[i].left = toLeft < toRight }
        else if let toLeft, toLeft < near { hands[i].left = true }
        else if let toRight, toRight < near { hands[i].left = false }
      }
      if hands.count == 2, hands[0].left == hands[1].left {
        // Two hands are never both left: the one further to the person's left is.
        let across = Self.across(body, turn)
        let first = simd_dot(hands[0].palm - hands[1].palm, across) > 0
        hands[0].left = first
        hands[1].left = !first
      }
      if flipped {
        body = Dictionary(uniqueKeysWithValues: body.map { (Self.otherSide($0.key), $0.value) })
        for i in hands.indices { hands[i].left.toggle() }
      }
      let seen = body, seenHands = hands
      return {
        guard let self else { return }
        self.place(body: seen, hands: seenHands, focal: focal, faceDepth: faceDepth) { p in
          let n = CGPoint(x: CGFloat(p.x) / image.width, y: 1 - CGFloat(p.y) / image.height).applying(display)
          return CGPoint(x: n.x * view.width, y: n.y * view.height)
        }
      }
    }
  }

  // The way to the person's left in the camera's picture.
  private static func across(_ body: [String: SIMD2<Float>], _ turn: CGImagePropertyOrientation) -> SIMD2<Float> {
    if let l = body["leftShoulder"], let r = body["rightShoulder"], simd_distance(l, r) > 1 { return simd_normalize(l - r) }
    // Facing the camera, their left is to the right in the upright picture.
    let a = Picture.unturn(CGPoint(x: 1, y: 0.5), turn), b = Picture.unturn(CGPoint(x: 0, y: 0.5), turn)
    return [Float(a.x - b.x), Float(a.y - b.y)]
  }

  private static func spread(_ body: [String: SIMD2<Float>]) -> Float {
    guard let first = body.values.first else { return -1 }
    var low = first, high = first
    for p in body.values { low = simd_min(low, p); high = simd_max(high, p) }
    return simd_distance(low, high)
  }

  private func place(body: [String: SIMD2<Float>], hands: [(palm: SIMD2<Float>, wrist: SIMD2<Float>, depth: Float, left: Bool, seen: HandSeen)],
                     focal: Float, faceDepth: Float?, toView: (SIMD2<Float>) -> CGPoint) {
    guard let arView else { return }
    let now = CACurrentMediaTime()
    let camera = arView.cameraTransform
    let ahead = camera.rotation.act([0, 0, -1])
    // A point of the picture, at a distance in front of the camera.
    func world(_ p: SIMD2<Float>, _ depth: Float) -> SIMD3<Float>? {
      guard let ray = arView.ray(through: toView(p)) else { return nil }
      let way = simd_normalize(ray.direction), cos = simd_dot(way, ahead)
      return cos > 0.2 ? ray.origin + way * (depth / cos) : nil
    }
    // How far away the body is: behind the face a little, or from its proportions (shoulders 36 cm
    // apart, neck to hips 50 cm, 6 cm between the eyes; turning only makes them look shorter).
    var depth = faceDepth.map { $0 + 0.05 }
    if depth == nil {
      func perMetre(_ a: String, _ b: String, _ metres: Float) -> Float {
        guard let p = body[a], let q = body[b] else { return 0 }
        return simd_distance(p, q) / metres
      }
      let scale = max(perMetre("leftShoulder", "rightShoulder", 0.36), perMetre("neck", "hips", 0.5), perMetre("leftEye", "rightEye", 0.063))
      if scale > 0 { depth = min(6, max(0.3, focal / scale)) }
    }
    func found(_ name: String, _ p: SIMD3<Float>) {
      measured[name] = now
      put(name, p, now)
    }
    if let depth, overBody == nil {
      for (name, p) in body where name != "hips" {
        // On the front camera ARKit's face is better than Vision's.
        if !rear, Self.fits[name]?.ofFace == true { continue }
        if let at = world(p, depth) { found(name, at) }
      }
      let up = SIMD3<Float>(0, 1, 0)
      if let l = body["leftShoulder"], let r = body["rightShoulder"], let middle = world((l + r) / 2, depth) {
        // Down the body: toward the hips when they are seen, else straight down.
        let hips = body["hips"].flatMap { world($0, depth) }
        let down = hips.map { $0 - middle } ?? up * -0.5
        found("chest", middle + down * 0.3)
        found("stomach", middle + down * 0.72)
      }
      if rear, let l = body["leftEye"], let r = body["rightEye"], let eyes = world((l + r) / 2, depth) {
        found("eyes", eyes)
        found("forehead", eyes + up * 0.045)
        found("head", eyes + up * 0.09)
        found("mouth", eyes - up * 0.07)
        found("chin", eyes - up * 0.11)
        if let left = world(l, depth), let right = world(r, depth) {
          found("leftCheek", left - up * 0.045)
          found("rightCheek", right - up * 0.045)
        }
      }
    }
    // In front of the paw, when there is one.
    var hands = hands
    if let overBody {
      for i in hands.indices {
        guard let at = world(hands[i].palm, hands[i].depth) else { continue }
        hands[i].depth = overBody.front(of: at, hands[i].depth)
        if let paw = overBody.paw(at: at) { hands[i].left = paw == 0 }
      }
      // A hand Vision misses for a moment is where its paw is.
      for (paw, name) in ["leftHand", "rightHand"].enumerated() where items.contains(where: { $0.pin.place == name }) {
        guard now - (spots[name]?.seen ?? 0) > 0.15 || byPawLast.contains(name), !hands.contains(where: { $0.left == (paw == 0) }),
              let at = overBody.grip(paw)?.at else { byPawLast.remove(name); continue }
        found(name, at)
        byPawLast.insert(name)
      }
    }
    for item in items where item.fire == nil {
      if item.solid != (overBody != nil), item.card.model != nil {
        item.solid = overBody != nil
        HeldProp.solid(item.card, item.solid)
      }
    }
    // Either hand: the one it is in already, while that one is seen.
    let either = hands.compactMap { world($0.palm, $0.depth - 0.03) }
    let last = spots["hand"].flatMap { now - $0.seen < 1 ? $0.at : nil }
    if let at = last.map({ l in either.min { simd_distance($0, l) < simd_distance($1, l) } }) ?? either.first {
      // A prop never hops to the other hand when its own drops out of the picture.
      let holds = items.contains(where: { $0.inHand && $0.pin.place == "hand" })
      var hops = false
      if holds, let last = spots["hand"], now - last.seen < 0.5 { hops = simd_distance(last.at, at) > 0.2 }
      if !hops { found("hand", at) }
    }
    let palms = hands.map { world($0.palm, $0.depth - 0.03) }
    let used = sides(of: hands.map(\.left), at: palms, now)
    for (hand, isLeft) in zip(hands, used) {
      let side = isLeft ? "left" : "right"
      if let at = world(hand.palm, hand.depth - 0.03) {
        found(side + "Hand", at)
        // Screen points to metres, at the hand.
        if let above = arView.project(at + [0, 0.05, 0]), let here = arView.project(at) {
          let points = Float(hypot(above.x - here.x, above.y - here.y))
          let sky = Picture.sky(in: arView)
          let top = points > 1 ? HandSeen.top(hand.seen.points, sky: [Float(sky.x), Float(sky.y)]) * 0.05 / points : 0
          tops[side + "Hand"] = (tops[side + "Hand"] ?? top) * 0.6 + top * 0.4
          tops["hand"] = tops[side + "Hand"]
        }
      }
      if overBody == nil, let at = world(hand.wrist, hand.depth) { found(side + "Wrist", at) }
    }
    // Pictures in a hand sit in its grip.
    let paws = hands.map { hand in overBody.flatMap { body in world(hand.palm, hand.depth).flatMap(body.paw(at:)) } }
    for item in items where item.inHand && item.aspect > 0 {
      // With paws over the hands: the hand under the paw that holds it.
      let held = item.held.side.flatMap { side in paws.firstIndex { $0 == side } }
      guard let spot = spots[item.pin.place], spot.seen == now || held != nil else { continue }
      let nearest = item.held.side != nil ? held : item.pin.place == "hand"
        ? palms.indices.filter { palms[$0] != nil }.min { simd_distance(palms[$0]!, spot.at) < simd_distance(palms[$1]!, spot.at) }
        : used.firstIndex(of: item.pin.place == "leftHand")
      guard let index = nearest, item.held.takes(paws[index]) else { continue }
      let size = HeldProp.usual * item.pin.size
      guard item.held.update(hands[index].seen, depth: hands[index].depth, size: size, sky: Picture.sky(in: arView),
                             face: face.flatMap { now - $0.seen < 1 ? Self.position($0.transform) : nil }, in: arView) != nil
      else { continue }
      item.held.root.position = .zero
      item.heldFrom = spot.at
      item.heldSeen = now
    }
    // A hand Vision misses for a moment (a fist, moving fast, seen from the side): the end of that arm,
    // unless the hand that is seen is there.
    var byArm: [String] = []
    for side in ["left", "right"] {
      let name = side + "Hand"
      guard items.contains(where: { $0.pin.place == name }), let wrist = body[side + "Wrist"],
            now - (spots[name]?.seen ?? 0) > 0.15 || byArmLast.contains(name) else { continue }
      if used.contains(side == "left") { continue }
      let far = spots[name].flatMap { now - $0.seen < 1 ? simd_dot($0.at - camera.translation, ahead) : nil } ?? depth
      guard let far, far > 0.1 else { continue }
      // The palm is about a third of a forearm past the wrist.
      let palm = body[side + "Elbow"].map { wrist + (wrist - $0) * 0.33 } ?? wrist
      let near = 0.12 * focal / far  // 12 cm
      if hands.contains(where: { simd_distance($0.palm, palm) < near }) { continue }
      if let at = world(palm, far) {
        found(name, at)
        byArm.append(name)
      }
    }
    byArmLast = byArm
    note(hands.map(\.left), used, byArm, now)
  }
  private var byArmLast: [String] = []
  private var byPawLast: Set<String> = []

  // Development: each time a hand with something on it is lost or found, what was seen just then. Sent
  // with the stats, which start it afresh.
  private var changes = "", looks = 0, looksWithHand = 0
  var handLog: String { looks == 0 ? "" : "\(changes)hand looks \(looks), with a hand \(looksWithHand)" }
  func clearHandLog() { (changes, looks, looksWithHand) = ("", 0, 0) }
  private var handShown: [String: Bool] = [:]
  private func note(_ guessed: [Bool], _ used: [Bool], _ byArm: [String], _ now: TimeInterval) {
    func names(_ sides: [Bool]) -> String { sides.map { mirrored($0 ? "left" : "right") }.joined(separator: "+") }
    let worn = Set(items.map(\.pin.place)).filter { $0 == "leftHand" || $0 == "rightHand" }
    guard !worn.isEmpty else { return }
    looks += 1
    if !guessed.isEmpty { looksWithHand += 1 }
    for name in worn {
      let shown = spots[name].map { now - $0.seen < 0.3 } ?? false
      guard shown != handShown[name] else { continue }
      handShown[name] = shown
      changes += "\(mirrored(name)) \(shown ? "found" : "lost") (hands \(guessed.count), looked \(names(guessed)), used \(names(used)), by arm \(byArm.contains(name)), other hand holds \(handHolds)); "
    }
  }

  // Which hands are left ones. A single look often mixes them up, which put out a fire "on my left
  // hand" with that hand in full view: a hand keeps its side while it is followed, unless look after
  // look says otherwise. With something on one side only, and nothing held in the other, a hand seen
  // alone is the one meant.
  private func sides(of guessed: [Bool], at palms: [SIMD3<Float>?], _ now: TimeInterval) -> [Bool] {
    if guessed.count == 1, !handHolds {
      let worn = items.map(\.pin.place).filter { $0.hasSuffix("Hand") || $0.hasSuffix("Wrist") }
      let onLeft = worn.contains { $0.hasPrefix("left") }, onRight = worn.contains { $0.hasPrefix("right") }
      // Unless it is the other hand, seen beside this one until just now.
      let mine = spots[onLeft ? "leftHand" : "rightHand"], other = spots[onLeft ? "rightHand" : "leftHand"]
      let isOther = other.map { o -> Bool in
        guard let palm = palms[0], now - o.seen < 1, simd_distance(o.at, palm) < 0.2 else { return false }
        return mine.map { simd_distance($0.at, palm) > simd_distance(o.at, palm) + 0.05 } ?? true
      } ?? false
      if onLeft != onRight, !isOther { return [onLeft] }
    }
    let kept = followed(guessed, palms, now)
    doubt = kept == guessed ? max(0, doubt - 1) : doubt + 1
    guard doubt >= 12 else { return kept }
    doubt = 0
    for name in ["leftHand", "rightHand", "leftWrist", "rightWrist"] { spots[name] = nil }
    return guessed
  }
  private var doubt = 0
  // A hand holds the fireball or a prop (HandHold.swift), which are no pins.
  var handHolds = false
  // Hands with something of their own on them: what is held goes in the other one.
  var takenHands: [SIMD3<Float>] {
    let now = CACurrentMediaTime()
    return items.compactMap { item in
      guard item.pin.place == "leftHand" || item.pin.place == "rightHand" else { return nil }
      return spots[item.pin.place].flatMap { now - $0.seen < 0.5 ? $0.at : nil }
    }
  }

  private func followed(_ guessed: [Bool], _ palms: [SIMD3<Float>?], _ now: TimeInterval) -> [Bool] {
    func last(_ name: String) -> SIMD3<Float>? { spots[name].flatMap { now - $0.seen < 1 ? $0.at : nil } }
    func far(_ a: SIMD3<Float>?, _ b: SIMD3<Float>?) -> Float {
      guard let a, let b else { return 0.25 }  // not known: as good as this far
      return simd_distance(a, b)
    }
    let left = last("leftHand"), right = last("rightHand")
    if guessed.count == 1 {
      let toLeft = far(palms[0], left), toRight = far(palms[0], right)
      return min(toLeft, toRight) < 0.2 ? [toLeft < toRight] : guessed
    }
    if guessed.count == 2, left != nil || right != nil {
      let same = far(palms[0], left) + far(palms[1], right), crossed = far(palms[1], left) + far(palms[0], right)
      if abs(same - crossed) > 0.05 { return [same < crossed, same >= crossed] }
    }
    return guessed
  }

  // Which of the character's paws a hand named so is under (PlumBody).
  private static func paw(of place: String) -> Int? { place == "leftHand" ? 0 : place == "rightHand" ? 1 : nil }

  // MARK: - Every rendered frame

  func tick(_ seconds: Double) {
    guard let arView else { return }
    let now = CACurrentMediaTime()
    for item in items {
      guard var fit = Self.fits[item.pin.place] else { continue }
      if item.inHand, let at = item.held.follow(overBody, named: Self.paw(of: item.pin.place), in: arView), item.held.root.isEnabled {
        // It is where the paw is, whether Vision sees the hand or not.
        spots[item.pin.place] = (at, now)
        (item.at, item.heldFrom, item.heldSeen) = (at, at, now)
        item.held.root.position = .zero
        item.held.tick(gone: 0)
        item.card.isEnabled = false
        item.model?.entity.isEnabled = false
        item.head.isEnabled = false
        continue
      }
      if onPlum, let part = PlumHead.parts[item.pin.place] {
        fit.fire = part.fire
        fit.card = part.card
        fit.raise = 0
      }
      if let spot = spots[item.pin.place], now - spot.seen < 1 {
        item.at = spot.at
        if let fire = item.fire {
          let scale = fit.fire * item.pin.size
          // Standing on it, or its middle there.
          let lift = fit.stands ? Fireball.radius * scale * (item.pin.place.lowercased().hasSuffix("hand") ? 1.15 : 0.9) + (tops[item.pin.place] ?? 0) : 0
          fire.hold(at: spot.at + [0, lift, 0], scale: scale)
        } else if item.inHand {
          item.card.isEnabled = false
          item.model?.entity.isEnabled = false
          item.head.isEnabled = false
          // While only the arm is seen, it goes along with that.
          if let from = item.heldFrom {
            if now - item.heldSeen > 0.12 { item.held.root.position = spot.at - from }
            item.held.tick(gone: now - spot.seen)
          } else { item.held.root.isEnabled = false }
        } else if item.aspect > 0 {
          item.held.root.isEnabled = false
          show(item, fit, at: spot.at, arView)
        }
      } else {
        item.fire?.lost()
        item.card.isEnabled = false
        item.held.root.isEnabled = false
        item.model?.entity.isEnabled = false
        item.head.isEnabled = false
      }
      item.fire?.tick(seconds)
    }
    leaving.forEach { $0.tick(seconds) }
    leaving.removeAll { fire in
      guard fire.isDone else { return false }
      fire.remove()
      return true
    }
  }

  // A 3D prop: standing where things stand, round the head for a crown, else its middle there.
  private func stand(_ item: Item, _ model: PropModel, _ fit: Fit, at spot: SIMD3<Float>, _ arView: ARView) {
    let scale = item.pin.size * (onPlum && fit.ofFace ? 1.35 : 1)
    let toCamera = simd_normalize(arView.cameraTransform.translation - spot)
    let turned: simd_quatf
    let round = model.worn && item.pin.place == "head"
    if fit.ofFace, !rear, let face {
      // With the head; what isn't worn round it is turned a little, so it doesn't look flat.
      turned = simd_quatf(face.transform) * simd_quatf(angle: round ? -0.12 : 0.35, axis: round ? [1, 0, 0] : [0, 1, 0])
    } else {
      let across = simd_normalize(simd_cross(SIMD3<Float>(0, 1, 0), toCamera))
      turned = simd_quatf(simd_float3x3(columns: (across, [0, 1, 0], simd_cross(across, [0, 1, 0])))) * simd_quatf(angle: 0.35, axis: [0, 1, 0])
    }
    model.entity.orientation = turned
    model.entity.scale = SIMD3(repeating: scale)
    // Pushed down onto the hair a little.
    model.entity.position = spot - turned.act((fit.stands ? model.bottom : model.middle) * scale) - turned.act([0, fit.stands ? 0.012 : 0, 0])
    model.entity.isEnabled = true
    item.head.isEnabled = round && !onPlum && !rear && face != nil
    if item.head.isEnabled {
      // Just inside the crown, so all of its far side is hidden.
      item.head.position = model.entity.position - turned.act([0, 0.01, 0]) * scale
      item.head.orientation = turned
      item.head.scale = [0.084, 0.08, 0.084] * scale
    }
  }

  // The picture faces the camera: upright, or leaning with the head for the parts of the face.
  private func show(_ item: Item, _ fit: Fit, at spot: SIMD3<Float>, _ arView: ARView) {
    if let model = item.model { return stand(item, model, fit, at: spot, arView) }
    let long = fit.card * item.pin.size
    let width = item.aspect > 1 ? long / item.aspect : long, height = width * item.aspect
    let toCamera = simd_normalize(arView.cameraTransform.translation - spot)
    var top = SIMD3<Float>(0, 1, 0)
    if fit.ofFace, !rear, let face { top = [face.transform.columns.1.x, face.transform.columns.1.y, face.transform.columns.1.z] }
    let flat = top - simd_dot(top, toCamera) * toCamera
    guard simd_length(flat) > 1e-3 else { return }
    let up = simd_normalize(flat)
    item.card.orientation = simd_quatf(simd_float3x3(columns: (simd_cross(up, toCamera), up, toCamera)))
    item.card.scale = [width, height, 1]
    // A little sunk in where it stands, so it doesn't float; and just in front of the body.
    item.card.position = spot + up * (fit.stands ? height / 2 - 0.02 + fit.raise : 0) + toCamera * 0.02
    item.card.isEnabled = true
  }

  private static func position(_ m: simd_float4x4) -> SIMD3<Float> { [m.columns.3.x, m.columns.3.y, m.columns.3.z] }

  private static func depth(of p: SIMD3<Float>, from camera: ARCamera) -> Float {
    let m = camera.transform
    return -simd_dot(p - position(m), SIMD3(m.columns.2.x, m.columns.2.y, m.columns.2.z))
  }
}
