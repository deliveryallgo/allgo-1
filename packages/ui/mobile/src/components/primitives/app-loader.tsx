import { View } from 'react-native';
import { Spinner, Typography, type SpinnerColor, type SpinnerSize } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';

export type AppLoaderSize = SpinnerSize;
export type AppLoaderColor = SpinnerColor | 'accent' | (string & {});

export interface AppLoaderProps {
  size?: AppLoaderSize;
  color?: AppLoaderColor;
  label?: string;
  fullScreen?: boolean;
  centered?: boolean;
  className?: string;
}

/**
 * Shared mobile loading indicator backed by HeroUI Native Spinner.
 * Replaces React Native's ActivityIndicator across all mobile apps.
 */
export function AppLoader({
  size = 'md',
  color = 'accent',
  label,
  fullScreen = false,
  centered = false,
  className = '',
}: AppLoaderProps) {
  const [accent] = useThemeColor(['accent']);
  const resolvedColor = color === 'accent' ? accent : color;

  const containerClass = fullScreen
    ? `flex-1 items-center justify-center gap-2.5 bg-background ${className}`.trim()
    : centered
      ? `items-center justify-center gap-2 ${className}`.trim()
      : label
        ? `flex-row items-center gap-2 ${className}`.trim()
        : className;

  if (!fullScreen && !centered && !label) {
    return (
      <Spinner
        size={size}
        color={resolvedColor}
        className={containerClass}
        accessibilityLabel="Loading"
      />
    );
  }

  return (
    <View
      className={containerClass}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? 'Loading'}
    >
      <Spinner size={size} color={resolvedColor} />
      {label ? <Typography className="text-xs font-medium text-muted">{label}</Typography> : null}
    </View>
  );
}
