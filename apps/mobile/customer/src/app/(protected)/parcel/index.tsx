import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import {
  ArrowUpDownIcon,
  BoxesIcon,
  BoxIcon,
  Building01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  File01Icon,
  Home01Icon,
  Location01Icon,
  Navigation03Icon,
  PackageIcon,
} from '@hugeicons/core-free-icons';
import { Button, Card, Chip, Input, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { PARCEL_SIZES, type ParcelSize } from '@org/constants';
import type { MobileFileAsset } from '@org/app-core';
import {
  AppEmptyState,
  BrandHeader,
  DriverInfoCard,
  FileUpload,
  PaymentGatewaySheet,
  SegmentedControl,
  detectCurrentLocation,
  mobileAppName,
  useLivePolling,
  useToast,
  type MobilePaymentGatewayStatus,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { searchCustomerAddresses, type CustomerGeocodedLocation } from '../../../lib/geocoder';

interface ParcelEstimateResponse {
  distanceKm: number;
  estimatedMinutes: number;
  estimatedFee: string;
  currency: string;
}

interface SavedAddressSummary {
  id: string;
  label: string;
  addressLine1: string;
  city: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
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

interface ParcelPaymentSheetState {
  visible: boolean;
  parcelId: string | null;
  status: MobilePaymentGatewayStatus;
  message: string;
}

const SIZE_OPTIONS: Array<{
  key: ParcelSize;
  label: string;
  weightLabel: string;
  capacityHint: string;
  icon: IconSvgElement;
}> = [
  {
    key: PARCEL_SIZES.DOCUMENT,
    label: 'Document',
    weightLabel: 'Up to 1 kg',
    capacityHint: 'Envelopes, keys, files',
    icon: File01Icon,
  },
  {
    key: PARCEL_SIZES.SMALL,
    label: 'Small',
    weightLabel: '<5 kg',
    capacityHint: 'Lunch box, shoes, gifts',
    icon: PackageIcon,
  },
  {
    key: PARCEL_SIZES.MEDIUM,
    label: 'Medium',
    weightLabel: '<12 kg',
    capacityHint: 'Grocery bag, small box',
    icon: BoxIcon,
  },
  {
    key: PARCEL_SIZES.LARGE,
    label: 'Large',
    weightLabel: '<25 kg',
    capacityHint: 'Cartons, home supplies',
    icon: BoxesIcon,
  },
];

const CONTENT_PRESETS = [
  'Documents',
  'Food Box',
  'Groceries',
  'Electronics',
  'Keys / Clothes',
] as const;

function getSavedPlaceIcon(label: string): IconSvgElement {
  const lower = label.trim().toLowerCase();
  if (lower.includes('home')) return Home01Icon;
  if (lower.includes('work') || lower.includes('office')) return Building01Icon;
  return Location01Icon;
}

async function geocodePlace(query: string): Promise<{ lat: number; lng: number } | null> {
  const [result] = await searchCustomerAddresses(query);
  return result ? { lat: result.latitude, lng: result.longitude } : null;
}

export default function CustomerParcelScreen() {
  const { showToast } = useToast();
  const [accent, muted] = useThemeColor(['accent', 'muted']);
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dropoffCoords, setDropoffCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [pickupSuggestions, setPickupSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [dropoffSuggestions, setDropoffSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddressSummary[]>([]);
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
  const [paymentSheet, setPaymentSheet] = useState<ParcelPaymentSheetState>({
    visible: false,
    parcelId: null,
    status: 'pending',
    message: '',
  });
  const parcelKeyRef = useRef(`parcel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const loadParcels = useCallback(async () => {
    try {
      const [list, addresses] = await Promise.all([
        mobileCustomerApi.request<ParcelItem[]>('/parcels/mine').catch(() => []),
        mobileCustomerApi.request<SavedAddressSummary[]>('/customers/addresses').catch(() => []),
      ]);
      setParcels(list);
      setSavedAddresses(addresses);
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

  const handleSwapAddresses = () => {
    const prevPickup = pickupAddress;
    const prevPickupCoords = pickupCoords;
    setPickupAddress(dropoffAddress);
    setDropoffAddress(prevPickup);
    setPickupCoords(dropoffCoords);
    setDropoffCoords(prevPickupCoords);
    setPickupSuggestions([]);
    setDropoffSuggestions([]);
    setEstimate(null);
  };

  const handleApplyContentPreset = (preset: string) => {
    setPackageDescription((prev) => {
      const parts = prev
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const existsIdx = parts.findIndex((p) => p.toLowerCase() === preset.toLowerCase());
      if (existsIdx >= 0) {
        parts.splice(existsIdx, 1);
        return parts.join(', ');
      }
      return [...parts, preset].join(', ');
    });
  };

  const handleEstimateParcel = useCallback(
    async (sizeOverride?: ParcelSize, silent = false) => {
      if (!pickupAddress.trim() || !dropoffAddress.trim()) {
        if (!silent) {
          showToast({
            title: 'Addresses required',
            description: 'Enter both pickup and dropoff addresses to get a price estimate.',
            tone: 'warning',
          });
        }
        return;
      }
      setEstimating(true);
      try {
        const resolvedPickup = pickupCoords ?? (await geocodePlace(pickupAddress.trim()));
        const resolvedDropoff = dropoffCoords ?? (await geocodePlace(dropoffAddress.trim()));
        if (!resolvedPickup || !resolvedDropoff) {
          if (!silent) {
            showToast({
              title: 'Locations not found',
              description: 'Enter more specific pickup and dropoff addresses.',
              tone: 'warning',
            });
          }
          return;
        }
        const est = await mobileCustomerApi.request<ParcelEstimateResponse>('/parcels/estimate', {
          method: 'POST',
          body: JSON.stringify({
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
            packageSize: sizeOverride ?? packageSize,
          }),
        });
        setEstimate(est);
      } catch (err) {
        if (!silent) {
          showToast({
            title: 'Estimate failed',
            description: err instanceof Error ? err.message : 'Unable to estimate parcel fee',
            tone: 'danger',
          });
        }
      } finally {
        setEstimating(false);
      }
    },
    [dropoffAddress, dropoffCoords, packageSize, pickupAddress, pickupCoords, showToast],
  );

  const handleSelectPackageSize = (nextSize: ParcelSize) => {
    setPackageSize(nextSize);
    if (pickupCoords && dropoffCoords) {
      void handleEstimateParcel(nextSize, true);
    } else if (estimate) {
      setEstimate(null);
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

  const checkParcelPaymentStatus = useCallback(async (parcelId: string): Promise<boolean> => {
    const detail = await mobileCustomerApi.request<{
      status?: string;
      paymentStatus?: string;
      deliveryJob?: { status?: string; paymentStatus?: string };
    }>(`/parcels/${encodeURIComponent(parcelId)}`);
    const paymentStatus = detail.paymentStatus ?? detail.deliveryJob?.paymentStatus;
    const jobStatus = detail.status ?? detail.deliveryJob?.status;
    if (paymentStatus === 'captured') {
      setPaymentSheet((prev) => ({
        ...prev,
        status: 'success',
        message: 'Payment confirmed! Your parcel pickup is being arranged.',
      }));
      return true;
    }
    if (paymentStatus === 'failed' || jobStatus === 'cancelled') {
      setPaymentSheet((prev) => ({
        ...prev,
        status: 'failed',
        message: 'Payment failed or was cancelled. Please retry.',
      }));
    }
    return false;
  }, []);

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

      const created = await mobileCustomerApi.request<{
        deliveryJob?: { id?: string; paymentStatus?: string };
      }>('/parcels/request', {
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
      const createdId = created?.deliveryJob?.id;
      if (paymentMethod === 'online' && createdId) {
        const captured = created?.deliveryJob?.paymentStatus === 'captured';
        setPaymentSheet({
          visible: true,
          parcelId: createdId,
          status: captured ? 'success' : 'pending',
          message: captured
            ? 'Payment confirmed! Your parcel pickup is being arranged.'
            : 'Online payment is pending. Check status below once you have paid.',
        });
      }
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

  const selectedSizeMeta = SIZE_OPTIONS.find((opt) => opt.key === packageSize) ?? SIZE_OPTIONS[1];

  return (
    <ScrollView
      className="flex-1 bg-background"
      keyboardShouldPersistTaps="handled"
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

      <Card className="rounded-3xl border border-border bg-surface p-4 shadow-sm">
        <View className="gap-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1">
              <Text className="text-base font-extrabold text-foreground">Send a Package</Text>
              <Text className="text-xs text-muted">Door-to-door express pickup & drop</Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <PressableFeedback
                onPress={handleSwapAddresses}
                accessibilityRole="button"
                accessibilityLabel="Swap pickup and dropoff addresses"
                className="h-10 flex-row items-center gap-1.5 rounded-full border border-border bg-surface-secondary px-3"
              >
                <HugeiconsIcon icon={ArrowUpDownIcon} size={14} color={accent} />
                <Text className="text-xs font-bold text-foreground">Swap</Text>
              </PressableFeedback>
              <Button
                size="sm"
                variant="secondary"
                className="h-10 rounded-full"
                onPress={async () => {
                  const loc = await detectCurrentLocation();
                  if (loc?.displayName) {
                    setPickupAddress(loc.displayName);
                    setPickupCoords({ lat: loc.latitude, lng: loc.longitude });
                    setPickupSuggestions([]);
                    setEstimate(null);
                    showToast({ title: 'Pickup GPS detected', tone: 'success' });
                  } else {
                    showToast({
                      title: 'GPS unavailable',
                      description: 'Enter pickup address manually.',
                      tone: 'warning',
                    });
                  }
                }}
              >
                <HugeiconsIcon icon={Navigation03Icon} size={13} color={accent} />
                <Button.Label>GPS</Button.Label>
              </Button>
            </View>
          </View>

          {/* Route Section */}
          <View className="gap-2.5 rounded-2xl border border-border bg-background p-3">
            <View className="flex-row items-center gap-2.5">
              <View className="h-3 w-3 rounded-full border-2 border-success bg-success/30" />
              <View className="flex-1">
                <Text className="mb-1 text-[10px] font-bold tracking-wider text-muted uppercase">
                  Pickup From
                </Text>
                <Input
                  value={pickupAddress}
                  onChangeText={(text) => {
                    setPickupAddress(text);
                    setPickupCoords(null);
                    setEstimate(null);
                  }}
                  placeholder="Pickup address"
                />
              </View>
            </View>

            {pickupSuggestions.length > 0 ? (
              <View className="ml-5 overflow-hidden rounded-2xl border border-border bg-surface">
                {pickupSuggestions.map((item) => (
                  <PressableFeedback
                    key={`pickup-${item.id}`}
                    onPress={() => {
                      setPickupAddress(item.displayName);
                      setPickupCoords({ lat: item.latitude, lng: item.longitude });
                      setPickupSuggestions([]);
                      setEstimate(null);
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

            {savedAddresses.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="ml-5">
                <View className="flex-row gap-1.5">
                  {savedAddresses.map((addr) => {
                    const formatted = `${addr.addressLine1}, ${addr.city}`;
                    const isSelected = pickupAddress === formatted;
                    return (
                      <Chip
                        key={`parcel-pickup-${addr.id}`}
                        size="sm"
                        variant={isSelected ? 'primary' : 'secondary'}
                        color={isSelected ? 'accent' : 'default'}
                        onPress={() => {
                          setPickupAddress(formatted);
                          setPickupCoords({ lat: addr.latitude, lng: addr.longitude });
                          setPickupSuggestions([]);
                          setEstimate(null);
                        }}
                      >
                        <HugeiconsIcon
                          icon={getSavedPlaceIcon(addr.label)}
                          size={12}
                          color={isSelected ? '#ffffff' : muted}
                        />
                        <Chip.Label>{addr.label}</Chip.Label>
                      </Chip>
                    );
                  })}
                </View>
              </ScrollView>
            ) : null}

            <View className="ml-1.5 h-3 w-0.5 bg-border" />

            <View className="flex-row items-center gap-2.5">
              <View className="h-3 w-3 rounded-sm border-2 border-danger bg-danger/30" />
              <View className="flex-1">
                <Text className="mb-1 text-[10px] font-bold tracking-wider text-muted uppercase">
                  Deliver To
                </Text>
                <Input
                  value={dropoffAddress}
                  onChangeText={(text) => {
                    setDropoffAddress(text);
                    setDropoffCoords(null);
                    setEstimate(null);
                  }}
                  placeholder="Dropoff address"
                />
              </View>
            </View>

            {dropoffSuggestions.length > 0 ? (
              <View className="ml-5 overflow-hidden rounded-2xl border border-border bg-surface">
                {dropoffSuggestions.map((item) => (
                  <PressableFeedback
                    key={`dropoff-${item.id}`}
                    onPress={() => {
                      setDropoffAddress(item.displayName);
                      setDropoffCoords({ lat: item.latitude, lng: item.longitude });
                      setDropoffSuggestions([]);
                      setEstimate(null);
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

            {savedAddresses.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="ml-5">
                <View className="flex-row gap-1.5">
                  {savedAddresses.map((addr) => {
                    const formatted = `${addr.addressLine1}, ${addr.city}`;
                    const isSelected = dropoffAddress === formatted;
                    return (
                      <Chip
                        key={`parcel-dropoff-${addr.id}`}
                        size="sm"
                        variant={isSelected ? 'primary' : 'secondary'}
                        color={isSelected ? 'accent' : 'default'}
                        onPress={() => {
                          setDropoffAddress(formatted);
                          setDropoffCoords({ lat: addr.latitude, lng: addr.longitude });
                          setDropoffSuggestions([]);
                          setEstimate(null);
                        }}
                      >
                        <HugeiconsIcon
                          icon={getSavedPlaceIcon(addr.label)}
                          size={12}
                          color={isSelected ? '#ffffff' : muted}
                        />
                        <Chip.Label>{addr.label}</Chip.Label>
                      </Chip>
                    );
                  })}
                </View>
              </ScrollView>
            ) : null}
          </View>

          {/* Recipient Details */}
          <View className="gap-2">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              Recipient Details
            </Text>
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
          </View>

          {/* Package Size & Weight Tier Cards */}
          <View className="gap-2">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              Package Size & Weight
            </Text>
            <View className="gap-2">
              {[SIZE_OPTIONS.slice(0, 2), SIZE_OPTIONS.slice(2, 4)].map((row, rowIdx) => (
                <View key={`size-row-${rowIdx}`} className="flex-row gap-2">
                  {row.map((opt) => {
                    const selected = packageSize === opt.key;
                    return (
                      <PressableFeedback
                        key={opt.key}
                        onPress={() => handleSelectPackageSize(opt.key)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`${opt.label} ${opt.weightLabel}, ${opt.capacityHint}`}
                        className={`flex-1 gap-1.5 rounded-2xl border p-3 ${
                          selected ? 'border-accent bg-accent/10' : 'border-border bg-background'
                        }`}
                      >
                        <View className="flex-row items-center justify-between gap-1">
                          <View
                            className={`h-9 w-9 items-center justify-center rounded-xl ${
                              selected ? 'bg-accent' : 'bg-surface'
                            }`}
                          >
                            <HugeiconsIcon
                              icon={opt.icon}
                              size={18}
                              color={selected ? '#ffffff' : accent}
                            />
                          </View>
                          <View className="flex-row items-center gap-1">
                            <View
                              className={`rounded-full px-2 py-0.5 ${
                                selected ? 'bg-accent/20' : 'bg-surface-secondary'
                              }`}
                            >
                              <Text
                                className={`text-[10px] font-bold ${
                                  selected ? 'text-accent' : 'text-muted'
                                }`}
                              >
                                {opt.weightLabel}
                              </Text>
                            </View>
                            {selected ? (
                              <HugeiconsIcon
                                icon={CheckmarkCircle02Icon}
                                size={15}
                                color={accent}
                              />
                            ) : null}
                          </View>
                        </View>
                        <Text className="text-sm font-extrabold text-foreground">{opt.label}</Text>
                        <Text className="text-[11px] leading-4 text-muted">{opt.capacityHint}</Text>
                      </PressableFeedback>
                    );
                  })}
                </View>
              ))}
            </View>
          </View>

          {/* Package Contents Preset Chips + Description */}
          <View className="gap-2">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              What are you sending?
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
              <View className="flex-row gap-1.5 px-1">
                {CONTENT_PRESETS.map((preset) => {
                  const isActive = packageDescription
                    .split(',')
                    .map((part) => part.trim().toLowerCase())
                    .includes(preset.toLowerCase());
                  return (
                    <Chip
                      key={preset}
                      size="sm"
                      variant={isActive ? 'primary' : 'secondary'}
                      color={isActive ? 'accent' : 'default'}
                      onPress={() => handleApplyContentPreset(preset)}
                    >
                      <Chip.Label>{preset}</Chip.Label>
                    </Chip>
                  );
                })}
              </View>
            </ScrollView>
            <Input
              value={packageDescription}
              onChangeText={setPackageDescription}
              placeholder="Package note (e.g. Keys, Documents, Fragile)"
            />
          </View>

          <FileUpload
            label="Parcel Photo *"
            accept="image/jpeg"
            maxSizeMb={5}
            value={parcelImageUrl}
            isUploading={uploadingParcelImage}
            onUpload={(file) => handleUploadParcelImage(file as MobileFileAsset)}
          />

          <View className="gap-1.5">
            <Text className="text-xs font-semibold text-muted">Payment Method</Text>
            <SegmentedControl
              value={paymentMethod}
              onChange={(v) => setPaymentMethod(v as 'online' | 'cod')}
              options={[
                { value: 'online', label: 'Online' },
                { value: 'cod', label: 'Cash (COD)' },
              ]}
            />
          </View>

          {estimate ? (
            <View className="gap-2.5 rounded-2xl border border-accent/25 bg-accent/5 p-3.5">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-extrabold tracking-wider text-accent uppercase">
                  Fare & ETA Breakdown
                </Text>
                <View className="flex-row items-center gap-1 rounded-full bg-surface px-2.5 py-1">
                  <HugeiconsIcon icon={Clock01Icon} size={12} color={accent} />
                  <Text className="text-[11px] font-bold text-foreground">
                    ~{estimate.estimatedMinutes} mins • {estimate.distanceKm.toFixed(1)} km
                  </Text>
                </View>
              </View>
              <View className="gap-1">
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Package Tier</Text>
                  <Text className="text-xs font-semibold text-foreground">
                    {selectedSizeMeta.label} ({selectedSizeMeta.weightLabel})
                  </Text>
                </View>
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Payment</Text>
                  <Text className="text-xs font-semibold text-foreground">
                    {paymentMethod === 'online' ? 'Online' : 'Cash (COD)'}
                  </Text>
                </View>
              </View>
              <View className="flex-row items-center justify-between border-t border-border pt-2">
                <Text className="text-sm font-bold text-foreground">Estimated Delivery Fee</Text>
                <Text className="text-lg font-extrabold text-accent">₹{estimate.estimatedFee}</Text>
              </View>
            </View>
          ) : null}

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
                    Alert.alert(
                      'Cancel Parcel',
                      'Are you sure you want to cancel this parcel pickup?',
                      [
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
                      ],
                    );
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

      <PaymentGatewaySheet
        visible={paymentSheet.visible}
        title="Parcel Payment"
        provider={null}
        status={paymentSheet.status}
        message={paymentSheet.message}
        onOpenCheckout={async (url) => {
          await WebBrowser.openBrowserAsync(url);
        }}
        onCheckStatus={
          paymentSheet.parcelId ? () => checkParcelPaymentStatus(paymentSheet.parcelId!) : undefined
        }
        onRetry={
          paymentSheet.parcelId
            ? () => {
                const id = paymentSheet.parcelId!;
                setPaymentSheet((prev) => ({
                  ...prev,
                  status: 'pending',
                  message: 'Checking payment status...',
                }));
                void checkParcelPaymentStatus(id).catch(() => {
                  setPaymentSheet((prev) => ({
                    ...prev,
                    status: 'failed',
                    message: 'Unable to verify payment. Please retry.',
                  }));
                });
              }
            : undefined
        }
        primaryActionLabel={paymentSheet.status === 'success' ? 'Track Parcel' : 'View Parcel'}
        onPrimaryAction={() => {
          const targetId = paymentSheet.parcelId;
          setPaymentSheet((prev) => ({ ...prev, visible: false }));
          if (targetId) router.push(`/parcel/${targetId}`);
        }}
        onClose={() => {
          const targetId = paymentSheet.parcelId;
          setPaymentSheet((prev) => ({ ...prev, visible: false }));
          if (targetId) router.push(`/parcel/${targetId}`);
        }}
      />
    </ScrollView>
  );
}
