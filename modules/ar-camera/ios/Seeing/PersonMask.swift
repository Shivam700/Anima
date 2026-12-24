import CoreGraphics
import Vision

// Where the person is in a camera picture.
struct PersonMask {
  private let pixels: [UInt8], width: Int, height: Int
  static func request() -> VNGeneratePersonSegmentationRequest {
    let r = VNGeneratePersonSegmentationRequest()
    r.qualityLevel = .balanced
    r.outputPixelFormat = kCVPixelFormatType_OneComponent8
    return r
  }

  init?(_ request: VNGeneratePersonSegmentationRequest) {
    guard let buffer = request.results?.first?.pixelBuffer else { return nil }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
    let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer), row = CVPixelBufferGetBytesPerRow(buffer)
    var all = [UInt8](repeating: 0, count: w * h)
    all.withUnsafeMutableBytes { to in
      for y in 0..<h { memcpy(to.baseAddress! + y * w, base + y * row, w) }
    }
    pixels = all
    width = w
    height = h
  }

  // At a point as Vision gives them: 0 to 1, from the bottom left of the turned picture.
  func at(_ p: CGPoint) -> Float {
    let x = Float(p.x) * Float(width) - 0.5, y = (1 - Float(p.y)) * Float(height) - 0.5
    guard x > -1, y > -1, x < Float(width), y < Float(height) else { return 0 }
    let x0 = Int(x.rounded(.down)), y0 = Int(y.rounded(.down)), fx = x - Float(x0), fy = y - Float(y0)
    func pixel(_ x: Int, _ y: Int) -> Float { Float(pixels[min(height - 1, max(0, y)) * width + min(width - 1, max(0, x))]) }
    let top = pixel(x0, y0) * (1 - fx) + pixel(x0 + 1, y0) * fx, low = pixel(x0, y0 + 1) * (1 - fx) + pixel(x0 + 1, y0 + 1) * fx
    return (top * (1 - fy) + low * fy) / 255
  }

  // The same for a point of the screen.
  func onScreen(_ picture: Picture) -> (SIMD2<Float>) -> Float {
    // Not the picture itself: it would keep the camera's.
    let back = picture.display.inverted(), view = picture.view, turn = picture.turn
    return { v in
      let q = CGPoint(x: CGFloat(v.x) / view.width, y: CGFloat(v.y) / view.height).applying(back)
      return self.at(Picture.turned(CGPoint(x: q.x, y: 1 - q.y), turn))
    }
  }
}
