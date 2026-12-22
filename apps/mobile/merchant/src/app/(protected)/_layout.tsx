import { Stack } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { useMobileStackScreenOptions } from '@org/ui-mobile';
import { useSession } from '../../store/session';

export default function ProtectedLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity } = useSession();
  const isHomeReady = resolveIdentityRoute(identity, 'merchant') === 'home';

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Protected guard={isHomeReady}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="analytics/index" options={{ headerShown: true, title: 'Analytics' }} />
        <Stack.Screen name="earnings/index" options={{ headerShown: true, title: 'Earnings' }} />
        <Stack.Screen name="inventory/index" options={{ headerShown: true, title: 'Inventory' }} />
        <Stack.Screen name="laundry/index" options={{ headerShown: true, title: 'Laundry' }} />
        <Stack.Screen name="offers/index" />
        <Stack.Screen name="orders/[orderId]" options={{ headerShown: true, title: 'Order Details' }} />
        <Stack.Screen name="products/[productId]" options={{ headerShown: true, title: 'Product Details' }} />
        <Stack.Screen name="notifications/index" options={{ headerShown: true, title: 'Notifications' }} />
        <Stack.Screen name="support/index" options={{ headerShown: true, title: 'Support' }} />
        <Stack.Screen name="support/tickets/[ticketId]" options={{ headerShown: true, title: 'Ticket Details' }} />
        <Stack.Screen name="content/[slug]" options={{ headerShown: true, title: 'Information' }} />
        <Stack.Screen name="settings/index" options={{ headerShown: true, title: 'Settings' }} />
        <Stack.Screen name="subscribers/index" options={{ headerShown: true, title: 'Subscribers' }} />
      </Stack.Protected>
      <Stack.Screen name="register" options={{ title: 'Complete your profile' }} />
      <Stack.Screen name="verification/index" options={{ headerShown: true, title: 'Business Verification' }} />
    </Stack>
  );
}
