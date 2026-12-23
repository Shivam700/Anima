import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { canDictate, startDictation } from '@/components/dictation';
import { DescribeError, makeDescribed, type DescribeKind } from '@/components/describe-sheet';
import { ThemedText } from '@/components/themed-text';
import { DisplayFont, Gutter, TabBarSpace } from '@/constants/theme';

const SHUTTER_ORB = require('@/assets/images/orb/shutter-orb.png');
const MUTED = 'rgba(255, 255, 255, 0.7)';

type Phase = 'ready' | 'listening' | 'making';

// Describe by voice: the screen blurs and only the record button shows. Tap it and say what to
// make; tap it again and it is drawn. Tapping anywhere else leaves.
export function DescribeVoice({
  kind,
  visible,
  onClose,
  onCreated,
}: {
  kind: DescribeKind;
  visible: boolean;
  onClose: () => void;
  onCreated: (uri: string) => Promise<void> | void;
}) {
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<Phase>('ready');
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  const stopListening = useRef<(() => void) | null>(null);

  function stopMic() {
    stopListening.current?.();
    stopListening.current = null;
  }
  useEffect(() => () => stopListening.current?.(), []);

  function close() {
    if (phase === 'making') return;
    stopMic();
    setPhase('ready');
    setSaid('');
    setError('');
    onClose();
  }

  async function make(prompt: string) {
    setPhase('making');
    try {
      const uri = await makeDescribed(prompt, kind);
      await onCreated(uri);
      setPhase('ready');
      setSaid('');
      onClose();
    } catch (problem) {
      setError(
        problem instanceof DescribeError
          ? problem.message
          : 'Could not reach the image service. Check your connection and try again.',
      );
      setPhase('ready');
    }
  }

  function press() {
    if (phase === 'making') return;
    if (phase === 'listening') {
      stopMic();
      const prompt = said.trim();
      if (prompt) void make(prompt);
      else {
        setPhase('ready');
        setError("Didn't catch that. Tap and try again.");
      }
      return;
    }
    if (!canDictate) {
      setError('Speech recognition is not available here.');
      return;
    }
    setError('');
    setSaid('');
    setPhase('listening');
    stopListening.current = startDictation(setSaid, (state) => {
      if (state === 'denied') {
        setError('Allow the microphone and speech recognition in Settings to describe by voice.');
        stopMic();
        setPhase('ready');
      } else if (state === 'unavailable' || state.startsWith('error')) {
        setError('Speech recognition is not available right now. Try again.');
        stopMic();
        setPhase('ready');
      }
    });
  }

  const noun = kind === 'set' ? 'set' : kind === 'character' ? 'character' : 'prop';
  const hint =
    phase === 'making'
      ? 'Making it…'
      : phase === 'listening'
        ? 'Listening… tap again when you’re done.'
        : `Tap and describe a ${noun}`;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <BlurView intensity={60} tint="dark" style={StyleSheet.absoluteFill} />
      {/* Anywhere but the button leaves. */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Close"
      />
      {/* The button sits just above the tab bar, where the thumb is. */}
      <View style={[styles.center, { paddingBottom: TabBarSpace + insets.bottom + 16 }]} pointerEvents="box-none">
        {said ? (
          <ThemedText style={styles.said} accessibilityLiveRegion="polite">
            {said}
          </ThemedText>
        ) : null}
        <ThemedText style={styles.hint}>{hint}</ThemedText>
        {error ? (
          <ThemedText type="caption" style={styles.error} accessibilityLiveRegion="polite">
            {error}
          </ThemedText>
        ) : null}
        <Pressable
          onPress={press}
          accessibilityRole="button"
          accessibilityLabel={phase === 'listening' ? 'Stop and make it' : `Describe a ${noun} by voice`}
          accessibilityState={{ busy: phase === 'making', selected: phase === 'listening' }}
          style={({ pressed }) => [
            styles.shutter,
            phase === 'listening' && styles.shutterOn,
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.record} />
          <Image source={SHUTTER_ORB} style={styles.orb} contentFit="cover" />
          {phase === 'making' ? <ActivityIndicator style={StyleSheet.absoluteFill} color="#FFFFFF" /> : null}
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 20,
    paddingHorizontal: Gutter * 2,
  },
  said: {
    fontFamily: DisplayFont,
    fontSize: 22,
    lineHeight: 28,
    textAlign: 'center',
    color: '#FFFFFF',
  },
  // The camera's record button, a little larger.
  shutter: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 4,
    borderColor: 'rgba(255, 255, 255, 0.55)',
    overflow: 'hidden',
  },
  shutterOn: {
    borderColor: '#FFFFFF',
  },
  record: {
    position: 'absolute',
    left: 4,
    top: 4,
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#7A1F1A',
  },
  orb: {
    position: 'absolute',
    left: -1 - 0.5797 * 89,
    top: -0.4208 * 87,
    width: 2.1739 * 89,
    height: 2.8302 * 87,
    mixBlendMode: 'color-dodge',
  },
  hint: {
    fontFamily: DisplayFont,
    fontSize: 15,
    color: MUTED,
    textAlign: 'center',
  },
  error: {
    color: '#FF6961',
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
