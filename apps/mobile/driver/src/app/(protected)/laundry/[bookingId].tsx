import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Input, PressableFeedback } from 'heroui-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AppEmptyState,
  BrandHeader,
  NavigateButton,
  StatusBadge,
  mobileAppName,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { mobileDriverApi, mobileDriverAuthClient } from '../../../lib/auth';
import {
  getTrackedLaundryLegs,
  trackLaundryLeg,
  untrackLaundryLeg,
  type LaundryLegType,
  type TrackedLaundryLeg,
} from '../../../lib/active-laundry-legs';
import { executeOrQueueMutation, useOfflineOutboxStatus } from '../../../lib/offline-outbox';
import { useDriverEvents } from '../../../hooks/use-driver-events';

interface LaundryBookingItemRow {
  id: string;
  serviceId: string;
  serviceName: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}

interface LaundryBookingDetail {
  id: string;
  storeId: string;
  pickupPartnerId?: string | null;
  deliveryPartnerId?: string | null;
  status: string;
  processingStage?: string | null;
  pickupDate: string;
  pickupSlot: string;
  pickupWindowStart?: string | null;
  pickupWindowEnd?: string | null;
  deliveryDate: string;
  deliverySlot: string;
  deliveryWindowStart?: string | null;
  deliveryWindowEnd?: string | null;
  pickupAddress: string;
  instructions?: string | null;
  subtotalAmount: string;
  deliveryFee: string;
  totalAmount: string;
  actualWeightKg?: string | null;
  adjustedTotalAmount?: string | null;
  garmentTagCode?: string | null;
  inspectionPhotoUrls?: string[];
  paymentMethod?: string;
  paymentStatus?: string;
  items?: LaundryBookingItemRow[];
}

interface AvailableLegMeta {
  id: string;
  leg: LaundryLegType;
  storeName?: string | null;
  storeAddress?: string | null;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
}

function getErrorStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
      return (err as { statusCode: number }).statusCode;
    }
    if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
      return (err as { status: number }).status;
    }
  }
  return undefined;
}

function formatTimeOnly(date: Date): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatWindowRange(start?: string | null, end?: string | null): string | null {
  if (!start || !end) return null;
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  return `${formatTimeOnly(s)} – ${formatTimeOnly(e)}`;
}

export default function DriverLaundryLegDetailScreen() {
  const { bookingId, leg: legParam } = useLocalSearchParams<{
    bookingId: string;
    leg?: string;
  }>();
  const { showToast } = useToast();
  const { pendingCount, isFlushing, flushNow } = useOfflineOutboxStatus();

  const [booking, setBooking] = useState<LaundryBookingDetail | null>(null);
  const [storeMeta, setStoreMeta] = useState<AvailableLegMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [queuedOffline, setQueuedOffline] = useState(false);

  const [bagCountText, setBagCountText] = useState('1');
  const [bagConfirmed, setBagConfirmed] = useState(false);
  const [proofPhotoUri, setProofPhotoUri] = useState<string | null>(null);
  const [proofPhotoUrl, setProofPhotoUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [driverNotes, setDriverNotes] = useState('');

  const loadBooking = useCallback(async () => {
    if (!bookingId) {
      setLoadError('Missing booking ID.');
      return;
    }
    setLoadError(null);
    try {
      const [trackedList, availableList] = await Promise.all([
        getTrackedLaundryLegs(),
        mobileDriverApi
          .request<Array<LaundryBookingDetail & AvailableLegMeta>>('/laundry/driver/available')
          .catch(() => []),
      ]);

      const trackedMeta = trackedList.find((t: TrackedLaundryLeg) => t.bookingId === bookingId);
      const availableMatch = availableList.find((a) => a.id === bookingId);

      try {
        const detail = await mobileDriverApi.request<LaundryBookingDetail>(
          `/laundry/bookings/${bookingId}`,
        );
        setBooking(detail);
        if (detail.items && detail.items.length > 0) {
          const totalQty = detail.items.reduce((sum, row) => sum + (row.quantity || 0), 0);
          setBagCountText((prev) =>
            prev === '1' && totalQty > 0 ? String(Math.max(1, Math.ceil(totalQty / 5))) : prev,
          );
        }
      } catch (err) {
        const statusCode = getErrorStatus(err);
        if ((statusCode === 403 || statusCode === 404) && availableMatch) {
          setBooking(availableMatch);
        } else {
          throw err;
        }
      }

      if (availableMatch) {
        setStoreMeta({
          id: availableMatch.id,
          leg: availableMatch.leg,
          storeName: availableMatch.storeName,
          storeAddress: availableMatch.storeAddress,
          storeLatitude: availableMatch.storeLatitude,
          storeLongitude: availableMatch.storeLongitude,
        });
      } else if (trackedMeta) {
        setStoreMeta({
          id: trackedMeta.bookingId,
          leg: trackedMeta.leg,
          storeName: trackedMeta.storeName,
          storeAddress: trackedMeta.storeAddress,
          storeLatitude: trackedMeta.storeLatitude,
          storeLongitude: trackedMeta.storeLongitude,
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load laundry booking');
    }
  }, [bookingId]);

  useEffect(() => {
    setLoading(true);
    void loadBooking().finally(() => setLoading(false));
  }, [loadBooking]);

  useLivePolling(loadBooking, 12_000, Boolean(bookingId));

  useDriverEvents({
    enabled: Boolean(bookingId),
    entityTypes: ['laundry'],
    entityId: bookingId,
    onEvent: () => {
      void loadBooking();
    },
  });

  const resolvedLeg: LaundryLegType =
    legParam === 'delivery' || storeMeta?.leg === 'delivery'
      ? 'delivery'
      : legParam === 'pickup' || storeMeta?.leg === 'pickup'
        ? 'pickup'
        : booking?.status === 'ready' || booking?.status === 'out_for_delivery'
          ? 'delivery'
          : 'pickup';

  const openMaps = (destination: { latitude: number; longitude: number }) => {
    const coords = `${destination.latitude},${destination.longitude}`;
    const url =
      Platform.OS === 'ios'
        ? `maps:0,0?q=Laundry@${coords}`
        : `geo:${coords}?q=${coords}(${encodeURIComponent(`${mobileAppName} Laundry`)})`;
    void Linking.openURL(url).catch(() => {
      showToast({ title: 'Unable to open maps', tone: 'danger' });
    });
  };

  const pickProofPhoto = async (useCamera: boolean) => {
    const permission = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      showToast({
        title: 'Permission required',
        description: useCamera
          ? 'Allow camera access to capture laundry proof photo.'
          : 'Allow photo library access to upload a proof photo.',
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

    const asset = result.assets[0];
    setProofPhotoUri(asset.uri);
    setUploadingPhoto(true);

    try {
      const apiBase =
        process.env['EXPO_PUBLIC_API_URL'] || (__DEV__ ? 'http://localhost:3000' : '');
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: asset.fileName ?? `laundry-${bookingId}-${Date.now()}.jpg`,
        type: asset.mimeType ?? 'image/jpeg',
      } as unknown as Blob);

      const cookie = await mobileDriverAuthClient.getCookie();
      const deviceId = await mobileDriverAuthClient.getDeviceId();
      const headers: Record<string, string> = {};
      if (cookie) headers['Cookie'] = cookie;
      if (deviceId) headers['x-device-id'] = deviceId;

      const response = await fetch(`${apiBase}/uploads/partner-document`, {
        method: 'POST',
        headers,
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`Upload failed (${response.status})`);
      }

      const data = (await response.json()) as { url?: string };
      setProofPhotoUrl(data.url ?? asset.uri);
      showToast({ title: 'Laundry photo proof uploaded', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Photo upload failed',
        description: err instanceof Error ? err.message : 'Please retry uploading photo proof',
        tone: 'danger',
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleAcceptLeg = async () => {
    if (!bookingId) return;
    setSubmitting(true);
    try {
      await mobileDriverApi.request(`/laundry/bookings/${bookingId}/driver/${resolvedLeg}/accept`, {
        method: 'POST',
      });
      await trackLaundryLeg({
        bookingId,
        leg: resolvedLeg,
        storeName: storeMeta?.storeName,
        storeAddress: storeMeta?.storeAddress,
        storeLatitude: storeMeta?.storeLatitude,
        storeLongitude: storeMeta?.storeLongitude,
        acceptedAt: new Date().toISOString(),
      });
      showToast({
        title: resolvedLeg === 'pickup' ? 'Pickup leg accepted' : 'Return delivery accepted',
        tone: 'success',
      });
      await loadBooking();
    } catch (err) {
      showToast({
        title: 'Accept failed',
        description: err instanceof Error ? err.message : 'Unable to accept leg',
        tone: 'danger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteLeg = async () => {
    if (!bookingId) return;
    const bagCount = Number.parseInt(bagCountText, 10);
    if (!Number.isFinite(bagCount) || bagCount < 1) {
      showToast({
        title: 'Invalid bag count',
        description: 'Enter at least 1 bag before completing this leg.',
        tone: 'warning',
      });
      return;
    }
    if (!bagConfirmed) {
      showToast({
        title: 'Confirm bag count',
        description: 'Tap Confirm Bag Count to verify the garment bags.',
        tone: 'warning',
      });
      return;
    }
    if (!proofPhotoUrl) {
      showToast({
        title: 'Photo proof required',
        description: 'Take or upload a photo of the laundry bags before completing.',
        tone: 'warning',
      });
      return;
    }

    setSubmitting(true);
    try {
      const result = await executeOrQueueMutation({
        entityType: 'laundry',
        entityId: bookingId,
        actionLabel:
          resolvedLeg === 'pickup' ? 'Complete Laundry Pickup' : 'Complete Laundry Delivery',
        path: `/laundry/bookings/${bookingId}/driver/${resolvedLeg}/complete`,
        method: 'POST',
        body: {
          bagCount,
          proofPhotoUrl,
          notes: driverNotes.trim() || undefined,
        },
      });

      await untrackLaundryLeg(bookingId, resolvedLeg);

      if (result.queued) {
        setQueuedOffline(true);
        showToast({
          title: 'Saved offline',
          description: 'Completion queued in SQLite outbox and will sync on reconnect.',
          tone: 'warning',
        });
      } else {
        showToast({
          title: resolvedLeg === 'pickup' ? 'Pickup completed' : 'Return delivery completed',
          description: `Verified ${bagCount} bag${bagCount > 1 ? 's' : ''} with photo proof.`,
          tone: 'success',
        });
        router.replace('/laundry' as never);
      }
    } catch (err) {
      showToast({
        title: 'Completion failed',
        description: err instanceof Error ? err.message : 'Unable to complete laundry leg',
        tone: 'danger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (loadError || !booking) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Laundry leg unavailable"
          description={loadError ?? 'This booking could not be loaded.'}
          action={
            <View className="flex-row gap-3">
              <Button
                variant="secondary"
                onPress={() => {
                  setLoading(true);
                  void loadBooking().finally(() => setLoading(false));
                }}
              >
                <Button.Label>Retry</Button.Label>
              </Button>
              <Button onPress={() => router.replace('/laundry' as never)}>
                <Button.Label>Back to Laundry</Button.Label>
              </Button>
            </View>
          }
        />
      </View>
    );
  }

  const canAccept =
    (resolvedLeg === 'pickup' && booking.status === 'accepted') ||
    (resolvedLeg === 'delivery' && booking.status === 'ready');
  const canComplete =
    (resolvedLeg === 'pickup' && booking.status === 'pickup_assigned') ||
    (resolvedLeg === 'delivery' && booking.status === 'out_for_delivery');

  const storeLat = Number(storeMeta?.storeLatitude ?? 0);
  const storeLng = Number(storeMeta?.storeLongitude ?? 0);
  const hasStoreCoords =
    Number.isFinite(storeLat) && Number.isFinite(storeLng) && (storeLat !== 0 || storeLng !== 0);

  const windowRange =
    resolvedLeg === 'pickup'
      ? formatWindowRange(booking.pickupWindowStart, booking.pickupWindowEnd)
      : formatWindowRange(booking.deliveryWindowStart, booking.deliveryWindowEnd);
  const displayAmount = booking.adjustedTotalAmount ?? booking.totalAmount;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadBooking();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader
        roleLabel="PARTNER"
        subtitle={`LAUNDRY ${resolvedLeg.toUpperCase()} #${booking.id.slice(0, 8)}`}
      />

      {pendingCount > 0 || queuedOffline ? (
        <Card className="rounded-2xl border border-warning/40 bg-warning/10 p-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-xs font-semibold text-foreground">
              {queuedOffline
                ? 'Completion saved offline and queued for automatic replay.'
                : `${pendingCount} offline update${pendingCount > 1 ? 's' : ''} pending sync`}
            </Text>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={isFlushing}
              onPress={() => void flushNow()}
            >
              <Button.Label>{isFlushing ? 'Syncing...' : 'Sync'}</Button.Label>
            </Button>
          </View>
        </Card>
      ) : null}

      <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-base font-bold text-foreground">
            {resolvedLeg === 'pickup' ? 'Pickup: Customer → Hub' : 'Return: Hub → Customer'}
          </Text>
          <StatusBadge kind="order" status={booking.status} />
        </View>

        {storeMeta?.storeName ? (
          <Text className="text-xs font-semibold text-foreground">
            Hub: {storeMeta.storeName}
            {storeMeta.storeAddress ? ` · ${storeMeta.storeAddress}` : ''}
          </Text>
        ) : null}

        <Text className="text-xs text-muted">Customer Address: {booking.pickupAddress}</Text>
        <Text className="text-xs text-muted">
          Scheduled:{' '}
          {resolvedLeg === 'pickup'
            ? `${booking.pickupDate} · ${booking.pickupSlot}`
            : `${booking.deliveryDate} · ${booking.deliverySlot}`}
          {windowRange ? ` (${windowRange})` : ''}
        </Text>

        {booking.garmentTagCode ? (
          <Text className="text-xs font-semibold text-accent">
            Garment Tag: {booking.garmentTagCode}
          </Text>
        ) : null}
        {booking.actualWeightKg ? (
          <Text className="text-xs text-muted">Measured Weight: {booking.actualWeightKg} kg</Text>
        ) : null}
        <Text className="text-xs font-bold text-foreground">
          Order Value: ₹{Number(displayAmount).toFixed(2)} (
          {booking.paymentMethod?.toUpperCase() ?? 'COD'})
        </Text>
        {booking.instructions ? (
          <Text className="text-xs text-muted">Instructions: {booking.instructions}</Text>
        ) : null}
      </Card>

      {hasStoreCoords ? (
        <NavigateButton
          destination={{ latitude: storeLat, longitude: storeLng }}
          label="Navigate to Laundry Hub"
          onPress={openMaps}
        />
      ) : null}

      {booking.items && booking.items.length > 0 ? (
        <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-sm font-bold text-foreground">Garment Items</Text>
          {booking.items.map((item) => (
            <View key={item.id} className="flex-row items-center justify-between">
              <Text className="text-xs text-foreground">
                {item.quantity}x {item.serviceName}
              </Text>
              <Text className="text-xs font-medium text-muted">
                ₹{Number(item.lineTotal).toFixed(2)}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      {canAccept ? (
        <Button
          className="rounded-full"
          isDisabled={submitting}
          onPress={() => void handleAcceptLeg()}
        >
          <Button.Label>
            {submitting
              ? 'Accepting...'
              : resolvedLeg === 'pickup'
                ? 'Accept Pickup Leg'
                : 'Accept Return Delivery Leg'}
          </Button.Label>
        </Button>
      ) : null}

      {canComplete && !queuedOffline ? (
        <Card className="gap-4 rounded-3xl border-2 border-accent/40 bg-surface p-4">
          <Text className="text-base font-bold text-foreground">
            {resolvedLeg === 'pickup' ? 'Pickup Handover Verification' : 'Return Delivery Proof'}
          </Text>

          <View className="gap-2">
            <Text className="text-xs font-semibold text-foreground">Bag Count Confirmation</Text>
            <View className="flex-row items-center gap-3">
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  const next = Math.max(1, (Number.parseInt(bagCountText, 10) || 1) - 1);
                  setBagCountText(String(next));
                  setBagConfirmed(false);
                }}
              >
                <Button.Label>-</Button.Label>
              </Button>
              <Input
                value={bagCountText}
                onChangeText={(val) => {
                  setBagCountText(val.replace(/[^0-9]/g, ''));
                  setBagConfirmed(false);
                }}
                keyboardType="numeric"
                className="min-h-10 flex-1 rounded-xl border border-border bg-background px-3 text-center text-sm font-bold text-foreground"
              />
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  const next = (Number.parseInt(bagCountText, 10) || 0) + 1;
                  setBagCountText(String(next));
                  setBagConfirmed(false);
                }}
              >
                <Button.Label>+</Button.Label>
              </Button>
            </View>

            <PressableFeedback
              onPress={() => setBagConfirmed((prev) => !prev)}
              className={`flex-row items-center gap-2 rounded-2xl border px-3 py-2.5 ${
                bagConfirmed ? 'border-success bg-success/10' : 'border-border bg-background'
              }`}
            >
              <Ionicons
                name={bagConfirmed ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={bagConfirmed ? '#16A34A' : '#64748B'}
              />
              <Text className="text-xs font-semibold text-foreground">
                {bagConfirmed
                  ? `Confirmed ${Number.parseInt(bagCountText, 10) || 1} laundry bag(s) sealed`
                  : 'Confirm Bag Count'}
              </Text>
            </PressableFeedback>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-semibold text-foreground">Photo Proof Upload</Text>
            {proofPhotoUri ? (
              <Image
                source={{ uri: proofPhotoUri }}
                className="h-44 w-full rounded-2xl bg-background"
                resizeMode="cover"
              />
            ) : null}
            <View className="flex-row gap-3">
              <PressableFeedback
                isDisabled={uploadingPhoto}
                onPress={() => void pickProofPhoto(true)}
                className="flex-1 items-center rounded-xl border border-accent bg-accent/10 px-3 py-2.5"
              >
                <Text className="text-xs font-semibold text-accent">
                  {uploadingPhoto ? 'Uploading...' : proofPhotoUri ? 'Retake Photo' : 'Take Photo'}
                </Text>
              </PressableFeedback>
              <PressableFeedback
                isDisabled={uploadingPhoto}
                onPress={() => void pickProofPhoto(false)}
                className="flex-1 items-center rounded-xl border border-border bg-background px-3 py-2.5"
              >
                <Text className="text-xs font-semibold text-foreground">
                  {proofPhotoUri ? 'Choose Another' : 'Choose from Library'}
                </Text>
              </PressableFeedback>
            </View>
          </View>

          <View className="gap-1">
            <Text className="text-xs font-medium text-muted">Handover Notes (Optional)</Text>
            <Input
              value={driverNotes}
              onChangeText={setDriverNotes}
              placeholder="e.g., Left at security desk or handed to customer"
              className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
            />
          </View>

          <Button
            className="rounded-full"
            isDisabled={submitting || uploadingPhoto}
            onPress={() => void handleCompleteLeg()}
          >
            <Button.Label>
              {submitting
                ? 'Submitting...'
                : resolvedLeg === 'pickup'
                  ? 'Complete Pickup Leg'
                  : 'Complete Return Delivery'}
            </Button.Label>
          </Button>
        </Card>
      ) : null}
    </ScrollView>
  );
}
