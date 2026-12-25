import { createScene, type SceneParts } from '../src/scene/scene';
import type { Things } from '../src/shared/things';
import { findCommands } from '../src/voice/voice-commands';

// The camera without a phone: say something to it, then look at what it would draw.
export function fakePhone(has: Partial<Things> = {}, parts: Partial<SceneParts> = {}) {
  const things: Things = { props: [], names: [], paintings: [], ...has };
  const phone = {
    line: '',
    did: [] as string[],
    scene: createScene({
      things: () => things,
      characters: () => [],
      fireFace: () => 'fire-face.png',
      say: (text) => (phone.line = text),
      knowsHow: () => {},
      isOn: () => true,
      log: () => {},
      saved: async (uri) => `saved ${uri}`,
      async draw(name) {
        phone.did.push(`paid for ${name}`);
        return { picture: name, saved: `saved ${name}` };
      },
      meantBy: async (name) => name,
      async keep(picture) {
        things.props = [...things.props, picture];
        things.names = [...things.names, picture];
        return picture;
      },
      design: async () => null,
      keepCharacter: () => {},
      nameProp: async () => {},
      namePainting: () => {},
      allNames: async () => things.names,
      throwFire: async () => void phone.did.push('threw'),
      pickPainting: async () => null,
      record: () => phone.did.push('record'),
      stop: () => phone.did.push('stop'),
      isRecording: () => false,
      ...parts,
    }),
    // What is said, finished, and everything it leads to.
    async hear(words: string) {
      const { names, paintings } = phone.scene.snapshot();
      const { commands } = findCommands(words, 0, true, names, true, false, paintings);
      await Promise.all(commands.map((command) => phone.scene.obey(command, words)));
      await settled();
      return phone.look();
    },
    look() {
      const { drawn, camera } = phone.scene.snapshot();
      return {
        effects: [...drawn.effects] as string[],
        hand: drawn.prop,
        handSize: drawn.handSize,
        face: drawn.art,
        body: (JSON.parse(drawn.pins) as { place: string; thing: string; size: number }[]).map(
          (pin) => `${pin.thing} on ${pin.place}`,
        ),
        camera,
        behind: drawn.backdrop,
      };
    },
  };
  return phone;
}

export const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
