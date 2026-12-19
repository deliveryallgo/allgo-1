import { useState, type ReactNode } from 'react';
import { RefreshControl, type RefreshControlProps, View } from 'react-native';
import { Typography } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AppLoader } from './app-loader';

export interface AppRefreshControlProps
  extends Omit<RefreshControlProps, 'colors' | 'tintColor' | 'progressBackgroundColor'> {
  tintColor?: string;
  colors?: string[];
  progressBackgroundColor?: string;
}

/**
 * Themed pull-to-refresh control using HeroUI Native design tokens.
 * Drop-in replacement for raw React Native RefreshControl across all mobile apps.
 */
export function AppRefreshControl({
  tintColor,
  colors,
  progressBackgroundColor,
  ...rest
}: AppRefreshControlProps) {
  const [accent, surface] = useThemeColor(['accent', 'surface']);
  return (
    <RefreshControl
      tintColor={tintColor ?? accent}
      colors={colors ?? [accent]}
      progressBackgroundColor={progressBackgroundColor ?? surface}
      {...rest}
    />
  );
}

const PULL_THRESHOLD = 64;
const MAX_PULL = 96;

export interface AppPullToRefreshProps {
  refreshing: boolean;
  onRefresh: () => void;
  children: ReactNode;
  pullLabel?: string;
  releaseLabel?: string;
  refreshingLabel?: string;
  className?: string;
}

/**
 * Custom Reanimated + Gesture Handler pull-to-refresh container featuring
 * HeroUI Native Spinner. Best suited for custom top-level views and sheets.
 */
export function AppPullToRefresh({
  refreshing,
  onRefresh,
  children,
  pullLabel = 'Pull to refresh',
  releaseLabel = 'Release to refresh',
  refreshingLabel = 'Refreshing…',
  className = '',
}: AppPullToRefreshProps) {
  const pullY = useSharedValue(0);
  const readyToTrigger = useSharedValue(false);
  const [isReady, setIsReady] = useState(false);

  const pan = Gesture.Pan()
    .activeOffsetY([10, 999])
    .onUpdate((e) => {
      if (refreshing || e.translationY <= 0) return;
      const damped = Math.min(MAX_PULL, e.translationY * 0.55);
      pullY.value = damped;
      const nextReady = damped >= PULL_THRESHOLD;
      if (nextReady !== readyToTrigger.value) {
        readyToTrigger.value = nextReady;
        runOnJS(setIsReady)(nextReady);
      }
    })
    .onEnd(() => {
      if (readyToTrigger.value && !refreshing) {
        readyToTrigger.value = false;
        runOnJS(setIsReady)(false);
        pullY.value = withTiming(52, { duration: 180 });
        runOnJS(onRefresh)();
      } else {
        readyToTrigger.value = false;
        runOnJS(setIsReady)(false);
        pullY.value = withSpring(0, { damping: 20, stiffness: 220 });
      }
    });

  const headerStyle = useAnimatedStyle(() => ({
    height: refreshing ? withTiming(52, { duration: 180 }) : pullY.value,
    opacity: refreshing ? 1 : Math.min(1, pullY.value / PULL_THRESHOLD),
  }));

  const label = refreshing ? refreshingLabel : isReady ? releaseLabel : pullLabel;

  return (
    <GestureDetector gesture={pan}>
      <View className={`flex-1 ${className}`.trim()}>
        <Animated.View
          style={headerStyle}
          className="items-center justify-center overflow-hidden"
        >
          <View className="flex-row items-center gap-2">
            <AppLoader size="sm" color="accent" />
            <Typography className="text-xs font-medium text-muted">{label}</Typography>
          </View>
        </Animated.View>
        {children}
      </View>
    </GestureDetector>
  );
}
