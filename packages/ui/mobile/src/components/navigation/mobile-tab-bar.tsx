import { PressableFeedback, useThemeColor } from 'heroui-native';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  View,
  type AccessibilityState,
  type ColorValue,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export interface MobileTabBarRoute {
  key: string;
  name: string;
  params?: object;
}

export interface MobileTabBarDescriptorOptions {
  title?: string;
  tabBarLabel?: string | ((props: never) => ReactNode);
  tabBarIcon?: (props: { focused: boolean; color: string; size: number }) => ReactNode;
  tabBarAccessibilityLabel?: string;
  tabBarButtonTestID?: string;
  tabBarHideOnKeyboard?: boolean;
  tabBarActiveTintColor?: ColorValue;
  tabBarInactiveTintColor?: ColorValue;
  tabBarItemStyle?: StyleProp<ViewStyle>;
  hidden?: boolean;
}

export interface MobileTabBarProps {
  state: {
    index: number;
    routes: MobileTabBarRoute[];
  };
  descriptors: Record<string, { options: MobileTabBarDescriptorOptions }>;
  emitter: {
    emit: (options: {
      type: 'tabPress' | 'tabLongPress';
      target: string;
      canPreventDefault?: boolean;
    }) => unknown;
  };
  navigateToTab: (routeKey: string) => void;
  insets?: { top: number; right: number; bottom: number; left: number };
}

const CONTAINER_PADDING = 6;
const ITEM_RADIUS = 22;

/* ---------- Single tab item (memoized so only changed tabs re-render) ---------- */

interface TabItemProps {
  focused: boolean;
  reduceMotion: boolean;
  label: string;
  tintColor: string;
  accessibilityLabel: string;
  testID?: string;
  icon?: ReactNode;
  onPress: () => void;
  onLongPress: () => void;
}

const TabItem = memo(function TabItem({
  focused,
  reduceMotion,
  label,
  tintColor,
  accessibilityLabel,
  testID,
  icon,
  onPress,
  onLongPress,
}: TabItemProps) {
  const progress = useRef(new Animated.Value(focused ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(focused ? 1 : 0);
      return;
    }
    Animated.timing(progress, {
      toValue: focused ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true, // transform only -> runs off the JS thread
    }).start();
  }, [focused, reduceMotion, progress]);

  const iconScale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  const iconLift = progress.interpolate({ inputRange: [0, 1], outputRange: [0, -1.5] });

  const accessibilityState: AccessibilityState = { selected: focused };

  return (
    <PressableFeedback
      accessibilityRole="tab"
      accessibilityState={accessibilityState}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.tabItem}
    >
      <Animated.View
        style={[
          styles.iconContainer,
          { transform: [{ translateY: iconLift }, { scale: iconScale }] },
        ]}
      >
        {icon}
      </Animated.View>
      <Text
        numberOfLines={1}
        style={[styles.label, { color: tintColor, fontWeight: focused ? '700' : '500' }]}
      >
        {label}
      </Text>
    </PressableFeedback>
  );
});

/* ---------- Tab bar ---------- */

export function MobileTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets: propInsets,
}: MobileTabBarProps) {
  const safeAreaInsets = useSafeAreaInsets();
  const insets = propInsets ?? safeAreaInsets;
  const [accent, muted, surface, border] = useThemeColor(['accent', 'muted', 'surface', 'border']);

  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);

  const translateX = useRef(new Animated.Value(0)).current;
  const hideAnim = useRef(new Animated.Value(0)).current; // 0 = shown, 1 = hidden
  const hasMeasured = useRef(false);

  const activeRoute = state.routes[state.index];
  const activeOptions = activeRoute ? descriptors[activeRoute.key]?.options : undefined;
  const hideOnKeyboard = activeOptions?.tabBarHideOnKeyboard ?? true;

  const visibleRoutes = state.routes.filter((route) => {
    const options = descriptors[route.key]?.options;
    if (!options) return false;
    if (options.hidden === true) return false;
    const itemStyle = StyleSheet.flatten(options.tabBarItemStyle);
    if (itemStyle?.display === 'none') return false;
    return true;
  });

  const count = visibleRoutes.length;
  const activeVisibleIndex = visibleRoutes.findIndex((r) => r.key === activeRoute?.key);
  const tabWidth = count > 0 && containerWidth > 0 ? (containerWidth - CONTAINER_PADDING * 2) / count : 0;

  /* Reduce-motion preference (safe on old Android: falls back to false) */
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((v) => mounted && setReduceMotion(!!v))
      .catch(() => {});
    const sub: any = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) =>
      setReduceMotion(!!v),
    );
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  /* Keyboard listeners */
  useEffect(() => {
    if (!hideOnKeyboard) {
      setKeyboardVisible(false);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [hideOnKeyboard]);

  /* Slide the bar away / back when the keyboard toggles */
  useEffect(() => {
    const hidden = hideOnKeyboard && keyboardVisible;
    if (reduceMotion) {
      hideAnim.setValue(hidden ? 1 : 0);
      return;
    }
    Animated.timing(hideAnim, {
      toValue: hidden ? 1 : 0,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [keyboardVisible, hideOnKeyboard, reduceMotion, hideAnim]);

  /* Slide the active pill */
  useEffect(() => {
    if (tabWidth <= 0 || activeVisibleIndex < 0) return;
    const toValue = activeVisibleIndex * tabWidth;

    if (!hasMeasured.current || reduceMotion) {
      translateX.setValue(toValue);
      hasMeasured.current = true;
      return;
    }
    Animated.spring(translateX, {
      toValue,
      stiffness: 260,
      damping: 26,
      mass: 1,
      useNativeDriver: true,
    }).start();
  }, [activeVisibleIndex, tabWidth, reduceMotion, translateX]);

  if (count === 0) return null;

  const onContainerLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w !== containerWidth) setContainerWidth(w);
  };

  const bottomPadding = Math.max(insets.bottom, 12);
  const isHidden = hideOnKeyboard && keyboardVisible;

  const wrapperTranslateY = hideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 90],
  });
  const wrapperOpacity = hideAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  const activeVisibleRoute = visibleRoutes[Math.max(activeVisibleIndex, 0)];
  const activeVisibleOptions = descriptors[activeVisibleRoute.key]?.options ?? {};
  const pillColor =
    typeof activeVisibleOptions.tabBarActiveTintColor === 'string'
      ? activeVisibleOptions.tabBarActiveTintColor
      : accent;

  return (
    <Animated.View
      pointerEvents={isHidden ? 'none' : 'box-none'}
      style={[
        styles.wrapper,
        {
          paddingBottom: bottomPadding,
          opacity: wrapperOpacity,
          transform: [{ translateY: wrapperTranslateY }],
        },
      ]}
    >
      <View
        accessibilityRole="tablist"
        onLayout={onContainerLayout}
        style={[styles.pillContainer, { backgroundColor: surface, borderColor: border }]}
      >
        {/* Sliding highlight (native-driven) */}
        {tabWidth > 0 && activeVisibleIndex >= 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activePill,
              {
                width: tabWidth,
                backgroundColor: pillColor,
                transform: [{ translateX }],
              },
            ]}
          />
        ) : null}

        {visibleRoutes.map((route) => {
          const options = descriptors[route.key]?.options ?? {};
          const isFocused = activeRoute?.key === route.key;

          const activeColor =
            typeof options.tabBarActiveTintColor === 'string' ? options.tabBarActiveTintColor : accent;
          const inactiveColor =
            typeof options.tabBarInactiveTintColor === 'string' ? options.tabBarInactiveTintColor : muted;
          const tintColor = isFocused ? activeColor : inactiveColor;

          const labelText =
            typeof options.tabBarLabel === 'string'
              ? options.tabBarLabel
              : typeof options.title === 'string'
                ? options.title
                : route.name;

          const onPress = () => {
            const event = emitter.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            }) as { defaultPrevented?: boolean } | undefined;

            if (!isFocused && !event?.defaultPrevented) {
              navigateToTab(route.key);
            }
          };

          const onLongPress = () => {
            emitter.emit({ type: 'tabLongPress', target: route.key });
          };

          return (
            <TabItem
              key={route.key}
              focused={isFocused}
              reduceMotion={reduceMotion}
              label={labelText}
              tintColor={tintColor as string}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? labelText}
              testID={options.tabBarButtonTestID}
              icon={options.tabBarIcon?.({ focused: isFocused, color: tintColor as string, size: 20 })}
              onPress={onPress}
              onLongPress={onLongPress}
            />
          );
        })}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  pillContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 28,
    borderWidth: 1,
    padding: CONTAINER_PADDING,
    // iOS shadow
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    // Android (works on API 21+, lighter value = cheaper on low-end GPUs)
    elevation: 1,
  },
  activePill: {
    position: 'absolute',
    top: CONTAINER_PADDING,
    bottom: CONTAINER_PADDING,
    left: CONTAINER_PADDING,
    borderRadius: ITEM_RADIUS,
    opacity: 0.12,
  },
  tabItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: ITEM_RADIUS,
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  iconContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 22,
  },
  label: {
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.1,
    marginTop: 3,
    textAlign: 'center',
  },
});