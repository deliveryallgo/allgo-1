import { memo, useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Platform, View } from 'react-native';
import { Avatar, Card, Typography } from 'heroui-native';
import {
  KeyboardAwareScrollView,
  useReanimatedKeyboardAnimation,
} from 'react-native-keyboard-controller';
import Animated, { FadeInDown, interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

const appIconLight = require('../../assets/app-icon-light.png');
const appIconDark = require('../../assets/app-icon-dark.png');

export interface AuthScreenLayoutProps {
  brandName: string;
  tagline?: [string, string];
  children: ReactNode;
}

export function useKeyboardVisible() {
  const [visible, setVisible] = useState(() => Keyboard.isVisible());

  useEffect(() => {
    const isIOS = Platform.OS === 'ios';
    const show = Keyboard.addListener(isIOS ? 'keyboardWillShow' : 'keyboardDidShow', () =>
      setVisible(true),
    );
    const hide = Keyboard.addListener(isIOS ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setVisible(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return visible;
}

const BRAND_BLOCK_HEIGHT = 96; // approx. height of logo + tagline
const BRAND_BLOCK_GAP = 32;

export const AuthScreenLayout = memo(function AuthScreenLayout({
  brandName,
  tagline,
  children,
}: AuthScreenLayoutProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useUniwind();
  const { progress } = useReanimatedKeyboardAnimation(); // 0 = hidden, 1 = fully shown

  // Collapse the brand header in sync with the keyboard (no jump, no re-layout flicker)
  const brandStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.6], [1, 0], 'clamp'),
    maxHeight: interpolate(progress.value, [0, 1], [BRAND_BLOCK_HEIGHT, 0], 'clamp'),
    marginBottom: interpolate(progress.value, [0, 1], [BRAND_BLOCK_GAP, 8], 'clamp'),
    transform: [{ translateY: interpolate(progress.value, [0, 1], [0, -12], 'clamp') }],
  }));

  const initials = brandName.slice(0, 2).toUpperCase();

  return (
    <View className="flex-1 bg-background">
      <KeyboardAwareScrollView
        bottomOffset={120} // keeps the field AND the button below it visible
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <Animated.View
          entering={FadeInDown.duration(300)}
          style={{
            flexGrow: 1,
            justifyContent: 'center',
            paddingHorizontal: 24,
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 20,
          }}
        >
          <Animated.View style={[{ overflow: 'hidden' }, brandStyle]}>
            <View className="items-center gap-2">
              <View className="flex-row items-center gap-2.5">
                <Avatar
                  size="sm"
                  variant="soft"
                  color="accent"
                  alt={brandName}
                  className="rounded-xl"
                >
                  <Avatar.Image source={theme === 'dark' ? appIconDark : appIconLight} />
                  <Avatar.Fallback className="font-bold">{initials}</Avatar.Fallback>
                </Avatar>
                <Typography.Heading
                  type="h5"
                  weight="semibold"
                  className="tracking-tight text-foreground"
                >
                  {brandName}
                </Typography.Heading>
              </View>
              <Typography.Paragraph
                type="body-sm"
                color="muted"
                align="center"
                className="max-w-sm"
              >
                {tagline?.join(' ') ?? ''}
              </Typography.Paragraph>
            </View>
          </Animated.View>

          <Card
            variant="default"
            className="w-full max-w-md self-center rounded-2xl border-none bg-transparent p-0 shadow-none"
          >
            {children}
          </Card>
        </Animated.View>
      </KeyboardAwareScrollView>
    </View>
  );
});
