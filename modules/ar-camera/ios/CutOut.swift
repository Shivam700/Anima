import CoreImage
import ImageIO
import UniformTypeIdentifiers
import Vision

// Cuts the main object out of a photo, on the phone: nothing is sent anywhere. The same Vision
// request finds the subject as when a photo's subject is lifted in Photos (iOS 17).
enum CutOut {
  struct Failure: LocalizedError { let errorDescription: String? }

  // A PNG of the object alone, see-through around it and cropped to it; its file:// address.
  static func make(_ uri: String) throws -> URL {
    guard #available(iOS 17.0, *) else { throw Failure(errorDescription: "Cutting out a photo needs iOS 17.") }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,  // apply the photo's rotation
      kCGImageSourceThumbnailMaxPixelSize: 1536,
    ]
    guard let url = URL(string: uri), let data = try? Data(contentsOf: url),
          let source = CGImageSourceCreateWithData(data as CFData, nil),
          let photo = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { throw Failure(errorDescription: "That photo could not be read.") }

    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(cgImage: photo, options: [:])
    try handler.perform([request])
    guard let found = request.results?.first, let object = mainObject(found) else {
      throw Failure(errorDescription: "No object stood out in that photo.")
    }
    let cut = try found.generateMaskedImage(ofInstances: [object], from: handler, croppedToInstancesExtent: true)
    let image = CIImage(cvPixelBuffer: cut)
    guard let picture = CIContext().createCGImage(image, from: image.extent) else {
      throw Failure(errorDescription: "The object could not be cut out.")
    }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("prop-\(UUID().uuidString).png")
    guard let png = CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil) else {
      throw Failure(errorDescription: "The cut-out could not be saved.")
    }
    CGImageDestinationAddImage(png, picture, nil)
    guard CGImageDestinationFinalize(png) else { throw Failure(errorDescription: "The cut-out could not be saved.") }
    return file
  }

  // Of several things in the photo, the big one near the middle.
  @available(iOS 17.0, *)
  private static func mainObject(_ found: VNInstanceMaskObservation) -> Int? {
    if found.allInstances.count < 2 { return found.allInstances.first }
    return found.allInstances.max { weight(of: $0, in: found) < weight(of: $1, in: found) }
  }

  // How much of the photo it covers, the middle counting more than the edges.
  @available(iOS 17.0, *)
  private static func weight(of object: Int, in found: VNInstanceMaskObservation) -> Float {
    guard let mask = try? found.generateMask(forInstances: [object]) else { return 0 }
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(mask) else { return 0 }
    let w = CVPixelBufferGetWidth(mask), h = CVPixelBufferGetHeight(mask), row = CVPixelBufferGetBytesPerRow(mask)
    let isFloat = CVPixelBufferGetPixelFormatType(mask) == kCVPixelFormatType_OneComponent32Float
    var total: Float = 0
    for y in stride(from: 0, to: h, by: 2) {
      let line = base.advanced(by: y * row)
      for x in stride(from: 0, to: w, by: 2) {
        let covered = isFloat ? line.load(fromByteOffset: x * 4, as: Float.self) > 0.5 : line.load(fromByteOffset: x, as: UInt8.self) > 0
        guard covered else { continue }
        let dx = Float(x) / Float(w) - 0.5, dy = Float(y) / Float(h) - 0.5
        total += max(0.2, 1 - 2 * (dx * dx + dy * dy).squareRoot())
      }
    }
    return total
  }
}
