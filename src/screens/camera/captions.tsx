import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import type { Turn } from '../../../modules/ar-camera';
import { ThemedText } from '@/ui/themed-text';

export type CaptionsRef = { heard: (words: string, understood?: boolean) => void };

// How long the words stay up after the last one.
const STAY_MS = 3000;
// The end of a long stretch of speech is enough.
const MOST_WORDS = 9;
// Room for two lines, and how far it stays from the screen's edge.
const DEEP = 100;
const EDGE = 14;

// One line at a time: the words the phone is hearing, then what came of them (`answer`), or a tick. It
// keeps its own state: words arrive several times a second, and the camera screen needn't redraw for them.
export function Captions({ ref, answer }: { ref: Ref<CaptionsRef>; answer: string }) {
  const [heard, setHeard] = useState({ words: '', understood: false });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useImperativeHandle(ref, () => ({
    heard(words, understood = false) {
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

  const hearing = heard.words !== '' && !heard.understood;
  const text = hearing ? `“${heard.words}”` : answer || (heard.words && `✓ ${heard.words}`);
  if (!text) return null;
  return (
    <View style={[styles.pill, !hearing && styles.answer]}>
      <ThemedText numberOfLines={3} accessibilityLiveRegion="polite" style={styles.words}>
        {text}
      </ThemedText>
    </View>
  );
}

// Along the bottom of the picture as the person sees it. The app stays upright, but is mostly filmed with the
// phone on its side: then this runs up the side that is the bottom. Kept between `top` and `bottom`, both
// measured from the top of the screen.
export function AlongBottom({
  turn,
  top,
  bottom,
  children,
}: {
  turn: Turn;
  top: number;
  bottom: number;
  children: ReactNode;
}) {
  const { width, height } = useWindowDimensions();
  if (turn === 0)
    return (
      <View
        pointerEvents="none"
        style={[styles.stack, { left: EDGE, right: EDGE, bottom: height - bottom, minHeight: DEEP }]}
      >
        {children}
      </View>
    );
  const long = bottom - top;
  const middle = turn === 1 ? width - EDGE - DEEP / 2 : EDGE + DEEP / 2;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.stack,
        {
          width: long,
          height: DEEP,
          left: middle - long / 2,
          top: (top + bottom - DEEP) / 2,
          transform: [{ rotate: turn === 1 ? '-90deg' : '90deg' }],
        },
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  pill: {
    maxWidth: '100%',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  answer: {
    backgroundColor: 'rgba(190, 36, 112, 0.92)',
  },
  words: {
    fontSize: 19,
    lineHeight: 24,
    fontWeight: 500,
    textAlign: 'center',
    color: '#FFFFFF',
  },
});
