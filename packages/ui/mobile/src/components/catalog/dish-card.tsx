import { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  Award01Icon,
  PackageIcon,
  Restaurant01Icon,
  ShoppingCartAdd02Icon,
  ShoppingCartCheck02Icon,
  StarIcon,
  Store01Icon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { paiseToRupees } from '@org/app-core';
import { DEFAULT_CURRENCY } from '@org/constants';
import { Button, PressableFeedback, Spinner } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';

export interface DishCardProps {
  /** Dish display title. */
  name: string;
  /** Final dish price in minor currency units (paise/cents). */
  pricePaise: number;
  /** ISO 4217 currency code used to display prices (defaults to platform default currency). */
  currency?: string;
  /** Optional original/MRP price in minor units for strikethrough + deal tag styling. */
  compareAtPricePaise?: number | null;
  /** Resolved dish image URL. */
  imageUrl?: string | null;
  /** Optional restaurant/channel logo URL. */
  storeLogoUrl?: string | null;
  /** Optional restaurant or channel name shown on discovery screens. */
  storeName?: string | null;
  /** Veg/non-veg indicator shown below the photo beside the highlight tag. */
  isVegetarian?: boolean | null;
  /** Highlights the dish as a Bestseller. */
  isFeatured?: boolean;
  /** Highlights the dish as a Combo pack (takes priority over Bestseller). */
  isCombo?: boolean;
  /** Optional average rating (shown only when `ratingCount > 0`). */
  ratingAverage?: number;
  /** Optional rating count shown beside the star rating. */
  ratingCount?: number;
  /** Optional preparation or estimated delivery time in minutes. */
  estimatedDeliveryMinutes?: number | null;
  /** Optional distance in kilometers shown inline with store/time. */
  distanceKm?: number | null;
  /** Whether the store is currently open for orders. */
  isOpen?: boolean;
  /** Whether the dish is currently in stock / available. */
  isAvailable?: boolean;
  /** Current quantity of this dish in the cart (shows added checkmark state). */
  quantityInCart?: number;
  /** Shows a HeroUI Native spinner in the cart button while adding to cart. */
  isAdding?: boolean;
  /** Horizontal carousel card width preset (ignored when `fullWidth` is true). */
  size?: 'default' | 'compact';
  /** Expand to fill a grid column using a responsive square/4:3 image. */
  fullWidth?: boolean;
  /** Handler when tapping the dish image or title to open dish details. */
  onOpen: () => void;
  /** Optional handler when tapping the restaurant row. */
  onStorePress?: () => void;
  /** Handler when tapping the shop icon button to add to cart. */
  onAdd: () => void;
  /** Optional handler when tapping the in-cart checkmark icon button. */
  onViewCart?: () => void;
}

/**
 * Clean, frameless food-delivery dish card inspired by modern menu grids:
 * 1. Unobstructed rounded food photo (dims only when closed / out of stock)
 * 2. Meta row: inline Veg/Non-veg mark + Bestseller/Combo tag | emerald rating chip
 * 3. Bold dish title
 * 4. Optional single-line store logo/name + distance • time (for discovery feeds)
 * 5. Bottom row: clean currency price (or strikethrough + % OFF + accented deal tag)
 *    paired with an icon-only shop button (no text, no +/- stepper)
 */
export function DishCard({
  name,
  pricePaise,
  currency = DEFAULT_CURRENCY,
  compareAtPricePaise,
  imageUrl,
  storeLogoUrl,
  storeName,
  isVegetarian,
  isFeatured = false,
  isCombo = false,
  ratingAverage = 0,
  ratingCount = 0,
  estimatedDeliveryMinutes,
  distanceKm,
  isOpen = true,
  isAvailable = true,
  quantityInCart = 0,
  isAdding = false,
  size = 'default',
  fullWidth = false,
  onOpen,
  onStorePress,
  onAdd,
}: DishCardProps) {
  const [accent, accentForeground, muted, success, successForeground, warning] = useThemeColor([
    'accent',
    'accent-foreground',
    'muted',
    'success',
    'success-foreground',
    'warning',
  ]);
  const [cardWidth, setCardWidth] = useState(0);

  const activeCurrency = currency || DEFAULT_CURRENCY;
  const formatPrice = (minorUnits: number) => {
    const major = paiseToRupees(minorUnits);
    const isWhole = Number.isInteger(major);
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: activeCurrency,
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(major);
  };

  const isDisabled = !isOpen || !isAvailable;
  const isInCart = quantityInCart > 0;
  const statusLabel = !isAvailable ? 'Out of stock' : !isOpen ? 'Closed' : null;

  const hasDiscount =
    typeof compareAtPricePaise === 'number' && compareAtPricePaise > pricePaise;
  const discountPercent = hasDiscount
    ? Math.round(((compareAtPricePaise - pricePaise) / compareAtPricePaise) * 100)
    : 0;
  const savingsPaise = hasDiscount ? compareAtPricePaise - pricePaise : 0;
  const discountTag =
    discountPercent > 0
      ? `${discountPercent}% OFF`
      : savingsPaise > 0
        ? `Save ${formatPrice(savingsPaise)}`
        : null;

  const showRating = ratingCount > 0 && ratingAverage > 0;
  const showEta = typeof estimatedDeliveryMinutes === 'number' && estimatedDeliveryMinutes > 0;
  const showDistance =
    typeof distanceKm === 'number' && Number.isFinite(distanceKm) && distanceKm >= 0;
  const showHighlightBadge = !isDisabled && (isCombo || isFeatured);
  const showDiscountBadge = !isDisabled && Boolean(discountTag);
  const hasBothTopBadges = showHighlightBadge && showDiscountBadge;
  const effectiveWidth = cardWidth > 0 ? cardWidth : size === 'compact' ? 176 : 184;
  const showHighlightText = !(hasBothTopBadges && effectiveWidth < 190) && effectiveWidth >= 145;
  const showDiscountText = effectiveWidth >= 145;

  const contextParts: string[] = [];
  if (storeName) contextParts.push(storeName);
  if (showDistance) contextParts.push(`${distanceKm.toFixed(1)} km`);
  if (showEta) contextParts.push(`${estimatedDeliveryMinutes} min`);
  const showContextRow = contextParts.length > 0;

  const containerWidth = fullWidth ? 'flex-1' : size === 'compact' ? 'w-44' : 'w-[184px]';
  const imageSize = fullWidth
    ? 'aspect-[4/3] w-full'
    : size === 'compact'
      ? 'h-[124px] w-full'
      : 'h-[136px] w-full';
  const priceLabel = formatPrice(pricePaise);

  const badgeScale = useSharedValue(1);
  const prevQuantityRef = useRef(quantityInCart);
  useEffect(() => {
    if (quantityInCart > prevQuantityRef.current) {
      badgeScale.value = withSequence(
        withSpring(1.3, { damping: 10, stiffness: 320 }),
        withSpring(1, { damping: 12, stiffness: 260 }),
      );
    }
    prevQuantityRef.current = quantityInCart;
  }, [badgeScale, quantityInCart]);

  const badgeAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: badgeScale.value }],
  }));

  const loaderProgress = useSharedValue(isAdding ? 1 : 0);
  useEffect(() => {
    loaderProgress.value = withTiming(isAdding ? 1 : 0, { duration: 150 });
  }, [isAdding, loaderProgress]);

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    opacity: 1 - loaderProgress.value,
    transform: [{ scale: 1 - loaderProgress.value * 0.25 }],
  }));

  const spinnerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: loaderProgress.value,
    transform: [{ scale: 0.75 + loaderProgress.value * 0.25 }],
  }));
  const formattedRating = Number.isInteger(ratingAverage)
    ? String(ratingAverage)
    : ratingAverage.toFixed(1);

  const accessibilitySummary = [
    name,
    priceLabel,
    discountTag,
    isVegetarian === true ? 'Vegetarian' : isVegetarian === false ? 'Non-vegetarian' : null,
    showRating ? `Rated ${formattedRating}` : null,
    showDistance ? `${distanceKm.toFixed(1)} km` : null,
    showEta ? `${estimatedDeliveryMinutes} min` : null,
    statusLabel,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <View
      className={`${containerWidth} relative justify-between gap-2`}
      onLayout={(event) => {
        const nextWidth = Math.round(event.nativeEvent.layout.width);
        if (nextWidth > 0 && nextWidth !== cardWidth) {
          setCardWidth(nextWidth);
        }
      }}
    >
      <View className="gap-2">
        {/* 1. Rounded food photo with floating cart button (bottom-right) */}
        <View className="relative overflow-hidden rounded-2xl bg-surface-secondary">
          <PressableFeedback
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={`View ${accessibilitySummary}`}
          >
            {imageUrl ? (
              <Image
                source={{ uri: imageUrl }}
                className={`${imageSize} ${isDisabled ? 'opacity-45' : ''}`}
                resizeMode="cover"
                accessible={false}
              />
            ) : (
              <View className={`${imageSize} items-center justify-center bg-surface-secondary`}>
                <HugeiconsIcon icon={Restaurant01Icon} size={26} color={muted} />
              </View>
            )}

            {statusLabel ? (
              <View className="absolute inset-0 items-center justify-center">
                <View className="rounded-full bg-foreground/80 px-2.5 py-1">
                  <Text className="text-[11px] font-semibold text-background">{statusLabel}</Text>
                </View>
              </View>
            ) : null}
          </PressableFeedback>

          {/* Top-left: Bestseller / Combo floating badge */}
          {showHighlightBadge ? (
            <View
              accessibilityLabel={isCombo ? 'Combo' : 'Bestseller'}
              className={`absolute top-2 left-2 flex-row items-center rounded-full border border-border/40 bg-surface/95 ${
                showHighlightText ? 'gap-1 px-2 py-0.5' : 'p-1.5'
              }`}
            >
              <HugeiconsIcon
                icon={isCombo ? PackageIcon : Award01Icon}
                size={11}
                color={isCombo ? accent : warning}
                strokeWidth={2.2}
              />
              {showHighlightText ? (
                <Text
                  className={`text-[10px] font-semibold ${isCombo ? 'text-accent' : 'text-foreground'
                    }`}
                >
                  {isCombo ? 'Combo' : 'Bestseller'}
                </Text>
              ) : null}
            </View>
          ) : null}

          {/* Top-right: Discount floating badge */}
          {showDiscountBadge && discountTag ? (
            <View
              accessibilityLabel={discountTag}
              className={`absolute top-2 right-2 flex-row items-center rounded-full bg-success ${
                showDiscountText ? 'gap-1 px-2 py-0.5' : 'p-1.5'
              }`}
            >
              <HugeiconsIcon
                icon={Tag01Icon}
                size={11}
                color={successForeground}
                strokeWidth={2.5}
              />
              {showDiscountText ? (
                <Text className="text-[10px] font-bold tracking-wide text-success-foreground">
                  {discountTag}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Details block */}
        <View className="gap-1 pl-1">
          {/* 2. Veg/Non-veg inline with bold dish title  |  optional rating chip */}
          <View className="flex-row items-center justify-between gap-1.5">
            <PressableFeedback
              onPress={onOpen}
              accessibilityRole="button"
              accessibilityLabel={accessibilitySummary}
              className="min-w-0 flex-1 flex-row items-center gap-1.5"
            >
              {typeof isVegetarian === 'boolean' ? (
                <View
                  accessibilityLabel={isVegetarian ? 'Vegetarian' : 'Non-vegetarian'}
                  className={`h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${isVegetarian ? 'border-success' : 'border-danger'
                    }`}
                >
                  <View
                    className={`h-1.5 w-1.5 rounded-full ${isVegetarian ? 'bg-success' : 'bg-danger'
                      }`}
                  />
                </View>
              ) : null}
              <Text
                className="flex-1 text-[15px] leading-tight font-bold text-foreground"
                numberOfLines={1}
              >
                {name}
              </Text>
            </PressableFeedback>

            {showRating ? (
              <View className="shrink-0 flex-row items-center gap-0.5 rounded-md bg-success/15 px-1.5 py-0.5">
                <HugeiconsIcon icon={StarIcon} size={10} color={success} />
                <Text className="text-[11px] font-bold text-success">
                  {formattedRating}
                  {ratingCount > 0 ? ` (${ratingCount})` : ''}
                </Text>
              </View>
            ) : null}
          </View>

          {/* 4. Optional single-line store logo/name • distance • time */}
          {showContextRow ? (
            <PressableFeedback
              onPress={onStorePress ?? onOpen}
              accessibilityRole="button"
              accessibilityLabel={`Open ${storeName ?? name}`}
              hitSlop={4}
              className="flex-row items-center gap-1"
            >
              {storeLogoUrl ? (
                <Image
                  source={{ uri: storeLogoUrl }}
                  className="h-3.5 w-3.5 shrink-0 rounded-full bg-surface-secondary"
                  resizeMode="cover"
                  accessible={false}
                />
              ) : storeName ? (
                <HugeiconsIcon icon={Store01Icon} size={11} color={muted} />
              ) : null}
              <Text className="flex-1 text-[11px] font-medium text-muted" numberOfLines={1}>
                {contextParts.join(' · ')}
              </Text>
            </PressableFeedback>
          ) : null}
        </View>
      </View>

      {/* 5. Bottom price tag badge */}
      <View className="flex-row items-center gap-1.5 pt-0.5 pr-10 pl-1">
        {hasDiscount && compareAtPricePaise ? (
          <>
            <View className="flex-row items-center gap-1 rounded-md bg-accent px-2 py-0.5">
              <HugeiconsIcon
                icon={Tag01Icon}
                size={10}
                color={accentForeground}
                strokeWidth={2.5}
              />
              <Text
                className="text-[13px] leading-tight font-extrabold text-accent-foreground"
                numberOfLines={1}
              >
                {priceLabel}
              </Text>
            </View>
            <Text
              className="text-[11px] leading-tight font-medium text-muted line-through"
              numberOfLines={1}
            >
              {formatPrice(compareAtPricePaise)}
            </Text>
          </>
        ) : (
          <View className="flex-row items-center gap-1 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5">
            <HugeiconsIcon icon={Tag01Icon} size={10} color={accent} strokeWidth={2.4} />
            <Text
              className="text-[13px] leading-tight font-extrabold text-accent"
              numberOfLines={1}
            >
              {priceLabel}
            </Text>
          </View>
        )}
      </View>

      {/* Floating cart icon on the overall card (bottom-right) */}
      {!isDisabled ? (
        <View className="absolute right-1 bottom-0">
          <Button
            size="sm"
            variant="secondary"
            feedbackVariant="none"
            isIconOnly
            hitSlop={8}
            className="h-8 w-8 rounded-lg border border-success/10 bg-success/15"
            accessibilityState={{ busy: isAdding, disabled: isAdding }}
            accessibilityLabel={
              isAdding
                ? `Adding ${name} to cart`
                : isInCart
                  ? `Add another ${name} to cart (${quantityInCart} in cart)`
                  : `Add ${name} to cart for ${priceLabel}`
            }
            onPress={() => {
              if (!isAdding) {
                onAdd();
              }
            }}
          >
            <View className="relative h-5 w-5 items-center justify-center">
              <Animated.View
                pointerEvents="none"
                style={iconAnimatedStyle}
                className="absolute inset-0 items-center justify-center"
              >
                <HugeiconsIcon
                  icon={isInCart ? ShoppingCartCheck02Icon : ShoppingCartAdd02Icon}
                  size={17}
                  color={success}
                  strokeWidth={2}
                />
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={spinnerAnimatedStyle}
                className="absolute inset-0 items-center justify-center"
              >
                <Spinner size="sm" color={success} />
              </Animated.View>
            </View>
          </Button>
          {isInCart ? (
            <Animated.View
              pointerEvents="none"
              style={badgeAnimatedStyle}
              className="absolute -top-1.5 -right-1.5 h-4 min-w-4 items-center justify-center rounded-full border border-surface bg-success px-1"
            >
              <Text className="text-[9px] leading-none font-bold text-success-foreground">
                {quantityInCart}
              </Text>
            </Animated.View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
