import CoreImage
import CoreVideo
import Foundation
import MediaPipeTasksVision
import Vision

// Google MediaPipe's face landmarker for the back camera: 3D points all over the face, so a mask
// fits a face that is turned or tilted. Its own face finder needs the face to be large in the
// picture, so it is given a zoomed-in crop around the face Apple's Vision found.
// Used on one queue only (the Vision queue).
final class MeshFace {
  static let cropSize = 256
  let template: MeshTemplate
  private let landmarker: FaceLandmarker
  private let context = CIContext(options: [.cacheIntermediates: false])
  private var crop: CVPixelBuffer?

  init?(model: URL, template url: URL) {
    guard let data = try? Data(contentsOf: url),
          let template = try? JSONDecoder().decode(MeshTemplate.self, from: data) else { return nil }
    let options = FaceLandmarkerOptions()
    options.baseOptions.modelAssetPath = model.path
    options.runningMode = .image
    options.numFaces = 1
    options.minFaceDetectionConfidence = 0.3
    options.minFacePresenceConfidence = 0.3
    guard let landmarker = try? FaceLandmarker(options: options) else { return nil }
    self.template = template
    self.landmarker = landmarker
  }

  // The face's mesh points in camera-buffer pixels, and each point's depth (same pixel scale,
  // negative = nearer the camera), or nil. `box`: Vision's face box (upright, normalized,
  // origin bottom-left).
  func points(buffer: CVPixelBuffer, orientation: CGImagePropertyOrientation, box: CGRect,
              bufferSize: CGSize) -> (points: [CGPoint], z: [CGFloat])? {
    let upright = CIImage(cvPixelBuffer: buffer).oriented(orientation)
    let ext = upright.extent
    let side = max(box.width * ext.width, box.height * ext.height) * 2.2
    let rect = CGRect(x: ext.minX + box.midX * ext.width - side / 2, y: ext.minY + box.midY * ext.height - side / 2,
                      width: side, height: side)
    guard let marks = find(in: upright, rect) else { return nil }

    var points: [CGPoint] = [], z: [CGFloat] = []
    points.reserveCapacity(template.canonical.count)
    z.reserveCapacity(template.canonical.count)
    for mark in marks {
      // Crop (top-left, normalized) -> upright picture (normalized, bottom-left) -> camera buffer.
      let x = rect.minX + CGFloat(mark.x) * side, y = rect.maxY - CGFloat(mark.y) * side
      let p = RearFace.toBuffer(CGPoint(x: (x - ext.minX) / ext.width, y: (y - ext.minY) / ext.height), orientation)
      points.append(CGPoint(x: p.x * bufferSize.width, y: p.y * bufferSize.height))
      z.append(CGFloat(mark.z) * side)
    }
    return (points, z)
  }

  // The mesh points of the largest face in a still picture (a painting), in pixels from its top left.
  func points(in picture: CGImage) -> [CGPoint]? {
    let w = CGFloat(picture.width), h = CGFloat(picture.height)
    let faces = VNDetectFaceRectanglesRequest()
    try? VNImageRequestHandler(cgImage: picture, options: [:]).perform([faces])
    // Round the face Vision finds; else in the whole picture (painted faces often pass it by).
    var squares: [CGRect] = []
    if let box = faces.results?.map(\.boundingBox).max(by: { $0.width < $1.width }) {
      let side = max(box.width * w, box.height * h) * 2.2
      squares.append(CGRect(x: box.midX * w - side / 2, y: box.midY * h - side / 2, width: side, height: side))
    }
    let side = max(w, h)
    squares.append(CGRect(x: (w - side) / 2, y: (h - side) / 2, width: side, height: side))
    for square in squares {
      guard let marks = find(in: CIImage(cgImage: picture), square) else { continue }
      return marks.map { CGPoint(x: square.minX + CGFloat($0.x) * square.width, y: h - square.maxY + CGFloat($0.y) * square.height) }
    }
    return nil
  }

  // The face in a square of the picture: its points across that square (0 to 1, from the top left).
  private func find(in image: CIImage, _ rect: CGRect) -> [NormalizedLandmark]? {
    let scale = CGFloat(Self.cropSize) / rect.width
    let square = image.clampedToExtent().cropped(to: rect)
      .transformed(by: CGAffineTransform(translationX: -rect.minX, y: -rect.minY).concatenating(CGAffineTransform(scaleX: scale, y: scale)))
    guard let target = cropBuffer() else { return nil }
    context.render(square, to: target, bounds: CGRect(x: 0, y: 0, width: Self.cropSize, height: Self.cropSize),
                   colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
    guard let mpImage = try? MPImage(pixelBuffer: target),
          let result = try? landmarker.detect(image: mpImage),
          let marks = result.faceLandmarks.first, marks.count >= template.canonical.count else { return nil }
    return Array(marks.prefix(template.canonical.count))
  }

  // Distance between the eye centres, in buffer pixels.
  static func eyeGap(_ p: [CGPoint]) -> CGFloat {
    func mid(_ a: Int, _ b: Int) -> CGPoint { CGPoint(x: (p[a].x + p[b].x) / 2, y: (p[a].y + p[b].y) / 2) }
    let l = mid(33, 133), r = mid(362, 263)
    return max(hypot(l.x - r.x, l.y - r.y), 1)
  }

  private func cropBuffer() -> CVPixelBuffer? {
    if let crop { return crop }
    let attrs: [String: Any] = [kCVPixelBufferIOSurfacePropertiesKey as String: [:], kCVPixelBufferCGImageCompatibilityKey as String: true]
    var made: CVPixelBuffer?
    CVPixelBufferCreate(nil, Self.cropSize, Self.cropSize, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &made)
    crop = made
    return made
  }
}
