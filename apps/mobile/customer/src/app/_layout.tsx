import '../../global.css';
import { Stack } from 'expo-router';
import { MobileProviders, ToastHost, useMobileStackScreenOptions } from '@org/ui-mobile';
import { SessionProvider } from '../store/session';

function CustomerNavigator() {
  const stackScreenOptions = useMobileStackScreenOptions();

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="location/index" options={{ headerShown: true, title: 'Choose Location' }} />
      <Stack.Screen name="support/index" options={{ headerShown: true, title: 'Help & Support' }} />
      <Stack.Screen name="support/tickets/[ticketId]" options={{ headerShown: true, title: 'Support Request' }} />
      <Stack.Screen name="rides/[tripId]" options={{ headerShown: true, title: 'Ride Tracking' }} />
      <Stack.Screen name="parcel/[id]" options={{ headerShown: true, title: 'Parcel Tracking' }} />
      <Stack.Screen name="content/[slug]" options={{ headerShown: true, title: 'Information' }} />
      <Stack.Screen name="stores/index" options={{ headerShown: true, title: 'Nearby Stores' }} />
      <Stack.Screen
        name="stores/[storeId]"
        options={{ headerShown: true, title: 'Store' }}
      />
      <Stack.Screen
        name="orders/[orderId]"
        options={{ headerShown: true, title: 'Order Details' }}
      />
      <Stack.Screen
        name="products/[productId]"
        options={{ headerShown: true, title: 'Product Details' }}
      />
      <Stack.Screen name="checkout/index" options={{ headerShown: true, title: 'Checkout' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <MobileProviders>
      <ToastHost>
        <SessionProvider>
          <CustomerNavigator />
        </SessionProvider>
      </ToastHost>
    </MobileProviders>
  );
}
