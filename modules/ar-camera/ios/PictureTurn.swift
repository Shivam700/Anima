import ARKit
import ImageIO

// How to turn the camera's picture so that people in it stand upright, by gravity: the phone is often
// held sideways while the app stays in portrait, and a person lying on their side in the picture is
// found badly or not at all.
// The answer is as RearFace.orientation's, never mirrored, so RearFace.toBuffer still maps points
// back. Keep one for each tracker and ask it on one thread: it remembers its last answer, so the
// picture doesn't flip back and forth near 45 degrees or with the phone lying flat.
struct PictureTurn {
  private var last: CGImagePropertyOrientation?

  // display: the frame's display transform, for the first answer when gravity can't tell.
  mutating func orientation(frame: ARFrame, display: CGAffineTransform) -> CGImagePropertyOrientation {
    let turn = Self.byGravity(frame.camera, last: last) ?? last ?? RearFace.orientation(display)
    last = turn
    return turn
  }

  // Which side of the picture is up: where two points one above the other land in it.
  private static func byGravity(_ camera: ARCamera, last: CGImagePropertyOrientation?) -> CGImagePropertyOrientation? {
    let m = camera.transform
    let eye = SIMD3<Float>(m.columns.3.x, m.columns.3.y, m.columns.3.z)
    let ahead = -SIMD3<Float>(m.columns.2.x, m.columns.2.y, m.columns.2.z)
    let sky = SIMD3<Float>(0, 1, 0)
    // Looking almost straight up or down, there is no up in the picture.
    guard simd_length(sky - ahead * simd_dot(sky, ahead)) > 0.35 else { return nil }
    // In the picture's own pixels, from its top left.
    let low = camera.projectPoint(eye + ahead, orientation: .landscapeRight, viewportSize: camera.imageResolution)
    let high = camera.projectPoint(eye + ahead + sky * 0.1, orientation: .landscapeRight, viewportSize: camera.imageResolution)
    let dx = high.x - low.x, dy = high.y - low.y
    guard dx.isFinite, dy.isFinite, abs(dx) + abs(dy) > 0 else { return nil }
    let sideways = abs(dx) > abs(dy)
    let turn: CGImagePropertyOrientation = sideways ? (dx < 0 ? .right : .left) : (dy < 0 ? .up : .down)
    // Near 45 degrees, stay with the last answer.
    if let last, last != turn, max(abs(dx), abs(dy)) < 1.3 * min(abs(dx), abs(dy)) { return last }
    return turn
  }
}
