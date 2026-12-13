import { useRouter } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { PhoneLoginScreen, useToast } from '@org/ui-mobile';
import { mobileMerchantAuthClient } from '../../lib/auth';
import { useSession } from '../../store/session';

export default function MerchantLoginScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const { refreshIdentity } = useSession();

  return (
    <PhoneLoginScreen
      role="merchant"
      authClient={mobileMerchantAuthClient}
      theme={{
        tagline: ['All your journeys,', 'One smart solution.'],
        title: 'Welcome to AllGo',
        subtitle: 'Enter your mobile number to continue',
        termsUrl: 'https://allgo.in/terms',
        privacyUrl: 'https://allgo.in/privacy',
      }}
      onAuthenticated={async () => {
        const identity = await refreshIdentity();
        const routeState = resolveIdentityRoute(identity, 'merchant');
        if (routeState === 'login') {
          showToast({
            title: 'Access Denied',
            description: 'Unable to establish a session for this account.',
            tone: 'danger',
          });
          return;
        }
        showToast({ title: 'Signed in', tone: 'success' });
        router.replace(routeState === 'home' ? '/(tabs)/dashboard' : '/(auth)/register');
      }}
    />
  );
}
