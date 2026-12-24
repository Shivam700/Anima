import ARKit
import Combine
import CoreImage.CIFilterBuiltins
import RealityKit
import UIKit

// "plum": the head of Plum, a furry character of our own, worn over the person's whole head. ARKit's
// face gives its place and turn, and the face's expressions move Plum's mouth, eyes, lids and brows.
//
// The model (assets/plum-head.usdz, made by scripts/plum/build.py) is one skinned mesh. Its fur is 8
// copies of the skin, each a little further out and cut away where its hairs are shorter: ordinary
// materials with an opacity threshold, no shader.
//
// It is any other character too (`wear`): the same head with other ears (assets/head-<ears>.usdz), its fur
// colored here from a Look.
//
// Everything is worked out in the head's own space, so it sits right however the phone is held.
final class PlumHead {
  private weak var arView: ARView?
  private let root = AnchorEntity(world: .zero)
  private let head = Entity()
  private let key = DirectionalLight()
  private var model: ModelEntity?
  private var loading: AnyCancellable?
  private var shade: Entity?
  // What was asked for last: a Look as JSON, or empty for Plum. nil: nothing yet.
  private var wanted: String?
  private var shape = Ears.plum

  private var joints: [String: Int] = [:]
  private var rest: [Transform] = []

  private var shown = false
  private var shownAt: TimeInterval = 0
  private var seenAt: TimeInterval = 0
  private var mood: [ARFaceAnchor.BlendShapeLocation: Float] = [:]
  private var last: (turn: simd_quatf, place: SIMD3<Float>, time: TimeInterval)?
  // While ARKit has no face (`follow`): when it last had one, the head and the body's idea of it at that
  // moment, and what is left of the jump back once the face is found again.
  private var faceAt: TimeInterval = 0
  private var lost: (turn: simd_quatf, place: SIMD3<Float>, bodyTurn: simd_quatf, bodyPlace: SIMD3<Float>)?
  private var jump: (turn: simd_quatf, place: SIMD3<Float>, since: TimeInterval)?
  private var ears = (left: Spring(stiffness: 170, damping: 11), right: Spring(stiffness: 150, damping: 10))

  // For the dev stats.
  private(set) var status = "loading"

  // Where a fire on top of the head has its middle, in the face's space.
  static let crown: SIMD3<Float> = [0, 0.245, -0.03]

  // Where things worn on parts of the head go (BodyPins): in the model's centimetres from the middle
  // of Plum's head, just clear of the fur. `fire`, `card`: the usual sizes there, as in BodyPins.
  static let parts: [String: (at: SIMD3<Float>, fire: Float, card: Float)] = [
    "head": ([0, 15.3, -1.3], 2.2, 0.26),  // stands here, between the horns
    "forehead": ([0, 6.5, 15.5], 1, 0.1),
    "eyes": ([0, -1, 16], 1.2, 0.23),
    "leftEye": ([6.7, -1, 15], 0.8, 0.09), "rightEye": ([-6.7, -1, 15], 0.8, 0.09),
    "nose": ([0, -4.3, 17], 0.7, 0.07),
    "mouth": ([0, -7.6, 16.8], 0.9, 0.11),
    "chin": ([0, -11.5, 14.5], 0.9, 0.11),
    "leftCheek": ([11, -7, 14.3], 0.8, 0.08), "rightCheek": ([-11, -7, 14.3], 0.8, 0.08),
    "leftEar": ([17.5, 13.5, 1.5], 1.1, 0.12), "rightEar": ([-17.5, 13.5, 1.5], 1.1, 0.12),
  ]

  // A character: which ears, eyes and colors (src/features/avatar/characters.ts). A mark without a color isn't there.
  private struct Look {
    let ears: String, eyes: String, horns: Bool, colors: [String: String]

    init?(_ json: String) {
      guard let given = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any], given["fur"] is String else { return nil }
      ears = given["ears"] as? String ?? "round"
      eyes = given["eyes"] as? String ?? "brown"
      horns = given["horns"] as? Bool ?? false
      colors = given.compactMapValues { $0 as? String }
    }
  }

  // Where the left ear turns, and where a thing worn on it goes: `ear_joints` in build.py.
  private struct Ears {
    let joint: SIMD3<Float>, spot: SIMD3<Float>
    static let plum = Ears(joint: [10, 9, -1.5], spot: [17.5, 13.5, 1.5])
    static let others: [String: Ears] = [
      "round": Ears(joint: [9.5, 10.7, -1.5], spot: [12.8, 14.5, 1.4]),
      "pointed": Ears(joint: [8, 9.9, -1], spot: [10, 13.9, 2]),
      "long": Ears(joint: [5.6, 11.5, -2], spot: [8.2, 21.7, 0.9]),
      "floppy": Ears(joint: [13.7, 6.7, -0.5], spot: [17.4, 0.7, 2.2]),
      "none": Ears(joint: [10, 10, 0], spot: [14.5, 5, 2]),
    ]
  }

  private static let size: Float = 0.91
  // From the middle of the eyes to the middle of Plum's head, in metres, in the face's space.
  private static let fromEyes: SIMD3<Float> = [0, -0.0066, -0.045]

  init(arView: ARView) {
    self.arView = arView
    root.isEnabled = false
    root.addChild(head)
    shade = Self.makeShade()
    if let shade { head.addChild(shade) }
    key.light.intensity = 1500
    root.addChild(key)
    arView.scene.addAnchor(root)
  }

  func remove() {
    wanted = nil
    loading?.cancel()
    root.removeFromParent()
  }

  // Loaded as the camera opens, so it is there at once when asked for.
  func show(_ on: Bool) {
    guard shown != on else { return }
    shown = on
    shownAt = CACurrentMediaTime()
    (last, lost, jump) = (nil, nil, nil)
    if !on { root.isEnabled = false }
  }

  // In the picture now, not only asked for.
  var isOn: Bool { shown && root.isEnabled }

  // The middle of the head in the world, while it is on.
  var middle: SIMD3<Float>? { isOn ? head.position : nil }

  // With Plum's body under it (PlumBody.swift), no shadow is thrown on the person's own neck.
  var wearsBody = false {
    didSet { if wearsBody != oldValue { shade?.isEnabled = !wearsBody } }
  }

  // Where that part of Plum is in the world. Things on an ear swing with it.
  func spot(_ place: String) -> SIMD3<Float>? {
    guard var at = Self.parts[place]?.at else { return nil }
    if place.hasSuffix("Ear") { at = shape.spot * [place == "leftEar" ? 1 : -1, 1, 1] }
    if place.hasSuffix("Ear") {
      let left = place == "leftEar", swing = left ? ears.left.at : ears.right.at
      let joint = shape.joint * [left ? 1 : -1, 1, 1]
      at = joint + Self.turned(swing.x, swing.y, swing.z).act(at - joint)
    }
    return head.position + head.orientation.act(at * Self.size / 100)
  }

  // MARK: - The model

  // Loaded as the camera opens, so it is there at once when asked for. What is on stays until the next
  // one is ready.
  func wear(_ look: String) {
    guard wanted != look else { return }
    wanted = look
    let character = Look(look)
    let name = character.map { "head-\($0.ears)" } ?? "plum-head"
    guard let url = Self.asset(name, "usdz") else { status = "failed: \(name).usdz is not in the app"; return }
    // Put on just now as someone else: not first as the one before.
    if !shown || CACurrentMediaTime() - shownAt < 0.3 {
      model?.removeFromParent()
      model = nil
      root.isEnabled = false
    }
    if model == nil { status = "loading" }
    // The colors are worked out while the model loads.
    let skin = Future<CGImage?, Error> { done in
      guard let character else { return done(.success(nil)) }
      DispatchQueue.global(qos: .userInitiated).async {
        let picture = Self.color(character)
        DispatchQueue.main.async { done(.success(picture)) }
      }
    }
    loading = Entity.loadAsync(contentsOf: url).zip(skin).sink(
      receiveCompletion: { [weak self] in
        if case .failure(let error) = $0 { self?.status = "failed: \(error.localizedDescription)" }
      },
      receiveValue: { [weak self] in self?.use($0, character, skin: $1) })
  }

  // LAYERS in shape.py, three to a picture: how much of each color every spot of the fur has.
  private static let layers = ["light", "crown", "scales", "spots", "muzzle", "blaze", "ear", "tips", "inner", "cheeks", "patches", "stripes", "bolt", "mane", "dark"]
  // No color management: the colors go on as they are written.
  private static let painter = CIContext(options: [.workingColorSpace: NSNull(), .outputColorSpace: NSNull()])

  // The fur's picture: each color laid over the one before where its layer is, then the hairs' own
  // lighter and darker.
  private static func color(_ look: Look) -> CGImage? {
    func picture(_ name: String) -> CIImage? {
      asset(name, "jpg").flatMap { CIImage(contentsOf: $0, options: [.colorSpace: NSNull()]) }
    }
    func plain(_ hex: String, _ size: CGRect) -> CIImage? {
      guard let value = UInt32(hex, radix: 16) else { return nil }
      return CIImage(color: CIColor(red: CGFloat(value >> 16 & 255) / 255, green: CGFloat(value >> 8 & 255) / 255, blue: CGFloat(value & 255) / 255)).cropped(to: size)
    }
    guard let shade = picture("fur-shade"), let fur = look.colors["fur"], var skin = plain(fur, shade.extent) else { return nil }
    for (i, name) in layers.enumerated() {
      guard let hex = look.colors[name] ?? (name == "dark" ? "4a1420" : nil), let paint = plain(hex, shade.extent),
            let amounts = picture("\(look.ears)-layers-\(i / 3)") else { continue }
      // This layer's part of the picture, moved to red.
      let pick = CIFilter.colorMatrix()
      pick.inputImage = amounts
      pick.rVector = CIVector(x: i % 3 == 0 ? 1 : 0, y: i % 3 == 1 ? 1 : 0, z: i % 3 == 2 ? 1 : 0, w: 0)
      let blend = CIFilter.blendWithRedMask()
      blend.inputImage = paint
      blend.backgroundImage = skin
      blend.maskImage = pick.outputImage
      if let next = blend.outputImage { skin = next.cropped(to: shade.extent) }
    }
    let hairs = CIFilter.colorMatrix()
    hairs.inputImage = shade
    (hairs.rVector, hairs.gVector, hairs.bVector) = (CIVector(x: 0.26, y: 0, z: 0, w: 0), CIVector(x: 0.26, y: 0, z: 0, w: 0), CIVector(x: 0.26, y: 0, z: 0, w: 0))
    hairs.biasVector = CIVector(x: 0.86, y: 0.86, z: 0.86, w: 0)
    let multiply = CIFilter.multiplyCompositing()
    multiply.inputImage = hairs.outputImage
    multiply.backgroundImage = skin
    guard let done = multiply.outputImage, let srgb = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    return painter.createCGImage(done, from: shade.extent, format: .RGBA8, colorSpace: srgb)
  }

  static func asset(_ name: String, _ ext: String) -> URL? {
    Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle").flatMap { Bundle(url: $0)?.url(forResource: name, withExtension: ext) }
  }

  private func use(_ loaded: Entity, _ look: Look?, skin: CGImage?) {
    guard let skinned = Self.skinned(in: loaded) else { status = "failed: no rigged mesh in the head"; return }
    // "head/earL/earTipL" is found as "earTipL".
    joints = [:]
    for (i, name) in skinned.jointNames.enumerated() { joints[String(name.split(separator: "/").last ?? "")] = i }
    let missing = ["head", "jaw", "smileL", "smileR", "browL", "browR", "earL", "earR", "earTipL", "earTipR", "eyeL", "eyeR", "lidL", "lidR"]
      .filter { joints[$0] == nil }
    guard missing.isEmpty else { status = "failed: no \(missing.joined(separator: ", ")) in the skeleton"; return }
    rest = skinned.jointTransforms
    shape = look.flatMap { Ears.others[$0.ears] } ?? .plum
    let fur = skin.flatMap { try? TextureResource.generate(from: $0, options: .init(semantic: .color)) }
    let eyes = look.flatMap { Self.asset("eyes-\($0.eyes)", "png") }.flatMap { try? TextureResource.load(contentsOf: $0, withName: nil, options: .init(semantic: .color)) }
    let hairs = Self.asset("plum-hair", "png").flatMap { try? TextureResource.load(contentsOf: $0, withName: nil, options: .init(semantic: .scalar)) }
    let layers = Self.groom(skinned, hairs: hairs, fur: fur, eyes: eyes, horns: look?.horns ?? true)
    skinned.removeFromParent()
    skinned.transform = Transform(scale: SIMD3(repeating: Self.size))
    model?.removeFromParent()
    head.addChild(skinned)
    model = skinned
    status = "ready\(look.map { ", \($0.ears) ears" } ?? ""), \(layers) layers of fur" + (look != nil && fur == nil ? ", its colors are missing" : "") + (hairs == nil ? ", plum-hair.png is missing" : "")
  }

  static func skinned(in entity: Entity) -> ModelEntity? {
    if let model = entity as? ModelEntity, !model.jointNames.isEmpty { return model }
    for child in entity.children { if let found = skinned(in: child) { return found } }
    return nil
  }

  // Fur is darker between the hairs: each layer is shaded by its height, which is its opacity
  // threshold. Returns how many layers there are. `fur`, `eyes`: a character's own pictures.
  static func groom(_ entity: ModelEntity, hairs: TextureResource?, fur: TextureResource? = nil, eyes: TextureResource? = nil, horns: Bool = true) -> Int {
    guard var model = entity.model else { return 0 }
    var layers = 0
    model.materials = model.materials.map { (given: any RealityKit.Material) -> any RealityKit.Material in
      guard var material = given as? PhysicallyBasedMaterial else { return given }
      var height: Float?
      if let threshold = material.opacityThreshold, threshold > 0 {
        layers += 1
        height = min(1, threshold / 0.98)
        // What passes the threshold is still blended by its opacity, so short hairs would be see-through.
        // Scaled up so that a hair just tall enough for this layer is already solid. The picture is
        // loaded on its own because RealityKit doesn't hand over the one in the model.
        if let hairs {
          material.blending = .transparent(opacity: .init(scale: 0.99 / threshold, texture: .init(hairs)))
          material.opacityThreshold = 0.98
        }
        if #available(iOS 18.0, *) { material.writesDepth = true }
      } else if material.roughness.scale > 0.9 {
        height = 0  // the skin under the fur
      } else {
        material.clearcoat = .init(floatLiteral: 1)  // eyes, nose and horns
        // Told apart by how rough build.py makes them.
        if material.roughness.scale < 0.2, let eyes { material.baseColor.texture = PhysicallyBasedMaterial.Texture(eyes) }
        if !horns, abs(material.roughness.scale - 0.45) < 0.05 {
          material.blending = .transparent(opacity: .init(floatLiteral: 0))
          material.opacityThreshold = 0.5
        }
      }
      if let height {
        if let fur { material.baseColor.texture = PhysicallyBasedMaterial.Texture(fur) }
        material.baseColor.tint = UIColor(white: CGFloat(min(1, 0.68 + 0.36 * pow(height, 0.8))), alpha: 1)
      }
      return material
    }
    entity.model = model
    return layers
  }

  // The soft shadow so big a head throws on the neck and shoulders, on a card behind the chin.
  private static func makeShade() -> Entity? {
    let side = 128
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let picture = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
      UIColor.black.setFill()
      context.fill(CGRect(x: 0, y: 0, width: side, height: side))
      let colors = [0.5, 0.3, 0].map { UIColor(white: $0, alpha: 1).cgColor } as CFArray
      guard let fade = CGGradient(colorsSpace: CGColorSpaceCreateDeviceGray(), colors: colors, locations: [0, 0.45, 1]) else { return }
      let middle = CGPoint(x: side / 2, y: side / 2)
      context.cgContext.drawRadialGradient(fade, startCenter: middle, startRadius: 0, endCenter: middle, endRadius: CGFloat(side) / 2, options: [])
    }
    guard let image = picture.cgImage, let texture = try? TextureResource.generate(from: image, options: .init(semantic: .scalar)) else { return nil }
    var material = UnlitMaterial(color: .black)
    material.blending = .transparent(opacity: .init(scale: 1, texture: .init(texture)))
    let card = ModelEntity(mesh: .generatePlane(width: 0.36, height: 0.2), materials: [material])
    card.position = [0, -0.155, -0.01]
    return card
  }

  // MARK: - Tracking

  func update(face anchor: ARFaceAnchor, light: ARLightEstimate?) {
    guard shown, model != nil, anchor.isTracked else { return }
    let now = CACurrentMediaTime()
    let turn = simd_quatf(anchor.transform)
    let left = anchor.leftEyeTransform.columns.3, right = anchor.rightEyeTransform.columns.3
    let eyes = SIMD3(left.x + right.x, left.y + right.y, left.z + right.z) / 2
    let spot = anchor.transform * SIMD4<Float>(eyes + Self.fromEyes, 1)
    let place = SIMD3(spot.x, spot.y, spot.z)
    head.transform = Transform(rotation: turn, translation: place)
    settle(from: last.map { ($0.turn, $0.place) }, now)
    seenAt = now
    faceAt = now

    swingEars(turn, place, now)
    last = (turn, place, now)
    for (name, value) in anchor.blendShapes {
      let pace: Float = name == .eyeBlinkLeft || name == .eyeBlinkRight ? 0.85 : 0.6
      mood[name] = (mood[name] ?? value.floatValue) + (value.floatValue - (mood[name] ?? value.floatValue)) * pace
    }
    pose()
    shine(light)
    root.isEnabled = true
  }

  // ARKit has no face, as when the person looks far aside or has their hands over it.
  var isBlind: Bool { shown && CACurrentMediaTime() - faceAt > 0.1 }

  // Then the head goes along with the body's own tracking (PlumBody), or the person's face would be there to
  // see. That is rougher, so only its movement since the face was lost counts. Every rendered frame.
  func follow(turn: simd_quatf, place: SIMD3<Float>) {
    guard isBlind, model != nil else { return }
    let now = CACurrentMediaTime()
    if lost == nil {
      let on = root.isEnabled
      lost = on ? (head.orientation, head.position, turn, place) : (turn, place, turn, place)
      if !on { head.transform = Transform(rotation: turn, translation: place) }
    }
    guard let lost else { return }
    head.orientation = simd_slerp(head.orientation, simd_normalize(turn * lost.bodyTurn.inverse * lost.turn), 0.2)
    head.position += (lost.place + place - lost.bodyPlace - head.position) * 0.35
    last = (head.orientation, head.position, now)
    seenAt = now
    // The face goes slack rather than stay as it was.
    for (name, value) in mood { mood[name] = value * 0.94 }
    pose()
    root.isEnabled = true
  }

  // Back on the face after that: over a moment, not in one jump.
  private func settle(from old: (turn: simd_quatf, place: SIMD3<Float>)?, _ now: TimeInterval) {
    let turn = head.orientation, place = head.position
    if lost != nil, let old { jump = (old.turn * turn.inverse, old.place - place, now) }
    lost = nil
    guard let jump else { return }
    let left = 1 - Float((now - jump.since) / 0.2)
    guard left > 0 else {
      self.jump = nil
      return
    }
    head.orientation = simd_slerp(simd_quatf(ix: 0, iy: 0, iz: 0, r: 1), jump.turn, left) * turn
    head.position = place + jump.place * left
  }

  // A face lost for a moment keeps the head on; after that it goes, rather than hang in the air.
  func tick() {
    if root.isEnabled, CACurrentMediaTime() - seenAt > 0.5 {
      root.isEnabled = false
      (last, lost) = (nil, nil)
    }
  }

  // A light from above and the camera's side, as strong as the room. Above is the real world's, also
  // when the phone is held sideways.
  private func shine(_ light: ARLightEstimate?) {
    guard let arView else { return }
    var toCamera = arView.cameraTransform.translation - head.position
    toCamera.y = 0
    let level = simd_length(toCamera)
    guard level > 0.01 else { return }
    toCamera /= level
    let side = simd_cross([0, 1, 0], toCamera)
    let from = toCamera * 0.9 + [0, 0.9, 0] - side * 0.5
    key.orientation = simd_quatf(from: [0, 0, -1], to: -simd_normalize(from))
    key.light.intensity = 2200 * min(2, max(0.4, Float(light?.ambientIntensity ?? 1000) / 1000))
  }

  // Ears trail behind the head's own movement, whichever way up the phone is.
  private func swingEars(_ turn: simd_quatf, _ place: SIMD3<Float>, _ now: TimeInterval) {
    guard let last, now - last.time > 0.001, now - last.time < 0.2 else { return }
    let seconds = Float(now - last.time)
    var change = turn * last.turn.inverse
    if change.real < 0 { change = simd_quatf(vector: -change.vector) }
    let spin = turn.inverse.act(change.imag * 2 / seconds)
    let speed = turn.inverse.act((place - last.place) / seconds)
    func limit(_ v: SIMD3<Float>) -> SIMD3<Float> { simd_clamp(v, SIMD3(repeating: -0.6), SIMD3(repeating: 0.6)) }
    let back = -spin.x * 0.09 + speed.z * 0.5, across = -spin.y * 0.1, roll = -spin.z * 0.11
    ears.left.step(to: limit([back, across, roll - speed.y * 0.9]), seconds)
    ears.right.step(to: limit([back, across, roll + speed.y * 0.9]), seconds)
  }

  // MARK: - The face

  private static func turned(_ x: Float, _ y: Float, _ z: Float) -> simd_quatf {
    simd_quatf(angle: y, axis: [0, 1, 0]) * simd_quatf(angle: x, axis: [1, 0, 0]) * simd_quatf(angle: z, axis: [0, 0, 1])
  }

  private func pose() {
    guard let model else { return }
    var pose = rest
    func value(_ name: ARFaceAnchor.BlendShapeLocation) -> Float { mood[name] ?? 0 }
    func turn(_ joint: String, _ x: Float, _ y: Float = 0, _ z: Float = 0) {
      guard let i = joints[joint] else { return }
      pose[i].rotation = Self.turned(x, y, z)
    }
    func move(_ joint: String, _ by: SIMD3<Float>) {
      guard let i = joints[joint] else { return }
      pose[i].translation = rest[i].translation + by
    }

    // Modelled with its lips a little apart: the first angle closes them.
    turn("jaw", -0.135 + 0.36 * min(1, value(.jawOpen) * 1.5))
    // A little bigger than life, like a drawn character.
    let smile = min(1.3, (value(.mouthSmileLeft) + value(.mouthSmileRight)) * 0.85), pucker = min(1, value(.mouthPucker) * 1.4)
    // Both lids move together unless it is clearly a wink: a face turned aside reads them unevenly.
    // Eyes half closed by a smile still read as open.
    func closed(_ blink: Float) -> Float { min(1, max(0, (blink - 0.35) / 0.3)) }
    var shutLeft = closed(value(.eyeBlinkLeft)), shutRight = closed(value(.eyeBlinkRight))
    if abs(value(.eyeBlinkLeft) - value(.eyeBlinkRight)) < 0.4 {
      shutLeft = closed((value(.eyeBlinkLeft) + value(.eyeBlinkRight)) / 2)
      shutRight = shutLeft
    }
    // ARKit's left is the person's own left: +x in the face's space, and in Plum's.
    func half(_ side: String, _ out: Float, outer: ARFaceAnchor.BlendShapeLocation, down: ARFaceAnchor.BlendShapeLocation,
              shut: Float, lookDown: ARFaceAnchor.BlendShapeLocation, lookUp: ARFaceAnchor.BlendShapeLocation, lookSide: Float) {
      move("smile" + side, [out * (0.009 * smile - 0.014 * pucker), 0.012 * smile, -0.006 * smile])
      move("brow" + side, [0, 0.022 * (value(.browInnerUp) * 0.6 + value(outer) * 0.7 - value(down) * 0.8), 0])
      let squint = smile * 0.08 + 0.02
      turn("lid" + side, 1.64 * min(1, shut + squint * (1 - shut)))
      turn("eye" + side, 0.35 * (value(lookDown) - value(lookUp)), 0.35 * lookSide)
    }
    half("L", 1, outer: .browOuterUpLeft, down: .browDownLeft, shut: shutLeft, lookDown: .eyeLookDownLeft, lookUp: .eyeLookUpLeft,
         lookSide: value(.eyeLookOutLeft) - value(.eyeLookInLeft))
    half("R", -1, outer: .browOuterUpRight, down: .browDownRight, shut: shutRight, lookDown: .eyeLookDownRight, lookUp: .eyeLookUpRight,
         lookSide: value(.eyeLookInRight) - value(.eyeLookOutRight))
    for (side, ear) in [("L", ears.left.at), ("R", ears.right.at)] {
      turn("ear" + side, ear.x, ear.y, ear.z)
      turn("earTip" + side, ear.x * 1.3, ear.y * 1.3, ear.z * 1.3)
    }
    model.jointTransforms = pose
  }

  private struct Spring {
    let stiffness: Float, damping: Float
    private(set) var at: SIMD3<Float> = .zero
    private var speed: SIMD3<Float> = .zero

    init(stiffness: Float, damping: Float) {
      self.stiffness = stiffness
      self.damping = damping
    }

    mutating func step(to goal: SIMD3<Float>, _ seconds: Float) {
      for _ in 0..<4 {
        speed += (stiffness * (goal - at) - damping * speed) * seconds / 4
        at += speed * seconds / 4
      }
    }
  }
}
