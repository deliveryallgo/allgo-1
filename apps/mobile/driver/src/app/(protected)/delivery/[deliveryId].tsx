import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, RefreshControl, ScrollView, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { PressableFeedback } from 'heroui-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  BrandHeader,
  BundleDeliveryCard,
  DeliveryActionBar,
  NavigateButton,
  ProofOfDeliveryForm,
  mobileAppName,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { mobileDriverApi, mobileDriverAuthClient } from '../../../lib/auth';

interface DeliveryJobDetail {
  id: string;
  status: string;
  pickupLatitude?: number | string | null;
  pickupLongitude?: number | string | null;
  dropoffLatitude?: number | string | null;
  dropoffLongitude?: number | string | null;
  dropoffAddress?: string | null;
  customerPhone?: string | null;
  merchantPhone?: string | null;
}

interface DeliveryStopItem {
  id: string;
  stopSequence: number;
  storeName?: string | null;
  orderType?: string | null;
  status: 'pending' | 'arrived' | 'picked_up' | 'completed';
  latitude?: number | string | null;
  longitude?: number | string | null;
}

export default function DeliveryDetailScreen() {
  const { deliveryId } = useLocalSearchParams<{ deliveryId: string }>();
  const { showToast } = useToast();
  const [job, setJob] = useState<DeliveryJobDetail | null>(null);
  const [stops, setStops] = useState<DeliveryStopItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [podPhotoUri, setPodPhotoUri] = useState<string | null>(null);
  const [podPhotoUrl, setPodPhotoUrl] = useState<string | null>(null);
  const [uploadingPod, setUploadingPod] = useState(false);

  const loadDelivery = useCallback(async () => {
    if (!deliveryId) return;
    try {
      const [activeJobs, stopList] = await Promise.all([
        mobileDriverApi.request<DeliveryJobDetail[]>('/partners/deliveries/active').catch(() => []),
        mobileDriverApi
          .request<DeliveryStopItem[]>(`/partners/deliveries/${deliveryId}/stops`)
          .catch(() => []),
      ]);
      const found = activeJobs.find((j) => j.id === deliveryId) ?? null;
      setJob(found);
      setStops(stopList);
    } catch (err) {
      showToast({
        title: 'Unable to load delivery',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    }
  }, [deliveryId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadDelivery().finally(() => setLoading(false));
  }, [loadDelivery]);

  useLivePolling(loadDelivery, 10_000, Boolean(deliveryId));

  const openMaps = (destination: { latitude: number; longitude: number }) => {
    const coords = `${destination.latitude},${destination.longitude}`;
    const url =
      Platform.OS === 'ios'
        ? `maps:0,0?q=Delivery@${coords}`
        : `geo:${coords}?q=${coords}(${encodeURIComponent(`${mobileAppName} Delivery`)})`;
    void Linking.openURL(url).catch(() => {
      showToast({ title: 'Unable to open maps', tone: 'danger' });
    });
  };

  const callPhone = (phone: string, label: string) => {
    void Linking.openURL(`tel:${phone}`).catch(() => {
      showToast({ title: `Unable to call ${label}`, tone: 'danger' });
    });
  };

  const pickPodPhoto = async (useCamera: boolean) => {
    const permission = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      showToast({
        title: 'Permission required',
        description: useCamera ? 'Allow camera access for proof of delivery.' : 'Allow photo library access.',
        tone: 'warning',
      });
      return;
    }

    const result = useCamera
      ? await ImagePicker.launchCameraAsync({ allowsEditing: true, quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 0.85 });

    if (result.canceled || !result.assets?.[0]) return;

    const asset = result.assets[0];
    setPodPhotoUri(asset.uri);
    setUploadingPod(true);

    try {
      const apiBase = process.env['EXPO_PUBLIC_API_URL'] || (__DEV__ ? 'http://localhost:3000' : '');
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: asset.fileName ?? `pod-${deliveryId ?? 'delivery'}-${Date.now()}.jpg`,
        type: asset.mimeType ?? 'image/jpeg',
      } as unknown as Blob);

      const cookie = await mobileDriverAuthClient.getCookie();
      const deviceId = await mobileDriverAuthClient.getDeviceId();
      const headers: Record<string, string> = {};
      if (cookie) headers['Cookie'] = cookie;
      if (deviceId) headers['x-device-id'] = deviceId;

      const response = await fetch(`${apiBase}/uploads/avatar`, {
        method: 'POST',
        headers,
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`Upload failed (${response.status})`);
      }

      const data = (await response.json()) as { url?: string };
      setPodPhotoUrl(data.url ?? asset.uri);
      showToast({ title: 'Proof photo uploaded', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Photo upload failed',
        description: err instanceof Error ? err.message : 'Tap Retry to upload again',
        tone: 'danger',
      });
    } finally {
      setUploadingPod(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  const nextStop = stops.find((s) => s.status !== 'picked_up' && s.status !== 'completed');
  const pickedUp =
    job?.status === 'picked_up' ||
    job?.status === 'arrived_at_customer' ||
    (stops.length > 0 && !nextStop);

  const navLat = Number(
    nextStop?.latitude ?? (pickedUp ? job?.dropoffLatitude : job?.pickupLatitude) ?? 0,
  );
  const navLng = Number(
    nextStop?.longitude ?? (pickedUp ? job?.dropoffLongitude : job?.pickupLongitude) ?? 0,
  );
  const hasCoordinates = navLat !== 0 || navLng !== 0;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-5 p-4 pb-8"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadDelivery();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader roleLabel="PARTNER" subtitle={`DELIVERY #${(deliveryId ?? '').slice(0, 8)}`} />

      <Text className="text-sm font-semibold text-muted">
        Status: {(job?.status ?? 'assigned').replace(/_/g, ' ').toUpperCase()}
      </Text>

      {stops.length > 0 ? (
        <BundleDeliveryCard
          title="Multi-Stop Bundle Pickups"
          summaryText={`${stops.filter((s) => s.status === 'picked_up' || s.status === 'completed').length}/${stops.length} Picked Up`}
          stops={stops.map((s) => ({
            id: s.id,
            stopSequence: s.stopSequence,
            storeName: s.storeName ?? `Stop #${s.stopSequence}`,
            orderType: s.orderType ?? 'delivery',
            status: s.status,
          }))}
          dropoffAddress={job?.dropoffAddress ?? 'Customer Dropoff'}
          primaryActionLabel={
            nextStop ? `Confirm Pickup: ${nextStop.storeName ?? `Stop #${nextStop.stopSequence}`}` : undefined
          }
          isSubmitting={submitting}
          onPrimaryAction={
            nextStop && deliveryId
              ? async () => {
                  setSubmitting(true);
                  try {
                    await mobileDriverApi.request(
                      `/partners/deliveries/${deliveryId}/stops/${nextStop.id}/complete`,
                      { method: 'POST' },
                    );
                    showToast({ title: 'Stop pickup confirmed', tone: 'success' });
                    await loadDelivery();
                  } catch (err) {
                    showToast({
                      title: 'Stop update failed',
                      description: err instanceof Error ? err.message : 'Unable to confirm stop',
                      tone: 'danger',
                    });
                  } finally {
                    setSubmitting(false);
                  }
                }
              : undefined
          }
        />
      ) : null}

      {hasCoordinates ? (
        <NavigateButton
          destination={{ latitude: navLat, longitude: navLng }}
          label={pickedUp ? 'Navigate to Dropoff' : 'Navigate to Pickup'}
          onPress={openMaps}
        />
      ) : null}

      {job?.customerPhone || job?.merchantPhone ? (
        <View className="flex-row gap-3">
          {job.merchantPhone ? (
            <PressableFeedback
              onPress={() => callPhone(job.merchantPhone!, 'merchant')}
              className="flex-1 items-center rounded-lg border border-border bg-surface px-3 py-2.5"
            >
              <Text className="text-sm font-semibold text-foreground">Call Merchant</Text>
            </PressableFeedback>
          ) : null}
          {job.customerPhone ? (
            <PressableFeedback
              onPress={() => callPhone(job.customerPhone!, 'customer')}
              className="flex-1 items-center rounded-lg border border-border bg-surface px-3 py-2.5"
            >
              <Text className="text-sm font-semibold text-foreground">Call Customer</Text>
            </PressableFeedback>
          ) : null}
        </View>
      ) : null}

      {!pickedUp && stops.length === 0 ? (
        <View className="gap-3">
          {job?.status === 'accepted' ? (
            <View className="gap-3">
              <DeliveryActionBar
                primaryLabel="Arrived at Store"
                isSubmitting={submitting}
                onPrimary={async () => {
                  if (!deliveryId) return;
                  setSubmitting(true);
                  try {
                    await mobileDriverApi.request(
                      `/partners/deliveries/${deliveryId}/arrived-at-merchant`,
                      { method: 'POST' },
                    );
                    showToast({
                      title: 'Customer & merchant notified of arrival',
                      tone: 'success',
                    });
                    await loadDelivery();
                  } catch (err) {
                    showToast({
                      title: 'Update failed',
                      description: err instanceof Error ? err.message : 'Unable to update status',
                      tone: 'danger',
                    });
                  } finally {
                    setSubmitting(false);
                  }
                }}
              />
              <DeliveryActionBar
                primaryLabel="Confirm Pickup"
                isSubmitting={submitting}
                onPrimary={async () => {
                  if (!deliveryId) return;
                  setSubmitting(true);
                  try {
                    await mobileDriverApi.request(`/partners/deliveries/${deliveryId}/pickup`, {
                      method: 'POST',
                    });
                    showToast({ title: 'Pickup confirmed', tone: 'success' });
                    await loadDelivery();
                  } catch (err) {
                    showToast({
                      title: 'Pickup failed',
                      description: err instanceof Error ? err.message : 'Unable to confirm pickup',
                      tone: 'danger',
                    });
                  } finally {
                    setSubmitting(false);
                  }
                }}
              />
            </View>
          ) : (
            <DeliveryActionBar
              primaryLabel="Confirm Pickup"
              isSubmitting={submitting}
              onPrimary={async () => {
                if (!deliveryId) return;
                setSubmitting(true);
                try {
                  await mobileDriverApi.request(`/partners/deliveries/${deliveryId}/pickup`, {
                    method: 'POST',
                  });
                  showToast({ title: 'Pickup confirmed', tone: 'success' });
                  await loadDelivery();
                } catch (err) {
                  showToast({
                    title: 'Pickup failed',
                    description: err instanceof Error ? err.message : 'Unable to confirm pickup',
                    tone: 'danger',
                  });
                } finally {
                  setSubmitting(false);
                }
              }}
            />
          )}
        </View>
      ) : pickedUp ? (
        <View className="gap-3">
          {job?.status === 'picked_up' ? (
            <DeliveryActionBar
              primaryLabel="Arrived at Customer"
              isSubmitting={submitting}
              onPrimary={async () => {
                if (!deliveryId) return;
                setSubmitting(true);
                try {
                  await mobileDriverApi.request(
                    `/partners/deliveries/${deliveryId}/arrived-at-customer`,
                    { method: 'POST' },
                  );
                  showToast({ title: 'Customer notified of arrival', tone: 'success' });
                  await loadDelivery();
                } catch (err) {
                  showToast({
                    title: 'Update failed',
                    description: err instanceof Error ? err.message : 'Unable to update status',
                    tone: 'danger',
                  });
                } finally {
                  setSubmitting(false);
                }
              }}
            />
          ) : null}
          <View className="gap-3 rounded-xl border border-border bg-surface p-4">
            <Text className="text-sm font-semibold text-foreground">Proof of Delivery Photo</Text>
            {podPhotoUri ? (
              <Image
                source={{ uri: podPhotoUri }}
                className="h-44 w-full rounded-lg bg-background"
                resizeMode="cover"
              />
            ) : null}
            <View className="flex-row gap-3">
              <PressableFeedback
                isDisabled={uploadingPod}
                onPress={() => void pickPodPhoto(true)}
                className="flex-1 items-center rounded-lg border border-accent bg-accent/10 px-3 py-2.5"
              >
                <Text className="text-xs font-semibold text-accent">
                  {uploadingPod ? 'Uploading...' : podPhotoUri ? 'Retake Photo' : 'Take Photo'}
                </Text>
              </PressableFeedback>
              <PressableFeedback
                isDisabled={uploadingPod}
                onPress={() => void pickPodPhoto(false)}
                className="flex-1 items-center rounded-lg border border-border bg-background px-3 py-2.5"
              >
                <Text className="text-xs font-semibold text-foreground">
                  {podPhotoUri ? 'Choose Another' : 'Choose from Library'}
                </Text>
              </PressableFeedback>
            </View>
          </View>
        <ProofOfDeliveryForm
          isSubmitting={submitting || uploadingPod}
          onSubmit={async (values) => {
            if (!deliveryId) return;
            setSubmitting(true);
            try {
              await mobileDriverApi.request(`/partners/deliveries/${deliveryId}/complete`, {
                method: 'POST',
                body: JSON.stringify({
                  ...values,
                  photoUrl: podPhotoUrl ?? (values as { photoUrl?: string }).photoUrl,
                }),
              });
              showToast({
                title: 'Delivery completed',
                description: '3-minute ride handoff window is now active for this customer.',
                tone: 'success',
              });
              router.replace('/rides');
            } catch (err) {
              showToast({
                title: 'Completion failed',
                description: err instanceof Error ? err.message : 'Unable to complete delivery',
                tone: 'danger',
              });
            } finally {
              setSubmitting(false);
            }
          }}
        />
        </View>
      ) : null}
    </ScrollView>
  );
}
