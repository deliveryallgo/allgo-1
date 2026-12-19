import { useCallback, useEffect, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { sanitizeOnboardingSlides, type OnboardingSlide } from '@org/ui-mobile';
import { mobileCustomerApi } from '../lib/auth';

const ONBOARDING_SEEN_KEY = 'allgo.customer.onboarding.seen';
/** Max time the splash screen may wait on remote onboarding config. */
const CONFIG_TIMEOUT_MS = 4000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
        return undefined;
      })
      .catch((error: unknown) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

export function useOnboarding() {
  const [isChecking, setIsChecking] = useState(true);
  const [slides, setSlides] = useState<OnboardingSlide[]>([]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    let active = true;

    async function check() {
      try {
        const hasSeen = await SecureStore.getItemAsync(ONBOARDING_SEEN_KEY);
        if (hasSeen === 'true') return;

        const config = await withTimeout(
          mobileCustomerApi.request<{ onboardingSlides?: unknown }>('/app/config'),
          CONFIG_TIMEOUT_MS,
        );
        const configured = sanitizeOnboardingSlides(config.onboardingSlides);
        if (active && configured.length > 0) {
          setSlides(configured);
          setSlideIndex(0);
          setIsVisible(true);
        }
      } catch {
        // Onboarding is optional; never block the app on it.
      } finally {
        if (active) setIsChecking(false);
      }
    }

    void check();
    return () => {
      active = false;
    };
  }, []);

  const finish = useCallback(async () => {
    setIsVisible(false);
    await SecureStore.setItemAsync(ONBOARDING_SEEN_KEY, 'true').catch(() => undefined);
  }, []);

  const next = useCallback(async () => {
    if (slideIndex + 1 < slides.length) {
      setSlideIndex((index) => index + 1);
      return;
    }
    await finish();
  }, [finish, slideIndex, slides.length]);

  return {
    isChecking,
    isVisible: isVisible && slides.length > 0,
    slides,
    slideIndex,
    isLastSlide: slideIndex + 1 >= slides.length,
    next,
    skip: finish,
  };
}
