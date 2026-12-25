import { requireNativeModule, requireNativeView } from 'expo';
import type { Ref } from 'react';
import type { ViewProps } from 'react-native';

export type TrackingState = 'normal' | 'limited' | 'unavailable';

export type ArCameraViewRef = {
  clear: () => Promise<void>;
  // Throws the fireball in the hand across the picture, where it bursts and burns out.
  throwFireball: () => Promise<void>;
  // Resolves with whether it has sound (false: the microphone can't be used).
  startRecording: () => Promise<boolean>;
  // Resolves with the file:// URL of the finished .mp4 (camera plus 3D objects, no buttons).
  stopRecording: () => Promise<string>;
};

export type ArCameraViewProps = ViewProps & {
  ref?: Ref<ArCameraViewRef>;
  // What a tap places: 'plane', or the name of a model file in the module's assets.
  model?: string;
  onPlaced?: (event: { nativeEvent: { count: number } }) => void;
  onTrackingChange?: (event: { nativeEvent: { state: TrackingState } }) => void;
  // Selfie effects on the front camera: 'mask' (fire mask on the face), 'fireball' (in the hand),
  // 'headfire' (the same fire on top of the head).
  // Leave empty for the world AR camera.
  effects?: FxEffect[];
  // The artwork (file:// URI) the 'art' effect wears on the face.
  art?: string;
  // The prop picture the 'prop' effect holds in the hand.
  prop?: string;
  // The fireball's colours, "core,start,end" in hex; empty = natural orange fire.
  fireColors?: string;
  // Things worn on parts of the body: a JSON list of BodyPin.
  pins?: string;
  // The painting behind the person (file:// URI), in place of the real background; empty = none.
  backdrop?: string;
  // How big what is in the hand is, 1 = as usual.
  handSize?: number;
  // Which character the 'plum' effect is: JSON of a Look (src/features/avatar/characters.ts); empty = Plum.
  look?: string;
  // Which camera the effects use: 'front' (selfie) or 'back' (on the person in front of the phone).
  camera?: 'front' | 'back';
  // Every 2 s while effects are on.
  onFxStats?: (event: { nativeEvent: FxStats }) => void;
  // The phone is held another way now.
  onTurn?: (event: { nativeEvent: { turn: Turn } }) => void;
  // Voice commands: listen on the microphone (on-device speech recognition).
  listening?: boolean;
  // Words to expect: the parts of the body, the names of the props.
  voiceHints?: string[];
  // The running transcript; `segment` goes up each time recognition restarts (new transcript).
  onSpeech?: (event: { nativeEvent: { text: string; segment: number } }) => void;
  // 'listening' | 'listening-online' | 'denied' | 'unavailable' | 'off' | 'error: …'
  onSpeechState?: (event: { nativeEvent: { state: string } }) => void;
};

// 'plum': the furry head of Plum (assets/plum-head.usdz) worn over the person's head (front camera).
// 'plumbody': with 'plum', Plum's body over the person's whole body too.
export type FxEffect = 'plum' | 'plumbody' | 'mask' | 'fireball' | 'headfire' | 'art' | 'prop';
// `thing`: 'fire', or a picture's file:// URI. `colors`: the fire's, like `fireColors`. `size`: 1 = the
// usual size for that part of the body.
export type BodyPin = { id: string; place: string; thing: string; colors: string; size: number; hold?: string };
// Which side of the screen is up in the real world: 0 its top, 1 its left, 2 its bottom, 3 its right.
export type Turn = 0 | 1 | 2 | 3;
export type FxStats = {
  fps: number;
  // The longest wait between two frames, milliseconds.
  longestMs?: number;
  handsPerSecond: number;
  faceFrames: number;
  visionMs: number;
  seconds: number;
  // The 'art' effect: '' (not used), 'loading', 'ready …' or 'failed: …'.
  art: string;
  prop?: string;
  // The fireball: '' (off), 'loading', or what it is doing ('hold', 'fly', …).
  fireball?: string;
  // Each thing worn and whether its part of the body is seen: 'head:on leftKnee:unseen'.
  pins?: string;
  // Dev: each time a hand with something on it was lost or found since the last stats, and how
  // often one was looked for and seen.
  handLog?: string;
  // Dev: what the face mask entity is doing.
  maskState?: string;
  // Why the last recording failed, if it did.
  recorder?: string;
  // The camera the AR session is running: 'front', 'back' or 'world'.
  camera?: string;
  // How warm the phone is (cool, warm, hot, too hot), the memory the app has taken, and how long Vision's first looks took.
  phone?: string;
  // Plum's head: 'loading', 'ready …' or 'failed: …'.
  plum?: string;
  // Plum's body: its model, whether it is on, looks since the last stats, which tracker and how long each takes.
  plumBody?: string;
  // The painting behind the person: '' (none), 'loading …', 'on …' or 'failed: …', with how often the person is cut out.
  backdrop?: string;
};

// iOS only. Import this file from `.ios.tsx` code so other platforms never load it.
export const ArCameraModule = requireNativeModule<{
  isSupported(): boolean;
  // Face tracking (TrueDepth front camera).
  isFaceSupported(): boolean;
  // Writes a copy of the video played at `rate` (0.5 = half speed); resolves with its file:// URL.
  slowMotion(uri: string, rate: number): Promise<string>;
  // Cuts the main object out of a photo, on the phone (iOS 17); resolves with a see-through PNG's file:// URL.
  cutOut(uri: string): Promise<string>;
  // Apple's language model on the phone: 'ready', 'off', 'loading' or 'missing'. See src/voice/understand.ts.
  understandState(): 'ready' | 'off' | 'loading' | 'missing';
  understandWarmUp(instructions: string): void;
  understand(instructions: string, prompt: string, form: string): Promise<string>;
  // Dictation (on-device speech recognition) for text fields; results come as onDictation events.
  startDictation(): void;
  stopDictation(): void;
  addListener(
    event: 'onDictation',
    listener: (event: { text?: string; segment?: number; state?: string }) => void,
  ): { remove(): void };
}>('ArCamera');
export const ArCameraView = requireNativeView<ArCameraViewProps>('ArCamera');
