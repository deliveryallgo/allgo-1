import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Input } from 'heroui-native';
import { AppEmptyState, ItemForm, MerchantItemRow, SearchBar, useToast } from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../../lib/auth';
import { useSession } from '../../../../store/session';

interface MerchantCatalogItem {
  id: string;
  name: string;
  basePrice?: string | number;
  pricePaise?: number;
  quantityOnHand?: number | null;
  stockQuantity?: number;
  isAvailable?: boolean;
}

export default function MerchantProductsScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [storeId, setStoreId] = useState<string | null>(
    (identity?.merchantMemberships[0] as { storeId?: string } | undefined)?.storeId ?? null,
  );
  const [items, setItems] = useState<MerchantCatalogItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'available' | 'unavailable'>(
    'all',
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [productImageUrl, setProductImageUrl] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);

  const loadItems = useCallback(async () => {
    try {
      setLoadError(null);
      let sid = storeId;
      if (!sid) {
        const me = identity ?? (await refreshIdentity());
        const membership = me?.merchantMemberships[0] as
          | { storeId?: string; merchantAccountId?: string; merchantId?: string }
          | undefined;
        sid = membership?.storeId ?? null;
        if (!sid) {
          const accountId = membership?.merchantAccountId ?? membership?.merchantId;
          if (accountId) {
            const stores = await mobileMerchantApi.request<Array<{ id: string }>>(
              `/merchants/${accountId}/stores`,
            );
            sid = stores[0]?.id ?? null;
          }
        }
        setStoreId(sid);
      }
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
  }, [identity, refreshIdentity, showToast, storeId]);

  useEffect(() => {
    setLoading(true);
    void loadItems().finally(() => setLoading(false));
  }, [loadItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (q && !item.name.toLowerCase().includes(q)) return false;
      const available = item.isAvailable ?? true;
      if (availabilityFilter === 'available' && !available) return false;
      if (availabilityFilter === 'unavailable' && available) return false;
      return true;
    });
  }, [availabilityFilter, items, searchQuery]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-5 p-4 pb-8">
      <Text className="text-lg font-semibold text-foreground">Add Catalog Item</Text>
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
        {imageError ? <Text className="text-xs text-danger">{imageError}</Text> : null}
      </View>
      <ItemForm
        onSubmit={async (values) => {
          if (!storeId) return;
          const img = productImageUrl.trim();
          if (!img.startsWith('https://')) {
            const msg = 'A valid https:// product image URL is required.';
            setImageError(msg);
            showToast({ title: 'Product image required', description: msg, tone: 'danger' });
            return;
          }
          setImageError(null);
          try {
            await mobileMerchantApi.request('/catalog/items', {
              method: 'POST',
              body: JSON.stringify({ ...values, storeId, imageUrl: img }),
            });
            setProductImageUrl('');
            showToast({ title: 'Item created', tone: 'success' });
            await loadItems();
          } catch (err) {
            showToast({
              title: 'Create failed',
              description: err instanceof Error ? err.message : 'Unable to create item',
              tone: 'danger',
            });
          }
        }}
      />

      <Text className="text-lg font-semibold text-foreground">Catalog Items</Text>
      <SearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Search catalog items..."
      />
      <View className="flex-row gap-2">
        {(
          [
            { key: 'all', label: 'All' },
            { key: 'available', label: 'Available' },
            { key: 'unavailable', label: 'Unavailable' },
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
              <Text className={`text-xs font-semibold ${active ? 'text-white' : 'text-foreground'}`}>
                {chip.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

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
          title={items.length === 0 ? 'No items yet' : 'No matching items'}
          description={
            items.length === 0
              ? 'Add your first item above.'
              : 'Try adjusting your search or availability filter.'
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
              stock={item.quantityOnHand ?? item.stockQuantity ?? 0}
              isAvailable={item.isAvailable ?? true}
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
