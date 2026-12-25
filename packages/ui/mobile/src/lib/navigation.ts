import { createElement, useMemo, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColor } from 'heroui-native/hooks';
import { MobileScreenHeader } from '../components/navigation/mobile-screen-header';
import { mobileTheme } from '../theme';

export const mobileStackScreenOptions = {
  headerShown: false,
  animation: Platform.OS === 'android' ? 'ios_from_right' : 'default',
} as const;

export const mobileTabScreenOptions = {
  headerShown: false,
  tabBarHideOnKeyboard: true,
  tabBarActiveTintColor: mobileTheme.light.accent,
  tabBarInactiveTintColor: mobileTheme.light.muted,
} as const;

/**
 * Theme-reactive Expo Router Stack options resolved from HeroUI Native CSS variables.
 * Uses a fast horizontal push (`ios_from_right`) on Android paired with the themed
 * backdrop and SystemUI background color for crisp, flash-free transitions.
 */
export function useMobileStackScreenOptions() {
  const [background, foreground] = useThemeColor(['background', 'foreground']);

  return useMemo(
    () => ({
      headerShown: false,
      animation: (Platform.OS === 'android' ? 'ios_from_right' : 'default') as
        | 'ios_from_right'
        | 'default',
      ...(Platform.OS === 'android' ? { animationDuration: 180 } : {}),
      headerStyle: {
        backgroundColor: background,
      },
      headerTintColor: foreground,
      header: ({
        navigation,
        options,
        route,
        back,
      }: {
        navigation: { goBack: () => void };
        options: {
          title?: string;
          headerLeft?: (props: { canGoBack?: boolean }) => ReactNode;
          headerRight?: (props: { canGoBack?: boolean }) => ReactNode;
        };
        route: { name: string };
        back?: { title?: string };
      }) =>
        createElement(MobileScreenHeader, {
          title: options.title ?? route.name,
          onBack: back ? () => navigation.goBack() : undefined,
          left: options.headerLeft
            ? options.headerLeft({ canGoBack: Boolean(back) })
            : undefined,
          right: options.headerRight
            ? options.headerRight({ canGoBack: Boolean(back) })
            : undefined,
          withSafeAreaTop: true,
          bordered: true,
        }),
      contentStyle: {
        backgroundColor: background,
      },
    }),
    [background, foreground],
  );
}

/**
 * Theme-reactive Expo Router Tabs options resolved from HeroUI Native CSS variables.
 */
export function useMobileTabScreenOptions() {
  const insets = useSafeAreaInsets();
  const [background, accent, muted, surface, border] = useThemeColor([
    'background',
    'accent',
    'muted',
    'surface',
    'border',
  ]);

  return useMemo(
    () => ({
      headerShown: false,
      tabBarHideOnKeyboard: true,
      tabBarActiveTintColor: accent,
      tabBarInactiveTintColor: muted,
      sceneStyle: {
        backgroundColor: background,
        paddingTop: insets.top,
      },
      tabBarStyle: {
        backgroundColor: surface,
        borderTopColor: border,
      },
    }),
    [accent, background, border, insets.top, muted, surface],
  );
}
