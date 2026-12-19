import { Image, View, type DimensionValue } from 'react-native';
import { Card, PressableFeedback, Typography } from 'heroui-native';

export interface PromoBannerCardProps {
  title: string;
  subtitle?: string | null;
  imageUrl: string;
  onPress?: () => void;
  width?: DimensionValue;
  imageHeightClassName?: string;
  className?: string;
}

/**
 * Promotional banner card shared across Home, All Services, and discovery feeds.
 */
export function PromoBannerCard({
  title,
  subtitle,
  imageUrl,
  onPress,
  width,
  imageHeightClassName = 'h-36',
  className = '',
}: PromoBannerCardProps) {
  const card = (
    <Card
      className={`overflow-hidden rounded-3xl border border-border bg-surface p-0 ${className}`.trim()}
      style={width !== undefined ? { width } : undefined}
    >
      <Image
        source={{ uri: imageUrl }}
        className={`${imageHeightClassName} w-full bg-surface-secondary`.trim()}
        resizeMode="cover"
        accessible={false}
      />
      <View className="gap-0.5 p-3">
        <Typography className="text-sm font-bold text-foreground" numberOfLines={1}>
          {title}
        </Typography>
        {subtitle ? (
          <Typography className="text-xs text-muted" numberOfLines={1}>
            {subtitle}
          </Typography>
        ) : null}
      </View>
    </Card>
  );

  if (!onPress) return card;

  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
    >
      {card}
    </PressableFeedback>
  );
}
