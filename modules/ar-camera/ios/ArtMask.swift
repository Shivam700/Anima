import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision
import simd

// MediaPipe's face mesh (468 points, from Google's canonical face model): where each point sits on
// a face (eye midpoint 0, eye distance 1, y down) and how they join into triangles.
struct MeshTemplate: Decodable {
  let canonical: [[Float]]
  let triangles: [[UInt32]]
}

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
  // whole: a painting worn as it is, over the whole face: nothing is cut out of it. `face` finds the
  // mesh points of a face painted in it (pixels, from the top left), which is then worn feature for
  // feature: its nose on the nose, its mouth on the mouth.
  static func make(from data: Data, maxSide: Int = 1024, eyeHoles: Bool = true, lift: Bool = false, whole: Bool = false,
                   face: ((CGImage) -> (points: [CGPoint], template: MeshTemplate)?)? = nil) -> ArtMask? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,  // apply the photo's rotation
      kCGImageSourceThumbnailMaxPixelSize: maxSide,
    ]
    guard var picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    var painted: (left: CGPoint, right: CGPoint)?
    if whole, let found = face?(picture), let front = facingFront(picture, found.points, found.template) {
      picture = front.image
      painted = (front.left, front.right)
    }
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
    if whole {
      // No face in it: as large as fits while still covering the face, down to the chin.
      let gap = min(CGFloat(w) / 2.6, CGFloat(h) / 3.3), y = 0.5 - 0.45 * gap / CGFloat(h)
      left = CGPoint(x: 0.5 - gap / 2 / CGFloat(w), y: y)
      right = CGPoint(x: 0.5 + gap / 2 / CGFloat(w), y: y)
    }
    let faces = VNDetectFaceLandmarksRequest()
    if let painted {
      (left, right) = painted
      foundFace = true
    } else {
      try? VNImageRequestHandler(cgImage: color, options: [:]).perform([faces])
    }
    // In a painting only a clear face counts: Vision also sees faces in hills (0.74; a real portrait 0.92).
    if let face = faces.results?.max(by: { $0.boundingBox.width < $1.boundingBox.width }),
       !whole || (face.landmarks?.confidence ?? 0) > 0.85,
       let a = face.landmarks?.leftPupil ?? face.landmarks?.leftEye,
       let b = face.landmarks?.rightPupil ?? face.landmarks?.rightEye {
      func centre(_ region: VNFaceLandmarkRegion2D) -> CGPoint {
        let points = region.pointsInImage(imageSize: CGSize(width: w, height: h))
        let n = CGFloat(max(points.count, 1))
        return CGPoint(x: points.map(\.x).reduce(0, +) / n / CGFloat(w),
                       y: 1 - points.map(\.y).reduce(0, +) / n / CGFloat(h))
      }
      let p = centre(a), q = centre(b)
      let level = abs(p.y - q.y) * CGFloat(h) < abs(p.x - q.x) * CGFloat(w) * 0.35
      if abs(p.x - q.x) > 0.03, level || !whole {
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
        // (Smaller in a painting: less skin shows round the eyes.)
        let ew = eyeGap * (whole ? 0.4 : 0.46) * k, eh = eyeGap * (whole ? 0.2 : 0.26) * k
        opacityContext.setFillColor(gray: 1 - CGFloat(step + 1) / 8, alpha: 1)
        opacityContext.fillEllipse(in: CGRect(x: cx - ew / 2, y: cy - eh / 2, width: ew, height: eh))
      }
    }

    // Transparent rim: the texture repeats its edge pixels beyond the art, so make them clear.
    // (A whole painting covers the face to its edge, so there the repeating is wanted.)
    let rim = 3
    for y in 0..<h where !whole {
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

  // A painted face turned to look straight ahead, laid out as MediaPipe's own face: every piece of it
  // is drawn where that piece belongs on any face. The side turned away from the painter is the near
  // side, mirrored. Around it, the rest of the painting. Also: where its eyes end up (normalized).
  static func facingFront(_ picture: CGImage, _ points: [CGPoint], _ template: MeshTemplate) -> (image: CGImage, left: CGPoint, right: CGPoint)? {
    let unit: CGFloat = 270  // pixels between the eyes
    let side: CGFloat = 1.7, up: CGFloat = 1.5, down: CGFloat = 2.3  // how much is kept round them
    let w = Int(2 * side * unit), h = Int((up + down) * unit)
    let whole = CGRect(x: 0, y: 0, width: w, height: h)
    let count = template.canonical.count
    guard points.count >= count, count > 386, let srgb = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                  space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return nil }
    let from = Array(points.prefix(count))
    let to = template.canonical.map { CGPoint(x: (CGFloat($0[0]) + side) * unit, y: (CGFloat($0[1]) + up) * unit) }
    let triangles = template.triangles.map { $0.map(Int.init) }

    // From here on y goes down, as in the points.
    context.translateBy(x: 0, y: CGFloat(h))
    context.scaleBy(x: 1, y: -1)
    context.interpolationQuality = .medium
    func draw(_ map: CGAffineTransform) {
      context.concatenate(map)
      context.translateBy(x: 0, y: CGFloat(picture.height))
      context.scaleBy(x: 1, y: -1)
      context.draw(picture, in: CGRect(x: 0, y: 0, width: picture.width, height: picture.height))
    }

    // Beyond the painting's edges: its average colour (unless it is a cut-out).
    var average = [UInt8](repeating: 0, count: 4)
    average.withUnsafeMutableBytes { bytes in
      let one = CGContext(data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                          space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      one?.interpolationQuality = .medium
      one?.draw(picture, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    }
    if average[3] > 250 {
      context.setFillColor(red: CGFloat(average[0]) / 255, green: CGFloat(average[1]) / 255, blue: CGFloat(average[2]) / 255, alpha: 1)
      context.fill(whole)
    }

    // Beneath: the painting as it is, moved, turned and scaled so its face lies on the new one.
    func middle(_ p: [CGPoint]) -> CGPoint {
      CGPoint(x: p.map(\.x).reduce(0, +) / CGFloat(p.count), y: p.map(\.y).reduce(0, +) / CGFloat(p.count))
    }
    let a = middle(from), b = middle(to)
    var along: CGFloat = 0, across: CGFloat = 0, size: CGFloat = 0
    for (p, q) in zip(from, to) {
      let px = p.x - a.x, py = p.y - a.y, qx = q.x - b.x, qy = q.y - b.y
      along += px * qx + py * qy
      across += px * qy - py * qx
      size += px * px + py * py
    }
    guard size > 1 else { return nil }
    let c = along / size, s = across / size
    context.saveGState()
    draw(CGAffineTransform(a: c, b: s, c: -s, d: c, tx: b.x - c * a.x + s * a.y, ty: b.y - s * a.x - c * a.y))
    context.restoreGState()

    // One triangle of the painting, where it belongs. Drawn a touch larger, so no seams show.
    func area(_ t: [CGPoint]) -> CGFloat { (t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[2].x - t[0].x) * (t[1].y - t[0].y) }
    func piece(_ p: [CGPoint], _ q: [CGPoint]) {
      let d = area(p)
      guard abs(d) > 0.01 else { return }
      func row(_ v0: CGFloat, _ v1: CGFloat, _ v2: CGFloat) -> (CGFloat, CGFloat, CGFloat) {
        let kx = ((v1 - v0) * (p[2].y - p[0].y) - (v2 - v0) * (p[1].y - p[0].y)) / d
        let ky = ((v2 - v0) * (p[1].x - p[0].x) - (v1 - v0) * (p[2].x - p[0].x)) / d
        return (kx, ky, v0 - kx * p[0].x - ky * p[0].y)
      }
      let x = row(q[0].x, q[1].x, q[2].x), y = row(q[0].y, q[1].y, q[2].y)
      let m = middle(q)
      context.saveGState()
      context.beginPath()
      context.addLines(between: q.map { v in
        let l = max(hypot(v.x - m.x, v.y - m.y), 0.01), k = 1 + 1 / l
        return CGPoint(x: m.x + (v.x - m.x) * k, y: m.y + (v.y - m.y) * k)
      })
      context.closePath()
      context.clip()
      draw(CGAffineTransform(a: x.0, b: y.0, c: x.1, d: y.1, tx: x.2, ty: y.2))
      context.restoreGState()
    }
    context.setShouldAntialias(false)

    // A band round the face, carried on outward: the phone's face mesh reaches a little further.
    var uses: [[Int]: Int] = [:]
    for t in triangles { for (i, j) in [(0, 1), (1, 2), (2, 0)] { uses[[t[i], t[j]].sorted(), default: 0] += 1 } }
    let rim = uses.filter { $0.value == 1 }.map(\.key)
    let rimPoints = Array(Set(rim.flatMap { $0 }))
    guard !rimPoints.isEmpty else { return nil }
    let fromMiddle = middle(rimPoints.map { from[$0] }), toMiddle = middle(rimPoints.map { to[$0] })
    func outward(_ p: CGPoint, _ m: CGPoint) -> CGPoint { CGPoint(x: m.x + (p.x - m.x) * 1.18, y: m.y + (p.y - m.y) * 1.18) }
    for e in rim {
      let p = e.map { from[$0] }, q = e.map { to[$0] }
      let P = p.map { outward($0, fromMiddle) }, Q = q.map { outward($0, toMiddle) }
      piece([p[0], p[1], P[1]], [q[0], q[1], Q[1]])
      piece([p[0], P[1], P[0]], [q[0], Q[1], Q[0]])
    }
    for t in triangles { piece(t.map { from[$0] }, t.map { to[$0] }) }

    // How much of each half of the face the painter saw.
    var seen: (left: CGFloat, right: CGFloat) = (0, 0)
    for t in triangles {
      let size = abs(area(t.map { from[$0] }))
      if middle(t.map { to[$0] }).x < CGFloat(w) / 2 { seen.left += size } else { seen.right += size }
    }
    let less = min(seen.left, seen.right), more = max(seen.left, seen.right)
    if more > 0, less / more < 0.8, let sofar = context.makeImage(),
       let mask = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                            space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue),
       let fade = CGGradient(colorSpace: CGColorSpaceCreateDeviceGray(),
                             colorComponents: [0, 1, 0.16, 1, 0.5, 1, 0.84, 1, 1, 1], locations: [0, 0.25, 0.5, 0.75, 1], count: 5) {
      let out: CGFloat = seen.left < seen.right ? -1 : 1, centre = CGFloat(w) / 2
      mask.drawLinearGradient(fade, start: CGPoint(x: centre + out * 0.3 * unit, y: 0), end: CGPoint(x: centre + out * 0.75 * unit, y: 0),
                              options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
      if let soft = mask.makeImage() {
        context.saveGState()
        context.clip(to: whole, mask: soft)
        // Mirrored left to right; the image itself is drawn from the bottom up.
        context.translateBy(x: CGFloat(w), y: CGFloat(h))
        context.scaleBy(x: -1, y: -1)
        context.draw(sofar, in: whole)
        context.restoreGState()
      }
    }

    guard let image = context.makeImage() else { return nil }
    // The middle of each eye: between its corners.
    func eye(_ i: Int, _ j: Int) -> CGPoint { CGPoint(x: (to[i].x + to[j].x) / 2 / CGFloat(w), y: (to[i].y + to[j].y) / 2 / CGFloat(h)) }
    return (image, eye(33, 133), eye(362, 263))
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
