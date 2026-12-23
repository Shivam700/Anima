import { Image } from 'expo-image';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { modelBase, MODELS } from '@/fx/prop-size';

const PICTURES = {
  mug: require('@/assets/images/props/mug.png'),
  knife: require('@/assets/images/props/knife.png'),
  scissors: require('@/assets/images/props/scissors.png'),
  sword: require('@/assets/images/props/sword.png'),
  crown: require('@/assets/images/props/crown.png'),
};

// The 3D props that come with the app, in the camera's drawer. `inUse`: things on or in the hand
// ("model:mug").
export function ModelTiles({
  inUse,
  style,
  styleOn,
  onPick,
}: {
  inUse: string[];
  style: StyleProp<ViewStyle>;
  styleOn: StyleProp<ViewStyle>;
  onPick: (model: string, on: boolean) => void;
}) {
  return MODELS.map((model) => {
    const on = inUse.some((thing) => modelBase(thing) === `model:${model}`);
    return (
      <Pressable
        key={model}
        onPress={() => onPick(model, on)}
        accessibilityRole="button"
        accessibilityLabel={on ? `Put down the ${model}` : `Use the ${model}`}
        accessibilityState={{ selected: on }}
        style={[style, on && styleOn]}
      >
        <Image source={PICTURES[model]} style={StyleSheet.absoluteFill} contentFit="contain" />
      </Pressable>
    );
  });
}
