import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cleanUpProp, DescribeError, DescribeSheet, nameProp } from '@/components/describe-sheet';
import { DescribeVoice } from '@/components/describe-voice';
import { useEntrance } from '@/components/drop-in';
import { Icon } from '@/components/icon';
import { SplatView } from '@/components/splat-view';
import { ThemedText } from '@/components/themed-text';
import { BOX, INK, LINE, PAPER, WirePill } from '@/components/wire';
import { Colors, DisplayFont, Gutter, MaxContentWidth, Spacing, TabBarSpace } from '@/constants/theme';
import { makeSplat } from '@/props/make-splat';
import { forgetArt, namesOf, saveArt } from '@/fx/saved-art';
import { useStudio } from '@/state/studio';
import { sampleArtwork } from '@/avatar/sample-artwork';

// Saves the picture where Live FX keeps its art, then opens Live FX holding (prop) or wearing
// (art) it. The saved file:// path is passed, not the picture: generated ones are megabytes.
// What to say for a newly named prop.
function sayHint(name: string) {
  return `Added “${name}”. Say “Hey Anima, put the ${name} on my face”.`;
}

// A typed name as voice will hear it.
const spokenName = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' -]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function openInLiveFx(uri: string, as: 'prop' | 'art') {
  const saved = await saveArt(uri, as === 'prop' ? 'fx-props' : 'fx-art');
  router.push({ pathname: '/fx', params: { [as]: saved } });
}

const CARD_W = 100;
const CARD_H = 124;
// Same soft porcelain card as the Storyboard panels.
const SOFT_CARD = '#1C1C1E';
const SOFT_FRAME = '#2C2C2E';
const MUTED = '#8E8E93';

const LIBRARY = {
  props: {
    noun: 'prop',
    empty: 'Add drawings of objects your character can hold or use.',
  },
  set: {
    noun: 'set',
    empty: 'Add a backdrop for your character to perform in.',
  },
} as const;

// Opens the sheet where you type or dictate something for FLUX to draw.
function DescribeCard({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Describe one to make it"
      style={({ pressed }) => [styles.card, styles.cardNext, pressed && styles.pressed]}
    >
      <View style={[styles.cardFrame, styles.cardDashed]}>
        <View style={styles.cardPlus}>
          <Icon name="sparkles" size={18} color={INK} />
        </View>
        <ThemedText type="caption" style={styles.muted}>
          Describe
        </ThemedText>
      </View>
    </Pressable>
  );
}

// Props and sets: a large preview of the chosen drawing over a row of soft cards.
// Not on a screen yet; kept for when Props and Setting get their own.
export function Library({
  kind,
  items,
  setItems,
}: {
  kind: keyof typeof LIBRARY;
  items: string[];
  setItems: (update: (current: string[]) => string[]) => void;
}) {
  const { splats, addSplat, removeSplat } = useStudio();
  const [selected, setSelected] = useState(0);
  const [describing, setDescribing] = useState(false);
  // Props being turned into 3D splats, and the last thing that went wrong doing it.
  const [making, setMaking] = useState<string[]>([]);
  const [failed, setFailed] = useState<{ uri: string; message: string } | null>(null);
  const [flat, setFlat] = useState(false);
  const copy = LIBRARY[kind];
  const index = Math.min(selected, items.length - 1);
  const current = items[index];
  const splat = kind === 'props' && current ? splats[current] : undefined;
  const busy = !!current && making.includes(current);
  const problem = failed && failed.uri === current ? failed.message : '';

  async function makeThreeD(uri: string) {
    setFailed(null);
    setFlat(false);
    setMaking((list) => [...list, uri]);
    try {
      addSplat(uri, await makeSplat(uri));
    } catch (error) {
      setFailed({
        uri,
        message: error instanceof Error ? error.message : 'The 3D prop could not be made.',
      });
    } finally {
      setMaking((list) => list.filter((u) => u !== uri));
    }
  }

  async function add() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.8,
    });
    if (result.canceled) return;
    setSelected(items.length);
    setItems((existing) => [...existing, ...result.assets.map((asset) => asset.uri)]);
  }

  function remove(uri: string) {
    setItems((existing) => existing.filter((item) => item !== uri));
    removeSplat(uri);
    if (kind === 'props') void forgetArt(uri, 'fx-props').catch(() => {});
    setSelected((i) => Math.max(0, i - 1));
  }

  return (
    <>
      <View style={styles.stage}>
        {current ? (
          <View style={[styles.preview, kind === 'set' ? styles.previewSet : styles.previewProp]}>
            {splat && !flat ? (
              <SplatView
                uri={splat}
                style={StyleSheet.absoluteFill}
                accessibilityLabel={`${copy.noun} ${index + 1} in 3D`}
              />
            ) : (
              <Image
                source={{ uri: current }}
                style={StyleSheet.absoluteFill}
                contentFit={kind === 'set' ? 'cover' : 'contain'}
                accessibilityLabel={`${copy.noun} ${index + 1}`}
              />
            )}
          </View>
        ) : (
          <>
            <View
              style={[styles.dashed, kind === 'set' ? styles.emptySet : styles.emptyProp]}
              accessible
              accessibilityLabel={`No ${copy.noun}s yet`}
            />
            <ThemedText type="caption" style={[styles.hint, styles.center]}>
              {copy.empty}
            </ThemedText>
          </>
        )}
      </View>

      <View style={styles.pills}>
        <ThemedText type="caption" style={styles.count}>
          {items.length} {items.length === 1 ? copy.noun : `${copy.noun}s`}
        </ThemedText>
        <View style={styles.pillGroup}>
          {kind === 'props' && current ? (
            splat ? (
              <WirePill icon="cube" selected={!flat} onPress={() => setFlat((f) => !f)}>
                3D
              </WirePill>
            ) : (
              <WirePill icon="cube" disabled={busy} onPress={() => makeThreeD(current)}>
                {busy ? 'Making 3D…' : 'Make 3D'}
              </WirePill>
            )
          ) : null}
          {kind === 'props' && current ? (
            <WirePill icon="sparkles" onPress={() => void openInLiveFx(current, 'prop').catch(() => {})}>
              Use in Live FX
            </WirePill>
          ) : null}
          {current ? (
            <WirePill icon="close" onPress={() => remove(current)}>
              Remove
            </WirePill>
          ) : null}
        </View>
      </View>
      {busy || problem ? (
        <ThemedText
          type="caption"
          accessibilityLiveRegion="polite"
          style={[styles.splatNote, problem && !busy ? styles.splatProblem : null]}
        >
          {busy ? 'Building a 3D version. This takes about a minute.' : problem}
        </ThemedText>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.carousel}
        contentContainerStyle={styles.cards}
      >
        {items.map((uri, i) => (
          <Pressable
            key={uri}
            onPress={() => setSelected(i)}
            accessibilityRole="button"
            accessibilityLabel={`${copy.noun} ${i + 1}`}
            accessibilityState={{ selected: i === index }}
            style={[styles.card, i === index && styles.cardSelected]}
          >
            <View style={styles.cardFrame}>
              <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
            </View>
            <View style={styles.cardBadge}>
              <ThemedText type="caption" style={styles.cardBadgeText}>
                {i + 1}
              </ThemedText>
            </View>
          </Pressable>
        ))}
        <Pressable
          onPress={add}
          accessibilityRole="button"
          accessibilityLabel={`Add ${copy.noun}`}
          style={({ pressed }) => [styles.card, styles.cardNext, pressed && styles.pressed]}
        >
          <View style={[styles.cardFrame, styles.cardDashed]}>
            <View style={styles.cardPlus}>
              <Icon name="add" size={18} color={INK} />
            </View>
            <ThemedText type="caption" style={styles.muted}>
              Add
            </ThemedText>
          </View>
        </Pressable>
        <DescribeCard onPress={() => setDescribing(true)} />
      </ScrollView>

      <DescribeSheet
        kind={kind}
        visible={describing}
        onClose={() => setDescribing(false)}
        onCreated={(uri) => {
          setSelected(items.length);
          setItems((existing) => [...existing, uri]);
          // A described prop goes straight on to 3D, and is named for voice.
          if (kind === 'props') {
            makeThreeD(uri);
            void nameProp(uri).catch(() => '');
          }
        }}
      />
    </>
  );
}

// Midianga, the fire character, and the props it can hold. From the Figma "Artwork" board
// (393 x 852): the painting fills the top under its name; the props sit on a glass sheet below in
// two staggered columns. Scrolling up lifts the sheet all the way to the top to show more props;
// scrolling back down lowers it again.
export default function CreateScreen() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { props, setProps, removeSplat, artworks, setArtworks, setWearNext } = useStudio();
  const [describing, setDescribing] = useState(false);
  const isFocused = useIsFocused();
  const [status, setStatus] = useState('');
  // Each prop picture's height over width, once it has loaded: its card is sized to fit it.
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const [scrollY] = useState(() => new Animated.Value(0));
  // Photos being cleaned up into props: shown on the Add card's place while it happens.
  const [adding, setAdding] = useState<{ id: string; uri: string; ratio?: number }[]>([]);

  // Board measurements, scaled to this screen.
  const scale = width / BOARD_W;
  const sheetTop = Math.round(height * (SHEET_TOP / BOARD_H));
  const lifted = Math.max(0, sheetTop - insets.top);
  const columnWidth = (Math.min(width, MaxContentWidth) - SHEET_PAD * 2 - COLUMN_GAP) / 2;
  // The name fades as the sheet rises over it.
  const nameOpacity = scrollY.interpolate({ inputRange: [0, 80], outputRange: [1, 0], extrapolate: 'clamp' });

  // Opening the tab: the drawer bounces up from the bottom while the title drops down from under
  // the Dynamic Island, both driven by the same spring so they move at the same rate.
  const entrance = useEntrance(isFocused);
  const drawerRise = entrance.interpolate({ inputRange: [0, 1], outputRange: [height - sheetTop, 0] });
  const titleDrop = entrance.interpolate({ inputRange: [0, 1], outputRange: [-(insets.top + 52), 0] });

  // The Add card turns into the picked photo straight away (the Add card moves one place along).
  // Meanwhile the object is cut out of it, on the phone, so it works as a prop in the camera, and
  // the image service names it for voice ("Hey Anima, place the red mug in my hand").
  async function addProps() {
    setStatus('');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.8,
    });
    if (result.canceled) return;
    const picked = result.assets.map((asset, i) => ({
      id: `${Date.now()}-${i}`,
      uri: asset.uri,
      ratio: asset.width ? asset.height / asset.width : undefined,
    }));
    setAdding((current) => [...current, ...picked]);
    await Promise.all(
      picked.map(async (photo) => {
        try {
          const clean = await cleanUpProp(photo.uri);
          setProps((existing) => [...existing, clean.uri]);
          // Named for voice; asked again if the cut-out came back without a name.
          const name = clean.name || (await nameProp(clean.uri).catch(() => ''));
          setStatus(name ? sayHint(name) : 'Added to your props. Tap its three dots to name it for voice.');
        } catch (problem) {
          // Kept as it is rather than lost, and still named for voice.
          setProps((existing) => [...existing, photo.uri]);
          setStatus(
            problem instanceof DescribeError
              ? `${problem.message} Added the photo as it is.`
              : 'Could not reach the image service, so the photo was added as it is.',
          );
          void nameProp(photo.uri).catch(() => '');
        } finally {
          setAdding((current) => current.filter((p) => p.id !== photo.id));
        }
      }),
    );
  }

  // A painting (or any picture) to wear on the face: kept whole, never cut out.
  async function addPaintings() {
    setStatus('');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.9,
    });
    if (result.canceled) return;
    const taken = new Set(artworks.map((a) => a.name));
    for (const { uri } of result.assets) {
      let name = 'painting';
      for (let n = 2; taken.has(name); n++) name = `painting ${n}`;
      try {
        const sample = await sampleArtwork(uri);
        taken.add(name);
        setArtworks((current) => [...current, { uri, sample, name }]);
        setStatus(`Added “${name}”. On the camera, say “give me my ${name} as a face mask”. Its three dots rename it.`);
      } catch {
        setStatus('That picture could not be read. Try another.');
      }
    }
  }
  function renamePainting(uri: string, was: string) {
    Alert.prompt(
      'Name this painting',
      'Then say it on the camera: “give me starry night as a face mask”.',
      (text) => {
        const name = spokenName(text);
        if (name) setArtworks((current) => current.map((a) => (a.uri === uri ? { ...a, name } : a)));
      },
      'plain-text',
      was,
    );
  }

  // Every prop gets a voice name ("mask") as soon as it is in the collection, so "Hey Anima, put
  // the mask on my face" finds it on the camera straight away. Props added before naming existed,
  // or whose naming failed, are named here, one at a time.
  // Each name shows under its prop (undefined while it is still being asked for).
  const [names, setNames] = useState<Record<string, string | undefined>>({});
  useEffect(() => {
    let alive = true;
    void (async () => {
      const saved = await namesOf(props, 'fx-props').catch(() => props.map(() => ''));
      if (!alive) return;
      setNames((current) => {
        const next = { ...current };
        props.forEach((uri, i) => {
          if (saved[i]) next[uri] = saved[i];
        });
        return next;
      });
      for (const [i, uri] of props.entries()) {
        if (!alive) return;
        if (saved[i]) continue;
        const name = await nameProp(uri).catch(() => '');
        if (alive) setNames((current) => ({ ...current, [uri]: name }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [props]);

  // The person's own name for a prop, which voice then knows it by.
  function renameProp(uri: string) {
    Alert.prompt(
      'Name this prop',
      'Then say it on the camera: “put my sword on my shoulder”.',
      (text) => {
        const name = spokenName(text);
        if (!name) return;
        setNames((current) => ({ ...current, [uri]: name }));
        saveArt(uri, 'fx-props', name).catch(() => setStatus('That name could not be saved. Try again.'));
      },
      'plain-text',
      names[uri] ?? '',
    );
  }

  // The three dots on a prop or a painting: Rename, Delete.
  function tileMenu(label: string, rename: () => void, remove: () => void) {
    const title = label.replace(/\b\w/g, (c) => c.toUpperCase());
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title,
          options: ['Rename', 'Delete', 'Cancel'],
          destructiveButtonIndex: 1,
          cancelButtonIndex: 2,
          userInterfaceStyle: 'dark',
        },
        (index) => {
          if (index === 0) rename();
          else if (index === 1) remove();
        },
      );
    } else {
      Alert.alert(title, undefined, [
        { text: 'Delete', style: 'destructive', onPress: remove },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  }

  // Removed here and from Live FX (its saved copy), with any 3D version.
  function removeProp(uri: string) {
    setProps((existing) => existing.filter((item) => item !== uri));
    removeSplat(uri);
    void forgetArt(uri, 'fx-props').catch(() => {});
  }

  // The paintings, the props, any being cleaned up, then Add and Describe (so a new prop takes the Add card's
  // place), then numbered empty places; dealt left, right, left…
  type Tile = {
    key: string;
    kind: 'add' | 'paint' | 'painting' | 'describe' | 'prop' | 'adding' | 'empty';
    name?: string;
    uri?: string;
    number?: number;
    ratio?: number;
  };
  const tiles: Tile[] = [
    ...artworks.map((a): Tile => ({ key: a.uri, kind: 'painting', uri: a.uri, name: a.name || 'painting' })),
    ...props.map((uri, i): Tile => ({ key: uri, kind: 'prop', uri, number: i + 1 })),
    ...adding.map((photo): Tile => ({ key: photo.id, kind: 'adding', uri: photo.uri, ratio: photo.ratio })),
    { key: 'paint', kind: 'paint' },
    { key: 'add', kind: 'add' },
    { key: 'describe', kind: 'describe' },
  ];
  for (let n = props.length + adding.length + 1; tiles.length < MIN_TILES; n++) {
    tiles.push({ key: `empty-${n}`, kind: 'empty', number: n });
  }
  // A prop's card keeps the column's width and takes its picture's height (within limits); the
  // other places alternate tall and short, as on the board.
  function heightOf(tile: Tile, i: number) {
    const ratio = tile.ratio ?? (tile.uri ? ratios[tile.uri] : undefined);
    if (ratio) {
      const inner = columnWidth - TILE_INSET;
      return Math.max(columnWidth * 0.6, Math.min(columnWidth * 2.2, inner * ratio + TILE_INSET));
    }
    return columnWidth * (i % 2 === 0 ? TALL : SHORT);
  }
  // Each card goes into whichever column is shorter so far, so the two stay even.
  const columns: { tile: Tile; height: number }[][] = [[], []];
  const columnHeights = [0, 0];
  tiles.forEach((tile, i) => {
    const height = heightOf(tile, i);
    const c = columnHeights[1] < columnHeights[0] ? 1 : 0;
    columns[c].push({ tile, height });
    columnHeights[c] += height + CARD_GAP;
  });

  function renderTile(tile: Tile, height: number) {
    const style = [styles.tile, { height }];
    if (tile.kind === 'paint') {
      return (
        <Pressable
          key={tile.key}
          onPress={() => void addPaintings()}
          accessibilityRole="button"
          accessibilityLabel="Add a painting"
          accessibilityHint="Any picture, to wear on your face in the camera"
          style={({ pressed }) => [style, styles.addTile, pressed && styles.pressed]}
        >
          <View style={[styles.dropZone, styles.dropZoneStack]}>
            <View style={styles.tileIcon}>
              <Icon name="artwork" size={18} color={INK} />
            </View>
            <ThemedText style={styles.tileText}>Add Painting</ThemedText>
            <ThemedText style={styles.tileHint}>Any picture, to wear as a face mask</ThemedText>
          </View>
        </Pressable>
      );
    }
    if (tile.kind === 'add') {
      return (
        <Pressable
          key={tile.key}
          onPress={addProps}
          accessibilityRole="button"
          accessibilityLabel="Add a prop"
          accessibilityHint="Works best with a photo of one thing on a plain surface, not in a hand"
          style={({ pressed }) => [style, styles.addTile, pressed && styles.pressed]}
        >
          <View style={[styles.dropZone, styles.dropZoneStack]}>
            <View style={styles.tileIcon}>
              <Icon name="add" size={18} color={INK} />
            </View>
            <ThemedText style={styles.tileText}>Add Prop</ThemedText>
            <ThemedText style={styles.tileHint}>Best: one thing on a plain surface, not in a hand</ThemedText>
          </View>
        </Pressable>
      );
    }
    if (tile.kind === 'describe') {
      return (
        <Pressable
          key={tile.key}
          onPress={() => setDescribing(true)}
          accessibilityRole="button"
          accessibilityLabel="Describe a prop to make it"
          style={({ pressed }) => [style, pressed && styles.pressed]}
        >
          <View style={[styles.dropZone, styles.dropZoneStack]}>
            <View style={styles.tileIcon}>
              <Icon name="sparkles" size={18} color={INK} />
            </View>
            <ThemedText style={styles.tileText}>Describe</ThemedText>
          </View>
        </Pressable>
      );
    }
    if (tile.kind === 'adding' && tile.uri) {
      return (
        <View key={tile.key} style={style} accessible accessibilityLabel="Cleaning up the photo into a prop">
          <View style={styles.tileImage}>
            <Image source={{ uri: tile.uri }} style={StyleSheet.absoluteFill} contentFit="contain" />
            <View style={styles.cleaning}>
              <ActivityIndicator color={INK} />
              <ThemedText style={styles.cleaningText}>Cleaning up…</ThemedText>
            </View>
          </View>
        </View>
      );
    }
    if ((tile.kind === 'prop' || tile.kind === 'painting') && tile.uri) {
      const uri = tile.uri,
        painting = tile.kind === 'painting';
      const name = painting ? tile.name : names[uri];
      const label = name || `prop ${tile.number}`;
      return (
        <Pressable
          key={tile.key}
          onPress={() => {
            if (painting) {
              setWearNext(uri);
              router.navigate('/camera');
            } else void openInLiveFx(uri, 'prop').catch(() => setStatus('That prop could not be opened.'));
          }}
          accessibilityRole="button"
          accessibilityLabel={painting ? `${label}, wear it on the camera` : `${label}, hold it in Live FX`}
          style={({ pressed }) => [style, styles.propTile, pressed && styles.pressed]}
        >
          <View style={[styles.tileImage, styles.propImage]}>
            <Image
              source={{ uri }}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              onLoad={({ source }) => {
                if (!source.width || ratios[uri]) return;
                setRatios((current) => ({ ...current, [uri]: source.height / source.width }));
              }}
            />
            {/* What to call it ("Hey Anima, put the mask on my face"), on the picture's bottom left. */}
            <ThemedText style={styles.tileLabel} numberOfLines={1}>
              {name === undefined ? 'Naming…' : label}
            </ThemedText>
          </View>
          <Pressable
            onPress={() =>
              painting
                ? tileMenu(
                    label,
                    () => renamePainting(uri, label),
                    () => setArtworks((current) => current.filter((a) => a.uri !== uri)),
                  )
                : tileMenu(
                    label,
                    () => renameProp(uri),
                    () => removeProp(uri),
                  )
            }
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`More for ${label}`}
            style={styles.tileMore}
          >
            <Icon name="more" size={14} color="#FFFFFF" />
          </Pressable>
        </Pressable>
      );
    }
    return (
      <View key={tile.key} style={style}>
        <View style={styles.dropZone}>
          <ThemedText style={styles.tileText}>{tile.number}</ThemedText>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {isFocused && <StatusBar style="light" />}

      {/* Midianga, a little wider than the screen as on the board, darkened at the top for the title. */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Image
          source={MIDIANGA}
          style={{
            position: 'absolute',
            left: -52 * scale,
            top: -13 * scale,
            width: 503 * scale,
            height: 603 * scale,
          }}
          contentFit="cover"
          accessibilityLabel="Midianga, the fire character"
        />
        <LinearGradient
          colors={['rgba(0, 0, 0, 0.5)', 'rgba(34, 33, 33, 0)']}
          style={[styles.heroFade, { height: 425 * scale }]}
        />
        <Animated.View
          style={[styles.collectionTitleWrap, { top: insets.top - 8, transform: [{ translateY: titleDrop }] }]}
        >
          <ThemedText accessibilityRole="header" style={styles.collectionTitle}>
            Collection
          </ThemedText>
        </Animated.View>
        {/* Black rising to clear behind the name, so white text on the bright painting stays
            readable (WCAG AA contrast for large text). */}
        <LinearGradient
          colors={['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.7)']}
          style={[styles.nameShade, { top: sheetTop - 170, height: 170 + 32 }]}
        />
        <Animated.Text style={[styles.artName, { top: sheetTop - 64, opacity: nameOpacity }]} numberOfLines={1}>
          Midianga
        </Animated.Text>
      </View>

      <Animated.ScrollView
        style={[StyleSheet.absoluteFill, { transform: [{ translateY: drawerRise }] }]}
        showsVerticalScrollIndicator={false}
        // Rests either low (the painting showing) or lifted to the top; past that it scrolls freely.
        snapToOffsets={[0, lifted]}
        snapToEnd={false}
        decelerationRate="fast"
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
          useNativeDriver: true,
        })}
        contentContainerStyle={{ paddingTop: sheetTop }}
      >
        <View
          style={[
            styles.sheet,
            { minHeight: height - insets.top, paddingBottom: TabBarSpace + insets.bottom + Spacing.three },
          ]}
        >
          {isLiquidGlassAvailable() ? (
            <GlassView style={StyleSheet.absoluteFill} glassEffectStyle="regular" colorScheme="dark" />
          ) : (
            <View style={[StyleSheet.absoluteFill, styles.sheetFill]} />
          )}
          <View style={styles.grabber} accessible accessibilityLabel="Scroll up to see more props" />
          <View style={styles.columns}>
            {columns.map((column, c) => (
              <View key={c} style={[styles.column, { width: columnWidth }]}>
                {column.map(({ tile, height }) => renderTile(tile, height))}
              </View>
            ))}
          </View>
          {status ? (
            <ThemedText type="caption" style={styles.status} accessibilityLiveRegion="polite">
              {status}
            </ThemedText>
          ) : null}
        </View>
      </Animated.ScrollView>

      <DescribeVoice
        kind="props"
        visible={describing}
        onClose={() => setDescribing(false)}
        onCreated={(uri) => {
          setProps((existing) => [...existing, uri]);
          setStatus('Added to your props.');
          void nameProp(uri)
            .catch(() => '')
            .then((name) => name && setStatus(sayHint(name)));
        }}
      />
    </View>
  );
}

// Artwork screen sizes, from the Figma board (393 x 852).
const MIDIANGA = require('@/assets/images/fire/midianga.png');
const BOARD_W = 393;
const BOARD_H = 852;
// The drawer rests halfway up the screen (it covers the lower 50%).
const SHEET_TOP = BOARD_H / 2;
// One gap everywhere in the props grid: between the columns, between cards, and at the sheet's
// edges, so the cards run nearly edge to edge, evenly spaced.
const CARD_GAP = 5;
const SHEET_PAD = CARD_GAP;
const COLUMN_GAP = CARD_GAP;
// Place heights over widths: 185 x 255 on the left, 172 x 214 on the right.
const TALL = 255 / 185;
const SHORT = 214 / 172;
// A card's padding and border, around its picture (7 + 1 on each side).
const TILE_INSET = 16;
// At least this many places on the sheet, so it never looks bare.
const MIN_TILES = 6;
const SLOT_FILL = '#121212';
const RAISED = '#2A2A2A';

const styles = StyleSheet.create({
  heroFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
  },
  collectionTitleWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  collectionTitle: {
    textAlign: 'center',
    fontSize: 18,
    lineHeight: 44,
    fontFamily: DisplayFont,
    color: INK,
  },
  nameShade: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  artName: {
    position: 'absolute',
    left: 24,
    right: Gutter,
    fontSize: 42,
    lineHeight: 53,
    fontFamily: DisplayFont,
    color: INK,
  },
  sheet: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    overflow: 'hidden',
    paddingHorizontal: SHEET_PAD,
  },
  sheetFill: {
    backgroundColor: 'rgba(40, 40, 40, 0.92)',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 2.5,
    marginTop: 9,
    marginBottom: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  columns: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  column: {
    gap: CARD_GAP,
  },
  tile: {
    padding: 7,
    borderRadius: 16,
    backgroundColor: SLOT_FILL,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  tileImage: {
    flex: 1,
    borderRadius: 11,
    overflow: 'hidden',
    backgroundColor: RAISED,
  },
  cleaning: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  cleaningText: {
    fontFamily: DisplayFont,
    fontSize: 13,
    color: INK,
  },
  // Add Prop: a darker black than the other empty places.
  addTile: {
    backgroundColor: '#000000',
  },
  // A prop's card: black all round, no grey frame.
  propTile: {
    backgroundColor: '#000000',
    borderColor: '#000000',
  },
  propImage: {
    backgroundColor: '#000000',
  },
  tileLabel: {
    position: 'absolute',
    left: 7,
    bottom: 6,
    right: 30, // clear of the three dots
    fontSize: 10,
    lineHeight: 12,
    fontFamily: DisplayFont,
    color: '#FFFFFF',
    textTransform: 'capitalize',
    // Readable on a bright picture too.
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: 0.5 },
    textShadowRadius: 3,
  },
  // The three dots, on the picture's bottom right (level with the name on its left).
  tileMore: {
    position: 'absolute',
    bottom: 9,
    right: 10,
    width: 24,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  dropZone: {
    flex: 1,
    borderRadius: 11,
    borderWidth: 1,
    borderStyle: 'dashed',
    // A faint dotted line.
    borderColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropZoneStack: {
    gap: Spacing.two,
  },
  tileIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: RAISED,
  },
  tileText: {
    fontSize: 15,
    lineHeight: 19,
    fontFamily: DisplayFont,
    color: MUTED,
  },
  tileHint: {
    fontSize: 12,
    lineHeight: 15,
    color: MUTED,
    textAlign: 'center',
    paddingHorizontal: Spacing.two,
  },
  cardDelete: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  root: {
    flex: 1,
    backgroundColor: PAPER,
  },
  page: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    gap: Spacing.three - 4,
  },
  // Same title bar as Storyboards: large title, left-aligned, 48 points tall.
  top: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Gutter,
  },
  title: {
    alignSelf: 'center',
    fontSize: 24,
    lineHeight: 44,
    fontWeight: 500,
    color: INK,
  },
  backdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: '61%',
  },
  fadeTop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
  },
  fadeBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '48%',
  },
  stage: {
    flex: 1,
    paddingHorizontal: Gutter,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
  },
  hint: {
    color: INK,
    maxWidth: 260,
  },
  center: {
    textAlign: 'center',
  },
  muted: {
    color: MUTED,
  },
  preview: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: BOX,
    borderWidth: LINE,
    borderColor: INK,
  },
  previewProp: {
    aspectRatio: 1,
    maxHeight: '100%',
  },
  previewSet: {
    aspectRatio: 16 / 9,
  },
  emptyProp: {
    width: 120,
    height: 120,
    borderRadius: 20,
  },
  emptySet: {
    width: 240,
    height: 135,
    borderRadius: 20,
  },
  cardSelected: {
    borderColor: INK,
  },
  dashed: {
    borderWidth: LINE,
    borderColor: INK,
    borderStyle: 'dashed',
  },
  chip: {
    position: 'absolute',
    width: 44,
    height: 44,
  },
  chipImage: {
    width: 44,
    height: 44,
    borderRadius: 8,
    borderWidth: LINE,
    borderColor: INK,
    backgroundColor: BOX,
  },
  chipRemove: {
    position: 'absolute',
    top: -7,
    left: -7,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.record,
    borderWidth: LINE,
    borderColor: BOX,
  },
  panel: {
    position: 'absolute',
    left: Gutter,
    right: Gutter,
    bottom: 0,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three - 4,
    gap: Spacing.two,
    borderRadius: 16,
    backgroundColor: BOX,
    borderWidth: LINE,
    borderColor: INK,
  },
  status: {
    color: INK,
    paddingHorizontal: Gutter,
  },
  pillGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    gap: Spacing.two,
  },
  pills: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    paddingHorizontal: Gutter,
  },
  count: {
    color: INK,
    fontSize: 15,
    fontWeight: 500,
  },
  ink: {
    color: INK,
  },
  // Lifted off the tab bar so the slots sit just under the backdrop, as on the board.
  carousel: {
    flexGrow: 0,
    marginBottom: 80,
  },
  cards: {
    gap: 20,
    paddingHorizontal: 29,
    // Room for the cards' soft shadows, which the scroll view would otherwise clip.
    paddingVertical: Spacing.two,
  },
  card: {
    width: CARD_W,
    height: CARD_H,
    padding: 5,
    borderRadius: 20,
    backgroundColor: SOFT_CARD,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    boxShadow: '0px 8px 20px rgba(0, 0, 0, 0.4)',
  },
  cardNext: {
    backgroundColor: 'rgba(28, 28, 30, 0.6)',
    boxShadow: '0px 4px 12px rgba(30, 40, 60, 0.05)',
  },
  cardFrame: {
    flex: 1,
    borderRadius: 15,
    overflow: 'hidden',
    backgroundColor: SOFT_FRAME,
  },
  cardDashed: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  cardPlus: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SOFT_FRAME,
    boxShadow: '0px 4px 12px rgba(30, 40, 60, 0.10)',
  },
  cardBadge: {
    position: 'absolute',
    top: 10,
    left: 10,
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SOFT_FRAME,
    boxShadow: '0px 2px 8px rgba(30, 40, 60, 0.12)',
  },
  cardBadgeText: {
    color: INK,
    fontWeight: 600,
    fontVariant: ['tabular-nums'],
  },
  save: {
    marginHorizontal: Gutter,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: INK,
  },
  disabled: {
    opacity: 0.35,
  },
  splatNote: {
    color: MUTED,
    textAlign: 'center',
  },
  splatProblem: {
    color: '#FF6961',
  },
  pressed: {
    opacity: 0.6,
  },
});
