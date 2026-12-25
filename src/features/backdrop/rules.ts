// One of the person's paintings behind them, in place of the real background. No React, no Expo and no camera
// in here.
import type { Host } from '@/shared/host';
import { labelOf } from '@/shared/things';

export function createBackdrop(host: Host) {
  // The painting's picture; '': the real background.
  let on = '';
  // One deleted since is no longer there.
  const now = () => (host.things().paintings.some((p) => p.uri === on) ? on : '');
  // The person is choosing one of their pictures.
  let choosing = false;
  // Asked for, and not seen drawn yet.
  let coming = false;
  // In place of another one: the camera says "on" for either, so it can't tell when the new one is there.
  let instead = false;
  function set(uri: string) {
    instead = now() !== '';
    on = uri;
    coming = uri !== '';
    host.changed();
  }

  return {
    isOn: () => now() !== '',
    // Which painting is on, by its place among them; -1: none.
    paintingOn: () => host.things().paintings.findIndex((p) => p.uri === on),
    show(at: number) {
      const { uri } = host.things().paintings[at];
      set(uri);
      // The app itself calls the first one "painting".
      const name = labelOf(uri, host.things());
      // It takes a moment to come on.
      host.say(`Putting ${name === 'painting' ? 'your painting' : name} behind you.`);
    },
    // Any of their pictures, picked there and then, and behind them at once.
    async choose(pick: () => Promise<string | null>) {
      if (choosing) return;
      choosing = true;
      host.say('Pick the painting to put behind you.');
      const uri = await pick()
        .catch(() => null)
        .finally(() => (choosing = false));
      if (!uri) return host.say('No painting picked.');
      set(uri);
      host.say('Putting your painting behind you.');
    },
    takeOff: () => set(''),
    // How the camera is getting on with it, in its own words: "loading …", "on …" or "failed: …". It is only said
    // to be there once it is.
    state(is: string) {
      if (!coming) return;
      if (is.startsWith('failed')) {
        // Off again, so that asking once more tries once more.
        set('');
        host.say("That painting couldn't be shown. Try another one.");
      } else if (is.startsWith('on') && !instead) {
        coming = false;
        host.say('Your painting is behind you.');
      }
    },
    // For the camera.
    draw: () => ({ backdrop: now() }),
  };
}
