import '../../global.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { router, SplashScreen, Stack } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { Button, PressableFeedback } from 'heroui-native';
import { MobileProviders, mobileAppName, useMobileStackScreenOptions } from '@org/ui-mobile';
import { mobileCustomerApi } from '../lib/auth';
import {
  ensureCustomerNotificationHandler,
  resolveNotificationDeepLink,
} from '../lib/notifications';
import { SessionProvider, useSession } from '../store/session';
import SessionExpiredScreen from './(auth)/session-expired';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
ensureCustomerNotificationHandler();

interface OnboardingSlide {
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
}

function SplashScreenController() {
  const { isLoading } = useSession();

  useEffect(() => {
    if (!isLoading) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [isLoading]);

  return null;
}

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
  const [slides, setSlides] = useState<OnboardingSlide[]>([]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [showingOnboarding, setShowingOnboarding] = useState(false);
  const handledNotificationIdsRef = useRef<Set<string>>(new Set());
  const pendingNotificationRouteRef = useRef<string | null>(null);

  const handleNotificationResponse = useCallback(
    (response: Notifications.NotificationResponse | null | undefined) => {
      if (!response) return;
      const identifier = response.notification.request.identifier;
      if (identifier && handledNotificationIdsRef.current.has(identifier)) {
        return;
      }
      const rawData = response.notification.request.content.data as
        Record<string, unknown> | undefined;
      const target = resolveNotificationDeepLink(rawData);
      if (!target) return;

      if (identifier) {
        handledNotificationIdsRef.current.add(identifier);
      }

      if (!isLoading && identity && !showingOnboarding) {
        router.push(target as never);
      } else {
        pendingNotificationRouteRef.current = target;
      }
    },
    [identity, isLoading, showingOnboarding],
  );

  useEffect(() => {
    if (Platform.OS === 'web') return;

    let active = true;
    if (typeof Notifications.getLastNotificationResponseAsync === 'function') {
      void Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          if (active && response) {
            handleNotificationResponse(response);
          }
          return undefined;
        })
        .catch(() => undefined);
    }

    const subscription =
      typeof Notifications.addNotificationResponseReceivedListener === 'function'
        ? Notifications.addNotificationResponseReceivedListener((response) => {
            handleNotificationResponse(response);
          })
        : null;

    return () => {
      active = false;
      subscription?.remove();
    };
  }, [handleNotificationResponse]);

  useEffect(() => {
    if (!isLoading && identity && !showingOnboarding && pendingNotificationRouteRef.current) {
      const target = pendingNotificationRouteRef.current;
      pendingNotificationRouteRef.current = null;
      router.push(target as never);
    }
  }, [identity, isLoading, showingOnboarding]);

  useEffect(() => {
    let active = true;
    async function checkOnboarding() {
      try {
        const hasSeen = await SecureStore.getItemAsync('allgo.customer.onboarding.seen');
        if (!active || hasSeen === 'true') return;
        const config = await mobileCustomerApi.request<{ onboardingSlides?: OnboardingSlide[] }>(
          '/app/config',
        );
        const configuredSlides = Array.isArray(config.onboardingSlides)
          ? config.onboardingSlides.filter(
              (slide) => slide && typeof slide.title === 'string' && slide.title.trim(),
            )
          : [];
        if (active && configuredSlides.length > 0) {
          setSlides(configuredSlides);
          setSlideIndex(0);
          setShowingOnboarding(true);
        }
      } catch {
        // ignore non-fatal onboarding config errors
      }
    }
    void checkOnboarding();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isLoading && identity && crashRecoveryRoute && !showingOnboarding) {
      const target = crashRecoveryRoute;
      clearCrashRecoveryRoute();
      router.push(target as never);
    }
  }, [clearCrashRecoveryRoute, crashRecoveryRoute, identity, isLoading, showingOnboarding]);

  const finishOnboarding = useCallback(async () => {
    await SecureStore.setItemAsync('allgo.customer.onboarding.seen', 'true').catch(() => undefined);
    setShowingOnboarding(false);
  }, []);

  const continueOnboarding = useCallback(async () => {
    if (slideIndex + 1 < slides.length) {
      setSlideIndex((index) => index + 1);
      return;
    }
    await finishOnboarding();
  }, [finishOnboarding, slideIndex, slides.length]);

  if (showingOnboarding && slides[slideIndex]) {
    const slide = slides[slideIndex];
    return (
      <View className="flex-1 bg-background px-6 pt-12 pb-8">
        <View className="flex-row items-center justify-center gap-2">
          <Image
            source={require('../../assets/images/icon.png')}
            className="h-10 w-10"
            resizeMode="contain"
          />
          <Text className="text-2xl font-extrabold text-foreground">{mobileAppName}</Text>
        </View>
        <View className="flex-1 items-center justify-center gap-6">
          <Image
            source={
              slide.imageUrl
                ? { uri: slide.imageUrl }
                : require('../../assets/images/hero-superapp.jpg')
            }
            className="h-64 w-full rounded-3xl"
            resizeMode="contain"
          />
          <View className="gap-2 px-4">
            <Text className="text-center text-2xl font-extrabold text-foreground">
              {slide.title}
            </Text>
            {slide.subtitle ? (
              <Text className="text-center text-sm text-muted">{slide.subtitle}</Text>
            ) : null}
          </View>
          <View className="flex-row items-center gap-2">
            {slides.map((item, index) => (
              <View
                key={`${item.title}-${index}`}
                className={`h-2 rounded-full ${index === slideIndex ? 'w-7 bg-accent' : 'w-2 bg-border'}`}
              />
            ))}
          </View>
        </View>
        <Button className="min-h-12 rounded-2xl" onPress={() => void continueOnboarding()}>
          <Button.Label>{slideIndex + 1 < slides.length ? 'Continue' : 'Get Started'}</Button.Label>
        </Button>
        {slideIndex + 1 < slides.length ? (
          <PressableFeedback onPress={() => void finishOnboarding()} className="items-center py-4">
            <Text className="text-sm font-semibold text-muted">Skip</Text>
          </PressableFeedback>
        ) : null}
      </View>
    );
  }

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <ActivityIndicator size="large" />
        <Text className="text-sm font-medium text-muted">Loading {mobileAppName}...</Text>
      </View>
    );
  }

  if (bootError && !identity) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text className="text-center text-base font-semibold text-foreground">
          Unable to load {mobileAppName}
        </Text>
        <Text className="text-center text-xs text-muted">{bootError}</Text>
        <Button className="rounded-full" onPress={() => void bootstrap()}>
          <Button.Label>Retry</Button.Label>
        </Button>
      </View>
    );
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
    <MobileProviders>
      <SessionProvider>
        <SplashScreenController />
        <CustomerNavigator />
      </SessionProvider>
    </MobileProviders>
  );
}
