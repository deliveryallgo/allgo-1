import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from 'react';
import { Alert,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import {
  ArrowUpDownIcon,
  BoxesIcon,
  BoxIcon,
  Building01Icon,
  CheckmarkCircle02Icon,
  File01Icon,
  Home01Icon,
  Location01Icon,
  Navigation03Icon,
  PackageIcon,
} from '@hugeicons/core-free-icons';
import { Button, Card, Chip, Input, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { PARCEL_SIZES, type ParcelSize } from '@org/constants';
import type {
  MobileFileAsset,
  SharedFareRow,
  SharedScheduleSlot,
  SharedStopPoint,
} from '@org/app-core';
import {
  AppEmptyState,
  BrandHeader,
  DriverInfoCard,
  FileUpload,
  MapPreview,
  PaymentGatewaySheet,
  PriceSummary,
  QuantityStepper,
  ScheduleSlotPicker,
  SegmentedControl,
  SkeletonCard,
  SwitchRow,
  detectCurrentLocation,
  mobileAppName,
  useLivePolling,
  useToast,
  type MobilePaymentCheckoutPayload,
  type MobilePaymentGatewayProvider,
  type MobilePaymentGatewayStatus,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { searchCustomerAddresses, type CustomerGeocodedLocation } from '../../../lib/geocoder';

interface ParcelEstimateResponse {
  distanceKm: number;
  estimatedMinutes: number;
  baseDistanceFare: number;
  weightSurcharge: number;
  billableWeightKg: number;
  helperFee: number;
  insuranceFee: number;
  extraStopsFee: number;
  extraStopCount: number;
  subtotal: number;
  gstAmount: number;
  fee: number;
  totalAmount: number;
  estimatedFee: string;
  currency: string;
  rows: SharedFareRow[];
}

interface ExtraDropoffStop {
  id: string;
  address: string;
  coords: { lat: number; lng: number } | null;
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
  rtoStatus?: string | null;
  estimatedDistanceKm: number;
  payoutAmount: string;
  feeAmount?: string | null;
  currency: string;
  pickupAddress: string;
  dropoffAddress: string;
  publicTrackingToken?: string | null;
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
  provider?: MobilePaymentGatewayProvider | null;
  status: MobilePaymentGatewayStatus;
  message: string;
  providerTransactionId?: string | null;
  checkoutPayload?: MobilePaymentCheckoutPayload | null;
  clientSecret?: string | null;
}

const MAX_EXTRA_STOPS = 4; // 1 primary dropoff + up to 4 extra = 5 max dropoff stops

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

const GOODS_CATEGORIES = [
  'Documents',
  'Food & Tiffin',
  'Groceries',
  'Electronics',
  'Apparel & Keys',
  'Fragile / Glass',
  'Home Shifting',
] as const;

function buildUpcomingScheduleSlots(): SharedScheduleSlot[] {
  const windows = [
    { startHour: 9, endHour: 11, label: '9 AM – 11 AM' },
    { startHour: 11, endHour: 13, label: '11 AM – 1 PM' },
    { startHour: 14, endHour: 16, label: '2 PM – 4 PM' },
    { startHour: 16, endHour: 18, label: '4 PM – 6 PM' },
    { startHour: 18, endHour: 20, label: '6 PM – 8 PM' },
  ];
  const now = new Date();
  const slots: SharedScheduleSlot[] = [];
  for (let dayOffset = 0; dayOffset < 3; dayOffset += 1) {
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
    for (const win of windows) {
      const start = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate(),
        win.startHour,
        0,
        0,
        0,
      );
      const end = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate(),
        win.endHour,
        0,
        0,
        0,
      );
      const isAvailable = start.getTime() > now.getTime() + 30 * 60_000;
      slots.push({
        id: `${dayOffset}-${win.startHour}`,
        label: win.label,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        isAvailable,
      });
    }
  }
  return slots;
}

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
  const [extraStops, setExtraStops] = useState<ExtraDropoffStop[]>([]);
  const [pickupSuggestions, setPickupSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [dropoffSuggestions, setDropoffSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddressSummary[]>([]);

  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [packageDescription, setPackageDescription] = useState('');
  const [parcelImageUrl, setParcelImageUrl] = useState<string | undefined>(undefined);
  const [uploadingParcelImage, setUploadingParcelImage] = useState(false);

  const [packageSize, setPackageSize] = useState<ParcelSize>(PARCEL_SIZES.SMALL);
  const [weightKgText, setWeightKgText] = useState('');
  const [lengthCmText, setLengthCmText] = useState('');
  const [widthCmText, setWidthCmText] = useState('');
  const [heightCmText, setHeightCmText] = useState('');
  const [goodsCategory, setGoodsCategory] = useState<string>('Documents');
  const [isFragile, setIsFragile] = useState(false);
  const [declaredValueText, setDeclaredValueText] = useState('');

  const [helperCount, setHelperCount] = useState(0);
  const [loadingFloor, setLoadingFloor] = useState(0);
  const [unloadingFloor, setUnloadingFloor] = useState(0);
  const [hasLift, setHasLift] = useState(true);

  const [payerRole, setPayerRole] = useState<'sender' | 'receiver'>('sender');
  const [paymentMethod, setPaymentMethod] = useState<'online' | 'wallet' | 'cod'>('online');
  const [scheduleMode, setScheduleMode] = useState<'asap' | 'scheduled'>('asap');
  const scheduleSlots = useMemo(() => buildUpcomingScheduleSlots(), []);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [selectedSlotStartsAt, setSelectedSlotStartsAt] = useState<string | null>(null);
  const [restrictedItemsConfirmed, setRestrictedItemsConfirmed] = useState(false);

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
    provider: null,
    status: 'pending',
    message: '',
    providerTransactionId: null,
    checkoutPayload: null,
    clientSecret: null,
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
    parcels.some(
      (p) =>
        p.status !== 'delivered' && p.status !== 'cancelled' && p.rtoStatus !== 'rto_completed',
    ),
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

  const handleAddExtraStop = () => {
    if (extraStops.length >= MAX_EXTRA_STOPS) {
      showToast({
        title: 'Maximum stops reached',
        description: 'Up to 5 total dropoff stops are supported per parcel.',
        tone: 'warning',
      });
      return;
    }
    setExtraStops((prev) => [
      ...prev,
      { id: `stop-${Date.now()}-${prev.length}`, address: '', coords: null },
    ]);
    setEstimate(null);
  };

  const parseProInputs = () => {
    const weightKg = Number.parseFloat(weightKgText);
    const lengthCm = Number.parseInt(lengthCmText, 10);
    const widthCm = Number.parseInt(widthCmText, 10);
    const heightCm = Number.parseInt(heightCmText, 10);
    const declaredValue = Number.parseFloat(declaredValueText);
    return {
      weightKg: Number.isFinite(weightKg) && weightKg > 0 ? weightKg : undefined,
      lengthCm: Number.isFinite(lengthCm) && lengthCm > 0 ? lengthCm : undefined,
      widthCm: Number.isFinite(widthCm) && widthCm > 0 ? widthCm : undefined,
      heightCm: Number.isFinite(heightCm) && heightCm > 0 ? heightCm : undefined,
      goodsCategory: goodsCategory || undefined,
      isFragile,
      declaredValue:
        Number.isFinite(declaredValue) && declaredValue > 0 ? declaredValue : undefined,
      helperCount,
      loadingFloor,
      unloadingFloor,
      hasLift,
      payerRole,
      scheduledAt:
        scheduleMode === 'scheduled' && selectedSlotStartsAt ? selectedSlotStartsAt : undefined,
    };
  };

  const resolveAllStops = async (
    resolvedDropoff: { lat: number; lng: number },
    resolvedDropoffAddress: string,
  ) => {
    const stops: Array<{ address: string; latitude: number; longitude: number }> = [
      {
        address: resolvedDropoffAddress,
        latitude: resolvedDropoff.lat,
        longitude: resolvedDropoff.lng,
      },
    ];
    for (const stop of extraStops) {
      const addr = stop.address.trim();
      if (!addr) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop
      const pt = stop.coords ?? (await geocodePlace(addr));
      if (!pt) {
        throw new Error(`Could not locate stop address "${addr}"`);
      }
      stops.push({ address: addr, latitude: pt.lat, longitude: pt.lng });
    }
    return stops;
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
        setPickupCoords(resolvedPickup);
        setDropoffCoords(resolvedDropoff);
        const allDropoffs = await resolveAllStops(resolvedDropoff, dropoffAddress.trim());
        const est = await mobileCustomerApi.request<ParcelEstimateResponse>('/parcels/estimate', {
          method: 'POST',
          body: JSON.stringify({
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
            packageSize: sizeOverride ?? packageSize,
            stops: allDropoffs,
            ...parseProInputs(),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      dropoffAddress,
      dropoffCoords,
      extraStops,
      goodsCategory,
      hasLift,
      heightCmText,
      helperCount,
      isFragile,
      lengthCmText,
      loadingFloor,
      packageSize,
      payerRole,
      pickupAddress,
      pickupCoords,
      scheduleMode,
      selectedSlotStartsAt,
      showToast,
      unloadingFloor,
      weightKgText,
      widthCmText,
      declaredValueText,
    ],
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
      let uploaded: { url: string };
      try {
        uploaded = await mobileCustomerApi.request<{ url: string }>('/uploads/parcel', {
          method: 'POST',
          body: formData,
        });
      } catch {
        uploaded = await mobileCustomerApi.request<{ url: string }>('/uploads/avatar', {
          method: 'POST',
          body: formData,
        });
      }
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
    if (!restrictedItemsConfirmed) {
      showToast({
        title: 'Confirmation required',
        description: 'Confirm your parcel does not contain prohibited or hazardous items.',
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
    if (scheduleMode === 'scheduled' && !selectedSlotStartsAt) {
      showToast({
        title: 'Schedule slot required',
        description: 'Choose a pickup time slot or switch back to ASAP.',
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

      const allDropoffs = await resolveAllStops(resolvedDropoff, dropoffAddress.trim());
      const proInputs = parseProInputs();

      const created = await mobileCustomerApi.request<{
        deliveryJob?: { id?: string; paymentStatus?: string };
        provider?: MobilePaymentGatewayProvider | null;
        providerTransactionId?: string | null;
        paymentStatus?: string | null;
        checkoutPayload?: MobilePaymentCheckoutPayload | null;
        clientSecret?: string | null;
      }>('/parcels/request', {
        method: 'POST',
        body: JSON.stringify({
          pickupAddress: pickupAddress.trim(),
          dropoffAddress: dropoffAddress.trim(),
          pickupLatitude: resolvedPickup.lat,
          pickupLongitude: resolvedPickup.lng,
          dropoffLatitude: resolvedDropoff.lat,
          dropoffLongitude: resolvedDropoff.lng,
          stops: allDropoffs,
          recipientName: recipientName.trim(),
          recipientPhone: recipientPhone.trim(),
          packageSize,
          paymentMethod,
          imageUrl: parcelImageUrl,
          restrictedItemsConfirmed: true,
          packageDescription: packageDescription.trim() || undefined,
          idempotencyKey: parcelKeyRef.current,
          ...proInputs,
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
      setExtraStops([]);
      const createdId = created?.deliveryJob?.id;
      const resolvedPaymentStatus =
        created?.paymentStatus ?? created?.deliveryJob?.paymentStatus ?? 'pending';

      if (paymentMethod === 'online' && createdId) {
        const captured = resolvedPaymentStatus === 'captured';
        setPaymentSheet({
          visible: true,
          parcelId: createdId,
          provider: created?.provider ?? 'razorpay',
          status: captured ? 'success' : 'pending',
          message: captured
            ? 'Payment confirmed! Your parcel pickup is being arranged.'
            : 'Complete online checkout below to confirm your parcel payment.',
          providerTransactionId: created?.providerTransactionId ?? null,
          checkoutPayload: created?.checkoutPayload ?? null,
          clientSecret: created?.clientSecret ?? null,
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

  const mapStops = useMemo<SharedStopPoint[]>(() => {
    const out: SharedStopPoint[] = [];
    if (pickupCoords) {
      out.push({
        id: 'pickup',
        label: pickupAddress.trim() || 'Pickup',
        latitude: pickupCoords.lat,
        longitude: pickupCoords.lng,
        sequence: 1,
        kind: 'pickup',
      });
    }
    if (dropoffCoords) {
      out.push({
        id: 'dropoff-1',
        label: dropoffAddress.trim() || 'Dropoff 1',
        latitude: dropoffCoords.lat,
        longitude: dropoffCoords.lng,
        sequence: 2,
        kind: extraStops.length > 0 ? 'stop' : 'dropoff',
      });
    }
    extraStops.forEach((stop, idx) => {
      if (stop.coords) {
        out.push({
          id: stop.id,
          label: stop.address.trim() || `Stop ${idx + 2}`,
          latitude: stop.coords.lat,
          longitude: stop.coords.lng,
          sequence: idx + 3,
          kind: idx === extraStops.length - 1 ? 'dropoff' : 'stop',
        });
      }
    });
    return out;
  }, [dropoffAddress, dropoffCoords, extraStops, pickupAddress, pickupCoords]);

  if (loading) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={4} />
        <SkeletonCard lines={2} />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadParcels();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader subtitle="PORTER PRO • EXPRESS PARCEL & MOVERS" />

      <Card className="rounded-3xl border border-border bg-surface p-4 shadow-none">
        <View className="gap-4">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1">
              <Text className="text-base font-extrabold text-foreground">Send a Package</Text>
              <Text className="text-xs text-muted">
                Multi-stop drops, helpers, insurance & scheduled pickup
              </Text>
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
                  Deliver To (Stop 1)
                </Text>
                <Input
                  value={dropoffAddress}
                  onChangeText={(text) => {
                    setDropoffAddress(text);
                    setDropoffCoords(null);
                    setEstimate(null);
                  }}
                  placeholder="Primary dropoff address"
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

            {/* Multi-Stop Extra Dropoffs */}
            {extraStops.map((stop, idx) => (
              <View key={stop.id} className="gap-1.5 border-t border-border pt-2">
                <View className="flex-row items-center justify-between">
                  <Text className="text-[10px] font-bold tracking-wider text-muted uppercase">
                    Dropoff Stop {idx + 2}
                  </Text>
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => {
                      setExtraStops((prev) => prev.filter((item) => item.id !== stop.id));
                      setEstimate(null);
                    }}
                  >
                    <Button.Label>Remove</Button.Label>
                  </Button>
                </View>
                <Input
                  value={stop.address}
                  onChangeText={(text) => {
                    setExtraStops((prev) =>
                      prev.map((item) =>
                        item.id === stop.id ? { ...item, address: text, coords: null } : item,
                      ),
                    );
                    setEstimate(null);
                  }}
                  placeholder={`Stop ${idx + 2} address`}
                />
              </View>
            ))}

            {extraStops.length < MAX_EXTRA_STOPS ? (
              <Button size="sm" variant="secondary" onPress={handleAddExtraStop}>
                <Button.Label>+ Add Dropoff Stop (up to 5)</Button.Label>
              </Button>
            ) : null}
          </View>

          {pickupCoords ? (
            <MapPreview
              point={{ latitude: pickupCoords.lat, longitude: pickupCoords.lng }}
              secondaryPoint={
                dropoffCoords ? { latitude: dropoffCoords.lat, longitude: dropoffCoords.lng } : null
              }
              label={pickupAddress.trim() || 'Pickup'}
              secondaryLabel={dropoffAddress.trim() || 'Dropoff'}
              etaMinutes={estimate?.estimatedMinutes ?? null}
              stops={mapStops.length > 0 ? mapStops : undefined}
              compact
            />
          ) : null}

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
              Package Size & Weight Tier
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

          {/* Weight, Dimensions & Insurance */}
          <View className="gap-2.5 rounded-2xl border border-border bg-background p-3">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              Weight, Dimensions & Insurance
            </Text>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Input
                  value={weightKgText}
                  onChangeText={(v) => {
                    setWeightKgText(v);
                    setEstimate(null);
                  }}
                  keyboardType="decimal-pad"
                  placeholder="Weight (kg)"
                />
              </View>
              <View className="flex-1">
                <Input
                  value={declaredValueText}
                  onChangeText={(v) => {
                    setDeclaredValueText(v);
                    setEstimate(null);
                  }}
                  keyboardType="decimal-pad"
                  placeholder="Declared Value (₹)"
                />
              </View>
            </View>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Input
                  value={lengthCmText}
                  onChangeText={(v) => {
                    setLengthCmText(v);
                    setEstimate(null);
                  }}
                  keyboardType="number-pad"
                  placeholder="L (cm)"
                />
              </View>
              <View className="flex-1">
                <Input
                  value={widthCmText}
                  onChangeText={(v) => {
                    setWidthCmText(v);
                    setEstimate(null);
                  }}
                  keyboardType="number-pad"
                  placeholder="W (cm)"
                />
              </View>
              <View className="flex-1">
                <Input
                  value={heightCmText}
                  onChangeText={(v) => {
                    setHeightCmText(v);
                    setEstimate(null);
                  }}
                  keyboardType="number-pad"
                  placeholder="H (cm)"
                />
              </View>
            </View>
            <SwitchRow
              label="Fragile Handling"
              description="Mark parcel for extra care during transit"
              value={isFragile}
              onValueChange={setIsFragile}
            />
          </View>

          {/* Goods Category & Description */}
          <View className="gap-2">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              Goods Category
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
              <View className="flex-row gap-1.5 px-1">
                {GOODS_CATEGORIES.map((category) => {
                  const isActive = goodsCategory === category;
                  return (
                    <Chip
                      key={category}
                      size="sm"
                      variant={isActive ? 'primary' : 'secondary'}
                      color={isActive ? 'accent' : 'default'}
                      onPress={() => setGoodsCategory(category)}
                    >
                      <Chip.Label>{category}</Chip.Label>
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

          {/* Helpers & Floor Carry */}
          <View className="gap-2.5 rounded-2xl border border-border bg-background p-3">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              Helpers & Floor Access
            </Text>
            <View className="flex-row items-center justify-between">
              <View className="flex-1">
                <Text className="text-sm font-medium text-foreground">Loading Helpers</Text>
                <Text className="text-xs text-muted">₹150 per helper (0–4)</Text>
              </View>
              <QuantityStepper
                value={helperCount}
                min={0}
                max={4}
                onChange={(next) => {
                  setHelperCount(next);
                  setEstimate(null);
                }}
              />
            </View>
            <View className="flex-row items-center justify-between">
              <View className="flex-1">
                <Text className="text-sm font-medium text-foreground">Pickup Floor</Text>
                <Text className="text-xs text-muted">0 = Ground floor</Text>
              </View>
              <QuantityStepper
                value={loadingFloor}
                min={0}
                max={30}
                onChange={(next) => {
                  setLoadingFloor(next);
                  setEstimate(null);
                }}
              />
            </View>
            <View className="flex-row items-center justify-between">
              <View className="flex-1">
                <Text className="text-sm font-medium text-foreground">Dropoff Floor</Text>
                <Text className="text-xs text-muted">0 = Ground floor</Text>
              </View>
              <QuantityStepper
                value={unloadingFloor}
                min={0}
                max={30}
                onChange={(next) => {
                  setUnloadingFloor(next);
                  setEstimate(null);
                }}
              />
            </View>
            <SwitchRow
              label="Elevator / Lift Available"
              description="No extra floor carry charge when lift is available"
              value={hasLift}
              onValueChange={(val) => {
                setHasLift(val);
                setEstimate(null);
              }}
            />
          </View>

          {/* Schedule Pickup */}
          <View className="gap-2">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              Pickup Timing
            </Text>
            <SegmentedControl
              value={scheduleMode}
              onChange={(v) => setScheduleMode(v as 'asap' | 'scheduled')}
              options={[
                { value: 'asap', label: 'Pickup ASAP' },
                { value: 'scheduled', label: 'Schedule Slot' },
              ]}
            />
            {scheduleMode === 'scheduled' ? (
              <ScheduleSlotPicker
                title="Select Pickup Window"
                slots={scheduleSlots}
                value={selectedSlotId}
                onChange={(slotId, slot) => {
                  setSelectedSlotId(slotId);
                  setSelectedSlotStartsAt(slot.startsAt);
                }}
              />
            ) : null}
          </View>

          <FileUpload
            label="Parcel Photo *"
            accept="image/jpeg"
            maxSizeMb={5}
            value={parcelImageUrl}
            isUploading={uploadingParcelImage}
            onUpload={(file) => handleUploadParcelImage(file as MobileFileAsset)}
          />

          {/* Payer & Payment Method */}
          <View className="gap-2">
            <Text className="text-xs font-semibold text-muted">Who Pays?</Text>
            <SegmentedControl
              value={payerRole}
              onChange={(v) => setPayerRole(v as 'sender' | 'receiver')}
              options={[
                { value: 'sender', label: 'Sender Pays' },
                { value: 'receiver', label: 'Receiver Pays' },
              ]}
            />
          </View>

          <View className="gap-1.5">
            <Text className="text-xs font-semibold text-muted">Payment Method</Text>
            <SegmentedControl
              value={paymentMethod}
              onChange={(v) => setPaymentMethod(v as 'online' | 'wallet' | 'cod')}
              options={[
                { value: 'online', label: 'Online' },
                { value: 'wallet', label: 'Wallet' },
                { value: 'cod', label: 'Cash (COD)' },
              ]}
            />
          </View>

          <View className="rounded-2xl border border-border bg-background px-3 py-1">
            <SwitchRow
              label="No Restricted / Hazardous Items *"
              description="I confirm this parcel has no explosives, cash, weapons, or prohibited goods."
              value={restrictedItemsConfirmed}
              onValueChange={setRestrictedItemsConfirmed}
            />
          </View>

          {estimate ? (
            <PriceSummary
              summary={{
                subtotal: estimate.subtotal,
                deliveryFee: estimate.baseDistanceFare,
                taxAmount: estimate.gstAmount,
                discountAmount: 0,
                totalAmount: estimate.totalAmount,
              }}
              lines={[
                {
                  label: `Base & Distance (${estimate.distanceKm.toFixed(1)} km · ~${estimate.estimatedMinutes} min)`,
                  amount: estimate.baseDistanceFare,
                },
                { label: 'GST (18%)', amount: estimate.gstAmount },
              ]}
              rows={estimate.rows.filter((r) => r.key !== 'base_distance' && r.key !== 'gst')}
              currency={estimate.currency}
            />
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
              className="gap-2.5 rounded-3xl border border-border bg-surface p-4 shadow-none"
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
                      {(parcel.rtoStatus || parcel.status).replace(/_/g, ' ')}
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
        provider={paymentSheet.provider}
        status={paymentSheet.status}
        message={paymentSheet.message}
        providerTransactionId={paymentSheet.providerTransactionId}
        checkoutPayload={paymentSheet.checkoutPayload}
        clientSecret={paymentSheet.clientSecret}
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
