import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useAuthScale } from '../../hooks/use-auth-scale';

export function sanitizePhone(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 10);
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
  error?: string | null;
  variant?: 'default' | 'auth';
  dialCode?: string;
  onPressCountry?: () => void;
  onBlur?: () => void;
}

function IndiaFlag({ width, height }: { width: number; height: number }) {
  return (
    <View
      className="overflow-hidden border border-black/10"
      style={{ width, height, borderRadius: 4 }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View className="flex-1 bg-[#FF9933]" />
      <View className="flex-1 items-center justify-center bg-[#FFFFFF]">
        <View
          className="rounded-full bg-[#000080]"
          style={{ width: Math.round(height * 0.24), height: Math.round(height * 0.24) }}
        />
      </View>
      <View className="flex-1 bg-[#138808]" />
    </View>
  );
}

export function PhoneField({
  value,
  onChangeText,
  label = 'Mobile Number',
  placeholder = 'Enter mobile number',
  error,
  variant = 'default',
  dialCode = '+91',
  onPressCountry,
  onBlur,
}: PhoneFieldProps) {
  const [isFocused, setIsFocused] = useState(false);
  const { sc } = useAuthScale();

  if (variant === 'auth') {
    const borderClass = error
      ? 'border-[var(--auth-error)]'
      : isFocused
        ? 'border-[var(--auth-blue)]'
        : 'border-[var(--auth-border)]';

    const countryContent = (
      <View className="flex-row items-center gap-2">
        <IndiaFlag width={sc(38)} height={sc(27)} />
        <Text className="font-semibold text-[var(--auth-navy)]" style={{ fontSize: sc(18) }}>
          {dialCode}
        </Text>
        <Svg width={sc(14)} height={sc(14)} viewBox="0 0 16 16" fill="none">
          <Path
            d="M4 6L8 10L12 6"
            stroke="#64748B"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
    );

    return (
      <View
        className={`flex-row items-center border-[1.5px] bg-surface px-4 ${borderClass}`}
        style={{ height: sc(68), borderRadius: sc(22) }}
      >
        {onPressCountry ? (
          <Pressable
            onPress={onPressCountry}
            accessibilityRole="button"
            accessibilityLabel="Select country code"
            className="min-h-[44px] justify-center pr-2"
          >
            {countryContent}
          </Pressable>
        ) : (
          <View className="pr-2">{countryContent}</View>
        )}

        <View className="mx-2.5 bg-[var(--auth-border)]" style={{ width: 1, height: sc(34) }} />

        <TextInput
          value={formatPhone(value)}
          onChangeText={(t) => onChangeText(sanitizePhone(t))}
          onFocus={() => setIsFocused(true)}
          onBlur={() => {
            setIsFocused(false);
            onBlur?.();
          }}
          keyboardType="number-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          maxLength={11}
          placeholder={placeholder}
          placeholderTextColor="#7C88A8"
          accessibilityLabel={label}
          className="flex-1 py-2 font-medium text-[var(--auth-navy)]"
          style={{ fontSize: sc(18) }}
        />
      </View>
    );
  }

  return (
    <View className="gap-1.5">
      <Text className="text-xs font-semibold text-muted">{label}</Text>
      <View
        className={`min-h-12 flex-row items-center rounded-full border bg-background px-4 ${
          error ? 'border-danger' : 'border-border'
        }`}
      >
        <Text className="mr-2.5 text-sm font-bold text-foreground">{dialCode}</Text>
        <View className="mr-2.5 h-5 w-px bg-border" />
        <TextInput
          value={value}
          onChangeText={(t) => onChangeText(sanitizePhone(t))}
          onBlur={onBlur}
          keyboardType="number-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          maxLength={10}
          placeholder={placeholder}
          accessibilityLabel={label}
          className="flex-1 py-2.5 text-sm font-medium text-foreground"
        />
      </View>
      {error ? <Text className="text-xs font-medium text-danger">{error}</Text> : null}
    </View>
  );
}
