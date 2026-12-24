// The features, each with its own switch. `on: false` and the camera screen no longer offers it, asking for
// it there gets "… switched off", and the camera neither draws it nor pays for it. The others go on as before,
// and the Collection tab still adds to what the person has.
// The scene (src/scene/scene.ts) keeps to this, and tests/switches.test.ts says every phrase to check.
export const FEATURES = {
  // Things, pictures and fire, in the hand and on the body.
  props: { on: true, called: 'Props are' },
  // Plum and every other character, head and body.
  avatar: { on: true, called: 'Characters are' },
  // On the face: paintings, props as masks, the fire face, Shiv's mask.
  wearables: { on: true, called: 'Masks are' },
  // A painting behind the person, in place of the real background.
  backdrop: { on: true, called: 'Backgrounds are' },
};
export type Feature = keyof typeof FEATURES;

export const isOn = (feature: Feature) => FEATURES[feature].on;
