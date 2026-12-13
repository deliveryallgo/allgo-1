import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button } from 'heroui-native';
import { OtpInput, RESEND_COOLDOWN_SECONDS, useToast } from '@org/ui-mobile';
import { resolveIdentityRoute } from '@org/auth/client';
import { mobileCustomerApi, mobileCustomerAuthClient } from '../../lib/auth';
import { useSession } from '../../store/session';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];

export default function CustomerOtpScreen() {
  const { phone } = useLocalSearchParams<{ phone: string }>();
  const { showToast } = useToast();
  const { refreshIdentity } = useSession();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const resend = useCallback(async () => {
    if (cooldown > 0 || busy || !phone) return;
    setBusy(true); setError(null);
    try {
      const result = await mobileCustomerAuthClient.phoneNumber.sendOtp({ phoneNumber: phone });
      if (result.error) throw new Error(result.error.message ?? 'Unable to send a new code');
      setCooldown(RESEND_COOLDOWN_SECONDS);
      showToast({ title: 'Verification code sent', tone: 'success' });
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to resend verification code'); }
    finally { setBusy(false); }
  }, [busy, cooldown, phone, showToast]);

  const verify = async () => {
    if (!phone || code.length !== 6) { setError('Enter the six-digit verification code'); return; }
    setBusy(true); setError(null);
    try {
      const result = await mobileCustomerAuthClient.phoneNumber.verify({ phoneNumber: phone, code });
      if (result.error) throw new Error(result.error.message ?? 'The code is incorrect or expired');
      const identity = await refreshIdentity();
      const target = identity ? resolveIdentityRoute(identity, 'customer') : 'login';
      if (target === 'login') { setError('Unable to establish a customer session.'); return; }
      if (target === 'home') {
        const addresses = await mobileCustomerApi.request<Array<{ id: string }>>('/customers/addresses');
        router.replace((addresses.length === 0 ? '/location' : '/(tabs)/home') as never);
      } else {
        router.replace('/(auth)/register');
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'Verification failed'); }
    finally { setBusy(false); }
  };

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="flex-grow justify-center gap-5 p-6" keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()} accessibilityRole="button"><Text className="text-base text-accent">‹ Back</Text></Pressable>
      <View className="gap-2">
        <Text className="text-center text-2xl font-extrabold text-foreground">Verify your number</Text>
        <Text className="text-center text-sm text-muted">Enter the code sent to {phone}</Text>
      </View>
      <OtpInput value={code} onChangeText={(value) => { setCode(value); setError(null); }} />
      <View className="flex-row justify-center gap-2">
        <Text className="text-sm text-muted">Didn't receive it?</Text>
        <Pressable disabled={cooldown > 0 || busy} onPress={() => void resend()}>
          <Text className="text-sm font-semibold text-accent">{cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}</Text>
        </Pressable>
      </View>
      {error ? <Text accessibilityRole="alert" className="text-center text-sm text-danger">{error}</Text> : null}
      <View className="flex-row flex-wrap justify-center gap-3">
        {DIGITS.map((digit, index) => digit ? (
          <Pressable key={`${digit}-${index}`} onPress={() => setCode((value) => digit === '⌫' ? value.slice(0, -1) : `${value}${digit}`.slice(0, 6))} className="h-14 w-[28%] items-center justify-center rounded-2xl border border-border bg-surface">
            <Text className="text-lg font-semibold text-foreground">{digit}</Text>
          </Pressable>
        ) : <View key={`blank-${index}`} className="h-14 w-[28%]" />)}
      </View>
      <Button isDisabled={busy || code.length !== 6} onPress={() => void verify()}>
        <Button.Label>{busy ? 'Verifying…' : 'Verify and continue'}</Button.Label>
      </Button>
    </ScrollView>
  );
}
