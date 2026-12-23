import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/ui/icon';
import { ClearGlass } from '@/ui/route-tab-bar';

const ON_DARK = '#FFFFFF';
const SHUTTER_ORB = require('@/assets/images/orb/shutter-orb.png');

// Clear glass with a soft light across the top.
export function ShinyGlass() {
  return (
    <ClearGlass style={StyleSheet.absoluteFill}>
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
        locations={[0, 0.6]}
        style={StyleSheet.absoluteFill}
      />
    </ClearGlass>
  );
}

type Props = {
  pinning: boolean;
  // Left out when there is nothing to pin: props are switched off.
  onPin?: () => void;
  recording: boolean;
  onShutter: () => void;
  onFlip: () => void;
  // How brightly the shutter is lit, 0 to 1.
  glow: Animated.Value;
};

// The pin, the shutter and the camera flip.
export function Controls({ pinning, onPin, recording, onShutter, onFlip, glow }: Props) {
  return (
    <>
      {onPin ? (
        <Pressable
          onPress={onPin}
          accessibilityRole="button"
          accessibilityLabel="Pin a prop"
          accessibilityState={{ selected: pinning }}
          style={({ pressed }) => [styles.round, pinning && styles.roundOn, pressed && styles.pressed]}
        >
          {pinning ? null : <ShinyGlass />}
          <Icon name="ar" size={24} color={pinning ? '#000000' : ON_DARK} />
        </Pressable>
      ) : (
        <View style={styles.noPin} />
      )}

      <View>
        {/* Glows when "Hey Anima" is heard: a wide pink aura, a tight bright glow, a lit ring. */}
        <Animated.View pointerEvents="none" style={[styles.shutterHalo, { opacity: glow }]} />
        <Animated.View pointerEvents="none" style={[styles.shutterGlow, { opacity: glow }]} />
        <Pressable
          onPress={onShutter}
          accessibilityRole="button"
          accessibilityLabel={recording ? 'Stop recording' : 'Start recording'}
          accessibilityHint="Or say Hey Anima, action"
          style={({ pressed }) => [styles.shutter, pressed && styles.pressed]}
        >
          {/* The ring is clear glass, like the buttons beside it, with a thin bright rim. */}
          <ShinyGlass />
          <View pointerEvents="none" style={styles.shutterRim} />
          <View style={styles.shutterFace}>
            <View style={styles.record} />
            <Image
              source={SHUTTER_ORB}
              style={[styles.shutterOrb, recording && styles.shutterOrbOn]}
              contentFit="cover"
            />
          </View>
        </Pressable>
        <Animated.View pointerEvents="none" style={[styles.shutterRingLit, { opacity: glow }]} />
      </View>

      <Pressable
        onPress={onFlip}
        disabled={recording}
        accessibilityRole="button"
        accessibilityLabel="Flip camera"
        style={({ pressed }) => [styles.round, pressed && styles.pressed]}
      >
        <ShinyGlass />
        <Icon name="turn" size={24} color={ON_DARK} />
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  // Clear glass with a soft light across the top, like the Shots tab's button beside the nav bar.
  // Keeps the shutter in the middle.
  noPin: { width: 62 },
  round: {
    width: 62,
    height: 62,
    borderRadius: 31,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundOn: {
    backgroundColor: ON_DARK,
  },
  shutter: {
    width: 77,
    height: 77,
    borderRadius: 38.5,
    overflow: 'hidden',
  },
  shutterRim: {
    ...StyleSheet.absoluteFill,
    borderRadius: 38.5,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  // The button inside the 4-point glass ring.
  shutterFace: {
    position: 'absolute',
    left: 4,
    top: 4,
    width: 69,
    height: 69,
    borderRadius: 34.5,
    overflow: 'hidden',
  },
  // The ring lit up (over the button) and its glow (behind it, outside the clipped button), in
  // the app's sunset pink.
  shutterRingLit: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 77,
    height: 77,
    borderRadius: 38.5,
    borderWidth: 5,
    borderColor: '#FFF0F6',
    shadowColor: '#FFFFFF',
    shadowOpacity: 1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  shutterGlow: {
    position: 'absolute',
    top: -3,
    left: -3,
    width: 83,
    height: 83,
    borderRadius: 41.5,
    borderWidth: 6,
    borderColor: '#FF7AA2',
    shadowColor: '#FF5C8A',
    shadowOpacity: 1,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
  },
  shutterHalo: {
    position: 'absolute',
    top: -14,
    left: -14,
    width: 105,
    height: 105,
    borderRadius: 52.5,
    backgroundColor: 'rgba(255, 92, 138, 0.55)',
    shadowColor: '#FF5C8A',
    shadowOpacity: 1,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
  record: {
    position: 'absolute',
    left: 4,
    top: 4,
    width: 61,
    height: 61,
    borderRadius: 30.5,
    backgroundColor: '#7A1F1A',
  },
  // The board crops a large orb picture into the button and lightens it over the red.
  shutterOrb: {
    position: 'absolute',
    left: -1 - 0.5797 * 71,
    top: -0.4208 * 69,
    width: 2.1739 * 71,
    height: 2.8302 * 69,
    mixBlendMode: 'color-dodge',
  },
  shutterOrbOn: {
    opacity: 0.85,
  },
  pressed: {
    opacity: 0.6,
  },
});
