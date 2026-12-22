import ARKit
import RealityKit
import simd

// Where the person's body is, from whichever tracker is in use. What is worn on the body reads only
// this, so the tracker can be swapped (Apple's Vision and ARKit now; MediaPipe or another later)
// without touching it.
struct TrackedBody {
  // In the world, metres. A joint that isn't tracked is left out.
  var joints: [AvatarRig.Key: SIMD3<Float>]
  // The tracked face (front camera only).
  var head: AvatarRig.HeadPose?
  var at: TimeInterval
}

protocol BodyTracker: AnyObject {
  // Called on the main thread each time the body is placed.
  var onBody: ((TrackedBody) -> Void)? { get set }
}

extension FireAvatar: BodyTracker {}
