import { useMemo, type ReactNode } from 'react';
import { I18nManager, StatusBar, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon, type HugeiconsProps } from '@hugeicons/react-native';
import { Button } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { useUniwind } from 'uniwind';
import { isDarkColor } from '../../lib/theme-persistence';

const SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'nor', 'of', 'on', 'or', 'per', 'the', 'to', 'vs', 'via',
]);

/**
 * Converts a string to Title Case. Small words stay lowercase (except first and
 * last), and words that already contain a capital letter (iPhone, QR, KYC) or a
 * digit are left untouched so brand names and acronyms are not mangled.
 */
export function toTitleCase(value: string): string {
  const words = value.trim().split(/\s+/);
  const lastIndex = words.length - 1;

  return words
    .map((word, index) => {
      if (/[A-Z]/.test(word.slice(1)) || /\d/.test(word)) return word;

      const lower = word.toLowerCase();
      if (index !== 0 && index !== lastIndex && SMALL_WORDS.has(lower)) return lower;

      // Capitalise each hyphen-separated part: "check-in" -> "Check-In".
      return lower
        .split('-')
        .map((part) => part.replace(/^([^a-z0-9]*)([a-z])/, (_, lead, ch) => lead + ch.toUpperCase()))
        .join('-');
    })
    .join(' ');
}

export interface MobileScreenHeaderProps {
  title: string;
  /** Formats the title in Title Case. Defaults to `true`. */
  titleCase?: boolean;
  /** Short supporting text shown under the title (alias of `subtitle`). */
  description?: string;
  /** @deprecated Prefer `description`. Kept for backwards compatibility. */
  subtitle?: string;
  onBack?: () => void;
  backAccessibilityLabel?: string;
  /**
   * Optional custom content beside the back button. Rendered in a tight
   * horizontal group, so several small buttons sit together neatly.
   */
  left?: ReactNode;
  /** Optional custom content on the right side (replaces the action button). */
  right?: ReactNode;
  actionLabel?: string;
  actionIcon?: HugeiconsProps['icon'];
  onActionPress?: () => void;
  actionAccessibilityLabel?: string;
  /** Disables the action button. */
  actionDisabled?: boolean;
  /** Visual weight of the action button. Defaults to `secondary`. */
  actionVariant?: 'primary' | 'secondary' | 'tertiary' | 'ghost';
  /** Optional header background color; also drives StatusBar contrast. */
  backgroundColor?: string;
  withSafeAreaTop?: boolean;
  bordered?: boolean;
  className?: string;
}

/**
 * Shared top navigation header for mobile screens across customer, driver, and
 * merchant apps. Uses HeroUI Native `Button` (size "sm") for the back and
 * action controls so press feedback, theming and disabled states stay
 * consistent with the rest of the app.
 *
 * The back button, `left` content and title form one tight group on the left.
 */
export function MobileScreenHeader({
  title,
  titleCase = true,
  description,
  subtitle,
  onBack,
  backAccessibilityLabel = 'Go back',
  left,
  right,
  actionLabel,
  actionIcon,
  onActionPress,
  actionAccessibilityLabel,
  actionDisabled = false,
  actionVariant = 'secondary',
  backgroundColor,
  withSafeAreaTop = false,
  bordered = false,
  className = '',
}: MobileScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useUniwind();
  const [themeSurface, foreground, accent, accentForeground] = useThemeColor([
    'surface',
    'foreground',
    'accent',
    'accent-foreground',
  ]);

  const resolvedBg = backgroundColor ?? themeSurface;
  const isDarkBg = isDarkColor(resolvedBg, theme === 'dark');
  const resolvedDescription = description ?? subtitle;
  const hasAction = Boolean(actionLabel && onActionPress);
  const displayTitle = useMemo(() => (titleCase ? toTitleCase(title) : title), [title, titleCase]);

  const titleClassName = resolvedDescription
    ? 'text-lg font-bold leading-6 tracking-tight text-foreground'
    : 'text-[17px] font-semibold leading-6 tracking-tight text-foreground';

  const containerStyle = useMemo<ViewStyle | undefined>(() => {
    if (!backgroundColor && !withSafeAreaTop) return undefined;
    return {
      ...(backgroundColor ? { backgroundColor } : null),
      ...(withSafeAreaTop ? { paddingTop: insets.top + 8 } : null),
    };
  }, [backgroundColor, withSafeAreaTop, insets.top]);

  // Icon colour must match the button's text colour for the chosen variant.
  const actionIconColor = actionVariant === 'primary' ? accentForeground : accent;

  return (
    <View
      className={`min-h-14 flex-row items-center justify-between gap-3 bg-surface px-4 py-2 ${
        bordered ? 'border-b border-border/60' : ''
      } ${className}`}
      style={containerStyle}
    >
      {/*
        Always rendered so icon contrast follows the header colour.
        React Native 0.88 removed `backgroundColor` and `translucent` from
        StatusBar; Android 15 edge-to-edge shows the header background behind
        the bar when `withSafeAreaTop` is enabled.
      */}
      <StatusBar barStyle={isDarkBg ? 'light-content' : 'dark-content'} />

      {/* Back + left content + title: one tight group (4px between items). */}
      <View className="min-w-0 flex-1 flex-row items-center gap-1">
        {onBack ? (
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            onPress={onBack}
            // `sm` is visually compact; hitSlop keeps the tap area >= 44dp.
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={backAccessibilityLabel}
            className="-ml-2 shrink-0 rounded-full"
          >
            <View style={I18nManager.isRTL ? { transform: [{ scaleX: -1 }] } : undefined}>
              <HugeiconsIcon icon={ArrowLeft01Icon} size={20} strokeWidth={2} color={foreground} />
            </View>
          </Button>
        ) : null}

        {left ? (
          // Own row so multiple buttons passed in `left` stay close together.
          <View className="shrink-0 flex-row items-center gap-1">{left}</View>
        ) : null}

        <View className="min-w-0 flex-1">
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.3}
            className={titleClassName}
          >
            {displayTitle}
          </Text>
          {resolvedDescription ? (
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={1.3}
              className="text-[13px] leading-[18px] text-muted"
            >
              {resolvedDescription}
            </Text>
          ) : null}
        </View>
      </View>

      {right ? (
        <View className="shrink-0">{right}</View>
      ) : hasAction ? (
        <Button
          size="sm"
          variant={actionVariant}
          onPress={onActionPress}
          isDisabled={actionDisabled}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={actionAccessibilityLabel ?? actionLabel}
          className="shrink-0 rounded-full"
        >
          {actionIcon ? (
            <HugeiconsIcon icon={actionIcon} size={16} strokeWidth={2} color={actionIconColor} />
          ) : null}
          <Button.Label maxFontSizeMultiplier={1.3}>{actionLabel}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}