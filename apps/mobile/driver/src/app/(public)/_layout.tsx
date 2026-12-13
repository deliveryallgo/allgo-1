import { Stack } from 'expo-router';
import { useMobileStackScreenOptions } from '@org/ui-mobile';

export default function PublicLayout() {
  const stackScreenOptions = useMobileStackScreenOptions();

  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Screen name="index" />
    </Stack>
  );
}
