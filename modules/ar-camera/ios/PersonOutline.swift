import ARKit
import Metal
import RealityKit
import Vision

// The person's outline in the camera picture, for the painted body: Apple's person cut-out (Vision)
// with the hands rubbed out, so real hands stay in front of the paint. Everyone in the picture is
// in it, not only the person whose body is tracked.
// Each look is written to one of three buffers in turn, so the graphics chip never reads one that is
// being written.
final class PersonOutline {
  struct Look {
    let buffer: MTLBuffer
    let width: Int, height: Int, rowBytes: Int
    // Picture (x, y 0-1 from the top left of the view) to a pixel of the outline.
    let toX: SIMD3<Float>, toY: SIMD3<Float>
    let at: TimeInterval
  }

  private let device: MTLDevice
  private let queue = DispatchQueue(label: "anima.person-outline", qos: .userInteractive)
  private let person = VNGeneratePersonSegmentationRequest()
  private let hands = VNDetectHumanHandPoseRequest()
  private var buffers: [MTLBuffer] = []  // queue only
  private var turn = 0                   // queue only

  // Main thread.
  private var busy = false
  private(set) var look: Look?
  private(set) var looks = 0
  private var ms = 0.0
  var averageMs: Int { looks > 0 ? Int(ms / Double(looks)) : 0 }

  init(device: MTLDevice) {
    self.device = device
    person.qualityLevel = .balanced
    person.outputPixelFormat = kCVPixelFormatType_OneComponent8
    hands.maximumHandCount = 2
  }

  // Every camera frame; skipped while the last look is running.
  func update(frame: ARFrame, view: ARView) {
    guard !busy else { return }
    busy = true
    let picture = frame.capturedImage
    let orientation = view.window?.windowScene?.interfaceOrientation ?? .portrait
    let display = frame.displayTransform(for: orientation, viewportSize: view.bounds.size)
    queue.async { [weak self] in
      guard let self else { return }
      let started = CACurrentMediaTime()
      let found = self.find(picture, display: display)
      let took = (CACurrentMediaTime() - started) * 1000
      DispatchQueue.main.async {
        self.busy = false
        self.looks += 1
        self.ms += took
        if let found { self.look = found }
      }
    }
  }

  private func find(_ picture: CVPixelBuffer, display: CGAffineTransform) -> Look? {
    let upright = RearFace.orientation(display)
    let handler = VNImageRequestHandler(cvPixelBuffer: picture, orientation: upright)
    try? handler.perform([person, hands])
    guard let mask = person.results?.first?.pixelBuffer else { return nil }
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
    guard let source = CVPixelBufferGetBaseAddress(mask) else { return nil }
    let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask), row = CVPixelBufferGetBytesPerRow(mask)
    let length = row * h
    guard w > 2, h > 2 else { return nil }
    if buffers.first?.length != length {
      buffers = (0..<3).compactMap { _ in device.makeBuffer(length: length, options: .storageModeShared) }
    }
    guard buffers.count == 3 else { return nil }
    turn = (turn + 1) % 3
    let buffer = buffers[turn]
    memcpy(buffer.contents(), source, length)
    let pixels = buffer.contents().assumingMemoryBound(to: UInt8.self)
    for hand in hands.results ?? [] { Self.rubOut(hand, pixels, w, h, row) }

    // Upright picture (0-1, from the bottom left) -> view (0-1, from the top left), and back.
    let p0 = RearFace.toBuffer(.zero, upright)
    let px = RearFace.toBuffer(CGPoint(x: 1, y: 0), upright), py = RearFace.toBuffer(CGPoint(x: 0, y: 1), upright)
    let toView = CGAffineTransform(a: px.x - p0.x, b: px.y - p0.y, c: py.x - p0.x, d: py.y - p0.y, tx: p0.x, ty: p0.y)
      .concatenating(display)
    let back = toView.inverted()
    let fw = Float(w), fh = Float(h)
    let toX = SIMD3<Float>(Float(back.a), Float(back.c), Float(back.tx)) * fw
    let toY = SIMD3<Float>(0, 0, fh) - SIMD3<Float>(Float(back.b), Float(back.d), Float(back.ty)) * fh
    return Look(buffer: buffer, width: w, height: h, rowBytes: row, toX: toX, toY: toY, at: CACurrentMediaTime())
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
