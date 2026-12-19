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
import { AppEmptyState, BrandHeader, KpiGrid, SegmentedControl, SimpleBarChart, useToast ,  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DATE_RANGE_OPTIONS = [
  { label: '7d', value: '7d' },
  { label: '30d', value: '30d' },
  { label: 'All', value: 'all' },
] as const;
type DateRange = (typeof DATE_RANGE_OPTIONS)[number]['value'];

export default function MerchantAnalyticsScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState<DateRange>('7d');

  const loadAnalytics = useCallback(async () => {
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
      const message = err instanceof Error ? err.message : 'Unable to fetch store order history';
      setError(message);
      showToast({
        title: 'Analytics unavailable',
        description: message,
        tone: 'danger',
      });
    }
  }, [identity, refreshIdentity, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadAnalytics().finally(() => setLoading(false));
  }, [loadAnalytics]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  const now = Date.now();
  const rangeMs =
    dateRange === '7d'
      ? 7 * 24 * 60 * 60 * 1000
      : dateRange === '30d'
        ? 30 * 24 * 60 * 60 * 1000
        : null;
  const recentOrders =
    rangeMs === null
      ? orders
      : orders.filter((o) => now - new Date(o.createdAt).getTime() <= rangeMs);
  const rangeLabel = dateRange === '7d' ? '7d' : dateRange === '30d' ? '30d' : 'All';
  const paidRecentOrders = recentOrders.filter(
    (o) => o.status !== 'cancelled' && o.status !== 'payment_pending',
  );
  const grossRevenue = paidRecentOrders.reduce(
    (sum, o) => sum + (Number.parseFloat(o.totalAmount) || 0),
    0,
  );
  const deliveredCount = recentOrders.filter((o) => o.status === 'delivered').length;
  const completionRate =
    recentOrders.length > 0 ? Math.round((deliveredCount / recentOrders.length) * 100) : 0;
  const avgOrderValue =
    paidRecentOrders.length > 0 ? Math.round(grossRevenue / paidRecentOrders.length) : 0;

  const dailyBuckets = DAY_LABELS.map((label, dayIdx) => ({
    label,
    value: recentOrders.filter((o) => new Date(o.createdAt).getDay() === dayIdx).length,
  }));

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadAnalytics();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader roleLabel="Merchant Partner" subtitle={`LIVE ${rangeLabel.toUpperCase()} ANALYTICS`} />

      <SegmentedControl
        value={dateRange}
        onChange={(value) => setDateRange(value as DateRange)}
        options={[...DATE_RANGE_OPTIONS]}
      />

      {error ? (
        <AppEmptyState
          title="Unable to load analytics"
          description={error}
          action={
            <Button
              size="sm"
              className="rounded-full"
              onPress={() => {
                setLoading(true);
                void loadAnalytics().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : orders.length === 0 ? (
        <AppEmptyState
          title="No analytics data yet"
          description="Revenue and order volume charts will populate automatically once customers place orders."
        />
      ) : (
        <>
          <KpiGrid
            items={[
              { id: 'gross', label: `Gross Revenue (${rangeLabel})`, value: `₹${grossRevenue.toFixed(0)}` },
              { id: 'orders', label: `Orders (${rangeLabel})`, value: String(recentOrders.length) },
              { id: 'completion', label: 'Delivered Rate', value: `${completionRate}%` },
              { id: 'aov', label: 'Avg Order Value', value: `₹${avgOrderValue}` },
            ]}
          />
          <View className="gap-2">
            <Text className="text-base font-bold text-foreground">
              Daily Order Volume ({rangeLabel})
            </Text>
            <SimpleBarChart data={dailyBuckets} height={140} />
          </View>
        </>
      )}
    </ScrollView>
  );
}
