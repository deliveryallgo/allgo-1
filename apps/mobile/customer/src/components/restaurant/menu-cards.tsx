import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Restaurant01Icon, StarIcon } from '@hugeicons/core-free-icons';
import { PressableFeedback } from 'heroui-native';
import { formatPaiseAsInr, parseDecimalStringToPaise } from '@org/ui-mobile';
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

const MENU_GREEN = '#1BA672';
const MENU_GREEN_SOFT = '#ECFDF5';
const MENU_RED = '#E43B4F';
const BESTSELLER_ORANGE = '#E46D47';
const BESTSELLER_BG = '#FFF3EC';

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
  const color = isVegetarian ? MENU_GREEN : MENU_RED;

  return (
    <View
      accessibilityLabel={isVegetarian ? 'Vegetarian' : 'Non-vegetarian'}
      style={{ borderColor: color }}
      className={`${boxSize} items-center justify-center rounded border-[1.25px] bg-white`}
    >
      <View style={{ backgroundColor: color }} className={`${dotSize} rounded-full`} />
    </View>
  );
}

export function BestsellerBadge() {
  return (
    <View
      style={{ backgroundColor: BESTSELLER_BG }}
      className="flex-row items-center gap-0.5 rounded px-1.5 py-0.5"
    >
      <HugeiconsIcon icon={StarIcon} size={10} color={BESTSELLER_ORANGE} />
      <Text style={{ color: BESTSELLER_ORANGE }} className="text-[10px] font-bold">
        Bestseller
      </Text>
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
  if (!ratingCount || ratingCount <= 0 || typeof ratingAverage !== 'number') {
    return null;
  }

  return (
    <View className="flex-row items-center gap-1">
      <View
        style={{ backgroundColor: MENU_GREEN_SOFT }}
        className="flex-row items-center gap-0.5 rounded px-1.5 py-0.5"
      >
        <HugeiconsIcon icon={StarIcon} size={compact ? 10 : 11} color={MENU_GREEN} />
        <Text style={{ color: MENU_GREEN }} className="text-[11px] font-bold">
          {ratingAverage.toFixed(1)}
        </Text>
      </View>
      {!compact ? (
        <Text className="text-[11px] font-medium text-[#686B78]">({ratingCount})</Text>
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
        className={`${widthClass} ${heightClass} items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]`}
      >
        <Text className="text-[10px] font-semibold text-[#9CA3AF]">Out of stock</Text>
      </View>
    );
  }

  if (totalQuantity > 0) {
    return (
      <View className="items-center">
        <View
          style={{ borderColor: MENU_GREEN }}
          className={`${widthClass} ${heightClass} flex-row items-center justify-between rounded-xl border-[1.5px] bg-white px-1.5 shadow-sm ${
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
            <Text style={{ color: MENU_GREEN }} className="text-base font-extrabold">
              −
            </Text>
          </PressableFeedback>
          <Text
            style={{ color: MENU_GREEN }}
            className="text-center text-xs font-extrabold"
          >
            {totalQuantity}
          </Text>
          <PressableFeedback
            isDisabled={!isStoreOpen}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Increase ${item.name} quantity`}
            onPress={isCustomizable ? onOpenOptions : onAdd}
            className="h-7 w-6 items-center justify-center"
          >
            <Text style={{ color: MENU_GREEN }} className="text-base font-extrabold">
              +
            </Text>
          </PressableFeedback>
        </View>
        {isCustomizable ? (
          <Text className="mt-0.5 text-[9px] font-medium text-[#7E808C]">Customisable</Text>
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
        style={{ borderColor: MENU_GREEN }}
        className={`${widthClass} ${heightClass} items-center justify-center rounded-xl border-[1.5px] bg-white shadow-sm active:bg-[#ECFDF5] ${
          isStoreOpen ? '' : 'opacity-50'
        }`}
      >
        <Text style={{ color: MENU_GREEN }} className="text-xs font-extrabold tracking-wide">
          ADD
        </Text>
      </PressableFeedback>
      {isCustomizable ? (
        <Text className="mt-0.5 text-[9px] font-medium text-[#7E808C]">Customisable</Text>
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
 * 2-column Recommended product card alignment:
 * equal-aspect image on top, veg/bestseller + rating row, title, and price bottom-left / ADD bottom-right.
 */
export function RecommendedGridCard({
  item,
  totalQuantity,
  isStoreOpen,
  onPress,
  onAdd,
  onDecrease,
  onOpenOptions,
}: MenuCardCallbacks) {
  const firstImage = resolveApiMediaUrl(item.images[0]?.url);
  const displayPricePaise = parseDecimalStringToPaise(
    item.variants.length ? (item.variants[0]?.price ?? item.basePrice) : item.basePrice,
  );
  const compareAtPaise = item.compareAtPrice ? parseDecimalStringToPaise(item.compareAtPrice) : 0;
  const showCompareAt = !item.variants.length && compareAtPaise > displayPricePaise;

  return (
    <View className="flex-1 justify-between rounded-2xl border border-[#ECEEF2] bg-white p-2.5">
      <PressableFeedback
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`View ${item.name}`}
        className="active:opacity-90"
      >
        <View className="aspect-[4/3] w-full overflow-hidden rounded-xl bg-[#F3F4F6]">
          {firstImage ? (
            <Image
              source={{ uri: firstImage }}
              className="h-full w-full"
              resizeMode="cover"
            />
          ) : (
            <View className="h-full w-full items-center justify-center bg-[#F3F4F6]">
              <HugeiconsIcon icon={Restaurant01Icon} size={26} color="#9CA3AF" />
            </View>
          )}
        </View>

        <View className="mt-2 min-h-[20px] flex-row items-center justify-between gap-1">
          <View className="min-w-0 flex-1 flex-row items-center gap-1">
            <VegNonVegIndicator isVegetarian={item.isVegetarian} size="sm" />
            {item.isFeatured ? <BestsellerBadge /> : null}
          </View>
          <RatingBadge
            ratingAverage={item.ratingAverage}
            ratingCount={item.ratingCount}
            compact
          />
        </View>

        <Text
          className="mt-1.5 text-[14px] leading-[18px] font-bold text-[#1C1E21]"
          numberOfLines={2}
        >
          {item.name}
        </Text>
      </PressableFeedback>

      <View className="mt-3 flex-row items-end justify-between gap-1.5">
        <View className="min-w-0 flex-1 pb-1">
          {showCompareAt ? (
            <Text className="text-[10px] text-[#9CA3AF] line-through">
              {formatPaiseAsInr(compareAtPaise)}
            </Text>
          ) : null}
          <Text className="text-[14px] font-extrabold text-[#1C1E21]" numberOfLines={1}>
            {formatPaiseAsInr(displayPricePaise)}
          </Text>
        </View>

        <MenuAddButton
          item={item}
          totalQuantity={totalQuantity}
          isStoreOpen={isStoreOpen}
          compact
          onAdd={onAdd}
          onDecrease={onDecrease}
          onOpenOptions={onOpenOptions}
        />
      </View>
    </View>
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
        isLast ? '' : 'border-b border-[#ECEEF2]'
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
            className="mt-1.5 text-[16px] leading-[21px] font-bold text-[#1C1E21]"
            numberOfLines={2}
          >
            {item.name}
          </Text>

          <View className="mt-1 flex-row items-center gap-2">
            <Text className="text-[15px] font-bold text-[#1C1E21]">
              {item.variants.length
                ? `From ${formatPaiseAsInr(displayPricePaise)}`
                : formatPaiseAsInr(displayPricePaise)}
            </Text>
            {showCompareAt ? (
              <Text className="text-xs text-[#9CA3AF] line-through">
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
              className="text-[13px] leading-[18px] text-[#686B78]"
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
                <Text className="text-[12px] font-bold text-[#1BA672]">
                  {expanded ? 'less' : '...more'}
                </Text>
              </PressableFeedback>
            ) : null}
          </View>
        ) : null}
      </View>

      <View className="w-[128px] shrink-0 items-center">
        <PressableFeedback
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`Open ${item.name}`}
          className="h-[112px] w-[128px] overflow-hidden rounded-2xl bg-[#F3F4F6]"
        >
          {firstImage ? (
            <Image
              source={{ uri: firstImage }}
              className="h-full w-full"
              resizeMode="cover"
            />
          ) : (
            <View className="h-full w-full items-center justify-center bg-[#F3F4F6]">
              <HugeiconsIcon icon={Restaurant01Icon} size={28} color="#9CA3AF" />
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
