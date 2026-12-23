# How Anima is built

**Status: proposal, 2026-12-23. No code has moved yet.** "Today" describes the code as it is; "Target" is where it goes.

A painter films with an iPhone and asks for things out loud. What they ask for appears live, made from their
own art, and is in the video when they stop. No editing tools afterwards.

## 1. The features

Each one can be built, tested, switched off and rolled back without the others.

| Feature | What the painter gets | Today |
|---|---|---|
| **Props** (`props`) | A mug, a sword or fire in the hand or on the body | Works on test videos, not yet confirmed on the owner's phone |
| **Avatar** (`avatar`) | A character that covers them: no hand or face showing underneath | Head and body exist. Real fingers can still show for a moment when a hand leaves the picture |
| **Wear my painting** (`wearables`) | Their painting as a mask, a bag, later clothes | The mask exists. No bag |
| **Sky** (`sky`) | Their painting as the sky | Not started |
| **Dreamy** (`dreamy`) | The background soft and glowing, the person sharp | Not started |
| **Lights** (`lights`) | Colored light on them, or glowing things worn | Not started. Worn fire exists |

### The flow: before, while and after filming (proposed, not confirmed by the owner)

1. **Before (optional).** Set the scene by voice: "we're going to walk down the street, turn the sky into my
   painting". Slow things get ready here. Skipping it must never block filming.
2. **While filming.** "Give me a hat." What is ready appears at once. What has to be made takes seconds, the camera
   keeps going, and the screen says it is coming.
3. **After (optional).** One sentence about the finished clip: "make the bag leather, keep everything else the same".
   An AI model changes that one thing. The live clip is already good enough to post without this.

Every feature says which of its parts are instant, take seconds, or wait until after. A new feature fills in its row first:

| Feature | Instant, on the phone | Seconds, needs the server | After filming |
|---|---|---|---|
| **Props** | The five 3D ones (mug, knife, scissors, sword, crown), fire, anything made before | A new thing, drawn once and then kept | Make it look more real |
| **Avatar** | Plum, about 40 common animals and characters | An unusual one: a model picks its ears, colors and markings | Clean up what still shows of the person |
| **Wear my painting** | A painting added beforehand, as a mask. Target: the bag too | Nothing | Real cloth, real folds |
| **Sky, dreamy, lights** | Target: all of it | Nothing | A finer edge, a richer look |

**When words go to an AI model.** The phone's own phrase list answers first, at once. Only what it doesn't know goes to
Apple's model on the phone (free, about 1.6 s on a Mac). Only a new thing or an unusual character goes to a paid model.
So "change me into my painting" needs none.

**The after step has a start in the code.** `/api/make-real` sends a clip to FLUX 3 video edit and can change only some
seconds of it, keeping the original sound. Only the two older camera screens use it, and it took 44 s for a 10 s clip.
[Segmind's comparison](https://blog.segmind.com/best-ai-video-editing-model-kling-4-0-edit-vs-flux-3-video-edit-vs-seedance-2-5-edit-vs-p-video-edit/),
one 6 s clip **with no people in it**:

| Model | Wait | Price | Note |
|---|---|---|---|
| FLUX 3 | 41 to 56 s | $0.26 | Changed the rest least; kept the sound |
| P Video | 100 to 295 s | $0.27 | Smaller picture; kept the sound |
| Kling 4.0 | 82 to 93 s | $1.20 | Redrew the whole picture; new sound |
| Seedance 2.5 | 154 to 172 s | $1.66 | Refuses real faces; new sound |

We have not run this comparison ourselves. Whether a face stays the same is the first thing to test, and "keep
everything else the same" is a request to the model, not a guarantee.

Rules for the after step: the original clip is always kept; it runs in the background; the price is shown and the
painter says yes each time, because their video leaves the phone and it costs money. FLUX takes clips under 15 s.
Cutting and joining uses the Mac's ffmpeg today, so a hosted server needs its own.

## 2. The four parts

| Part | What it does | Where it runs | Written in |
|---|---|---|---|
| **Front end** | Screens, buttons, drawers | iPhone | React Native, Expo |
| **Business logic** | What words mean, what is on, where it goes, what may cost money | iPhone | Plain TypeScript, no screen or camera code in it |
| **Camera engine** | Sees the person, draws on the picture, records | iPhone | Swift |
| **Back end** | Holds the keys and calls the paid AI services | A server. Today: the Expo dev server on a Mac | Expo API routes |

One request goes one way: **voice → business logic → a plain list of what should be on → camera engine → picture and video.**
The camera engine never decides anything, and the screens never know how something is drawn.

**Nothing live is rendered on a server.** Every frame is drawn on the phone. The back end only makes a picture or
picks a character's colors before it appears.

**The back end has to leave the Mac.** On the street the phone can't reach it, so a new prop can't be made there, and
a development build may not load at all. Built-in props, avatars and paintings need no server. Expo can host these
routes, and marks that [setup for phone apps as alpha](https://docs.expo.dev/router/web/api-routes/). A public server
also needs a sign-in and a spending limit first, or strangers could spend the owner's money.

## 3. The tools

| Tool | What it does here |
|---|---|
| **ARKit** (Apple) | The camera, and the face in 3D |
| **RealityKit + Metal** (Apple) | Draw the 3D things, then change the finished picture (cover the person, later sky, blur and light) |
| **Vision** (Apple) | Finds hands and cuts the person out of the picture |
| **MediaPipe** (Google) | Finds the body's joints for the full-body avatar |
| **Blender** | Makes the 3D models on a computer, beforehand. It is not in the app |
| **SFSpeechRecognizer + Apple's on-device model** | Hear the words, and work out unusual ones |
| **fal, Replicate** | Paid AI, back end only: draw a prop, clean up a photo, design a character |

### Every AI model sits behind a slot (proposed)

Models change every month, so a feature asks for a job and never names a model. A slot is one file per job, with one
fixed input and output. Swapping the model changes that file and nothing else.

| Slot | Today | Where the slot goes |
|---|---|---|
| Hear | Apple's speech recognizer | `Listening/` (Swift) |
| Understand | Phrase list, then Apple's on-device model | `Listening/`, `shared/voice` |
| Find the body | MediaPipe | `Seeing/` |
| Cut out the person | Apple Vision | `Seeing/` |
| Find the sky | None yet | `Seeing/` |
| Draw a prop | FLUX Schnell | `src/server` |
| Design a character | A language model on fal | `src/server` |
| Edit a finished clip | FLUX 3 video edit | `src/server` |

A new model goes in only after it beats the old one on the same saved clips or phrases, for quality, speed and price,
and its license allows selling the app. The old one stays one line away until the new one has worked on the phone.
Today the server's model names are written inside the routes; step 7 below moves them.

**InstantHMR is not used.** On our test clips MediaPipe placed raised hands better than the version of InstantHMR
that may be sold, though InstantHMR's bodies looked more natural.
**ARView**, which draws everything, is the older of Apple's two views. The newer one, RealityView, got
[the same hook for changing the picture](https://developer.apple.com/documentation/realitykit/postprocesseffect) in
iOS 26. Not worth moving now; keep the hook in one file so that it can be.

## 4. Folders (target)

```
src/
  app/                  front end: screens, kept thin. api/ holds routes of a few lines
  ui/                   front end: shared buttons, cards, tab bar
  features/
    registry.ts         the list of features, each on or off
    props/              the same four things in every feature:
      rules.ts            business logic: its words, its state, what to draw
      rules.test.ts       its tests
      panel.tsx           its part of the drawer (front end)
      index.ts            the only file others may import
    avatar/  wearables/  sky/  dreamy/  lights/
  shared/               business logic all features use
    voice/  paintings/  recording/  scene.ts
  server/               back end: one file per slot (section 3), one spending limit
modules/ar-camera/ios/
  Camera/               the view, the session, the recorder, the microphone
  Seeing/               hands, face, body, person cut-out, sky: each found once
  Listening/            hearing, and Apple's on-device model
  Features/             Props/  Avatar/  Wearables/  Sky/  Dreamy/  Lights/
```

## 5. What a feature is

The same shape everywhere, so a new one is filled in rather than invented.

```ts
// src/features/<name>/rules.ts: no React, no Expo, no camera.
type Feature<State, Command> = {
  name: string;
  start: State;                                      // nothing on
  hear(said: string, now: Scene): Command | null;    // null: not for me
  change(state: State, command: Command): State;
  draw(state: State): object | null;                 // for the camera engine; null: nothing
};
```

```swift
// modules/ar-camera/ios/Features/<Name>/
protocol Feature: AnyObject {
  static var needs: Set<Need> { get }   // .hands, .face, .body, .person, .sky
  func set(_ wanted: Data?)             // nil: take everything off
  func update(_ seen: Seen)             // what the camera found in this frame
  func remove()
  var health: String { get }            // for the log: "ready", "failed: …", its time per frame
}
```

Today the camera engine takes twelve separate settings (`effects`, `art`, `shirtArt`, `prop`, `pins`, `look` …). Those
about effects become one: `scene`, a list with one entry per feature.

## 6. What they share, and how one can't break another

- **Everything is found once.** Today `FaceHandFx` and `BodyPins` each look for the hands, and the person is cut out
  separately by `FaceHandFx`, `BodyPins`, `PersonEraser` and `BodySuit`. That costs speed, and two parts can disagree
  about where the hand is. In the target, `Seeing/` finds each thing once, and only if a feature that is on needs it.
- **One order of drawing**, in one file: camera picture → sky → dreamy → cover the person → 3D things → lights.
  RealityKit draws the 3D things together with the camera picture, so the background steps really run after it. They
  leave 3D things alone by their depth, as `PersonEraser` does now.
- **Who gets the words.** If two features understand the same phrase, `registry.ts` decides by a fixed order, and a
  test lists every phrase that two features claim.
- **Features never import each other**, only `shared/`. The linter refuses it (`import/no-restricted-paths`, already
  installed). It also refuses React, Expo or the camera in a `rules.ts`. For Swift, a test looks for it.
- **A slow feature gives way.** The engine measures each one. When the picture gets slow, the background ones
  (dreamy, sky) step down first, never the hands.
- **What this can't stop:** all of it is one app, so a crash in one feature's Swift still closes the app. The switch
  below limits that to once.

## 7. Switching off and going back

1. **A switch:** one line per feature in `registry.ts`. Off means its words aren't known, its buttons are gone, and its
   Swift is never started. A hidden settings page has the same switches, for trying things on the phone.
2. **After a crash:** the camera notes which feature it is starting. If the app died there, that one stays off at the
   next launch, and the screen says so.
3. **Undo:** one pull request per change, squashed into one commit, so one revert takes it out.
4. **The last good version:** each version put on a phone gets a git tag (`phone/2026-12-23`), so it can be built again.

## 8. How each is tested

| Step | Catches | Runs |
|---|---|---|
| **Format and lint** (Prettier, ESLint, swift-format) | Messy code, features importing each other | Every pull request |
| **Rules tests** (`npm test`) | Wrong words, wrong side, paying too early | Every pull request. Exists: 140 tests |
| **iPhone compile** on GitHub's Macs | Swift that doesn't build | Every pull request. To be tried: GitHub must have the right Xcode |
| **Recorded clips** through the real Swift, on a Mac | Looks, grip, flicker, speed | Before every version for the phone. Exists |
| **The owner's recording** | Whether it is done | Last, one feature at a time |

Each feature has one thing to measure on the same clips, with the phone upright and sideways:

- **Props:** the prop stays in the grip, on the right side, in every frame with a hand.
- **Avatar:** how much of the person still shows, in percent. **The goal is none**, and the worst frame counts.
- **Wearables:** the painting is recognizable and not mirrored.
- **Sky:** no sky on buildings, hair or hands, and no flicker at the edges.
- **Dreamy:** hair and held props stay sharp.
- **Lights:** the light stays on the person and follows the face.

**Formatters:** none today. [Expo's own setup](https://docs.expo.dev/guides/using-eslint/) runs Prettier inside
`expo lint`. [swift-format](https://github.com/swiftlang/swift-format) comes with Xcode. The first run touches nearly
every file, so it is a pull request of its own.

## 9. The features that don't exist yet

Checked in the documentation on 2026-12-23. **None of this has run on an iPhone.**

**Dreamy background: the easiest.** Apple's
[person cut-out](https://developer.apple.com/documentation/vision/vngeneratepersonsegmentationrequest) is already in the
app and works on either camera's picture. Blur and glow what is not the person and not a 3D thing.
Untested: edges of hair, other people on the street (they stay sharp too), speed together with an avatar.

**Sky: possible, needs a choice of model.** Apple has no live sky finder that we found.

| Option | For | Against |
|---|---|---|
| [skyseg for Core ML](https://huggingface.co/melmass/skyseg-coreml) | MIT license. 16.5 ms a picture on an M1 Pro, by its page | No iPhone time given; made for macOS 15 |
| [fotometis-sky](https://huggingface.co/twistlabs/fotometis-sky) | MIT license, 2.5 MB | Its author says it can take building detail for sky |
| [Google's Scene Semantics](https://developers.google.com/ar/develop/scene-semantics) | Sky is among its best labels | Quality not promised with the phone sideways; the front camera isn't mentioned |

Try the first two on recorded street clips, on a computer, before any app work. The painted sky must also stay still
while the phone turns: ARKit can report
[the phone's movement during face tracking](https://developer.apple.com/documentation/arkit/arfacetrackingconfiguration/isworldtrackingenabled),
which the app doesn't use yet.

**Bag from a painting: likely, with a known method.** One bag modelled in Blender, like the mug, with the painting
printed on it on the phone. It is then exactly their painting, at once, free, and without a server. An AI-drawn bag
would be flat and would change the art. Untested: how the strap hangs from a hand or a shoulder.

**Lights: the hardest.** Lights in RealityKit fall on 3D things, not on the real person in the camera picture. So the
picture itself has to be shaded, using ARKit's face shape and the
[front camera's depth](https://developer.apple.com/documentation/arkit/arframe/captureddepthdata), which doesn't come
with every frame. Start with a soft colored glow on the face and the outline. Glowing things that are worn are props.

## 10. Where today's code goes

| Today | Goes to |
|---|---|
| `src/app/(tabs)/camera.tsx` (1,918 lines) | A thin screen. Its decisions (`obey`, `dress`, `make`) go to each feature's `rules.ts` |
| `src/fx/voice-commands.ts`, `understand.ts` | The listening part to `shared/voice`; each feature's phrases to that feature |
| `src/fx/places.ts`, `prop-size.ts`, `fire-colors.ts`, `src/props/make-spoken.ts` | `features/props` |
| `src/fx/avatar-words.ts`, `characters.ts`, `src/props/make-character.ts` | `features/avatar`; what is about paintings to `features/wearables` |
| `src/state`, `src/fx/saved-art.ts` | `shared/paintings` and `shared/recording` |
| `src/app/api/*` | `src/server`, with thin routes left behind |
| `ArCameraView.swift` | `Camera/`, without anything about a single feature |
| `FaceHandFx.swift` (998 lines) | Split: finding hands and faces to `Seeing/`, holding to `Props/`, faces worn to `Wearables/` |
| `HandGrip`, `BodyPins`, `Fireball`, `PropModel` | `Features/Props`; the person cut-out inside `HandGrip` to `Seeing/` |
| `PlumHead`, `PlumBody`, `BodySolver`, `PersonEraser` | `Features/Avatar` |
| `PoseMarks`, `RearFace`, `MeshFace` | `Seeing/` |
| `ArtMask`, `CutOut` | `Wearables/` and `Props/` |

**To delete, once the owner agrees**

- About 1,900 lines of TypeScript that no screen reaches, and about 1,400 more behind the Animate tab, which nothing opens.
- The gold fire character and the art suit: `FireAvatar`, `AvatarRig`, `BodySuit`, `SuitImage` (1,215 lines), and their words.
- `fx.tsx` (818 lines), the older second camera screen, once the Collection's button for it opens the Camera tab instead.

**For the owner to decide:** the flying planes (`ar.tsx`, `ar-take.tsx`) and turning a prop into a 3D splat on the
Collection. They aren't part of the goal. **To keep:** "make it real" (`make-real+api.ts`, `make-real.ts`), as the start
of the after step. Move it out of those screens before they are deleted.

## 11. The order of the moves

One pull request each. The app works after every one, and the recorded clips look the same before and after.

1. **Get to one branch.** Pull request 12 already holds 6, 9, 10 and what 11 adds. Review it as a whole, then merge it once
   into the default branch, and 13 after it. Those four then close, and so do 5, 7 and 8 (dropped or parked ideas).
2. **Format everything**, and nothing else.
3. **Delete** what is listed above.
4. **Business logic out of the camera screen**, one feature at a time, each with its tests. Then the import rules.
5. **`Seeing/`**: hands found once, then the person, then face and body.
6. **The feature shape in Swift**, the single `scene` setting, the switches and the crash note.
7. **The back end off the Mac**, one slot per AI job, with a sign-in and a spending limit.

Steps 1 to 4 can be checked without a phone. Steps 5 and 6 change what is drawn, so each is checked on recorded clips
and then on the phone. New features wait for step 6. Suggested order: finish props, finish the avatar, then dreamy,
the bag, sky, lights. The after step can be tried on saved clips at any time, but goes into the app after the avatar.
