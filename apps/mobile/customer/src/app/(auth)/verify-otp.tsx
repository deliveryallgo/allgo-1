import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { PhoneVerificationScreen, mobileAppName, useToast } from '@org/ui-mobile';
import { mobileCustomerAuthClient } from '../../lib/auth';
import { useSession } from '../../store/session';

export default function CustomerVerifyOtpScreen() {
  const { phone: phoneParam } = useLocalSearchParams<{ phone?: string | string[] }>();
  const phone = Array.isArray(phoneParam) ? (phoneParam[0] ?? '') : (phoneParam ?? '');
  const { refreshIdentity, refreshIdentityJwt } = useSession();
  const { showToast } = useToast();

  const handleAuthenticated = async () => {
    const identity = await refreshIdentity();
    await refreshIdentityJwt();
    const target = identity ? resolveIdentityRoute(identity, 'customer') : 'login';
    if (target === 'login') {
      throw new Error('Unable to establish a customer session.');
    }

    showToast({
      title: 'Phone verified',
      description:
        target === 'home'
          ? 'Welcome back to Allgo.'
          : 'Complete your profile to get started.',
      tone: 'success',
    });
    if (target !== 'home') {
      router.replace('/(protected)/register');
      return;
    }

    router.replace('/');
  };

  if (!phone) {
    return <Redirect href="/(auth)/login" />;
  }

  return (
    <PhoneVerificationScreen
      theme={{
        brandName: mobileAppName,
        tagline: ['Food, Groceries,', 'Home Chefs & Rides'],
      }}
      authClient={mobileCustomerAuthClient}
      phoneNumber={phone}
      onAuthenticated={handleAuthenticated}
      onChangeNumber={() => router.replace('/(auth)/login')}
    />
  );
}
