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
  Platform: { OS: 'ios' },
}));
mockTarget('react-native-svg', () => ({
  default: () => null,
  Svg: () => null,
  Path: () => null,
  Circle: () => null,
  Rect: () => null,
  Ellipse: () => null,
  G: () => null,
  Line: () => null,
  Polygon: () => null,
  Polyline: () => null,
}));
mockTarget('@hugeicons/react-native', () => ({
  HugeiconsIcon: () => null,
}));
mockTarget('react-native-keyboard-controller', () => ({
  KeyboardAwareScrollView: () => null,
  useReanimatedKeyboardAnimation: () => ({ height: { value: 0 }, progress: { value: 0 } }),
}));
mockTarget('react-native-reanimated', () => ({
  default: { View: () => null },
  FadeInDown: { duration: () => ({ delay: () => ({}) }) },
  interpolate: () => 0,
  useAnimatedStyle: () => ({}),
}));
mockTarget('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
}));
const authScreenLayoutPath = resolve(
  process.cwd(),
  'packages/ui/mobile/src/components/auth/auth-screen-layout.tsx',
);
vi.doMock(authScreenLayoutPath, () => ({ AuthScreenLayout: () => null }));
vi.doMock(pathToFileURL(authScreenLayoutPath).href, () => ({ AuthScreenLayout: () => null }));
mockTarget('expo-router', () => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
}));
mockTarget('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
mockTarget('heroui-native', () => ({
  Alert: Object.assign(() => null, {
    Indicator: () => null,
    Content: () => null,
    Description: () => null,
  }),
  Avatar: Object.assign(() => null, { Fallback: () => null }),
  Button: Object.assign(() => null, { Label: () => null }),
  LinkButton: Object.assign(() => null, { Label: () => null }),
  Card: Object.assign(() => null, {
    Header: () => null,
    Body: () => null,
    Title: () => null,
    Description: () => null,
    Footer: () => null,
  }),
  FieldError: () => null,
  InputGroup: Object.assign(() => null, {
    Prefix: () => null,
    Input: () => null,
  }),
  InputOTP: Object.assign(() => null, {
    Group: () => null,
    Slot: () => null,
    SlotPlaceholder: () => null,
    SlotValue: () => null,
    SlotCaret: () => null,
  }),
  Label: () => null,
  PressableFeedback: () => null,
  REGEXP_ONLY_DIGITS: '^\\d+$',
  Separator: () => null,
  Spinner: () => null,
  TextField: () => null,
  Typography: Object.assign(() => null, {
    Heading: () => null,
    Paragraph: () => null,
  }),
  useThemeColor: () => '#ffffff',
}));

const { formatPhone, isValidIndianMobile, sanitizePhone } =
  await import('../packages/ui/mobile/src/components/primitives/phone-field');
const { getResendLabel, RESEND_COOLDOWN_SECONDS } =
  await import('../packages/ui/mobile/src/components/auth/phone-verification-screen');

describe('mobile auth UI helpers', () => {
  it('sanitizePhone strips non-digits and caps at 10 digits', () => {
    expect(sanitizePhone('+91 98765-43210')).toBe('9876543210');
    expect(sanitizePhone('98765 43210')).toBe('9876543210');
    expect(sanitizePhone('abc123def456')).toBe('123456');
  });

  it('formatPhone formats 10-digit numbers as 5+5 with a space', () => {
    expect(formatPhone('98765')).toBe('98765');
    expect(formatPhone('987654')).toBe('98765 4');
    expect(formatPhone('9876543210')).toBe('98765 43210');
  });

  it('isValidIndianMobile validates 10 digits starting with 6-9', () => {
    expect(isValidIndianMobile('9876543210')).toBe(true);
    expect(isValidIndianMobile('6000000000')).toBe(true);
    expect(isValidIndianMobile('5876543210')).toBe(false);
    expect(isValidIndianMobile('987654321')).toBe(false);
    expect(isValidIndianMobile('98765432101')).toBe(false);
  });

  it('getResendLabel formats cooldown and loading states', () => {
    expect(RESEND_COOLDOWN_SECONDS).toBe(30);
    expect(getResendLabel(0, true)).toBe('Sending...');
    expect(getResendLabel(12, false)).toBe('Resend OTP in 12s');
    expect(getResendLabel(0, false)).toBe('Resend OTP');
  });
});
