import '../../global.css';
import { useEffect } from 'react';
import { router, SplashScreen, Stack } from 'expo-router';
import * as SystemUI from 'expo-system-ui';
import { resolveIdentityRoute } from '@org/auth/client';
import {
  BootErrorScreen,
  MobileProviders,
  OnboardingScreen,
  useMobileStackScreenOptions,
} from '@org/ui-mobile';
import { useNotificationRouting } from '../hooks/use-notification-routing';
import { useOnboarding } from '../hooks/use-onboarding';
import { ensureCustomerNotificationHandler } from '../lib/notifications';
import { SessionProvider, useSession } from '../store/session';
import SessionExpiredScreen from './(auth)/session-expired';

// Keep the native splash visible until the session and onboarding state are
// resolved, so users never see a spinner or a flash of the wrong screen.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
ensureCustomerNotificationHandler();

function CustomerNavigator() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const {
    identity,
    isLoading,
    sessionExpired,
    bootError,
    bootstrap,
    crashRecoveryRoute,
    clearCrashRecoveryRoute,
  } = useSession();
  const onboarding = useOnboarding();

  const isReady = !isLoading && !onboarding.isChecking;
  const isHomeReady = resolveIdentityRoute(identity, 'customer') === 'home';
  const canNavigate = isReady && Boolean(identity) && isHomeReady && !onboarding.isVisible;

  useNotificationRouting(canNavigate);

  useEffect(() => {
    if (isReady) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [isReady]);

  useEffect(() => {
    if (canNavigate && crashRecoveryRoute) {
      const target = crashRecoveryRoute;
      clearCrashRecoveryRoute();
      router.push(target as never);
    }
  }, [canNavigate, clearCrashRecoveryRoute, crashRecoveryRoute]);

  // The native splash is still on screen, so render nothing.
  if (!isReady) return null;

  if (onboarding.isVisible) {
    return (
      <OnboardingScreen
        slide={onboarding.slides[onboarding.slideIndex]}
        slideCount={onboarding.slides.length}
        slideIndex={onboarding.slideIndex}
        isLastSlide={onboarding.isLastSlide}
        brandIcon={require('../../assets/images/icon.png')}
        fallbackImage={require('../../assets/images/hero-superapp.jpg')}
        onNext={() => void onboarding.next()}
        onSkip={() => void onboarding.skip()}
      />
    );
  }

  if (bootError && !identity) {
    return <BootErrorScreen message={bootError} onRetry={() => void bootstrap()} />;
  }

  if (sessionExpired && !identity) {
    return <SessionExpiredScreen />;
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
        <CustomerNavigator />
      </SessionProvider>
    </MobileProviders>
  );
}
