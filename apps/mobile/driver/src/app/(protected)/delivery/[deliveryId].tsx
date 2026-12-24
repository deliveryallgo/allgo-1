import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  Image,
  Linking,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Button, Card, PressableFeedback } from 'heroui-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AppEmptyState,
  BrandHeader,
  BundleDeliveryCard,
  DeliveryActionBar,
  NavigateButton,
  ProofOfDeliveryForm,
  mobileAppName,
  useLivePolling,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi, mobileDriverAuthClient } from '../../../lib/auth';
import { executeOrQueueMutation, useOfflineOutboxStatus } from '../../../lib/offline-outbox';
import { useDriverEvents } from '../../../hooks/use-driver-events';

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
  orderNumber?: string | null;
  paymentMethod?: string | null;
  codCollectAmount?: number | null;
  deliveryTip?: string | number | null;
  cutleryRequested?: boolean;
  deliveryInstructions?: string[];
  recipientName?: string | null;
  recipientPhone?: string | null;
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

type DeliveryLoadState = 'loading' | 'ready' | 'error' | 'unauthorized' | 'not_found';

function getErrorStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

function isUnauthorizedError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 401 || status === 403) return true;
  const message = err instanceof Error ? err.message.toLowerCase() : '';
  return message.includes('401') || message.includes('403') || message.includes('unauthorized');
}

export default function DeliveryDetailScreen() {
  const { deliveryId } = useLocalSearchParams<{ deliveryId: string }>();
  const { showToast } = useToast();
  const [job, setJob] = useState<DeliveryJobDetail | null>(null);
  const [stops, setStops] = useState<DeliveryStopItem[]>([]);
  const [loadState, setLoadState] = useState<DeliveryLoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [podPhotoUri, setPodPhotoUri] = useState<string | null>(null);
  const [podPhotoUrl, setPodPhotoUrl] = useState<string | null>(null);
  const [uploadingPod, setUploadingPod] = useState(false);
  const { pendingCount, isFlushing, flushNow } = useOfflineOutboxStatus();

  const loadDelivery = useCallback(async () => {
    if (!deliveryId) {
      setJob(null);
      setStops([]);
      setLoadError('Missing delivery ID.');
      setLoadState('not_found');
      return;
    }
    try {
      setLoadError(null);
      const activeJobs = await mobileDriverApi.request<DeliveryJobDetail[]>(
        '/partners/deliveries/active',
      );
      const found = activeJobs.find((j) => j.id === deliveryId) ?? null;
      if (!found) {
        setJob(null);
        setStops([]);
        setLoadState('not_found');
        return;
      }

      const stopList = await mobileDriverApi
        .request<DeliveryStopItem[]>(`/partners/deliveries/${deliveryId}/stops`)
        .catch((err: unknown) => {
          if (getErrorStatus(err) === 404) return [];
          throw err;
        });

      setJob(found);
      setStops(stopList);
      setLoadState('ready');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Please try again';
      setLoadError(message);
      setLoadState(isUnauthorizedError(err) ? 'unauthorized' : 'error');
      showToast({
        title: isUnauthorizedError(err) ? 'Session expired' : 'Unable to load delivery',
        description: message,
        tone: 'danger',
      });
    }
  }, [deliveryId, showToast]);

  useEffect(() => {
    setLoadState('loading');
    void loadDelivery();
  }, [loadDelivery]);

  useLivePolling(loadDelivery, 15_000, Boolean(deliveryId) && loadState !== 'unauthorized');

  useDriverEvents({
    enabled: Boolean(deliveryId) && loadState !== 'unauthorized',
    entityTypes: ['order', 'parcel'],
    onEvent: () => {
      void loadDelivery();
    },
  });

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
        description: useCamera
          ? 'Allow camera access for proof of delivery.'
          : 'Allow photo library access.',
        tone: 'warning',
      });
      return;
    }

    const result = useCamera
      ? await ImagePicker.launchCameraAsync({ allowsEditing: true, quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          quality: 0.85,
        });

    if (result.canceled || !result.assets?.[0]) return;

    if (!deliveryId) {
      showToast({ title: 'Missing delivery ID', tone: 'danger' });
      return;
    }

    const asset = result.assets[0];
    setPodPhotoUri(asset.uri);
    setUploadingPod(true);

    try {
      const apiBase =
        process.env['EXPO_PUBLIC_API_URL'] || (__DEV__ ? 'http://localhost:3000' : '');
      const formData = new FormData();
      formData.append('deliveryId', deliveryId);
      formData.append('file', {
        uri: asset.uri,
        name: asset.fileName ?? `pod-${deliveryId}-${Date.now()}.jpg`,
        type: asset.mimeType ?? 'image/jpeg',
      } as unknown as Blob);

      const cookie = await mobileDriverAuthClient.getCookie();
      const deviceId = await mobileDriverAuthClient.getDeviceId();
      const headers: Record<string, string> = { 'x-app-id': 'driver' };
      if (cookie) headers['Cookie'] = cookie;
      if (deviceId) headers['x-device-id'] = deviceId;

      const response = await fetch(`${apiBase}/api/uploads/delivery-proof`, {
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

  if (loadState === 'loading') {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadState === 'unauthorized') {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unauthorized access"
          description={loadError ?? 'Your driver session is no longer valid. Please sign in again.'}
          action={
            <Button onPress={() => router.replace('/(auth)/login')}>
              <Button.Label>Sign In</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  if (loadState === 'error') {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unable to load delivery"
          description={loadError ?? 'A network or server error occurred.'}
          action={
            <Button
              onPress={() => {
                setLoadState('loading');
                void loadDelivery();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  if (loadState === 'not_found' || !job) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Delivery not found"
          description="This delivery may have been completed, reassigned, or does not exist."
          action={
            <View className="flex-row gap-3">
              <Button
                variant="secondary"
                onPress={() => {
                  setLoadState('loading');
                  void loadDelivery();
                }}
              >
                <Button.Label>Retry</Button.Label>
              </Button>
              <Button onPress={() => router.replace('/(protected)/(tabs)/deliveries')}>
                <Button.Label>Back to Deliveries</Button.Label>
              </Button>
            </View>
          }
        />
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
        <AppRefreshControl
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

      {pendingCount > 0 ? (
        <Card className="rounded-2xl border border-warning/40 bg-warning/10 p-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-xs font-semibold text-foreground">
              {pendingCount} offline update{pendingCount > 1 ? 's' : ''} queued for sync
            </Text>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={isFlushing}
              onPress={() => void flushNow()}
            >
              <Button.Label>{isFlushing ? 'Syncing...' : 'Sync Now'}</Button.Label>
            </Button>
          </View>
        </Card>
      ) : null}

      <Text className="text-sm font-semibold text-muted">
        Status: {(job?.status ?? 'assigned').replace(/_/g, ' ').toUpperCase()}
      </Text>

      {job?.orderNumber ||
      (job?.codCollectAmount ?? 0) > 0 ||
      Number(job?.deliveryTip ?? 0) > 0 ||
      job?.cutleryRequested === false ||
      (job?.deliveryInstructions?.length ?? 0) > 0 ||
      job?.recipientName ? (
        <Card className="gap-2 rounded-2xl border border-border bg-surface p-3.5">
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Text className="text-xs font-bold tracking-wide text-muted uppercase">
              {job.orderNumber ? `Order #${job.orderNumber} Details` : 'Delivery Details'}
            </Text>
            {(job.codCollectAmount ?? 0) > 0 ? (
              <View className="rounded-full bg-warning/15 px-2.5 py-1">
                <Text className="text-xs font-extrabold text-warning">
                  Collect ₹{Number(job.codCollectAmount).toFixed(2)} Cash (COD)
                </Text>
              </View>
            ) : null}
          </View>
          {Number(job.deliveryTip ?? 0) > 0 ? (
            <View className="self-start rounded-full bg-success/15 px-2.5 py-1">
              <Text className="text-xs font-bold text-success">
                Includes ₹{Number(job.deliveryTip).toFixed(2)} Customer Tip
              </Text>
            </View>
          ) : null}
          {job.cutleryRequested === false ? (
            <Text className="text-xs font-semibold text-foreground">
              Eco note: Customer opted out of cutlery
            </Text>
          ) : null}
          {job.deliveryInstructions && job.deliveryInstructions.length > 0 ? (
            <View className="flex-row flex-wrap gap-1.5">
              {job.deliveryInstructions.map((pref) => (
                <View
                  key={pref}
                  className="rounded-full border border-border bg-background px-2.5 py-1"
                >
                  <Text className="text-xs font-medium text-foreground">{pref}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {job.recipientName ? (
            <View className="flex-row items-center justify-between gap-2 pt-1">
              <Text className="text-xs text-foreground">
                Recipient: {job.recipientName}
                {job.recipientPhone ? ` (${job.recipientPhone})` : ''}
              </Text>
              {job.recipientPhone ? (
                <PressableFeedback
                  onPress={() => callPhone(job.recipientPhone!, 'customer')}
                  className="rounded-full border border-border bg-background px-2.5 py-1"
                >
                  <Text className="text-xs font-semibold text-accent">Call Recipient</Text>
                </PressableFeedback>
              ) : null}
            </View>
          ) : null}
        </Card>
      ) : null}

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
            nextStop
              ? `Confirm Pickup: ${nextStop.storeName ?? `Stop #${nextStop.stopSequence}`}`
              : undefined
          }
          isSubmitting={submitting}
          onPrimaryAction={
            nextStop && deliveryId
              ? async () => {
                  setSubmitting(true);
                  try {
                    const res = await executeOrQueueMutation({
                      entityType: 'delivery',
                      entityId: deliveryId,
                      actionLabel: `Confirm Stop #${nextStop.stopSequence} Pickup`,
                      path: `/partners/deliveries/${deliveryId}/stops/${nextStop.id}/complete`,
                      method: 'POST',
                    });
                    if (res.queued) {
                      showToast({
                        title: 'Stop update queued offline',
                        description: 'Will sync automatically when reconnected.',
                        tone: 'warning',
                      });
                    } else {
                      showToast({ title: 'Stop pickup confirmed', tone: 'success' });
                      await loadDelivery();
                    }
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
                    const res = await executeOrQueueMutation({
                      entityType: 'delivery',
                      entityId: deliveryId,
                      actionLabel: 'Arrived at Store',
                      path: `/partners/deliveries/${deliveryId}/arrived-at-merchant`,
                      method: 'POST',
                    });
                    if (res.queued) {
                      showToast({
                        title: 'Arrival queued offline',
                        description: 'Will sync automatically when reconnected.',
                        tone: 'warning',
                      });
                    } else {
                      showToast({
                        title: 'Customer & merchant notified of arrival',
                        tone: 'success',
                      });
                      await loadDelivery();
                    }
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
                    const res = await executeOrQueueMutation({
                      entityType: 'delivery',
                      entityId: deliveryId,
                      actionLabel: 'Confirm Pickup',
                      path: `/partners/deliveries/${deliveryId}/pickup`,
                      method: 'POST',
                    });
                    if (res.queued) {
                      showToast({
                        title: 'Pickup queued offline',
                        description: 'Will sync automatically when reconnected.',
                        tone: 'warning',
                      });
                    } else {
                      showToast({ title: 'Pickup confirmed', tone: 'success' });
                      await loadDelivery();
                    }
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
                  const res = await executeOrQueueMutation({
                    entityType: 'delivery',
                    entityId: deliveryId,
                    actionLabel: 'Confirm Pickup',
                    path: `/partners/deliveries/${deliveryId}/pickup`,
                    method: 'POST',
                  });
                  if (res.queued) {
                    showToast({
                      title: 'Pickup queued offline',
                      description: 'Will sync automatically when reconnected.',
                      tone: 'warning',
                    });
                  } else {
                    showToast({ title: 'Pickup confirmed', tone: 'success' });
                    await loadDelivery();
                  }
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
                  const res = await executeOrQueueMutation({
                    entityType: 'delivery',
                    entityId: deliveryId,
                    actionLabel: 'Arrived at Customer',
                    path: `/partners/deliveries/${deliveryId}/arrived-at-customer`,
                    method: 'POST',
                  });
                  if (res.queued) {
                    showToast({
                      title: 'Arrival queued offline',
                      description: 'Will sync automatically when reconnected.',
                      tone: 'warning',
                    });
                  } else {
                    showToast({ title: 'Customer notified of arrival', tone: 'success' });
                    await loadDelivery();
                  }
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
                const res = await executeOrQueueMutation({
                  entityType: 'delivery',
                  entityId: deliveryId,
                  actionLabel: 'Complete Delivery',
                  path: `/partners/deliveries/${deliveryId}/complete`,
                  method: 'POST',
                  body: {
                    ...values,
                    photoUrl: podPhotoUrl ?? (values as { photoUrl?: string }).photoUrl,
                  },
                });
                if (res.queued) {
                  showToast({
                    title: 'Delivery saved offline',
                    description: 'Completion queued in SQLite outbox and will sync on reconnect.',
                    tone: 'warning',
                  });
                } else {
                  showToast({
                    title: 'Delivery completed',
                    description: '3-minute ride handoff window is now active for this customer.',
                    tone: 'success',
                  });
                  router.replace('/rides');
                }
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
