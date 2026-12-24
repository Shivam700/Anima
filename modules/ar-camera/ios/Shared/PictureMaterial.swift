import RealityKit
import UIKit

// A picture made ready to draw, for whatever wears or holds one: cut out (ArtMask.swift) and see-through
// where it should be.
enum PictureMaterial {
  static func asset(_ name: String, _ ext: String) -> URL? {
    guard let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle") else { return nil }
    return Bundle(url: bundleURL)?.url(forResource: name, withExtension: ext)
  }

  struct LoadError: Error { let message: String }

  // Reads the art, prepares it (off the main thread) and makes its material (on the main thread).
  static func load(_ uri: String, eyeHoles: Bool, lift: Bool = false, worn: Bool = false,
                   done: @escaping (Result<(ArtMask, UnlitMaterial), LoadError>) -> Void) {
    // "…#whole": a painting, never cut out. `worn`: over the face, which it then covers completely.
    let painting = uri.hasSuffix("#whole"), whole = painting && worn, cuts = lift && !painting
    let address = painting ? String(uri.dropLast(6)) : uri
    let url = address.hasPrefix("/") ? URL(fileURLWithPath: address) : URL(string: address)
    DispatchQueue.global(qos: .userInitiated).async {
      func fail(_ why: String) { DispatchQueue.main.async { done(.failure(LoadError(message: why))) } }
      guard let url, let data = try? Data(contentsOf: url) else { return fail("could not read the image") }
      guard let art = ArtMask.make(from: data, maxSide: whole ? 1600 : 1024, eyeHoles: eyeHoles, lift: cuts, whole: whole, face: { picture in
        guard let model = asset("face_landmarker", "task"), let layout = asset("mesh-template", "json"),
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
}
