import { Platform } from 'react-native';
import {
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewProps,
} from 'react-native-keyboard-controller';

export interface AppKeyboardScrollViewProps extends KeyboardAwareScrollViewProps {
  /** Extra space below the focused input above the keyboard (defaults to 80). */
  bottomOffset?: number;
}

/**
 * Shared KeyboardAwareScrollView configured with repository defaults so inputs
 * stay visible above the keyboard on both iOS and Android.
 */
export function AppKeyboardScrollView({
  bottomOffset = 80,
  keyboardShouldPersistTaps = 'handled',
  keyboardDismissMode = Platform.OS === 'ios' ? 'interactive' : 'on-drag',
  ...props
}: AppKeyboardScrollViewProps) {
  return (
    <KeyboardAwareScrollView
      bottomOffset={bottomOffset}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      keyboardDismissMode={keyboardDismissMode}
      {...props}
    />
  );
}
