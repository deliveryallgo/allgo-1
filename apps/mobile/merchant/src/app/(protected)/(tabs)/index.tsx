import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  ScrollView,
  Switch,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Chip, Spinner, Typography } from 'heroui-native';
import type { OrderSummary } from '@org/types';
import { AppEmptyState, BrandHeader, KpiGrid, OrderCard, useLivePolling, useToast ,  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useMerchantEventsStream } from '../../../lib/events-stream';
import { useSession } from '../../../store/session';

export default function MerchantDashboardScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [storeId, setStoreId] = useState<string | null>(null);
  const [isStoreOpen, setIsStoreOpen] = useState<boolean>(true);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [needsStoreSetup, setNeedsStoreSetup] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoadError(null);
    try {
      const me = identity ?? (await refreshIdentity());
      const membership = me?.merchantMemberships[0] as
        { storeId?: string; merchantAccountId?: string; merchantId?: string } | undefined;
      let sid = membership?.storeId ?? null;
      const accountId = membership?.merchantAccountId ?? membership?.merchantId;
      if (accountId) {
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
        setNeedsStoreSetup(true);
        return;
      }
      setNeedsStoreSetup(false);
      const list = await mobileMerchantApi.request<OrderSummary[]>(`/orders/store/${sid}`);
      setOrders(list);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to fetch store orders');
    }
  }, [identity, refreshIdentity]);

  useEffect(() => {
    setLoading(true);
    void loadDashboard().finally(() => setLoading(false));
  }, [loadDashboard]);

  const { status: streamStatus } = useMerchantEventsStream({
    enabled: Boolean(storeId),
    entityTypes: ['order', 'laundry'],
    onEvent: (event) => {
      if (event.entityType === 'order') {
        void loadDashboard();
      } else if (event.entityType === 'laundry') {
        showToast({
          title: 'Laundry update',
          description: `Booking #${event.entityId.slice(0, 8)} is now ${event.status.replaceAll('_', ' ')}.`,
          tone: 'info',
        });
      }
    },
    onReconnect: () => {
      void loadDashboard();
    },
  });

  useLivePolling(loadDashboard, 20_000, streamStatus !== 'connected');

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <Spinner size="lg" accessibilityLabel="Loading store dashboard" />
      </View>
    );
  }

  const pendingCount = orders.filter(
    (o) => o.status === 'confirmed' || o.status === 'merchant_accepted',
  ).length;
  const preparingCount = orders.filter((o) => o.status === 'preparing').length;
  const totalRevenue = orders
    .filter((o) => o.status !== 'cancelled' && o.status !== 'payment_pending')
    .reduce((sum, o) => sum + (Number.parseFloat(o.totalAmount) || 0), 0);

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
        roleLabel="Merchant Partner"
        subtitle="LIVE STORE OPERATIONS"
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

      {storeId ? (
        <Card
          variant="secondary"
          className="flex-row items-center justify-between rounded-3xl border border-border px-4 py-3"
        >
          <View className="gap-0.5">
            <Typography className="text-sm font-bold text-foreground">
              {isStoreOpen ? 'Store Open' : 'Store Closed'}
            </Typography>
            <Typography className="text-xs text-muted">
              {isStoreOpen ? 'Accepting incoming orders' : 'Paused for new orders'}
            </Typography>
          </View>
          <Switch
            value={isStoreOpen}
            disabled={togglingStatus}
            accessibilityLabel="Toggle store open or closed"
            onValueChange={async (nextValue) => {
              const prev = isStoreOpen;
              setIsStoreOpen(nextValue);
              setTogglingStatus(true);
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
                setTogglingStatus(false);
              }
            }}
          />
        </Card>
      ) : null}

      <KpiGrid
        items={[
          { id: 'total-orders', label: 'Total Orders', value: String(orders.length) },
          { id: 'pending-orders', label: 'Pending', value: String(pendingCount) },
          { id: 'preparing-orders', label: 'Preparing', value: String(preparingCount) },
          { id: 'revenue', label: 'Revenue', value: `₹${totalRevenue.toFixed(0)}` },
        ]}
      />

      <View className="flex-row gap-2">
        <Button
          size="sm"
          variant="secondary"
          className="flex-1 rounded-full"
          onPress={() => router.push('/offers')}
        >
          <Button.Label>Offers & Promos</Button.Label>
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="flex-1 rounded-full"
          onPress={() => router.push('/inventory')}
        >
          <Button.Label>Inventory</Button.Label>
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="flex-1 rounded-full"
          onPress={() => router.push('/analytics')}
        >
          <Button.Label>Analytics</Button.Label>
        </Button>
      </View>

      <Typography className="text-lg font-bold text-foreground">Recent Orders</Typography>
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
      ) : orders.length === 0 ? (
        <AppEmptyState
          title="No recent orders"
          description="Orders placed for your store will appear here."
        />
      ) : (
        orders
          .slice(0, 5)
          .map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onSelect={(id) => router.push(`/orders/${id}` as never)}
            />
          ))
      )}
    </ScrollView>
  );
}
