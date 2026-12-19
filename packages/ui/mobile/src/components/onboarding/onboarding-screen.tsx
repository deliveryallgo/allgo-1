import { Image, Text, View, type ImageSourcePropType } from 'react-native';
import { Button, PressableFeedback } from 'heroui-native';
import { mobileAppName } from '../../lib/app-name';

export interface OnboardingSlide {
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
}

/**
 * Filters untrusted remote config payloads down to valid onboarding slides.
 */
export function sanitizeOnboardingSlides(input: unknown): OnboardingSlide[] {
  if (!Array.isArray(input)) return [];
  return input.filter(
    (slide): slide is OnboardingSlide =>
      Boolean(slide) &&
      typeof slide === 'object' &&
      typeof (slide as { title?: unknown }).title === 'string' &&
      (slide as { title: string }).title.trim().length > 0,
  );
}

export interface OnboardingScreenProps {
  slide: OnboardingSlide;
  slideCount: number;
  slideIndex: number;
  isLastSlide: boolean;
  onNext: () => void;
  onSkip: () => void;
  brandName?: string;
  brandIcon?: ImageSourcePropType;
  fallbackImage?: ImageSourcePropType;
  continueLabel?: string;
  getStartedLabel?: string;
  skipLabel?: string;
}

/**
 * Shared full-screen introductory carousel displayed before first sign-in
 * when remote onboarding slides are configured.
 */
export function OnboardingScreen({
  slide,
  slideCount,
  slideIndex,
  isLastSlide,
  onNext,
  onSkip,
  brandName = mobileAppName,
  brandIcon,
  fallbackImage,
  continueLabel = 'Continue',
  getStartedLabel = 'Get started',
  skipLabel = 'Skip',
}: OnboardingScreenProps) {
  const heroSource = slide.imageUrl ? { uri: slide.imageUrl } : fallbackImage;

  return (
    <View className="flex-1 bg-background px-6 pb-8 pt-12">
      <View className="flex-row items-center justify-center gap-2">
        {brandIcon ? (
          <Image
            source={brandIcon}
            className="h-10 w-10"
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        ) : null}
        <Text className="text-2xl font-extrabold text-foreground">{brandName}</Text>
      </View>

      <View className="flex-1 items-center justify-center gap-6">
        {heroSource ? (
          <Image
            source={heroSource}
            className="h-64 w-full rounded-3xl"
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        ) : null}

        <View className="gap-2 px-4">
          <Text
            accessibilityRole="header"
            className="text-center text-2xl font-extrabold text-foreground"
          >
            {slide.title}
          </Text>
          {slide.subtitle ? (
            <Text className="text-center text-sm text-muted">{slide.subtitle}</Text>
          ) : null}
        </View>

        <View
          className="flex-row items-center gap-2"
          accessible
          accessibilityLabel={`Step ${slideIndex + 1} of ${slideCount}`}
        >
          {Array.from({ length: slideCount }, (_, index) => (
            <View
              key={index}
              className={`h-2 rounded-full ${index === slideIndex ? 'w-7 bg-accent' : 'w-2 bg-border'}`}
            />
          ))}
        </View>
      </View>

      <Button className="min-h-12 rounded-2xl" onPress={onNext}>
        <Button.Label>{isLastSlide ? getStartedLabel : continueLabel}</Button.Label>
      </Button>

      {!isLastSlide ? (
        <PressableFeedback
          onPress={onSkip}
          className="min-h-11 items-center justify-center py-3"
          accessibilityRole="button"
          accessibilityLabel="Skip onboarding"
        >
          <Text className="text-sm font-semibold text-muted">{skipLabel}</Text>
        </PressableFeedback>
      ) : null}
    </View>
  );
}
