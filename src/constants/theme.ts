import { Platform } from 'react-native';

import '@/global.css';

// The app is dark throughout.
export const Colors = {
  background: '#000000',
  card: '#1C1C1E',
  fill: '#2C2C2E',
  text: '#FFFFFF',
  textSecondary: '#AEAEB2',
  // Large titles only; too dim for body copy.
  textTertiary: '#8E8E93',
  hairline: 'rgba(255, 255, 255, 0.10)',
  glass: 'rgba(28, 28, 30, 0.86)',
  dot: '#48484A',
  record: '#FF453A',
} as const;

export type ThemeColor = keyof typeof Colors;

// SF Pro on iOS; the closest system face elsewhere.
export const FontFamily = Platform.select({
  web: '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif',
  default: undefined,
});

// Circular Std Medium, the display face in the Figma boards (titles, names, section labels).
// Loaded at launch in the root layout; text falls back to the system face until it is ready.
export const DisplayFont = 'CircularStd-Medium';

export const Shadow = { boxShadow: '0px 4px 18px rgba(0, 0, 0, 0.45)' } as const;

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = { tile: 14, card: 20 } as const;
export const Gutter = Spacing.three;
export const MaxContentWidth = 560;
// Room left under scrolling content for the floating tab bar.
export const TabBarSpace = 88;
