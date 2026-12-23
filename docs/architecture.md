# How Anima is built

What the app is: [product.md](product.md). What "done" means for each feature: [features.md](features.md).

**Status, 2026-12-23: this is the target. No code has moved yet.** Where today's code is: section 8 and CLAUDE.md.

## 1. The four parts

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

## 2. The tools

| Tool | What it does here |
|---|---|
| **ARKit** (Apple) | The camera, and the face in 3D |
| **RealityKit + Metal** (Apple) | Draw the 3D things, then change the finished picture (cover the person, later sky, blur and light) |
| **Vision** (Apple) | Finds hands and cuts the person out of the picture |
| **MediaPipe** (Google) | Finds the body's joints for the full-body avatar |
| **Blender** | Makes the 3D models on a computer, beforehand. It is not in the app |
| **SFSpeechRecognizer + Apple's on-device model** | Hear the words, and work out unusual ones |
| **fal, Replicate** | Paid AI, back end only: draw a prop, clean up a photo, design a character |

### Every AI model sits behind a slot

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

No maker is a default: compare models from several before filling a slot, and look again when a better one comes out.
A new model goes in only after it beats the old one on the same saved clips or phrases, for quality, speed and price,
and its license allows selling the app. The old one stays one line away until the new one has worked on the phone.
Today the server's model names are written inside the routes; step 7 of section 9 moves them.

**InstantHMR is not used.** On our test clips MediaPipe placed raised hands better than the version of InstantHMR
that may be sold, though InstantHMR's bodies looked more natural.
**ARView**, which draws everything, is the older of Apple's two views. The newer one, RealityView, got
[the same hook for changing the picture](https://developer.apple.com/documentation/realitykit/postprocesseffect) in
iOS 26. Not worth moving now; keep the hook in one file so that it can be.

## 3. Folders (target)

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
  server/               back end: one file per slot (section 2), one spending limit
modules/ar-camera/ios/
  Camera/               the view, the session, the recorder, the microphone
  Seeing/               hands, face, body, person cut-out, sky: each found once
  Listening/            hearing, and Apple's on-device model
  Features/             Props/  Avatar/  Wearables/  Sky/  Dreamy/  Lights/
```

## 4. What a feature is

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

## 5. What they share, and how one can't break another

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

## 6. Switching off and going back

1. **A switch:** one line per feature in `registry.ts`. Off means its words aren't known, its buttons are gone, and its
   Swift is never started. A hidden settings page has the same switches, for trying things on the phone.
2. **After a crash:** the camera notes which feature it is starting. If the app died there, that one stays off at the
   next launch, and the screen says so.
3. **Undo:** one pull request per change, squashed into one commit, so one revert takes it out.
4. **The last good version:** each version put on a phone gets a git tag (`phone/2026-12-23`), so it can be built again.

## 7. How each is tested

| Step | Catches | Runs |
|---|---|---|
| **Format and lint** (Prettier, ESLint, swift-format) | Messy code, features importing each other | Every pull request |
| **Rules tests** (`npm test`) | Wrong words, wrong side, paying too early | Every pull request. Exists: 140 tests |
| **iPhone compile** on GitHub's Macs | Swift that doesn't build | Every pull request. To be tried: GitHub must have the right Xcode |
| **Recorded clips** through the real Swift, on a Mac | Looks, grip, flicker, speed | Before every version for the phone. Exists |
| **The owner's recording** | Whether it is done | Last, one feature at a time |

What each feature is measured on is in [features.md](features.md), always on the same clips, upright and sideways.

**Formatters:** none today. [Expo's own setup](https://docs.expo.dev/guides/using-eslint/) runs Prettier inside
`expo lint`. [swift-format](https://github.com/swiftlang/swift-format) comes with Xcode. The first run touches nearly
every file, so it is a pull request of its own.

## 8. Where today's code goes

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

**To delete** (the owner agreed, 2026-12-23)

- About 1,900 lines of TypeScript that no screen reaches, and about 1,400 more behind the Animate tab, which nothing opens.
- The gold fire character and the art suit: `FireAvatar`, `AvatarRig`, `BodySuit`, `SuitImage` (1,215 lines), and their words.

**For the owner to decide:** `fx.tsx` (818 lines), the older second camera screen, still opened from the Collection; the
flying planes (`ar.tsx`, `ar-take.tsx`); and turning a prop into a 3D splat on the Collection. They aren't part of the goal.

**To keep:** "make it real" (`make-real+api.ts`, `make-real.ts`), as the start of the after step. Move it out of those
screens before they are deleted.

## 9. The order of the moves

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
and then on the phone. New features wait for step 6.
