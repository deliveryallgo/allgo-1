import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { OrderSummary } from '@org/types';
import {
  AppEmptyState,
  BrandHeader,
  OrderActionBar,
  OrderCard,
  SearchBar,
  SegmentedControl,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../../lib/auth';
import { useSession } from '../../../../store/session';

type OrderFilter = 'all' | 'new' | 'preparing' | 'ready' | 'completed' | 'cancelled';

const ORDER_FILTER_OPTIONS: Array<{ value: OrderFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'new', label: 'New' },
  { value: 'preparing', label: 'Preparing' },
  { value: 'ready', label: 'Ready' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
];

export default function MerchantOrdersScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [storeId, setStoreId] = useState<string | null>(
    (identity?.merchantMemberships[0] as { storeId?: string } | undefined)?.storeId ?? null,
  );
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrderFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const resolveStoreId = useCallback(async () => {
    if (storeId) return storeId;
    const me = identity ?? (await refreshIdentity());
    const membership = me?.merchantMemberships[0] as
      | { storeId?: string; merchantAccountId?: string; merchantId?: string }
      | undefined;
    if (membership?.storeId) {
      setStoreId(membership.storeId);
      return membership.storeId;
    }
    const accountId = membership?.merchantAccountId ?? membership?.merchantId;
    if (!accountId) return null;
    const stores = await mobileMerchantApi.request<Array<{ id: string }>>(
      `/merchants/${accountId}/stores`,
    );
    const firstId = stores[0]?.id ?? null;
    setStoreId(firstId);
    return firstId;
  }, [identity, refreshIdentity, storeId]);

  const loadOrders = useCallback(async () => {
    try {
      const sid = await resolveStoreId();
      if (!sid) {
        setOrders([]);
        return;
      }
      const list = await mobileMerchantApi.request<OrderSummary[]>(`/orders/store/${sid}`);
      setOrders(list);
      if (list[0] && !selectedOrderId) {
        setSelectedOrderId(list[0].id);
      }
    } catch (err) {
      showToast({
        title: 'Failed to load orders',
        description: err instanceof Error ? err.message : 'Unable to fetch store orders',
        tone: 'danger',
      });
    }
  }, [resolveStoreId, selectedOrderId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadOrders().finally(() => setLoading(false));
  }, [loadOrders]);

  useLivePolling(loadOrders, 8_000, true);

  const selectedOrder = orders.find((o) => o.id === selectedOrderId) ?? null;

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((order) => {
      if (q) {
        const matchesNumber = order.orderNumber.toLowerCase().includes(q);
        const matchesId = order.id.toLowerCase().includes(q);
        if (!matchesNumber && !matchesId) return false;
      }

      switch (statusFilter) {
        case 'new':
          return order.status === 'confirmed';
        case 'preparing':
          return order.status === 'merchant_accepted' || order.status === 'preparing';
        case 'ready':
          return (
            order.status === 'ready_for_pickup' ||
            order.status === 'picked_up' ||
            order.status === 'in_transit'
          );
        case 'completed':
          return order.status === 'delivered';
        case 'cancelled':
          return (
            order.status === 'cancelled' ||
            order.status === 'failed_delivery' ||
            order.status === 'refunded'
          );
        case 'all':
        default:
          return true;
      }
    });
  }, [orders, searchQuery, statusFilter]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadOrders();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader roleLabel="Merchant Partner" subtitle="LIVE INCOMING ORDERS" />
      <Text className="text-lg font-bold text-foreground">Live Store Orders</Text>
      <SearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Search by order #..."
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <SegmentedControl
          options={ORDER_FILTER_OPTIONS}
          value={statusFilter}
          onChange={setStatusFilter}
        />
      </ScrollView>
      {selectedOrder ? (
        <OrderActionBar
          status={selectedOrder.status}
          onTransition={async (nextStatus) => {
            try {
              await mobileMerchantApi.request(`/orders/${selectedOrder.id}/status`, {
                method: 'PATCH',
                body: JSON.stringify({ status: nextStatus }),
              });
              showToast({ title: `Order updated to ${nextStatus}`, tone: 'success' });
              await loadOrders();
            } catch (err) {
              showToast({
                title: 'Status update failed',
                description: err instanceof Error ? err.message : 'Unable to update order',
                tone: 'danger',
              });
            }
          }}
        />
      ) : null}

      {filteredOrders.length === 0 ? (
        <AppEmptyState
          title={orders.length === 0 ? 'No orders yet' : 'No matching orders'}
          description={
            orders.length === 0
              ? 'Incoming store orders will appear here.'
              : 'Try a different search or status filter.'
          }
        />
      ) : (
        filteredOrders.map((order) => (
          <OrderCard
            key={order.id}
            order={order}
            onSelect={(id) => {
              setSelectedOrderId(id);
              router.push(`/orders/${id}` as never);
            }}
          />
        ))
      )}
    </ScrollView>
  );
}
