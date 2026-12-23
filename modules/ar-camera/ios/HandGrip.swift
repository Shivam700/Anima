import ARKit
import ImageIO
import RealityKit
import UIKit
import Vision
import simd

// Makes a prop look held: it sits in the grip, between the thumb and the fingers, turns and grows with
// the hand, and the fingers that wrap round it are in front of it. For what is held in the hand
// (FaceHandFx.swift) and what is put on a named hand (BodyPins.swift).
//
// The hand is Vision's 21 joints on the screen. The prop is a flat picture, so everything happens in one
// plane, parallel to the screen, as far away as the hand. The numbers were settled on stills from real
// recordings, upright and with the phone sideways.

// How a thing is held, from its name (`holdFor` in src/fx/prop-size.ts).
enum Hold: String {
  case handle  // by the handle: the hole in the picture (a mug, a basket)
  case loops  // scissors: the hand in the loops, the blades along the fingers
  case hilt  // a sword: at the end by its widest part, across the fist
  case stem  // an umbrella, a hammer, a flower: at the end away from the widest part
  case tray  // from below, or lying on an open palm (a bowl, a parrot)
  case middle  // round its middle (a bottle, a phone)
  case auto  // not known: a long thing like a stem, anything else round its middle
}

// Where on its picture a thing is held, and which way the picture goes from there.
struct PropGrip {
  enum Kind { case handle, along, tool, tray, middle }
  var kind: Kind
  var at: SIMD2<Float>  // from the picture's middle, x right and y up, its long side being 1
  var up: SIMD2<Float>  // what points up (or along the fingers, or out of the fist)
  var bottom: SIMD2<Float>  // where it stands on a palm
  var side: Float = 0  // a handle at the side: which way the rest of it is (-1 left, 1 right)
  var size: SIMD2<Float>  // width and height, its long side being 1
  var length: Float  // from end to end, whichever way it lies in the picture

  static func plain(aspect: Float) -> PropGrip {
    let size: SIMD2<Float> = aspect > 1 ? [1 / aspect, 1] : [1, aspect]
    return PropGrip(kind: .middle, at: .zero, up: [0, 1], bottom: [0, -size.y / 2], size: size, length: 1)
  }

  // Reads the shape of the thing from its opacity picture (white = solid).
  static func study(_ opacity: Data, hold: Hold, aspect: Float) -> PropGrip {
    var grip = plain(aspect: aspect)
    let w = max(8, Int(160 * grip.size.x)), h = max(8, Int(160 * grip.size.y))
    guard let source = CGImageSourceCreateWithData(opacity as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                  space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return grip }
    defer { withExtendedLifetime(context) {} }  // `pixels` is its memory
    context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    guard let data = context.data else { return grip }
    let pixels = data.bindMemory(to: UInt8.self, capacity: w * h)
    // The first row is the top of the picture.
    func point(_ x: Int, _ y: Int) -> SIMD2<Float> {
      [(Float(x) + 0.5 - Float(w) / 2) / 160, (Float(h) / 2 - Float(y) - 0.5) / 160]
    }
    var solid: [SIMD2<Float>] = []
    for y in 0..<h { for x in 0..<w where pixels[y * w + x] > 90 { solid.append(point(x, y)) } }
    guard solid.count > 30 else { return grip }
    let middle = solid.reduce(.zero, +) / Float(solid.count)
    var low = solid[0], high = solid[0]
    for p in solid { low = simd_min(low, p); high = simd_max(high, p) }
    grip.bottom = [middle.x, low.y + 0.03 * (high.y - low.y)]
    grip.at = [middle.x, low.y + 0.45 * (high.y - low.y)]

    // The way it is longest.
    var xx: Float = 0, yy: Float = 0, xy: Float = 0
    for p in solid { let d = p - middle; xx += d.x * d.x; yy += d.y * d.y; xy += d.x * d.y }
    let angle = 0.5 * atan2(2 * xy, xx - yy)
    var long = SIMD2<Float>(cos(angle), sin(angle))
    if long.y < 0 { long = -long }
    let across = SIMD2<Float>(-long.y, long.x)
    let along = solid.map { simd_dot($0 - middle, long) }, wide = solid.map { simd_dot($0 - middle, across) }
    let from = along.min()!, to = along.max()!
    let length = to - from, breadth = wide.max()! - wide.min()!
    var hold = hold
    if hold == .auto { hold = length > 3 * breadth ? .stem : .middle }

    if hold == .handle || hold == .loops {
      let holes = Self.holes(pixels, w, h).prefix(hold == .loops ? 2 : 1).map { point($0.x, $0.y) }
      if holes.isEmpty {
        hold = hold == .loops ? .stem : .middle
      } else {
        grip.at = holes.reduce(.zero, +) / Float(holes.count)
        if hold == .handle {
          grip.kind = .handle
          // A handle on top (a basket) has no side.
          grip.side = abs(middle.x - grip.at.x) > 0.12 ? (middle.x > grip.at.x ? 1 : -1) : 0
        } else {
          grip.kind = .along
          grip.up = simd_dot(middle - grip.at, long) < 0 ? -long : long
          grip.length = length
        }
        return grip
      }
    }
    if hold == .hilt || hold == .stem {
      // How wide it is along its length, to tell its ends apart.
      let steps = 24
      var least = [Float](repeating: .infinity, count: steps), most = [Float](repeating: -.infinity, count: steps)
      for (a, b) in zip(along, wide) {
        let i = min(steps - 1, Int((a - from) / max(length, 1e-4) * Float(steps)))
        least[i] = min(least[i], b)
        most[i] = max(most[i], b)
      }
      let widest = (0..<steps).max { most[$0] - least[$0] < most[$1] - least[$1] }!
      let widestAt = from + (Float(widest) + 0.5) / Float(steps) * length
      let atStart = (abs(widestAt - from) < abs(to - widestAt)) == (hold == .hilt)
      let end = atStart ? from : to
      let held = hold == .hilt ? end + 0.5 * (widestAt - end) : end + 0.22 * ((atStart ? to : from) - end)
      let i = min(steps - 1, max(0, Int((held - from) / max(length, 1e-4) * Float(steps))))
      let off = most[i] >= least[i] ? (most[i] + least[i]) / 2 : 0
      grip.kind = .tool
      grip.at = middle + long * held + across * off
      grip.up = atStart ? long : -long
      grip.length = length
      return grip
    }
    if hold == .tray {
      grip.kind = .tray
      grip.at = grip.bottom
    }
    return grip
  }

  // The middles of the holes in it, the biggest first.
  private static func holes(_ pixels: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int) -> [(x: Int, y: Int)] {
    var seen = [Bool](repeating: false, count: w * h)
    var found: [(x: Int, y: Int, count: Int)] = []
    for start in 0..<(w * h) where !seen[start] && pixels[start] <= 90 {
      var stack = [start], count = 0, sumX = 0, sumY = 0, open = false
      seen[start] = true
      while let i = stack.popLast() {
        let x = i % w, y = i / w
        count += 1
        sumX += x
        sumY += y
        if x == 0 || y == 0 || x == w - 1 || y == h - 1 { open = true }
        for (nx, ny) in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)] where nx >= 0 && ny >= 0 && nx < w && ny < h {
          let n = ny * w + nx
          if !seen[n], pixels[n] <= 90 {
            seen[n] = true
            stack.append(n)
          }
        }
      }
      if !open, count > w * h * 6 / 1000 { found.append((sumX / count, sumY / count, count)) }
    }
    return found.sorted { $0.count > $1.count }.map { ($0.x, $0.y) }
  }
}

// One hand, as found in one camera frame.
struct HandSeen {
  typealias Joint = VNHumanHandPoseObservation.JointName
  static let fingers: [[Joint]] = [
    [.indexMCP, .indexPIP, .indexDIP, .indexTip], [.middleMCP, .middlePIP, .middleDIP, .middleTip],
    [.ringMCP, .ringPIP, .ringDIP, .ringTip], [.littleMCP, .littlePIP, .littleDIP, .littleTip],
  ]
  static let thumb: [Joint] = [.thumbCMC, .thumbMP, .thumbIP, .thumbTip]
  static let all: [Joint] = [.wrist] + thumb + fingers.flatMap { $0 }

  var points: [Joint: SIMD2<Float>]  // on the screen, y down; only those Vision is fairly sure of
  // Which hand it looks like in the camera's own picture, and whether the screen shows that flipped.
  var looksRight: Bool
  var flipped: Bool

  init(_ joints: [Joint: VNRecognizedPoint], looksRight: Bool, flipped: Bool, toView: (CGPoint) -> CGPoint) {
    points = joints.filter { $0.value.confidence > 0.3 }.mapValues { let p = toView($0.location); return [Float(p.x), Float(p.y)] }
    self.looksRight = looksRight
    self.flipped = flipped
  }
}

// A prop's picture in a hand, with the invisible fingers that go in front of it.
final class HeldProp {
  // A thing's long side in metres, before its own size (`sizeFor` in src/fx/prop-size.ts).
  static let usual: Float = 0.21
  let root = Entity()
  private let card = ModelEntity()
  private let front = Entity()
  // Flat strips and round ends, each as wide as a finger, that hide what is behind them.
  private var strips: [ModelEntity] = [], ends: [ModelEntity] = []
  private static let strip = MeshResource.generatePlane(width: 1, height: 1)
  private static let round = MeshResource.generatePlane(width: 1, height: 1, cornerRadius: 0.5)

  private var picture: (opacity: Data, aspect: Float)?
  // A paw covers the hand (PlumBody): the picture is in front of all of it, so no real fingers show.
  var overPaw = false {
    didSet { if overPaw != oldValue { HeldProp.solid(card, overPaw) } }
  }

  // Leaves a depth where the picture is, as solid things do, so that PersonEraser keeps off it.
  static func solid(_ card: ModelEntity, _ on: Bool) {
    guard #available(iOS 18.0, *), var model = card.model else { return }
    model.materials = model.materials.map { (given: any RealityKit.Material) -> any RealityKit.Material in
      guard var material = given as? UnlitMaterial else { return given }
      material.opacityThreshold = on ? 0.3 : nil
      material.writesDepth = on
      return material
    }
    card.model = model
  }
  private var grip: PropGrip?
  private var meshes: (plain: MeshResource, mirrored: MeshResource)?
  private var mirrored = false

  // What is carried over from one look to the next.
  private var remembered: [HandSeen.Joint: SIMD2<Float>] = [:]  // joints within the hand, in palms
  private var wristToKnuckles: SIMD2<Float>?
  private var lastMiddle: SIMD2<Float> = .zero
  private var lastSeen: TimeInterval = 0
  private var position: SIMD3<Float>?
  private var depth: Float = 0
  private var turn: Float = 0
  private var curl: Float = 0
  private var palm: Float = 0  // 1: the palm faces the camera, -1: its back does
  private var lying: Float = 0  // 1: an open palm, facing up
  private var turnedOver = false
  private var backShows = false
  private var carries = false
  private var thumbSide: Float = 1  // which side of the fingers the thumb is, on the screen
  private var clearOf: Float = 0  // which way a blade is turned to miss the face, 0 when it does already
  // How the picture was placed last, to let it go when the hand is gone.
  private var offset: SIMD3<Float> = .zero
  private var cardScale: SIMD3<Float> = .one

  init() {
    root.isEnabled = false
    root.addChild(card)
    root.addChild(front)
  }

  func load(_ art: ArtMask, _ material: UnlitMaterial, hold: Hold) {
    guard let plain = Self.quad(mirrored: false), let flipped = Self.quad(mirrored: true) else { return }
    meshes = (plain, flipped)
    card.model = ModelComponent(mesh: plain, materials: [material])
    if overPaw { Self.solid(card, true) }
    mirrored = false
    picture = (art.opacityPNG, Float(art.height) / Float(art.width))
    self.hold(as: hold)
  }

  // Its name may come after its picture. The shape is read off the main thread.
  func hold(as hold: Hold) {
    guard let picture else { return }
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let grip = PropGrip.study(picture.opacity, hold: hold, aspect: picture.aspect)
      DispatchQueue.main.async { self?.grip = grip }
    }
  }

  private static func quad(mirrored: Bool) -> MeshResource? {
    var d = MeshDescriptor(name: "held")
    d.positions = MeshBuffer([SIMD3<Float>(-0.5, -0.5, 0), [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]])
    d.normals = MeshBuffer([SIMD3<Float>](repeating: [0, 0, 1], count: 4))
    let l: Float = mirrored ? 1 : 0, r: Float = mirrored ? 0 : 1
    d.textureCoordinates = MeshBuffer([SIMD2<Float>(l, 0), [r, 0], [r, 1], [l, 1]])
    d.primitives = .triangles([0, 1, 2, 0, 2, 3])
    return try? MeshResource.generate(from: [d])
  }

  private static func cross(_ a: SIMD2<Float>, _ b: SIMD2<Float>) -> Float { a.x * b.y - a.y * b.x }
  private static func turned(_ v: SIMD2<Float>, _ a: Float) -> SIMD2<Float> {
    [cos(a) * v.x - sin(a) * v.y, sin(a) * v.x + cos(a) * v.y]
  }
  private static func limit(_ x: Float) -> Float { max(0, min(1, x)) }

  // It goes to another hand: nothing about this one counts any more.
  func forget() { lastSeen = 0 }

  // Every rendered frame. gone: seconds since the hand was seen. Nothing is left for the fingers to hide
  // by then, so no holes. The prop stays a little longer (a hand is often missed for 0.2 to 0.3 s), then
  // shrinks away.
  func tick(gone: Double) {
    guard root.isEnabled else { return }
    front.isEnabled = !overPaw && CACurrentMediaTime() - lastSeen < 0.15
    guard gone < 0.35, let position else {
      root.isEnabled = false
      return
    }
    let left = Float(min(1, max(0, 1 - (gone - 0.27) / 0.08)))
    card.scale = [cardScale.x * left, cardScale.y * left, 1]
    card.position = position - offset * left
  }

  // size: its long side in metres. sky: which way is up in the real world, on the screen.
  // face: the middle of the person's face, in the world, for a blade to miss.
  // Returns where the grip is in the world, or nil when the hand can't be made out.
  @discardableResult
  func update(_ hand: HandSeen, depth seenDepth: Float, size: Float, sky: CGPoint, face: SIMD3<Float>?, in arView: ARView) -> SIMD3<Float>? {
    guard let grip, let meshes else { return nil }
    let now = CACurrentMediaTime(), fresh = now - lastSeen > 0.5
    if fresh { (position, wristToKnuckles, remembered) = (nil, nil, [:]) }
    guard let p = joints(hand) else { return nil }
    func ease(_ old: Float, _ new: Float, _ k: Float) -> Float { fresh ? new : old + (new - old) * k }

    // The plane the hand is in, parallel to the screen: metres for every point on the screen.
    depth = ease(depth, seenDepth, 0.3)
    let camera = arView.cameraTransform, ahead = camera.rotation.act([0, 0, -1])
    func world(_ v: SIMD2<Float>, _ depth: Float) -> SIMD3<Float>? {
      guard let ray = arView.ray(through: CGPoint(x: CGFloat(v.x), y: CGFloat(v.y))) else { return nil }
      let way = simd_normalize(ray.direction), straight = simd_dot(way, ahead)
      return straight > 0.2 ? ray.origin + way * (depth / straight) : nil
    }
    let near = depth - 0.05
    let middle = SIMD2<Float>(Float(arView.bounds.midX), Float(arView.bounds.midY))
    guard let o = world(middle, depth), let ox = world(middle + [100, 0], depth), let oy = world(middle + [0, 100], depth),
          let n = world(middle, near), let nx = world(middle + [100, 0], near), let ny = world(middle + [0, 100], near)
    else { return nil }
    let right3 = simd_normalize(ox - o), down3 = simd_normalize(oy - o), toCamera = -ahead
    let perPoint = simd_distance(o, ox) / 100  // metres
    let perMetre = 1 / perPoint

    // The hand's shape.
    let knuckles = HandSeen.fingers.map { p[$0[0]]! }
    let wrist = p[.wrist]!, m = knuckles.reduce(.zero, +) / 4
    let forward = simd_normalize(m - wrist), row = knuckles[0] - knuckles[3]
    func bent(_ f: [HandSeen.Joint]) -> Float {
      let reach = simd_distance(p[f[3]]!, wrist) / max(simd_distance(p[f[1]]!, wrist), 1)
      return Self.limit((1.55 - reach) / 0.55)
    }
    curl = ease(curl, HandSeen.fingers.map(bent).reduce(0, +) / 4, 0.4)
    // The palm or the back: which way round the knuckles go, for a right hand or a left one.
    let round = Self.cross(knuckles[0] - wrist, knuckles[3] - wrist) * perPoint * perPoint / (0.09 * 0.062)
    let facing = round * (hand.looksRight ? -1 : 1) * (hand.flipped ? -1 : 1)
    palm = ease(palm, max(-1, min(1, facing)), 0.25)
    if palm < -0.15 { backShows = true } else if palm > 0 { backShows = false }

    let up = simd_normalize(SIMD2<Float>(Float(sky.x), Float(sky.y)))
    let flat = curl < 0.45 && abs(simd_dot(forward, up)) < 0.55 && abs(simd_dot(row, up)) * perPoint < 0.035
    // Or the fingers point at the camera: the palm looks short, its knuckles are level, and the thumb is
    // on the side it is on when the palm faces up. (The fingers look bent then, whatever they do.)
    let level = row / max(simd_length(row), 1)
    let thumbOut = Self.cross(up, level) * (hand.looksRight ? -1 : 1) * (hand.flipped ? -1 : 1)
    let atCamera = simd_distance(m, wrist) * perPoint < 0.055 && simd_length(row) * perPoint > 0.04 && thumbOut > 0.9
    lying = ease(lying, flat || atCamera ? 1 : 0, 0.2)
    if lying > 0.6 { carries = true } else if lying < 0.3 { carries = false }
    let carried = carries && (grip.kind == .tray || grip.kind == .middle)

    // The thumb's side of the fist. Seen end on, that is square to the fingers, on the side it was before.
    var square = SIMD2<Float>(-forward.y, forward.x)
    let toThumb = simd_dot(square, row) * perPoint
    if fresh || abs(toThumb) > 0.015 { thumbSide = toThumb < 0 ? -1 : 1 }
    square *= thumbSide
    let sure = Self.limit(simd_length(row) * perPoint / 0.05)
    let along: SIMD2<Float> = row / max(simd_length(row), 1) * sure
    let axis = simd_normalize(along + square * ((1 - sure) * 0.8 + 0.001))
    func fromSky(_ v: SIMD2<Float>) -> Float { atan2(Self.cross(up, v), simd_dot(up, v)) }

    // Which way it points, from the sky.
    var angle: Float
    switch grip.kind {
    case .along: angle = fromSky(forward)
    case .tool:
      angle = fromSky(axis)
      // Out of the thumb's side, unless that is well below level: then the other way.
      if abs(angle) > (turnedOver ? 1.75 : 2.2) {
        turnedOver = true
        angle -= angle > 0 ? .pi : -.pi
      } else { turnedOver = false }
      angle *= 0.45 + 0.55 * curl
      // Not across the person's face: past it, on the nearer side of it.
      var way: Float = 0
      if let face, let spot = arView.project(face), let start = world(m, depth) {
        let away = simd_dot(face - camera.translation, ahead)
        let to = SIMD2<Float>(Float(spot.x), Float(spot.y)) - m
        let far = simd_length(to) * perPoint, head = 0.12 * depth / max(away, 0.1)
        if away > 0.1, far > head * 1.1, far - head < size, simd_distance(start, face) < 1 {
          let middle = fromSky(to), wide = asin(head / far)
          var off = angle - middle
          off -= 2 * .pi * (off / (2 * .pi)).rounded()
          if abs(off) < wide {
            // The side it is on already, or else the one nearer upright.
            way = clearOf != 0 ? clearOf : (abs(middle - wide) < abs(middle + wide) ? -1 : 1)
            angle = middle + way * wide
          }
        }
      }
      clearOf = way
    // Mugs and bowls stay near upright: they lean with the fist, never tip over.
    default: angle = (0.21 + 0.38 * curl) * sin(2 * fromSky(axis)) * (carried ? 0 : 1)
    }
    if fresh { turn = angle } else {
      var by = angle - turn
      by -= 2 * .pi * (by / (2 * .pi)).rounded()
      // Side on, the thumb's side is hard to tell: slowly then.
      turn += by * (grip.kind == .tool ? 0.06 + 0.34 * sure * sure : 0.4)
    }
    let points2 = Self.turned(up, turn)

    // The grip: between the thumb and the fingers, or inside the fist.
    func average(_ joint: Int) -> SIMD2<Float> { HandSeen.fingers.prefix(3).map { p[$0[joint]]! }.reduce(.zero, +) / 3 }
    let pips = average(1), dips = average(2)
    // (Bowls and bottles deeper in an open hand, or they float on the fingertips.)
    let deep = grip.kind == .tray || grip.kind == .middle
    let between = p[.thumbTip]! * 0.3 + (deep ? pips * 0.3 + m * 0.4 : dips * 0.45 + m * 0.25)
    let inFist = (m * 0.5 + pips * 0.5) * 0.6 + dips * 0.4
    var at = between + (inFist - between) * curl
    if carried { at = (atCamera ? (m + wrist) / 2 : (m + pips) / 2) + up * 0.01 * perMetre }
    guard let target = world(at, depth) else { return nil }
    if let old = position, simd_distance(old, target) < 0.25 {
      // Small shakes are smoothed away, real moves are followed.
      position = old + (target - old) * max(0.35, min(0.85, simd_distance(old, target) / 0.03))
    } else { position = target }

    // Beyond the fingers from the wrist, the way a fist through a handle holds it.
    let wasMirrored = mirrored
    if grip.kind == .handle, grip.side != 0 {
      let toRight = simd_dot(forward, [-points2.y, points2.x])
      if fresh || abs(toRight) > 0.25 { mirrored = (toRight > 0) != (grip.side > 0) }
    } else { mirrored = false }
    let flip: SIMD2<Float> = mirrored ? [-1, 1] : [1, 1]
    if mirrored != wasMirrored { card.model?.mesh = mirrored ? meshes.mirrored : meshes.plain }

    // Turn the picture so that its own up lies along that direction.
    let up3 = simd_normalize(right3 * points2.x + down3 * points2.y)
    let screen = simd_quatf(simd_float3x3(columns: (simd_cross(up3, toCamera), up3, toCamera)))
    let own = grip.up * flip
    let spin = simd_quatf(angle: -atan2(own.y, own.x) + .pi / 2, axis: [0, 0, 1])
    let scale = size / grip.length
    let held = (carried ? grip.bottom : grip.at) * flip * scale
    card.orientation = screen * spin
    cardScale = [grip.size.x * scale, grip.size.y * scale, 1]
    offset = (screen * spin).act([held.x, held.y, 0])
    card.scale = cardScale
    card.position = position! - offset

    // The fingers in front.
    let nearRight = (nx - n) / 100, nearDown = (ny - n) / 100
    func place(_ v: SIMD2<Float>) -> SIMD3<Float> { n + nearRight * (v.x - middle.x) + nearDown * (v.y - middle.y) }
    var used = 0
    func cover(_ a: SIMD2<Float>, _ b: SIMD2<Float>, _ half: Float) {
      if strips.count == used {
        let s = ModelEntity(mesh: Self.strip, materials: [OcclusionMaterial()]), e = ModelEntity(mesh: Self.round, materials: [OcclusionMaterial()])
        front.addChild(s)
        front.addChild(e)
        strips.append(s)
        ends.append(e)
      }
      let s = strips[used], e = ends[used], from = place(a), to = place(b)
      used += 1
      let wide = half * 2 * near / depth, long = simd_distance(from, to)
      s.isEnabled = long > 1e-4
      e.isEnabled = true
      if long > 1e-4 {
        let x = (to - from) / long
        s.orientation = simd_quatf(simd_float3x3(columns: (x, simd_cross(toCamera, x), toCamera)))
        s.position = (from + to) / 2
        s.scale = [long, wide, 1]
      }
      // The far end; the near one is the end of the bone before it, or in the palm.
      e.orientation = screen
      e.position = to
      e.scale = [wide, wide, 1]
    }
    if !carried {
      if backShows {
        // The whole back of the hand; the thumb is on the far side.
        for k in knuckles { cover(wrist, k, 0.013) }
        for i in 0..<3 { cover(knuckles[i], knuckles[i + 1], 0.01) }
        for f in HandSeen.fingers {
          cover(p[f[0]]!, p[f[1]]!, 0.0092)
          cover(p[f[1]]!, p[f[2]]!, 0.0085)
          cover(p[f[2]]!, p[f[3]]!, 0.0075)
        }
      } else {
        // The palm is behind it. The fingers that are bent come round to the front, and the thumb.
        for f in HandSeen.fingers {
          let c = bent(f)
          guard c > 0.35 else { continue }
          if c > 0.6 { cover(p[f[0]]!, p[f[0]]!, 0.0092); cover(p[f[0]]!, p[f[1]]!, 0.0092) }
          else { cover(p[f[1]]!, p[f[1]]!, 0.0088) }
          cover(p[f[1]]!, p[f[2]]!, 0.0085)
          cover(p[f[2]]!, p[f[3]]!, 0.0075)
        }
        cover(p[.thumbMP]!, p[.thumbMP]!, 0.0105)
        cover(p[.thumbMP]!, p[.thumbIP]!, 0.0105)
        cover(p[.thumbIP]!, p[.thumbTip]!, 0.009)
      }
    }
    for i in used..<max(used, strips.count) {
      strips[i].isEnabled = false
      ends[i].isEnabled = false
    }
    lastSeen = now
    front.isEnabled = true
    root.isEnabled = true
    return position
  }

  // Where the joints of a straight finger and thumb are, in palms from the wrist.
  private static let fingerReach: [Float] = [1, 1.45, 1.72, 1.95]
  private static let thumbReach: [SIMD2<Float>] = [[0.3, 0.25], [0.5, 0.55], [0.65, 0.85], [0.75, 1.1]]

  // All the joints. One that Vision lost (behind the prop-holding fingers, or blurred) stays where it was
  // in the hand; one never seen is where a straight finger has it.
  private func joints(_ hand: HandSeen) -> [HandSeen.Joint: SIMD2<Float>]? {
    var p = hand.points
    let known = HandSeen.fingers.compactMap { p[$0[0]] }
    guard known.count >= 3 else { return nil }
    let m = known.reduce(.zero, +) / Float(known.count)
    if p[.wrist] == nil {
      guard let last = wristToKnuckles else { return nil }
      p[.wrist] = m - last
    }
    let wrist = p[.wrist]!, reach = m - wrist, palm = simd_length(reach)
    guard palm > 4 else { return nil }
    // Another hand took it.
    if simd_distance(m, lastMiddle) > 3 * palm { remembered = [:] }
    lastMiddle = m
    wristToKnuckles = reach
    let y = reach / palm, x = SIMD2<Float>(-y.y, y.x)
    // The thumb's side, for joints never seen.
    let side: Float = simd_dot((p[.indexMCP] ?? m) - m, x) >= 0 ? 1 : -1
    func fill(_ name: HandSeen.Joint, _ usual: SIMD2<Float>) {
      if let seen = p[name] {
        let d = (seen - wrist) / palm
        remembered[name] = [simd_dot(d, x), simd_dot(d, y)]
      } else {
        let at = remembered[name] ?? usual
        p[name] = wrist + (x * at.x + y * at.y) * palm
      }
    }
    for (i, f) in HandSeen.fingers.enumerated() {
      for (j, name) in f.enumerated() {
        fill(name, [side * (0.33 - 0.22 * Float(i)), Self.fingerReach[j]])
      }
    }
    for (j, name) in HandSeen.thumb.enumerated() { fill(name, [side * Self.thumbReach[j].x, Self.thumbReach[j].y]) }
    return p
  }
}
