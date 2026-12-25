import type { ReactNode } from 'react';
import { TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import { ArrowLeft01Icon, Cancel01Icon, Search01Icon } from '@hugeicons/core-free-icons';
import { PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';

export interface HeaderAction {
  icon: IconSvgElement;
  label: string;
  onPress: () => void;
  color?: string;
  disabled?: boolean;
}

interface StoreHeaderProps {
  /** @deprecated Unused — store title is shown in the channel hero below. */
  title?: string;
  /** @deprecated Unused — delivery/open metadata is shown in the channel hero below. */
  subtitle?: ReactNode;
  onBack: () => void;
  actions?: HeaderAction[];
  /** @deprecated Header always follows the active HeroUI Native theme tokens. */
  tone?: 'light' | 'theme';
  /** Floats over a cover image until `collapsed` is true. */
  overlay?: boolean;
  collapsed?: boolean;
  /** Built-in search bar value and change handler. */
  search?: string;
  onSearchChange?: (value: string) => void;
  onSearchOpen?: () => void;
  searchPlaceholder?: string;
  /** Optional icon color override (defaults to theme `foreground`). */
  foreground?: string;
}

/**
 * Compact theme-native store top bar with back button, built-in search input,
 * and action icon buttons (favorite, share).
 */
export function StoreHeader({
  onBack,
  actions = [],
  overlay = false,
  collapsed = false,
  search = '',
  onSearchChange,
  onSearchOpen,
  searchPlaceholder = 'Search menu…',
  foreground,
}: StoreHeaderProps) {
  const insets = useSafeAreaInsets();
  const [themeForeground, themeMuted] = useThemeColor(['foreground', 'muted']);

  const iconColor = foreground ?? themeForeground;
  const floating = overlay && !collapsed;
  const buttonSurface = floating
    ? 'border border-border/50 bg-surface/90'
    : 'bg-surface-secondary';

  const renderButton = ({ icon, label, onPress, color, disabled }: HeaderAction) => (
    <PressableFeedback
      key={label}
      onPress={onPress}
      isDisabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`h-9 w-9 shrink-0 items-center justify-center rounded-full ${buttonSurface}`}
    >
      <HugeiconsIcon icon={icon} size={18} color={color ?? iconColor} strokeWidth={2.2} />
    </PressableFeedback>
  );

  return (
    <View
      style={{ paddingTop: insets.top + 8 }}
      className={`flex-row items-center gap-2 px-4 pb-2.5 ${
        overlay ? 'absolute top-0 right-0 left-0 z-10' : ''
      } ${floating ? '' : 'border-b border-border bg-background'}`}
    >
      {renderButton({ icon: ArrowLeft01Icon, label: 'Back', onPress: onBack })}

      {onSearchChange ? (
        <View className="h-9 flex-1 flex-row items-center gap-2 rounded-full border border-border/60 bg-surface-secondary px-3">
          <HugeiconsIcon icon={Search01Icon} size={16} color={themeMuted} />
          <TextInput
            value={search}
            onChangeText={onSearchChange}
            onFocus={onSearchOpen}
            placeholder={searchPlaceholder}
            placeholderTextColor={themeMuted}
            returnKeyType="search"
            accessibilityLabel={searchPlaceholder}
            className="flex-1 py-0 text-sm text-foreground"
          />
          {search.length > 0 ? (
            <PressableFeedback
              onPress={() => onSearchChange('')}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              className="h-5 w-5 items-center justify-center rounded-full"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} color={themeMuted} />
            </PressableFeedback>
          ) : null}
        </View>
      ) : (
        <View className="flex-1" />
      )}

      {actions.length > 0 ? (
        <View className="flex-row items-center gap-1.5">{actions.map(renderButton)}</View>
      ) : null}
    </View>
  );
}
