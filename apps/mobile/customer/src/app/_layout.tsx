import '../../global.css';
import { Stack } from 'expo-router';
import { MobileProviders, useMobileStackScreenOptions } from '@org/ui-mobile';
import { SessionProvider, useSession } from '../store/session';

function CustomerNavigator() {
  const stackScreenOptions = useMobileStackScreenOptions();
  const { identity } = useSession();

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Screen name="(public)" />
      <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
      <Stack.Protected guard={Boolean(identity)}>
        <Stack.Screen name="(protected)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <MobileProviders>
      <SessionProvider>
        <CustomerNavigator />
      </SessionProvider>
    </MobileProviders>
  );
}
