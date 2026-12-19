import { Keyboard } from 'react-native';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Search01Icon } from '@hugeicons/core-free-icons';
import { PressableFeedback, SearchField, Typography, useThemeColor } from 'heroui-native';

export interface SearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  variant?: 'default' | 'minimal';
  autoFocus?: boolean;
  returnKeyType?: 'search' | 'done';
  onSubmitEditing?: () => void;
  dismissKeyboardOnSubmit?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  autoCorrect?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  className?: string;
  inputClassName?: string;
}

/**
 * Reusable HeroUI Native SearchField wrapper for all mobile apps.
 * Styling is applied to SearchField.Input (not SearchField.Group) per HeroUI Native anatomy,
 * so the absolutely-positioned search icon and clear button align cleanly with zero double-boxing.
 */
export function SearchBar({
  value,
  onChangeText,
  placeholder = 'Search...',
  variant = 'minimal',
  autoFocus = false,
  returnKeyType = 'search',
  onSubmitEditing,
  dismissKeyboardOnSubmit = true,
  onFocus,
  onBlur,
  autoCorrect = false,
  autoCapitalize = 'none',
  className = '',
  inputClassName = '',
}: SearchBarProps) {
  const inputStyle =
    variant === 'minimal'
      ? 'rounded-full border-0 bg-surface-secondary text-sm'
      : 'rounded-xl text-sm';

  const handleSubmit = () => {
    onSubmitEditing?.();
    if (dismissKeyboardOnSubmit) {
      Keyboard.dismiss();
    }
  };

  return (
    <SearchField value={value} onChange={onChangeText} className={`w-full ${className}`.trim()}>
      <SearchField.Group>
        <SearchField.SearchIcon />
        <SearchField.Input
          variant={variant === 'minimal' ? 'secondary' : 'primary'}
          autoFocus={autoFocus}
          autoCorrect={autoCorrect}
          autoCapitalize={autoCapitalize}
          returnKeyType={returnKeyType}
          blurOnSubmit={dismissKeyboardOnSubmit}
          onSubmitEditing={handleSubmit}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          accessibilityLabel={placeholder}
          className={`${inputStyle} ${inputClassName}`.trim()}
        />
        <SearchField.ClearButton accessibilityLabel="Clear search" />
      </SearchField.Group>
    </SearchField>
  );
}

export interface SearchTriggerProps {
  placeholder?: string;
  onPress: () => void;
  className?: string;
}

/**
 * Read-only minimalist search trigger pill matching SearchBar's visual style.
 * Reusable on Home/discovery screens to navigate to the dedicated Search screen.
 */
export function SearchTrigger({
  placeholder = 'Search…',
  onPress,
  className = '',
}: SearchTriggerProps) {
  const [muted] = useThemeColor(['muted']);

  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole="search"
      accessibilityLabel={placeholder}
      className={`min-h-11 flex-row items-center gap-2.5 rounded-full bg-surface-secondary px-3.5 ${className}`.trim()}
    >
      <HugeiconsIcon icon={Search01Icon} size={16} color={muted} />
      <Typography className="flex-1 text-sm text-muted" numberOfLines={1}>
        {placeholder}
      </Typography>
    </PressableFeedback>
  );
}
