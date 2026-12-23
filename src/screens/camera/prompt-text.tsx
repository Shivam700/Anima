import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/ui/themed-text';
import { DisplayFont } from '@/ui/theme';

// "Say: 'Anima! Give me a fireball'" in the board's pink-to-white gradient, bottom to top.
export function PromptText({ words }: { words: string }) {
  const all = words.split(' '),
    half = Math.ceil(all.length / 2);
  const lines = ['Say:', '“Anima!', all.slice(0, half).join(' '), `${all.slice(half).join(' ')}”`];
  // Each line takes its colour from where it sits in the gradient (#E33742 → #FF58FF → #FFF8FF).
  const colors = ['#FFE9FF', '#FF7BFF', '#F552B5', '#E8404F'];
  return (
    <View>
      {lines.map((line, i) => (
        <ThemedText key={line} style={[styles.promptText, { color: colors[i] }]}>
          {line}
        </ThemedText>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  promptText: {
    fontFamily: DisplayFont,
    fontSize: 24,
    lineHeight: 30,
    textAlign: 'center',
  },
});
