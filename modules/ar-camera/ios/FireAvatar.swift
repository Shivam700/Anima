import ARKit
import RealityKit
import Vision

// "avatar": the rigged 3D fire character (assets/fire-figure.usdz, Mixamo bone names) worn over the
// person, moving with them joint by joint.
// - Back camera: ARKit's 3D body tracking (ARBodyAnchor) gives the person's joints in the world.
// - Front camera: the tracked face places the body, so the character's neck meets the real head.
//   The arms, shoulders and lean come from a 2D body pose, which also works when only the upper
//   body is in view (a selfie): Apple's Vision or Google's MediaPipe (`source`). Vision's 3D pose
//   (iOS 17), when it finds one, gives the person's proportions, legs, and the arms the 2D pose
//   can't see.
// AvatarRig fits the skeleton to them: every bone turns so its joints land on the person's, elbows
// and knees fold as hinges in the person's own plane, the spine bends along its length, and bones
// grow evenly to the person's lengths so the body stays one smooth piece.
// The character keeps its own head and flame crown. On the front camera the head turns with the
// face and sits just behind it, so the face worn on the live face mesh (the "art" or "mask"
// effect) is its face, with every expression.
final class FireAvatar {
  typealias Key = AvatarRig.Key

  private weak var arView: ARView?
  private let rear: Bool
  private let root = AnchorEntity(world: .zero)
  private var model: ModelEntity?

  private var rig: AvatarRig?

  // Latest tracked joints (world, metres) and when they came.
  private var joints: [Key: SIMD3<Float>] = [:]
  private var smoothed: [Key: SIMD3<Float>] = [:]
  private var seenAt: TimeInterval = 0

  // Front camera: Vision's 3D pose, in the person's own frame (x their left, y up, z forward), and
  // when it was last seen. Until there is one, a standing person of average size.
  private var bodyShape = SelfieBody.standing
  private var shapeAt: TimeInterval = 0
  // The person's arm lengths, held once measured: the 3D pose's change from look to look.
  private var armLengths = SelfieBody.ArmLengths()
  private var faceAt: TimeInterval = 0
  // What the 2D pose last showed, from the head's centre (world axes, metres).
  private var seen = SelfieBody.Seen()
  private var seenBodyAt: TimeInterval = 0
  private var armSeenAt: [Key: TimeInterval] = [:]
  // Whether the pose's left is the person's right (a mirrored picture): decided by several looks.
  private var sideVotes = 0
  // Turns the directions Vision's points give so its face lands on the tracked face: takes out the
  // time a look takes while the phone moves, and any steady offset between the two.
  private var aim = simd_quatf(angle: 0, axis: [0, 1, 0])
  private var eyes: [SIMD3<Float>] = []

  // What a look saw of one person, on screen (points).
  private struct Person {
    var joints: [Key: CGPoint] = [:]
    var face: CGPoint?  // the middle of the nose and both eyes
  }
  private var face: simd_float4x4?
  private var headPose: AvatarRig.HeadPose?
  // The face mesh's nose-tip vertex (the most forward one), found once.
  private var noseVertex: Int?
  private let queue = DispatchQueue(label: "anima.avatar-pose", qos: .userInteractive)
  private var busy = false
  private var frameIndex = 0
  private var turn = PictureTurn()

  // Front camera: who finds the body's joints in the picture.
  var source = BodySource.apple {
    didSet {
      guard source != oldValue else { return }
      sideVotes = 0
      aim = simd_quatf(angle: 0, axis: [0, 1, 0])
      (looks, armLooks, handLooks, poses, lookMs) = (0, 0, 0, 0, 0)
      sourceName = ""
    }
  }
  private var sourceName = ""
  private let marks = BodyMarks()  // used on `queue`

  // Kept hidden until the face it wears is ready.
  var waiting = false

  private(set) var status = "loading"
  // Looks at the body, and in how many the 2D pose showed an arm and the 3D pose a body.
  private var looks = 0, armLooks = 0, handLooks = 0, poses = 0
  private var lookMs = 0.0

  // For the app's log: why the arms do or don't move.
  var report: String {
    if rear { return "\(status), back camera, \(poses) bodies" }
    let ms = looks > 0 ? Int(lookMs / Double(looks)) : 0
    return "\(status), \(sourceName), arms in \(armLooks)/\(looks) looks, 3D body in \(poses), \(ms) ms, arm lengths \(armLengths.report), hands in \(handLooks), sides \(sideVotes < 0 ? "swapped" : "as seen"), aim off \(String(format: "%.1f", aim.angle * 180 / .pi))°"
  }

  // Told where the body is each time it is placed (what else is worn on the body follows it).
  var onBody: ((TrackedBody) -> Void)?

  // showsCharacter: false only tracks the body, for something else to be worn on it.
  init(arView: ARView, rear: Bool, showsCharacter: Bool = true) {
    self.arView = arView
    self.rear = rear
    root.isEnabled = false
    arView.scene.addAnchor(root)
    if showsCharacter { load() } else { status = "tracking only" }
  }

  func remove() {
    root.removeFromParent()
  }

  // MARK: - The model

  private func load() {
    guard
      let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle"),
      let url = Bundle(url: bundleURL)?.url(forResource: "fire-figure", withExtension: "usdz")
    else { status = "failed: fire-figure.usdz is not in the app"; return }
    guard let loaded = try? Entity.load(contentsOf: url), let skinned = Self.skinned(in: loaded) else {
      status = "failed: no rigged mesh in fire-figure.usdz"
      return
    }
    skinned.removeFromParent()
    skinned.transform = .identity
    root.addChild(skinned)
    model = skinned
    // Drawn before the face worn on it, which always goes on top.
    if #available(iOS 18.0, *) { skinned.components.set(ModelSortGroupComponent(group: FxDrawOrder.group, order: 0)) }

    var headPoints: [SIMD3<Float>] = []
    if #available(iOS 18.0, *) { headPoints = AvatarRig.headPoints(of: skinned) }
    guard let fitted = AvatarRig(names: skinned.jointNames, restLocal: skinned.jointTransforms, headPoints: headPoints) else {
      status = "failed: the skeleton is missing Mixamo bones"
      return
    }
    rig = fitted
    status = "ready"
  }

  private static func skinned(in entity: Entity) -> ModelEntity? {
    if let model = entity as? ModelEntity, !model.jointNames.isEmpty { return model }
    for child in entity.children { if let found = skinned(in: child) { return found } }
    return nil
  }

  // MARK: - Tracking

  // Back camera: ARKit's body anchor.
  func update(body anchor: ARBodyAnchor) {
    guard anchor.isTracked else { return }
    let names: [Key: String] = [
      .hips: "hips_joint", .spine: "spine_4_joint", .neck: "neck_1_joint", .head: "head_joint",
      .leftShoulder: "left_arm_joint", .leftElbow: "left_forearm_joint", .leftWrist: "left_hand_joint",
      .rightShoulder: "right_arm_joint", .rightElbow: "right_forearm_joint", .rightWrist: "right_hand_joint",
      .leftHip: "left_upLeg_joint", .leftKnee: "left_leg_joint", .leftAnkle: "left_foot_joint", .leftToe: "left_toes_joint",
      .rightHip: "right_upLeg_joint", .rightKnee: "right_leg_joint", .rightAnkle: "right_foot_joint", .rightToe: "right_toes_joint",
    ]
    var found: [Key: SIMD3<Float>] = [:]
    for (key, name) in names {
      guard let m = anchor.skeleton.modelTransform(for: ARSkeleton.JointName(rawValue: name)) else { continue }
      let w = anchor.transform * m
      found[key] = [w.columns.3.x, w.columns.3.y, w.columns.3.z]
    }
    guard AvatarRig.required.allSatisfy({ found[$0] != nil }) else { return }
    poses += 1
    take(found)
  }

  // Front camera: the face (where the character's neck goes, and which way the person faces).
  func update(face anchor: ARFaceAnchor) {
    guard !rear, anchor.isTracked else { return }
    face = anchor.transform
    // Gone for a while: it may be someone else now.
    let now = CACurrentMediaTime()
    if now - faceAt > 3 { armLengths = SelfieBody.ArmLengths() }
    faceAt = now
    let vertices = anchor.geometry.vertices
    if noseVertex == nil || noseVertex! >= vertices.count {
      noseVertex = vertices.indices.max(by: { vertices[$0].z < vertices[$1].z })
    }
    eyes = [anchor.leftEyeTransform, anchor.rightEyeTransform].map { eye in
      let e = (anchor.transform * eye).columns.3
      return [e.x, e.y, e.z]
    }
    if let nose = noseVertex {
      let n = anchor.transform * SIMD4<Float>(vertices[nose], 1)
      headPose = AvatarRig.HeadPose(rotation: simd_quatf(anchor.transform), noseTip: [n.x, n.y, n.z])
    }
    place()
  }

  // Front camera: look at the body on every other frame, off the main thread, skipped while the
  // last look is still running. The slower 3D pose joins every fourth look.
  func update(frame: ARFrame) {
    frameIndex += 1
    guard !rear, !busy, frameIndex % 2 == 0, let arView else { return }
    busy = true
    let buffer = frame.capturedImage
    let viewSize = arView.bounds.size
    let orientation = arView.window?.windowScene?.interfaceOrientation ?? .portrait
    let display = frame.displayTransform(for: orientation, viewportSize: viewSize)
    let upright = turn.orientation(frame: frame, display: display)
    let want3D = looks % 4 == 0
    let source = self.source, marks = self.marks, time = frame.timestamp
    queue.async { [weak self] in
      let started = CACurrentMediaTime()
      let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: upright)
      let handRequest = VNDetectHumanHandPoseRequest()
      handRequest.maximumHandCount = 2
      func onScreen(_ p: CGPoint) -> CGPoint {
        let n = RearFace.toBuffer(p, upright).applying(display)
        return CGPoint(x: n.x * viewSize.width, y: n.y * viewSize.height)
      }
      let people: [Person]
      if source == .mediapipe, let found = marks.people(in: buffer, orientation: upright, time: time) {
        people = found.map { Self.person($0, onScreen: onScreen) }
        try? handler.perform([handRequest])
      } else {
        let flat = VNDetectHumanBodyPoseRequest()
        try? handler.perform([flat, handRequest])
        people = (flat.results ?? []).map { Self.person($0, onScreen: onScreen) }
      }
      let name = source == .mediapipe ? marks.name : "Apple"
      let hands = (handRequest.results ?? []).compactMap { Self.hand($0, onScreen: onScreen) }
      var shape: [Key: SIMD3<Float>]?
      if want3D, #available(iOS 17.0, *) {
        let request = VNDetectHumanBodyPose3DRequest()
        try? handler.perform([request])
        shape = request.results?.first.flatMap(Self.shape(of:))
      }
      let ms = (CACurrentMediaTime() - started) * 1000
      DispatchQueue.main.async {
        guard let self else { return }
        self.busy = false
        guard source == self.source else { return }  // switched during the look
        self.sourceName = name
        self.looks += 1
        self.lookMs += ms
        if let shape {
          self.bodyShape = shape
          self.armLengths.add(shape)
          self.shapeAt = CACurrentMediaTime()
          self.poses += 1
        }
        self.see(people, hands: hands)
      }
    }
  }

  // A person's joints on screen, those Vision is fairly sure of.
  private static func person(_ body: VNHumanBodyPoseObservation, onScreen: (CGPoint) -> CGPoint) -> Person {
    let names: [Key: VNHumanBodyPoseObservation.JointName] = [
      .leftShoulder: .leftShoulder, .leftElbow: .leftElbow, .leftWrist: .leftWrist,
      .rightShoulder: .rightShoulder, .rightElbow: .rightElbow, .rightWrist: .rightWrist,
      .leftHip: .leftHip, .rightHip: .rightHip,
    ]
    var out = Person()
    guard let all = try? body.recognizedPoints(.all) else { return out }
    for (key, name) in names {
      if let p = all[name], p.confidence > 0.3 { out.joints[key] = onScreen(p.location) }
    }
    let faceNames: [VNHumanBodyPoseObservation.JointName] = [.nose, .leftEye, .rightEye]
    out.face = middle(faceNames.compactMap { all[$0] }.filter { $0.confidence > 0.5 }.map { onScreen($0.location) })
    return out
  }

  // The same from MediaPipe.
  private static func person(_ body: BodyMarks.Person, onScreen: (CGPoint) -> CGPoint) -> Person {
    Person(joints: body.joints.mapValues(onScreen), face: middle(body.face.map(onScreen)))
  }

  private static func middle(_ face: [CGPoint]) -> CGPoint? {
    guard face.count == 3 else { return nil }
    return CGPoint(x: (face[0].x + face[1].x + face[2].x) / 3, y: (face[0].y + face[1].y + face[2].y) / 3)
  }

  // A hand's wrist, middle knuckle, first-finger knuckle and little-finger knuckle on screen.
  private static func hand(_ hand: VNHumanHandPoseObservation, onScreen: (CGPoint) -> CGPoint) -> [CGPoint]? {
    guard let all = try? hand.recognizedPoints(.all) else { return nil }
    let names: [VNHumanHandPoseObservation.JointName] = [.wrist, .middleMCP, .indexMCP, .littleMCP]
    let points = names.compactMap { all[$0] }.filter { $0.confidence > 0.3 }.map { onScreen($0.location) }
    return points.count == names.count ? points : nil
  }

  // The joints and hands of whoever wears the tracked face, set in the world.
  private func see(_ people: [Person], hands: [[CGPoint]]) {
    guard let arView, let body = standing() else { return }
    let eye = arView.cameraTransform.translation
    func direction(_ p: CGPoint) -> SIMD3<Float>? { arView.ray(through: p).map { simd_normalize($0.direction) } }

    // The person whose face is nearest to the tracked one, and how far off Vision's picture of it is.
    var wearer: Person?
    if let nose = headPose?.noseTip, eyes.count == 2 {
      let real = simd_normalize((nose + eyes[0] + eyes[1]) / 3 - eye)
      let found = people.compactMap { p in p.face.flatMap(direction).map { (person: p, face: $0) } }
        .max { simd_dot($0.face, real) < simd_dot($1.face, real) }
      if let found, simd_dot(found.face, real) > 0.96 {  // within 16 degrees
        wearer = found.person
        aim = simd_slerp(aim, simd_quatf(from: found.face, to: real), 0.5)
      }
    }
    if wearer == nil, people.count == 1, people[0].face == nil { wearer = people[0] }

    let now = CACurrentMediaTime()
    var rays = (wearer?.joints ?? [:]).compactMapValues(direction).mapValues { aim.act($0) }
    let seenHands = hands.compactMap { points -> SelfieBody.Hand? in
      let d = points.compactMap(direction).map { aim.act($0) }
      return d.count == 4 ? SelfieBody.Hand(wrist: d[0], knuckle: d[1], first: d[2], little: d[3]) : nil
    }
    let vote = SelfieBody.sideVote(rays, body: body.joints, eye: eye)
    if sideVotes + vote < 0 { rays = SelfieBody.swapSides(rays) }
    let last = now - seenBodyAt < 0.5 ? seen : nil
    var next = SelfieBody.place(rays, hands: seenHands, body: body.joints, eye: eye, head: body.head, known: shapeIsFresh, last: last)
    if next.miss.isFinite, next.miss > 0.4 { return }  // someone else in the picture
    guard next.miss.isFinite || !next.arms.isEmpty else { return }
    sideVotes = max(-6, min(6, sideVotes + vote))

    for key in next.arms.keys { armSeenAt[key] = now }
    if next.arms[.leftWrist] != nil || next.arms[.rightWrist] != nil { armLooks += 1 }
    if next.arms[.leftKnuckle] != nil || next.arms[.rightKnuckle] != nil { handLooks += 1 }
    // A joint missed for a moment stays where it was, so the arm doesn't flick down and back; a hand
    // stays as it was on its wrist.
    for arm in SelfieBody.arms {
      for key in [arm.shoulder, arm.elbow, arm.wrist] where next.arms[key] == nil && now - (armSeenAt[key] ?? 0) < 0.4 {
        next.arms[key] = seen.arms[key]
      }
      guard next.arms[arm.knuckle] == nil, now - (armSeenAt[arm.knuckle] ?? 0) < 0.4,
        let wrist = next.arms[arm.wrist], let was = seen.arms[arm.wrist],
        let knuckle = seen.arms[arm.knuckle], let palm = seen.arms[arm.palm]
      else { continue }
      next.arms[arm.knuckle] = wrist + knuckle - was
      next.arms[arm.palm] = wrist + palm - was
    }
    seen = next
    seenBodyAt = now
  }

  // The pose in the person's own frame (x their left, y up, z forward), head at the origin.
  @available(iOS 17.0, *)
  private static func shape(of body: VNHumanBodyPose3DObservation) -> [Key: SIMD3<Float>]? {
    let names: [Key: VNHumanBodyPose3DObservation.JointName] = [
      .hips: .root, .spine: .spine, .neck: .centerShoulder, .head: .centerHead,
      .leftShoulder: .leftShoulder, .leftElbow: .leftElbow, .leftWrist: .leftWrist,
      .rightShoulder: .rightShoulder, .rightElbow: .rightElbow, .rightWrist: .rightWrist,
      .leftHip: .leftHip, .leftKnee: .leftKnee, .leftAnkle: .leftAnkle,
      .rightHip: .rightHip, .rightKnee: .rightKnee, .rightAnkle: .rightAnkle,
    ]
    var raw: [Key: SIMD3<Float>] = [:]
    for (key, name) in names {
      guard let point = try? body.recognizedPoint(name) else { return nil }
      let c = point.position.columns.3
      raw[key] = [c.x, c.y, c.z]
    }
    guard let hips = raw[.hips], let neck = raw[.neck], let l = raw[.leftHip], let r = raw[.rightHip], let head = raw[.head] else { return nil }
    let up = simd_normalize(neck - hips)
    var left = l - r
    left = simd_normalize(left - simd_dot(left, up) * up)
    let forward = simd_cross(left, up)
    return raw.mapValues { p in
      let d = p - head
      return [simd_dot(d, left), simd_dot(d, up), simd_dot(d, forward)]
    }
  }

  private var shapeIsFresh: Bool { CACurrentMediaTime() - shapeAt < 1 }

  // Front camera: the body's shape set upright under the tracked head.
  private func standing() -> (joints: [Key: SIMD3<Float>], head: SIMD3<Float>)? {
    guard !rear, let face, let arView else { return nil }
    let up = SIMD3<Float>(0, 1, 0)
    let at = SIMD3<Float>(face.columns.3.x, face.columns.3.y, face.columns.3.z)
    let facing = SIMD3<Float>(face.columns.2.x, face.columns.2.y, face.columns.2.z)
    guard let forward = SelfieBody.heading(face: facing, toCamera: arView.cameraTransform.translation - at) else { return nil }
    let left = simd_cross(up, forward)
    // The head's centre sits a little behind the face anchor (which is at the face's surface).
    let head = at - simd_normalize(facing) * 0.06
    var shape = armLengths.apply(to: sideVotes < 0 ? SelfieBody.mirrored(bodyShape) : bodyShape)
    // An old 3D pose still gives the person's size, but its arms would be frozen: let them hang.
    if !shapeIsFresh { shape = SelfieBody.armsDown(shape) }
    return (shape.mapValues { head + left * $0.x + up * $0.y + forward * $0.z }, head)
  }

  private func place() {
    guard let body = standing() else { return }
    let fresh = CACurrentMediaTime() - seenBodyAt < 0.5
    take(fresh ? SelfieBody.apply(seen, to: body.joints, head: body.head) : body.joints)
  }

  private func take(_ found: [Key: SIMD3<Float>]) {
    // Light smoothing takes the jitter out without lagging behind fast moves.
    for (key, p) in found {
      if let old = smoothed[key], simd_distance(old, p) < 0.25 {
        smoothed[key] = old + (p - old) * 0.55
      } else {
        smoothed[key] = p
      }
    }
    // Forget what is no longer tracked (a hand gone from the picture).
    smoothed = smoothed.filter { found[$0.key] != nil }
    joints = smoothed
    seenAt = CACurrentMediaTime()
    onBody?(TrackedBody(joints: joints, head: rear ? nil : headPose, at: seenAt))
    pose()
  }

  // Hidden when the person is lost for a moment.
  func tick() {
    if root.isEnabled, waiting || CACurrentMediaTime() - seenAt > 0.6 { root.isEnabled = false }
  }

  // MARK: - Retargeting

  private func pose() {
    guard let model, status == "ready", rig != nil,
      let placed = rig?.solve(joints, head: rear ? nil : headPose)
    else { return }
    model.jointTransforms = placed.joints
    model.orientation = placed.orientation
    model.scale = SIMD3(repeating: placed.scale)
    model.position = placed.position
    root.isEnabled = !waiting
  }
}
