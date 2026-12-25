import CoreImage
import CoreVideo
import Foundation
import MediaPipeTasksVision
import QuartzCore

// Google MediaPipe's pose landmarker: a person's 33 points in the picture, and in metres. It starts with
// the most accurate model and moves to the lighter one if this iPhone is too slow for it. Used on one
// queue only; nothing loads until the first look.
final class PoseMarks {
  // Picture points: 0-1 from the top left of the upright picture. The rest as in `BodyLook`.
  struct Seen {
    var picture: [SIMD2<Float>] = []
    var metres: [SIMD3<Float>] = []
    var visible: [Float] = []
  }

  private enum Model: String { case heavy, full }
  // A look slower than this on average, as on a warm phone, makes the body trail behind the person.
  private static let slowMs = 24.0
  private static let longSide: CGFloat = 960

  private var landmarker: PoseLandmarker?
  private var model = Model.heavy
  private var onGPU = true
  private(set) var failed = false
  private var misses = 0  // looks in a row that gave an error
  private var looks = 0  // since the model was loaded, or the last ones were added up
  private var totalMs = 0.0, averageMs = 0.0
  // The lighter model, made on the side: the person is followed with the old one until it is there.
  private final class Coming: @unchecked Sendable {
    private let lock = NSLock()
    private var made: PoseLandmarker?
    var landmarker: PoseLandmarker? {
      get { lock.lock(); defer { lock.unlock() }; return made }
      set { lock.lock(); made = newValue; lock.unlock() }
    }
  }
  private var coming: Coming?
  private var lastTime = 0
  private let context = CIContext(options: [.cacheIntermediates: false])
  private var picture: CVPixelBuffer?

  // For the app's log.
  var name: String {
    failed ? "MediaPipe failed" : "MediaPipe \(model.rawValue) on \(onGPU ? "GPU" : "CPU"), \(Int(averageMs)) ms"
  }

  // The person in the picture; nil when nobody is found. mirrored: the screen shows the camera's picture
  // flipped, and MediaPipe is given it that way too, so that left and right are as they look.
  func look(at buffer: CVPixelBuffer, turn: CGImagePropertyOrientation, mirrored: Bool, time: TimeInterval) -> Seen? {
    guard !failed else { return nil }
    if let lighter = coming?.landmarker {
      (landmarker, model, coming) = (lighter, .full, nil)
      (looks, totalMs) = (0, 0)
    }
    if landmarker == nil { load() }
    guard let landmarker, let picture = upright(buffer, turn, mirrored) else { return nil }
    let started = CACurrentMediaTime()
    // It follows people from one picture to the next, and needs the time to keep going up.
    lastTime = max(lastTime + 1, Int(time * 1000))
    guard let image = try? MPImage(pixelBuffer: picture),
      let result = try? landmarker.detect(videoFrame: image, timestampInMilliseconds: lastTime)
    else {
      misses += 1
      if misses >= 5 { giveUp() }
      return nil
    }
    misses = 0
    watchSpeed((CACurrentMediaTime() - started) * 1000)
    guard let marks = result.landmarks.first, let world = result.worldLandmarks.first,
      marks.count >= Mark.count, world.count >= Mark.count else { return nil }
    return Seen(
      picture: marks.map { SIMD2($0.x, $0.y) },
      metres: world.map { SIMD3($0.x, $0.y, $0.z) },
      visible: marks.map { $0.visibility?.floatValue ?? 0 })
  }

  // MARK: - The model

  private func load() {
    looks = 0
    totalMs = 0
    landmarker = Self.make(model, onGPU: onGPU)
    if landmarker == nil, onGPU {
      onGPU = false
      landmarker = Self.make(model, onGPU: onGPU)
    }
    failed = landmarker == nil
  }

  private static func make(_ model: Model, onGPU: Bool) -> PoseLandmarker? {
    guard
      let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle"),
      let url = Bundle(url: bundleURL)?.url(forResource: "pose_landmarker_\(model.rawValue)", withExtension: "task")
    else { return nil }
    let options = PoseLandmarkerOptions()
    options.baseOptions.modelAssetPath = url.path
    options.baseOptions.delegate = onGPU ? .GPU : .CPU
    options.runningMode = .video
    options.numPoses = 1  // looking for a second person at every look costs time
    return try? PoseLandmarker(options: options)
  }

  // Errors in a row: try without the GPU, then stop.
  private func giveUp() {
    misses = 0
    landmarker = nil
    if onGPU { onGPU = false } else { failed = true }
  }

  private func watchSpeed(_ ms: Double) {
    looks += 1
    // The first looks are slow while it warms up.
    if looks > 5 { totalMs += ms }
    guard looks >= 35 else { return }
    averageMs = totalMs / Double(looks - 5)
    (looks, totalMs) = (5, 0)
    guard model == .heavy, coming == nil, averageMs > Self.slowMs else { return }
    let coming = Coming(), onGPU = self.onGPU
    self.coming = coming
    DispatchQueue.global(qos: .userInitiated).async { coming.landmarker = Self.make(.full, onGPU: onGPU) }
  }

  // MARK: - The picture

  // The camera's picture turned upright, as MediaPipe needs it, and smaller.
  private func upright(_ buffer: CVPixelBuffer, _ turn: CGImagePropertyOrientation, _ mirrored: Bool) -> CVPixelBuffer? {
    let image = CIImage(cvPixelBuffer: buffer).oriented(turn)
    let ext = image.extent
    guard ext.width > 0, ext.height > 0 else { return nil }
    let scale = min(1, Self.longSide / max(ext.width, ext.height))
    let width = Int((ext.width * scale).rounded()), height = Int((ext.height * scale).rounded())
    guard let target = pixels(width, height) else { return nil }
    var fitted = image
      .transformed(by: CGAffineTransform(translationX: -ext.minX, y: -ext.minY))
      .transformed(by: CGAffineTransform(scaleX: CGFloat(width) / ext.width, y: CGFloat(height) / ext.height))
    if mirrored { fitted = fitted.transformed(by: CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: CGFloat(width), ty: 0)) }
    context.render(fitted, to: target, bounds: CGRect(x: 0, y: 0, width: width, height: height),
                   colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
    return target
  }

  private func pixels(_ width: Int, _ height: Int) -> CVPixelBuffer? {
    if let picture, CVPixelBufferGetWidth(picture) == width, CVPixelBufferGetHeight(picture) == height { return picture }
    let attrs: [String: Any] = [
      kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
      kCVPixelBufferMetalCompatibilityKey as String: true,
    ]
    var made: CVPixelBuffer?
    CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &made)
    picture = made
    return made
  }
}
