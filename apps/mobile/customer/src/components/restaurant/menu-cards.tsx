import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Restaurant01Icon, StarIcon } from '@hugeicons/core-free-icons';
import { PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { DishCard, formatPaiseAsInr, parseDecimalStringToPaise } from '@org/ui-mobile';
import { resolveApiMediaUrl } from '../../config/api';

export interface RestaurantMenuVariant {
  id: string;
  name: string;
  price: string;
  mrp?: string | null;
  unitLabel?: string | null;
  isAvailable: boolean;
  attributes: Record<string, string>;
}

export interface RestaurantModifierGroup {
  id: string;
  options: Array<{ id: string }>;
}

export interface RestaurantMenuItem {
  id: string;
  name: string;
  description: string | null;
  basePrice: string;
  compareAtPrice: string | null;
  isAvailable: boolean;
  isFeatured?: boolean;
  isVegetarian?: boolean | null;
  variants: RestaurantMenuVariant[];
  modifierGroups?: RestaurantModifierGroup[];
  ratingAverage?: number;
  ratingCount?: number;
  images: Array<{ id: string; url: string; altText?: string | null }>;
}

export function VegNonVegIndicator({
  isVegetarian,
  size = 'md',
}: {
  isVegetarian?: boolean | null;
  size?: 'sm' | 'md';
}) {
  if (isVegetarian === undefined || isVegetarian === null) return null;

  const boxSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const dotSize = size === 'sm' ? 'h-1.5 w-1.5' : 'h-2 w-2';

  return (
    <View
      accessibilityLabel={isVegetarian ? 'Vegetarian' : 'Non-vegetarian'}
      className={`${boxSize} shrink-0 items-center justify-center rounded-[3px] border ${
        isVegetarian ? 'border-success' : 'border-danger'
      } bg-surface`}
    >
      <View
        className={`${dotSize} rounded-full ${isVegetarian ? 'bg-success' : 'bg-danger'}`}
      />
    </View>
  );
}

export function BestsellerBadge() {
  const [warning] = useThemeColor(['warning']);

  return (
    <View className="flex-row items-center gap-0.5 rounded bg-warning-soft px-1.5 py-0.5">
      <HugeiconsIcon icon={StarIcon} size={10} color={warning} />
      <Text className="text-[10px] font-bold text-warning">Bestseller</Text>
    </View>
  );
}

export function RatingBadge({
  ratingAverage,
  ratingCount,
  compact = false,
}: {
  ratingAverage?: number;
  ratingCount?: number;
  compact?: boolean;
}) {
  const [success] = useThemeColor(['success']);

  if (!ratingCount || ratingCount <= 0 || typeof ratingAverage !== 'number') {
    return null;
  }

  return (
    <View className="flex-row items-center gap-1">
      <View className="flex-row items-center gap-0.5 rounded bg-success-soft px-1.5 py-0.5">
        <HugeiconsIcon icon={StarIcon} size={compact ? 10 : 11} color={success} />
        <Text className="text-[11px] font-bold text-success">{ratingAverage.toFixed(1)}</Text>
      </View>
      {!compact ? (
        <Text className="text-[11px] font-medium text-muted">({ratingCount})</Text>
      ) : null}
    </View>
  );
}

interface MenuAddButtonProps {
  item: RestaurantMenuItem;
  totalQuantity: number;
  isStoreOpen: boolean;
  compact?: boolean;
  onAdd: () => void;
  onDecrease: () => void;
  onOpenOptions: () => void;
}

export function MenuAddButton({
  item,
  totalQuantity,
  isStoreOpen,
  compact = false,
  onAdd,
  onDecrease,
  onOpenOptions,
}: MenuAddButtonProps) {
  const isCustomizable = item.variants.length > 0 || (item.modifierGroups?.length ?? 0) > 0;
  const widthClass = compact ? 'w-[78px]' : 'w-[104px]';
  const heightClass = compact ? 'h-8' : 'h-9';

  if (!item.isAvailable) {
    return (
      <View
        className={`${widthClass} ${heightClass} items-center justify-center rounded-xl border border-border bg-surface-secondary`}
      >
        <Text className="text-[10px] font-semibold text-muted">Out of stock</Text>
      </View>
    );
  }

  if (totalQuantity > 0) {
    return (
      <View className="items-center">
        <View
          className={`${widthClass} ${heightClass} flex-row items-center justify-between rounded-xl border-[1.5px] border-success bg-surface px-1.5 ${
            isStoreOpen ? '' : 'opacity-50'
          }`}
        >
          <PressableFeedback
            isDisabled={!isStoreOpen}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Decrease ${item.name} quantity`}
            onPress={onDecrease}
            className="h-7 w-6 items-center justify-center"
          >
            <Text className="text-base font-extrabold text-success">−</Text>
          </PressableFeedback>
          <Text className="text-center text-xs font-extrabold text-success">{totalQuantity}</Text>
          <PressableFeedback
            isDisabled={!isStoreOpen}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Increase ${item.name} quantity`}
            onPress={isCustomizable ? onOpenOptions : onAdd}
            className="h-7 w-6 items-center justify-center"
          >
            <Text className="text-base font-extrabold text-success">+</Text>
          </PressableFeedback>
        </View>
        {isCustomizable ? (
          <Text className="mt-0.5 text-[9px] font-medium text-muted">Customisable</Text>
        ) : null}
      </View>
    );
  }

  return (
    <View className="items-center">
      <PressableFeedback
        isDisabled={!isStoreOpen}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={`Add ${item.name} to cart`}
        onPress={isCustomizable ? onOpenOptions : onAdd}
        className={`${widthClass} ${heightClass} items-center justify-center rounded-xl border-[1.5px] border-success bg-surface ${
          isStoreOpen ? '' : 'opacity-50'
        }`}
      >
        <Text className="text-xs font-extrabold tracking-wide text-success">ADD</Text>
      </PressableFeedback>
      {isCustomizable ? (
        <Text className="mt-0.5 text-[9px] font-medium text-muted">Customisable</Text>
      ) : null}
    </View>
  );
}

interface MenuCardCallbacks {
  item: RestaurantMenuItem;
  totalQuantity: number;
  isStoreOpen: boolean;
  onPress: () => void;
  onAdd: () => void;
  onDecrease: () => void;
  onOpenOptions: () => void;
}

/**
 * 2-column Recommended dish card reusing the shared DishCard.
 */
export function RecommendedGridCard({
  item,
  totalQuantity,
  isStoreOpen,
  onPress,
  onAdd,
  onOpenOptions,
  onViewCart,
}: MenuCardCallbacks & { onViewCart?: () => void }) {
  const firstImage = resolveApiMediaUrl(item.images[0]?.url);
  const displayPricePaise = parseDecimalStringToPaise(
    item.variants.length ? (item.variants[0]?.price ?? item.basePrice) : item.basePrice,
  );
  const compareAtPaise =
    !item.variants.length && item.compareAtPrice
      ? parseDecimalStringToPaise(item.compareAtPrice)
      : null;
  const isCustomizable = item.variants.length > 0 || (item.modifierGroups?.length ?? 0) > 0;

  return (
    <DishCard
      name={item.name}
      pricePaise={displayPricePaise}
      compareAtPricePaise={compareAtPaise}
      imageUrl={firstImage}
      isVegetarian={item.isVegetarian}
      isFeatured={item.isFeatured}
      ratingAverage={item.ratingAverage}
      ratingCount={item.ratingCount}
      isOpen={isStoreOpen}
      isAvailable={item.isAvailable}
      quantityInCart={totalQuantity}
      fullWidth
      onOpen={onPress}
      onAdd={isCustomizable ? onOpenOptions : onAdd}
      onViewCart={onViewCart}
    />
  );
}

/**
 * Horizontal category product row:
 * details on the left (veg, bestseller, title, price, rating, expandable description),
 * image + anchored bottom ADD button on the right.
 */
export function CategoryMenuItemRow({
  item,
  totalQuantity,
  isStoreOpen,
  isLast,
  onPress,
  onAdd,
  onDecrease,
  onOpenOptions,
}: MenuCardCallbacks & { isLast: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [muted] = useThemeColor(['muted']);
  const firstImage = resolveApiMediaUrl(item.images[0]?.url);
  const displayPricePaise = parseDecimalStringToPaise(
    item.variants.length ? (item.variants[0]?.price ?? item.basePrice) : item.basePrice,
  );
  const compareAtPaise = item.compareAtPrice ? parseDecimalStringToPaise(item.compareAtPrice) : 0;
  const showCompareAt = !item.variants.length && compareAtPaise > displayPricePaise;
  const trimmedDescription = item.description?.trim() ?? '';
  const hasLongDescription = trimmedDescription.length > 70;

  return (
    <View
      className={`flex-row items-start justify-between py-4 ${
        isLast ? '' : 'border-b border-border'
      }`}
    >
      <View className="min-w-0 flex-1 pr-3.5">
        <PressableFeedback
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`View ${item.name}`}
          className="active:opacity-85"
        >
          <View className="flex-row flex-wrap items-center gap-1.5">
            <VegNonVegIndicator isVegetarian={item.isVegetarian} />
            {item.isFeatured ? <BestsellerBadge /> : null}
          </View>

          <Text
            className="mt-1.5 text-[16px] leading-5.25 font-bold text-foreground"
            numberOfLines={2}
          >
            {item.name}
          </Text>

          <View className="mt-1 flex-row items-center gap-2">
            <Text className="text-[15px] font-bold text-foreground">
              {item.variants.length
                ? `From ${formatPaiseAsInr(displayPricePaise)}`
                : formatPaiseAsInr(displayPricePaise)}
            </Text>
            {showCompareAt ? (
              <Text className="text-xs text-muted line-through">
                {formatPaiseAsInr(compareAtPaise)}
              </Text>
            ) : null}
          </View>

          {(item.ratingCount ?? 0) > 0 && typeof item.ratingAverage === 'number' ? (
            <View className="mt-1.5">
              <RatingBadge ratingAverage={item.ratingAverage} ratingCount={item.ratingCount} />
            </View>
          ) : null}
        </PressableFeedback>

        {trimmedDescription ? (
          <View className="mt-1.5">
            <Text
              className="text-[13px] leading-4.5 text-muted"
              numberOfLines={expanded ? undefined : 2}
            >
              {trimmedDescription}
            </Text>
            {hasLongDescription ? (
              <PressableFeedback
                onPress={() => setExpanded((prev) => !prev)}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={expanded ? 'Show less description' : 'Show more description'}
                className="mt-0.5 self-start"
              >
                <Text className="text-[12px] font-bold text-success">
                  {expanded ? 'less' : '...more'}
                </Text>
              </PressableFeedback>
            ) : null}
          </View>
        ) : null}
      </View>

      <View className="w-32 shrink-0 items-center">
        <PressableFeedback
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`Open ${item.name}`}
          className="h-28 w-32 overflow-hidden rounded-2xl bg-surface-secondary"
        >
          {firstImage ? (
            <Image
              source={{ uri: firstImage }}
              className="h-full w-full"
              resizeMode="cover"
            />
          ) : (
            <View className="h-full w-full items-center justify-center bg-surface-secondary">
              <HugeiconsIcon icon={Restaurant01Icon} size={28} color={muted} />
            </View>
          )}
        </PressableFeedback>

        <View className="-mt-4">
          <MenuAddButton
            item={item}
            totalQuantity={totalQuantity}
            isStoreOpen={isStoreOpen}
            onAdd={onAdd}
            onDecrease={onDecrease}
            onOpenOptions={onOpenOptions}
          />
        </View>
      </View>
    </View>
  );
}
