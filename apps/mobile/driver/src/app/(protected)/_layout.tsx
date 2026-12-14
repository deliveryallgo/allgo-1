import { Stack } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { useMobileStackScreenOptions } from '@org/ui-mobile';
import { useSession } from '../../store/session';

export default function ProtectedLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity } = useSession();
  const isHomeReady = resolveIdentityRoute(identity, 'driver') === 'home';

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Protected guard={isHomeReady}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="delivery/[deliveryId]"
          options={{ headerShown: true, title: 'Delivery Details' }}
        />
        <Stack.Screen name="rides/index" />
      </Stack.Protected>
      <Stack.Screen name="register" options={{ title: 'Complete your profile' }} />
    </Stack>
  );
}
