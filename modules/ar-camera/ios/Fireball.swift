import ARKit
import RealityKit
import UIKit

// The fireball: real fire, simulated and rendered in Blender (scripts/fireball), played as a
// flipbook on a card that faces the camera. It lights in the palm, flickers there, is thrown across
// the picture with a trail of flame, bursts and burns out.
//
// The pictures hold only heat and smoke, not colours: the colours are put on here, so one fire can
// be any colour at once.
//
// ArCameraView owns it and it outlives a change of effects, so changing the mask neither restarts
// the fire nor cuts a throw short. FaceHandFx finds the hand and says where the fire goes.
final class Fireball {
  private struct Clip: Decodable {
    let first: Int, count: Int
    // In ball radii: how wide the picture is, and how far the ball's middle is above the picture's.
    let size: Float, y: Float
  }
  private struct Book: Decodable {
    let columns: Int, rows: Int, fps: Double
    let clips: [String: Clip]
  }
  private enum Stage: String { case idle, ignite, hold, out, fly, burst }

  private weak var arView: ARView?
  private let root = AnchorEntity(world: .zero)
  private let ball = Entity()  // turned to the camera, its middle at the ball's middle
  private let card = ModelEntity()
  private let glow = ModelEntity()
  private let lamp = PointLight()  // lights 3D things near it, the fire character when it is on

  private let book: Book
  private let pages: [MeshResource]
  private static var shared: [MeshResource] = []  // the same for every fire
  private var page = -1
  private var material: UnlitMaterial?
  private var glowMaterial: UnlitMaterial?
  private var glowSpot: MaterialParameters.Texture?
  private var colors: String?  // the ones asked for last

  private var stage = Stage.idle
  private var clock = 0.0  // seconds into this stage
  private var wanted = false
  // Where the ball belongs: in the hand, or where the hand was last seen. nil before the first hand.
  private var place: SIMD3<Float>?
  private var inHand = false
  private var away = 0.0  // seconds since the hand was lost
  private var scale: Float = 1
  private var path: (from: SIMD3<Float>, over: SIMD3<Float>, to: SIMD3<Float>) = (.zero, .zero, .zero)

  static let radius: Float = 0.042  // metres
  private static let headWidth: Float = 0.2  // metres, with the hair
  private static let lampStrength: Float = 3000  // lumens; a guess until seen on a phone
  private static let flight = 0.75  // seconds
  // Loading and colouring take a moment, so they happen here; one at a time, in order.
  private static let queue = DispatchQueue(label: "anima.fireball", qos: .userInitiated)
  private static var pixels: (heat: [UInt8], smoke: [UInt8], width: Int, height: Int)?  // on `queue` only

  // For the dev stats.
  var state: String { material == nil ? (wanted ? "loading" : "") : stage.rawValue }

  // nil when the fire's pictures are missing from the app.
  init?(arView: ARView) {
    guard let url = Fireball.asset("fireball", "json"), Fireball.asset("fireball", "png") != nil, let data = try? Data(contentsOf: url),
          let book = try? JSONDecoder().decode(Book.self, from: data) else { return nil }
    self.arView = arView
    self.book = book
    if Self.shared.isEmpty { Self.shared = (0..<(book.columns * book.rows)).compactMap { Fireball.page($0, of: book) } }
    pages = Self.shared
    glow.model = ModelComponent(mesh: .generatePlane(width: 1, height: 1), materials: [])
    lamp.light.attenuationRadius = 1.2
    lamp.position = [0, 0, 0.03]
    ball.isEnabled = false
    ball.addChild(glow)
    ball.addChild(card)
    ball.addChild(lamp)
    root.addChild(ball)
    arView.scene.addAnchor(root)
  }

  func remove() { root.removeFromParent() }

  // Out, and staying out.
  var isDone: Bool { stage == .idle && !wanted }

  // MARK: - What it is told

  // Gets the fire ready in these colours without lighting it, so it is there at once when asked for.
  func prepare(_ colors: String) {
    guard colors != self.colors else { return }
    if stage == .idle { material = nil }  // never lit in the old colours first
    load(colors)
  }

  // colors: "core,start,end" in hex, or "" for natural fire. Lights when there is a hand to be in.
  func light(_ colors: String) {
    wanted = true
    prepare(colors)
    if stage == .out { go(.idle) }
  }

  // "Remove the fireball": it dies down where it is. One already thrown finishes its flight.
  func putOut() {
    wanted = false
    if stage == .hold { go(.out) } else if stage == .ignite { go(.idle) }
  }

  // Where the hand holds it, for every camera frame with a hand.
  func hold(at position: SIMD3<Float>, scale: Float) {
    place = position
    self.scale = scale
    inHand = true
    away = 0
  }

  // No hand to be in: it dies down where it was, and lights again when a hand comes back.
  func lost() { inHand = false }

  // "Throw it": high up on the hand's own side, bursting there, clear of the face when one is seen.
  // High is the real world's, also when the phone is held sideways.
  func launch(clearOf face: SIMD3<Float>? = nil) {
    // Just told to go out counts too: the app takes the fireball off as it throws it. So does a hand
    // that was lost a moment ago: a throwing hand moves fast, and the words are heard late.
    guard let arView, let from = place, away < 2, stage != .fly, stage != .burst else { return }
    guard stage != .idle || (wanted && material != nil), let start = arView.project(from) else { return }
    wanted = false
    let size = arView.bounds.size, eye = arView.cameraTransform
    let sky = FaceHandFx.sky(in: arView), side = CGPoint(x: -sky.y, y: sky.x)
    // Screen points are measured from the picture's middle, along `side` and `sky`.
    func along(_ d: CGPoint, _ p: CGPoint) -> CGFloat { (p.x - size.width / 2) * d.x + (p.y - size.height / 2) * d.y }
    // How far the picture reaches along a direction.
    func reach(_ d: CGPoint) -> CGFloat { abs(d.x) * size.width + abs(d.y) * size.height }
    // How big something is on screen at a place.
    func points(_ metres: Float, at p: SIMD3<Float>) -> CGFloat {
      guard let a = arView.project(p), let b = arView.project(p + eye.rotation.act([metres, 0, 0])) else { return 0 }
      return hypot(b.x - a.x, b.y - a.y)
    }
    let distance = simd_distance(from, eye.translation)
    func world(_ across: CGFloat, _ height: CGFloat) -> SIMD3<Float>? {
      let p = CGPoint(x: size.width / 2 + side.x * across + sky.x * height, y: size.height / 2 + side.y * across + sky.y * height)
      return arView.ray(through: p).map { $0.origin + simd_normalize($0.direction) * distance }
    }

    let hand = along(side, start), low = along(sky, start), high = reach(sky) * 0.3
    var out: CGFloat = hand < 0 ? -1 : 1  // which way along `side`
    var over = max(reach(side) * 0.2, abs(hand))
    var handIsClear = true
    if let face, let spot = arView.project(face) {
      let middle = along(side, spot), head = points(Self.headWidth / 2, at: face)
      // Off the side of the face the hand is on; from right in front of it, the side with more room.
      out = abs(hand - middle) > head * 0.4 ? (hand < middle ? -1 : 1) : (middle > 0 ? -1 : 1)
      handIsClear = out * (hand - middle) > head + points(Self.radius * scale, at: from)
      over = max(reach(side) * 0.2, out * hand, out * middle + head + points(Self.radius * scale * 2.6, at: from))
    }
    over = out * min(over, reach(side) * 0.4)  // in the picture
    guard let to = world(over, high) else { return }
    if handIsClear {
      // Lobbed: over a point above the middle of the way.
      path = (from, (from + to) / 2 + [0, simd_distance(from, to) * 0.35, 0], to)
    } else {
      // In front of the face: out to the side first, then up past it.
      guard let turn = world(over, low) else { return }
      path = (from, turn, to)
    }
    go(.fly)
  }

  // MARK: - Every rendered frame

  func tick(_ seconds: Double) {
    guard material != nil else { return }
    clock += seconds
    if !inHand { away += seconds }
    if stage == .idle, wanted, inHand { go(.ignite) }
    if !inHand { if stage == .hold { go(.out) } else if stage == .ignite { go(.idle) } }
    if let clip = book.clips[stage.rawValue], clock * book.fps >= Double(clip.count) {
      if stage == .ignite { go(.hold) } else if stage == .out || stage == .burst { go(.idle) }
    }
    if stage == .fly, clock >= Self.flight { go(.burst) }
    guard stage != .idle, let clip = book.clips[stage.rawValue] else {
      ball.isEnabled = false
      return
    }
    show(clip.first + Int(clock * book.fps) % clip.count)

    var position = place ?? path.to
    var tail: SIMD3<Float> = [0, 1, 0]  // which way the flames stream
    if stage == .fly {
      let t = Float(min(1, clock / Self.flight))
      position = path.from * (1 - t) * (1 - t) + path.over * 2 * t * (1 - t) + path.to * t * t
      tail = (path.from - path.over) * (1 - t) + (path.over - path.to) * t
    } else if stage == .burst {
      position = path.to
    }
    let radius = Self.radius * scale
    ball.position = position
    face(tail)
    card.scale = SIMD3(repeating: clip.size * radius)
    card.position = [0, -clip.y * radius, 0]
    bringForward()

    // Its light on the hand and whatever is behind it: grows as it lights, flares as it bursts.
    let done = Float(clock * book.fps) / Float(clip.count)
    let strength: Float
    switch stage {
    case .ignite: strength = done
    case .out: strength = max(0, 1 - done * 1.6)
    case .burst: strength = max(0, 1.5 * (1 - done * 1.4))
    default: strength = 0.9 + 0.1 * Float(sin(clock * 23) * sin(clock * 9.1))
    }
    if var light = glowMaterial, let glowSpot {
      light.blending = .transparent(opacity: .init(scale: min(1, 0.28 * strength), texture: glowSpot))
      glow.model?.materials = [light]
    }
    lamp.light.intensity = Self.lampStrength * strength
    glow.scale = SIMD3(repeating: (stage == .burst ? 17 : 11) * radius)
    glow.position = [0, 0, -0.006]
    ball.isEnabled = true
  }

  // Always in front of the body: a hand's distance is only a guess, and a wrong one would hide the fire
  // inside the character. So the card is drawn nearer the camera and as much smaller, which looks the
  // same. (Not by turning off `readsDepth`: with such a material in the scene, the fingers in front of a
  // prop in the other hand stopped hiding it.)
  private func bringForward() {
    guard let arView else { return }
    let nearer: Float = 0.6
    let toEye = ball.orientation.inverse.act(arView.cameraTransform.translation - ball.position)
    card.position = toEye + (card.position - toEye) * nearer
    card.scale *= nearer
  }

  private func go(_ next: Stage) {
    stage = next
    clock = 0
  }

  private func show(_ index: Int) {
    guard index != page, pages.indices.contains(index), let material else { return }
    page = index
    card.model = ModelComponent(mesh: pages[index], materials: [material])
  }

  // Turns the card to the camera, its top toward `tail`.
  private func face(_ tail: SIMD3<Float>) {
    guard let arView else { return }
    let toCamera = simd_normalize(arView.cameraTransform.translation - ball.position)
    let flat = tail - simd_dot(tail, toCamera) * toCamera
    guard simd_length(flat) > 1e-4 else { return }
    let up = simd_normalize(flat)
    ball.orientation = simd_quatf(simd_float3x3(columns: (simd_cross(up, toCamera), up, toCamera)))
  }

  // MARK: - Pictures

  private static func asset(_ name: String, _ ext: String) -> URL? {
    guard let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle") else { return nil }
    return Bundle(url: bundleURL)?.url(forResource: name, withExtension: ext)
  }

  // A square, 1 m wide, showing one frame of the flipbook.
  private static func page(_ index: Int, of book: Book) -> MeshResource? {
    let u = Float(index % book.columns) / Float(book.columns), v = Float(index / book.columns) / Float(book.rows)
    let w = 1 / Float(book.columns), h = 1 / Float(book.rows)
    var square = MeshDescriptor(name: "fire")
    square.positions = MeshBuffer([[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]] as [SIMD3<Float>])
    // RealityKit texture rows start at the bottom.
    square.textureCoordinates = MeshBuffer([[u, 1 - v - h], [u + w, 1 - v - h], [u + w, 1 - v], [u, 1 - v]] as [SIMD2<Float>])
    square.primitives = .triangles([0, 1, 2, 0, 2, 3])
    return try? MeshResource.generate(from: [square])
  }

  // A colour's pictures, big ones: shared by every fire of that colour, the last two kept.
  private struct Look {
    let colors: String, material: UnlitMaterial, spot: MaterialParameters.Texture, light: UIColor
  }
  private static var looks: [Look] = []  // main thread
  private static var waiting: [String: [(Look) -> Void]] = [:]

  private func load(_ colors: String) {
    self.colors = colors
    let wear = { [weak self] (look: Look) in
      // Another colour may have been asked for meanwhile.
      guard let self, self.colors == colors else { return }
      self.material = look.material
      self.glowMaterial = UnlitMaterial(color: look.light)
      self.glowSpot = look.spot
      self.lamp.light.color = look.light
      self.page = -1  // redraw in the new colours
    }
    if let look = Self.looks.first(where: { $0.colors == colors }) { return wear(look) }
    if Self.waiting[colors] != nil {
      Self.waiting[colors]?.append(wear)
      return
    }
    Self.waiting[colors] = [wear]
    Self.make(colors) { look in
      let ready = Self.waiting.removeValue(forKey: colors) ?? []
      guard let look else { return }
      Self.looks = Self.looks.suffix(1) + [look]
      ready.forEach { $0(look) }
    }
  }

  // Answers on the main thread; nil when the pictures can't be made.
  private static func make(_ colors: String, done: @escaping (Look?) -> Void) {
    queue.async {
      let palette = Palette(colors)
      guard let sheet = Self.sheet(), let halo = Self.halo(),
            let picture = palette.paint(heat: sheet.heat, smoke: sheet.smoke, width: sheet.width, height: sheet.height)
      else { return DispatchQueue.main.async { done(nil) } }
      DispatchQueue.main.async {
        guard let color = try? TextureResource.generate(from: picture.color, withName: nil, options: .init(semantic: .color)),
              let opacity = try? TextureResource.generate(from: picture.opacity, withName: nil, options: .init(semantic: .scalar)),
              let soft = try? TextureResource.generate(from: halo, withName: nil, options: .init(semantic: .scalar))
        else { return done(nil) }
        var material = UnlitMaterial()
        material.color = .init(tint: .white, texture: .init(color))
        material.blending = .transparent(opacity: .init(scale: 1, texture: .init(opacity)))
        done(Look(colors: colors, material: material, spot: .init(soft), light: palette.light))
      }
    }
  }

  // The flipbook as shipped: red = heat, green = smoke.
  private static func sheet() -> (heat: [UInt8], smoke: [UInt8], width: Int, height: Int)? {
    if let pixels { return pixels }
    guard let url = asset("fireball", "png"), let image = UIImage(contentsOfFile: url.path)?.cgImage,
          let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    let w = image.width, h = image.height
    var raw = [UInt8](repeating: 0, count: w * h * 4)
    let drawn = raw.withUnsafeMutableBytes { bytes -> Bool in
      guard let context = CGContext(data: bytes.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                    space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    guard drawn else { return nil }
    var heat = [UInt8](repeating: 0, count: w * h), smoke = heat
    for i in 0..<(w * h) {
      heat[i] = raw[i * 4]
      smoke[i] = raw[i * 4 + 1]
    }
    pixels = (heat, smoke, w, h)
    return pixels
  }

  // A soft round spot, for the light the fire casts.
  private static func halo() -> CGImage? {
    let n = 128
    var spot = [UInt8](repeating: 0, count: n * n)
    for y in 0..<n {
      for x in 0..<n {
        let dx = (Float(x) + 0.5) / Float(n) * 2 - 1, dy = (Float(y) + 0.5) / Float(n) * 2 - 1
        let edge = max(0, 1 - (dx * dx + dy * dy).squareRoot())
        spot[y * n + x] = UInt8(255 * edge * edge * edge)
      }
    }
    return Self.image(spot, width: n, height: n, channels: 1)
  }

  fileprivate static func image(_ bytes: [UInt8], width: Int, height: Int, channels: Int) -> CGImage? {
    let space = channels == 1 ? CGColorSpace(name: CGColorSpace.linearGray) : CGColorSpace(name: CGColorSpace.sRGB)
    guard let space, let data = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
    let alpha: CGImageAlphaInfo = channels == 1 ? .none : .noneSkipLast
    return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8 * channels, bytesPerRow: width * channels,
                   space: space, bitmapInfo: CGBitmapInfo(rawValue: alpha.rawValue), provider: data, decode: nil,
                   shouldInterpolate: true, intent: .defaultIntent)
  }

  // MARK: - Colours

  // From cool to hot: the flames' edges, their body, the bright inside, the core.
  private struct Palette {
    private let stops: [(at: Float, color: SIMD3<Float>)]
    let light: UIColor

    init(_ colors: String) {
      let asked = colors.split(separator: ",").compactMap { Self.rgb(String($0)) }
      if asked.count == 3 {
        let core = asked[0], start = asked[1], end = asked[2]
        let white = SIMD3<Float>(repeating: 1)
        let hottest: SIMD3<Float> = core + (white - core) * 0.7
        let edge: SIMD3<Float> = end * 0.45, body: SIMD3<Float> = end * 0.9
        stops = [(0, edge), (0.3, body), (0.62, start), (0.86, core), (1, hottest)]
      } else {
        stops = [(0, [0.45, 0.04, 0.0]), (0.3, [0.86, 0.17, 0.02]), (0.62, [1.0, 0.5, 0.07]), (0.86, [1.0, 0.82, 0.32]), (1, [1.0, 0.96, 0.78])]
      }
      let c = stops[1].color + (stops[2].color - stops[1].color) * 0.5
      light = UIColor(red: CGFloat(c.x), green: CGFloat(c.y), blue: CGFloat(c.z), alpha: 1)
    }

    private static func rgb(_ hex: String) -> SIMD3<Float>? {
      guard hex.count == 7, hex.hasPrefix("#"), let value = UInt32(hex.dropFirst(), radix: 16) else { return nil }
      return [Float((value >> 16) & 0xff) / 255, Float((value >> 8) & 0xff) / 255, Float(value & 0xff) / 255]
    }

    private func color(_ heat: Float) -> SIMD3<Float> {
      for (a, b) in zip(stops, stops.dropFirst()) where heat <= b.at {
        return a.color + (b.color - a.color) * ((heat - a.at) / (b.at - a.at))
      }
      return stops[stops.count - 1].color
    }

    // Every heat and smoke level's colour is worked out once, then looked up for each pixel.
    func paint(heat: [UInt8], smoke: [UInt8], width: Int, height: Int) -> (color: CGImage, opacity: CGImage)? {
      let levels = 32  // of smoke
      var table = [UInt8](repeating: 0, count: 256 * levels * 4)
      for h in 0..<256 {
        let x = Float(h) / 255
        let e = min(1, x / 0.6)
        let fire = e * e * (3 - 2 * e)
        for s in 0..<levels {
          let haze = Float(s) / Float(levels - 1) * 0.3 * (1 - fire)
          let alpha = fire + haze
          var c: SIMD3<Float> = color(x)
          if haze > 0 {
            let lit: SIMD3<Float> = c * fire, grey: SIMD3<Float> = SIMD3<Float>(0.2, 0.18, 0.18) * haze
            c = (lit + grey) / alpha
          }
          let at = (h * levels + s) * 4
          for i in 0..<3 { table[at + i] = UInt8(max(0, min(255, c[i] * 255))) }
          table[at + 3] = UInt8(max(0, min(255, alpha * 255)))
        }
      }
      let count = width * height
      guard heat.count == count, smoke.count == count else { return nil }
      var color = [UInt8](repeating: 255, count: count * 4), opacity = [UInt8](repeating: 0, count: count)
      table.withUnsafeBufferPointer { table in
        for i in 0..<count {
          let at = (Int(heat[i]) * levels + Int(smoke[i]) * levels / 256) * 4
          color[i * 4] = table[at]
          color[i * 4 + 1] = table[at + 1]
          color[i * 4 + 2] = table[at + 2]
          opacity[i] = table[at + 3]
        }
      }
      guard let c = Fireball.image(color, width: width, height: height, channels: 4),
            let o = Fireball.image(opacity, width: width, height: height, channels: 1) else { return nil }
      return (c, o)
    }
  }
}
