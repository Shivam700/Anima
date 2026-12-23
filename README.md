# Anima

**Anima** is a group project.

**My part:**
- **AR camera:** tap to place a plane in the sky that stays pinned in place as you move ([commit](https://github.com/Shivam700/Anima/commit/a038e8e))
- **Live FX:** voice-controlled AR effects, props, an art suit and an optional AI suit ([commit](https://github.com/Shivam700/Anima/commit/46de677))

The original project is at [jamiepark92-alt/Anima](https://github.com/jamiepark92-alt/Anima).

---

## Setup

Anima is an [Expo](https://expo.dev) SDK 58 app (React Native 0.88, Expo Router). It includes a local Swift module, [`modules/ar-camera`](modules/ar-camera), built on ARKit and RealityKit.

> Steps marked **(not verified)** come from the code and the Expo SDK 58 docs, and have not been run on a Mac, an iPhone or an Android device.

### What runs where

| | iPhone | Android | Web |
| --- | --- | --- | --- |
| Collection and Shots | Yes **(not verified)** | In the code **(not verified)** | Yes (only page loads were checked, not every feature) |
| Camera (the 3D avatar) and Live FX | Yes, needs a real iPhone with Face ID **(not verified)** | No | No, the Camera page opens but can't film |
| AR camera (`src/app/ar.tsx`) | Yes, needs a real iPhone **(not verified)** | No | No |

Expo Go is not enough on iPhone: it does not contain the `ArCamera` Swift module, so the app needs its own native build **(not verified)**.

### You need

- Node.js 22.13 or later in the 22 line, 24.3 or later in the 24 line, or 26 and later
- For iPhone: a Mac with Xcode 26.4 or later and CocoaPods, an iPhone with Face ID on iOS 16.4 or later, and an Apple account for signing **(not verified)**
- Optional: `ffmpeg` and `ffprobe` on the computer running the server. **Make it real** uses them to change only part of a Live FX take and put it back into the full take. Without them, the whole take is sent and changed instead.

### 1. Install

```bash
npm install
```

### 2. Add your environment variables

```bash
cp .env.example .env.local
```

Fill in `.env.local`, which is git-ignored. Restart the server after changing it. The app opens without any of these, but the features listed need them.

| Variable | Needed for | Notes |
| --- | --- | --- |
| `FAL_KEY` | **Make it real** (AR camera takes and the AI suit in Live FX), and describing something with a picture attached | Key from [fal](https://fal.ai). Read only by the server. Also makes images from text when `REPLICATE_API_TOKEN` is empty, and names what was made. |
| `REPLICATE_API_TOKEN` | Adding a prop from a photo (cut-out and voice name), and turning a prop into 3D | Token from [Replicate](https://replicate.com). Read only by the server and `scripts/make-fire-pose.mjs`. Also makes images from text, instead of fal when both are set. |
| `EXPO_PUBLIC_API_URL` | Standalone (Release) builds, and test reports | Address of the server that runs the API routes. Leave it empty in development. |
| `EXPO_PUBLIC_FX_REPORT` | Testing only | `1` sends Live FX stats and a copy of each recording to the server, which saves them in `fx-takes/`. Needs `EXPO_PUBLIC_API_URL` too. |
| `TRIPO_API_KEY` | Only for remaking the 3D fire character with `scripts/make-fire-model.mjs` | Key from [Tripo](https://developers.tripo3d.ai). The finished model is already in the repository, so the app doesn't need this. |

Anything starting with `EXPO_PUBLIC_` is built into the app, so never put a secret in one. fal, Replicate and Tripo charge for use.

### 3. Run on an iPhone

Connect the iPhone to the Mac, then:

```bash
npx expo run:ios --device
```

This generates the `ios/` folder, installs the pods (including the Swift module and MediaPipe), builds the app, installs it and starts the dev server. Generating `ios/` and finding the Swift module were checked on Linux. The pod install, Swift build, signing and install are **(not verified)**.

- **Signing:** the bundle identifier is `com.jamiepark.anima`. If your Apple team can't sign it, change `ios.bundleIdentifier` in `app.json` to your own **(not verified)**. If the Mac has no signing set up yet, follow [Set up Xcode signing](https://expo.fyi/setup-xcode-signing).
- **Developer Mode:** the iPhone must have it [turned on](https://docs.expo.dev/guides/ios-developer-mode/) to open the app.
- **After changing `app.json` or adding native files:** run `npx expo prebuild --clean -p ios` first. An existing `ios/` folder is otherwise reused as it is.
- **Swift changes:** edit the files in `modules/ar-camera/ios` and run the command again. Don't edit `ios/`, which is generated and git-ignored.
- **JavaScript changes only:** once the app is installed, `npx expo start` is enough.
- **Pigeon model:** its `.usdz` file is not in the repository, so choosing Pigeon in the AR camera places the plane. To use your own, add `modules/ar-camera/ios/assets/pigeon.usdz`, regenerate `ios/` as above and build again **(not verified)**.

### Run on the web or Android

```bash
npx expo start --web       # web
npx expo run:android       # Android, needs Android Studio (not verified)
```

### Standalone build

The API routes in `src/app/api` hold the keys and run on the Expo server, not on the phone. A Release build needs an address where it can reach them **(not verified)**:

1. Run `npx expo start` on your computer and forward an https address to it, for example with ngrok. Anyone with that address can use your keys, so stop it when you finish.
2. Set `EXPO_PUBLIC_API_URL` in `.env.local` to that address.
3. Build with `npx expo run:ios --device --configuration Release`.

Turning a prop into 3D does not use `EXPO_PUBLIC_API_URL` yet (`src/props/make-splat.ts`), so expect that feature to fail in a Release build **(not verified)**.

### Remake the fire character (optional)

```bash
node --env-file=.env.local scripts/make-fire-pose.mjs    # redraws the character in an A-pose
node --env-file=.env.local scripts/make-fire-model.mjs   # makes the rigged 3D model
```

Both cost money to run and were not run here **(not verified)**. The comments at the top of each script explain the steps between them.

### Checks

```bash
npx expo lint
npm test
npx tsc --noEmit
```

On a fresh clone, run `npx expo start` once before the type check. It creates `expo-env.d.ts`, and without that file the type check fails on `global.css`.

## Where things are

- `src/app`: screens, and the API routes in `src/app/api`
- `scripts/plum`: makes Plum, the furry head worn by voice ("give me an avatar", "take off the avatar")
- `src/ar`, `src/fx`: AR camera, avatar camera and Live FX code that talks to the Swift module
- `src/props`: turning props into 3D
- `modules/ar-camera`: the Swift module
- `app.json`: app name, permissions and other native settings
