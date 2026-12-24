import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Button, Card, Input, Switch } from 'heroui-native';
import {
  AppEmptyState,
  BrandHeader,
  FileUpload,
  MoneyText,
  QuantityStepper,
  isValidMediaInput,
  useToast,
  type ComboItemInput,
  type MobileFileAsset,
  AppLoader,
} from '@org/ui-mobile';
import {
  mobileMerchantApi,
  resolveMerchantMediaUrl,
  uploadMerchantMedia,
} from '../../../lib/auth';

interface ProductVariant {
  id: string;
  name: string;
  priceDelta?: string | number | null;
  price?: string | number | null;
}

interface ProductImage {
  id?: string;
  url: string;
  altText?: string | null;
  sortOrder?: number;
}

interface StoreCategoryOption {
  id: string;
  name: string;
}

interface ProductDetail {
  id: string;
  storeId?: string;
  categoryId?: string | null;
  categoryName?: string | null;
  name: string;
  description?: string | null;
  itemType?: string;
  basePrice?: string | number | null;
  pricePaise?: number | null;
  compareAtPrice?: string | number | null;
  mrp?: string | number | null;
  brandName?: string | null;
  unitLabel?: string | null;
  shelfLifeDays?: number | null;
  countryOfOrigin?: string | null;
  sku?: string | null;
  quantityOnHand?: number | null;
  isAvailable?: boolean;
  rawIsAvailable?: boolean;
  snoozedUntil?: string | null;
  isVegetarian?: boolean | null;
  isVegan?: boolean | null;
  spiceLevel?: string | null;
  calories?: number | null;
  preparationTimeMinutes?: number | null;
  ingredients?: string[];
  allergens?: string[];
  isCombo?: boolean;
  comboItems?: ComboItemInput[];
  images?: ProductImage[];
  variants?: ProductVariant[];
}

interface StoreCatalogOption {
  id: string;
  name: string;
  basePrice?: string | number | null;
  pricePaise?: number | null;
  isCombo?: boolean;
}

const QUICK_UNIT_PRESETS = ['500 g', '1 kg', '500 ml', '1 L', '1 pack'] as const;
const SPICE_LEVEL_OPTIONS = ['mild', 'medium', 'spicy', 'extra_hot'] as const;

function parseOptionalNonnegative(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return 'invalid';
  return parsed;
}

function parsePriceValue(
  value?: string | number | null,
  pricePaise?: number | null,
): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  if (typeof pricePaise === 'number' && Number.isFinite(pricePaise)) {
    return pricePaise / 100;
  }
  return null;
}

function formatCompactAmount(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

function parseTagList(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function normalizeComboItems(entries?: ComboItemInput[] | null): ComboItemInput[] {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry) => ({
    ...(entry.catalogItemId ? { catalogItemId: entry.catalogItemId } : {}),
    name: entry.name,
    quantity: Math.max(1, Math.min(100, Math.floor(entry.quantity || 1))),
    ...(entry.unitLabel?.trim() ? { unitLabel: entry.unitLabel.trim() } : {}),
  }));
}

export default function MerchantProductDetailScreen() {
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const router = useRouter();
  const { showToast } = useToast();

  const [item, setItem] = useState<ProductDetail | null>(null);
  const [storeCatalogItems, setStoreCatalogItems] = useState<StoreCatalogOption[]>([]);
  const [storeCategories, setStoreCategories] = useState<StoreCategoryOption[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [compareAtPrice, setCompareAtPrice] = useState('');
  const [mrp, setMrp] = useState('');
  const [stockQuantity, setStockQuantity] = useState('');
  const [brandName, setBrandName] = useState('');
  const [unitLabel, setUnitLabel] = useState('');
  const [sku, setSku] = useState('');
  const [shelfLifeDays, setShelfLifeDays] = useState('');
  const [countryOfOrigin, setCountryOfOrigin] = useState('');
  const [isVegetarian, setIsVegetarian] = useState(false);
  const [isVegan, setIsVegan] = useState(false);
  const [prepMinutes, setPrepMinutes] = useState('');
  const [spiceLevel, setSpiceLevel] = useState<string | null>(null);
  const [calories, setCalories] = useState('');
  const [ingredientsText, setIngredientsText] = useState('');
  const [allergensText, setAllergensText] = useState('');
  const [isAvailable, setIsAvailable] = useState(true);
  const [isCombo, setIsCombo] = useState(false);
  const [comboItems, setComboItems] = useState<ComboItemInput[]>([]);
  const [storeItemSearch, setStoreItemSearch] = useState('');
  const [showAllStoreItems, setShowAllStoreItems] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [customItemQty, setCustomItemQty] = useState('1');
  const [customItemUnit, setCustomItemUnit] = useState('');

  const [variantName, setVariantName] = useState('');
  const [variantPriceDelta, setVariantPriceDelta] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const [addingVariant, setAddingVariant] = useState(false);

  const handleSnooze = async (duration: '2h' | 'today' | 'permanent' | 'resume') => {
    if (!productId) return;
    setSnoozing(true);
    try {
      const updated = await mobileMerchantApi.request<ProductDetail>(
        `/catalog/items/${productId}/snooze`,
        {
          method: 'PATCH',
          body: JSON.stringify({ duration }),
        },
      );
      setIsAvailable(updated.isAvailable ?? duration !== 'permanent');
      setItem((prev) => (prev ? { ...prev, ...updated } : updated));
      showToast({
        title:
          duration === 'resume'
            ? 'Item resumed and available'
            : duration === '2h'
              ? 'Item snoozed for 2 hours'
              : duration === 'today'
                ? 'Item snoozed until tomorrow'
                : 'Item marked out of stock',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Snooze update failed',
        description: err instanceof Error ? err.message : 'Unable to snooze item',
        tone: 'danger',
      });
    } finally {
      setSnoozing(false);
    }
  };
  const [imageUrl, setImageUrl] = useState('');
  const [imageAltText, setImageAltText] = useState('');
  const [showUrlImageInput, setShowUrlImageInput] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [busyImageId, setBusyImageId] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  const loadProduct = useCallback(async () => {
    if (!productId) return;
    setError(null);
    try {
      const data = await mobileMerchantApi.request<ProductDetail>(`/catalog/items/${productId}`);
      setItem(data);
      setCategoryId(data.categoryId ?? null);
      setName(data.name ?? '');
      setDescription(data.description ?? '');
      const resolvedPrice =
        data.basePrice !== undefined && data.basePrice !== null
          ? String(data.basePrice)
          : ((data.pricePaise ?? 0) / 100).toFixed(2);
      setPrice(resolvedPrice);
      setCompareAtPrice(
        data.compareAtPrice !== undefined && data.compareAtPrice !== null
          ? String(data.compareAtPrice)
          : '',
      );
      setMrp(data.mrp !== undefined && data.mrp !== null ? String(data.mrp) : '');
      setStockQuantity(
        typeof data.quantityOnHand === 'number' ? String(data.quantityOnHand) : '',
      );
      setBrandName(data.brandName ?? '');
      setUnitLabel(data.unitLabel ?? '');
      setSku(data.sku ?? '');
      setShelfLifeDays(
        typeof data.shelfLifeDays === 'number' ? String(data.shelfLifeDays) : '',
      );
      setCountryOfOrigin(data.countryOfOrigin ?? '');
      setIsVegetarian(Boolean(data.isVegetarian));
      setIsVegan(Boolean(data.isVegan));
      setPrepMinutes(
        typeof data.preparationTimeMinutes === 'number'
          ? String(data.preparationTimeMinutes)
          : '',
      );
      setSpiceLevel(data.spiceLevel ?? null);
      setCalories(typeof data.calories === 'number' ? String(data.calories) : '');
      setIngredientsText(Array.isArray(data.ingredients) ? data.ingredients.join(', ') : '');
      setAllergensText(Array.isArray(data.allergens) ? data.allergens.join(', ') : '');
      setIsAvailable(data.rawIsAvailable ?? data.isAvailable ?? true);
      setIsCombo(Boolean(data.isCombo));
      setComboItems(normalizeComboItems(data.comboItems));

      if (data.storeId) {
        try {
          const [catalog, categories] = await Promise.all([
            mobileMerchantApi.request<StoreCatalogOption[]>(
              `/catalog/stores/${data.storeId}/inventory`,
            ).catch(() =>
              mobileMerchantApi.request<StoreCatalogOption[]>(
                `/catalog/stores/${data.storeId}/items`,
              ),
            ),
            mobileMerchantApi
              .request<StoreCategoryOption[]>(`/catalog/stores/${data.storeId}/categories`)
              .catch(() => []),
          ]);
          setStoreCatalogItems(catalog.filter((entry) => entry.id !== productId && !entry.isCombo));
          setStoreCategories(categories);
        } catch {
          // Non-blocking: custom combo item editing remains available if catalog list fails
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load product');
    }
  }, [productId]);

  useEffect(() => {
    setLoading(true);
    void loadProduct().finally(() => setLoading(false));
  }, [loadProduct]);

  const totalComboUnits = useMemo(
    () => comboItems.reduce((sum, entry) => sum + entry.quantity, 0),
    [comboItems],
  );

  const storeItemPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of storeCatalogItems) {
      const resolved = parsePriceValue(entry.basePrice, entry.pricePaise);
      if (resolved !== null) {
        map.set(entry.id, resolved);
      }
    }
    return map;
  }, [storeCatalogItems]);

  const selectedCatalogItemsSum = useMemo(() => {
    let total = 0;
    for (const entry of comboItems) {
      if (!entry.catalogItemId) continue;
      const unitPrice = storeItemPriceMap.get(entry.catalogItemId);
      if (unitPrice !== undefined) {
        total += unitPrice * entry.quantity;
      }
    }
    return Math.round(total * 100) / 100;
  }, [comboItems, storeItemPriceMap]);

  const parsedPriceValue = parseOptionalNonnegative(price);
  const parsedCompareAtValue = parseOptionalNonnegative(compareAtPrice);

  const savingsInfo = useMemo(() => {
    if (
      typeof parsedPriceValue !== 'number' ||
      typeof parsedCompareAtValue !== 'number' ||
      parsedPriceValue <= 0 ||
      parsedCompareAtValue <= parsedPriceValue
    ) {
      return null;
    }
    const saved = parsedCompareAtValue - parsedPriceValue;
    const pct = Math.round((saved / parsedCompareAtValue) * 100);
    return {
      savedLabel: formatCompactAmount(saved),
      percent: pct,
    };
  }, [parsedCompareAtValue, parsedPriceValue]);

  const filteredStoreCatalogItems = useMemo(() => {
    const q = storeItemSearch.trim().toLowerCase();
    return storeCatalogItems.filter((entry) => !q || entry.name.toLowerCase().includes(q));
  }, [storeCatalogItems, storeItemSearch]);

  const visibleStoreCatalogItems = useMemo(
    () => (showAllStoreItems ? filteredStoreCatalogItems : filteredStoreCatalogItems.slice(0, 6)),
    [filteredStoreCatalogItems, showAllStoreItems],
  );

  const handleSetStoreItemQty = (storeItem: StoreCatalogOption, nextQty: number) => {
    const clampedQty = Math.max(0, Math.min(100, Math.floor(nextQty)));
    setComboItems((prev) => {
      const idx = prev.findIndex((entry) => entry.catalogItemId === storeItem.id);
      if (clampedQty <= 0) {
        return idx === -1 ? prev : prev.filter((_, i) => i !== idx);
      }
      if (idx === -1) {
        return [
          ...prev,
          {
            catalogItemId: storeItem.id,
            name: storeItem.name,
            quantity: clampedQty,
          },
        ];
      }
      return prev.map((entry, i) => (i === idx ? { ...entry, quantity: clampedQty } : entry));
    });
  };

  const handleAddCustomComboItem = () => {
    const trimmedName = customItemName.trim();
    const parsedQty = Math.max(1, Math.min(100, Number.parseInt(customItemQty, 10) || 1));
    const trimmedUnit = customItemUnit.trim();
    if (!trimmedName) return;

    setComboItems((prev) => {
      const existingIdx = prev.findIndex(
        (entry) =>
          !entry.catalogItemId &&
          entry.name.toLowerCase() === trimmedName.toLowerCase() &&
          (entry.unitLabel ?? '').toLowerCase() === trimmedUnit.toLowerCase(),
      );
      if (existingIdx !== -1) {
        return prev.map((entry, i) =>
          i === existingIdx
            ? { ...entry, quantity: Math.min(100, entry.quantity + parsedQty) }
            : entry,
        );
      }
      return [
        ...prev,
        {
          name: trimmedName,
          quantity: parsedQty,
          ...(trimmedUnit ? { unitLabel: trimmedUnit } : {}),
        },
      ];
    });

    setCustomItemName('');
    setCustomItemQty('1');
    setCustomItemUnit('');
  };

  const handleSave = async () => {
    if (!productId || !name.trim()) return;
    if (parsedPriceValue === 'invalid' || parsedPriceValue === null) {
      showToast({
        title: 'Invalid price',
        description: 'Enter a valid nonnegative price.',
        tone: 'danger',
      });
      return;
    }
    if (parsedCompareAtValue === 'invalid') {
      showToast({
        title: 'Invalid compare-at price',
        description: 'Enter a valid nonnegative MRP / compare-at price or leave it blank.',
        tone: 'danger',
      });
      return;
    }
    if (isCombo && totalComboUnits < 2) {
      showToast({
        title: 'Combo needs more items',
        description: 'Include at least 2 total item units before saving a Grocery Combo.',
        tone: 'danger',
      });
      return;
    }

    const parsedMrpValue = parseOptionalNonnegative(mrp);
    if (parsedMrpValue === 'invalid') {
      showToast({
        title: 'Invalid MRP',
        description: 'Enter a valid nonnegative MRP or leave it blank.',
        tone: 'danger',
      });
      return;
    }

    const parsedStockTrimmed = stockQuantity.trim();
    const parsedStock =
      parsedStockTrimmed === '' ? undefined : Number.parseInt(parsedStockTrimmed, 10);
    if (
      parsedStock !== undefined &&
      (!Number.isFinite(parsedStock) || parsedStock < 0)
    ) {
      showToast({
        title: 'Invalid stock quantity',
        description: 'Enter a nonnegative whole number for stock.',
        tone: 'danger',
      });
      return;
    }

    const isFood = item?.itemType === 'food' || item?.itemType === 'home_food';
    const parsedPrepTrimmed = prepMinutes.trim();
    const parsedPrep =
      parsedPrepTrimmed === '' ? undefined : Number.parseInt(parsedPrepTrimmed, 10);
    const parsedCaloriesTrimmed = calories.trim();
    const parsedCalories =
      parsedCaloriesTrimmed === '' ? null : Number.parseInt(parsedCaloriesTrimmed, 10);
    const parsedShelfLifeTrimmed = shelfLifeDays.trim();
    const parsedShelfLife =
      parsedShelfLifeTrimmed === '' ? null : Number.parseInt(parsedShelfLifeTrimmed, 10);

    setSaving(true);
    try {
      const normalizedItems = normalizeComboItems(comboItems);
      await mobileMerchantApi.request<ProductDetail>(`/catalog/items/${productId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          categoryId,
          name: name.trim(),
          description: description.trim() || null,
          basePrice: parsedPriceValue,
          compareAtPrice: parsedCompareAtValue,
          mrp: parsedMrpValue,
          brandName: brandName.trim() || null,
          unitLabel: unitLabel.trim() || null,
          sku: sku.trim() || null,
          ...(parsedStock !== undefined ? { stockQuantity: parsedStock } : {}),
          ...(parsedShelfLife !== null && Number.isFinite(parsedShelfLife) && parsedShelfLife >= 1
            ? { shelfLifeDays: parsedShelfLife }
            : { shelfLifeDays: null }),
          countryOfOrigin: countryOfOrigin.trim() || null,
          isAvailable,
          isCombo,
          comboItems: isCombo ? normalizedItems : [],
          ...(isFood
            ? {
                isVegetarian,
                isVegan,
                ...(parsedPrep !== undefined && Number.isFinite(parsedPrep) && parsedPrep >= 1
                  ? { preparationTimeMinutes: parsedPrep }
                  : {}),
                spiceLevel,
                calories:
                  parsedCalories !== null && Number.isFinite(parsedCalories) && parsedCalories >= 0
                    ? parsedCalories
                    : null,
                ingredients: parseTagList(ingredientsText),
                allergens: parseTagList(allergensText),
              }
            : {}),
        }),
      });
      await loadProduct();
      showToast({
        title: isCombo ? 'Grocery combo updated' : 'Product updated',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to save product',
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!productId) return;
    Alert.alert(
      'Delete Product',
      `Are you sure you want to delete "${item?.name ?? 'this item'}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await mobileMerchantApi.request(`/catalog/items/${productId}`, {
                  method: 'DELETE',
                });
                showToast({ title: 'Product deleted', tone: 'info' });
                router.back();
              } catch (err) {
                showToast({
                  title: 'Delete failed',
                  description: err instanceof Error ? err.message : 'Unable to delete product',
                  tone: 'danger',
                });
              }
            })();
          },
        },
      ],
    );
  };

  const handleAddVariant = async () => {
    if (!productId || !variantName.trim()) return;
    setAddingVariant(true);
    try {
      const delta = Number.parseFloat(variantPriceDelta) || 0;
      const created = await mobileMerchantApi.request<ProductVariant>(
        `/catalog/items/${productId}/variants`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: variantName.trim(),
            priceDelta: delta,
          }),
        },
      );
      setItem((prev) => (prev ? { ...prev, variants: [...(prev.variants ?? []), created] } : prev));
      setVariantName('');
      setVariantPriceDelta('');
      showToast({ title: 'Variant added', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Failed to add variant',
        description: err instanceof Error ? err.message : 'Unable to add variant',
        tone: 'danger',
      });
    } finally {
      setAddingVariant(false);
    }
  };

  const attachCatalogImageUrl = async (urlToAttach: string, altTextValue?: string) => {
    if (!productId) return;
    await mobileMerchantApi.request<ProductImage>(`/catalog/items/${productId}/images`, {
      method: 'POST',
      body: JSON.stringify({
        url: urlToAttach,
        altText: altTextValue?.trim() || item?.name || undefined,
      }),
    });
    await loadProduct();
  };

  const handleUploadProductPhoto = async (asset: MobileFileAsset) => {
    if (!productId) return;
    setImageError(null);
    setUploadingImage(true);
    try {
      const uploaded = await uploadMerchantMedia('/uploads/catalog-image', asset);
      await attachCatalogImageUrl(uploaded.url, imageAltText || item?.name);
      setImageAltText('');
      showToast({ title: 'Product photo uploaded & linked', tone: 'success' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to upload product photo';
      setImageError(message);
      showToast({ title: 'Photo upload failed', description: message, tone: 'danger' });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleAddImageByUrl = async () => {
    if (!productId) return;
    const trimmedUrl = imageUrl.trim();
    if (!isValidMediaInput(trimmedUrl)) {
      setImageError('Please enter a valid http(s):// image URL or /api/media/... path.');
      return;
    }
    setImageError(null);
    setUploadingImage(true);
    try {
      await attachCatalogImageUrl(trimmedUrl, imageAltText);
      setImageUrl('');
      setImageAltText('');
      setShowUrlImageInput(false);
      showToast({ title: 'Product image added', tone: 'success' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to add image';
      setImageError(message);
      showToast({
        title: 'Image upload failed',
        description: message,
        tone: 'danger',
      });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleMakePrimaryImage = async (imgId: string) => {
    if (!productId) return;
    setBusyImageId(imgId);
    try {
      await mobileMerchantApi.request(
        `/catalog/items/${productId}/images/${imgId}/primary`,
        { method: 'PATCH' },
      );
      await loadProduct();
      showToast({ title: 'Primary product photo updated', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Could not update primary image',
        description: err instanceof Error ? err.message : 'Unable to update image order',
        tone: 'danger',
      });
    } finally {
      setBusyImageId(null);
    }
  };

  const handleRemoveImage = async (imgId: string) => {
    if (!productId) return;
    setBusyImageId(imgId);
    try {
      await mobileMerchantApi.request(`/catalog/items/${productId}/images/${imgId}`, {
        method: 'DELETE',
      });
      await loadProduct();
      showToast({ title: 'Product image removed', tone: 'info' });
    } catch (err) {
      showToast({
        title: 'Could not remove image',
        description: err instanceof Error ? err.message : 'Unable to remove image',
        tone: 'danger',
      });
    } finally {
      setBusyImageId(null);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (error || !item) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Could not load product"
          description={error ?? 'Product not found.'}
          action={
            <Button
              size="sm"
              className="rounded-full"
              onPress={() => {
                setLoading(true);
                void loadProduct().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  const variants = item.variants ?? [];
  const showComboToggle = item.itemType === 'grocery' || isCombo;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-10">
      <BrandHeader
        roleLabel="Merchant Partner"
        subtitle={isCombo ? 'GROCERY COMBO DETAILS' : 'PRODUCT DETAILS'}
      />

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-base font-bold text-foreground">
              {isCombo ? 'Edit Grocery Combo' : 'Edit Product'}
            </Text>
            {isCombo ? (
              <View className="rounded-full border border-accent/25 bg-accent/10 px-3 py-1">
                <Text className="text-[11px] font-bold text-accent">
                  Combo · {comboItems.length} items
                </Text>
              </View>
            ) : null}
          </View>

          <Input
            value={name}
            onChangeText={setName}
            placeholder={isCombo ? 'Combo pack name' : 'Product name'}
          />
          <Input value={description} onChangeText={setDescription} placeholder="Description" />

          <View className="gap-1">
            <Text className="text-xs font-medium text-muted">
              {isCombo ? 'Combo Price (INR)' : 'Price (INR)'}
            </Text>
            <Input
              value={price}
              onChangeText={setPrice}
              keyboardType="numeric"
              placeholder={isCombo ? 'Combo Price (INR)' : 'Price (INR)'}
            />
          </View>

          <View className="gap-1.5">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-xs font-medium text-muted">
                Compare-At / MRP Price (INR, optional)
              </Text>
              {isCombo && selectedCatalogItemsSum > 0 ? (
                <Pressable
                  onPress={() => setCompareAtPrice(formatCompactAmount(selectedCatalogItemsSum))}
                  accessibilityRole="button"
                  accessibilityLabel="Use sum of selected catalog items"
                  className="rounded-full bg-accent/10 px-2.5 py-1"
                >
                  <Text className="text-[11px] font-semibold text-accent">
                    Use items sum (₹{formatCompactAmount(selectedCatalogItemsSum)})
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Input
              value={compareAtPrice}
              onChangeText={setCompareAtPrice}
              keyboardType="numeric"
              placeholder="Original MRP / combined value (INR)"
            />
            {savingsInfo ? (
              <View className="self-start rounded-full border border-success/30 bg-success/10 px-3 py-1">
                <Text className="text-xs font-bold text-success">
                  Save ₹{savingsInfo.savedLabel} · {savingsInfo.percent}% off
                </Text>
              </View>
            ) : null}
          </View>

          <View className="flex-row gap-2">
            <View className="flex-1 gap-1">
              <Text className="text-xs font-medium text-muted">MRP (INR, optional)</Text>
              <Input
                value={mrp}
                onChangeText={setMrp}
                keyboardType="numeric"
                placeholder="MRP"
              />
            </View>
            <View className="flex-1 gap-1">
              <Text className="text-xs font-medium text-muted">Stock Quantity</Text>
              <Input
                value={stockQuantity}
                onChangeText={setStockQuantity}
                keyboardType="numeric"
                placeholder="e.g. 50"
              />
            </View>
          </View>

          <View className="flex-row gap-2">
            <View className="flex-1 gap-1">
              <Text className="text-xs font-medium text-muted">Brand Name</Text>
              <Input
                value={brandName}
                onChangeText={setBrandName}
                placeholder="Brand (optional)"
              />
            </View>
            <View className="flex-1 gap-1">
              <Text className="text-xs font-medium text-muted">SKU Code</Text>
              <Input
                value={sku}
                onChangeText={setSku}
                placeholder="SKU (optional)"
                autoCapitalize="characters"
              />
            </View>
          </View>

          <View className="gap-1.5">
            <Text className="text-xs font-medium text-muted">Pack Size / Unit Label</Text>
            <Input
              value={unitLabel}
              onChangeText={setUnitLabel}
              placeholder="e.g. 1 plate, 500 g, 1 L pack"
            />
            <View className="flex-row flex-wrap gap-1.5">
              {QUICK_UNIT_PRESETS.map((preset) => {
                const active = unitLabel.trim() === preset;
                return (
                  <Pressable
                    key={preset}
                    onPress={() => setUnitLabel(preset)}
                    accessibilityRole="button"
                    className={`rounded-full border px-2.5 py-1 ${
                      active ? 'border-accent bg-accent/10' : 'border-border bg-background'
                    }`}
                  >
                    <Text
                      className={`text-[11px] font-medium ${active ? 'text-accent' : 'text-muted'}`}
                    >
                      {preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {storeCategories.length > 0 ? (
            <View className="gap-1.5">
              <Text className="text-xs font-medium text-muted">Category</Text>
              <View className="flex-row flex-wrap gap-1.5">
                {storeCategories.map((cat) => {
                  const active = categoryId === cat.id;
                  return (
                    <Pressable
                      key={cat.id}
                      onPress={() => setCategoryId(active ? null : cat.id)}
                      accessibilityRole="button"
                      className={`rounded-full border px-3 py-1 ${
                        active ? 'border-accent bg-accent' : 'border-border bg-background'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          active ? 'text-accent-foreground' : 'text-foreground'
                        }`}
                      >
                        {cat.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {item.itemType === 'food' || item.itemType === 'home_food' ? (
            <View className="gap-2.5 rounded-2xl border border-border bg-background/60 p-3">
              <Text className="text-xs font-bold text-foreground">Food & Kitchen Details</Text>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-medium text-foreground">Pure Vegetarian</Text>
                <Switch
                  isSelected={isVegetarian}
                  onSelectedChange={setIsVegetarian}
                  accessibilityLabel="Toggle vegetarian indicator"
                />
              </View>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-medium text-foreground">Vegan</Text>
                <Switch
                  isSelected={isVegan}
                  onSelectedChange={setIsVegan}
                  accessibilityLabel="Toggle vegan indicator"
                />
              </View>
              <View className="flex-row gap-2">
                <View className="flex-1 gap-1">
                  <Text className="text-[11px] text-muted">Prep Time (mins)</Text>
                  <Input
                    value={prepMinutes}
                    onChangeText={setPrepMinutes}
                    keyboardType="numeric"
                    placeholder="20"
                  />
                </View>
                <View className="flex-1 gap-1">
                  <Text className="text-[11px] text-muted">Calories (kcal)</Text>
                  <Input
                    value={calories}
                    onChangeText={setCalories}
                    keyboardType="numeric"
                    placeholder="Optional"
                  />
                </View>
              </View>
              <View className="gap-1">
                <Text className="text-[11px] text-muted">Spice Level</Text>
                <View className="flex-row flex-wrap gap-1.5">
                  {SPICE_LEVEL_OPTIONS.map((lvl) => {
                    const active = spiceLevel === lvl;
                    return (
                      <Pressable
                        key={lvl}
                        onPress={() => setSpiceLevel(active ? null : lvl)}
                        accessibilityRole="button"
                        className={`rounded-full border px-2.5 py-1 ${
                          active ? 'border-accent bg-accent' : 'border-border bg-surface'
                        }`}
                      >
                        <Text
                          className={`text-[11px] font-semibold capitalize ${
                            active ? 'text-accent-foreground' : 'text-foreground'
                          }`}
                        >
                          {lvl.replace('_', ' ')}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <Input
                value={ingredientsText}
                onChangeText={setIngredientsText}
                placeholder="Ingredients (comma-separated)"
              />
              <Input
                value={allergensText}
                onChangeText={setAllergensText}
                placeholder="Allergens (e.g. Nuts, Dairy, Gluten)"
              />
            </View>
          ) : (
            <View className="flex-row gap-2">
              <View className="flex-1 gap-1">
                <Text className="text-xs font-medium text-muted">Shelf Life (days)</Text>
                <Input
                  value={shelfLifeDays}
                  onChangeText={setShelfLifeDays}
                  keyboardType="numeric"
                  placeholder="Optional"
                />
              </View>
              <View className="flex-1 gap-1">
                <Text className="text-xs font-medium text-muted">Country of Origin</Text>
                <Input
                  value={countryOfOrigin}
                  onChangeText={setCountryOfOrigin}
                  placeholder="e.g. India"
                />
              </View>
            </View>
          )}

          {showComboToggle ? (
            <View className="flex-row items-center justify-between py-1">
              <View className="flex-1 pr-3">
                <Text className="text-sm font-medium text-foreground">Grocery Combo Pack</Text>
                <Text className="text-xs text-muted">
                  Bundle 2 or more items at a special combo price.
                </Text>
              </View>
              <Switch
                isSelected={isCombo}
                onSelectedChange={setIsCombo}
                accessibilityLabel="Toggle grocery combo mode"
              />
            </View>
          ) : null}

          <View className="flex-row items-center justify-between py-1">
            <Text className="text-sm font-medium text-foreground">Available for order</Text>
            <Switch
              isSelected={isAvailable}
              onSelectedChange={setIsAvailable}
              accessibilityLabel="Toggle product availability"
            />
          </View>
          <View className="gap-1.5 rounded-2xl border border-border bg-background/60 p-3">
            <Text className="text-xs font-semibold text-muted">
              Quick Out-of-Stock Snooze
              {item?.snoozedUntil
                ? ` · Active until ${new Date(item.snoozedUntil).toLocaleTimeString()}`
                : ''}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                className="rounded-full"
                isDisabled={snoozing}
                onPress={() => void handleSnooze('2h')}
              >
                <Button.Label>Snooze 2h</Button.Label>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="rounded-full"
                isDisabled={snoozing}
                onPress={() => void handleSnooze('today')}
              >
                <Button.Label>Until Tomorrow</Button.Label>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                isDisabled={snoozing}
                onPress={() => void handleSnooze('resume')}
              >
                <Button.Label>Resume</Button.Label>
              </Button>
            </View>
          </View>
          <View className="flex-row gap-2">
            <Button
              className="flex-1 rounded-full"
              isDisabled={saving || !name.trim() || (isCombo && totalComboUnits < 2)}
              onPress={handleSave}
            >
              <Button.Label>{saving ? 'Saving...' : 'Save Changes'}</Button.Label>
            </Button>
            <Button variant="danger-soft" className="rounded-full" onPress={handleDelete}>
              <Button.Label>Delete</Button.Label>
            </Button>
          </View>
        </View>
      </Card>

      {isCombo ? (
        <Card className="rounded-3xl border border-border bg-surface p-4">
          <View className="gap-3">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-1 gap-0.5">
                <Text className="text-base font-bold text-foreground">Included Combo Items</Text>
                <Text className="text-xs text-muted">
                  Add, remove, or adjust quantities (minimum 2 total units).
                </Text>
              </View>
              <View
                className={`rounded-full px-3 py-1 ${
                  totalComboUnits >= 2 ? 'bg-success/15' : 'bg-warning/15'
                }`}
              >
                <Text
                  className={`text-[11px] font-bold ${
                    totalComboUnits >= 2 ? 'text-success' : 'text-warning'
                  }`}
                >
                  {comboItems.length} items · {totalComboUnits} units
                </Text>
              </View>
            </View>

            {comboItems.length === 0 ? (
              <Text className="text-xs text-muted">
                No items in this combo yet. Pick from your store catalog or add a custom item below.
              </Text>
            ) : (
              <View className="gap-2">
                {comboItems.map((entry, idx) => (
                  <View
                    key={`${entry.catalogItemId ?? 'custom'}-${entry.name}-${entry.unitLabel ?? ''}-${idx}`}
                    className="gap-2 rounded-2xl border border-border bg-background p-3"
                  >
                    <View className="flex-row items-start justify-between gap-2">
                      <View className="flex-1 gap-1">
                        <Text className="text-sm font-semibold text-foreground">{entry.name}</Text>
                        <View className="flex-row flex-wrap items-center gap-1.5">
                          {entry.unitLabel ? (
                            <View className="rounded-full bg-surface px-2.5 py-0.5">
                              <Text className="text-[11px] font-semibold text-muted">
                                {entry.unitLabel}
                              </Text>
                            </View>
                          ) : null}
                          <Text className="text-[11px] text-muted">
                            {entry.catalogItemId ? 'Catalog item' : 'Custom item'}
                          </Text>
                        </View>
                      </View>
                      <Button
                        size="sm"
                        variant="danger-soft"
                        className="rounded-full"
                        onPress={() =>
                          setComboItems((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
                        }
                        accessibilityLabel={`Remove ${entry.name} from combo`}
                      >
                        <Button.Label>Remove</Button.Label>
                      </Button>
                    </View>
                    <View className="flex-row items-center justify-between">
                      <Text className="text-xs font-medium text-muted">Quantity in combo</Text>
                      <QuantityStepper
                        value={entry.quantity}
                        min={1}
                        max={100}
                        onChange={(nextQty) =>
                          setComboItems((prev) =>
                            prev.map((row, rowIdx) =>
                              rowIdx === idx ? { ...row, quantity: nextQty } : row,
                            ),
                          )
                        }
                      />
                    </View>
                  </View>
                ))}
              </View>
            )}

            {storeCatalogItems.length > 0 ? (
              <View className="gap-2 rounded-2xl border border-border bg-background p-3">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-xs font-semibold text-foreground">
                    Quick-pick from store catalog
                  </Text>
                  {filteredStoreCatalogItems.length > 6 ? (
                    <Pressable
                      onPress={() => setShowAllStoreItems((prev) => !prev)}
                      accessibilityRole="button"
                      className="rounded-full px-2 py-0.5"
                    >
                      <Text className="text-xs font-semibold text-accent">
                        {showAllStoreItems
                          ? 'Show fewer'
                          : `Show all (${filteredStoreCatalogItems.length})`}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {storeCatalogItems.length > 4 ? (
                  <Input
                    value={storeItemSearch}
                    onChangeText={setStoreItemSearch}
                    placeholder="Filter store items..."
                  />
                ) : null}

                {visibleStoreCatalogItems.length === 0 ? (
                  <Text className="text-xs text-muted">No matching store items.</Text>
                ) : (
                  <View className="gap-2">
                    {visibleStoreCatalogItems.map((storeItem) => {
                      const existing = comboItems.find(
                        (entry) => entry.catalogItemId === storeItem.id,
                      );
                      const qty = existing?.quantity ?? 0;
                      const itemPrice = parsePriceValue(storeItem.basePrice, storeItem.pricePaise);

                      return (
                        <View
                          key={storeItem.id}
                          className="flex-row items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2"
                        >
                          <View className="flex-1 gap-0.5">
                            <Text
                              className="text-xs font-semibold text-foreground"
                              numberOfLines={1}
                            >
                              {storeItem.name}
                            </Text>
                            {itemPrice !== null ? (
                              <Text className="text-[11px] font-semibold text-accent">
                                ₹{formatCompactAmount(itemPrice)}
                              </Text>
                            ) : null}
                          </View>

                          {qty > 0 ? (
                            <QuantityStepper
                              value={qty}
                              min={0}
                              max={100}
                              onChange={(nextQty) => handleSetStoreItemQty(storeItem, nextQty)}
                            />
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              className="rounded-full"
                              onPress={() => handleSetStoreItemQty(storeItem, 1)}
                            >
                              <Button.Label>+ Add</Button.Label>
                            </Button>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            ) : null}

            <View className="gap-2 rounded-2xl border border-border bg-background p-3">
              <Text className="text-xs font-semibold text-foreground">Add Custom Combo Item</Text>
              <Input
                value={customItemName}
                onChangeText={setCustomItemName}
                placeholder="Item name (e.g. Organic Toor Dal)"
              />
              <View className="flex-row gap-2">
                <Input
                  value={customItemQty}
                  onChangeText={setCustomItemQty}
                  keyboardType="numeric"
                  placeholder="Qty"
                  className="w-20"
                />
                <Input
                  value={customItemUnit}
                  onChangeText={setCustomItemUnit}
                  placeholder="Unit (e.g. 1 kg, 500 ml)"
                  className="flex-1"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="rounded-xl"
                  isDisabled={!customItemName.trim()}
                  onPress={handleAddCustomComboItem}
                >
                  <Button.Label>Add</Button.Label>
                </Button>
              </View>
              <View className="flex-row flex-wrap gap-1.5">
                {QUICK_UNIT_PRESETS.map((preset) => {
                  const active = customItemUnit.trim() === preset;
                  return (
                    <Pressable
                      key={preset}
                      onPress={() => setCustomItemUnit(preset)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      className={`rounded-full border px-2.5 py-1 ${
                        active ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                      }`}
                    >
                      <Text
                        className={`text-[11px] font-medium ${active ? 'text-accent' : 'text-muted'}`}
                      >
                        {preset}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {totalComboUnits < 2 ? (
              <Text className="text-xs font-medium text-warning">
                Add at least 2 total item units before saving this Grocery Combo.
              </Text>
            ) : null}

            <Button
              size="sm"
              className="rounded-full"
              isDisabled={saving || !name.trim() || totalComboUnits < 2}
              onPress={handleSave}
            >
              <Button.Label>{saving ? 'Saving...' : 'Save Combo Changes'}</Button.Label>
            </Button>
          </View>
        </Card>
      ) : null}

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-base font-bold text-foreground">Product Images</Text>
            <Text className="text-xs text-muted">{(item.images ?? []).length} saved</Text>
          </View>

          {(item.images ?? []).length > 0 ? (
            <View className="gap-2.5">
              {(item.images ?? []).map((img, idx) => {
                const displayUri = resolveMerchantMediaUrl(img.url) ?? img.url;
                const isPrimary = idx === 0;
                const isBusy = busyImageId === img.id;
                return (
                  <View
                    key={img.id ?? `${img.url}-${idx}`}
                    className="flex-row items-center gap-3 rounded-2xl border border-border bg-background p-2.5"
                  >
                    <Image
                      source={{ uri: displayUri }}
                      accessibilityLabel={img.altText ?? item.name}
                      className="h-16 w-16 rounded-xl border border-border bg-surface"
                      resizeMode="cover"
                    />
                    <View className="flex-1 gap-1">
                      <View className="flex-row items-center gap-1.5">
                        {isPrimary ? (
                          <View className="rounded-full bg-accent/15 px-2.5 py-0.5">
                            <Text className="text-[10px] font-bold text-accent">Primary Cover</Text>
                          </View>
                        ) : (
                          <Text className="text-xs font-medium text-muted">
                            Gallery photo #{idx + 1}
                          </Text>
                        )}
                      </View>
                      <View className="flex-row flex-wrap gap-1.5">
                        {!isPrimary && img.id ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="rounded-full"
                            isDisabled={isBusy}
                            onPress={() => void handleMakePrimaryImage(img.id!)}
                          >
                            <Button.Label>Set Primary</Button.Label>
                          </Button>
                        ) : null}
                        {img.id ? (
                          <Button
                            size="sm"
                            variant="danger-soft"
                            className="rounded-full"
                            isDisabled={isBusy}
                            onPress={() => void handleRemoveImage(img.id!)}
                          >
                            <Button.Label>{isBusy ? '...' : 'Remove'}</Button.Label>
                          </Button>
                        ) : null}
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text className="text-xs text-muted">No product images yet. Upload one below.</Text>
          )}

          <FileUpload
            label="Add Photo (Camera or Gallery)"
            accept="image/jpeg"
            maxSizeMb={10}
            isUploading={uploadingImage}
            onUpload={handleUploadProductPhoto}
          />

          <Pressable
            onPress={() => setShowUrlImageInput((prev) => !prev)}
            accessibilityRole="button"
            className="self-start py-0.5"
          >
            <Text className="text-xs font-semibold text-accent">
              {showUrlImageInput ? 'Hide URL form' : 'Or add image by URL'}
            </Text>
          </Pressable>

          {showUrlImageInput ? (
            <View className="gap-2">
              <Input
                value={imageUrl}
                onChangeText={(text) => {
                  setImageUrl(text);
                  if (imageError) setImageError(null);
                }}
                placeholder="https://..., http://..., or /api/media/..."
                autoCapitalize="none"
                keyboardType="url"
              />
              <Input
                value={imageAltText}
                onChangeText={setImageAltText}
                placeholder="Alt text (optional)"
              />
              {isValidMediaInput(imageUrl) ? (
                <Image
                  source={{ uri: resolveMerchantMediaUrl(imageUrl) ?? imageUrl.trim() }}
                  accessibilityLabel={imageAltText.trim() || 'New product image preview'}
                  className="h-36 w-full rounded-2xl border border-border bg-background"
                  resizeMode="cover"
                />
              ) : null}
              <Button
                size="sm"
                className="rounded-full"
                isDisabled={uploadingImage || !imageUrl.trim()}
                onPress={handleAddImageByUrl}
              >
                <Button.Label>{uploadingImage ? 'Adding...' : 'Add Image URL'}</Button.Label>
              </Button>
            </View>
          ) : null}

          {imageError ? <Text className="text-xs text-danger">{imageError}</Text> : null}
        </View>
      </Card>

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <Text className="text-base font-bold text-foreground">Variants</Text>
          {variants.length === 0 ? (
            <Text className="text-xs text-muted">No variants yet.</Text>
          ) : (
            variants.map((v) => (
              <View
                key={v.id}
                className="flex-row items-center justify-between rounded-2xl border border-border bg-background px-3 py-2.5"
              >
                <Text className="text-sm font-semibold text-foreground">{v.name}</Text>
                <MoneyText
                  amount={v.priceDelta ?? v.price ?? 0}
                  className="text-xs font-bold text-accent"
                />
              </View>
            ))
          )}

          <View className="mt-1 gap-2">
            <Text className="text-xs font-semibold text-muted">Add Variant</Text>
            <View className="flex-row gap-2">
              <Input
                value={variantName}
                onChangeText={setVariantName}
                placeholder="Variant name (e.g. Large)"
                className="flex-1"
              />
              <Input
                value={variantPriceDelta}
                onChangeText={setVariantPriceDelta}
                keyboardType="numeric"
                placeholder="+₹"
                className="w-24"
              />
            </View>
            <Button
              size="sm"
              className="rounded-full"
              isDisabled={addingVariant || !variantName.trim()}
              onPress={handleAddVariant}
            >
              <Button.Label>{addingVariant ? 'Adding...' : 'Add Variant'}</Button.Label>
            </Button>
          </View>
        </View>
      </Card>
    </ScrollView>
  );
}
