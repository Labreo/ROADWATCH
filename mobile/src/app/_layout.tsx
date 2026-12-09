// Must run before heroui-native loads (web preview only; empty on phones).
import '@/lib/webShim';
import '../../global.css';

import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { HeroUINativeProvider } from 'heroui-native';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

// Registers the Bump Radar background task; must load before any ride starts.
import '@/lib/rideSession';
import { useLiveReports } from '@/lib/queries';
import { loadLanguage } from '@/lib/i18n';
import { ensureSession } from '@/lib/supabase';

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = { anchor: '(tabs)' };

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

/** Keeps reports live and gives the install its quiet anonymous account. */
function Live() {
  useLiveReports();
  useEffect(() => {
    ensureSession().catch(() => undefined);
    loadLanguage();
  }, []);
  return null;
}

export default function RootLayout() {
  const [loaded, error] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) SplashScreen.hideAsync();
  }, [loaded]);

  if (!loaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HeroUINativeProvider>
        <QueryClientProvider client={queryClient}>
          <Live />
          <StatusBar style="auto" />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="report/new" options={{ presentation: 'modal' }} />
            <Stack.Screen name="report/[id]" options={{ presentation: 'modal' }} />
            <Stack.Screen name="street/[id]" options={{ presentation: 'modal' }} />
            <Stack.Screen name="staff/index" options={{ presentation: 'modal' }} />
            <Stack.Screen name="staff/sign-in" options={{ presentation: 'modal' }} />
          </Stack>
        </QueryClientProvider>
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  );
}
