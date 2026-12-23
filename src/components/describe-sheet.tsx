import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { canDictate, startDictation } from '@/components/dictation';
import { Icon } from '@/components/icon';
import { ThemedText } from '@/components/themed-text';
import { BOX, INK } from '@/components/wire';
import { listSavedArt, namesOf, removeArt, saveArt } from '@/fx/saved-art';
import { cutOutOnPhone } from '@/props/cut-out';
import { useStudio } from '@/state/studio';
import { Gutter, Spacing } from '@/constants/theme';

// The Expo server on the Mac (a release build has no origin of its own for relative /api links).
const API = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ?? '';

export type DescribeKind = 'character' | 'props' | 'set';

const COPY: Record<DescribeKind, { title: string; placeholder: string }> = {
  character: {
    title: 'Describe a character',
    placeholder: 'A tall knight in patchwork armour, painted in watercolour…',
  },
  props: {
    title: 'Describe a prop',
    placeholder: 'A brass lantern with a cracked green glass panel…',
  },
  set: {
    title: 'Describe a set',
    placeholder: 'A rainy neon alley at night, seen from street level…',
  },
};

const MUTED = '#8E8E93';

// A style picture for the server: at most 1024 pixels wide, as a JPEG data: URI.
async function referenceData(uri: string) {
  try {
    const context = ImageManipulator.manipulate(uri, { maxWidth: 2048, maxHeight: 2048 });
    context.resize({ width: 1024, height: null });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
    if (saved.base64) return `data:image/jpeg;base64,${saved.base64}`;
  } catch {
    // Falls through: a picture that is already a data: URI (a drawing made here) goes as it is.
  }
  if (uri.startsWith('data:image/')) return uri;
  throw new Error('That picture could not be read.');
}

// Asks the image service to draw what was described. A prop is kept for Live FX straight away,
// with its name ("red fireball") for voice. Returns the picture.
export async function makeDescribed(prompt: string, kind: DescribeKind, reference?: string | null) {
  const response = await fetch(`${API}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, kind, reference: reference ? await referenceData(reference) : undefined }),
  });
  const result = (await response.json().catch(() => ({}))) as { uri?: string; name?: string; error?: string };
  if (!response.ok || !result.uri) throw new DescribeError(result.error ?? 'The image could not be made. Try again.');
  if (kind === 'props') await saveArt(result.uri, 'fx-props', result.name || undefined).catch(() => {});
  return result.uri;
}

// Cleans up a photo for use as a prop: only the object is kept. Cut out on the phone; the image
// service is asked only when the phone finds no object. Kept for the camera straight away. Returns
// the clean picture and its name ('' until it is named).
export async function cleanUpProp(uri: string) {
  const cut = await cutOutOnPhone(uri);
  if (cut) {
    await saveArt(cut, 'fx-props').catch(() => {});
    return { uri: cut, name: '' };
  }
  const response = await fetch(`${API}/api/cutout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: await referenceData(uri) }),
  });
  const result = (await response.json().catch(() => ({}))) as { uri?: string; name?: string; error?: string };
  if (!response.ok || !result.uri) throw new DescribeError(result.error ?? 'The photo could not be cleaned up.');
  await saveArt(result.uri, 'fx-props', result.name || undefined).catch(() => {});
  return { uri: result.uri, name: result.name ?? '' };
}

// Names a prop that has no name yet ("mask"), for voice, and remembers it. '' when it can't.
// One request per picture at a time, wherever it is asked from (Collection and Camera both ask).
const naming = new Map<string, Promise<string>>();
export function nameProp(uri: string) {
  let pending = naming.get(uri);
  if (!pending) {
    pending = askName(uri).finally(() => naming.delete(uri));
    naming.set(uri, pending);
  }
  return pending;
}
async function askName(uri: string) {
  const response = await fetch(`${API}/api/cutout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: await referenceData(uri), nameOnly: true }),
  });
  const result = (await response.json().catch(() => ({}))) as { name?: string };
  const name = response.ok ? (result.name ?? '') : '';
  // The person may have named it themselves meanwhile: theirs stays.
  const [own] = await namesOf([uri], 'fx-props');
  if (own) return own;
  if (name) await saveArt(uri, 'fx-props', name);
  return name;
}

// A failure with a message meant for the person (the service's own, or a picture that can't be read).
export class DescribeError extends Error {}

// A sheet where you type or dictate (with the keyboard's microphone) what to make.
export function DescribeSheet({
  kind,
  visible,
  onClose,
  onCreated,
}: {
  kind: DescribeKind;
  visible: boolean;
  onClose: () => void;
  // `as`: what was made; a character sheet makes a prop when the request says so ("…as a prop").
  onCreated: (uri: string, as: DescribeKind) => Promise<void> | void;
}) {
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const copy = COPY[kind];
  // Optional style picture ("a fireball like my painting"): the Character artwork, or one from Photos.
  const { artworks, setArtworks } = useStudio();
  const [picked, setPicked] = useState<string[]>([]);
  // Every artwork kept for Live FX (the Character artworks are saved there first, so each shows once).
  const [saved, setSaved] = useState<string[]>([]);
  // Saved copy → the Character artwork it came from, so deleting one deletes both.
  const [fromArtwork, setFromArtwork] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void (async () => {
      const map: Record<string, string> = {};
      for (const art of artworks) {
        const copy = await saveArt(art.uri).catch(() => null);
        if (copy) map[copy] = art.uri;
      }
      const list = await listSavedArt().catch(() => [] as string[]);
      if (!alive) return;
      setFromArtwork(map);
      setSaved(list.reverse());
    })();
    return () => {
      alive = false;
    };
  }, [visible, artworks]);
  const pictures = [...picked.slice().reverse(), ...saved];
  // Deletes a style picture: a Photos pick from this list, a saved one from Live FX (and Character).
  async function deletePicture(uri: string) {
    if (reference === uri) setReference(null);
    if (picked.includes(uri)) return setPicked((list) => list.filter((u) => u !== uri));
    setSaved((list) => list.filter((u) => u !== uri));
    const artwork = fromArtwork[uri];
    if (artwork) setArtworks((current) => current.filter((a) => a.uri !== artwork));
    await removeArt(uri).catch(() => {});
  }
  const [reference, setReference] = useState<string | null>(null);
  async function pickPhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    if (result.canceled || !result.assets[0]) return;
    const uri = result.assets[0].uri;
    setPicked((list) => [...list, uri]);
    setReference(uri);
  }
  // The microphone button: what is said is added after what was already typed.
  const [listening, setListening] = useState(false);
  const stopListening = useRef<(() => void) | null>(null);
  const stopMic = () => {
    stopListening.current?.();
    stopListening.current = null;
    setListening(false);
  };
  const toggleMic = () => {
    if (stopListening.current) return stopMic();
    const before = text.trim();
    setError('');
    setListening(true);
    stopListening.current = startDictation(
      (said) => setText(before ? `${before} ${said}` : said),
      (state) => {
        if (state === 'denied') {
          setError('Allow the microphone and speech recognition in Settings to speak it.');
          stopMic();
        } else if (state === 'unavailable' || state.startsWith('error')) {
          setError('Speech recognition is not available right now. Type it instead.');
          stopMic();
        }
      },
    );
  };
  const close = () => {
    stopMic();
    onClose();
  };
  useEffect(() => () => stopListening.current?.(), []);

  async function create() {
    stopMic();
    setBusy(true);
    setError('');
    try {
      const uri = await makeDescribed(text, as, reference);
      await onCreated(uri, as);
      setText('');
      setReference(null);
      onClose();
    } catch (error) {
      setError(
        error instanceof DescribeError || (error instanceof Error && error.message.startsWith('That picture'))
          ? error.message
          : 'Could not reach the image service. Check your connection and try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  const canCreate = text.trim().length > 0 && !busy;
  const as: DescribeKind = kind === 'character' && /\bprops?\b/i.test(text) ? 'props' : kind;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={busy ? undefined : close}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <View style={styles.header}>
            <ThemedText type="label" accessibilityRole="header" style={styles.title}>
              {copy.title}
            </ThemedText>
            <Pressable
              onPress={close}
              disabled={busy}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={styles.close}>
              <Icon name="close" size={14} color={INK} />
            </Pressable>
          </View>

          <View>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={copy.placeholder}
              placeholderTextColor={MUTED}
              accessibilityLabel={copy.title}
              multiline
              autoFocus={!canDictate}
              editable={!busy}
              style={[styles.input, canDictate && styles.inputWithMic]}
            />
            {canDictate && (
              <Pressable
                onPress={toggleMic}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={listening ? 'Stop listening' : 'Say it'}
                accessibilityState={{ selected: listening }}
                style={[styles.mic, listening && styles.micOn]}>
                <Icon name="mic" size={18} color={listening ? BOX : INK} />
              </Pressable>
            )}
          </View>
          <ThemedText type="caption" style={styles.muted}>
            {listening
              ? 'Listening… say what to make, then tap the microphone again.'
              : canDictate
                ? 'Type it, or tap the microphone and say it.'
                : 'Type it, or tap the microphone on the keyboard to say it.'}
          </ThemedText>
          <ThemedText type="caption" style={styles.muted}>
            {reference ? 'Drawn in the style of this picture (takes about 10 seconds)' : 'Optional: draw it in the style of a picture'}
          </ThemedText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.refs}>
            {pictures.map((uri, i) => {
              const on = reference === uri;
              return (
                <View key={uri} style={styles.refSlot}>
                  <Pressable
                    onPress={() => setReference(on ? null : uri)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={`Style picture ${i + 1}`}
                    accessibilityState={{ selected: on }}
                    style={[styles.ref, on && styles.refOn]}>
                    <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                  </Pressable>
                  <Pressable
                    onPress={() => void deletePicture(uri)}
                    disabled={busy}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete style picture ${i + 1}`}
                    style={styles.refDelete}>
                    <Icon name="close" size={10} color="#FFFFFF" />
                  </Pressable>
                </View>
              );
            })}
            <Pressable
              onPress={pickPhoto}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Pick a style picture from Photos"
              style={[styles.ref, styles.refAdd]}>
              <Icon name="photo" size={18} color={INK} />
            </Pressable>
          </ScrollView>
          {error ? (
            <ThemedText type="caption" style={styles.error} accessibilityLiveRegion="polite">
              {error}
            </ThemedText>
          ) : null}

          <Pressable
            onPress={create}
            disabled={!canCreate}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canCreate, busy }}
            style={({ pressed }) => [
              styles.create,
              !canCreate && styles.disabled,
              pressed && styles.pressed,
            ]}>
            {busy ? (
              <ActivityIndicator color={BOX} />
            ) : (
              <Icon name="sparkles" size={16} color={BOX} />
            )}
            <ThemedText type="label" style={{ color: BOX }}>
              {busy ? 'Making…' : 'Make it'}
            </ThemedText>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  refs: { gap: Spacing.two, paddingTop: 8, paddingRight: 8 },
  refSlot: { position: 'relative' },
  refDelete: {
    position: 'absolute',
    top: -7,
    right: -7,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FF3B30',
    borderWidth: 2,
    borderColor: '#1C1C1E',
  },
  ref: { width: 56, height: 56, borderRadius: 12, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent' },
  refOn: { borderColor: '#FFD60A', borderWidth: 3 },
  refAdd: { alignItems: 'center', justifyContent: 'center', borderColor: INK, borderWidth: 1, borderStyle: 'dashed' },
  inputWithMic: { paddingRight: 56 },
  mic: {
    position: 'absolute',
    right: 8,
    top: 8,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: INK,
  },
  micOn: { backgroundColor: INK },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  sheet: {
    gap: Spacing.three - 4,
    paddingTop: Spacing.three,
    paddingHorizontal: Gutter,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: BOX,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: INK,
    fontWeight: 600,
  },
  close: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  input: {
    minHeight: 110,
    maxHeight: 200,
    padding: Spacing.three - 4,
    borderRadius: 14,
    backgroundColor: '#2C2C2E',
    color: INK,
    fontSize: 17,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  muted: {
    color: MUTED,
  },
  error: {
    color: '#FF6961',
  },
  create: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    height: 50,
    borderRadius: 25,
    backgroundColor: INK,
  },
  disabled: {
    opacity: 0.35,
  },
  pressed: {
    opacity: 0.7,
  },
});
