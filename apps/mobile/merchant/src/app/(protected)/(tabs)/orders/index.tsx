import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Chip } from 'heroui-native';
import { ApiClientError } from '@org/api-client';
import {
  VERTICAL_REGISTRY,
  getOrderActionsForVertical,
  mapOrderTypeToMerchantVertical,
  type OrderStatus,
  type OrderType,
  type PaymentStatus,
  type StudioDashboardMode,
} from '@org/constants';
import type { OrderSummary } from '@org/types';
import {
  AppEmptyState,
  AppLoader,
  AppRefreshControl,
  BrandHeader,
  OrderActionBar,
  OrderCard,
  SearchBar,
  SegmentedControl,
  VerificationStatusBanner,
  useLivePolling,
  useToast,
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

interface LaundryBookingSummary {
  id: string;
  storeId: string;
  status: string;
  pickupDate?: string | null;
  pickupSlot?: string | null;
  totalAmount?: string | number | null;
  adjustedTotalAmount?: string | number | null;
  paymentStatus?: string | null;
  createdAt?: string;
}

type UnifiedQueueItem =
  | { kind: 'order'; id: string; sortDate: string; order: MerchantOrderSummary }
  | {
      kind: 'laundry';
      id: string;
      sortDate: string;
      booking: LaundryBookingSummary;
      cardOrder: OrderSummary;
    };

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
  const { identity, refreshIdentity, activeStore, activeMode, setActiveMode } = useSession();
  const [storeId, setStoreId] = useState<string | null>(
    activeStore?.id ??
      (identity?.merchantMemberships[0] as { storeId?: string } | undefined)?.storeId ??
      null,
  );
  const [orders, setOrders] = useState<MerchantOrderSummary[]>([]);
  const [laundryBookings, setLaundryBookings] = useState<LaundryBookingSummary[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrderFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const accessibleVerticals = useMemo(
    () => activeStore?.accessibleApprovedVerticals ?? [],
    [activeStore?.accessibleApprovedVerticals],
  );
  const pendingVerticals = useMemo(
    () => activeStore?.pendingVerticals ?? [],
    [activeStore?.pendingVerticals],
  );
  const hasStudioVerticals = Boolean(activeStore && activeStore.verticals.length > 0);
  const isLockedByKyc = hasStudioVerticals && accessibleVerticals.length === 0;
  const effectiveMode: StudioDashboardMode = activeMode ?? 'all';
  const includesLaundry =
    accessibleVerticals.includes('laundry') &&
    (effectiveMode === 'all' || effectiveMode === 'laundry');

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

  const resolveStoreId = useCallback(async () => {
    if (activeStore?.id) {
      setStoreId(activeStore.id);
      return activeStore.id;
    }
    if (storeId) return storeId;
    const me = identity ?? (await refreshIdentity());
    const membership = me?.merchantMemberships[0] as
      { storeId?: string; merchantAccountId?: string; merchantId?: string } | undefined;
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
  }, [activeStore?.id, identity, refreshIdentity, storeId]);

  const loadOrders = useCallback(async () => {
    setLoadError(null);
    try {
      const sid = await resolveStoreId();
      if (!sid) {
        setOrders([]);
        setLaundryBookings([]);
        return;
      }
      const shouldFetchLaundry = accessibleVerticals.includes('laundry');
      const [orderList, laundryList] = await Promise.all([
        mobileMerchantApi.request<MerchantOrderSummary[]>(`/orders/store/${sid}`),
        shouldFetchLaundry
          ? mobileMerchantApi
              .request<LaundryBookingSummary[]>(`/laundry/stores/${sid}/bookings`)
              .catch(() => [])
          : Promise.resolve([]),
      ]);
      setOrders(orderList);
      setLaundryBookings(laundryList);
      if (orderList[0] && !selectedOrderId) {
        setSelectedOrderId(orderList[0].id);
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
  }, [accessibleVerticals, resolveStoreId, selectedOrderId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadOrders().finally(() => setLoading(false));
  }, [loadOrders]);

  const { status: streamStatus } = useMerchantEventsStream({
    enabled: Boolean(storeId),
    entityTypes: ['order', 'laundry'],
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

  const filteredItems = useMemo<UnifiedQueueItem[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const orderEntries: UnifiedQueueItem[] = orders
      .filter((order) => {
        const mapped = mapOrderTypeToMerchantVertical(order.orderType);
        if (effectiveMode !== 'all') {
          if (mapped !== effectiveMode) return false;
        } else if (
          accessibleVerticals.length > 0 &&
          mapped &&
          !accessibleVerticals.includes(mapped)
        ) {
          return false;
        }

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
      })
      .map((order) => ({ kind: 'order', id: order.id, sortDate: order.createdAt, order }));

    const laundryEntries: UnifiedQueueItem[] = includesLaundry
      ? laundryBookings
          .filter((booking) => {
            if (q && !booking.id.toLowerCase().includes(q)) return false;
            switch (statusFilter) {
              case 'new':
                return booking.status === 'booking_placed';
              case 'preparing':
                return (
                  booking.status === 'accepted' ||
                  booking.status === 'picked_up' ||
                  booking.status === 'intake' ||
                  booking.status === 'processing'
                );
              case 'ready':
                return booking.status === 'ready' || booking.status === 'out_for_delivery';
              case 'completed':
                return booking.status === 'delivered';
              case 'cancelled':
                return booking.status === 'cancelled' || booking.status === 'rejected';
              case 'all':
              default:
                return true;
            }
          })
          .map((booking) => ({
            kind: 'laundry' as const,
            id: booking.id,
            sortDate: booking.createdAt ?? '',
            booking,
            cardOrder: {
              id: booking.id,
              orderNumber: booking.id.slice(0, 8).toUpperCase(),
              orderType: 'laundry' as OrderType,
              status: booking.status as OrderStatus,
              paymentStatus: (booking.paymentStatus ?? 'pending') as PaymentStatus,
              customerId: '',
              merchantAccountId: '',
              storeId: booking.storeId,
              subtotal: String(booking.totalAmount ?? '0'),
              deliveryFee: '0',
              taxAmount: '0',
              discountAmount: '0',
              totalAmount: String(booking.adjustedTotalAmount ?? booking.totalAmount ?? '0'),
              currency: 'INR',
              createdAt: booking.createdAt ?? '',
            },
          }))
      : [];

    // oxlint-disable-next-line unicorn/no-array-sort -- Hermes does not support Array.prototype.toSorted()
    return [...orderEntries, ...laundryEntries].sort((a, b) =>
      b.sortDate.localeCompare(a.sortDate),
    );
  }, [
    accessibleVerticals,
    effectiveMode,
    includesLaundry,
    laundryBookings,
    orders,
    searchQuery,
    statusFilter,
  ]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadError && orders.length === 0 && laundryBookings.length === 0) {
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

  const selectedActions = selectedOrder
    ? getOrderActionsForVertical(
        mapOrderTypeToMerchantVertical(selectedOrder.orderType),
        selectedOrder.status,
      )
    : undefined;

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
        roleLabel={
          effectiveMode !== 'all' ? VERTICAL_REGISTRY[effectiveMode].label : 'Merchant Studio'
        }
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

      {pendingVerticals.length > 0 ? (
        <VerificationStatusBanner
          status="pending"
          reason={`Pending mandatory KYC: ${pendingVerticals
            .map((v) => VERTICAL_REGISTRY[v].shortLabel)
            .join(', ')}`}
          actionLabel="Compliance Center"
          onAction={() => router.push('/verification' as never)}
        />
      ) : null}

      {modeSwitcherOptions.length > 1 ? (
        <SegmentedControl
          options={modeSwitcherOptions}
          value={effectiveMode}
          onChange={setActiveMode}
        />
      ) : null}

      {isLockedByKyc ? (
        <AppEmptyState
          title="Verification required"
          description="Approve mandatory KYC before receiving or fulfilling orders."
          action={
            <Button onPress={() => router.push('/verification' as never)}>
              <Button.Label>Open Compliance Center</Button.Label>
            </Button>
          }
        />
      ) : (
        <>
          <Text className="text-lg font-bold text-foreground">
            {effectiveMode !== 'all'
              ? `Live ${VERTICAL_REGISTRY[effectiveMode].shortLabel} Orders`
              : 'Live Store Orders'}
          </Text>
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
          {selectedOrder && effectiveMode !== 'laundry' ? (
            <OrderActionBar
              status={selectedOrder.status}
              actions={selectedActions}
              onTransition={async (nextStatus) => {
                try {
                  const result = await executeOrQueueTransition({
                    entityType: 'order',
                    entityId: selectedOrder.id,
                    endpoint: `/orders/${selectedOrder.id}/status`,
                    method: 'PATCH',
                    body: {
                      status: nextStatus,
                      ...(selectedOrder.version !== undefined
                        ? { expectedVersion: selectedOrder.version }
                        : {}),
                    },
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
                  if (err instanceof ApiClientError && err.statusCode === 409) {
                    showToast({
                      title: 'Order updated elsewhere',
                      description: 'Refreshing latest order status.',
                      tone: 'warning',
                    });
                    await loadOrders();
                    return;
                  }
                  showToast({
                    title: 'Status update failed',
                    description: err instanceof Error ? err.message : 'Unable to update order',
                    tone: 'danger',
                  });
                }
              }}
            />
          ) : null}

          {filteredItems.length === 0 ? (
            <AppEmptyState
              title={
                orders.length === 0 && laundryBookings.length === 0
                  ? 'No orders yet'
                  : 'No matching orders'
              }
              description={
                orders.length === 0 && laundryBookings.length === 0
                  ? 'Incoming store orders will appear here.'
                  : 'Try a different search or status filter.'
              }
            />
          ) : (
            filteredItems.map((entry) => {
              if (entry.kind === 'laundry') {
                const slotText = [entry.booking.pickupDate, entry.booking.pickupSlot]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <OrderCard
                    key={`laundry-${entry.id}`}
                    order={entry.cardOrder}
                    verticalLabel={effectiveMode === 'all' ? 'Laundry' : undefined}
                    subtitle={slotText ? `Pickup: ${slotText}` : 'Laundry booking'}
                    onSelect={() => router.push('/laundry' as never)}
                  />
                );
              }

              const { order } = entry;
              const vertical = mapOrderTypeToMerchantVertical(order.orderType);
              return (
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
                    verticalLabel={
                      effectiveMode === 'all' && vertical
                        ? VERTICAL_REGISTRY[vertical].shortLabel
                        : undefined
                    }
                    onSelect={(id) => {
                      setSelectedOrderId(id);
                      router.push(`/orders/${id}` as never);
                    }}
                  />
                </View>
              );
            })
          )}
        </>
      )}
    </ScrollView>
  );
}
