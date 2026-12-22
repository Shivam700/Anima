import ARKit
import CoreGraphics
import Foundation
import Vision

// Another person's face, seen by the back camera (ARKit's 3D face tracking only works with the
// front TrueDepth camera). Apple's face landmarks (Vision) give the outline, brows, eyes, nose and
// lips; the forehead is added above the brows. A template (face-template.json, made from a
// front-facing photo) says where each point sits on a face and how they join into triangles,
// which gives every point a fixed place on the artwork.
struct FaceTemplate: Decodable {
  struct Synthetic: Decodable {
    let from: Int
    let rise: Float  // eye-distances above the brow point
  }
  let regions: [String]
  let counts: [Int]
  let synthetic: [Synthetic]
  let canonical: [[Float]]  // eye midpoint = 0, eye distance = 1, y down
  let triangles: [[UInt32]]

  static func load(from url: URL) -> FaceTemplate? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(FaceTemplate.self, from: data)
  }
}

enum RearFace {
  // How to turn the camera buffer upright for Vision, from ARKit's display transform: which side of
  // the buffer is at the top of the screen. (Asked this way round, a display transform that also
  // mirrors, as a selfie view does, can't give an upside-down picture.)
  static func orientation(_ display: CGAffineTransform) -> CGImagePropertyOrientation {
    let toBuffer = display.inverted()
    let a = CGPoint(x: 0.5, y: 0.5).applying(toBuffer), b = CGPoint(x: 0.5, y: 0.4).applying(toBuffer)
    let dx = b.x - a.x, dy = b.y - a.y
    if abs(dx) > abs(dy) { return dx < 0 ? .right : .left }
    return dy < 0 ? .up : .down
  }

  // Vision point (upright image, normalized, origin bottom-left) -> camera buffer (normalized,
  // origin top-left), the space ARKit's display transform takes.
  static func toBuffer(_ p: CGPoint, _ o: CGImagePropertyOrientation) -> CGPoint {
    let ux = p.x, uy = 1 - p.y
    switch o {
    case .right: return CGPoint(x: uy, y: 1 - ux)
    case .left: return CGPoint(x: 1 - uy, y: ux)
    case .down: return CGPoint(x: 1 - ux, y: 1 - uy)
    default: return CGPoint(x: ux, y: uy)
    }
  }

  // The face's points in buffer pixels, in template order (forehead points included), or nil.
  static func points(_ face: VNFaceObservation, template: FaceTemplate, orientation: CGImagePropertyOrientation,
                     bufferSize: CGSize) -> [CGPoint]? {
    guard let lm = face.landmarks else { return nil }
    let lookup: [String: VNFaceLandmarkRegion2D?] = [
      "faceContour": lm.faceContour, "leftEyebrow": lm.leftEyebrow, "rightEyebrow": lm.rightEyebrow,
      "leftEye": lm.leftEye, "rightEye": lm.rightEye, "nose": lm.nose, "outerLips": lm.outerLips,
    ]
    var out: [CGPoint] = []
    for (name, count) in zip(template.regions, template.counts) {
      guard let region = lookup[name] ?? nil, region.pointCount == count else { return nil }
      // normalizedPoints are relative to the face box; map to the whole (upright) image.
      let box = face.boundingBox
      for p in region.normalizedPoints {
        let upright = CGPoint(x: box.minX + p.x * box.width, y: box.minY + p.y * box.height)
        let b = toBuffer(upright, orientation)
        out.append(CGPoint(x: b.x * bufferSize.width, y: b.y * bufferSize.height))
      }
    }
    // Forehead: above each brow point, "up" being from the mouth toward the eyes.
    let eyes = centre(of: "leftEye", "rightEye", in: out, template: template)
    let mouth = centre(of: "outerLips", in: out, template: template)
    let gap = eyeGap(out, template: template)
    var up = CGPoint(x: eyes.x - mouth.x, y: eyes.y - mouth.y)
    let length = max(hypot(up.x, up.y), 1)
    up = CGPoint(x: up.x / length, y: up.y / length)
    for s in template.synthetic {
      let base = out[s.from]
      out.append(CGPoint(x: base.x + up.x * CGFloat(s.rise) * gap, y: base.y + up.y * CGFloat(s.rise) * gap))
    }
    return out
  }

  // Apple's face detector misses faces that are small in the picture (a friend a few metres away),
  // but finds them when it looks at part of the picture. So: look around the face found last time;
  // otherwise, in turn, the whole picture, the middle, and the centre. Normalized, upright image,
  // origin bottom-left (Vision's regionOfInterest). Results still come back in whole-picture terms.
  static let searchRegions = [
    CGRect(x: 0, y: 0, width: 1, height: 1),
    CGRect(x: 0.15, y: 0.2, width: 0.7, height: 0.6),
    CGRect(x: 0.25, y: 0.3, width: 0.5, height: 0.4),
  ]

  static func regions(last: CGRect?, attempt: Int) -> [CGRect] {
    var list: [CGRect] = []
    if let last { list.append(around(last)) }
    list.append(searchRegions[attempt % searchRegions.count])
    return list
  }

  // The area around a face box, three times its size (the face moves between frames).
  static func around(_ box: CGRect) -> CGRect {
    let side = max(box.width, box.height) * 3
    let w = min(1, max(side, 0.25)), h = min(1, max(side, 0.25))
    let x = min(max(box.midX - w / 2, 0), 1 - w), y = min(max(box.midY - h / 2, 0), 1 - h)
    return CGRect(x: x, y: y, width: w, height: h)
  }

  // Runs the search with `detect` (one Vision pass over a region); returns the biggest face.
  static func find(last: CGRect?, attempt: Int, detect: (CGRect) -> [VNFaceObservation]) -> VNFaceObservation? {
    for region in regions(last: last, attempt: attempt) {
      let faces = detect(region).filter { $0.landmarks?.faceContour != nil }
      if let face = faces.max(by: { $0.boundingBox.width < $1.boundingBox.width }) { return face }
    }
    return nil
  }

  static func indices(of name: String, template: FaceTemplate) -> Range<Int> {
    var start = 0
    for (n, c) in zip(template.regions, template.counts) {
      if n == name { return start..<(start + c) }
      start += c
    }
    return 0..<0
  }

  static func centre(of names: String..., in points: [CGPoint], template: FaceTemplate) -> CGPoint {
    let idx = names.flatMap { Array(indices(of: $0, template: template)) }
    let n = CGFloat(max(idx.count, 1))
    return CGPoint(x: idx.map { points[$0].x }.reduce(0, +) / n, y: idx.map { points[$0].y }.reduce(0, +) / n)
  }

  static func eyeGap(_ points: [CGPoint], template: FaceTemplate) -> CGFloat {
    let l = centre(of: "leftEye", in: points, template: template), r = centre(of: "rightEye", in: points, template: template)
    return max(hypot(l.x - r.x, l.y - r.y), 1)
  }
}
