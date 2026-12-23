import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useEffect, useState } from 'react';
import { ActivityIndicator, PanResponder, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/ui/icon';
import { ThemedText } from '@/ui/themed-text';
import { Spacing } from '@/ui/theme';
import { saveVideo } from '@/screens/world/make-real';
import { slowMotion } from '@/screens/world/slow-motion';
import { useSecondsLeft } from '@/screens/world/take-thumb';
import { ESTIMATE_SECONDS, isWorking, markSeen, retryTake, useTakes, type Take } from '@/screens/world/takes';

const ON_DARK = '#FFFFFF';
const CHIP = 'rgba(30, 30, 30, 0.55)';
const ACCENT = '#FFD60A';

// Players are native objects driven imperatively, so these live outside the components.
function setRate(players: VideoPlayer[], rate: number) {
  for (const player of players) player.playbackRate = rate;
}

function keepInStep(lead: VideoPlayer, follower: VideoPlayer) {
  if (Math.abs(lead.currentTime - follower.currentTime) > 0.15) follower.currentTime = lead.currentTime;
}

function usePlayer(uri: string) {
  return useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
}

// The take as filmed, darkened, with a light sweeping across it while the real version is made.
function Developing({ take }: { take: Take }) {
  const { width } = useWindowDimensions();
  const player = usePlayer(take.originalUri);
  const secondsLeft = useSecondsLeft(take);
  const sweep = useSharedValue(0);
  const progress = useSharedValue(0);

  useEffect(() => {
    sweep.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.quad) }), -1, false);
  }, [sweep]);

  // Fills towards 95% over the estimate; the result arriving replaces this screen.
  useEffect(() => {
    const spent = (Date.now() - take.startedAt) / 1000;
    progress.value = Math.min(spent / ESTIMATE_SECONDS, 0.95);
    progress.value = withTiming(0.95, {
      duration: Math.max(0, ESTIMATE_SECONDS - spent) * 1000,
      easing: Easing.out(Easing.quad),
    });
  }, [progress, take.startedAt]);

  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -width + sweep.value * width * 2 }, { rotate: '12deg' }],
  }));
  const barStyle = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
      <View style={styles.dim} />
      <Animated.View style={[styles.sweep, { width }, sweepStyle]} pointerEvents="none">
        <LinearGradient
          colors={['rgba(255,214,10,0)', 'rgba(255,214,10,0.28)', 'rgba(255,214,10,0)']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <View style={styles.center} pointerEvents="none" accessibilityLiveRegion="polite">
        <ActivityIndicator color={ON_DARK} size="large" />
        <ThemedText style={styles.title}>Making your {take.subject} real</ThemedText>
        <ThemedText style={styles.chipText}>
          {take.status === 'uploading' ? 'Sending your take…' : `About ${secondsLeft}s left`}
        </ThemedText>
        <View style={styles.track}>
          <Animated.View style={[styles.bar, barStyle]} />
        </View>
      </View>
    </View>
  );
}

// The real version over the original, with a divider to drag between them. It opens by wiping
// from the original to the real one.
function Compare({ take, slow }: { take: Take; slow: boolean }) {
  const { width } = useWindowDimensions();
  const real = usePlayer(take.realUri ?? take.originalUri);
  const original = usePlayer(take.originalUri);
  // How much of the screen, from the left, shows the original.
  const split = useSharedValue(width);
  const [showLabels, setShowLabels] = useState(false);

  useEffect(() => {
    split.value = withDelay(500, withTiming(0, { duration: 1400, easing: Easing.inOut(Easing.cubic) }));
    const timer = setTimeout(() => setShowLabels(true), 1900);
    return () => clearTimeout(timer);
  }, [split]);

  useEffect(() => {
    setRate([real, original], slow ? 0.5 : 1);
  }, [real, original, slow]);

  // Keeps the two clips in step as they loop.
  useEffect(() => {
    const timer = setInterval(() => keepInStep(real, original), 1000);
    return () => clearInterval(timer);
  }, [real, original]);

  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: (event) => {
        split.value = withTiming(event.nativeEvent.pageX, { duration: 120 });
      },
      onPanResponderMove: (event) => {
        split.value = event.nativeEvent.pageX;
      },
    }),
  );

  const clipStyle = useAnimatedStyle(() => ({ width: Math.max(0, Math.min(split.value, width)) }));
  // The handle stays a finger's width on screen even when the real version fills it.
  const handleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(18, Math.min(split.value, width - 18)) - 18 }],
  }));

  return (
    <View
      style={StyleSheet.absoluteFill}
      {...pan.panHandlers}
      accessible
      accessibilityLabel={`The real ${take.subject}. Drag sideways to compare it with the original.`}
    >
      <VideoView player={real} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
      <Animated.View style={[styles.clip, clipStyle]} pointerEvents="none">
        <VideoView player={original} style={[styles.full, { width }]} contentFit="cover" nativeControls={false} />
      </Animated.View>
      <Animated.View style={[styles.handle, handleStyle]} pointerEvents="none">
        <View style={styles.line} />
        <View style={styles.knob}>
          <Icon name="earlier" color="#000000" size={12} />
          <Icon name="later" color="#000000" size={12} />
        </View>
      </Animated.View>
      {showLabels && (
        <View style={styles.labels} pointerEvents="none">
          <ThemedText style={styles.tag}>Original ‹</ThemedText>
          <ThemedText style={styles.tag}>› Real</ThemedText>
        </View>
      )}
    </View>
  );
}

function Failed({ take }: { take: Take }) {
  const player = usePlayer(take.originalUri);
  return (
    <View style={StyleSheet.absoluteFill}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
      <View style={styles.dim} />
    </View>
  );
}

// A take from the AR camera: shows it being made real, then reveals the real version.
export default function ArTakeScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const takes = useTakes();
  const take = takes.find((t) => t.id === id);
  const index = takes.findIndex((t) => t.id === id);
  const [slow, setSlow] = useState(false);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Opening a finished take, or watching one finish here, counts as seeing it.
  useEffect(() => {
    if (take?.status === 'done' && !take.seen) markSeen(take.id);
  }, [take?.status, take?.seen, take?.id]);

  const show = (next: Take) => {
    setSlow(false);
    setMessage(null);
    router.setParams({ id: next.id });
  };

  // The file to save or share: the real version, slowed down on the phone when slow-mo is on.
  const output = async () => {
    if (!take?.realUri) throw new Error('This take is not ready yet.');
    return slow ? slowMotion(take.realUri) : take.realUri;
  };

  const save = async () => {
    setBusy('save');
    setMessage(null);
    try {
      const result = await saveVideo(await output());
      if (result === 'saved') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setMessage(result === 'saved' ? 'Saved to Photos.' : 'Allow Photos access in Settings to save.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    setBusy('share');
    setMessage(null);
    try {
      await Sharing.shareAsync(await output(), { mimeType: 'video/mp4', UTI: 'public.mpeg-4' });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not share.');
    } finally {
      setBusy(null);
    }
  };

  if (!take) {
    return (
      <View style={[styles.screen, styles.empty]}>
        <ThemedText style={styles.chipText}>This take is gone. Takes last until you close the app.</ThemedText>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={styles.action}>
          <ThemedText style={styles.actionText}>Back to the camera</ThemedText>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      {take.status === 'done' ? (
        <Compare key={take.id} take={take} slow={slow} />
      ) : isWorking(take) ? (
        <Developing key={take.id} take={take} />
      ) : (
        <Failed key={take.id} take={take} />
      )}

      <View
        style={[styles.overlay, { paddingTop: insets.top + Spacing.two, paddingBottom: insets.bottom + Spacing.four }]}
        pointerEvents="box-none"
      >
        <View style={styles.top} pointerEvents="box-none">
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Back to the AR camera"
            style={styles.round}
          >
            <Icon name="back" color={ON_DARK} />
          </Pressable>
          {takes.length > 1 && (
            <View style={styles.pager}>
              <Pressable
                onPress={() => show(takes[index + 1])}
                disabled={index >= takes.length - 1}
                accessibilityRole="button"
                accessibilityLabel="Older take"
                style={[styles.round, index >= takes.length - 1 && styles.disabled]}
              >
                <Icon name="earlier" color={ON_DARK} />
              </Pressable>
              <ThemedText style={styles.chipText}>
                Take {takes.length - index} of {takes.length}
              </ThemedText>
              <Pressable
                onPress={() => show(takes[index - 1])}
                disabled={index <= 0}
                accessibilityRole="button"
                accessibilityLabel="Newer take"
                style={[styles.round, index <= 0 && styles.disabled]}
              >
                <Icon name="later" color={ON_DARK} />
              </Pressable>
            </View>
          )}
        </View>

        <View style={styles.bottom} pointerEvents="box-none">
          {(message || take.status === 'failed') && (
            <View style={styles.chip} accessibilityLiveRegion="polite">
              <ThemedText style={styles.chipText}>{message ?? take.error}</ThemedText>
            </View>
          )}

          {take.status === 'done' && (
            <>
              <Pressable
                onPress={() => setSlow((on) => !on)}
                accessibilityRole="switch"
                accessibilityState={{ checked: slow }}
                accessibilityLabel="Slow motion"
                style={[styles.option, slow && styles.optionOn]}
              >
                <Icon name="slow" color={slow ? '#000000' : ON_DARK} size={18} />
                <ThemedText style={slow ? styles.actionText : styles.chipText}>Slow-mo</ThemedText>
              </Pressable>
              <View style={styles.row}>
                <Pressable
                  onPress={save}
                  disabled={busy !== null}
                  accessibilityRole="button"
                  style={[styles.action, busy !== null && styles.disabled]}
                >
                  {busy === 'save' ? <ActivityIndicator color="#000000" /> : <Icon name="save" color="#000000" />}
                  <ThemedText style={styles.actionText}>Save</ThemedText>
                </Pressable>
                <Pressable
                  onPress={share}
                  disabled={busy !== null}
                  accessibilityRole="button"
                  style={[styles.action, styles.actionQuiet, busy !== null && styles.disabled]}
                >
                  {busy === 'share' ? <ActivityIndicator color={ON_DARK} /> : <Icon name="share" color={ON_DARK} />}
                  <ThemedText style={styles.chipText}>Share</ThemedText>
                </Pressable>
              </View>
            </>
          )}

          {isWorking(take) && (
            <Pressable onPress={() => router.back()} accessibilityRole="button" style={styles.action}>
              <Icon name="camera" color="#000000" />
              <ThemedText style={styles.actionText}>Keep filming</ThemedText>
            </Pressable>
          )}

          {take.status === 'failed' && (
            <Pressable onPress={() => retryTake(take.id)} accessibilityRole="button" style={styles.action}>
              <Icon name="sparkles" color="#000000" />
              <ThemedText style={styles.actionText}>Try again</ThemedText>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#000000',
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four,
    padding: Spacing.four,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.four,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: CHIP,
  },
  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  sweep: {
    position: 'absolute',
    top: -100,
    bottom: -100,
  },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.five,
  },
  title: {
    color: ON_DARK,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    textAlign: 'center',
  },
  track: {
    alignSelf: 'stretch',
    height: 4,
    marginTop: Spacing.two,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  bar: {
    height: 4,
    borderRadius: 2,
    backgroundColor: ACCENT,
  },
  clip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
  },
  full: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  handle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  line: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: ON_DARK,
  },
  knob: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: ON_DARK,
  },
  labels: {
    position: 'absolute',
    top: '45%',
    left: Spacing.four,
    right: Spacing.four,
    flexDirection: 'row',
    justifyContent: 'space-between',
    opacity: 0.8,
  },
  tag: {
    color: ON_DARK,
    fontSize: 13,
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: CHIP,
  },
  bottom: {
    alignItems: 'center',
    gap: Spacing.three,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.three,
  },
  chip: {
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 999,
    backgroundColor: CHIP,
  },
  chipText: {
    color: ON_DARK,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 999,
    backgroundColor: CHIP,
  },
  optionOn: {
    backgroundColor: ACCENT,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.five,
    paddingVertical: Spacing.three,
    borderRadius: 999,
    backgroundColor: ACCENT,
  },
  actionQuiet: {
    backgroundColor: CHIP,
  },
  actionText: {
    color: '#000000',
  },
  disabled: {
    opacity: 0.4,
  },
});
