import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Button, Card, Typography } from 'heroui-native';

export interface ScreenErrorStateProps {
  title?: string;
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
  icon?: ReactNode;
  className?: string;
}

/**
 * Consistent inline error card with optional retry action for mobile screens.
 */
export function ScreenErrorState({
  title = 'Something went wrong',
  message,
  retryLabel = 'Try again',
  onRetry,
  icon,
  className = '',
}: ScreenErrorStateProps) {
  return (
    <Card
      variant="secondary"
      className={`items-center justify-center gap-3 rounded-3xl border border-danger/25 bg-surface px-6 py-7 ${className}`.trim()}
      accessibilityRole="alert"
    >
      {icon ? <View className="mb-1">{icon}</View> : null}
      <View className="items-center gap-1">
        <Typography className="text-center text-base font-bold text-foreground">{title}</Typography>
        <Typography className="text-center text-sm leading-5 text-danger">{message}</Typography>
      </View>
      {onRetry ? (
        <Button size="sm" variant="primary" onPress={onRetry} className="mt-1 rounded-full px-5">
          <Button.Label>{retryLabel}</Button.Label>
        </Button>
      ) : null}
    </Card>
  );
}
