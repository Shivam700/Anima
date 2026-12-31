This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Anima: the rules (read before every task)

| Read | For |
|---|---|
| [docs/features.md](docs/features.md) | What "done" means for each feature, how it is tested, what to prove first |
| [docs/architecture.md](docs/architecture.md) | How it is built and where code goes. Read it before adding a file. Until a move is done, the code is where CLAUDE.md says |

**Done** means every line of the feature's list is true in a recording made on the owner's iPhone. No partial features.
**Not now:** the brushstroke suit, the live AI suit, the gold fire character.

### How to work

- One task per pull request, never a cleanup and a feature together. Branch from the default branch, and get
  one merged before starting the next: no stacks of unmerged pull requests.
- A bug starts with a test: put what was really said or done in `tests/`, see it fail, then fix it.
- `npm run format`, then `npm test`, `npx tsc --noEmit` and `npx expo lint` pass before a change is done. Never weaken a test to pass.
- Changed Swift also passes `npm run lint:swift`. Fix what it finds; never add to `.swiftlint-baseline.json` to pass.
- Say plainly what was not tested. Swift can't be compiled or run without a Mac, and tests on a computer say
  nothing about how it looks or how fast it is on the phone.
- When something breaks, add its rule below, in one line, in the same pull request as the fix.
- Spending money, sending someone's video anywhere, merging and deleting need the owner's yes.
- Delete what an experiment leaves behind when it is dropped.
- Each feature says what is instant, what takes seconds and what waits until after filming.
- Features ask for a job ("draw a prop") and never name an AI model, so a better one can be swapped in.
- A feature never uses another feature's code. What two need goes in the shared part.

### Rules we broke

- **Check before the phone.** Run each version on recorded selfie video first. The owner is not the tester.
- **Phone sideways.** That is how it is filmed, while the app stays upright. Test that way, at arm's length.
- **The selfie picture is a mirror.** Left and right are swapped once, in `BodyPins.swift` (`mirrored`), never
  in JavaScript. Flip test clips first.
- **Microphone and headphones.** Turning on the microphone once crashed every launch. Check it with earphones on
  and while the screen is being recorded.
- **Real things look 3D.** A flat picture of a mug reads as paper. Common props are 3D models.
- **Nothing comes on unasked.** The fire character only when named. Fire only when fire is said.
- **General, not one-off.** Any prop on any part of the body, any character: never a feature for one of them.
- **Paid pictures** are made only once the speaker has paused, and never retried by themselves.
- **Original characters only.** Never copy a famous one.
- **Nothing asked for is a dead end.** When something is missing (no painting yet), get it right there in the camera.
- **The phone gets warm.** What looks as often as it can makes the phone hot, and then looks 6 times less. Look 30
  times a second at most, and don't look for what isn't used.
- **One tracker for what touches.** A held prop goes where the paw is drawn, never where a second tracker sees the hand:
  the two come apart.
- **The first look is slow.** Loading a model holds up all other looks, Vision's body for up to 16 s: the hands and the
  person are loaded as the camera opens (`FirstLook.swift`), the body only for what needs it. A painting with no fresh
  cut-out goes, so nobody is left hidden behind it.
- **A guess never fills the picture.** An arm that isn't surely seen stays away from the lens, and one wrong look of a hand
  doesn't move it: a giant paw once covered the screen.
- **Messages turn with the phone** and show one at a time: filmed sideways, small upright text goes unread.

### Tried and dropped: don't suggest again as new

- A full 3D body laid over the person from flat (2D) tracking: it never hid them.
- The painting as brushstrokes on the body: it flickered, and the look was rejected.
- Live outfit swaps with Decart Lucy (closed down) and VAST Eden Live.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npm run lint:swift          # lint the Swift (SwiftLint; no Xcode needed)
npx tsc --noEmit            # typecheck
npm test                    # tests
npm run format              # format TypeScript (Prettier); the checks refuse unformatted code
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint, typecheck and the tests before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
