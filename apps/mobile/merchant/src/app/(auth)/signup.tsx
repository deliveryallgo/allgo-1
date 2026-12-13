import { useRouter } from 'expo-router';
import { PhoneLoginScreen, mobileAppName } from '@org/ui-mobile';
import { mobileMerchantAuthClient } from '../../lib/auth';

export default function MerchantSignupScreen() {
  const router = useRouter();

  return (
    <PhoneLoginScreen
      authClient={mobileMerchantAuthClient}
      theme={{
        brandName: `${mobileAppName} Merchant Studio`,
        tagline: ['Sell Across Brands,', 'Stores & Home Kitchens'],
        title: 'Register your business',
        subtitle: 'Enter your mobile number to get started.',
      }}
      submitLabel="Continue with Phone"
      authModeAction={{
        prompt: 'Already registered?',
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
