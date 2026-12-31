import CoreVideo
import QuartzCore
import Vision

// Vision loads a model the first time something is looked for, and what else is looked for meanwhile waits too. So
// the hands and the person are looked for once as the camera opens, in a small blank picture, before anybody asks.
// Not the body: its model has taken 16 s, now and then, and few things need it (BodyPins.swift).
enum FirstLook {
  private static let queue = DispatchQueue(label: "anima.first-look", qos: .userInitiated)
  private static let lock = NSLock()
  private static var started = false
  private static var took: [String] = []

  // For the app's log: how long each one took, as far as they are done.
  static var state: String {
    lock.lock()
    defer { lock.unlock() }
    return took.joined(separator: ", ")
  }

  static func start() {
    lock.lock()
    let again = started
    started = true
    lock.unlock()
    guard !again else { return }
    queue.async {
      guard let blank = blank() else { return }
      // What is asked for most comes first.
      look("outline", [PersonMask.request()], blank)
      look("hands", [VNDetectHumanHandPoseRequest()], blank)
      look("people", [false, true].map { half in
        let request = VNDetectHumanRectanglesRequest()
        request.upperBodyOnly = half
        return request
      }, blank)
    }
  }

  private static func look(_ name: String, _ requests: [VNRequest], _ picture: CVPixelBuffer) {
    let from = CACurrentMediaTime()
    let worked = (try? VNImageRequestHandler(cvPixelBuffer: picture, orientation: .up).perform(requests)) != nil
    let ms = Int((CACurrentMediaTime() - from) * 1000)
    lock.lock()
    took.append("\(name) \(ms) ms\(worked ? "" : " (failed)")")
    lock.unlock()
  }

  private static func blank() -> CVPixelBuffer? {
    var made: CVPixelBuffer?
    let attributes = [kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()] as CFDictionary
    CVPixelBufferCreate(nil, 480, 640, kCVPixelFormatType_32BGRA, attributes, &made)
    guard let made else { return nil }
    CVPixelBufferLockBaseAddress(made, [])
    if let bytes = CVPixelBufferGetBaseAddress(made) { memset(bytes, 128, CVPixelBufferGetBytesPerRow(made) * 640) }
    CVPixelBufferUnlockBaseAddress(made, [])
    return made
  }
}
