import { useFonts } from 'expo-font';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Appearance, Platform } from 'react-native';

import { Colors, DisplayFont } from '@/ui/theme';
import { StudioProvider } from '@/shared/storage/studio';

// The app is dark throughout: iOS draws its own parts (glass, keyboards, alerts, menus) dark too,
// whatever the phone's setting. React Native Web has no setColorScheme, and calling it stops the
// web version from starting.
if (Platform.OS !== 'web') Appearance.setColorScheme('dark');

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: Colors.background, card: Colors.card, text: Colors.text },
};

export default function RootLayout() {
  useFonts({ [DisplayFont]: require('@/assets/fonts/CircularStd-Medium.ttf') });

  return (
    <ThemeProvider value={theme}>
      <StudioProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, animation: 'fade' }} />
      </StudioProvider>
    </ThemeProvider>
  );
}
