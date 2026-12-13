import { Stack } from 'expo-router';
import { useMobileStackScreenOptions } from '@org/ui-mobile';

export default function ProtectedLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="register" options={{ title: 'Complete your profile' }} />
      <Stack.Screen name="analytics/index" options={{ headerShown: true, title: 'Analytics' }} />
      <Stack.Screen name="inventory/index" options={{ headerShown: true, title: 'Inventory' }} />
      <Stack.Screen name="offers/index" />
    </Stack>
  );
}
