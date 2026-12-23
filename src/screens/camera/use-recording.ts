import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { makeId } from '@/shared/ids';
import { extractFrames } from '@/shared/recording/frames';
import { newPanel, useStudio } from '@/shared/storage/studio';

// Clips are capped at 15 seconds; the timer counts down to show what's left.
export const MAX_SECONDS = 15;

type Camera = {
  supported: boolean;
  // Resolves with false when there is no sound.
  startRecording: () => Promise<boolean | undefined>;
  // Resolves with the clip.
  stopRecording: () => Promise<string>;
};

// One take at a time: started and stopped, at most 15 seconds, then put on the Shots board. `showCue`: what
// to say, shown as a take starts.
export function useRecording(
  { supported, startRecording, stopRecording }: Camera,
  say: (text: string) => void,
  showCue: (on: boolean) => void,
) {
  const { setShots, setPanels, setRevealPanel } = useStudio();
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - started) / 1000), 250);
    return () => clearInterval(timer);
  }, [recording]);

  const take = useRef<{ started: number; limit?: ReturnType<typeof setTimeout>; stopping: boolean }>({
    started: 0,
    stopping: false,
  });
  async function stop() {
    const t = take.current;
    if (t.stopping) return;
    t.stopping = true;
    if (t.limit) clearTimeout(t.limit);
    const seconds = Math.min(MAX_SECONDS, (Date.now() - t.started) / 1000);
    let uri: string;
    try {
      uri = await stopRecording();
    } catch {
      say('That clip did not record. Try again.');
      return;
    } finally {
      t.stopping = false;
      t.started = 0;
      setRecording(false);
      showCue(false);
      setElapsed(0);
    }
    // The clip goes straight onto the Shots board as cards (a still every few seconds), and the
    // board opens on its first card, playing. If its frames can't be read, it waits there as a
    // clip to add by hand.
    say('Adding to your Shots…');
    try {
      const made = (await extractFrames(uri)).map((f) => newPanel(f.source, f.time, uri));
      setPanels((current) => [...current, ...made]);
      setRevealPanel(made[0]?.id ?? null);
      say('Added to your Shots.');
    } catch {
      setShots((current) => [...current, { id: makeId(), kind: 'video', uri, seconds }]);
      say('Saved to your Shots.');
    }
  }

  // Leaving the tab ends the take, also one that is only just starting.
  const starting = useRef(false);
  const onScreen = useRef(false);
  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  });
  useFocusEffect(
    useCallback(() => {
      onScreen.current = true;
      return () => {
        onScreen.current = false;
        if (take.current.started && !take.current.stopping) void stopRef.current();
      };
    }, []),
  );

  async function shoot() {
    say('');
    if (!supported) {
      say('The camera needs an iPhone with Face ID.');
      return;
    }
    if (recording) {
      await stop();
      return;
    }
    // A second tap, or "action" said while tapping, must not start a second recording over the first.
    if (starting.current || take.current.started) return;
    starting.current = true;
    try {
      const sound = await startRecording();
      if (sound === false) say('Recording without sound: the microphone isn’t available.');
      // Clips stop on their own at 15 seconds.
      take.current = { started: Date.now(), stopping: false, limit: setTimeout(() => void stop(), MAX_SECONDS * 1000) };
      setElapsed(0);
      setRecording(true);
      showCue(true);
      if (!onScreen.current) await stop();
    } catch {
      say('Recording could not start. Try again.');
    } finally {
      starting.current = false;
    }
  }

  return { recording, elapsed, shoot, stop };
}
