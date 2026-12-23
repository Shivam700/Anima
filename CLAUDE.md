@AGENTS.md

# Anima

Anima is an iPhone app for making short AR videos of yourself. You film with the front camera and ask for
things out loud ("Hey Anima, give me a mug", "give me a fox avatar", "action", "cut"): props go in your hand
or on your body, and a character's head or your own painting is worn on your face. You can also add props by
photographing objects. Each clip lands on a storyboard of shots. The rules and
what was dropped are in AGENTS.md, the product in `docs/product.md`, and what "done" means in `docs/features.md`.
This page describes the code as it is; where it is going is in `docs/architecture.md`.

## Screens

The app has three tabs, with a custom glass tab bar (`src/components/route-tab-bar.tsx`):

- **Collection** (`src/app/(tabs)/create.tsx` → `src/components/create-screen.tsx`): the
  Midianga painting with a drawer of props over it. "Add prop" cuts the object out
  of a photo, on the phone, and names it for voice. "Describe" makes a prop from words.
- **Camera** (`src/app/(tabs)/camera.tsx`): the AR camera. It opens on the person as they
  are; the avatar comes on only when asked for ("put on the fire character"). It has a voice-driven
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
    skeleton) with the solver in `AvatarRig.swift`. Joints come from Vision body pose on the
    front camera, and from ARKit body anchors on the back camera.
  - **Plum's head:** `PlumHead.swift` wears `assets/plum-head.usdz` (made by `scripts/plum/build.py`)
    over the person's head and moves its mouth, eyes and ears with ARKit's face. Say "give me an
    avatar" or "Plum".
  - **Plum's body:** `PlumBody.swift` wears `assets/plum-body.usdz` (made in Blender by `scripts/plum/body.py`)
    over the whole person. MediaPipe's pose points (`PoseMarks.swift`) become joints in `BodySolver.swift`,
    which is only arithmetic; `PersonEraser.swift` paints out what still shows of the person round it. On with
    Plum; "just the head" takes it off, "full body avatar" puts it back.
  - **Any other character:** "give me a fox avatar" is the same head with other ears (`head-<ears>.usdz`),
    colors and markings, painted on the phone from a `Look` (`src/fx/characters.ts` has the common animals;
    `/api/character` asks an AI model on fal for the rest). Famous characters are never copied: an original
    one in the same spirit is worn, and the screen says so.
  - **Faces worn on the face:** `FaceHandFx.swift` maps a picture onto the live ARKit face mesh,
    with its eyes lined up to the real eyes. This is Shiv's fire-mask technique, also used for
    props worn as masks. `ArtMask.swift` cuts the picture out and finds its eyes with Vision.
  - **Avatars from paintings:** a picture added with "Add Painting" (Collection) is kept whole (`artworks`
    in the studio state, with a voice name) and worn over the whole face (`…#whole` on its address).
    A face painted in it is first turned to the front (`facingFront` in `ArtMask.swift`), so its mouth
    and nose sit on the person's. Plum and the paintings are one list: `src/fx/avatar-words.ts` ("next
    avatar", "give me my painting as a face mask") and the camera's drawer.
  - **Things on the body:** `BodyPins.swift` puts fire or any prop on any named part of the body, any
    number at once. The parts are one table there (`fits`) and one word list in `src/fx/places.ts`:
    never add a feature for a single part of the body.
  - **Props in the hand:** `HandGrip.swift` holds a prop's picture in the grip (by the handle, the loops,
    the hilt: `holdFor` in `src/fx/prop-size.ts`), turned with the hand, the fingers in front of it.
    Used for the raised hand and for a named hand. The fingers' shape is cut to the person's own outline
    (Vision's person picture), so it never hides anything beside them.
  - **3D props that come with the app:** a mug, knife, scissors, sword and crown, made free in Blender by
    `scripts/props/build.py` and shown by `PropModel.swift` as `model:mug` (`#tint=2563D9` for a color).
    `modelFor` in `src/fx/prop-size.ts` says which names they answer to; other things are drawn as below.
    To add one: `build.py`, `MODELS` there, a picture in `assets/images/props`, `model-tiles.tsx`.
  - **Props made by voice:** "give me a mug" with no such prop: `src/props/make-spoken.ts` draws it
    (fal, under a cent), cuts it out on the phone and saves it by name. Never start one before the
    words have settled (`waitFor`). Its size goes by its name (`src/fx/prop-size.ts`).
  - **The fireball:** `Fireball.swift` plays a flipbook of real fire (`assets/fireball.png`, heat
    and smoke only) and colours it on the phone. The pictures are made by `scripts/fireball`
    (a fire simulation rendered in Blender); its README has the commands.
  - **Recording:** `ArRecorder.swift` uses AVAssetWriter on RealityKit's post-process frames, so
    on-screen UI (tooltips, buttons) is never in the video.
  - **Voice:** `SpeechListener.swift` uses SFSpeechRecognizer. MediaPipe's face landmarker
    covers the rear camera. What the phrase list (`src/fx/voice-commands.ts`) doesn't know goes to
    Apple's on-device language model (`Understand.swift`, asked by `src/fx/understand.ts`; iOS 26 and
    Apple Intelligence). Tests that run on a Mac: `scripts/voice-test`.
  - The JS side is `src/fx/fx-scene.ios.tsx` (`useFxScene`).
- **AI services**, called from the API routes:
  - **Replicate:** Google **Nano Banana** cuts a photographed prop out onto black
    (`/api/cutout`), only when the phone's own cut-out (`CutOut.swift`) finds no object.
    **Gemini 3 Flash** names it for voice. **FLUX Schnell** makes described images (`/api/generate`). **TRELLIS** turns a prop into a 3D Gaussian splat (`/api/splat`).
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
- **Checks:** `npm test`, `npx tsc --noEmit` and `npx expo lint` must pass before a change is done. GitHub runs
  them on every pull request (`.github/workflows/checks.yml`). The tests are in `tests/`: one for each bug
  found on the phone, and every phrase of `scripts/voice-test/cases.ts`.
