import { useEffect, useState } from 'react';

import { modelState } from '@/voice/apple-model';
import { createListener, type ListenerParts } from '@/voice/listener';
import { understand } from '@/voice/understand';
import { markTold, wasTold } from './first-time';

type Does = Omit<ListenerParts, 'modelState' | 'understand' | 'tellModelOff' | 'log'>;

// The listener lives as long as the screen does; what the screen can do changes under it.
function createEar(does: Does) {
  const listener = createListener({
    known: () => does.known(),
    obey: (command, said) => does.obey(command, said),
    say: (text) => does.say(text),
    heard: (words, understood) => does.heard(words, understood),
    glow: (ms) => does.glow(ms),
    gotIt: () => does.gotIt(),
    modelState,
    understand,
    tellModelOff() {
      if (wasTold('modelOff')) return false;
      void markTold('modelOff');
      does.say('Turn on Apple Intelligence in the iPhone’s Settings and I’ll understand more ways of asking.');
      return true;
    },
    log: (text) => __DEV__ && console.log(text),
  });
  return {
    ...listener,
    do(next: Does) {
      does = next;
    },
  };
}

export function useListener(does: Does) {
  const [ear] = useState(() => createEar(does));
  useEffect(() => ear.do(does));
  useEffect(() => ear.quiet, [ear]);
  return ear;
}
