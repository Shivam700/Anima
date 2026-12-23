import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { makeReal, saveVideo, type MakeRealProgress } from '@/ar/make-real';
import { reportStats, reportTake } from '@/fx/dev-report';
import { fireColors } from '@/fx/fire-colors';
import { useFxScene } from '@/fx/fx-scene';
import { listSavedArt, listSavedEntries, saveArt } from '@/fx/saved-art';
import { carryUsed, findCommands, type VoiceCommand } from '@/fx/voice-commands';
import { useStudio } from '@/state/studio';
import type { FxEffect } from '../../modules/ar-camera';

const ON_DARK = '#FFFFFF';
const CHIP = 'rgba(30, 30, 30, 0.55)';
const ACCENT = '#FFD60A';
const RED = '#FF3B30';
const MAX_SECONDS = 15;

const REAL_SUIT_PROMPT =
  'The person is wearing a flat, painted-on pattern. Re-render it as a real, tailored full-body suit (fitted ' +
  'jacket and trousers) made of fabric printed with the same pattern and colours, with realistic cloth folds, ' +
  'seams, stitching, shading and lighting that move naturally with the body. Keep the person\'s face, hair, ' +
  'glasses, hands, pose, motion, anything held in their hand, and the room exactly the same.';

const EFFECTS: { id: FxEffect; label: string; hint: string }[] = [
  { id: 'mask', label: 'Fire mask', hint: 'Look at the camera' },
  { id: 'fireball', label: 'Fireball', hint: 'Raise your hand to hold it' },
  { id: 'suit', label: 'Art suit', hint: 'Step back so the body shows' },
];
// Worn on the face / held in the hand: one of each at a time.
const LABELS: Record<FxEffect, string> = { mask: 'Fire mask', fireball: 'Fireball', headfire: 'Fire on the head', shirt: 'Shirt', suit: 'Art suit', art: 'Your art', prop: 'Your prop', avatar: 'Fire character', plum: 'Plum', plumbody: 'Plum’s body' };
const FACE: FxEffect[] = ['mask', 'art'];
const HAND: FxEffect[] = ['fireball', 'headfire', 'prop'];
const BODY: FxEffect[] = ['suit'];
const sameSpot = (a: FxEffect, b: FxEffect) =>
  [FACE, HAND, BODY].some((spot) => spot.includes(a) && spot.includes(b));

// Live FX: the front camera with effects that follow you, drawn on the phone in real time
// (no network): a fire mask on your face and a fireball in your hand. Hands-free by voice:
// "Anima, fire mask", "Anima, fireball", "Anima, action" (3-2-1, then records), "Anima, cut"
// (stops and saves to Photos). The buttons do the same. Artwork added in the Character tab can be
// worn as a mask too ("Your art" / "Anima, my art").
export default function FxScreen() {
  const insets = useSafeAreaInsets();
  const { artworks, props: studioProps } = useStudio();
  // Sent from the Artwork screen's "Use in Live FX": a saved file to hold or wear straight away.
  const sent = useLocalSearchParams<{ prop?: string; art?: string; test?: string }>();
  const [on, setOn] = useState<FxEffect[]>([]);
  // Props held in the hand (Jamie's Props tab, saved so they stay between launches).
  // Each with its name ("red fireball") when it was made by Describe, for voice.
  const [propEntries, setPropEntries] = useState<{ uri: string; name: string }[]>([]);
  const props = useMemo(() => propEntries.map((e) => e.uri), [propEntries]);
  const propNames = useRef<string[]>([]);
  useEffect(() => {
    propNames.current = propEntries.map((e) => e.name);
  }, [propEntries]);
  const [propIndex, setPropIndex] = useState(0);
  // The fireball's colours, when a colour was asked for ("a blue fireball").
  const [ballColors, setBallColors] = useState('');
  const propUri = props.length ? props[propIndex % props.length] : undefined;
  // Carried things hang from the hand (arm down) instead of sitting in a raised palm.
  const propName = propEntries.length ? propEntries[propIndex % propEntries.length]?.name ?? '' : '';
  const hangs = /\b(\w*bags?|purses?|handbags?|totes?|satchels?|lanterns?|buckets?|baskets?|briefcases?|suitcases?|cages?|pails?)\b/i.test(propName);
  const heldUri = propUri && hangs ? `${propUri}#hang` : propUri;
  const loadProps = async () => {
    const entries = await listSavedEntries('fx-props').catch(() => [] as { uri: string; name: string }[]);
    setPropEntries(entries);
    return entries.map((e) => e.uri);
  };
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const uri of studioProps) await saveArt(uri, 'fx-props').catch(() => {});
      if (!alive) return;
      const list = await loadProps();
      // Matched by file name: the path can come back spelled differently through the router.
      const sentName = sent.prop?.split('/').pop();
      const at = sentName ? list.findIndex((u) => u.split('/').pop() === sentName) : -1;
      if (at >= 0) {
        setPropIndex(at);
        setOn((current) => [...current.filter((x) => !HAND.includes(x)), 'prop']);
      }
    })();
    return () => {
      alive = false;
    };
  }, [studioProps, sent.prop]);
  // Saved artwork (kept between app launches), including copies of the Character tab's artwork.
  const [arts, setArts] = useState<string[]>([]);
  const [artIndex, setArtIndex] = useState(0);
  // A prop worn on the face ("put the prop on my face"): shown by the face art effect instead.
  const [faceProp, setFaceProp] = useState<string | null>(null);
  const savedArtUri = arts.length ? arts[artIndex % arts.length] : undefined;
  const artUri = faceProp ?? savedArtUri;
  // What the T-shirt and the art suit wear: the user's art (when there is some) or the fire artwork.
  const [shirtSource, setShirtSource] = useState<'fire' | 'art' | null>(null);
  const shirtArt = (shirtSource ?? (savedArtUri ? 'art' : 'fire')) === 'art' && savedArtUri ? savedArtUri : '';
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const art of artworks) await saveArt(art.uri).catch(() => {});
      const list = await listSavedArt().catch(() => [] as string[]);
      if (!alive) return;
      setArts(list);
      const at = sent.art ? list.indexOf(sent.art) : -1;
      if (at >= 0) {
        setFaceProp(null);
        setArtIndex(at);
        setOn((current) => [...current.filter((x) => !FACE.includes(x)), 'art']);
      }
    })();
    return () => {
      alive = false;
    };
  }, [artworks, sent.art]);
  const options = useMemo(() => {
    const list: { id: FxEffect; label: string; hint: string }[] = [...EFFECTS];
    if (faceProp) list.push({ id: 'art', label: 'Prop on face', hint: 'Look at the camera' });
    else if (arts.length)
      list.push({
        id: 'art',
        label: arts.length > 1 ? `Your art ${(artIndex % arts.length) + 1}/${arts.length}` : 'Your art',
        hint: 'Look at the camera',
      });
    if (props.length)
      list.push({
        id: 'prop',
        label: props.length > 1 ? `Your prop ${(propIndex % props.length) + 1}/${props.length}` : 'Your prop',
        hint: 'Raise your hand to hold it',
      });
    return list;
  }, [arts.length, artIndex, props.length, propIndex, faceProp]);
  // 'front': on you (selfie). 'back': on the person in front of the phone. Switchable mid-recording.
  const [camera, setCamera] = useState<'front' | 'back'>('front');
  // What the last voice command or camera switch did, shown under what was heard (and reported).
  const [did, setDid] = useState('');
  const didSinceReport = useRef('');
  const showDid = (text: string) => {
    setDid(text);
    didSinceReport.current = didSinceReport.current ? `${didSinceReport.current} | ${text}` : text;
  };
  const switchCamera = (to: 'front' | 'back') => {
    setCamera(to);
    showDid(to === 'back' ? 'Back camera' : 'Front camera');
  };
  const flip = () => switchCamera(camera === 'front' ? 'back' : 'front');
  // Dev self-test (anima://fx?test=prop, only with the dev reports on): does what Artwork's
  // Describe + "Use in Live FX" do, so the whole path can be checked without tapping the phone.
  useEffect(() => {
    if (sent.test !== 'prop' || process.env.EXPO_PUBLIC_FX_REPORT !== '1') return;
    const api = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ?? '';
    void (async () => {
      try {
        const response = await fetch(`${api}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'a red sword', kind: 'props' }),
        });
        const result = (await response.json()) as { uri?: string; error?: string };
        if (!result.uri) throw new Error(result.error ?? `status ${response.status}`);
        const saved = await saveArt(result.uri, 'fx-props');
        didSinceReport.current = 'self-test: prop made and saved';
        router.setParams({ prop: saved, test: undefined });
      } catch (error) {
        didSinceReport.current = `self-test failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    })();
  }, [sent.test]);
  const [session] = useState(() => Math.random().toString(36).slice(2, 10));
  const effects = useMemo(() => options.filter((e) => on.includes(e.id)).map((e) => e.id), [on, options]);
  const heardSinceReport = useRef('');
  const [voiceOn, setVoiceOn] = useState(true);
  const [voiceState, setVoiceState] = useState('off');
  const [heard, setHeard] = useState('');
  const [countdown, setCountdown] = useState<number | null>(null);
  const transcript = useRef({ segment: -1, used: 0, text: '' });
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Reads what has been said, finished phrases only unless the speaker has paused (`settled`).
  const lastCommand = useRef({ key: '', at: 0 });
  const readCommands = (settled: boolean) => {
    const t = transcript.current;
    const found = findCommands(t.text, t.used, settled, propNames.current);
    t.used = found.used;
    found.commands.forEach((command) => {
      // A rewritten transcript can bring back a command already done: once is enough.
      const key = JSON.stringify(command), now = Date.now();
      if (key === lastCommand.current.key && now - lastCommand.current.at < 4000) return;
      lastCommand.current = { key, at: now };
      onCommand.current(command);
    });
  };
  const onCommand = useRef<(command: VoiceCommand) => void>(() => {});
  const { scene, supported, stats, throwFireball, startRecording, stopRecording } = useFxScene(
    effects,
    (s) => {
      reportStats(session, effects, s, heardSinceReport.current || undefined, didSinceReport.current || undefined);
      heardSinceReport.current = '';
      didSinceReport.current = '';
    },
    {
      listening: voiceOn,
      onState: setVoiceState,
      onText: (text, segment) => {
        if (segment !== transcript.current.segment) {
          // A new stretch of speech: finish reading the last one first.
          readCommands(true);
          transcript.current = { segment, used: 0, text: '' };
        }
        // The recognizer re-sends the same words (often while recording): only new words count, or
        // the pause below would never come.
        if (text === transcript.current.text) return;
        const t = transcript.current;
        t.used = carryUsed(t.text, t.used, text);
        t.text = text;
        setHeard(text.split(' ').slice(-6).join(' '));
        heardSinceReport.current = text;
        readCommands(false);
        // Once no new words come for 0.7 s, the last phrase is complete.
        if (settleTimer.current) clearTimeout(settleTimer.current);
        settleTimer.current = setTimeout(() => readCommands(true), 700);
      },
    },
    artUri,
    shirtArt,
    heldUri,
    camera,
    ballColors,
  );
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  // Optional, after a take with the suit on: an AI video model re-renders the flat flame print as a
  // real suit (about a minute, about $0.45 of fal credit for a 15 s take). The original stays saved.
  const [suitTake, setSuitTake] = useState<{ uri: string; from: number; to: number } | null>(null);
  const [realStep, setRealStep] = useState<MakeRealProgress | null>(null);
  // When the suit was on during the take (seconds from its start): only that part is made real.
  const takeStart = useRef(0);
  const suitFrom = useRef<number | null>(null);
  const suitTo = useRef<number | null>(null);
  useEffect(() => {
    if (!recording) return;
    const at = (Date.now() - takeStart.current) / 1000;
    if (on.includes('suit')) {
      // Shown a moment after it is asked for.
      if (suitFrom.current === null) suitFrom.current = at + 0.3;
      suitTo.current = null;
    } else if (suitFrom.current !== null && suitTo.current === null) {
      suitTo.current = at;
    }
  }, [on, recording]);
  const stopping = useRef(false);

  // Returns false when the effect can't be used yet (no art / prop picked).
  const turnOn = (id: FxEffect) => {
    if (id === 'art' && !arts.length && !faceProp) {
      setMessage('Tap "+ Art" to pick a picture to wear');
      return false;
    }
    if (id === 'prop' && !props.length) {
      setMessage('Tap "+ Prop" to pick something to hold');
      return false;
    }
    setOn((list) => (list.includes(id) ? list : [...list.filter((x) => !sameSpot(id, x)), id]));
    return true;
  };
  // Pick a picture from Photos to hold, keep it, and hold it right away.
  const addProp = async () => {
    if (recording) return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (result.canceled || !result.assets[0]) return;
    try {
      const saved = await saveArt(result.assets[0].uri, 'fx-props');
      const list = await loadProps();
      setPropIndex(Math.max(0, list.indexOf(saved)));
      setOn((current) => [...current.filter((x) => !HAND.includes(x)), 'prop']);
      setMessage(null);
    } catch {
      setMessage('That picture could not be saved. Try another one.');
    }
  };

  // Pick a picture from Photos, keep it, and wear it right away.
  const addArt = async () => {
    if (recording) return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (result.canceled || !result.assets[0]) return;
    try {
      const saved = await saveArt(result.assets[0].uri);
      const list = await listSavedArt();
      setArts(list);
      setArtIndex(Math.max(0, list.indexOf(saved)));
      setFaceProp(null);
      setOn((current) => [...current.filter((x) => !FACE.includes(x)), 'art']);
      setMessage(null);
    } catch {
      setMessage('That picture could not be saved. Try another one.');
    }
  };

  // Where a picked prop goes: held in the hand, or worn on the face.
  const [propPlace, setPropPlace] = useState<'hand' | 'face'>('hand');
  const usingProp = (i: number) =>
    propPlace === 'hand'
      ? on.includes('prop') && propIndex % props.length === i
      : on.includes('art') && faceProp !== null && faceProp === props[i];
  const placeProp = (i: number, place: 'hand' | 'face') => {
    setPropIndex(i);
    setPropPlace(place);
    setMessage(null);
    if (place === 'face') {
      setFaceProp(props[i]);
      setOn((list) => [...list.filter((x) => !FACE.includes(x) && x !== 'prop'), 'art']);
    } else {
      setFaceProp(null);
      setOn((list) => [...list.filter((x) => !HAND.includes(x) && !(x === 'art' && faceProp)), 'prop']);
    }
  };
  // Tapping a prop's picture puts it where the switch says; tapping the one in use takes it off.
  const holdProp = (i: number) => {
    if (recording) return;
    if (usingProp(i)) {
      if (propPlace === 'face') setFaceProp(null);
      return setOn((list) => list.filter((x) => x !== (propPlace === 'hand' ? 'prop' : 'art')));
    }
    placeProp(i, propPlace);
  };
  // The switch moves the prop in use (if any) to the hand or the face.
  const switchPlace = (place: 'hand' | 'face') => {
    if (recording || place === propPlace) return;
    const inUse = propPlace === 'hand' ? on.includes('prop') : on.includes('art') && faceProp !== null;
    if (inUse) placeProp(propIndex % props.length, place);
    else setPropPlace(place);
  };

  const toggle = (id: FxEffect) => {
    if (recording) return;
    if (!on.includes(id)) return turnOn(id);
    if (id === 'art' && faceProp) {
      setFaceProp(null);
      return setOn((list) => list.filter((x) => x !== 'art'));
    }
    // With several artworks, "Your art" steps through them before turning off.
    if (id === 'art' && artIndex % arts.length < arts.length - 1) return setArtIndex((i) => i + 1);
    if (id === 'art') setArtIndex(0);
    if (id === 'prop' && propIndex % props.length < props.length - 1) return setPropIndex((i) => i + 1);
    if (id === 'prop') setPropIndex(0);
    setOn((list) => list.filter((x) => x !== id));
  };

  const stop = useCallback(async () => {
    if (stopping.current) return;
    stopping.current = true;
    setRecording(false);
    try {
      const uri = await stopRecording();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      void reportTake(session, uri);
      const { granted } = await requestPermissionsAsync(true);
      if (!granted) {
        setMessage('Allow Photos access in Settings to save your video.');
        return;
      }
      await Asset.create(uri);
      setMessage('Saved to Photos');
      if (suitFrom.current !== null) {
        setSuitTake({ uri, from: suitFrom.current, to: suitTo.current ?? (Date.now() - takeStart.current) / 1000 });
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Recording failed.');
    } finally {
      stopping.current = false;
    }
  }, [stopRecording, session]);

  const toggleRecording = async () => {
    if (recording) return stop();
    if (realStep) return;
    setMessage(null);
    setSuitTake(null);
    try {
      await startRecording();
      takeStart.current = Date.now();
      suitFrom.current = on.includes('suit') ? 0 : null;
      suitTo.current = null;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setElapsed(0);
      setRecording(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Recording could not start.');
    }
  };

  // 3-2-1, then record (started by "Anima, action"). "Anima, cut" during the count cancels it.
  const countdownTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const startNow = useRef(toggleRecording);
  const cancelCountdown = () => {
    countdownTimers.current.forEach(clearTimeout);
    countdownTimers.current = [];
    setCountdown(null);
  };
  const startCountdown = () => {
    cancelCountdown();
    setCountdown(3);
    void Haptics.selectionAsync();
    countdownTimers.current = [
      setTimeout(() => (setCountdown(2), void Haptics.selectionAsync()), 1000),
      setTimeout(() => (setCountdown(1), void Haptics.selectionAsync()), 2000),
      setTimeout(() => {
        countdownTimers.current = [];
        setCountdown(null);
        void startNow.current();
      }, 3000),
    ];
  };
  useEffect(
    () => () => {
      countdownTimers.current.forEach(clearTimeout);
      if (settleTimer.current) clearTimeout(settleTimer.current);
    },
    [],
  );

  useEffect(() => {
    startNow.current = toggleRecording;
    onCommand.current = (command) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const name = (id: FxEffect) => LABELS[id];
      if (command.kind === 'on' && command.effect === 'shirt') {
        showDid('Shirt was removed');
      } else if (command.kind === 'on' && command.effect === 'prop' && (command.name || command.index)) {
        // "Hold my red fireball" / "put prop 1 on my face": that prop, in the hand (or on the face).
        // By number, or the newest prop with that name.
        const at = command.index ? command.index - 1 : propEntries.map((e) => e.name).lastIndexOf(command.name ?? '');
        if (at < 0 || at >= propEntries.length) return;
        const label = command.name || propEntries[at].name || `prop ${at + 1}`;
        if (command.camera) setCamera(command.camera);
        placeProp(at, command.onFace ? 'face' : 'hand');
        showDid(command.onFace ? `${label} on face` : `Holding ${label}`);
      } else if (command.kind === 'on' && command.effect === 'prop' && command.onFace) {
        if (!propUri) {
          showDid('No prop yet: tap "+ Prop"');
        } else {
          setFaceProp(propUri);
          setOn((list) => [...list.filter((x) => !FACE.includes(x)), 'art']);
          if (command.camera) setCamera(command.camera);
          showDid('Prop on face');
        }
      } else if (command.kind === 'on') {
        if (command.effect === 'art') setFaceProp(null);
        if (command.effect === 'fireball' || command.effect === 'headfire') setBallColors(fireColors(command.color));
        if (BODY.includes(command.effect) && command.source) setShirtSource(command.source);
        const ok = turnOn(command.effect);
        if (command.camera) setCamera(command.camera);
        const where = command.camera && command.camera !== camera ? ` · ${command.camera} camera` : '';
        showDid(ok ? `${name(command.effect)} on${where}` : `No ${name(command.effect).toLowerCase()} yet: tap "+ ${command.effect === 'prop' ? 'Prop' : 'Art'}"`);
      } else if (command.kind === 'off') {
        if (command.effect === 'art' || command.effect === 'prop') setFaceProp(null);
        if (command.effect === 'prop') setOn((list) => list.filter((x) => x !== 'art' || !faceProp));
        setOn((list) => list.filter((x) => x !== command.effect));
        showDid(`${name(command.effect)} off`);
      } else if (command.kind === 'clear') {
        setOn([]);
        showDid('Everything off');
      } else if (command.kind === 'pin' && command.fire && command.places.includes('head')) {
        setBallColors(fireColors(command.color));
        turnOn('headfire');
        switchCamera('front');
        showDid('Fire on the head');
      } else if (command.kind === 'unpin') {
        setOn((list) => list.filter((x) => (command.places ? x !== 'headfire' : !HAND.includes(x))));
        showDid('Off');
      } else if (command.kind === 'pin' || command.kind === 'move' || command.kind === 'swap' || command.kind === 'size') {
        if (!('late' in command && command.late)) showDid('The Camera tab does that');
      } else if (command.kind === 'name') {
        showDid('Name props on the Camera tab');
      } else if (command.kind === 'color') {
        setBallColors(fireColors(command.color));
      } else if (command.kind === 'throw') {
        if (!on.includes('fireball') && !on.includes('headfire')) {
          showDid('No fireball to throw yet');
          return;
        }
        void throwFireball().then(() => setOn((list) => list.filter((x) => x !== 'fireball' && x !== 'headfire')));
        showDid('Fireball thrown');
      } else if (command.kind === 'camera') {
        if (command.to === 'flip') flip();
        else switchCamera(command.to);
      } else if (command.kind === 'action') {
        if (!recording && countdown === null) startCountdown();
      } else if (command.kind === 'cut') {
        if (countdown !== null) cancelCountdown();
        else if (recording) void stop();
      }
    };
  });

  const close = () => (router.canGoBack() ? router.back() : router.replace('/camera'));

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

  const makeSuitReal = async () => {
    if (!suitTake || realStep) return;
    setMessage(null);
    try {
      const uri = await makeReal(suitTake.uri, setRealStep, REAL_SUIT_PROMPT, suitTake);
      setRealStep(null);
      setSuitTake(null);
      setMessage((await saveVideo(uri)) === 'saved' ? 'Real suit video saved to Photos' : 'Allow Photos access in Settings to save it.');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      setRealStep(null);
      setMessage(error instanceof Error ? error.message : 'Making it real failed. Try again.');
    }
  };

  const hint = !supported && camera === 'front'
    ? 'Live FX needs an iPhone with Face ID.'
    : countdown !== null
      ? 'Get ready'
      : recording
      ? `Tap to stop · ${Math.max(0, Math.ceil(MAX_SECONDS - elapsed))}s`
      : message
        ? message
        : on.includes('art') && stats?.art.startsWith('failed')
          ? `Your art couldn't be used (${stats.art.slice(8)})`
        : on.length === 0
          ? camera === 'back' ? 'Back camera · pick an effect or say one' : 'Pick an effect or say one'
          : camera === 'back' && on.some((e) => FACE.includes(e)) && stats?.camera === 'back'
            ? stats.faceFrames > 0
              ? 'Face found'
              : 'Looking for a face: point at it, a little closer'
          : options
              .filter((e) => on.includes(e.id))
              .map((e) => (camera === 'back' && e.hint === 'Look at the camera' ? "Point at someone's face" : e.hint))
              .filter((h, i, all) => all.indexOf(h) === i)
              .join(' · ');

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      {scene}

      <View
        style={[styles.overlay, { paddingTop: insets.top + Spacing.two, paddingBottom: insets.bottom + Spacing.four }]}
        pointerEvents="box-none">
        <View style={styles.top} pointerEvents="box-none">
          <Pressable
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Close Live FX"
            style={styles.round}>
            <Icon name="close" color={ON_DARK} />
          </Pressable>
          {process.env.EXPO_PUBLIC_FX_REPORT === '1' && stats && (
            <View style={styles.chip} pointerEvents="none">
              <ThemedText style={styles.small}>
                {Math.round(stats.fps)} fps
                {on.includes('fireball') ? ` · hand ${Math.round(stats.handsPerSecond)}/s · ${Math.round(stats.visionMs)} ms` : ''}
              </ThemedText>
            </View>
          )}
          <View style={styles.topRight}>
            <Pressable
              onPress={flip}
              accessibilityRole="button"
              accessibilityLabel={camera === 'front' ? 'Use the back camera' : 'Use the front camera'}
              style={styles.round}>
              <Icon name="flip" color={ON_DARK} />
            </Pressable>
            <Pressable
              onPress={() => setVoiceOn((v) => !v)}
              accessibilityRole="switch"
              accessibilityLabel="Voice commands"
              accessibilityState={{ checked: voiceOn }}
              style={[styles.round, voiceOn && styles.roundOn]}>
              <Icon name={voiceOn ? 'mic' : 'micOff'} color={voiceOn ? '#000000' : ON_DARK} />
            </Pressable>
          </View>
        </View>

        {voiceOn && (
          <View style={styles.voice} pointerEvents="none">
            <ThemedText style={styles.small}>
              {voiceState.startsWith('listening')
                ? `Say "Put fire on my face"${propEntries.some((e) => e.name) ? ` · "Hold my ${propEntries.filter((e) => e.name).at(-1)?.name}"` : ''} · "Put ${arts.length ? 'my art' : 'fire'} on their face" · "Switch camera" · "Anima, action" · "Anima, cut"`
                : voiceState === 'denied'
                  ? 'Allow the microphone and speech recognition in Settings for voice commands'
                  : voiceState === 'off'
                    ? 'Starting voice commands…'
                    : `Voice commands: ${voiceState}`}
            </ThemedText>
            {heard !== '' && <ThemedText style={styles.heard}>“{heard}”</ThemedText>}
            {did !== '' && <ThemedText style={styles.did}>✓ {did}</ThemedText>}
          </View>
        )}

        {countdown !== null && countdown > 0 && (
          <View style={styles.countdown} pointerEvents="none">
            <ThemedText style={styles.countdownText}>{countdown}</ThemedText>
          </View>
        )}

        <View style={styles.bottom} pointerEvents="box-none">
          <View style={[styles.chip, recording && styles.chipRecording]} pointerEvents="none">
            <ThemedText style={styles.chipText} accessibilityLiveRegion="polite">
              {hint}
            </ThemedText>
          </View>

          {suitTake && !recording ? (
            <Pressable
              onPress={makeSuitReal}
              disabled={realStep !== null}
              accessibilityRole="button"
              style={[styles.chip, styles.realButton]}>
              <ThemedText style={styles.realText}>
                {realStep === null
                  ? '✨ Make the suit real (AI, ~1 min)'
                  : realStep === 'uploading'
                    ? 'Sending the video…'
                    : realStep === 'queued'
                      ? 'Waiting for the AI…'
                      : 'Making it real… about a minute'}
              </ThemedText>
            </Pressable>
          ) : null}

          {supported || camera === 'back' ? (
            <Pressable
              onPress={toggleRecording}
              accessibilityRole="button"
              accessibilityLabel={recording ? 'Stop recording' : 'Record'}
              accessibilityHint={`Films up to ${MAX_SECONDS} seconds with your effects and saves it to Photos`}
              style={[styles.shutter, recording && styles.shutterRecording]}>
              <View style={[styles.shutterDot, recording && styles.shutterDotOn]} />
            </Pressable>
          ) : (
            <View style={styles.shutterSpace} />
          )}

          {props.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={[styles.propRow, recording && styles.hidden]}
              contentContainerStyle={styles.propRowContent}
              pointerEvents={recording ? 'none' : 'auto'}>
              <View style={styles.placeSwitch} accessibilityRole="radiogroup">
                {(['hand', 'face'] as const).map((place) => (
                  <Pressable
                    key={place}
                    onPress={() => switchPlace(place)}
                    accessibilityRole="radio"
                    accessibilityLabel={place === 'hand' ? 'Props in the hand' : 'Props on the face'}
                    accessibilityState={{ checked: propPlace === place }}
                    style={[styles.placeOption, propPlace === place && styles.placeOptionOn]}>
                    <ThemedText style={[styles.propName, propPlace === place && styles.optionTextOn]}>
                      {place === 'hand' ? 'Hand' : 'Face'}
                    </ThemedText>
                  </Pressable>
                ))}
              </View>
              {/* Newest first, so a prop just made is in view. */}
              {propEntries.map((entry, i) => ({ entry, i })).reverse().map(({ entry, i }) => {
                const holding = usingProp(i);
                return (
                  <Pressable
                    key={entry.uri}
                    onPress={() => holdProp(i)}
                    accessibilityRole="button"
                    accessibilityLabel={`${propPlace === 'hand' ? 'Hold' : 'Wear'} ${entry.name || `prop ${i + 1}`}`}
                    accessibilityState={{ selected: holding }}
                    style={styles.propItem}>
                    <View style={[styles.propThumb, holding && styles.propThumbOn]}>
                      <Image source={{ uri: entry.uri }} style={StyleSheet.absoluteFill} contentFit="contain" />
                    </View>
                    <ThemedText style={styles.propName} numberOfLines={1}>
                      {entry.name || `Prop ${i + 1}`}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          <View style={[styles.picker, recording && styles.hidden]} pointerEvents={recording ? 'none' : 'auto'}>
            {/* Props are picked from the pictures above. */}
            {options.filter((option) => option.id !== 'prop').map((option) => {
              const selected = on.includes(option.id);
              return (
                <Pressable
                  key={option.id}
                  onPress={() => toggle(option.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  style={[styles.option, selected && styles.optionOn]}>
                  <ThemedText style={[styles.chipText, selected && styles.optionTextOn]}>{option.label}</ThemedText>
                </Pressable>
              );
            })}
            <Pressable
              onPress={addArt}
              accessibilityRole="button"
              accessibilityLabel="Add art to wear"
              style={styles.option}>
              <ThemedText style={styles.chipText}>+ Art</ThemedText>
            </Pressable>
            <Pressable
              onPress={addProp}
              accessibilityRole="button"
              accessibilityLabel="Add a prop to hold"
              style={styles.option}>
              <ThemedText style={styles.chipText}>+ Prop</ThemedText>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' },
  overlay: { ...StyleSheet.absoluteFill, justifyContent: 'space-between', paddingHorizontal: Spacing.four },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: CHIP,
  },
  chip: {
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    borderRadius: 999,
    backgroundColor: CHIP,
  },
  chipRecording: { backgroundColor: RED },
  realButton: { marginTop: Spacing.two, backgroundColor: '#FFD60A' },
  realText: { color: '#000', fontWeight: '600' },
  chipText: { color: ON_DARK },
  small: { color: ON_DARK, fontSize: 13 },
  roundOn: { backgroundColor: ACCENT },
  topRight: { flexDirection: 'row', gap: Spacing.two },
  did: { color: '#7CFC8A', fontSize: 13, textAlign: 'center' },
  voice: {
    position: 'absolute',
    alignSelf: 'center',
    top: 110,
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: 16,
    backgroundColor: CHIP,
  },
  heard: { color: ACCENT, fontSize: 13 },
  countdown: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  countdownText: { color: ON_DARK, fontSize: 140, lineHeight: 150, fontWeight: '800' },
  bottom: { alignItems: 'center', gap: Spacing.three },
  propRow: { flexGrow: 0, alignSelf: 'stretch' },
  placeSwitch: { justifyContent: 'center', gap: 4 },
  placeOption: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: CHIP, alignItems: 'center' },
  placeOptionOn: { backgroundColor: ACCENT },
  propRowContent: { gap: Spacing.two, paddingHorizontal: Spacing.one, justifyContent: 'center', flexGrow: 1 },
  propItem: { width: 64, alignItems: 'center', gap: 2 },
  propThumb: {
    width: 56,
    height: 56,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: CHIP,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  propThumbOn: { borderColor: ACCENT, borderWidth: 3 },
  propName: { color: ON_DARK, fontSize: 11, lineHeight: 14 },
  picker: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: Spacing.two },
  option: { paddingHorizontal: Spacing.four, paddingVertical: Spacing.two, borderRadius: 999, backgroundColor: CHIP },
  optionOn: { backgroundColor: ACCENT },
  optionTextOn: { color: '#000000' },
  shutter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: ON_DARK,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterRecording: { borderColor: RED },
  shutterSpace: { width: 76, height: 76 },
  shutterDot: { width: 58, height: 58, borderRadius: 29, backgroundColor: RED },
  shutterDotOn: { width: 28, height: 28, borderRadius: 6 },
  hidden: { opacity: 0 },
});
