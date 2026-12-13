import { Stack } from 'expo-router';
import { useMobileStackScreenOptions } from '@org/ui-mobile';

export default function ProtectedLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="register" options={{ title: 'Complete your profile' }} />
      <Stack.Screen
        name="delivery/[deliveryId]"
        options={{ headerShown: true, title: 'Delivery Details' }}
      />
      <Stack.Screen name="rides/index" />
    </Stack>
  );
}
