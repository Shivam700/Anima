import CoreImage
import CoreVideo
import Foundation
import MediaPipeTasksVision

// Google MediaPipe's selfie model: tells clothes from bare skin, face and hair in the camera's
// picture, so the painted body covers the clothes and nothing else. It needs people upright in the
// picture (PictureTurn). Used on one queue only (PersonOutline's); nothing loads until the first look.
final class Wardrobe {
  // The model looks at a square picture this size, whatever the camera's shape.
  static let side = 256
  // The model's kinds, in its order: background, hair, body skin, face skin, clothes, other things.
  private static let hair = 1, skin = 2, face = 3, clothes = 4

  private var segmenter: ImageSegmenter?
  private var onGPU = true
  private var misses = 0  // looks in a row that gave an error
  private(set) var failed = false
  private let context = CIContext(options: [.cacheIntermediates: false])
  private var small: CVPixelBuffer?

  // For the app's log.
  var name: String { failed ? "Apple's cut-out" : "clothes on \(onGPU ? "GPU" : "CPU")" }

  // Fills `out`, four bytes a pixel, rows from the top of the upright picture: clothes, bare skin,
  // face and hair, nothing. False if this look gave nothing.
  func sort(_ buffer: CVPixelBuffer, upright: CGImagePropertyOrientation, into out: UnsafeMutablePointer<UInt8>) -> Bool {
    guard !failed else { return false }
    if segmenter == nil { load() }
    guard let segmenter, let picture = shrink(buffer, upright) else { return false }
    let count = Self.side * Self.side
    guard let image = try? MPImage(pixelBuffer: picture),
      let masks = try? segmenter.segment(image: image).confidenceMasks, masks.count > Self.clothes,
      masks.allSatisfy({ Int($0.width) == Self.side && Int($0.height) == Self.side })
    else {
      misses += 1
      if misses >= 5 { giveUp() }
      return false
    }
    misses = 0
    // The numbers live only as long as the masks.
    withExtendedLifetime(masks) { Self.pack(masks, count, into: out) }
    return true
  }

  private static func pack(_ masks: [Mask], _ count: Int, into out: UnsafeMutablePointer<UInt8>) {
    let hair = masks[Self.hair].float32Data, skin = masks[Self.skin].float32Data
    let face = masks[Self.face].float32Data, clothes = masks[Self.clothes].float32Data
    func byte(_ v: Float) -> UInt8 { UInt8(max(0, min(1, v)) * 255) }
    for i in 0..<count {
      out[i * 4] = byte(clothes[i])
      out[i * 4 + 1] = byte(skin[i])
      out[i * 4 + 2] = byte(face[i] + hair[i])
      out[i * 4 + 3] = 0
    }
  }

  private func load() {
    segmenter = make()
    if segmenter == nil, onGPU {
      onGPU = false
      segmenter = make()
    }
    failed = segmenter == nil
  }

  private func make() -> ImageSegmenter? {
    guard
      let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle"),
      let url = Bundle(url: bundleURL)?.url(forResource: "selfie_multiclass_256x256", withExtension: "tflite")
    else { return nil }
    let options = ImageSegmenterOptions()
    options.baseOptions.modelAssetPath = url.path
    options.baseOptions.delegate = onGPU ? .GPU : .CPU
    options.runningMode = .image
    options.shouldOutputConfidenceMasks = true
    options.shouldOutputCategoryMask = false
    return try? ImageSegmenter(options: options)
  }

  // Errors in a row: try without the GPU, then leave it to Apple's cut-out.
  private func giveUp() {
    misses = 0
    segmenter = nil
    if onGPU { onGPU = false } else { failed = true }
  }

  // The camera's picture turned upright and squeezed into the model's square.
  private func shrink(_ buffer: CVPixelBuffer, _ upright: CGImagePropertyOrientation) -> CVPixelBuffer? {
    if small == nil {
      let attrs: [String: Any] = [
        kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
        kCVPixelBufferMetalCompatibilityKey as String: true,
      ]
      CVPixelBufferCreate(nil, Self.side, Self.side, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &small)
    }
    guard let small else { return nil }
    let image = CIImage(cvPixelBuffer: buffer).oriented(upright)
    let ext = image.extent
    guard ext.width > 0, ext.height > 0 else { return nil }
    let fitted = image
      .transformed(by: CGAffineTransform(translationX: -ext.minX, y: -ext.minY))
      .transformed(by: CGAffineTransform(scaleX: CGFloat(Self.side) / ext.width, y: CGFloat(Self.side) / ext.height))
    context.render(fitted, to: small, bounds: CGRect(x: 0, y: 0, width: Self.side, height: Self.side),
                   colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
    return small
  }
}
