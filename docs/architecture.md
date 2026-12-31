# How Anima is built

What "done" means for each feature: [features.md](features.md).

**This is the target.** What has been done: section 9. Where the code is today: CLAUDE.md.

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
| Cut out the person | Apple Vision (`PersonMask.swift`, `PersonCut.swift`) | `Seeing/` |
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
  app/                  the routes, one line each. api/ holds the back end's routes, a few lines each
  screens/              front end: camera, collection, shots, world (one folder each)
  voice/                business logic: what the words mean, asked of each feature
  scene/                business logic: what is on the person, and which feature a command is for
  features/
    registry.ts         the list of features, each on or off
    props/              the same in every feature:
      rules.ts            business logic: its words, its state, what to draw
      panel.tsx           its part of the drawer (front end)
    avatar/  wearables/  sky/  dreamy/  lights/
  shared/               what several features use: places on the body, storage, paintings, recording, the camera
  ui/                   front end: shared buttons, texts, tab bar
  server/               back end: one file per slot (section 2), one spending limit
tests/                  one file per feature's rules, and one for every bug found on the phone
modules/ar-camera/ios/
  Camera/               the view, the session, the recorder, the microphone
  Seeing/               hands, face, body, person cut-out, sky: each found once
  Listening/            hearing, and Apple's on-device model
  Shared/               pictures cut out and made ready to draw, for props and masks
  Features/             Props/  Avatar/  Wearables/  Sky/  Dreamy/  Lights/
```

## 4. What a feature is

The same shape everywhere, so a new one is filled in rather than invented.

```ts
// src/features/<name>/rules.ts: no React, no Expo, no camera (the linter refuses them).
// `host`: what the person has, one line on the screen, which camera. `parts`: what only this feature
// needs from outside, such as drawing a prop. Handed in, so a test can hand in something else.
export function createWearables(host: Host, parts: Parts) {
  return {
    wearPainting(at: number) { … },   // what can be asked of it
    draw() { … },                      // what the camera should draw of it
  };
}
```

`src/scene/scene.ts` holds them all: it gives each command to the feature it is for, and settles what is between them
(one thing on the head at a time).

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

- **The hands are found once.** `Seeing.swift` looks for them once in a picture, for everything that needs them there. The body
  and the person's outline are found beside that, for each that needs them: the fire in the raised hand must not wait for
  what a prop on a named hand needs (measured on a Mac: a quarter to a third fewer looks). Still found twice: the outline,
  with a prop both in the raised hand and on a named one. Still separate: `PersonEraser` and the painting behind the person (`PersonCut.swift`) cut the person out again, and the avatar's body has its own tracker (MediaPipe).
- **One order of drawing**, in one file: camera picture → sky → dreamy → cover the person → 3D things → lights.
  RealityKit draws the 3D things together with the camera picture, so the background steps really run after it. They
  leave 3D things alone by their depth, as `PersonEraser` does now. The painting behind the person is not one of
  them: fire and drawn props leave no depth, so it is a card far behind everything 3D, with a hole for the person.
- **Who gets the words.** If two features understand the same phrase, `registry.ts` decides by a fixed order, and a
  test lists every phrase that two features claim.
- **Features never import each other**, only `shared/`. The linter refuses it (`eslint.config.js`). It
  also refuses React, Expo or the camera in a `rules.ts`. For Swift, a test looks for it.
- **A slow feature gives way.** The engine measures each one. When the picture gets slow, the background ones
  (dreamy, sky) step down first, never the hands.
- **What this can't stop:** all of it is one app, so a crash in one feature's Swift still closes the app. The switch
  below limits that to once.

## 6. Switching off and going back

1. **A switch:** one line per feature in `src/features/registry.ts`. Off means its tiles are gone from the camera's
   drawer, asking for it is answered with "… switched off", and the camera neither draws it nor pays for it
   (`tests/switches.test.ts`). To come with step 6: its Swift is never started, and a hidden settings page has the same
   switches, for trying things on the phone.
2. **After a crash:** the camera notes which feature it is starting. If the app died there, that one stays off at the
   next launch, and the screen says so.
3. **Undo:** one pull request per change, squashed into one commit, so one revert takes it out.
4. **The last good version:** each version put on a phone gets a git tag (`phone/2026-12-23`), so it can be built again.

## 7. How each is tested

| Step | Catches | Runs |
|---|---|---|
| **Format and lint** (Prettier, ESLint) | Messy code, features importing each other | Every pull request |
| **Swift lint** (SwiftLint, `.swiftlint.yml`) | New Swift that can crash or leak. Not looks, speed or tracking | Every pull request |
| **Rules tests** (`npm test`) | Wrong words, wrong side, paying too early | Every pull request. Exists: 143 tests |
| **iPhone compile** on GitHub's Macs | Swift that doesn't build | Not yet: tried on 2026-12-23, and GitHub had no free Mac in 15 minutes, twice. Until then, on the owner's Mac before merging |
| **Recorded clips** through the real Swift, on a Mac | Looks, grip, flicker, speed | Before every version for the phone. Exists |
| **The owner's recording** | Whether it is done | Last, one feature at a time |

What each feature is measured on is in [features.md](features.md), always on the same clips, upright and sideways.

**Formatters:** Prettier for TypeScript (`npm run format`), checked on every pull request.
[swift-format](https://github.com/swiftlang/swift-format) for the layout of the Swift is still to come: it needs Xcode.

## 8. Where today's code goes

| Today | Goes to |
|---|---|
| `src/voice/voice-commands.ts` | Stays; what is about one feature alone goes to that feature |
| `src/app/api/*` | `src/server`, with thin routes left behind |
| `Camera/ArCameraView.swift` | Stays, without anything about a single feature |

**Deleted** (2026-12-23): the scene editor with its saved looks and crops, the files no screen reached, the Animate tab,
the gold fire character, the art suit and the T-shirt print. The words for the last three are still understood, so asking
for one gets an answer and is never taken for something else.

**For the owner to decide:** `screens/live-fx`, the older second camera screen, still opened from the Collection; the
flying planes (`screens/world`); and turning a prop into a 3D splat on the Collection. They aren't part of the goal.

**To keep:** "make it real" (`make-real+api.ts`, `make-real.ts`), as the start of the after step. Move it out of those
screens before they are deleted.

## 9. The order of the moves

One pull request each. The app works after every one, and the recorded clips look the same before and after.

1. **Get to one branch.** Done, 2026-12-23.
2. **Format everything**, and nothing else. TypeScript done, 2026-12-23. Swift is formatted as its files move (5 and 6).
3. **Delete** the dropped code. Done, 2026-12-23.
4. **The TypeScript in its folders**, with the import rules. Done, 2026-12-23. The **business logic out of the camera
   screen**, each feature with its tests. Done: what is on the person is in `src/scene` and the features, listening
   in `src/voice/listener.ts`, recording and the drawer's tiles in files of their own beside the screen.
5. The Swift files are in their folders (2026-12-23). **`Seeing/`**: the hands are found
   once; next, one outline of the person for props and the avatar, and the face.
6. **The feature shape in Swift**, the single `scene` setting, the switches and the crash note.
7. **The back end off the Mac**, one slot per AI job, with a sign-in and a spending limit.

Steps 1 to 4 can be checked without a phone. Steps 5 and 6 change what is drawn, so each is checked on recorded clips
and then on the phone. New features wait for step 6.
