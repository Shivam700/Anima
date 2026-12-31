import ARKit
import Combine
import RealityKit
import UIKit

// "plumbody": Plum's furry body worn over the person's whole body, under Plum's head (PlumHead.swift).
// Front camera only.
// - Where the person's joints are: MediaPipe's points (PoseMarks), set in space by BodySolver with the
//   distance of ARKit's face.
// - The model (assets/plum-body.usdz, sculpted in Blender by scripts/plum/body.py) has one bone for each
//   limb, set on those joints every rendered frame.
// - What still shows of the person beside it is painted out (PersonEraser).
// While no body is found only the head is worn.
final class PlumBody {
  private weak var arView: ARView?
  private let plum: PlumHead
  private let root = AnchorEntity(world: .zero)
  private var model: ModelEntity?
  private var loading: AnyCancellable?
  private var joints: [String: Int] = [:]
  private var rest: [Transform] = []
  private var bones: BodyBones?
  let eraser: PersonEraser?

  private var shown = false
  private var look = ""
  private var status = "loading"

  // Looking, on its own queue.
  private let queue = DispatchQueue(label: "anima.plum-body", qos: .userInteractive)
  private let marks = PoseMarks()
  private var solver = BodySolver()  // queue only
  private var solvedAt: TimeInterval = 0  // queue only
  private var solvedTurn: CGImagePropertyOrientation?  // queue only
  private var busy = false
  // 30 looks a second. As many as the phone could do (60) made it warm within a quarter of a minute, and a warm
  // phone did 10.
  private var lookedAt: TimeInterval = 0
  private static let pause: TimeInterval = 0.03
  private var turn: CGImagePropertyOrientation?
  private var round = 0  // goes up when it is taken off: a look from before no longer counts
  private var looks = 0
  private var tracker = ""

  // The points in the world as last seen, how fast they were going, and as shown.
  private var goal: [SIMD3<Float>] = [], pace: [SIMD3<Float>] = [], at: [SIMD3<Float>] = []
  private var goalTime: TimeInterval = 0, foundAt: TimeInterval = 0
  private var goalHead: SIMD3<Float>?
  private var headSeen = false
  private var size: Float = 1, paws: [Float] = [1, 1], tail: Float = 0
  private var hands: [BodyBones.Bone] = []  // the paws, left and right, as last drawn
  // A body no longer found stays a moment, going along with the head, then fades: it never stops dead and vanishes.
  private var there: Float = 0  // 0 to 1: how much of it is drawn
  private static let stays: TimeInterval = 0.8
  private var plain: [any RealityKit.Material] = []  // as Plum wears them

  init(arView: ARView, plum: PlumHead) {
    self.arView = arView
    self.plum = plum
    eraser = PersonEraser()
    root.isEnabled = false
    arView.scene.addAnchor(root)
  }

  func remove() {
    loading?.cancel()
    root.removeFromParent()
    eraser?.fade(on: false, 1)
    plum.wearsBody = false
  }

  func show(_ on: Bool) {
    guard shown != on else { return }
    shown = on
    if on, model == nil, loading == nil { load() }
    if !on { hide() }
  }

  private func hide() {
    root.isEnabled = false
    round += 1
    there = 0
    (goal, pace, at, hands) = ([], [], [], [])
    bones?.reset()
    plum.wearsBody = false
  }

  // On the person now, not only asked for.
  var isOn: Bool { shown && root.isEnabled }

  // Asked for, and on the person or only just lost: what is behind it needs nothing of the person. Once it fades
  // they have to show again.
  var covers: Bool { shown && CACurrentMediaTime() - lastOn < 0.2 }
  private var lastOn: TimeInterval = -9
  // Something else hides the person already (a painting behind the character): nothing to paint out.
  var personHidden = false

  // For the dev stats.
  var state: String { "\(status), \(isOn ? "on" : "off"), \(looks) looks, \(tracker), size \(String(format: "%.2f", size)), eraser \(eraser?.state ?? "unavailable")" }
  func resetCounts() { looks = 0 }

  // MARK: - The model

  private func load() {
    guard let url = PlumHead.asset("plum-body", "usdz") else { status = "failed: plum-body.usdz is not in the app"; return }
    loading = Entity.loadAsync(contentsOf: url).sink(
      receiveCompletion: { [weak self] in
        if case .failure(let error) = $0 { self?.status = "failed: \(error.localizedDescription)" }
      },
      receiveValue: { [weak self] in self?.use($0) })
  }

  private func use(_ loaded: Entity) {
    guard let skinned = PlumHead.skinned(in: loaded) else { status = "failed: no rigged mesh in plum-body.usdz"; return }
    for (i, name) in skinned.jointNames.enumerated() { joints[String(name.split(separator: "/").last ?? "")] = i }
    rest = skinned.jointTransforms
    var start: [String: (at: SIMD3<Float>, turn: simd_quatf)] = [:]
    for (name, i) in joints { start[name] = (rest[i].translation, rest[i].rotation) }
    guard let bones = BodyBones(rest: start) else { status = "failed: bones missing in plum-body.usdz"; return }
    self.bones = bones
    let hairs = PlumHead.asset("plum-hair", "png").flatMap { try? TextureResource.load(contentsOf: $0, withName: nil, options: .init(semantic: .scalar)) }
    let layers = PlumHead.groom(skinned, hairs: hairs)
    // It is drawn or left out by where it is at rest: room for limbs anywhere round it.
    skinned.model?.boundsMargin = 2
    skinned.removeFromParent()
    skinned.transform = .identity
    root.addChild(skinned)
    model = skinned
    plain = skinned.model?.materials ?? []
    color()
    status = "ready, \(layers) layers of fur"
  }

  // The fur of whoever's head it is: a Look as JSON (PlumHead), or empty for Plum's own.
  func wear(_ look: String) {
    guard self.look != look else { return }
    self.look = look
    color()
  }

  // Another character's body is all in the color of its fur; Plum's has Plum's own picture.
  private func color() {
    guard let model, !plain.isEmpty else { return }
    let given = (try? JSONSerialization.jsonObject(with: Data(look.utf8))) as? [String: Any]
    guard let hex = given?["fur"] as? String, let fur = Int(hex, radix: 16) else { model.model?.materials = plain; return }
    model.model?.materials = plain.map { material in
      guard var material = material as? PhysicallyBasedMaterial, material.opacityThreshold != nil || material.roughness.scale > 0.9 else { return material }
      // Darker between the hairs, as PlumHead.groom has it.
      var white: CGFloat = 1
      material.baseColor.tint.getRed(&white, green: nil, blue: nil, alpha: nil)
      let part = { (shift: Int) in CGFloat((fur >> shift) & 255) / 255 * white }
      material.baseColor = .init(tint: UIColor(red: part(16), green: part(8), blue: part(0), alpha: 1))
      return material
    }
  }

  // MARK: - Looking

  // How a point of the picture lies in the world, as the camera was when it was taken.
  private struct Sight {
    let eye: SIMD3<Float>, right: SIMD3<Float>, up: SIMD3<Float>, back: SIMD3<Float>
    let corner: SIMD2<Float>, across: SIMD2<Float>, down: SIMD2<Float>  // on a plane 1 m away, y down
    func sight(_ p: SIMD2<Float>) -> SIMD2<Float> { corner + across * p.x + down * p.y }
    func world(_ p: SIMD3<Float>) -> SIMD3<Float> { eye + right * p.x + up * p.y + back * p.z }
  }

  func update(frame: ARFrame) {
    guard shown, let arView else { return }
    let turn = upright(frame.camera)
    let orientation = arView.window?.windowScene?.interfaceOrientation ?? .portrait
    let display = frame.displayTransform(for: orientation, viewportSize: arView.bounds.size)
    // From the moment it is asked for: the first looks are slow, and the person shows until there is one.
    if let eraser, !personHidden {
      let bounds = arView.bounds.size, person = plum.middle.flatMap { arView.project($0) }.map { CGPoint(x: $0.x / bounds.width, y: $0.y / bounds.height) }
      eraser.update(frame: frame, turn: turn, display: display, view: bounds, person: person)
    }
    guard model != nil, !busy, abs(frame.timestamp - lookedAt) > Self.pause else { return }
    let mirrored = display.a * display.d - display.b * display.c < 0
    guard let sight = sight(turn: turn, display: display, mirrored: mirrored, in: arView) else { return }
    busy = true
    lookedAt = frame.timestamp
    // While the head itself follows the body it says nothing about where the body is.
    let head = plum.isBlind ? nil : plum.middle, buffer = frame.capturedImage, time = frame.timestamp, round = self.round
    let far = head.map { simd_dot($0 - sight.eye, -sight.back) }
    let face = head.flatMap { head -> SIMD2<Float>? in
      guard let far, far > 0.1 else { return nil }
      return [simd_dot(head - sight.eye, sight.right) / far, -simd_dot(head - sight.eye, sight.up) / far]
    }
    queue.async { [weak self] in
      guard let self else { return }
      let seen = self.marks.look(at: buffer, turn: turn, mirrored: mirrored, time: time)
      var points: [SIMD3<Float>]?
      if let seen {
        let look = BodyLook(
          sight: seen.picture.map(sight.sight), metres: seen.metres, visible: seen.visible,
          inside: seen.picture.map { $0.x > 0 && $0.x < 1 && $0.y > 0 && $0.y < 1 })
        // Somebody else's body, beside the person whose face it is?
        let ears = (look.sight[Mark.leftEar] + look.sight[Mark.rightEar]) / 2
        let other = face.map { simd_distance($0, ears) * (far ?? 1) > 0.3 } ?? false
        if !other {
          if time - self.solvedAt > 0.6 { self.solver.forget() } else if self.solvedTurn != turn { self.solver.turned() }
          self.solvedTurn = turn
          points = self.solver.points(look, face: far.flatMap { $0 > 0.1 ? $0 : nil }, seconds: Float(time - self.solvedAt))
          if points != nil { self.solvedAt = time }
        }
      }
      let size = self.solver.size, paws = self.solver.paws, tail = self.solver.tail, name = self.marks.name
      DispatchQueue.main.async {
        self.busy = false
        self.looks += 1
        self.tracker = name
        guard self.round == round, self.shown, let points, points.allSatisfy({ $0.x.isFinite && $0.y.isFinite && $0.z.isFinite }) else { return }
        self.headSeen = (seen?.visible[Mark.nose] ?? 0) > 0.6
        self.aim(at: points.map(sight.world), time, head, size, paws, tail)
      }
    }
  }

  // Up in the real world, whichever way the phone is held. Near 45 degrees it stays as it was.
  private func upright(_ camera: ARCamera) -> CGImagePropertyOrientation {
    let x = abs(camera.transform.columns.0.y), y = abs(camera.transform.columns.1.y)
    if let turn, max(x, y) < 1.3 * min(x, y) || max(x, y) < 0.3 { return turn }
    let now = Picture.turn(for: camera)
    turn = now
    return now
  }

  private func sight(turn: CGImagePropertyOrientation, display: CGAffineTransform, mirrored: Bool, in arView: ARView) -> Sight? {
    let bounds = arView.bounds.size, camera = arView.cameraTransform
    let ahead = camera.rotation.act([0, 0, -1])
    // A point of the upright picture, from its top left, on the plane 1 m from the camera.
    func onPlane(_ x: CGFloat, _ y: CGFloat) -> SIMD3<Float>? {
      let q = Picture.unturn(CGPoint(x: mirrored ? 1 - x : x, y: 1 - y), turn)
      let n = CGPoint(x: q.x, y: 1 - q.y).applying(display)
      guard let way = arView.ray(through: CGPoint(x: n.x * bounds.width, y: n.y * bounds.height))?.direction else { return nil }
      let straight = simd_dot(way, ahead)
      return straight > 0.05 ? way / straight : nil
    }
    guard bounds.width > 0, let a = onPlane(0, 0), let b = onPlane(1, 0), let c = onPlane(0, 1),
      simd_distance(a, b) > 0.01, simd_distance(a, c) > 0.01 else { return nil }
    let right = simd_normalize(b - a), up = simd_normalize(a - c)
    func flat(_ v: SIMD3<Float>) -> SIMD2<Float> { [simd_dot(v, right), -simd_dot(v, up)] }
    return Sight(eye: camera.translation, right: right, up: up, back: -ahead, corner: flat(a), across: flat(b - a), down: flat(c - a))
  }

  // MARK: - Moving

  private func aim(at points: [SIMD3<Float>], _ time: TimeInterval, _ head: SIMD3<Float>?, _ size: Float, _ paws: [Float], _ tail: Float) {
    let gap = Float(time - goalTime)
    if goal.count == points.count, gap > 0.005, gap < 0.3 {
      for i in points.indices { pace[i] += ((points[i] - goal[i]) / gap - pace[i]) * 0.5 }
    } else {
      pace = [SIMD3<Float>](repeating: .zero, count: points.count)
      if gap > 0.6 { at = [] }
    }
    goal = points
    goalTime = time
    goalHead = head
    self.size = size
    self.paws = paws
    self.tail = tail
    foundAt = CACurrentMediaTime()
  }

  // How much a point goes along with the head since the last look: the head is there at once, the body late.
  private static let withHead: [Float] = (0..<Mark.count).map { i in
    switch i {
    case 0...12: return 1
    case 13, 14, 23, 24: return 0.5
    default: return 0
    }
  }

  // The head where the ears are, turned the way the eyes are from them.
  private func leadHead() {
    let ears = (goal[Mark.leftEar] + goal[Mark.rightEar]) / 2, eyes = (goal[Mark.leftEye] + goal[Mark.rightEye]) / 2
    let x = BodySolver.unit(goal[Mark.leftEar] - goal[Mark.rightEar], [1, 0, 0])
    let y = BodySolver.unit(simd_cross(eyes - ears, x), [0, 1, 0])
    plum.follow(turn: simd_quatf(simd_float3x3(columns: (x, y, simd_cross(x, y)))), place: ears)
  }

  // Every rendered frame, after the head.
  func tick(_ seconds: TimeInterval) {
    let now = CACurrentMediaTime()
    if shown, model != nil, bones != nil, !goal.isEmpty, plum.isBlind, now - foundAt < 0.3, plum.isOn || headSeen { leadHead() }
    let on = shown && model != nil && plum.isOn && !goal.isEmpty && now - foundAt < Self.stays
    if on { lastOn = now }
    if !shown || !plum.isOn || goal.isEmpty { there = 0 } else { there = max(0, min(1, there + Float(seconds) * (on ? 8 : -5))) }
    eraser?.fade(on: on && !personHidden, seconds)
    guard there > 0, let model, bones != nil else {
      if root.isEnabled { hide() }
      return
    }
    let dt = Float(max(0.001, min(0.05, seconds)))
    let late = Float(min(0.09, max(0, now - goalTime)))
    var shift = SIMD3<Float>.zero
    if let goalHead, !plum.isBlind, let head = plum.middle {
      shift = head - goalHead
      let long = simd_length(shift)
      if long > 0.25 { shift *= 0.25 / long }
    }
    if at.count != goal.count { at = goal }
    // Not found for a moment: all of it goes with the head.
    let lost = Float(max(0, min(1, (now - foundAt - 0.15) / 0.2)))
    let near = 1 - exp(-dt * 30)
    for i in goal.indices {
      let with = max(Self.withHead[i], lost), speed = simd_length(pace[i])
      // Fast arms are shown a little further on, where they are by now. Slow ones only shake: not those.
      let ahead = max(0, min(1, (speed - 0.2) / 0.5)) * 0.6 * late * min(1, 3 / max(speed, 0.01))
      let target = goal[i] + shift * with + pace[i] * ahead * (1 - with)
      at[i] += (target - at[i]) * near
    }
    guard let set = bones?.pose(at, size: size, paws: paws, tail: tail, seconds: dt), let hips = set["hips"] else { return }
    // Kept about where the character is, for what decides if it is in the picture.
    hands = ["handL", "handR"].compactMap { set[$0] }
    let origin = hips.at - (bones?.rest["hips"]?.at ?? .zero)
    var pose = rest
    for (name, bone) in set {
      if let i = joints[name] { pose[i] = Transform(scale: bone.scale, rotation: bone.turn, translation: bone.at - origin) }
    }
    model.position = origin
    model.jointTransforms = pose
    plum.wearsBody = true
    root.isEnabled = true
    fade(model)
  }

  private func fade(_ model: ModelEntity) {
    guard #available(iOS 18.0, *) else { return }
    if there < 1 { model.components.set(OpacityComponent(opacity: there)) }
    else if model.components.has(OpacityComponent.self) { model.components.remove(OpacityComponent.self) }
  }

  // MARK: - Things worn on it

  // How far the fur is from the joint inside, metres.
  private static let thick: [String: Float] = [
    "neck": 0.15, "leftShoulder": 0.12, "rightShoulder": 0.12, "chest": 0.18, "stomach": 0.2,
    "leftElbow": 0.12, "rightElbow": 0.12, "leftWrist": 0.11, "rightWrist": 0.11, "leftHip": 0.17, "rightHip": 0.17,
    "leftKnee": 0.13, "rightKnee": 0.13, "leftFoot": 0.12, "rightFoot": 0.12,
  ]

  // Just outside the fur of a part of the body (names as in BodyPins), on the camera's side of it.
  func spot(_ place: String) -> SIMD3<Float>? {
    guard isOn, at.count == Mark.count, let arView, let thick = Self.thick[place] else { return nil }
    let neck = (at[Mark.leftShoulder] + at[Mark.rightShoulder]) / 2, hips = (at[Mark.leftHip] + at[Mark.rightHip]) / 2
    let side = place.hasPrefix("left") ? 0 : 1, arm = Mark.arms[side], leg = Mark.legs[side]
    var p: SIMD3<Float>
    switch place {
    case "neck": p = neck
    case "chest": p = neck + (hips - neck) * 0.35
    case "stomach": p = neck + (hips - neck) * 0.72
    case "leftShoulder", "rightShoulder": p = at[arm.shoulder] + BodySolver.unit(neck - hips, [0, 1, 0]) * 0.09 * size
    case "leftElbow", "rightElbow": p = at[arm.elbow]
    case "leftWrist", "rightWrist": p = at[arm.wrist]
    case "leftHip", "rightHip": p = at[leg.hip]
    case "leftKnee", "rightKnee": p = at[leg.knee]
    default: p = at[leg.ankle]
    }
    p += BodySolver.unit(arView.cameraTransform.translation - p, [0, 0, 1]) * thick * size
    return p
  }

  // The paw in front of a hand seen at `palm`: 0 the left one, 1 the right, nil when neither is near the line of
  // sight to it.
  func paw(at palm: SIMD3<Float>) -> Int? {
    guard isOn, let arView else { return nil }
    let camera = arView.cameraTransform, way = BodySolver.unit(palm - camera.translation, camera.rotation.act([0, 0, -1]))
    var best: (side: Int, apart: Float)?
    for (side, hand) in hands.enumerated() {
      let middle = Self.middle(of: hand) - camera.translation, apart = simd_length(middle - way * simd_dot(middle, way))
      if apart < 0.16 * hand.scale.x, apart < (best?.apart ?? 1) { best = (side, apart) }
    }
    return best?.side
  }

  // Where something held by a paw is: right in front of its middle, as it is drawn now. A paw seen from its end
  // reaches much further toward the camera than one seen flat. `nearer`: how much smaller it has to be there, or it
  // would grow and shrink as the hand turns.
  func grip(_ side: Int) -> (at: SIMD3<Float>, nearer: Float)? {
    guard isOn, hands.indices.contains(side), at.count == Mark.count, let arView else { return nil }
    let hand = hands[side], grown = hand.scale.x, eye = arView.cameraTransform.translation
    let middle = Self.middle(of: hand), way = BodySolver.unit(middle - eye, [0, 0, -1])
    // The paw as an egg round its middle, in the hand bone's own space (sculpted in scripts/plum/body.py).
    let half: SIMD3<Float> = [0.057, 0.088, 0.08]
    let reach = simd_length(hand.turn.inverse.act(way) * half) * grown
    // The rest is for the thing itself.
    let far = simd_distance(middle, eye), near = max(0.12, far - reach - 0.05 * grown)
    // As large as halfway between the paw and the chest: a paw swings to and fro a lot more than an arm looks to. A
    // little more, since a paw is larger than a hand.
    let chest = simd_distance((at[Mark.leftShoulder] + at[Mark.rightShoulder]) / 2, eye)
    return (eye + way * near, near / max(0.12, (far * chest).squareRoot()) * 1.15)
  }

  private static func middle(of hand: BodyBones.Bone) -> SIMD3<Float> { hand.at + hand.turn.act([0, 0.095, 0]) * hand.scale.x }

  // How far away a thing at `palm` has to be to touch the front of the paw there; `far` when no paw is.
  func front(of palm: SIMD3<Float>, _ far: Float) -> Float {
    guard let arView, let side = paw(at: palm), let at = grip(side)?.at else { return far }
    let camera = arView.cameraTransform
    return simd_dot(at - camera.translation, camera.rotation.act([0, 0, -1]))
  }
}
