import AVFoundation
import CoreVideo
import Metal
import MetalPerformanceShaders
import RealityKit

// Records exactly what the ARView draws (camera picture plus 3D objects, no app buttons) to an
// .mp4. Each frame is copied from RealityKit's post-process step into a pixel buffer, scaled to
// `width` pixels wide, and appended to an AVAssetWriter.
final class ArRecorder {
  private let writer: AVAssetWriter
  private let input: AVAssetWriterInput
  private let adaptor: AVAssetWriterInputPixelBufferAdaptor
  private let audioInput: AVAssetWriterInput?
  private let audioFormat: AVAudioFormat?
  private let queue = DispatchQueue(label: "anima.ar-recorder")
  private var textureCache: CVMetalTextureCache?
  private var scaler: MPSImageBilinearScale?
  private var startTime: TimeInterval?
  private var finished = false
  // The last times written: each new frame / sound buffer must come after them, or the writer
  // stops for good (and the take is lost).
  private var lastVideo = CMTime.negativeInfinity
  private var audioEnd = CMTime.zero
  // Why the take failed, if it did (for the dev stats).
  private(set) var problem = ""
  let url: URL

  // 2.5 Mbps keeps a 5 s take near 1.5 MB, so it uploads in about a second.
  // `audioFormat`: the microphone's format, for a sound track (nil = silent).
  init(sourceSize: CGSize, audioFormat: AVAudioFormat? = nil, width: Int = 720) throws {
    // Even dimensions keep the H.264 encoder happy.
    let w = width
    let h = Int((Double(width) * Double(sourceSize.height) / Double(sourceSize.width)) / 2) * 2
    url = FileManager.default.temporaryDirectory.appendingPathComponent("ar-take-\(UUID().uuidString).mp4")
    writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: w,
      AVVideoHeightKey: h,
      AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 2_500_000],
    ])
    input.expectsMediaDataInRealTime = true
    adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: w,
      kCVPixelBufferHeightKey as String: h,
      kCVPixelBufferMetalCompatibilityKey as String: true,
    ])
    writer.add(input)
    self.audioFormat = audioFormat
    if let audioFormat {
      let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: audioFormat.sampleRate,
        AVNumberOfChannelsKey: min(Int(audioFormat.channelCount), 2),
        // Less for a low-quality microphone, which can't have as much.
        AVEncoderBitRateKey: min(96_000, Int(audioFormat.sampleRate) * 4),
      ])
      audio.expectsMediaDataInRealTime = true
      if writer.canAdd(audio) { writer.add(audio); audioInput = audio } else { audioInput = nil }
    } else {
      audioInput = nil
    }
    guard writer.startWriting() else { throw writer.error ?? NSError(domain: "ArRecorder", code: 1) }
  }

  // Called from ARView's post-process callback, on the render thread, for every frame.
  // `frame`: what was drawn (the camera picture with the effects), when not the source texture.
  func capture(_ context: ARView.PostProcessContext, frame: MTLTexture? = nil) {
    guard !finished, input.isReadyForMoreMediaData, let pool = adaptor.pixelBufferPool else { return }
    if textureCache == nil {
      CVMetalTextureCacheCreate(nil, nil, context.device, nil, &textureCache)
      scaler = MPSImageBilinearScale(device: context.device)
    }
    guard let cache = textureCache, let scaler else { return }

    var buffer: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer)
    guard let buffer else { return }
    var cvTexture: CVMetalTexture?
    CVMetalTextureCacheCreateTextureFromImage(
      nil, cache, buffer, nil, .bgra8Unorm,
      CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer), 0, &cvTexture)
    guard let cvTexture, let target = CVMetalTextureGetTexture(cvTexture) else { return }

    // Scales and converts the frame's colour format in one GPU pass.
    scaler.encode(commandBuffer: context.commandBuffer, sourceTexture: frame ?? context.sourceColorTexture, destinationTexture: target)

    let now = CACurrentMediaTime()
    context.commandBuffer.addCompletedHandler { [weak self] _ in
      guard let self else { return }
      _ = cvTexture  // keep the texture alive until the GPU has written it
      self.queue.async {
        guard !self.finished, self.writer.status == .writing, self.input.isReadyForMoreMediaData else { return }
        if self.startTime == nil {
          self.startTime = now
          self.writer.startSession(atSourceTime: .zero)
        }
        let time = CMTime(seconds: now - (self.startTime ?? now), preferredTimescale: 60_000)
        guard time > self.lastVideo else { return }
        if self.adaptor.append(buffer, withPresentationTime: time) {
          self.lastVideo = time
        } else {
          self.note("video")
        }
      }
    }
  }

  // A microphone buffer (audio thread). Copied straight away; written once the video has started,
  // on the same clock as the frames.
  func appendAudio(_ pcm: AVAudioPCMBuffer, _ time: AVAudioTime) {
    // Another microphone took over mid-take: its sound can't go on the same track, and trying would
    // lose the take.
    guard let audioInput, !finished, time.isHostTimeValid,
          pcm.format.sampleRate == audioFormat?.sampleRate, pcm.format.channelCount == audioFormat?.channelCount else { return }
    let seconds = AVAudioTime.seconds(forHostTime: time.hostTime)
    guard let sample = Self.sampleBuffer(pcm) else { return }
    queue.async {
      guard !self.finished, self.writer.status == .writing, let start = self.startTime, seconds >= start,
            audioInput.isReadyForMoreMediaData else { return }
      let rate = CMTimeScale(pcm.format.sampleRate)
      // Never overlapping the sound already written.
      let pts = max(CMTime(seconds: seconds - start, preferredTimescale: rate), self.audioEnd)
      let length = CMTime(value: CMTimeValue(pcm.frameLength), timescale: rate)
      if let timed = try? CMSampleBuffer(copying: sample, withNewTiming: [
        CMSampleTimingInfo(duration: CMTime(value: 1, timescale: CMTimeScale(pcm.format.sampleRate)),
                           presentationTimeStamp: pts, decodeTimeStamp: .invalid),
      ]) {
        if audioInput.append(timed) { self.audioEnd = pts + length } else { self.note("audio") }
      }
    }
  }

  private static func sampleBuffer(_ pcm: AVAudioPCMBuffer) -> CMSampleBuffer? {
    var format: CMAudioFormatDescription?
    guard CMAudioFormatDescriptionCreate(allocator: nil, asbd: pcm.format.streamDescription, layoutSize: 0, layout: nil,
                                         magicCookieSize: 0, magicCookie: nil, extensions: nil,
                                         formatDescriptionOut: &format) == noErr, let format else { return nil }
    var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: CMTimeScale(pcm.format.sampleRate)),
                                    presentationTimeStamp: .zero, decodeTimeStamp: .invalid)
    var sample: CMSampleBuffer?
    guard CMSampleBufferCreate(allocator: nil, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil, refcon: nil,
                               formatDescription: format, sampleCount: CMItemCount(pcm.frameLength),
                               sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 0,
                               sampleSizeArray: nil, sampleBufferOut: &sample) == noErr, let sample else { return nil }
    // Copies the audio, so the microphone can reuse its buffer.
    guard CMSampleBufferSetDataBufferFromAudioBufferList(sample, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
                                                         flags: 0, bufferList: pcm.audioBufferList) == noErr else { return nil }
    return sample
  }

  private func note(_ what: String) {
    if problem.isEmpty { problem = "\(what): \(writer.error?.localizedDescription ?? "status \(writer.status.rawValue)")" }
  }

  func finish(_ done: @escaping (URL?) -> Void) {
    queue.async {
      guard !self.finished else { return done(nil) }
      self.finished = true
      guard self.startTime != nil else {
        self.writer.cancelWriting()
        return done(nil)
      }
      self.input.markAsFinished()
      self.audioInput?.markAsFinished()
      self.writer.finishWriting {
        if self.writer.status != .completed { self.note("finish") }
        done(self.writer.status == .completed ? self.url : nil)
      }
    }
  }
}
