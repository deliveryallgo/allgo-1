import { PressableFeedback } from 'heroui-native';
import { Text, View } from 'react-native';

export interface CartFloatingBarProps {
  itemCount: number;
  totalLabel: string;
  onPress: () => void;
}

export function CartFloatingBar({ itemCount, totalLabel, onPress }: CartFloatingBarProps) {
  if (itemCount <= 0) return null;

  return (
    <PressableFeedback
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`View cart, ${itemCount} items, ${totalLabel}`}
      className="min-h-14 flex-row items-center justify-between rounded-2xl bg-accent px-4 py-3 shadow-lg active:opacity-90"
    >
      <View className="flex-row items-center gap-2">
        <Text className="text-sm font-bold text-accent-foreground">View Cart</Text>
        <Text className="text-sm text-accent-foreground">·</Text>
        <Text className="text-sm text-accent-foreground">{itemCount} items</Text>
      </View>
      <Text className="text-sm font-extrabold text-accent-foreground">{totalLabel}</Text>
    </PressableFeedback>
  );
}
