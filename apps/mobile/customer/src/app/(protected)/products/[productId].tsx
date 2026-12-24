import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Image, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  CheckmarkCircle02Icon,
  CubeIcon,
  ShoppingBasket01Icon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { calculateDiscountPercent } from '@org/app-core';
import type { ComboItemEntry } from '@org/types';
import { Button, Input, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import {
  AppEmptyState,
  BrandHeader,
  CartFloatingBar,
  DetailScreenSkeleton,
  formatPaiseAsInr,
  parseDecimalStringToPaise,
  useToast,
} from '@org/ui-mobile';
import { resolveApiMediaUrl } from '../../../config/api';
import { mobileCustomerApi } from '../../../lib/auth';
import { normalizeCartOrderType } from '../../../store/canonical-cart';
import { useSession } from '../../../store/session';

interface ProductVariant {
  id: string;
  name: string;
  price: string;
  mrp?: string | null;
  unitLabel?: string | null;
  discountPercent?: number;
  isAvailable: boolean;
  attributes?: Record<string, string>;
}

interface ProductDetailResponse {
  id: string;
  storeId: string;
  name: string;
  description?: string | null;
  itemType: string;
  basePrice: string;
  compareAtPrice?: string | null;
  mrp?: string | null;
  discountPercent?: number;
  brandName?: string | null;
  unitLabel?: string | null;
  shelfLifeDays?: number | null;
  countryOfOrigin?: string | null;
  currency?: string;
  isAvailable: boolean;
  isCombo?: boolean;
  comboItems?: ComboItemEntry[];
  quantityOnHand?: number | null;
  categoryName?: string | null;
  isVegetarian?: boolean | null;
  isVegan?: boolean | null;
  spiceLevel?: string | null;
  calories?: number | null;
  preparationTimeMinutes?: number | null;
  ingredients?: string[];
  allergens?: string[];
  imageUrl?: string | null;
  images?: Array<{ id: string; url: string; altText?: string | null }>;
  variants?: ProductVariant[];
}

export default function ProductDetailsScreen() {
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const { showToast } = useToast();
  const [accent, success] = useThemeColor(['accent', 'success']);
  const {
    identity,
    cartsByStore,
    activeCartStoreId,
    loadStoreCart,
    setActiveCartStore,
    addItemToCart,
    updateLineQuantity,
    clearStoreCart,
  } = useSession();

  const [item, setItem] = useState<ProductDetailResponse | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [notes, setNotes] = useState('');
  const [notifying, setNotifying] = useState(false);
  const [alertSubscribed, setAlertSubscribed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadProduct = useCallback(async () => {
    if (!productId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    try {
      const loaded = await mobileCustomerApi.request<ProductDetailResponse>(
        `/catalog/items/${productId}`,
      );
      setItem(loaded);
      setSelectedImageIndex(0);
      const firstAvailable = loaded.variants?.find((v) => v.isAvailable) ?? loaded.variants?.[0];
      setSelectedVariantId(firstAvailable?.id ?? null);
      await loadStoreCart(loaded.storeId).catch(() => null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load product';
      setErrorMessage(message);
    } finally {
      setLoading(false);
    }
  }, [productId, loadStoreCart]);

  useEffect(() => {
    void loadProduct();
  }, [loadProduct]);

  const variants = useMemo(() => item?.variants ?? [], [item?.variants]);
  const activeVariant = useMemo(
    () => variants.find((v) => v.id === selectedVariantId) ?? null,
    [selectedVariantId, variants],
  );
  const comboItems = useMemo(
    () => (Array.isArray(item?.comboItems) ? item.comboItems : []),
    [item?.comboItems],
  );
  const totalComboUnits = useMemo(
    () => comboItems.reduce((sum, entry) => sum + (Number(entry.quantity) || 0), 0),
    [comboItems],
  );
  const galleryImages = useMemo(() => {
    const urls = (item?.images ?? [])
      .map((img) => resolveApiMediaUrl(img.url))
      .filter((u): u is string => Boolean(u));
    if (urls.length > 0) return urls;
    const single = resolveApiMediaUrl(item?.imageUrl ?? null);
    return single ? [single] : [];
  }, [item?.imageUrl, item?.images]);

  if (loading) {
    return (
      <ScrollView className="flex-1 bg-background">
        <DetailScreenSkeleton rows={3} />
      </ScrollView>
    );
  }

  if (!item || errorMessage) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unable to load product"
          description={errorMessage ?? 'This item is no longer available in the catalog.'}
          action={
            <View className="flex-row gap-3">
              <Button className="rounded-full" onPress={() => void loadProduct()}>
                <Button.Label>Retry</Button.Label>
              </Button>
              <Button variant="secondary" className="rounded-full" onPress={() => router.back()}>
                <Button.Label>Go Back</Button.Label>
              </Button>
            </View>
          }
        />
      </View>
    );
  }

  const heroImage = galleryImages[selectedImageIndex] ?? galleryImages[0] ?? null;
  const unitPricePaise = parseDecimalStringToPaise(activeVariant?.price ?? item.basePrice);
  const activeMrpRaw =
    activeVariant?.mrp ?? item.mrp ?? (!activeVariant ? item.compareAtPrice : null);
  const mrpPaise = activeMrpRaw ? parseDecimalStringToPaise(activeMrpRaw) : 0;
  const showMrp = mrpPaise > unitPricePaise;
  const savingsPaise = showMrp ? mrpPaise - unitPricePaise : 0;
  const discountPercent = showMrp
    ? calculateDiscountPercent(unitPricePaise, mrpPaise)
    : (activeVariant?.discountPercent ?? item.discountPercent ?? 0);
  const activeUnitLabel = activeVariant?.unitLabel ?? item.unitLabel ?? null;
  const isCombo = Boolean(item.isCombo) || comboItems.length > 0;

  const storeCart = cartsByStore[item.storeId];
  const existingLine = storeCart?.items.find(
    (c) => c.catalogItemId === item.id && (c.variantId ?? null) === (activeVariant?.id ?? null),
  );
  const qty = existingLine?.quantity ?? 0;

  const stockOrderable =
    item.quantityOnHand === null || item.quantityOnHand === undefined || item.quantityOnHand > 0;
  const variantOrderable = activeVariant ? activeVariant.isAvailable : true;
  const isOrderable = item.isAvailable && stockOrderable && variantOrderable;

  async function performAdd(product: ProductDetailResponse, variant: ProductVariant | null) {
    const trimmedNotes = notes.trim();
    try {
      await addItemToCart({
        storeId: product.storeId,
        catalogItemId: product.id,
        variantId: variant?.id ?? null,
        name: variant ? `${product.name} · ${variant.name}` : product.name,
        itemType: normalizeCartOrderType(product.itemType) ?? 'food',
        delta: 1,
        ...(trimmedNotes ? { notes: trimmedNotes } : {}),
      });
      showToast({ title: 'Added to cart', description: product.name, tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Failed to add item',
        description: err instanceof Error ? err.message : 'Unable to update cart',
        tone: 'danger',
      });
    }
  }

  const handleNotifyMe = async () => {
    if (!item || notifying) return;
    if (!identity) {
      showToast({
        title: 'Sign in required',
        description: 'Sign in to get notified when this item is back in stock.',
        tone: 'info',
      });
      return;
    }
    setNotifying(true);
    try {
      await mobileCustomerApi.request(`/catalog/items/${item.id}/notify-me`, {
        method: 'POST',
      });
      setAlertSubscribed(true);
      showToast({
        title: 'Restock alert enabled',
        description: `We will notify you when ${item.name} is back in stock.`,
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Unable to subscribe',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    } finally {
      setNotifying(false);
    }
  };

  const handleAddPress = () => {
    if (!isOrderable) {
      showToast({ title: 'Item currently out of stock', tone: 'warning' });
      return;
    }
    const otherStoreId =
      activeCartStoreId &&
      activeCartStoreId !== item.storeId &&
      (cartsByStore[activeCartStoreId]?.items.length ?? 0) > 0
        ? activeCartStoreId
        : null;

    if (otherStoreId && !storeCart) {
      const otherName = cartsByStore[otherStoreId]?.storeName ?? 'another store';
      Alert.alert(
        'Cart from another store',
        `You already have items from ${otherName}. Keep both carts, or clear the previous cart?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Keep Both & Add',
            onPress: () => {
              setActiveCartStore(item.storeId);
              void performAdd(item, activeVariant);
            },
          },
          {
            text: 'Clear Previous Cart',
            style: 'destructive',
            onPress: () => {
              void clearStoreCart(otherStoreId)
                .then(() => performAdd(item, activeVariant))
                .catch((err) =>
                  showToast({
                    title: 'Unable to clear previous cart',
                    description: err instanceof Error ? err.message : 'Please try again',
                    tone: 'danger',
                  }),
                );
            },
          },
        ],
      );
      return;
    }

    void performAdd(item, activeVariant);
  };

  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1" contentContainerClassName="gap-4 p-4 pb-24">
        <BrandHeader subtitle={isCombo ? 'COMBO PACK DETAILS' : 'PRODUCT DETAILS'} />

        <View className="overflow-hidden rounded-3xl border border-border bg-surface shadow-none">
          {heroImage ? (
            <Image source={{ uri: heroImage }} className="h-56 w-full" resizeMode="cover" />
          ) : (
            <View className="h-40 w-full items-center justify-center bg-accent/10">
              <HugeiconsIcon
                icon={isCombo ? ShoppingBasket01Icon : CubeIcon}
                size={42}
                color={accent}
              />
            </View>
          )}

          {galleryImages.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="gap-2 px-4 pt-3"
            >
              {galleryImages.map((uri, idx) => {
                const active = idx === selectedImageIndex;
                return (
                  <PressableFeedback
                    key={`${uri}-${idx}`}
                    onPress={() => setSelectedImageIndex(idx)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`View product photo ${idx + 1}`}
                    className={`overflow-hidden rounded-xl border-2 ${
                      active ? 'border-accent' : 'border-border'
                    }`}
                  >
                    <Image source={{ uri }} className="h-14 w-14 bg-background" resizeMode="cover" />
                  </PressableFeedback>
                );
              })}
            </ScrollView>
          ) : null}

          <View className="gap-3 p-4">
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <View className="flex-row flex-wrap items-center gap-1.5">
                {typeof item.isVegetarian === 'boolean' ? (
                  <View
                    className={`flex-row items-center gap-1 rounded-full border px-2.5 py-1 ${
                      item.isVegetarian
                        ? 'border-success/40 bg-success/10'
                        : 'border-danger/40 bg-danger/10'
                    }`}
                  >
                    <View
                      className={`h-2 w-2 rounded-full ${
                        item.isVegetarian ? 'bg-success' : 'bg-danger'
                      }`}
                    />
                    <Text
                      className={`text-[11px] font-bold ${
                        item.isVegetarian ? 'text-success' : 'text-danger'
                      }`}
                    >
                      {item.isVegetarian ? 'Veg' : 'Non-Veg'}
                    </Text>
                  </View>
                ) : null}
                <View className="rounded-full bg-background px-2.5 py-1">
                  <Text className="text-[11px] font-semibold text-muted uppercase">
                    {item.categoryName ?? item.itemType.replace('_', ' ')}
                  </Text>
                </View>
                {activeUnitLabel ? (
                  <View className="rounded-full bg-accent/10 px-2.5 py-1">
                    <Text className="text-[11px] font-bold text-accent">{activeUnitLabel}</Text>
                  </View>
                ) : null}
                {isCombo ? (
                  <View className="flex-row items-center gap-1 rounded-full bg-success/15 px-2.5 py-1">
                    <HugeiconsIcon icon={Tag01Icon} size={12} color={success} />
                    <Text className="text-[11px] font-extrabold text-success">
                      {savingsPaise > 0
                        ? `Combo Pack • Save ${formatPaiseAsInr(savingsPaise)}`
                        : 'Combo Pack'}
                    </Text>
                  </View>
                ) : discountPercent > 0 ? (
                  <View className="flex-row items-center gap-1 rounded-full bg-success/15 px-2.5 py-1">
                    <HugeiconsIcon icon={Tag01Icon} size={12} color={success} />
                    <Text className="text-[11px] font-extrabold text-success">
                      {discountPercent}% OFF · Save {formatPaiseAsInr(savingsPaise)}
                    </Text>
                  </View>
                ) : savingsPaise > 0 ? (
                  <View className="flex-row items-center gap-1 rounded-full bg-success/15 px-2.5 py-1">
                    <HugeiconsIcon icon={Tag01Icon} size={12} color={success} />
                    <Text className="text-[11px] font-extrabold text-success">
                      Save {formatPaiseAsInr(savingsPaise)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <View
                className={`rounded-full px-2.5 py-1 ${
                  isOrderable ? 'bg-success/15' : 'bg-danger/10'
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    isOrderable ? 'text-success' : 'text-danger'
                  }`}
                >
                  {isOrderable
                    ? typeof item.quantityOnHand === 'number' && item.quantityOnHand <= 5
                      ? `Only ${item.quantityOnHand} left`
                      : 'In stock'
                    : 'Out of stock'}
                </Text>
              </View>
            </View>

            <View className="gap-0.5">
              {item.brandName ? (
                <Text className="text-xs font-bold tracking-wide text-accent uppercase">
                  {item.brandName}
                </Text>
              ) : null}
              <Text className="text-xl font-extrabold text-foreground">{item.name}</Text>
            </View>

            {item.description ? (
              <Text className="text-sm leading-5 text-muted">{item.description}</Text>
            ) : null}

            <View className="flex-row items-center justify-between gap-3 pt-1">
              <View className="flex-row items-baseline gap-2">
                <Text className="text-2xl font-extrabold text-accent">
                  {formatPaiseAsInr(unitPricePaise)}
                </Text>
                {showMrp ? (
                  <Text className="text-sm font-medium text-muted line-through">
                    MRP {formatPaiseAsInr(mrpPaise)}
                  </Text>
                ) : null}
              </View>

              {!isOrderable ? (
                <Button
                  size="sm"
                  variant={alertSubscribed ? 'secondary' : 'primary'}
                  isDisabled={notifying || alertSubscribed}
                  className="rounded-full px-4"
                  onPress={() => void handleNotifyMe()}
                >
                  <Button.Label>
                    {alertSubscribed ? 'Alert Set ✓' : notifying ? 'Saving...' : 'Notify Me'}
                  </Button.Label>
                </Button>
              ) : qty > 0 ? (
                <View className="flex-row items-center gap-2 rounded-full border border-accent/25 bg-accent/10 p-1">
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel={`Decrease ${item.name} quantity`}
                    onPress={() => {
                      if (!existingLine) return;
                      void updateLineQuantity({
                        storeId: item.storeId,
                        lineItemId: existingLine.lineItemId,
                        quantity: Math.max(0, qty - 1),
                      }).catch((err) => {
                        showToast({
                          title: 'Update failed',
                          description:
                            err instanceof Error ? err.message : 'Unable to update quantity',
                          tone: 'danger',
                        });
                      });
                    }}
                    className="h-8 w-8 items-center justify-center rounded-full bg-surface"
                  >
                    <Text className="text-base font-bold text-accent">−</Text>
                  </PressableFeedback>
                  <Text className="min-w-7 text-center text-sm font-extrabold text-foreground">
                    {qty}
                  </Text>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel={`Increase ${item.name} quantity`}
                    onPress={handleAddPress}
                    className="h-8 w-8 items-center justify-center rounded-full bg-accent"
                  >
                    <Text className="text-base font-bold text-white">+</Text>
                  </PressableFeedback>
                </View>
              ) : (
                <Button className="rounded-full px-5" onPress={handleAddPress}>
                  <Button.Label>Add to Cart</Button.Label>
                </Button>
              )}
            </View>
          </View>
        </View>

        {item.brandName ||
        activeUnitLabel ||
        item.shelfLifeDays ||
        item.countryOfOrigin ||
        item.preparationTimeMinutes ||
        item.spiceLevel ||
        item.calories ||
        (item.ingredients?.length ?? 0) > 0 ||
        (item.allergens?.length ?? 0) > 0 ? (
          <View className="gap-2.5 rounded-3xl border border-border bg-surface p-4 shadow-none">
            <Text className="text-sm font-extrabold text-foreground">Product Information</Text>
            <View className="gap-1.5">
              {item.brandName ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Brand</Text>
                  <Text className="text-xs font-semibold text-foreground">{item.brandName}</Text>
                </View>
              ) : null}
              {activeUnitLabel ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Pack Size</Text>
                  <Text className="text-xs font-semibold text-foreground">{activeUnitLabel}</Text>
                </View>
              ) : null}
              {typeof item.preparationTimeMinutes === 'number' &&
              item.preparationTimeMinutes > 0 ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Preparation Time</Text>
                  <Text className="text-xs font-semibold text-foreground">
                    ~{item.preparationTimeMinutes} mins
                  </Text>
                </View>
              ) : null}
              {item.spiceLevel ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Spice Level</Text>
                  <Text className="text-xs font-semibold capitalize text-foreground">
                    {item.spiceLevel.replace('_', ' ')}
                  </Text>
                </View>
              ) : null}
              {typeof item.calories === 'number' && item.calories > 0 ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Calories</Text>
                  <Text className="text-xs font-semibold text-foreground">
                    {item.calories} kcal
                  </Text>
                </View>
              ) : null}
              {typeof item.shelfLifeDays === 'number' && item.shelfLifeDays > 0 ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Shelf Life</Text>
                  <Text className="text-xs font-semibold text-foreground">
                    {item.shelfLifeDays} {item.shelfLifeDays === 1 ? 'day' : 'days'}
                  </Text>
                </View>
              ) : null}
              {item.countryOfOrigin ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Country of Origin</Text>
                  <Text className="text-xs font-semibold text-foreground">
                    {item.countryOfOrigin}
                  </Text>
                </View>
              ) : null}
              {item.ingredients && item.ingredients.length > 0 ? (
                <View className="gap-0.5 pt-1">
                  <Text className="text-xs text-muted">Ingredients</Text>
                  <Text className="text-xs font-medium text-foreground">
                    {item.ingredients.join(', ')}
                  </Text>
                </View>
              ) : null}
              {item.allergens && item.allergens.length > 0 ? (
                <View className="gap-0.5 pt-1">
                  <Text className="text-xs text-danger">Allergens</Text>
                  <Text className="text-xs font-semibold text-danger">
                    {item.allergens.join(', ')}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}

        {isCombo && comboItems.length > 0 ? (
          <View className="gap-3 rounded-3xl border border-border bg-surface p-4 shadow-none">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-row items-center gap-2">
                <View className="h-8 w-8 items-center justify-center rounded-xl bg-accent/15">
                  <HugeiconsIcon icon={ShoppingBasket01Icon} size={18} color={accent} />
                </View>
                <Text className="text-sm font-extrabold text-foreground">
                  What&apos;s in this combo
                </Text>
              </View>
              <View className="rounded-full bg-surface-secondary px-2.5 py-1">
                <Text className="text-[11px] font-bold text-accent">
                  {comboItems.length} {comboItems.length === 1 ? 'item' : 'items'}
                  {totalComboUnits > comboItems.length ? ` • ${totalComboUnits} units` : ''}
                </Text>
              </View>
            </View>

            <View className="gap-2">
              {comboItems.map((entry, idx) => {
                const qtyLabel = entry.unitLabel?.trim()
                  ? `${entry.quantity} × ${entry.unitLabel.trim()}`
                  : `Qty ${entry.quantity}`;
                return (
                  <View
                    key={`${entry.catalogItemId ?? entry.name}-${idx}`}
                    className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-background px-3.5 py-2.5"
                  >
                    <View className="flex-1 flex-row items-center gap-2.5">
                      <HugeiconsIcon icon={CheckmarkCircle02Icon} size={16} color={success} />
                      <View className="flex-1">
                        <Text className="text-sm font-bold text-foreground">{entry.name}</Text>
                        {entry.unitLabel?.trim() ? (
                          <Text className="text-[11px] text-muted">
                            Pack size: {entry.unitLabel.trim()}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                    <View className="rounded-full bg-accent/10 px-2.5 py-1">
                      <Text className="text-xs font-extrabold text-accent">{qtyLabel}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {variants.length > 0 ? (
          <View className="gap-2.5 rounded-3xl border border-border bg-surface p-4 shadow-none">
            <Text className="text-sm font-bold text-foreground">Select Option</Text>
            <View className="gap-2">
              {variants.map((variant) => {
                const selected = variant.id === selectedVariantId;
                const variantAttrs = variant.attributes
                  ? Object.entries(variant.attributes)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(' · ')
                  : '';
                return (
                  <PressableFeedback
                    key={variant.id}
                    isDisabled={!variant.isAvailable}
                    onPress={() => setSelectedVariantId(variant.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: !variant.isAvailable }}
                    className={`flex-row items-center justify-between rounded-2xl border p-3.5 ${
                      selected ? 'border-accent bg-accent/10' : 'border-border bg-background'
                    } ${variant.isAvailable ? '' : 'opacity-50'}`}
                  >
                    <View className="flex-1 pr-3">
                      <Text className="text-sm font-bold text-foreground">{variant.name}</Text>
                      {variantAttrs ? (
                        <Text className="text-xs text-muted">{variantAttrs}</Text>
                      ) : null}
                      {!variant.isAvailable ? (
                        <Text className="text-[11px] font-semibold text-danger">Out of stock</Text>
                      ) : null}
                    </View>
                    <Text className="text-sm font-extrabold text-accent">
                      {formatPaiseAsInr(parseDecimalStringToPaise(variant.price))}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </View>
          </View>
        ) : null}

        <View className="gap-2 rounded-3xl border border-border bg-surface p-4 shadow-none">
          <Text className="text-sm font-bold text-foreground">Special Instructions</Text>
          <Input
            value={notes}
            onChangeText={setNotes}
            placeholder="Cooking note or special request (optional)"
            maxLength={300}
          />
          <Text className="text-xs text-muted">
            Optional note sent to the store when adding this item.
          </Text>
        </View>

        {(storeCart?.items.length ?? 0) > 0 ? (
          <View className="gap-2 rounded-3xl border border-border bg-surface p-4 shadow-none">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-bold text-foreground">
                Cart Subtotal ({storeCart?.itemCount ?? 0} items)
              </Text>
              <Text className="text-base font-extrabold text-accent">
                {formatPaiseAsInr(storeCart?.subtotalPaise ?? 0)}
              </Text>
            </View>
            <Text className="text-xs text-muted">
              Delivery fees, taxes, and eligible coupon discounts are calculated on the server at
              Cart & Checkout.
            </Text>
            <Button className="mt-1 rounded-full" onPress={() => router.push('/cart')}>
              <Button.Label>Go to Cart</Button.Label>
            </Button>
          </View>
        ) : null}
      </ScrollView>

      {(storeCart?.itemCount ?? 0) > 0 ? (
        <View className="absolute right-4 bottom-3 left-4">
          <CartFloatingBar
            itemCount={storeCart?.itemCount ?? 0}
            totalLabel={formatPaiseAsInr(storeCart?.subtotalPaise ?? 0)}
            onPress={() => router.push('/cart')}
          />
        </View>
      ) : null}
    </View>
  );
}
