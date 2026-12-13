import { useRouter } from 'expo-router';
import { PhoneLoginScreen, mobileAppName } from '@org/ui-mobile';
import { mobileDriverAuthClient } from '../../lib/auth';

export default function DriverLoginScreen() {
  const router = useRouter();

  return (
    <PhoneLoginScreen
      authClient={mobileDriverAuthClient}
      theme={{
        brandName: `${mobileAppName} Mobility Partner`,
        tagline: ['Deliver Orders or', 'Drive Passengers'],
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
