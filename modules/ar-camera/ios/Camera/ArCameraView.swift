import ARKit
import Combine
import ExpoModulesCore
import MetalPerformanceShaders
import RealityKit
import UIKit

// A live camera with ARKit world tracking. Tapping places a plane in the sky along the
// tapped direction; it is pinned to the world, not the screen, so it stays put while the
// phone moves and flies a slow circle around the spot where it was placed.
class ArCameraView: ExpoView, ARSessionDelegate {
  let onPlaced = EventDispatcher()
  let onTrackingChange = EventDispatcher()
  let onFxStats = EventDispatcher()
  let onTurn = EventDispatcher()
  let onSpeech = EventDispatcher()
  let onSpeechState = EventDispatcher()

  // Voice commands: while true, the microphone listens on the phone and reports what it hears.
  private lazy var listener: SpeechListener = {
    let l = SpeechListener()
    l.onText = { [weak self] text, segment in self?.onSpeech(["text": text, "segment": segment]) }
    l.onState = { [weak self] state in self?.onSpeechState(["state": state]) }
    return l
  }()
  var voiceHints: [String] = [] {
    didSet { listener.hints = voiceHints }
  }
  var listening = false {
    didSet {
      guard listening != oldValue else { return }
      if listening && window != nil { listener.start() } else { listener.stop() }
    }
  }

  // Live effects ("mask", "fireball", …). With no effects and no `camera`, the view is the world AR
  // camera (tap to place).
  var effects: [String] = [] {
    didSet {
      guard effects != oldValue, running else { return }
      // In effects mode: swap them on the running camera (no restart, no stutter).
      // Between the world camera and effects mode: a different AR session, so restart.
      if fxMode(effects, camera) && fxMode(oldValue, camera) {
        swapEffects()
      } else {
        stop()
        start()
      }
    }
  }
  // Which camera the effects use: "front" (selfie, 3D face tracking) or "back" (on the person in
  // front of the phone). Set by Live FX (even with no effect on, so turning effects off never
  // changes the camera). Switching keeps the view, and any recording, running.
  var camera = "" {
    didSet {
      guard camera != oldValue, running else { return }
      if fxMode(effects, camera) && fxMode(effects, oldValue) {
        configKind = ""  // another camera: always restart the session
        swapEffects()
        activeCamera = rear ? "back" : "front"
        body?.remove()
        body = nil
        updatePins()
      } else {
        stop()
        start()
      }
    }
  }
  private var rear: Bool { camera == "back" }
  // What the AR session actually runs ("front" / "back" / "world"), reported in the stats.
  private var activeCamera = ""
  private func fxMode(_ effects: [String], _ camera: String) -> Bool { !effects.isEmpty || !camera.isEmpty }

  private func effectsConfig() -> ARConfiguration {
    if rear {
      let config = ARWorldTrackingConfiguration()
      config.worldAlignment = .gravity
      return config
    }
    let config = ARFaceTrackingConfiguration()
    config.maximumNumberOfTrackedFaces = 1
    return config
  }

  // The artwork file worn by the "art" effect.
  var art = "" {
    didSet {
      guard art != oldValue, running, effects.contains("art") else { return }
      swapEffects()
    }
  }
  // The prop picture the "prop" effect holds in the hand.
  var prop = "" {
    didSet {
      guard prop != oldValue, running, effects.contains("prop") else { return }
      swapEffects()
    }
  }
  // The fireball's colours, "core,start,end" in hex; empty = natural orange fire.
  var fireColors = "" {
    didSet {
      guard fireColors != oldValue, running else { return }
      if burning { swapEffects() } else { fire?.prepare(fireColors) }
    }
  }
  // Things worn on parts of the body (BodyPins.swift), as JSON.
  var pins = "" {
    didSet { if pins != oldValue, running { updatePins() } }
  }
  private var body: BodyPins?
  // Finds the hands, the body and the person's outline, once for everything that needs them.
  private let seeing = Seeing()
  // How big what is in the hand is, 1 = as usual.
  var handSize: Float = 1 {
    didSet {
      // In place: making the effect again would take the prop out of the hand while its picture loads.
      hand?.handSize = handSize
    }
  }
  // The fire is in the hand or on the head.
  private var burning: Bool { effects.contains("fireball") || effects.contains("headfire") }
  private var hand: HandHold?
  private var fire: Fireball?
  private var worn: FaceMask?  // not `mask`, which every UIView has
  // The mask being replaced: kept on (and moving) until the new one has its face drawn, so
  // a new mask goes straight on over the old face with nothing showing in between.
  private var outgoing: FaceMask?
  // The "plum" effect: Plum's furry head worn over the person's.
  private var plum: PlumHead?
  // The "plumbody" effect, with "plum": Plum's body over the person's.
  private var plumBody: PlumBody?
  // What paints out the person round it (read by the render step, so behind a lock).
  private var eraser: PersonEraser? {
    get { eraserLock.lock(); defer { eraserLock.unlock() }; return _eraser }
    set { eraserLock.lock(); _eraser = newValue; eraserLock.unlock() }
  }
  private var _eraser: PersonEraser?
  private let eraserLock = NSLock()
  // Which character that head is: a Look as JSON, empty for Plum.
  var look = "" {
    didSet { if look != oldValue, running { plum?.wear(look); plumBody?.wear(look) } }
  }
  // The painting behind the person: a picture's address, empty for none.
  var backdrop = "" {
    didSet { if backdrop != oldValue, running { updateBackdrop() } }
  }
  private var behind: Backdrop?
  // Which AR configuration is running, so a change of effects that needs another one restarts it.
  private var configKind = ""
  private func configName(_ config: ARConfiguration) -> String { String(describing: type(of: config)) }
  private var statsTimer: Timer?
  // Which side of the screen is up, last told and last seen, and for how many looks.
  private var turnTold = 0, turnSeen = 0, turnLooks = 0, turnFrames = 0
  private var longestFrame = 0.0  // seconds, since the last stats: a stutter the average hides

  private let arView = ARView(frame: .zero, cameraMode: .ar, automaticallyConfigureSession: false)
  var model = "plane"

  private var flights: [Flight] = []
  private var templates: [String: Entity] = [:]
  private var updates: Cancellable?
  private var running = false

  private let turnSpeed: Float = 0.45  // radians per second

  private struct Flight {
    let anchor: AnchorEntity
    let plane: Entity
    let radius: Float
    var angle: Float
  }

  // How far away each object is placed and how big it is (longest side, in metres).
  // Real sizes would make a pigeon a speck in the sky, so it is placed nearer and
  // drawn a little larger than life.
  private struct Look {
    let distance: Float
    let size: Float
  }

  private func look(for model: String) -> Look {
    switch model {
    case "plane": return Look(distance: 12, size: 2.4)
    default: return Look(distance: 5, size: 0.9)
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    arView.session.delegate = self
    arView.renderOptions.insert(.disableMotionBlur)
    addSubview(arView)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    arView.addGestureRecognizer(tap)

    updates = arView.scene.subscribe(to: SceneEvents.Update.self) { [weak self] event in
      self?.longestFrame = max(self?.longestFrame ?? 0, event.deltaTime)
      self?.fly(by: Float(event.deltaTime))
      // The body first: what its paws hold goes where they are now.
      self?.plum?.tick()
      self?.plumBody?.tick(event.deltaTime)
      self?.hand?.tick()
      self?.worn?.tick()
      self?.outgoing?.tick()
      self?.fire?.tick(event.deltaTime)
      self?.body?.tick(event.deltaTime)
      self?.behind?.wornOver = self?.plumBody?.covers ?? false
      self?.behind?.tick(event.deltaTime)
      self?.plumBody?.personHidden = self?.behind?.hidesPerson ?? false
    }

    // Every frame: show it as usual, and hand it to the recorder while one is running.
    arView.renderCallbacks.postProcess = { [weak self] context in
      // The person round a worn body is painted out here; otherwise the picture as rendered.
      let dressed = self?.eraser?.render(context)
      let picture = dressed ?? context.sourceColorTexture, screen = context.targetColorTexture
      if picture.width != screen.width || picture.height != screen.height, screen.usage.contains(.shaderWrite) {
        // For a frame or more after `drawLighter` the two differ in size. Copied as it is, the picture would be
        // small in a corner, with black round it.
        if self?.resizer == nil { self?.resizer = MPSImageBilinearScale(device: context.device) }
        self?.resizer?.encode(commandBuffer: context.commandBuffer, sourceTexture: picture, destinationTexture: screen)
      } else if let blit = context.commandBuffer.makeBlitCommandEncoder() {
        blit.copy(from: picture, to: screen)
        blit.endEncoding()
      }
      self?.recorderLock.lock()
      let recorder = self?.recorder
      self?.recorderLock.unlock()
      recorder?.capture(context, frame: dressed)
    }
  }

  private var resizer: MPSImageBilinearScale?  // render step only

  // MARK: - Recording

  private var recorder: ArRecorder?
  private let recorderLock = NSLock()
  // Why the last take failed (for the dev stats); empty when it worked.
  private var recorderProblem = ""

  // Returns whether the recording has sound.
  func startRecording() throws -> Bool {
    let size = CGSize(width: bounds.width * contentScaleFactor, height: bounds.height * contentScaleFactor)
    // Sound: the microphone (already on for voice commands, or started now).
    listener.startCapture()
    let sound = listener.audioFormat
    let next = try ArRecorder(sourceSize: size, audioFormat: sound)
    listener.onAudio = { buffer, time in next.appendAudio(buffer, time) }
    recorderLock.lock()
    recorder = next
    recorderLock.unlock()
    return sound != nil
  }

  // Calls back with the finished .mp4, or nil if nothing was recorded.
  func stopRecording(_ done: @escaping (URL?) -> Void) {
    recorderLock.lock()
    let current = recorder
    recorder = nil
    recorderLock.unlock()
    listener.onAudio = nil
    listener.stopCapture()
    guard let current else { return done(nil) }
    current.finish { [weak self] url in
      if url == nil { DispatchQueue.main.async { self?.recorderProblem = current.problem.isEmpty ? "nothing recorded" : current.problem } }
      done(url)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    arView.frame = bounds
  }

  // Run the camera only while the view is on screen, so it never fights expo-camera
  // in Jamie's Camera tab for the hardware.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      start()
      if listening { listener.start() }
    } else {
      stop()
      listener.stop()
    }
  }

  deinit {
    updates?.cancel()
    statsTimer?.invalidate()
    arView.session.pause()
  }

  // Lights or puts out the fireball. Kept through every other change of effects, so it neither
  // restarts nor stops mid-throw.
  private func updateFire() {
    // Made ready as the camera opens: its pictures take a moment to load.
    if fire == nil { fire = Fireball(arView: arView) }
    if burning {
      fire?.light(fireColors)
    } else {
      fire?.putOut()
      fire?.prepare(fireColors)
    }
  }

  // Plum's fur is many see-through layers over most of the picture. At 2 pixels a point rather than 3
  // it costs less than half, and recordings, 720 wide, are no softer.
  private func drawLighter(_ on: Bool) {
    let sharp = window?.screen.scale ?? UIScreen.main.scale
    let scale = on ? min(2, sharp) : sharp
    if arView.contentScaleFactor != scale { arView.contentScaleFactor = scale }
  }

  // Plum's head follows ARKit's face, which only the front camera has.
  private func updatePlum() {
    if rear {
      removePlum()
      return
    }
    if plum == nil { plum = PlumHead(arView: arView) }
    plum?.wear(look)
    let on = effects.contains("plum")
    plum?.show(on)
    drawLighter(on)
    let whole = on && effects.contains("plumbody")
    // Made the first time it is asked for: its trackers take memory.
    if whole, plumBody == nil, let plum {
      plumBody = PlumBody(arView: arView, plum: plum)
      eraser = plumBody?.eraser
    }
    plumBody?.wear(look)
    plumBody?.show(whole)
  }

  private func removePlum() {
    eraser = nil
    plumBody?.remove()
    plumBody = nil
    plum?.remove()
    plum = nil
    drawLighter(false)
  }

  // Not made until something is worn. The world AR camera has none.
  private func updatePins() {
    guard activeCamera != "world" else { return }
    if body == nil {
      guard pins.count > 2 else { return }  // "" or "[]"
      body = BodyPins(arView: arView, rear: rear)
    }
    body?.set(pins)
  }

  // Not made until a painting is asked for. The world AR camera has none.
  private func updateBackdrop() {
    guard activeCamera != "world" else { return }
    if behind == nil, !backdrop.isEmpty { behind = Backdrop(arView: arView) }
    behind?.show(backdrop)
  }

  // The one in the hand, else the fire put on last.
  func throwFireball() {
    if !burning, body?.throwLast() == true { return }
    fire?.launch(clearOf: face)
  }

  private func swapEffects() {
    updateFire()
    updatePlum()
    updateHand()
    updateMask()
    // The other camera needs another session: switch over when it changes.
    let config = effectsConfig()
    if configName(config) != configKind {
      configKind = configName(config)
      arView.session.run(config, options: [.resetTracking, .removeExistingAnchors])
    }
  }

  // Where the person's face is, while it is seen.
  private var face: SIMD3<Float>? { worn?.face ?? outgoing?.face }

  private func updateHand() {
    let wanted = HandHold.Wanted(effects: effects, prop: prop, rear: rear)
    if hand?.wanted != wanted {
      let next = HandHold(arView: arView, wanted, fire: fire, handSize: handSize)
      next.face = { [weak self] in self?.face }
      if let old = hand {
        next.takeFire(from: old)
        old.remove()
      }
      hand = next
    }
    hand?.wearsPlum = effects.contains("plum")
  }

  private func updateMask() {
    let wanted = FaceMask.Wanted(effects: effects, art: art, rear: rear)
    guard worn?.wanted != wanted else { return }
    let old = worn
    let next = FaceMask(arView: arView, wanted)
    worn = next
    outgoing?.remove()
    outgoing = nil
    if let old, next.preparing {
      outgoing = old
      let handOver = { [weak self, weak next] in
        guard let self, let next, self.worn === next else { return }
        self.outgoing?.remove()
        self.outgoing = nil
      }
      next.onShown = handOver
      // Never longer than a few seconds (say the face is out of view).
      DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: handOver)
    } else {
      old?.remove()
    }
  }

  private func start() {
    guard !running else { return }
    if fxMode(effects, camera) {
      guard rear || ARFaceTrackingConfiguration.isSupported else { return }
      clear()
      let config = effectsConfig()
      updateFire()
      updatePlum()
      updateHand()
      updateMask()
      activeCamera = rear ? "back" : "front"
      configKind = configName(config)
      arView.session.run(config, options: [.resetTracking, .removeExistingAnchors])
      running = true
      FirstLook.start()
      updatePins()
      updateBackdrop()
      startStats()
      return
    }
    guard ARWorldTrackingConfiguration.isSupported else { return }
    let config = ARWorldTrackingConfiguration()
    config.worldAlignment = .gravity
    config.environmentTexturing = .automatic
    clear()
    activeCamera = "world"
    arView.session.run(config, options: [.resetTracking, .removeExistingAnchors])
    running = true
  }

  private func stop() {
    guard running else { return }
    arView.session.pause()
    hand?.remove()
    hand = nil
    worn?.remove()
    worn = nil
    outgoing?.remove()
    outgoing = nil
    fire?.remove()
    fire = nil
    body?.remove()
    body = nil
    behind?.remove()
    behind = nil
    removePlum()
    configKind = ""
    statsTimer?.invalidate()
    statsTimer = nil
    running = false
  }

  // Every 2 s: frames drawn per second, hand detections per second, share of frames with a face,
  // average hand-detection time. Lets the app (and the Mac log) show if anything is slow.
  private func startStats() {
    statsTimer?.invalidate()
    let started = CACurrentMediaTime()
    var last = started
    statsTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
      guard let self, let hand = self.hand, let worn = self.worn else { return }
      let now = CACurrentMediaTime(), span = now - last
      last = now
      self.onFxStats([
        "fps": Double(worn.frames) / span,
        "longestMs": self.longestFrame * 1000,
        "handsPerSecond": Double(hand.hands) / span,
        "art": worn.artStatus,
        "prop": hand.propStatus,
        "fireball": self.fire?.state ?? "",
        "pins": self.body?.state ?? "",
        "handLog": self.body?.handLog ?? "",
        "maskState": worn.maskState,
        "faceFrames": worn.faces,
        "visionMs": hand.hands > 0 ? hand.visionMs / Double(hand.hands) : 0,
        "seconds": now - started,
        "camera": self.activeCamera,
        "recorder": self.recorderProblem,
        "phone": "\(Self.phoneState), first looks: \(FirstLook.state)",
        "plum": self.plum?.status ?? "",
        "plumBody": self.plumBody?.state ?? "",
        "backdrop": self.behind?.state ?? (self.backdrop.isEmpty ? "" : "failed: needs iOS 18"),
      ])
      hand.resetCounts()
      worn.resetCounts()
      self.longestFrame = 0
      self.body?.clearHandLog()
      self.plumBody?.resetCounts()
      self.behind?.resetCounts()
    }
  }

  // How warm the phone is, and how much memory the app has taken.
  private static var phoneState: String {
    let heat: String
    switch ProcessInfo.processInfo.thermalState {
    case .nominal: heat = "cool"
    case .fair: heat = "warm"
    case .serious: heat = "hot"
    case .critical: heat = "too hot"
    @unknown default: heat = "?"
    }
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let got = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
    }
    return got == KERN_SUCCESS ? "\(heat), \(info.phys_footprint / 1_048_576) MB" : heat
  }

  func clear() {
    for flight in flights { flight.anchor.removeFromParent() }
    flights.removeAll()
    onPlaced(["count": 0])
  }

  @objc private func handleTap(_ gesture: UITapGestureRecognizer) {
    guard !fxMode(effects, camera) else { return }  // Live FX: taps do nothing
    let point = gesture.location(in: arView)
    guard let ray = arView.ray(through: point) else { return }

    // The sky has no surface to hit, so the plane goes a fixed distance along the tap.
    // The loop is centred one radius further out so the plane starts where you tapped.
    guard let object = makeObject(model) else { return }
    let look = look(for: model)
    let radius = look.distance / 4

    let direction = simd_normalize(ray.direction)
    let start = ray.origin + direction * look.distance
    var outward = SIMD3<Float>(direction.x, 0, direction.z)
    if simd_length(outward) < 0.001 { outward = [0, 0, -1] }  // tapped straight up or down
    outward = simd_normalize(outward)
    let center = start + outward * radius

    let anchor = AnchorEntity(world: center)
    anchor.addChild(object)
    arView.scene.addAnchor(anchor)

    // Angle on the loop that puts the object at the tapped point.
    let angle = atan2(-outward.z, -outward.x)
    var flight = Flight(anchor: anchor, plane: object, radius: radius, angle: angle)
    place(&flight)
    flights.append(flight)
    onPlaced(["count": flights.count])
  }

  private func fly(by seconds: Float) {
    guard !flights.isEmpty else { return }
    for index in flights.indices {
      flights[index].angle += turnSpeed * seconds
      place(&flights[index])
    }
  }

  // Position on a level circle, with a gentle rise and fall, nose along the direction of
  // travel and wings banked into the turn.
  private func place(_ flight: inout Flight) {
    let a = flight.angle
    let r = flight.radius
    let bob = sin(a * 2) * r * 0.08
    flight.plane.position = [cos(a) * r, bob, sin(a) * r]

    let heading = simd_normalize(SIMD3<Float>(-sin(a), cos(a * 2) * 0.08, cos(a)))
    let face = simd_quatf(from: [0, 0, -1], to: heading)
    let bank = simd_quatf(angle: -0.35, axis: heading)
    flight.plane.orientation = bank * face
  }

  // The object to place: the built-in plane, or a copy of a model file from the
  // module's assets, scaled to its Look size and turned to face along -Z.
  private func makeObject(_ name: String) -> Entity? {
    if name == "plane" { return Self.makePlane() }
    if let template = templates[name] { return template.clone(recursive: true) }

    guard
      let bundleURL = Bundle.main.url(forResource: "ArCameraAssets", withExtension: "bundle"),
      let url = Bundle(url: bundleURL)?.url(forResource: name, withExtension: "usdz"),
      let loaded = try? Entity.load(contentsOf: url)
    else { return Self.makePlane() }

    let bounds = loaded.visualBounds(relativeTo: nil)
    let longest = max(bounds.extents.x, bounds.extents.y, bounds.extents.z)
    if longest > 0 { loaded.scale *= look(for: name).size / longest }
    loaded.position = -bounds.center * loaded.scale

    // Generated models usually face +Z (toward the viewer); turn them to fly nose-first.
    let holder = Entity()
    let turn = Entity()
    turn.orientation = simd_quatf(angle: .pi, axis: [0, 1, 0])
    turn.addChild(loaded)
    holder.addChild(turn)
    templates[name] = holder
    return holder.clone(recursive: true)
  }

  // A simple low-poly plane built from boxes, nose pointing along -Z. Wingspan about
  // 2.4 m, so at 12 m away it reads as a small aircraft overhead.
  private static func makePlane() -> Entity {
    let body = SimpleMaterial(color: .white, roughness: 0.35, isMetallic: false)
    let trim = SimpleMaterial(color: UIColor(red: 0.85, green: 0.12, blue: 0.15, alpha: 1), roughness: 0.4, isMetallic: false)
    let glass = SimpleMaterial(color: UIColor(white: 0.12, alpha: 1), roughness: 0.1, isMetallic: true)

    func part(_ mesh: MeshResource, _ material: SimpleMaterial, _ position: SIMD3<Float>) -> ModelEntity {
      let entity = ModelEntity(mesh: mesh, materials: [material])
      entity.position = position
      return entity
    }

    let plane = Entity()
    plane.addChild(part(.generateBox(width: 0.32, height: 0.32, depth: 2.0, cornerRadius: 0.14), body, [0, 0, 0]))
    plane.addChild(part(.generateSphere(radius: 0.17), trim, [0, 0, -1.0]))
    plane.addChild(part(.generateBox(width: 0.22, height: 0.12, depth: 0.4, cornerRadius: 0.05), glass, [0, 0.17, -0.5]))
    plane.addChild(part(.generateBox(width: 2.4, height: 0.06, depth: 0.5, cornerRadius: 0.02), trim, [0, -0.04, -0.15]))
    plane.addChild(part(.generateBox(width: 0.9, height: 0.05, depth: 0.28, cornerRadius: 0.02), trim, [0, 0.02, 0.85]))
    plane.addChild(part(.generateBox(width: 0.05, height: 0.5, depth: 0.32, cornerRadius: 0.02), body, [0, 0.26, 0.86]))
    return plane
  }

  // MARK: - ARSessionDelegate

  func session(_ session: ARSession, didUpdate frame: ARFrame) {
    HeldProp.isLit = plum?.isOn == true
    hand?.takenHands = body?.takenHands ?? []
    body?.handHolds = hand?.isHolding ?? false
    let overBody = plumBody?.isOn == true ? plumBody : nil
    hand?.overBody = overBody
    body?.overBody = overBody
    worn?.update(frame: frame)
    outgoing?.update(frame: frame)
    seeing.update(frame, in: arView, for: [hand, body])
    plumBody?.update(frame: frame)
    behind?.update(frame: frame)
    tellTurn()
  }

  // Tells the app when the phone is held another way, so that what is written on the screen can turn with it.
  // Six times a second is enough, and it has to last, so that nothing flips with the phone held slanted.
  private func tellTurn() {
    turnFrames += 1
    guard turnFrames % 10 == 0 else { return }
    let sky = Picture.sky(in: arView)
    guard max(abs(sky.x), abs(sky.y)) > 0.8 else { return }
    let now = abs(sky.x) > abs(sky.y) ? (sky.x < 0 ? 1 : 3) : (sky.y < 0 ? 0 : 2)
    turnLooks = now == turnSeen ? turnLooks + 1 : 0
    turnSeen = now
    guard now != turnTold, turnLooks >= 2 else { return }
    turnTold = now
    onTurn(["turn": now])
  }

  func session(_ session: ARSession, didAdd anchors: [ARAnchor]) {
    track(anchors)
  }

  func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
    track(anchors)
  }

  private func track(_ anchors: [ARAnchor]) {
    for anchor in anchors {
      if let face = anchor as? ARFaceAnchor {
        hand?.update(face: face)
        worn?.update(face: face)
        outgoing?.update(face: face)
        plum?.update(face: face, light: arView.session.currentFrame?.lightEstimate)
        body?.update(face: face, plum: plum)  // after Plum: things on the head sit on it
      }
    }
  }

  func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
    let state: String
    switch camera.trackingState {
    case .normal: state = "normal"
    case .notAvailable: state = "unavailable"
    case .limited: state = "limited"
    }
    onTrackingChange(["state": state])
  }
}
