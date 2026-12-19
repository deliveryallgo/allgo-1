import { View } from 'react-native';
import { Button, Typography } from 'heroui-native';

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

/**
 * Standardized mobile section heading with optional ghost action button (44pt min height).
 */
export function SectionHeader({
  title,
  subtitle,
  actionLabel = 'See all',
  onAction,
  className = '',
}: SectionHeaderProps) {
  return (
    <View className={`min-h-11 flex-row items-center justify-between gap-3 ${className}`.trim()}>
      <View className="min-w-0 flex-1">
        <Typography className="text-lg font-bold tracking-tight text-foreground" accessibilityRole="header">
          {title}
        </Typography>
        {subtitle ? <Typography className="text-xs text-muted">{subtitle}</Typography> : null}
      </View>
      {onAction ? (
        <Button
          variant="ghost"
          size="sm"
          onPress={onAction}
          hitSlop={6}
          accessibilityLabel={`${actionLabel}: ${title}`}
          className="-mr-2 rounded-full px-3"
        >
          <Button.Label className="text-xs font-semibold text-accent">{actionLabel}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
