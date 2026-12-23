import ARKit
import Metal
import RealityKit
import Vision

// Paints out what still shows of the person beside a character worn over them (a sleeve, hair, the arm
// that holds the phone), with the colours around it, spread inward. Drawn on the finished picture, so
// recordings have it too.
// - Where the person is: Apple's person cut-out (Vision), on its own queue.
// - Where the character is: the depth of what RealityKit drew. Whatever has a depth is never touched, and
//   only what is near the character is painted out, so a friend beside them stays.
final class PersonEraser {
  // The same layout as in the shader.
  private struct Inputs {
    var toMaskX: SIMD4<Float> = .zero, toMaskY: SIMD4<Float> = .zero  // view 0-1 from the top left -> mask 0-1
    var depth: SIMD4<Float> = .zero  // projection's [2][2] and [3][2], how far things count (m), how strong
  }
  private struct Look {
    let mask: MTLTexture
    let toX: SIMD4<Float>, toY: SIMD4<Float>
    let at: TimeInterval
  }

  private let device: MTLDevice
  private let queue = DispatchQueue(label: "anima.person-eraser", qos: .userInitiated)
  private let person = VNGeneratePersonSegmentationRequest()
  private var masks: [MTLTexture] = []  // queue only
  private var next = 0  // queue only
  private var busy = false
  private var looks = 0, totalMs = 0.0

  // Read by the render step.
  private let lock = NSLock()
  private var look: Look?
  private var strength: Float = 0
  private var library: MTLLibrary?
  private var shrink: MTLComputePipelineState?, spread: MTLComputePipelineState?
  private var problem = ""

  // Render step only.
  private var finish: MTLRenderPipelineState?, finishFormat: MTLPixelFormat = .invalid
  private var small: MTLTexture?, holes: MTLTexture?, filled: MTLTexture?, output: MTLTexture?

  // Nil before iOS 18: fur leaves no depth there, and would be painted out itself.
  init?() {
    guard #available(iOS 18.0, *), let device = MTLCreateSystemDefaultDevice() else { return nil }
    self.device = device
    person.qualityLevel = .balanced
    person.outputPixelFormat = kCVPixelFormatType_OneComponent8
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let made = Result { () throws -> (MTLLibrary, MTLComputePipelineState, MTLComputePipelineState) in
        let library = try device.makeLibrary(source: Self.source, options: nil)
        guard let a = library.makeFunction(name: "shrinkPicture"), let b = library.makeFunction(name: "spreadColours") else { throw CocoaError(.featureUnsupported) }
        return (library, try device.makeComputePipelineState(function: a), try device.makeComputePipelineState(function: b))
      }
      guard let self else { return }
      self.lock.lock()
      switch made {
      case .success(let (library, a, b)): (self.library, self.shrink, self.spread) = (library, a, b)
      case .failure(let error): self.problem = error.localizedDescription
      }
      self.lock.unlock()
    }
  }

  var state: String {
    lock.lock()
    defer { lock.unlock() }
    return problem.isEmpty ? "\(looks > 0 ? Int(totalMs / Double(looks)) : 0) ms" : "failed: \(problem)"
  }

  // Comes on and goes off softly, with the character. Every rendered frame.
  func fade(on: Bool, _ seconds: TimeInterval) {
    lock.lock()
    strength = on ? min(1, strength + Float(seconds) * 5) : max(0, strength - Float(seconds) * 10)
    lock.unlock()
  }

  // Every camera frame; skipped while the last look is running.
  func update(frame: ARFrame, turn: CGImagePropertyOrientation, display: CGAffineTransform) {
    guard !busy else { return }
    busy = true
    let picture = frame.capturedImage
    queue.async { [weak self] in
      guard let self else { return }
      let started = CACurrentMediaTime()
      let found = self.find(picture, turn, display)
      let took = (CACurrentMediaTime() - started) * 1000
      DispatchQueue.main.async {
        self.busy = false
        self.lock.lock()
        self.looks += 1
        self.totalMs += took
        if let found { self.look = found }
        self.lock.unlock()
      }
    }
  }

  private func find(_ picture: CVPixelBuffer, _ turn: CGImagePropertyOrientation, _ display: CGAffineTransform) -> Look? {
    try? VNImageRequestHandler(cvPixelBuffer: picture, orientation: turn).perform([person])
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
      let q = FaceHandFx.unturn(CGPoint(x: x, y: 1 - y), turn)
      return CGPoint(x: q.x, y: 1 - q.y).applying(display)
    }
    let o = toView(0, 0), x = toView(1, 0), y = toView(0, 1)
    let back = CGAffineTransform(a: x.x - o.x, b: x.y - o.y, c: y.x - o.x, d: y.y - o.y, tx: o.x, ty: o.y).inverted()
    return Look(mask: masks[next],
                toX: SIMD4(Float(back.a), Float(back.c), Float(back.tx), 0), toY: SIMD4(Float(back.b), Float(back.d), Float(back.ty), 0),
                at: CACurrentMediaTime())
  }

  // MARK: - Drawing

  // From the post-process step. The picture with the person painted out, or nil when there is nothing to do.
  func render(_ frame: ARView.PostProcessContext, over dressed: MTLTexture?) -> MTLTexture? {
    lock.lock()
    let look = self.look, strength = self.strength, library = self.library, shrink = self.shrink, spread = self.spread
    lock.unlock()
    guard let look, strength > 0.01, CACurrentMediaTime() - look.at < 0.5, let library, let shrink, let spread else { return nil }
    let source = dressed ?? frame.sourceColorTexture, depth = frame.sourceDepthTexture
    guard depth.textureType == .type2D, source.textureType == .type2D, make(source, library),
      let small, let holes, let filled, let output, let finish else { return nil }

    var inputs = Inputs()
    inputs.toMaskX = look.toX
    inputs.toMaskY = look.toY
    inputs.depth = [frame.projection.columns.2.z, frame.projection.columns.3.z, 8, strength]
    let length = MemoryLayout<Inputs>.stride
    let size = MTLSize(width: small.width, height: small.height, depth: 1), group = MTLSize(width: 8, height: 8, depth: 1)

    guard let first = frame.commandBuffer.makeComputeCommandEncoder() else { return nil }
    first.setComputePipelineState(shrink)
    first.setTexture(source, index: 0)
    first.setTexture(depth, index: 1)
    first.setTexture(look.mask, index: 2)
    first.setTexture(small, index: 3)
    first.setTexture(holes, index: 4)
    first.setBytes(&inputs, length: length, index: 0)
    first.dispatchThreads(size, threadsPerThreadgroup: group)
    first.endEncoding()
    guard let blit = frame.commandBuffer.makeBlitCommandEncoder() else { return nil }
    blit.generateMipmaps(for: small)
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
      small = texture(.rgba16Float, w, h, levels: true, [.shaderRead, .shaderWrite])
      holes = texture(.rg16Float, w, h, levels: true, [.shaderRead, .shaderWrite])
      filled = texture(.rgba16Float, w, h, levels: false, [.shaderRead, .shaderWrite])
      output = texture(source.pixelFormat, source.width, source.height, levels: false, [.shaderRead, .renderTarget])
    }
    return output != nil && small != nil && holes != nil && filled != nil
  }

  static let source = #"""
#include <metal_stdlib>
using namespace metal;

struct Inputs { float4 toMaskX; float4 toMaskY; float4 depth; };

constexpr sampler soft(filter::linear, mip_filter::linear, address::clamp_to_edge);

// Whether RealityKit drew something there, rather than the camera's picture. Its depth is 0 for nothing.
static bool drawn(float d, constant Inputs &in) {
  return d > 0 && in.depth.y / max(d + in.depth.x, 1e-9) < in.depth.z;
}

// Quarter size. small: the surroundings' colours, and how much of that spot is surroundings.
// holes: the person (a little larger than they are), and the character.
kernel void shrinkPicture(texture2d<float> picture [[texture(0)]], depth2d<float> depth [[texture(1)]],
                          texture2d<float> mask [[texture(2)]], texture2d<float, access::write> small [[texture(3)]],
                          texture2d<float, access::write> holes [[texture(4)]], constant Inputs &in [[buffer(0)]],
                          uint2 at [[thread_position_in_grid]]) {
  float2 size = float2(small.get_width(), small.get_height()), uv = (float2(at) + 0.5) / size;
  uint2 full = uint2(depth.get_width(), depth.get_height()), corner = uint2(uv * float2(full));
  bool body = false;
  for (int i = 0; i < 4; i++) {
    uint2 p = min(corner + uint2(i & 1, i >> 1) * 2, full - 1);
    body = body || drawn(depth.read(p), in);
  }
  // The cut-out is a moment old and a little tight: the most there is within a small ring.
  float person = 0, reach = size.x * 0.022;
  for (int ring = 0; ring < 3; ring++) {
    int steps = ring == 0 ? 1 : 8;
    for (int i = 0; i < steps; i++) {
      float a = 6.2831853 * (float(i) + 0.5 * float(ring)) / float(steps);
      float3 p = float3(uv + float2(cos(a), sin(a)) * reach * 0.5 * float(ring) / size, 1);
      person = max(person, mask.sample(soft, float2(dot(in.toMaskX.xyz, p), dot(in.toMaskY.xyz, p)), level(0)).r);
    }
  }
  float around = body ? 0.0 : 1.0 - smoothstep(0.08, 0.3, person);
  float3 colour = picture.sample(soft, uv, level(0)).rgb;
  small.write(float4(colour * around, around), at);
  holes.write(float4(person, body ? 1.0 : 0.0, 0, 0), at);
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
  // Only near the character.
  float near = smoothstep(0.0, 0.05, holes.sample(soft, in.uv, level(5)).g);
  float4 fill = filled.sample(soft, in.uv, level(0));
  return float4(mix(colour.rgb, fill.rgb, smoothstep(0.1, 0.5, person) * near * fill.a * inputs.depth.w), colour.a);
}
"""#
}
