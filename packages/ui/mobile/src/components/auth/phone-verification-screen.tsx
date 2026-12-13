import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, LinkButton, Typography } from 'heroui-native';
import { View } from 'react-native';
import { OtpInput } from '../primitives/otp-input';
import { formatPhone } from '../primitives/phone-field';
import { useToast } from '../primitives/toast';
import type { PhoneAuthClient, PhoneLoginTheme } from './phone-login-screen';
import { AuthPrimaryButton } from './auth-primary-button';
import { AuthScreenLayout } from './auth-screen-layout';

export const RESEND_COOLDOWN_SECONDS = 30;

export function getResendLabel(cooldown: number, isResending: boolean): string {
  if (isResending) return 'Sending...';
  if (cooldown > 0) return `Resend OTP in ${cooldown}s`;
  return 'Resend OTP';
}

export interface PhoneVerificationScreenProps {
  theme: Pick<PhoneLoginTheme, 'brandName' | 'tagline'>;
  authClient: PhoneAuthClient;
  phoneNumber: string;
  onAuthenticated: () => Promise<void>;
  onChangeNumber: () => void;
}

export function PhoneVerificationScreen({
  theme,
  authClient,
  phoneNumber,
  onAuthenticated,
  onChangeNumber,
}: PhoneVerificationScreenProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
  const { showToast } = useToast();

  const displayPhone = phoneNumber.startsWith('+')
    ? phoneNumber
    : `+91 ${formatPhone(phoneNumber)}`;

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleVerify = useCallback(
    async (value: string) => {
      if (isSubmitting) return;
      if (value.length !== 6) {
        setError('Enter the complete 6-digit verification code.');
        return;
      }

      setIsSubmitting(true);
      setError(null);
      try {
        const result = await authClient.phoneNumber.verify({ phoneNumber, code: value });
        if (result.error) {
          setError(result.error.message || 'Invalid or expired verification code.');
          return;
        }
        await onAuthenticated();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Verification failed. Please try again.');
      } finally {
        setIsSubmitting(false);
      }
    },
    [authClient, isSubmitting, onAuthenticated, phoneNumber],
  );

  const handleCodeChange = useCallback(
    (next: string) => {
      if (next === code) return;
      setCode(next);
      setError(null);
      // Submit as soon as autofill or typing completes the code
      if (next.length === 6) void handleVerify(next);
    },
    [code, handleVerify],
  );

  const handleResend = useCallback(async () => {
    if (cooldown > 0 || isResending || isSubmitting) return;
    setIsResending(true);
    setError(null);
    try {
      const result = await authClient.phoneNumber.sendOtp({ phoneNumber });
      if (result.error) {
        setError(result.error.message || 'Unable to resend the code. Please try again.');
        return;
      }
      setCode('');
      setCooldown(RESEND_COOLDOWN_SECONDS);
      showToast({
        title: 'New code sent',
        description: `Check SMS for the 6-digit code sent to ${displayPhone}.`,
        tone: 'info',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend the code. Please try again.');
    } finally {
      setIsResending(false);
    }
  }, [authClient, cooldown, displayPhone, isResending, isSubmitting, phoneNumber, showToast]);

  const verifyButton = (
    <AuthPrimaryButton
      label="Verify & Continue"
      loadingLabel="Verifying..."
      isDisabled={isSubmitting || isResending || code.length !== 6}
      isLoading={isSubmitting}
      onPress={() => void handleVerify(code)}
    />
  );

  return (
    <AuthScreenLayout brandName={theme.brandName} tagline={theme.tagline}>
      <Card.Header className="gap-1 px-2 pb-2">
        <Card.Title className="text-xl font-semibold tracking-tight text-foreground">
          Verify your phone
        </Card.Title>
        <Card.Description className="text-sm leading-relaxed text-muted">
          Enter the 6-digit code sent via SMS.
        </Card.Description>
      </Card.Header>

      <Card.Body className="gap-5 px-2 py-0">
        {error ? (
          <Alert
            status="danger"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="rounded-xl border border-danger/35 bg-danger/5 px-3 py-2"
          >
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description className="text-sm">{error}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}

        <View className="flex-row flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-secondary/70 px-4 py-3">
          <Typography.Paragraph type="body-xs" color="muted">
            Verification code sent to
          </Typography.Paragraph>
          <Typography
            type="body-xs"
            weight="semibold"
            className="text-foreground"
            accessibilityLabel={displayPhone}
          >
            {displayPhone}
          </Typography>
        </View>

        <OtpInput
          value={code}
          onChangeText={handleCodeChange}
          isDisabled={isSubmitting || isResending}
          isInvalid={Boolean(error)}
          onSubmit={() => void handleVerify(code)}
        />

        <View className="items-end justify-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onPress={() => void handleResend()}
            isDisabled={cooldown > 0 || isResending || isSubmitting}
            accessibilityLabel="Resend OTP"
          >
            <Button.Label className="text-sm font-semibold">
              {getResendLabel(cooldown, isResending)}
            </Button.Label>
          </Button>
        </View>
        <View className="flex-col items-center gap-4">
          {verifyButton}
          <LinkButton
            onPress={onChangeNumber}
            isDisabled={isSubmitting || isResending}
            accessibilityLabel="Change phone number"
          >
            <LinkButton.Label className="text-sm font-semibold text-accent">
              Change Phone Number
            </LinkButton.Label>
          </LinkButton>
        </View>
      </Card.Body>
    </AuthScreenLayout>
  );
}