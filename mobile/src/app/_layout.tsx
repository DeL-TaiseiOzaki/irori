import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { deviceLanguage, setLanguage } from '../core/i18n';
import { ComputersProvider } from '../ui/computers';
import { usePalette } from '../ui/theme';
import { ToastProvider } from '../ui/toast';

// Until a computer says hello, the app speaks the phone's language.
setLanguage(deviceLanguage());

export default function RootLayout() {
  const palette = usePalette();
  const theme = useMemo(() => {
    const base = palette.dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: palette.tx,
        background: palette.bg,
        card: palette.bg,
        text: palette.tx,
        border: palette.hair2,
      },
    };
  }, [palette]);
  return (
    <ThemeProvider value={theme}>
      <ComputersProvider>
        <ToastProvider>
          <StatusBar style={palette.dark ? 'light' : 'dark'} />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: palette.bg },
              headerTintColor: palette.tx,
              headerShadowVisible: false,
              headerTitleStyle: { fontWeight: '600' },
              contentStyle: { backgroundColor: palette.bg },
            }}
          >
            <Stack.Screen name="computer/[id]" options={{ headerShown: false }} />
          </Stack>
        </ToastProvider>
      </ComputersProvider>
    </ThemeProvider>
  );
}
