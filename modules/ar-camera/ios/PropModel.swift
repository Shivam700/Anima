import RealityKit
import UIKit
import simd

// The built-in 3D props (assets/prop-*.usdz, made by scripts/props/build.py), asked for as "model:mug",
// or "model:mug#tint=2F6BFF" for a colour. Life size, in metres. The origin is where the hand grips it,
// y is up (out of the thumb's side of the fist), and the rest of a mug, or a knife's edge, is toward -x.
struct PropModel {
  let entity: Entity
  let grip: PropGrip
  // From the origin: the middle of its bottom, to stand it on something, and its own middle.
  let bottom: SIMD3<Float>, middle: SIMD3<Float>
  let worn: Bool  // goes round the head (a crown)

  static func isModel(_ thing: String) -> Bool { thing.hasPrefix("model:") }

  private static var loaded: [String: Entity] = [:]
  // The parts of each that take a colour.
  private static let tinted = ["body", "handle", "loop", "neck", "grip", "band", "ring"]

  static func make(_ thing: String) -> PropModel? {
    guard isModel(thing) else { return nil }
    let parts = thing.dropFirst("model:".count).components(separatedBy: "#tint=")
    let name = parts[0]
    if loaded[name] == nil {
      guard let bundle = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle"),
            let url = Bundle(url: bundle)?.url(forResource: "prop-" + name, withExtension: "usdz"),
            let read = try? Entity.load(contentsOf: url) else { return nil }
      loaded[name] = read
    }
    guard let copy = loaded[name]?.clone(recursive: true) else { return nil }
    // In a holder: the file's own top may be turned.
    let entity = Entity()
    entity.addChild(copy)
    bothSides(entity)
    if parts.count > 1, let color = color(parts[1]) { tint(entity, color, false) }
    let box = entity.visualBounds(relativeTo: nil)
    var grip = PropGrip.plain(aspect: 1)
    grip.at = .zero
    switch name {
    case "mug": grip.kind = .handle
    case "scissors": grip.kind = .along
    case "crown": grip.kind = .middle
    default: grip.kind = .tool
    }
    return PropModel(entity: entity, grip: grip, bottom: [box.center.x, box.min.y, box.center.z], middle: box.center, worn: name == "crown")
  }

  // The inside of a mug shows too: RealityKit leaves out what faces away.
  private static func bothSides(_ entity: Entity) {
    if let model = entity as? ModelEntity, var look = model.model {
      look.materials = look.materials.map { (given: any RealityKit.Material) -> any RealityKit.Material in
        guard var material = given as? PhysicallyBasedMaterial else { return given }
        material.faceCulling = .none
        return material
      }
      model.model = look
    }
    for child in entity.children { bothSides(child) }
  }

  private static func tint(_ entity: Entity, _ color: UIColor, _ inside: Bool) {
    let takes = inside || tinted.contains { entity.name.hasPrefix($0) }
    if takes, let model = entity as? ModelEntity, var look = model.model {
      look.materials = look.materials.map { (given: any RealityKit.Material) -> any RealityKit.Material in
        guard var material = given as? PhysicallyBasedMaterial else { return given }
        material.baseColor = .init(tint: color)
        return material
      }
      model.model = look
    }
    for child in entity.children { tint(child, color, takes) }
  }

  private static func color(_ hex: String) -> UIColor? {
    guard hex.count == 6, let n = Int(hex, radix: 16) else { return nil }
    return UIColor(red: CGFloat(n >> 16) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
  }
}
