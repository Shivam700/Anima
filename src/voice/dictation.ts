// Other platforms: no microphone button (the keyboard's dictation still works).
export const canDictate = false;

export function startDictation(_onText: (text: string) => void, _onState: (state: string) => void) {
  return () => {};
}
