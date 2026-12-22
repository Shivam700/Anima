import CoreImage
import CoreVideo
import Foundation
import MediaPipeTasksVision
import QuartzCore

// Which tracker finds the body's joints in the front camera's picture. The hands, and the body's
// proportions, come from Apple's Vision with either.
enum BodySource: String {
  case apple, mediapipe
}

// Google MediaPipe's pose landmarker: where each joint is in the picture. FireAvatar sets them in the
// world the same way as Apple's.
// It starts with the most accurate model and moves to the lighter one if this iPhone is too slow
// for it. Used on one queue only (FireAvatar's); nothing loads until the first look.
final class BodyMarks {
  // One person's joints and face points: upright picture, normalized, origin bottom-left (as Vision's).
  struct Person {
    var joints: [AvatarRig.Key: CGPoint] = [:]
    var face: [CGPoint] = []  // the nose and both eyes, or empty
  }

  private enum Model: String { case heavy, full }
  // A look slower than this on average makes the suit trail behind the body.
  private static let slowMs = 45.0
  private static let longSide: CGFloat = 960
  // MediaPipe's numbering of the body's points.
  private static let joints: [AvatarRig.Key: Int] = [
    .leftShoulder: 11, .rightShoulder: 12, .leftElbow: 13, .rightElbow: 14,
    .leftWrist: 15, .rightWrist: 16, .leftHip: 23, .rightHip: 24,
  ]
  private static let face = [0, 2, 5]

  private var landmarker: PoseLandmarker?
  private var model = Model.heavy
  private var onGPU = true
  private var failed = false
  private var misses = 0  // looks in a row that gave an error
  private var looks = 0
  private var totalMs = 0.0
  private var lastTime = 0
  private let context = CIContext(options: [.cacheIntermediates: false])
  private var picture: CVPixelBuffer?

  // For the app's log.
  var name: String { failed ? "MediaPipe failed, using Apple" : "MediaPipe \(model.rawValue) on \(onGPU ? "GPU" : "CPU")" }

  // The people in the picture; nil when MediaPipe can't run.
  func people(in buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation, time: TimeInterval) -> [Person]? {
    guard !failed else { return nil }
    if landmarker == nil { load() }
    guard let landmarker, let picture = upright(buffer, orientation) else { return nil }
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
    return result.landmarks.map(Self.person)
  }

  private static func person(_ marks: [NormalizedLandmark]) -> Person {
    var out = Person()
    // MediaPipe also guesses the joints it can't see: only those it sees, inside the picture, count.
    func seen(_ i: Int) -> CGPoint? {
      guard i < marks.count, (marks[i].visibility?.floatValue ?? 0) > 0.5,
        (0...1).contains(marks[i].x), (0...1).contains(marks[i].y)
      else { return nil }
      return CGPoint(x: CGFloat(marks[i].x), y: 1 - CGFloat(marks[i].y))
    }
    for (key, i) in joints { out.joints[key] = seen(i) }
    let points = face.compactMap(seen)
    if points.count == face.count { out.face = points }
    return out
  }

  // MARK: - The model

  private func load() {
    looks = 0
    totalMs = 0
    landmarker = make()
    if landmarker == nil, onGPU {
      onGPU = false
      landmarker = make()
    }
    failed = landmarker == nil
  }

  private func make() -> PoseLandmarker? {
    guard
      let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle"),
      let url = Bundle(url: bundleURL)?.url(forResource: "pose_landmarker_\(model.rawValue)", withExtension: "task")
    else { return nil }
    let options = PoseLandmarkerOptions()
    options.baseOptions.modelAssetPath = url.path
    options.baseOptions.delegate = onGPU ? .GPU : .CPU
    options.runningMode = .video
    // Two, so that someone beside the person doesn't take their place.
    options.numPoses = 2
    return try? PoseLandmarker(options: options)
  }

  // Errors in a row: try without the GPU, then leave it to Apple's tracker.
  private func giveUp() {
    misses = 0
    landmarker = nil
    if onGPU { onGPU = false } else { failed = true }
  }

  private func watchSpeed(_ ms: Double) {
    looks += 1
    // The first looks are slow while it warms up.
    if looks > 5 { totalMs += ms }
    guard model == .heavy, looks == 35, totalMs / 30 > Self.slowMs else { return }
    model = .full
    landmarker = nil
  }

  // MARK: - The picture

  // The camera's picture turned upright, as MediaPipe needs it, and smaller.
  private func upright(_ buffer: CVPixelBuffer, _ orientation: CGImagePropertyOrientation) -> CVPixelBuffer? {
    let image = CIImage(cvPixelBuffer: buffer).oriented(orientation)
    let ext = image.extent
    guard ext.width > 0, ext.height > 0 else { return nil }
    let scale = min(1, Self.longSide / max(ext.width, ext.height))
    let width = Int((ext.width * scale).rounded()), height = Int((ext.height * scale).rounded())
    guard let target = pixels(width, height) else { return nil }
    let fitted = image
      .transformed(by: CGAffineTransform(translationX: -ext.minX, y: -ext.minY))
      .transformed(by: CGAffineTransform(scaleX: CGFloat(width) / ext.width, y: CGFloat(height) / ext.height))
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
