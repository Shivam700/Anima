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

import { nameProp } from '@/screens/collection/describe-sheet';
import { CharacterTile } from '@/features/avatar/character-tile';
import { DropIn } from '@/ui/drop-in';
import { HeardWords, type HeardWordsRef } from './heard-words';
import { Icon } from '@/ui/icon';
import { ModelTiles } from '@/features/props/model-tiles';
import { MakingBar } from './making-bar';
import { ClearGlass } from '@/ui/route-tab-bar';
import { ThemedText } from '@/ui/themed-text';
import { Colors, DisplayFont, Spacing, TabBarSpace } from '@/ui/theme';
import { knownCharacter, type Character, type Found } from '@/features/avatar/characters';
import { fireColors } from '@/features/props/fire-colors';
import { modelState, warmUp } from '@/voice/apple-model';
import { useFxScene } from '@/shared/camera/fx-scene';
import { eachPlace, isAmong, PLACE_WORDS, placeLabel, type Place } from '@/shared/places';
import {
  holdFor,
  isKnownThing,
  isModel,
  modelBase,
  modelFor,
  modelName,
  MODELS,
  restsOn,
  sizeFor,
} from '@/features/props/prop-size';
import { namesOf, saveArt } from '@/shared/storage/saved-art';
import { INSTRUCTIONS, isSpokenTo, understand, unsure, worthAsking } from '@/voice/understand';
import {
  carryUsed,
  findCommands,
  hasWake,
  isAsking,
  unfinished,
  waitFor,
  whyNothing,
  type Thing,
  type VoiceCommand,
} from '@/voice/voice-commands';
import { makeCharacter } from '@/features/avatar/make-character';
import { MakeError, makeSpoken, meantBy, readyMaker, type MakeStep } from '@/features/props/make-spoken';
import { useCharacters } from '@/features/avatar/saved-characters';
import { makeId, newPanel, useStudio } from '@/shared/storage/studio';
import { extractFrames } from '@/shared/recording/frames';
import type { BodyPin, FxEffect } from '../../../modules/ar-camera';

// Clips are capped at 15 seconds; the timer counts down to show what's left.
const MAX_SECONDS = 15;
// How long the "Say “Anima!”" cue stays up after recording starts (a command hides it sooner), and
// how long each of its examples does.
const CUE_SECONDS = 9;
const EXAMPLE_SECONDS = 3;
// Things to say, shown one after the other. Only those the app understands are shown.
const EXAMPLES = [
  'Give me a fireball',
  'Give me a fox avatar',
  'Turn me into a dragon',
  'Put fire on my head',
  'Give me a mug',
  'Put a crown on my head',
  'Put a parrot on my shoulder',
].filter((words) => findCommands(words, 0, true, [], true, false, []).commands.length);

const ON_DARK = '#FFFFFF';
const SLOT_FILL = '#121212';
const MUTED = '#8E8E93';
const GLASS = isLiquidGlassAvailable();

const SHUTTER_ORB = require('@/assets/images/orb/shutter-orb.png');

// "Put fire on my face": the painting's fire face, worn on ARKit's live face mesh, which moves with every
// expression; eye holes let the person's own eyes, blinks and glances show.
const FIRE_FACE = require('@/assets/images/fire/fire-face.png');

// The native effects read pictures from files: copy the bundled one out once.
async function fireFaceFile() {
  const [face] = await Asset.loadAsync([FIRE_FACE]);
  if (!face.localUri) throw new Error('The fire face could not be loaded.');
  return face.localUri;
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

// A painting of the person's own goes to the camera as it is: nothing is cut out of it.
const wholePicture = (saved: string) => `${saved}#whole`;
const PLUM_PICTURE = require('@/assets/images/plum.jpg');

// First-time camera: "Say 'Anima! Give me a fireball'" and other examples. Remembered on the device once done.
const onboardingFile = () => new File(new Directory(Paths.document, 'camera'), 'fire-figure-onboarded.json');

function readOnboarded() {
  try {
    return Platform.OS !== 'web' && onboardingFile().exists;
  } catch {
    return false;
  }
}

// Told once that Apple Intelligence is turned off.
const toldFile = () => new File(new Directory(Paths.document, 'camera'), 'told-intelligence-off.json');

async function markOnboarded(file = onboardingFile()) {
  try {
    const dir = new Directory(Paths.document, 'camera');
    if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
    if (!file.exists) file.create();
    await file.write(JSON.stringify({ at: Date.now() }));
  } catch {
    // Not remembered: the prompt shows again next time, which is harmless.
  }
}

type Pin = { id: string; uri: string; x: number; y: number };
// Fire or a prop on a part of the body, by voice. `source`: the prop it is ('' for fire).
type Worn = BodyPin & { source: string };
// The most that can be on at once; the first one put on makes way.
const MAX_WORN = 8;
const clampSize = (size: number) => Math.min(3, Math.max(0.4, size));
const PIN_SIZE = 84;
type Make = Extract<VoiceCommand, { kind: 'make' }>;
// How long the words must stay the same before something is made: it costs money.
const SURE_MS = 1300;
const MOST_AT_ONCE = 2;
// How soon the phone's language model is asked what was meant by words the phrase list doesn't know, or
// without it, why nothing happened is said; and for how long after asking a thing's name alone will do.
const UNDERSTAND_MS = 700;
const EXPLAIN_MS = 1800;
const AGAIN_MS = 12_000;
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

// Avatars asked for, counted: one still being designed is dropped when something else is asked for.
let asks = 0;
const newAsk = () => ++asks;
const isLastAsk = (ask: number) => ask === asks;

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const isFocused = useIsFocused();
  const { setShots, setPanels, setRevealPanel, props, addProp, artworks, setArtworks, wearNext, setWearNext } =
    useStudio();

  const [onboarded, setOnboarded] = useState(readOnboarded);
  // Plum's furry head over the person's own. One thing on the head at a time: anything else worn
  // there takes it off.
  const [plumOn, setPlumOn] = useState(false);
  // Plum with the whole body, or the head alone.
  const [plumBody, setPlumBody] = useState(true);
  // Which character that head is: null for Plum, else one asked for ("give me a fox avatar").
  const [character, setCharacter] = useState<Character | null>(null);
  const { characters, keep: keepCharacter } = useCharacters();
  // The one being designed.
  const [designing, setDesigning] = useState('');
  // What is worn on the face, by voice: the painting's fire face, Shiv's fire mask
  // (Live FX's "mask"), one of the props, or nothing.
  const [face, setFace] = useState<'fire' | 'shiv' | 'prop' | 'bare'>('bare');
  // The prop worn on the face: its saved copy (what the camera reads), the picture it came from.
  const [faceProp, setFaceProp] = useState<{ uri: string; source: string; painting?: boolean } | null>(null);
  const [camera, setCamera] = useState<'front' | 'back'>('front');
  const [heldProp, setHeldProp] = useState<string | null>(null);
  const [heldUri, setHeldUri] = useState('');
  // The fireball in the hand, asked for by voice, and its colours. One thing in the hand at a time.
  const [fireball, setFireball] = useState(false);
  const [handSize, setHandSize] = useState(1);
  // What is on the rest of the body, the last one put on (what "it" means) at the end.
  const [worn, setWorn] = useState<Worn[]>([]);
  // "It" is in the hand, or on the body; and when it was asked for.
  const latest = useRef<{ where: 'hand' | 'body'; at: number }>({ where: 'hand', at: 0 });
  const [ballColors, setBallColors] = useState(() => fireColors(undefined, artworks.at(-1)?.sample));
  const [pinning, setPinning] = useState(false);
  const [pins, setPins] = useState<Pin[]>([]);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState('');
  // The microphone can't be used right now (a call, another app). It is tried again by itself, and
  // on a tap: `voicePaused` turns listening off for a moment.
  const [voiceDown, setVoiceDown] = useState(false);
  const [voicePaused, setVoicePaused] = useState(false);
  useEffect(() => {
    if (!voicePaused) return;
    const timer = setTimeout(() => setVoicePaused(false), 150);
    return () => clearTimeout(timer);
  }, [voicePaused]);
  // Props being made from what was asked for ("give me a mug"), by name; `want`: where each goes, which
  // can change while it is made.
  const [making, setMaking] = useState<{ name: string; step: MakeStep }[]>([]);
  const jobs = useRef(new Map<string, { want: Make; at: number; size?: number; dropped?: boolean }>());
  const transcript = useRef({ segment: -1, used: 0, text: '' });
  const lastAsk = useRef(0);
  const explain = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommand = useRef({ key: '', at: 0 });
  const saidLast = useRef('');
  // The phone's language model is working out what was meant (one question at a time), and when
  // something was last done by voice.
  const thinking = useRef(false);
  const lastDone = useRef(0);
  const heard = useRef<HeardWordsRef>(null);
  // Words that may go on ("give me a fire…"), held back briefly for the rest.
  const waiting = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);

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

  // The props' names ("red mug"), for voice: "Hey Anima, place the red mug in my hand".
  // Props added before they were named get a name once (asked of the image service, then kept).
  // Kept by picture, not by number: props come and go while a name is still being found.
  const [nameOf, setNameOf] = useState<Record<string, string>>({});
  const propNames = useMemo(() => props.map((uri) => nameOf[uri] ?? ''), [props, nameOf]);
  // Everything that can be asked for by name: the app's own 3D props, the person's props, then the person's own paintings.
  const things = useMemo(
    () => [...MODELS.map((m) => `model:${m}`), ...props, ...artworks.map((a) => a.uri)],
    [props, artworks],
  );
  const paintingNames = useMemo(() => artworks.map((a) => a.name ?? ''), [artworks]);
  const thingNames = useMemo(() => [...MODELS, ...propNames, ...paintingNames], [propNames, paintingNames]);
  // One request per prop at a time; a failed one is asked again next time.
  const naming = useRef(new Map<string, Promise<string>>());
  function nameOnce(uri: string) {
    let pending = naming.current.get(uri);
    if (!pending) {
      pending = nameProp(uri)
        .catch(() => '')
        .then((name) => {
          if (!name) naming.current.delete(uri);
          else setNameOf((current) => ({ ...current, [uri]: name }));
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
      setNameOf((current) => ({
        ...current,
        ...Object.fromEntries(props.flatMap((uri, i) => (names[i] ? [[uri, names[i]]] : []))),
      }));
      for (const [i, uri] of props.entries()) {
        if (!names[i]) await nameOnce(uri);
        if (!alive) return;
      }
    })();
    return () => {
      alive = false;
    };
    // Names are read again when the props change or the tab opens (the Collection names new props)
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
    setPlumOn(false);
    setFace('prop');
    setStatus(`${propLabel(uri)} on your face.`);
  }

  // The avatars, in the order they stand in the drawer: Plum, the paintings, then the characters asked
  // for. Which is on (-1: none).
  const avatars = useMemo(
    () => [
      { uri: 'plum', name: 'Plum', source: PLUM_PICTURE },
      ...artworks.map((a) => ({ uri: a.uri, name: a.name || 'painting', source: { uri: a.uri } })),
      ...characters.map((c) => ({ uri: `character ${c.name}`, name: c.name, look: c.look, source: undefined })),
    ],
    [artworks, characters],
  );
  const paintingOn = face === 'prop' && faceProp?.painting ? artworks.findIndex((a) => a.uri === faceProp.source) : -1;
  const characterAt = character ? characters.findIndex((c) => c.name === character.name) : -1;
  const avatarOn = plumOn
    ? character
      ? characterAt >= 0
        ? artworks.length + 1 + characterAt
        : -1
      : 0
    : paintingOn >= 0
      ? paintingOn + 1
      : -1;

  const effects = useMemo<FxEffect[]>(() => {
    // Worn on the live face mesh: the fire face once its picture is ready, Shiv's fire mask with its
    // crown and flames, or a prop.
    const list: FxEffect[] = [];
    if (face === 'shiv') list.push('mask');
    else if (face === 'prop' ? faceProp : face === 'fire' && fireFace) list.push('art');
    if (plumOn) list.push('plum');
    if (plumOn && plumBody) list.push('plumbody');
    if (heldUri) list.push('prop');
    else if (fireball) list.push('fireball');
    return list;
  }, [plumOn, plumBody, face, faceProp, fireFace, heldUri, fireball]);

  // Words for speech recognition to expect, the props' names first.
  const voiceHints = useMemo(
    () => [
      ...OFTEN_MADE,
      'give me a fox avatar',
      'turn me into a dragon',
      'give me my painting as a face mask',
      'next avatar',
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

  // How the phone should hold a prop: by its handle, its loops, its grip.
  // (A 3D one knows.)
  const heldBy = heldProp ? holdFor(propNames[props.indexOf(heldProp)] ?? '') : 'auto';
  const wornList = useMemo(
    () =>
      JSON.stringify(
        worn.map(({ id, place, thing, colors, size, source }) => ({
          id,
          place,
          thing,
          colors,
          size,
          hold: holdFor(propNames[props.indexOf(source)] ?? ''),
        })),
      ),
    [worn, propNames, props],
  );

  // Remember that the first-time prompt is done.
  function endPrompt() {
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
      listening: isFocused && !voicePaused,
      onState: (state) => {
        if (__DEV__) console.log(`[voice] ${state}`);
        if (state.startsWith('listening')) setVoiceDown(false);
        else if (state === 'unavailable' || state.startsWith('error')) setVoiceDown(true);
        if (state === 'denied') setStatus('Allow the microphone, or tap the words to start.');
      },
      onText: (text, segment) => {
        if (waiting.current?.text === text && segment === transcript.current.segment) return;
        if (segment !== transcript.current.segment) {
          // A new stretch of speech: finish reading the last one first.
          if (waiting.current) readCommands(waiting.current.text, true);
          if (explain.current && transcript.current.text) workOut();
          transcript.current = { segment, used: 0, text: '' };
        }
        // The recognizer may have rewritten the words already used ("Give me fire" becomes "Oh give
        // me a fireball"): find where the new ones start, or a command would be cut in half.
        const t = transcript.current;
        t.used = carryUsed(t.text, t.used, text);
        t.text = text;
        if (waiting.current) clearTimeout(waiting.current.timer);
        waiting.current = null;
        // "Give me a fire…" may be about to become "fireball", "put fire on…" to name a place: wait a
        // moment for the rest.
        // Something to be made is paid for: wait until the words have settled.
        const again = Date.now() - lastAsk.current < AGAIN_MS;
        const wait = waitFor(text, t.used, thingNames, again, paintingNames);
        if (isAsking(text.slice(t.used))) lastAsk.current = Date.now();
        const more = !!wait || unfinished(text);
        if (more) {
          const timer = setTimeout(
            () => {
              waiting.current = null;
              readLatest.current(text, true);
            },
            wait === 'make' ? SURE_MS : 700,
          );
          waiting.current = { text, timer };
        }
        readCommands(text, !more);
        // Nothing came of it: see what was meant, or say why.
        if (explain.current) clearTimeout(explain.current);
        explain.current = setTimeout(
          () => workOutLatest.current(),
          modelState() === 'ready' ? UNDERSTAND_MS : EXPLAIN_MS,
        );
      },
    },
    face === 'prop' && faceProp ? faceProp.uri : fireFace || undefined,
    heldUri ? `${heldUri}#hold=${heldBy}` : undefined,
    camera,
    ballColors,
    wornList,
    handSize,
    voiceHints,
    character ? JSON.stringify(character.look) : '',
  );

  // Does what the new words in the transcript ask for. `settled`: the last phrase is finished.
  function readCommands(text: string, settled: boolean) {
    const listening = hasWake(text.slice(transcript.current.used));
    const found = findCommands(
      text,
      transcript.current.used,
      settled,
      thingNames,
      true,
      Date.now() - lastAsk.current < AGAIN_MS,
      paintingNames,
    );
    // Development: what was heard and understood, in the dev server's log.
    if (__DEV__ && found.commands.length) {
      console.log(
        `[voice] "${text.slice(transcript.current.used)}" → ${JSON.stringify(found.commands)} props=${JSON.stringify(propNames)}`,
      );
    }
    const asked = text.slice(transcript.current.used, found.used);
    // What was heard, on screen, so a word heard wrong can be told from one not understood.
    if (found.commands.length) heard.current?.show(asked, true);
    else heard.current?.show(text.slice(found.used));
    transcript.current.used = found.used;
    if (found.commands.length) {
      glowFor(700);
      showCue(false);
    } else if (listening) glowFor(2500);
    // Something came of it, but maybe not what was meant ("a crowd on my head"): ask first.
    const doubt =
      found.commands.length && !thinking.current && modelState() === 'ready'
        ? unsure(found.commands, asked)
        : undefined;
    if (doubt) {
      void workOutWords(asked, () => doubt === 'list' && act(found.commands, text));
      return;
    }
    act(found.commands, text);
  }
  function act(commands: VoiceCommand[], text: string) {
    for (const command of commands) {
      // A rewritten transcript can bring back a command already done: once is enough.
      const key = JSON.stringify(command),
        now = Date.now();
      // ("Bigger, bigger" is meant.)
      const again = command.kind === 'size' ? 900 : 4000;
      if (key === lastCommand.current.key && now - lastCommand.current.at < again) continue;
      lastCommand.current = { key, at: now };
      lastDone.current = now;
      void obey(command, text).catch(() => setStatus('That didn’t work. Try again.'));
    }
  }
  const readLatest = useRef(readCommands);
  useEffect(() => {
    readLatest.current = readCommands;
  });

  // What is on the person, as the language model is told it, the newest last.
  function onNow() {
    const list = worn.map((w) => `${w.source ? propLabel(w.source) : 'fire'} on ${placeLabel(w.place)}`);
    const hand = heldProp ? `${propLabel(heldProp)} in the hand` : fireball ? 'fireball in the hand' : '';
    if (plumOn) list.unshift('Plum the avatar on the head');
    if (face === 'prop' && faceProp) list.unshift(`${propLabel(faceProp.source)} on the face`);
    if (hand && latest.current.where === 'hand') list.push(hand);
    else if (hand) list.unshift(hand);
    return list;
  }
  // The speaker paused, and some of what was said led to nothing.
  function workOut() {
    explain.current = null;
    // Understood, and only waiting for more words.
    if (waiting.current) return;
    if (thinking.current) {
      explain.current = setTimeout(() => workOutLatest.current(), 300);
      return;
    }
    const { text, used } = transcript.current;
    const said = text.slice(used);
    void workOutWords(said, () => {
      const why = whyNothing(text, used, thingNames, paintingNames);
      if (why && transcript.current.text === text) setStatus(why);
    });
  }
  // Asks the phone's language model what was meant and does it. `otherwise`: when it can't tell.
  async function workOutWords(said: string, otherwise: () => void) {
    const state = modelState();
    const scene = { names: thingNames, paintings: paintingNames, on: onNow() };
    if (state !== 'ready' || !worthAsking(said, scene)) {
      if (state === 'off' && isSpokenTo(said) && !toldFile().exists) {
        void markOnboarded(toldFile());
        setStatus('Turn on Apple Intelligence in the iPhone’s Settings and I’ll understand more ways of asking.');
      } else otherwise();
      return;
    }
    const at = Date.now(),
      { text, segment } = transcript.current;
    thinking.current = true;
    const understood = await understand(said, scene);
    thinking.current = false;
    if (__DEV__) console.log(`[understand] ${Date.now() - at} ms "${said}" → ${JSON.stringify(understood)}`);
    // Something else was asked for and done meanwhile.
    if (lastDone.current > at) return;
    if (!understood) return otherwise();
    if (understood.costs) return setStatus(`Say “Anima, ${understood.phrase}” and I’ll make one.`);
    const now = transcript.current;
    const same = now.segment === segment;
    // Paid for, so only if nothing was added to what was said: the whole of it is asked about next.
    if (same && now.text !== text && understood.commands.some((c) => c.kind === 'make')) return;
    if (same) now.used = Math.max(now.used, carryUsed(text, text.length, now.text));
    heard.current?.show(understood.phrase, true);
    glowFor(700);
    showCue(false);
    actLatest.current(understood.commands, understood.phrase);
  }
  // Both run a moment after the words were said, with what is on by then.
  const workOutLatest = useRef(workOut);
  const actLatest = useRef(act);
  useEffect(() => {
    workOutLatest.current = workOut;
    actLatest.current = act;
  });
  useEffect(() => {
    if (!isFocused) return;
    warmUp(INSTRUCTIONS);
    readyMaker();
  }, [isFocused]);
  useEffect(
    () => () => {
      if (waiting.current) clearTimeout(waiting.current.timer);
      if (explain.current) clearTimeout(explain.current);
    },
    [],
  );

  // Development: what the worn face is doing (its picture loading, the face being tracked), in
  // the dev server's log, so a face that doesn't show can be traced.
  const fxArt = stats?.art ?? '';
  const fxMask = stats?.maskState ?? '';
  const fxBall = stats?.fireball ?? '';
  const fxRates = stats
    ? `hands=${Math.round(stats.handsPerSecond)}/s look=${Math.round(stats.visionMs)}ms fps=${Math.round(stats.fps)}`
    : '';
  useEffect(() => {
    if (__DEV__ && fireball) console.log(`[camera fx] fireball=${fxBall} ${fxRates}`);
  }, [fireball, fxBall, fxRates]);
  // Lit: the hand is up, so the hint to raise it has done its job.
  useEffect(() => {
    if (!/^(ignite|hold)/.test(fxBall)) return;
    const timer = setTimeout(() => setStatus((s) => (s.endsWith('raise your hand.') ? '' : s)), 0);
    return () => clearTimeout(timer);
  }, [fxBall]);
  useEffect(() => {
    if (__DEV__ && (fxArt || fxMask)) console.log(`[camera fx] face=${face} art=${fxArt} mask=${fxMask}`);
  }, [face, fxArt, fxMask]);

  // Holding a prop: ARKit is given a saved copy of the picture.
  const holds = useRef(0);
  async function hold(uri: string | null) {
    const ask = ++holds.current;
    setHeldProp(uri);
    if (!uri) {
      setHeldUri('');
      return;
    }
    setFireball(false);
    if (isModel(uri)) {
      setHandSize(sizeFor(modelName(uri), 'hand', true));
      return setHeldUri(uri);
    }
    setHandSize(sizeFor(thingNames[things.indexOf(uri)] ?? '', 'hand'));
    try {
      const saved = await (props.includes(uri) ? saveArt(uri, 'fx-props') : wholePicture(uri));
      // Unless something else went in the hand meanwhile.
      if (ask === holds.current) setHeldUri(saved);
    } catch {
      setStatus('That prop could not be used. Try another.');
    }
  }

  // The prop a command means: by its number on the Collection tab ("prop 1"), or the newest with
  // that name ("the red mug").
  function propMeant(command: { name?: string; index?: number }) {
    if (command.index) return props[command.index - 1];
    if (command.name) {
      const at = thingNames.lastIndexOf(command.name);
      // A picture called "coffee mug" gives way to the 3D mug, unless it is asked for as "my coffee mug".
      const mine = saidLast.current.toLowerCase().includes(`my ${command.name}`);
      return (!mine && modelFor(command.name)) || things[at];
    }
    return undefined;
  }
  function propLabel(uri: string) {
    if (isModel(uri)) return modelName(uri);
    const at = props.indexOf(uri);
    return thingNames[things.indexOf(uri)] || (at >= 0 ? `prop ${at + 1}` : 'your painting');
  }

  // The furry head as another character.
  function wearCharacter({ name, look, instead }: Found) {
    newAsk();
    setDesigning('');
    setCamera('front');
    setFace('bare');
    setCharacter({ name, look });
    setPlumOn(true);
    keepCharacter({ name, look });
    const an = /^[aeiou]/.test(name) ? 'an' : 'a';
    setStatus(instead ? `I can’t copy ${instead}, so here’s my own: ${an} ${name}.` : `You’re ${an} ${name}.`);
  }
  // The avatar at that place in the drawer.
  function wearAvatar(at: number) {
    const made = characters[at - 1 - artworks.length];
    if (made) return wearCharacter(made);
    newAsk();
    setDesigning('');
    const painting = artworks[at - 1];
    if (painting) {
      setFaceProp({ uri: wholePicture(painting.uri), source: painting.uri, painting: true });
      setPlumOn(false);
      setFace('prop');
      setStatus(`${propLabel(painting.uri)} on your face.`);
    } else {
      // Plum follows the front camera's face tracking.
      setCamera('front');
      setFace('bare');
      setCharacter(null);
      setPlumOn(true);
      setStatus('You’re Plum.');
    }
  }
  // Any character described: at once when it is one the app knows, else designed first (a few seconds).
  // What is worn stays on until then, and it says so.
  async function describeAvatar(words: string) {
    const known = characters.findLast((c) => c.name === words) ?? knownCharacter(words);
    if (known) return wearCharacter(known);
    const ask = newAsk();
    setDesigning(words);
    setStatus('');
    const made = await makeCharacter(words).catch((problem) => {
      if (__DEV__) console.log(`[character] ${words}: ${String(problem)}`);
      return undefined;
    });
    // Something else was asked for meanwhile.
    if (!isLastAsk(ask)) return;
    setDesigning('');
    if (made) wearCharacter(made);
    else if (made === null) setStatus(`I heard “${words} avatar”, but don’t know what that is. Say it again?`);
    else setStatus(`I can’t make “${words}” right now. Try a fox, panda or dragon avatar.`);
  }
  function avatarOff() {
    newAsk();
    setDesigning('');
    setPlumOn(false);
    if (faceProp?.painting) setFace('bare');
    setStatus('Avatar off.');
  }

  // Drawn on the phone, so it is there at once: in the colour asked for, else the colours of the
  // newest painting, else natural fire.
  function lightFireball(color?: string) {
    setBallColors(fireColors(color, artworks.at(-1)?.sample));
    void hold(null);
    setFireball(true);
    setHandSize(1);
    latest.current = { where: 'hand', at: Date.now() };
    setStatus(color ? `Your ${color} fireball: raise your hand.` : 'Fireball: raise your hand.');
  }

  // The picture of a prop as the camera reads it, or fire.
  async function thingFor(thing: Thing): Promise<Pick<Worn, 'thing' | 'colors' | 'source'> | null> {
    if (thing.fire) return { thing: 'fire', colors: fireColors(thing.color, artworks.at(-1)?.sample), source: '' };
    const uri = propMeant(thing);
    if (!uri) return null;
    if (isModel(uri)) return { thing: uri, colors: '', source: uri };
    return {
      thing: await (props.includes(uri) ? saveArt(uri, 'fx-props') : wholePicture(uri)),
      colors: '',
      source: uri,
    };
  }
  const thingLabel = (source: string) => (source ? propLabel(source) : 'Fire');
  const isThing = (thing: Thing) => !!(thing.fire || thing.name || thing.index);
  // "The mug" is also the blue one, or a picture of one.
  const isSame = (source: string, meant?: string) =>
    source === meant ||
    (!!source &&
      !!meant &&
      isModel(meant) &&
      modelBase(isModel(source) ? source : (modelFor(propLabel(source)) ?? '')) === modelBase(meant));
  const isMeant = (w: Worn, thing: Thing) => (thing.fire ? !w.source : isSame(w.source, propMeant(thing)));

  // From its name; fire ('') has its own.
  const usualSize = (source: string, place: Place) => (source ? sizeFor(propLabel(source), place, isModel(source)) : 1);

  // Puts things on the body: one thing on a part at a time.
  function putOn(places: Place[], what: Omit<Worn, 'id' | 'place'>, sized = (_: Place) => what.size) {
    const add = eachPlace(places, !what.source).map((place) => ({ ...what, place, size: clampSize(sized(place)) }));
    setWorn((list) =>
      [...list.filter((w) => !isAmong(w.place, places)), ...add.map((w) => ({ ...w, id: makeId() }))].slice(-MAX_WORN),
    );
    latest.current = { where: 'body', at: Date.now() };
  }
  // One of the app's 3D props, tapped in the drawer: where such a thing goes, or away again.
  function pickModel(model: string, on: boolean) {
    const uri = `model:${model}`,
      place = restsOn(model);
    if (on) {
      if (heldProp && modelBase(heldProp) === uri) void hold(null);
      setWorn((list) => list.filter((w) => modelBase(w.source) !== uri));
    } else if (place && place !== 'face') putOn([place], { thing: uri, colors: '', source: uri, size: 1 });
    else void hold(uri);
  }
  // In the hand that is raised, the way "give me a fireball" and "hold the mug" do it.
  async function putInHand(what: Pick<Worn, 'thing' | 'source'>, colors?: string) {
    if (what.source) {
      await hold(what.source);
      setStatus(`Holding ${propLabel(what.source)}.`);
    } else {
      lightFireball();
      if (colors !== undefined) setBallColors(colors);
    }
  }
  function emptyHand() {
    setFireball(false);
    void hold(null);
  }
  // What "it" is: the last thing asked for, in the hand or on the body.
  function it(): { where: 'hand' | 'body'; what: Omit<Worn, 'id' | 'place'>; id?: string } | null {
    const last = worn.at(-1);
    const inHand =
      heldProp && heldUri
        ? { thing: heldUri, colors: '', source: heldProp, size: handSize }
        : fireball
          ? { thing: 'fire', colors: ballColors, source: '', size: handSize }
          : null;
    if (inHand && (latest.current.where === 'hand' || !last)) return { where: 'hand', what: inHand };
    return last ? { where: 'body', what: last, id: last.id } : null;
  }
  function cantPlace(unknown: { part: string; nearest?: string }) {
    setStatus(
      unknown.nearest
        ? `I can’t follow your ${unknown.part}. Try your ${unknown.nearest}.`
        : 'I can only put things on you: try your head, shoulder or hand.',
    );
  }
  const onPlaces = (places: Place[]) => `on your ${places.map(placeLabel).join(' and ')}`;

  // "Give me a mug" and there is none: its picture is made while the camera and voice carry on, then it
  // goes where it was asked for. From then on it is a prop like any other.
  async function make(command: Make) {
    if (command.unknown) return cantPlace(command.unknown);
    const { name } = command;
    if (command.camera) setCamera(command.camera);
    endPrompt();
    // One the app has in 3D ("a blue mug") is there at once, and free.
    const model = modelFor(name);
    if (model) return placeMade(command, model, model);
    const running = jobs.current.get(name);
    if (running) {
      // Asked for again: the same one, wherever was said last.
      jobs.current.set(name, { ...running, want: command, dropped: false });
      if (running.dropped) setMaking((list) => [...list, { name, step: 'drawing' }]);
      return;
    }
    if (jobs.current.size >= MOST_AT_ONCE) return setStatus('Two at a time: ask again when one is ready.');
    jobs.current.set(name, { want: command, at: Date.now() });
    setStatus('');
    const known = command.sure || isKnownThing(name);
    const began = Date.now();
    const log = (step: string) => __DEV__ && console.log(`[make] ${name}: ${step} at ${Date.now() - began} ms`);
    log(known ? 'drawing' : 'checking');
    setMaking((list) => [...list, { name, step: known ? 'drawing' : 'checking' }]);
    try {
      if (!known) {
        const meant = await meantBy(name, command.onFace ? 'face' : command.places?.map(placeLabel).join(' and '));
        log(`checked, ${meant ?? 'nothing fits'}`);
        const job = jobs.current.get(name);
        if (!job || job.dropped || !meant) {
          jobs.current.delete(name);
          setMaking((list) => list.filter((m) => m.name !== name));
          if (!meant && !job?.dropped) setStatus(`I heard “${name}”, but don’t know what that is. Say it again?`);
          return;
        }
        if (meant !== name) {
          // Heard right this time: it may be a prop already there, fire, or being made. Asked for afresh.
          jobs.current.delete(name);
          setMaking((list) => list.filter((m) => m.name !== name));
          const { places, onFace } = job.want;
          const where = onFace
            ? ' on my face'
            : places
              ? ` on ${places.map((p) => `my ${placeLabel(p)}`).join(' and ')}`
              : '';
          const [asked] = findCommands(
            `${where ? 'put' : 'give me'} a ${meant}${where}`,
            0,
            true,
            thingNames,
            true,
            false,
            paintingNames,
          ).commands;
          void obeyLatest.current(
            asked?.kind === 'make'
              ? { ...asked, sure: true, swap: job.want.swap }
              : (asked ?? { ...job.want, name: meant, sure: true }),
            meant,
          );
          return;
        }
      }
      const { picture, saved } = await makeSpoken(name, (step) => {
        log(step);
        setMaking((list) => list.map((m) => (m.name === name ? { ...m, step } : m)));
      });
      log('ready');
      const uri = await addProp(picture);
      const job = jobs.current.get(name);
      if (job && !job.dropped) placeLatest.current(job.want, uri, saved, job.size);
      else setStatus(`Your ${name} is in your props.`);
    } catch (problem) {
      if (__DEV__) console.log(`[make] ${name}: ${String(problem)}`);
      const dropped = jobs.current.get(name)?.dropped;
      if (!dropped)
        setStatus(`Couldn’t make “${name}”. ${problem instanceof MakeError ? problem.message : 'Ask again to retry.'}`);
    }
    jobs.current.delete(name);
    setMaking((list) => list.filter((m) => m.name !== name));
  }
  // The new prop, put where it was asked for.
  function placeMade(want: Make, uri: string, saved: string, times = 1) {
    const sized = (place: Place) => times * sizeFor(want.name, place, isModel(uri));
    const what = { thing: saved, colors: '', source: uri };
    const current = want.swap ? it() : null;
    if (want.onFace && isModel(uri)) {
      putOn(['nose'], { ...what, size: 1 }, sized);
      setStatus(`Your ${want.name}, on your face.`);
    } else if (want.onFace) {
      setFaceProp({ uri: saved, source: uri });
      setPlumOn(false);
      setFace('prop');
      setStatus(`Your ${want.name}, on your face.`);
    } else if (current?.where === 'body') {
      setWorn((list) => list.map((w) => (w.id === current.id ? { ...w, ...what, size: sized(w.place) } : w)));
      latest.current = { where: 'body', at: Date.now() };
      setStatus(`Your ${want.name} instead.`);
    } else if (want.places) {
      putOn(want.places, { ...what, size: 1 }, sized);
      setStatus(`Your ${want.name}, ${onPlaces(want.places)}.`);
    } else {
      setFireball(false);
      setHeldProp(uri);
      setHeldUri(saved);
      setHandSize(sized('hand'));
      latest.current = { where: 'hand', at: Date.now() };
      setStatus(`Here’s your ${want.name}. Hold up your hand.`);
    }
  }
  // It arrives seconds after it was asked for: placed among what is on by then.
  const placeLatest = useRef(placeMade);
  useEffect(() => {
    placeLatest.current = placeMade;
  });
  // What is being made is no longer to be put on. It is paid for, so it is kept among the props.
  function dropMaking() {
    for (const [name, job] of jobs.current) jobs.current.set(name, { ...job, dropped: true });
    setMaking([]);
  }
  // "On my shoulder", "make it bigger", "take it off" while the last thing asked for is still being
  // made: it is what "it" means. False: something else is meant.
  function redirect(command: Extract<VoiceCommand, { kind: 'move' | 'size' | 'color' | 'unpin' }>) {
    const last = [...jobs.current].findLast(([, job]) => !job.dropped);
    if (!last || last[1].at < latest.current.at) return false;
    if (command.kind === 'color') {
      setStatus(`Your ${last[0]} is already being drawn. Say “give me a ${command.color} ${last[0]}” for another.`);
      return true;
    }
    if (isThing(command)) return false;
    if (command.kind === 'size' || command.kind === 'unpin') {
      if (command.places) return false;
      if (command.kind === 'size')
        jobs.current.set(last[0], { ...last[1], size: clampSize((last[1].size ?? 1) * command.by) });
      else {
        jobs.current.set(last[0], { ...last[1], dropped: true });
        setMaking((list) => list.filter((m) => m.name !== last[0]));
      }
      setStatus(command.kind === 'unpin' ? 'OK, never mind.' : command.by > 1 ? 'Bigger.' : 'Smaller.');
      return true;
    }
    if (command.unknown) {
      cantPlace(command.unknown);
      return true;
    }
    const [name, job] = last;
    const hand = command.places[0] === 'hand';
    const places = hand
      ? undefined
      : command.also
        ? [...new Set([...(job.want.places ?? []), ...command.places])]
        : command.places;
    jobs.current.set(name, { ...job, want: { ...job.want, places, onFace: undefined, swap: undefined } });
    setStatus(`Your ${name} will go ${onPlaces(places ?? ['hand'])}.`);
    return true;
  }

  // Things on parts of the body: put on, moved, swapped, resized, coloured, taken off.
  async function dress(
    command: Extract<VoiceCommand, { kind: 'pin' | 'move' | 'unpin' | 'swap' | 'size' | 'color' }>,
    said: string,
  ) {
    const current = it();
    if (
      (command.kind === 'move' || command.kind === 'size' || command.kind === 'color' || command.kind === 'unpin') &&
      redirect(command)
    )
      return;
    if (command.kind === 'pin') {
      if (command.unknown) return cantPlace(command.unknown);
      const what = command.unnamed ? null : await thingFor(command);
      if (!what) return setStatus('No prop by that name yet: say “give me a mug” and I’ll make one.');
      if (command.camera) setCamera(command.camera);
      endPrompt();
      // "Put the fireball on my right hand": the one being held goes there. ("Put fire on …" is another.)
      const which = [...said.matchAll(/\b(\w+) (?:fire ?balls?|fire|flames?)\b/gi)].at(-1)?.[1];
      if (command.fire && fireball && /^(the|my|this|that)$/i.test(which ?? '')) emptyHand();
      putOn(command.places, { ...what, size: 1 }, (place) => usualSize(what.source, place));
      setStatus(`${thingLabel(what.source)} ${onPlaces(command.places)}.`);
    } else if (command.kind === 'move') {
      // A place said on its own only means something just after asking for a thing.
      if (command.late && Date.now() - latest.current.at > 6000) return;
      if (command.unknown) return cantPlace(command.unknown);
      const named = isThing(command) ? worn.findLast((w) => isMeant(w, command)) : undefined;
      const from = named ? { where: 'body' as const, what: named, id: named.id } : current;
      if (!from || (isThing(command) && !named && !isMeant({ ...from.what, id: '', place: '' }, command))) {
        return setStatus('Nothing to move yet: say “put fire on my head”.');
      }
      if (command.places[0] === 'hand') {
        if (from.id && !command.also) setWorn((list) => list.filter((w) => w.id !== from.id));
        await putInHand(from.what, from.what.colors);
        return;
      }
      if (from.where === 'hand' && !command.also) emptyHand();
      if (from.id && !command.also) setWorn((list) => list.filter((w) => w.id !== from.id));
      const { thing, colors, source, size } = from.what;
      // As much bigger or smaller than usual as it was where it comes from.
      const times =
        size / usualSize(source, named?.place ?? (from.where === 'hand' ? 'hand' : (worn.at(-1)?.place ?? 'hand')));
      putOn(command.places, { thing, colors, source, size }, (place) => times * usualSize(source, place));
      setStatus(`${thingLabel(source)} ${onPlaces(command.places)}.`);
    } else if (command.kind === 'swap') {
      const what = await thingFor(command);
      if (!what) return setStatus('No prop by that name yet: say “give me a mug” and I’ll make one.');
      if (!current || current.where === 'hand') await putInHand(what, what.source ? undefined : what.colors);
      else {
        setWorn((list) =>
          list.map((w) => (w.id === current.id ? { ...w, ...what, size: usualSize(what.source, w.place) } : w)),
        );
        latest.current = { where: 'body', at: Date.now() };
        setStatus(`${thingLabel(what.source)} instead.`);
      }
    } else if (command.kind === 'size') {
      const meant = (w: Worn) => (command.places ? isAmong(w.place, command.places) : isMeant(w, command));
      const some = (command.places || isThing(command)) && worn.some(meant);
      if (!some && !current) return setStatus('Nothing to change yet: say “put fire on my head”.');
      if (!some && current?.where === 'hand') setHandSize((s) => clampSize(s * command.by));
      else
        setWorn((list) =>
          list.map((w) =>
            (some ? meant(w) : w.id === current?.id) ? { ...w, size: clampSize(w.size * command.by) } : w,
          ),
        );
      setStatus(command.by > 1 ? 'Bigger.' : 'Smaller.');
    } else if (command.kind === 'color') {
      const colors = fireColors(command.color);
      if (current && isModel(current.what.source)) {
        const other = modelFor(`${command.color} ${modelName(modelBase(current.what.source))}`);
        if (!other) return setStatus(`I don’t have that in ${command.color}.`);
        if (current.where === 'hand') {
          setHeldProp(other);
          setHeldUri(other);
        } else setWorn((list) => list.map((w) => (w.id === current.id ? { ...w, thing: other, source: other } : w)));
        return setStatus(`${modelName(other)[0].toUpperCase()}${modelName(other).slice(1)}.`);
      }
      if (current?.what.source) return setStatus('Only fire and the 3D props can change color.');
      if (current?.where === 'hand') setBallColors(colors);
      else if (current) setWorn((list) => list.map((w) => (w.source ? w : { ...w, colors })));
      else return setStatus('Nothing to color yet: say “give me a fireball”.');
      setStatus(`${command.color[0].toUpperCase()}${command.color.slice(1)} fire.`);
    } else {
      // Off: from the parts named, or the last thing put on.
      const { places } = command;
      if (!places && !current) {
        setFace('bare');
        return setStatus('');
      }
      if (places?.some((p) => /hand/i.test(p)) || (!places && current?.where === 'hand')) emptyHand();
      setWorn((list) =>
        list.filter((w) => (places ? !isAmong(w.place, places) : current?.where === 'hand' || w.id !== current?.id)),
      );
      // A mask is worn on the face, which "off my head" can mean too.
      if (places?.includes('head') && !worn.some((w) => w.place === 'head')) setFace('bare');
      setStatus('');
    }
  }

  // Development: whether each part of the body with something on it is seen.
  const fxPins = stats?.pins ?? '';
  useEffect(() => {
    if (__DEV__ && fxPins) console.log(`[camera fx] pins ${fxPins}`);
  }, [fxPins]);
  // Development: how fast it runs with Plum or anything worn on, every time it is measured (2 s).
  const dressed = [plumOn && (character?.name ?? 'plum'), ...worn.map((w) => w.place)].filter(Boolean).join(' ');
  useEffect(() => {
    if (__DEV__ && dressed && stats)
      console.log(
        `[camera speed] ${dressed}: fps=${Math.round(stats.fps)} longest=${Math.round(stats.longestMs ?? 0)}ms plum=${stats.plum ?? ''} body=${stats.plumBody ?? ''}`,
      );
  }, [dressed, stats]);
  const fxHandLog = stats?.handLog ?? '';
  useEffect(() => {
    if (__DEV__ && fxHandLog) console.log(`[camera fx] ${fxHandLog}`);
  }, [fxHandLog]);
  // Which one to bring into the picture, when nothing else is being said.
  const unseen = fxPins.match(/(\w+):unseen/)?.[1];
  const hint =
    unseen && worn.some((w) => w.place === unseen) ? `Move back a little: I can’t see your ${placeLabel(unseen)}.` : '';

  // For what is worked out a moment after it was said.
  const obeyLatest = useRef(obey);
  useEffect(() => {
    obeyLatest.current = obey;
  });
  // One voice command. Everything comes off the same way: "remove / take off / get rid of …".
  async function obey(command: VoiceCommand, said: string) {
    saidLast.current = said;
    if (command.kind === 'camera') {
      const to = command.to === 'flip' ? (camera === 'front' ? 'back' : 'front') : command.to;
      setCamera(to);
      // Plum needs the front camera's face tracking, and is there again on the way back.
      if (plumOn && to === 'back') setStatus(`${character ? 'Your avatar' : 'Plum'} waits on the selfie camera.`);
      return;
    }
    if (command.kind === 'throw') {
      const lit = worn.findLast((w) => !w.source);
      if (!fireball && lit) {
        await throwFireball();
        setWorn((list) => list.filter((w) => w.id !== lit.id));
        setStatus('');
        return;
      }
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
    if (command.kind === 'make') return make(command);
    if (command.kind === 'cancel') {
      if (!jobs.current.size && !designing) return;
      newAsk();
      setDesigning('');
      dropMaking();
      setStatus('OK, never mind.');
      return;
    }
    if (command.kind === 'avatar') {
      endPrompt();
      if (command.off) return avatarOff();
      if (command.body !== undefined) {
        setPlumBody(command.body);
        if (command.character) return describeAvatar(command.character);
        // With whoever is worn already.
        if (command.plum && !plumOn) wearAvatar(0);
        setStatus(command.body ? 'With the whole body.' : 'Just the head.');
        return;
      }
      if (command.character) return describeAvatar(command.character);
      if (command.painting === -1) return setStatus('No painting yet: add one on the Collection tab.');
      const count = avatars.length;
      if (command.step) return wearAvatar(avatarOn < 0 ? 0 : (avatarOn + command.step + count) % count);
      return wearAvatar(command.plum ? 0 : (command.painting ?? 0) + 1);
    }
    if (command.kind === 'clear') {
      newAsk();
      setDesigning('');
      dropMaking();
      setPlumOn(false);
      setFace('bare');
      emptyHand();
      setWorn([]);
      setStatus('');
      return;
    }
    if (command.kind === 'name') {
      // This one: the painting on the face, the prop just asked for, else the newest prop.
      if (!command.index && paintingOn >= 0 && !it()) {
        setArtworks((current) => current.map((a, i) => (i === paintingOn ? { ...a, name: command.name } : a)));
        return setStatus(`Named “${command.name}”. Say “give me ${command.name}” to wear it.`);
      }
      const uri = command.index ? props[command.index - 1] : it()?.what.source || props.at(-1);
      if (uri && isModel(uri)) return setStatus('That one keeps its name.');
      if (!uri)
        return setStatus(props.length ? 'No prop by that number.' : 'No props yet: add one on the Collection tab.');
      await saveArt(uri, 'fx-props', command.name);
      setNameOf((current) => ({ ...current, [uri]: command.name }));
      setStatus(`Named “${command.name}”. Say “put my ${command.name} on my shoulder”.`);
      return;
    }
    if (
      command.kind === 'pin' ||
      command.kind === 'move' ||
      command.kind === 'unpin' ||
      command.kind === 'swap' ||
      command.kind === 'size' ||
      command.kind === 'color'
    ) {
      await dress(command, said);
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
      endPrompt();
      if (command.effect === 'plum') {
        wearAvatar(0);
      } else if (command.effect === 'fireball') {
        if (command.unnamed) {
          setStatus('No prop by that name yet: say “give me a mug” and I’ll make one.');
          return;
        }
        lightFireball(command.color);
      } else if (command.effect === 'prop') {
        const uri = command.name || command.index ? propMeant(command) : (heldProp ?? props.at(-1));
        if (!uri) {
          setStatus(props.length ? 'No prop by that name or number.' : 'No props yet: add one on the Collection tab.');
        } else if (command.onFace) {
          if (isModel(uri)) putOn(['nose'], { thing: uri, colors: '', source: uri, size: 1 });
          else if (props.includes(uri)) await wear(uri);
          else wearAvatar(artworks.findIndex((a) => a.uri === uri) + 1);
        } else {
          await hold(uri);
          latest.current = { where: 'hand', at: Date.now() };
          setStatus(`Holding ${propLabel(uri)}.`);
        }
      } else if (command.effect === 'mask' && /\bshiv/i.test(said)) {
        // Shiv's fire mask only when he is named.
        setPlumOn(false);
        setFace('shiv');
        setStatus('Shiv’s fire mask is on.');
      } else if (command.effect === 'mask' && /\bmasks?\b/i.test(said) && props.length) {
        // "The mask" means a mask among the props (the parser picks it when one is named so; one
        // still being named is looked for here).
        setStatus('Looking for the mask in your props…');
        const uri = await maskAmongProps();
        if (uri) await wear(uri);
        else setStatus('No mask in your props yet: add one on the Collection tab.');
      } else if (command.effect === 'mask' && /\bmasks?\b/i.test(said)) {
        setStatus('No mask in your props yet: add one on the Collection tab.');
      } else if (command.effect === 'mask') {
        setPlumOn(false);
        setFace('fire');
        setStatus('Fire face on.');
      } else if (command.effect === 'suit' || command.effect === 'shirt') {
        // The real suit goes here.
        setStatus('The suit isn’t ready yet.');
      } else if (command.effect === 'avatar') {
        setStatus('The fire character is gone. Say “give me an avatar”.');
      } else if (command.effect === 'art') {
        setStatus('No painting yet: add one on the Collection tab.');
      }
      return;
    }
    // Off.
    if (command.effect === 'suit' || command.effect === 'shirt' || command.effect === 'avatar') return;
    if (command.effect === 'plum') {
      avatarOff();
    } else if (command.effect === 'fireball') {
      // Every fire, wherever it is.
      setFireball(false);
      setWorn((list) => list.filter((w) => w.source));
      // A saved fireball picture held in the hand is "the fireball" too.
      if (heldProp && /\bfire ?ball/i.test(propLabel(heldProp))) void hold(null);
      setStatus('Fire off.');
    } else if (command.effect === 'prop') {
      // A named or numbered prop comes off wherever it is; "remove the prop" takes off both.
      const meant = propMeant(command);
      const onFace = face === 'prop' && (!meant || isSame(faceProp?.source ?? '', meant));
      const inHand = heldProp !== null && (!meant || isSame(heldProp, meant));
      if (onFace) setFace('bare');
      if (inHand) void hold(null);
      setWorn((list) => list.filter((w) => (meant ? !isSame(w.source, meant) : !w.source)));
      // "Remove the mask" with Shiv's mask on (and a prop called mask elsewhere): the face comes clear.
      if (
        !onFace &&
        !inHand &&
        !(meant && worn.some((w) => isSame(w.source, meant))) &&
        (face === 'shiv' || face === 'prop')
      )
        setFace('bare');
      setStatus(meant ? `${propLabel(meant)} off.` : 'Prop off.');
    } else {
      // "Remove the mask": whatever is on the face comes off, and the person's own face shows.
      setPlumOn(false);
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

  // Leaving the tab ends the take, also one that is only just starting.
  const starting = useRef(false);
  const onScreen = useRef(false);
  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  });
  useFocusEffect(
    useCallback(() => {
      onScreen.current = true;
      return () => {
        onScreen.current = false;
        if (take.current.started && !take.current.stopping) void stopRef.current();
      };
    }, []),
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
    // A second tap, or "action" said while tapping, must not start a second recording over the first.
    if (starting.current || take.current.started) return;
    starting.current = true;
    try {
      const sound = await startRecording();
      if (sound === false) setStatus('Recording without sound: the microphone isn’t available.');
      // Clips stop on their own at 15 seconds.
      take.current = { started: Date.now(), stopping: false, limit: setTimeout(() => void stop(), MAX_SECONDS * 1000) };
      setElapsed(0);
      setRecording(true);
      showCue(true);
      if (!onScreen.current) await stop();
    } catch {
      setStatus('Recording could not start. Try again.');
    } finally {
      starting.current = false;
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
  const wearLatest = useRef(wearAvatar);
  useEffect(() => {
    wearLatest.current = wearAvatar;
  });
  useEffect(() => {
    if (!isFocused || !wearNext) return;
    const at = artworks.findIndex((a) => a.uri === wearNext);
    const timer = setTimeout(() => {
      setWearNext(null);
      if (at >= 0) wearLatest.current(at + 1);
    }, 0);
    return () => clearTimeout(timer);
  }, [isFocused, wearNext, artworks, setWearNext]);

  const showPrompt = !onboarded && isFocused;
  // The next example, while they show. The next recording goes on from there.
  const [example, setExample] = useState(0);
  const showingExamples = recording || showPrompt;
  useEffect(() => {
    if (!showingExamples) return;
    const timer = setInterval(() => setExample((n) => (n + 1) % EXAMPLES.length), EXAMPLE_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [showingExamples]);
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
        accessibilityLabel={`Say: Anima! ${EXAMPLES[example]}.`}
        style={[styles.prompt, { top: window.height * (252 / 852), opacity: cue }]}
      >
        <PromptText words={EXAMPLES[example]} />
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

      {/* Props being made. Not recorded. */}
      {(making.length > 0 || designing !== '') && (
        <View pointerEvents="none" style={[styles.making, { top: insets.top + (voiceDown ? 100 : 48) }]}>
          {designing !== '' && <MakingBar name={`${designing} avatar`} step="designing" />}
          {making.map((m) => (
            <MakingBar key={m.name} name={m.name} step={m.step} />
          ))}
        </View>
      )}

      {/* First time: what to say. */}
      {showPrompt && (
        <Pressable
          onPress={() => {
            endPrompt();
            for (const command of findCommands(EXAMPLES[example], 0, true, thingNames, true, false, paintingNames)
              .commands)
              void obey(command, EXAMPLES[example]);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Say: Anima! ${EXAMPLES[example]}. Or tap to do it.`}
          style={[styles.prompt, { top: window.height * (252 / 852) }]}
        >
          {/* Pink-to-white words, as on the board: the gradient shows through the text. */}
          <PromptText words={EXAMPLES[example]} />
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

      {/* The words being heard; bright with a tick once they are understood. Not in the video. */}
      <Animated.View
        pointerEvents="none"
        style={[styles.statusRow, { top: controlsTop - 96, transform: [{ translateY: drawerY }] }]}
      >
        <HeardWords ref={heard} />
      </Animated.View>

      {status || hint ? (
        <Animated.View style={[styles.statusRow, { top: controlsTop - 40, transform: [{ translateY: drawerY }] }]}>
          <ThemedText type="caption" accessibilityLiveRegion="polite" style={styles.status}>
            {status || hint}
          </ThemedText>
        </Animated.View>
      ) : null}

      {/* The pin, shutter and flip buttons ride on top of the drawer: they go down with it. */}
      <Animated.View
        {...pan.panHandlers}
        style={[styles.controls, { top: controlsTop, transform: [{ translateY: drawerY }] }]}
        pointerEvents="box-none"
      >
        <Pressable
          onPress={() => {
            setPinning((on) => !on);
            setStatus(pinning ? '' : 'Tap the view to pin your prop there.');
          }}
          accessibilityRole="button"
          accessibilityLabel="Pin a prop"
          accessibilityState={{ selected: pinning }}
          style={({ pressed }) => [styles.round, pinning && styles.roundOn, pressed && styles.pressed]}
        >
          {pinning ? null : (
            <ClearGlass style={StyleSheet.absoluteFill}>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)']}
                locations={[0, 0.6]}
                style={StyleSheet.absoluteFill}
              />
            </ClearGlass>
          )}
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
            style={({ pressed }) => [styles.shutter, pressed && styles.pressed]}
          >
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
          onPress={() => setCamera((c) => (c === 'front' ? 'back' : 'front'))}
          disabled={recording}
          accessibilityRole="button"
          accessibilityLabel="Flip camera"
          style={({ pressed }) => [styles.round, pressed && styles.pressed]}
        >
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
        {/* The avatars, then the props, in a row: swipe left and right through them. Tap an avatar to
            wear it (again to take it off), a prop to hold it. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={SLOT_W + SLOT_GAP}
          decelerationRate="fast"
          style={styles.carousel}
          contentContainerStyle={styles.grid}
          accessibilityLabel="Your avatars and props"
        >
          {avatars.map((avatar, i) => (
            <Pressable
              key={avatar.uri}
              onPress={() => (avatarOn === i ? avatarOff() : wearAvatar(i))}
              accessibilityRole="button"
              accessibilityLabel={avatarOn === i ? `Take off ${avatar.name}` : `Wear ${avatar.name}`}
              accessibilityState={{ selected: avatarOn === i }}
              style={[styles.slot, styles.slotFilled, avatarOn === i && styles.slotOn]}
            >
              {'look' in avatar ? (
                <CharacterTile look={avatar.look} />
              ) : (
                <Image source={avatar.source} style={StyleSheet.absoluteFill} contentFit="cover" />
              )}
              <ThemedText style={styles.slotName} numberOfLines={1}>
                {avatar.name}
              </ThemedText>
            </Pressable>
          ))}
          <ModelTiles
            inUse={[heldProp ?? '', ...worn.map((w) => w.source)]}
            style={[styles.slot, styles.slotFilled]}
            styleOn={styles.slotOn}
            onPick={pickModel}
          />
          {props.map((uri, i) => {
            const held = heldProp === uri;
            return (
              <Pressable
                key={uri}
                onPress={() => void hold(held ? null : uri)}
                accessibilityRole="button"
                accessibilityLabel={held ? `Put down prop ${i + 1}` : `Hold prop ${i + 1}`}
                accessibilityState={{ selected: held }}
                style={[styles.slot, styles.slotFilled, held && styles.slotOn]}
              >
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

// "Say: 'Anima! Give me a fireball'" in the board's pink-to-white gradient, bottom to top.
function PromptText({ words }: { words: string }) {
  const all = words.split(' '),
    half = Math.ceil(all.length / 2);
  const lines = ['Say:', '“Anima!', all.slice(0, half).join(' '), `${all.slice(half).join(' ')}”`];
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
  making: {
    position: 'absolute',
    alignSelf: 'center',
    gap: 8,
  },
  voiceDown: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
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
  // What to call an avatar, on its picture.
  slotName: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 7,
    fontSize: 11,
    lineHeight: 14,
    fontFamily: DisplayFont,
    color: ON_DARK,
    textTransform: 'capitalize',
    textShadowColor: 'rgba(0, 0, 0, 0.7)',
    textShadowOffset: { width: 0, height: 0.5 },
    textShadowRadius: 3,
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
