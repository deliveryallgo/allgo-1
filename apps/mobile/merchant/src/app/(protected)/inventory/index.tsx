import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { Button } from 'heroui-native';
import { AppEmptyState, SearchBar, StockAdjuster, useToast } from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface InventoryItem {
  id: string;
  name: string;
  quantityOnHand?: number | null;
  stockQuantity?: number;
}

export default function MerchantInventoryScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock'>(
    'all',
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadInventory = useCallback(async () => {
    setError(null);
    try {
      const me = identity ?? (await refreshIdentity());
      const membership = me?.merchantMemberships[0] as
        | { storeId?: string; merchantAccountId?: string; merchantId?: string }
        | undefined;
      let sid = membership?.storeId ?? null;
      if (!sid) {
        const accountId = membership?.merchantAccountId ?? membership?.merchantId;
        if (accountId) {
          const stores = await mobileMerchantApi.request<Array<{ id: string }>>(
            `/merchants/${accountId}/stores`,
          );
          sid = stores[0]?.id ?? null;
        }
      }
      if (!sid) {
        setItems([]);
        return;
      }
      const list = await mobileMerchantApi.request<InventoryItem[]>(
        `/catalog/stores/${sid}/items`,
      );
      setItems(list);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch inventory';
      setError(message);
      showToast({
        title: 'Failed to load inventory',
        description: message,
        tone: 'danger',
      });
    }
  }, [identity, refreshIdentity, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadInventory().finally(() => setLoading(false));
  }, [loadInventory]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (q && !item.name.toLowerCase().includes(q)) return false;
      const qty = item.quantityOnHand ?? item.stockQuantity ?? 0;
      if (stockFilter === 'out_of_stock' && qty > 0) return false;
      if (stockFilter === 'low_stock' && (qty <= 0 || qty > 5)) return false;
      if (stockFilter === 'in_stock' && qty <= 5) return false;
      return true;
    });
  }, [items, searchQuery, stockFilter]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (error) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Failed to load inventory"
          description={error}
          action={
            <Button
              size="sm"
              className="rounded-full"
              onPress={() => {
                setLoading(true);
                void loadInventory().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-8">
      <Text className="text-lg font-semibold text-foreground">Inventory Stock</Text>
      <SearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Search inventory items..."
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="flex-row gap-2">
          {(
            [
              { key: 'all', label: 'All' },
              { key: 'in_stock', label: 'In Stock' },
              { key: 'low_stock', label: 'Low Stock' },
              { key: 'out_of_stock', label: 'Out of Stock' },
            ] as const
          ).map((chip) => {
            const active = stockFilter === chip.key;
            return (
              <Pressable
                key={chip.key}
                onPress={() => setStockFilter(chip.key)}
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

      {filteredItems.length === 0 ? (
        <AppEmptyState
          title={items.length === 0 ? 'No inventory items' : 'No matching items'}
          description={
            items.length === 0
              ? 'Add catalog items first.'
              : 'Try adjusting your search or stock filter.'
          }
        />
      ) : (
        filteredItems.map((item) => (
          <StockAdjuster
            key={item.id}
            itemName={item.name}
            currentStock={item.quantityOnHand ?? item.stockQuantity ?? 0}
            onAdjust={async (delta) => {
              const current = item.quantityOnHand ?? item.stockQuantity ?? 0;
              const nextQty = Math.max(0, current + delta);
              try {
                const updated = await mobileMerchantApi.request<{ quantityOnHand?: number }>(
                  `/catalog/items/${item.id}/inventory`,
                  {
                    method: 'PATCH',
                    body: JSON.stringify({
                      delta,
                      reason: delta >= 0 ? 'restock' : 'adjustment',
                    }),
                  },
                );
                const resolvedQty = updated?.quantityOnHand ?? nextQty;
                setItems((prev) =>
                  prev.map((i) =>
                    i.id === item.id
                      ? { ...i, quantityOnHand: resolvedQty, stockQuantity: resolvedQty }
                      : i,
                  ),
                );
              } catch (err) {
                showToast({
                  title: 'Stock update failed',
                  description: err instanceof Error ? err.message : 'Unable to adjust stock',
                  tone: 'danger',
                });
              }
            }}
          />
        ))
      )}
    </ScrollView>
  );
}
