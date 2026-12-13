import { useCallback, useEffect, useState } from 'react';
import { Linking, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button } from 'heroui-native';
import type { RideTripSummary } from '@org/types';
import { AppEmptyState, DriverInfoCard, MapPreview, SkeletonCard, StatusBadge, useLivePolling } from '@org/ui-mobile';
import { mobileCustomerApi } from '../../lib/auth';

interface RideDetail extends RideTripSummary {
  pickupLatitude?: number;
  pickupLongitude?: number;
  dropoffLatitude?: number;
  dropoffLongitude?: number;
  partner?: { name?: string; phone?: string | null; vehicleType?: string | null; vehicleNumber?: string | null; latitude?: number | null; longitude?: number | null } | null;
}

export default function RideTrackingScreen() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const [trip, setTrip] = useState<RideDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tripId) return;
    setError(null);
    try { setTrip(await mobileCustomerApi.request<RideDetail>(`/rides/trips/${tripId}`)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to load ride'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [tripId]);

  useEffect(() => { void load(); }, [load]);
  useLivePolling(load, 6000, Boolean(trip && !['completed', 'cancelled'].includes(trip.status)));

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-8" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}>
      {loading ? <View className="gap-3"><SkeletonCard /><SkeletonCard /></View> : error ? (
        <AppEmptyState title="Unable to load ride" description={error} action={<Button onPress={() => { setLoading(true); void load(); }}><Button.Label>Retry</Button.Label></Button>} />
      ) : trip ? (
        <>
          <Text className="text-xl font-bold text-foreground">Ride Tracking</Text>
          <View className="flex-row items-center justify-between rounded-2xl border border-border bg-surface p-4"><Text className="text-sm font-bold text-foreground">{trip.pickupAddress} → {trip.dropoffAddress}</Text><StatusBadge kind="ride" status={trip.status} /></View>
          {typeof trip.pickupLatitude === 'number' && typeof trip.pickupLongitude === 'number' && typeof trip.dropoffLatitude === 'number' && typeof trip.dropoffLongitude === 'number' ? (
            <MapPreview
              point={
                trip.partner?.latitude !== null &&
                trip.partner?.latitude !== undefined &&
                trip.partner.longitude !== null &&
                trip.partner.longitude !== undefined
                  ? { latitude: trip.partner.latitude, longitude: trip.partner.longitude }
                  : { latitude: trip.pickupLatitude, longitude: trip.pickupLongitude }
              }
              secondaryPoint={{ latitude: trip.dropoffLatitude, longitude: trip.dropoffLongitude }}
              label={trip.partner?.name ?? 'Pickup'}
              secondaryLabel="Destination"
              statusLabel={trip.status}
            />
          ) : null}
          {trip.partner ? <DriverInfoCard name={trip.partner.name ?? ''} vehicleLabel={[trip.partner.vehicleType, trip.partner.vehicleNumber].filter(Boolean).join(' · ')} /> : null}
          {trip.partner?.phone ? <Button variant="secondary" onPress={() => void Linking.openURL(`tel:${trip.partner?.phone}`)}><Button.Label>Call driver</Button.Label></Button> : null}
          <View className="rounded-2xl border border-border bg-surface p-4"><Text className="text-xs text-muted">Estimated fare</Text><Text className="text-lg font-bold text-accent">{trip.currency} {trip.finalFare ?? trip.estimatedFare}</Text></View>
        </>
      ) : null}
    </ScrollView>
  );
}
