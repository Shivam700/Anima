// One of the person's paintings behind them, in place of the real background. No React, no Expo and no camera
// in here.
import type { Host } from '@/shared/host';
import { labelOf } from '@/shared/things';

export function createBackdrop(host: Host) {
  // The painting's picture; '': the real background.
  let on = '';
  // One deleted since is no longer there.
  const now = () => (host.things().paintings.some((p) => p.uri === on) ? on : '');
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
      host.say(`${labelOf(uri, host.things())} behind you.`);
    },
    takeOff: () => set(''),
    // For the camera.
    draw: () => ({ backdrop: now() }),
  };
}
