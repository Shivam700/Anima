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
  function set(uri: string) {
    on = uri;
    host.changed();
  }

  return {
    isOn: () => now() !== '',
    // Which painting is on, by its place among them; -1: none.
    paintingOn: () => host.things().paintings.findIndex((p) => p.uri === on),
    show(at: number) {
      const { uri } = host.things().paintings[at];
      set(uri);
      // It takes a moment to come on.
      host.say(`Putting ${labelOf(uri, host.things())} behind you.`);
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
    // For the camera.
    draw: () => ({ backdrop: now() }),
  };
}
