import { Asset } from 'expo-asset';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { nameProp } from '@/components/describe-sheet';
import { DropIn } from '@/components/drop-in';
import { Icon } from '@/components/icon';
import { ClearGlass } from '@/components/route-tab-bar';
import { ThemedText } from '@/components/themed-text';
import { Colors, DisplayFont, Spacing, TabBarSpace } from '@/constants/theme';
import { fireColors } from '@/fx/fire-colors';
import { useFxScene } from '@/fx/fx-scene';
import { listSavedArt, namesOf, saveArt } from '@/fx/saved-art';
import { carryUsed, findCommands, hasWake, type VoiceCommand } from '@/fx/voice-commands';
import { makeId, newPanel, useStudio } from '@/state/studio';
import { extractFrames } from '@/video/frames';
import type { BodyTracker, FxEffect } from '../../../modules/ar-camera';

// Clips are capped at 15 seconds; the timer counts down to show what's left.
const MAX_SECONDS = 15;
// How long the "Say “Anima!”" cue stays up after recording starts (a command hides it sooner).
const CUE_SECONDS = 5;

const ON_DARK = '#FFFFFF';
const SLOT_FILL = '#121212';
const MUTED = '#8E8E93';
const GLASS = isLiquidGlassAvailable();

const SHUTTER_ORB = require('@/assets/images/orb/shutter-orb.png');


// The fire character. On the camera it is worn with Shiv's AR effects:
// - 'avatar': the rigged 3D character (modules/ar-camera/ios/assets/fire-figure.usdz) whose bones
//   follow the person's (ARKit body tracking on the back camera, Vision body pose on the front),
//   stretched to their own height and limb lengths.
// - 'art': its face wrapped onto ARKit's live face mesh, which moves with every expression (a smile
//   is the character smiling); eye holes let the person's own eyes, blinks and glances show.
const FIRE_FIGURE = require('@/assets/images/fire/fire-figure.png');
const FIRE_FACE = require('@/assets/images/fire/fire-face.png');
const FIRE_FABRIC = require('@/assets/images/fire/fire-fabric.png');
const FIGURE_RATIO = 1356 / 1003;

// The native effects read pictures from files: copy the bundled ones out once.
async function fireFiles() {
  const [face, fabric] = await Asset.loadAsync([FIRE_FACE, FIRE_FABRIC]);
  if (!face.localUri || !fabric.localUri) throw new Error('The fire character could not be loaded.');
  return { face: face.localUri, fabric: fabric.localUri };
}

// The drawer's slots, from the Figma board: 112 x 141, 6 apart, in a row you swipe through.
const SLOT_W = 112;
const SLOT_H = 141;
// The same 5-point gap as the Collection grid, between slots and at the screen edges.
const SLOT_GAP = 5;
const SLOTS = 6;
// Where the open drawer's top sits on the 852-point board, as a share of the screen.
const DRAWER_TOP = 582 / 852;
// Height of the strip (grabber) still showing above the tab bar when the drawer is pulled down.
const PEEK = 30;
// First visit: how far below its closed spot the drawer starts before bouncing up.
const ENTRANCE_DROP = 220;
// The buttons' row sits this far above the drawer's top; the shutter is the row's tallest button.
const CONTROLS_ABOVE = 105;
const SHUTTER = 77;

// First-time camera: "Say 'Anima! Put the mask on my face'". Remembered on the device once done.
const onboardingFile = () => new File(new Directory(Paths.document, 'camera'), 'fire-figure-onboarded.json');

function readOnboarded() {
  try {
    return Platform.OS !== 'web' && onboardingFile().exists;
  } catch {
    return false;
  }
}

async function markOnboarded() {
  try {
    const dir = new Directory(Paths.document, 'camera');
    if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
    const file = onboardingFile();
    if (!file.exists) file.create();
    await file.write(JSON.stringify({ at: Date.now() }));
  } catch {
    // Not remembered: the prompt shows again next time, which is harmless.
  }
}

type Pin = { id: string; uri: string; x: number; y: number };
const PIN_SIZE = 84;

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const isFocused = useIsFocused();
  const { setShots, setPanels, setRevealPanel, props, artworks } = useStudio();

  const [onboarded, setOnboarded] = useState(readOnboarded);
  const [fireOn, setFireOn] = useState(onboarded);
  // What the fire character wears on its face, by voice: its own fire face (the painting's),
  // Shiv's fire mask (Live FX's "mask"), one of the props, or nothing (the person's own face shows
  // inside its flame crown).
  const [face, setFace] = useState<'fire' | 'shiv' | 'prop' | 'bare'>('fire');
  // The prop worn on the face: its saved copy (what the camera reads), the picture it came from.
  const [faceProp, setFaceProp] = useState<{ uri: string; source: string } | null>(null);
  // The painted body, by voice ("paint me"): brushstrokes from this painting cover the person's clothes
  // instead of the fire character, and their own face, hair and hands show. null = off.
  const [strokesArt, setStrokesArt] = useState<string | null>(null);
  const [camera, setCamera] = useState<'front' | 'back'>('front');
  // Who follows the body on the front camera, by voice ("switch the tracker"), to compare the two.
  const [bodyTracker, setBodyTracker] = useState<BodyTracker>('mediapipe');
  const [heldProp, setHeldProp] = useState<string | null>(null);
  const [heldUri, setHeldUri] = useState('');
  // The fireball in the hand, asked for by voice, and its colours. One thing in the hand at a time.
  const [fireball, setFireball] = useState(false);
  const [ballColors, setBallColors] = useState('');
  const [pinning, setPinning] = useState(false);
  const [pins, setPins] = useState<Pin[]>([]);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState('');
  const transcript = useRef({ segment: -1, used: 0, text: '' });
  const lastCommand = useRef({ key: '', at: 0 });
  // Words that end in "fire", held back briefly in case "ball" follows.
  const waiting = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  // "Hey Anima" heard: the ring round the record button glows while the command is said, and a
  // moment after it is understood.
  const [glow] = useState(() => new Animated.Value(0));
  const glowOff = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The cue shown each time recording starts ("Say “Anima!” Place the mask on my face"), until a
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

  const [fire, setFire] = useState<{ face: string; fabric: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fireFiles()
      .then((files) => !cancelled && setFire(files))
      .catch(() => !cancelled && setStatus('The fire character could not be loaded.'));
    return () => {
      cancelled = true;
    };
  }, []);

  // The props' names ("red mug"), for voice: "Hey Anima, place the red mug in my hand".
  // Props added before they were named get a name once (asked of the image service, then kept).
  const [propNames, setPropNames] = useState<string[]>([]);
  // One request per prop at a time; a failed one is asked again next time.
  const naming = useRef(new Map<string, Promise<string>>());
  function nameOnce(uri: string) {
    let pending = naming.current.get(uri);
    if (!pending) {
      pending = nameProp(uri)
        .catch(() => '')
        .then((name) => {
          if (!name) naming.current.delete(uri);
          else setPropNames((current) => props.map((p, j) => (p === uri ? name : (current[j] ?? ''))));
          return name;
        });
      naming.current.set(uri, pending);
    }
    return pending;
  }
  useEffect(() => {
    let alive = true;
    void (async () => {
      const names = await namesOf(props, 'fx-props').catch(() => props.map(() => ''));
      if (!alive) return;
      setPropNames(names);
      for (const [i, uri] of props.entries()) {
        if (!names[i]) await nameOnce(uri);
        if (!alive) return;
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- names are read again when the props change or the tab opens (the Collection names new props)
  }, [props, isFocused]);

  // "The mask" when no prop is known by that name yet: the props still unnamed are named now
  // (a few seconds), then the newest one called "... mask" is it.
  async function maskAmongProps() {
    const names = await Promise.all(props.map((uri, i) => propNames[i] || nameOnce(uri)));
    for (let i = names.length - 1; i >= 0; i--) if (/\bmasks?\b/i.test(names[i])) return props[i];
    return undefined;
  }

  // A prop worn on the face.
  async function wear(uri: string) {
    if (__DEV__) console.log(`[voice] wearing ${propLabel(uri)}`);
    setFaceProp({ uri: await saveArt(uri, 'fx-props'), source: uri });
    setFace('prop');
    setStatus(`${propLabel(uri)} on your face.`);
  }

  const effects = useMemo<FxEffect[]>(() => {
    // The rigged 3D character moves with the body; its face is worn on the live face mesh (the fire
    // face once its picture is ready, Shiv's fire mask with its crown and flames, or a prop).
    const list: FxEffect[] = [];
    if (fireOn) {
      if (face === 'shiv') list.push('mask');
      else if (face === 'prop' ? faceProp : face === 'fire' && fire) list.push('art');
      // Not before its own face can be worn with it, or its bare head would show first.
      if (strokesArt) list.push('strokes');
      else if (face !== 'fire' || fire) list.push('avatar');
    }
    if (heldUri) list.push('prop');
    else if (fireball) list.push('fireball');
    return list;
  }, [fireOn, face, faceProp, fire, heldUri, fireball, strokesArt]);

  // Put the fire figure on, and remember that the first-time prompt is done.
  function maskOn() {
    setFireOn(true);
    if (!onboarded) {
      setOnboarded(true);
      void markOnboarded();
    }
  }

  const { scene, supported, stats, throwFireball, startRecording, stopRecording } = useFxScene(
    effects,
    undefined,
    {
      // Voice commands, the same as Live FX's, the whole time the camera is open (recording too):
      // "Hey Anima, put on the mask that Shiv made", "place the red mug on my face", "remove the
      // mask", "flip the camera", "action", "cut".
      listening: isFocused,
      onState: (state) => {
        if (state === 'denied') setStatus('Allow the microphone, or tap the words to start.');
      },
      onText: (text, segment) => {
        if (waiting.current?.text === text && segment === transcript.current.segment) return;
        if (segment !== transcript.current.segment) {
          // A new stretch of speech: finish reading the last one first.
          if (waiting.current) readCommands(waiting.current.text, true);
          transcript.current = { segment, used: 0, text: '' };
        }
        // The recognizer may have rewritten the words already used ("Paint me" becomes "Oh give me a
        // fireball"): find where the new ones start, or a command would be cut in half.
        const t = transcript.current;
        t.used = carryUsed(t.text, t.used, text);
        t.text = text;
        if (waiting.current) clearTimeout(waiting.current.timer);
        waiting.current = null;
        // "Give me a fire…" may be about to become "fireball": wait a moment for the rest.
        const unfinished = /\bfire\s*$/i.test(text);
        if (unfinished) {
          const timer = setTimeout(() => {
            waiting.current = null;
            readLatest.current(text, true);
          }, 700);
          waiting.current = { text, timer };
        }
        readCommands(text, !unfinished);
      },
    },
    face === 'prop' && faceProp ? faceProp.uri : fire?.face,
    fire?.fabric,
    heldUri || undefined,
    camera,
    ballColors,
    strokesArt ?? '',
    bodyTracker,
  );

  // Does what the new words in the transcript ask for. `settled`: the last phrase is finished.
  function readCommands(text: string, settled: boolean) {
    const listening = hasWake(text.slice(transcript.current.used));
    const found = findCommands(text, transcript.current.used, settled, propNames);
    // Development: what was heard and understood, in the dev server's log.
    if (__DEV__ && found.commands.length) {
      console.log(`[voice] "${text.slice(transcript.current.used)}" → ${JSON.stringify(found.commands)} props=${JSON.stringify(propNames)}`);
    }
    transcript.current.used = found.used;
    if (found.commands.length) {
      glowFor(700);
      showCue(false);
    } else if (listening) glowFor(2500);
    for (const command of found.commands) {
      // A rewritten transcript can bring back a command already done: once is enough.
      const key = JSON.stringify(command), now = Date.now();
      if (key === lastCommand.current.key && now - lastCommand.current.at < 4000) continue;
      lastCommand.current = { key, at: now };
      void obey(command, text);
    }
  }
  const readLatest = useRef(readCommands);
  useEffect(() => {
    readLatest.current = readCommands;
  });
  useEffect(
    () => () => {
      if (waiting.current) clearTimeout(waiting.current.timer);
    },
    [],
  );

  // Development: what the worn face is doing (its picture loading, the face being tracked), in
  // the dev server's log, so a face that doesn't show can be traced.
  const fxArt = stats?.art ?? '';
  const fxMask = stats?.maskState ?? '';
  const fxAvatar = [stats?.avatar, stats?.strokes].filter(Boolean).join(' | ');
  useEffect(() => {
    if (__DEV__ && (fxArt || fxMask || fxAvatar)) console.log(`[camera fx] face=${face} art=${fxArt} mask=${fxMask} avatar=${fxAvatar}`);
  }, [face, fxArt, fxMask, fxAvatar]);

  // Holding a prop: ARKit is given a saved copy of the picture.
  async function hold(uri: string | null) {
    setHeldProp(uri);
    if (!uri) {
      setHeldUri('');
      return;
    }
    setFireball(false);
    try {
      setHeldUri(await saveArt(uri, 'fx-props'));
    } catch {
      setStatus('That prop could not be used. Try another.');
    }
  }

  // The prop a command means: by its number on the Collection tab ("prop 1"), or the newest with
  // that name ("the red mug").
  function propMeant(command: { name?: string; index?: number }) {
    if (command.index) return props[command.index - 1];
    if (command.name) {
      const at = propNames.lastIndexOf(command.name);
      return at >= 0 ? props[at] : undefined;
    }
    return undefined;
  }
  function propLabel(uri: string) {
    const at = props.indexOf(uri);
    return propNames[at] || `prop ${at + 1}`;
  }

  // Covers the body in a painting: the prop named, else the newest artwork, else the fire painting.
  async function paintBody(command: { name?: string; index?: number; source?: 'fire' | 'art' }) {
    if (Number.parseInt(String(Platform.Version), 10) < 18) {
      setStatus('The painted body needs iOS 18 or later.');
      return;
    }
    const prop = propMeant(command);
    if (command.index && !prop) {
      setStatus('No prop by that number.');
      return;
    }
    try {
      const own = command.source === 'fire' ? undefined : (artworks.at(-1)?.uri ?? (await listSavedArt()).at(-1));
      const uri = prop ? await saveArt(prop, 'fx-props') : own ? await saveArt(own) : (await Asset.loadAsync(FIRE_FIGURE))[0].localUri;
      if (!uri) throw new Error('No picture.');
      setStrokesArt(uri);
      setFace('bare');
      setStatus(prop ? `Painted with ${propLabel(prop)}.` : own ? 'Painted with your newest artwork.' : 'Painted with the fire painting.');
    } catch {
      setStatus('That painting could not be used. Try another.');
    }
  }
  function unpaintBody() {
    setStrokesArt(null);
    setFace('fire');
    setStatus('Paint off.');
  }

  // One voice command. Everything comes off the same way: "remove / take off / get rid of …".
  async function obey(command: VoiceCommand, said: string) {
    if (command.kind === 'camera') {
      setCamera((c) => (command.to === 'flip' ? (c === 'front' ? 'back' : 'front') : command.to));
      return;
    }
    if (command.kind === 'throw') {
      if (!fireball) {
        setStatus('Nothing to throw yet: say “give me a fireball”.');
        return;
      }
      // Thrown first, then let go of: it finishes its flight on its own.
      await throwFireball();
      setFireball(false);
      setStatus('');
      return;
    }
    if (command.kind === 'tracker') {
      const to = command.to === 'flip' ? (bodyTracker === 'apple' ? 'mediapipe' : 'apple') : command.to;
      setBodyTracker(to);
      setStatus(to === 'apple' ? 'Following you with Apple’s tracker.' : 'Following you with Google’s tracker.');
      return;
    }
    if (command.kind === 'action') {
      if (!recording) record();
      return;
    }
    if (command.kind === 'cut') {
      if (recording) void stop();
      return;
    }
    if (command.kind === 'on') {
      if (command.camera) setCamera(command.camera);
      // The first time, "the mask" is the fire character itself. The fireball goes in the person's own
      // hand, with or without the character.
      const first = !fireOn;
      if (first && command.effect !== 'fireball') maskOn();
      if (command.effect === 'strokes' || command.effect === 'suit') {
        await paintBody(command);
      } else if (command.effect === 'fireball') {
        if (command.unnamed) {
          setStatus('No prop by that name yet: add it on the Collection tab.');
          return;
        }
        // Drawn on the phone, so it is there at once: in the colour asked for, else the colours of
        // the newest painting, else natural fire (the fire character's own colours).
        setBallColors(fireColors(command.color, artworks.at(-1)?.sample));
        setFireball(true);
        void hold(null);
        setStatus(command.color ? `Your ${command.color} fireball: raise your hand.` : 'Fireball: raise your hand.');
      } else if (command.effect === 'prop') {
        const uri = command.name || command.index ? propMeant(command) : (heldProp ?? props.at(-1));
        if (!uri) {
          setStatus(props.length ? 'No prop by that name or number.' : 'No props yet: add one on the Collection tab.');
        } else if (command.onFace) {
          await wear(uri);
        } else {
          await hold(uri);
          setStatus(`Holding ${propLabel(uri)}.`);
        }
      } else if (command.effect === 'mask' && /\bshiv/i.test(said)) {
        // Shiv's fire mask only when he is named.
        setFace('shiv');
        setStatus('Shiv’s fire mask is on.');
      } else if (command.effect === 'mask' && /\bmasks?\b/i.test(said) && props.length) {
        // "The mask" means a mask among the props (the parser picks it when one is named so; one
        // still being named is looked for here).
        setStatus('Looking for the mask in your props…');
        const uri = await maskAmongProps();
        if (uri) await wear(uri);
        else if (first) setFace('fire');
        else setStatus('No mask in your props yet: add one on the Collection tab.');
      } else if (command.effect === 'mask' && !first && /\bmasks?\b/i.test(said)) {
        setStatus('No mask in your props yet: add one on the Collection tab.');
      } else if (command.effect === 'mask' || command.effect === 'art') {
        setFace('fire');
        if (!first) setStatus('Fire face on.');
      }
      return;
    }
    // Off.
    if (strokesArt && (command.effect === 'strokes' || command.effect === 'suit')) {
      unpaintBody();
    } else if (command.effect === 'fireball') {
      setFireball(false);
      // A saved fireball picture held in the hand is "the fireball" too.
      if (heldProp && /\bfire ?ball/i.test(propLabel(heldProp))) void hold(null);
      setStatus('Fireball off.');
    } else if (command.effect === 'prop') {
      // A named or numbered prop comes off wherever it is; "remove the prop" takes off both.
      const meant = propMeant(command);
      const onFace = face === 'prop' && (!meant || faceProp?.source === meant);
      const inHand = heldProp !== null && (!meant || heldProp === meant);
      if (onFace) setFace('bare');
      if (inHand) void hold(null);
      // "Remove the mask" with Shiv's mask on (and a prop called mask elsewhere): the face comes clear.
      if (!onFace && !inHand && (face === 'shiv' || face === 'prop')) setFace('bare');
      setStatus(meant ? `${propLabel(meant)} off.` : 'Prop off.');
    } else {
      // "Remove the mask": whatever is on the face comes off, and the person's own face shows.
      setFace('bare');
      setStatus('Mask off.');
    }
  }

  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - started) / 1000), 250);
    return () => clearInterval(timer);
  }, [recording]);

  const take = useRef<{ started: number; limit?: ReturnType<typeof setTimeout>; stopping: boolean }>({
    started: 0,
    stopping: false,
  });
  async function stop() {
    const t = take.current;
    if (t.stopping) return;
    t.stopping = true;
    if (t.limit) clearTimeout(t.limit);
    const seconds = Math.min(MAX_SECONDS, (Date.now() - t.started) / 1000);
    let uri: string;
    try {
      uri = await stopRecording();
    } catch {
      setStatus('That clip did not record. Try again.');
      return;
    } finally {
      t.stopping = false;
      t.started = 0;
      setRecording(false);
      showCue(false);
      setElapsed(0);
    }
    // The clip goes straight onto the Shots board as cards (a still every few seconds), and the
    // board opens on its first card, playing. If its frames can't be read, it waits there as a
    // clip to add by hand.
    setStatus('Adding to your Shots…');
    try {
      const made = (await extractFrames(uri)).map((f) => newPanel(f.source, f.time, uri));
      setPanels((current) => [...current, ...made]);
      setRevealPanel(made[0]?.id ?? null);
      setStatus('Added to your Shots.');
    } catch {
      setShots((current) => [...current, { id: makeId(), kind: 'video', uri, seconds }]);
      setStatus('Saved to your Shots.');
    }
  }

  // Leaving the tab ends the take.
  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  });
  useFocusEffect(
    useCallback(
      () => () => {
        if (take.current.started && !take.current.stopping) void stopRef.current();
      },
      [],
    ),
  );

  async function shoot() {
    setStatus('');
    if (!supported) {
      setStatus('The camera needs an iPhone with Face ID.');
      return;
    }
    if (recording) {
      await stop();
      return;
    }
    try {
      await startRecording();
      // Clips stop on their own at 15 seconds.
      take.current = { started: Date.now(), stopping: false, limit: setTimeout(() => void stop(), MAX_SECONDS * 1000) };
      setElapsed(0);
      setRecording(true);
      showCue(true);
    } catch {
      setStatus('Recording could not start. Try again.');
    }
  }

  // The drawer: open shows the grid; pulled down, it recesses until only its grabber shows.
  const drawerTop = window.height * DRAWER_TOP;
  const drawerHeight = window.height - drawerTop;
  // Pulled down, the drawer drops 30% further than just its grabber peeking, for more of the
  // view; the pin, shutter and flip buttons riding on it stop just above the tab bar.
  const tabBarTop = window.height - (TabBarSpace + insets.bottom);
  const recessed = Math.max(
    0,
    Math.min((drawerHeight - (TabBarSpace + insets.bottom) - PEEK) * 1.3, tabBarTop - 8 - (drawerTop - CONTROLS_ABOVE + SHUTTER)),
  );
  // The first time, the drawer starts out of sight below and, once the tab shows, bounces up to
  // rest closed, the buttons riding up with it; the view stays clear for the fire character.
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
      Animated.spring(drawerY, { toValue: recessed, useNativeDriver: true, damping: 13, stiffness: 200, mass: 0.9 }).start();
    }
    void shoot();
  }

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
    if (!heldProp && !props.length) {
      setStatus('Add a prop in Artwork first, then pin it here.');
      return;
    }
    setPins((current) => [...current, { id: makeId(), uri: heldProp ?? props[0], x, y }]);
  }

  const showPrompt = !onboarded && isFocused;
  const controlsTop = drawerTop - CONTROLS_ABOVE;

  return (
    <View style={styles.root}>
      {isFocused && <StatusBar style="light" />}

      {(isFocused || recording) && scene}

      <Pressable
        onPress={({ nativeEvent }) => pinAt(nativeEvent.locationX, nativeEvent.locationY)}
        disabled={!pinning}
        accessibilityElementsHidden={!pinning}
        accessibilityLabel="Pin the prop here"
        style={StyleSheet.absoluteFill}
      />
      {pins.map((pin, i) => (
        <View
          key={pin.id}
          style={[styles.pin, { left: pin.x - PIN_SIZE / 2, top: pin.y - PIN_SIZE / 2 }]}>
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
            style={styles.pinRemove}>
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
        accessibilityLabel={`${Math.ceil(MAX_SECONDS - elapsed)} seconds left`}>
        <ThemedText style={styles.timerText}>
          {`00:${String(Math.max(0, Math.ceil(MAX_SECONDS - elapsed))).padStart(2, '0')}`}
        </ThemedText>
      </DropIn>

      {/* Recording: what to say, as on the Camera/Drawer board (the same pink-to-white "Say:
          “Anima! Put the mask on my face”" as the first-time prompt, in its place). Not recorded. */}
      <Animated.View
        pointerEvents="none"
        accessible
        accessibilityElementsHidden={!recording}
        accessibilityLabel="Say: Anima! Put the mask on my face."
        style={[styles.prompt, { top: window.height * (252 / 852), opacity: cue }]}>
        <PromptText />
      </Animated.View>

      {/* First time: the fire character waits on screen until you ask to wear it. */}
      {showPrompt && (
        <Image
          source={FIRE_FIGURE}
          pointerEvents="none"
          style={[
            styles.figure,
            {
              width: window.width * 1.25,
              height: window.width * 1.25 * FIGURE_RATIO,
              top: insets.top,
            },
          ]}
          contentFit="contain"
          accessibilityLabel="The fire character"
        />
      )}

      {showPrompt && (
        <Pressable
          onPress={maskOn}
          accessibilityRole="button"
          accessibilityLabel="Say: Anima! Put the mask on my face. Or tap to put it on."
          style={[styles.prompt, { top: window.height * (252 / 852) }]}>
          {/* Pink-to-white words, as on the board: the gradient shows through the text. */}
          <PromptText />
        </Pressable>
      )}

      {/* The way into the world AR camera (src/app/ar.tsx): objects placed in the world, not worn.
          Drops in beside the timer; away while recording, since leaving the tab ends the take. */}
      {Platform.OS === 'ios' && !recording && (
        <DropIn active={isFocused} style={[styles.world, { top: insets.top - 8 }]}>
          <Pressable
            onPress={() => router.push('/ar')}
            accessibilityRole="button"
            accessibilityLabel="AR camera"
            accessibilityHint="Opens the AR camera, where you can place objects in the world"
            hitSlop={8}
            style={({ pressed }) => [styles.worldButton, pressed && styles.pressed]}>
            <ClearGlass style={StyleSheet.absoluteFill}>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
                locations={[0, 0.6]}
                style={StyleSheet.absoluteFill}
              />
            </ClearGlass>
            <Icon name="cube" size={20} color={ON_DARK} />
          </Pressable>
        </DropIn>
      )}

      {status ? (
        <Animated.View style={[styles.statusRow, { top: controlsTop - 40, transform: [{ translateY: drawerY }] }]}>
          <ThemedText type="caption" accessibilityLiveRegion="polite" style={styles.status}>
            {status}
          </ThemedText>
        </Animated.View>
      ) : null}

      {/* The pin, shutter and flip buttons ride on top of the drawer: they go down with it. */}
      <Animated.View
        {...pan.panHandlers}
        style={[styles.controls, { top: controlsTop, transform: [{ translateY: drawerY }] }]}
        pointerEvents="box-none">
        <Pressable
          onPress={() => {
            setPinning((on) => !on);
            setStatus(pinning ? '' : 'Tap the view to pin your prop there.');
          }}
          accessibilityRole="button"
          accessibilityLabel="Pin a prop"
          accessibilityState={{ selected: pinning }}
          style={({ pressed }) => [styles.round, pinning && styles.roundOn, pressed && styles.pressed]}>
          {pinning ? null : <ClearGlass style={StyleSheet.absoluteFill}>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
                locations={[0, 0.6]}
                style={StyleSheet.absoluteFill}
              />
            </ClearGlass>}
          <Icon name="ar" size={24} color={pinning ? '#000000' : ON_DARK} />
        </Pressable>

        <View>
          {/* Glows when "Hey Anima" is heard: a wide pink aura, a tight bright glow, a lit ring. */}
          <Animated.View pointerEvents="none" style={[styles.shutterHalo, { opacity: glow }]} />
          <Animated.View pointerEvents="none" style={[styles.shutterGlow, { opacity: glow }]} />
          <Pressable
            onPress={record}
            accessibilityRole="button"
            accessibilityLabel={recording ? 'Stop recording' : 'Start recording'}
            accessibilityHint="Or say Hey Anima, action"
            style={({ pressed }) => [styles.shutter, pressed && styles.pressed]}>
            {/* The ring is clear glass, like the buttons beside it, with a thin bright rim. */}
            <ClearGlass style={StyleSheet.absoluteFill}>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
                locations={[0, 0.6]}
                style={StyleSheet.absoluteFill}
              />
            </ClearGlass>
            <View pointerEvents="none" style={styles.shutterRim} />
            <View style={styles.shutterFace}>
              <View style={styles.record} />
              <Image source={SHUTTER_ORB} style={[styles.shutterOrb, recording && styles.shutterOrbOn]} contentFit="cover" />
            </View>
          </Pressable>
          <Animated.View pointerEvents="none" style={[styles.shutterRingLit, { opacity: glow }]} />
        </View>

        <Pressable
          onPress={() => setCamera((c) => (c === 'front' ? 'back' : 'front'))}
          disabled={recording}
          accessibilityRole="button"
          accessibilityLabel="Flip camera"
          style={({ pressed }) => [styles.round, pressed && styles.pressed]}>
          <ClearGlass style={StyleSheet.absoluteFill}>
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
              locations={[0, 0.6]}
              style={StyleSheet.absoluteFill}
            />
          </ClearGlass>
          <Icon name="turn" size={24} color={ON_DARK} />
        </Pressable>
      </Animated.View>

      <Animated.View
        {...pan.panHandlers}
        style={[styles.drawer, { top: drawerTop, transform: [{ translateY: drawerY }] }]}
        accessibilityLabel="Props drawer">
        {GLASS ? (
          <GlassView style={StyleSheet.absoluteFill} glassEffectStyle="regular" colorScheme="dark" />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.drawerFill]} />
        )}
        <Pressable
          onPress={() => settleDrawer(!drawerOpen)}
          accessibilityRole="button"
          accessibilityLabel={drawerOpen ? 'Pull the drawer down' : 'Pull the drawer up'}
          style={styles.grabberArea}>
          <View style={styles.grabber} />
        </Pressable>
        {/* Props in a row: swipe left and right through them; tap one to hold it. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={SLOT_W + SLOT_GAP}
          decelerationRate="fast"
          style={styles.carousel}
          contentContainerStyle={styles.grid}
          accessibilityLabel="Your props">
          {props.map((uri, i) => {
            const held = heldProp === uri;
            return (
              <Pressable
                key={uri}
                onPress={() => void hold(held ? null : uri)}
                accessibilityRole="button"
                accessibilityLabel={held ? `Put down prop ${i + 1}` : `Hold prop ${i + 1}`}
                accessibilityState={{ selected: held }}
                style={[styles.slot, styles.slotFilled, held && styles.slotOn]}>
                {/* The prop fills the card, edge to edge, on black. */}
                <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
              </Pressable>
            );
          })}
          {Array.from({ length: Math.max(0, SLOTS - props.length) }, (_, i) => (
            <View key={i} style={styles.slot}>
              <View style={styles.dropZone}>
                <ThemedText style={styles.slotText}>{props.length + i + 1}</ThemedText>
              </View>
            </View>
          ))}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

// "Say: 'Anima! Put the mask on my face'" in the board's pink-to-white gradient, bottom to top.
function PromptText() {
  const lines = ['Say:', '“Anima!', 'Put the mask', 'on my face”'];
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
    fontVariant: ['tabular-nums'],
  },
  figure: {
    position: 'absolute',
    alignSelf: 'center',
    opacity: 0.95,
  },
  prompt: {
    position: 'absolute',
    alignSelf: 'center',
    width: 200,
    alignItems: 'center',
  },
  promptText: {
    fontFamily: DisplayFont,
    fontSize: 24,
    lineHeight: 30,
    textAlign: 'center',
  },
  statusRow: {
    position: 'absolute',
    left: Spacing.four,
    right: Spacing.four,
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
  // Clear glass with a soft light across the top, like the Shots tab's button beside the nav bar.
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
  carousel: {
    flexGrow: 0,
  },
  grid: {
    flexDirection: 'row',
    gap: SLOT_GAP,
    paddingHorizontal: SLOT_GAP,
  },
  slot: {
    width: SLOT_W,
    height: SLOT_H,
    padding: 7,
    borderRadius: 16,
    backgroundColor: SLOT_FILL,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  slotFilled: {
    padding: 0,
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
  slotOn: {
    borderColor: ON_DARK,
  },
  dropZone: {
    flex: 1,
    borderRadius: 11,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotText: {
    fontSize: 15,
    lineHeight: 18,
    color: MUTED,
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
