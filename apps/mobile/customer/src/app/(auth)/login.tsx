import { useRouter } from 'expo-router';
import { PhoneLoginScreen, mobileAppName } from '@org/ui-mobile';
import { mobileCustomerAuthClient } from '../../lib/auth';

export default function CustomerLoginScreen() {
  const router = useRouter();

  return (
    <PhoneLoginScreen
      authClient={mobileCustomerAuthClient}
      theme={{
        brandName: mobileAppName,
        tagline: ['Food, Groceries,', 'Home Chefs & Rides'],
        title: 'Welcome back',
        subtitle: 'Enter your mobile number to sign in.',
      }}
      authModeAction={{
        prompt: `New to ${mobileAppName}?`,
        label: 'Create an account',
        onPress: () => router.push('/(auth)/signup'),
      }}
      onOtpRequested={(phone) =>
        router.push({
          pathname: '/(auth)/verify-otp' as never,
          params: { phone },
        })
      }
    />
  );
}
