import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { PhoneVerificationScreen, mobileAppName, useToast } from '@org/ui-mobile';
import { mobileMerchantAuthClient } from '../../lib/auth';
import { useSession } from '../../store/session';

export default function MerchantVerifyOtpScreen() {
  const { phone: phoneParam } = useLocalSearchParams<{ phone?: string | string[] }>();
  const phone = Array.isArray(phoneParam) ? (phoneParam[0] ?? '') : (phoneParam ?? '');
  const { refreshIdentity, refreshIdentityJwt } = useSession();
  const { showToast } = useToast();

  const handleAuthenticated = async () => {
    const identity = await refreshIdentity();
    await refreshIdentityJwt();
    const routeState = resolveIdentityRoute(identity, 'merchant');
    if (routeState === 'login') {
      throw new Error('Unable to establish a session for this account.');
    }

    showToast({
      title: 'Signed in',
      description:
        routeState === 'home'
          ? 'Welcome back to Merchant Studio.'
          : 'Complete your store setup to start selling.',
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
        brandName: `${mobileAppName} Merchant Studio`,
        tagline: ['Sell Across Brands,', 'Stores & Home Kitchens'],
      }}
      authClient={mobileMerchantAuthClient}
      phoneNumber={phone}
      onAuthenticated={handleAuthenticated}
      onChangeNumber={() => router.replace('/(auth)/login')}
    />
  );
}
