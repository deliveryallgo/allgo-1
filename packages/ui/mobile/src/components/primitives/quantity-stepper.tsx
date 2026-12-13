import { HugeiconsIcon } from '@hugeicons/react-native';
import { Add01Icon, Remove01Icon } from '@hugeicons/core-free-icons';
import { Button, Typography, useThemeColor } from 'heroui-native';
import { View } from 'react-native';

export interface QuantityStepperProps {
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
}

export function QuantityStepper({ value, min = 0, max = 99, onChange }: QuantityStepperProps) {
  const [foreground] = useThemeColor(['foreground']);

  return (
    <View className="flex-row items-center rounded-xl border border-border bg-surface">
      <Button
        variant="ghost"
        onPress={() => onChange(Math.max(min, value - 1))}
        isDisabled={value <= min}
        accessibilityLabel="Decrease quantity"
        className="min-h-11 min-w-11 items-center justify-center rounded-xl"
      >
        <HugeiconsIcon icon={Remove01Icon} size={18} color={foreground} />
      </Button>
      <Typography className="min-w-8 text-center text-sm font-semibold text-foreground">
        {value}
      </Typography>
      <Button
        variant="ghost"
        onPress={() => onChange(Math.min(max, value + 1))}
        isDisabled={value >= max}
        accessibilityLabel="Increase quantity"
        className="min-h-11 min-w-11 items-center justify-center rounded-xl"
      >
        <HugeiconsIcon icon={Add01Icon} size={18} color={foreground} />
      </Button>
    </View>
  );
}
