import ARKit
import RealityKit
import Vision

// "avatar": the rigged 3D fire character (assets/fire-figure.usdz, Mixamo bone names) worn over the
// person, moving with them joint by joint.
// - Back camera: ARKit's 3D body tracking (ARBodyAnchor) gives the person's joints in the world.
// - Front camera: Vision's 3D body pose (iOS 17) gives the joints' shape; the tracked face places
//   and turns it, so the character's neck meets the real head.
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

  // Front camera: Vision's 3D pose, in the person's own frame (x their left, y up, z forward).
  private var bodyShape: [Key: SIMD3<Float>]?
  private var face: simd_float4x4?
  private var headPose: AvatarRig.HeadPose?
  // The face mesh's nose-tip vertex (the most forward one), found once.
  private var noseVertex: Int?
  private let queue = DispatchQueue(label: "anima.avatar-pose", qos: .userInteractive)
  private var busy = false
  private var frameIndex = 0

  private(set) var status = "loading"
  private(set) var poses = 0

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
    if AvatarRig.required.allSatisfy({ found[$0] != nil }) { take(found) }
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

  // Front camera: Vision's 3D body pose, every third frame, off the main thread.
  func update(frame: ARFrame) {
    frameIndex += 1
    guard !rear, !busy, frameIndex % 3 == 0, let arView else { return }
    guard #available(iOS 17.0, *) else { status = "the front camera needs iOS 17"; return }
    busy = true
    let buffer = frame.capturedImage
    let orientation = arView.window?.windowScene?.interfaceOrientation ?? .portrait
    let upright = RearFace.orientation(frame.displayTransform(for: orientation, viewportSize: arView.bounds.size))
    queue.async { [weak self] in
      let request = VNDetectHumanBodyPose3DRequest()
      try? VNImageRequestHandler(cvPixelBuffer: buffer, orientation: upright).perform([request])
      let shape = request.results?.first.flatMap(Self.shape(of:))
      DispatchQueue.main.async {
        guard let self else { return }
        self.busy = false
        if let shape {
          self.bodyShape = shape
          self.poses += 1
          self.place()
        }
      }
    }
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

  // Front camera: the body's shape set under the tracked head, turned the way the face looks
  // (only its heading: the body stays upright).
  private func place() {
    guard !rear, let face, let shape = bodyShape else { return }
    let worldUp = SIMD3<Float>(0, 1, 0)
    var forward = SIMD3<Float>(face.columns.2.x, face.columns.2.y, face.columns.2.z)
    forward -= simd_dot(forward, worldUp) * worldUp
    guard simd_length(forward) > 0.01 else { return }
    forward = simd_normalize(forward)
    let left = simd_cross(worldUp, forward)
    // The head's centre sits a little behind the face anchor (which is at the face's surface).
    let headCentre = SIMD3<Float>(face.columns.3.x, face.columns.3.y, face.columns.3.z) - forward * 0.06
    take(shape.mapValues { headCentre + left * $0.x + worldUp * $0.y + forward * $0.z })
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
