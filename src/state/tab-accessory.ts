import { useSyncExternalStore } from 'react';

import type { IconName } from '@/components/icon';

// A round button a screen can put beside the tab bar (the Shots tab's Share). The tab bar moves
// left to make room for it, and the two sit centred together.
export type TabAccessory = { icon: IconName; label: string; onPress: () => void };

let accessory: TabAccessory | null = null;
const listeners = new Set<() => void>();

export function setTabAccessory(next: TabAccessory | null) {
  accessory = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTabAccessory() {
  return useSyncExternalStore(subscribe, () => accessory);
}
