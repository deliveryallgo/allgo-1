import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button } from 'heroui-native';
import type { OrderSummary, RideTripSummary } from '@org/types';
import { AppEmptyState, OrderCard, RideHistoryItem, SkeletonCard } from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../../lib/auth';

interface ParcelSummary {
  id: string;
  orderNumber?: string;
  status: string;
  pickupAddress?: string;
  dropoffAddress?: string;
}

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
  'requested',
  'searching_partner',
  'partner_arriving',
  'partner_arrived',
  'in_progress',
]);

export default function CustomerTrackTab() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [rides, setRides] = useState<RideTripSummary[]>([]);
  const [parcels, setParcels] = useState<ParcelSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadActive = useCallback(async () => {
    setError(null);
    try {
      const [orderRows, rideRows, parcelRows] = await Promise.all([
        mobileCustomerApi.request<OrderSummary[]>('/orders/mine?limit=50&offset=0'),
        mobileCustomerApi.request<RideTripSummary[]>('/rides/mine'),
        mobileCustomerApi.request<ParcelSummary[]>('/parcels/mine'),
      ]);
      setOrders(orderRows.filter((item) => ACTIVE_STATUSES.has(item.status)));
      setRides(rideRows.filter((item) => ACTIVE_STATUSES.has(item.status)));
      setParcels(parcelRows.filter((item) => ACTIVE_STATUSES.has(item.status)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load active trips');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadActive();
  }, [loadActive]);
  const activeCount = useMemo(
    () => orders.length + rides.length + parcels.length,
    [orders, rides, parcels],
  );

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadActive();
          }}
        />
      }
    >
      <Text className="text-xl font-bold text-foreground">Track</Text>
      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <AppEmptyState
          title="Unable to load active trips"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadActive();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : activeCount === 0 ? (
        <AppEmptyState
          title="No active deliveries or rides"
          description="When you have an ongoing order or ride, live tracking will appear here."
        />
      ) : (
        <View className="gap-3">
          {orders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onSelect={(id) => router.push(`/orders/${id}`)}
            />
          ))}
          {rides.map((ride) => (
            <RideHistoryItem key={ride.id} trip={ride} onPress={() => router.push(`/rides/${ride.id}` as never)} />
          ))}
          {parcels.map((parcel) => (
            <Button
              key={parcel.id}
              variant="secondary"
              className="min-h-12 justify-start rounded-2xl"
              onPress={() => router.push(`/parcel/${parcel.id}` as never)}
            >
              <Button.Label>
                {parcel.orderNumber ?? parcel.id} · {parcel.status}
              </Button.Label>
            </Button>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
