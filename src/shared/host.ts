import type { Things } from './things';

export type Camera = 'front' | 'back';

// What a feature may ask of the app around it. On the phone it is made in src/screens/camera/use-scene.ts,
// in the tests by hand.
export type Host = {
  // What the person has, as it is now.
  things: () => Things;
  // One line on the screen; '' takes it away.
  say: (text: string) => void;
  // Turns to that camera.
  turnTo: (camera: Camera) => void;
  // Something is on or off that wasn't: draw again.
  changed: () => void;
  // A prop's picture as the camera reads it: a copy on the phone.
  saved: (uri: string) => Promise<string>;
  // For the developer only.
  log: (text: string) => void;
};
