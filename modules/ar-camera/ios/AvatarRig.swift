import RealityKit
import simd

// Fits the fire character's skeleton (Mixamo bone names) to a tracked body, hinge by hinge.
// - Every driven bone turns so the joint at its far end lands on the person's matching joint, and
//   stretches to the person's own bone length.
// - Elbows and knees are hinges: the upper arm and thigh also roll so the elbow or knee bends in the
//   same plane as the person's, so the forearm and shin only ever swing about the hinge (no twisting
//   or pinching of the mesh).
// - The spine bends along its length (each of its bones takes a share), not at one point.
// - The head turns with the tracked face, sized to the person's own head, set just behind the face
//   so the face worn on the live face mesh sits on it.
// - Feet stay level unless the toes are tracked (back camera).
// Pure maths on the skeleton: the app's FireAvatar feeds it, and it can be checked off the phone.
struct AvatarRig {
  enum Key: CaseIterable {
    case hips, spine, neck, head
    case leftShoulder, leftElbow, leftWrist, rightShoulder, rightElbow, rightWrist
    case leftHip, leftKnee, leftAnkle, leftToe, rightHip, rightKnee, rightAnkle, rightToe
  }
  // The joints the rig cannot do without.
  static let required: [Key] = [
    .hips, .neck, .leftShoulder, .leftElbow, .leftWrist, .rightShoulder, .rightElbow, .rightWrist,
    .leftHip, .leftKnee, .leftAnkle, .rightHip, .rightKnee, .rightAnkle,
  ]

  // The tracked face (front camera), in the world: its turn (x the face's left, y up, z out of the
  // face) and the tip of the nose.
  struct HeadPose {
    var rotation: simd_quatf
    var noseTip: SIMD3<Float>
  }

  // Where to put the model, and its joints.
  struct Placement {
    var joints: [Transform]
    var orientation: simd_quatf
    var scale: Float
    var position: SIMD3<Float>
  }

  // A hinge at the far end of a bone: the joint after it (elbow -> wrist), and which way it folds.
  private struct Hinge {
    let mid: Key
    let end: Key
    let endBone: String
    let foldsForward: Bool  // elbows fold the forearm forward, knees fold the shin back
  }
  private struct Drive {
    let bone: String
    let toward: String
    let to: Key
    var stretches = true
    var hinge: Hinge? = nil
  }
  private static let drives: [Drive] = [
    // The spine: three bones share the bend from the hips to the base of the neck.
    Drive(bone: "Spine", toward: "Neck", to: .neck),
    Drive(bone: "Spine1", toward: "Neck", to: .neck, stretches: false),
    Drive(bone: "Spine2", toward: "Neck", to: .neck, stretches: false),
    Drive(bone: "Neck", toward: "Head", to: .head),
    Drive(bone: "LeftShoulder", toward: "LeftArm", to: .leftShoulder),
    Drive(bone: "LeftArm", toward: "LeftForeArm", to: .leftElbow,
          hinge: Hinge(mid: .leftElbow, end: .leftWrist, endBone: "LeftHand", foldsForward: true)),
    Drive(bone: "LeftForeArm", toward: "LeftHand", to: .leftWrist),
    Drive(bone: "RightShoulder", toward: "RightArm", to: .rightShoulder),
    Drive(bone: "RightArm", toward: "RightForeArm", to: .rightElbow,
          hinge: Hinge(mid: .rightElbow, end: .rightWrist, endBone: "RightHand", foldsForward: true)),
    Drive(bone: "RightForeArm", toward: "RightHand", to: .rightWrist),
    Drive(bone: "LeftUpLeg", toward: "LeftLeg", to: .leftKnee,
          hinge: Hinge(mid: .leftKnee, end: .leftAnkle, endBone: "LeftFoot", foldsForward: false)),
    Drive(bone: "LeftLeg", toward: "LeftFoot", to: .leftAnkle),
    Drive(bone: "LeftFoot", toward: "LeftToeBase", to: .leftToe, stretches: false),
    Drive(bone: "RightUpLeg", toward: "RightLeg", to: .rightKnee,
          hinge: Hinge(mid: .rightKnee, end: .rightAnkle, endBone: "RightFoot", foldsForward: false)),
    Drive(bone: "RightLeg", toward: "RightFoot", to: .rightAnkle),
    Drive(bone: "RightFoot", toward: "RightToeBase", to: .rightToe, stretches: false),
  ]

  // A real face's width just under the nose (metres), and how far behind the real nose the
  // character's nose sits, so the worn face is always in front of its head.
  static let faceWidth: Float = 0.135
  static let faceInset: Float = 0.022

  private struct Fitted {
    let to: Key
    let restDirection: SIMD3<Float>
    let restLength: Float
    let chain: [Int]
    let share: Float
    let stretches: Bool
    let hinge: Hinge?
    let restHinge: SIMD3<Float>
  }

  let jointNames: [String]
  private let parent: [Int]
  private let restLocal: [Transform]
  private let restRotation: [simd_quatf]
  private let restPosition: [SIMD3<Float>]
  private var index: [String: Int] = [:]
  // Model space -> the character's own frame (x its left, y up, z the way it faces), and back.
  private let toCanonical: simd_quatf
  private let forwardInModel: SIMD3<Float>
  private let upInModel: SIMD3<Float>
  private let restTorso: Float
  private var fitted: [Int: Fitted] = [:]
  private var feet: [Int] = []
  private let head: Int?
  // The model's own face: its nose tip from the head joint (character frame, model units), and its
  // width at the nose.
  private(set) var noseFromHead: SIMD3<Float>?
  private(set) var modelFaceWidth: Float?
  // Each hinge's last fold axis (model space): kept while the limb is straight, when the fold
  // can't be seen.
  private var lastHinge: [Int: SIMD3<Float>] = [:]

  init?(names: [String], restLocal: [Transform], headPoints: [SIMD3<Float>] = []) {
    jointNames = names
    self.restLocal = restLocal
    parent = names.map { name in
      let path = name.split(separator: "/")
      guard path.count > 1 else { return -1 }
      return names.firstIndex(of: path.dropLast().joined(separator: "/")) ?? -1
    }
    for (i, name) in names.enumerated() { index[Self.shortName(name)] = i }
    var rotations = [simd_quatf](repeating: simd_quatf(angle: 0, axis: [0, 1, 0]), count: names.count)
    var positions = [SIMD3<Float>](repeating: .zero, count: names.count)
    for i in names.indices {
      // Parents come before their children in a USD skeleton's joint list.
      let p = parent[i]
      if p >= 0 {
        rotations[i] = rotations[p] * restLocal[i].rotation
        positions[i] = positions[p] + rotations[p].act(restLocal[i].translation * restLocal[p].scale)
      } else {
        rotations[i] = restLocal[i].rotation
        positions[i] = restLocal[i].translation
      }
    }
    restRotation = rotations
    restPosition = positions
    head = index["Head"]

    guard let hips = index["Hips"], let neck = index["Neck"], let l = index["LeftUpLeg"], let r = index["RightUpLeg"] else { return nil }
    let up = simd_normalize(positions[neck] - positions[hips])
    var left = positions[l] - positions[r]
    left = simd_normalize(left - simd_dot(left, up) * up)
    let forward = simd_cross(left, up)
    toCanonical = simd_quatf(simd_float3x3(columns: (left, up, forward))).inverse
    forwardInModel = forward
    upInModel = up
    restTorso = simd_length(positions[neck] - positions[hips])

    // Bones that reach for the same joint share the turn: the first takes 1/3, the next 1/2 of
    // what is left, the last the rest.
    let usable = Self.drives.filter { index[$0.bone] != nil && index[$0.toward] != nil }
    for (n, d) in usable.enumerated() {
      guard let i = index[d.bone], let c = index[d.toward] else { continue }
      var chain: [Int] = []
      var j = parent[c]
      while j >= 0 { chain.append(j); if j == i { break }; j = parent[j] }
      guard chain.last == i else { continue }
      let after = usable[(n + 1)...].filter { $0.toward == d.toward && $0.to == d.to }.count
      let direction = simd_normalize(positions[c] - positions[i])
      var restHinge = SIMD3<Float>(1, 0, 0)
      if let hinge = d.hinge, let end = index[hinge.endBone] {
        // The way the model's own limb is folded, if it is; otherwise the way it would fold.
        let lower = simd_normalize(positions[end] - positions[c])
        let folded = simd_cross(direction, lower)
        let natural = Self.foldAxis(direction, forward: forward, up: up, foldsForward: hinge.foldsForward)
        restHinge = simd_length(folded) > 0.25 && simd_dot(folded, natural) > -0.2 ? simd_normalize(folded) : natural
        restHinge = simd_normalize(restHinge - simd_dot(restHinge, direction) * direction)
      }
      fitted[i] = Fitted(
        to: d.to, restDirection: direction, restLength: simd_distance(positions[i], positions[c]), chain: chain,
        share: 1 / Float(after + 1), stretches: d.stretches, hinge: d.hinge, restHinge: restHinge)
    }
    feet = ["LeftFoot", "RightFoot"].compactMap { index[$0] }
    analyseFace(headPoints)
  }

  static func shortName(_ name: String) -> String {
    // "mixamorig_Hips/…/mixamorig_LeftArm" -> "LeftArm"
    let last = name.split(separator: "/").last.map(String.init) ?? name
    return last.replacingOccurrences(of: "mixamorig_", with: "").replacingOccurrences(of: "mixamorig:", with: "")
  }

  // The axis a limb folds about when nothing says otherwise: an elbow folds the forearm forward,
  // a knee folds the shin back.
  private static func foldAxis(_ direction: SIMD3<Float>, forward: SIMD3<Float>, up: SIMD3<Float>, foldsForward: Bool) -> SIMD3<Float> {
    let toward = foldsForward ? forward : -forward
    var axis = simd_cross(direction, toward)
    // Pointing straight forward or back: fold upward instead.
    if simd_length(axis) < 0.2 { axis = simd_cross(direction, foldsForward ? up : -up) }
    return simd_normalize(axis)
  }

  // The model's face, from the vertices the head carries: the nose is the most forward point of the
  // lower head (the crown's spikes are above it), the face's width is measured across it.
  private mutating func analyseFace(_ points: [SIMD3<Float>]) {
    guard let head, points.count > 50 else { return }
    let origin = restPosition[head]
    let local = points.map { toCanonical.act($0 - origin) }
    let heights = local.map(\.y).sorted()
    let top = heights[Int(Float(heights.count - 1) * 0.9)]
    let low = heights[Int(Float(heights.count - 1) * 0.02)]
    let span = max(top - low, 0.0001)
    let widths = local.map { abs($0.x) }.sorted()
    let half = widths[Int(Float(widths.count - 1) * 0.95)]
    let face = local.filter { $0.y > low + span * 0.15 && $0.y < low + span * 0.75 && abs($0.x) < half * 0.35 }
    guard let nose = face.max(by: { $0.z < $1.z }) else { return }
    // Across the face just under the nose, at the front: the crown's spikes flank the face higher
    // up and further back.
    guard let back = local.map(\.z).min() else { return }
    let band = local.filter { abs($0.y - (nose.y - span * 0.07)) < span * 0.05 && $0.z > nose.z - (nose.z - back) * 0.2 }
    guard let minX = band.map(\.x).min(), let maxX = band.map(\.x).max(), maxX - minX > 0 else { return }
    noseFromHead = [0, nose.y, nose.z]
    modelFaceWidth = maxX - minX
  }

  // A turn from one direction to another (any axis for opposite directions).
  private static func turn(from a: SIMD3<Float>, to b: SIMD3<Float>) -> simd_quatf {
    let d = simd_dot(a, b)
    if d > -0.9999 { return simd_quatf(from: a, to: b) }
    var axis = simd_cross(a, [1, 0, 0])
    if simd_length(axis) < 0.1 { axis = simd_cross(a, [0, 1, 0]) }
    return simd_quatf(angle: .pi, axis: simd_normalize(axis))
  }

  // A turn about `axis` taking `a` to `b` (both across the axis).
  private static func roll(about axis: SIMD3<Float>, from a: SIMD3<Float>, to b: SIMD3<Float>) -> simd_quatf {
    let angle = atan2(simd_dot(simd_cross(a, b), axis), simd_dot(a, b))
    return simd_quatf(angle: angle, axis: axis)
  }

  private static func across(_ v: SIMD3<Float>, _ axis: SIMD3<Float>) -> SIMD3<Float>? {
    let p = v - simd_dot(v, axis) * axis
    let l = simd_length(p)
    return l > 0.0001 ? p / l : nil
  }

  // The model's joints for the tracked body (world, metres), and where the model goes.
  mutating func solve(_ joints: [Key: SIMD3<Float>], head headPose: HeadPose? = nil) -> Placement? {
    guard let hips = joints[.hips], let neck = joints[.neck], let lHip = joints[.leftHip], let rHip = joints[.rightHip],
      let hipsJoint = index["Hips"]
    else { return nil }

    // The person's frame in the world, and so how the whole character is turned.
    let up = simd_normalize(neck - hips)
    var left = lHip - rHip
    left = simd_normalize(left - simd_dot(left, up) * up)
    let forward = simd_cross(left, up)
    let turn = simd_quatf(simd_float3x3(columns: (left, up, forward))) * toCanonical
    let inverseTurn = turn.inverse

    // Overall size from the torso; each bone then reaches exactly to the person's matching joint.
    let size = max(0.3, min(3, simd_distance(hips, neck) / max(restTorso, 0.001)))
    let origin = hips - turn.act(restPosition[hipsJoint] * size)
    func inModel(_ w: SIMD3<Float>) -> SIMD3<Float> { inverseTurn.act(w - origin) / size }

    // The head: turned with the face, as big as the person's, its nose just behind theirs.
    var targets = joints
    var headScale: Float = 1
    var headRotation: simd_quatf?
    if let headPose, let head {
      if let width = modelFaceWidth { headScale = max(0.5, min(3, Self.faceWidth / (width * size))) }
      headRotation = inverseTurn * headPose.rotation * toCanonical * restRotation[head]
      if let nose = noseFromHead {
        let outOfFace = headPose.rotation.act([0, 0, 1])
        targets[.head] = headPose.noseTip - headPose.rotation.act(nose * size * headScale) - outOfFace * Self.faceInset
      }
    }

    var local = restLocal
    var globalRotation = [simd_quatf](repeating: simd_quatf(angle: 0, axis: [0, 1, 0]), count: local.count)
    var globalPosition = [SIMD3<Float>](repeating: .zero, count: local.count)
    // Each joint's size against the whole model's. A bone is lengthened to the person's by growing
    // it evenly (not by moving the joint after it out): its own stretch of mesh grows with it, so
    // the body stays one smooth piece across every joint. What it carries is shrunk back.
    var grown = [Float](repeating: 1, count: local.count)
    var sized = [Bool](repeating: false, count: local.count)
    let neckJoint = index["Neck"]

    for i in local.indices {
      let p = parent[i]
      if !sized[i] { grown[i] = p >= 0 ? grown[p] : 1 }
      let parentRotation = p >= 0 ? globalRotation[p] : simd_quatf(angle: 0, axis: [0, 1, 0])
      let here = p >= 0
        ? globalPosition[p] + parentRotation.act(restLocal[i].translation * restLocal[p].scale * grown[p])
        : restLocal[i].translation
      let unchanged = parentRotation * restLocal[i].rotation
      var mine = unchanged

      if let f = fitted[i], let target = targets[f.to] {
        // How the bone is turned from rest so far (by its parents).
        let sinceRest = unchanged * restRotation[i].inverse
        let toTarget = inModel(target) - here
        let reach = simd_length(toTarget)
        if reach > 0.001 {
          let aim = toTarget / reach
          var swing = Self.turn(from: sinceRest.act(f.restDirection), to: aim)
          if f.share < 1 { swing = simd_slerp(simd_quatf(angle: 0, axis: [0, 1, 0]), swing, f.share) }
          mine = swing * unchanged

          // A hinge: roll the bone so the elbow or knee folds in the person's plane.
          if let hinge = f.hinge, let mid = targets[hinge.mid], let end = targets[hinge.end] {
            let natural = Self.foldAxis(aim, forward: forwardInModel, up: upInModel, foldsForward: hinge.foldsForward)
            let previous = lastHinge[i].flatMap { Self.across($0, aim) } ?? natural
            var want = previous
            let lower = inModel(end) - inModel(mid)
            if simd_length(lower) > 0.001 {
              let folded = simd_cross(aim, simd_normalize(lower))
              let fold = simd_length(folded)
              if fold > 0.0001 {
                let seen = folded / fold
                // How sure the fold is: none when straight, full from about 20 degrees. A fold the
                // wrong way (a knee bending forward) is noise.
                var trust = max(0, min(1, (fold - 0.08) / 0.25))
                if !hinge.foldsForward, simd_dot(seen, natural) < 0 { trust = 0 }
                if hinge.foldsForward, simd_dot(seen, previous) < 0, fold < 0.6 { trust = 0 }
                want = simd_normalize(previous * (1 - trust) + seen * trust)
              }
            }
            // Ease towards it, which takes out jitter.
            if let w = Self.across(simd_normalize(previous * 0.4 + want * 0.6), aim) { want = w }
            lastHinge[i] = want
            let swung = (swing * sinceRest).act(f.restHinge)
            if let have = Self.across(swung, aim) {
              mine = Self.roll(about: aim, from: have, to: want) * mine
            }
          }

          // The neck reaches the head only when the face places it (the trackers' "head" is the
          // middle of the head, not where the neck ends).
          if f.stretches, i != neckJoint || headPose != nil {
            let ratio = max(0.5, min(2, reach / max(f.restLength * grown[i], 0.001))) * grown[i]
            for j in f.chain { grown[j] = ratio; sized[j] = true }
          }
        }
      } else if feet.contains(i) {
        // Untracked feet stay level, pointing the way the body faces.
        mine = restRotation[i]
      }
      if i == head, let headRotation {
        mine = headRotation
        grown[i] = headScale
      }

      globalRotation[i] = mine
      globalPosition[i] = here
      local[i].rotation = parentRotation.inverse * mine
      local[i].scale = restLocal[i].scale * (grown[i] / (p >= 0 ? grown[p] : 1))
    }

    return Placement(joints: local, orientation: turn, scale: size, position: origin)
  }

  // The vertices the head carries (model space, at rest): those mostly weighted to the head or
  // anything under it (the crown, the eyes).
  @available(iOS 18.0, macOS 15.0, *)
  static func headPoints(of model: ModelEntity) -> [SIMD3<Float>] {
    guard let mesh = model.model?.mesh else { return [] }
    var points: [SIMD3<Float>] = []
    for part in mesh.contents.models.flatMap({ $0.parts }) {
      guard let influences = part.jointInfluences, let skeletonID = part.skeletonID,
        let skeleton = mesh.contents.skeletons[skeletonID]
      else { continue }
      let inHead = skeleton.joints.map { shortName($0.name).contains("Head") || shortName($0.name).contains("Eye") }
      let positions = part.positions.elements
      let weights = influences.influences.elements
      guard !positions.isEmpty, weights.count % positions.count == 0 else { continue }
      let per = weights.count / positions.count
      for (v, position) in positions.enumerated() {
        var head: Float = 0
        for k in 0..<per {
          let w = weights[v * per + k]
          if w.jointIndex < inHead.count, inHead[w.jointIndex] { head += w.weight }
        }
        if head > 0.6 { points.append(position) }
      }
    }
    return points
  }
}
