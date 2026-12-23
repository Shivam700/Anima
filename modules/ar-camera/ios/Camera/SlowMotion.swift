import AVFoundation

// Writes a slowed-down copy of a video (no sound) next to the app's other temporary files.
enum SlowMotion {
  struct Failure: LocalizedError {
    let errorDescription: String?
  }

  static func export(_ source: URL, rate: Double) async throws -> URL {
    let asset = AVURLAsset(url: source)
    let duration = try await asset.load(.duration)
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw Failure(errorDescription: "That video has no picture.")
    }
    let composition = AVMutableComposition()
    guard let videoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { throw Failure(errorDescription: "Could not slow that video down.") }
    let range = CMTimeRange(start: .zero, duration: duration)
    try videoTrack.insertTimeRange(range, of: track, at: .zero)
    videoTrack.preferredTransform = try await track.load(.preferredTransform)
    composition.scaleTimeRange(range, toDuration: CMTimeMultiplyByFloat64(duration, multiplier: 1 / rate))

    guard let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
      throw Failure(errorDescription: "Could not slow that video down.")
    }
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("slow-\(UUID().uuidString).mp4")
    session.outputURL = url
    session.outputFileType = .mp4
    await session.export()
    guard session.status == .completed else {
      throw Failure(errorDescription: session.error?.localizedDescription ?? "Could not slow that video down.")
    }
    return url
  }
}
