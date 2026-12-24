import { Image, Text, View } from 'react-native';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { PackageIcon } from '@hugeicons/core-free-icons';
import { Switch, useThemeColor } from 'heroui-native';
import { MoneyText } from '../primitives/money-text';

export interface MerchantItemRowProps {
  id: string;
  name: string;
  imageUrl?: string | null;
  price: number | string;
  compareAtPrice?: number | string | null;
  stock: number;
  isAvailable: boolean;
  isCombo?: boolean;
  comboItemsCount?: number;
  comboSummary?: string;
  onToggleAvailability: (id: string, next: boolean) => void;
}

export function MerchantItemRow({
  id,
  name,
  imageUrl,
  price,
  compareAtPrice,
  stock,
  isAvailable,
  isCombo = false,
  comboItemsCount,
  comboSummary,
  onToggleAvailability,
}: MerchantItemRowProps) {
  const [muted] = useThemeColor(['muted']);
  const isLowStock = stock <= 5;
  const numericPrice = typeof price === 'string' ? Number.parseFloat(price) : price;
  const numericCompareAt =
    compareAtPrice === null || compareAtPrice === undefined
      ? Number.NaN
      : typeof compareAtPrice === 'string'
        ? Number.parseFloat(compareAtPrice)
        : compareAtPrice;
  const showCompareAt =
    Number.isFinite(numericCompareAt) &&
    Number.isFinite(numericPrice) &&
    numericCompareAt > numericPrice;

  return (
    <View className="flex-row items-center justify-between gap-3 rounded-3xl border border-border bg-surface p-3.5 shadow-none">
      {imageUrl ? (
        <Image
          source={{ uri: imageUrl }}
          accessibilityLabel={name}
          className="h-14 w-14 rounded-2xl border border-border bg-background"
          resizeMode="cover"
        />
      ) : (
        <View className="h-14 w-14 items-center justify-center rounded-2xl border border-border bg-background">
          <HugeiconsIcon icon={PackageIcon} size={20} color={muted} />
        </View>
      )}
      <View className="flex-1 gap-1.5">
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
            {name}
          </Text>
          {isCombo ? (
            <View className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5">
              <Text className="text-[10px] font-bold text-accent">
                {typeof comboItemsCount === 'number' && comboItemsCount > 0
                  ? `Combo · ${comboItemsCount} items`
                  : 'Combo Pack'}
              </Text>
            </View>
          ) : null}
        </View>
        {comboSummary ? (
          <Text className="text-xs leading-4 text-muted" numberOfLines={2}>
            {comboSummary}
          </Text>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-2">
          <MoneyText amount={price} className="text-sm font-extrabold text-accent" />
          {showCompareAt ? (
            <MoneyText
              amount={numericCompareAt}
              className="text-xs font-medium text-muted line-through"
            />
          ) : null}
          <View
            className={
              isLowStock
                ? 'rounded-full bg-warning/15 px-2.5 py-0.5'
                : 'rounded-full bg-background px-2.5 py-0.5'
            }
          >
            <Text
              className={
                isLowStock
                  ? 'text-[11px] font-semibold text-warning'
                  : 'text-[11px] font-medium text-muted'
              }
            >
              Stock: {stock}
            </Text>
          </View>
        </View>
      </View>
      <Switch
        isSelected={isAvailable}
        onSelectedChange={(next) => onToggleAvailability(id, next)}
        accessibilityLabel={`Toggle availability for ${name}`}
      />
    </View>
  );
}
