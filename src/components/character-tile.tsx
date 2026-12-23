import { StyleSheet, View } from 'react-native';

import type { Look } from '@/fx/characters';

const EYE = { amber: '#ff9d4d', brown: '#a8622c', blue: '#5cc8ff', green: '#8be05a', red: '#ff5a3c' };
const EAR = {
  round: { width: 30, height: 30, borderRadius: 15, top: 28, left: 14, transform: [{ rotate: '-20deg' }] },
  pointed: {
    width: 24,
    height: 36,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 22,
    borderRadius: 8,
    top: 23,
    left: 20,
    transform: [{ rotate: '-20deg' }],
  },
  long: { width: 17, height: 50, borderRadius: 9, top: 8, left: 29, transform: [{ rotate: '-10deg' }] },
  floppy: { width: 20, height: 44, borderRadius: 10, top: 52, left: 7, transform: [{ rotate: '14deg' }] },
  none: null,
} as const;

// A small drawing of a character for its place in the drawer.
export function CharacterTile({ look }: { look: Look }) {
  const color = (hex: string | undefined, or: string) => ({ backgroundColor: `#${hex ?? or}` });
  const ear = EAR[look.ears],
    muzzle = look.muzzle ?? look.light ?? look.fur;
  const half = (key: string, flip: boolean) => (
    <View key={key} style={[StyleSheet.absoluteFill, flip && styles.flip]}>
      {ear && (
        <View style={[styles.ear, ear, color(look.ear, look.fur)]}>
          {look.inner && <View style={[styles.inner, color(look.inner, '')]} />}
        </View>
      )}
      {look.horns && <View style={styles.horn} />}
    </View>
  );
  return (
    <View style={[StyleSheet.absoluteFill, styles.back]} pointerEvents="none">
      <View style={styles.box}>
        {half('left', false)}
        {half('right', true)}
        <View style={[styles.head, color(look.fur, '')]}>
          {look.patches &&
            [styles.patchLeft, styles.patchRight].map((side, i) => (
              <View key={i} style={[styles.patch, side, color(look.patches, '')]} />
            ))}
          <View style={[styles.muzzle, color(muzzle, '')]} />
          <View style={styles.nose} />
          {[styles.eyeLeft, styles.eyeRight].map((side, i) => (
            <View key={i} style={[styles.eye, side, { borderColor: EYE[look.eyes] }]} />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  back: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#B9C2C9' },
  box: { width: 100, height: 120, marginTop: -8 },
  flip: { transform: [{ scaleX: -1 }] },
  ear: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  inner: { width: '55%', height: '65%', borderRadius: 10 },
  horn: { position: 'absolute', left: 36, top: 36, width: 7, height: 15, borderRadius: 4, backgroundColor: '#F2C46A' },
  head: { position: 'absolute', left: 14, top: 44, width: 72, height: 62, borderRadius: 32, overflow: 'hidden' },
  patch: { position: 'absolute', top: 14, width: 26, height: 30, borderRadius: 13 },
  patchLeft: { left: 7 },
  patchRight: { right: 7 },
  muzzle: { position: 'absolute', left: 16, top: 37, width: 40, height: 26, borderRadius: 14 },
  nose: { position: 'absolute', left: 32, top: 36, width: 8, height: 6, borderRadius: 3, backgroundColor: '#4A1430' },
  eye: {
    position: 'absolute',
    top: 22,
    width: 13,
    height: 15,
    borderRadius: 7,
    borderBottomWidth: 4,
    backgroundColor: '#1A1220',
  },
  eyeLeft: { left: 14 },
  eyeRight: { right: 14 },
});
