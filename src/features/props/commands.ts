import type { Camera } from '@/shared/host';
import type { Place, Placed } from '@/shared/places';

// What can be asked of the props, as src/voice reads it from the words.

// What is put somewhere: fire, or one of the user's props. Neither: "it", the last thing asked for.
export type Thing = { fire?: boolean; color?: string; name?: string; index?: number };
export type PropCommand =
  // A thing on parts of the body: "put fire on my left shoulder", "put the mug on my head".
  // `unknown`: a part that can't be followed; `nearest`: one that can.
  | ({ kind: 'pin'; places: Place[]; camera?: Camera; unnamed?: boolean; unknown?: Placed['unknown'] } & Thing)
  // "Move it to my elbow"; `also`: "and my knee", there as well. `late`: only a place was said ("on my
  // shoulder"), which means something just after asking for a thing.
  | ({ kind: 'move'; places: Place[]; also?: boolean; late?: boolean; unknown?: Placed['unknown'] } & Thing)
  // "Take it off", "take the fire off my head".
  | ({ kind: 'unpin'; places?: Place[] } & Thing)
  // "Swap it for the mug".
  | ({ kind: 'swap' } & Thing)
  // "Make it bigger": how many times bigger.
  | ({ kind: 'size'; by: number; places?: Place[] } & Thing)
  // "Make it blue": the fire.
  | { kind: 'color'; color: string };
// "Give me a mug" with no such prop: a picture of it is made (this costs money), then it goes where
// asked. No `places`: in the hand. `swap`: in place of the last thing asked for. `sure`: checked that it was heard right.
export type MakeCommand = {
  kind: 'make';
  name: string;
  places?: Place[];
  onFace?: boolean;
  swap?: boolean;
  camera?: Camera;
  unknown?: Placed['unknown'];
  sure?: boolean;
};
