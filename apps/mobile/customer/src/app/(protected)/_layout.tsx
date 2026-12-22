import { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { useMobileStackScreenOptions } from '@org/ui-mobile';
import { useSession } from '../../store/session';

export default function ProtectedLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity } = useSession();
  const router = useRouter();
  const segments = useSegments();
  const isHomeReady = resolveIdentityRoute(identity, 'customer') === 'home';

  useEffect(() => {
    const onRegister = (segments as string[]).includes('register');
    if (identity && !isHomeReady && !onRegister) {
      router.replace('/(protected)/register');
    }
  }, [identity, isHomeReady, router, segments]);

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Protected guard={isHomeReady}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="addresses/index"
          options={{ headerShown: true, title: 'Saved Addresses' }}
        />
        <Stack.Screen
          name="bundle/index"
          options={{ headerShown: true, title: 'OneGo Bundle' }}
        />
        <Stack.Screen name="cart/index" options={{ headerShown: true, title: 'Your Cart' }} />
        <Stack.Screen name="checkout/index" options={{ headerShown: true, title: 'Checkout' }} />
        <Stack.Screen name="content/[slug]" options={{ headerShown: true, title: 'Information' }} />
        <Stack.Screen
          name="dishes/index"
          options={{ headerShown: true, title: 'Popular Dishes' }}
        />
        <Stack.Screen name="laundry/index" options={{ headerShown: true, title: 'Laundry' }} />
        <Stack.Screen
          name="laundry/[storeId]"
          options={{ headerShown: true, title: 'Schedule Laundry' }}
        />
        <Stack.Screen
          name="laundry/bookings/[bookingId]"
          options={{ headerShown: true, title: 'Laundry Tracking' }}
        />
        <Stack.Screen
          name="notifications/index"
          options={{ headerShown: true, title: 'Notifications' }}
        />
        <Stack.Screen
          name="offers/index"
          options={{ headerShown: true, title: 'Offers & Coupons' }}
        />
        <Stack.Screen
          name="orders/[orderId]"
          options={{ headerShown: true, title: 'Order Details' }}
        />
        <Stack.Screen
          name="parcel/index"
          options={{ headerShown: true, title: 'Send a Parcel' }}
        />
        <Stack.Screen
          name="parcel/[id]"
          options={{ headerShown: true, title: 'Parcel Tracking' }}
        />
        <Stack.Screen
          name="pass/index"
          options={{ headerShown: true, title: 'AllGo Pass' }}
        />
        <Stack.Screen
          name="products/[productId]"
          options={{ headerShown: true, title: 'Product Details' }}
        />
        <Stack.Screen
          name="profile/edit"
          options={{ headerShown: true, title: 'Edit Profile' }}
        />
        <Stack.Screen
          name="settings/index"
          options={{ headerShown: true, title: 'Settings' }}
        />
        <Stack.Screen name="rides/index" options={{ headerShown: false }} />
        <Stack.Screen
          name="rides/[tripId]"
          options={{ headerShown: true, title: 'Ride Tracking' }}
        />
        <Stack.Screen
          name="rides/payment"
          options={{ headerShown: true, title: 'Ride Payment' }}
        />
        <Stack.Screen name="search/index" options={{ headerShown: false }} />
        <Stack.Screen
          name="services/index"
          options={{ headerShown: true, title: 'All Services' }}
        />
        <Stack.Screen name="stores/index" options={{ headerShown: false }} />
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
      <Stack.Screen
        name="register"
        options={{ headerShown: true, title: 'Complete Profile' }}
      />
    </Stack>
  );
}
