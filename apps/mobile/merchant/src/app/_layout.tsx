import '../../global.css';
import { useEffect } from 'react';
import { SplashScreen, Stack } from 'expo-router';
import * as SystemUI from 'expo-system-ui';
import { resolveIdentityRoute } from '@org/auth/client';
import { BootErrorScreen, MobileProviders, useMobileStackScreenOptions } from '@org/ui-mobile';
import { startOutboxNetworkMonitor } from '../lib/offline-outbox';
import { useMerchantPushNotifications } from '../lib/push-notifications';
import { SessionProvider, useSession } from '../store/session';
import SessionExpiredScreen from './(auth)/session-expired';

// Keep the native splash visible until the session is resolved,
// so users never see a spinner or a flash of the wrong screen.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function MerchantNavigator() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity, isLoading, sessionExpired, bootError, bootstrap } = useSession();
  const isHomeReady = resolveIdentityRoute(identity, 'merchant') === 'home';
  const isReady = !isLoading;

  useMerchantPushNotifications({
    enabled: Boolean(identity) && isHomeReady,
    userId: identity?.userId,
  });

  useEffect(() => {
    if (isReady) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [isReady]);

  useEffect(() => {
    if (!identity || !isHomeReady) {
      return;
    }
    return startOutboxNetworkMonitor();
  }, [identity, isHomeReady]);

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
        <MerchantNavigator />
      </SessionProvider>
    </MobileProviders>
  );
}
