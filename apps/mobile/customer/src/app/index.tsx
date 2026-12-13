import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { Redirect } from 'expo-router';
import { Button } from 'heroui-native';
import * as SecureStore from 'expo-secure-store';
import { mobileCustomerApi } from '../lib/auth';
import { useSession } from '../store/session';

interface OnboardingSlide {
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
}

export default function Index() {
  const { bootstrap } = useSession();
  const [target, setTarget] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [slides, setSlides] = useState<OnboardingSlide[]>([]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [showingOnboarding, setShowingOnboarding] = useState(false);

  const completeBootstrap = useCallback(async () => {
    setShowingOnboarding(false);
    setRetryable(false);
    setErrorMessage(null);
    setTarget(null);
    const res = await bootstrap();
    if (res.target === 'retry') {
      setRetryable(true);
      setErrorMessage('Your session could not be checked. Try again when you are online.');
    } else if (res.crashRecoveryRoute) {
      setTarget(res.crashRecoveryRoute);
    } else if (res.target === 'home') {
      try {
        const addresses = await mobileCustomerApi.request<Array<{ id: string }>>('/customers/addresses');
        setTarget(addresses.length === 0 ? '/location' : '/(tabs)/home');
      } catch {
        setTarget('/(tabs)/home');
      }
    } else if (res.target === 'login') {
      setTarget('/(auth)/login');
    } else {
      setTarget('/(auth)/register');
    }
  }, [bootstrap]);

  const runBoot = useCallback(async () => {
    setRetryable(false);
    setErrorMessage(null);
    setTarget(null);
    try {
      const config = await mobileCustomerApi.request<{ onboardingSlides?: OnboardingSlide[] }>(
        '/app/config',
      );
      const configuredSlides = Array.isArray(config.onboardingSlides)
        ? config.onboardingSlides.filter(
            (slide) => slide && typeof slide.title === 'string' && slide.title.trim(),
          )
        : [];
      const hasSeenOnboarding = await SecureStore.getItemAsync('allgo.customer.onboarding.seen');
      if (configuredSlides.length > 0 && hasSeenOnboarding !== 'true') {
        setSlides(configuredSlides);
        setSlideIndex(0);
        setShowingOnboarding(true);
        return;
      }
      await completeBootstrap();
    } catch (error) {
      setRetryable(true);
      setErrorMessage(error instanceof Error ? error.message : 'Unable to load app configuration');
    }
  }, [completeBootstrap]);

  const finishOnboarding = useCallback(async () => {
    await SecureStore.setItemAsync('allgo.customer.onboarding.seen', 'true');
    await completeBootstrap();
  }, [completeBootstrap]);

  const continueOnboarding = useCallback(async () => {
    if (slideIndex + 1 < slides.length) {
      setSlideIndex((index) => index + 1);
      return;
    }
    await finishOnboarding();
  }, [finishOnboarding, slideIndex, slides.length]);

  useEffect(() => {
    let active = true;
    void runBoot().catch(() => {
      if (active) setRetryable(true);
    });
    return () => {
      active = false;
    };
  }, [runBoot]);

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
          <Text className="text-2xl font-extrabold text-foreground">AllGo</Text>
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
          <Pressable onPress={() => void finishOnboarding()} className="items-center py-4">
            <Text className="text-sm font-semibold text-muted">Skip</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  if (retryable) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text className="text-center text-base font-semibold text-foreground">
          Unable to load AllGo
        </Text>
        <Text className="text-center text-xs text-muted">
          {errorMessage ?? 'Your session is preserved. Check your connection and try again.'}
        </Text>
        <Button className="rounded-full" onPress={() => void runBoot()}>
          <Button.Label>Retry</Button.Label>
        </Button>
      </View>
    );
  }

  if (!target) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return <Redirect href={target as never} />;
}
