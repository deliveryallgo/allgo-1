import type { ReactNode } from 'react';
import { View } from 'react-native';
import { PressableFeedback, Typography } from 'heroui-native';

export interface QuickLinkCardProps {
  icon: ReactNode;
  title: string;
  caption?: string;
  onPress: () => void;
  className?: string;
}

/**
 * Compact touch-friendly shortcut tile built on HeroUI Native PressableFeedback.
 */
export function QuickLinkCard({
  icon,
  title,
  caption,
  onPress,
  className = '',
}: QuickLinkCardProps) {
  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={caption ? `${title}. ${caption}` : title}
      className={`min-h-16 flex-1 flex-row items-center gap-3 rounded-2xl border border-border bg-surface p-3 ${className}`.trim()}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10">
        {icon}
      </View>
      <View className="min-w-0 flex-1">
        <Typography className="text-sm font-bold text-foreground" numberOfLines={1}>
          {title}
        </Typography>
        {caption ? (
          <Typography className="text-xs text-muted" numberOfLines={1}>
            {caption}
          </Typography>
        ) : null}
      </View>
    </PressableFeedback>
  );
}
