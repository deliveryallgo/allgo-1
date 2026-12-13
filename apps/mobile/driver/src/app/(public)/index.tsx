import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Redirect } from 'expo-router';
import { Button } from 'heroui-native';
import { useSession } from '../../store/session';

export default function Index() {
  const { bootstrap } = useSession();
  const [target, setTarget] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function init() {
      setRetryable(false);
      setErrorMessage(null);
      setTarget(null);
      try {
        const res = await bootstrap();
        if (!active) return;
        if (res.target === 'retry') {
          setRetryable(true);
          setErrorMessage('Your session could not be checked. Check your connection and retry.');
        } else if (res.crashRecoveryRoute) {
          setTarget(res.crashRecoveryRoute);
        } else if (res.target === 'home') {
          setTarget('/(protected)/(tabs)/home');
        } else if (res.target === 'login') {
          setTarget('/(auth)/login');
        } else {
          setTarget('/(protected)/register');
        }
      } catch (error) {
        console.error('Unable to bootstrap driver session', error);
        if (active) {
          setRetryable(true);
          setErrorMessage('Session check failed. Check your API connection and retry.');
        }
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [attempt, bootstrap]);

  if (retryable) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text className="text-center text-base font-semibold text-foreground">
          Unable to verify your session
        </Text>
        <Text className="text-center text-sm text-muted">
          {errorMessage ?? 'Check your connection and API settings, then try again.'}
        </Text>
        <Button className="rounded-full" onPress={() => setAttempt((value) => value + 1)}>
          <Button.Label>Retry</Button.Label>
        </Button>
      </View>
    );
  }

  if (!target) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return <Redirect href={target as never} />;
}
