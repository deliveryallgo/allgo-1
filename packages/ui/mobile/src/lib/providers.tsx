import { useCallback, useEffect, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { StatusBar, View } from 'react-native';
import { useThemeColor } from 'heroui-native/hooks';
import { HeroUINativeProvider } from 'heroui-native/provider';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardAvoidingView, KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';
import { mobileTheme, type MobileColorScheme } from '../theme';
import { isDarkColor, restoreMobileTheme } from './theme-persistence';

restoreMobileTheme('light');

function ThemedBackdrop({
  children,
  onBackgroundChange,
}: {
  children: ReactNode;
  onBackgroundChange?: (backgroundColor: string) => void;
}) {
  const background = useThemeColor('background');
  const { theme } = useUniwind();
  const isDark = isDarkColor(background, theme === 'dark');
  const nativeBackground = mobileTheme[isDark ? 'dark' : 'light'].background;

  useEffect(() => {
    onBackgroundChange?.(nativeBackground);
  }, [nativeBackground, onBackgroundChange]);

  return (
    <View className="flex-1 bg-background">
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {children}
    </View>
  );
}

export interface MobileProvidersProps {
  children: ReactNode;
  defaultTheme?: MobileColorScheme;
  onBackgroundChange?: (backgroundColor: string) => void;
}

/**
 * Shared root GestureHandler, Keyboard, and HeroUI Native providers for Expo mobile apps.
 * HeroUINativeProvider mounts ToastProvider with keyboard-aware positioning.
 */
export function MobileProviders({
  children,
  defaultTheme = 'light',
  onBackgroundChange,
}: MobileProvidersProps) {
  useLayoutEffect(() => {
    restoreMobileTheme(defaultTheme);
  }, [defaultTheme]);

  const toastContentWrapper = useCallback(
    (toastChildren: ReactNode) => (
      <KeyboardAvoidingView
        pointerEvents="box-none"
        behavior="padding"
        keyboardVerticalOffset={12}
        className="flex-1"
      >
        {toastChildren}
      </KeyboardAvoidingView>
    ),
    [],
  );

  const heroConfig = useMemo(
    () => ({
      devInfo: {
        stylingPrinciples: false,
      },
      toast: {
        contentWrapper: toastContentWrapper,
      },
    }),
    [toastContentWrapper],
  );

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <HeroUINativeProvider config={heroConfig}>
            <ThemedBackdrop onBackgroundChange={onBackgroundChange}>{children}</ThemedBackdrop>
          </HeroUINativeProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
