import { memo, type ReactNode, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  type ImageSourcePropType,
  Linking,
  Pressable,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Button } from 'heroui-native/button';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useAuthScale } from '../../hooks/use-auth-scale';
import { OtpInput } from '../primitives/otp-input';
import { formatPhone, isValidIndianMobile, PhoneField } from '../primitives/phone-field';
import { AuthScreenLayout } from './auth-screen-layout';

export const RESEND_COOLDOWN_SECONDS = 30;

export function getResendLabel(cooldown: number, isResending: boolean): string {
  if (isResending) return 'Sending...';
  if (cooldown > 0) return `Resend OTP (${cooldown}s)`;
  return 'Resend OTP';
}

export interface PhoneLoginTheme {
  logo?: ReactNode;
  illustration?: ImageSourcePropType;
  tagline: [string, string];
  title: string;
  subtitle: string;
  termsUrl: string;
  privacyUrl: string;
}

export interface PhoneAuthClient {
  phoneNumber: {
    sendOtp: (input: { phoneNumber: string }) => Promise<{ error?: { message?: string } | null }>;
    verify: (input: {
      phoneNumber: string;
      code: string;
    }) => Promise<{ error?: { message?: string } | null }>;
  };
}

export interface PhoneLoginScreenProps {
  role: 'customer' | 'driver' | 'merchant';
  theme: PhoneLoginTheme;
  authClient: PhoneAuthClient;
  onAuthenticated: () => Promise<void>;
}

const ArrowRightIcon = memo(function ArrowRightIcon({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden>
      <Path
        d="M5 12H19M19 12L13 6M19 12L13 18"
        stroke="#FFFFFF"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
});

export function PhoneLoginScreen({ theme, authClient, onAuthenticated }: PhoneLoginScreenProps) {
  const { sc } = useAuthScale();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const phoneValid = isValidIndianMobile(phone);
  const otpValid = code.length === 6;
  const isButtonDisabled = isSubmitting || (step === 'phone' ? !phoneValid : !otpValid);

  const handlePhoneChange = useCallback((next: string) => {
    setPhone(next);
    setError(null);
  }, []);

  const handlePhoneBlur = useCallback(() => {
    setTouched(true);
    if (phone.length > 0 && !isValidIndianMobile(phone)) {
      setError('Enter a valid 10-digit mobile number');
    }
  }, [phone]);

  const handleCodeChange = useCallback((next: string) => {
    setCode(next);
    setError(null);
  }, []);

  const handleSendOtp = useCallback(async () => {
    setTouched(true);
    if (!isValidIndianMobile(phone)) {
      setError('Enter a valid 10-digit mobile number');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await authClient.phoneNumber.sendOtp({ phoneNumber: phone });
      if (res.error) {
        setError(res.error.message || 'Unable to send OTP. Please try again.');
        return;
      }
      setStep('otp');
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send OTP. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [authClient, phone]);

  const handleVerifyOtp = useCallback(async () => {
    if (code.length !== 6) {
      setError('Enter the 6-digit verification code');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await authClient.phoneNumber.verify({ phoneNumber: phone, code });
      if (res.error) {
        setError(res.error.message || 'Invalid verification code');
        return;
      }
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [authClient, code, onAuthenticated, phone]);

  const handleResend = useCallback(async () => {
    if (cooldown > 0 || isResending || isSubmitting) return;
    setIsResending(true);
    setError(null);
    try {
      const res = await authClient.phoneNumber.sendOtp({ phoneNumber: phone });
      if (res.error) {
        setError(res.error.message || 'Unable to resend OTP. Please try again.');
        return;
      }
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend OTP. Please try again.');
    } finally {
      setIsResending(false);
    }
  }, [authClient, cooldown, isResending, isSubmitting, phone]);

  const handleChangeNumber = useCallback(() => {
    setStep('phone');
    setCode('');
    setError(null);
  }, []);

  const displayError = touched || step === 'otp' ? error : null;

  return (
    <AuthScreenLayout logo={theme.logo} illustration={theme.illustration} tagline={theme.tagline}>
      <Text
        className="text-center font-extrabold text-[var(--auth-navy)]"
        style={{ fontSize: sc(32), lineHeight: sc(40) }}
        accessibilityRole="header"
      >
        {step === 'phone' ? theme.title : 'Enter verification code'}
      </Text>

      <Text
        className="mt-2 text-center text-[var(--auth-muted)]"
        style={{ fontSize: sc(18), lineHeight: sc(24) }}
      >
        {step === 'phone'
          ? theme.subtitle
          : `Enter the 6-digit code sent to +91 ${formatPhone(phone)}`}
      </Text>

      <View className="mt-6">
        {step === 'phone' ? (
          <PhoneField
            variant="auth"
            value={phone}
            onChangeText={handlePhoneChange}
            onBlur={handlePhoneBlur}
            error={displayError}
          />
        ) : (
          <View className="gap-3">
            <OtpInput value={code} onChangeText={handleCodeChange} />
            <View className="flex-row items-center justify-between pt-1">
              <Pressable
                onPress={handleChangeNumber}
                disabled={isSubmitting}
                accessibilityRole="button"
                accessibilityLabel="Change mobile number"
                className="min-h-[44px] justify-center"
              >
                <Text
                  className="font-semibold text-[var(--auth-blue)]"
                  style={{ fontSize: sc(15) }}
                >
                  Change number
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handleResend()}
                disabled={cooldown > 0 || isResending || isSubmitting}
                accessibilityRole="button"
                accessibilityLabel="Resend OTP"
                className="min-h-[44px] justify-center"
              >
                <Text
                  className={`font-semibold ${
                    cooldown > 0 || isResending
                      ? 'text-[var(--auth-muted)]'
                      : 'text-[var(--auth-blue)]'
                  }`}
                  style={{ fontSize: sc(15) }}
                >
                  {getResendLabel(cooldown, isResending)}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>

      <View className="justify-center" style={{ height: sc(34) }} accessibilityLiveRegion="polite">
        {displayError ? (
          <Text
            className="text-center font-medium text-[var(--auth-error)]"
            style={{ fontSize: sc(14) }}
          >
            {displayError}
          </Text>
        ) : null}
      </View>

      <Button
        isDisabled={isButtonDisabled}
        onPress={() => void (step === 'phone' ? handleSendOtp() : handleVerifyOtp())}
        className="relative overflow-hidden bg-transparent p-0"
        style={{ height: sc(68), borderRadius: sc(22), opacity: 1 }}
        accessibilityLabel={step === 'phone' ? 'Continue' : 'Verify and continue'}
      >
        <Svg
          className="absolute inset-0 h-full w-full"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
          accessibilityElementsHidden
        >
          <Defs>
            <LinearGradient id="authBtnGrad" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={isButtonDisabled ? '#A9C6FF' : '#2F86FF'} />
              <Stop offset="1" stopColor={isButtonDisabled ? '#97B7F6' : '#0B57E0'} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100" height="100" fill="url(#authBtnGrad)" />
        </Svg>

        <View className="w-full flex-row items-center justify-center px-6">
          {isSubmitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text className="font-bold text-white" style={{ fontSize: sc(21) }}>
              {step === 'phone' ? 'Continue' : 'Verify & Continue'}
            </Text>
          )}
          {!isSubmitting ? (
            <View className="absolute" style={{ right: sc(24) }}>
              <ArrowRightIcon size={sc(22)} />
            </View>
          ) : null}
        </View>
      </Button>

      <View className="my-6 h-px bg-[var(--auth-hairline)]" />

      <Text
        className="text-center text-[var(--auth-muted)]"
        style={{ fontSize: sc(15), lineHeight: sc(23) }}
      >
        By continuing, you agree to our{' '}
        <Text
          className="font-semibold text-[var(--auth-blue)]"
          accessibilityRole="link"
          onPress={() => {
            if (theme.termsUrl.startsWith('/')) router.push(theme.termsUrl as never);
            else void Linking.openURL(theme.termsUrl);
          }}
        >
          Terms of Service
        </Text>{' '}
        and{' '}
        <Text
          className="font-semibold text-[var(--auth-blue)]"
          accessibilityRole="link"
          onPress={() => {
            if (theme.privacyUrl.startsWith('/')) router.push(theme.privacyUrl as never);
            else void Linking.openURL(theme.privacyUrl);
          }}
        >
          Privacy Policy
        </Text>
        .
      </Text>
    </AuthScreenLayout>
  );
}
