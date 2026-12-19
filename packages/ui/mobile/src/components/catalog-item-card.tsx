import { PressableFeedback } from 'heroui-native';
import { Image, Text, View } from 'react-native';
import type { CatalogItemCardProps } from '@org/app-core';
import { formatCurrency } from '@org/utils';
import { Button } from 'heroui-native/button';

export interface ExtendedCatalogItemCardProps extends CatalogItemCardProps {
  compareAtPrice?: number | null;
  unitLabel?: string | null;
  dietaryLabel?: string | null;
  isVegetarian?: boolean | null;
  hasVariants?: boolean;
  pricePrefix?: string;
  isCombo?: boolean;
  comboItemsCount?: number;
  comboSummary?: string;
  onPress?: () => void;
}

/**
 * Catalog item card with AllGo rounded-3xl styling, optional thumbnail,
 * dietary indicator, combo badge & summary, compare-at strikethrough pricing,
 * stock state, and pill-shaped Add / quantity stepper controls.
 */
export function CatalogItemCard({
  item,
  quantityInCart = 0,
  onAdd,
  onUpdateQuantity,
  compareAtPrice,
  unitLabel,
  dietaryLabel,
  isVegetarian,
  hasVariants = false,
  pricePrefix,
  isCombo = false,
  comboItemsCount,
  comboSummary,
  onPress,
}: ExtendedCatalogItemCardProps) {
  const showCompareAt =
    typeof compareAtPrice === 'number' &&
    Number.isFinite(compareAtPrice) &&
    compareAtPrice > item.basePrice;
  const savingsAmount = showCompareAt ? compareAtPrice - item.basePrice : 0;

  const content = (
    <View className="flex-1 flex-row items-center gap-3">
      {item.imageUrl ? (
        <Image
          source={{ uri: item.imageUrl }}
          className="h-16 w-16 rounded-2xl bg-background"
          resizeMode="cover"
        />
      ) : null}

      <View className="flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          {isVegetarian !== undefined && isVegetarian !== null ? (
            <View
              className={`h-4 w-4 items-center justify-center rounded border ${
                isVegetarian ? 'border-success' : 'border-danger'
              }`}
              accessibilityLabel={isVegetarian ? 'Vegetarian' : 'Non-vegetarian'}
            >
              <View
                className={`h-2 w-2 rounded-full ${isVegetarian ? 'bg-success' : 'bg-danger'}`}
              />
            </View>
          ) : null}
          <Text className="flex-1 text-base font-bold text-foreground" numberOfLines={2}>
            {item.name}
          </Text>
        </View>

        {isCombo || unitLabel || dietaryLabel ? (
          <View className="flex-row flex-wrap items-center gap-1.5">
            {isCombo ? (
              <View className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5">
                <Text className="text-[10px] font-bold text-accent">
                  {typeof comboItemsCount === 'number' && comboItemsCount > 0
                    ? `Combo · ${comboItemsCount} items`
                    : 'Combo Pack'}
                </Text>
              </View>
            ) : null}
            {unitLabel ? (
              <Text className="text-xs font-medium text-muted" numberOfLines={1}>
                {unitLabel}
              </Text>
            ) : null}
            {dietaryLabel ? (
              <View className="rounded-full bg-background px-2 py-0.5">
                <Text className="text-[10px] font-semibold text-muted">{dietaryLabel}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {comboSummary ? (
          <Text className="text-xs leading-4 font-medium text-muted" numberOfLines={2}>
            {comboSummary}
          </Text>
        ) : null}

        {item.description ? (
          <Text className="text-xs leading-4 text-muted" numberOfLines={2}>
            {item.description}
          </Text>
        ) : null}

        <View className="mt-1 flex-row flex-wrap items-center gap-2">
          <Text className="text-base font-extrabold text-accent">
            {pricePrefix ? `${pricePrefix} ` : ''}
            {formatCurrency(item.basePrice)}
          </Text>
          {showCompareAt ? (
            <Text className="text-xs font-medium text-muted line-through">
              {formatCurrency(compareAtPrice)}
            </Text>
          ) : null}
          {isCombo && savingsAmount > 0 ? (
            <View className="rounded-full bg-success/15 px-2 py-0.5">
              <Text className="text-[10px] font-bold text-success">
                Save {formatCurrency(savingsAmount)}
              </Text>
            </View>
          ) : null}
          {!item.isAvailable ? (
            <View className="rounded-full bg-danger/10 px-2.5 py-0.5">
              <Text className="text-[11px] font-semibold text-danger">Out of stock</Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );

  return (
    <View className="rounded-3xl border border-border bg-surface p-3.5 shadow-none">
      <View className="flex-row items-center justify-between gap-3">
        {onPress ? (
          <PressableFeedback
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={`View ${item.name}`}
            className="flex-1 active:opacity-85"
          >
            {content}
          </PressableFeedback>
        ) : (
          content
        )}

        <View className="items-end justify-center">
          {!item.isAvailable ? (
            <View className="rounded-full border border-danger/20 bg-danger/10 px-3 py-1.5">
              <Text className="text-xs font-semibold text-danger">Out of stock</Text>
            </View>
          ) : quantityInCart > 0 && onUpdateQuantity ? (
            <View className="flex-row items-center gap-1 rounded-full border border-accent/25 bg-accent/10 p-1">
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel={`Decrease ${item.name} quantity`}
                onPress={() => onUpdateQuantity(item.id, Math.max(0, quantityInCart - 1))}
                className="h-7 w-7 items-center justify-center rounded-full bg-surface"
              >
                <Text className="text-base font-bold text-accent">−</Text>
              </PressableFeedback>
              <Text className="min-w-7 text-center text-sm font-extrabold text-foreground">
                {quantityInCart}
              </Text>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel={`Increase ${item.name} quantity`}
                onPress={() => onUpdateQuantity(item.id, quantityInCart + 1)}
                className="h-7 w-7 items-center justify-center rounded-full bg-accent"
              >
                <Text className="text-base font-bold text-white">+</Text>
              </PressableFeedback>
            </View>
          ) : (
            <Button size="sm" className="rounded-full px-4" onPress={() => onAdd(item.id)}>
              <Button.Label>{hasVariants ? 'Options' : 'Add'}</Button.Label>
            </Button>
          )}
        </View>
      </View>
    </View>
  );
}
