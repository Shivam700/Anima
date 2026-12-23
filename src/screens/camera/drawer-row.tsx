import { Image } from 'expo-image';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { CharacterTile } from '@/features/avatar/character-tile';
import type { Character } from '@/features/avatar/characters';
import { ModelTiles } from '@/features/props/model-tiles';
import type { Scene } from '@/scene/scene';
import { useStudio } from '@/shared/storage/studio';
import { ThemedText } from '@/ui/themed-text';
import { DisplayFont } from '@/ui/theme';

const ON_DARK = '#FFFFFF';
const SLOT_FILL = '#121212';
const MUTED = '#8E8E93';

// The drawer's slots, from the Figma board: 112 x 141, 6 apart, in a row you swipe through.
const SLOT_W = 112;
const SLOT_H = 141;
// The same 5-point gap as the Collection grid, between slots and at the screen edges.
const SLOT_GAP = 5;
const SLOTS = 6;

const PLUM_PICTURE = require('@/assets/images/plum.jpg');

// The avatars, then the props, in a row: swipe left and right through them. Tap an avatar to
// wear it (again to take it off), a prop to hold it.
export function DrawerRow({
  scene,
  on,
  characters,
}: {
  scene: Scene;
  on: ReturnType<Scene['snapshot']>;
  characters: Character[];
}) {
  const { props, artworks } = useStudio();
  const { avatarOn, held: heldProp, worn } = on;
  const mine = on.props ? props : [];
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
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={SLOT_W + SLOT_GAP}
      decelerationRate="fast"
      style={styles.carousel}
      contentContainerStyle={styles.grid}
      accessibilityLabel="Your avatars and props"
    >
      {avatars.map(
        (avatar, i) =>
          on.wearable(i) && (
            <Pressable
              key={avatar.uri}
              onPress={() => (avatarOn === i ? scene.avatarOff() : scene.wearAvatar(i))}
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
          ),
      )}
      {on.props && (
        <ModelTiles
          inUse={[heldProp ?? '', ...worn.map((w) => w.source)]}
          style={[styles.slot, styles.slotFilled]}
          styleOn={styles.slotOn}
          onPick={scene.pick}
        />
      )}
      {mine.map((uri, i) => {
        const held = heldProp === uri;
        return (
          <Pressable
            key={uri}
            onPress={() => void scene.hold(held ? null : uri)}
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
      {on.props &&
        Array.from({ length: Math.max(0, SLOTS - props.length) }, (_, i) => (
          <View key={i} style={styles.slot}>
            <View style={styles.dropZone}>
              <ThemedText style={styles.slotText}>{props.length + i + 1}</ThemedText>
            </View>
          </View>
        ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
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
});
