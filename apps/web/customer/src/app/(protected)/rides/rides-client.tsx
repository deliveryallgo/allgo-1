'use client';

import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Chip, Input } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import type { FareEstimateResult, GeoPoint, RideTripSummary } from '@org/types';
import {
  AppButton,
  AppEmptyState,
  AppSelect,
  AppSpinner,
  InvoiceReceiptCard,
  IssueClaimSheet,
  MapPreview,
  PaymentGatewayModal,
  type PaymentCheckoutPayload,
  type PaymentGatewayProvider,
  type PaymentGatewayStatus,
  PriceSummary,
  RideEstimateCard,
  RideRequestForm,
  ScheduleSlotPicker,
  StarRatingForm,
  appToast,
  geocodeAddress,
  useLiveEvents,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../components/customer-shell';
import { API_BASE, customerApi } from '../../../lib/auth';

type WebScheduleSlot = ComponentProps<typeof ScheduleSlotPicker>['slots'][number];
type WebStopPoint = NonNullable<ComponentProps<typeof MapPreview>['stops']>[number];
type WebFareRow = NonNullable<ComponentProps<typeof PriceSummary>['rows']>[number];
type WebInvoiceData = ComponentProps<typeof InvoiceReceiptCard>['data'];
type WebIssueValues = Parameters<ComponentProps<typeof IssueClaimSheet>['onSubmit']>[0];
type WebReviewExtras = Parameters<ComponentProps<typeof StarRatingForm>['onSubmit']>[2];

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
  sequence?: number;
}

const LOST_ITEM_REASONS = [
  'Phone / Wallet',
  'Keys',
  'Bag / Backpack',
  'Documents',
  'Electronics / Headphones',
  'Other',
];

const RIDE_REVIEW_TAGS = [
  'Polite Driver',
  'Clean Vehicle',
  'Safe Driving',
  'On Time',
  'Smooth Route',
];

const TIP_PRESETS = [20, 50, 100];

function buildUpcomingRideSlots(): WebScheduleSlot[] {
  const slots: WebScheduleSlot[] = [];
  const now = new Date();
  const baseHour = new Date(now);
  baseHour.setMinutes(0, 0, 0);
  for (let offsetHours = 1; offsetHours <= 18; offsetHours += 1) {
    const start = new Date(baseHour.getTime() + offsetHours * 3600_000);
    const end = new Date(start.getTime() + 1800_000);
    const h = start.getHours();
    if (h < 6 || h > 23) continue;
    slots.push({
      id: `slot-${start.toISOString()}`,
      label: start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      isAvailable: true,
    });
  }
  return slots;
}

interface RideCategoryOption {
  id: string;
  code: string;
  name: string;
  vehicleType: string;
}

interface CustomerRideRow {
  id: string;
  tripId: string | null;
  status: string;
  pickupAddress: string;
  dropoffAddress: string;
  pickupLatitude?: number | null;
  pickupLongitude?: number | null;
  dropoffLatitude?: number | null;
  dropoffLongitude?: number | null;
  startPin?: string | null;
  estimatedFare: string | number;
  finalFare?: string | number | null;
  currency?: string;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  scheduledAt?: string | null;
  guestName?: string | null;
  surgeMultiplier?: string | null;
  tipAmount?: string | null;
  waypoints?: RideWaypointDraft[];
  createdAt?: string;
  driver?: {
    name: string;
    phone: string | null;
    vehicleType: string | null;
    vehicleNumber: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
}

type RideTripWithPayment = RideTripSummary & {
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  surgeMultiplier?: string | null;
  scheduledAt?: string | null;
  couponCode?: string | null;
  discountAmount?: string | null;
  guestName?: string | null;
  waitTimeMinutes?: number;
  waitTimeFee?: string | null;
  tollFee?: string | null;
  tipAmount?: string | null;
  waypoints?: RideWaypointDraft[];
};

interface RidePaymentModalState {
  open: boolean;
  tripId: string | null;
  provider?: PaymentGatewayProvider | null;
  status: PaymentGatewayStatus;
  amountLabel?: string;
  providerTransactionId?: string | null;
  checkoutPayload?: PaymentCheckoutPayload | null;
  clientSecret?: string | null;
  message?: string;
}

interface RidePaymentIntentResponse {
  status?: string;
  paymentStatus?: string;
  provider?: PaymentGatewayProvider | null;
  providerTransactionId?: string | null;
  checkoutPayload?: PaymentCheckoutPayload | null;
  clientSecret?: string | null;
}

const TERMINAL_STATUSES = new Set([
  'completed',
  'cancelled_by_customer',
  'cancelled_by_partner',
  'cancelled_by_system',
]);

export default function RidesClient() {
  const [categories, setCategories] = useState<RideCategoryOption[]>([]);
  const [pickup, setPickup] = useState<GeoPoint | null>(null);
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoff, setDropoff] = useState<GeoPoint | null>(null);
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [estimating, setEstimating] = useState(false);
  const [estimates, setEstimates] = useState<ProFareEstimate[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'online' | 'wallet'>('cash');
  const [waypoints, setWaypoints] = useState<RideWaypointDraft[]>([]);
  const [stopInput, setStopInput] = useState('');
  const [addingStop, setAddingStop] = useState(false);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  const [guestEnabled, setGuestEnabled] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const scheduleSlots = useMemo(() => buildUpcomingRideSlots(), []);
  const [requesting, setRequesting] = useState(false);
  const [rides, setRides] = useState<CustomerRideRow[]>([]);
  const [tripDetailsById, setTripDetailsById] = useState<Record<string, RideTripWithPayment>>({});
  const [receiptsByTripId, setReceiptsByTripId] = useState<Record<string, WebInvoiceData>>({});
  const [openReceiptTripId, setOpenReceiptTripId] = useState<string | null>(null);
  const [lostItemTripId, setLostItemTripId] = useState<string | null>(null);
  const [lostItemSubmitting, setLostItemSubmitting] = useState(false);
  const [tipInputs, setTipInputs] = useState<Record<string, string>>({});
  const [tipBusyTripId, setTipBusyTripId] = useState<string | null>(null);
  const [shareUrlsByTripId, setShareUrlsByTripId] = useState<Record<string, string>>({});
  const [ratingTripId, setRatingTripId] = useState<string | null>(null);
  const [paymentModal, setPaymentModal] = useState<RidePaymentModalState>({
    open: false,
    tripId: null,
    status: 'initiating',
  });
  const [loading, setLoading] = useState(true);
  const idempotencyRef = useRef<{ categoryId: string; key: string } | null>(null);

  const loadRides = useCallback(async () => {
    try {
      const [catRes, rideRes] = await Promise.all([
        customerApi.get<RideCategoryOption[]>('/rides/categories').catch(() => []),
        customerApi.get<CustomerRideRow[]>('/rides/mine').catch(() => []),
      ]);
      setCategories(Array.isArray(catRes) ? catRes : []);
      const list = Array.isArray(rideRes) ? rideRes : [];
      setRides(list);

      const tripIdsToFetch = list
        .filter((r) => r.tripId && (r.status === 'completed' || !TERMINAL_STATUSES.has(r.status)))
        .slice(0, 8)
        .map((r) => r.tripId as string);
      if (tripIdsToFetch.length > 0) {
        const tripEntries = await Promise.all(
          tripIdsToFetch.map(async (tid) => {
            try {
              const detail = await customerApi.get<RideTripWithPayment>(`/rides/trips/${tid}`);
              return [tid, detail] as const;
            } catch {
              return null;
            }
          }),
        );
        const map: Record<string, RideTripWithPayment> = {};
        for (const entry of tripEntries) {
          if (entry) map[entry[0]] = entry[1];
        }
        setTripDetailsById(map);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRides();
  }, [loadRides]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.CUSTOMER,
    onEvent: (event) => {
      if (event.entityType === 'ride') {
        void loadRides();
      }
    },
  });

  const handleEstimate = async (overrideCoupon?: string | null) => {
    if (!pickup || !dropoff) {
      appToast.danger('Locations required', 'Enter valid pickup and dropoff addresses.');
      return;
    }
    const effectiveCoupon = overrideCoupon === undefined ? appliedCoupon : overrideCoupon;
    setEstimating(true);
    try {
      const list = await customerApi.post<ProFareEstimate[]>('/rides/estimate', {
        pickupLatitude: pickup.latitude,
        pickupLongitude: pickup.longitude,
        dropoffLatitude: dropoff.latitude,
        dropoffLongitude: dropoff.longitude,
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
        ...(effectiveCoupon ? { couponCode: effectiveCoupon } : {}),
      });
      const res = Array.isArray(list) ? list : [];
      setEstimates(res);
      if (res[0] && !res.some((e) => e.categoryId === selectedCategoryId)) {
        setSelectedCategoryId(res[0].categoryId);
      }
    } catch (err) {
      appToast.danger(
        'Estimate failed',
        err instanceof Error ? err.message : 'Unable to estimate fare',
      );
    } finally {
      setEstimating(false);
    }
  };

  const handleAddWaypoint = async () => {
    const trimmed = stopInput.trim();
    if (trimmed.length < 3 || waypoints.length >= 3) return;
    setAddingStop(true);
    try {
      const geo = await geocodeAddress(trimmed);
      if (!geo) {
        appToast.warning('Stop not found', 'Try a more specific street or landmark.');
        return;
      }
      setWaypoints((prev) => [
        ...prev,
        {
          id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          address: geo.displayName,
          latitude: geo.latitude,
          longitude: geo.longitude,
        },
      ]);
      setStopInput('');
      setEstimates([]);
    } finally {
      setAddingStop(false);
    }
  };

  const initiateRidePayment = useCallback(
    async (tripId: string, amountLabel?: string) => {
      setPaymentModal({
        open: true,
        tripId,
        status: 'initiating',
        amountLabel,
        message: 'Creating online ride payment session...',
      });
      try {
        const res = await customerApi.post<RidePaymentIntentResponse>(
          `/rides/trips/${tripId}/payment/intent`,
        );
        const resolvedStatus = res.paymentStatus ?? res.status;
        if (resolvedStatus === 'captured') {
          setPaymentModal({
            open: true,
            tripId,
            provider: res.provider ?? 'mock',
            status: 'success',
            amountLabel,
            providerTransactionId: res.providerTransactionId ?? null,
            checkoutPayload: res.checkoutPayload ?? null,
            clientSecret: res.clientSecret ?? null,
            message: 'Ride payment confirmed! Thank you for riding with AllGo.',
          });
          appToast.success('Ride Payment Confirmed');
          await loadRides();
          return;
        }
        setPaymentModal({
          open: true,
          tripId,
          provider: res.provider ?? 'razorpay',
          status: 'pending',
          amountLabel,
          providerTransactionId: res.providerTransactionId ?? null,
          checkoutPayload: res.checkoutPayload ?? null,
          clientSecret: res.clientSecret ?? null,
          message: 'Complete your ride fare payment in the gateway window.',
        });
      } catch (err) {
        setPaymentModal({
          open: true,
          tripId,
          status: 'failed',
          amountLabel,
          message:
            err instanceof Error ? err.message : 'Unable to initiate ride payment. Please retry.',
        });
      }
    },
    [loadRides],
  );

  const checkRidePaymentStatus = useCallback(
    async (tripId: string): Promise<boolean> => {
      const detail = await customerApi.get<RideTripWithPayment>(`/rides/trips/${tripId}`);
      if (detail.paymentStatus === 'captured') {
        setPaymentModal((prev) => ({
          ...prev,
          status: 'success',
          message: 'Ride payment confirmed!',
        }));
        appToast.success('Ride Payment Confirmed');
        await loadRides();
        return true;
      }
      if (detail.paymentStatus === 'failed') {
        setPaymentModal((prev) => ({
          ...prev,
          status: 'failed',
          message: 'Ride payment failed. Please retry.',
        }));
      }
      return false;
    },
    [loadRides],
  );

  const handleRequestRide = async () => {
    if (!pickup || !dropoff || !selectedCategoryId) {
      appToast.warning('Select a ride option', 'Estimate fares and select a vehicle category.');
      return;
    }
    if (guestEnabled && (guestName.trim().length < 2 || guestPhone.trim().length < 7)) {
      appToast.warning('Guest details required', 'Enter guest name and phone number.');
      return;
    }
    setRequesting(true);
    try {
      if (!idempotencyRef.current || idempotencyRef.current.categoryId !== selectedCategoryId) {
        idempotencyRef.current = {
          categoryId: selectedCategoryId,
          key: `ride_${crypto.randomUUID()}`,
        };
      }
      const created = await customerApi.post<{
        id?: string;
        tripId?: string | null;
        request?: { id: string };
      }>('/rides/request', {
        categoryId: selectedCategoryId,
        pickupAddress: pickupAddress.trim() || 'Pickup Point',
        pickupLatitude: pickup.latitude,
        pickupLongitude: pickup.longitude,
        dropoffAddress: dropoffAddress.trim() || 'Dropoff Point',
        dropoffLatitude: dropoff.latitude,
        dropoffLongitude: dropoff.longitude,
        paymentMethod,
        idempotencyKey: idempotencyRef.current.key,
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
      });
      idempotencyRef.current = null;
      const selectedEst = estimates.find((e) => e.categoryId === selectedCategoryId);
      setEstimates([]);
      setWaypoints([]);
      setStopInput('');
      setScheduleEnabled(false);
      setSelectedSlotId(null);
      setScheduledAt(null);
      setGuestEnabled(false);
      setGuestName('');
      setGuestPhone('');
      setCouponInput('');
      setAppliedCoupon(null);
      appToast.success(
        scheduleEnabled && scheduledAt ? 'Scheduled ride booked' : 'Ride requested',
        'Searching for a nearby mobility partner.',
      );
      await loadRides();
      if (paymentMethod === 'online' && created?.tripId) {
        await initiateRidePayment(
          created.tripId,
          selectedEst ? formatCurrency(selectedEst.totalFare, 'INR') : undefined,
        );
      }
    } catch (err) {
      appToast.danger('Request failed', err instanceof Error ? err.message : 'Unable to book ride');
    } finally {
      setRequesting(false);
    }
  };

  const handleToggleReceipt = async (tripId: string) => {
    if (openReceiptTripId === tripId) {
      setOpenReceiptTripId(null);
      return;
    }
    if (!receiptsByTripId[tripId]) {
      try {
        const inv = await customerApi.get<WebInvoiceData>(`/rides/trips/${tripId}/receipt`);
        setReceiptsByTripId((prev) => ({ ...prev, [tripId]: inv }));
      } catch (err) {
        appToast.danger(
          'Unable to load receipt',
          err instanceof Error ? err.message : 'Please try again',
        );
        return;
      }
    }
    setOpenReceiptTripId(tripId);
  };

  const handleTipTrip = async (tripId: string, amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) {
      appToast.warning('Invalid tip amount', 'Enter a positive amount.');
      return;
    }
    setTipBusyTripId(tripId);
    try {
      await customerApi.post(`/rides/trips/${tripId}/tip`, { tipAmount: amount });
      appToast.success('Tip sent', `Added ${formatCurrency(amount, 'INR')} driver tip.`);
      setTipInputs((prev) => ({ ...prev, [tripId]: '' }));
      setReceiptsByTripId((prev) => {
        const next = { ...prev };
        delete next[tripId];
        return next;
      });
      await loadRides();
    } catch (err) {
      appToast.danger('Tip failed', err instanceof Error ? err.message : 'Unable to add tip');
    } finally {
      setTipBusyTripId(null);
    }
  };

  const handleShareTrip = async (tripId: string) => {
    try {
      const res = await customerApi.post<{ shareToken: string; sharePath: string }>(
        `/rides/trips/${tripId}/share`,
      );
      const url = `${API_BASE}${res.sharePath}`;
      setShareUrlsByTripId((prev) => ({ ...prev, [tripId]: url }));
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url).catch(() => undefined);
      }
      appToast.success('Live share link ready', url);
    } catch (err) {
      appToast.danger(
        'Share failed',
        err instanceof Error ? err.message : 'Unable to generate share link',
      );
    }
  };

  const handleSubmitLostItem = async (values: WebIssueValues) => {
    if (!lostItemTripId) return;
    setLostItemSubmitting(true);
    try {
      await customerApi.post(`/rides/trips/${lostItemTripId}/lost-item`, {
        category: values.reasons[0] ?? 'Other',
        description:
          values.note && values.note.length >= 5
            ? values.note
            : `Lost item: ${values.reasons.join(', ')}`,
        photoUrls: values.photoUrls,
      });
      appToast.success('Lost item reported', 'Your driver has been notified.');
      setLostItemTripId(null);
    } catch (err) {
      appToast.danger(
        'Report failed',
        err instanceof Error ? err.message : 'Unable to submit lost item report',
      );
    } finally {
      setLostItemSubmitting(false);
    }
  };

  const bookingStops = useMemo<WebStopPoint[]>(() => {
    const out: WebStopPoint[] = [];
    if (pickup) {
      out.push({
        id: 'pickup',
        label: pickupAddress || 'Pickup',
        latitude: pickup.latitude,
        longitude: pickup.longitude,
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
    if (dropoff) {
      out.push({
        id: 'dropoff',
        label: dropoffAddress || 'Destination',
        latitude: dropoff.latitude,
        longitude: dropoff.longitude,
        sequence: waypoints.length + 1,
        kind: 'dropoff',
      });
    }
    return out;
  }, [dropoff, dropoffAddress, pickup, pickupAddress, waypoints]);

  const selectedEstimate = estimates.find((e) => e.categoryId === selectedCategoryId) ?? null;
  const bookingFareRows = useMemo<WebFareRow[]>(() => {
    if (!selectedEstimate) return [];
    const rows: WebFareRow[] = [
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

  return (
    <CustomerShell activeNav="rides">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Book a Ride</h1>
            <p className="text-xs text-muted">
              Compare live vehicle fares, track your driver, trigger SOS, and rate completed trips.
            </p>
          </div>
          <Button size="sm" variant="outline" onPress={() => void loadRides()}>
            Refresh Rides
          </Button>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <RideRequestForm
              categories={categories}
              pickup={pickup}
              dropoff={dropoff}
              onPickupChange={(pt, addr) => {
                setPickup(pt);
                setPickupAddress(addr);
                setEstimates([]);
              }}
              onDropoffChange={(pt, addr) => {
                setDropoff(pt);
                setDropoffAddress(addr);
                setEstimates([]);
              }}
              onEstimate={() => void handleEstimate()}
              isEstimating={estimating}
            />

            <Card className="rounded-2xl border border-border bg-surface p-3">
              <Card.Content className="space-y-4">
                {/* Multi-stop Waypoints */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-foreground">
                    Intermediate Stops ({waypoints.length}/3)
                  </p>
                  {waypoints.map((wp, idx) => (
                    <div
                      key={wp.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-secondary px-3 py-2 text-xs"
                    >
                      <span className="truncate text-foreground">
                        Stop {idx + 1}: {wp.address}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => {
                          setWaypoints((prev) => prev.filter((item) => item.id !== wp.id));
                          setEstimates([]);
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                  {waypoints.length < 3 ? (
                    <div className="flex gap-2">
                      <Input
                        value={stopInput}
                        onChange={(e) => setStopInput(e.target.value)}
                        placeholder="Add stop address..."
                        aria-label="Intermediate stop address"
                        className="min-w-0 flex-1"
                      />
                      <AppButton
                        size="sm"
                        variant="secondary"
                        isLoading={addingStop}
                        isDisabled={stopInput.trim().length < 3}
                        onPress={() => void handleAddWaypoint()}
                      >
                        Add Stop
                      </AppButton>
                    </div>
                  ) : null}
                </div>

                {/* Promo Coupon */}
                <div className="flex items-center gap-2">
                  <Input
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                    placeholder="Promo coupon code"
                    aria-label="Promo coupon code"
                    className="min-w-0 flex-1"
                  />
                  <AppButton
                    size="sm"
                    variant={appliedCoupon ? 'secondary' : 'outline'}
                    onPress={() => {
                      if (appliedCoupon) {
                        setAppliedCoupon(null);
                        setCouponInput('');
                        if (pickup && dropoff) void handleEstimate(null);
                      } else if (couponInput.trim().length >= 2) {
                        const code = couponInput.trim().toUpperCase();
                        setAppliedCoupon(code);
                        if (pickup && dropoff) void handleEstimate(code);
                      }
                    }}
                  >
                    {appliedCoupon ? 'Clear' : 'Apply'}
                  </AppButton>
                </div>

                {/* Schedule Ride */}
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant={!scheduleEnabled ? 'primary' : 'outline'}
                      className="flex-1"
                      onPress={() => {
                        setScheduleEnabled(false);
                        setSelectedSlotId(null);
                        setScheduledAt(null);
                      }}
                    >
                      Ride Now
                    </Button>
                    <Button
                      size="sm"
                      variant={scheduleEnabled ? 'primary' : 'outline'}
                      className="flex-1"
                      onPress={() => setScheduleEnabled(true)}
                    >
                      Schedule Later
                    </Button>
                  </div>
                  {scheduleEnabled ? (
                    <ScheduleSlotPicker
                      slots={scheduleSlots}
                      value={selectedSlotId}
                      title="Schedule Pickup Window"
                      onChange={(slotId, slot) => {
                        setSelectedSlotId(slotId);
                        setScheduledAt(slot.startsAt);
                      }}
                    />
                  ) : null}
                </div>

                {/* Guest Booking */}
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">
                      Book for Someone Else (Guest)
                    </span>
                    <Button
                      size="sm"
                      variant={guestEnabled ? 'primary' : 'outline'}
                      onPress={() => setGuestEnabled((v) => !v)}
                    >
                      {guestEnabled ? 'Guest On' : 'Off'}
                    </Button>
                  </div>
                  {guestEnabled ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Input
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Guest full name"
                        aria-label="Guest full name"
                      />
                      <Input
                        value={guestPhone}
                        onChange={(e) => setGuestPhone(e.target.value)}
                        placeholder="Guest phone number"
                        aria-label="Guest phone number"
                      />
                    </div>
                  ) : null}
                </div>
              </Card.Content>
            </Card>

            {estimates.length > 0 ? (
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">Select Vehicle Tier</Card.Title>
                </Card.Header>
                <Card.Content className="space-y-3">
                  {estimates.map((est) => (
                    <div key={est.categoryId} className="space-y-1">
                      <RideEstimateCard
                        estimate={est}
                        selected={selectedCategoryId === est.categoryId}
                        onSelect={setSelectedCategoryId}
                      />
                      {(est.surgeMultiplier ?? 1) > 1 ? (
                        <p className="px-1 text-[11px] font-medium text-warning">
                          Includes {Number(est.surgeMultiplier).toFixed(2)}x peak surge
                        </p>
                      ) : null}
                    </div>
                  ))}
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
                      rows={bookingFareRows}
                    />
                  ) : null}
                  <AppSelect
                    label="Payment Method"
                    value={paymentMethod}
                    onChange={(v) => setPaymentMethod(v as 'cash' | 'online' | 'wallet')}
                    options={[
                      { value: 'cash', label: 'Cash' },
                      { value: 'online', label: 'Online / UPI' },
                      { value: 'wallet', label: 'AllGo Wallet' },
                    ]}
                  />
                  <AppButton
                    variant="primary"
                    className="w-full"
                    isLoading={requesting}
                    loadingText="Requesting ride..."
                    onPress={() => void handleRequestRide()}
                  >
                    Confirm &amp; Request Ride
                  </AppButton>
                </Card.Content>
              </Card>
            ) : null}
          </div>

          <div className="space-y-4 lg:col-span-7">
            {pickup ? (
              <MapPreview
                point={pickup}
                label={pickupAddress || 'Pickup'}
                secondaryPoint={dropoff}
                secondaryLabel={dropoffAddress || 'Destination'}
                stops={bookingStops.length > 2 ? bookingStops : undefined}
                compact
              />
            ) : null}

            <Card className="rounded-2xl border border-border bg-surface p-2">
              <Card.Header>
                <Card.Title className="text-base font-semibold">
                  Your Active &amp; Recent Rides
                </Card.Title>
              </Card.Header>
              <Card.Content className="space-y-3">
                {loading ? (
                  <AppSpinner label="Loading rides..." />
                ) : rides.length === 0 ? (
                  <AppEmptyState
                    title="No rides yet"
                    description="Enter your pickup and destination to book a ride."
                  />
                ) : (
                  <div className="divide-y divide-separator">
                    {rides.map((r) => {
                      const isActive = !TERMINAL_STATUSES.has(r.status);
                      const fare = r.finalFare ?? r.estimatedFare;
                      const tripDetail = r.tripId ? tripDetailsById[r.tripId] : undefined;
                      const effectivePaymentMethod = r.paymentMethod ?? tripDetail?.paymentMethod;
                      const effectivePaymentStatus = r.paymentStatus ?? tripDetail?.paymentStatus;
                      const canPayOnline =
                        Boolean(r.tripId) &&
                        !r.status.startsWith('cancelled') &&
                        effectivePaymentMethod === 'online' &&
                        effectivePaymentStatus !== 'captured';
                      const canRate =
                        r.status === 'completed' &&
                        Boolean(r.tripId) &&
                        (tripDetail?.rating === null || tripDetail?.rating === undefined);

                      return (
                        <div key={r.id} className="space-y-3 py-3 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-foreground">
                                  #{r.id.slice(0, 8)}
                                </span>
                                <Chip
                                  size="sm"
                                  color={
                                    r.status === 'completed'
                                      ? 'success'
                                      : isActive
                                        ? 'accent'
                                        : 'default'
                                  }
                                  variant="soft"
                                >
                                  {r.status.replace(/_/g, ' ').toUpperCase()}
                                </Chip>
                                {effectivePaymentMethod === 'online' ? (
                                  <Chip
                                    size="sm"
                                    color={
                                      effectivePaymentStatus === 'captured'
                                        ? 'success'
                                        : effectivePaymentStatus === 'failed'
                                          ? 'danger'
                                          : 'warning'
                                    }
                                    variant="soft"
                                  >
                                    {effectivePaymentStatus === 'captured'
                                      ? 'PAID ONLINE'
                                      : effectivePaymentStatus === 'failed'
                                        ? 'PAYMENT FAILED'
                                        : 'PAYMENT PENDING'}
                                  </Chip>
                                ) : null}
                                {r.startPin && isActive ? (
                                  <Chip size="sm" color="success" variant="soft">
                                    Start PIN: {r.startPin}
                                  </Chip>
                                ) : null}
                                {tripDetail?.rating ? (
                                  <Chip size="sm" color="warning" variant="soft">
                                    Rated {tripDetail.rating} ★
                                  </Chip>
                                ) : null}
                                {r.guestName || tripDetail?.guestName ? (
                                  <Chip size="sm" color="accent" variant="soft">
                                    Guest: {r.guestName ?? tripDetail?.guestName}
                                  </Chip>
                                ) : null}
                                {r.scheduledAt || tripDetail?.scheduledAt ? (
                                  <Chip size="sm" color="default" variant="soft">
                                    Scheduled:{' '}
                                    {new Date(
                                      (r.scheduledAt ?? tripDetail?.scheduledAt)!,
                                    ).toLocaleString()}
                                  </Chip>
                                ) : null}
                                {Number.parseFloat(
                                  r.surgeMultiplier ?? tripDetail?.surgeMultiplier ?? '1',
                                ) > 1 ? (
                                  <Chip size="sm" color="warning" variant="soft">
                                    {Number(
                                      r.surgeMultiplier ?? tripDetail?.surgeMultiplier,
                                    ).toFixed(2)}
                                    x Surge
                                  </Chip>
                                ) : null}
                              </div>
                              <p className="text-xs text-muted">
                                {r.pickupAddress} → {r.dropoffAddress}
                              </p>
                              {(r.waypoints?.length ?? tripDetail?.waypoints?.length ?? 0) > 0 ? (
                                <p className="text-[11px] text-muted">
                                  Stops:{' '}
                                  {(r.waypoints ?? tripDetail?.waypoints ?? [])
                                    .map((w) => w.address)
                                    .join(' → ')}
                                </p>
                              ) : null}
                              {r.driver ? (
                                <p className="text-xs text-foreground">
                                  Driver: {r.driver.name}
                                  {r.driver.vehicleNumber ? ` · ${r.driver.vehicleNumber}` : ''}
                                  {r.driver.phone ? ` · ${r.driver.phone}` : ''}
                                </p>
                              ) : null}
                            </div>
                            <p className="text-sm font-semibold text-foreground tabular-nums">
                              {formatCurrency(Number(fare), r.currency || 'INR')}
                            </p>
                          </div>

                          {r.driver?.latitude !== null &&
                          r.driver?.latitude !== undefined &&
                          r.driver?.longitude !== null &&
                          r.driver?.longitude !== undefined &&
                          isActive ? (
                            <MapPreview
                              point={{
                                latitude: Number(r.driver.latitude),
                                longitude: Number(r.driver.longitude),
                              }}
                              label={`${r.driver.name} (Driver)`}
                              statusLabel={r.status.replace(/_/g, ' ')}
                              compact
                            />
                          ) : null}

                          <div className="flex flex-wrap justify-end gap-2">
                            {isActive && r.tripId ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onPress={() => void handleShareTrip(r.tripId!)}
                                >
                                  Share Live Trip
                                </Button>
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onPress={async () => {
                                    try {
                                      await customerApi.post(
                                        `/rides/trips/${r.tripId}/safety-event`,
                                        {
                                          eventType: 'sos',
                                          notes: 'Customer triggered SOS from Rides page',
                                        },
                                      );
                                      appToast.danger(
                                        'SOS Alert Sent',
                                        'Safety team has been alerted.',
                                      );
                                    } catch (err) {
                                      appToast.danger(
                                        'SOS failed',
                                        err instanceof Error ? err.message : 'Unable to send SOS',
                                      );
                                    }
                                  }}
                                >
                                  SOS Alert
                                </Button>
                              </>
                            ) : null}

                            {isActive ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onPress={async () => {
                                  try {
                                    await customerApi.post(`/rides/${r.id}/cancel`, {
                                      reason: 'Cancelled by customer',
                                    });
                                    appToast.info('Ride cancelled');
                                    await loadRides();
                                  } catch (err) {
                                    appToast.danger(
                                      'Cancel failed',
                                      err instanceof Error ? err.message : 'Unable to cancel ride',
                                    );
                                  }
                                }}
                              >
                                Cancel Ride
                              </Button>
                            ) : null}

                            {canPayOnline && r.tripId ? (
                              <Button
                                size="sm"
                                variant="primary"
                                onPress={() =>
                                  void initiateRidePayment(
                                    r.tripId!,
                                    formatCurrency(Number(fare), r.currency || 'INR'),
                                  )
                                }
                              >
                                {effectivePaymentStatus === 'failed'
                                  ? 'Retry Payment'
                                  : 'Pay Online'}
                              </Button>
                            ) : null}

                            {r.status === 'completed' && r.tripId ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onPress={() => void handleToggleReceipt(r.tripId!)}
                                >
                                  {openReceiptTripId === r.tripId ? 'Hide Receipt' : 'View Receipt'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onPress={() => setLostItemTripId(r.tripId!)}
                                >
                                  Lost Item
                                </Button>
                              </>
                            ) : null}

                            {canRate && r.tripId ? (
                              <Button
                                size="sm"
                                variant="primary"
                                onPress={() =>
                                  setRatingTripId((prev) => (prev === r.tripId ? null : r.tripId))
                                }
                              >
                                Rate Ride ★
                              </Button>
                            ) : null}
                          </div>

                          {r.tripId && shareUrlsByTripId[r.tripId] ? (
                            <p className="rounded-xl border border-border bg-surface-secondary px-3 py-2 font-mono text-[11px] text-foreground">
                              Live Share Link: {shareUrlsByTripId[r.tripId]}
                            </p>
                          ) : null}

                          {r.status === 'completed' &&
                          r.tripId &&
                          Number.parseFloat(r.tipAmount ?? tripDetail?.tipAmount ?? '0') <= 0 ? (
                            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-secondary p-3">
                              <span className="text-xs font-semibold text-foreground">
                                Tip Driver:
                              </span>
                              {TIP_PRESETS.map((amt) => (
                                <Button
                                  key={amt}
                                  size="sm"
                                  variant="outline"
                                  isDisabled={tipBusyTripId === r.tripId}
                                  onPress={() => void handleTipTrip(r.tripId!, amt)}
                                >
                                  ₹{amt}
                                </Button>
                              ))}
                              <Input
                                value={tipInputs[r.tripId] ?? ''}
                                onChange={(e) =>
                                  setTipInputs((prev) => ({ ...prev, [r.tripId!]: e.target.value }))
                                }
                                placeholder="Custom ₹"
                                aria-label="Custom tip amount"
                                className="w-24"
                              />
                              <Button
                                size="sm"
                                variant="primary"
                                isDisabled={
                                  tipBusyTripId === r.tripId || !(tipInputs[r.tripId] ?? '').trim()
                                }
                                onPress={() =>
                                  void handleTipTrip(
                                    r.tripId!,
                                    Number.parseFloat(tipInputs[r.tripId!] ?? '0'),
                                  )
                                }
                              >
                                Send Tip
                              </Button>
                            </div>
                          ) : null}

                          {r.tripId &&
                          openReceiptTripId === r.tripId &&
                          receiptsByTripId[r.tripId] ? (
                            <InvoiceReceiptCard data={receiptsByTripId[r.tripId]!} />
                          ) : null}

                          {ratingTripId && ratingTripId === r.tripId ? (
                            <StarRatingForm
                              title="Rate Your Completed Ride"
                              placeholder="How was your driver and ride experience?"
                              tags={RIDE_REVIEW_TAGS}
                              onCancel={() => setRatingTripId(null)}
                              onSubmit={async (
                                rating: number,
                                reviewComment: string,
                                extras?: WebReviewExtras,
                              ) => {
                                await customerApi.post(`/rides/trips/${r.tripId}/rate`, {
                                  rating,
                                  reviewComment: reviewComment || undefined,
                                  tags: extras?.tags?.length ? extras.tags : undefined,
                                });
                                appToast.success('Thank you!', 'Your ride rating has been saved.');
                                setRatingTripId(null);
                                await loadRides();
                              }}
                            />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card.Content>
            </Card>
          </div>
        </div>
      </div>

      <IssueClaimSheet
        open={Boolean(lostItemTripId)}
        title="Report Lost Item"
        reasons={LOST_ITEM_REASONS}
        isSubmitting={lostItemSubmitting}
        onSubmit={(values) => void handleSubmitLostItem(values)}
        onClose={() => {
          if (!lostItemSubmitting) setLostItemTripId(null);
        }}
      />

      <PaymentGatewayModal
        open={paymentModal.open}
        title="Ride Online Payment"
        provider={paymentModal.provider}
        status={paymentModal.status}
        amountLabel={paymentModal.amountLabel}
        providerTransactionId={paymentModal.providerTransactionId}
        checkoutPayload={paymentModal.checkoutPayload}
        clientSecret={paymentModal.clientSecret}
        message={paymentModal.message}
        onCheckStatus={
          paymentModal.tripId ? () => checkRidePaymentStatus(paymentModal.tripId!) : undefined
        }
        onRetry={
          paymentModal.tripId
            ? () => void initiateRidePayment(paymentModal.tripId!, paymentModal.amountLabel)
            : undefined
        }
        primaryActionLabel="Done"
        onPrimaryAction={() => {
          setPaymentModal((prev) => ({ ...prev, open: false }));
          void loadRides();
        }}
        onClose={() => {
          setPaymentModal((prev) => ({ ...prev, open: false }));
        }}
      />
    </CustomerShell>
  );
}
