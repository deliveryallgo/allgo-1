import { useCallback, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { HeroUINativeProvider } from 'heroui-native/provider';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardAvoidingView, KeyboardProvider } from 'react-native-keyboard-controller';
import type { MobileColorScheme } from '../theme';
import { restoreMobileTheme } from './theme-persistence';

restoreMobileTheme('light');

export interface MobileProvidersProps {
  children: ReactNode;
  defaultTheme?: MobileColorScheme;
}

/**
 * Shared root GestureHandler, Keyboard, and HeroUI Native providers for Expo mobile apps.
 * HeroUINativeProvider mounts ToastProvider with keyboard-aware positioning.
 */
export function MobileProviders({ children, defaultTheme = 'light' }: MobileProvidersProps) {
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
      <KeyboardProvider>
        <HeroUINativeProvider config={heroConfig}>{children}</HeroUINativeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
