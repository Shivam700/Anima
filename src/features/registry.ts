// The features, each with its own switch. `on: false` and the camera screen no longer offers it, asking for
// it gets "… switched off", and nothing of it is ever drawn or paid for. The others go on as before.
// The scene (src/scene/scene.ts) keeps to this, and tests/switches.test.ts says every phrase to check.
export const FEATURES = {
  // Things and fire, in the hand and on the body.
  props: { on: true, called: 'Props are' },
  // Plum and every other character, head and body.
  avatar: { on: true, called: 'Characters are' },
  // On the face: paintings, props as masks, the fire face, Shiv's mask.
  wearables: { on: true, called: 'Masks are' },
};
export type Feature = keyof typeof FEATURES;

export const isOn = (feature: Feature) => FEATURES[feature].on;
