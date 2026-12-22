import ARKit
import RealityKit
import Vision

// "avatar": the rigged 3D fire character (assets/fire-figure.usdz, Mixamo bone names) worn over the
// person, moving with them joint by joint.
// - Back camera: ARKit's 3D body tracking (ARBodyAnchor) gives the person's joints in the world.
// - Front camera: the tracked face places the body, so the character's neck meets the real head.
//   The arms, shoulders and lean come from Vision's 2D body pose, which also works when only the
//   upper body is in view (a selfie). Vision's 3D pose (iOS 17), when it finds one, gives the
//   person's proportions, legs, and the arms the 2D pose can't see.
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
  // What the 2D pose last showed, from the head's centre (world axes, metres).
  private var seen = SelfieBody.Seen()
  private var seenBodyAt: TimeInterval = 0
  private var armSeenAt: [Key: TimeInterval] = [:]
  // Whether Vision's left is the person's right (a mirrored picture): decided by several looks.
  private var sideVotes = 0
  private var face: simd_float4x4?
  private var headPose: AvatarRig.HeadPose?
  // The face mesh's nose-tip vertex (the most forward one), found once.
  private var noseVertex: Int?
  private let queue = DispatchQueue(label: "anima.avatar-pose", qos: .userInteractive)
  private var busy = false
  private var frameIndex = 0

  private(set) var status = "loading"
  // Looks at the body, and in how many the 2D pose showed an arm and the 3D pose a body.
  private var looks = 0, armLooks = 0, poses = 0
  private var lookMs = 0.0

  // For the app's log: why the arms do or don't move.
  var report: String {
    if rear { return "\(status), back camera, \(poses) bodies" }
    let ms = looks > 0 ? Int(lookMs / Double(looks)) : 0
    return "\(status), arms in \(armLooks)/\(looks) looks, 3D body in \(poses), \(ms) ms, sides \(sideVotes < 0 ? "swapped" : "as seen")"
  }

  init(arView: ARView, rear: Bool) {
    self.arView = arView
    self.rear = rear
    root.isEnabled = false
    arView.scene.addAnchor(root)
    load()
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
    let vertices = anchor.geometry.vertices
    if noseVertex == nil || noseVertex! >= vertices.count {
      noseVertex = vertices.indices.max(by: { vertices[$0].z < vertices[$1].z })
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
    let upright = RearFace.orientation(display)
    let want3D = looks % 4 == 0
    queue.async { [weak self] in
      let started = CACurrentMediaTime()
      let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: upright)
      let flat = VNDetectHumanBodyPoseRequest()
      try? handler.perform([flat])
      let people = (flat.results ?? []).map { Self.points(of: $0, upright: upright, display: display, viewSize: viewSize) }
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
        self.looks += 1
        self.lookMs += ms
        if let shape {
          self.bodyShape = shape
          self.shapeAt = CACurrentMediaTime()
          self.poses += 1
        }
        self.see(people)
      }
    }
  }

  // A person's joints on screen (points), those Vision is fairly sure of.
  private static func points(of body: VNHumanBodyPoseObservation, upright: CGImagePropertyOrientation,
                             display: CGAffineTransform, viewSize: CGSize) -> [Key: CGPoint] {
    let names: [Key: VNHumanBodyPoseObservation.JointName] = [
      .leftShoulder: .leftShoulder, .leftElbow: .leftElbow, .leftWrist: .leftWrist,
      .rightShoulder: .rightShoulder, .rightElbow: .rightElbow, .rightWrist: .rightWrist,
      .leftHip: .leftHip, .rightHip: .rightHip,
    ]
    guard let all = try? body.recognizedPoints(.all) else { return [:] }
    var out: [Key: CGPoint] = [:]
    for (key, name) in names {
      guard let p = all[name], p.confidence > 0.3 else { continue }
      let n = RearFace.toBuffer(p.location, upright).applying(display)
      out[key] = CGPoint(x: n.x * viewSize.width, y: n.y * viewSize.height)
    }
    return out
  }

  // The 2D joints of whoever wears the tracked face, set in the world.
  private func see(_ people: [[Key: CGPoint]]) {
    guard let arView, let body = standing() else { return }
    let eye = arView.cameraTransform.translation
    var best: (seen: SelfieBody.Seen, vote: Int)?
    for person in people {
      var rays: [Key: SIMD3<Float>] = [:]
      for (key, p) in person {
        if let ray = arView.ray(through: p) { rays[key] = simd_normalize(ray.direction) }
      }
      let vote = SelfieBody.sideVote(rays, body: body.joints, eye: eye)
      let swapped = sideVotes + vote < 0
      if swapped { rays = SelfieBody.swapSides(rays) }
      let found = SelfieBody.place(rays, body: body.joints, eye: eye, head: body.head, known: shapeIsFresh)
      guard found.miss < 0.4 else { continue }  // someone else in the picture
      if best == nil || found.miss < best!.seen.miss { best = (found, vote) }
    }
    guard let best else { return }
    sideVotes = max(-6, min(6, sideVotes + best.vote))
    let now = CACurrentMediaTime()
    var arms = best.seen.arms
    for key in arms.keys { armSeenAt[key] = now }
    if arms[.leftElbow] != nil || arms[.rightElbow] != nil { armLooks += 1 }
    // A joint missed for a moment stays where it was, so the arm doesn't flick down and back.
    for (key, p) in seen.arms where arms[key] == nil && now - (armSeenAt[key] ?? 0) < 0.4 { arms[key] = p }
    seen = best.seen
    seen.arms = arms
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
    var shape = sideVotes < 0 ? SelfieBody.mirrored(bodyShape) : bodyShape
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
    joints = smoothed
    seenAt = CACurrentMediaTime()
    pose()
  }

  // Hidden when the person is lost for a moment.
  func tick() {
    if root.isEnabled, CACurrentMediaTime() - seenAt > 0.6 { root.isEnabled = false }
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
    root.isEnabled = true
  }
}
