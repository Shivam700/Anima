import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/ui/icon';
import { ThemedText } from '@/ui/themed-text';
import { Spacing } from '@/ui/theme';
import { useArScene } from '@/screens/world/ar-scene';
import { TakeThumb } from '@/screens/world/take-thumb';
import { addTake, isWorking, markSeen, useTakes } from '@/screens/world/takes';

const ON_DARK = '#FFFFFF';
const CHIP = 'rgba(30, 30, 30, 0.55)';
const ACCENT = '#FFD60A';
const RED = '#FF3B30';
// Takes stop on their own after 5 s, or sooner with a tap. Short takes come back fastest: the
// video-edit model needs about 30 s for 5 s of video, and rejects anything over 15 s.
const MAX_SECONDS = 5;
// How long the "your pigeon is real" banner stays up.
const BANNER_MS = 6000;

// What a tap places. "pigeon" is an AI-generated model (Meshy on fal) bundled for testing.
const MODELS = [
  { id: 'plane', label: 'Plane' },
  { id: 'pigeon', label: 'Pigeon' },
] as const;

// The AR camera: tap the sky to place objects, film a take, and keep filming while earlier takes
// are made real in the background.
export default function ArScreen() {
  const insets = useSafeAreaInsets();
  const [model, setModel] = useState<(typeof MODELS)[number]>(MODELS[0]);
  const { scene, status, clear, startRecording, stopRecording } = useArScene(model.id);
  const name = model.label.toLowerCase();
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const stopping = useRef(false);

  const takes = useTakes();
  const latest = takes[0];
  const [dismissed, setDismissed] = useState<string[]>([]);
  const ready = takes.find((t) => t.status === 'done' && !t.seen && !dismissed.includes(t.id));

  const openTake = (id: string) => {
    markSeen(id);
    router.push({ pathname: '/ar-take', params: { id } });
  };

  // The banner hides itself after a few seconds; the thumbnail keeps a dot until the take is opened.
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => setDismissed((list) => [...list, ready.id]), BANNER_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  const stop = useCallback(async () => {
    if (stopping.current) return;
    stopping.current = true;
    setRecording(false);
    try {
      const uri = await stopRecording();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      addTake(uri, name);
    } catch (error) {
      setRecordError(error instanceof Error ? error.message : 'Recording failed.');
    } finally {
      stopping.current = false;
    }
  }, [stopRecording, name]);

  const toggleRecording = async () => {
    if (recording) return stop();
    setRecordError(null);
    try {
      await startRecording();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setElapsed(0);
      setRecording(true);
    } catch (error) {
      setRecordError(error instanceof Error ? error.message : 'Recording could not start.');
    }
  };

  // Counts the take and stops it at MAX_SECONDS.
  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => {
      const seconds = (Date.now() - started) / 1000;
      setElapsed(seconds);
      if (seconds >= MAX_SECONDS) void stop();
    }, 100);
    return () => clearInterval(timer);
  }, [recording, stop]);

  const working = takes.filter(isWorking).length;
  const hint = recordError
    ? recordError
    : recording
      ? `Tap to stop · ${Math.max(0, Math.ceil(MAX_SECONDS - elapsed))}s`
      : !status.supported
        ? 'AR needs an iPhone with ARKit.'
        : status.tracking !== 'normal'
          ? 'Move your phone slowly to start tracking'
          : status.placed === 0
            ? `Tap the sky to place a ${name}`
            : working > 0
              ? `Making ${working === 1 ? 'your take' : `${working} takes`} real. Keep filming.`
              : `Press record to film the ${name}`;

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      {scene}

      <View
        style={[styles.overlay, { paddingTop: insets.top + Spacing.two, paddingBottom: insets.bottom + Spacing.four }]}
        pointerEvents="box-none"
      >
        <View style={styles.top} pointerEvents="box-none">
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Close AR camera"
            style={styles.round}
          >
            <Icon name="close" color={ON_DARK} />
          </Pressable>
          {status.placed > 0 && !recording && (
            <Pressable
              onPress={clear}
              accessibilityRole="button"
              accessibilityLabel={`Remove the ${name}s`}
              style={styles.round}
            >
              <Icon name="remove" color={ON_DARK} />
            </Pressable>
          )}
        </View>

        {ready && (
          <Pressable
            onPress={() => openTake(ready.id)}
            accessibilityRole="button"
            accessibilityLiveRegion="polite"
            style={[styles.banner, { top: insets.top + Spacing.two + 56 }]}
          >
            <Icon name="sparkles" color="#000000" size={18} />
            <ThemedText style={styles.bannerText}>Your {ready.subject} is real</ThemedText>
            <ThemedText style={[styles.bannerText, styles.bannerAction]}>View</ThemedText>
          </Pressable>
        )}

        <View style={styles.bottom} pointerEvents="box-none">
          <View style={[styles.chip, recording && styles.chipRecording]} pointerEvents="none">
            <ThemedText style={styles.chipText} accessibilityLiveRegion="polite">
              {hint}
            </ThemedText>
          </View>

          <View style={styles.controls} pointerEvents="box-none">
            <View style={styles.side}>
              {latest && !recording && (
                <TakeThumb take={latest} count={takes.length} onPress={() => openTake(latest.id)} />
              )}
            </View>
            {status.supported ? (
              <Pressable
                onPress={toggleRecording}
                accessibilityRole="button"
                accessibilityLabel={recording ? 'Stop recording' : 'Record'}
                accessibilityHint={`Films up to ${MAX_SECONDS} seconds of the camera with your AR objects`}
                style={[styles.shutter, recording && styles.shutterRecording]}
              >
                <View style={[styles.shutterDot, recording && styles.shutterDotOn]} />
              </Pressable>
            ) : (
              <View style={styles.shutterSpace} />
            )}
            <View style={styles.side} />
          </View>

          <View
            style={[styles.picker, recording && styles.hidden]}
            accessibilityRole="radiogroup"
            pointerEvents={recording ? 'none' : 'auto'}
          >
            {MODELS.map((option) => {
              const selected = option.id === model.id;
              return (
                <Pressable
                  key={option.id}
                  onPress={() => setModel(option)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  style={[styles.option, selected && styles.optionOn]}
                >
                  <ThemedText style={[styles.chipText, selected && styles.optionTextOn]}>{option.label}</ThemedText>
                </Pressable>
              );
            })}
          </View>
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
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.four,
  },
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: CHIP,
  },
  banner: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.three,
    borderRadius: 999,
    backgroundColor: ACCENT,
  },
  bannerText: {
    color: '#000000',
  },
  bannerAction: {
    fontWeight: '700',
  },
  chip: {
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 999,
    backgroundColor: CHIP,
  },
  chipRecording: {
    backgroundColor: RED,
  },
  chipText: {
    color: ON_DARK,
  },
  bottom: {
    alignItems: 'center',
    gap: Spacing.three,
  },
  controls: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  side: {
    width: 76,
    alignItems: 'flex-start',
  },
  picker: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  option: {
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 999,
    backgroundColor: CHIP,
  },
  optionOn: {
    backgroundColor: ACCENT,
  },
  optionTextOn: {
    color: '#000000',
  },
  shutter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: ON_DARK,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterRecording: {
    borderColor: RED,
  },
  shutterSpace: {
    width: 76,
    height: 76,
  },
  shutterDot: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: RED,
  },
  shutterDotOn: {
    width: 28,
    height: 28,
    borderRadius: 6,
  },
  hidden: {
    opacity: 0,
  },
});
