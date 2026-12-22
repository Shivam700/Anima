import MaskedViewClass from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentType, ReactElement } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';

import { ThemedText } from '@/components/themed-text';

// Its bundled types predate React 19's class component types; the component itself is fine.
const MaskedView = MaskedViewClass as unknown as ComponentType<ViewProps & { maskElement: ReactElement }>;

// The app's sunset: pink into red (the camera timer, the shot numbers).
export const SUNSET = ['#FF9EC4', '#FF5C8A', '#FF3B30'] as const;

// Text filled with a gradient. `style` sizes the box the text is centred in; `textStyle` is the
// text's own (its colour is ignored: the gradient shows through it).
export function GradientText({
  children,
  style,
  textStyle,
  colors = SUNSET,
}: {
  children: string;
  style: StyleProp<ViewStyle>;
  textStyle: StyleProp<TextStyle>;
  colors?: readonly [string, string, ...string[]];
}) {
  return (
    <MaskedView
      style={style}
      maskElement={
        <View style={styles.mask}>
          <ThemedText style={[textStyle, styles.ink]}>{children}</ThemedText>
        </View>
      }>
      <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
    </MaskedView>
  );
}

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ink: {
    color: '#000000',
  },
});
