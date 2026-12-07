import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision
import simd

// Turns any picture (the user's artwork) into a mask that can be worn on the face: a colour PNG,
// an opacity PNG (white = solid: the art's own transparency, minus soft eye holes, transparent at
// its edges so the face beyond the art stays bare) and where its eyes are. If the art has a face,
// Vision finds its eyes; otherwise the art is centred on the face.
// Plain CoreGraphics only, so the same code is tested on the Mac.
struct ArtMask {
  let width: Int
  let height: Int
  let leftEye: CGPoint   // the eye on the image's left; normalized, origin top-left
  let rightEye: CGPoint
  let foundFace: Bool
  let colorPNG: Data
  let opacityPNG: Data
  let solid: Double      // share of the opacity image that is solid (0–1)

  // eyeHoles: for the face (the holes land on the real eyes: the art is placed so that `leftEye`
  // and `rightEye` sit on them). Off for art worn elsewhere (the T-shirt).
  // lift: for a picture with no transparency (a generated prop on a white background), keep only
  // its subject, as Photos' "lift subject" does (iOS 17+).
  static func make(from data: Data, maxSide: Int = 1024, eyeHoles: Bool = true, lift: Bool = false) -> ArtMask? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,  // apply the photo's rotation
      kCGImageSourceThumbnailMaxPixelSize: maxSide,
    ]
    guard let picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    let w = picture.width, h = picture.height
    guard w > 8, h > 8, let srgb = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }

    // Colour: 8-bit sRGB with alpha.
    guard let colorContext = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                       space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let colorPixels = colorContext.data
    else { return nil }
    colorContext.draw(picture, in: CGRect(x: 0, y: 0, width: w, height: h))
    guard let picked = colorContext.makeImage() else { return nil }
    let color = picked

    // Eyes.
    var left = CGPoint(x: 0.34, y: 0.45), right = CGPoint(x: 0.66, y: 0.45), foundFace = false
    let faces = VNDetectFaceLandmarksRequest()
    try? VNImageRequestHandler(cgImage: color, options: [:]).perform([faces])
    if let face = faces.results?.max(by: { $0.boundingBox.width < $1.boundingBox.width }),
       let a = face.landmarks?.leftPupil ?? face.landmarks?.leftEye,
       let b = face.landmarks?.rightPupil ?? face.landmarks?.rightEye {
      func centre(_ region: VNFaceLandmarkRegion2D) -> CGPoint {
        let points = region.pointsInImage(imageSize: CGSize(width: w, height: h))
        let n = CGFloat(max(points.count, 1))
        return CGPoint(x: points.map(\.x).reduce(0, +) / n / CGFloat(w),
                       y: 1 - points.map(\.y).reduce(0, +) / n / CGFloat(h))
      }
      let p = centre(a), q = centre(b)
      if abs(p.x - q.x) > 0.03 {
        (left, right) = p.x < q.x ? (p, q) : (q, p)
        foundFace = true
      }
    }

    // Opacity: start from the art's alpha (same row order as the colour pixels).
    guard let gray = Optional(CGColorSpaceCreateDeviceGray()),
          let opacityContext = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                         space: gray, bitmapInfo: CGImageAlphaInfo.none.rawValue),
          let opacityPixels = opacityContext.data
    else { return nil }
    let rgba = colorPixels.bindMemory(to: UInt8.self, capacity: w * h * 4)
    let alpha = opacityPixels.bindMemory(to: UInt8.self, capacity: w * h)
    for i in 0..<(w * h) { alpha[i] = rgba[i * 4 + 3] }
    var lifted = false
    if lift, (0..<(w * h)).allSatisfy({ alpha[$0] == 255 }) {
      // A cut-out on a plain background (a cleaned-up prop on black, a described one on white):
      // that colour goes, holes and all. Otherwise Vision finds the subject.
      lifted = keyPlainBackground(rgba, into: alpha, w, h) || liftSubject(color, into: alpha, w, h)
    }

    // Soft eye holes (CoreGraphics draws with the origin bottom-left).
    let eyeGap = hypot((right.x - left.x) * CGFloat(w), (right.y - left.y) * CGFloat(h))
    for eye in eyeHoles ? [left, right] : [] {
      let cx = eye.x * CGFloat(w), cy = (1 - eye.y) * CGFloat(h)
      for step in 0..<8 {
        let k = 1.3 - CGFloat(step) * 0.05
        let ew = eyeGap * 0.46 * k, eh = eyeGap * 0.26 * k
        opacityContext.setFillColor(gray: 1 - CGFloat(step + 1) / 8, alpha: 1)
        opacityContext.fillEllipse(in: CGRect(x: cx - ew / 2, y: cy - eh / 2, width: ew, height: eh))
      }
    }

    // Transparent rim: the texture repeats its edge pixels beyond the art, so make them clear.
    let rim = 3
    for y in 0..<h {
      for x in 0..<w where x < rim || y < rim || x >= w - rim || y >= h - rim { alpha[y * w + x] = 0 }
    }
    guard var opacity = opacityContext.makeImage() else { return nil }

    var total = 0
    for i in 0..<(w * h) { total += Int(alpha[i]) }

    // A lifted subject: crop to it (plus a clear margin), so it fills the card it is drawn on.
    var out = color, cw = w, ch = h
    if lifted, let box = solidBox(alpha, w, h) {
      let pad = max(4, Int(Double(max(box.width, box.height)) * 0.04))
      let crop = box.insetBy(dx: -CGFloat(pad), dy: -CGFloat(pad)).intersection(CGRect(x: 0, y: 0, width: w, height: h))
      if let c = color.cropping(to: crop), let o = opacity.cropping(to: crop) {
        out = c; opacity = o; cw = c.width; ch = c.height
        // Eye points are normalized to the whole picture: re-measure them in the cropped one.
        func inCrop(_ p: CGPoint) -> CGPoint {
          CGPoint(x: (p.x * CGFloat(w) - crop.minX) / CGFloat(cw), y: (p.y * CGFloat(h) - crop.minY) / CGFloat(ch))
        }
        left = inCrop(left); right = inCrop(right)
      }
    }

    guard let colorPNG = png(out), let opacityPNG = png(opacity) else { return nil }
    return ArtMask(width: cw, height: ch, leftEye: left, rightEye: right, foundFace: foundFace,
                   colorPNG: colorPNG, opacityPNG: opacityPNG, solid: Double(total) / Double(cw * ch * 255))
  }

  // When the picture's edge is one plain colour, that colour becomes clear wherever it reaches from
  // the edge, fading over a narrow band so the edges stay soft (the same colour inside the object
  // stays; a worn mask's eye holes are cut separately). False when the edge isn't plain.
  private static func keyPlainBackground(_ rgba: UnsafeMutablePointer<UInt8>, into alpha: UnsafeMutablePointer<UInt8>,
                                         _ w: Int, _ h: Int) -> Bool {
    let edge = max(2, min(w, h) / 50)
    var border: [SIMD3<Float>] = []
    for y in stride(from: 0, to: h, by: 2) {
      for x in stride(from: 0, to: w, by: 2) where x < edge || y < edge || x >= w - edge || y >= h - edge {
        let i = (y * w + x) * 4
        border.append([Float(rgba[i]), Float(rgba[i + 1]), Float(rgba[i + 2])])
      }
    }
    guard border.count > 20 else { return false }
    let background = border.reduce(SIMD3<Float>(repeating: 0), +) / Float(border.count)
    let spread = border.map { simd_distance($0, background) }.sorted()
    // Plain: nearly all of the edge is that colour.
    guard spread[Int(Float(spread.count - 1) * 0.9)] < 28 else { return false }
    // How far from the background still counts as background. Capped: a few bright edge pixels (a
    // thin white line along one side of a cut-out) must not make every colour count as background.
    let clear = max(10, min(spread[Int(Float(spread.count - 1) * 0.97)], 36) + 4)
    let solid = clear + 26
    var distance = [Float](repeating: 0, count: w * h)
    for i in 0..<(w * h) {
      let c = SIMD3<Float>(Float(rgba[i * 4]), Float(rgba[i * 4 + 1]), Float(rgba[i * 4 + 2]))
      distance[i] = simd_distance(c, background)
    }
    // Only background reached from the picture's edge goes: the same colour painted inside the
    // object (the black on a mask) stays. Filled outward through every pixel close to that colour.
    var outside = [Bool](repeating: false, count: w * h)
    var queue: [Int] = []
    queue.reserveCapacity(w * h / 4)
    for y in 0..<h {
      for x in 0..<w where x == 0 || y == 0 || x == w - 1 || y == h - 1 {
        let i = y * w + x
        if distance[i] < solid, !outside[i] { outside[i] = true; queue.append(i) }
      }
    }
    var head = 0
    while head < queue.count {
      let i = queue[head]; head += 1
      let x = i % w, y = i / w
      for (nx, ny) in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)] where nx >= 0 && ny >= 0 && nx < w && ny < h {
        let n = ny * w + nx
        if !outside[n], distance[n] < solid { outside[n] = true; queue.append(n) }
      }
    }
    var kept = 0
    for i in 0..<(w * h) {
      let d = distance[i]
      let a: Float = !outside[i] ? 1 : d <= clear ? 0 : (d - clear) / (solid - clear)
      alpha[i] = UInt8(Float(alpha[i]) * a)
      if alpha[i] > 128 { kept += 1 }
    }
    // Something must be left (a picture that is all background isn't a cut-out).
    return kept > w * h / 100
  }

  // Multiplies the opacity by Vision's foreground mask (all subjects). Unchanged when none is found.
  // The pixels (origin top-left) where the opacity is clearly solid.
  private static func solidBox(_ alpha: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int) -> CGRect? {
    var x0 = w, y0 = h, x1 = -1, y1 = -1
    for y in 0..<h {
      for x in 0..<w where alpha[y * w + x] > 24 {
        x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
      }
    }
    return x1 >= x0 ? CGRect(x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1) : nil
  }

  @discardableResult
  private static func liftSubject(_ image: CGImage, into alpha: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int) -> Bool {
    guard #available(iOS 17.0, macOS 14.0, *) else { return false }
    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    guard (try? handler.perform([request])) != nil, let result = request.results?.first,
          !result.allInstances.isEmpty,
          let mask = try? result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler),
          CVPixelBufferGetWidth(mask) == w, CVPixelBufferGetHeight(mask) == h
    else { return false }
    CVPixelBufferLockBaseAddress(mask, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(mask) else { return false }
    let row = CVPixelBufferGetBytesPerRow(mask)
    let isFloat = CVPixelBufferGetPixelFormatType(mask) == kCVPixelFormatType_OneComponent32Float
    for y in 0..<h {
      let line = base.advanced(by: y * row)
      for x in 0..<w {
        let v: Float = isFloat ? line.load(fromByteOffset: x * 4, as: Float.self)
                               : Float(line.load(fromByteOffset: x, as: UInt8.self)) / 255
        alpha[y * w + x] = UInt8(Float(alpha[y * w + x]) * min(max(v, 0), 1))
      }
    }
    return true
  }

  private static func png(_ image: CGImage) -> Data? {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(destination, image, nil)
    return CGImageDestinationFinalize(destination) ? data as Data : nil
  }
}
