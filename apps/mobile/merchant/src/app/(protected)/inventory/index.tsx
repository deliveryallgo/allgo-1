import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Input } from 'heroui-native';
import { AppEmptyState, BottomSheet, SearchBar, StockAdjuster, useToast } from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface InventoryItem {
  id: string;
  name: string;
  sku?: string | null;
  basePrice?: string | number | null;
  mrp?: string | number | null;
  unitLabel?: string | null;
  brandName?: string | null;
  discountPercent?: number;
  isAvailable?: boolean;
  quantityOnHand?: number | null;
  stockQuantity?: number;
}

interface StoreOrderItemRow {
  id: string;
  catalogItemId?: string | null;
  itemNameSnapshot?: string;
  name?: string;
  quantity: number;
  unitPrice: string | number;
  lineTotal?: string | number;
}

interface StoreOrderRow {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus?: string;
  items?: StoreOrderItemRow[];
}

interface BulkImportRow {
  sku: string;
  name?: string;
  basePrice: number;
  mrp?: number | null;
  unitLabel?: string | null;
  stockQuantity?: number;
}

function parseBulkImportPayload(raw: string): { items: BulkImportRow[]; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { items: [], error: 'Paste CSV rows or a JSON array to import.' };
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0) {
        return { items: [], error: 'JSON must be a non-empty array of items.' };
      }
      const items: BulkImportRow[] = [];
      for (const row of parsed) {
        if (!row || typeof row !== 'object') {
          return { items: [], error: 'Each JSON entry must be an object.' };
        }
        const obj = row as Record<string, unknown>;
        const sku = String(obj.sku ?? '').trim();
        const basePrice = Number(obj.basePrice ?? obj.price);
        if (!sku || !Number.isFinite(basePrice) || basePrice < 0) {
          return { items: [], error: 'Every row requires a valid sku and non-negative basePrice.' };
        }
        const mrpVal =
          obj.mrp !== undefined && obj.mrp !== null && obj.mrp !== '' ? Number(obj.mrp) : undefined;
        const stockVal =
          obj.stockQuantity !== undefined && obj.stockQuantity !== null && obj.stockQuantity !== ''
            ? Number(obj.stockQuantity)
            : obj.stock !== undefined && obj.stock !== null && obj.stock !== ''
              ? Number(obj.stock)
              : undefined;
        items.push({
          sku,
          ...(obj.name ? { name: String(obj.name).trim() } : {}),
          basePrice,
          ...(mrpVal !== undefined && Number.isFinite(mrpVal) && mrpVal >= 0
            ? { mrp: mrpVal }
            : {}),
          ...(obj.unitLabel ? { unitLabel: String(obj.unitLabel).trim() } : {}),
          ...(stockVal !== undefined && Number.isInteger(stockVal) && stockVal >= 0
            ? { stockQuantity: stockVal }
            : {}),
        });
      }
      return { items };
    } catch {
      return { items: [], error: 'Invalid JSON syntax.' };
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const items: BulkImportRow[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const cols = lines[idx]!.split(',').map((c) => c.trim());
    if (idx === 0 && cols[0]?.toLowerCase() === 'sku') {
      continue;
    }
    if (cols.length < 3) {
      return {
        items: [],
        error: `Line ${idx + 1}: expected sku,name,price[,mrp,unitLabel,stock]`,
      };
    }
    const sku = cols[0] ?? '';
    const name = cols[1] ?? '';
    const basePrice = Number.parseFloat(cols[2] ?? '');
    if (!sku || !Number.isFinite(basePrice) || basePrice < 0) {
      return { items: [], error: `Line ${idx + 1}: invalid sku or price` };
    }
    const mrpRaw = cols[3] ? Number.parseFloat(cols[3]) : Number.NaN;
    const unitLabel = cols[4] ? cols[4] : undefined;
    const stockRaw = cols[5] ? Number.parseInt(cols[5], 10) : Number.NaN;
    items.push({
      sku,
      ...(name ? { name } : {}),
      basePrice,
      ...(Number.isFinite(mrpRaw) && mrpRaw >= 0 ? { mrp: mrpRaw } : {}),
      ...(unitLabel ? { unitLabel } : {}),
      ...(Number.isInteger(stockRaw) && stockRaw >= 0 ? { stockQuantity: stockRaw } : {}),
    });
  }
  if (items.length === 0) {
    return { items: [], error: 'No data rows found.' };
  }
  return { items };
}

export default function MerchantInventoryScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [storeId, setStoreId] = useState<string | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock'>(
    'all',
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editMrp, setEditMrp] = useState('');
  const [editUnitLabel, setEditUnitLabel] = useState('');
  const [editBrandName, setEditBrandName] = useState('');
  const [editSku, setEditSku] = useState('');
  const [savingItem, setSavingItem] = useState(false);

  const [bulkSheetOpen, setBulkSheetOpen] = useState(false);
  const [bulkInput, setBulkInput] = useState(
    'sku,name,price,mrp,unitLabel,stock\nMILK-500,Fresh Toned Milk,32,35,500 ml,40',
  );
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  const [subSheetOpen, setSubSheetOpen] = useState(false);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [activeOrders, setActiveOrders] = useState<StoreOrderRow[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedOrderItems, setSelectedOrderItems] = useState<StoreOrderItemRow[]>([]);
  const [selectedOrderItemId, setSelectedOrderItemId] = useState<string | null>(null);
  const [subAction, setSubAction] = useState<'substitute' | 'remove'>('substitute');
  const [substituteCatalogItemId, setSubstituteCatalogItemId] = useState<string | null>(null);
  const [substituteQuantity, setSubstituteQuantity] = useState('1');
  const [subReason, setSubReason] = useState('');
  const [subSubmitting, setSubSubmitting] = useState(false);

  const loadInventory = useCallback(async () => {
    setError(null);
    try {
      const me = identity ?? (await refreshIdentity());
      const membership = me?.merchantMemberships[0] as
        { storeId?: string; merchantAccountId?: string; merchantId?: string } | undefined;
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
      setStoreId(sid);
      if (!sid) {
        setItems([]);
        return;
      }
      const list = await mobileMerchantApi
        .request<InventoryItem[]>(`/catalog/stores/${sid}/inventory`)
        .catch(() => mobileMerchantApi.request<InventoryItem[]>(`/catalog/stores/${sid}/items`));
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
      if (
        q &&
        !`${item.name} ${item.sku ?? ''} ${item.brandName ?? ''}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      const qty = item.quantityOnHand ?? item.stockQuantity ?? 0;
      if (stockFilter === 'out_of_stock' && qty > 0) return false;
      if (stockFilter === 'low_stock' && (qty <= 0 || qty > 5)) return false;
      if (stockFilter === 'in_stock' && qty <= 5) return false;
      return true;
    });
  }, [items, searchQuery, stockFilter]);

  const parsedBulk = useMemo(() => parseBulkImportPayload(bulkInput), [bulkInput]);

  const openEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setEditPrice(
      item.basePrice !== undefined && item.basePrice !== null ? String(item.basePrice) : '',
    );
    setEditMrp(item.mrp !== undefined && item.mrp !== null ? String(item.mrp) : '');
    setEditUnitLabel(item.unitLabel ?? '');
    setEditBrandName(item.brandName ?? '');
    setEditSku(item.sku ?? '');
  };

  const handleSaveItemMeta = async () => {
    if (!editingItem || savingItem) return;
    const basePrice = Number.parseFloat(editPrice);
    if (!Number.isFinite(basePrice) || basePrice < 0) {
      showToast({ title: 'Enter a valid selling price', tone: 'warning' });
      return;
    }
    const mrpVal = editMrp.trim() ? Number.parseFloat(editMrp) : null;
    if (editMrp.trim() && (!Number.isFinite(mrpVal) || (mrpVal ?? 0) < 0)) {
      showToast({ title: 'Enter a valid MRP', tone: 'warning' });
      return;
    }
    setSavingItem(true);
    try {
      await mobileMerchantApi.request(`/catalog/items/${editingItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          basePrice,
          mrp: mrpVal,
          unitLabel: editUnitLabel.trim() || null,
          brandName: editBrandName.trim() || null,
          sku: editSku.trim() || null,
        }),
      });
      setEditingItem(null);
      showToast({ title: 'Item details updated', tone: 'success' });
      await loadInventory();
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to save item details',
        tone: 'danger',
      });
    } finally {
      setSavingItem(false);
    }
  };

  const handleBulkImport = async () => {
    if (!storeId || bulkSubmitting) return;
    if (parsedBulk.error || parsedBulk.items.length === 0) {
      showToast({
        title: 'Invalid bulk import data',
        description: parsedBulk.error ?? 'Add at least one row.',
        tone: 'warning',
      });
      return;
    }
    setBulkSubmitting(true);
    try {
      const res = await mobileMerchantApi.request<{
        createdCount: number;
        updatedCount: number;
        restockAlertsTriggered?: number;
      }>(`/catalog/stores/${storeId}/bulk-import`, {
        method: 'POST',
        body: JSON.stringify({ items: parsedBulk.items }),
      });
      setBulkSheetOpen(false);
      showToast({
        title: 'Bulk import complete',
        description: `Created ${res.createdCount}, updated ${res.updatedCount}${
          res.restockAlertsTriggered ? ` · ${res.restockAlertsTriggered} restock alert(s) sent` : ''
        }`,
        tone: 'success',
      });
      await loadInventory();
    } catch (err) {
      showToast({
        title: 'Bulk import failed',
        description: err instanceof Error ? err.message : 'Unable to import items',
        tone: 'danger',
      });
    } finally {
      setBulkSubmitting(false);
    }
  };

  const loadOrderItemsForSubstitution = async (orderId: string) => {
    setSelectedOrderId(orderId);
    setSelectedOrderItemId(null);
    try {
      const detail = await mobileMerchantApi.request<{ items?: StoreOrderItemRow[] }>(
        `/orders/${orderId}`,
      );
      const list = detail.items ?? [];
      setSelectedOrderItems(list);
      setSelectedOrderItemId(list[0]?.id ?? null);
      if (list[0]) {
        setSubstituteQuantity(String(list[0].quantity));
      }
    } catch (err) {
      showToast({
        title: 'Unable to load order items',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    }
  };

  const openSubstitutionSheet = async () => {
    if (!storeId) return;
    setSubSheetOpen(true);
    setOrdersLoading(true);
    try {
      const orders = await mobileMerchantApi.request<StoreOrderRow[]>(`/orders/store/${storeId}`);
      const active = orders.filter((o) =>
        ['confirmed', 'merchant_accepted', 'preparing', 'ready_for_pickup'].includes(o.status),
      );
      setActiveOrders(active);
      if (active[0]) {
        await loadOrderItemsForSubstitution(active[0].id);
      } else {
        setSelectedOrderId(null);
        setSelectedOrderItems([]);
        setSelectedOrderItemId(null);
      }
      const inStock = items.find((i) => (i.quantityOnHand ?? i.stockQuantity ?? 0) > 0);
      setSubstituteCatalogItemId(inStock?.id ?? null);
    } catch (err) {
      showToast({
        title: 'Unable to load active orders',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    } finally {
      setOrdersLoading(false);
    }
  };

  const handleSubmitSubstitution = async () => {
    if (!selectedOrderId || !selectedOrderItemId || subSubmitting) return;
    if (subAction === 'substitute' && !substituteCatalogItemId) {
      showToast({ title: 'Select a substitute item', tone: 'warning' });
      return;
    }
    const qty = Number.parseInt(substituteQuantity, 10);
    if (subAction === 'substitute' && (!Number.isInteger(qty) || qty < 1)) {
      showToast({ title: 'Enter a valid substitute quantity', tone: 'warning' });
      return;
    }
    setSubSubmitting(true);
    try {
      const res = await mobileMerchantApi.request<{ refundedAmount?: number }>(
        `/orders/${selectedOrderId}/items/${selectedOrderItemId}/substitute`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            action: subAction,
            ...(subAction === 'substitute' && substituteCatalogItemId
              ? { substituteCatalogItemId, substituteQuantity: qty }
              : {}),
            ...(subReason.trim() ? { reason: subReason.trim() } : {}),
          }),
        },
      );
      setSubSheetOpen(false);
      setSubReason('');
      showToast({
        title: subAction === 'remove' ? 'Item removed from order' : 'Item substituted',
        description:
          res.refundedAmount && res.refundedAmount > 0
            ? `₹${res.refundedAmount.toFixed(2)} refunded to customer wallet.`
            : 'Order total updated.',
        tone: 'success',
      });
      await loadInventory();
    } catch (err) {
      showToast({
        title: 'Substitution failed',
        description: err instanceof Error ? err.message : 'Unable to update order item',
        tone: 'danger',
      });
    } finally {
      setSubSubmitting(false);
    }
  };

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
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1" contentContainerClassName="gap-4 p-4 pb-8">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="text-lg font-semibold text-foreground">Inventory Stock</Text>
          {storeId ? (
            <View className="flex-row gap-2">
              <Button
                size="sm"
                variant="secondary"
                className="rounded-full"
                onPress={() => setBulkSheetOpen(true)}
              >
                <Button.Label>Bulk Import</Button.Label>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="rounded-full"
                onPress={() => void openSubstitutionSheet()}
              >
                <Button.Label>Substitute</Button.Label>
              </Button>
            </View>
          ) : null}
        </View>

        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search inventory items, SKU, or brand..."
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
                ? 'Add catalog items or use Bulk Import.'
                : 'Try adjusting your search or stock filter.'
            }
          />
        ) : (
          filteredItems.map((item) => (
            <View key={item.id} className="gap-2">
              <View className="flex-row items-center justify-between gap-2 px-1">
                <View className="flex-1 flex-row flex-wrap items-center gap-2">
                  {item.sku ? (
                    <Text className="text-[11px] font-semibold text-muted">SKU: {item.sku}</Text>
                  ) : null}
                  {item.unitLabel ? (
                    <Text className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent">
                      {item.unitLabel}
                    </Text>
                  ) : null}
                  {item.basePrice !== undefined && item.basePrice !== null ? (
                    <Text className="text-[11px] font-bold text-foreground">
                      ₹{item.basePrice}
                      {item.mrp ? ` (MRP ₹${item.mrp})` : ''}
                    </Text>
                  ) : null}
                </View>
                <Pressable onPress={() => openEditModal(item)} accessibilityRole="button">
                  <Text className="text-xs font-bold text-accent">Edit MRP / Unit</Text>
                </Pressable>
              </View>
              <StockAdjuster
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
            </View>
          ))
        )}
      </ScrollView>

      <BottomSheet
        visible={Boolean(editingItem)}
        title={editingItem ? `Edit ${editingItem.name}` : 'Edit Item'}
        onClose={() => setEditingItem(null)}
      >
        <View className="gap-3 pb-6">
          <Input value={editSku} onChangeText={setEditSku} placeholder="SKU (e.g. MILK-500)" />
          <Input
            value={editPrice}
            onChangeText={setEditPrice}
            keyboardType="decimal-pad"
            placeholder="Selling Price (INR)"
          />
          <Input
            value={editMrp}
            onChangeText={setEditMrp}
            keyboardType="decimal-pad"
            placeholder="MRP (INR, optional)"
          />
          <Input
            value={editUnitLabel}
            onChangeText={setEditUnitLabel}
            placeholder="Pack / Unit Label (e.g. 500 g, 1 L)"
          />
          <Input
            value={editBrandName}
            onChangeText={setEditBrandName}
            placeholder="Brand Name (optional)"
          />
          <Button
            className="rounded-full"
            isDisabled={savingItem}
            onPress={() => void handleSaveItemMeta()}
          >
            <Button.Label>{savingItem ? 'Saving...' : 'Save Changes'}</Button.Label>
          </Button>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={bulkSheetOpen}
        title="Bulk Import SKU / MRP / Stock"
        onClose={() => setBulkSheetOpen(false)}
      >
        <View className="gap-3 pb-6">
          <Text className="text-xs text-muted">
            Paste CSV (`sku,name,price,mrp,unitLabel,stock`) or a JSON array. Existing SKUs update
            in place; new SKUs require a name.
          </Text>
          <Input
            value={bulkInput}
            onChangeText={setBulkInput}
            multiline
            numberOfLines={6}
            className="min-h-32 rounded-xl border border-border bg-background p-3 text-xs text-foreground"
            placeholder="sku,name,price,mrp,unitLabel,stock"
          />
          {parsedBulk.error ? (
            <Text className="text-xs font-semibold text-danger">{parsedBulk.error}</Text>
          ) : (
            <Text className="text-xs font-semibold text-success">
              Ready to import {parsedBulk.items.length} item(s).
            </Text>
          )}
          <Button
            className="rounded-full"
            isDisabled={bulkSubmitting || Boolean(parsedBulk.error)}
            onPress={() => void handleBulkImport()}
          >
            <Button.Label>{bulkSubmitting ? 'Importing...' : 'Run Bulk Import'}</Button.Label>
          </Button>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={subSheetOpen}
        title="Order Item Substitution"
        onClose={() => setSubSheetOpen(false)}
      >
        <View className="gap-3 pb-6">
          {ordersLoading ? (
            <ActivityIndicator />
          ) : activeOrders.length === 0 ? (
            <Text className="text-sm text-muted">
              No active pre-dispatch orders found for this store.
            </Text>
          ) : (
            <>
              <Text className="text-xs font-bold text-muted uppercase">1. Select Order</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View className="flex-row gap-2">
                  {activeOrders.map((ord) => {
                    const active = ord.id === selectedOrderId;
                    return (
                      <Pressable
                        key={ord.id}
                        onPress={() => void loadOrderItemsForSubstitution(ord.id)}
                        className={`rounded-full border px-3 py-1.5 ${
                          active ? 'border-accent bg-accent' : 'border-border bg-surface'
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            active ? 'text-white' : 'text-foreground'
                          }`}
                        >
                          #{ord.orderNumber}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>

              <Text className="text-xs font-bold text-muted uppercase">2. Unavailable Item</Text>
              <View className="gap-1.5">
                {selectedOrderItems.map((oi) => {
                  const active = oi.id === selectedOrderItemId;
                  return (
                    <Pressable
                      key={oi.id}
                      onPress={() => {
                        setSelectedOrderItemId(oi.id);
                        setSubstituteQuantity(String(oi.quantity));
                      }}
                      className={`rounded-2xl border p-2.5 ${
                        active ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                      }`}
                    >
                      <Text className="text-xs font-bold text-foreground">
                        {oi.quantity}× {oi.itemNameSnapshot ?? oi.name ?? 'Item'} · ₹{oi.unitPrice}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View className="flex-row gap-2">
                {(['substitute', 'remove'] as const).map((mode) => {
                  const active = subAction === mode;
                  return (
                    <Pressable
                      key={mode}
                      onPress={() => setSubAction(mode)}
                      className={`flex-1 items-center rounded-full border py-2 ${
                        active ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                      }`}
                    >
                      <Text
                        className={`text-xs font-bold ${
                          active ? 'text-accent' : 'text-foreground'
                        }`}
                      >
                        {mode === 'substitute' ? 'Substitute Item' : 'Remove & Refund'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {subAction === 'substitute' ? (
                <>
                  <Text className="text-xs font-bold text-muted uppercase">
                    3. Replacement Item
                  </Text>
                  <ScrollView className="max-h-36">
                    <View className="gap-1.5">
                      {items
                        .filter((i) => (i.quantityOnHand ?? i.stockQuantity ?? 0) > 0)
                        .map((cand) => {
                          const active = cand.id === substituteCatalogItemId;
                          return (
                            <Pressable
                              key={cand.id}
                              onPress={() => setSubstituteCatalogItemId(cand.id)}
                              className={`rounded-2xl border p-2.5 ${
                                active ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                              }`}
                            >
                              <Text className="text-xs font-semibold text-foreground">
                                {cand.name}
                                {cand.unitLabel ? ` (${cand.unitLabel})` : ''} · ₹
                                {cand.basePrice ?? 0}
                              </Text>
                            </Pressable>
                          );
                        })}
                    </View>
                  </ScrollView>
                  <Input
                    value={substituteQuantity}
                    onChangeText={setSubstituteQuantity}
                    keyboardType="number-pad"
                    placeholder="Replacement quantity"
                  />
                </>
              ) : null}

              <Input
                value={subReason}
                onChangeText={setSubReason}
                placeholder="Reason (optional)"
              />

              <Button
                className="rounded-full"
                isDisabled={subSubmitting || !selectedOrderItemId}
                onPress={() => void handleSubmitSubstitution()}
              >
                <Button.Label>
                  {subSubmitting
                    ? 'Applying...'
                    : subAction === 'remove'
                      ? 'Remove & Issue Wallet Refund'
                      : 'Confirm Substitution'}
                </Button.Label>
              </Button>
            </>
          )}
        </View>
      </BottomSheet>
    </View>
  );
}
