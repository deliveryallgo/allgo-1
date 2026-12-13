import { Button, Spinner, useThemeColor } from 'heroui-native';
import { View } from 'react-native';

interface AuthPrimaryButtonProps {
  label: string;
  loadingLabel: string;
  isDisabled: boolean;
  isLoading: boolean;
  onPress: () => void;
}

export function AuthPrimaryButton({
  label,
  loadingLabel,
  isDisabled,
  isLoading,
  onPress,
}: AuthPrimaryButtonProps) {
  const spinnerColor = useThemeColor('accent-foreground');

  return (
    <Button
      variant="primary"
      size="sm"
      isDisabled={isDisabled}
      onPress={onPress}
      className="w-full"
      accessibilityLabel={isLoading ? loadingLabel : label}
    >
      <View className="flex-row items-center justify-center gap-2">
        {isLoading ? <Spinner size="sm" color={spinnerColor} /> : null}
        <Button.Label className="font-semibold">
          {isLoading ? loadingLabel : label}
        </Button.Label>
      </View>
    </Button>
  );
}
