import { useRouter } from 'expo-router';
import { PhoneLoginScreen, mobileAppName } from '@org/ui-mobile';
import { mobileCustomerAuthClient } from '../../lib/auth';

export default function CustomerSignupScreen() {
  const router = useRouter();

  return (
    <PhoneLoginScreen
      authClient={mobileCustomerAuthClient}
      theme={{
        brandName: mobileAppName,
        tagline: ['Food, Groceries,', 'Home Chefs & Rides'],
        title: 'Create your account',
        subtitle: 'Enter your mobile number to get started.',
      }}
      submitLabel="Continue with Phone"
      authModeAction={{
        prompt: 'Already have an account?',
        label: 'Sign in',
        onPress: () => router.push('/(auth)/login'),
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
