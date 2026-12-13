import { Platform } from 'react-native';
import { InputOTP, REGEXP_ONLY_DIGITS } from 'heroui-native';

export interface OtpInputProps {
  value: string;
  onChangeText: (code: string) => void;
  onSubmit?: () => void;
  length?: number;
  autoFocus?: boolean;
  isDisabled?: boolean;
  isInvalid?: boolean;
}

export function OtpInput({
  value,
  onChangeText,
  onSubmit,
  length = 6,
  autoFocus = true,
  isDisabled = false,
  isInvalid = false,
}: OtpInputProps) {
  const digits = value.replace(/\D/g, '').slice(0, length);

  return (
    <InputOTP
      value={digits}
      onChange={(text) => onChangeText(text.replace(/\D/g, '').slice(0, length))}
      maxLength={length}
      pattern={REGEXP_ONLY_DIGITS}
      inputMode="numeric"
      isDisabled={isDisabled}
      isInvalid={isInvalid}
      textInputProps={{
        autoFocus,
        autoComplete: Platform.OS === 'android' ? 'sms-otp' : 'one-time-code',
        textContentType: 'oneTimeCode',
        importantForAutofill: 'yes',
        returnKeyType: 'send',
        onSubmitEditing: onSubmit,
        accessibilityLabel: 'One-time verification code',
      }}
      className="w-full"
    >
      <InputOTP.Group className="flex-row justify-between gap-2">
        {Array.from({ length }, (_, index) => (
          <InputOTP.Slot
            key={index}
            index={index}
            className="min-h-14 min-w-0 flex-1 rounded-xl border border-border bg-surface"
          >
            <InputOTP.SlotPlaceholder className="text-lg text-muted" />
            <InputOTP.SlotValue className="text-lg font-semibold text-foreground" />
            <InputOTP.SlotCaret className="h-5 w-0.5 bg-accent" />
          </InputOTP.Slot>
        ))}
      </InputOTP.Group>
    </InputOTP>
  );
}
