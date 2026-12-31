import Foundation
import simd

// Turns what MediaPipe sees of a person into where their joints are in space, and those into the turns
// of a character's bones. Only arithmetic, so it can be run and tested off the phone.
//
// MediaPipe gives 33 points twice: in the picture, where they are right, and in metres round the hips,
// where the distances from the camera are rough. So every point stays on its line of sight, and only how
// far along it goes is worked out: from the face (ARKit knows its distance) and from arms that keep their
// length. Without that a raised arm shrinks, or sinks into the chest.
//
// Left and right are the character's own: it faces the camera, so its left is on the right of the screen.

// One look. `sight`: where the point is on a plane 1 m from the camera, x to the right and y down.
// `metres`: from the middle of the hips, x to the right, y down, z away from the camera.
struct BodyLook {
  var sight: [SIMD2<Float>]
  var metres: [SIMD3<Float>]
  var visible: [Float]  // 0-1
  var inside: [Bool]  // in the picture, not guessed beyond its edge
}

// MediaPipe's numbers for the points used.
enum Mark {
  static let nose = 0, leftEye = 2, rightEye = 5, leftEar = 7, rightEar = 8
  static let leftShoulder = 11, rightShoulder = 12, leftHip = 23, rightHip = 24
  struct Arm { let shoulder: Int, elbow: Int, wrist: Int, little: Int, index: Int, thumb: Int }
  struct Leg { let hip: Int, knee: Int, ankle: Int, toe: Int }
  static let arms = [Arm(shoulder: 11, elbow: 13, wrist: 15, little: 17, index: 19, thumb: 21),
                     Arm(shoulder: 12, elbow: 14, wrist: 16, little: 18, index: 20, thumb: 22)]
  static let legs = [Leg(hip: 23, knee: 25, ankle: 27, toe: 31), Leg(hip: 24, knee: 26, ankle: 28, toe: 32)]
  static let count = 33
}

struct BodySolver {
  // The character's own measures at rest, in metres.
  static let shoulders: Float = 0.35, upperArm: Float = 0.28, foreArm: Float = 0.25

  // The person's size, 1 = as the character is modelled.
  private(set) var size: Float = 1
  private var sizes: [Float] = []
  private var sight: [SIMD2<Float>] = [], metres: [SIMD3<Float>] = []
  private var hips: Float = 0  // their distance as MediaPipe's own measures have it
  private var scale: Float = 1  // real metres for each of MediaPipe's
  private var known = false
  private var reach: [Int: Float] = [:]  // elbows and wrists: how far away they were
  private var hang: [Float] = [0, 0], since: [Float] = [9, 9]  // seconds since each hand was surely seen
  private var held: [Int] = [0, 0]  // looks in a row in which each arm was somewhere it can't have got to
  private var handFar: [Float] = [0, 0]  // how far away each hand is by its size in the picture, 0 = not known
  // How big each paw is drawn, 1 = as big as it usually is.
  private(set) var paws: [Float] = [1, 1]
  // How much of the tail there is: none while the hips are out of the picture, where its tip beside a
  // shoulder is only a blob.
  private(set) var tail: Float = 0

  mutating func forget() { self = BodySolver() }
  // The phone is held another way: where things were in the picture means nothing now, how big the person is does.
  mutating func turned() { sight = [] }

  // The points in the camera's own space: x right, y up, z back toward the viewer.
  // face: how far away the middle of the head is, when ARKit knows. seconds: since the last look.
  mutating func points(_ look: BodyLook, face: Float?, seconds: Float) -> [SIMD3<Float>]? {
    guard look.sight.count >= Mark.count, look.metres.count >= Mark.count else { return nil }
    let fresh = sight.isEmpty || seconds > 0.6
    if fresh { sight = look.sight; metres = look.metres; reach = [:]; known = false }
    // How much of the way to go at each look; the numbers are for 25 a second.
    func ease(_ a: Float) -> Float { fresh ? 1 : 1 - pow(1 - a, min(3, seconds * 25)) }
    let quick = ease(0.7), steady = ease(0.45)
    // One wrong guess of a hand that was in full view until now, somewhere else altogether, is left out. When it
    // stays there it is true.
    var skip = Set<Int>()
    for (side, arm) in Mark.arms.enumerated() where !fresh {
      let moved = simd_distance(look.sight[arm.wrist], sight[arm.wrist]) * (reach[arm.wrist] ?? 0.5)
      if since[side] == 0 || held[side] > 0, held[side] < 4, moved > max(0.3, 9 * seconds) {
        held[side] += 1
        skip.formUnion([arm.elbow, arm.wrist, arm.little, arm.index, arm.thumb])
      } else { held[side] = 0 }
    }
    for i in 0..<Mark.count where !skip.contains(i) {
      sight[i] += (look.sight[i] - sight[i]) * quick
      metres[i] += (look.metres[i] - metres[i]) * steady
    }

    // How far away the hips are: where MediaPipe's own body best covers the points in the picture.
    let ears = (metres[Mark.leftEar].z + metres[Mark.rightEar].z) / 2
    if let fitted = distance(look) {
      if let face {
        let now = face / max(0.1, fitted + ears)
        scale = known ? scale + (now - scale) * ease(0.06) : now
        scale = max(0.6, min(1.6, scale))
      }
      hips = known ? hips + (fitted - hips) * ease(0.15) : fitted
      known = true
    }
    guard known else { return nil }
    // The face's distance is exact, and there at once when the person leans in.
    if let face { hips = face / scale - ears }

    func place(_ i: Int, _ far: Float) -> SIMD3<Float> { [sight[i].x * far, -sight[i].y * far, -far] }
    var p = (0..<Mark.count).map { place($0, max(0.18, (hips + metres[$0].z) * scale)) }

    let ls = Mark.leftShoulder, rs = Mark.rightShoulder
    if look.visible[ls] > 0.6, look.visible[rs] > 0.6, look.inside[ls], look.inside[rs] {
      sizes.append(simd_distance(p[ls], p[rs]) / Self.shoulders * 1.06)
      if sizes.count > 90 { sizes.removeFirst() }
      let middle = max(0.7, min(1.4, sizes.sorted()[sizes.count / 2]))
      size = sizes.count < 5 ? middle : size + (middle - size) * ease(0.1)
    }

    let hipsSeen = [Mark.leftHip, Mark.rightHip].allSatisfy { look.visible[$0] > 0.5 && look.inside[$0] }
    tail += ((hipsSeen ? 1 : 0) - tail) * ease(0.1)
    let neck = (p[ls] + p[rs]) / 2, pelvis = (p[Mark.leftHip] + p[Mark.rightHip]) / 2
    let headFar = -(p[Mark.leftEar].z + p[Mark.rightEar].z) / 2
    for (side, arm) in Mark.arms.enumerated() {
      let hand = held[side] > 0 ? nil : handDistance(arm, look)
      if let hand { handFar[side] += (hand - handFar[side]) * (handFar[side] == 0 ? 1 : ease(0.3)) }
      // What isn't surely seen is a guess, and a wrong one right at the lens fills the picture.
      let least: [Float] = [arm.elbow, arm.wrist].map { look.visible[$0] > 0.5 && look.inside[$0] ? 0.2 : max(0.2, headFar * 0.55) }
      bend(&p, arm, neck, pelvis, ease(0.5), noNearer: handFar[side] * 0.9, least: least, most: 4 * min(0.1, seconds),
           head: (p[Mark.leftEar] + p[Mark.rightEar]) / 2)
      // Beside the lens a small mistake in the distance is a paw over the whole face: it keeps to the
      // size of the real hand.
      let paw = max(0.3, min(1, -p[arm.wrist].z / (handFar[side] > 0 ? handFar[side] : headFar * 0.55)))
      // Smaller at once, larger slowly.
      paws[side] = min(paw, paws[side] + (paw - paws[side]) * ease(0.3))
      since[side] = look.visible[arm.wrist] > 0.6 ? 0 : since[side] + min(1, seconds)
      rest(&p, arm, side, look, ease(0.15), ease(0.4))
    }
    return p
  }

  // Least squares over the points seen in the picture.
  private func distance(_ look: BodyLook) -> Float? {
    // For each point two lines: X + x - u (Z + z) = 0 and the same for y. Unknown: X, Y and Z.
    var a = simd_float3x3(), b = SIMD3<Float>.zero, n = 0
    for i in [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28] where look.visible[i] > 0.6 && look.inside[i] {
      let u = sight[i], m = metres[i]
      for (row, y) in [(SIMD3<Float>(1, 0, -u.x), u.x * m.z - m.x), (SIMD3<Float>(0, 1, -u.y), u.y * m.z - m.y)] {
        a.columns.0 += row * row.x
        a.columns.1 += row * row.y
        a.columns.2 += row * row.z
        b += row * y
      }
      n += 1
    }
    guard n > 3, abs(a.determinant) > 1e-6 else { return nil }
    let far = (a.inverse * b).z
    return far.isFinite && far > 0.1 && far < 8 ? far : nil
  }

  // How far away a hand is, by how big it looks. Seen end on it looks smaller, so further than it is:
  // the larger of its length and width counts.
  private func handDistance(_ arm: Mark.Arm, _ look: BodyLook) -> Float? {
    guard look.visible[arm.wrist] > 0.5, look.inside[arm.wrist], look.inside[arm.index] else { return nil }
    let big = max(simd_distance(sight[arm.wrist], sight[arm.index]) / 0.095, simd_distance(sight[arm.index], sight[arm.little]) / 0.065)
    return big > 0.2 ? size / big : nil
  }

  // Elbow, then wrist: along the line of sight to where the arm has its own length. least: how near each may get;
  // most: how much nearer in one look.
  private mutating func bend(_ p: inout [SIMD3<Float>], _ arm: Mark.Arm, _ neck: SIMD3<Float>, _ pelvis: SIMD3<Float>, _ half: Float, noNearer: Float,
                             least: [Float], most: Float, head: SIMD3<Float>) {
    for (from, to, length) in [(arm.shoulder, arm.elbow, Self.upperArm), (arm.elbow, arm.wrist, Self.foreArm)] {
      let start = p[from], rough = -p[to].z, ray = SIMD3<Float>(sight[to].x, -sight[to].y, -1)
      let long = length * size * 1.03
      let a = simd_dot(ray, ray), b = -2 * simd_dot(ray, start), c = simd_dot(start, start) - long * long
      let under = b * b - 4 * a * c
      var far = -b / (2 * a)  // too far to the side to reach: the nearest there is
      if under >= 0 {
        // Two places fit, one nearer and one further. The one it was at before, or MediaPipe's.
        let guess = reach[to].map { ($0 + rough) / 2 } ?? rough
        let step = under.squareRoot() / (2 * a)
        far = abs(far - step - guess) < abs(far + step - guess) ? far - step : far + step
      }
      // Over the body in the picture, and not clearly behind it: then it is in front of it.
      let at = SIMD2(p[to].x, p[to].y) / rough
      let top = SIMD2(neck.x, neck.y) / -neck.z, low = SIMD2(pelvis.x, pelvis.y) / -pelvis.z
      let down = low - top, t = max(0, min(1, simd_dot(at - top, down) / max(1e-6, simd_dot(down, down))))
      let wide = 0.17 * size / -neck.z, chest = -(neck.z * (1 - t) + pelvis.z * t)
      let on = max(0, min(1, (wide * 1.5 - simd_distance(at, top + down * t)) / (wide * 0.5)))
      // An arm of the character's length can end much nearer than the person's own hand is.
      far = max(far, to == arm.wrist ? noNearer : noNearer - 0.05)
      if on > 0, rough < chest + 0.05 {
        let front = chest - (to == arm.wrist ? 0.21 : 0.12) * size
        far = min(far, far + (min(far, front) - far) * on)
      }
      // The character's head is wider than the person's: a hand held up beside it, or what is in it, would
      // be partly behind the cheek. So it comes in front, unless it is behind the person's head.
      if to == arm.wrist, rough < -head.z + 0.08 {
        let apart = simd_distance(at, SIMD2(head.x, head.y) / -head.z) * -head.z
        let beside = max(0, min(1, (0.34 * size - apart) / 0.08))
        far += (min(far, max(-head.z - 0.2 * size, noNearer * 0.7)) - far) * beside
      }
      far = max(far, to == arm.wrist ? least[1] : least[0])
      if let old = reach[to] { far = max(old + (far - old) * half, old - most) }
      reach[to] = far
      p[to] = ray * far
    }
    for i in [arm.little, arm.index, arm.thumb] {
      let far = max(0.2, -p[arm.wrist].z + (metres[i].z - metres[arm.wrist].z) * scale)
      p[i] = [sight[i].x * far, -sight[i].y * far, -far]
    }
  }

  // A hand MediaPipe can't see, though it says it is in the picture, is a guess that jumps about: that arm
  // hangs by the side instead.
  private mutating func rest(_ p: inout [SIMD3<Float>], _ arm: Mark.Arm, _ side: Int, _ look: BodyLook, _ slow: Float, _ quick: Float) {
    // Once down it takes a surer look to raise it: a hidden hand is found for a moment now and then.
    let unseen = look.visible[arm.wrist] < (hang[side] > 0.5 ? 0.7 : 0.35) && look.inside[arm.wrist] || look.visible[arm.wrist] < 0.1
    // Just gone over the edge of the picture: its fingers are often still there.
    let leaving = !look.inside[arm.wrist] && since[side] < 0.5
    // Down softly, up at once: the real hand is there already.
    hang[side] += unseen && !leaving ? (1 - hang[side]) * slow : -hang[side] * quick
    let t = hang[side]
    guard t > 0.01 else { return }
    let ls = Mark.leftShoulder, rs = Mark.rightShoulder
    let down = Self.unit(p[Mark.leftHip] + p[Mark.rightHip] - p[ls] - p[rs], [0, -1, 0])
    let out = Self.unit(p[ls] - p[rs], [1, 0, 0]) * (side == 0 ? 1 : -1)
    let elbow = p[arm.shoulder] + Self.unit(down + 0.25 * out, down) * Self.upperArm * size
    let wrist = elbow + down * Self.foreArm * size
    let old = p[arm.wrist]
    p[arm.elbow] += (elbow - p[arm.elbow]) * t
    p[arm.wrist] += (wrist - p[arm.wrist]) * t
    for i in [arm.little, arm.index, arm.thumb] {
      let hanging = (down * 0.08 + [0, 0, i == arm.little ? -0.02 : 0.02]) * size
      p[i] = p[arm.wrist] + (p[i] - old) * (1 - t) + hanging * t
    }
  }

  static func unit(_ v: SIMD3<Float>, _ otherwise: SIMD3<Float>) -> SIMD3<Float> {
    let long = simd_length(v)
    return long > 1e-5 ? v / long : otherwise
  }
}

// A character's bones set on the solved points, in whatever space those are in.
struct BodyBones {
  struct Bone { var turn: simd_quatf, at: SIMD3<Float>, scale: SIMD3<Float> }

  // Each bone as modelled: where it starts, and its turn (y runs along a limb).
  let rest: [String: (at: SIMD3<Float>, turn: simd_quatf)]
  static let names = ["hips", "chest"] + ["L", "R"].flatMap { s in ["upperArm", "foreArm", "hand", "thigh", "shin", "foot"].map { $0 + s } }
    + (0..<4).map { "tail\($0)" }

  // The tail swings against the hips' movement.
  private var swing: SIMD2<Float> = .zero, speed: SIMD2<Float> = .zero
  private var twist: [Float] = [0, 0]  // how far each paw is turned round its forearm
  private var lastHips: SIMD3<Float>?, clock: Float = 0

  init?(rest: [String: (at: SIMD3<Float>, turn: simd_quatf)]) {
    guard Self.names.allSatisfy({ rest[$0] != nil }) else { return nil }
    self.rest = rest
  }

  mutating func reset() { (swing, speed, lastHips, twist) = (.zero, .zero, nil, [0, 0]) }

  // Axes with y along `y`, and x as near `x` as can be.
  private static func axes(_ y: SIMD3<Float>, _ x: SIMD3<Float>) -> simd_quatf {
    let y = BodySolver.unit(y, [0, 1, 0]), z = BodySolver.unit(simd_cross(x, y), [0, 0, 1])
    return simd_quatf(simd_float3x3(columns: (simd_cross(y, z), y, z)))
  }

  // The shortest turn from one way to another.
  private static func swung(_ a: SIMD3<Float>, _ b: SIMD3<Float>) -> simd_quatf {
    let c = simd_dot(a, b)
    guard c > -0.9999 else { return simd_quatf(angle: .pi, axis: BodySolver.unit(simd_cross(a, [0.3, 0.5, 0.8]), [1, 0, 0])) }
    let axis = simd_cross(a, b)
    return simd_normalize(simd_quatf(ix: axis.x, iy: axis.y, iz: axis.z, r: 1 + c))
  }

  mutating func pose(_ p: [SIMD3<Float>], size: Float, paws: [Float], tail: Float, seconds: Float) -> [String: Bone] {
    var out: [String: Bone] = [:]
    func start(_ name: String) -> SIMD3<Float> { rest[name]!.at }
    let ls = Mark.leftShoulder, rs = Mark.rightShoulder, lh = Mark.leftHip, rh = Mark.rightHip
    let neck = (p[ls] + p[rs]) / 2, pelvis = (p[lh] + p[rh]) / 2
    let across = p[ls] - p[rs]
    var up = neck - pelvis
    // Never flatter than `tall` lets it be, so that it doesn't jump there.
    up = BodySolver.unit(up, [0, 1, 0]) * max(simd_length(up), 0.375 * size)
    let hipTurn = Self.axes(up, (p[lh] - p[rh]) * 0.5 + across * 0.5), chestTurn = Self.axes(up, across)
    let tall = max(0.75, min(1.25, simd_length(up) / 0.5 / size))
    let hips = pelvis + BodySolver.unit(up, [0, 1, 0]) * 0.02 * size
    out["hips"] = Bone(turn: hipTurn, at: hips, scale: SIMD3(size, size * tall, size))
    let broad = max(0.9, min(1.1, simd_length(across) / BodySolver.shoulders / size))
    out["chest"] = Bone(turn: chestTurn, at: neck, scale: SIMD3(size * broad, size * tall, size))

    // A limb from one point to another. Returns how it turned from its rest.
    func limb(_ name: String, _ a: SIMD3<Float>, _ b: SIMD3<Float>, to next: String, _ parent: simd_quatf) -> simd_quatf {
      let bone = start(next) - start(name), long = simd_length(bone), before = parent.act(bone / long)
      let turn = simd_normalize(Self.swung(before, BodySolver.unit(b - a, before)) * parent)
      let stretch = max(0.6, min(1.35, simd_distance(a, b) / long / size))
      out[name] = Bone(turn: turn * rest[name]!.turn, at: a, scale: SIMD3(size, size * stretch, size))
      return turn
    }
    for (side, s) in ["L", "R"].enumerated() {
      let arm = Mark.arms[side], leg = Mark.legs[side], paw = paws[side]
      let elbow = p[arm.elbow], wrist = p[arm.wrist]
      let upper = limb("upperArm" + s, p[arm.shoulder], elbow, to: "foreArm" + s, chestTurn)
      let fore = limb("foreArm" + s, elbow, wrist, to: "hand" + s, upper)
      // The paw follows the hand part of the way. Its thumb's side goes from the little finger to the first.
      let arm3 = BodySolver.unit(wrist - elbow, [0, -1, 0])
      var hand = (p[arm.index] + p[arm.little]) / 2 - wrist
      if simd_length(hand) < 0.02 { hand = arm3 }
      let y = BodySolver.unit(BodySolver.unit(hand, arm3) + 0.6 * arm3, arm3)
      let before = (fore * rest["hand" + s]!.turn).act([0, 0, 1])
      var z = p[arm.index] - p[arm.little]
      z -= y * simd_dot(z, y)
      if simd_length(z) < 0.008 { z = before - y * simd_dot(before, y) }
      z = BodySolver.unit(z, before)
      // Never right round, which pinches the wrist to a thread, and the forearm takes half of the turn.
      let level = BodySolver.unit(before - y * simd_dot(before, y), z)
      var round = atan2(simd_dot(simd_cross(level, z), y), simd_dot(level, z))
      if abs(round - twist[side]) > .pi { round += round < 0 ? 2 * .pi : -2 * .pi }
      twist[side] += (max(-2, min(2, round)) - twist[side]) * (1 - exp(-max(0.001, min(0.05, seconds)) * 12))
      z = simd_quatf(angle: twist[side], axis: y).act(level)
      if let bone = out["foreArm" + s] {
        out["foreArm" + s] = Bone(turn: simd_normalize(simd_quatf(angle: twist[side] / 2, axis: arm3) * bone.turn), at: bone.at, scale: bone.scale)
      }
      out["hand" + s] = Bone(turn: simd_quatf(simd_float3x3(columns: (simd_cross(y, z), y, z))), at: wrist, scale: SIMD3(repeating: size * 1.3 * paw))

      let thigh = limb("thigh" + s, p[leg.hip], p[leg.knee], to: "shin" + s, hipTurn)
      let shin = limb("shin" + s, p[leg.knee], p[leg.ankle], to: "foot" + s, thigh)
      let foot = rest["foot" + s]!, toes = shin.act(foot.turn.act([0, 1, 0]))
      let turn = Self.swung(toes, BodySolver.unit(p[leg.toe] - p[leg.ankle], toes)) * shin
      out["foot" + s] = Bone(turn: simd_normalize(turn * foot.turn), at: p[leg.ankle], scale: SIMD3(repeating: size))
    }

    let dt = max(0.001, min(0.05, seconds))
    clock += dt
    let going = lastHips.map { hipTurn.inverse.act((hips - $0) / dt) } ?? .zero
    lastHips = hips
    let goal = simd_clamp(SIMD2<Float>(-going.x, -going.y) * 0.25, SIMD2(repeating: -0.8), SIMD2(repeating: 0.8))
    speed += ((goal - swing) * 60 - speed * 9) * dt
    swing += speed * dt
    var base = hipTurn, at = hips + hipTurn.act((start("tail0") - start("hips")) * [size, size * tall, size])
    let long = max(0.02, tail)
    for i in 0..<4 {
      let k = Float(i)
      let y = max(-0.5, min(0.5, swing.x)) * 0.6 + 0.10 * sin(clock * 3.5 - k * 0.7)
      let x = max(-0.5, min(0.5, swing.y)) * 0.4, z = 0.05 * sin(clock * 2.5 - k)
      base = simd_normalize(base * simd_quatf(angle: z, axis: [0, 0, 1]) * simd_quatf(angle: x, axis: [1, 0, 0]) * simd_quatf(angle: y, axis: [0, 1, 0]))
      out["tail\(i)"] = Bone(turn: base, at: at, scale: SIMD3(repeating: size * long))
      if i < 3 { at += base.act(start("tail\(i + 1)") - start("tail\(i)")) * size * long }
    }
    return out
  }
}
