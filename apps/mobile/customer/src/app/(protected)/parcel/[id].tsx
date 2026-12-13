import { useCallback, useEffect, useState } from 'react';
import { Linking, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button } from 'heroui-native';
import { AppEmptyState, DriverInfoCard, MapPreview, SkeletonCard, StatusBadge, useLivePolling } from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

interface ParcelDetail {
  id: string;
  status: string;
  pickupAddress: string;
  dropoffAddress: string;
  pickupLatitude: number;
  pickupLongitude: number;
  dropoffLatitude: number;
  dropoffLongitude: number;
  feeAmount: string | null;
  currency: string;
  driver?: { name: string; latitude: number | null; longitude: number | null } | null;
}

export default function ParcelTrackingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [parcel, setParcel] = useState<ParcelDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try { setParcel(await mobileCustomerApi.request<ParcelDetail>(`/parcels/${id}`)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to load parcel'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { void load(); }, [load]);
  useLivePolling(load, 6000, Boolean(parcel && !['delivered', 'cancelled', 'failed'].includes(parcel.status)));

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-8" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}>
      {loading ? <View className="gap-3"><SkeletonCard /><SkeletonCard /></View> : error ? (
        <AppEmptyState title="Unable to load parcel" description={error} action={<Button onPress={() => { setLoading(true); void load(); }}><Button.Label>Retry</Button.Label></Button>} />
      ) : parcel ? (
        <>
          <Text className="text-xl font-bold text-foreground">Parcel Tracking</Text>
          <View className="flex-row items-center justify-between rounded-2xl border border-border bg-surface p-4"><Text className="text-sm font-bold text-foreground">{parcel.pickupAddress} → {parcel.dropoffAddress}</Text><StatusBadge kind="delivery" status={parcel.status} /></View>
          <MapPreview point={{ latitude: parcel.pickupLatitude, longitude: parcel.pickupLongitude }} secondaryPoint={{ latitude: parcel.dropoffLatitude, longitude: parcel.dropoffLongitude }} label="Pickup" secondaryLabel="Drop-off" statusLabel={parcel.status} />
          {parcel.driver ? <DriverInfoCard name={parcel.driver.name} /> : null}
          {parcel.driver?.latitude !== null && parcel.driver?.latitude !== undefined && parcel.driver.longitude !== null && parcel.driver.longitude !== undefined ? (
            <Button variant="secondary" onPress={() => void Linking.openURL(`geo:${parcel.driver?.latitude},${parcel.driver?.longitude}`)}><Button.Label>Open driver location in Maps</Button.Label></Button>
          ) : null}
          <View className="rounded-2xl border border-border bg-surface p-4"><Text className="text-xs text-muted">Delivery fee</Text><Text className="text-lg font-bold text-accent">{parcel.currency} {parcel.feeAmount ?? '—'}</Text></View>
        </>
      ) : null}
    </ScrollView>
  );
}
