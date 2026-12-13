import { useRouter } from 'expo-router';
import { PhoneLoginScreen, mobileAppName } from '@org/ui-mobile';
import { mobileDriverAuthClient } from '../../lib/auth';

export default function DriverSignupScreen() {
  const router = useRouter();

  return (
    <PhoneLoginScreen
      authClient={mobileDriverAuthClient}
      theme={{
        brandName: `${mobileAppName} Mobility Partner`,
        tagline: ['Deliver Orders or', 'Drive Passengers'],
        title: 'Become an AllGo Partner',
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
