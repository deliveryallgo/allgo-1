import { Stack } from 'expo-router';
import { useMobileStackScreenOptions } from '@org/ui-mobile';

export default function AuthLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();

  return (
    <Stack screenOptions={{ ...stackScreenOptions, animation: 'fade' }}>
      <Stack.Screen name="login" />
      <Stack.Screen name="signup" options={{ title: 'Create account' }} />
      <Stack.Screen
        name="verify-otp"
        options={{ title: 'Verify your number' }}
      />
      <Stack.Screen
        name="session-expired"
        options={{ title: 'Session expired', headerShown: false }}
      />
    </Stack>
  );
}
