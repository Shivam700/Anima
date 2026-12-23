import { ArCameraModule } from '../../modules/ar-camera';

export const canDictate = true;

// Listens on the microphone and calls `onText` with everything said so far (each pause starts a
// new stretch; they are joined). `onState`: 'listening', 'denied', 'off', … Returns a stop function.
export function startDictation(onText: (text: string) => void, onState: (state: string) => void) {
  // Finished stretches, then the one being heard. After a pause iOS may start the transcript over
  // within the same recognition task: the earlier words are kept, not replaced.
  const done: string[] = [];
  let current = '',
    segment = -1;
  const firstWords = (t: string) => t.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
  const subscription = ArCameraModule.addListener('onDictation', (event) => {
    if (event.state) onState(event.state);
    if (event.text === undefined || event.segment === undefined) return;
    const restarted =
      event.segment !== segment ||
      (current.length > 12 &&
        event.text.length < current.length * 0.6 &&
        firstWords(event.text) !== firstWords(current));
    if (restarted && current) done.push(current);
    segment = event.segment;
    current = event.text;
    onText([...done, current].filter(Boolean).join(' '));
  });
  ArCameraModule.startDictation();
  return () => {
    subscription.remove();
    ArCameraModule.stopDictation();
  };
}
