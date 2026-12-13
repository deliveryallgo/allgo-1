import { useCallback, useState } from 'react';
import { Alert, Card, LinkButton, Separator, Typography } from 'heroui-native';
import { View } from 'react-native';
import {
  formatPhone,
  isValidIndianMobile,
  PhoneField,
  sanitizePhone,
} from '../primitives/phone-field';
import { useToast } from '../primitives/toast';
import { AuthPrimaryButton } from './auth-primary-button';
import { AuthScreenLayout } from './auth-screen-layout';

export interface PhoneLoginTheme {
  brandName: string;
  tagline: [string, string];
  title: string;
  subtitle: string;
  footerNote?: string;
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
  theme: PhoneLoginTheme;
  authClient: PhoneAuthClient;
  onOtpRequested: (phone: string) => void;
  submitLabel?: string;
  loadingLabel?: string;
  authModeAction?: {
    prompt: string;
    label: string;
    onPress: () => void;
  };
}

export function PhoneLoginScreen({
  theme,
  authClient,
  onOtpRequested,
  submitLabel = 'Send Verification Code',
  loadingLabel = 'Sending OTP...',
  authModeAction,
}: PhoneLoginScreenProps) {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { showToast } = useToast();

  const phoneValid = isValidIndianMobile(phone);

  const handlePhoneChange = useCallback((next: string) => {
    setPhone(sanitizePhone(next));
    setFieldError(null);
    setError(null);
  }, []);

  const handlePhoneBlur = useCallback(() => {
    setTouched(true);
    setFieldError(
      phone.length > 0 && !isValidIndianMobile(phone)
        ? 'Enter a valid 10-digit mobile number'
        : null,
    );
  }, [phone]);

  const handleSendOtp = useCallback(async () => {
    if (isSubmitting) return;
    setTouched(true);
    if (!phoneValid) {
      setFieldError('Enter a valid 10-digit mobile number');
      return;
    }

    setIsSubmitting(true);
    setFieldError(null);
    setError(null);
    try {
      const result = await authClient.phoneNumber.sendOtp({ phoneNumber: phone });
      if (result.error) {
        setError(result.error.message || 'Unable to send OTP. Please try again.');
        return;
      }
      showToast({
        title: 'Verification code sent',
        description: `We sent a 6-digit OTP to +91 ${formatPhone(phone)}.`,
        tone: 'success',
      });
      onOtpRequested(phone);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send OTP. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [authClient, isSubmitting, onOtpRequested, phone, phoneValid, showToast]);

  const sendButton = (
    <AuthPrimaryButton
      label={submitLabel}
      loadingLabel={loadingLabel}
      isDisabled={isSubmitting || !phoneValid}
      isLoading={isSubmitting}
      onPress={() => void handleSendOtp()}
    />
  );

  return (
    <AuthScreenLayout brandName={theme.brandName} tagline={theme.tagline}>
      <Card.Header className="gap-1 px-2 pb-2">
        <Card.Title className="text-xl font-semibold tracking-tight text-foreground">
          {theme.title}
        </Card.Title>
        <Card.Description className="text-sm leading-relaxed text-muted">
          {theme.subtitle}
        </Card.Description>
      </Card.Header>

      <Card.Body className="gap-4 px-2 py-0">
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

        <PhoneField
          value={phone}
          onChangeText={handlePhoneChange}
          onBlur={handlePhoneBlur}
          description={
            phone
              ? `We'll send a 6-digit OTP to +91 ${formatPhone(phone)}.`
              : "We'll send a 6-digit OTP via SMS."
          }
          error={touched ? fieldError : null}
          placeholder="Phone Number"
          isDisabled={isSubmitting}
          onSubmit={() => void handleSendOtp()}
        />

        {sendButton}
      </Card.Body>

      {theme.footerNote || authModeAction ? (
        <Card.Footer className="w-full items-center gap-2 px-0 pt-4">
          <Separator className="w-full" />
          {authModeAction ? (
            <View className="w-full flex-row flex-wrap items-center justify-center gap-1">
              <Typography.Paragraph type="body-sm" color="muted" align="center">
                {authModeAction.prompt}
              </Typography.Paragraph>
              <LinkButton
                isDisabled={isSubmitting}
                onPress={authModeAction.onPress}
                accessibilityLabel={authModeAction.label}
              >
                <LinkButton.Label className="text-sm font-semibold text-accent">
                  {authModeAction.label}
                </LinkButton.Label>
              </LinkButton>
            </View>
          ) : null}
          {theme.footerNote ? (
            <Typography.Paragraph type="body-sm" color="muted" align="center">
              {theme.footerNote}
            </Typography.Paragraph>
          ) : null}
        </Card.Footer>
      ) : null}
    </AuthScreenLayout>
  );
}