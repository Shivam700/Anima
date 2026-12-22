@AGENTS.md

# Anima

Anima is an iPhone app for making short AR videos with a character made from your own art. You
wear Midianga, a rigged 3D fire character, through the front camera: it follows your body joint by
joint and wears a face on your face. You add props by photographing objects, and you direct
everything by voice ("Hey Anima, put the mask on my face", "action", "cut"). Each clip lands on a
storyboard of shots.

## Screens

The app has three tabs, with a custom glass tab bar (`src/components/route-tab-bar.tsx`):

- **Collection** (`src/app/(tabs)/create.tsx` → `src/components/create-screen.tsx`): the
  Midianga painting with a drawer of props over it. "Add prop" sends a photo to the cut-out
  service and names it for voice. "Describe" makes a prop from words.
- **Camera** (`src/app/(tabs)/camera.tsx`): the AR camera with the avatar. It has a voice-driven
  shutter, a 15 s countdown, a props drawer, pinning, and the camera flip. The voice commands live
  in `src/fx/voice-commands.ts`.
- **Shots** (`src/app/(tabs)/storyboard.tsx`): a looping reel of the recorded shots and their
  takes. It also handles uploading a video and sharing.

Other screens: `src/app/fx.tsx` (Live FX, Shiv's voice-controlled AR effects screen), and
`src/app/ar.tsx` and `src/app/ar-take.tsx` (world-pinned AR planes), opened from the cube button at
the Camera tab's top left.

## Technology

- **Expo SDK 58** with **React Native 0.88**, **React 19** and TypeScript, using the React
  Compiler and its lint rules. **Expo Router** handles file-based routes in `src/app/`. Expo
  Router **API routes** (`src/app/api/*+api.ts`) run on the Expo dev server, so API keys never
  ship inside the app.
- **UI:** `expo-glass-effect` (iOS liquid glass), `expo-image`, `expo-linear-gradient`,
  `expo-symbols` (SF Symbols), `react-native-reanimated` with `react-native-worklets`, React
  Native `Animated` (spring entrances: `src/components/drop-in.tsx`), `@shopify/react-native-skia`,
  `expo-video`, and the Circular Std font (`assets/fonts`).
- **Native AR module** (`modules/ar-camera`, a local Expo module in Swift, iOS only):
  - **ARKit + RealityKit:** face tracking (`ARFaceTrackingConfiguration`); body tracking on the
    back camera.
  - **The avatar:** `FireAvatar.swift` drives the rigged USDZ (`assets/fire-figure.usdz`, Mixamo
    skeleton) with the solver in `AvatarRig.swift`. Joints come from Vision body pose (2D arms, 3D body) on the
    front camera, and from ARKit body anchors on the back camera.
  - **Who follows the body** (front camera): the 2D joints come from MediaPipe's pose landmarker
    (`BodyMarks.swift`, the default) or Apple's Vision, switched by the `bodyTracker` prop or by voice
    ("switch the tracker"). `FireAvatar.swift` places the joints of both in the world the same way.
  - **The painted body** ("paint me"): `StrokeSuit.swift` covers the clothes from the neck down with
    brushstrokes in a painting's colours, moved every frame in Metal (`StrokeShader.swift`). It takes
    the joints from any `BodyTracker` (`BodyTracking.swift`) and the person's outline from
    `PersonOutline.swift`. The face, hair, hands and shoes stay real. Needs iOS 18.
  - **Faces worn on the face:** `FaceHandFx.swift` maps a picture onto the live ARKit face mesh,
    with its eyes lined up to the real eyes. This is Shiv's fire-mask technique, also used for
    props worn as masks. `ArtMask.swift` cuts the picture out and finds its eyes with Vision.
  - **The fireball:** `Fireball.swift` plays a flipbook of real fire (`assets/fireball.png`, heat
    and smoke only) and colours it on the phone. The pictures are made by `scripts/fireball`
    (a fire simulation rendered in Blender); its README has the commands.
  - **Recording:** `ArRecorder.swift` uses AVAssetWriter on RealityKit's post-process frames, so
    on-screen UI (tooltips, buttons) is never in the video.
  - **Voice:** `SpeechListener.swift` uses SFSpeechRecognizer. MediaPipe's face landmarker
    covers the rear camera.
  - The JS side is `src/fx/fx-scene.ios.tsx` (`useFxScene`).
- **AI services**, called from the API routes:
  - **Replicate:** Google **Nano Banana** cuts a photographed prop out onto black
    (`/api/cutout`). **Gemini 3 Flash** names it for voice. **FLUX Schnell** makes described
    images (`/api/generate`). **TRELLIS** turns a prop into a 3D Gaussian splat (`/api/splat`).
    **Nano Banana Pro** redrew the character into an A-pose (`scripts/make-fire-pose.mjs`).
  - **fal:** FLUX Kontext for style-referenced images, and FLUX video edit for "make it real"
    (`/api/make-real`).
  - **Tripo** (`scripts/make-fire-model.mjs`): image to rigged 3D model to USDZ for the avatar.
- **Storage:** `expo-file-system`. The studio state (`src/state/studio.tsx`) keeps the artwork,
  props and shots on the device. `src/fx/saved-art.ts` keeps the prepared props and their voice
  names.

## Running it

- **Keys** go in `.env.local`, which is git-ignored; see `.env.example`. They are
  `REPLICATE_API_TOKEN` (cut-outs, names, images, splats), the fal key (`FAL_KEY`), and
  `TRIPO_API_KEY` (avatar model script only). Never commit them or print them.
- **Dev server:** `npx expo start` serves both the app's JavaScript and the API routes.
- **The camera needs a physical iPhone with Face ID.** The simulator has no ARKit face tracking.
  Build a development build with Xcode (`npx expo run:ios --device`). Swift changes in
  `modules/ar-camera` need a rebuild; new Swift files also need `pod install` in `ios/`.
- **Checks:** `npx tsc --noEmit` and `npx expo lint` must pass before a change is done.
