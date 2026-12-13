import {
  Button,
  Description,
  FieldError,
  InputGroup,
  Label,
  Separator,
  TextField,
  Typography,
} from 'heroui-native';
import { View } from 'react-native';
import Svg, { Circle, Rect } from 'react-native-svg';

function IndiaFlagIcon() {
  return (
    <View
      className="overflow-hidden"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={20} height={14} viewBox="0 0 24 18" accessible={false}>
        <Rect width="24" height="6" y="0" fill="#FF9933" />
        <Rect width="24" height="6" y="6" fill="#FFFFFF" />
        <Rect width="24" height="6" y="12" fill="#138808" />
        <Circle
          cx="12"
          cy="9"
          r="2.1"
          fill="none"
          stroke="#000080"
          strokeWidth="0.7"
        />
        <Circle cx="12" cy="9" r="0.5" fill="#000080" />
      </Svg>
    </View>
  );
}

export function sanitizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (raw.trim().startsWith('+91') && digits.startsWith('91')) {
    return digits.slice(2, 12);
  }
  return digits.slice(0, 10);
}

export function formatPhone(digits: string): string {
  const clean = sanitizePhone(digits);
  if (clean.length <= 5) return clean;
  return `${clean.slice(0, 5)} ${clean.slice(5)}`;
}

export function isValidIndianMobile(digits: string): boolean {
  return /^[6-9]\d{9}$/.test(digits);
}

export interface PhoneFieldProps {
  value: string;
  onChangeText: (phone: string) => void;
  label?: string;
  placeholder?: string;
  description?: string;
  error?: string | null;
  isRequired?: boolean;
  dialCode?: string;
  onPressCountry?: () => void;
  onBlur?: () => void;
  onSubmit?: () => void;
  isDisabled?: boolean;
}

export function PhoneField({
  value,
  onChangeText,
  label = 'Mobile Number',
  placeholder = 'Phone Number',
  description,
  error,
  isRequired = true,
  dialCode = '+91',
  onPressCountry,
  onBlur,
  onSubmit,
  isDisabled = false,
}: PhoneFieldProps) {
  return (
    <TextField
      isRequired={isRequired}
      isInvalid={Boolean(error)}
      isDisabled={isDisabled}
      className="w-full gap-1.5"
    >
      <Label>{label}</Label>
      <InputGroup isDisabled={isDisabled} className="w-full">
        <InputGroup.Prefix className="flex-row items-center gap-1 pl-3 pr-1">
          {dialCode === '+91' ? <IndiaFlagIcon /> : null}
          {onPressCountry ? (
            <Button
              size="sm"
              variant="tertiary"
              onPress={onPressCountry}
              accessibilityLabel="Select country code"
              className="min-h-11 px-2"
            >
              <Button.Label>{dialCode}</Button.Label>
            </Button>
          ) : (
            <Typography
              type="body-xs"
              weight="medium"
              className="tabular-nums text-foreground"
            >
              {dialCode}
            </Typography>
          )}
          <Separator orientation="vertical" className="my-auto h-5" />
        </InputGroup.Prefix>
        <InputGroup.Input
          value={formatPhone(value)}
          onChangeText={(text) => onChangeText(sanitizePhone(text))}
          onBlur={() => {
            onBlur?.();
          }}
          variant="primary"
          isInvalid={Boolean(error)}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          importantForAutofill="yes"
          returnKeyType="send"
          onSubmitEditing={onSubmit}
          placeholder={placeholder}
          accessibilityLabel={label}
          className="flex-1"
        />
      </InputGroup>
      {description ? <Description className='text-xs'>{description}</Description> : null}
      {error ? <FieldError
        classNames={{
          container: 'mt-1',
          text: 'text-xs font-medium',
        }}
      >
        {error}
      </FieldError> : null}
    </TextField>
  );
}
