import { Stack } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { useMobileStackScreenOptions } from '@org/ui-mobile';
import { useSession } from '../../store/session';

export default function ProtectedLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity } = useSession();
  const isHomeReady = resolveIdentityRoute(identity, 'customer') === 'home';

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Protected guard={isHomeReady}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="addresses/index" />
        <Stack.Screen name="bundle/index" />
        <Stack.Screen name="cart/index" />
        <Stack.Screen name="checkout/index" options={{ headerShown: true, title: 'Checkout' }} />
        <Stack.Screen name="content/[slug]" options={{ headerShown: true, title: 'Information' }} />
        <Stack.Screen name="dishes/index" options={{ headerShown: false }} />
        <Stack.Screen
          name="laundry/index"
          options={{ headerShown: true, title: 'AllGo Laundry' }}
        />
        <Stack.Screen
          name="laundry/[storeId]"
          options={{ headerShown: true, title: 'Schedule Laundry' }}
        />
        <Stack.Screen
          name="laundry/bookings/[bookingId]"
          options={{ headerShown: true, title: 'Laundry Tracking' }}
        />
        <Stack.Screen name="notifications/index" />
        <Stack.Screen
          name="offers/index"
          options={{ headerShown: true, title: 'Offers & Coupons' }}
        />
        <Stack.Screen
          name="orders/[orderId]"
          options={{ headerShown: true, title: 'Order Details' }}
        />
        <Stack.Screen name="parcel/index" />
        <Stack.Screen
          name="parcel/[id]"
          options={{ headerShown: true, title: 'Parcel Tracking' }}
        />
        <Stack.Screen
          name="products/[productId]"
          options={{ headerShown: true, title: 'Product Details' }}
        />
        <Stack.Screen name="rides/index" />
        <Stack.Screen
          name="rides/[tripId]"
          options={{ headerShown: true, title: 'Ride Tracking' }}
        />
        <Stack.Screen name="search/index" options={{ headerShown: true, title: 'Search' }} />
        <Stack.Screen name="services/index" />
        <Stack.Screen name="stores/index" options={{ headerShown: true, title: 'Nearby Stores' }} />
        <Stack.Screen name="stores/[storeId]" options={{ headerShown: true, title: 'Store' }} />
        <Stack.Screen
          name="support/index"
          options={{ headerShown: true, title: 'Help & Support' }}
        />
        <Stack.Screen
          name="support/tickets/[ticketId]"
          options={{ headerShown: true, title: 'Support Request' }}
        />
      </Stack.Protected>
      <Stack.Screen name="register" options={{ title: 'Complete your profile' }} />
    </Stack>
  );
}
