import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Button } from 'heroui-native';
import type { OrderSummary } from '@org/types';
import { AppEmptyState, BrandHeader, KpiGrid, useToast ,  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

export default function MerchantEarningsScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadEarnings = useCallback(async () => {
    try {
      setError(null);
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
        setOrders([]);
        return;
      }
      const list = await mobileMerchantApi.request<OrderSummary[]>(`/orders/store/${sid}`);
      setOrders(list);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch store earnings';
      setError(message);
      showToast({
        title: 'Earnings unavailable',
        description: message,
        tone: 'danger',
      });
    }
  }, [identity, refreshIdentity, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadEarnings().finally(() => setLoading(false));
  }, [loadEarnings]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  const paidOrders = orders.filter(
    (o) => o.status !== 'cancelled' && o.status !== 'payment_pending',
  );
  const cancelledOrPendingOrders = orders.filter(
    (o) => o.status === 'cancelled' || o.status === 'payment_pending',
  );

  const grossRevenue = paidOrders.reduce(
    (sum, o) => sum + (Number.parseFloat(o.totalAmount) || 0),
    0,
  );
  const cancelledOrPendingTotal = cancelledOrPendingOrders.reduce(
    (sum, o) => sum + (Number.parseFloat(o.totalAmount) || 0),
    0,
  );
  const netEarnings = Math.max(0, grossRevenue);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadEarnings();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader roleLabel="Merchant Partner" subtitle="STORE EARNINGS" />

      {error ? (
        <AppEmptyState
          title="Unable to load earnings"
          description={error}
          action={
            <Button
              size="sm"
              className="rounded-full"
              onPress={() => {
                setLoading(true);
                void loadEarnings().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : orders.length === 0 ? (
        <AppEmptyState
          title="No earnings yet"
          description="Order-wise revenue and net earnings will appear here once customers place orders."
        />
      ) : (
        <>
          <KpiGrid
            items={[
              { id: 'gross', label: 'Gross Revenue', value: `₹${grossRevenue.toFixed(0)}` },
              {
                id: 'cancelled-pending',
                label: 'Cancelled / Pending',
                value: `₹${cancelledOrPendingTotal.toFixed(0)}`,
              },
              { id: 'net', label: 'Net Earnings', value: `₹${netEarnings.toFixed(0)}` },
            ]}
          />

          <View className="gap-2">
            <Text className="text-base font-bold text-foreground">Order-wise Earnings</Text>
            {orders.map((order) => {
              const amount = Number.parseFloat(order.totalAmount) || 0;
              const isExcluded =
                order.status === 'cancelled' || order.status === 'payment_pending';
              return (
                <View
                  key={order.id}
                  className="flex-row items-center justify-between rounded-xl border border-border bg-card p-3"
                >
                  <View className="flex-1 gap-0.5 pr-3">
                    <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                      Order #{order.id.slice(0, 8)}
                    </Text>
                    <Text className="text-xs text-muted-foreground">
                      {new Date(order.createdAt).toLocaleDateString()} · {order.status}
                    </Text>
                  </View>
                  <Text
                    className={`text-sm font-bold ${
                      isExcluded ? 'text-muted-foreground' : 'text-foreground'
                    }`}
                  >
                    {isExcluded ? `₹${amount.toFixed(0)} (${order.status})` : `₹${amount.toFixed(0)}`}
                  </Text>
                </View>
              );
            })}
          </View>
        </>
      )}
    </ScrollView>
  );
}
