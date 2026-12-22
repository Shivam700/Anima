import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';

// Over the splat viewer: a spinner while it loads, or why it couldn't be shown.
export function SplatStatus({ state }: { state: string }) {
  if (state === 'shown') return null;
  return (
    <View pointerEvents="none" style={styles.status}>
      {state === 'loading' ? (
        <ActivityIndicator color="#F5F5F5" />
      ) : (
        <ThemedText type="caption" style={styles.error}>
          {state}
        </ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  status: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  error: {
    color: '#FF6961',
    textAlign: 'center',
  },
});
