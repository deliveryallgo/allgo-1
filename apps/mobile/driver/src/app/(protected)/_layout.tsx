import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { useMobileStackScreenOptions } from '@org/ui-mobile';
import { registerDriverPushToken } from '../../lib/push-notifications';
import { useSession } from '../../store/session';

export default function ProtectedLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity } = useSession();
  const isHomeReady = resolveIdentityRoute(identity, 'driver') === 'home';

  useEffect(() => {
    const userId = identity?.user?.id;
    if (!userId) return;
    void registerDriverPushToken(userId);
  }, [identity?.user?.id]);

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Protected guard={isHomeReady}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="delivery/[deliveryId]"
          options={{ headerShown: true, title: 'Delivery Details' }}
        />
        <Stack.Screen name="rides/index" />
        <Stack.Screen
          name="laundry/index"
          options={{ headerShown: true, title: 'Laundry Dispatch' }}
        />
        <Stack.Screen
          name="laundry/[bookingId]"
          options={{ headerShown: true, title: 'Laundry Leg Details' }}
        />
        <Stack.Screen
          name="notifications/index"
          options={{ headerShown: true, title: 'Notifications' }}
        />
        <Stack.Screen
          name="support/index"
          options={{ headerShown: true, title: 'Help & Support' }}
        />
        <Stack.Screen
          name="support/tickets/[ticketId]"
          options={{ headerShown: true, title: 'Support Ticket' }}
        />
        <Stack.Screen
          name="content/[slug]"
          options={{ headerShown: true, title: 'Details' }}
        />
        <Stack.Screen
          name="performance/index"
          options={{ headerShown: true, title: 'Performance & Ratings' }}
        />
        <Stack.Screen
          name="settings/index"
          options={{ headerShown: true, title: 'Settings' }}
        />
      </Stack.Protected>
      <Stack.Protected guard={!isHomeReady}>
        <Stack.Screen name="register" options={{ title: 'Complete your profile' }} />
      </Stack.Protected>
      <Stack.Screen
        name="kyc/index"
        options={{ headerShown: true, title: 'KYC & Vehicle Verification' }}
      />
    </Stack>
  );
}
