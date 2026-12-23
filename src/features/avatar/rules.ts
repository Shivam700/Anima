// The avatar: Plum's furry head, or any other character's, over the person's own, with its body or without.
// No React, no Expo and no camera in here.
import type { Host } from '@/shared/host';
import { knownCharacter, type Character, type Found } from './characters';

export type AvatarParts = {
  // Designs a character the app doesn't know. null: the words make no sense.
  design: (words: string) => Promise<Found | null>;
  // The characters asked for so far, and one more.
  characters: () => Character[];
  keep: (character: Character) => void;
  // Makes room on the head, where one thing is worn at a time.
  takeOver: () => void;
};

export function createAvatar(host: Host, { design, characters, keep, takeOver }: AvatarParts) {
  let on = false;
  let body = true;
  // null: Plum.
  let character: Character | null = null;
  // The one being designed, and which ask it was: dropped when something else is asked for meanwhile.
  let designing = '';
  let asks = 0;

  function forget() {
    asks++;
    designing = '';
    host.changed();
  }
  function wear(who: Character | null) {
    forget();
    takeOver();
    // It follows the front camera's face tracking.
    host.turnTo('front');
    character = who;
    on = true;
    host.changed();
  }
  function wearCharacter({ name, look, instead }: Found) {
    wear({ name, look });
    keep({ name, look });
    const an = /^[aeiou]/.test(name) ? 'an' : 'a';
    host.say(instead ? `I can’t copy ${instead}, so here’s my own: ${an} ${name}.` : `You’re ${an} ${name}.`);
  }

  return {
    isOn: () => on,
    character: () => character,
    designing: () => designing,
    // What is being designed isn't wanted any more.
    forget,
    wearPlum() {
      wear(null);
      host.say('You’re Plum.');
    },
    wearCharacter,
    // Any character described: at once when it is one the app knows, else designed first (a few seconds).
    // What is worn stays on until then.
    async describe(words: string) {
      const known = characters().findLast((c) => c.name === words) ?? knownCharacter(words);
      if (known) return wearCharacter(known);
      forget();
      const ask = asks;
      designing = words;
      host.say('');
      host.changed();
      const made = await design(words).catch((problem) => {
        host.log(`[character] ${words}: ${String(problem)}`);
        return undefined;
      });
      // Something else was asked for meanwhile.
      if (ask !== asks) return;
      designing = '';
      host.changed();
      if (made) wearCharacter(made);
      else if (made === null) host.say(`I heard “${words} avatar”, but don’t know what that is. Say it again?`);
      else host.say(`I can’t make “${words}” right now. Try a fox, panda or dragon avatar.`);
    },
    // With the whole body, or the head alone.
    withBody(whole: boolean) {
      body = whole;
      host.changed();
    },
    takeOff() {
      on = false;
      host.changed();
    },
    // For the camera.
    draw: () => ({
      effects: on ? (body ? (['plum', 'plumbody'] as const) : (['plum'] as const)) : [],
      look: character ? JSON.stringify(character.look) : '',
    }),
  };
}
