import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Card, Input } from 'heroui-native';
import {
  VERTICAL_REGISTRY,
  mapCatalogItemTypeToVertical,
  resolveCreateTargetVertical,
  type MerchantVertical,
  type StudioDashboardMode,
} from '@org/constants';
import {
  AppEmptyState,
  AppLoader,
  AppRefreshControl,
  BottomSheet,
  BrandHeader,
  FileUpload,
  ItemForm,
  MerchantItemRow,
  SearchBar,
  SegmentedControl,
  isGroceryStoreBusinessType,
  isValidMediaInput,
  useToast,
  type ComboItemInput,
  type ExistingStoreItemOption,
  type MobileFileAsset,
} from '@org/ui-mobile';
import {
  mobileMerchantApi,
  resolveMerchantMediaUrl,
  uploadMerchantMedia,
} from '../../../../lib/auth';
import { useOfflineOutbox } from '../../../../lib/offline-outbox';
import { useSession } from '../../../../store/session';

interface MerchantCatalogItem {
  id: string;
  name: string;
  itemType?: string;
  basePrice?: string | number;
  pricePaise?: number;
  compareAtPrice?: string | number | null;
  quantityOnHand?: number | null;
  stockQuantity?: number;
  isAvailable?: boolean;
  isCombo?: boolean;
  comboItems?: ComboItemInput[];
  imageUrl?: string | null;
  images?: Array<{ id?: string; url: string; altText?: string | null; sortOrder?: number }>;
}

interface LaundryServiceItem {
  id: string;
  name: string;
  category?: string;
  unitType?: string;
  price?: number | string | null;
  estimatedHours?: number;
  isAvailable?: boolean;
}

interface MerchantStoreSummary {
  id: string;
  name?: string;
  businessType?: string | null;
}

type CatalogFilter = 'all' | 'available' | 'unavailable' | 'combos';

function formatComboSummary(comboItems?: ComboItemInput[]): string | undefined {
  if (!comboItems || comboItems.length === 0) return undefined;
  const parts = comboItems.slice(0, 3).map((entry) => {
    const unitPart = entry.unitLabel ? ` (${entry.unitLabel})` : '';
    return `${entry.quantity}× ${entry.name}${unitPart}`;
  });
  const remaining = comboItems.length - 3;
  return remaining > 0 ? `${parts.join(', ')} +${remaining} more` : parts.join(', ');
}

export default function MerchantProductsScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const { identity, refreshIdentity, activeStore, activeMode, setActiveMode } = useSession();
  const {
    pendingCount: outboxPendingCount,
    failedCount: outboxFailedCount,
    isReplaying: outboxReplaying,
    replayNow,
  } = useOfflineOutbox();

  const initialMembership = identity?.merchantMemberships[0] as
    { storeId?: string | null; businessType?: string | null } | undefined;
  const [storeId, setStoreId] = useState<string | null>(
    activeStore?.id ?? initialMembership?.storeId ?? null,
  );
  const [storeBusinessType, setStoreBusinessType] = useState<string | null>(
    initialMembership?.businessType ?? null,
  );
  const storeIdRef = useRef<string | null>(storeId);
  storeIdRef.current = storeId;
  const storeBusinessTypeRef = useRef<string | null>(storeBusinessType);
  storeBusinessTypeRef.current = storeBusinessType;
  const storeDetailsLoadedRef = useRef(false);

  const [items, setItems] = useState<MerchantCatalogItem[]>([]);
  const [laundryServices, setLaundryServices] = useState<LaundryServiceItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<CatalogFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [productImageUrl, setProductImageUrl] = useState('');
  const [extraImageUrls, setExtraImageUrls] = useState<string[]>([]);
  const [uploadingProductImage, setUploadingProductImage] = useState(false);
  const [uploadingExtraImage, setUploadingExtraImage] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [creatingItem, setCreatingItem] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createVertical, setCreateVertical] = useState<MerchantVertical | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const accessibleVerticals = useMemo(() => {
    const approved = activeStore?.accessibleApprovedVerticals ?? [];
    if (approved.length > 0) return approved;
    return (activeStore?.verticals ?? []).map((v) => v.verticalType);
  }, [activeStore?.accessibleApprovedVerticals, activeStore?.verticals]);
  const hasStudioVerticals = Boolean(activeStore && activeStore.verticals.length > 0);
  const effectiveMode: StudioDashboardMode = activeMode ?? 'all';
  const isGroceryStore = isGroceryStoreBusinessType(storeBusinessType);

  const modeSwitcherOptions = useMemo(() => {
    if (accessibleVerticals.length <= 1) return [];
    return [
      { value: 'all' as StudioDashboardMode, label: 'All' },
      ...accessibleVerticals.map((vertical) => ({
        value: vertical as StudioDashboardMode,
        label: VERTICAL_REGISTRY[vertical].shortLabel,
      })),
    ];
  }, [accessibleVerticals]);

  const loadItems = useCallback(async () => {
    try {
      setLoadError(null);
      const me = identity ?? (await refreshIdentity());
      const membership = me?.merchantMemberships[0] as
        | {
            storeId?: string | null;
            merchantAccountId?: string;
            merchantId?: string;
            businessType?: string | null;
          }
        | undefined;
      let sid = activeStore?.id ?? storeIdRef.current ?? membership?.storeId ?? null;
      let resolvedBusinessType = storeBusinessTypeRef.current ?? membership?.businessType ?? null;
      const accountId = membership?.merchantAccountId ?? membership?.merchantId;

      if (accountId && (!sid || !storeDetailsLoadedRef.current)) {
        try {
          const stores = await mobileMerchantApi.request<MerchantStoreSummary[]>(
            `/merchants/${accountId}/stores`,
          );
          storeDetailsLoadedRef.current = true;
          const matchedStore =
            (sid ? stores.find((store) => store.id === sid) : undefined) ?? stores[0];
          if (!sid) {
            sid = matchedStore?.id ?? null;
          }
          if (matchedStore?.businessType) {
            resolvedBusinessType = matchedStore.businessType;
          }
        } catch (storeErr) {
          if (!sid) {
            throw storeErr;
          }
        }
      }

      storeIdRef.current = sid;
      storeBusinessTypeRef.current = resolvedBusinessType;
      setStoreId(sid);
      setStoreBusinessType(resolvedBusinessType);

      if (!sid) {
        setItems([]);
        setLaundryServices([]);
        return;
      }

      const shouldFetchLaundry = accessibleVerticals.includes('laundry');
      const [list, services] = await Promise.all([
        mobileMerchantApi
          .request<MerchantCatalogItem[]>(`/catalog/stores/${sid}/inventory`)
          .catch(() =>
            mobileMerchantApi.request<MerchantCatalogItem[]>(`/catalog/stores/${sid}/items`),
          ),
        shouldFetchLaundry
          ? mobileMerchantApi
              .request<LaundryServiceItem[]>(`/laundry/shops/${sid}/services`)
              .catch(() => [])
          : Promise.resolve([]),
      ]);
      setItems(list);
      setLaundryServices(services);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch items';
      setLoadError(msg);
      showToast({
        title: 'Failed to load catalog',
        description: msg,
        tone: 'danger',
      });
    }
  }, [accessibleVerticals, activeStore?.id, identity, refreshIdentity, showToast]);

  const loadItemsRef = useRef(loadItems);
  loadItemsRef.current = loadItems;

  useEffect(() => {
    setLoading(true);
    void loadItemsRef.current().finally(() => setLoading(false));
  }, [activeStore?.id]);

  const handleOpenCreate = () => {
    if (hasStudioVerticals) {
      const resolution = resolveCreateTargetVertical(accessibleVerticals, activeMode);
      if (resolution.needsPicker) {
        setPickerOpen(true);
        return;
      }
      if (resolution.target) {
        setCreateVertical(resolution.target);
        setCreateOpen(true);
        setFormKey((prev) => prev + 1);
      }
      return;
    }
    setCreateVertical(isGroceryStore ? 'grocery' : 'food');
    setCreateOpen(true);
    setFormKey((prev) => prev + 1);
  };

  const handleUploadPrimaryImage = async (asset: MobileFileAsset) => {
    setUploadingProductImage(true);
    setImageError(null);
    try {
      const uploaded = await uploadMerchantMedia('/uploads/catalog-image', asset);
      setProductImageUrl(uploaded.url);
      showToast({ title: 'Product photo uploaded', tone: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to upload product photo';
      setImageError(msg);
      showToast({ title: 'Upload failed', description: msg, tone: 'danger' });
    } finally {
      setUploadingProductImage(false);
    }
  };

  const handleUploadExtraImage = async (asset: MobileFileAsset) => {
    if (extraImageUrls.length >= 5) {
      showToast({ title: 'Maximum 6 photos allowed per item', tone: 'warning' });
      return;
    }
    setUploadingExtraImage(true);
    try {
      const uploaded = await uploadMerchantMedia('/uploads/catalog-image', asset);
      setExtraImageUrls((prev) => (prev.includes(uploaded.url) ? prev : [...prev, uploaded.url]));
      showToast({ title: 'Gallery photo added', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload photo',
        tone: 'danger',
      });
    } finally {
      setUploadingExtraImage(false);
    }
  };

  const existingStoreItems = useMemo<ExistingStoreItemOption[]>(
    () =>
      items.map((item) => ({
        id: item.id,
        name: item.name,
        basePrice:
          item.basePrice !== undefined && item.basePrice !== null
            ? item.basePrice
            : ((item.pricePaise ?? 0) / 100).toFixed(2),
        isCombo: Boolean(item.isCombo),
      })),
    [items],
  );

  const comboCount = useMemo(() => items.filter((item) => Boolean(item.isCombo)).length, [items]);
  const showCombosChip =
    comboCount > 0 ||
    effectiveMode === 'grocery' ||
    (effectiveMode === 'all' && (accessibleVerticals.includes('grocery') || isGroceryStore));

  const filteredCatalogItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const itemVertical = mapCatalogItemTypeToVertical(item.itemType);
      if (effectiveMode !== 'all') {
        if (effectiveMode === 'laundry' || itemVertical !== effectiveMode) return false;
      } else if (accessibleVerticals.length > 0 && !accessibleVerticals.includes(itemVertical)) {
        return false;
      }

      if (q && !item.name.toLowerCase().includes(q)) return false;
      const available = item.isAvailable ?? true;
      if (availabilityFilter === 'available' && !available) return false;
      if (availabilityFilter === 'unavailable' && available) return false;
      if (availabilityFilter === 'combos' && !item.isCombo) return false;
      return true;
    });
  }, [accessibleVerticals, availabilityFilter, effectiveMode, items, searchQuery]);

  const filteredLaundryServices = useMemo(() => {
    if (effectiveMode !== 'all' && effectiveMode !== 'laundry') return [];
    if (!accessibleVerticals.includes('laundry')) return [];
    if (availabilityFilter === 'combos') return [];
    const q = searchQuery.trim().toLowerCase();
    return laundryServices.filter((svc) => {
      if (q && !svc.name.toLowerCase().includes(q)) return false;
      const available = svc.isAvailable ?? true;
      if (availabilityFilter === 'available' && !available) return false;
      if (availabilityFilter === 'unavailable' && available) return false;
      return true;
    });
  }, [accessibleVerticals, availabilityFilter, effectiveMode, laundryServices, searchQuery]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  const activeCreateVertical: MerchantVertical =
    createVertical ?? (isGroceryStore ? 'grocery' : 'food');
  const activeCreateConfig = VERTICAL_REGISTRY[activeCreateVertical];
  const totalCount = filteredCatalogItems.length + filteredLaundryServices.length;

  return (
    <>
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 p-4 pb-8"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await loadItems();
              setRefreshing(false);
            }}
          />
        }
      >
        <BrandHeader
          roleLabel={
            effectiveMode !== 'all'
              ? `${VERTICAL_REGISTRY[effectiveMode].shortLabel} Catalog`
              : 'Merchant Catalog'
          }
          subtitle={activeStore?.name ? activeStore.name.toUpperCase() : 'PRODUCTS & SERVICES'}
          rightSlot={
            <Button size="sm" className="rounded-full" onPress={handleOpenCreate}>
              <Button.Label>+ Create</Button.Label>
            </Button>
          }
        />

        {outboxPendingCount > 0 || outboxFailedCount > 0 ? (
          <Card className="flex-row items-center justify-between gap-3 rounded-2xl border border-warning/35 bg-warning/10 p-3">
            <Text className="flex-1 text-xs font-semibold text-warning">
              Offline queue: {outboxPendingCount} pending, {outboxFailedCount} failed.
            </Text>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={outboxReplaying}
              onPress={() => void replayNow()}
            >
              <Button.Label>{outboxReplaying ? 'Syncing…' : 'Sync Now'}</Button.Label>
            </Button>
          </Card>
        ) : null}

        {modeSwitcherOptions.length > 1 ? (
          <SegmentedControl
            options={modeSwitcherOptions}
            value={effectiveMode}
            onChange={setActiveMode}
          />
        ) : null}

        <>
          {createOpen ? (
              <Card className="rounded-3xl border border-border bg-surface p-4">
                <View className="gap-3">
                  <View className="flex-row items-start justify-between gap-2">
                    <View className="flex-1 gap-0.5">
                      <Text className="text-lg font-semibold text-foreground">
                        Add {activeCreateConfig.shortLabel} Offering
                      </Text>
                      <Text className="text-xs text-muted">{activeCreateConfig.description}</Text>
                    </View>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="rounded-full"
                      onPress={() => setCreateOpen(false)}
                    >
                      <Button.Label>Close</Button.Label>
                    </Button>
                  </View>

                  <View className="gap-2.5">
                    <FileUpload
                      label="Primary Product Photo *"
                      accept="image/jpeg"
                      maxSizeMb={10}
                      value={resolveMerchantMediaUrl(productImageUrl) ?? undefined}
                      isUploading={uploadingProductImage}
                      onUpload={handleUploadPrimaryImage}
                    />

                    <Pressable
                      onPress={() => setShowUrlInput((prev) => !prev)}
                      accessibilityRole="button"
                      className="self-start py-0.5"
                    >
                      <Text className="text-xs font-semibold text-accent">
                        {showUrlInput ? 'Hide URL input' : 'Or enter image URL instead'}
                      </Text>
                    </Pressable>

                    {showUrlInput ? (
                      <Input
                        value={productImageUrl}
                        onChangeText={(text) => {
                          setProductImageUrl(text);
                          if (imageError) setImageError(null);
                        }}
                        placeholder="Image URL (https://..., http://..., or /api/media/...)"
                        autoCapitalize="none"
                        keyboardType="url"
                      />
                    ) : null}

                    {activeCreateVertical !== 'laundry' && isValidMediaInput(productImageUrl) ? (
                      <View className="gap-2 rounded-2xl border border-border bg-background p-3">
                        <Text className="text-xs font-semibold text-foreground">
                          Additional Photos (optional · {extraImageUrls.length}/5)
                        </Text>
                        {extraImageUrls.length > 0 ? (
                          <View className="flex-row flex-wrap gap-2">
                            {extraImageUrls.map((url, idx) => (
                              <View key={`${url}-${idx}`} className="relative">
                                <Image
                                  source={{ uri: resolveMerchantMediaUrl(url) ?? url }}
                                  className="h-16 w-16 rounded-xl border border-border bg-surface"
                                  resizeMode="cover"
                                />
                                <Pressable
                                  onPress={() =>
                                    setExtraImageUrls((prev) =>
                                      prev.filter((_, removeIdx) => removeIdx !== idx),
                                    )
                                  }
                                  accessibilityRole="button"
                                  accessibilityLabel="Remove extra photo"
                                  className="absolute -top-1.5 -right-1.5 h-5 w-5 items-center justify-center rounded-full bg-danger"
                                >
                                  <Text className="text-[10px] font-bold text-white">×</Text>
                                </Pressable>
                              </View>
                            ))}
                          </View>
                        ) : null}
                        {extraImageUrls.length < 5 ? (
                          <FileUpload
                            label="Add Gallery Photo"
                            accept="image/jpeg"
                            maxSizeMb={10}
                            isUploading={uploadingExtraImage}
                            onUpload={handleUploadExtraImage}
                          />
                        ) : null}
                      </View>
                    ) : null}

                    {imageError ? <Text className="text-xs text-danger">{imageError}</Text> : null}
                  </View>

                  <ItemForm
                    key={formKey}
                    vertical={activeCreateVertical}
                    storeBusinessType={storeBusinessType}
                    existingStoreItems={existingStoreItems}
                    enableComboMode={activeCreateVertical === 'grocery'}
                    isSubmitting={creatingItem}
                    onSubmit={async (values) => {
                      if (!storeId) {
                        showToast({
                          title: 'Store not found',
                          description: 'Complete store setup before adding catalog items.',
                          tone: 'danger',
                        });
                        return;
                      }
                      const img = productImageUrl.trim();
                      if (!isValidMediaInput(img)) {
                        const msg = 'Upload a product photo or enter a valid image URL.';
                        setImageError(msg);
                        showToast({
                          title: 'Image required',
                          description: msg,
                          tone: 'danger',
                        });
                        return;
                      }
                      if (values.isCombo) {
                        const totalUnits = (values.comboItems ?? []).reduce(
                          (sum, entry) => sum + entry.quantity,
                          0,
                        );
                        if (totalUnits < 2) {
                          showToast({
                            title: 'Combo needs more items',
                            description: 'Include at least 2 total item units in a Grocery Combo.',
                            tone: 'danger',
                          });
                          return;
                        }
                      }
                      setImageError(null);
                      setCreatingItem(true);
                      try {
                        const extra = values.extraFieldValues ?? {};
                        if (activeCreateVertical === 'laundry') {
                          await mobileMerchantApi.request('/laundry/services', {
                            method: 'POST',
                            body: JSON.stringify({
                              storeId,
                              name: values.name,
                              category: String(extra['category'] || 'wash_fold'),
                              unitType: String(extra['unitType'] || 'piece'),
                              price: values.price,
                              imageUrl: img,
                              description: values.description || undefined,
                              estimatedHours: Number(extra['estimatedHours']) || 24,
                              isAvailable: true,
                            }),
                          });
                        } else {
                          const parsedMrp = Number(extra['mrp']);
                          const parsedPrep = Number(extra['preparationTimeMinutes']);
                          await mobileMerchantApi.request('/catalog/items', {
                            method: 'POST',
                            body: JSON.stringify({
                              storeId,
                              name: values.name,
                              description: values.description || undefined,
                              itemType: values.itemType,
                              imageUrl: img,
                              ...(extraImageUrls.length > 0 ? { imageUrls: extraImageUrls } : {}),
                              basePrice: values.price,
                              stockQuantity: values.stockQuantity,
                              ...(values.compareAtPrice !== undefined
                                ? { compareAtPrice: values.compareAtPrice }
                                : {}),
                              ...(extra['sku'] ? { sku: String(extra['sku']) } : {}),
                              ...(extra['brandName'] ? { brandName: String(extra['brandName']) } : {}),
                              ...(extra['unitLabel']
                                ? { unitLabel: String(extra['unitLabel']) }
                                : {}),
                              ...(Number.isFinite(parsedMrp) && parsedMrp >= 0
                                ? { mrp: parsedMrp }
                                : {}),
                              ...(Number.isFinite(parsedPrep) && parsedPrep >= 1
                                ? { preparationTimeMinutes: Math.round(parsedPrep) }
                                : {}),
                              ...(extra['isVegetarian'] !== undefined
                                ? { isVegetarian: Boolean(extra['isVegetarian']) }
                                : {}),
                              isCombo: Boolean(values.isCombo),
                              ...(values.isCombo ? { comboItems: values.comboItems ?? [] } : {}),
                            }),
                          });
                        }
                        setProductImageUrl('');
                        setExtraImageUrls([]);
                        setShowUrlInput(false);
                        setFormKey((prev) => prev + 1);
                        setCreateOpen(false);
                        showToast({
                          title: values.isCombo
                            ? 'Grocery combo created'
                            : `${activeCreateConfig.shortLabel} offering created`,
                          tone: 'success',
                        });
                        await loadItems();
                      } catch (err) {
                        showToast({
                          title: 'Create failed',
                          description: err instanceof Error ? err.message : 'Unable to create item',
                          tone: 'danger',
                        });
                      } finally {
                        setCreatingItem(false);
                      }
                    }}
                  />
                </View>
              </Card>
            ) : null}

            <Text className="text-lg font-semibold text-foreground">
              {effectiveMode !== 'all'
                ? `${VERTICAL_REGISTRY[effectiveMode].shortLabel} Offerings`
                : 'Catalog Offerings'}
            </Text>
            <SearchBar
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search items or services..."
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-2">
                {(
                  [
                    { key: 'all', label: `All (${totalCount})` },
                    { key: 'available', label: 'Available' },
                    { key: 'unavailable', label: 'Unavailable' },
                    ...(showCombosChip
                      ? [{ key: 'combos' as const, label: `Combos (${comboCount})` }]
                      : []),
                  ] as const
                ).map((chip) => {
                  const active = availabilityFilter === chip.key;
                  return (
                    <Pressable
                      key={chip.key}
                      onPress={() => setAvailabilityFilter(chip.key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      className={`min-h-9 items-center justify-center rounded-full border px-4 ${
                        active ? 'border-accent bg-accent' : 'border-border bg-surface'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          active ? 'text-accent-foreground' : 'text-foreground'
                        }`}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            {loadError ? (
              <AppEmptyState
                title="Could not load catalog"
                description={loadError}
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      setLoading(true);
                      void loadItems().finally(() => setLoading(false));
                    }}
                  >
                    <Button.Label>Retry</Button.Label>
                  </Button>
                }
              />
            ) : totalCount === 0 ? (
              <AppEmptyState
                title={
                  items.length === 0 && laundryServices.length === 0
                    ? 'No offerings yet'
                    : availabilityFilter === 'combos'
                      ? 'No combos yet'
                      : 'No matching offerings'
                }
                description={
                  items.length === 0 && laundryServices.length === 0
                    ? 'Tap + Create to publish your first item or service.'
                    : 'Try adjusting your search or filter.'
                }
              />
            ) : (
              <>
                {filteredCatalogItems.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => router.push(`/products/${item.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${item.name}`}
                  >
                    <MerchantItemRow
                      id={item.id}
                      name={item.name}
                      imageUrl={resolveMerchantMediaUrl(item.imageUrl ?? item.images?.[0]?.url)}
                      price={
                        item.basePrice !== undefined && item.basePrice !== null
                          ? item.basePrice
                          : ((item.pricePaise ?? 0) / 100).toFixed(2)
                      }
                      compareAtPrice={item.compareAtPrice ?? null}
                      stock={item.quantityOnHand ?? item.stockQuantity ?? 0}
                      isAvailable={item.isAvailable ?? true}
                      isCombo={Boolean(item.isCombo)}
                      comboItemsCount={item.comboItems?.length}
                      comboSummary={formatComboSummary(item.comboItems)}
                      onToggleAvailability={async (id, next) => {
                        try {
                          await mobileMerchantApi.request(`/catalog/items/${id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isAvailable: next }),
                          });
                          setItems((prev) =>
                            prev.map((i) => (i.id === id ? { ...i, isAvailable: next } : i)),
                          );
                        } catch (err) {
                          showToast({
                            title: 'Update failed',
                            description:
                              err instanceof Error ? err.message : 'Unable to update item',
                            tone: 'danger',
                          });
                        }
                      }}
                    />
                  </Pressable>
                ))}

                {filteredLaundryServices.map((svc) => (
                  <Pressable
                    key={`laundry-${svc.id}`}
                    onPress={() => router.push('/laundry' as never)}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${svc.name}`}
                  >
                    <MerchantItemRow
                      id={svc.id}
                      name={svc.name}
                      price={String(svc.price ?? '0')}
                      stock={svc.estimatedHours ?? 24}
                      isAvailable={svc.isAvailable ?? true}
                      onToggleAvailability={async (id, next) => {
                        try {
                          await mobileMerchantApi.request(`/laundry/services/${id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isAvailable: next }),
                          });
                          setLaundryServices((prev) =>
                            prev.map((s) => (s.id === id ? { ...s, isAvailable: next } : s)),
                          );
                        } catch (err) {
                          showToast({
                            title: 'Update failed',
                            description:
                              err instanceof Error ? err.message : 'Unable to update service',
                            tone: 'danger',
                          });
                        }
                      }}
                    />
                  </Pressable>
                ))}
              </>
            )}
        </>
      </ScrollView>

      <BottomSheet
        visible={pickerOpen}
        title="Choose Service Vertical"
        onClose={() => setPickerOpen(false)}
      >
        <View className="gap-2">
          <Text className="text-xs text-muted">
            Select which vertical you want to add a new item or service to:
          </Text>
          {accessibleVerticals.map((vertical) => {
            const def = VERTICAL_REGISTRY[vertical];
            return (
              <Button
                key={vertical}
                variant="secondary"
                onPress={() => {
                  setPickerOpen(false);
                  setCreateVertical(vertical);
                  setCreateOpen(true);
                  setFormKey((prev) => prev + 1);
                }}
              >
                <Button.Label>{def.label}</Button.Label>
              </Button>
            );
          })}
        </View>
      </BottomSheet>
    </>
  );
}
