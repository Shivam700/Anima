import { Image, type ImageProps } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { DropIn } from '@/ui/drop-in';
import { Icon } from '@/ui/icon';
import { ThemedText } from '@/ui/themed-text';
import { DisplayFont, FontFamily, Gutter, MaxContentWidth, Spacing, TabBarSpace } from '@/ui/theme';
import { makeId } from '@/shared/ids';
import { newPanel, useStudio, type Panel, type Shot, type Take } from '@/shared/storage/studio';
import { uriOf } from '@/shared/storage/board-shared';
import { setTabAccessory } from '@/ui/tab-accessory';
import { extractFrames } from '@/shared/recording/frames';
import { formatTime } from '@/shared/recording/timing';

// A screening-room drum: 16:9 stills on black stacked vertically, three in view. The one in
// the middle faces you flat; the ones above and below tip back around the drum.
// A single greyscale ramp, light to dark, for everything on this screen.
const GREY = {
  50: '#F5F5F5', // primary text, primary buttons
  200: '#D4D4D4', // highlights: panel cue, main take
  400: '#9E9E9E', // secondary text
  600: '#5C5C5C', // dots, outlines
  800: '#262626', // surfaces: sheets, chips, empty cards
  950: '#000000', // background
} as const;
const FILM = GREY[950];
const SURFACE = GREY[800];
const MUTED = GREY[400];
const CUE = GREY[200];
const MONO = Platform.select({
  ios: 'Menlo',
  default: 'ui-monospace, Menlo, monospace',
});

// Empty slots the reel shows before anything is uploaded, so its shape is always visible.
const PLACEHOLDERS = 5;
// A full-screen reel of tall stills: the middle one takes about two thirds of the screen's
// height, and the stills above and below show at the edges, same size and brightness.
const CARD_SHARE = 0.68;
// Width to height of a still (portrait).
const CARD_RATIO = 0.47;
const GAP = 24;
// Scrolling bends the stills like rubber, more the faster you go, then they spring flat.
const BEND_DEG = 14;
// Opening a scene grows its still to fill the screen, warping as it goes.
const GROW_MS = 480;
const GROW_EASE = Easing.bezier(0.3, 0, 0.1, 1);
// The reel sits on a soft black, not pure black.
const REEL_BG = '#111111';
// The take carousel shows the chosen take with its neighbours peeking in at the sides.
// Takes are tall portrait cards, centred, with the takes either side peeking in.
const TAKE_SHARE = 346 / 393;
const TAKE_RATIO = 735 / 346;
const TAKE_GAP = 9;

// A shot's still, filling its card; taps go through to the card.
function StillImage({ source }: { source: ImageProps['source'] }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Image source={source} contentFit="cover" style={StyleSheet.absoluteFill} />
    </View>
  );
}

// At a glance, the card in the middle of the reel plays its clip (silently, on a loop) from its
// own moment; the still shows until the video's first frame is ready.
function GlanceVideo({ uri, time, muted = true }: { uri: string; time: number | null; muted?: boolean }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = muted;
    // The panel's still is the middle of its slice of the clip: start a beat before it.
    p.currentTime = Math.max(0, (time ?? 0) - 1.5);
    p.play();
  });
  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      pointerEvents="none"
    />
  );
}

// Empty scenes take the Shots board's colours in turn; white reads on all of them.
const SLOT_SHADES = ['#4F27B5', '#8C2DB8', '#461E58', '#2C103A', '#3E6EC0'] as const;
function slotInk(_number: number) {
  return GREY[50];
}

// The reel's slots: every still in order, plus a copy of the last above the first and of
// the first below the last, so there's always a scene peeking in at both edges. Scrolling
// onto a copy jumps to the real one, so the reel loops.
function reelSlots(count: number) {
  return [
    { index: -1, real: count - 1 },
    ...Array.from({ length: count }, (_, i) => ({ index: i, real: i })),
    { index: count, real: 0 },
  ];
}

// Something the user is adding while panels already exist: they choose take or new panels.
type Pending = { kind: 'photo' | 'video'; uri: string; shotId?: string };

function takeCount(n: number) {
  return `${n} ${n === 1 ? 'take' : 'takes'}`;
}

// Where you are in the reel: up to five dots, shrinking with distance from the current shot.
function ReelDots({ count, current, style }: { count: number; current: number; style: StyleProp<ViewStyle> }) {
  const shown = Math.min(5, count);
  const start = Math.max(0, Math.min(current - 2, count - shown));
  return (
    <View
      pointerEvents="none"
      style={[styles.dots, style]}
      accessible
      accessibilityLabel={`Shot ${current + 1} of ${count}`}
    >
      {Array.from({ length: shown }, (_, i) => {
        const index = start + i;
        const away = Math.abs(index - current);
        const size = away <= 2 ? 8 : away === 3 ? 6 : 4;
        return (
          <View key={index} style={[styles.dot, { width: size, height: size, opacity: index === current ? 1 : 0.4 }]} />
        );
      })}
    </View>
  );
}

// One still on the reel (or an empty slot when there's no panel yet).
function Still({
  panel,
  index,
  number = index + 1,
  step,
  cardWidth,
  cardHeight,
  bend,
  playing = false,
  hidden = false,
  onPress,
  onDelete,
}: {
  // The card being opened: the growing copy stands in for it.
  hidden?: boolean;
  panel?: Panel;
  // Swiping the card left shows a red delete button; tapping it calls this.
  onDelete?: () => void;
  // The card in the middle of the reel, on a screen that's showing: its clip plays.
  playing?: boolean;
  index: number;
  // The panel number shown on the card; differs from index for the wrap-around copies.
  number?: number;
  step: number;
  cardWidth: number;
  cardHeight: number;
  bend: SharedValue<number>;
  onPress: () => void;
}) {
  const bent = useAnimatedStyle(() => ({
    transform: [
      { perspective: 700 },
      { rotateX: `${bend.value * -BEND_DEG}deg` },
      { scaleY: 1 + Math.abs(bend.value) * 0.05 },
    ],
  }));

  // Swipe to delete: the card slides left over a red round button, which it otherwise hides.
  const swipe = useSharedValue(0);
  const swipeStart = useSharedValue(0);
  const settle = (to: number) => {
    swipe.value = withSpring(to, { dampingRatio: 0.8, duration: 380 });
  };
  const swipePan = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) =>
      !!panel && !!onDelete && Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      swipeStart.value = swipe.value;
    },
    onPanResponderMove: (_, g) => {
      swipe.value = Math.max(-DELETE_REVEAL * 1.4, Math.min(0, swipeStart.value + g.dx));
    },
    onPanResponderRelease: (_, g) => {
      settle(swipeStart.value + g.dx < -DELETE_REVEAL / 2 || g.vx < -0.4 ? -DELETE_REVEAL : 0);
    },
    onPanResponderTerminate: () => settle(0),
  });
  const slid = useAnimatedStyle(() => ({ transform: [{ translateX: swipe.value }] }));
  const shown = useAnimatedStyle(() => ({
    opacity: Math.min(1, -swipe.value / (DELETE_REVEAL * 0.6)),
    transform: [{ scale: 0.6 + 0.4 * Math.min(1, -swipe.value / DELETE_REVEAL) }],
  }));

  return (
    <View style={[styles.slot, { height: step }, hidden && styles.hiddenCard]}>
      {/* Several takes peek out above the card, like a small stack of shots. */}
      {panel && panel.takes.length > 1 && (
        <>
          <View
            style={[
              styles.still,
              styles.stackBack,
              { width: cardWidth - 16, height: cardHeight, top: (step - cardHeight) / 2 - 16 },
            ]}
          />
          <View
            style={[
              styles.still,
              styles.stackMiddle,
              { width: cardWidth - 8, height: cardHeight, top: (step - cardHeight) / 2 - 8 },
            ]}
          />
        </>
      )}
      <View style={{ width: cardWidth, height: cardHeight }}>
        {panel && onDelete ? (
          <Animated.View style={[styles.deleteWrap, shown]}>
            <Pressable
              onPress={() => {
                settle(0);
                onDelete();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Delete shot ${number}`}
              style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}
            >
              <Icon name="close" size={20} color="#FFFFFF" />
            </Pressable>
          </Animated.View>
        ) : null}
        <Animated.View {...swipePan.panHandlers} style={slid}>
          <Animated.View style={[styles.still, { width: cardWidth, height: cardHeight }, bent]}>
            {panel ? (
              <Pressable
                // While the delete button shows, a tap slides the card back instead of opening it.
                onPress={() => (swipe.value < -4 ? settle(0) : onPress())}
                accessibilityRole="button"
                accessibilityLabel={`Panel ${number}, ${takeCount(panel.takes.length)}${
                  panel.note ? `, ${panel.note}` : ''
                }`}
                style={StyleSheet.absoluteFill}
              >
                <StillImage source={panel.source} />
                {playing && panel.video ? <GlanceVideo uri={panel.video} time={panel.time} /> : null}
                {panel.takes.length > 1 && (
                  <ThemedText style={styles.takesLabel}>{panel.takes.length} Takes</ThemedText>
                )}
                {/* The scene's number, as on the Shots board. */}
                <View style={styles.takesBadge}>
                  <ThemedText style={styles.takesBadgeText}>{number}</ThemedText>
                </View>
              </Pressable>
            ) : (
              <Pressable
                onPress={onPress}
                accessibilityRole="button"
                accessibilityLabel={`Empty panel ${number}, upload a video`}
                style={[
                  StyleSheet.absoluteFill,
                  styles.slotEmpty,
                  {
                    backgroundColor: SLOT_SHADES[(number - 1) % SLOT_SHADES.length],
                  },
                ]}
              >
                <Icon name="upload" size={22} color={slotInk(number)} />
                <ThemedText type="caption" style={{ color: slotInk(number) }}>
                  Upload a video
                </ThemedText>
                <View style={styles.takesBadge}>
                  <ThemedText style={styles.takesBadgeText}>{number}</ThemedText>
                </View>
              </Pressable>
            )}
          </Animated.View>
        </Animated.View>
      </View>
    </View>
  );
}

// How far a card slides left to show its delete button.
const DELETE_REVEAL = 76;

// Opens the share sheet with the shot's clip if it came from a video, otherwise its still.
async function shareShot(panel: Panel, say: (message: string) => void) {
  const uri = panel.video ?? uriOf(panel.source);
  if (!uri || !(await Sharing.isAvailableAsync())) return say('This shot can’t be shared from here.');
  try {
    await Sharing.shareAsync(uri, { dialogTitle: 'Share shot' });
  } catch {
    say('That shot could not be shared.');
  }
}

export default function StoryboardScreen() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isFocused = useIsFocused();
  const { shots, setShots, panels, setPanels, revealPanel, setRevealPanel } = useStudio();
  const reel = useAnimatedRef<Animated.ScrollView>();
  const scrollY = useSharedValue(0);
  const [current, setCurrent] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [takeView, setTakeView] = useState(0);

  const pageWidth = Math.min(width, MaxContentWidth);
  const cardHeight = Math.round(height * CARD_SHARE);
  const cardWidth = Math.min(pageWidth - Gutter * 2, Math.round(cardHeight * CARD_RATIO));
  const step = cardHeight + GAP;
  const takeWidth = Math.round(pageWidth * TAKE_SHARE);
  const takesRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const lastIndex = panels.length - 1;
  const panel = panels[Math.min(current, lastIndex)];
  const open = panels.findIndex((p) => p.id === detail);

  const bend = useSharedValue(0);
  const last = useSharedValue({ y: 0, t: 0 });
  const onScroll = useAnimatedScrollHandler((event) => {
    const y = event.contentOffset.y;
    const now = Date.now();
    const dt = now - last.value.t;
    const moved = y - last.value.y;
    last.value = { y, t: now };
    scrollY.value = y;
    // Skip the first event and the instant jump when the reel loops round.
    if (dt <= 0 || dt > 120 || Math.abs(moved) > step) return;
    const speed = Math.max(-1, Math.min(1, moved / dt / 3));
    bend.value = withSequence(withTiming(speed, { duration: 60 }), withSpring(0, { damping: 9, stiffness: 140 }));
  });
  const total = panels.length || PLACEHOLDERS;
  // Slot 0 is the copy above the first still, so still i sits at (i + 1) steps.
  const wrap = (slot: number) => ((slot % total) + total) % total;
  useAnimatedReaction(
    () => Math.round(scrollY.value / step) - 1,
    (index, previous) => {
      if (index !== previous) scheduleOnRN(setCurrent, ((index % total) + total) % total);
    },
  );

  // Once scrolling settles on a copy, swap to the real still without animating.
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  function settled(y: number) {
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const slot = Math.round(y / step) - 1;
      if (slot === -1 || slot === total) {
        reel.current?.scrollTo({ y: (wrap(slot) + 1) * step, animated: false });
      }
    }, 180);
  }
  useAnimatedReaction(
    () => scrollY.value,
    (y) => scheduleOnRN(settled, y),
  );

  // While Shots is showing a shot, Share sits beside the tab bar.
  const here = panels.length ? panels[Math.min(current, panels.length - 1)] : undefined;
  const hereNumber = Math.min(current, panels.length - 1) + 1;
  useEffect(() => {
    if (!isFocused || !here) return;
    setTabAccessory({
      icon: 'share',
      label: `Share shot ${hereNumber}`,
      onPress: () => void shareShot(here, setStatus),
    });
    return () => setTabAccessory(null);
  }, [isFocused, here, hereNumber]);

  function show(index: number) {
    reel.current?.scrollTo({ y: (index + 1) * step, animated: true });
    setCurrent(index);
  }

  // A clip just recorded on the camera: open on its first card, where it starts playing.
  useFocusEffect(
    useCallback(() => {
      if (!revealPanel) return;
      const index = panels.findIndex((p) => p.id === revealPanel);
      setRevealPanel(null);
      if (index < 0) return;
      setDetail(null);
      reel.current?.scrollTo({ y: (index + 1) * step, animated: false });
      setCurrent(index);
    }, [revealPanel, panels, setRevealPanel, reel, step]),
  );

  // Adds a video's stills either as new panels or as another take of the existing panels,
  // matched in order (the first still becomes a take of panel 1, and so on).
  async function addVideo(uri: string, asTake: boolean) {
    setBusy(true);
    setStatus('Reading frames…');
    try {
      const frames = await extractFrames(uri);
      const first = asTake ? 0 : panels.length;
      setPanels((existing) => {
        if (!asTake) return [...existing, ...frames.map((f) => newPanel(f.source, f.time, uri))];
        const merged = existing.map((panel, i) =>
          frames[i]
            ? {
                ...panel,
                takes: [
                  ...panel.takes,
                  {
                    id: makeId(),
                    source: frames[i].source,
                    time: frames[i].time,
                    video: uri,
                  },
                ],
              }
            : panel,
        );
        return [...merged, ...frames.slice(existing.length).map((f) => newPanel(f.source, f.time, uri))];
      });
      setStatus('');
      requestAnimationFrame(() => show(first));
      return true;
    } catch {
      setStatus('That video could not be read. Try an MP4 or MOV.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  function addPhoto(uri: string, asTake: boolean) {
    if (asTake && panel) {
      const target = panel.id;
      setPanels((existing) =>
        existing.map((p) =>
          p.id === target
            ? {
                ...p,
                takes: [...p.takes, { id: makeId(), source: { uri }, time: null }],
              }
            : p,
        ),
      );
      return;
    }
    const first = panels.length;
    setPanels((existing) => [...existing, newPanel({ uri }, null)]);
    requestAnimationFrame(() => show(first));
  }

  // With nothing on the board yet there's nothing to be a take of, so skip the question.
  async function add(next: Pending, asTake: boolean) {
    setPending(null);
    const added = next.kind === 'photo' ? (addPhoto(next.uri, asTake), true) : await addVideo(next.uri, asTake);
    if (added && next.shotId) setShots((existing) => existing.filter((s) => s.id !== next.shotId));
  }

  function offer(next: Pending) {
    setStatus('');
    if (panels.length) setPending(next);
    else add(next, false);
  }

  async function upload() {
    setStatus('');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
    });
    if (!result.canceled) offer({ kind: 'video', uri: result.assets[0].uri });
  }

  function addShot(shot: Shot) {
    offer({ kind: shot.kind, uri: shot.uri, shotId: shot.id });
  }

  // The still that grows to fill the screen when a scene opens, and shrinks back on close.
  const grow = useSharedValue(0);
  const [growing, setGrowing] = useState<Panel | null>(null);
  // Where the opened shot's take sits: centred under the header, as the detail view lays it out
  // (header: top inset + 8 + 76; bottom: bottom inset + 24). The card grows from the reel straight
  // to there, so the detail view takes over from it without a jump.
  const takeHeight = Math.round(takeWidth * TAKE_RATIO);
  const detailTop = insets.top + Spacing.two + 76;
  const detailRoom = height - detailTop - (insets.bottom + Spacing.four);
  const takeTop = detailTop + (detailRoom - takeHeight) / 2;
  const growStyle = useAnimatedStyle(() => {
    const p = grow.value;
    return {
      left: (width - cardWidth) / 2 + ((width - takeWidth) / 2 - (width - cardWidth) / 2) * p,
      top: (height - cardHeight) / 2 + (takeTop - (height - cardHeight) / 2) * p,
      width: cardWidth + (takeWidth - cardWidth) * p,
      height: cardHeight + (takeHeight - cardHeight) * p,
    };
  });
  const backdropStyle = useAnimatedStyle(() => ({ opacity: grow.value }));
  // The shot as it is now (its main take may have changed while open).
  const growingNow = growing ? (panels.find((p) => p.id === growing.id) ?? growing) : null;

  function closePanel() {
    setDetail(null);
    grow.set(
      withTiming(0, { duration: GROW_MS, easing: GROW_EASE }, (done) => {
        if (done) scheduleOnRN(setGrowing, null);
      }),
    );
  }

  function openPanel(target: Panel, narrate = false) {
    setGrowing(target);
    grow.set(
      withTiming(1, { duration: GROW_MS, easing: GROW_EASE }, (done) => {
        if (done) scheduleOnRN(setDetail, target.id);
      }),
    );
    setTakeView(
      Math.max(
        0,
        target.takes.findIndex((t) => t.source === target.source),
      ),
    );
  }

  // The take in the middle of an opened shot is its main take: the one the reel shows and plays.
  function chooseMain(target: Panel, take: Take) {
    if (take.source === target.source) return;
    setPanels((existing) =>
      existing.map((p) => (p.id === target.id ? { ...p, source: take.source, time: take.time, video: take.video } : p)),
    );
  }

  function remove(target: Panel) {
    const index = panels.findIndex((p) => p.id === target.id);
    setPanels((existing) => existing.filter((p) => p.id !== target.id));
    setDetail(null);
    grow.set(0);
    setGrowing(null);
    show(Math.max(0, Math.min(index, panels.length - 2)));
  }

  const opened = open >= 0 ? panels[open] : null;

  return (
    <View style={styles.root}>
      {isFocused && <StatusBar style="light" />}
      <Animated.ScrollView
        ref={reel}
        onScroll={onScroll}
        scrollEventThrottle={16}
        snapToInterval={step}
        decelerationRate="fast"
        showsVerticalScrollIndicator={false}
        style={StyleSheet.absoluteFill}
        accessibilityLabel="Storyboard"
        // Start on the current still, not the copy above it, and stay on it if the reel's size
        // changes (rotation, new stills).
        onContentSizeChange={() => reel.current?.scrollTo({ y: (current + 1) * step, animated: false })}
        contentContainerStyle={{ paddingVertical: (height - step) / 2 }}
      >
        {reelSlots(panels.length || PLACEHOLDERS).map(({ index, real }) => {
          const p = panels[real];
          return (
            <Still
              key={index !== real ? `copy-${index}` : (p?.id ?? `empty-${real}`)}
              panel={p}
              index={index}
              number={real + 1}
              step={step}
              cardWidth={cardWidth}
              cardHeight={cardHeight}
              bend={bend}
              playing={isFocused && !growing && index === real && real === Math.min(current, lastIndex)}
              hidden={!!growing && growing.id === p?.id}
              onDelete={p ? () => remove(p) : undefined}
              onPress={() => {
                // Tapping any scene opens it; empty slots only upload from the middle.
                if (p) {
                  show(real);
                  openPanel(p);
                } else if (real === current && index === real) {
                  if (!busy) upload();
                } else {
                  show(real);
                }
              }}
            />
          );
        })}
      </Animated.ScrollView>

      {/* Drops down from under the Dynamic Island each time the tab opens, like Collection's. */}
      <DropIn active={isFocused} style={[styles.titleWrap, { top: insets.top - 8 }]} pointerEvents="none">
        <ThemedText accessibilityRole="header" style={styles.title}>
          Shots
        </ThemedText>
      </DropIn>

      {panels.length > 1 && (
        <ReelDots count={panels.length} current={Math.min(current, lastIndex)} style={{ top: height / 2 - 45 }} />
      )}

      <View pointerEvents="box-none" style={[styles.topBar, { top: insets.top + 56 }]}>
        {status ? (
          <ThemedText type="caption" style={styles.toast} accessibilityLiveRegion="polite">
            {status}
          </ThemedText>
        ) : null}
      </View>

      {shots.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.strip, { bottom: TabBarSpace + insets.bottom + Spacing.two }]}
          contentContainerStyle={styles.chips}
        >
          {shots.map((shot) => (
            <Pressable
              key={shot.id}
              onPress={() => addShot(shot)}
              disabled={busy}
              accessibilityRole="button"
              style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
            >
              <Icon name={shot.kind === 'photo' ? 'photo' : 'video'} size={14} color="#FFFFFF" />
              <ThemedText type="caption" style={styles.white}>
                {shot.kind === 'photo' ? 'Add photo' : `Add clip ${formatTime(shot.seconds ?? 0).slice(3)}`}
              </ThemedText>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {/* Opening a shot: one card grows from the reel into place over a darkening screen, then
          the shot's view takes over from it (and gives it back on close). */}
      <Modal visible={!!growing} animationType="none" transparent onRequestClose={closePanel}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.growBackdrop, backdropStyle]} />
        {growingNow && !opened ? (
          <Animated.View pointerEvents="none" style={[styles.grow, growStyle]}>
            <StillImage source={growingNow.source} />
          </Animated.View>
        ) : null}
        {opened && (
          <View
            style={[
              styles.detail,
              {
                paddingTop: insets.top + Spacing.two,
                paddingBottom: insets.bottom + Spacing.four,
              },
            ]}
          >
            <View style={[styles.page, styles.header]}>
              <Pressable
                onPress={closePanel}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel="Close"
                style={({ pressed }) => [styles.close, pressed && styles.pressed]}
              >
                <Icon name="close" size={18} color={FILM} />
              </Pressable>
              <View style={styles.headerCenter}>
                <ThemedText style={styles.shotTitle}>
                  SHOT {open + 1} / {panels.length}
                </ThemedText>
                {opened.takes.length > 1 && (
                  <View
                    style={styles.takeDots}
                    accessible
                    accessibilityLabel={`Take ${Math.min(takeView, opened.takes.length - 1) + 1} of ${opened.takes.length}`}
                  >
                    {opened.takes.map((take, i) => {
                      const away = Math.abs(i - takeView);
                      const size = away === 0 ? 8 : away === 1 ? 6 : 4;
                      return (
                        <View
                          key={take.id}
                          style={[
                            styles.takeDot,
                            { width: size, height: size },
                            i === takeView && styles.takeDotActive,
                          ]}
                        />
                      );
                    })}
                  </View>
                )}
              </View>
              <View style={styles.closeSpacer} />
            </View>

            {/* Only the shot: its takes side by side, swiped right to left; the one in view plays. */}
            <View style={styles.shotOnly}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                snapToInterval={takeWidth + TAKE_GAP}
                decelerationRate="fast"
                scrollEventThrottle={16}
                contentOffset={{ x: takeView * (takeWidth + TAKE_GAP), y: 0 }}
                onScroll={({ nativeEvent }) =>
                  setTakeView(
                    Math.max(
                      0,
                      Math.min(
                        opened.takes.length - 1,
                        Math.round(nativeEvent.contentOffset.x / (takeWidth + TAKE_GAP)),
                      ),
                    ),
                  )
                }
                // Whichever take comes to rest in the middle becomes the main take.
                onMomentumScrollEnd={({ nativeEvent }) => {
                  const i = Math.round(nativeEvent.contentOffset.x / (takeWidth + TAKE_GAP));
                  const take = opened.takes[Math.max(0, Math.min(opened.takes.length - 1, i))];
                  if (take) chooseMain(opened, take);
                }}
                ref={takesRef}
                style={[styles.takes, { width: pageWidth }]}
                contentContainerStyle={{
                  gap: TAKE_GAP,
                  paddingHorizontal: (pageWidth - takeWidth) / 2,
                }}
              >
                {opened.takes.map((take, i) => {
                  const isMain = take.source === opened.source;
                  return (
                    <Pressable
                      key={take.id}
                      onPress={() => {
                        takesRef.current?.scrollTo({ x: i * (takeWidth + TAKE_GAP), animated: true });
                        chooseMain(opened, take);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Take ${i + 1} of ${opened.takes.length}${isMain ? ', main take' : ''}`}
                      style={[
                        styles.takeCard,
                        {
                          width: takeWidth,
                          height: Math.round(takeWidth * TAKE_RATIO),
                        },
                      ]}
                    >
                      <StillImage source={take.source} />
                      {/* The take in view plays its clip, with sound. */}
                      {take.video && i === Math.min(takeView, opened.takes.length - 1) ? (
                        <GlanceVideo uri={take.video} time={take.time} muted={false} />
                      ) : null}
                      {opened.takes.length > 1 ? <ThemedText style={styles.takeLabel}>Take {i + 1}</ThemedText> : null}
                      {/* As on the storyboard/scene board: the take in the middle is the main take. */}
                      {i === Math.min(takeView, opened.takes.length - 1) ? (
                        <View style={styles.mainPill} accessibilityLabel="Main take">
                          <Icon name="check" size={14} color="#FFFFFF" />
                          <ThemedText style={styles.mainPillText}>Main take</ThemedText>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        )}
      </Modal>

      <Modal visible={!!pending} transparent animationType="slide" onRequestClose={() => setPending(null)}>
        <Pressable
          style={styles.flex}
          onPress={() => setPending(null)}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        />
        {pending && (
          <View style={[styles.choice, { paddingBottom: insets.bottom + Spacing.three }]}>
            <ThemedText type="label" accessibilityRole="header" style={styles.white}>
              {pending.kind === 'video' ? 'Add this video' : 'Add this photo'}
            </ThemedText>
            <Pressable
              onPress={() => add(pending, true)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.choiceRow, pressed && styles.pressed]}
            >
              <ThemedText style={styles.white}>As a new take</ThemedText>
              <ThemedText type="caption" style={styles.muted}>
                {pending.kind === 'video'
                  ? 'Each still joins the panel in the same place, so you can compare takes.'
                  : `Joins panel ${current + 1} as another take.`}
              </ThemedText>
            </Pressable>
            <Pressable
              onPress={() => add(pending, false)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.choiceRow, pressed && styles.pressed]}
            >
              <ThemedText style={styles.white}>As new panels</ThemedText>
              <ThemedText type="caption" style={styles.muted}>
                Adds to the end of the storyboard.
              </ThemedText>
            </Pressable>
          </View>
        )}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: REEL_BG,
  },
  page: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Gutter,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    minHeight: 76,
  },
  headerCenter: {
    alignItems: 'center',
    gap: 20,
    paddingTop: 13,
  },
  shotTitle: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: 500,
    letterSpacing: 1.04,
    color: GREY[50],
  },
  close: {
    width: 48,
    height: 48,
    marginTop: 26,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  closeSpacer: {
    width: 48,
  },
  white: {
    color: GREY[50],
  },
  muted: {
    color: MUTED,
  },
  flex: {
    flex: 1,
  },
  slateRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  slate: {
    marginTop: Spacing.four,
    gap: 4,
  },
  cue: {
    fontFamily: MONO,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: 600,
    color: CUE,
    letterSpacing: 0.6,
  },
  mono: {
    fontFamily: MONO,
    fontSize: 12,
    lineHeight: 16,
    color: MUTED,
    fontVariant: ['tabular-nums'],
  },
  grow: {
    position: 'absolute',
    overflow: 'hidden',
    borderRadius: 30,
    backgroundColor: SURFACE,
  },
  hiddenCard: {
    opacity: 0,
  },
  growBackdrop: {
    backgroundColor: FILM,
  },
  topBar: {
    position: 'absolute',
    left: 14,
    right: Gutter,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  titleWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  title: {
    textAlign: 'center',
    fontFamily: DisplayFont,
    fontSize: 18,
    lineHeight: 44,
    color: '#FFFFFF',
  },
  dots: {
    position: 'absolute',
    right: Gutter,
    width: 16,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  dot: {
    borderRadius: 4,
    backgroundColor: GREY[50],
  },
  stackBack: {
    position: 'absolute',
    backgroundColor: '#2C103A',
  },
  stackMiddle: {
    position: 'absolute',
    backgroundColor: '#461E58',
  },
  takesLabel: {
    position: 'absolute',
    left: 25,
    bottom: 23,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 9,
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    fontFamily: DisplayFont,
    fontSize: 11,
    lineHeight: 14,
    color: GREY[50],
  },
  toast: {
    flexShrink: 1,
    paddingHorizontal: Spacing.three - 4,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    color: GREY[50],
  },
  slot: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  // Behind the card's right edge, uncovered as the card slides left.
  deleteWrap: {
    position: 'absolute',
    right: 10,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  deleteButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FF3B30',
  },
  still: {
    borderRadius: 30,
    overflow: 'hidden',
    backgroundColor: SURFACE,
  },
  // The shot's number, at the card's top right: white on a black circle.
  takesBadge: {
    position: 'absolute',
    top: 20,
    right: 18,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000',
  },
  takesBadgeText: {
    fontSize: 17,
    lineHeight: 21,
    fontWeight: 700,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  takes: {
    flexGrow: 0,
    alignSelf: 'center',
  },
  takeCard: {
    borderRadius: 30,
    overflow: 'hidden',
    backgroundColor: SURFACE,
  },
  mainPill: {
    position: 'absolute',
    top: 23,
    right: 22,
    height: 35,
    paddingHorizontal: 10,
    borderRadius: 17.5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#1A1A1A',
  },
  mainPillText: {
    fontFamily: DisplayFont,
    fontSize: 15,
    lineHeight: 19,
    color: '#FFFFFF',
  },
  takeLabel: {
    position: 'absolute',
    left: Spacing.three - 4,
    bottom: Spacing.three - 4,
    paddingHorizontal: 6,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    fontFamily: MONO,
    fontSize: 10,
    lineHeight: 16,
    color: GREY[50],
  },
  takeMain: {
    position: 'absolute',
    right: Spacing.three - 4,
    top: Spacing.three - 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: CUE,
  },
  takeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    marginTop: Spacing.three - 4,
    minHeight: 32,
  },
  takeDots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 16,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  takeDot: {
    borderRadius: 4,
    backgroundColor: GREY[50],
    opacity: 0.4,
  },
  takeDotActive: {
    opacity: 1,
  },
  mainTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cueText: {
    color: CUE,
    fontWeight: 600,
  },
  useMain: {
    minHeight: 32,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: 16,
    justifyContent: 'center',
    backgroundColor: GREY[50],
  },
  choice: {
    gap: Spacing.two,
    paddingTop: Spacing.three,
    paddingHorizontal: Gutter,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: SURFACE,
  },
  choiceRow: {
    gap: 2,
    padding: Spacing.three - 4,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  slotEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    borderRadius: 30,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  badge: {
    position: 'absolute',
    left: Spacing.three - 4,
    bottom: Spacing.three - 4,
    paddingHorizontal: 6,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    fontFamily: MONO,
    fontSize: 11,
    lineHeight: 18,
    color: GREY[50],
  },
  strip: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexGrow: 0,
  },
  chips: {
    gap: Spacing.two,
    paddingHorizontal: Gutter,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: 18,
    backgroundColor: SURFACE,
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  roundSpacer: {
    width: 44,
  },
  shotOnly: {
    flex: 1,
    justifyContent: 'center',
  },
  detail: {
    flex: 1,
    backgroundColor: FILM,
  },
  letterbox: {
    marginTop: Spacing.two,
  },
  detailScroll: {
    gap: Spacing.three,
    paddingBottom: Spacing.four,
  },
  frame: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    backgroundColor: SURFACE,
  },
  detailBody: {
    gap: Spacing.three,
  },
  narration: {
    minHeight: 56,
    maxHeight: 140,
    padding: Spacing.three - 4,
    borderRadius: 12,
    backgroundColor: SURFACE,
    fontFamily: FontFamily,
    fontSize: 17,
    lineHeight: 22,
    color: GREY[50],
    textAlignVertical: 'top',
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.three - 4,
  },
  disabled: {
    opacity: 0.35,
  },
  pressed: {
    opacity: 0.6,
  },
});
