# Voice tests

What the app makes of things people say, without a phone, a window or the microphone. Needs a Mac on
macOS 27 with Apple Intelligence on (the same model as iOS 27).

`npm test` plays back the model's answers from an earlier run (`tests/fixtures/model-answers.txt`), so it
needs no Mac. It goes by number: add new phrases at the end of `cases.ts`.

**Understanding** (`cases.ts`: what is said, and what should come of it):

```sh
npx esbuild scripts/voice-test/check.mjs --bundle --platform=node --outfile=/tmp/check.js
node /tmp/check.js scripts/voice-test/questions.json                       # what the model is asked
swiftc -parse-as-library -O scripts/voice-test/run.swift modules/ar-camera/ios/Listening/Understand.swift -o /tmp/voice-test
/tmp/voice-test understand scripts/voice-test/questions.json > /tmp/answers.txt
node /tmp/check.js scripts/voice-test/questions.json /tmp/answers.txt      # how many came out right
```

Run it again after changing the instructions in `src/voice/understand.ts`, and when iOS brings a new model.

**Hearing** (`clips/`: computer voices saying the lines of `phrases.txt`; `a` close up, `b` faster, across a
noisy room):

```sh
/tmp/voice-test hear scripts/voice-test/hints.txt scripts/voice-test/clips/*.m4a
```
