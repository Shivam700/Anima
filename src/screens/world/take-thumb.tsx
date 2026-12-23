import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/ui/icon';
import { ThemedText } from '@/ui/themed-text';

import { ESTIMATE_SECONDS, isWorking, type Take } from './takes';

const ACCENT = '#FFD60A';

// Seconds left on a take's estimate, ticking once a second while it is being made real.
export function useSecondsLeft(take: Take | undefined) {
  const [now, setNow] = useState(() => Date.now());
  const working = take ? isWorking(take) : false;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [working]);
  if (!take) return 0;
  return Math.max(1, Math.ceil(ESTIMATE_SECONDS - (now - take.startedAt) / 1000));
}

function Preview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />;
}

// The newest take, bottom left of the AR camera: a live preview with its progress on top.
export function TakeThumb({ take, count, onPress }: { take: Take; count: number; onPress: () => void }) {
  const working = isWorking(take);
  const secondsLeft = useSecondsLeft(take);
  const uri = take.realUri ?? take.originalUri;
  const label =
    take.status === 'done'
      ? `Your ${take.subject} is real. Open it.`
      : take.status === 'failed'
        ? `Making your ${take.subject} real failed. Open it to try again.`
        : `Making your ${take.subject} real, about ${secondsLeft} seconds left. Open it.`;

  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.thumb}>
      <Preview key={uri} uri={uri} />
      {working && (
        <View style={styles.cover}>
          <Icon name="sparkles" color={ACCENT} size={18} />
          <ThemedText style={styles.small}>Making real</ThemedText>
          <ThemedText style={styles.small}>{secondsLeft}s</ThemedText>
        </View>
      )}
      {take.status === 'failed' && (
        <View style={styles.cover}>
          <ThemedText style={styles.small}>Failed</ThemedText>
        </View>
      )}
      {take.status === 'done' && !take.seen && <View style={styles.dot} />}
      {count > 1 && (
        <View style={styles.count}>
          <ThemedText style={styles.countText}>{count}</ThemedText>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  thumb: {
    width: 56,
    height: 76,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
  cover: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  small: {
    color: '#FFFFFF',
    fontSize: 10,
    lineHeight: 13,
    textAlign: 'center',
  },
  dot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: ACCENT,
  },
  count: {
    position: 'absolute',
    bottom: 3,
    left: 3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  },
  countText: {
    color: '#FFFFFF',
    fontSize: 11,
    lineHeight: 14,
  },
});
