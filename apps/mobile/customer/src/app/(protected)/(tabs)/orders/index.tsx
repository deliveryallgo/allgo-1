import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button } from 'heroui-native';
import type { OrderSummary, RideTripSummary } from '@org/types';
import {
  AppEmptyState,
  OrderCard,
  RideHistoryItem,
  SegmentedControl,
  SkeletonCard,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../../lib/auth';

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

type HistoryItem =
  | { kind: 'order'; item: OrderSummary }
  | { kind: 'ride'; item: RideTripSummary }
  | { kind: 'parcel'; item: ParcelSummary };

export default function CustomerOrdersTab() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [rides, setRides] = useState<RideTripSummary[]>([]);
  const [parcels, setParcels] = useState<ParcelSummary[]>([]);
  const ridesRef = useRef(rides);
  const parcelsRef = useRef(parcels);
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
      const [page, rideRows, parcelRows] = await Promise.all([
        mobileCustomerApi.request<OrderSummary[]>(
          `/orders/mine?limit=${PAGE_SIZE}&offset=${nextOffset}`,
        ),
        append
          ? Promise.resolve(ridesRef.current)
          : mobileCustomerApi.request<RideTripSummary[]>('/rides/mine'),
        append
          ? Promise.resolve(parcelsRef.current)
          : mobileCustomerApi.request<ParcelSummary[]>('/parcels/mine'),
      ]);
      setOrders((current) => (append ? [...current, ...page] : page));
      if (!append) {
        ridesRef.current = rideRows;
        parcelsRef.current = parcelRows;
        setRides(rideRows);
        setParcels(parcelRows);
      }
      setOffset(nextOffset + page.length);
      setHasMore(page.length === PAGE_SIZE);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load orders');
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
  }, [filter, orders, rides, parcels]);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadOrders();
          }}
        />
      }
    >
      <Text className="text-xl font-bold text-foreground">My Orders</Text>
      <SegmentedControl value={filter} onChange={setFilter} options={FILTERS} />

      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <AppEmptyState
          title="Unable to load orders"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadOrders();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : history.length === 0 ? (
        <AppEmptyState
          title={filter === 'all' ? 'No orders yet' : `No ${filter} orders`}
          description="Your order history will appear here when available."
        />
      ) : (
        <View className="gap-3">
          {history.map((entry) => {
            if (entry.kind === 'order') {
              return (
                <OrderCard
                  key={`order-${entry.item.id}`}
                  order={entry.item}
                  onSelect={(id) => router.push(`/orders/${id}`)}
                />
              );
            }
            if (entry.kind === 'ride') {
              return (
                <RideHistoryItem
                  key={`ride-${entry.item.id}`}
                  trip={entry.item}
                  onPress={() => router.push(`/rides/${entry.item.id}` as never)}
                />
              );
            }
            return (
              <Button
                key={`parcel-${entry.item.id}`}
                variant="secondary"
                className="min-h-12 justify-start rounded-2xl"
                onPress={() => router.push(`/parcel/${entry.item.id}` as never)}
              >
                <Button.Label>
                  {entry.item.orderNumber ?? entry.item.id} · {entry.item.status}
                </Button.Label>
              </Button>
            );
          })}
          {hasMore ? (
            <Button
              variant="secondary"
              isDisabled={loadingMore}
              onPress={() => {
                setLoadingMore(true);
                void loadOrders(offset, true);
              }}
            >
              <Button.Label>{loadingMore ? 'Loading…' : 'Load more'}</Button.Label>
            </Button>
          ) : null}
        </View>
      )}
    </ScrollView>
  );
}
