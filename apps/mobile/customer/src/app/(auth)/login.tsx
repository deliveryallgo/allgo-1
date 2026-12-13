import { useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from 'heroui-native';
import { PhoneField, isValidIndianMobile, useToast } from '@org/ui-mobile';
import { mobileCustomerAuthClient } from '../../lib/auth';

export default function CustomerLoginScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const sendCode = async () => {
    if (!isValidIndianMobile(phone)) { setError('Enter a valid 10-digit mobile number'); return; }
    setSending(true); setError(null);
    try {
      const result = await mobileCustomerAuthClient.phoneNumber.sendOtp({ phoneNumber: phone });
      if (result.error) throw new Error(result.error.message ?? 'Unable to send verification code');
      showToast({ title: 'Verification code sent', tone: 'success' });
      router.push({ pathname: '/(auth)/otp', params: { phone } });
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to send verification code'); }
    finally { setSending(false); }
  };

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="flex-grow justify-center gap-6 p-6" keyboardShouldPersistTaps="handled">
      <View className="items-center gap-3">
        <Image source={require('../../../assets/images/icon.png')} className="h-16 w-16" resizeMode="contain" />
        <Text className="text-center text-3xl font-extrabold text-foreground">AllGo</Text>
        <Text className="text-center text-sm text-muted">All your needs, delivered to you.</Text>
      </View>
      <View className="gap-2">
        <Text className="text-center text-xl font-bold text-foreground">Welcome to AllGo</Text>
        <Text className="text-center text-sm text-muted">Enter your mobile number to continue</Text>
      </View>
      <PhoneField value={phone} onChangeText={(value) => { setPhone(value); setError(null); }} error={error ?? undefined} />
      <View className="flex-row justify-center gap-4">
        <Text className="text-xs font-medium text-muted">Secure</Text>
        <Text className="text-xs font-medium text-muted">Fast</Text>
        <Text className="text-xs font-medium text-muted">Hassle-free</Text>
      </View>
      <Button isDisabled={sending || !isValidIndianMobile(phone)} onPress={() => void sendCode()}>
        <Button.Label>{sending ? 'Sending…' : 'Continue'}</Button.Label>
      </Button>
      <Text className="text-center text-xs text-muted">By continuing, you agree to our Terms and Privacy Policy.</Text>
    </ScrollView>
  );
}
