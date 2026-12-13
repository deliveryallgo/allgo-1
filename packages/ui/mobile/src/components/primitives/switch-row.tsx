import { Text, View } from 'react-native';
import { Switch } from 'heroui-native';

export interface SwitchRowProps {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
}

export function SwitchRow({
  label,
  description,
  value,
  onValueChange,
  disabled = false,
}: SwitchRowProps) {
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-3 py-2">
      <View className="flex-1 gap-0.5">
        <Text className="text-sm font-medium text-foreground">{label}</Text>
        {description ? <Text className="text-xs text-muted">{description}</Text> : null}
      </View>
      <Switch
        isSelected={value}
        onSelectedChange={onValueChange}
        isDisabled={disabled}
        accessibilityLabel={label}
      />
    </View>
  );
}
