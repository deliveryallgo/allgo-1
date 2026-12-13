import { memo, type ReactNode } from 'react';
import {
  Image,
  type ImageSourcePropType,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useAuthScale } from '../../hooks/use-auth-scale';

export interface AuthScreenLayoutProps {
  logo?: ReactNode;
  illustration?: ImageSourcePropType;
  tagline: [string, string];
  children: ReactNode;
}

const PlaceholderLogo = memo(function PlaceholderLogo({
  width,
  height,
}: {
  width: number;
  height: number;
}) {
  return (
    <View
      className="items-center justify-center"
      style={{ width, height }}
      accessibilityLabel="AllGo logo"
    >
      <Svg
        width={Math.round(width * 0.42)}
        height={Math.round(height * 0.56)}
        viewBox="0 0 80 80"
        fill="none"
      >
        <Rect width="80" height="80" rx="22" fill="#1F6BFF" />
        <Path
          d="M40 18L58 62H49L45.2 52H34.8L31 62H22L40 18ZM37.4 44.5H42.6L40 37.2L37.4 44.5Z"
          fill="#FFFFFF"
        />
      </Svg>
    </View>
  );
});

export const AuthScreenLayout = memo(function AuthScreenLayout({
  logo,
  illustration,
  tagline,
  children,
}: AuthScreenLayoutProps) {
  const insets = useSafeAreaInsets();
  const { height, sc } = useAuthScale();
  const heroMinHeight = Math.min(height * 0.42, sc(380));
  const sheetOverlap = sc(36);

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-surface"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <View
          className="relative flex-1 items-center justify-center overflow-hidden px-6"
          style={{
            minHeight: heroMinHeight,
            paddingTop: insets.top + sc(16),
            paddingBottom: sheetOverlap + sc(20),
          }}
        >
          <Svg
            className="absolute inset-0 h-full w-full"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
            accessibilityElementsHidden
          >
            <Defs>
              <LinearGradient id="authHeroGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#F8FAFF" />
                <Stop offset="1" stopColor="#E4EDFF" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100" height="100" fill="url(#authHeroGrad)" />
          </Svg>

          {illustration ? (
            <Image
              source={illustration}
              className="absolute inset-0 h-full w-full opacity-20"
              resizeMode="cover"
              accessibilityIgnoresInvertColors
            />
          ) : null}

          <View className="z-10 items-center">
            {logo ?? <PlaceholderLogo width={sc(240)} height={sc(180)} />}
            <Text
              className="mt-2 text-center font-bold text-[var(--auth-navy)]"
              style={{ fontSize: sc(22), lineHeight: sc(32) }}
            >
              {tagline[0]}
              {'\n'}
              <Text className="text-[var(--auth-blue)]">{tagline[1]}</Text>
            </Text>
          </View>
        </View>

        <View
          className="bg-surface"
          style={{
            marginTop: -sheetOverlap,
            borderTopLeftRadius: sc(36),
            borderTopRightRadius: sc(36),
            paddingHorizontal: sc(24),
            paddingTop: sc(38),
            paddingBottom: Math.max(insets.bottom, sc(24)),
          }}
        >
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
});
