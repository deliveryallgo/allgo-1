import '../../global.css';
import { useEffect } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { SplashScreen, Stack } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { Button } from 'heroui-native';
import { MobileProviders, mobileAppName, useMobileStackScreenOptions } from '@org/ui-mobile';
import { startOutboxNetworkMonitor } from '../lib/offline-outbox';
import { useMerchantPushNotifications } from '../lib/push-notifications';
import { SessionProvider, useSession } from '../store/session';
import SessionExpiredScreen from './(auth)/session-expired';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function SplashScreenController() {
  const { isLoading } = useSession();

  useEffect(() => {
    if (!isLoading) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [isLoading]);

  return null;
}

function MerchantNavigator() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity, isLoading, sessionExpired, bootError, bootstrap } = useSession();
  const isHomeReady = resolveIdentityRoute(identity, 'merchant') === 'home';

  useMerchantPushNotifications({
    enabled: Boolean(identity) && isHomeReady,
    userId: identity?.userId,
  });

  useEffect(() => {
    if (!identity || !isHomeReady) {
      return;
    }
    return startOutboxNetworkMonitor();
  }, [identity, isHomeReady]);

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <ActivityIndicator size="large" />
        <Text className="text-base font-semibold text-foreground">
          {mobileAppName}
        </Text>
      </View>
    );
  }

  if (sessionExpired && !identity) {
    return <SessionExpiredScreen />;
  }

  if (bootError && !identity) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text className="text-center text-base font-semibold text-foreground">
          Unable to verify your session
        </Text>
        <Text className="text-center text-sm text-muted">{bootError}</Text>
        <Button className="rounded-full" onPress={() => void bootstrap()}>
          <Button.Label>Retry</Button.Label>
        </Button>
      </View>
    );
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
    <MobileProviders>
      <SessionProvider>
        <SplashScreenController />
        <MerchantNavigator />
      </SessionProvider>
    </MobileProviders>
  );
}
