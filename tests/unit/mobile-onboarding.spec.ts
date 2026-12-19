import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const mobileUiRequire = createRequire(resolve(process.cwd(), 'packages/ui/mobile/package.json'));
const mockTarget = (specifier: string, factory: () => unknown) => {
  const resolved = mobileUiRequire.resolve(specifier);
  vi.doMock(specifier, factory);
  vi.doMock(resolved, factory);
  vi.doMock(pathToFileURL(resolved).href, factory);
};

mockTarget('react-native', () => ({
  Image: () => null,
  Text: () => null,
  View: () => null,
}));
mockTarget('heroui-native', () => ({
  Button: Object.assign(() => null, { Label: () => null }),
  PressableFeedback: () => null,
}));

const { sanitizeOnboardingSlides } =
  await import('../../packages/ui/mobile/src/components/onboarding/onboarding-screen');

describe('sanitizeOnboardingSlides', () => {
  it('returns an empty array for non-array inputs', () => {
    expect(sanitizeOnboardingSlides(undefined)).toEqual([]);
    expect(sanitizeOnboardingSlides(null)).toEqual([]);
    expect(sanitizeOnboardingSlides({})).toEqual([]);
    expect(sanitizeOnboardingSlides('slides')).toEqual([]);
  });

  it('keeps only objects with a non-empty string title', () => {
    const result = sanitizeOnboardingSlides([
      null,
      undefined,
      'invalid',
      { title: '' },
      { title: '   ' },
      { title: 123 },
      { title: 'Welcome', subtitle: 'Fast delivery' },
      { title: 'Track live', imageUrl: 'https://example.com/hero.png' },
    ]);

    expect(result).toEqual([
      { title: 'Welcome', subtitle: 'Fast delivery' },
      { title: 'Track live', imageUrl: 'https://example.com/hero.png' },
    ]);
  });
});
