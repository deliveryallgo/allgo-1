import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Platform, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button } from 'heroui-native';
import {
  AppEmptyState,
  DriverInfoCard,
  MapPreview,
  SkeletonCard,
  StatusBadge,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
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

const CANCELLABLE_PARCEL_STATUSES = new Set(['pending_assignment', 'offered', 'accepted']);

async function openExternalMapPoint(
  latitude: number,
  longitude: number,
  label: string,
): Promise<void> {
  const coords = `${latitude},${longitude}`;
  const encodedLabel = encodeURIComponent(label);
  const primaryUrl = Platform.select({
    ios: `maps:0,0?q=${encodedLabel}@${coords}`,
    android: `geo:${coords}?q=${coords}(${encodedLabel})`,
    default: `https://maps.google.com/?q=${coords}`,
  });
  const fallbackUrl =
    Platform.OS === 'ios'
      ? `https://maps.apple.com/?ll=${coords}&q=${encodedLabel}`
      : `https://maps.google.com/?q=${coords}`;

  try {
    await Linking.openURL(primaryUrl);
  } catch {
    await Linking.openURL(fallbackUrl);
  }
}

export default function ParcelTrackingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { showToast } = useToast();
  const [parcel, setParcel] = useState<ParcelDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      setParcel(await mobileCustomerApi.request<ParcelDetail>(`/parcels/${id}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load parcel');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);
  useLivePolling(
    load,
    6000,
    Boolean(parcel && !['delivered', 'cancelled', 'failed'].includes(parcel.status)),
  );

  const handleCancelParcel = () => {
    if (!parcel) return;
    Alert.alert('Cancel Parcel', 'Are you sure you want to cancel this parcel pickup?', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel Parcel',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setCancelling(true);
            try {
              await mobileCustomerApi.request(`/parcels/${parcel.id}/cancel`, {
                method: 'POST',
              });
              showToast({ title: 'Parcel cancelled', tone: 'info' });
              await load();
            } catch (err) {
              showToast({
                title: 'Cancel failed',
                description: err instanceof Error ? err.message : 'Unable to cancel parcel',
                tone: 'danger',
              });
            } finally {
              setCancelling(false);
            }
          })();
        },
      },
    ]);
  };

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
        />
      }
    >
      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <AppEmptyState
          title="Unable to load parcel"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void load();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : parcel ? (
        <>
          <Text className="text-xl font-bold text-foreground">Parcel Tracking</Text>
          <View className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
            <Text className="flex-1 text-sm font-bold text-foreground">
              {parcel.pickupAddress} → {parcel.dropoffAddress}
            </Text>
            <StatusBadge kind="delivery" status={parcel.status} />
          </View>
          <MapPreview
            point={{ latitude: parcel.pickupLatitude, longitude: parcel.pickupLongitude }}
            secondaryPoint={{
              latitude: parcel.dropoffLatitude,
              longitude: parcel.dropoffLongitude,
            }}
            label="Pickup"
            secondaryLabel="Drop-off"
            statusLabel={parcel.status}
          />
          {parcel.driver ? <DriverInfoCard name={parcel.driver.name} /> : null}
          {parcel.driver?.latitude !== null &&
          parcel.driver?.latitude !== undefined &&
          parcel.driver.longitude !== null &&
          parcel.driver.longitude !== undefined ? (
            <Button
              variant="secondary"
              className="rounded-full"
              onPress={() => {
                const lat = parcel.driver?.latitude;
                const lng = parcel.driver?.longitude;
                if (typeof lat !== 'number' || typeof lng !== 'number') return;
                void openExternalMapPoint(lat, lng, parcel.driver?.name || 'Driver location').catch(
                  () => {
                    showToast({
                      title: 'Unable to open maps',
                      description: 'No maps application is available on this device.',
                      tone: 'warning',
                    });
                  },
                );
              }}
            >
              <Button.Label>Open driver location in Maps</Button.Label>
            </Button>
          ) : null}
          <View className="rounded-2xl border border-border bg-surface p-4">
            <Text className="text-xs text-muted">Delivery fee</Text>
            <Text className="text-lg font-bold text-accent">
              {parcel.currency} {parcel.feeAmount ?? '—'}
            </Text>
          </View>
          {CANCELLABLE_PARCEL_STATUSES.has(parcel.status) ? (
            <Button
              variant="danger"
              className="rounded-full"
              isDisabled={cancelling}
              onPress={handleCancelParcel}
            >
              <Button.Label>{cancelling ? 'Cancelling...' : 'Cancel Parcel'}</Button.Label>
            </Button>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}
