import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Input, PressableFeedback } from 'heroui-native';
import { PARCEL_SIZES, type ParcelSize } from '@org/constants';
import type { MobileFileAsset } from '@org/app-core';
import {
  AppEmptyState,
  BrandHeader,
  DriverInfoCard,
  FileUpload,
  SegmentedControl,
  detectCurrentLocation,
  mobileAppName,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { searchCustomerAddresses, type CustomerGeocodedLocation } from '../../../lib/geocoder';

interface ParcelEstimateResponse {
  distanceKm: number;
  estimatedMinutes: number;
  estimatedFee: string;
  currency: string;
}

interface ParcelItem {
  id: string;
  status: string;
  estimatedDistanceKm: number;
  payoutAmount: string;
  currency: string;
  pickupAddress: string;
  dropoffAddress: string;
  createdAt: string;
  driver?: {
    name: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
}

const SIZE_OPTIONS: Array<{ key: ParcelSize; label: string }> = [
  { key: PARCEL_SIZES.DOCUMENT, label: 'Document' },
  { key: PARCEL_SIZES.SMALL, label: 'Small (<5 kg)' },
  { key: PARCEL_SIZES.MEDIUM, label: 'Medium (<12 kg)' },
  { key: PARCEL_SIZES.LARGE, label: 'Large (<25 kg)' },
];

async function geocodePlace(query: string): Promise<{ lat: number; lng: number } | null> {
  const [result] = await searchCustomerAddresses(query);
  return result ? { lat: result.latitude, lng: result.longitude } : null;
}

export default function CustomerParcelScreen() {
  const { showToast } = useToast();
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dropoffCoords, setDropoffCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [pickupSuggestions, setPickupSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [dropoffSuggestions, setDropoffSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [packageDescription, setPackageDescription] = useState('');
  const [parcelImageUrl, setParcelImageUrl] = useState<string | undefined>(undefined);
  const [uploadingParcelImage, setUploadingParcelImage] = useState(false);
  const [packageSize, setPackageSize] = useState<ParcelSize>(PARCEL_SIZES.SMALL);
  const [paymentMethod, setPaymentMethod] = useState<'online' | 'cod'>('online');
  const [estimate, setEstimate] = useState<ParcelEstimateResponse | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [parcels, setParcels] = useState<ParcelItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const parcelKeyRef = useRef(`parcel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const loadParcels = useCallback(async () => {
    try {
      const list = await mobileCustomerApi.request<ParcelItem[]>('/parcels/mine').catch(() => []);
      setParcels(list);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void loadParcels().finally(() => setLoading(false));
  }, [loadParcels]);

  useLivePolling(
    loadParcels,
    15_000,
    parcels.some((p) => p.status !== 'delivered' && p.status !== 'cancelled'),
  );

  useEffect(() => {
    const trimmed = pickupAddress.trim();
    if (pickupCoords || trimmed.length < 2) {
      setPickupSuggestions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const items = await searchCustomerAddresses(trimmed);
          if (active) setPickupSuggestions(items.slice(0, 4));
        } catch {
          if (active) setPickupSuggestions([]);
        }
      })();
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pickupAddress, pickupCoords]);

  useEffect(() => {
    const trimmed = dropoffAddress.trim();
    if (dropoffCoords || trimmed.length < 2) {
      setDropoffSuggestions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const items = await searchCustomerAddresses(trimmed);
          if (active) setDropoffSuggestions(items.slice(0, 4));
        } catch {
          if (active) setDropoffSuggestions([]);
        }
      })();
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [dropoffAddress, dropoffCoords]);

  const handleEstimateParcel = async () => {
    if (!pickupAddress.trim() || !dropoffAddress.trim()) {
      showToast({
        title: 'Addresses required',
        description: 'Enter both pickup and dropoff addresses to get a price estimate.',
        tone: 'warning',
      });
      return;
    }
    setEstimating(true);
    try {
      const resolvedPickup = pickupCoords ?? (await geocodePlace(pickupAddress.trim()));
      const resolvedDropoff = dropoffCoords ?? (await geocodePlace(dropoffAddress.trim()));
      if (!resolvedPickup || !resolvedDropoff) {
        showToast({
          title: 'Locations not found',
          description: 'Enter more specific pickup and dropoff addresses.',
          tone: 'warning',
        });
        return;
      }
      const est = await mobileCustomerApi.request<ParcelEstimateResponse>('/parcels/estimate', {
        method: 'POST',
        body: JSON.stringify({
          pickupLatitude: resolvedPickup.lat,
          pickupLongitude: resolvedPickup.lng,
          dropoffLatitude: resolvedDropoff.lat,
          dropoffLongitude: resolvedDropoff.lng,
          packageSize,
        }),
      });
      setEstimate(est);
    } catch (err) {
      showToast({
        title: 'Estimate failed',
        description: err instanceof Error ? err.message : 'Unable to estimate parcel fee',
        tone: 'danger',
      });
    } finally {
      setEstimating(false);
    }
  };

  const handleUploadParcelImage = async (asset: MobileFileAsset) => {
    setUploadingParcelImage(true);
    try {
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: asset.name,
        type: asset.type || 'image/jpeg',
      } as unknown as Blob);
      const uploaded = await mobileCustomerApi.request<{ url: string }>('/uploads/parcel', {
        method: 'POST',
        body: formData,
      });
      setParcelImageUrl(uploaded.url);
    } catch (err) {
      showToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload parcel photo.',
        tone: 'danger',
      });
    } finally {
      setUploadingParcelImage(false);
    }
  };

  const handleRequestParcel = async () => {
    if (!parcelImageUrl) {
      showToast({
        title: 'Parcel photo required',
        description: 'Please upload a photo of the parcel before requesting pickup.',
        tone: 'warning',
      });
      return;
    }
    if (
      !pickupAddress.trim() ||
      !dropoffAddress.trim() ||
      !recipientName.trim() ||
      recipientPhone.trim().length < 7
    ) {
      showToast({
        title: 'Recipient details required',
        description: 'Enter pickup, dropoff, recipient name, and a valid phone number.',
        tone: 'warning',
      });
      return;
    }

    setSubmitting(true);
    try {
      const [resolvedPickup, resolvedDropoff] = await Promise.all([
        pickupCoords ? Promise.resolve(pickupCoords) : geocodePlace(pickupAddress.trim()),
        dropoffCoords ? Promise.resolve(dropoffCoords) : geocodePlace(dropoffAddress.trim()),
      ]);
      if (!resolvedPickup || !resolvedDropoff) {
        showToast({
          title: 'Locations not found',
          description: 'Enter more specific pickup and dropoff addresses.',
          tone: 'warning',
        });
        return;
      }

      const est = await mobileCustomerApi
        .request<ParcelEstimateResponse>('/parcels/estimate', {
          method: 'POST',
          body: JSON.stringify({
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
            packageSize,
          }),
        })
        .catch(() => null);
      if (est) setEstimate(est);

      await mobileCustomerApi.request('/parcels/request', {
        method: 'POST',
        body: JSON.stringify({
          pickupAddress: pickupAddress.trim(),
          dropoffAddress: dropoffAddress.trim(),
          pickupLatitude: resolvedPickup.lat,
          pickupLongitude: resolvedPickup.lng,
          dropoffLatitude: resolvedDropoff.lat,
          dropoffLongitude: resolvedDropoff.lng,
          recipientName: recipientName.trim(),
          recipientPhone: recipientPhone.trim(),
          packageSize,
          paymentMethod,
          packageDescription: packageDescription.trim() || undefined,
          idempotencyKey: parcelKeyRef.current,
        }),
      });
      parcelKeyRef.current = `parcel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      showToast({
        title: 'Parcel pickup requested',
        description: `Nearby ${mobileAppName} drivers have been notified.`,
        tone: 'success',
      });
      setRecipientName('');
      setRecipientPhone('');
      setPackageDescription('');
      await loadParcels();
    } catch (err) {
      showToast({
        title: 'Parcel request failed',
        description: err instanceof Error ? err.message : 'Unable to book parcel pickup',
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

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadParcels();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader subtitle="EXPRESS PARCEL & COURIER" />

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-base font-bold text-foreground">Send a Package</Text>
            <Button
              size="sm"
              variant="ghost"
              onPress={async () => {
                const loc = await detectCurrentLocation();
                if (loc?.displayName) {
                  setPickupAddress(loc.displayName);
                  setPickupCoords({ lat: loc.latitude, lng: loc.longitude });
                  setPickupSuggestions([]);
                  showToast({ title: 'Pickup GPS detected', tone: 'success' });
                } else {
                  showToast({ title: 'GPS unavailable', description: 'Enter pickup address manually.', tone: 'warning' });
                }
              }}
            >
              <Button.Label>Use GPS</Button.Label>
            </Button>
          </View>
          <Input
            value={pickupAddress}
            onChangeText={(text) => {
              setPickupAddress(text);
              setPickupCoords(null);
            }}
            placeholder="Pickup address"
          />
          {pickupSuggestions.length > 0 ? (
            <View className="overflow-hidden rounded-2xl border border-border bg-surface-secondary">
              {pickupSuggestions.map((item) => (
                <PressableFeedback
                  key={`pickup-${item.id}`}
                  onPress={() => {
                    setPickupAddress(item.displayName);
                    setPickupCoords({ lat: item.latitude, lng: item.longitude });
                    setPickupSuggestions([]);
                  }}
                  className="border-b border-separator px-3.5 py-2.5"
                >
                  <Text className="text-xs font-medium text-foreground" numberOfLines={2}>
                    {item.displayName}
                  </Text>
                </PressableFeedback>
              ))}
            </View>
          ) : null}
          <Input
            value={dropoffAddress}
            onChangeText={(text) => {
              setDropoffAddress(text);
              setDropoffCoords(null);
            }}
            placeholder="Dropoff address"
          />
          {dropoffSuggestions.length > 0 ? (
            <View className="overflow-hidden rounded-2xl border border-border bg-surface-secondary">
              {dropoffSuggestions.map((item) => (
                <PressableFeedback
                  key={`dropoff-${item.id}`}
                  onPress={() => {
                    setDropoffAddress(item.displayName);
                    setDropoffCoords({ lat: item.latitude, lng: item.longitude });
                    setDropoffSuggestions([]);
                  }}
                  className="border-b border-separator px-3.5 py-2.5"
                >
                  <Text className="text-xs font-medium text-foreground" numberOfLines={2}>
                    {item.displayName}
                  </Text>
                </PressableFeedback>
              ))}
            </View>
          ) : null}
          <Input
            value={recipientName}
            onChangeText={setRecipientName}
            placeholder="Recipient full name"
          />
          <Input
            value={recipientPhone}
            onChangeText={setRecipientPhone}
            keyboardType="phone-pad"
            placeholder="Recipient mobile number"
          />
          <Input
            value={packageDescription}
            onChangeText={setPackageDescription}
            placeholder="Package note (e.g. Keys, Documents, Fragile)"
          />

          <FileUpload
            label="Parcel Photo *"
            accept="image/jpeg"
            maxSizeMb={5}
            value={parcelImageUrl}
            isUploading={uploadingParcelImage}
            onUpload={(file) => handleUploadParcelImage(file as MobileFileAsset)}
          />

          <View className="flex-row flex-wrap gap-2 pt-1">
            {SIZE_OPTIONS.map((opt) => {
              const selected = packageSize === opt.key;
              return (
                <Button
                  key={opt.key}
                  size="sm"
                  variant={selected ? 'primary' : 'secondary'}
                  className="rounded-full"
                  onPress={() => setPackageSize(opt.key)}
                >
                  <Button.Label>{opt.label}</Button.Label>
                </Button>
              );
            })}
          </View>

          {estimate ? (
            <View className="flex-row items-center justify-between rounded-2xl bg-background px-3.5 py-2.5">
              <Text className="text-xs font-medium text-muted">
                Est. {estimate.distanceKm.toFixed(1)} km • ~{estimate.estimatedMinutes} mins
              </Text>
              <Text className="text-base font-extrabold text-accent">₹{estimate.estimatedFee}</Text>
            </View>
          ) : null}

          <SegmentedControl
            value={paymentMethod}
            onChange={(v) => setPaymentMethod(v as 'online' | 'cod')}
            options={[
              { value: 'online', label: 'Online' },
              { value: 'cod', label: 'Cash (COD)' },
            ]}
          />

          <View className="flex-row gap-2">
            <Button
              className="flex-1 rounded-full"
              variant="secondary"
              isDisabled={estimating || submitting}
              onPress={() => void handleEstimateParcel()}
            >
              <Button.Label>{estimating ? 'Estimating...' : 'Get Price'}</Button.Label>
            </Button>
            <Button
              className="flex-1 rounded-full"
              isDisabled={submitting}
              onPress={() => void handleRequestParcel()}
            >
              <Button.Label>{submitting ? 'Booking...' : 'Book Pickup →'}</Button.Label>
            </Button>
          </View>
        </View>
      </Card>

      <Text className="text-base font-bold text-foreground">Your Parcel Deliveries</Text>
      {parcels.length === 0 ? (
        <AppEmptyState
          title="No parcels sent yet"
          description={`Send keys, documents, or packages across town with live ${mobileAppName} tracking.`}
        />
      ) : (
        <View className="gap-3">
          {parcels.map((parcel) => (
            <View
              key={parcel.id}
              className="gap-2.5 rounded-3xl border border-border bg-surface p-4 shadow-sm"
            >
              <PressableFeedback
                onPress={() => router.push(`/parcel/${parcel.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`View parcel ${parcel.id.slice(0, 8)}`}
                className="gap-2.5"
              >
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-bold text-foreground">
                    Parcel #{parcel.id.slice(0, 8).toUpperCase()}
                  </Text>
                  <View className="rounded-full bg-accent/15 px-2.5 py-0.5">
                    <Text className="text-[11px] font-semibold text-accent uppercase">
                      {parcel.status.replace(/_/g, ' ')}
                    </Text>
                  </View>
                </View>
                <Text className="text-xs text-muted" numberOfLines={2}>
                  {parcel.pickupAddress}
                </Text>
                <Text className="text-xs font-medium text-foreground" numberOfLines={2}>
                  → {parcel.dropoffAddress}
                </Text>
                {parcel.driver ? (
                  <DriverInfoCard
                    name={parcel.driver.name}
                    vehicleLabel={
                      parcel.driver.latitude !== null &&
                      parcel.driver.latitude !== undefined &&
                      parcel.driver.longitude !== null &&
                      parcel.driver.longitude !== undefined
                        ? `Live GPS: ${parcel.driver.latitude.toFixed(4)}, ${parcel.driver.longitude.toFixed(4)}`
                        : `${mobileAppName} Courier Partner`
                    }
                  />
                ) : null}
              </PressableFeedback>
              {['pending_assignment', 'offered', 'accepted'].includes(parcel.status) ? (
                <Button
                  size="sm"
                  variant="danger"
                  isDisabled={cancellingId === parcel.id}
                  onPress={() => {
                    Alert.alert('Cancel Parcel', 'Are you sure you want to cancel this parcel pickup?', [
                      { text: 'Keep', style: 'cancel' },
                      {
                        text: 'Cancel Parcel',
                        style: 'destructive',
                        onPress: () => {
                          void (async () => {
                            setCancellingId(parcel.id);
                            try {
                              await mobileCustomerApi.request(`/parcels/${parcel.id}/cancel`, {
                                method: 'POST',
                              });
                              showToast({ title: 'Parcel cancelled', tone: 'info' });
                              await loadParcels();
                            } catch (err) {
                              showToast({
                                title: 'Cancel failed',
                                description:
                                  err instanceof Error ? err.message : 'Unable to cancel parcel',
                                tone: 'danger',
                              });
                            } finally {
                              setCancellingId(null);
                            }
                          })();
                        },
                      },
                    ]);
                  }}
                >
                  <Button.Label>
                    {cancellingId === parcel.id ? 'Cancelling...' : 'Cancel Parcel'}
                  </Button.Label>
                </Button>
              ) : null}
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
