import '../../global.css';
import { useEffect } from 'react';
import { router, SplashScreen, Stack } from 'expo-router';
import * as SystemUI from 'expo-system-ui';
import { BootErrorScreen, MobileProviders, useMobileStackScreenOptions } from '@org/ui-mobile';
import { startOutboxSync } from '../lib/offline-outbox';
import { SessionProvider, useSession } from '../store/session';
import SessionExpiredScreen from './(auth)/session-expired';

// Keep the native splash visible until the session is resolved,
// so users never see a spinner or a flash of the wrong screen.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function DriverNavigator() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const {
    identity,
    isLoading,
    bootError,
    sessionExpired,
    bootstrap,
    crashRecoveryRoute,
    clearCrashRecoveryRoute,
  } = useSession();

  const isReady = !isLoading;

  useEffect(() => {
    if (isReady) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [isReady]);

  useEffect(() => {
    if (isReady && identity && crashRecoveryRoute) {
      const target = crashRecoveryRoute;
      clearCrashRecoveryRoute();
      router.push(target as never);
    }
  }, [clearCrashRecoveryRoute, crashRecoveryRoute, identity, isReady]);

  useEffect(() => {
    if (!identity) return;
    return startOutboxSync();
  }, [identity]);

  // The native splash is still on screen, so render nothing.
  if (!isReady) return null;

  if (sessionExpired && !identity) {
    return <SessionExpiredScreen />;
  }

  if (bootError && !identity) {
    return <BootErrorScreen message={bootError} onRetry={() => void bootstrap()} />;
  }

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Protected guard={Boolean(identity)}>
        <Stack.Screen name="(protected)" />
      </Stack.Protected>

      <Stack.Protected guard={!identity}>
        <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <MobileProviders
      onBackgroundChange={(color) => void SystemUI.setBackgroundColorAsync(color).catch(() => undefined)}
    >
      <SessionProvider>
        <DriverNavigator />
      </SessionProvider>
    </MobileProviders>
  );
}
