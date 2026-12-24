import ARKit
import RealityKit
import Vision

// One picture from the camera, and where its points are on the screen.
// Vision is given it turned upright, and gives points from 0 to 1 from the bottom left of the turned picture.
struct Picture {
  let buffer: CVPixelBuffer
  let size: CGSize  // of the camera's own picture, in pixels
  let focal: Float
  let turn: CGImagePropertyOrientation
  let display: CGAffineTransform
  let view: CGSize
  // The view shows the camera's own picture flipped: then Vision's sides are the other way round here.
  let flipped: Bool

  // Main thread. Doesn't keep the frame: ARKit has only a few.
  init(_ frame: ARFrame, in arView: ARView) {
    buffer = frame.capturedImage
    size = frame.camera.imageResolution
    focal = Float(frame.camera.intrinsics[0][0])
    turn = Self.turn(for: frame.camera)
    view = arView.bounds.size
    let orientation = arView.window?.windowScene?.interfaceOrientation ?? .portrait
    display = frame.displayTransform(for: orientation, viewportSize: view)
    flipped = display.a * display.d - display.b * display.c < 0
  }

  // A point Vision found, on the screen.
  func onScreen(_ p: CGPoint) -> CGPoint {
    let q = Self.unturn(p, turn)
    let n = CGPoint(x: q.x, y: 1 - q.y).applying(display)
    return CGPoint(x: n.x * view.width, y: n.y * view.height)
  }

  // A point of the upright picture (0-1, from the top left) in the view (the same), and the way back.
  func fromUpright(_ p: CGPoint) -> CGPoint {
    let q = Self.unturn(CGPoint(x: p.x, y: 1 - p.y), turn)
    return CGPoint(x: q.x, y: 1 - q.y).applying(display)
  }
  var uprightFromView: CGAffineTransform {
    let o = fromUpright(.zero), x = fromUpright(CGPoint(x: 1, y: 0)), y = fromUpright(CGPoint(x: 0, y: 1))
    return CGAffineTransform(a: x.x - o.x, b: x.y - o.y, c: y.x - o.x, d: y.y - o.y, tx: o.x, ty: o.y).inverted()
  }

  // How the camera's picture must be turned for people to stand upright in it, whichever way the phone
  // is held: Vision finds hands best that way up.
  static func turn(for camera: ARCamera) -> CGImagePropertyOrientation {
    // The world's up along the picture's own axes: x to its right, y to its top.
    let up = SIMD2(camera.transform.columns.0.y, camera.transform.columns.1.y)
    if abs(up.x) > abs(up.y) { return up.x > 0 ? .left : .right }
    return up.y >= 0 ? .up : .down
  }

  // A joint Vision found in the turned picture, back in the camera's own picture (from its bottom left).
  static func unturn(_ p: CGPoint, _ turn: CGImagePropertyOrientation) -> CGPoint {
    switch turn {
    case .down: return CGPoint(x: 1 - p.x, y: 1 - p.y)
    case .right: return CGPoint(x: 1 - p.y, y: p.x)
    case .left: return CGPoint(x: p.y, y: 1 - p.x)
    default: return p
    }
  }

  // And the other way round.
  static func turned(_ q: CGPoint, _ turn: CGImagePropertyOrientation) -> CGPoint {
    switch turn {
    case .down: return CGPoint(x: 1 - q.x, y: 1 - q.y)
    case .right: return CGPoint(x: q.y, y: 1 - q.x)
    case .left: return CGPoint(x: 1 - q.y, y: q.x)
    default: return q
    }
  }

  // Which way is up in the real world, on the screen (length 1): the phone is often held sideways
  // while the picture stays upright.
  static func sky(in arView: ARView) -> CGPoint {
    let up = arView.cameraTransform.rotation.inverse.act([0, 1, 0])  // the camera's own axes
    guard let ahead = arView.ray(through: CGPoint(x: arView.bounds.midX, y: arView.bounds.midY)),
          simd_length(SIMD2(up.x, up.y)) > 0.2 else { return CGPoint(x: 0, y: -1) }  // pointed at the sky or floor
    let at = ahead.origin + simd_normalize(ahead.direction) * 0.5
    guard let a = arView.project(at), let b = arView.project(at + [0, 0.05, 0]) else { return CGPoint(x: 0, y: -1) }
    let length = hypot(b.x - a.x, b.y - a.y)
    return length > 1 ? CGPoint(x: (b.x - a.x) / length, y: (b.y - a.y) / length) : CGPoint(x: 0, y: -1)
  }
}
