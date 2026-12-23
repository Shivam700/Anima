import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/ui/themed-text';
import type { MakeStep } from '@/features/props/make-spoken';

type Step = MakeStep | 'designing';

// How far along each step is when it starts, how far it creeps while it runs, and about how long it takes.
const STEPS: Record<Step, { words: string; from: number; to: number; ms: number }> = {
  checking: { words: 'Checking I heard right', from: 0, to: 0.04, ms: 1500 },
  designing: { words: 'Designing it', from: 0.05, to: 0.95, ms: 4000 },
  drawing: { words: 'Drawing it', from: 0.05, to: 0.75, ms: 9000 },
  cutting: { words: 'Cutting it out', from: 0.8, to: 0.97, ms: 2000 },
};

// A prop or a character being made: what it is, the step it is on, and roughly how far along (the picture service
// doesn't say, so within a step the bar goes by the usual time). On screen only, never in the video.
export function MakingBar({ name, step }: { name: string; step: Step }) {
  const [along] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const { from, to, ms } = STEPS[step];
    const run = Animated.sequence([
      Animated.timing(along, { toValue: from, duration: 200, useNativeDriver: true }),
      Animated.timing(along, { toValue: to, duration: ms, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ]);
    run.start();
    return () => run.stop();
  }, [along, step]);

  return (
    <View
      style={styles.pill}
      accessible
      accessibilityRole="progressbar"
      accessibilityLiveRegion="polite"
      accessibilityLabel={`Making ${name}. ${STEPS[step].words}.`}
    >
      <ThemedText type="caption" numberOfLines={1} style={styles.words}>
        {`Making: ${name} · ${STEPS[step].words}`}
      </ThemedText>
      <View style={styles.track}>
        <Animated.View style={[styles.fill, { transform: [{ scaleX: along }] }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'center',
    width: 260,
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  words: {
    textAlign: 'center',
    color: '#FFFFFF',
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  fill: {
    flex: 1,
    borderRadius: 3,
    transformOrigin: 'left',
    backgroundColor: '#FF58FF',
  },
});
