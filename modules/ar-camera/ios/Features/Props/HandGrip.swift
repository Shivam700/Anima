import ARKit
import ImageIO
import RealityKit
import UIKit
import Vision
import simd

// Makes a prop look held: it sits in the grip, between the thumb and the fingers, turns and grows with
// the hand, and the fingers that wrap round it are in front of it. For what is held in the hand
// (HandHold.swift) and what is put on a named hand (BodyPins.swift).
//
// The hand is Vision's 21 joints on the screen. The prop is a 3D one (PropModel.swift) or a flat picture;
// it is placed in one plane, parallel to the screen, as far away as the hand. The numbers were settled on stills from real
// recordings, upright and with the phone sideways.

// How a thing is held, from its name (`holdFor` in src/features/props/prop-size.ts).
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
  // How surely a point of the screen shows the person, 0 to 1: trims the shapes of the fingers to the
  // real ones. nil when it wasn't looked for.
  var person: ((SIMD2<Float>) -> Float)?

  init(_ joints: [Joint: VNRecognizedPoint], looksRight: Bool, flipped: Bool, person: ((SIMD2<Float>) -> Float)? = nil, toView: (CGPoint) -> CGPoint) {
    self.person = person
    points = joints.filter { $0.value.confidence > 0.3 }.mapValues { let p = toView($0.location); return [Float(p.x), Float(p.y)] }
    self.looksRight = looksRight
    self.flipped = flipped
  }

  // How far the top of the hand is above the middle of the palm, along `sky`, in screen points: over the
  // knuckles, and the bent fingers of a fist. Something resting there leaves the hand in view.
  static func top(_ points: [Joint: SIMD2<Float>], sky: SIMD2<Float>) -> Float {
    let palm = ([.wrist] + fingers.map { $0[0] }).compactMap { points[$0] }
    guard !palm.isEmpty else { return 0 }
    let middle = palm.reduce(.zero, +) / Float(palm.count)
    var top: Float = 0
    for f in fingers {
      if let knuckle = points[f[0]] { top = max(top, simd_dot(knuckle - middle, sky)) }
      if let wrist = points[.wrist], let bend = points[f[1]], let tip = points[f[3]],
         simd_distance(tip, wrist) < simd_distance(bend, wrist) * 1.1 { top = max(top, simd_dot(bend - middle, sky)) }
    }
    return top
  }
}

// A prop's picture in a hand, with the invisible fingers that go in front of it.
final class HeldProp {
  // A thing's long side in metres, before its own size (`sizeFor` in src/features/props/prop-size.ts).
  static let usual: Float = 0.21
  let root = Entity()
  private let card = ModelEntity()
  // The shape of the fingers in front, which hides what is behind it.
  private let front = ModelEntity()
  private let key = DirectionalLight()  // for a 3D one
  // Something else lights the picture already (Plum).
  static var isLit = false

  private var picture: (opacity: Data, aspect: Float)?
  // A paw covers the hand (PlumBody): the picture is in front of all of it, so no real fingers show.
  private(set) var overPaw = false {
    didSet { if overPaw != oldValue { HeldProp.solid(card, overPaw) } }
  }
  // The paw that holds it (0 the left one), where that is, and when it was last in the picture. The hand seen by
  // Vision then only turns the prop: two trackers never quite agree on where a hand is.
  private(set) var side: Int?
  private var paw: SIMD3<Float>?, nearer: Float = 1
  private var pawSeen: TimeInterval = 0

  // Every rendered frame: goes where the paw is drawn. `named`: which one it has to be. Returns where that is, nil
  // while no paw holds it.
  func follow(_ body: PlumBody?, named: Int? = nil, in arView: ARView) -> SIMD3<Float>? {
    let now = CACurrentMediaTime()
    overPaw = body?.isOn == true
    if let named, overPaw, side != named { (side, pawSeen) = (named, now) }
    guard overPaw, let body, let on = side, let grip = body.grip(on) else {
      (side, paw) = (nil, nil)
      return nil
    }
    let at = grip.at
    if let spot = arView.project(at), arView.bounds.contains(spot) { pawSeen = now }
    // Gone from the picture: the other one may have it.
    if named == nil, now - pawSeen > 1 {
      (side, paw) = (nil, nil)
      return nil
    }
    (paw, nearer) = (at, grip.nearer)
    return at
  }

  // Whether the hand seen under that paw is the one that holds it. The first one is.
  func takes(_ seen: Int?) -> Bool {
    guard overPaw else { return true }
    guard let seen else { return false }
    if side == nil { (side, pawSeen) = (seen, CACurrentMediaTime()) }
    return side == seen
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
  private var model: PropModel?
  private var aside: Float = 0  // how a 3D one is turned round its own length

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
  private var inFist = false  // a closed fist, its fingers seen side on
  private var carries = false
  private var stood: Float = 0  // 0: held by its grip, 1: standing on the palm
  private var thumbSide: Float = 1  // which side of the fingers the thumb is, on the screen
  private var clearOf: Float = 0  // which way a blade is turned to miss the face, 0 when it does already
  // How the picture was placed last, to let it go when the hand is gone.
  private var offset: SIMD3<Float> = .zero
  private var cardScale: SIMD3<Float> = .one

  init() {
    root.isEnabled = false
    root.addChild(card)
    root.addChild(front)
    key.light.intensity = 1500
    key.isEnabled = false
    root.addChild(key)
  }

  // A 3D one. False when there is none by that name.
  func load(model thing: String) -> Bool {
    guard let model = PropModel.make(thing) else { return false }
    self.model = model
    grip = model.grip
    card.isEnabled = false
    root.addChild(model.entity)
    return true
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
    let shape = model?.entity ?? card
    if let paw {
      // Held for as long as the paw is there, also while Vision misses the hand in it.
      front.isEnabled = false
      position = paw
      shape.scale = cardScale * nearer
      shape.position = paw - offset * nearer
      return
    }
    front.isEnabled = !overPaw && CACurrentMediaTime() - lastSeen < 0.15
    guard gone < 0.35, let position else {
      root.isEnabled = false
      return
    }
    let left = Float(min(1, max(0, 1 - (gone - 0.27) / 0.08)))
    shape.scale = cardScale * max(left, 0.001)
    shape.position = position - offset * left
  }

  // size: its long side in metres. sky: which way is up in the real world, on the screen.
  // face: the middle of the person's face, in the world, for a blade to miss.
  // Returns where the grip is in the world, or nil when the hand can't be made out.
  @discardableResult
  func update(_ hand: HandSeen, depth seenDepth: Float, size: Float, sky: CGPoint, face: SIMD3<Float>?, in arView: ARView) -> SIMD3<Float>? {
    guard let grip, meshes != nil || model != nil else { return nil }
    let now = CACurrentMediaTime(), fresh = lastSeen == 0 || (paw == nil && now - lastSeen > 0.5)
    if fresh { (position, wristToKnuckles, remembered, inFist) = (nil, nil, [:], false) }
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
    // A paw has no palm to stand it on.
    let carried = !overPaw && carries && (grip.kind == .tray || grip.kind == .middle || (model != nil && grip.kind == .handle))
    // From one to the other in a few looks: a mug's handle and its bottom are 8 cm apart.
    stood = ease(stood, carried ? 1 : 0, 0.25)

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
    let closed = (m * 0.5 + pips * 0.5) * 0.6 + dips * 0.4
    var at = between + (closed - between) * curl
    let onPalm = (atCamera ? (m + wrist) / 2 : (m + pips) / 2) + up * 0.01 * perMetre
    at += (onPalm - at) * stood
    guard let target = world(at, depth) else { return nil }
    if let old = position, simd_distance(old, target) < 0.25 {
      // Small shakes are smoothed away, real moves are followed.
      position = old + (target - old) * max(0.35, min(0.85, simd_distance(old, target) / 0.03))
    } else { position = target }
    if let paw { position = paw }

    // Beyond the fingers from the wrist, the way a fist through a handle holds it.
    let wasMirrored = mirrored
    var handRight = simd_dot(forward, [-points2.y, points2.x])
    // With a fist seen from the back the wrist and knuckles are almost in line with the camera, and that
    // can come out either way. From the knuckles to the middle joints is long then.
    let out = simd_dot(pips - m, [-points2.y, points2.x]) * perPoint
    inFist = (grip.kind == .handle || grip.kind == .tool) && curl > (inFist ? 0.5 : 0.65) && abs(out) > (inFist ? 0.01 : 0.02)
    if inFist { handRight = out < 0 ? -1 : 1 }
    if grip.kind == .handle, grip.side != 0 {
      if fresh || abs(handRight) > 0.25 { mirrored = (handRight > 0) != (grip.side > 0) }
    } else { mirrored = false }
    let flip: SIMD2<Float> = mirrored ? [-1, 1] : [1, 1]
    if let meshes, mirrored != wasMirrored { card.model?.mesh = mirrored ? meshes.mirrored : meshes.plain }

    // Turn the picture so that its own up lies along that direction.
    let up3 = simd_normalize(right3 * points2.x + down3 * points2.y)
    let screen = simd_quatf(simd_float3x3(columns: (simd_cross(up3, toCamera), up3, toCamera)))
    let own = grip.up * flip
    // (A 3D one is made with its up along y.)
    let spin = simd_quatf(angle: -atan2(own.y, own.x) + .pi / 2, axis: [0, 0, 1])
    if let model {
      // The rest of a mug, or a knife's edge, is on the far side of the fingers from the wrist: turned
      // toward the camera as the hand is, which makes the palm look short.
      let seen = min(1, simd_distance(m, wrist) * perPoint / 0.085)
      let toward = seen < 0.88 && !inFist ? (1 - seen * seen).squareRoot() * (grip.kind == .tool ? 0.5 : 1) : 0
      let least: Float = 0.2  // never flat on
      var target = aside
      if grip.kind == .along || grip.kind == .middle { target = 0 }
      else if abs(handRight) + toward > 0.3 { target = max(least, min(.pi - least, atan2(toward, -handRight * seen))) }
      // A mug never turns straight at the camera or away from it, in front of the hand: it stays on its side.
      if grip.kind == .handle, target > 0.6, target < .pi - 0.6 { target = target + (aside > .pi / 2 ? 0.3 : -0.3) < .pi / 2 ? 0.6 : .pi - 0.6 }
      aside = ease(aside, target, 0.25)
      // Tipped a little, so its opening shows.
      let tip: Float = grip.kind == .tool ? 0.1 : grip.kind == .along ? 0.2 : 0.3
      let turned = screen * simd_quatf(angle: tip, axis: [1, 0, 0]) * simd_quatf(angle: aside, axis: [0, 1, 0])
      let scale = size / Self.usual
      cardScale = SIMD3(repeating: scale)
      offset = turned.act(model.bottom * scale * stood)
      model.entity.orientation = turned
      model.entity.scale = cardScale
      model.entity.position = position! - offset
      // From over the camera's shoulder.
      key.isEnabled = !Self.isLit
      key.orientation = camera.rotation * simd_quatf(angle: -0.6, axis: [1, 0, 0]) * simd_quatf(angle: -0.5, axis: [0, 1, 0])
    } else {
      let scale = size / grip.length
      let held = (grip.at + (grip.bottom - grip.at) * stood) * flip * scale
      card.orientation = screen * spin
      cardScale = [grip.size.x * scale, grip.size.y * scale, 1]
      offset = (screen * spin).act([held.x, held.y, 0])
      card.scale = cardScale
      card.position = position! - offset
    }

    lastSeen = now
    root.isEnabled = true
    guard !overPaw else {
      front.isEnabled = false
      return position
    }

    // The fingers in front.
    let nearRight = (nx - n) / 100, nearDown = (ny - n) / 100
    func place(_ v: SIMD2<Float>) -> SIMD3<Float> { n + nearRight * (v.x - middle.x) + nearDown * (v.y - middle.y) }
    var bones: [(a: SIMD2<Float>, b: SIMD2<Float>, half: Float)] = []
    func cover(_ a: SIMD2<Float>, _ b: SIMD2<Float>, _ half: Float) { bones.append((a, b, half * perMetre)) }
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
      // Between the fingers of a fist nothing shows.
      if curl > 0.6 {
        for (f, g) in zip(HandSeen.fingers, HandSeen.fingers.dropFirst()) {
          cover((p[f[0]]! + p[f[1]]!) / 2, (p[g[0]]! + p[g[1]]!) / 2, 0.0075)
          for j in 1...3 { cover(p[f[j]]!, p[g[j]]!, 0.0075) }
        }
      }
    }
    // The fingers go round a mug's handle, never through its side.
    var person = hand.person
    if let model, grip.kind == .handle, !carried {
      let back = model.entity.orientation.inverse, scale = model.entity.scale.x, eye = back.act(camera.translation - model.entity.position) / scale
      let real = hand.person
      person = { v in Self.meetsMug(eye, back.act(place(v) - camera.translation) / scale) ? 0 : real?(v) ?? 1 }
    }
    if let mesh = Self.shape(bones, step: max(1, 0.003 * perMetre), person: person, place: place) {
      front.model = ModelComponent(mesh: mesh, materials: [OcclusionMaterial()])
    } else { front.model = nil }
    front.isEnabled = true
    return position
  }

  // Whether a line of sight goes through the mug's body (its size: scripts/props/build.py), in its own space.
  private static func meetsMug(_ eye: SIMD3<Float>, _ way: SIMD3<Float>) -> Bool {
    let radius: Float = 0.041, low: Float = -0.0475, high: Float = 0.0477
    let x = eye.x + 0.062, a = way.x * way.x + way.z * way.z, b = x * way.x + eye.z * way.z, c = x * x + eye.z * eye.z - radius * radius
    let root = b * b - a * c
    guard root > 0, a > 1e-9 else { return false }
    let y0 = eye.y + way.y * (-b - root.squareRoot()) / a, y1 = eye.y + way.y * (-b + root.squareRoot()) / a
    return max(y0, y1) > low && min(y0, y1) < high
  }

  // A flat shape: everything within `half` of a bone that also shows the person. Cut out of a grid whose
  // squares are `step` wide, the edge running through them where it should.
  private static func shape(_ bones: [(a: SIMD2<Float>, b: SIMD2<Float>, half: Float)], step: Float,
                            person: ((SIMD2<Float>) -> Float)?, place: (SIMD2<Float>) -> SIMD3<Float>) -> MeshResource? {
    guard let first = bones.first else { return nil }
    var low = first.a, high = first.a
    for bone in bones {
      low = simd_min(low, simd_min(bone.a, bone.b) - bone.half)
      high = simd_max(high, simd_max(bone.a, bone.b) + bone.half)
    }
    let step = max(step, max(high.x - low.x, high.y - low.y) / 90)
    let w = Int((high.x - low.x) / step) + 2, h = Int((high.y - low.y) / step) + 2
    func corner(_ x: Int, _ y: Int) -> SIMD2<Float> { low + SIMD2(Float(x), Float(y)) * step }
    // Above 0 inside.
    var inside = [Float](repeating: -1, count: w * h)
    for bone in bones {
      let along = bone.b - bone.a, length2 = max(simd_length_squared(along), 1e-4)
      let from = (simd_min(bone.a, bone.b) - bone.half - low) / step, to = (simd_max(bone.a, bone.b) + bone.half - low) / step
      for y in max(0, Int(from.y))...min(h - 1, max(0, Int(to.y) + 1)) {
        for x in max(0, Int(from.x))...min(w - 1, max(0, Int(to.x) + 1)) {
          let p = corner(x, y), t = max(0, min(1, simd_dot(p - bone.a, along) / length2))
          inside[y * w + x] = max(inside[y * w + x], (bone.half - simd_distance(p, bone.a + along * t)) / step)
        }
      }
    }
    if let person {
      for y in 0..<h { for x in 0..<w where inside[y * w + x] > -1 {
        inside[y * w + x] = min(inside[y * w + x], (person(corner(x, y)) - 0.5) * 4)
      } }
    }
    var positions: [SIMD3<Float>] = [], triangles: [UInt32] = []
    for y in 0..<(h - 1) {
      for x in 0..<(w - 1) {
        let at = y * w + x
        guard inside[at] > 0 || inside[at + 1] > 0 || inside[at + w] > 0 || inside[at + w + 1] > 0 else { continue }
        let square = [(x, y), (x + 1, y), (x + 1, y + 1), (x, y + 1)]
        let values = [inside[at], inside[at + 1], inside[at + w + 1], inside[at + w]]
        let start = UInt32(positions.count)
        for i in 0..<4 {
          let j = (i + 1) % 4, a = corner(square[i].0, square[i].1), b = corner(square[j].0, square[j].1)
          if values[i] > 0 { positions.append(place(a)) }
          if (values[i] > 0) != (values[j] > 0) { positions.append(place(a + (b - a) * (values[i] / (values[i] - values[j])))) }
        }
        let count = UInt32(positions.count) - start
        guard count >= 3 else { continue }
        // Both ways round, so it hides whichever way it is seen from.
        for k in 1..<(count - 1) { triangles += [start, start + k, start + k + 1, start, start + k + 1, start + k] }
      }
    }
    guard !triangles.isEmpty else { return nil }
    var descriptor = MeshDescriptor(name: "fingers")
    descriptor.positions = MeshBuffer(positions)
    descriptor.primitives = .triangles(triangles)
    return try? MeshResource.generate(from: [descriptor])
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
