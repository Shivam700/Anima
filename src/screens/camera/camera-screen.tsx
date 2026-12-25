import { Asset } from 'expo-asset';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Image } from 'expo-image';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { readyMaker } from '@/features/props/make-spoken';
import { isModel } from '@/features/props/prop-size';
import { useFxScene } from '@/shared/camera/fx-scene';
import { makeId } from '@/shared/ids';
import { PLACE_WORDS, placeLabel } from '@/shared/places';
import { useStudio } from '@/shared/storage/studio';
import { DropIn } from '@/ui/drop-in';
import { Icon } from '@/ui/icon';
import { Colors, DisplayFont, Spacing, TabBarSpace } from '@/ui/theme';
import { ThemedText } from '@/ui/themed-text';
import { warmUp } from '@/voice/apple-model';
import { INSTRUCTIONS } from '@/voice/understand';
import type { Scene } from '@/scene/scene';
import { findCommands } from '@/voice/voice-commands';
import { ClearOfFace, Captions, type CaptionsRef } from './captions';
import { Controls, ShinyGlass } from './controls';
import { DrawerRow } from './drawer-row';
import { markTold, wasTold } from './first-time';
import { MakingBar } from './making-bar';
import { PromptText } from './prompt-text';
import { useCameraLog } from './use-camera-log';
import { useListener } from './use-listener';
import { MAX_SECONDS, useRecording } from './use-recording';
import { useScene } from './use-scene';

// How long the "Say “Anima!”" cue stays up after recording starts (a command hides it sooner), and
// how long each of its examples does.
const CUE_SECONDS = 9;
const EXAMPLE_SECONDS = 3;
// Things to say, shown one after the other. Only those the app understands, and can do now, are shown.
const EXAMPLES: string[] = [
  'Put my painting behind me',
  'Give me a fireball',
  'Give me a fox avatar',
  'Turn me into a dragon',
  'Put fire on my head',
  'Give me a mug',
  'Put a crown on my head',
  'Put a parrot on my shoulder',
];
function examplesFor(scene: Scene) {
  const doable = EXAMPLES.filter((words) => {
    const { commands } = findCommands(words, 0, true, [], true, false, []);
    return commands.length > 0 && commands.every((command) => scene.offers(command, words));
  });
  return doable.length ? doable : ['Action'];
}

const ON_DARK = '#FFFFFF';
// To stand upright for the person, by which side of the screen is up.
const TURNED = ['0deg', '-90deg', '180deg', '90deg'];
const GLASS = isLiquidGlassAvailable();

// "Put fire on my face": the painting's fire face, worn on ARKit's live face mesh, which moves with every
// expression; eye holes let the person's own eyes, blinks and glances show.
const FIRE_FACE = require('@/assets/images/fire/fire-face.png');

// The native effects read pictures from files: copy the bundled one out once.
async function fireFaceFile() {
  const [face] = await Asset.loadAsync([FIRE_FACE]);
  if (!face.localUri) throw new Error('The fire face could not be loaded.');
  return face.localUri;
}

// Where the open drawer's top sits on the 852-point board, as a share of the screen.
const DRAWER_TOP = 582 / 852;
// Height of the strip (grabber) still showing above the tab bar when the drawer is pulled down.
const PEEK = 30;
// First visit: how far below its closed spot the drawer starts before bouncing up.
const ENTRANCE_DROP = 220;
// The buttons' row sits this far above the drawer's top; the shutter is the row's tallest button.
const CONTROLS_ABOVE = 105;
const SHUTTER = 77;

type Pin = { id: string; uri: string; x: number; y: number };
const PIN_SIZE = 84;
// How long an answer stays up: long enough to read it twice.
const answerMs = (text: string) => 3500 + text.length * 50;
// Things often asked for, for speech recognition to expect.
const OFTEN_MADE = [
  'Anima give me a coffee mug',
  'a coffee mug',
  'a crown',
  'a cowboy hat',
  'sunglasses',
  'a sword',
  'a parrot',
  'a teddy bear',
  'an umbrella',
];

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const isFocused = useIsFocused();
  const { props, artworks, wearNext, setWearNext } = useStudio();

  const [onboarded, setOnboarded] = useState(() => wasTold('examples'));
  const [pinning, setPinning] = useState(false);
  const [pins, setPins] = useState<Pin[]>([]);
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(''), answerMs(status));
    return () => clearTimeout(timer);
  }, [status]);
  // The microphone can't be used right now (a call, another app). It is tried again by itself, and
  // on a tap: `voicePaused` turns listening off for a moment.
  const [voiceDown, setVoiceDown] = useState(false);
  const [voicePaused, setVoicePaused] = useState(false);
  useEffect(() => {
    if (!voicePaused) return;
    const timer = setTimeout(() => setVoicePaused(false), 150);
    return () => clearTimeout(timer);
  }, [voicePaused]);
  const heard = useRef<CaptionsRef>(null);
  // "Hey Anima" heard: the ring round the record button glows while the command is said, and a
  // moment after it is understood.
  const [glow] = useState(() => new Animated.Value(0));
  const glowOff = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The cue shown each time recording starts ("Say “Anima! Give me a fireball”"), until a
  // command is heard or a few seconds pass. On screen only: the video is made from the camera's
  // own frames, so it never shows in the clip on Shots.
  const [cue] = useState(() => new Animated.Value(0));
  const cueOff = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showCue(on: boolean) {
    if (cueOff.current) clearTimeout(cueOff.current);
    Animated.timing(cue, { toValue: on ? 1 : 0, duration: on ? 220 : 300, useNativeDriver: true }).start();
    if (on) cueOff.current = setTimeout(() => showCue(false), CUE_SECONDS * 1000);
  }

  function glowFor(ms: number) {
    Animated.timing(glow, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    if (glowOff.current) clearTimeout(glowOff.current);
    glowOff.current = setTimeout(
      () => Animated.timing(glow, { toValue: 0, duration: 600, useNativeDriver: true }).start(),
      ms,
    );
  }
  useEffect(
    () => () => {
      if (glowOff.current) clearTimeout(glowOff.current);
    },
    [],
  );

  const [fireFace, setFireFace] = useState('');
  useEffect(() => {
    let cancelled = false;
    fireFaceFile()
      .then((file) => !cancelled && setFireFace(file))
      .catch(() => !cancelled && setStatus('The fire face could not be loaded.'));
    return () => {
      cancelled = true;
    };
  }, []);

  // What is on the person, and what the words do to it.
  const { scene, on, names: propNames, characters, bind } = useScene(isFocused, fireFace, setStatus, endPrompt);
  const { names: thingNames, paintings: paintingNames, drawn } = on;
  const { camera, held: heldProp, worn, making, designing } = on;

  // Words for speech recognition to expect, the props' names first.
  const voiceHints = useMemo(
    () => [
      ...OFTEN_MADE,
      'give me a fox avatar',
      'turn me into a dragon',
      'give me my painting as a face mask',
      'next avatar',
      'put my painting behind me',
      'change the background',
      'full body avatar',
      'just the head',
      ...paintingNames.filter(Boolean).slice(-20),
      ...propNames
        .filter(Boolean)
        .slice(-40)
        .map((name) => `my ${name}`),
      ...PLACE_WORDS,
    ],
    [propNames, paintingNames],
  );

  // Remember that the first-time prompt is done.
  function endPrompt() {
    if (!onboarded) {
      setOnboarded(true);
      void markTold('examples');
    }
  }

  const listener = useListener({
    known: () => ({ names: thingNames, paintings: paintingNames, on: scene.onNow() }),
    obey: scene.obey,
    say: setStatus,
    heard: (words, understood) => heard.current?.heard(words, understood),
    glow: glowFor,
    gotIt: () => showCue(false),
  });

  const {
    scene: picture,
    supported,
    stats,
    turn,
    throwFireball,
    startRecording,
    stopRecording,
  } = useFxScene(
    drawn.effects,
    undefined,
    {
      // Voice commands, the same as Live FX's, the whole time the camera is open (recording too):
      // "Hey Anima, put on the mask that Shiv made", "place the red mug on my face", "remove the
      // mask", "flip the camera", "action", "cut".
      listening: isFocused && !voicePaused,
      onState: (state) => {
        if (__DEV__) console.log(`[voice] ${state}`);
        if (state.startsWith('listening')) setVoiceDown(false);
        else if (state === 'unavailable' || state.startsWith('error')) setVoiceDown(true);
        if (state === 'denied') setStatus('Allow the microphone, or tap the words to start.');
      },
      onText: listener.hear,
    },
    drawn.art || undefined,
    drawn.prop,
    camera,
    drawn.fireColors,
    drawn.pins,
    drawn.handSize,
    voiceHints,
    drawn.look,
    drawn.backdrop,
  );

  useEffect(() => {
    if (!isFocused) return;
    warmUp(INSTRUCTIONS);
    readyMaker();
  }, [isFocused]);
  useCameraLog(stats, on);
  // The painting is drawn, or failed: a moment after it was asked for.
  useEffect(() => {
    if (stats?.backdrop) scene.backdropState(stats.backdrop);
  }, [stats, scene]);
  const fxBall = stats?.fireball ?? '';
  // Lit: the hand is up, so the hint to raise it has done its job.
  useEffect(() => {
    if (!/^(ignite|hold)/.test(fxBall)) return;
    const timer = setTimeout(() => setStatus((s) => (s.endsWith('raise your hand.') ? '' : s)), 0);
    return () => clearTimeout(timer);
  }, [fxBall]);
  // Which one to bring into the picture, when nothing else is being said.
  const unseen = stats?.pins?.match(/(\w+):unseen/)?.[1];
  const hint = stats?.backdrop?.startsWith('failed')
    ? 'Your painting couldn’t be put behind you.'
    : unseen && worn.some((w) => w.place === unseen)
      ? `Move back a little: I can’t see your ${placeLabel(unseen)}.`
      : '';

  const { recording, elapsed, shoot, stop } = useRecording(
    { supported, startRecording, stopRecording },
    setStatus,
    showCue,
  );

  // The drawer: open shows the grid; pulled down, it recesses until only its grabber shows.
  const drawerTop = window.height * DRAWER_TOP;
  const drawerHeight = window.height - drawerTop;
  // Pulled down, the drawer drops 30% further than just its grabber peeking, for more of the
  // view; the pin, shutter and flip buttons riding on it stop just above the tab bar.
  const tabBarTop = window.height - (TabBarSpace + insets.bottom);
  const recessed = Math.max(
    0,
    Math.min(
      (drawerHeight - (TabBarSpace + insets.bottom) - PEEK) * 1.3,
      tabBarTop - 8 - (drawerTop - CONTROLS_ABOVE + SHUTTER),
    ),
  );
  // The first time, the drawer starts out of sight below and, once the tab shows, bounces up to
  // rest closed, the buttons riding up with it; the view stays clear for the first prompt.
  const [drawerY] = useState(() => new Animated.Value(onboarded ? 0 : recessed + ENTRANCE_DROP));
  const [drawerOpen, setDrawerOpen] = useState(onboarded);
  const [entered, setEntered] = useState(onboarded);
  useFocusEffect(
    useCallback(() => {
      if (entered) return;
      setEntered(true);
      Animated.spring(drawerY, {
        toValue: recessed,
        useNativeDriver: true,
        delay: 300,
        damping: 11,
        stiffness: 170,
        mass: 0.9,
      }).start();
    }, [entered, drawerY, recessed]),
  );
  const drawerBase = drawerOpen ? 0 : recessed;

  // The shutter (or "Hey Anima, action"): starting a take collapses the drawer, taking the shutter
  // and the buttons beside it down with it, so more of the view is clear.
  function record() {
    if (!recording && drawerOpen) {
      setDrawerOpen(false);
      Animated.spring(drawerY, {
        toValue: recessed,
        useNativeDriver: true,
        damping: 13,
        stiffness: 200,
        mass: 0.9,
      }).start();
    }
    void shoot();
  }

  useEffect(() => bind({ throwFire: throwFireball, record, stop: () => void stop(), isRecording: () => recording }));

  function settleDrawer(open: boolean) {
    setDrawerOpen(open);
    Animated.spring(drawerY, {
      toValue: open ? 0 : recessed,
      // Under-damped: it overshoots a little and settles back, a slight bounce either way.
      useNativeDriver: true,
      damping: 13,
      stiffness: 200,
      mass: 0.9,
      velocity: 0,
    }).start();
  }

  const pan = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => {
      drawerY.setValue(Math.min(recessed, Math.max(0, drawerBase + g.dy)));
    },
    onPanResponderRelease: (_, g) => {
      const at = drawerBase + g.dy;
      // A flick decides; otherwise whichever end is nearer.
      settleDrawer(g.vy > 0.4 ? false : g.vy < -0.4 ? true : at < recessed / 2);
    },
    onPanResponderTerminate: () => settleDrawer(drawerOpen),
  });

  function pinAt(x: number, y: number) {
    if (!pinning) return;
    const pinned = heldProp && !isModel(heldProp) ? heldProp : props[0];
    if (!pinned) {
      setStatus('Add a prop in Artwork first, then pin it here.');
      return;
    }
    setPins((current) => [...current, { id: makeId(), uri: pinned, x, y }]);
  }

  // A painting tapped on the Collection tab: worn as the camera opens.
  useEffect(() => {
    if (!isFocused || !wearNext) return;
    const at = artworks.findIndex((a) => a.uri === wearNext);
    const timer = setTimeout(() => {
      setWearNext(null);
      if (at >= 0) scene.wearAvatar(at + 1);
    }, 0);
    return () => clearTimeout(timer);
  }, [isFocused, wearNext, artworks, setWearNext, scene]);

  const showPrompt = !onboarded && isFocused;
  // The next example, while they show. The next recording goes on from there.
  const [examples] = useState(() => examplesFor(scene));
  const [example, setExample] = useState(0);
  const showingExamples = recording || showPrompt;
  useEffect(() => {
    if (!showingExamples) return;
    const timer = setInterval(() => setExample((n) => (n + 1) % examples.length), EXAMPLE_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [showingExamples, examples]);
  const controlsTop = drawerTop - CONTROLS_ABOVE;

  return (
    <View style={styles.root}>
      {isFocused && <StatusBar style="light" />}

      {(isFocused || recording) && picture}

      <Pressable
        onPress={({ nativeEvent }) => pinAt(nativeEvent.locationX, nativeEvent.locationY)}
        disabled={!pinning}
        accessibilityElementsHidden={!pinning}
        accessibilityLabel="Pin the prop here"
        style={StyleSheet.absoluteFill}
      />
      {pins.map((pin, i) => (
        <View key={pin.id} style={[styles.pin, { left: pin.x - PIN_SIZE / 2, top: pin.y - PIN_SIZE / 2 }]}>
          <Image
            source={{ uri: pin.uri }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            accessibilityLabel={`Pinned prop ${i + 1}`}
          />
          <Pressable
            onPress={() => setPins((current) => current.filter((p) => p.id !== pin.id))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Remove pinned prop ${i + 1}`}
            style={styles.pinRemove}
          >
            <Icon name="close" size={10} color={ON_DARK} />
          </Pressable>
        </View>
      ))}

      {/* The time left, in white on a red pill (recording or not). It
          drops down from under the Dynamic Island each time the tab opens, like the Collection and
          Shots titles. */}
      <DropIn
        active={isFocused}
        style={[styles.timer, { top: insets.top - 6 }]}
        accessible
        accessibilityLabel={`${Math.ceil(MAX_SECONDS - elapsed)} seconds left`}
      >
        <ThemedText style={styles.timerText}>
          {`00:${String(Math.max(0, Math.ceil(MAX_SECONDS - elapsed))).padStart(2, '0')}`}
        </ThemedText>
      </DropIn>

      {/* Recording: what to say, as on the Camera/Drawer board (the same pink-to-white "Say:
          “Anima! Give me a fireball”" as the first-time prompt, in its place). Not recorded. */}
      <Animated.View
        pointerEvents="none"
        accessible
        accessibilityElementsHidden={!recording}
        accessibilityLabel={`Say: Anima! ${examples[example]}.`}
        style={[
          styles.prompt,
          { top: window.height * (252 / 852), opacity: cue, transform: [{ rotate: TURNED[turn] }] },
        ]}
      >
        <PromptText words={examples[example]} />
      </Animated.View>

      {voiceDown && (
        <Pressable
          onPress={() => setVoicePaused(true)}
          accessibilityRole="button"
          accessibilityLabel="Voice isn't available right now. Tap to try again."
          hitSlop={8}
          style={({ pressed }) => [styles.voiceDown, { top: insets.top + 48 }, pressed && styles.pressed]}
        >
          <ThemedText type="caption" style={styles.status} accessibilityLiveRegion="polite">
            Voice isn’t available right now. Tap to try again.
          </ThemedText>
        </Pressable>
      )}

      {/* First time: what to say. */}
      {showPrompt && (
        <Pressable
          onPress={() => {
            endPrompt();
            for (const command of findCommands(examples[example], 0, true, thingNames, true, false, paintingNames)
              .commands)
              void scene.obey(command, examples[example]);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Say: Anima! ${examples[example]}. Or tap to do it.`}
          style={[styles.prompt, { top: window.height * (252 / 852), transform: [{ rotate: TURNED[turn] }] }]}
        >
          {/* Pink-to-white words, as on the board: the gradient shows through the text. */}
          <PromptText words={examples[example]} />
        </Pressable>
      )}

      {/* The way into the world AR camera (src/screens/world): objects placed in the world, not worn.
          Drops in beside the timer; away while recording, since leaving the tab ends the take. */}
      {Platform.OS === 'ios' && !recording && (
        <DropIn active={isFocused} style={[styles.world, { top: insets.top - 8 }]}>
          <Pressable
            onPress={() => router.push('/ar')}
            accessibilityRole="button"
            accessibilityLabel="AR camera"
            accessibilityHint="Opens the AR camera, where you can place objects in the world"
            hitSlop={8}
            style={({ pressed }) => [styles.worldButton, pressed && styles.pressed]}
          >
            <ShinyGlass />
            <Icon name="cube" size={20} color={ON_DARK} />
          </Pressable>
        </DropIn>
      )}

      {/* What is being made, the words being heard and what came of them. Not in the video. */}
      <ClearOfFace turn={turn} top={insets.top + (voiceDown ? 100 : 48)} bottom={controlsTop + drawerBase - 14}>
        {designing !== '' && <MakingBar name={`${designing} avatar`} step="designing" />}
        {making.map((m) => (
          <MakingBar key={m.name} name={m.name} step={m.step} />
        ))}
        <Captions ref={heard} answer={status || hint} />
      </ClearOfFace>

      {/* The pin, shutter and flip buttons ride on top of the drawer: they go down with it. */}
      <Animated.View
        {...pan.panHandlers}
        style={[styles.controls, { top: controlsTop, transform: [{ translateY: drawerY }] }]}
        pointerEvents="box-none"
      >
        <Controls
          pinning={pinning}
          onPin={
            on.props
              ? () => {
                  setPinning(!pinning);
                  setStatus(pinning ? '' : 'Tap the view to pin your prop there.');
                }
              : undefined
          }
          recording={recording}
          onShutter={record}
          onFlip={() => scene.turnTo(camera === 'front' ? 'back' : 'front')}
          glow={glow}
        />
      </Animated.View>

      <Animated.View
        {...pan.panHandlers}
        style={[styles.drawer, { top: drawerTop, transform: [{ translateY: drawerY }] }]}
        accessibilityLabel="Props drawer"
      >
        {GLASS ? (
          <GlassView style={StyleSheet.absoluteFill} glassEffectStyle="regular" colorScheme="dark" />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.drawerFill]} />
        )}
        <Pressable
          onPress={() => settleDrawer(!drawerOpen)}
          accessibilityRole="button"
          accessibilityLabel={drawerOpen ? 'Pull the drawer down' : 'Pull the drawer up'}
          style={styles.grabberArea}
        >
          <View style={styles.grabber} />
        </Pressable>
        {/* Pulled down, its tiles would show through the tab bar. */}
        <Animated.View
          pointerEvents={drawerOpen ? 'auto' : 'none'}
          style={{
            opacity: drawerY.interpolate({ inputRange: [0, recessed], outputRange: [1, 0], extrapolate: 'clamp' }),
          }}
        >
          <DrawerRow scene={scene} on={on} characters={characters} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  // The time left: a pill, as large as the Collection title (Circular Std, 24) and level with it,
  // centred on the same line (title top − 8, 44 tall).
  timer: {
    position: 'absolute',
    alignSelf: 'center',
    width: 120,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.record,
  },
  // Level with the timer's middle, at the left edge.
  world: {
    position: 'absolute',
    left: Spacing.four,
  },
  worldButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerText: {
    fontFamily: DisplayFont,
    fontSize: 18,
    lineHeight: 30,
    color: '#FFFFFF',
    // Its last digit was cut off without room to spare.
    minWidth: 80,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  prompt: {
    position: 'absolute',
    alignSelf: 'center',
    width: 200,
    alignItems: 'center',
  },
  voiceDown: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  status: {
    textAlign: 'center',
    color: ON_DARK,
  },
  controls: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 49,
  },
  drawer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -189,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    overflow: 'hidden',
  },
  drawerFill: {
    backgroundColor: 'rgba(40, 40, 40, 0.92)',
  },
  grabberArea: {
    height: 27,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 9,
  },
  // The same grabber as the Collection sheet's.
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  pin: {
    position: 'absolute',
    width: PIN_SIZE,
    height: PIN_SIZE,
  },
  pinRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  },
  pressed: {
    opacity: 0.6,
  },
});
