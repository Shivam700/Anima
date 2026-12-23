import ARKit
import RealityKit
import UIKit
import Vision

// What is worn on the face, wrapped onto ARKit's live face mesh, so it turns, tilts and moves with the face:
// - "mask": Shiv's fire mask (bundled artwork). The mouth and eyes stay open, and flames rise from the top of
//   the head.
// - "art": a painting or a prop's picture. If it has a face, its eyes are found (Vision) and lined up with the
//   real eyes.
// On the back camera it goes on the face of the person in front of it (RearFace.swift, MeshFace.swift).
// With nothing worn it still knows where the face is.
final class FaceMask {
  // What there is to wear. The same again changes nothing.
  struct Wanted: Equatable {
    let art: String  // the picture; empty: none
    let fire: Bool  // Shiv's mask, with its flame crown and the flames off the top of the head
    let rear: Bool  // the back camera (world tracking)
    init(effects: [String], art: String, rear: Bool) {
      self.art = effects.contains("art") ? art : ""
      fire = self.art.isEmpty && effects.contains("mask")
      self.rear = rear
    }
  }
  let wanted: Wanted
  private weak var arView: ARView?
  private let showMask: Bool
  private var showFire: Bool { wanted.fire }
  private var rear: Bool { wanted.rear }
  private var uvRange = ""

  // Face
  private var faceRoot: AnchorEntity?
  private var faceID: UUID?
  private let maskModel = ModelEntity()
  private let crown = ModelEntity()
  private var maskMaterial: UnlitMaterial?
  private var meta: MaskMeta?
  private var triangles: [UInt32] = []
  // The face's points at rest and where the artwork sits on them (see update(face:)).
  private var restPositions: [SIMD3<Float>] = []
  private var restUVs: [SIMD2<Float>] = []

  // Back camera: another person's face (Vision landmarks, see RearFace.swift).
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

  private var lastFaceSeen: TimeInterval = 0
  private let visionQueue = DispatchQueue(label: "anima.back-face", qos: .userInteractive)
  private var busy = false
  private var frameIndex = 0

  // Counts since the last report: rendered frames, frames with a face.
  private(set) var frames = 0
  private(set) var faces = 0
  // The "art" effect: "" (not used), "loading", "ready" or "failed: …".
  private(set) var artStatus = ""
  // The worn picture is still being prepared: the face it replaces should stay on until then.
  private(set) var preparing = false
  // Called once, when the worn picture is first drawn on the face (or could not be prepared).
  var onShown: (() -> Void)?
  // Pictures already prepared for wearing (by file), so wearing one again is instant.
  private static var prepared: [String: (MaskMeta, UnlitMaterial)] = [:]

  private struct MaskMeta: Decodable {
    let width: Float
    let height: Float
    let leftEye: [Float]  // image left (the face's right eye), normalized, origin top-left
    let rightEye: [Float]
  }

  init(arView: ARView, _ wanted: Wanted) {
    self.arView = arView
    self.wanted = wanted
    showMask = wanted.fire || !wanted.art.isEmpty
    if !wanted.art.isEmpty { loadArt(wanted.art) } else if showMask { loadMask() }
    if rear, showMask {
      template = PictureMaterial.asset("face-template", "json").flatMap(FaceTemplate.load)
      // MediaPipe takes a moment to load: on the Vision queue, so the camera never waits.
      if let model = PictureMaterial.asset("face_landmarker", "task"), let layout = PictureMaterial.asset("mesh-template", "json") {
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
  }

  func remove() {
    rearRoot.removeFromParent()
    faceRoot?.removeFromParent()
  }

  func resetCounts() {
    frames = 0
    faces = 0
    rearMs = 0
    rearPasses = 0
  }

  // MARK: - Mask

  private func loadMask() {
    guard
      let metaURL = PictureMaterial.asset("fire-mask", "json"),
      let data = try? Data(contentsOf: metaURL),
      let meta = try? JSONDecoder().decode(MaskMeta.self, from: data),
      let texURL = PictureMaterial.asset("fire-mask", "png"),
      let texture = try? TextureResource.load(contentsOf: texURL)
    else { return }
    self.meta = meta
    restUVs = []
    maskMaterial = Self.cutout(texture, alpha: "fire-mask-alpha")

    // The flames above the forehead, beyond the face mesh: the top of the same artwork on a flat card.
    if let topURL = PictureMaterial.asset("fire-mask-top", "png"), let top = try? TextureResource.load(contentsOf: topURL) {
      crown.model = ModelComponent(mesh: .generatePlane(width: 1, height: 1), materials: [Self.cutout(top, alpha: "fire-mask-top-alpha")])
    }
  }

  // Artwork drawn with its see-through parts see-through: the opacity comes from a separate
  // greyscale image (white = solid), since the colour texture's own alpha rendered as black.
  private static func cutout(_ texture: TextureResource, alpha: String) -> UnlitMaterial {
    var material = UnlitMaterial()
    material.color = .init(tint: .white, texture: .init(texture))
    if let url = PictureMaterial.asset(alpha, "png"), let opacity = try? TextureResource.load(contentsOf: url, withName: nil, options: .init(semantic: .scalar)) {
      material.blending = .transparent(opacity: .init(scale: 1, texture: .init(opacity)))
    } else {
      material.blending = .transparent(opacity: 1.0)
    }
    return material
  }

  func update(face anchor: ARFaceAnchor) {
    guard let arView else { return }
    if anchor.isTracked { lastFaceSeen = CACurrentMediaTime() }
    // Attach to the face ARKit is tracking now (after a reset the old face anchor is gone, and an
    // entity attached to it would never show).
    if faceRoot == nil || faceID != anchor.identifier {
      faceRoot?.removeFromParent()
      faceID = anchor.identifier
      let root = AnchorEntity(anchor: anchor)
      if showMask { root.addChild(maskModel) }
      if showFire {
        root.addChild(crown)
        if #available(iOS 18.0, *) { root.addChild(Self.makeHeadFlames()) }
      }
      arView.scene.addAnchor(root)
      faceRoot = root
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
    descriptor.primitives = .triangles(triangles)
    if let mesh = try? MeshResource.generate(from: [descriptor]) {
      maskModel.model = ModelComponent(mesh: mesh, materials: [maskMaterial])
      maskModel.scale = [1.02, 1.02, 1.02]  // sit just on top of the skin
      if preparing { shown() }
    }

    guard showFire else { return }
    // The crown card covers the artwork's top 42%, centred on the face, a little behind the forehead.
    let widthM = 1 / uPerMetre, heightM = 0.42 / vPerMetre
    crown.scale = [widthM, heightM, 1]
    crown.position = [midX + (0.5 - midU) / uPerMetre, eyeY + (eyeV - 0.21) / vPerMetre, 0.035]
  }

  // MARK: - A picture as a mask

  // The art can be a file:// URI (uploaded or saved), a data: URI (made with Describe) or a web link.
  // It becomes two PNG files loaded exactly like the bundled fire mask (the path known to draw).
  // Each load gets new file names: RealityKit caches textures by file.
  private func loadArt(_ uri: String) {
    preparing = true
    if let (meta, material) = Self.prepared[uri] {
      self.meta = meta
      maskMaterial = material
      artStatus = "ready (prepared before)"
      return
    }
    artStatus = "loading"
    // "…#whole": a painting, worn as it is. Otherwise lift: a picture with a plain background (a made
    // prop worn on the face) is cut out first.
    PictureMaterial.load(uri, eyeHoles: true, lift: true, worn: true) { [weak self] result in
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
        Self.prepared[uri] = (meta, material)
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

  // MARK: - The back camera's face

  // Called for every camera frame. The face is looked for on every other one, off the main thread, and
  // not while the last look is still running, so the picture never waits for it.
  func update(frame: ARFrame) {
    frameIndex += 1
    if frame.anchors.contains(where: { $0 is ARFaceAnchor }) { faces += 1 }
    guard rear, let template, !busy, frameIndex % 2 == 0, let arView else { return }
    busy = true
    let picture = Picture(frame, in: arView)
    let buffer = picture.buffer, image = picture.size, fx = picture.focal, display = picture.display, viewSize = picture.view
    let faceRequest = self.faceRequest

    visionQueue.async { [weak self] in
      let t0 = CACurrentMediaTime()
      var rearFace: (view: [CGPoint], depths: [Float], mesh: Bool)?
      // Vision needs the picture upright for faces.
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
      let ms = (CACurrentMediaTime() - t0) * 1000
      DispatchQueue.main.async {
        guard let self else { return }
        self.busy = false
        self.rearMs += ms
        self.rearPasses += 1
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

  // Every rendered frame.
  func tick() {
    frames += 1
    if rear, rearModel.isEnabled, CACurrentMediaTime() - lastRearFace > 0.4 { rearModel.isEnabled = false }
  }
}
