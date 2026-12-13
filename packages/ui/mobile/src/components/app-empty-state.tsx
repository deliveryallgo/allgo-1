import type { ReactNode } from 'react';
import { Card, Typography } from 'heroui-native';
import { View } from 'react-native';

export interface AppEmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

/**
 * Standard empty state for mobile lists, tables, carts, and feeds.
 */
export function AppEmptyState({
  title,
  description,
  action,
  icon,
  className = '',
}: AppEmptyStateProps) {
  return (
    <Card
      variant="secondary"
      className={`items-center justify-center px-6 py-8 ${className}`.trim()}
    >
      {icon ? <View className="mb-3">{icon}</View> : null}
      <Typography className="text-center text-base font-bold text-foreground">{title}</Typography>
      {description ? (
        <Typography className="mt-1.5 text-center text-sm leading-5 text-muted">
          {description}
        </Typography>
      ) : null}
      {action ? <View className="mt-4">{action}</View> : null}
    </Card>
  );
}
