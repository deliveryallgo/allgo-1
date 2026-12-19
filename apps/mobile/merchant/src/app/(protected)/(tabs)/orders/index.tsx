import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Chip } from 'heroui-native';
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
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../../lib/auth';
import { useMerchantEventsStream } from '../../../../lib/events-stream';
import { executeOrQueueTransition, useOfflineOutbox } from '../../../../lib/offline-outbox';
import { useSession } from '../../../../store/session';

type OrderFilter = 'all' | 'new' | 'preparing' | 'ready' | 'completed' | 'cancelled';

interface MerchantOrderSummary extends OrderSummary {
  bundleId?: string | null;
  bundleStopIndex?: number | null;
  bundleTotalStops?: number | null;
  bundle?: {
    id: string;
    bundleNumber?: string | null;
    status?: string | null;
  } | null;
}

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
  const [orders, setOrders] = useState<MerchantOrderSummary[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrderFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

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
    setLoadError(null);
    try {
      const sid = await resolveStoreId();
      if (!sid) {
        setOrders([]);
        return;
      }
      const list = await mobileMerchantApi.request<MerchantOrderSummary[]>(`/orders/store/${sid}`);
      setOrders(list);
      if (list[0] && !selectedOrderId) {
        setSelectedOrderId(list[0].id);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch store orders';
      setLoadError(message);
      showToast({
        title: 'Failed to load orders',
        description: message,
        tone: 'danger',
      });
    }
  }, [resolveStoreId, selectedOrderId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadOrders().finally(() => setLoading(false));
  }, [loadOrders]);

  const { status: streamStatus } = useMerchantEventsStream({
    enabled: Boolean(storeId),
    entityTypes: ['order'],
    onEvent: () => {
      void loadOrders();
    },
    onReconnect: () => {
      void loadOrders();
    },
  });

  useLivePolling(loadOrders, 20_000, streamStatus !== 'connected');

  const {
    pendingCount: outboxPendingCount,
    failedCount: outboxFailedCount,
    isReplaying: outboxReplaying,
    replayNow,
  } = useOfflineOutbox((replayedCount) => {
    showToast({
      title: 'Offline order updates synced',
      description: `Replayed ${replayedCount} queued update${replayedCount === 1 ? '' : 's'}.`,
      tone: 'success',
    });
    void loadOrders();
  });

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
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadError && orders.length === 0) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unable to load orders"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadOrders().finally(() => setLoading(false));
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
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadOrders();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader
        roleLabel="Merchant Partner"
        subtitle="LIVE INCOMING ORDERS"
        rightSlot={
          <Chip
            size="sm"
            variant="soft"
            color={streamStatus === 'connected' ? 'success' : 'warning'}
          >
            <Chip.Label>{streamStatus === 'connected' ? 'Live' : 'Syncing'}</Chip.Label>
          </Chip>
        }
      />
      {outboxPendingCount > 0 || outboxFailedCount > 0 ? (
        <Card className="flex-row items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-3">
          <View className="flex-1 gap-0.5">
            <Text className="text-xs font-bold text-foreground">
              {outboxPendingCount > 0
                ? `${outboxPendingCount} offline order update${outboxPendingCount === 1 ? '' : 's'} queued`
                : `${outboxFailedCount} update${outboxFailedCount === 1 ? '' : 's'} failed to sync`}
            </Text>
            <Text className="text-[11px] text-muted">
              Queued updates replay automatically on reconnect.
            </Text>
          </View>
          {outboxPendingCount > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              isDisabled={outboxReplaying}
              onPress={() => void replayNow()}
            >
              <Button.Label>{outboxReplaying ? 'Syncing…' : 'Sync Now'}</Button.Label>
            </Button>
          ) : null}
        </Card>
      ) : null}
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
              const result = await executeOrQueueTransition({
                entityType: 'order',
                entityId: selectedOrder.id,
                endpoint: `/orders/${selectedOrder.id}/status`,
                method: 'PATCH',
                body: { status: nextStatus },
              });
              if (result.queued) {
                setOrders((prev) =>
                  prev.map((item) =>
                    item.id === selectedOrder.id ? { ...item, status: nextStatus } : item,
                  ),
                );
                showToast({
                  title: 'Queued offline',
                  description: `Order transition to ${nextStatus} will sync automatically when online.`,
                  tone: 'info',
                });
                return;
              }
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
          <View key={order.id} className="gap-1.5">
            {order.bundleId ? (
              <View className="flex-row items-center gap-2 px-1">
                <Chip size="sm" variant="secondary" color="accent">
                  <Chip.Label>OneGo Bundle</Chip.Label>
                </Chip>
                {typeof order.bundleStopIndex === 'number' ? (
                  <Text className="text-xs font-medium text-muted">
                    Stop {order.bundleStopIndex + 1}
                    {typeof order.bundleTotalStops === 'number'
                      ? ` of ${order.bundleTotalStops}`
                      : ''}
                  </Text>
                ) : order.bundle?.bundleNumber ? (
                  <Text className="text-xs font-medium text-muted">
                    #{order.bundle.bundleNumber}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <OrderCard
              order={order}
              onSelect={(id) => {
                setSelectedOrderId(id);
                router.push(`/orders/${id}` as never);
              }}
            />
          </View>
        ))
      )}
    </ScrollView>
  );
}
