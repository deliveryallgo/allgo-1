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
        <Stack.Screen name="inventory/index" options={{ headerShown: true, title: 'Inventory' }} />
        <Stack.Screen name="offers/index" />
      </Stack.Protected>
      <Stack.Screen name="register" options={{ title: 'Complete your profile' }} />
    </Stack>
  );
}
