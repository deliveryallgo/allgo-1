import { useRouter } from 'expo-router';
import { PhoneLoginScreen, mobileAppName } from '@org/ui-mobile';
import { mobileMerchantAuthClient } from '../../lib/auth';

export default function MerchantLoginScreen() {
  const router = useRouter();

  return (
    <PhoneLoginScreen
      authClient={mobileMerchantAuthClient}
      theme={{
        brandName: `${mobileAppName} Merchant Studio`,
        tagline: ['Sell Across Brands,', 'Stores & Home Kitchens'],
        title: 'Welcome back',
        subtitle: 'Enter your mobile number to sign in.',
      }}
      authModeAction={{
        prompt: 'New to AllGo?',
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
