import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import type { BottomTabBarProps } from 'expo-router/tabs';
import { useEffect, type ReactNode } from 'react';
import { Image } from 'expo-image';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Spacing } from '@/constants/theme';
import { useTabAccessory } from '@/state/tab-accessory';

const TABS: { route: string; name: string }[] = [
  { route: 'create', name: 'Create' },
  { route: 'camera', name: 'Camera' },
  { route: 'storyboard', name: 'Stories' },
];

const FACE = require('@/assets/images/tabs/create-face.png');
const ORB = require('@/assets/images/orb/orb-dots.png');

// Create is the character's face, Camera the Anima orb, Stories the reel of shots.
function TabIcon({ route }: { route: string }) {
  if (route === 'create') {
    return (
      <View style={styles.face}>
        <Image source={FACE} style={styles.faceImage} contentFit="fill" />
      </View>
    );
  }
  if (route === 'camera') {
    return (
      <View style={styles.orb}>
        <Image source={ORB} style={StyleSheet.absoluteFill} contentFit="cover" />
      </View>
    );
  }
  return <Icon name="board" size={28} color={ICON} weight="light" />;
}

// Screens without a tab of their own keep the tab they were opened from lit.
const PARENT_TAB: Record<string, string> = { animate: 'create' };

const ITEM_W = 89;
const ITEM_H = 54;
const PAD = 4;
const SPRING = { damping: 18, stiffness: 200, mass: 0.8 };
const GLASS = isLiquidGlassAvailable();
// The bar and the Shots button sliding over: one small bounce past the spot, then it settles
// (damping ratio 0.7 overshoots about 5% once; any second swing is too small to see).
const SLIDE = LinearTransition.springify().dampingRatio(0.7).duration(550);
const ICON = '#FFFFFF';

function spotLeft(index: number) {
  return PAD + index * ITEM_W;
}

// A clear pane of glass: Apple's clear liquid glass where available, otherwise a nearly
// transparent fill with a blur behind it (web) and a thin bright rim.
export function ClearGlass({ style, children }: { style: ViewStyle; children: ReactNode }) {
  if (GLASS) {
    return (
      <GlassView style={style} glassEffectStyle="clear" colorScheme="dark">
        {children}
      </GlassView>
    );
  }
  return <View style={[styles.fallback, style]}>{children}</View>;
}

// A floating, see-through bar of white line icons. A soft spot of light slides to the tab
// you're on; the others sit back a little.
export function RouteTabBar({ state, navigateToTab, insets }: BottomTabBarProps) {
  const current = state.routes[state.index]?.name;
  const accessory = useTabAccessory();
  const activeTab = PARENT_TAB[current] ?? current;
  const activeIndex = TABS.findIndex((t) => t.route === activeTab);

  const x = useSharedValue(spotLeft(Math.max(0, activeIndex)));
  useEffect(() => {
    if (activeIndex >= 0) x.value = withSpring(spotLeft(activeIndex), SPRING);
  }, [activeIndex, x]);
  const spotStyle = useAnimatedStyle(() => ({
    opacity: activeIndex >= 0 ? 1 : 0,
    transform: [{ translateX: x.value }],
  }));

  function go(route: string) {
    if (route === current) return;
    const target = state.routes.find((r) => r.name === route);
    if (!target) return;
    if (Platform.OS === 'ios') Haptics.selectionAsync();
    navigateToTab(target.key);
  }

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <View
        style={[styles.center, { paddingBottom: Math.max(insets.bottom, Spacing.three) }]}
        pointerEvents="box-none">
        <Animated.View layout={SLIDE}>
        <ClearGlass style={styles.bar}>
          {/* A faint sheen across the top edge, like light catching the glass. */}
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
            locations={[0, 0.6]}
            style={StyleSheet.absoluteFill}
          />
          <Animated.View pointerEvents="none" style={[styles.spot, spotStyle]} />
          <View style={styles.row} accessibilityRole="tablist">
            {TABS.map((tab, i) => {
              const selected = i === activeIndex;
              return (
                <Pressable
                  key={tab.route}
                  onPress={() => go(tab.route)}
                  accessibilityRole="tab"
                  accessibilityLabel={tab.name}
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
                  <View style={!selected && styles.resting}>
                    <TabIcon route={tab.route} />
                  </View>
                </Pressable>
              );
            })}
          </View>
        </ClearGlass>
        </Animated.View>
        {/* A screen's own button (Shots: Share), as tall as the bar, beside it. */}
        {accessory ? (
          <Animated.View
            entering={FadeIn.duration(180)}
            exiting={FadeOut.duration(120)}
            layout={SLIDE}
            style={styles.accessoryWrap}>
            <Pressable
              onPress={accessory.onPress}
              accessibilityRole="button"
              accessibilityLabel={accessory.label}
              style={({ pressed }) => pressed && styles.pressed}>
              <ClearGlass style={styles.accessory}>
                <LinearGradient
                  pointerEvents="none"
                  colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
                  locations={[0, 0.6]}
                  style={StyleSheet.absoluteFill}
                />
                <Icon name={accessory.icon} size={24} color={ICON} />
              </ClearGlass>
            </Pressable>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: Spacing.six,
  },
  center: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bar: {
    borderRadius: (ITEM_H + PAD * 2) / 2,
    padding: PAD,
    overflow: 'hidden',
  },
  fallback: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.55)',
    boxShadow: '0px 10px 30px rgba(0, 0, 0, 0.25)',
    // Blurs what's behind the bar in the browser; ignored on iPhone, where liquid glass
    // (or this nearly clear fill) is used instead.
    ...(Platform.OS === 'web'
      ? ({ backdropFilter: 'blur(18px) saturate(150%)' } as unknown as ViewStyle)
      : null),
  },
  spot: {
    position: 'absolute',
    left: 0,
    top: PAD,
    width: ITEM_W,
    height: ITEM_H,
    borderRadius: ITEM_H / 2,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  face: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  faceImage: {
    width: 19,
    height: 20,
  },
  orb: {
    width: 33,
    height: 33,
    opacity: 0.5,
  },
  row: {
    flexDirection: 'row',
  },
  accessoryWrap: {
    marginLeft: Spacing.two + 2,
  },
  accessory: {
    width: ITEM_H + PAD * 2,
    height: ITEM_H + PAD * 2,
    borderRadius: (ITEM_H + PAD * 2) / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  item: {
    width: ITEM_W,
    height: ITEM_H,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resting: {
    opacity: 0.6,
  },
  pressed: {
    opacity: 0.7,
  },
});
