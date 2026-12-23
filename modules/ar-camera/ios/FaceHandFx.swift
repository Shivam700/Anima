import ARKit
import RealityKit
import UIKit
import Vision

// Selfie effects on the live front camera, all on the phone (no network):
// - "mask": an AI-made fire mask (bundled artwork) wrapped onto ARKit's live face mesh, so it
//   turns, tilts and moves with the face and the mouth and eyes stay open. Flames rise from the
//   top of the head.
// - "art": the user's own artwork (from the Character tab) worn the same way. If the art has a
//   face, its eyes are found (Vision) and lined up with the real eyes; eye holes are cut so the
//   person's eyes show through.
// - "fireball": Apple's hand-pose model (Vision) finds the open hand; the fireball (Fireball.swift)
//   rests on the palm, placed in 3D at the hand's real distance. Without a hand in view it dies down,
//   and lights again when a hand comes back.
// - "headfire": the same fire, bigger, burning on top of the head (front camera).
// - "prop": a prop picture (Jamie's Props tab, or picked in Live FX) held in the hand's grip, the
//   fingers in front of it (HandGrip.swift).
// - "shirt": artwork (the user's, or the fire artwork) worn on the T-shirt. Placed from the face
//   (Vision's body pose finds no shoulders in selfie framing): the chest is about 26 cm below the
//   face and a little behind it; the art stays upright, faces the camera and follows the person.
final class FaceHandFx {
  private weak var arView: ARView?
  private let handSize: Float  // "bigger", "smaller": of what is in the hand
  private let showMask: Bool
  private let showFire: Bool  // the fire mask's crown and head flames (Shiv's mask only)
  // The 3D fire character is on (front camera): its head sits just behind the worn face.
  private let wearsAvatar: Bool
  private let showBall: Bool
  private let onHead: Bool
  private let wearsPlum: Bool
  private let holdingProp: Bool
  private let hangProp: Bool
  private let showShirt: Bool
  private var uvRange = ""

  // Face
  private var faceRoot: AnchorEntity?
  private var faceID: UUID?
  private let maskModel = ModelEntity()
  private let crown = ModelEntity()
  // With the 3D character on: invisible shapes in the eyes and mouth that hide its head there, so
  // the person's own eyes and mouth show through the worn face's holes.
  private let eyeHoles = [ModelEntity(), ModelEntity()]
  private let mouthHole = ModelEntity()
  // With the 3D character on and nothing worn on the face: the live face mesh, invisible, hides
  // the character's head there, so the person's own face shows inside its flame crown.
  private let faceWindow = ModelEntity()
  private var bareFace: Bool { wearsAvatar && !showMask }
  private var maskMaterial: UnlitMaterial?
  private var meta: MaskMeta?
  private var triangles: [UInt32] = []
  // The face's points at rest and where the artwork sits on them (see update(face:)).
  private var restPositions: [SIMD3<Float>] = []
  private var restUVs: [SIMD2<Float>] = []

  // Back camera: another person's face (Vision landmarks, see RearFace.swift).
  private let rear: Bool
  private var template: FaceTemplate?
  private let rearRoot = AnchorEntity(world: .zero)
  private let rearModel = ModelEntity()
  private var rearPoints: [SIMD3<Float>]?
  private var lastRearFace: TimeInterval = 0
  private let faceRequest = VNDetectFaceLandmarksRequest()
  // Used on the Vision queue only: the face found last time, and which search region is next.
  private var lastRearBox: CGRect?
  private var searchAttempt = 0
  private var meshFace: MeshFace?
  // Main thread: MediaPipe's mesh layout, once loaded (for building the mask).
  private var meshTemplate: MeshTemplate?
  private var rearKind = ""  // "mesh" (MediaPipe) or "outline" (Vision), for the stats
  private var rearMs = 0.0
  private var rearPasses = 0

  // Shirt
  private let shirtRoot = AnchorEntity(world: .zero)
  private let shirtCard = ModelEntity()
  private var shirtAspect: Float = 1  // height / width of the art
  private var shirtPosition: SIMD3<Float>?
  private var shirtOrientation = simd_quatf(angle: 0, axis: [0, 0, 1])
  private var lastBodySeen: TimeInterval = 0
  private(set) var bodies = 0

  // Hand
  private let ballRoot = AnchorEntity(world: .zero)
  private let ball = Entity()
  // The fireball, told where the hand is. Without it (its pictures missing) `ball` holds one made of
  // particles instead.
  private var fire: Fireball?
  // A prop in the grip. Not for a carried bag, which hangs in `ball`.
  private var held: HeldProp?
  private var ballPosition: SIMD3<Float>?
  private var lastHandSeen: TimeInterval = 0
  private var lastPalm: CGPoint?
  private let personRequest = PersonMask.request()
  private var heldSide: Float = 0  // which hand holds the prop, by Vision's looks so far: 1 right, -1 left
  // Hands that have something of their own on them (BodyPins.swift): not for what is held here.
  var takenHands: [SIMD3<Float>] = []
  var isHolding: Bool { showBall && CACurrentMediaTime() - lastHandSeen < 1 }
  private var lastFaceSeen: TimeInterval = 0
  private let visionQueue = DispatchQueue(label: "anima.hand-pose", qos: .userInteractive)
  private let request: VNDetectHumanHandPoseRequest = {
    let r = VNDetectHumanHandPoseRequest()
    // Both hands: the raised one holds the fireball (not the one hanging by the side).
    r.maximumHandCount = 2
    return r
  }()
  private var busy = false
  private var frameIndex = 0

  // Counts since the last report: rendered frames, hand detections, frames with a face.
  private(set) var frames = 0
  private(set) var hands = 0
  private(set) var faces = 0
  private(set) var visionMs: Double = 0
  // The "art" effect: "" (not used), "loading", "ready" or "failed: …".
  private(set) var artStatus = ""
  // The worn picture is still being prepared: the face it replaces should stay on until then.
  private(set) var preparing = false
  // Called once, when the worn picture is first drawn on the face (or could not be prepared).
  var onShown: (() -> Void)?
  // Pictures already prepared for wearing (by file and whether eye holes were cut), so wearing
  // one again is instant.
  private static var prepared: [String: (MaskMeta, UnlitMaterial)] = [:]
  // How loading the held prop went (dev stats).
  private(set) var propStatus = ""

  private struct MaskMeta: Decodable {
    let width: Float
    let height: Float
    let leftEye: [Float]  // image left (the face's right eye), normalized, origin top-left
    let rightEye: [Float]
  }

  // shirtArt: the artwork worn on the T-shirt; empty = the fire artwork.
  // rear: the back camera (world tracking); effects go on the person in front of it.
  init(arView: ARView, effects: [String], art: String, shirtArt: String = "", prop: String = "", fireColors: String = "", fire: Fireball? = nil, rear: Bool = false, handSize: Float = 1) {
    self.arView = arView
    self.handSize = handSize
    self.rear = rear
    let wearArt = effects.contains("art") && !art.isEmpty
    showMask = wearArt || effects.contains("mask")
    // Shiv's fire mask comes with its flame crown and the flames off the top of the head. The 3D
    // fire character has its own crown, so a face worn on it gets nothing extra.
    showFire = !wearArt && effects.contains("mask")
    wearsAvatar = !rear && effects.contains("avatar")
    // The eye and mouth windows show the person's own eyes and mouth through the character's head:
    // only with no face worn. A worn face (a mask, the fire face) covers the face completely, so
    // the character's face stays on.
    if wearsAvatar && !showMask {
      for hole in eyeHoles {
        hole.model = ModelComponent(mesh: .generateSphere(radius: 0.0115), materials: [OcclusionMaterial()])
      }
      mouthHole.model = ModelComponent(mesh: .generateSphere(radius: 0.028), materials: [OcclusionMaterial()])
    }
    let holdProp = effects.contains("prop") && !prop.isEmpty
    showBall = holdProp || effects.contains("fireball")
    holdingProp = holdProp
    onHead = effects.contains("headfire") && !holdProp
    wearsPlum = effects.contains("plum")
    self.fire = onHead || (effects.contains("fireball") && !holdProp) ? fire : nil
    // "…#hang": carried, not held up (a bag hangs below the hand, the arm down or up).
    hangProp = holdProp && prop.hasSuffix("#hang")
    showShirt = effects.contains("shirt")
    if wearArt { loadArt(art) } else if showMask { loadMask() }
    if rear, showMask || effects.contains("shirt") {
      template = Self.asset("face-template", "json").flatMap(FaceTemplate.load)
      // MediaPipe takes a moment to load: on the Vision queue, so the camera never waits.
      if let model = Self.asset("face_landmarker", "task"), let layout = Self.asset("mesh-template", "json") {
        visionQueue.async { [weak self] in
          let mesh = MeshFace(model: model, template: layout)
          self?.meshFace = mesh
          DispatchQueue.main.async { self?.meshTemplate = mesh?.template }
        }
      }
      rearModel.isEnabled = false
      rearRoot.addChild(rearModel)
      arView.scene.addAnchor(rearRoot)
    }
    if showShirt {
      shirtCard.isEnabled = false
      shirtRoot.addChild(shirtCard)
      arView.scene.addAnchor(shirtRoot)
      loadShirt(shirtArt)
    }
    if showBall {
      if holdProp {
        // "…#hold=loops": how it is held.
        let parts = prop.components(separatedBy: "#hold=")
        if hangProp { loadProp(String(prop.dropLast(5))) } else { loadHeld(parts[0], Hold(rawValue: parts.count > 1 ? parts[1] : "") ?? .auto) }
      } else if self.fire == nil {
        ball.addChild(Self.makeFireball(fireColors))
      }
      ball.isEnabled = false
      ballRoot.addChild(ball)
      arView.scene.addAnchor(ballRoot)
    }
  }

  // Taking over from the effect before it (a new mask, say): the fireball stays in the same hand,
  // and the old effect, which may stay on a moment longer, no longer moves it.
  func takeFire(from old: FaceHandFx) {
    if fire != nil, old.fire != nil {
      ballPosition = old.ballPosition
      lastHandSeen = old.lastHandSeen
      lastPalm = old.lastPalm
      lastFaceSeen = old.lastFaceSeen
    }
    old.fire = nil
  }

  func remove() {
    rearRoot.removeFromParent()
    shirtRoot.removeFromParent()
    faceRoot?.removeFromParent()
    ballRoot.removeFromParent()
  }

  func resetCounts() {
    bodies = 0
    frames = 0
    hands = 0
    faces = 0
    visionMs = 0
    rearMs = 0
    rearPasses = 0
  }

  // MARK: - Mask

  private static func asset(_ name: String, _ ext: String) -> URL? {
    guard let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle") else { return nil }
    return Bundle(url: bundleURL)?.url(forResource: name, withExtension: ext)
  }

  private func loadMask() {
    guard
      let metaURL = Self.asset("fire-mask", "json"),
      let data = try? Data(contentsOf: metaURL),
      let meta = try? JSONDecoder().decode(MaskMeta.self, from: data),
      let texURL = Self.asset("fire-mask", "png"),
      let texture = try? TextureResource.load(contentsOf: texURL)
    else { return }
    self.meta = meta
    restUVs = []
    maskMaterial = Self.cutout(texture, alpha: "fire-mask-alpha")

    // The flames above the forehead, beyond the face mesh: the top of the same artwork on a flat card.
    if let topURL = Self.asset("fire-mask-top", "png"), let top = try? TextureResource.load(contentsOf: topURL) {
      crown.model = ModelComponent(mesh: .generatePlane(width: 1, height: 1), materials: [Self.cutout(top, alpha: "fire-mask-top-alpha")])
    }
  }

  // Artwork drawn with its see-through parts see-through: the opacity comes from a separate
  // greyscale image (white = solid), since the colour texture's own alpha rendered as black.
  private static func cutout(_ texture: TextureResource, alpha: String) -> UnlitMaterial {
    var material = UnlitMaterial()
    material.color = .init(tint: .white, texture: .init(texture))
    if let url = asset(alpha, "png"), let opacity = try? TextureResource.load(contentsOf: url, withName: nil, options: .init(semantic: .scalar)) {
      material.blending = .transparent(opacity: .init(scale: 1, texture: .init(opacity)))
    } else {
      material.blending = .transparent(opacity: 1.0)
    }
    return material
  }

  func update(face anchor: ARFaceAnchor) {
    guard let arView else { return }
    if anchor.isTracked { lastFaceSeen = CACurrentMediaTime() }
    if onHead, anchor.isTracked {
      // From the middle of the face up to the top of the hair, whichever way the head leans.
      // And back from the face to the crown, or it slides over the forehead as the head turns.
      // On Plum's head, which is taller, it burns higher up.
      let spot = anchor.transform * SIMD4<Float>(wearsPlum ? PlumHead.crown : [0, 0.18, -0.07], 1)
      fire?.hold(at: SIMD3(spot.x, spot.y, spot.z), scale: wearsPlum ? 2.2 : 1.8)
    }
    if showShirt { placeShirt(face: anchor) }
    // Attach to the face ARKit is tracking now (after a reset the old face anchor is gone, and an
    // entity attached to it would never show).
    if faceRoot == nil || faceID != anchor.identifier {
      faceRoot?.removeFromParent()
      faceID = anchor.identifier
      let root = AnchorEntity(anchor: anchor)
      if showMask { root.addChild(maskModel) }
      if bareFace {
        for hole in eyeHoles { root.addChild(hole) }
        root.addChild(mouthHole)
      }
      if bareFace { root.addChild(faceWindow) }
      if showFire {
        root.addChild(crown)
        if #available(iOS 18.0, *) { root.addChild(Self.makeHeadFlames()) }
      }
      arView.scene.addAnchor(root)
      faceRoot = root
    }
    if bareFace { placeHoles(anchor) }
    if bareFace {
      let geometry = anchor.geometry
      if triangles.isEmpty { triangles = geometry.triangleIndices.map { UInt32($0) } }
      var descriptor = MeshDescriptor(name: "face-window")
      descriptor.positions = MeshBuffer(geometry.vertices)
      descriptor.primitives = .triangles(triangles)
      if let mesh = try? MeshResource.generate(from: [descriptor]) {
        faceWindow.model = ModelComponent(mesh: mesh, materials: [OcclusionMaterial()])
      }
    }
    guard showMask, let meta, let maskMaterial else { return }

    // Line the artwork's eye holes up with the real eyes (face space, metres): one scale for both
    // directions, so the artwork keeps its proportions.
    let left = anchor.leftEyeTransform.columns.3   // the face's own left eye: +x
    let right = anchor.rightEyeTransform.columns.3
    let imageLeft = SIMD2<Float>(meta.leftEye[0], meta.leftEye[1])
    let imageRight = SIMD2<Float>(meta.rightEye[0], meta.rightEye[1])
    let uPerMetre = (imageRight.x - imageLeft.x) / max(0.01, left.x - right.x)
    let vPerMetre = uPerMetre * meta.width / meta.height
    let midX = (left.x + right.x) / 2, eyeY = (left.y + right.y) / 2
    let midU = (imageLeft.x + imageRight.x) / 2, eyeV = (imageLeft.y + imageRight.y) / 2

    let geometry = anchor.geometry
    var positions = geometry.vertices
    // The artwork is pinned to the face's own points, laid out while the face is at rest. Then a smile
    // pulls the painted mouth up with the real one, raised eyebrows lift the painted brows, an open jaw
    // opens the painted mouth. (Projecting it afresh every frame would hold it still while the face
    // moved underneath.) It is laid out again whenever the face comes back to rest.
    let b = anchor.blendShapes
    let expression = [ARFaceAnchor.BlendShapeLocation.mouthSmileLeft, .mouthSmileRight, .jawOpen, .browInnerUp,
                      .browOuterUpLeft, .browOuterUpRight, .browDownLeft, .browDownRight, .mouthPucker, .mouthFunnel,
                      .mouthFrownLeft, .mouthFrownRight]
      .map { b[$0]?.floatValue ?? 0 }.max() ?? 0
    if restUVs.count != positions.count || (expression < 0.15 && frames % 20 == 0) {
      restPositions = positions
      restUVs = positions.map { p in
        let u = midU + (p.x - midX) * uPerMetre
        let v = eyeV - (p.y - eyeY) * vPerMetre
        return [u, 1 - v]  // RealityKit texture rows start at the bottom
      }
    }
    let uvs = restUVs
    // A little bigger than life, like a drawn character: every move away from rest is exaggerated.
    for i in positions.indices { positions[i] = restPositions[i] + (positions[i] - restPositions[i]) * 1.4 }
    if triangles.isEmpty { triangles = geometry.triangleIndices.map { UInt32($0) } }
    if frames % 60 == 0 {
      let us = uvs.map(\.x), vs = uvs.map(\.y)
      uvRange = String(format: "u %.2f…%.2f v %.2f…%.2f", us.min() ?? 0, us.max() ?? 0, vs.min() ?? 0, vs.max() ?? 0)
    }

    var descriptor = MeshDescriptor(name: "fire-mask")
    descriptor.positions = MeshBuffer(positions)
    descriptor.textureCoordinates = MeshBuffer(uvs)
    var material = maskMaterial
    if wearsAvatar, #available(iOS 18.0, *) {
      // Worn on the 3D character: the mask is drawn over it at every angle (the character's head,
      // fitted round the face, would otherwise poke through it as the head turns). Without the
      // depth test its own triangles go far-to-near, so the nose still covers the far cheek.
      material.readsDepth = false
      let camera = (anchor.transform.inverse * arView.cameraTransform.matrix).columns.3
      let eye = SIMD3<Float>(camera.x, camera.y, camera.z) / 1.02
      descriptor.primitives = .triangles(Self.farToNear(triangles, positions, from: eye))
      if maskModel.components[ModelSortGroupComponent.self] == nil {
        maskModel.components.set(ModelSortGroupComponent(group: FxDrawOrder.group, order: 1))
      }
    } else {
      descriptor.primitives = .triangles(triangles)
    }
    if let mesh = try? MeshResource.generate(from: [descriptor]) {
      maskModel.model = ModelComponent(mesh: mesh, materials: [material])
      maskModel.scale = [1.02, 1.02, 1.02]  // sit just on top of the skin
      if preparing { shown() }
    }

    guard showFire else { return }
    // The crown card covers the artwork's top 42%, centred on the face, a little behind the forehead.
    let widthM = 1 / uPerMetre, heightM = 0.42 / vPerMetre
    crown.scale = [widthM, heightM, 1]
    crown.position = [midX + (0.5 - midU) / uPerMetre, eyeY + (eyeV - 0.21) / vPerMetre, 0.035]
  }

  // The triangles ordered farthest first from `eye` (by their middles), for drawing without depth.
  private static func farToNear(_ triangles: [UInt32], _ positions: [SIMD3<Float>], from eye: SIMD3<Float>) -> [UInt32] {
    let count = triangles.count / 3
    var order = [(Float, Int)]()
    order.reserveCapacity(count)
    for t in 0..<count {
      let a = positions[Int(triangles[t * 3])], b = positions[Int(triangles[t * 3 + 1])], c = positions[Int(triangles[t * 3 + 2])]
      order.append((simd_distance_squared((a + b + c) / 3, eye), t))
    }
    order.sort { $0.0 > $1.0 }
    var sorted = [UInt32]()
    sorted.reserveCapacity(triangles.count)
    for (_, t) in order { sorted.append(contentsOf: triangles[(t * 3)..<(t * 3 + 3)]) }
    return sorted
  }

  // The character's head sits just behind the face: the eyeballs, and the mouth (about an
  // eye-span below the eyes, behind the lips, lower as the exaggerated jaw opens), hide it there.
  private func placeHoles(_ anchor: ARFaceAnchor) {
    let left = anchor.leftEyeTransform.columns.3
    let right = anchor.rightEyeTransform.columns.3
    eyeHoles[0].position = [left.x, left.y, left.z]
    eyeHoles[1].position = [right.x, right.y, right.z]
    let noseZ = anchor.geometry.vertices.map(\.z).max() ?? 0.06
    let span = simd_distance(SIMD2(left.x, left.y), SIMD2(right.x, right.y))
    let jaw = anchor.blendShapes[.jawOpen]?.floatValue ?? 0
    let drop: Float = showMask ? 0.03 : 0.02  // the worn face's jaw moves 1.4 times as far
    mouthHole.position = [(left.x + right.x) / 2, (left.y + right.y) / 2 - span * 1.1 - jaw * drop, noseZ - 0.05]
  }

  // MARK: - The user's artwork as a mask

  // The art can be a file:// URI (uploaded or saved), a data: URI (made with Describe) or a web link.
  // It becomes two PNG files loaded exactly like the bundled fire mask (the path known to draw).
  // Each load gets new file names: RealityKit caches textures by file.
  private func loadArt(_ uri: String) {
    // On the character no eye holes are cut: nothing of the real face shows through.
    let eyeHoles = !wearsAvatar
    let key = "\(uri)|\(eyeHoles)"
    preparing = true
    if let (meta, material) = Self.prepared[key] {
      self.meta = meta
      maskMaterial = material
      artStatus = "ready (prepared before)"
      return
    }
    artStatus = "loading"
    // "…#whole": a painting, worn as it is. Otherwise lift: a picture with a plain background (a made
    // prop worn on the face) is cut out first.
    Self.loadArtMaterial(uri, eyeHoles: eyeHoles, lift: true, worn: true) { [weak self] result in
      guard let self else { return }
      switch result {
      case .failure(let why):
        self.artStatus = "failed: " + why.message
        self.shown()
      case .success(let (art, material)):
        let meta = MaskMeta(width: Float(art.width), height: Float(art.height),
                            leftEye: [Float(art.leftEye.x), Float(art.leftEye.y)],
                            rightEye: [Float(art.rightEye.x), Float(art.rightEye.y)])
        if Self.prepared.count > 8 { Self.prepared.removeAll() }
        Self.prepared[key] = (meta, material)
        self.meta = meta
        self.maskMaterial = material
        self.restUVs = []  // lay the new picture out on the face afresh
        self.artStatus = "ready (\(art.foundFace ? "eyes found" : "no face found, centred"), \(Int(art.solid * 100))% solid, \(art.width)x\(art.height))"
      }
    }
  }

  private func shown() {
    preparing = false
    if let done = onShown {
      onShown = nil
      done()
    }
  }

  struct LoadError: Error { let message: String }

  // Reads the art, prepares it (off the main thread) and makes its material (on the main thread).
  static func loadArtMaterial(_ uri: String, eyeHoles: Bool, lift: Bool = false, worn: Bool = false,
                                      done: @escaping (Result<(ArtMask, UnlitMaterial), LoadError>) -> Void) {
    // "…#whole": a painting, never cut out. `worn`: over the face, which it then covers completely.
    let painting = uri.hasSuffix("#whole"), whole = painting && worn, cuts = lift && !painting
    let address = painting ? String(uri.dropLast(6)) : uri
    let url = address.hasPrefix("/") ? URL(fileURLWithPath: address) : URL(string: address)
    DispatchQueue.global(qos: .userInitiated).async {
      func fail(_ why: String) { DispatchQueue.main.async { done(.failure(LoadError(message: why))) } }
      guard let url, let data = try? Data(contentsOf: url) else { return fail("could not read the image") }
      guard let art = ArtMask.make(from: data, maxSide: whole ? 1600 : 1024, eyeHoles: eyeHoles, lift: cuts, whole: whole, face: { picture in
        guard let model = Self.asset("face_landmarker", "task"), let layout = Self.asset("mesh-template", "json"),
              let mesh = MeshFace(model: model, template: layout), let points = mesh.points(in: picture) else { return nil }
        return (points, mesh.template)
      }) else { return fail("could not prepare the image") }
      let id = UUID().uuidString
      let dir = FileManager.default.temporaryDirectory
      let colorURL = dir.appendingPathComponent("anima-art-\(id).png")
      let opacityURL = dir.appendingPathComponent("anima-art-\(id)-alpha.png")
      do {
        try art.colorPNG.write(to: colorURL)
        try art.opacityPNG.write(to: opacityURL)
      } catch { return fail("could not save the image") }
      DispatchQueue.main.async {
        guard let color = try? TextureResource.load(contentsOf: colorURL),
              let opacity = try? TextureResource.load(contentsOf: opacityURL, withName: nil, options: .init(semantic: .scalar))
        else { return done(.failure(LoadError(message: "could not make textures"))) }
        var material = UnlitMaterial()
        material.color = .init(tint: .white, texture: .init(color))
        material.blending = .transparent(opacity: .init(scale: 1, texture: .init(opacity)))
        done(.success((art, material)))
      }
    }
  }

  // MARK: - Shirt

  private func loadShirt(_ uri: String) {
    if uri.isEmpty {
      // The fire artwork, as bundled.
      guard let url = Self.asset("fire-mask", "png"), let texture = try? TextureResource.load(contentsOf: url) else { return }
      shirtAspect = 982.0 / 620.0
      shirtCard.model = ModelComponent(mesh: .generatePlane(width: 1, height: 1), materials: [Self.cutout(texture, alpha: "fire-mask-alpha")])
      return
    }
    Self.loadArtMaterial(uri, eyeHoles: false) { [weak self] result in
      guard let self, case .success(let (art, material)) = result else { return }
      self.shirtAspect = Float(art.height) / Float(art.width)
      self.shirtCard.model = ModelComponent(mesh: .generatePlane(width: 1, height: 1), materials: [material])
    }
  }

  // The chest from the face (world metres, gravity-aligned world).
  private func placeShirt(face anchor: ARFaceAnchor) {
    guard anchor.isTracked else { return }
    placeShirt(faceAt: SIMD3<Float>(anchor.transform.columns.3.x, anchor.transform.columns.3.y, anchor.transform.columns.3.z))
  }

  private func placeShirt(faceAt face: SIMD3<Float>) {
    guard let arView, shirtCard.model != nil else { return }
    let camera = arView.cameraTransform.translation
    let away = simd_normalize(face - camera)
    let worldUp = SIMD3<Float>(0, 1, 0)
    // Chest: below the face, a little further from the camera than the face.
    let centre = face - worldUp * 0.26 + away * 0.05
    // Upright, facing the camera.
    let toCamera = simd_normalize(camera - centre)
    let up = simd_normalize(worldUp - simd_dot(worldUp, toCamera) * toCamera)
    let across = simd_cross(up, toCamera)
    let orientation = simd_quatf(simd_float3x3(columns: (across, up, toCamera)))
    if let old = shirtPosition, simd_distance(old, centre) < 0.3, shirtCard.isEnabled {
      shirtPosition = old + (centre - old) * 0.4
      shirtOrientation = simd_slerp(shirtOrientation, orientation, 0.4)
    } else {
      shirtPosition = centre
      shirtOrientation = orientation
    }
    let width: Float = 0.2
    shirtCard.position = shirtPosition!
    shirtCard.orientation = shirtOrientation
    shirtCard.scale = [width, width * shirtAspect, 1]
    bodies += 1
    lastBodySeen = CACurrentMediaTime()
    shirtCard.isEnabled = true
  }

  // Flames licking up off the top of the head (RealityKit particles, iOS 18).
  @available(iOS 18.0, *)
  private static func makeHeadFlames() -> Entity {
    let e = Entity()
    var p = ParticleEmitterComponent()
    p.emitterShape = .box
    p.emitterShapeSize = [0.12, 0.01, 0.06]
    p.birthLocation = .volume
    p.speed = 0.02
    p.mainEmitter.birthRate = 500
    p.mainEmitter.lifeSpan = 0.55
    p.mainEmitter.lifeSpanVariation = 0.2
    p.mainEmitter.size = 0.016
    p.mainEmitter.sizeVariation = 0.006
    p.mainEmitter.sizeMultiplierAtEndOfLifespan = 0.15
    p.mainEmitter.acceleration = [0, 0.25, 0]
    p.mainEmitter.blendMode = .additive
    p.mainEmitter.opacityCurve = .quickFadeInOut
    p.mainEmitter.color = .evolving(
      start: .single(UIColor(red: 1, green: 0.8, blue: 0.35, alpha: 1)),
      end: .single(UIColor(red: 0.85, green: 0.12, blue: 0.02, alpha: 1)))
    p.mainEmitter.noiseStrength = 0.04
    p.mainEmitter.noiseScale = 2
    e.components.set(p)
    e.position = [0, 0.095, 0.02]
    return e
  }

  // MARK: - Fireball

  private func loadHeld(_ uri: String, _ hold: Hold) {
    let held = HeldProp()
    self.held = held
    ballRoot.addChild(held.root)
    if PropModel.isModel(uri) {
      propStatus = held.load(model: uri) ? "ready (3D, \(uri))" : "failed: no \(uri)"
      return
    }
    propStatus = "loading"
    Self.loadArtMaterial(uri, eyeHoles: false, lift: true) { [weak self] result in
      guard let self else { return }
      switch result {
      case .failure(let why): self.propStatus = "failed: " + why.message
      case .success(let (art, material)):
        held.load(art, material, hold: hold)
        self.propStatus = "ready (\(Int(art.solid * 100))% solid, \(art.width)x\(art.height), \(hold.rawValue))"
      }
    }
  }

  // The picture of a carried bag, its long side about 14 cm, its top edge at the hand.
  private func loadProp(_ uri: String) {
    propStatus = "loading"
    Self.loadArtMaterial(uri, eyeHoles: false, lift: true) { [weak self] result in
      guard let self else { return }
      guard case .success(let (art, material)) = result else {
        if case .failure(let why) = result { self.propStatus = "failed: " + why.message }
        return
      }
      self.propStatus = "ready (\(Int(art.solid * 100))% solid, \(art.width)x\(art.height))"
      let long: Float = 0.14, aspect = Float(art.height) / Float(art.width)
      let width = aspect > 1 ? long / aspect : long, height = width * aspect
      let card = ModelEntity(mesh: .generatePlane(width: width, height: height), materials: [material])
      card.position = [0, -height / 2 + 0.01, 0]
      self.ball.addChild(card)
    }
  }

  // Turns the held thing to face the camera, upright (a flat card is only drawn from the front).
  private func faceCamera() {
    guard let arView, let at = ballPosition else { return }
    let toCamera = simd_normalize(arView.cameraTransform.translation - at)
    let worldUp = SIMD3<Float>(0, 1, 0)
    let up = simd_normalize(worldUp - simd_dot(worldUp, toCamera) * toCamera)
    ball.orientation = simd_quatf(simd_float3x3(columns: (simd_cross(up, toCamera), up, toCamera)))
  }

  // colors: "core,start,end" as hex ("#ffaa00,…"); anything else is natural orange fire.
  private static func makeFireball(_ colors: String) -> Entity {
    let asked = colors.split(separator: ",").compactMap { color(hex: String($0)) }
    let fire = asked.count == 3 ? asked : [
      UIColor(red: 1, green: 0.78, blue: 0.3, alpha: 1),
      UIColor(red: 1, green: 0.92, blue: 0.6, alpha: 1),
      UIColor(red: 0.9, green: 0.2, blue: 0.03, alpha: 1),
    ]
    let holder = Entity()
    var core = UnlitMaterial(color: fire[0])
    core.blending = .transparent(opacity: 0.9)
    holder.addChild(ModelEntity(mesh: .generateSphere(radius: 0.018), materials: [core]))
    if #available(iOS 18.0, *) {
      var p = ParticleEmitterComponent()
      p.emitterShape = .sphere
      p.emitterShapeSize = [0.022, 0.022, 0.022]
      p.birthLocation = .volume
      p.speed = 0.03
      p.speedVariation = 0.02
      p.mainEmitter.birthRate = 1400
      p.mainEmitter.lifeSpan = 0.38
      p.mainEmitter.lifeSpanVariation = 0.12
      p.mainEmitter.size = 0.02
      p.mainEmitter.sizeVariation = 0.008
      p.mainEmitter.sizeMultiplierAtEndOfLifespan = 0.2
      p.mainEmitter.acceleration = [0, 0.35, 0]
      p.mainEmitter.blendMode = .additive
      p.mainEmitter.opacityCurve = .quickFadeInOut
      p.mainEmitter.color = .evolving(
        start: .single(fire[1]),
        end: .single(fire[2]))
      p.mainEmitter.noiseStrength = 0.05
      p.mainEmitter.noiseScale = 3
      holder.components.set(p)
    }
    return holder
  }

  private static func color(hex: String) -> UIColor? {
    guard hex.count == 7, hex.hasPrefix("#"), let value = UInt32(hex.dropFirst(), radix: 16) else { return nil }
    return UIColor(red: CGFloat((value >> 16) & 0xff) / 255, green: CGFloat((value >> 8) & 0xff) / 255,
                   blue: CGFloat(value & 0xff) / 255, alpha: 1)
  }

  // Called for every camera frame. Hand detection runs on every other frame, off the main thread,
  // and is skipped while the previous one is still working, so the picture never waits for it.
  func update(frame: ARFrame) {
    frameIndex += 1
    if frame.anchors.contains(where: { $0 is ARFaceAnchor }) { faces += 1 }
    let wantFace = rear && template != nil
    guard showBall || wantFace, !busy, frameIndex % 2 == 0, let arView else { return }
    busy = true
    let buffer = frame.capturedImage
    let fx = Float(frame.camera.intrinsics[0][0])
    let image = frame.camera.imageResolution
    let viewSize = arView.bounds.size
    let orientation = arView.window?.windowScene?.interfaceOrientation ?? .portrait
    let display = frame.displayTransform(for: orientation, viewportSize: viewSize)
    let request = self.request
    let faceRequest = self.faceRequest, template = self.template, wantHand = showBall, hang = hangProp, tray = fire != nil, grips = held != nil
    // The view shows the camera's own picture flipped.
    let flipped = display.a * display.d - display.b * display.c < 0
    let sky = Self.sky(in: arView), turn = Self.turn(for: frame.camera)
    let personRequest = grips ? self.personRequest : nil
    // How much a hand points up: 1 straight up, -1 hanging straight down.
    func lift(_ up: CGPoint) -> CGFloat { (up.x * sky.x + up.y * sky.y) / max(hypot(up.x, up.y), 1) }
    // The hand that had it last (screen points): it stays in that hand while that hand is seen.
    let lastPalm = CACurrentMediaTime() - lastHandSeen < 0.5 ? self.lastPalm : nil
    let heldSide = lastPalm == nil ? 0 : self.heldSide
    let taken = takenHands.compactMap { arView.project($0) }

    visionQueue.async { [weak self] in
      let t0 = CACurrentMediaTime()
      if wantHand {
        var requests: [VNRequest] = [request]
        if let personRequest { requests.append(personRequest) }
        try? VNImageRequestHandler(cvPixelBuffer: buffer, orientation: turn).perform(requests)
      }
      let person = personRequest.flatMap { PersonMask($0) }?.onScreen(display: display, size: viewSize, turn: turn)
      // Back camera: the person's face. Vision needs the picture upright for faces.
      var rearFace: (view: [CGPoint], depths: [Float], mesh: Bool)?
      if wantFace, let template {
        let upright = RearFace.orientation(display)
        let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: upright)
        let found = RearFace.find(last: self?.lastRearBox, attempt: self?.searchAttempt ?? 0) { region in
          faceRequest.regionOfInterest = region
          try? handler.perform([faceRequest])
          return faceRequest.results ?? []
        }
        self?.lastRearBox = found?.boundingBox
        if found == nil { self?.searchAttempt += 1 }
        func toScreen(_ pts: [CGPoint]) -> [CGPoint] {
          pts.map { p in
            let n = CGPoint(x: p.x / image.width, y: p.y / image.height).applying(display)
            return CGPoint(x: n.x * viewSize.width, y: n.y * viewSize.height)
          }
        }
        // Best: MediaPipe's 3D mesh. Eyes are about 6.3 cm apart: that gives the distance.
        if let face = found, let mesh = self?.meshFace,
           let fit = mesh.points(buffer: buffer, orientation: upright, box: face.boundingBox, bufferSize: image) {
          let depth = min(3, max(0.2, fx * 0.063 / Float(MeshFace.eyeGap(fit.points))))
          // MediaPipe's depth is in the same pixels as x: to metres at this distance.
          rearFace = (toScreen(fit.points), fit.z.map { depth + Float($0) * depth / fx }, true)
        } else if let face = found,
           let pts = RearFace.points(face, template: template, orientation: upright, bufferSize: image) {
          // A face side-on to the camera (MediaPipe can't find those): Vision's outline points.
          let depth = min(3, max(0.2, fx * 0.063 / Float(RearFace.eyeGap(pts, template: template))))
          let depths = template.canonical.map { c -> Float in
            // A face is rounded: the middle (nose) is nearer the camera than the outline.
            let r2 = (c[0] * c[0] + (c[1] - 0.6) * (c[1] - 0.6)) / (1.4 * 1.4)
            return depth - 0.03 * max(0, 1 - r2)
          }
          rearFace = (toScreen(pts), depths, false)
        }
      }
      // Vision: normalized, origin bottom-left. ARKit display transform: origin top-left.
      func toView(_ p: CGPoint) -> CGPoint {
        let n = CGPoint(x: p.x, y: 1 - p.y).applying(display)
        return CGPoint(x: n.x * viewSize.width, y: n.y * viewSize.height)
      }
      var found: (palm: CGPoint, up: CGPoint, depth: Float, seen: HandSeen)?
      var near: (palm: CGPoint, up: CGPoint, depth: Float, seen: HandSeen, distance: CGFloat)?
      for hand in wantHand ? (request.results ?? []) : [] {
        guard let joints = try? hand.recognizedPoints(.all) else { continue }
        let points = joints.mapValues { (location: Self.unturn($0.location, turn), confidence: $0.confidence) }
        guard let wrist = points[.wrist], let middle = points[.middleMCP],
              wrist.confidence > 0.3, middle.confidence > 0.3 else { continue }
        let palmNames: [VNHumanHandPoseObservation.JointName] = [.wrist, .indexMCP, .middleMCP, .ringMCP, .littleMCP]
        let palmJoints = palmNames.compactMap { points[$0] }.filter { $0.confidence > 0.3 }.map(\.location)
        if palmJoints.count >= 4 {
          let cx = palmJoints.map(\.x).reduce(0, +) / CGFloat(palmJoints.count)
          let cy = palmJoints.map(\.y).reduce(0, +) / CGFloat(palmJoints.count)
          let palm = toView(CGPoint(x: cx, y: cy))
          if taken.contains(where: { hypot($0.x - palm.x, $0.y - palm.y) < viewSize.width * 0.15 }) { continue }
          let wristView = toView(wrist.location), middleView = toView(middle.location)
          // "Up" from the palm: from the wrist toward the knuckles, so the ball sits over the palm
          // whichever way the hand is turned.
          let up = CGPoint(x: middleView.x - wristView.x, y: middleView.y - wristView.y)
          // Distance from the camera: a palm (wrist to middle knuckle) is about 8.5 cm long.
          let lengthPx = hypot((wrist.location.x - middle.location.x) * image.width,
                               (wrist.location.y - middle.location.y) * image.height)
          var perMetre = lengthPx / 0.085
          // A palm held up like a tray points at the camera and looks short, so it would seem far
          // away. For the fireball the knuckles count too: index to little is about 6 cm.
          if tray || grips, let index = points[.indexMCP], let little = points[.littleMCP], index.confidence > 0.3, little.confidence > 0.3 {
            let across = hypot((index.location.x - little.location.x) * image.width,
                               (index.location.y - little.location.y) * image.height)
            perMetre = max(perMetre, across / 0.06)
          }
          let seen = HandSeen(joints, looksRight: hand.chirality == .right, flipped: flipped, person: person) { toView(Self.unturn($0, turn)) }
          let depth = min(1.2, max(0.15, fx / Float(max(perMetre, 1))))
          // A hand with its fingers pointing down is hanging by the side, not holding anything.
          let pointingDown = lift(up) <= -0.5
          if let lastPalm {
            let d = hypot(palm.x - lastPalm.x, palm.y - lastPalm.y)
            // A prop never hops to the other hand when its own drops out of the picture.
            let other = grips && abs(heldSide) > 0.4 && (heldSide > 0) != seen.looksRight
            if d < viewSize.width * (other ? 0.1 : 0.25), near == nil || d < near!.distance { near = (palm, up, depth, seen, d) }
          }
          // A carried bag hangs from a lowered hand (preferred); anything else needs a raised one.
          if hang {
            let foundDown = found.map { lift($0.up) <= -0.5 } ?? false
            if found == nil || (pointingDown && !foundDown) { found = (palm, up, depth, seen) }
            continue
          }
          // The fireball takes any hand there is.
          guard !pointingDown || tray else { continue }
          // Of two raised hands, the higher one.
          func height(_ p: CGPoint) -> CGFloat { p.x * sky.x + p.y * sky.y }
          if found == nil || height(palm) > height(found!.palm) { found = (palm, up, depth, seen) }
        }
      }
      if grips, lastPalm != nil { found = nil }
      if let near, hang || tray || lift(near.up) > -0.5 { found = (near.palm, near.up, near.depth, near.seen) }
      let ms = (CACurrentMediaTime() - t0) * 1000
      DispatchQueue.main.async {
        guard let self else { return }
        self.busy = false
        self.visionMs += ms
        if wantFace { self.rearMs += ms; self.rearPasses += 1 }
        if let found { self.hands += 1; self.lastPalm = found.palm; self.place(found.palm, found.up, found.depth, found.seen, sky) }
        if let rearFace { self.faces += 1; self.placeRearFace(rearFace.view, depths: rearFace.depths, mesh: rearFace.mesh) }
      }
    }
  }

  // The person's face points (on screen) and distance -> a mesh wearing the mask, in the world.
  private func placeRearFace(_ view: [CGPoint], depths: [Float], mesh: Bool) {
    guard let arView else { return }
    let canonical: [[Float]], triangles: [[UInt32]]
    if mesh, let meshTemplate {
      canonical = meshTemplate.canonical; triangles = meshTemplate.triangles
    } else if !mesh, let template {
      canonical = template.canonical; triangles = template.triangles
    } else { return }
    guard view.count == canonical.count, depths.count == view.count else { return }
    var world: [SIMD3<Float>] = []
    world.reserveCapacity(view.count)
    for (p, d) in zip(view, depths) {
      guard let ray = arView.ray(through: p) else { return }
      world.append(ray.origin + simd_normalize(ray.direction) * d)
    }
    // Steadier: blend with the last frame (unless the face jumped or the kind of mesh changed).
    if let old = rearPoints, old.count == world.count, simd_distance(old[0], world[0]) < 0.2 {
      world = zip(old, world).map { $0 + ($1 - $0) * 0.6 }
    }
    rearPoints = world
    rearKind = mesh ? "mesh" : "outline"
    lastRearFace = CACurrentMediaTime()
    if showShirt { placeShirt(faceAt: world.reduce(.zero, +) / Float(world.count)) }

    guard showMask, let meta, let maskMaterial else { return }
    let gapU = meta.rightEye[0] - meta.leftEye[0]
    let midU = (meta.leftEye[0] + meta.rightEye[0]) / 2, eyeV = (meta.leftEye[1] + meta.rightEye[1]) / 2
    let uvs = canonical.map { c -> SIMD2<Float> in
      let u = midU + c[0] * gapU, v = eyeV + c[1] * gapU * meta.width / meta.height
      return [u, 1 - v]
    }
    var tris: [UInt32] = []
    tris.reserveCapacity(triangles.count * 6)
    for t in triangles {
      let a = view[Int(t[0])], b = view[Int(t[1])], c = view[Int(t[2])]
      // The 3D mesh: leave out the far side of a turned face (triangles facing away on screen).
      if mesh, (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) >= 0 { continue }
      // Both windings, so it shows whichever way RealityKit thinks it faces.
      tris += [t[0], t[1], t[2], t[0], t[2], t[1]]
    }
    var descriptor = MeshDescriptor(name: "rear-face")
    descriptor.positions = MeshBuffer(world)
    descriptor.textureCoordinates = MeshBuffer(uvs)
    descriptor.primitives = .triangles(tris)
    if let mesh = try? MeshResource.generate(from: [descriptor]) {
      rearModel.model = ModelComponent(mesh: mesh, materials: [maskMaterial])
      rearModel.isEnabled = true
    }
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

  // Plum's body, while it is worn: what is in the hand goes in front of the paw.
  weak var overBody: PlumBody?

  private func place(_ palm: CGPoint, _ up: CGPoint, _ seenDepth: Float, _ seen: HandSeen, _ sky: CGPoint) {
    guard let arView else { return }
    var depth = seenDepth
    if let overBody, let ray = arView.ray(through: palm) { depth = overBody.front(of: ray.origin + simd_normalize(ray.direction) * depth, depth) }
    held?.overPaw = overBody != nil
    if let held {
      if let at = held.update(seen, depth: depth, size: HeldProp.usual * handSize, sky: sky, face: face, in: arView) {
        let side: Float = seen.looksRight ? 1 : -1
        heldSide = CACurrentMediaTime() - lastHandSeen > 0.5 ? side : heldSide + (side - heldSide) * 0.2
        ballPosition = at
        lastHandSeen = CACurrentMediaTime()
      }
      return
    }
    // The fireball stands on the hand (raised below), so the hand stays in view. The one made of particles: half a palm-length
    // from the palm centre toward the fingers, a little in front of the hand. A prop picture: in the
    // palm itself.
    let reach: CGFloat = fire != nil ? 0 : hangProp ? 0.2 : (holdingProp ? 0.12 : 0.55)
    let top = fire == nil ? 0 : CGFloat(HandSeen.top(seen.points, sky: [Float(sky.x), Float(sky.y)]))
    let target = CGPoint(x: palm.x + up.x * reach + sky.x * top, y: palm.y + up.y * reach + sky.y * top)
    guard let ray = arView.ray(through: target) else { return }
    let dir = simd_normalize(ray.direction)
    var p = ray.origin + dir * (depth - 0.03)
    // Real size next to the hand, a little bigger far away so it still shows.
    let fireScale = max(0.85, min(1.1, depth / 0.6)) * handSize
    if fire != nil { p.y += Fireball.radius * fireScale * 1.15 }
    if let old = ballPosition, simd_distance(old, p) < 0.25 {
      ballPosition = old + (p - old) * (hangProp ? 0.35 : 0.55)
    } else {
      ballPosition = p
    }
    ball.position = ballPosition!
    let scale = max(0.6, min(1.6, depth / 0.4)) * handSize  // keep it about palm-sized as the hand moves away
    ball.scale = [scale, scale, scale]
    fire?.hold(at: ballPosition!, scale: fireScale)
    faceCamera()
    lastHandSeen = CACurrentMediaTime()
    ball.isEnabled = true
  }

  // What the face mask is doing, for the dev stats.
  var maskState: String {
    if rear {
      let ms = rearPasses > 0 ? Int(rearMs / Double(rearPasses)) : 0
      return "back: \(rearKind.isEmpty ? "no face yet" : rearKind), mediapipe \(meshTemplate == nil ? "not loaded" : "ready"), \(ms) ms per look"
    }
    let anchored = faceRoot?.isAnchored ?? false
    return "root \(faceRoot == nil ? "none" : (anchored ? "anchored" : "not anchored")), model \(maskModel.model == nil ? "none" : "set"), parent \(maskModel.parent == nil ? "none" : "yes"), \(uvRange)"
  }

  // Where the face is in the world, while it is seen.
  var face: SIMD3<Float>? {
    guard CACurrentMediaTime() - max(lastFaceSeen, lastRearFace) < 1 else { return nil }
    if rear { return rearPoints.map { $0.reduce(.zero, +) / Float($0.count) } }
    return faceRoot?.position(relativeTo: nil)
  }

  // Every rendered frame: what was in the hand goes away when no hand is in view.
  func tick() {
    frames += 1
    if rear, rearModel.isEnabled, CACurrentMediaTime() - lastRearFace > 0.4 { rearModel.isEnabled = false }
    if showShirt, shirtCard.isEnabled, CACurrentMediaTime() - lastBodySeen > 0.6 { shirtCard.isEnabled = false }
    if onHead, CACurrentMediaTime() - lastFaceSeen > 1 { fire?.lost() }
    guard showBall else { return }
    let now = CACurrentMediaTime()
    held?.tick(gone: now - lastHandSeen)
    // The fireball is kept a little longer where it was: finding the hand can fail for a moment.
    guard now - lastHandSeen > (fire == nil ? 0.35 : 1) else { return }
    // The fireball and a prop picture are only ever in the hand: they go away with it. (The fireball
    // made of particles waits by the face.)
    guard fire == nil, !holdingProp, let root = faceRoot, now - lastFaceSeen < 0.5 else {
      ball.isEnabled = false
      held?.root.isEnabled = false
      fire?.lost()
      return
    }
    // The face's right side, at cheek height, a little in front (appears to the right on screen).
    let bob = Float(sin(now * 3)) * 0.008
    let target = root.convert(position: [-0.14, -0.02 + bob, 0.05], to: nil)
    if ball.isEnabled, let old = ballPosition, simd_distance(old, target) < 0.4 {
      ballPosition = old + (target - old) * 0.2
    } else {
      ballPosition = target
    }
    ball.position = ballPosition!
    ball.scale = [0.85, 0.85, 0.85]
    faceCamera()
    ball.isEnabled = true
  }
}

// Draw order shared by the 3D character and the face worn on it: the character first, then the face.
enum FxDrawOrder {
  @available(iOS 18.0, *)
  static let group = ModelSortGroup()
}
