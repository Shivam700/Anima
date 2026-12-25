import ARKit
import Metal
import RealityKit
import Vision

// Paints out what still shows of the person beside a character worn over them (a sleeve, hair, the arm
// that holds the phone), with the colours around it, spread inward. Drawn on the finished picture, so
// recordings have it too.
// - Where the person is: Apple's person cut-out (Vision), on its own queue. It is a moment old, and a waving
//   hand has moved on since: `findPerson` finds that hand again by its colours in the newest picture.
//   Now and then it also misses a piece for one look (a leg at the picture's edge): what was the person a moment
//   ago and still has the same colour stays the person for a moment.
// - Where the character is: the depth of what RealityKit drew. Whatever has a depth is never touched.
// - All of the person goes, also a hand far from the character. The cut-out doesn't tell people apart, so where
//   somebody else stands only what is near the character is painted out.
final class PersonEraser {
  // The same layout as in the shader.
  private struct Inputs {
    var toMaskX: SIMD4<Float> = .zero, toMaskY: SIMD4<Float> = .zero  // view 0-1 from the top left -> mask 0-1
    var depth: SIMD4<Float> = .zero  // projection's [2][2] and [3][2], how far things count (m), how strong
    var reach: SIMD4<Float> = .zero  // how far a hand gets while the mask is made, in the view (0-1); 1: `now` is there; how much of `held` goes this time
    // Other people: left, top, right and bottom in the view (0-1). All 0 for nobody.
    var others: (SIMD4<Float>, SIMD4<Float>, SIMD4<Float>, SIMD4<Float>) = (.zero, .zero, .zero, .zero)
  }
  private struct CameraInputs {
    var x: SIMD4<Float>, y: SIMD4<Float>  // view 0-1 from the top left -> the camera's own picture 0-1
    var kind: SIMD4<Float>  // 1: brightness and colour apart, as an iPhone's camera gives them
  }
  fileprivate struct Look {
    let mask: MTLTexture
    let toX: SIMD4<Float>, toY: SIMD4<Float>
    let before: MTLTexture?  // the camera's picture it was made from, as `now`
    let others: [CGRect]
    let at: TimeInterval
  }
  // How far round a spot its colour is looked for, as a part of the view's longer side.
  private static let reach: CGFloat = 0.08

  private let device: MTLDevice
  private var finder: PeopleFinder
  private var running = Running(), lookedAt: TimeInterval = 0
  private var looks = 0, totalMs = 0.0
  // Small copies of the camera's picture as the view shows it, in turn. Main thread only.
  private let commands: MTLCommandQueue
  private var cameraTextures: CVMetalTextureCache?
  private var shots: [MTLTexture] = [], nextShot = 0

  // Read by the render step.
  private let lock = NSLock()
  private var look: Look?
  private var now: MTLTexture?  // the newest of those copies
  private var strength: Float = 0
  private var library: MTLLibrary?
  private var copy: MTLComputePipelineState?, match: MTLComputePipelineState?, halve: MTLComputePipelineState?
  private var shrink: MTLComputePipelineState?, spread: MTLComputePipelineState?
  private var problem = ""

  // Render step only.
  private var finish: MTLRenderPipelineState?, finishFormat: MTLPixelFormat = .invalid
  private var who: MTLTexture?, held: [MTLTexture] = [], heldAt: TimeInterval = 0
  private var small: MTLTexture?, holes: MTLTexture?, filled: MTLTexture?, output: MTLTexture?
  private var levels: [MTLTexture] = []  // of `small`, each half the size of the one before

  // Nil before iOS 18: fur leaves no depth there, and would be painted out itself.
  init?() {
    guard #available(iOS 18.0, *), let device = MTLCreateSystemDefaultDevice(), let commands = device.makeCommandQueue() else { return nil }
    self.device = device
    finder = PeopleFinder(device)
    self.commands = commands
    CVMetalTextureCacheCreate(nil, nil, device, nil, &cameraTextures)
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let made = Result { () throws -> (MTLLibrary, [MTLComputePipelineState]) in
        let library = try device.makeLibrary(source: Self.source, options: nil)
        return (library, try ["copyCamera", "findPerson", "shrinkPicture", "halvePicture", "spreadColours"].map {
          guard let function = library.makeFunction(name: $0) else { throw CocoaError(.featureUnsupported) }
          return try device.makeComputePipelineState(function: function)
        })
      }
      guard let self else { return }
      self.lock.lock()
      switch made {
      case .success(let (library, steps)):
        self.library = library
        (self.copy, self.match, self.shrink, self.halve, self.spread) = (steps[0], steps[1], steps[2], steps[3], steps[4])
      case .failure(let error): self.problem = error.localizedDescription
      }
      self.lock.unlock()
    }
  }

  var state: String {
    lock.lock()
    defer { lock.unlock() }
    return problem.isEmpty ? "\(looks > 0 ? Int(totalMs / Double(looks)) : 0) ms, \(look?.others.count ?? 0) others\(running.givenUp > 0 ? ", \(running.givenUp) given up" : "")" : "failed: \(problem)"
  }

  // Comes on and goes off softly, with the character. Every rendered frame.
  func fade(on: Bool, _ seconds: TimeInterval) {
    lock.lock()
    strength = on ? min(1, strength + Float(seconds) * 5) : max(0, strength - Float(seconds) * 10)
    lock.unlock()
  }

  // Every camera frame; no new look while the last one is running.
  // person: where the head of whoever wears the character is in the view (0-1), when that is known.
  func update(frame: ARFrame, turn: CGImagePropertyOrientation, display: CGAffineTransform, view: CGSize, person: CGPoint?) {
    let picture = frame.capturedImage
    let shot = shoot(picture, display, view)
    // 30 looks a second: more only warms the phone, and then there are fewer.
    guard abs(frame.timestamp - lookedAt) > 0.03 else { return }
    let number: Int
    switch running.start() {
    case .wait: return
    case .go(let n): number = n
    case .afresh(let n):
      number = n
      finder = PeopleFinder(device)
    }
    lookedAt = frame.timestamp
    finder.queue.async { [weak self, finder] in
      let started = CACurrentMediaTime()
      let found = finder.find(picture, turn, display, shot, person)
      let took = (CACurrentMediaTime() - started) * 1000
      DispatchQueue.main.async {
        guard let self, self.running.ended(number) else { return }
        self.lock.lock()
        self.looks += 1
        self.totalMs += took
        if let found { self.look = found }
        self.lock.unlock()
      }
    }
  }

  // Main thread. A small copy, so that the camera's own pictures aren't held on to: it has few.
  private func shoot(_ picture: CVPixelBuffer, _ display: CGAffineTransform, _ view: CGSize) -> MTLTexture? {
    lock.lock()
    let copy = self.copy
    lock.unlock()
    guard let copy, let cameraTextures, view.width > 1, view.height > 1 else { return nil }
    let scale = 480 / max(view.width, view.height), w = Int(view.width * scale), h = Int(view.height * scale)
    if shots.first?.width != w || shots.first?.height != h {
      let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w, height: h, mipmapped: false)
      d.usage = [.shaderRead, .shaderWrite]
      d.storageMode = .private
      // Enough that the one a look was made from isn't written again while that look is in use.
      shots = (0..<20).compactMap { _ in device.makeTexture(descriptor: d) }
    }
    guard shots.count == 20 else { return nil }
    func plane(_ i: Int, _ format: MTLPixelFormat, _ w: Int, _ h: Int) -> CVMetalTexture? {
      var made: CVMetalTexture?
      CVMetalTextureCacheCreateTextureFromImage(nil, cameraTextures, picture, nil, format, w, h, i, &made)
      return made
    }
    let apart = CVPixelBufferGetPlaneCount(picture) >= 2
    let first = apart ? plane(0, .r8Unorm, CVPixelBufferGetWidthOfPlane(picture, 0), CVPixelBufferGetHeightOfPlane(picture, 0))
      : plane(0, .bgra8Unorm, CVPixelBufferGetWidth(picture), CVPixelBufferGetHeight(picture))
    let second = apart ? plane(1, .rg8Unorm, CVPixelBufferGetWidthOfPlane(picture, 1), CVPixelBufferGetHeightOfPlane(picture, 1)) : first
    guard let first, let second, let a = CVMetalTextureGetTexture(first), let b = CVMetalTextureGetTexture(second),
          let buffer = commands.makeCommandBuffer(), let encoder = buffer.makeComputeCommandEncoder() else { return nil }
    nextShot = (nextShot + 1) % shots.count
    let shot = shots[nextShot], back = display.inverted()
    var inputs = CameraInputs(x: [Float(back.a), Float(back.c), Float(back.tx), 0], y: [Float(back.b), Float(back.d), Float(back.ty), 0],
                              kind: [apart ? 1 : 0, 0, 0, 0])
    encoder.setComputePipelineState(copy)
    encoder.setTexture(a, index: 0)
    encoder.setTexture(b, index: 1)
    encoder.setTexture(shot, index: 2)
    encoder.setBytes(&inputs, length: MemoryLayout<CameraInputs>.stride, index: 0)
    encoder.dispatchThreads(MTLSize(width: w, height: h, depth: 1), threadsPerThreadgroup: MTLSize(width: 8, height: 8, depth: 1))
    encoder.endEncoding()
    buffer.addCompletedHandler { [weak self] _ in
      _ = (first, second)  // the camera's picture, until it has been read
      guard let self else { return }
      self.lock.lock()
      self.now = shot
      self.lock.unlock()
    }
    buffer.commit()
    return shot
  }

  // MARK: - Drawing

  // From the post-process step. The picture with the person painted out, or nil when there is nothing to do.
  func render(_ frame: ARView.PostProcessContext) -> MTLTexture? {
    lock.lock()
    let look = self.look, strength = self.strength, library = self.library, now = self.now
    let match = self.match, halve = self.halve, shrink = self.shrink, spread = self.spread
    lock.unlock()
    guard let look, strength > 0.01, CACurrentMediaTime() - look.at < 0.5, let library, let match, let halve, let shrink, let spread else { return nil }
    let source = frame.sourceColorTexture, depth = frame.sourceDepthTexture
    guard depth.textureType == .type2D, source.textureType == .type2D, make(source, library),
      let who, let small, let holes, let filled, let output, let finish else { return nil }

    // Gone after 0.2 s, and at once when nothing was drawn for a while.
    let time = CACurrentMediaTime(), fades = Float(min(1, (time - heldAt) * 5))
    heldAt = time
    held.swapAt(0, 1)

    var inputs = Inputs()
    inputs.toMaskX = look.toX
    inputs.toMaskY = look.toY
    inputs.depth = [frame.projection.columns.2.z, frame.projection.columns.3.z, 8, strength]
    let wide = Float(source.width), tall = Float(source.height), far = Float(Self.reach) * max(wide, tall)
    inputs.reach = [far / wide, far / tall, look.before != nil && now != nil ? 1 : 0, fades]
    let others = look.others.map { SIMD4(Float($0.minX), Float($0.minY), Float($0.maxX), Float($0.maxY)) } + Array(repeating: .zero, count: 4)
    inputs.others = (others[0], others[1], others[2], others[3])
    let length = MemoryLayout<Inputs>.stride
    let size = MTLSize(width: small.width, height: small.height, depth: 1), group = MTLSize(width: 8, height: 8, depth: 1)

    guard let first = frame.commandBuffer.makeComputeCommandEncoder() else { return nil }
    first.setComputePipelineState(match)
    first.setTexture(look.mask, index: 0)
    first.setTexture(now ?? look.mask, index: 1)
    first.setTexture(look.before ?? look.mask, index: 2)
    first.setTexture(who, index: 3)
    first.setTexture(held[0], index: 4)
    first.setTexture(held[1], index: 5)
    first.setBytes(&inputs, length: length, index: 0)
    first.dispatchThreads(size, threadsPerThreadgroup: group)
    first.setComputePipelineState(shrink)
    first.setTexture(source, index: 0)
    first.setTexture(depth, index: 1)
    first.setTexture(who, index: 2)
    first.setTexture(small, index: 3)
    first.setTexture(holes, index: 4)
    first.setBytes(&inputs, length: length, index: 0)
    first.dispatchThreads(size, threadsPerThreadgroup: group)
    first.setComputePipelineState(halve)
    for (from, to) in zip(levels, levels.dropFirst()) {
      first.setTexture(from, index: 0)
      first.setTexture(to, index: 1)
      first.dispatchThreads(MTLSize(width: to.width, height: to.height, depth: 1), threadsPerThreadgroup: group)
    }
    first.endEncoding()
    guard let blit = frame.commandBuffer.makeBlitCommandEncoder() else { return nil }
    blit.generateMipmaps(for: holes)
    blit.endEncoding()
    guard let second = frame.commandBuffer.makeComputeCommandEncoder() else { return nil }
    second.setComputePipelineState(spread)
    second.setTexture(small, index: 0)
    second.setTexture(filled, index: 1)
    second.dispatchThreads(size, threadsPerThreadgroup: group)
    second.endEncoding()

    let pass = MTLRenderPassDescriptor()
    pass.colorAttachments[0].texture = output
    pass.colorAttachments[0].loadAction = .dontCare
    pass.colorAttachments[0].storeAction = .store
    guard let last = frame.commandBuffer.makeRenderCommandEncoder(descriptor: pass) else { return nil }
    last.setRenderPipelineState(finish)
    last.setFragmentTexture(source, index: 0)
    last.setFragmentTexture(depth, index: 1)
    last.setFragmentTexture(holes, index: 2)
    last.setFragmentTexture(filled, index: 3)
    last.setFragmentBytes(&inputs, length: length, index: 0)
    last.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    last.endEncoding()
    return output
  }

  // The pictures it works on, a quarter of the size of what is on screen.
  private func make(_ source: MTLTexture, _ library: MTLLibrary) -> Bool {
    if finish == nil || finishFormat != source.pixelFormat {
      let d = MTLRenderPipelineDescriptor()
      d.vertexFunction = library.makeFunction(name: "wholePicture")
      d.fragmentFunction = library.makeFunction(name: "paintOut")
      d.colorAttachments[0].pixelFormat = source.pixelFormat
      finish = try? device.makeRenderPipelineState(descriptor: d)
      finishFormat = source.pixelFormat
    }
    guard finish != nil else { return false }
    if output?.width != source.width || output?.height != source.height || output?.pixelFormat != source.pixelFormat {
      let w = max(16, source.width / 4), h = max(16, source.height / 4)
      func texture(_ format: MTLPixelFormat, _ w: Int, _ h: Int, levels: Bool, _ usage: MTLTextureUsage) -> MTLTexture? {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: w, height: h, mipmapped: levels)
        d.usage = usage
        d.storageMode = .private
        return device.makeTexture(descriptor: d)
      }
      who = texture(.r16Float, w, h, levels: false, [.shaderRead, .shaderWrite])
      held = (0..<2).compactMap { _ in texture(.rgba16Float, w, h, levels: false, [.shaderRead, .shaderWrite]) }
      heldAt = 0
      small = texture(.rgba16Float, w, h, levels: true, [.shaderRead, .shaderWrite])
      levels = (0..<(small?.mipmapLevelCount ?? 0)).compactMap { small?.makeTextureView(pixelFormat: .rgba16Float, textureType: .type2D, levels: $0..<($0 + 1), slices: 0..<1) }
      holes = texture(.rg16Float, w, h, levels: true, [.shaderRead, .shaderWrite])
      filled = texture(.rgba16Float, w, h, levels: false, [.shaderRead, .shaderWrite])
      output = texture(source.pixelFormat, source.width, source.height, levels: false, [.shaderRead, .renderTarget])
    }
    return output != nil && levels.count > 1 && who != nil && held.count == 2 && small != nil && holes != nil && filled != nil
  }

  static let source = #"""
#include <metal_stdlib>
using namespace metal;

struct Inputs { float4 toMaskX; float4 toMaskY; float4 depth; float4 reach; float4 others[4]; };
struct CameraInputs { float4 x; float4 y; float4 kind; };

constexpr sampler soft(filter::linear, mip_filter::linear, address::clamp_to_edge);

// Whether RealityKit drew something there, rather than the camera's picture. Its depth is 0 for nothing.
static bool drawn(float d, constant Inputs &in) {
  return d > 0 && in.depth.y / max(d + in.depth.x, 1e-9) < in.depth.z;
}

// The camera's picture as the view shows it, small: brightness and the two colours.
kernel void copyCamera(texture2d<float> picture [[texture(0)]], texture2d<float> colour [[texture(1)]],
                       texture2d<float, access::write> shot [[texture(2)]], constant CameraInputs &in [[buffer(0)]],
                       uint2 at [[thread_position_in_grid]]) {
  float2 size = float2(shot.get_width(), shot.get_height()), sum = 0;
  float light = 0;
  // Four spots, against the camera's grain.
  for (int i = 0; i < 4; i++) {
    float3 p = float3((float2(at) + float2(i & 1 ? 0.75 : 0.25, i & 2 ? 0.75 : 0.25)) / size, 1);
    float2 q = float2(dot(in.x.xyz, p), dot(in.y.xyz, p));
    if (in.kind.x > 0.5) {
      light += picture.sample(soft, q).r;
      sum += colour.sample(soft, q).rg;
    } else {
      float3 c = picture.sample(soft, q).rgb;
      float y = dot(c, float3(0.299, 0.587, 0.114));
      light += y;
      sum += float2((c.b - y) * 0.564, (c.r - y) * 0.713) + 0.5;
    }
  }
  shot.write(float4(light / 4, sum / 4, 1), at);
}

static float maskAt(texture2d<float> mask, float2 v, constant Inputs &in) {
  return mask.sample(soft, float2(dot(in.toMaskX.xyz, float3(v, 1)), dot(in.toMaskY.xyz, float3(v, 1))), level(0)).r;
}

// Quarter size: how surely the person is there now. Near their edge each spot of the newest picture (`now`) looks
// for its own colour round about in the picture the mask was made from (`before`), and goes with what the mask
// said there. Where the mask has the person already they stay: a smudge is better than skin.
kernel void findPerson(texture2d<float> mask [[texture(0)]], texture2d<float> now [[texture(1)]],
                       texture2d<float> before [[texture(2)]], texture2d<float, access::write> who [[texture(3)]],
                       texture2d<float> held [[texture(4)]], texture2d<float, access::write> hold [[texture(5)]],
                       constant Inputs &in [[buffer(0)]], uint2 at [[thread_position_in_grid]]) {
  float2 v = (float2(at) + 0.5) / float2(who.get_width(), who.get_height());
  float person = maskAt(mask, v, in);
  // Spots on a spiral, evenly spread: every fourth one tells whether any of the person is near.
  constexpr int spots = 48;
  float high = person;
  for (int i = 3; i < spots; i += 4) {
    float r = (float(i) + 0.5) / float(spots), a = float(i) * 2.39996;
    high = max(high, maskAt(mask, v + float2(cos(a), sin(a)) * r * in.reach.xy, in));
  }
  // Brightness counts for less than colour: skin in shadow is still skin.
  float3 weigh = float3(0.7, 3, 3), here = now.sample(soft, v, level(0)).rgb;
  if (in.reach.z > 0.5 && person < 0.5 && high > 0.1) {
    float3 off = (before.sample(soft, v, level(0)).rgb - here) * weigh;
    // A colour that is nowhere near: what the mask says, by the little that is added here.
    float w = exp(-dot(off, off) / 0.008) + 0.001, sum = w * person, all = w;
    for (int i = 0; i < spots; i++) {
      float r = (float(i) + 0.5) / float(spots), a = float(i) * 2.39996;
      float2 p = v + float2(cos(a), sin(a)) * r * in.reach.xy;
      off = (before.sample(soft, p, level(0)).rgb - here) * weigh;
      w = exp(-r * r * 2 - dot(off, off) / 0.008);
      sum += w * maskAt(mask, p, in);
      all += w;
    }
    // Less than half is enough: fingers blurred by a wave are half background themselves.
    person = max(person, smoothstep(0.15, 0.45, sum / all));
  }
  if (in.reach.z > 0.5 && in.reach.w < 1) {
    float4 was = held.read(at);
    float3 off = (was.yzw - here) * weigh;
    person = max(person, was.x * exp(-dot(off, off) / 0.004) - in.reach.w);
  }
  hold.write(float4(person, here), at);
  who.write(float4(person), at);
}

// Quarter size. small: the surroundings' colours, and how much of that spot is surroundings.
// holes: the person (a little larger than they are), and the character.
kernel void shrinkPicture(texture2d<float> picture [[texture(0)]], depth2d<float> depth [[texture(1)]],
                          texture2d<float> who [[texture(2)]], texture2d<float, access::write> small [[texture(3)]],
                          texture2d<float, access::write> holes [[texture(4)]], constant Inputs &in [[buffer(0)]],
                          uint2 at [[thread_position_in_grid]]) {
  float2 size = float2(small.get_width(), small.get_height()), uv = (float2(at) + 0.5) / size;
  uint2 full = uint2(depth.get_width(), depth.get_height()), corner = uint2(uv * float2(full));
  bool body = false;
  for (int i = 0; i < 4; i++) {
    uint2 p = min(corner + uint2(i & 1, i >> 1) * 2, full - 1);
    body = body || drawn(depth.read(p), in);
  }
  // The cut-out is a little tight: the most there is within a small ring.
  float person = 0, reach = size.x * 0.022;
  for (int ring = 0; ring < 3; ring++) {
    int steps = ring == 0 ? 1 : 8;
    for (int i = 0; i < steps; i++) {
      float a = 6.2831853 * (float(i) + 0.5 * float(ring)) / float(steps);
      person = max(person, who.sample(soft, uv + float2(cos(a), sin(a)) * reach * 0.5 * float(ring) / size, level(0)).r);
    }
  }
  float around = body ? 0.0 : 1.0 - smoothstep(0.08, 0.3, person);
  float3 colour = picture.sample(soft, uv, level(0)).rgb;
  small.write(float4(colour * around, around), at);
  holes.write(float4(person, body ? 1.0 : 0.0, 0, 0), at);
}

// One level of `small` from the one before. Not left to Metal's own mipmaps: a gap shut in by the character has
// only the coarsest levels to go by, and with those it was filled with black or not at all.
kernel void halvePicture(texture2d<float> from [[texture(0)]], texture2d<float, access::write> to [[texture(1)]],
                         uint2 at [[thread_position_in_grid]]) {
  float2 size = float2(to.get_width(), to.get_height());
  float4 sum = 0;
  for (int i = 0; i < 4; i++) sum += from.sample(soft, (float2(at) + float2(i & 1 ? 0.75 : 0.25, i & 2 ? 0.75 : 0.25)) / size, level(0));
  to.write(sum / 4, at);
}

// The surroundings spread into the hole: from wide averages to finer ones, as far as those reach.
kernel void spreadColours(texture2d<float> small [[texture(0)]], texture2d<float, access::write> filled [[texture(1)]],
                          uint2 at [[thread_position_in_grid]]) {
  float2 size = float2(small.get_width(), small.get_height()), uv = (float2(at) + 0.5) / size;
  int top = int(small.get_num_mip_levels()) - 1;
  float4 all = small.sample(soft, uv, level(float(top)));
  float3 colour = all.rgb / max(all.a, 1e-4);
  float seen = all.a;  // up close the person fills nearly all of it: any background nearby will do
  for (int l = min(top - 1, 8); l >= 0; l--) {
    // Four looks between the spots of that size, or their squares show.
    float2 step = 0.5 * exp2(float(l)) / size;
    float4 c = 0;
    for (int i = 0; i < 4; i++) c += small.sample(soft, uv + step * float2(i & 1 ? 1 : -1, i & 2 ? 1 : -1), level(float(l)));
    c /= 4;
    seen = max(seen, c.a);
    colour = mix(colour, c.rgb / max(c.a, 1e-4), smoothstep(0.02, 0.35, c.a));
  }
  filled.write(float4(colour, smoothstep(0.002, 0.02, seen)), at);
}

struct Corner { float4 position [[position]]; float2 uv; };

vertex Corner wholePicture(uint i [[vertex_id]]) {
  float2 p = float2(i == 1 ? 3.0 : -1.0, i == 2 ? 3.0 : -1.0);
  Corner out;
  out.position = float4(p, 0, 1);
  out.uv = float2(p.x + 1, 1 - p.y) / 2;
  return out;
}

fragment float4 paintOut(Corner in [[stage_in]], texture2d<float> picture [[texture(0)]], depth2d<float> depth [[texture(1)]],
                         texture2d<float> holes [[texture(2)]], texture2d<float> filled [[texture(3)]],
                         constant Inputs &inputs [[buffer(0)]]) {
  uint2 at = uint2(in.position.xy);
  float4 colour = picture.read(at);
  float2 scale = float2(depth.get_width(), depth.get_height()) / float2(picture.get_width(), picture.get_height());
  if (drawn(depth.read(uint2(float2(at) * scale)), inputs)) return colour;
  float person = holes.sample(soft, in.uv, level(1)).r;
  if (person < 0.1) return colour;
  // Where somebody else is, only near the character.
  float other = 0;
  for (int i = 0; i < 4; i++) {
    float4 box = inputs.others[i];
    float2 inside = smoothstep(float2(-0.02), float2(0), in.uv - box.xy) * smoothstep(float2(-0.02), float2(0), box.zw - in.uv);
    if (box.z > box.x) other = max(other, inside.x * inside.y);
  }
  float near = mix(1.0, smoothstep(0.0, 0.05, holes.sample(soft, in.uv, level(5)).g), other);
  float4 fill = filled.sample(soft, in.uv, level(0));
  return float4(mix(colour.rgb, fill.rgb, smoothstep(0.1, 0.5, person) * near * fill.a * inputs.depth.w), colour.a);
}
"""#
}

// The looking itself, all of it on its own queue.
private final class PeopleFinder {
  let queue = DispatchQueue(label: "anima.person-eraser", qos: .userInitiated)
  private let person = VNGeneratePersonSegmentationRequest()
  private var masks: [MTLTexture] = []
  private var next = 0
  // Whole people, and those of whom only the upper half is in the picture.
  private let people = [false, true].map { half in
    let request = VNDetectHumanRectanglesRequest()
    request.upperBodyOnly = half
    return request
  }
  private var others: [CGRect] = [], untilPeople = 0
  private let device: MTLDevice

  init(_ device: MTLDevice) {
    self.device = device
    person.qualityLevel = .balanced
    person.outputPixelFormat = kCVPixelFormatType_OneComponent8
  }

  // Who else is in the picture. A few times a second is enough.
  private func findOthers(_ toView: (CGFloat, CGFloat) -> CGPoint, _ head: CGPoint?) {
    let found = people.flatMap { $0.results ?? [] }.filter { $0.confidence > 0.5 }.map { person -> CGRect in
      let box = person.boundingBox
      let a = toView(box.minX, 1 - box.minY), b = toView(box.maxX, 1 - box.maxY)
      return CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y))
    }
    // The one with the character's head on is the person; without a head, the largest.
    func away(_ r: CGRect) -> CGFloat {
      guard let head else { return -r.width * r.height }
      return hypot(max(r.minX - head.x, 0, head.x - r.maxX), max(r.minY - head.y, 0, head.y - r.maxY)) + 0.1 * hypot(r.midX - head.x, r.midY - head.y)
    }
    guard let mine = found.min(by: { away($0) < away($1) }) else {
      others = []
      return
    }
    // The same person found twice, or only an arm of theirs.
    func isPart(_ box: CGRect, of whole: CGRect) -> Bool {
      let both = box.intersection(whole)
      return !both.isNull && both.width * both.height > 0.6 * box.width * box.height
    }
    others = []
    for box in found.sorted(by: { $0.width * $0.height > $1.width * $1.height }) where !isPart(box, of: mine) {
      guard others.count < 4, !others.contains(where: { isPart(box, of: $0) }) else { continue }
      // Boxes are drawn tight, and an arm held out reaches past them.
      others.append(box.insetBy(dx: -0.3 * box.width, dy: -0.1 * box.height))
    }
  }

  func find(_ picture: CVPixelBuffer, _ turn: CGImagePropertyOrientation, _ display: CGAffineTransform, _ shot: MTLTexture?, _ head: CGPoint?) -> PersonEraser.Look? {
    untilPeople -= 1
    let countPeople = untilPeople <= 0
    if countPeople { untilPeople = 8 }
    try? VNImageRequestHandler(cvPixelBuffer: picture, orientation: turn).perform([person] + (countPeople ? people : []))
    guard let mask = person.results?.first?.pixelBuffer else { return nil }
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
    guard let bytes = CVPixelBufferGetBaseAddress(mask) else { return nil }
    let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask)
    if masks.first?.width != w || masks.first?.height != h {
      let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: w, height: h, mipmapped: false)
      d.usage = .shaderRead
      // In turn, so that none is written while it is being read.
      masks = (0..<4).compactMap { _ in device.makeTexture(descriptor: d) }
    }
    guard masks.count == 4 else { return nil }
    next = (next + 1) % 4
    masks[next].replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: bytes, bytesPerRow: CVPixelBufferGetBytesPerRow(mask))

    // Upright picture (0-1, from the top left) -> the camera's own -> view, and back.
    func toView(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      let q = Picture.unturn(CGPoint(x: x, y: 1 - y), turn)
      return CGPoint(x: q.x, y: 1 - q.y).applying(display)
    }
    if countPeople { findOthers(toView, head) }
    let o = toView(0, 0), x = toView(1, 0), y = toView(0, 1)
    let back = CGAffineTransform(a: x.x - o.x, b: x.y - o.y, c: y.x - o.x, d: y.y - o.y, tx: o.x, ty: o.y).inverted()
    return PersonEraser.Look(mask: masks[next],
                toX: SIMD4(Float(back.a), Float(back.c), Float(back.tx), 0), toY: SIMD4(Float(back.b), Float(back.d), Float(back.ty), 0),
                before: shot, others: others, at: CACurrentMediaTime())
  }
}
