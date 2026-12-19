import { Text, View } from 'react-native';
import { Button } from 'heroui-native';
import { mobileAppName } from '../../lib/app-name';

export interface BootErrorScreenProps {
  message: string;
  onRetry: () => void;
  title?: string;
  retryLabel?: string;
}

/**
 * Shared startup failure screen displayed when session initialization fails
 * before an identity is available.
 */
export function BootErrorScreen({
  message,
  onRetry,
  title = `${mobileAppName} couldn't start`,
  retryLabel = 'Try again',
}: BootErrorScreenProps) {
  return (
    <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
      <Text
        accessibilityRole="header"
        className="text-center text-base font-semibold text-foreground"
      >
        {title}
      </Text>
      <Text accessibilityRole="alert" className="text-center text-sm text-muted">
        {message}
      </Text>
      <Button className="mt-1 min-h-12 rounded-full px-6" onPress={onRetry}>
        <Button.Label>{retryLabel}</Button.Label>
      </Button>
    </View>
  );
}
