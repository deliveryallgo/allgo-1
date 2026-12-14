import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { PhoneVerificationScreen, mobileAppName, useToast } from '@org/ui-mobile';
import { mobileDriverAuthClient } from '../../lib/auth';
import { useSession } from '../../store/session';

export default function DriverVerifyOtpScreen() {
  const { phone: phoneParam } = useLocalSearchParams<{ phone?: string | string[] }>();
  const phone = Array.isArray(phoneParam) ? (phoneParam[0] ?? '') : (phoneParam ?? '');
  const { refreshIdentity, refreshIdentityJwt } = useSession();
  const { showToast } = useToast();

  const handleAuthenticated = async () => {
    const identity = await refreshIdentity();
    await refreshIdentityJwt();
    const routeState = resolveIdentityRoute(identity, 'driver');
    if (routeState === 'login') {
      throw new Error('Unable to establish a session for this account.');
    }

    showToast({
      title: 'Signed in',
      description:
        routeState === 'home'
          ? 'Welcome back. Ready for deliveries and rides.'
          : 'Complete your partner onboarding to go online.',
      tone: 'success',
    });
    router.replace(routeState === 'home' ? '/' : '/(protected)/register');
  };

  if (!phone) {
    return <Redirect href="/(auth)/login" />;
  }

  return (
    <PhoneVerificationScreen
      theme={{
        brandName: `${mobileAppName} Mobility Partner`,
        tagline: ['Deliver Orders or', 'Drive Passengers'],
      }}
      authClient={mobileDriverAuthClient}
      phoneNumber={phone}
      onAuthenticated={handleAuthenticated}
      onChangeNumber={() => router.replace('/(auth)/login')}
    />
  );
}
