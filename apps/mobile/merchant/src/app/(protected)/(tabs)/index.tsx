import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Chip, Typography } from 'heroui-native';
import {
  VERTICAL_REGISTRY,
  buildModeKpiItems,
  getModeQuickActions,
  mapOrderTypeToMerchantVertical,
  type MerchantVertical,
  type StudioDashboardMode,
} from '@org/constants';
import type { OrderSummary } from '@org/types';
import {
  AppEmptyState,
  AppLoader,
  AppRefreshControl,
  BrandHeader,
  KpiGrid,
  OrderCard,
  SegmentedControl,
  SwitchRow,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useMerchantEventsStream } from '../../../lib/events-stream';
import { useOfflineOutbox } from '../../../lib/offline-outbox';
import { useSession } from '../../../store/session';

interface LaundryBookingLite {
  id: string;
  status: string;
  processingStage?: string | null;
  totalAmount?: string | number | null;
  adjustedTotalAmount?: string | number | null;
}

export default function MerchantDashboardScreen() {
  const { showToast } = useToast();
  const {
    identity,
    refreshIdentity,
    activeStore,
    activeMode,
    setActiveMode,
    refreshStudioBootstrap,
  } = useSession();
  const {
    pendingCount: outboxPendingCount,
    failedCount: outboxFailedCount,
    isReplaying: outboxReplaying,
    replayNow,
  } = useOfflineOutbox();

  const [storeId, setStoreId] = useState<string | null>(activeStore?.id ?? null);
  const [isStoreOpen, setIsStoreOpen] = useState<boolean>(activeStore?.isOpen ?? true);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [laundryBookings, setLaundryBookings] = useState<LaundryBookingLite[]>([]);
  const [subscriberCount, setSubscriberCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [needsStoreSetup, setNeedsStoreSetup] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoadError(null);
    try {
      const [me, studio] = await Promise.all([
        identity ? Promise.resolve(identity) : refreshIdentity(),
        refreshStudioBootstrap(),
      ]);

      const resolvedStudioStore =
        studio?.stores.find((s) => s.id === activeStore?.id) ?? studio?.stores[0] ?? activeStore;
      const membership = me?.merchantMemberships[0] as
        { storeId?: string; merchantAccountId?: string; merchantId?: string } | undefined;
      let sid = resolvedStudioStore?.id ?? membership?.storeId ?? null;
      const accountId = membership?.merchantAccountId ?? membership?.merchantId;

      if (resolvedStudioStore) {
        setIsStoreOpen(resolvedStudioStore.isOpen);
      } else if (accountId) {
        const stores = await mobileMerchantApi.request<Array<{ id: string; isOpen?: boolean }>>(
          `/merchants/${accountId}/stores`,
        );
        const matchedStore = (sid ? stores.find((s) => s.id === sid) : undefined) ?? stores[0];
        if (matchedStore) {
          sid = matchedStore.id;
          if (typeof matchedStore.isOpen === 'boolean') {
            setIsStoreOpen(matchedStore.isOpen);
          }
        }
      }

      setStoreId(sid);
      if (!sid) {
        setOrders([]);
        setLaundryBookings([]);
        setNeedsStoreSetup(true);
        return;
      }

      setNeedsStoreSetup(false);
      const accessibleVerticals = resolvedStudioStore?.accessibleApprovedVerticals ?? [];
      const shouldFetchLaundry = accessibleVerticals.includes('laundry');

      const [orderList, laundryList, channelStats] = await Promise.all([
        mobileMerchantApi.request<OrderSummary[]>(`/orders/store/${sid}`),
        shouldFetchLaundry
          ? mobileMerchantApi
              .request<LaundryBookingLite[]>(`/laundry/stores/${sid}/bookings`)
              .catch(() => [])
          : Promise.resolve([]),
        mobileMerchantApi
          .request<{ subscriberCount: number }>(`/subscriptions/stores/${sid}/stats`)
          .catch(() => null),
      ]);
      setOrders(orderList);
      setLaundryBookings(laundryList);
      setSubscriberCount(channelStats?.subscriberCount ?? 0);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to fetch store orders');
    }
  }, [activeStore, identity, refreshIdentity, refreshStudioBootstrap]);

  const loadDashboardRef = useRef(loadDashboard);
  loadDashboardRef.current = loadDashboard;

  useEffect(() => {
    setLoading(true);
    void loadDashboardRef.current().finally(() => setLoading(false));
  }, [activeStore?.id]);

  const { status: streamStatus } = useMerchantEventsStream({
    enabled: Boolean(storeId),
    entityTypes: ['order', 'laundry'],
    onEvent: (event) => {
      if (event.entityType === 'order' || event.entityType === 'laundry') {
        void loadDashboard();
        if (event.entityType === 'laundry') {
          showToast({
            title: 'Laundry update',
            description: `Booking #${event.entityId.slice(0, 8)} is now ${event.status.replaceAll('_', ' ')}.`,
            tone: 'info',
          });
        }
      }
    },
    onReconnect: () => {
      void loadDashboard();
    },
  });

  useLivePolling(loadDashboard, 20_000, streamStatus !== 'connected');

  const accessibleVerticals = useMemo(
    () => activeStore?.accessibleApprovedVerticals ?? [],
    [activeStore?.accessibleApprovedVerticals],
  );
  const hasStudioVerticals = Boolean(activeStore && activeStore.verticals.length > 0);
  const isLockedByKyc = hasStudioVerticals && accessibleVerticals.length === 0;
  const effectiveMode: StudioDashboardMode = activeMode ?? 'all';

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

  const filteredOrders = useMemo(() => {
    if (effectiveMode === 'all') {
      if (accessibleVerticals.length === 0) return orders;
      const allowedSet = new Set(accessibleVerticals);
      return orders.filter((order) => {
        const mapped = mapOrderTypeToMerchantVertical(order.orderType);
        return mapped ? allowedSet.has(mapped) : true;
      });
    }
    return orders.filter(
      (order) => mapOrderTypeToMerchantVertical(order.orderType) === effectiveMode,
    );
  }, [accessibleVerticals, effectiveMode, orders]);

  const kpiItems = useMemo(() => {
    const newOrders = filteredOrders.filter(
      (o) => o.status === 'confirmed' || o.status === 'merchant_accepted',
    ).length;
    const preparingOrders = filteredOrders.filter((o) => o.status === 'preparing').length;
    const readyOrders = filteredOrders.filter((o) => o.status === 'ready_for_pickup').length;
    const dispatchedToday = filteredOrders.filter(
      (o) => o.status === 'picked_up' || o.status === 'in_transit' || o.status === 'delivered',
    ).length;
    const orderRevenue = filteredOrders
      .filter((o) => o.status !== 'cancelled' && o.status !== 'payment_pending')
      .reduce((sum, o) => sum + (Number.parseFloat(o.totalAmount) || 0), 0);

    const pendingIntake = laundryBookings.filter(
      (b) =>
        b.status === 'booking_placed' ||
        b.status === 'accepted' ||
        b.status === 'picked_up' ||
        b.status === 'intake',
    ).length;
    const washingCount = laundryBookings.filter((b) => b.status === 'processing').length;
    const readyForDrop = laundryBookings.filter((b) => b.status === 'ready').length;
    const laundryRevenue = laundryBookings
      .filter((b) => b.status !== 'cancelled' && b.status !== 'rejected')
      .reduce(
        (sum, b) =>
          sum + (Number.parseFloat(String(b.adjustedTotalAmount ?? b.totalAmount ?? 0)) || 0),
        0,
      );

    return buildModeKpiItems(effectiveMode, {
      total_orders: filteredOrders.length + (effectiveMode === 'all' ? laundryBookings.length : 0),
      new_orders: newOrders,
      preparing_orders: preparingOrders,
      ready_orders: readyOrders,
      pending_dropoffs: newOrders,
      dispatched_today: dispatchedToday,
      pending_intake: pendingIntake,
      washing_count: washingCount,
      ready_for_drop: readyForDrop,
      revenue_today:
        effectiveMode === 'laundry'
          ? laundryRevenue
          : orderRevenue + (effectiveMode === 'all' ? laundryRevenue : 0),
    });
  }, [effectiveMode, filteredOrders, laundryBookings]);

  const quickActions = useMemo(() => getModeQuickActions(effectiveMode), [effectiveMode]);

  const handleToggleVerticalStatus = async (vertical: MerchantVertical, nextOnline: boolean) => {
    if (!storeId) return;
    setTogglingKey(vertical);
    try {
      await mobileMerchantApi.request(`/merchants/stores/${storeId}/verticals/${vertical}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ operationalStatus: nextOnline ? 'online' : 'offline' }),
      });
      await refreshStudioBootstrap();
      showToast({
        title: `${VERTICAL_REGISTRY[vertical].shortLabel} is now ${nextOnline ? 'online' : 'offline'}`,
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Status update failed',
        description: err instanceof Error ? err.message : 'Unable to update vertical status',
        tone: 'danger',
      });
    } finally {
      setTogglingKey(null);
    }
  };

  const handleToggleLegacyStore = async (nextValue: boolean) => {
    if (!storeId) return;
    const prev = isStoreOpen;
    setIsStoreOpen(nextValue);
    setTogglingKey('store');
    try {
      await mobileMerchantApi.request(`/merchants/stores/${storeId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isOpen: nextValue }),
      });
      showToast({
        title: nextValue ? 'Store is now open' : 'Store is now closed',
        tone: 'success',
      });
    } catch (err) {
      setIsStoreOpen(prev);
      showToast({
        title: 'Failed to update store status',
        description: err instanceof Error ? err.message : 'Unable to toggle store status',
        tone: 'danger',
      });
    } finally {
      setTogglingKey(null);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  const headerRoleLabel =
    effectiveMode !== 'all' ? VERTICAL_REGISTRY[effectiveMode].label : 'Merchant Studio';
  const headerSubtitle = activeStore?.name
    ? activeStore.name.toUpperCase()
    : 'LIVE STORE OPERATIONS';

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            try {
              await loadDashboard();
            } finally {
              setRefreshing(false);
            }
          }}
        />
      }
    >
      <BrandHeader
        roleLabel={headerRoleLabel}
        subtitle={headerSubtitle}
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
        <Card className="flex-row items-center justify-between gap-3 rounded-3xl border border-warning/35 bg-warning/10 p-3">
          <Typography className="flex-1 text-xs font-semibold text-warning">
            Offline queue: {outboxPendingCount} pending, {outboxFailedCount} failed.
          </Typography>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={outboxReplaying}
            onPress={() => void replayNow()}
          >
            <Button.Label>{outboxReplaying ? 'Syncing…' : 'Retry Sync'}</Button.Label>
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

      {isLockedByKyc ? (
        <AppEmptyState
          title="Finish setting up your store"
          description="Upload your business documents (PAN, FSSAI, Bank Proof) and add your menu items. Verification happens once all details and menu are submitted."
          action={
            <View className="w-full gap-2">
              <Button onPress={() => router.push('/(protected)/register' as never)}>
                <Button.Label>Upload Business Documents</Button.Label>
              </Button>
              <Button
                variant="secondary"
                onPress={() => router.push('/(protected)/(tabs)/products' as never)}
              >
                <Button.Label>Add Menu Items</Button.Label>
              </Button>
            </View>
          }
        />
      ) : (
        <>
          {storeId ? (
            <Card variant="secondary" className="gap-1 rounded-3xl border border-border px-4 py-2">
              {hasStudioVerticals && accessibleVerticals.length > 0 ? (
                (effectiveMode === 'all' ? accessibleVerticals : [effectiveMode]).map(
                  (vertical) => {
                    const row = activeStore?.verticals.find((v) => v.verticalType === vertical);
                    const isOnline = row?.operationalStatus === 'online';
                    const def = VERTICAL_REGISTRY[vertical];
                    return (
                      <SwitchRow
                        key={vertical}
                        label={`${def.shortLabel} ${isOnline ? 'Online' : 'Offline'}`}
                        description={
                          isOnline
                            ? `Accepting ${def.shortLabel.toLowerCase()} orders`
                            : `Paused for new orders`
                        }
                        value={isOnline}
                        disabled={togglingKey === vertical}
                        onValueChange={(nextValue) =>
                          void handleToggleVerticalStatus(vertical, nextValue)
                        }
                      />
                    );
                  },
                )
              ) : (
                <SwitchRow
                  label={isStoreOpen ? 'Store Open' : 'Store Closed'}
                  description={isStoreOpen ? 'Accepting incoming orders' : 'Paused for new orders'}
                  value={isStoreOpen}
                  disabled={togglingKey === 'store'}
                  onValueChange={(nextValue) => void handleToggleLegacyStore(nextValue)}
                />
              )}
            </Card>
          ) : null}

          <KpiGrid items={kpiItems} />

          <Card
            variant="secondary"
            className="flex-row items-center justify-between gap-3 rounded-3xl border border-border p-4"
          >
            <View className="flex-1 gap-0.5">
              <Typography className="text-sm font-bold text-foreground">
                {subscriberCount === 1
                  ? '1 Channel Subscriber'
                  : `${subscriberCount} Channel Subscribers`}
              </Typography>
              <Typography className="text-xs text-muted">
                See who is following your store for new items & offers
              </Typography>
            </View>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => router.push('/(protected)/subscribers' as never)}
            >
              <Button.Label>View Followers</Button.Label>
            </Button>
          </Card>

          <View className="flex-row gap-2">
            {quickActions.map((action) => (
              <Button
                key={action.id}
                size="sm"
                variant="secondary"
                className="flex-1 rounded-full"
                onPress={() => router.push(action.route as never)}
              >
                <Button.Label>{action.label}</Button.Label>
              </Button>
            ))}
          </View>

          <Typography className="text-lg font-bold text-foreground">
            {effectiveMode !== 'all'
              ? `Recent ${VERTICAL_REGISTRY[effectiveMode].shortLabel} Orders`
              : 'Recent Orders'}
          </Typography>

          {loadError ? (
            <Card
              variant="secondary"
              className="items-center gap-3 rounded-3xl border border-danger/30 p-5"
            >
              <Typography className="text-center text-sm text-danger">{loadError}</Typography>
              <Button size="sm" onPress={() => void loadDashboard()}>
                <Button.Label>Try again</Button.Label>
              </Button>
            </Card>
          ) : needsStoreSetup ? (
            <View className="items-center gap-3">
              <AppEmptyState
                title="Finish setting up your store"
                description="Add your store details to start receiving orders."
              />
              <Button
                variant="secondary"
                onPress={() => router.push('/(protected)/(tabs)/store' as never)}
                className="min-h-11 rounded-xl"
              >
                <Button.Label>Open store setup</Button.Label>
              </Button>
            </View>
          ) : filteredOrders.length === 0 ? (
            <AppEmptyState
              title="No recent orders"
              description={
                effectiveMode !== 'all'
                  ? `New ${VERTICAL_REGISTRY[effectiveMode].shortLabel.toLowerCase()} orders will appear here.`
                  : 'Orders placed for your store will appear here.'
              }
            />
          ) : (
            filteredOrders.slice(0, 5).map((order) => {
              const vertical = mapOrderTypeToMerchantVertical(order.orderType);
              return (
                <OrderCard
                  key={order.id}
                  order={order}
                  verticalLabel={
                    effectiveMode === 'all' && vertical
                      ? VERTICAL_REGISTRY[vertical].shortLabel
                      : undefined
                  }
                  onSelect={(id) => router.push(`/orders/${id}` as never)}
                />
              );
            })
          )}
        </>
      )}
    </ScrollView>
  );
}
