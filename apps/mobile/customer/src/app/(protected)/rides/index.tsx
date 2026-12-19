import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react-native';
import {
  ArrowUpDownIcon,
  Building01Icon,
  Car01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Home01Icon,
  Location01Icon,
  Motorbike02Icon,
  Navigation03Icon,
  Scooter02Icon,
  TaxiIcon,
} from '@hugeicons/core-free-icons';
import { Button, Card, Chip, Input, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import type { FareEstimateResult, RideTripSummary } from '@org/types';
import type { SharedFareRow, SharedScheduleSlot, SharedStopPoint } from '@org/app-core';
import {
  AppEmptyState,
  BottomSheet,
  DriverInfoCard,
  MapPreview,
  type MobilePaymentCheckoutPayload,
  type MobilePaymentGatewayProvider,
  type MobilePaymentGatewayStatus,
  PaymentGatewaySheet,
  PriceSummary,
  RidePitStopCard,
  ScheduleSlotPicker,
  SkeletonCard,
  SosButton,
  TripStatusCard,
  detectCurrentLocation,
  isValidGeoPoint,
  mobileAppName,
  useLivePolling,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { searchCustomerAddresses, type CustomerGeocodedLocation } from '../../../lib/geocoder';
import { useSession } from '../../../store/session';

interface RideCategory {
  id: string;
  code?: string;
  name: string;
  vehicleType: string;
  baseFare?: string | number;
  minimumFare?: string | number;
}

type ProFareEstimate = FareEstimateResult & {
  surgeMultiplier?: number;
  surgeFare?: number;
  discountAmount?: number;
  couponCode?: string | null;
};

interface RideWaypointDraft {
  id: string;
  address: string;
  latitude: number;
  longitude: number;
}

function buildUpcomingRideSlots(): SharedScheduleSlot[] {
  const slots: SharedScheduleSlot[] = [];
  const now = new Date();
  const baseHour = new Date(now);
  baseHour.setMinutes(0, 0, 0);
  for (let offsetHours = 1; offsetHours <= 18; offsetHours += 1) {
    const start = new Date(baseHour.getTime() + offsetHours * 3600_000);
    const end = new Date(start.getTime() + 1800_000);
    const h = start.getHours();
    if (h < 6 || h > 23) continue;
    const label = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    slots.push({
      id: `slot-${start.toISOString()}`,
      label,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      isAvailable: true,
    });
  }
  return slots;
}

function formatRideStatusLabel(status: string): string {
  return status
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase());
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

type RidePaymentMethod = 'cash' | 'online' | 'wallet';

const RIDE_PAYMENT_PREF_KEY = 'allgo_preferred_ride_payment_method';

function getWebStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
} | null {
  const storage = (
    globalThis as {
      localStorage?: {
        getItem(key: string): string | null;
        setItem(key: string, value: string): void;
      };
    }
  ).localStorage;
  return storage ?? null;
}

async function readPreferredRidePaymentMethod(): Promise<RidePaymentMethod | null> {
  try {
    const stored =
      Platform.OS === 'web'
        ? (getWebStorage()?.getItem(RIDE_PAYMENT_PREF_KEY) ?? null)
        : await SecureStore.getItemAsync(RIDE_PAYMENT_PREF_KEY);
    if (stored === 'cash' || stored === 'online' || stored === 'wallet') {
      return stored;
    }
    return null;
  } catch {
    return null;
  }
}

async function savePreferredRidePaymentMethod(method: RidePaymentMethod): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      getWebStorage()?.setItem(RIDE_PAYMENT_PREF_KEY, method);
      return;
    }
    await SecureStore.setItemAsync(RIDE_PAYMENT_PREF_KEY, method);
  } catch {
    // Ignore storage failures
  }
}

interface RidePaymentSheetState {
  visible: boolean;
  tripId: string | null;
  provider?: MobilePaymentGatewayProvider | null;
  status: MobilePaymentGatewayStatus;
  message: string;
  providerTransactionId?: string | null;
  checkoutPayload?: MobilePaymentCheckoutPayload | null;
  clientSecret?: string | null;
}

interface RidePaymentIntentResponse {
  status?: string;
  paymentStatus?: string;
  provider?: MobilePaymentGatewayProvider | null;
  providerTransactionId?: string | null;
  checkoutPayload?: MobilePaymentCheckoutPayload | null;
  clientSecret?: string | null;
}

type RideTripListRow = RideTripSummary & {
  tripId?: string | null;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
};

const PAYMENT_OPTIONS: Array<{ value: RidePaymentMethod; label: string }> = [
  { value: 'cash', label: 'Cash' },
  { value: 'online', label: 'Online' },
  { value: 'wallet', label: 'Wallet' },
];

const CANCEL_REASONS = [
  'Changed my mind',
  'Driver taking too long',
  'Booked by mistake',
  'Found another ride',
  'Other',
] as const;

function getSavedPlaceIcon(label: string): IconSvgElement {
  const lower = label.trim().toLowerCase();
  if (lower.includes('home')) return Home01Icon;
  if (lower.includes('work') || lower.includes('office')) return Building01Icon;
  return Location01Icon;
}

function getVehicleTierMeta(cat: RideCategory): {
  icon: IconSvgElement;
  capacityLabel: string;
  badge: string;
} {
  const key = `${cat.code ?? ''} ${cat.vehicleType} ${cat.name}`.toLowerCase();
  if (key.includes('bike') || key.includes('motor')) {
    return { icon: Motorbike02Icon, capacityLabel: '1 seat • Quickest', badge: 'Fastest' };
  }
  if (key.includes('auto') || key.includes('scooter') || key.includes('rickshaw')) {
    return { icon: Scooter02Icon, capacityLabel: '3 seats • Open air', badge: 'Value' };
  }
  if (key.includes('suv') || key.includes('xl')) {
    return { icon: Car01Icon, capacityLabel: '6 seats • Extra room', badge: 'XL' };
  }
  if (key.includes('sedan')) {
    return { icon: TaxiIcon, capacityLabel: '4 seats • Spacious', badge: 'Comfort' };
  }
  return { icon: TaxiIcon, capacityLabel: '4 seats • AC Cab', badge: 'Popular' };
}

export default function CustomerRidesScreen() {
  const insets = useSafeAreaInsets();
  const { deliveryJobId, paymentMethod: paramPaymentMethod } = useLocalSearchParams<{
    deliveryJobId?: string;
    paymentMethod?: string;
  }>();
  const { showToast } = useToast();
  const { identity } = useSession();
  const [accent, muted] = useThemeColor(['accent', 'muted']);

  const [categories, setCategories] = useState<RideCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [trips, setTrips] = useState<RideTripSummary[]>([]);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddressSummary[]>([]);
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [pickupAddress, setPickupAddress] = useState('Current Location');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dropoffCoords, setDropoffCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [pickupSuggestions, setPickupSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [dropoffSuggestions, setDropoffSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<RidePaymentMethod>('cash');
  const [paymentSheet, setPaymentSheet] = useState<RidePaymentSheetState>({
    visible: false,
    tripId: null,
    status: 'initiating',
    message: '',
  });

  useEffect(() => {
    if (
      paramPaymentMethod === 'cash' ||
      paramPaymentMethod === 'online' ||
      paramPaymentMethod === 'wallet'
    ) {
      setPaymentMethod(paramPaymentMethod);
      void savePreferredRidePaymentMethod(paramPaymentMethod);
      return;
    }
    let active = true;
    void (async () => {
      const stored = await readPreferredRidePaymentMethod();
      if (active && stored) {
        setPaymentMethod(stored);
      }
    })();
    return () => {
      active = false;
    };
  }, [paramPaymentMethod]);
  const [pitStopEnabled, setPitStopEnabled] = useState(false);
  const [pitStopNote, setPitStopNote] = useState('');
  const [waypoints, setWaypoints] = useState<RideWaypointDraft[]>([]);
  const [waypointInput, setWaypointInput] = useState('');
  const [waypointSuggestions, setWaypointSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  const [guestEnabled, setGuestEnabled] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const scheduleSlots = useMemo(() => buildUpcomingRideSlots(), []);
  const [fareEstimates, setFareEstimates] = useState<ProFareEstimate[]>([]);
  const [estimating, setEstimating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState<string>(CANCEL_REASONS[0]);
  const [customCancelReason, setCustomCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const bookingKeyRef = useRef(`ride-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const rawLat = identity?.customerProfile?.defaultLatitude;
  const rawLng = identity?.customerProfile?.defaultLongitude;
  const [gpsPickup, setGpsPickup] = useState<{ lat: number; lng: number } | null>(() =>
    isValidGeoPoint(rawLat, rawLng) ? { lat: rawLat as number, lng: rawLng as number } : null,
  );

  useEffect(() => {
    if (isValidGeoPoint(rawLat, rawLng)) {
      setGpsPickup({ lat: rawLat as number, lng: rawLng as number });
      return;
    }
    let active = true;
    void (async () => {
      const detected = await detectCurrentLocation();
      if (active && detected) {
        setGpsPickup({ lat: detected.latitude, lng: detected.longitude });
        setPickupAddress((prev) => (prev === 'Current Location' ? detected.displayName : prev));
      }
    })();
    return () => {
      active = false;
    };
  }, [rawLat, rawLng]);

  const loadData = useCallback(async () => {
    try {
      const [cats, myTrips, addresses] = await Promise.all([
        mobileCustomerApi.request<RideCategory[]>('/rides/categories').catch(() => []),
        mobileCustomerApi.request<RideTripSummary[]>('/rides/mine').catch(() => []),
        mobileCustomerApi.request<SavedAddressSummary[]>('/customers/addresses').catch(() => []),
      ]);
      setCategories(cats);
      if (cats[0] && !selectedCategoryId) {
        setSelectedCategoryId(cats[0].id);
      }
      setTrips(myTrips);
      setSavedAddresses(addresses);
    } catch (err) {
      showToast({
        title: 'Unable to load rides',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    }
  }, [selectedCategoryId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadData().finally(() => setLoading(false));
  }, [loadData]);

  useLivePolling(loadData, 6_000, true);

  const initiateRidePayment = useCallback(
    async (tripId: string) => {
      setPaymentSheet({
        visible: true,
        tripId,
        status: 'initiating',
        message: 'Creating online ride payment session...',
      });
      try {
        const res = await mobileCustomerApi.request<RidePaymentIntentResponse>(
          `/rides/trips/${encodeURIComponent(tripId)}/payment/intent`,
          { method: 'POST' },
        );
        const resolvedStatus = res.paymentStatus ?? res.status;
        if (resolvedStatus === 'captured') {
          setPaymentSheet({
            visible: true,
            tripId,
            provider: res.provider ?? 'mock',
            status: 'success',
            message: 'Ride payment confirmed! Thank you for riding with AllGo.',
            providerTransactionId: res.providerTransactionId ?? null,
            checkoutPayload: res.checkoutPayload ?? null,
            clientSecret: res.clientSecret ?? null,
          });
          showToast({ title: 'Ride payment confirmed', tone: 'success' });
          await loadData();
          return;
        }
        setPaymentSheet({
          visible: true,
          tripId,
          provider: res.provider ?? 'razorpay',
          status: 'pending',
          message: 'Complete your online ride payment or check payment status below.',
          providerTransactionId: res.providerTransactionId ?? null,
          checkoutPayload: res.checkoutPayload ?? null,
          clientSecret: res.clientSecret ?? null,
        });
      } catch (err) {
        setPaymentSheet({
          visible: true,
          tripId,
          status: 'failed',
          message:
            err instanceof Error ? err.message : 'Unable to initiate ride payment. Please retry.',
        });
      }
    },
    [loadData, showToast],
  );

  const checkRidePaymentStatus = useCallback(
    async (tripId: string): Promise<boolean> => {
      const detail = await mobileCustomerApi.request<{ paymentStatus?: string }>(
        `/rides/trips/${encodeURIComponent(tripId)}`,
      );
      if (detail.paymentStatus === 'captured') {
        setPaymentSheet((prev) => ({
          ...prev,
          status: 'success',
          message: 'Ride payment confirmed!',
        }));
        showToast({ title: 'Ride payment confirmed', tone: 'success' });
        await loadData();
        return true;
      }
      if (detail.paymentStatus === 'failed') {
        setPaymentSheet((prev) => ({
          ...prev,
          status: 'failed',
          message: 'Ride payment failed. Please retry.',
        }));
      }
      return false;
    },
    [loadData, showToast],
  );

  useEffect(() => {
    const trimmed = pickupAddress.trim();
    if (
      deliveryJobId ||
      pickupCoords ||
      trimmed.length < 3 ||
      trimmed.toLowerCase() === 'current location'
    ) {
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
  }, [deliveryJobId, pickupAddress, pickupCoords]);

  useEffect(() => {
    const trimmed = dropoffAddress.trim();
    if (dropoffCoords || trimmed.length < 3) {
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

  useEffect(() => {
    const trimmed = waypointInput.trim();
    if (trimmed.length < 3) {
      setWaypointSuggestions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const items = await searchCustomerAddresses(trimmed);
          if (active) setWaypointSuggestions(items.slice(0, 4));
        } catch {
          if (active) setWaypointSuggestions([]);
        }
      })();
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [waypointInput]);

  const recentDestinations = useMemo(() => {
    const savedTexts = new Set(
      savedAddresses.map((addr) => `${addr.addressLine1}, ${addr.city}`.trim().toLowerCase()),
    );
    const seen = new Set<string>();
    const results: Array<{
      id: string;
      shortLabel: string;
      address: string;
      coords: { lat: number; lng: number } | null;
    }> = [];

    for (const trip of trips) {
      const cleaned = trip.dropoffAddress?.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key) || savedTexts.has(key)) continue;
      seen.add(key);
      const hasCoords =
        typeof trip.dropoffLatitude === 'number' &&
        typeof trip.dropoffLongitude === 'number' &&
        isValidGeoPoint(trip.dropoffLatitude, trip.dropoffLongitude);
      const shortLabel = cleaned.split(',')[0]?.trim() || cleaned;
      results.push({
        id: trip.id,
        shortLabel: shortLabel.length > 22 ? `${shortLabel.slice(0, 22)}...` : shortLabel,
        address: cleaned,
        coords: hasCoords
          ? { lat: trip.dropoffLatitude as number, lng: trip.dropoffLongitude as number }
          : null,
      });
      if (results.length >= 3) break;
    }
    return results;
  }, [savedAddresses, trips]);

  const handleSwapLocations = () => {
    if (deliveryJobId) return;
    const prevPickupText = pickupAddress;
    const prevDropoffText = dropoffAddress;
    const prevPickupCoords =
      pickupCoords ??
      (prevPickupText.trim().toLowerCase() === 'current location' ? gpsPickup : null);
    const prevDropoffCoords = dropoffCoords;

    setPickupAddress(prevDropoffText || 'Current Location');
    setDropoffAddress(prevPickupText === 'Current Location' ? '' : prevPickupText);
    setPickupCoords(prevDropoffCoords);
    setDropoffCoords(prevPickupText === 'Current Location' ? null : prevPickupCoords);
    setPickupSuggestions([]);
    setDropoffSuggestions([]);
  };

  const resolveEndpoints = useCallback(async () => {
    const trimmedPickup = pickupAddress.trim();
    let resolvedPickup: { lat: number; lng: number } | null = pickupCoords;

    if (!resolvedPickup) {
      if (!deliveryJobId && trimmedPickup && trimmedPickup.toLowerCase() !== 'current location') {
        const [g] = await searchCustomerAddresses(trimmedPickup);
        if (g) resolvedPickup = { lat: g.latitude, lng: g.longitude };
      } else if (gpsPickup) {
        resolvedPickup = gpsPickup;
      } else {
        const detected = await detectCurrentLocation();
        if (detected) {
          resolvedPickup = { lat: detected.latitude, lng: detected.longitude };
          setGpsPickup(resolvedPickup);
        }
      }
    }

    let resolvedDropoff: { lat: number; lng: number } | null = dropoffCoords;
    if (!resolvedDropoff && dropoffAddress.trim().length >= 3) {
      const [dropoffGeo] = await searchCustomerAddresses(dropoffAddress.trim());
      if (dropoffGeo) {
        resolvedDropoff = { lat: dropoffGeo.latitude, lng: dropoffGeo.longitude };
      }
    }

    return { resolvedPickup, resolvedDropoff };
  }, [deliveryJobId, dropoffAddress, dropoffCoords, gpsPickup, pickupAddress, pickupCoords]);

  const fetchEstimate = useCallback(
    async (silent = false) => {
      if (dropoffAddress.trim().length < 3 && !dropoffCoords) {
        if (!silent) {
          showToast({
            title: 'Destination required',
            description: 'Enter a dropoff address to estimate your fare.',
            tone: 'warning',
          });
        }
        return;
      }

      setEstimating(true);
      try {
        const { resolvedPickup, resolvedDropoff } = await resolveEndpoints();
        if (!resolvedPickup || !resolvedDropoff) {
          if (!silent) {
            showToast({
              title: !resolvedPickup ? 'Pickup not found' : 'Destination not found',
              description: !resolvedPickup
                ? 'Please enter a more specific pickup address or use Current Location.'
                : 'Please enter a more specific dropoff address.',
              tone: 'warning',
            });
          }
          return;
        }

        const estimates = await mobileCustomerApi.request<ProFareEstimate[]>('/rides/estimate', {
          method: 'POST',
          body: JSON.stringify({
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
            ...(waypoints.length > 0
              ? {
                  waypoints: waypoints.map((wp, idx) => ({
                    address: wp.address,
                    latitude: wp.latitude,
                    longitude: wp.longitude,
                    sequence: idx + 1,
                  })),
                }
              : {}),
            ...(scheduleEnabled && scheduledAt ? { scheduledAt } : {}),
            ...(appliedCoupon ? { couponCode: appliedCoupon } : {}),
          }),
        });
        setFareEstimates(Array.isArray(estimates) ? estimates : []);
      } catch (err) {
        if (!silent) {
          showToast({
            title: 'Estimate failed',
            description: err instanceof Error ? err.message : 'Unable to estimate ride fare',
            tone: 'danger',
          });
        }
      } finally {
        setEstimating(false);
      }
    },
    [
      appliedCoupon,
      dropoffAddress,
      dropoffCoords,
      resolveEndpoints,
      scheduleEnabled,
      scheduledAt,
      showToast,
      waypoints,
    ],
  );

  useEffect(() => {
    const hasPickup =
      Boolean(pickupCoords) || Boolean(gpsPickup) || pickupAddress.trim().length >= 3;
    const hasDropoff = Boolean(dropoffCoords) || dropoffAddress.trim().length >= 4;
    if (!hasPickup || !hasDropoff) {
      setFareEstimates([]);
      return;
    }

    const timer = setTimeout(() => {
      void fetchEstimate(true);
    }, 600);
    return () => clearTimeout(timer);
  }, [
    appliedCoupon,
    dropoffAddress,
    dropoffCoords,
    fetchEstimate,
    gpsPickup,
    pickupAddress,
    pickupCoords,
    scheduleEnabled,
    scheduledAt,
    waypoints,
  ]);

  const handleBookRide = async () => {
    if (!selectedCategoryId || dropoffAddress.trim().length < 3) {
      showToast({
        title: 'Destination required',
        description: 'Enter a dropoff address and choose a vehicle category.',
        tone: 'warning',
      });
      return;
    }

    setSubmitting(true);
    try {
      const { resolvedPickup, resolvedDropoff } = await resolveEndpoints();
      if (!resolvedPickup) {
        showToast({
          title: 'Pickup not found',
          description: 'Please enter a more specific pickup address or use Current Location.',
          tone: 'warning',
        });
        return;
      }

      if (!resolvedDropoff) {
        showToast({
          title: 'Destination not found',
          description: 'Please enter a more specific dropoff address.',
          tone: 'warning',
        });
        return;
      }

      const estimates = await mobileCustomerApi
        .request<ProFareEstimate[]>('/rides/estimate', {
          method: 'POST',
          body: JSON.stringify({
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
            ...(waypoints.length > 0
              ? {
                  waypoints: waypoints.map((wp, idx) => ({
                    address: wp.address,
                    latitude: wp.latitude,
                    longitude: wp.longitude,
                    sequence: idx + 1,
                  })),
                }
              : {}),
            ...(scheduleEnabled && scheduledAt ? { scheduledAt } : {}),
            ...(appliedCoupon ? { couponCode: appliedCoupon } : {}),
          }),
        })
        .catch(() => []);
      if (Array.isArray(estimates) && estimates.length > 0) {
        setFareEstimates(estimates);
      }

      if (guestEnabled && (guestName.trim().length < 2 || guestPhone.trim().length < 7)) {
        showToast({
          title: 'Guest details required',
          description: 'Enter guest name and phone number, or turn off Guest Ride.',
          tone: 'warning',
        });
        return;
      }

      const idempotencyKey = bookingKeyRef.current;
      let createdTripId: string | null = null;
      if (deliveryJobId) {
        const res = await mobileCustomerApi.request<{ tripId?: string | null }>('/rides/handoff', {
          method: 'POST',
          body: JSON.stringify({
            deliveryJobId,
            categoryId: selectedCategoryId,
            dropoffAddress:
              pitStopEnabled && pitStopNote.trim()
                ? `${dropoffAddress.trim()} [Pit-Stop: ${pitStopNote.trim()}]`
                : dropoffAddress.trim(),
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
            paymentMethod,
            idempotencyKey,
          }),
        });
        createdTripId = res?.tripId ?? null;
        showToast({
          title: 'Handoff ride sent',
          description: 'Your delivery partner has been offered this ride directly.',
          tone: 'success',
        });
      } else {
        const res = await mobileCustomerApi.request<{ tripId?: string | null }>('/rides/request', {
          method: 'POST',
          body: JSON.stringify({
            categoryId: selectedCategoryId,
            pickupAddress: pickupAddress.trim() || 'Current Location',
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffAddress:
              pitStopEnabled && pitStopNote.trim()
                ? `${dropoffAddress.trim()} [Pit-Stop: ${pitStopNote.trim()}]`
                : dropoffAddress.trim(),
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
            paymentMethod,
            idempotencyKey,
            ...(waypoints.length > 0
              ? {
                  waypoints: waypoints.map((wp, idx) => ({
                    address: wp.address,
                    latitude: wp.latitude,
                    longitude: wp.longitude,
                    sequence: idx + 1,
                  })),
                }
              : {}),
            ...(scheduleEnabled && scheduledAt ? { scheduledAt } : {}),
            ...(appliedCoupon ? { couponCode: appliedCoupon } : {}),
            ...(guestEnabled ? { guestName: guestName.trim(), guestPhone: guestPhone.trim() } : {}),
          }),
        });
        createdTripId = res?.tripId ?? null;
        showToast({
          title: scheduleEnabled && scheduledAt ? 'Scheduled ride booked' : 'Ride requested',
          description: `Searching for a nearby ${mobileAppName} partner.`,
          tone: 'success',
        });
      }
      bookingKeyRef.current = `ride-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setDropoffAddress('');
      setDropoffCoords(null);
      setFareEstimates([]);
      setPitStopEnabled(false);
      setPitStopNote('');
      setWaypoints([]);
      setWaypointInput('');
      setScheduleEnabled(false);
      setSelectedSlotId(null);
      setScheduledAt(null);
      setGuestEnabled(false);
      setGuestName('');
      setGuestPhone('');
      setCouponInput('');
      setAppliedCoupon(null);
      await loadData();
      if (paymentMethod === 'online' && createdTripId) {
        await initiateRidePayment(createdTripId);
      }
    } catch (err) {
      showToast({
        title: 'Booking failed',
        description: err instanceof Error ? err.message : 'Unable to request ride',
        tone: 'danger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmCancelRide = () => {
    if (!cancelTargetId) return;
    const reasonToSend =
      cancelReason === 'Other'
        ? customCancelReason.trim() || 'Cancelled by customer'
        : cancelReason;

    Alert.alert(
      'Cancel Ride?',
      `Reason: ${reasonToSend}. A cancellation fee may apply if a driver is already arriving.`,
      [
        { text: 'Keep Ride', style: 'cancel' },
        {
          text: 'Yes, Cancel Ride',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setCancelling(true);
              try {
                await mobileCustomerApi.request(`/rides/${cancelTargetId}/cancel`, {
                  method: 'POST',
                  body: JSON.stringify({ reason: reasonToSend }),
                });
                showToast({ title: 'Ride cancelled', tone: 'info' });
                setCancelTargetId(null);
                setCustomCancelReason('');
                setCancelReason(CANCEL_REASONS[0]);
                await loadData();
              } catch (err) {
                showToast({
                  title: 'Cancel failed',
                  description: err instanceof Error ? err.message : 'Unable to cancel ride',
                  tone: 'danger',
                });
              } finally {
                setCancelling(false);
              }
            })();
          },
        },
      ],
    );
  };

  const selectedEstimate =
    fareEstimates.find((e) => e.categoryId === selectedCategoryId) ?? fareEstimates[0] ?? null;
  const resolvedMapPickup = pickupCoords ?? gpsPickup;
  const mapStops = useMemo<SharedStopPoint[]>(() => {
    const out: SharedStopPoint[] = [];
    if (resolvedMapPickup) {
      out.push({
        id: 'pickup',
        label: pickupAddress || 'Pickup',
        latitude: resolvedMapPickup.lat,
        longitude: resolvedMapPickup.lng,
        sequence: 0,
        kind: 'pickup',
      });
    }
    waypoints.forEach((wp, idx) => {
      out.push({
        id: wp.id,
        label: wp.address,
        latitude: wp.latitude,
        longitude: wp.longitude,
        sequence: idx + 1,
        kind: 'stop',
      });
    });
    if (dropoffCoords) {
      out.push({
        id: 'dropoff',
        label: dropoffAddress || 'Destination',
        latitude: dropoffCoords.lat,
        longitude: dropoffCoords.lng,
        sequence: waypoints.length + 1,
        kind: 'dropoff',
      });
    }
    return out;
  }, [dropoffAddress, dropoffCoords, pickupAddress, resolvedMapPickup, waypoints]);

  const fareSummaryRows = useMemo<SharedFareRow[]>(() => {
    if (!selectedEstimate) return [];
    const rows: SharedFareRow[] = [
      { key: 'base', label: 'Base Fare', amount: selectedEstimate.baseFare },
      {
        key: 'distance',
        label: 'Distance Fare',
        amount: selectedEstimate.distanceFare,
        hint: `${selectedEstimate.distanceKm.toFixed(1)} km`,
      },
      {
        key: 'time',
        label: 'Time Fare',
        amount: selectedEstimate.timeFare,
        hint: `~${selectedEstimate.estimatedDurationMin} min`,
      },
    ];
    if ((selectedEstimate.surgeFare ?? 0) > 0 && (selectedEstimate.surgeMultiplier ?? 1) > 1) {
      rows.push({
        key: 'surge',
        label: 'Peak Surge',
        amount: selectedEstimate.surgeFare ?? 0,
        tone: 'fee',
        hint: `${Number(selectedEstimate.surgeMultiplier).toFixed(2)}x`,
      });
    }
    if ((selectedEstimate.discountAmount ?? 0) > 0) {
      rows.push({
        key: 'discount',
        label: selectedEstimate.couponCode
          ? `Promo (${selectedEstimate.couponCode})`
          : 'Promo Discount',
        amount: selectedEstimate.discountAmount ?? 0,
        tone: 'discount',
      });
    }
    return rows;
  }, [selectedEstimate]);

  if (loading) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={4} />
        <SkeletonCard lines={2} />
      </ScrollView>
    );
  }

  const activeTrip = trips.find(
    (t) => t.status !== 'completed' && !t.status.startsWith('cancelled'),
  );
  const selectedCategory =
    categories.find((c) => c.id === selectedCategoryId) ?? categories[0] ?? null;
  const selectedTierMeta = selectedCategory ? getVehicleTierMeta(selectedCategory) : null;
  const paymentLabel = PAYMENT_OPTIONS.find((opt) => opt.value === paymentMethod)?.label ?? 'Cash';

  return (
    <View className="flex-1 bg-background">
      {/* Top Map (Rapido-style split view) */}
      <View className="relative h-[40%] w-full items-center justify-center bg-surface-secondary px-6">
        <View className="w-full gap-2.5 rounded-3xl border border-border bg-background/90 p-4 shadow-none">
          <View className="flex-row items-center gap-2">
            <View className="h-3 w-3 rounded-full bg-emerald-500" />
            <Text className="flex-1 text-xs font-semibold text-foreground" numberOfLines={1}>
              {pickupAddress || 'Current GPS Location'}
            </Text>
          </View>
          <View className="ml-1.5 h-4 w-0.5 bg-border" />
          <View className="flex-row items-center gap-2">
            <View className="h-3 w-3 rounded-full bg-rose-500" />
            <Text className="flex-1 text-xs font-semibold text-foreground" numberOfLines={1}>
              {dropoffAddress || 'Select drop location'}
            </Text>
          </View>
          {activeTrip ? (
            <Text className="mt-1 text-xs font-bold text-accent">
              {formatRideStatusLabel(activeTrip.status)}
            </Text>
          ) : null}
        </View>
        <PressableFeedback
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={{ top: Math.max(12, insets.top + 4) }}
          className="absolute left-4 h-10 w-10 items-center justify-center rounded-full border border-border bg-background/95 shadow-none"
        >
          <Text className="text-lg font-bold text-foreground">‹</Text>
        </PressableFeedback>
      </View>

      {/* Bottom Sheet */}
      <View className="-mt-4 flex-1 overflow-hidden rounded-t-3xl border-t border-border bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 p-4"
          contentContainerStyle={{
            paddingBottom: selectedEstimate ? Math.max(148, insets.bottom + 132) : 40,
          }}
          refreshControl={
            <AppRefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await loadData();
                setRefreshing(false);
              }}
            />
          }
        >
          <Card className="rounded-3xl border border-border bg-surface p-4 shadow-none">
            <View className="gap-3.5">
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-1">
                  <Text className="text-base font-extrabold text-foreground">
                    {deliveryJobId
                      ? 'Book Ride with Same Delivery Partner'
                      : 'Where are you headed?'}
                  </Text>
                  <Text className="text-xs text-muted">Instant pickup with upfront fares</Text>
                </View>
                {!deliveryJobId ? (
                  <PressableFeedback
                    onPress={handleSwapLocations}
                    accessibilityRole="button"
                    accessibilityLabel="Swap pickup and dropoff locations"
                    className="h-10 flex-row items-center gap-1.5 rounded-full border border-border bg-surface-secondary px-3"
                  >
                    <HugeiconsIcon icon={ArrowUpDownIcon} size={15} color={accent} />
                    <Text className="text-xs font-bold text-foreground">Swap</Text>
                  </PressableFeedback>
                ) : null}
              </View>

              {/* Route Inputs with Pickup -> Dropoff rail */}
              <View className="gap-2.5 rounded-2xl border border-border bg-background p-3">
                <View className="flex-row items-center gap-2.5">
                  <View className="items-center pt-1">
                    <View className="h-3 w-3 rounded-full border-2 border-success bg-success/30" />
                  </View>
                  <View className="flex-1">
                    <Text className="mb-1 text-[10px] font-bold tracking-wider text-muted uppercase">
                      Pickup
                    </Text>
                    <Input
                      value={pickupAddress}
                      onChangeText={(text) => {
                        setPickupAddress(text);
                        setPickupCoords(null);
                      }}
                      placeholder="Pickup location"
                    />
                  </View>
                </View>

                {pickupSuggestions.length > 0 ? (
                  <View className="ml-5 overflow-hidden rounded-2xl border border-border bg-surface">
                    {pickupSuggestions.map((item) => (
                      <PressableFeedback
                        key={`pickup-sug-${item.id}`}
                        onPress={() => {
                          setPickupAddress(item.displayName);
                          setPickupCoords({ lat: item.latitude, lng: item.longitude });
                          setPickupSuggestions([]);
                        }}
                        className="border-b border-separator px-3 py-2.5"
                      >
                        <Text className="text-xs font-medium text-foreground" numberOfLines={2}>
                          {item.displayName}
                        </Text>
                      </PressableFeedback>
                    ))}
                  </View>
                ) : null}

                {!deliveryJobId && (savedAddresses.length > 0 || gpsPickup) ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} className="ml-5">
                    <View className="flex-row gap-1.5">
                      {gpsPickup ? (
                        <Chip
                          size="sm"
                          variant={pickupAddress === 'Current Location' ? 'primary' : 'secondary'}
                          color={pickupAddress === 'Current Location' ? 'accent' : 'default'}
                          onPress={() => {
                            setPickupAddress('Current Location');
                            setPickupCoords(gpsPickup);
                            setPickupSuggestions([]);
                          }}
                        >
                          <HugeiconsIcon
                            icon={Navigation03Icon}
                            size={12}
                            color={pickupAddress === 'Current Location' ? '#ffffff' : accent}
                          />
                          <Chip.Label>Current GPS</Chip.Label>
                        </Chip>
                      ) : null}
                      {savedAddresses.map((addr) => {
                        const formatted = `${addr.addressLine1}, ${addr.city}`;
                        const isSelected = pickupAddress === formatted;
                        return (
                          <Chip
                            key={`pickup-${addr.id}`}
                            size="sm"
                            variant={isSelected ? 'primary' : 'secondary'}
                            color={isSelected ? 'accent' : 'default'}
                            onPress={() => {
                              setPickupAddress(formatted);
                              setPickupCoords({ lat: addr.latitude, lng: addr.longitude });
                              setPickupSuggestions([]);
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
                  <View className="items-center pt-1">
                    <View className="h-3 w-3 rounded-sm border-2 border-danger bg-danger/30" />
                  </View>
                  <View className="flex-1">
                    <Text className="mb-1 text-[10px] font-bold tracking-wider text-muted uppercase">
                      Dropoff
                    </Text>
                    <Input
                      value={dropoffAddress}
                      onChangeText={(text) => {
                        setDropoffAddress(text);
                        setDropoffCoords(null);
                      }}
                      placeholder="Where to? Enter destination"
                    />
                  </View>
                </View>

                {dropoffSuggestions.length > 0 ? (
                  <View className="ml-5 overflow-hidden rounded-2xl border border-border bg-surface">
                    {dropoffSuggestions.map((item) => (
                      <PressableFeedback
                        key={`dropoff-sug-${item.id}`}
                        onPress={() => {
                          setDropoffAddress(item.displayName);
                          setDropoffCoords({ lat: item.latitude, lng: item.longitude });
                          setDropoffSuggestions([]);
                        }}
                        className="border-b border-separator px-3 py-2.5"
                      >
                        <Text className="text-xs font-medium text-foreground" numberOfLines={2}>
                          {item.displayName}
                        </Text>
                      </PressableFeedback>
                    ))}
                  </View>
                ) : null}

                {savedAddresses.length > 0 || recentDestinations.length > 0 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} className="ml-5">
                    <View className="flex-row gap-1.5">
                      {savedAddresses.map((addr) => {
                        const formatted = `${addr.addressLine1}, ${addr.city}`;
                        const isSelected = dropoffAddress === formatted;
                        return (
                          <Chip
                            key={`dropoff-${addr.id}`}
                            size="sm"
                            variant={isSelected ? 'primary' : 'secondary'}
                            color={isSelected ? 'accent' : 'default'}
                            onPress={() => {
                              setDropoffAddress(formatted);
                              setDropoffCoords({ lat: addr.latitude, lng: addr.longitude });
                              setDropoffSuggestions([]);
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
                      {recentDestinations.map((recent) => {
                        const isSelected = dropoffAddress === recent.address;
                        return (
                          <Chip
                            key={`recent-${recent.id}`}
                            size="sm"
                            variant={isSelected ? 'primary' : 'secondary'}
                            color={isSelected ? 'accent' : 'default'}
                            onPress={() => {
                              setDropoffAddress(recent.address);
                              setDropoffCoords(recent.coords);
                              setDropoffSuggestions([]);
                            }}
                          >
                            <HugeiconsIcon
                              icon={Clock01Icon}
                              size={12}
                              color={isSelected ? '#ffffff' : muted}
                            />
                            <Chip.Label>{recent.shortLabel}</Chip.Label>
                          </Chip>
                        );
                      })}
                    </View>
                  </ScrollView>
                ) : null}

                {!deliveryJobId ? (
                  <View className="mt-1 gap-2 border-t border-separator pt-2.5">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-[10px] font-bold tracking-wider text-muted uppercase">
                        Intermediate Stops ({waypoints.length}/3)
                      </Text>
                    </View>
                    {waypoints.map((wp, idx) => (
                      <View
                        key={wp.id}
                        className="flex-row items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2"
                      >
                        <Text
                          className="flex-1 text-xs font-medium text-foreground"
                          numberOfLines={1}
                        >
                          Stop {idx + 1}: {wp.address}
                        </Text>
                        <PressableFeedback
                          onPress={() =>
                            setWaypoints((prev) => prev.filter((item) => item.id !== wp.id))
                          }
                          accessibilityRole="button"
                          accessibilityLabel={`Remove stop ${idx + 1}`}
                        >
                          <Text className="text-xs font-bold text-danger">Remove</Text>
                        </PressableFeedback>
                      </View>
                    ))}
                    {waypoints.length < 3 ? (
                      <>
                        <Input
                          value={waypointInput}
                          onChangeText={setWaypointInput}
                          placeholder="Add an intermediate stop (up to 3)"
                        />
                        {waypointSuggestions.length > 0 ? (
                          <View className="overflow-hidden rounded-2xl border border-border bg-surface">
                            {waypointSuggestions.map((item) => (
                              <PressableFeedback
                                key={`wp-sug-${item.id}`}
                                onPress={() => {
                                  setWaypoints((prev) => [
                                    ...prev,
                                    {
                                      id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                      address: item.displayName,
                                      latitude: item.latitude,
                                      longitude: item.longitude,
                                    },
                                  ]);
                                  setWaypointInput('');
                                  setWaypointSuggestions([]);
                                }}
                                className="border-b border-separator px-3 py-2"
                              >
                                <Text
                                  className="text-xs font-medium text-foreground"
                                  numberOfLines={2}
                                >
                                  + {item.displayName}
                                </Text>
                              </PressableFeedback>
                            ))}
                          </View>
                        ) : null}
                      </>
                    ) : null}
                  </View>
                ) : null}
              </View>

              {resolvedMapPickup ? (
                <MapPreview
                  point={{ latitude: resolvedMapPickup.lat, longitude: resolvedMapPickup.lng }}
                  label={pickupAddress || 'Pickup'}
                  secondaryPoint={
                    dropoffCoords
                      ? { latitude: dropoffCoords.lat, longitude: dropoffCoords.lng }
                      : null
                  }
                  secondaryLabel={dropoffAddress || 'Destination'}
                  stops={mapStops.length > 2 ? mapStops : undefined}
                  compact
                />
              ) : null}

              {/* Vehicle Tier Cards */}
              {categories.length > 0 ? (
                <View className="gap-2">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-xs font-bold tracking-wider text-muted uppercase">
                      Choose Ride
                    </Text>
                    {selectedEstimate ? (
                      <Text className="text-xs font-semibold text-accent">
                        {selectedEstimate.distanceKm.toFixed(1)} km • ~
                        {selectedEstimate.estimatedDurationMin} min
                      </Text>
                    ) : estimating ? (
                      <View className="flex-row items-center gap-1.5">
                        <AppLoader size="sm" />
                        <Text className="text-xs text-muted">Checking fares...</Text>
                      </View>
                    ) : (
                      <Text className="text-[11px] text-muted">Enter dropoff for live fares</Text>
                    )}
                  </View>

                  <View className="gap-2">
                    {categories.map((cat) => {
                      const selected = cat.id === selectedCategoryId;
                      const est = fareEstimates.find((e) => e.categoryId === cat.id);
                      const meta = getVehicleTierMeta(cat);

                      return (
                        <PressableFeedback
                          key={cat.id}
                          onPress={() => setSelectedCategoryId(cat.id)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          accessibilityLabel={`${cat.name}, ${meta.capacityLabel}${est ? `, ₹${est.totalFare}` : ''}`}
                          className={`min-h-16 flex-row items-center justify-between gap-3 rounded-2xl border p-3.5 ${
                            selected ? 'border-accent bg-accent/10' : 'border-border bg-background'
                          }`}
                        >
                          <View className="flex-1 flex-row items-center gap-3">
                            <View
                              className={`h-11 w-11 items-center justify-center rounded-2xl ${
                                selected ? 'bg-accent' : 'bg-surface'
                              }`}
                            >
                              <HugeiconsIcon
                                icon={meta.icon}
                                size={22}
                                color={selected ? '#ffffff' : accent}
                              />
                            </View>

                            <View className="flex-1 gap-0.5">
                              <View className="flex-row items-center gap-2">
                                <Text className="text-sm font-extrabold text-foreground">
                                  {cat.name}
                                </Text>
                                <View
                                  className={`rounded-full px-2 py-0.5 ${
                                    selected ? 'bg-accent/20' : 'bg-surface-secondary'
                                  }`}
                                >
                                  <Text
                                    className={`text-[10px] font-bold uppercase ${
                                      selected ? 'text-accent' : 'text-muted'
                                    }`}
                                  >
                                    {meta.badge}
                                  </Text>
                                </View>
                              </View>
                              <Text className="text-xs text-muted">
                                {est
                                  ? `${meta.capacityLabel} • ~${est.estimatedDurationMin} min`
                                  : meta.capacityLabel}
                              </Text>
                            </View>
                          </View>

                          <View className="items-end gap-1">
                            {est ? (
                              <View className="items-end">
                                <Text className="text-base font-extrabold text-accent">
                                  ₹{est.totalFare}
                                </Text>
                                {(est.surgeMultiplier ?? 1) > 1 ? (
                                  <Text className="text-[10px] font-bold text-warning">
                                    {Number(est.surgeMultiplier).toFixed(2)}x Peak
                                  </Text>
                                ) : null}
                              </View>
                            ) : estimating ? (
                              <AppLoader size="sm" />
                            ) : cat.minimumFare || cat.baseFare ? (
                              <Text className="text-xs font-bold text-muted">
                                From ₹{cat.minimumFare ?? cat.baseFare}
                              </Text>
                            ) : (
                              <Text className="text-xs font-semibold text-muted">Select</Text>
                            )}
                            {selected ? (
                              <HugeiconsIcon
                                icon={CheckmarkCircle02Icon}
                                size={16}
                                color={accent}
                              />
                            ) : null}
                          </View>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <PressableFeedback
                onPress={() =>
                  router.push(
                    `/rides/payment?current=${encodeURIComponent(paymentMethod)}` as never,
                  )
                }
                accessibilityRole="button"
                accessibilityLabel="Select Ride Payment Method"
                className="flex-row items-center justify-between rounded-2xl border border-border bg-surface px-4 py-3"
              >
                <Text className="text-sm font-semibold text-foreground">
                  Payment: {paymentLabel}
                </Text>
                <Text className="text-sm font-bold text-accent">Change &gt;</Text>
              </PressableFeedback>

              <RidePitStopCard
                enabled={pitStopEnabled}
                onToggle={setPitStopEnabled}
                pitStopNote={pitStopNote}
                onChangeNote={setPitStopNote}
              />

              {!deliveryJobId ? (
                <View className="gap-3">
                  {/* Promo Coupon */}
                  <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-background p-2.5">
                    <Input
                      value={couponInput}
                      onChangeText={setCouponInput}
                      placeholder="Promo coupon code"
                      className="flex-1"
                    />
                    <Button
                      size="sm"
                      variant={appliedCoupon ? 'secondary' : 'primary'}
                      onPress={() => {
                        if (appliedCoupon) {
                          setAppliedCoupon(null);
                          setCouponInput('');
                        } else if (couponInput.trim().length >= 2) {
                          setAppliedCoupon(couponInput.trim().toUpperCase());
                        }
                      }}
                    >
                      <Button.Label>{appliedCoupon ? 'Clear' : 'Apply'}</Button.Label>
                    </Button>
                  </View>

                  {/* Schedule Ride Toggle + Picker */}
                  <View className="gap-2">
                    <View className="flex-row gap-2">
                      <Button
                        size="sm"
                        variant={!scheduleEnabled ? 'primary' : 'secondary'}
                        className="flex-1 rounded-full"
                        onPress={() => {
                          setScheduleEnabled(false);
                          setSelectedSlotId(null);
                          setScheduledAt(null);
                        }}
                      >
                        <Button.Label>Ride Now</Button.Label>
                      </Button>
                      <Button
                        size="sm"
                        variant={scheduleEnabled ? 'primary' : 'secondary'}
                        className="flex-1 rounded-full"
                        onPress={() => setScheduleEnabled(true)}
                      >
                        <Button.Label>Schedule Later</Button.Label>
                      </Button>
                    </View>
                    {scheduleEnabled ? (
                      <ScheduleSlotPicker
                        slots={scheduleSlots}
                        value={selectedSlotId}
                        title="Schedule Pickup Time"
                        onChange={(slotId, slot) => {
                          setSelectedSlotId(slotId);
                          setScheduledAt(slot.startsAt);
                        }}
                      />
                    ) : null}
                  </View>

                  {/* Guest Booking */}
                  <View className="gap-2 rounded-2xl border border-border bg-background p-3">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-xs font-bold text-foreground">
                        Book for Someone Else (Guest)
                      </Text>
                      <Button
                        size="sm"
                        variant={guestEnabled ? 'primary' : 'secondary'}
                        className="rounded-full"
                        onPress={() => setGuestEnabled((v) => !v)}
                      >
                        <Button.Label>{guestEnabled ? 'On' : 'Off'}</Button.Label>
                      </Button>
                    </View>
                    {guestEnabled ? (
                      <View className="gap-2">
                        <Input
                          value={guestName}
                          onChangeText={setGuestName}
                          placeholder="Guest full name"
                        />
                        <Input
                          value={guestPhone}
                          onChangeText={setGuestPhone}
                          keyboardType="phone-pad"
                          placeholder="Guest phone number"
                        />
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {selectedEstimate ? (
                <PriceSummary
                  summary={{
                    subtotal:
                      selectedEstimate.baseFare +
                      selectedEstimate.distanceFare +
                      selectedEstimate.timeFare,
                    deliveryFee: 0,
                    taxAmount: 0,
                    discountAmount: selectedEstimate.discountAmount ?? 0,
                    totalAmount: selectedEstimate.totalFare,
                  }}
                  currency={selectedEstimate.currency}
                  rows={fareSummaryRows}
                />
              ) : null}

              {!selectedEstimate ? (
                <View className="flex-row gap-2">
                  <Button
                    variant="secondary"
                    isDisabled={estimating || submitting}
                    onPress={() => void fetchEstimate(false)}
                    className="flex-1 rounded-full"
                  >
                    <Button.Label>
                      {estimating ? 'Estimating...' : 'Get Fare Estimate'}
                    </Button.Label>
                  </Button>
                  <Button
                    isDisabled={submitting || !selectedCategoryId}
                    onPress={() => void handleBookRide()}
                    className="flex-1 rounded-full"
                  >
                    <Button.Label>
                      {submitting
                        ? 'Requesting...'
                        : deliveryJobId
                          ? 'Request Handoff'
                          : 'Request Ride'}
                    </Button.Label>
                  </Button>
                </View>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  isDisabled={estimating || submitting}
                  onPress={() => void fetchEstimate(false)}
                  className="rounded-full"
                >
                  <Button.Label>
                    {estimating ? 'Refreshing fare...' : 'Refresh Fare Estimate'}
                  </Button.Label>
                </Button>
              )}
            </View>
          </Card>

          {activeTrip ? (
            <View className="gap-3">
              <Text className="text-base font-bold text-foreground">Active Ride</Text>
              <TripStatusCard
                trip={activeTrip}
                onCancel={() => {
                  setCancelReason(CANCEL_REASONS[0]);
                  setCustomCancelReason('');
                  setCancelTargetId(activeTrip.id);
                }}
              />
              {(() => {
                const activeRow = activeTrip as unknown as RideTripListRow;
                if (
                  activeRow.tripId &&
                  activeRow.paymentMethod === 'online' &&
                  activeRow.paymentStatus !== 'captured'
                ) {
                  return (
                    <Button
                      className="rounded-full"
                      onPress={() => void initiateRidePayment(activeRow.tripId!)}
                    >
                      <Button.Label>
                        {activeRow.paymentStatus === 'failed'
                          ? 'Retry Online Payment'
                          : 'Pay Online Now'}
                      </Button.Label>
                    </Button>
                  );
                }
                return null;
              })()}
              {(activeTrip as unknown as { startPin?: string | null }).startPin ? (
                <View className="flex-row items-center justify-between rounded-3xl border border-accent/25 bg-accent/10 px-4 py-3">
                  <Text className="text-xs font-bold text-foreground uppercase">
                    Share Ride Start PIN
                  </Text>
                  <Text className="text-lg font-extrabold tracking-widest text-accent">
                    {(activeTrip as unknown as { startPin: string }).startPin}
                  </Text>
                </View>
              ) : null}
              {(
                activeTrip as unknown as {
                  driver?: {
                    name: string;
                    latitude?: number | null;
                    longitude?: number | null;
                  } | null;
                }
              ).driver ? (
                <DriverInfoCard
                  name={(activeTrip as unknown as { driver: { name: string } }).driver.name}
                  vehicleLabel={
                    (
                      activeTrip as unknown as {
                        driver: { latitude?: number | null; longitude?: number | null };
                      }
                    ).driver.latitude !== null &&
                    (
                      activeTrip as unknown as {
                        driver: { latitude?: number | null; longitude?: number | null };
                      }
                    ).driver.latitude !== undefined
                      ? `Live GPS: ${(activeTrip as unknown as { driver: { latitude: number } }).driver.latitude.toFixed(4)}, ${(activeTrip as unknown as { driver: { longitude: number } }).driver.longitude.toFixed(4)}`
                      : `${mobileAppName} Ride Partner`
                  }
                />
              ) : null}
              <SosButton
                onPress={() => {
                  const targetTripId = (activeTrip as unknown as { tripId?: string | null }).tripId;
                  if (!targetTripId) {
                    showToast({
                      title: 'Trip not active yet',
                      description: 'SOS is available once a driver is assigned to your trip.',
                      tone: 'warning',
                    });
                    return;
                  }
                  Alert.alert(
                    'Send Emergency SOS?',
                    `This will immediately alert ${mobileAppName} safety support with your location.`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Send SOS',
                        style: 'destructive',
                        onPress: () => {
                          void (async () => {
                            try {
                              await mobileCustomerApi.request(
                                `/rides/trips/${targetTripId}/safety-event`,
                                {
                                  method: 'POST',
                                  body: JSON.stringify({
                                    eventType: 'sos',
                                    latitude: gpsPickup?.lat,
                                    longitude: gpsPickup?.lng,
                                  }),
                                },
                              );
                              showToast({ title: 'Safety alert sent', tone: 'danger' });
                            } catch (err) {
                              showToast({
                                title: 'SOS failed',
                                description:
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to send safety alert',
                                tone: 'danger',
                              });
                            }
                          })();
                        },
                      },
                    ],
                  );
                }}
              />
            </View>
          ) : null}

          <Text className="text-base font-bold text-foreground">Recent Rides</Text>
          {trips.length === 0 ? (
            <AppEmptyState
              title="No rides yet"
              description="Book a bike, auto, or car ride anytime—or right after a delivery."
            />
          ) : (
            trips.map((trip) => {
              const rideRow = trip as unknown as RideTripListRow;
              const canPayOnline =
                Boolean(rideRow.tripId) &&
                !trip.status.startsWith('cancelled') &&
                rideRow.paymentMethod === 'online' &&
                rideRow.paymentStatus !== 'captured';
              return (
                <View key={trip.id} className="gap-2">
                  <PressableFeedback
                    onPress={() => router.push(`/rides/${trip.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`View ride ${trip.id.slice(0, 8)}`}
                  >
                    <TripStatusCard trip={trip} />
                  </PressableFeedback>
                  {canPayOnline && rideRow.tripId ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="self-end rounded-full"
                      onPress={() => void initiateRidePayment(rideRow.tripId!)}
                    >
                      <Button.Label>
                        {rideRow.paymentStatus === 'failed' ? 'Retry Online Payment' : 'Pay Online'}
                      </Button.Label>
                    </Button>
                  ) : null}
                </View>
              );
            })
          )}

          <BottomSheet
            visible={Boolean(cancelTargetId)}
            title="Why are you cancelling?"
            onClose={() => {
              if (!cancelling) setCancelTargetId(null);
            }}
          >
            <View className="gap-3">
              <View className="gap-2">
                {CANCEL_REASONS.map((reason) => {
                  const selected = cancelReason === reason;
                  return (
                    <Button
                      key={reason}
                      variant={selected ? 'primary' : 'secondary'}
                      size="sm"
                      className="justify-start rounded-2xl"
                      onPress={() => setCancelReason(reason)}
                    >
                      <Button.Label>{reason}</Button.Label>
                    </Button>
                  );
                })}
              </View>

              {cancelReason === 'Other' ? (
                <Input
                  value={customCancelReason}
                  onChangeText={setCustomCancelReason}
                  placeholder="Tell us why you are cancelling"
                />
              ) : null}

              <View className="flex-row gap-2 pt-1">
                <Button
                  variant="secondary"
                  isDisabled={cancelling}
                  onPress={() => setCancelTargetId(null)}
                  className="flex-1 rounded-full"
                >
                  <Button.Label>Keep Ride</Button.Label>
                </Button>
                <Button
                  variant="danger"
                  isDisabled={cancelling}
                  onPress={handleConfirmCancelRide}
                  className="flex-1 rounded-full"
                >
                  <Button.Label>{cancelling ? 'Cancelling...' : 'Continue'}</Button.Label>
                </Button>
              </View>
            </View>
          </BottomSheet>

          <PaymentGatewaySheet
            visible={paymentSheet.visible}
            title="Ride Online Payment"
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
              paymentSheet.tripId ? () => checkRidePaymentStatus(paymentSheet.tripId!) : undefined
            }
            onRetry={
              paymentSheet.tripId ? () => void initiateRidePayment(paymentSheet.tripId!) : undefined
            }
            primaryActionLabel="Done"
            onPrimaryAction={() => {
              setPaymentSheet((prev) => ({ ...prev, visible: false }));
              void loadData();
            }}
            onClose={() => {
              if (paymentSheet.status === 'initiating') return;
              setPaymentSheet((prev) => ({ ...prev, visible: false }));
            }}
          />
        </ScrollView>
      </View>

      {selectedEstimate ? (
        <View
          className="absolute right-0 bottom-0 left-0 border-t border-border bg-surface px-4 pt-3 shadow-none"
          style={{ paddingBottom: Math.max(14, insets.bottom + 8) }}
        >
          <View className="gap-2.5">
            <View className="flex-row items-center justify-between gap-3">
              <View className="flex-1 flex-row items-center gap-2.5">
                {selectedTierMeta ? (
                  <View className="h-10 w-10 items-center justify-center rounded-2xl bg-accent/15">
                    <HugeiconsIcon icon={selectedTierMeta.icon} size={20} color={accent} />
                  </View>
                ) : null}
                <View className="flex-1">
                  <Text className="text-sm font-extrabold text-foreground" numberOfLines={1}>
                    {selectedEstimate.categoryName} • {paymentLabel}
                  </Text>
                  <Text className="text-xs text-muted">
                    {selectedEstimate.distanceKm.toFixed(1)} km • ~
                    {selectedEstimate.estimatedDurationMin} min
                    {pitStopEnabled ? ' • Pit-Stop' : ''}
                  </Text>
                </View>
              </View>
              <View className="items-end">
                <Text className="text-[11px] font-semibold text-muted uppercase">Est. Fare</Text>
                <Text className="text-xl font-extrabold text-accent">
                  ₹{selectedEstimate.totalFare}
                </Text>
              </View>
            </View>

            <Button
              isDisabled={submitting || !selectedCategoryId}
              onPress={() => void handleBookRide()}
              className="min-h-12 w-full rounded-full"
            >
              <Button.Label>
                {submitting
                  ? 'Requesting Ride...'
                  : deliveryJobId
                    ? `Book Handoff • ₹${selectedEstimate.totalFare}`
                    : `Book ${selectedEstimate.categoryName} • ₹${selectedEstimate.totalFare}`}
              </Button.Label>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}
