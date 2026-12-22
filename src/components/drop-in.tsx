import { useEffect, useState } from 'react';
import { Animated, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// The tabs' entrance spring: a screen's title drops down from under the Dynamic Island (and the
// Collection drawer bounces up) each time its tab opens. One spring, so they all move alike.
export const ENTRANCE_SPRING = { speed: 9, bounciness: 9, useNativeDriver: true } as const;

// A 0 → 1 spring that runs from 0 each time `active` turns true.
export function useEntrance(active: boolean) {
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active) return;
    value.setValue(0);
    const spring = Animated.spring(value, { toValue: 1, ...ENTRANCE_SPRING });
    spring.start();
    return () => spring.stop();
  }, [active, value]);
  return value;
}

// A view that drops into place from above the screen's top edge (hidden behind the Dynamic
// Island) when `active` turns true. `style` places it where it comes to rest.
export function DropIn({ active, style, ...rest }: ViewProps & { active: boolean }) {
  const insets = useSafeAreaInsets();
  const entrance = useEntrance(active);
  const translateY = entrance.interpolate({ inputRange: [0, 1], outputRange: [-(insets.top + 52), 0] });
  return <Animated.View {...rest} style={[style, { transform: [{ translateY }] }]} />;
}
