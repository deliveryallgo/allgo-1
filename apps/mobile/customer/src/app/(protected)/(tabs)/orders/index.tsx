import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Button, Typography } from 'heroui-native';
import type { OrderSummary, RideTripSummary } from '@org/types';
import {
  AppEmptyState,
  AppFlashList,
  OrderCard,
  OrderCardSkeleton,
  RideHistoryItem,
  ScreenErrorState,
  SegmentedControl,
} from '@org/ui-mobile';
import { getApiErrorMessage } from '../../../../config/api';
import { mobileCustomerApi } from '../../../../lib/auth';
import { ordersApi } from '../../../../services/api/orders.api';
import { parcelsApi, ridesApi } from '../../../../services/api/services.api';

const PAGE_SIZE = 20;
const FILTERS = [
  { label: 'All', value: 'all' },
  { label: 'Ongoing', value: 'ongoing' },
  { label: 'Completed', value: 'completed' },
  { label: 'Cancelled', value: 'cancelled' },
];

const ACTIVE_STATUSES = new Set([
  'created',
  'payment_pending',
  'confirmed',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
  'partner_assigned',
  'picked_up',
  'in_transit',
]);

interface ParcelSummary {
  id: string;
  status: string;
  createdAt: string;
  orderNumber?: string;
}

interface UnifiedActivityRow {
  activityType: 'order' | 'ride' | 'parcel' | 'laundry';
  sourceId: string;
  status: string;
  title: string | null;
  amountPaise: number | null;
  createdAt: string;
}

type HistoryItem =
  | { kind: 'order'; item: OrderSummary }
  | { kind: 'ride'; item: RideTripSummary }
  | { kind: 'parcel'; item: ParcelSummary }
  | { kind: 'laundry'; item: UnifiedActivityRow };

export default function CustomerOrdersTab() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [rides, setRides] = useState<RideTripSummary[]>([]);
  const [parcels, setParcels] = useState<ParcelSummary[]>([]);
  const [laundryItems, setLaundryItems] = useState<UnifiedActivityRow[]>([]);
  const ridesRef = useRef(rides);
  const parcelsRef = useRef(parcels);
  const laundryRef = useRef(laundryItems);
  const [filter, setFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async (nextOffset = 0, append = false) => {
    setError(null);
    try {
      const [page, rideRows, parcelRows, activityPage] = await Promise.all([
        ordersApi.listMine(PAGE_SIZE, nextOffset),
        append ? Promise.resolve(ridesRef.current) : ridesApi.listMine<RideTripSummary>(),
        append ? Promise.resolve(parcelsRef.current) : parcelsApi.listMine<ParcelSummary>(),
        append
          ? Promise.resolve({ items: laundryRef.current })
          : mobileCustomerApi
              .get<{ items: UnifiedActivityRow[] }>(
                `/compliance/activity/mine?activityType=laundry&limit=${PAGE_SIZE}`,
              )
              .catch(() => ({ items: [] as UnifiedActivityRow[] })),
      ]);
      setOrders((current) => (append ? [...current, ...page] : page));
      if (!append) {
        ridesRef.current = rideRows;
        parcelsRef.current = parcelRows;
        laundryRef.current = activityPage.items ?? [];
        setRides(rideRows);
        setParcels(parcelRows);
        setLaundryItems(laundryRef.current);
      }
      setOffset(nextOffset + page.length);
      setHasMore(page.length === PAGE_SIZE);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load orders'));
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void loadOrders();
  }, [loadOrders]);

  const history = useMemo<HistoryItem[]>(() => {
    const entries: HistoryItem[] = [
      ...orders.map((item) => ({ kind: 'order' as const, item })),
      ...rides.map((item) => ({ kind: 'ride' as const, item })),
      ...parcels.map((item) => ({ kind: 'parcel' as const, item })),
      ...laundryItems.map((item) => ({ kind: 'laundry' as const, item })),
    ];
    return entries
      .filter(({ item }) => {
        if (filter === 'ongoing') return ACTIVE_STATUSES.has(item.status);
        if (filter === 'completed')
          return item.status === 'delivered' || item.status === 'completed';
        if (filter === 'cancelled')
          return item.status === 'cancelled' || item.status === 'refunded';
        return true;
      })
      .slice()
      // oxlint-disable-next-line unicorn/no-array-sort
      .sort((a, b) => Date.parse(b.item.createdAt) - Date.parse(a.item.createdAt));
  }, [filter, orders, rides, parcels, laundryItems]);

  const handleLoadMore = useCallback(() => {
    if (!hasMore || loadingMore || loading) return;
    setLoadingMore(true);
    void loadOrders(offset, true);
  }, [hasMore, loading, loadingMore, loadOrders, offset]);

  const header = (
    <View className="mb-4 gap-4">
      <Typography className="text-xl font-bold tracking-tight text-foreground" accessibilityRole="header">
        My Orders
      </Typography>
      <SegmentedControl value={filter} onChange={setFilter} options={FILTERS} variant="secondary" />
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <AppFlashList<HistoryItem>
        data={loading || error ? [] : history}
        keyExtractor={(entry) =>
          entry.kind === 'laundry'
            ? `laundry-${entry.item.sourceId}`
            : `${entry.kind}-${entry.item.id}`
        }
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void loadOrders();
        }}
        footerLoading={loadingMore}
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={header}
        ItemSeparatorComponent={() => <View className="h-3" />}
        renderItem={({ item: entry }) => {
          if (entry.kind === 'order') {
            return (
              <OrderCard
                order={entry.item}
                onSelect={(id) => router.push(`/orders/${id}`)}
              />
            );
          }
          if (entry.kind === 'ride') {
            return (
              <RideHistoryItem
                trip={entry.item}
                onPress={() => router.push(`/rides/${entry.item.id}` as never)}
              />
            );
          }
          if (entry.kind === 'laundry') {
            return (
              <Button
                variant="secondary"
                className="min-h-12 justify-start rounded-2xl"
                onPress={() => router.push(`/laundry/bookings/${entry.item.sourceId}` as never)}
              >
                <Button.Label>
                  {entry.item.title ?? 'Laundry'} · {entry.item.status}
                </Button.Label>
              </Button>
            );
          }
          return (
            <Button
              variant="secondary"
              className="min-h-12 justify-start rounded-2xl"
              onPress={() => router.push(`/parcel/${entry.item.id}` as never)}
            >
              <Button.Label>
                {entry.item.orderNumber ?? entry.item.id} · {entry.item.status}
              </Button.Label>
            </Button>
          );
        }}
        ListEmptyComponent={
          loading ? (
            <OrderCardSkeleton count={3} />
          ) : error ? (
            <ScreenErrorState
              title="Unable to load orders"
              message={error}
              retryLabel="Retry"
              onRetry={() => {
                setLoading(true);
                void loadOrders();
              }}
            />
          ) : (
            <AppEmptyState
              title={filter === 'all' ? 'No orders yet' : `No ${filter} orders`}
              description="Your order history will appear here when available."
            />
          )
        }
      />
    </View>
  );
}
