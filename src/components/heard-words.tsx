import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';

export type HeardWordsRef = { show: (words: string, understood?: boolean) => void };

// How long the words stay up after the last one.
const STAY_MS = 3000;
// The end of a long stretch of speech is enough.
const MOST_WORDS = 9;

// The words the phone is hearing, as it hears them, and a tick once they became a command. It keeps
// its own state: words arrive several times a second, and the camera screen needn't redraw for them.
export function HeardWords({ ref }: { ref: Ref<HeardWordsRef> }) {
  const [heard, setHeard] = useState({ words: '', understood: false });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useImperativeHandle(ref, () => ({
    show(words, understood = false) {
      const last = words.trim().split(/\s+/).slice(-MOST_WORDS).join(' ');
      // Nothing new said: what is up stays until its time is over.
      if (!last) return;
      setHeard({ words: last, understood });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setHeard({ words: '', understood: false }), STAY_MS);
    },
  }));
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!heard.words) return null;
  return (
    <View style={[styles.pill, heard.understood && styles.understood]}>
      <ThemedText type="caption" numberOfLines={2} style={styles.words}>
        {heard.understood ? `✓ ${heard.words}` : `“${heard.words}”`}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  understood: {
    backgroundColor: 'rgba(214, 51, 132, 0.85)',
  },
  words: {
    textAlign: 'center',
    color: '#FFFFFF',
  },
});
