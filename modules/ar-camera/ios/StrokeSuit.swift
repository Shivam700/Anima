import ARKit
import CoreGraphics
import ImageIO
import Metal
import RealityKit
import simd

// "strokes": the painted body. Thousands of brushstrokes in the painting's own colours cover the
// person's clothes from the neck down and lick upward like flames. Their real face, hair, glasses,
// hands and shoes stay.
// - Where the body is comes from a BodyTracker; where the clothes are, from PersonOutline. While
//   the body is lost (very close, face out of the picture), the clothes alone keep the paint on.
// - The strokes are one mesh the graphics chip rewrites every frame (StrokeShader), so any painting
//   works with no 3D model to make for it.
// The strokes are ordinary RealityKit objects with depth: a fireball or prop held in front of the
// chest is drawn in front of them, and recordings have them.
protocol StrokeWearing: AnyObject {
  var report: String { get }
  @MainActor func wear(_ body: TrackedBody)
  @MainActor func update(frame: ARFrame)
  @MainActor func tick(_ seconds: TimeInterval)
  @MainActor func remove()
}

@available(iOS 18.0, *)
@MainActor
final class StrokeSuit: StrokeWearing {
  // The painting made ready: the picture (four copies, dark to light), and the points of it that have paint.
  private struct Paint: @unchecked Sendable {
    let picture: CGImage
    let spots: [SIMD2<Float>]
    let box: SIMD4<Float>  // around the spots: left, top, right, bottom
  }
  private struct Steps: @unchecked Sendable {
    let seed: MTLComputePipelineState
    let fit: MTLComputePipelineState
    let paint: MTLComputePipelineState
  }

  private weak var arView: ARView?
  private let device: MTLDevice
  private let commands: MTLCommandQueue
  private let outline: PersonOutline
  private let root = AnchorEntity(world: .zero)
  // Hides the strokes behind the real head.
  private let head = ModelEntity(mesh: .generateSphere(radius: 1), materials: [OcclusionMaterial()])

  private var steps: Steps?
  private var mesh: LowLevelMesh?
  private var strokes: MTLBuffer?, tips: MTLBuffer?, state: MTLBuffer?, parts: MTLBuffer?

  private var body: TrackedBody?
  private var clock: Float = 0
  private var status = "loading"
  private var frames = 0, bodies = 0

  nonisolated var report: String { MainActor.assumeIsolated { "strokes \(status), body in \(bodies)/\(frames) frames, \(outline.looks) outlines, \(outline.averageMs) ms each, \(outline.source)" } }

  // art: file:// or data: URI of the painting; empty = the fire artwork.
  init?(arView: ARView, art: String) {
    guard let device = MTLCreateSystemDefaultDevice(), let commands = device.makeCommandQueue() else { return nil }
    self.arView = arView
    self.device = device
    self.commands = commands
    outline = PersonOutline(device: device)
    head.isEnabled = false
    root.addChild(head)
    arView.scene.addAnchor(root)
    // Reading the picture and compiling the steps take a moment: off the main thread.
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let paint = Self.readPaint(art)
      let made = Result { try Self.compile(device) }
      DispatchQueue.main.async { self?.start(paint, made) }
    }
  }

  func remove() { root.removeFromParent() }

  func wear(_ body: TrackedBody) { self.body = body }

  func update(frame: ARFrame) {
    guard let arView, mesh != nil else { return }
    let eye = arView.cameraTransform.translation
    guard let rows = Self.toPicture(arView, eye: eye) else { return }
    outline.update(frame: frame, view: arView, camera: .init(eye: eye, rows: rows, time: frame.timestamp))
  }

  // MARK: - Getting ready

  nonisolated private static func compile(_ device: MTLDevice) throws -> Steps {
    let library = try device.makeLibrary(source: StrokeShader.source, options: nil)
    func step(_ name: String) throws -> MTLComputePipelineState {
      guard let function = library.makeFunction(name: name) else { throw CocoaError(.featureUnsupported) }
      return try device.makeComputePipelineState(function: function)
    }
    return Steps(seed: try step("seed"), fit: try step("fit"), paint: try step("paint"))
  }

  private func start(_ paint: Paint?, _ made: Result<Steps, Error>) {
    guard let paint else { status = "failed: the painting could not be read"; return }
    switch made {
    case .failure(let error): status = "failed: \(error.localizedDescription)"
    case .success(let steps):
      do { try build(paint, steps); status = "ready" } catch { status = "failed: \(error.localizedDescription)" }
    }
  }

  private func build(_ paint: Paint, _ steps: Steps) throws {
    let n = StrokeShader.strokes, levels = StrokeShader.levels
    func buffer(_ float4s: Int) throws -> MTLBuffer {
      let length = float4s * MemoryLayout<SIMD4<Float>>.stride
      guard let made = device.makeBuffer(length: length, options: .storageModeShared) else { throw CocoaError(.featureUnsupported) }
      memset(made.contents(), 0, length)
      return made
    }
    let strokes = try buffer(n * StrokeShader.strokeFloat4s), tips = try buffer(n * StrokeShader.tipFloat4s)
    let state = try buffer(StrokeShader.stateFloat4s), parts = try buffer(StrokeShader.partFloat4s)

    // Place the strokes and give each its paint.
    guard let spots = device.makeBuffer(bytes: paint.spots, length: paint.spots.count * MemoryLayout<SIMD2<Float>>.stride, options: .storageModeShared),
      let work = commands.makeCommandBuffer(), let encoder = work.makeComputeCommandEncoder()
    else { throw CocoaError(.featureUnsupported) }
    var count = Int32(paint.spots.count)
    encoder.setComputePipelineState(steps.seed)
    encoder.setBuffer(strokes, offset: 0, index: 0)
    encoder.setBuffer(tips, offset: 0, index: 1)
    encoder.setBuffer(spots, offset: 0, index: 2)
    encoder.setBytes(&count, length: MemoryLayout<Int32>.size, index: 3)
    var box = paint.box
    encoder.setBytes(&box, length: MemoryLayout<SIMD4<Float>>.size, index: 4)
    Self.run(steps.seed, encoder, n)
    encoder.endEncoding()
    work.commit()

    var layout = LowLevelMesh.Descriptor()
    layout.vertexCapacity = n * levels * 2
    layout.indexCapacity = n * (levels - 1) * 6
    layout.indexType = .uint32
    layout.vertexAttributes = [
      .init(semantic: .position, format: .float3, offset: 0),
      .init(semantic: .normal, format: .float3, offset: 12),
      .init(semantic: .uv0, format: .float2, offset: 24),
    ]
    layout.vertexLayouts = [.init(bufferIndex: 0, bufferStride: StrokeShader.vertexBytes)]
    let mesh = try LowLevelMesh(descriptor: layout)
    mesh.withUnsafeMutableBytes(bufferIndex: 0) { bytes in
      if let base = bytes.baseAddress { memset(base, 0, bytes.count) }
    }
    mesh.withUnsafeMutableIndices { bytes in
      let out = bytes.bindMemory(to: UInt32.self)
      var at = 0
      for stroke in 0..<n {
        for level in 0..<(levels - 1) {
          let a = UInt32((stroke * levels + level) * 2)
          out[at] = a; out[at + 1] = a + 1; out[at + 2] = a + 3
          out[at + 3] = a; out[at + 4] = a + 3; out[at + 5] = a + 2
          at += 6
        }
      }
    }
    // Everywhere the person could be, so it is never left out as off screen.
    mesh.parts.replaceAll([
      LowLevelMesh.Part(indexCount: layout.indexCapacity, topology: .triangle, bounds: BoundingBox(min: [-50, -50, -50], max: [50, 50, 50]))
    ])

    let texture = try TextureResource(image: paint.picture, options: .init(semantic: .color))
    // Its own colours, whatever the light in the room: the light and dark of the strokes are in the
    // picture's four copies.
    var material = UnlitMaterial(applyPostProcessToneMap: false)
    material.color = .init(tint: .white, texture: .init(texture))
    material.faceCulling = .none
    root.addChild(ModelEntity(mesh: try MeshResource(from: mesh), materials: [material]))

    self.steps = steps
    self.strokes = strokes
    self.tips = tips
    self.state = state
    self.parts = parts
    self.mesh = mesh
  }

  nonisolated private static func run(_ step: MTLComputePipelineState, _ encoder: MTLComputeCommandEncoder, _ count: Int) {
    encoder.dispatchThreads(
      MTLSize(width: count, height: 1, depth: 1),
      threadsPerThreadgroup: MTLSize(width: min(count, step.threadExecutionWidth), height: 1, depth: 1))
  }

  // MARK: - Every frame

  func tick(_ seconds: TimeInterval) {
    guard let arView, let steps, let mesh, let strokes, let tips, let state, let parts else { return }
    frames += 1
    clock += Float(seconds)
    var inputs = [SIMD4<Float>](repeating: .zero, count: StrokeShader.inputs)

    let now = CACurrentMediaTime()
    let inView = body.map { now - $0.at < 0.4 } ?? false
    if inView { bodies += 1 }
    var pose: AvatarRig.HeadPose?
    if let body {
      for (i, key) in AvatarRig.Key.allCases.enumerated() {
        if let p = body.joints[key] { inputs[i] = SIMD4(p, 1) }
      }
      pose = body.head
    }
    if let pose {
      inputs[18] = SIMD4(pose.noseTip, 1)
      inputs[19] = SIMD4(pose.rotation.act([1, 0, 0]), 0)
      inputs[20] = SIMD4(pose.rotation.act([0, 1, 0]), 0)
      inputs[21] = SIMD4(pose.rotation.act([0, 0, 1]), 0)
    }
    head.isEnabled = inView && pose != nil
    if let pose {
      head.orientation = pose.rotation
      head.position = pose.noseTip + pose.rotation.act([0, 0.015, -0.115])
      head.scale = [0.072, 0.108, 0.085]
    }

    let camera = arView.cameraTransform.matrix.columns
    inputs[23] = SIMD4(camera.3.x, camera.3.y, camera.3.z, 0)
    inputs[31] = -SIMD4(camera.2.x, camera.2.y, camera.2.z, 0)
    inputs[32] = SIMD4(camera.0.x, camera.0.y, camera.0.z, 0)
    inputs[33] = SIMD4(camera.1.x, camera.1.y, camera.1.z, 0)
    var known = false
    if let look = outline.look, now - look.at < 1 {
      known = true
      let rows = look.camera.rows
      inputs[24] = SIMD4(rows.0, 0)
      inputs[25] = SIMD4(rows.1, 0)
      inputs[26] = SIMD4(rows.2, 0)
      inputs[27] = SIMD4(look.toX, 0)
      inputs[28] = SIMD4(look.toY, 0)
      inputs[29] = SIMD4(Float(look.width), Float(look.height), Float(look.rowBytes), look.sorted ? 1 : 0)
      let shown = arView.session.currentFrame?.timestamp ?? look.camera.time
      inputs[30] = SIMD4(look.camera.eye, Float(max(0, min(0.2, shown - look.camera.time))))
    }
    inputs[22] = SIMD4(clock, Float(seconds), inView ? 1 : 0, known ? 1 : 0)

    guard let work = commands.makeCommandBuffer() else { return }
    let vertices = mesh.replace(bufferIndex: 0, using: work)
    guard let encoder = work.makeComputeCommandEncoder() else { return }
    let length = inputs.count * MemoryLayout<SIMD4<Float>>.stride
    encoder.setComputePipelineState(steps.fit)
    encoder.setBytes(inputs, length: length, index: 0)
    encoder.setBuffer(state, offset: 0, index: 1)
    encoder.setBuffer(parts, offset: 0, index: 2)
    // Something must be bound even while there is no outline; it isn't read then.
    encoder.setBuffer(outline.look?.buffer ?? parts, offset: 0, index: 3)
    Self.run(steps.fit, encoder, 1)

    encoder.setComputePipelineState(steps.paint)
    encoder.setBytes(inputs, length: length, index: 0)
    encoder.setBuffer(parts, offset: 0, index: 1)
    encoder.setBuffer(strokes, offset: 0, index: 2)
    encoder.setBuffer(tips, offset: 0, index: 3)
    encoder.setBuffer(vertices, offset: 0, index: 4)
    encoder.setBuffer(outline.look?.buffer ?? parts, offset: 0, index: 5)
    Self.run(steps.paint, encoder, StrokeShader.strokes)
    encoder.endEncoding()
    work.commit()
  }

  // World to picture, as rows taking (point - eye) to (x * k, y * k, k). Read off three rays, so it
  // holds for either camera, mirrored or not.
  private static func toPicture(_ view: ARView, eye: SIMD3<Float>) -> (SIMD3<Float>, SIMD3<Float>, SIMD3<Float>)? {
    let size = view.bounds.size
    guard size.width > 0, size.height > 0,
      let a = view.ray(through: .zero)?.direction,
      let b = view.ray(through: CGPoint(x: size.width, y: 0))?.direction,
      let c = view.ray(through: CGPoint(x: 0, y: size.height))?.direction
    else { return nil }
    let ahead = -view.cameraTransform.matrix.columns.2
    let forward = SIMD3<Float>(ahead.x, ahead.y, ahead.z)
    let corner = a / simd_dot(a, forward), right = b / simd_dot(b, forward), down = c / simd_dot(c, forward)
    let picture = simd_float3x3(columns: (right - corner, down - corner, corner))
    guard abs(picture.determinant) > 1e-9 else { return nil }
    let rows = picture.inverse.transpose
    return (rows.columns.0, rows.columns.1, rows.columns.2)
  }

  // MARK: - The painting

  nonisolated private static func readPaint(_ art: String) -> Paint? {
    // No painting given: the fire artwork's flames.
    let url = art.isEmpty
      ? Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle").flatMap(Bundle.init(url:))?.url(forResource: "fire-mask-top", withExtension: "png")
      : (art.hasPrefix("/") ? URL(fileURLWithPath: art) : URL(string: art))
    guard let url, let data = try? Data(contentsOf: url), let source = CGImageSourceCreateWithData(data as CFData, nil),
      let srgb = CGColorSpace(name: CGColorSpace.sRGB)
    else { return nil }
    func picture(_ side: Int) -> CGImage? {
      CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,  // apply the photo's rotation
        kCGImageSourceThumbnailMaxPixelSize: side,
      ] as CFDictionary)
    }
    guard let small = picture(160), let large = picture(1024) else { return nil }

    // Where there is paint: solid pixels with solid neighbours, leaving out a plain background.
    let w = small.width, h = small.height
    guard w > 2, h > 2 else { return nil }
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    let drawn = pixels.withUnsafeMutableBytes { bytes -> Bool in
      guard let context = CGContext(data: bytes.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                    space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
      context.draw(small, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    guard drawn else { return nil }
    var solid = (0..<(w * h)).map { pixels[$0 * 4 + 3] > 230 }
    if solid.filter({ $0 }).count > w * h * 97 / 100 {
      let border = (0..<w).flatMap { [$0, (h - 1) * w + $0] } + (0..<h).flatMap { [$0 * w, $0 * w + w - 1] }
      let plain = (0..<3).map { c in border.map { Int(pixels[$0 * 4 + c]) }.sorted()[border.count / 2] }
      func off(_ i: Int) -> Int { (0..<3).map { abs(Int(pixels[i * 4 + $0]) - plain[$0]) }.max() ?? 0 }
      if border.filter({ off($0) < 28 }).count > border.count * 7 / 10 {
        for i in solid.indices where off(i) <= 40 { solid[i] = false }
        // And what fades out of it (a glow behind the figure): in from the border, while the colour
        // changes only a little from one pixel to the next.
        var reached = [Bool](repeating: false, count: w * h), next = border.filter { !solid[$0] }
        for i in next { reached[i] = true }
        while let i = next.popLast() {
          solid[i] = false
          let x = i % w, y = i / w
          for (nx, ny) in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)] where nx >= 0 && nx < w && ny >= 0 && ny < h {
            let n = ny * w + nx
            guard !reached[n], off(n) < 90, (0..<3).allSatisfy({ abs(Int(pixels[n * 4 + $0]) - Int(pixels[i * 4 + $0])) < 10 }) else { continue }
            reached[n] = true
            next.append(n)
          }
        }
        // And patches of the same colours shut in by the figure (between an arm and the body).
        func shade(_ i: Int) -> Int { (0..<3).reduce(0) { $0 * 16 + Int(pixels[i * 4 + $1]) / 16 } }
        let behind = Set(reached.indices.filter { reached[$0] }.map(shade))
        for i in solid.indices where solid[i] && off(i) < 90 && behind.contains(shade(i)) { solid[i] = false }
      }
    }
    var inside: [Int] = []
    for y in 1..<(h - 1) {
      for x in 1..<(w - 1) {
        let i = y * w + x
        if solid[i], solid[i - 1], solid[i + 1], solid[i - w], solid[i + w] { inside.append(i) }
      }
    }
    // Hardly any (a thin drawing): whatever there is, or failing that the whole picture.
    if inside.count < 200 { inside = solid.indices.filter { solid[$0] } }
    if inside.count < 50 { inside = Array(solid.indices) }
    let spots = inside.map { SIMD2<Float>((Float($0 % w) + 0.5) / Float(w), (Float($0 / w) + 0.5) / Float(h)) }

    // The picture over its own average colour, so a stroke at the paint's edge never shows a hole.
    let sum = inside.reduce(into: SIMD3<Float>.zero) { total, i in
      total += SIMD3<Float>(Float(pixels[i * 4]), Float(pixels[i * 4 + 1]), Float(pixels[i * 4 + 2]))
    }
    let average = sum / Float(inside.count) / 255
    let side = CGSize(width: large.width, height: large.height)
    guard let sheet = CGContext(data: nil, width: large.width * 2, height: large.height * 2, bitsPerComponent: 8, bytesPerRow: 0,
                                space: srgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return nil }
    // Dark to light, from the top left.
    for (i, shade) in [(0, 0.42), (1, 0.2), (2, 0.0), (3, -0.1)] as [(Int, CGFloat)] {
      let tile = CGRect(x: CGFloat(i % 2) * side.width, y: CGFloat(1 - i / 2) * side.height, width: side.width, height: side.height)
      sheet.saveGState()
      sheet.clip(to: tile)
      sheet.setFillColor(CGColor(srgbRed: CGFloat(average.x), green: CGFloat(average.y), blue: CGFloat(average.z), alpha: 1))
      sheet.fill(tile)
      sheet.draw(large, in: tile)
      sheet.setFillColor(CGColor(srgbRed: shade < 0 ? 1 : 0, green: shade < 0 ? 1 : 0, blue: shade < 0 ? 1 : 0, alpha: abs(shade)))
      sheet.fill(tile)
      sheet.restoreGState()
    }
    let low = spots.reduce(SIMD2<Float>(1, 1)) { simd_min($0, $1) }, high = spots.reduce(SIMD2<Float>(0, 0)) { simd_max($0, $1) }
    return sheet.makeImage().map { Paint(picture: $0, spots: spots, box: SIMD4(lowHalf: low, highHalf: high)) }
  }
}
