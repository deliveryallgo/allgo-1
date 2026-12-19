import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Card, Input } from 'heroui-native';
import {
  AppEmptyState,
  ItemForm,
  MerchantItemRow,
  SearchBar,
  isGroceryStoreBusinessType,
  useToast,
  type ComboItemInput,
  type ExistingStoreItemOption,
  AppLoader,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../../lib/auth';
import { useSession } from '../../../../store/session';

interface MerchantCatalogItem {
  id: string;
  name: string;
  basePrice?: string | number;
  pricePaise?: number;
  compareAtPrice?: string | number | null;
  quantityOnHand?: number | null;
  stockQuantity?: number;
  isAvailable?: boolean;
  isCombo?: boolean;
  comboItems?: ComboItemInput[];
}

interface MerchantStoreSummary {
  id: string;
  name?: string;
  businessType?: string | null;
}

type CatalogFilter = 'all' | 'available' | 'unavailable' | 'combos';

function isValidHttpsUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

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
  const { identity, refreshIdentity } = useSession();
  const initialMembership = identity?.merchantMemberships[0] as
    { storeId?: string | null; businessType?: string | null } | undefined;
  const [storeId, setStoreId] = useState<string | null>(initialMembership?.storeId ?? null);
  const [storeBusinessType, setStoreBusinessType] = useState<string | null>(
    initialMembership?.businessType ?? null,
  );
  const storeIdRef = useRef<string | null>(storeId);
  storeIdRef.current = storeId;
  const storeBusinessTypeRef = useRef<string | null>(storeBusinessType);
  storeBusinessTypeRef.current = storeBusinessType;
  const storeDetailsLoadedRef = useRef(false);

  const [items, setItems] = useState<MerchantCatalogItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<CatalogFilter>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [productImageUrl, setProductImageUrl] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);
  const [creatingItem, setCreatingItem] = useState(false);
  const [formKey, setFormKey] = useState(0);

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
      let sid = storeIdRef.current ?? membership?.storeId ?? null;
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
        return;
      }
      const list = await mobileMerchantApi.request<MerchantCatalogItem[]>(
        `/catalog/stores/${sid}/items`,
      );
      setItems(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch items';
      setLoadError(msg);
      showToast({
        title: 'Failed to load catalog',
        description: msg,
        tone: 'danger',
      });
    }
  }, [identity, refreshIdentity, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadItems().finally(() => setLoading(false));
  }, [loadItems]);

  const isGroceryStore = isGroceryStoreBusinessType(storeBusinessType);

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

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (q && !item.name.toLowerCase().includes(q)) return false;
      const available = item.isAvailable ?? true;
      if (availabilityFilter === 'available' && !available) return false;
      if (availabilityFilter === 'unavailable' && available) return false;
      if (availabilityFilter === 'combos' && !item.isCombo) return false;
      return true;
    });
  }, [availabilityFilter, items, searchQuery]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-5 p-4 pb-8">
      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <View className="flex-row items-start justify-between gap-2">
            <View className="flex-1 gap-0.5">
              <Text className="text-lg font-semibold text-foreground">
                {isGroceryStore ? 'Add Item or Grocery Combo' : 'Add Catalog Item'}
              </Text>
              <Text className="text-xs text-muted">
                {isGroceryStore
                  ? 'Add a single grocery item or bundle store items into a Grocery Combo pack.'
                  : 'Add a new item with pricing, stock, and a product image.'}
              </Text>
            </View>
            {isGroceryStore ? (
              <View className="rounded-full border border-accent/30 bg-accent/10 px-3 py-1">
                <Text className="text-[11px] font-bold text-accent">Grocery Mode</Text>
              </View>
            ) : null}
          </View>

          <View className="gap-2">
            <Input
              value={productImageUrl}
              onChangeText={(text) => {
                setProductImageUrl(text);
                if (imageError) setImageError(null);
              }}
              placeholder="Product image URL (required, https://...)"
              autoCapitalize="none"
              keyboardType="url"
            />
            {isValidHttpsUrl(productImageUrl) ? (
              <Image
                source={{ uri: productImageUrl.trim() }}
                accessibilityLabel="New item image preview"
                className="h-28 w-full rounded-2xl border border-border bg-background"
                resizeMode="cover"
              />
            ) : null}
            {imageError ? <Text className="text-xs text-danger">{imageError}</Text> : null}
          </View>

          <ItemForm
            key={formKey}
            storeBusinessType={storeBusinessType}
            existingStoreItems={existingStoreItems}
            enableComboMode={isGroceryStore}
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
              if (!isValidHttpsUrl(img)) {
                const msg = 'A valid https:// product image URL is required.';
                setImageError(msg);
                showToast({ title: 'Product image required', description: msg, tone: 'danger' });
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
                await mobileMerchantApi.request('/catalog/items', {
                  method: 'POST',
                  body: JSON.stringify({
                    storeId,
                    name: values.name,
                    description: values.description || undefined,
                    itemType: values.itemType,
                    imageUrl: img,
                    basePrice: values.price,
                    stockQuantity: values.stockQuantity,
                    ...(values.compareAtPrice !== undefined
                      ? { compareAtPrice: values.compareAtPrice }
                      : {}),
                    isCombo: Boolean(values.isCombo),
                    ...(values.isCombo ? { comboItems: values.comboItems ?? [] } : {}),
                  }),
                });
                setProductImageUrl('');
                setFormKey((prev) => prev + 1);
                showToast({
                  title: values.isCombo ? 'Grocery combo created' : 'Item created',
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

      <Text className="text-lg font-semibold text-foreground">Catalog Items</Text>
      <SearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Search catalog items..."
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="flex-row gap-2">
          {(
            [
              { key: 'all', label: `All (${items.length})` },
              { key: 'available', label: 'Available' },
              { key: 'unavailable', label: 'Unavailable' },
              { key: 'combos', label: `Combos (${comboCount})` },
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
                  className={`text-xs font-semibold ${active ? 'text-white' : 'text-foreground'}`}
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
      ) : filteredItems.length === 0 ? (
        <AppEmptyState
          title={
            items.length === 0
              ? 'No items yet'
              : availabilityFilter === 'combos'
                ? 'No combos yet'
                : 'No matching items'
          }
          description={
            items.length === 0
              ? 'Add your first item above.'
              : availabilityFilter === 'combos'
                ? 'Switch to Grocery Combo mode above to bundle items into a value pack.'
                : 'Try adjusting your search or filter.'
          }
        />
      ) : (
        filteredItems.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => router.push(`/products/${item.id}`)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${item.name}`}
          >
            <MerchantItemRow
              id={item.id}
              name={item.name}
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
                    description: err instanceof Error ? err.message : 'Unable to update item',
                    tone: 'danger',
                  });
                }
              }}
            />
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}
