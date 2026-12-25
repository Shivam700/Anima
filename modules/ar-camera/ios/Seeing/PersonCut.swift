import Metal
import QuartzCore
import Vision

// Where the person is, as a picture for the graphics chip: Apple's person cut-out (Vision), on its own queue.
// The same request each time, so that Vision steadies the edge from one picture to the next.
final class PersonCut {
  struct Found {
    let texture: MTLTexture
    let picture: Picture  // the one looked at, already a moment old
    // The view, 0-1 from the top left -> the texture, 0-1.
    var fromView: CGAffineTransform { picture.uprightFromView }
  }
  // Main thread only.
  private(set) var latest: Found?
  private(set) var looks = 0
  private var totalMs = 0.0, busy = false
  private(set) var foundAt: TimeInterval = 0  // when `latest` was
  var averageMs: Int { looks > 0 ? Int(totalMs / Double(looks)) : 0 }

  private let device: MTLDevice
  private let queue = DispatchQueue(label: "anima.person-cut", qos: .userInteractive)
  private let request = PersonMask.request()
  private var textures: [MTLTexture] = [], next = 0  // queue only

  init(device: MTLDevice) {
    self.device = device
  }

  func resetCounts() {
    looks = 0
    totalMs = 0
  }

  // The camera has few pictures to give: none is held on to while nothing is shown.
  func forget() {
    latest = nil
  }

  // Skipped while the last look is running.
  func look(at picture: Picture) {
    guard !busy else { return }
    busy = true
    queue.async { [weak self] in
      guard let self else { return }
      let started = CACurrentMediaTime()
      let texture = self.find(picture)
      let took = (CACurrentMediaTime() - started) * 1000
      DispatchQueue.main.async {
        self.busy = false
        self.looks += 1
        self.totalMs += took
        guard let texture else { return }
        self.latest = Found(texture: texture, picture: picture)
        self.foundAt = CACurrentMediaTime()
      }
    }
  }

  private func find(_ picture: Picture) -> MTLTexture? {
    try? VNImageRequestHandler(cvPixelBuffer: picture.buffer, orientation: picture.turn).perform([request])
    guard let mask = request.results?.first?.pixelBuffer else { return nil }
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
    guard let bytes = CVPixelBufferGetBaseAddress(mask) else { return nil }
    let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask)
    if textures.first?.width != w || textures.first?.height != h {
      let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: w, height: h, mipmapped: false)
      d.usage = .shaderRead
      // In turn, so that none is written while it is being read.
      textures = (0..<4).compactMap { _ in device.makeTexture(descriptor: d) }
    }
    guard textures.count == 4 else { return nil }
    next = (next + 1) % 4
    textures[next].replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: bytes, bytesPerRow: CVPixelBufferGetBytesPerRow(mask))
    return textures[next]
  }
}
