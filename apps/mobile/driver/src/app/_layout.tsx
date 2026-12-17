import '../../global.css';
import { useEffect } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router, SplashScreen, Stack } from 'expo-router';
import { Button } from 'heroui-native';
import { MobileProviders, mobileAppName, useMobileStackScreenOptions } from '@org/ui-mobile';
import { startOutboxSync } from '../lib/offline-outbox';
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

  useEffect(() => {
    if (!isLoading && identity && crashRecoveryRoute) {
      const target = crashRecoveryRoute;
      clearCrashRecoveryRoute();
      router.push(target as never);
    }
  }, [clearCrashRecoveryRoute, crashRecoveryRoute, identity, isLoading]);

  useEffect(() => {
    if (!identity) return;
    return startOutboxSync();
  }, [identity]);

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <ActivityIndicator size="large" />
        <Text className="text-sm font-medium text-muted">{mobileAppName}</Text>
      </View>
    );
  }

  if (sessionExpired && !identity) {
    return <SessionExpiredScreen />;
  }

  if (!isLoading && bootError && !identity) {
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
        <DriverNavigator />
      </SessionProvider>
    </MobileProviders>
  );
}
