import ARKit
import ImageIO
import Metal
import RealityKit
import UIKit
import Vision

// A painting behind the person, in place of the real background: live, and in recordings.
// - The painting is a card far behind everything 3D, which moves with the camera and fills the view. So fire,
//   props and characters are drawn over it as they are over the camera's picture, see-through parts too.
// - The card has a hole where the person is: Apple's person cut-out (PersonCut), its edge pulled onto the edges
//   of the camera's newest picture on the graphics chip (`source`).
// - No hole while a character is worn over the whole body: nothing real is left to show then, neither a hand beside
//   the paw nor anybody else, and the phone doesn't have to look for the person.
// - The painting stands upright in the world, also with the phone on its side, and is never mirrored.
@MainActor
final class Backdrop {
  private static let distance: Float = 20  // metres: behind any prop, and further than PersonEraser looks
  // The card is this much larger than the view, for when the camera turns between two pictures.
  private static let margin: Float = 1.1
  // How far round a spot its colour is looked for, as a part of the view's longer side.
  private static let reach: CGFloat = 0.08
  // The hole is worked out at this many pixels a point.
  private static let sharpness: CGFloat = 1.5

  // The same layout as in the shader.
  private struct Inputs {
    var toMaskX: SIMD4<Float> = .zero, toMaskY: SIMD4<Float> = .zero  // view 0-1 from the top left -> mask 0-1
    var toCameraX: SIMD4<Float> = .zero, toCameraY: SIMD4<Float> = .zero  // -> the camera's own picture 0-1
    var reach: SIMD4<Float> = .zero  // how far a hand gets while the mask is made, in the view (0-1); margin; how strong
    var kind: SIMD4<Float> = .zero  // 1: brightness and colour apart, as an iPhone's camera gives them; how far closed
  }

  private weak var arView: ARView?
  private let device: MTLDevice
  private let commands: MTLCommandQueue
  private let cut: PersonCut
  private var pipeline: MTLComputePipelineState?, filling: MTLComputePipelineState?
  private var cameraTextures: CVMetalTextureCache?

  private let root = AnchorEntity(world: .zero)
  private let card = ModelEntity()
  private var corners: [SIMD3<Float>] = []
  private var hole: AnyObject?  // LowLevelTexture, which iOS 16 doesn't know
  private var holeResource: TextureResource?
  private var painted: TextureResource?

  // What was asked for ("" for nothing), and how it was last drawn.
  private var wanted = ""
  private struct Drawing: Equatable { let address: String, turn: Int, view: CGSize }
  private var drawing: Drawing?
  // Quarter turns from upright, and since when the phone has been held another way.
  private var turn: Int?, turning: (to: Int, since: TimeInterval)?

  private var strength: Float = 0
  // Set every frame: a character covers the whole person. `closed`: how far the hole is closed for that.
  var wornOver = false
  private var closed: Float = 0, filled: Float = -1
  // The painting is all there is behind the character: nothing of the person is left to paint out.
  var hidesPerson: Bool { wornOver && card.isEnabled && filled == 1 }
  // Since when the person can be seen through it again, and has to be found.
  private var openSince: TimeInterval = 0
  private var covered = false  // the hole has been worked out at least once since it came on
  private var frames = 0, working = 0, covers = 0, coverMs = 0.0
  private var problem = ""

  // Nil before iOS 18, which can't draw the hole.
  init?(arView: ARView) {
    guard #available(iOS 18.0, *), let device = MTLCreateSystemDefaultDevice(), let commands = device.makeCommandQueue() else { return nil }
    self.arView = arView
    self.device = device
    self.commands = commands
    cut = PersonCut(device: device)
    CVMetalTextureCacheCreate(nil, nil, device, nil, &cameraTextures)
    card.isEnabled = false
    root.addChild(card)
    arView.scene.addAnchor(root)
    device.makeLibrary(source: Self.source, options: nil) { @Sendable [weak self] library, error in
      let made = library?.makeFunction(name: "cutHole").flatMap { try? device.makeComputePipelineState(function: $0) }
      let filling = library?.makeFunction(name: "fillHole").flatMap { try? device.makeComputePipelineState(function: $0) }
      let why = error?.localizedDescription ?? "no shader"
      DispatchQueue.main.async {
        self?.pipeline = made
        self?.filling = filling
        if made == nil { self?.problem = why }
      }
    }
  }

  func remove() {
    root.removeFromParent()
  }

  // A picture's address; "" takes the painting away.
  func show(_ address: String) {
    guard address != wanted else { return }
    wanted = address
    problem = pipeline == nil ? problem : ""
  }

  // For the log: what it is doing, looks for the person a second time each, and holes cut since the last report.
  var state: String {
    if !problem.isEmpty { return "failed: \(problem)" }
    if wanted.isEmpty { return "" }
    return "\(card.isEnabled ? "on" : "loading")\(hidesPerson ? " whole" : "") cut-out \(cut.looks) looks \(cut.averageMs) ms\(cut.givenUp > 0 ? " (\(cut.givenUp) given up)" : ""), \(covers) holes \(String(format: "%.1f", covers > 0 ? coverMs / Double(covers) : 0)) ms"
  }
  func resetCounts() {
    cut.resetCounts()
    covers = 0
    coverMs = 0
  }

  // MARK: - Every frame

  // Every rendered frame.
  func tick(_ seconds: TimeInterval) {
    let on = !wanted.isEmpty && painted != nil
    // Open again only once it is known where the person is now.
    let step = strength == 0 ? 1 : Float(seconds) * 5
    let now = CACurrentMediaTime()
    if wornOver || wanted.isEmpty { openSince = now }
    // Nobody is hidden by a painting that has lost track of them: it goes until they are found again.
    let lost = now - max(openSince, cut.foundAt) > 1.2
    if wornOver { closed = min(1, closed + step) } else if cut.latest != nil || strength == 0 { closed = max(0, closed - step) }
    strength = on && covered && !lost ? min(1, strength + Float(seconds) * 5) : max(0, strength - Float(seconds) * 6)
    if wanted.isEmpty, strength == 0 {
      covered = false
      filled = -1
      painted = nil
      drawing = nil
      cut.forget()
      if let cameraTextures { CVMetalTextureCacheFlush(cameraTextures, 0) }
    }
    card.isEnabled = strength > 0 && card.model != nil
    guard card.isEnabled, let arView else { return }
    root.transform = arView.cameraTransform
  }

  // Every camera frame.
  func update(frame: ARFrame) {
    guard let arView, !wanted.isEmpty || strength > 0, pipeline != nil, arView.bounds.width > 1 else { return }
    let picture = Picture(frame, in: arView)
    if wornOver, closed == 1 {
      cut.forget()
      followTurn(picture)
      if !wanted.isEmpty { paint(picture.view) }
      if #available(iOS 18.0, *), place(arView), painted != nil { fillHole(picture.view) }
      return
    }
    frames += 1
    // The person moves little in a sixtieth of a second, and each look warms the phone.
    if frames % 2 == 0 { cut.look(at: picture) }
    followTurn(picture)
    if !wanted.isEmpty { paint(picture.view) }
    guard #available(iOS 18.0, *), place(arView), painted != nil, let mask = cut.latest else { return }
    cutHole(mask, picture)
  }

  // The card's corners from the view's own, in front of the camera. False while there is no camera yet.
  private func place(_ arView: ARView) -> Bool {
    let size = arView.bounds.size, back = arView.cameraTransform.rotation.inverse
    var points: [SIMD3<Float>] = []
    for p in [CGPoint(x: 0, y: size.height), CGPoint(x: size.width, y: size.height), CGPoint(x: size.width, y: 0), CGPoint(x: 0, y: 0)] {
      guard let ray = arView.ray(through: p) else { return false }
      let way = back.act(ray.direction)
      guard way.z < -0.01 else { return false }
      points.append(way * (Self.distance / -way.z))
    }
    let middle = points.reduce(.zero, +) / 4
    points = points.map { middle + ($0 - middle) * Self.margin }
    if corners.count == 4, zip(corners, points).allSatisfy({ simd_distance($0, $1) < 0.05 }) { return card.model != nil }
    var mesh = MeshDescriptor(name: "backdrop")
    mesh.positions = MeshBuffer(points)
    mesh.textureCoordinates = MeshBuffer([[0, 0], [1, 0], [1, 1], [0, 1]])
    // Seen from either side, whichever way round the selfie camera has it.
    mesh.primitives = .triangles([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2])
    guard let made = try? MeshResource.generate(from: [mesh]) else { return false }
    corners = points
    card.model = ModelComponent(mesh: made, materials: card.model?.materials ?? [])
    dress()
    return card.model != nil
  }

  private func dress() {
    guard #available(iOS 18.0, *), let painted, let holeResource, card.model != nil else { return }
    // The painting's own colours: not changed to suit the camera's picture.
    var material = UnlitMaterial(applyPostProcessToneMap: false)
    material.color = .init(tint: .white, texture: .init(painted))
    material.blending = .transparent(opacity: .init(scale: 1, texture: .init(holeResource)))
    material.writesDepth = false
    card.model?.materials = [material]
  }

  // MARK: - The painting

  // Which way up the world is on the screen, in quarter turns. A new way counts once it has lasted, so that
  // the painting doesn't flip back and forth with the phone held slanted.
  private func followTurn(_ picture: Picture) {
    let top = picture.fromUpright(CGPoint(x: 0.5, y: 0)), bottom = picture.fromUpright(CGPoint(x: 0.5, y: 1))
    let down = CGVector(dx: (bottom.x - top.x) * picture.view.width, dy: (bottom.y - top.y) * picture.view.height)
    let now = abs(down.dx) > abs(down.dy) ? (down.dx > 0 ? 1 : 3) : (down.dy >= 0 ? 0 : 2)
    guard let turn, turn != now else {
      self.turn = now
      turning = nil
      return
    }
    let time = CACurrentMediaTime()
    if turning?.to != now { turning = (now, time) }
    if let since = turning?.since, time - since > 0.5 {
      self.turn = now
      turning = nil
    }
  }

  private func paint(_ view: CGSize) {
    guard let turn else { return }
    let next = Drawing(address: wanted, turn: turn, view: view)
    guard next != drawing else { return }
    drawing = next
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let picture = Self.draw(next.address, turn: next.turn, view: next.view)
      DispatchQueue.main.async {
        guard let self, self.drawing == next else { return }
        guard let picture, let made = try? TextureResource.generate(from: picture, options: .init(semantic: .color)) else {
          self.problem = "could not read the painting"
          return
        }
        self.painted = made
        self.dress()
      }
    }
  }

  // The painting filling the card, `turn` quarter turns round. What doesn't fit is cut off at the sides or
  // the bottom, never at the top: that is where a painting's figure has its head.
  nonisolated private static func draw(_ address: String, turn: Int, view: CGSize) -> CGImage? {
    let url = address.hasPrefix("/") ? URL(fileURLWithPath: address) : URL(string: address)
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 2400,
    ]
    guard let url, let data = try? Data(contentsOf: url), let source = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
          let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    let w = Int(view.width * 2.2), h = Int(view.height * 2.2)
    guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    context.interpolationQuality = .high
    context.translateBy(x: CGFloat(w) / 2, y: CGFloat(h) / 2)
    context.rotate(by: CGFloat(turn) * .pi / 2)
    let room = turn % 2 == 0 ? CGSize(width: w, height: h) : CGSize(width: h, height: w)
    let scale = max(room.width / CGFloat(image.width), room.height / CGFloat(image.height))
    let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
    let lower = (size.height - room.height) / 2
    context.draw(image, in: CGRect(x: -size.width / 2, y: -size.height / 2 - lower, width: size.width, height: size.height))
    return context.makeImage()
  }

  // MARK: - The hole

  // No hole at all. Only when that changes something.
  @available(iOS 18.0, *)
  private func fillHole(_ view: CGSize) {
    guard let hole = holeTexture(view), filled != strength || !covered, let filling, let buffer = commands.makeCommandBuffer() else { return }
    let target = hole.replace(using: buffer)
    guard let encoder = buffer.makeComputeCommandEncoder() else { return }
    var much = strength
    encoder.setComputePipelineState(filling)
    encoder.setTexture(target, index: 0)
    encoder.setBytes(&much, length: MemoryLayout<Float>.stride, index: 0)
    encoder.dispatchThreads(MTLSize(width: target.width, height: target.height, depth: 1), threadsPerThreadgroup: MTLSize(width: 8, height: 8, depth: 1))
    encoder.endEncoding()
    buffer.commit()
    filled = strength
    covered = true
  }

  @available(iOS 18.0, *)
  private func cutHole(_ mask: PersonCut.Found, _ picture: Picture) {
    // The graphics chip is behind: the last hole stays for one more picture.
    guard working < 2, let pipeline, let hole = holeTexture(picture.view), let buffer = commands.makeCommandBuffer(),
          let camera = cameraTexture(picture.buffer), let before = cameraTexture(mask.picture.buffer) else { return }
    var inputs = Inputs()
    let toMask = mask.fromView, toCamera = picture.display.inverted()
    func row(_ x: CGFloat, _ y: CGFloat, _ t: CGFloat) -> SIMD4<Float> { [Float(x), Float(y), Float(t), 0] }
    inputs.toMaskX = row(toMask.a, toMask.c, toMask.tx)
    inputs.toMaskY = row(toMask.b, toMask.d, toMask.ty)
    inputs.toCameraX = row(toCamera.a, toCamera.c, toCamera.tx)
    inputs.toCameraY = row(toCamera.b, toCamera.d, toCamera.ty)
    let far = Self.reach * max(picture.view.width, picture.view.height)
    inputs.reach = [Float(far / picture.view.width), Float(far / picture.view.height), Self.margin, strength]
    inputs.kind = [camera.colour == nil ? 0 : 1, closed, 0, 0]

    let target = hole.replace(using: buffer)
    guard let encoder = buffer.makeComputeCommandEncoder() else { return }
    encoder.setComputePipelineState(pipeline)
    encoder.setTexture(mask.texture, index: 0)
    encoder.setTexture(camera.picture, index: 1)
    encoder.setTexture(camera.colour ?? camera.picture, index: 2)
    encoder.setTexture(before.picture, index: 3)
    encoder.setTexture(before.colour ?? before.picture, index: 4)
    encoder.setTexture(target, index: 5)
    encoder.setBytes(&inputs, length: MemoryLayout<Inputs>.stride, index: 0)
    encoder.dispatchThreads(MTLSize(width: target.width, height: target.height, depth: 1), threadsPerThreadgroup: MTLSize(width: 8, height: 8, depth: 1))
    encoder.endEncoding()
    working += 1
    nonisolated(unsafe) let keep = camera.keep + before.keep
    buffer.addCompletedHandler { @Sendable [weak self] done in
      _ = keep  // the camera's pictures, until they have been read
      let took = (done.gpuEndTime - done.gpuStartTime) * 1000
      DispatchQueue.main.async {
        self?.working -= 1
        self?.coverMs += took
      }
    }
    buffer.commit()
    covers += 1
    covered = true
    filled = -1
  }

  @available(iOS 18.0, *)
  private func holeTexture(_ view: CGSize) -> LowLevelTexture? {
    let w = Int(view.width * Self.sharpness * CGFloat(Self.margin)), h = Int(view.height * Self.sharpness * CGFloat(Self.margin))
    if let made = hole as? LowLevelTexture, made.descriptor.width == w, made.descriptor.height == h { return made }
    let descriptor = LowLevelTexture.Descriptor(
      // The same in all four channels. One channel read as four crashes: Metal can't write to such a texture.
      pixelFormat: .rgba8Unorm, width: w, height: h, textureUsage: [.shaderRead, .shaderWrite])
    guard let made = try? LowLevelTexture(descriptor: descriptor), let resource = try? TextureResource(from: made) else {
      problem = "could not make the hole's picture"
      return nil
    }
    hole = made
    filled = -1
    holeResource = resource
    dress()
    return made
  }

  // The camera's picture for the graphics chip, without copying it. `colour`: apart from the brightness.
  private func cameraTexture(_ picture: CVPixelBuffer) -> (picture: MTLTexture, colour: MTLTexture?, keep: [CVMetalTexture])? {
    guard let cameraTextures else { return nil }
    func texture(_ plane: Int, _ format: MTLPixelFormat, _ w: Int, _ h: Int) -> (CVMetalTexture, MTLTexture)? {
      var made: CVMetalTexture?
      CVMetalTextureCacheCreateTextureFromImage(nil, cameraTextures, picture, nil, format, w, h, plane, &made)
      return made.flatMap { m in CVMetalTextureGetTexture(m).map { (m, $0) } }
    }
    if CVPixelBufferGetPlaneCount(picture) >= 2 {
      guard let y = texture(0, .r8Unorm, CVPixelBufferGetWidthOfPlane(picture, 0), CVPixelBufferGetHeightOfPlane(picture, 0)),
            let c = texture(1, .rg8Unorm, CVPixelBufferGetWidthOfPlane(picture, 1), CVPixelBufferGetHeightOfPlane(picture, 1)) else { return nil }
      return (y.1, c.1, [y.0, c.0])
    }
    guard let all = texture(0, .bgra8Unorm, CVPixelBufferGetWidth(picture), CVPixelBufferGetHeight(picture)) else { return nil }
    return (all.1, nil, [all.0])
  }

  nonisolated private static let source = #"""
#include <metal_stdlib>
using namespace metal;

struct Inputs { float4 toMaskX; float4 toMaskY; float4 toCameraX; float4 toCameraY; float4 reach; float4 kind; };

constexpr sampler soft(filter::linear, address::clamp_to_edge);

static float2 through(float4 x, float4 y, float2 v) { return float2(dot(x.xyz, float3(v, 1)), dot(y.xyz, float3(v, 1))); }

// A picture's colour at a spot of the view. Brightness counts for less than colour: skin in shadow is still skin.
static float3 seen(texture2d<float> picture, texture2d<float> colour, float2 v, constant Inputs &in) {
  float2 at = through(in.toCameraX, in.toCameraY, v);
  if (in.kind.x > 0.5) return float3(picture.sample(soft, at).r * 0.7, colour.sample(soft, at).rg * 3);
  float3 c = picture.sample(soft, at).rgb;
  float y = dot(c, float3(0.299, 0.587, 0.114));
  return float3(y * 0.7, (c.b - y) * 0.564 * 3, (c.r - y) * 0.713 * 3);
}

// How much of the painting shows at each spot: all of it, none on the person.
// The mask is coarse and a moment old: a waving hand has moved on since. But the picture it was made from is
// known (`before`). So near the person's edge each spot of the newest picture (`now`) looks for its own colour
// round about in the picture before, and goes with what the mask said there.
kernel void cutHole(texture2d<float> mask [[texture(0)]], texture2d<float> now [[texture(1)]],
                    texture2d<float> nowColour [[texture(2)]], texture2d<float> before [[texture(3)]],
                    texture2d<float> beforeColour [[texture(4)]], texture2d<float, access::write> hole [[texture(5)]],
                    constant Inputs &in [[buffer(0)]], uint2 at [[thread_position_in_grid]]) {
  float2 uv = (float2(at) + 0.5) / float2(hole.get_width(), hole.get_height());
  float2 v = 0.5 + (uv - 0.5) * in.reach.z;
  float person = mask.sample(soft, through(in.toMaskX, in.toMaskY, v)).r;
  // Spots on a spiral, evenly spread: every fourth one tells whether there is an edge near.
  constexpr int spots = 64;
  float low = person, high = person;
  for (int i = 3; i < spots; i += 4) {
    float r = (float(i) + 0.5) / float(spots), a = float(i) * 2.39996;
    float m = mask.sample(soft, through(in.toMaskX, in.toMaskY, v + float2(cos(a), sin(a)) * r * in.reach.xy)).r;
    low = min(low, m);
    high = max(high, m);
  }
  if (high - low > 0.04) {
    // Four spots close together, against the camera's grain.
    float2 e = in.reach.xy * 0.02;
    float3 here = (seen(now, nowColour, v + e, in) + seen(now, nowColour, v - e, in) +
                   seen(now, nowColour, v + float2(e.x, -e.y), in) + seen(now, nowColour, v + float2(-e.x, e.y), in)) / 4;
    float3 off = seen(before, beforeColour, v, in) - here;
    // A colour that is nowhere near: what the mask says, by the little that is added here.
    float w = exp(-dot(off, off) / 0.008) + 0.001;
    float sum = w * person, all = w;
    for (int i = 0; i < spots; i++) {
      float r = (float(i) + 0.5) / float(spots), a = float(i) * 2.39996;
      float2 p = v + float2(cos(a), sin(a)) * r * in.reach.xy;
      off = seen(before, beforeColour, p, in) - here;
      w = exp(-r * r * 2 - dot(off, off) / 0.008);
      sum += w * mask.sample(soft, through(in.toMaskX, in.toMaskY, p)).r;
      all += w;
    }
    person = sum / all;
  }
  // A little tight, so that no rim of the real background is left round the person.
  person = smoothstep(0.3, 0.85, person);
  hole.write(float4((1 - person * (1 - in.kind.y)) * in.reach.w), at);
}

kernel void fillHole(texture2d<float, access::write> hole [[texture(0)]], constant float &much [[buffer(0)]],
                     uint2 at [[thread_position_in_grid]]) {
  hole.write(float4(much), at);
}
"""#
}
