import {
  useMemo } from 'react';
import {
  ScrollView,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Card, PressableFeedback, Typography } from 'heroui-native';
import type { OrderSummary, RideTripSummary } from '@org/types';
import {
  AppEmptyState,
  OrderCard,
  OrderCardSkeleton,
  RideHistoryItem,
  ScreenErrorState,
  AppRefreshControl,
} from '@org/ui-mobile';
import { useAsyncResource } from '../../../../hooks/use-async-resource';
import { ordersApi } from '../../../../services/api/orders.api';
import { parcelsApi, ridesApi } from '../../../../services/api/services.api';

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
  const {
    data,
    loading,
    refreshing,
    error,
    reload,
    refresh,
  } = useAsyncResource(
    async () => {
      const [orderRows, rideRows, parcelRows] = await Promise.all([
        ordersApi.listMine(50, 0),
        ridesApi.listMine<RideTripSummary>(),
        parcelsApi.listMine<ParcelSummary>(),
      ]);
      return {
        orders: orderRows.filter((item) => ACTIVE_STATUSES.has(item.status)),
        rides: rideRows.filter((item) => ACTIVE_STATUSES.has(item.status)),
        parcels: parcelRows.filter((item) => ACTIVE_STATUSES.has(item.status)),
      };
    },
    [],
    { errorFallback: 'Unable to load active trips' },
  );

  const orders = data?.orders ?? [];
  const rides = data?.rides ?? [];
  const parcels = data?.parcels ?? [];
  const activeCount = useMemo(
    () => orders.length + rides.length + parcels.length,
    [orders.length, rides.length, parcels.length],
  );

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={<AppRefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <Typography className="text-xl font-bold tracking-tight text-foreground" accessibilityRole="header">
        Track
      </Typography>
      {loading ? (
        <OrderCardSkeleton count={3} />
      ) : error ? (
        <ScreenErrorState
          title="Unable to load active trips"
          message={error}
          retryLabel="Retry"
          onRetry={() => void reload()}
        />
      ) : activeCount === 0 ? (
        <AppEmptyState
          title="No active deliveries or rides"
          description="When you have an ongoing order or ride, live tracking will appear here."
        />
      ) : (
        <View className="gap-3">
          {orders.map((order: OrderSummary) => (
            <OrderCard
              key={order.id}
              order={order}
              onSelect={(id) => router.push(`/orders/${id}`)}
            />
          ))}
          {rides.map((ride) => (
            <RideHistoryItem
              key={ride.id}
              trip={ride}
              onPress={() => router.push(`/rides/${ride.id}` as never)}
            />
          ))}
          {parcels.map((parcel) => (
            <PressableFeedback
              key={parcel.id}
              onPress={() => router.push(`/parcel/${parcel.id}` as never)}
              accessibilityRole="button"
              accessibilityLabel={`Track parcel ${parcel.orderNumber ?? parcel.id.slice(0, 8)}`}
            >
              <Card
                variant="secondary"
                className="gap-1 rounded-3xl border border-border p-4"
              >
                <Typography className="text-sm font-bold text-foreground">
                  {parcel.orderNumber ? `Parcel ${parcel.orderNumber}` : `Parcel ${parcel.id.slice(0, 8)}`}
                </Typography>
                <Typography className="text-xs capitalize text-muted">
                  {parcel.status.replace(/_/g, ' ')}
                </Typography>
              </Card>
            </PressableFeedback>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
