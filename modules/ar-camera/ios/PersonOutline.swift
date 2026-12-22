import ARKit
import Metal
import RealityKit
import Vision

// What the camera sees of the person, for the painted body: clothes, bare skin, face and hair, each
// on its own (Wardrobe). If that can't run on this phone: Apple's person cut-out (Vision) with the
// hands rubbed out. Everyone in the picture is in it, not only the person whose body is tracked.
// Each look is written to one of three buffers in turn, so the graphics chip never reads one that is
// being written.
final class PersonOutline {
  struct Look {
    // Four bytes a pixel: clothes, bare skin, face and hair, nothing. Unsorted, clothes stands for
    // the whole person and the rest is empty.
    let buffer: MTLBuffer
    let width: Int, height: Int, rowBytes: Int
    let sorted: Bool
    // Picture (x, y 0-1 from the top left of the view) to a pixel of the outline.
    let toX: SIMD3<Float>, toY: SIMD3<Float>
    let camera: Camera
    let at: TimeInterval
  }

  // The camera when the picture was taken: where, and world to picture as rows taking (point - eye)
  // to (x * k, y * k, k).
  struct Camera {
    let eye: SIMD3<Float>
    let rows: (SIMD3<Float>, SIMD3<Float>, SIMD3<Float>)
    let time: TimeInterval
  }

  private let device: MTLDevice
  private let queue = DispatchQueue(label: "anima.person-outline", qos: .userInteractive)
  private let wardrobe = Wardrobe()  // queue only
  private let person = VNGeneratePersonSegmentationRequest()
  private let hands = VNDetectHumanHandPoseRequest()
  private var buffers: [MTLBuffer] = []  // queue only
  private var turn = 0                   // queue only

  // Main thread.
  private var picture = PictureTurn()
  private var busy = false
  private(set) var look: Look?
  private(set) var looks = 0
  private(set) var source = ""
  private var ms = 0.0
  var averageMs: Int { looks > 0 ? Int(ms / Double(looks)) : 0 }

  init(device: MTLDevice) {
    self.device = device
    person.qualityLevel = .balanced
    person.outputPixelFormat = kCVPixelFormatType_OneComponent8
    hands.maximumHandCount = 2
  }

  // Every camera frame; skipped while the last look is running.
  func update(frame: ARFrame, view: ARView, camera: Camera) {
    guard !busy else { return }
    busy = true
    let pixels = frame.capturedImage
    let orientation = view.window?.windowScene?.interfaceOrientation ?? .portrait
    let display = frame.displayTransform(for: orientation, viewportSize: view.bounds.size)
    let upright = picture.orientation(frame: frame, display: display)
    queue.async { [weak self] in
      guard let self else { return }
      let started = CACurrentMediaTime()
      let found = self.find(pixels, upright: upright, display: display, camera: camera)
      let took = (CACurrentMediaTime() - started) * 1000
      let source = "\(self.wardrobe.name), turned \(upright.rawValue)"
      DispatchQueue.main.async {
        self.busy = false
        self.looks += 1
        self.ms += took
        self.source = source
        if let found { self.look = found }
      }
    }
  }

  private func find(_ picture: CVPixelBuffer, upright: CGImagePropertyOrientation, display: CGAffineTransform, camera: Camera) -> Look? {
    var w = Wardrobe.side, h = Wardrobe.side, sorted = true
    var filled: MTLBuffer?
    if !wardrobe.failed, let buffer = next(w * h * 4), wardrobe.sort(picture, upright: upright, into: buffer.contents().assumingMemoryBound(to: UInt8.self)) {
      filled = buffer
    } else if wardrobe.failed, let cut = cutOut(picture, upright: upright) {
      (filled, w, h, sorted) = (cut.buffer, cut.width, cut.height, false)
    }
    guard let filled else { return nil }

    // Upright picture (0-1, from the bottom left) -> view (0-1, from the top left), and back.
    let p0 = RearFace.toBuffer(.zero, upright)
    let px = RearFace.toBuffer(CGPoint(x: 1, y: 0), upright), py = RearFace.toBuffer(CGPoint(x: 0, y: 1), upright)
    let toView = CGAffineTransform(a: px.x - p0.x, b: px.y - p0.y, c: py.x - p0.x, d: py.y - p0.y, tx: p0.x, ty: p0.y)
      .concatenating(display)
    let back = toView.inverted()
    let fw = Float(w), fh = Float(h)
    let toX = SIMD3<Float>(Float(back.a), Float(back.c), Float(back.tx)) * fw
    let toY = SIMD3<Float>(0, 0, fh) - SIMD3<Float>(Float(back.b), Float(back.d), Float(back.ty)) * fh
    return Look(buffer: filled, width: w, height: h, rowBytes: w * 4, sorted: sorted, toX: toX, toY: toY, camera: camera, at: CACurrentMediaTime())
  }

  private func next(_ length: Int) -> MTLBuffer? {
    if buffers.first?.length != length {
      buffers = (0..<3).compactMap { _ in device.makeBuffer(length: length, options: .storageModeShared) }
    }
    guard buffers.count == 3 else { return nil }
    turn = (turn + 1) % 3
    return buffers[turn]
  }

  // The whole person, by Apple's cut-out.
  private func cutOut(_ picture: CVPixelBuffer, upright: CGImagePropertyOrientation) -> (buffer: MTLBuffer, width: Int, height: Int)? {
    let handler = VNImageRequestHandler(cvPixelBuffer: picture, orientation: upright)
    try? handler.perform([person, hands])
    guard let mask = person.results?.first?.pixelBuffer else { return nil }
    CVPixelBufferLockBaseAddress(mask, [])
    defer { CVPixelBufferUnlockBaseAddress(mask, []) }
    guard let base = CVPixelBufferGetBaseAddress(mask) else { return nil }
    let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask), row = CVPixelBufferGetBytesPerRow(mask)
    guard w > 2, h > 2, let buffer = next(w * h * 4) else { return nil }
    let source = base.assumingMemoryBound(to: UInt8.self)
    for hand in hands.results ?? [] { Self.rubOut(hand, source, w, h, row) }
    memset(buffer.contents(), 0, w * h * 4)
    let out = buffer.contents().assumingMemoryBound(to: UInt8.self)
    for y in 0..<h { for x in 0..<w { out[(y * w + x) * 4] = source[y * row + x] } }
    return (buffer, w, h)
  }

  // A disc round every point of the hand, and two more along each bone of the palm.
  private static func rubOut(_ hand: VNHumanHandPoseObservation, _ pixels: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ row: Int) {
    guard hand.confidence > 0.4, let points = try? hand.recognizedPoints(.all) else { return }
    func pixel(_ name: VNHumanHandPoseObservation.JointName) -> CGPoint? {
      guard let p = points[name], p.confidence > 0.3 else { return nil }
      return CGPoint(x: p.location.x * CGFloat(w), y: (1 - p.location.y) * CGFloat(h))
    }
    guard let wrist = pixel(.wrist), let knuckle = pixel(.middleMCP) ?? pixel(.indexMCP) else { return }
    var discs = points.keys.compactMap(pixel)
    for name in [VNHumanHandPoseObservation.JointName.thumbCMC, .indexMCP, .middleMCP, .ringMCP, .littleMCP] {
      guard let p = pixel(name) else { continue }
      for t in [0.35, 0.7] as [CGFloat] { discs.append(CGPoint(x: wrist.x + (p.x - wrist.x) * t, y: wrist.y + (p.y - wrist.y) * t)) }
    }
    let radius = min(CGFloat(h) * 0.12, max(1.5, hypot(knuckle.x - wrist.x, knuckle.y - wrist.y) * 0.3))
    for disc in discs {
      let y0 = max(0, Int(disc.y - radius)), y1 = min(h - 1, Int(disc.y + radius))
      guard y0 <= y1 else { continue }
      for y in y0...y1 {
        let dy = CGFloat(y) + 0.5 - disc.y
        let half = (max(0, radius * radius - dy * dy)).squareRoot()
        let x0 = max(0, Int(disc.x - half)), x1 = min(w, Int(disc.x + half) + 1)
        if x1 > x0 { memset(pixels + y * row + x0, 0, x1 - x0) }
      }
    }
  }
}
