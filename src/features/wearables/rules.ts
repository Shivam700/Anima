// What is worn on the face: one of the person's paintings, a prop as a mask, the fire face, or Shiv's fire
// mask. No React, no Expo and no camera in here.
import type { Host } from '@/shared/host';
import { labelOf, wholePicture } from '@/shared/things';

// `uri`: what the camera reads. `source`: the picture it came from.
type Picture = { uri: string; source: string; painting?: boolean };
export type OnFace = 'fire' | 'shiv' | Picture | null;

// `takeOver`: makes room on the head, where one thing is worn at a time.
export function createWearables(host: Host, { takeOver }: { takeOver: () => void }) {
  let on: OnFace = null;
  function wear(next: OnFace) {
    takeOver();
    on = next;
    host.changed();
  }
  const label = (uri: string) => labelOf(uri, host.things());

  return {
    on: () => on,
    // The picture on the face, unless it is one of the app's own.
    picture: () => (on && typeof on === 'object' ? on : null),
    // Which painting is on, by its place among them; -1: none.
    paintingOn() {
      const picture = this.picture();
      return picture?.painting ? host.things().paintings.findIndex((p) => p.uri === picture.source) : -1;
    },
    bare() {
      on = null;
      host.changed();
    },
    wearPainting(at: number) {
      const { uri } = host.things().paintings[at];
      wear({ uri: wholePicture(uri), source: uri, painting: true });
      host.say(`${label(uri)} on your face.`);
    },
    // One just picked, which may not be on the list yet.
    wearPicked(uri: string) {
      wear({ uri: wholePicture(uri), source: uri, painting: true });
      host.say('Your painting is on your face.');
    },
    async wearProp(source: string) {
      host.log(`[voice] wearing ${label(source)}`);
      wear({ uri: await host.saved(source), source });
      host.say(`${label(source)} on your face.`);
    },
    // One just made, already saved.
    wearMade(source: string, uri: string) {
      wear({ uri, source });
    },
    wearFire() {
      wear('fire');
      host.say('Fire face on.');
    },
    // Only when Shiv is named.
    wearShivs() {
      wear('shiv');
      host.say('Shiv’s fire mask is on.');
    },
    // For the camera. `fireFace`: the fire face's picture, once it is loaded.
    draw(fireFace: string) {
      const picture = this.picture();
      return {
        effects: on === 'shiv' ? (['mask'] as const) : picture || (on && fireFace) ? (['art'] as const) : [],
        art: picture?.uri ?? fireFace,
      };
    },
  };
}
