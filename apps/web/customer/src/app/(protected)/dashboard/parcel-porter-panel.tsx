'use client';

import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Chip } from '@heroui/react';
import { APP_IDS, PARCEL_SIZES, type OrderStatus } from '@org/constants';
import {
  AppButton,
  AppInput,
  AppSelect,
  FileUpload,
  InvoiceReceiptCard,
  LocationPicker,
  OrderStatusTimeline,
  PARCEL_TIMELINE_STEPS,
  PaymentGatewayModal,
  PriceSummary,
  ScheduleSlotPicker,
  StarRatingForm,
  MapPreview as WebMapPreview,
  appToast,
  detectCurrentLocation,
  type PaymentCheckoutPayload,
  type PaymentGatewayProvider,
  type PaymentGatewayStatus,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { API_BASE, customerApi } from '../../../lib/auth';

type SharedFareRow = NonNullable<ComponentProps<typeof PriceSummary>['rows']>[number];
type SharedScheduleSlot = ComponentProps<typeof ScheduleSlotPicker>['slots'][number];
type SharedStopPoint = NonNullable<ComponentProps<typeof WebMapPreview>['stops']>[number];
type SharedInvoiceData = ComponentProps<typeof InvoiceReceiptCard>['data'];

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
  currency?: string;
  rows: SharedFareRow[];
}

interface ExtraDropoffStop {
  id: string;
  point: { latitude: number; longitude: number } | null;
  address: string;
}

interface ParcelStopRow {
  id: string;
  stopType: string;
  sequence: number;
  addressLabel: string;
  latitude: number;
  longitude: number;
  status: string;
}

interface ParcelRow {
  id: string;
  orderNumber?: string;
  status: string;
  rtoStatus?: string | null;
  rtoFee?: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  packageSize?: string;
  recipientName: string;
  recipientPhone: string;
  feeAmount?: string | number | null;
  totalAmount?: string | number;
  deliveryFee?: string | number;
  paymentStatus?: string | null;
  publicTrackingToken?: string | null;
  scheduledAt?: string | null;
  customerRating?: number | null;
  customerReview?: string | null;
  goodsCategory?: string | null;
  isFragile?: boolean;
  helperCount?: number;
  payerRole?: string | null;
  stops?: ParcelStopRow[];
  createdAt?: string;
}

interface WebParcelPaymentModalState {
  open: boolean;
  parcelId: string | null;
  provider?: PaymentGatewayProvider | null;
  status: PaymentGatewayStatus;
  amountLabel?: string;
  providerTransactionId?: string | null;
  checkoutPayload?: PaymentCheckoutPayload | null;
  clientSecret?: string | null;
  message?: string;
}

const MAX_EXTRA_STOPS = 4;

const VEHICLE_TIERS = [
  {
    size: PARCEL_SIZES.DOCUMENT,
    title: 'Documents & Keys',
    vehicle: '2-Wheeler Express',
    capacity: 'Up to 2 kg',
    eta: '15–25 min',
  },
  {
    size: PARCEL_SIZES.SMALL,
    title: 'Small Box / Tiffin',
    vehicle: '2-Wheeler Courier',
    capacity: 'Up to 10 kg',
    eta: '20–30 min',
  },
  {
    size: PARCEL_SIZES.MEDIUM,
    title: 'Medium Cargo',
    vehicle: '3-Wheeler Loader',
    capacity: 'Up to 50 kg',
    eta: '25–40 min',
  },
  {
    size: PARCEL_SIZES.LARGE,
    title: 'Large / Shifting',
    vehicle: 'Mini-Truck (Porter)',
    capacity: 'Up to 250 kg',
    eta: '35–55 min',
  },
] as const;

const GOODS_CATEGORIES = [
  { value: 'Documents', label: 'Documents & Keys' },
  { value: 'Food & Tiffin', label: 'Food & Tiffin' },
  { value: 'Electronics', label: 'Electronics' },
  { value: 'Groceries', label: 'Groceries' },
  { value: 'Fragile / Glass', label: 'Fragile / Glassware' },
  { value: 'Home Shifting', label: 'Home Shifting & Furniture' },
  { value: 'Apparel & Retail', label: 'Apparel & Retail' },
] as const;

const PARCEL_REVIEW_TAGS = [
  'On Time',
  'Careful Handling',
  'Polite Partner',
  'Smooth Handover',
  'Great Packaging',
];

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
      slots.push({
        id: `${dayOffset}-${win.startHour}`,
        label: win.label,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        isAvailable: start.getTime() > now.getTime() + 30 * 60_000,
      });
    }
  }
  return slots;
}

function resolveParcelTimelineKey(status: string, rtoStatus?: string | null): string {
  if (
    rtoStatus === 'rto_initiated' ||
    rtoStatus === 'rto_in_transit' ||
    rtoStatus === 'rto_completed'
  ) {
    return 'rto';
  }
  switch (status) {
    case 'pending_assignment':
    case 'offered':
      return 'confirmed';
    case 'accepted':
    case 'arrived_at_merchant':
      return 'partner_assigned';
    case 'picked_up':
      return 'picked_up';
    case 'arrived_at_customer':
      return 'in_transit';
    case 'delivered':
      return 'delivered';
    default:
      return 'confirmed';
  }
}

export function ParcelPorterPanel() {
  const [pickupPoint, setPickupPoint] = useState<{ latitude: number; longitude: number } | null>(
    null,
  );
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoffPoint, setDropoffPoint] = useState<{ latitude: number; longitude: number } | null>(
    null,
  );
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [extraStops, setExtraStops] = useState<ExtraDropoffStop[]>([]);

  const [packageSize, setPackageSize] = useState<string>(PARCEL_SIZES.SMALL);
  const [weightKg, setWeightKg] = useState('');
  const [lengthCm, setLengthCm] = useState('');
  const [widthCm, setWidthCm] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [goodsCategory, setGoodsCategory] = useState<string>('Documents');
  const [isFragile, setIsFragile] = useState(false);
  const [declaredValue, setDeclaredValue] = useState('');
  const [helperCount, setHelperCount] = useState('0');
  const [loadingFloor, setLoadingFloor] = useState('0');
  const [unloadingFloor, setUnloadingFloor] = useState('0');
  const [hasLift, setHasLift] = useState(true);
  const [payerRole, setPayerRole] = useState<'sender' | 'receiver'>('sender');

  const [scheduleMode, setScheduleMode] = useState<'asap' | 'scheduled'>('asap');
  const scheduleSlots = useMemo(() => buildUpcomingScheduleSlots(), []);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [selectedSlotStartsAt, setSelectedSlotStartsAt] = useState<string | null>(null);

  const [packageDescription, setPackageDescription] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [parcelImageUrl, setParcelImageUrl] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'online' | 'cod' | 'wallet'>('online');
  const [restrictedItemsConfirmed, setRestrictedItemsConfirmed] = useState(false);

  const [locatingField, setLocatingField] = useState<'pickup' | 'dropoff' | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [estimate, setEstimate] = useState<ParcelEstimateResponse | null>(null);

  const [parcels, setParcels] = useState<ParcelRow[]>([]);
  const [selectedParcelId, setSelectedParcelId] = useState<string | null>(null);
  const [gstinInput, setGstinInput] = useState('');
  const [invoiceData, setInvoiceData] = useState<SharedInvoiceData | null>(null);
  const [loadingInvoice, setLoadingInvoice] = useState(false);
  const [triggeringRtoId, setTriggeringRtoId] = useState<string | null>(null);
  const [submittingRating, setSubmittingRating] = useState(false);

  const [paymentModal, setPaymentModal] = useState<WebParcelPaymentModalState>({
    open: false,
    parcelId: null,
    provider: null,
    status: 'pending',
  });

  const idempotencyKeyRef = useRef<string | null>(null);

  const loadParcels = useCallback(async () => {
    try {
      const list = await customerApi.get<ParcelRow[]>('/parcels/mine');
      const normalized = Array.isArray(list) ? list : [];
      setParcels(normalized);
      if (normalized.length > 0) {
        setSelectedParcelId((curr) => curr ?? normalized[0]!.id);
      }
    } catch {
      // Ignore if customer has no parcels yet
    }
  }, []);

  useEffect(() => {
    void loadParcels();
  }, [loadParcels]);

  const loadParcelInvoice = useCallback(async (parcelId: string, gstin?: string) => {
    setLoadingInvoice(true);
    try {
      const qs = gstin?.trim() ? `?gstin=${encodeURIComponent(gstin.trim())}` : '';
      const inv = await customerApi.get<SharedInvoiceData>(
        `/parcels/${encodeURIComponent(parcelId)}/invoice${qs}`,
      );
      setInvoiceData(inv);
    } catch (err) {
      if (gstin?.trim()) {
        appToast.danger(
          'Invoice error',
          err instanceof Error ? err.message : 'Unable to load GST invoice',
        );
      }
    } finally {
      setLoadingInvoice(false);
    }
  }, []);

  useEffect(() => {
    if (selectedParcelId) {
      void loadParcelInvoice(selectedParcelId, gstinInput);
    } else {
      setInvoiceData(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedParcelId]);

  const handleUseGps = async (target: 'pickup' | 'dropoff') => {
    setLocatingField(target);
    try {
      const detected = await detectCurrentLocation();
      if (!detected) {
        appToast.danger('GPS unavailable', 'Allow location access or search by address.');
        return;
      }
      const pt = { latitude: detected.latitude, longitude: detected.longitude };
      if (target === 'pickup') {
        setPickupPoint(pt);
        setPickupAddress(detected.displayName);
      } else {
        setDropoffPoint(pt);
        setDropoffAddress(detected.displayName);
      }
      setEstimate(null);
    } finally {
      setLocatingField(null);
    }
  };

  const handleUploadParcelPhoto = async (file: File) => {
    setUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const base = API_BASE.replace(/\/+$/, '');
      let res = await fetch(`${base}/api/uploads/parcel`, {
        method: 'POST',
        body: formData,
        headers: { 'x-app-id': APP_IDS.CUSTOMER },
        credentials: 'include',
      });
      if (res.status === 404) {
        res = await fetch(`${base}/api/uploads/avatar`, {
          method: 'POST',
          body: formData,
          headers: { 'x-app-id': APP_IDS.CUSTOMER },
          credentials: 'include',
        });
      }
      const json = (await res.json()) as {
        success?: boolean;
        data?: { url?: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.success || !json.data?.url) {
        throw new Error(json.error?.message || 'Unable to upload parcel photo');
      }
      setParcelImageUrl(json.data.url);
      appToast.success('Photo uploaded', 'Parcel photo attached.');
    } catch (err) {
      appToast.danger(
        'Upload failed',
        err instanceof Error ? err.message : 'Unable to upload parcel photo',
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const buildProPayload = () => {
    const w = Number.parseFloat(weightKg);
    const l = Number.parseInt(lengthCm, 10);
    const wd = Number.parseInt(widthCm, 10);
    const h = Number.parseInt(heightCm, 10);
    const dv = Number.parseFloat(declaredValue);
    const hc = Number.parseInt(helperCount, 10);
    const lf = Number.parseInt(loadingFloor, 10);
    const uf = Number.parseInt(unloadingFloor, 10);

    const dropoffStops: Array<{ address: string; latitude: number; longitude: number }> = [];
    if (dropoffPoint) {
      dropoffStops.push({
        address: dropoffAddress.trim() || 'Pinned Dropoff',
        latitude: dropoffPoint.latitude,
        longitude: dropoffPoint.longitude,
      });
    }
    for (const stop of extraStops) {
      if (stop.point) {
        dropoffStops.push({
          address: stop.address.trim() || 'Pinned Stop',
          latitude: stop.point.latitude,
          longitude: stop.point.longitude,
        });
      }
    }

    return {
      weightKg: Number.isFinite(w) && w > 0 ? w : undefined,
      lengthCm: Number.isFinite(l) && l > 0 ? l : undefined,
      widthCm: Number.isFinite(wd) && wd > 0 ? wd : undefined,
      heightCm: Number.isFinite(h) && h > 0 ? h : undefined,
      goodsCategory: goodsCategory || undefined,
      isFragile,
      declaredValue: Number.isFinite(dv) && dv > 0 ? dv : undefined,
      helperCount: Number.isFinite(hc) && hc >= 0 ? Math.min(4, hc) : 0,
      loadingFloor: Number.isFinite(lf) && lf >= 0 ? lf : 0,
      unloadingFloor: Number.isFinite(uf) && uf >= 0 ? uf : 0,
      hasLift,
      payerRole,
      scheduledAt:
        scheduleMode === 'scheduled' && selectedSlotStartsAt ? selectedSlotStartsAt : undefined,
      stops: dropoffStops.length > 0 ? dropoffStops : undefined,
    };
  };

  const handleEstimate = async () => {
    if (!pickupPoint || !dropoffPoint) {
      appToast.danger('Locations required', 'Pin both pickup and dropoff on the map first.');
      return;
    }
    setEstimating(true);
    try {
      const res = await customerApi.post<ParcelEstimateResponse>('/parcels/estimate', {
        pickupLatitude: pickupPoint.latitude,
        pickupLongitude: pickupPoint.longitude,
        dropoffLatitude: dropoffPoint.latitude,
        dropoffLongitude: dropoffPoint.longitude,
        packageSize,
        ...buildProPayload(),
      });
      setEstimate(res);
    } catch (err) {
      appToast.danger(
        'Estimate failed',
        err instanceof Error ? err.message : 'Unable to calculate fare',
      );
    } finally {
      setEstimating(false);
    }
  };

  const checkParcelPaymentStatus = useCallback(async (parcelId: string): Promise<boolean> => {
    const detail = await customerApi.get<{
      status?: string;
      paymentStatus?: string;
    }>(`/parcels/${encodeURIComponent(parcelId)}`);
    if (detail.paymentStatus === 'captured') {
      setPaymentModal((prev) => ({
        ...prev,
        status: 'success',
        message: 'Payment confirmed! Your parcel pickup is scheduled.',
      }));
      return true;
    }
    if (detail.paymentStatus === 'failed' || detail.status === 'cancelled') {
      setPaymentModal((prev) => ({
        ...prev,
        status: 'failed',
        message: 'Payment failed or was cancelled.',
      }));
    }
    return false;
  }, []);

  const handleBookParcel = async () => {
    if (!pickupPoint || !dropoffPoint) {
      appToast.danger('Locations required', 'Pin both pickup and dropoff on the map.');
      return;
    }
    if (!parcelImageUrl) {
      appToast.danger('Photo required', 'Please upload a photo of the parcel before booking.');
      return;
    }
    if (!restrictedItemsConfirmed) {
      appToast.danger(
        'Confirmation required',
        'Confirm that your parcel contains no restricted or hazardous items.',
      );
      return;
    }
    if (recipientName.trim().length < 2 || recipientPhone.trim().length < 7) {
      appToast.danger('Recipient required', 'Enter recipient name and valid phone number.');
      return;
    }
    if (scheduleMode === 'scheduled' && !selectedSlotStartsAt) {
      appToast.danger('Schedule slot required', 'Choose a pickup window or switch to ASAP.');
      return;
    }
    setSubmitting(true);
    try {
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = `parcel_${crypto.randomUUID()}`;
      }
      const created = await customerApi.post<{
        deliveryJob?: { id?: string; paymentStatus?: string };
        estimatedFee?: string;
        provider?: PaymentGatewayProvider | null;
        providerTransactionId?: string | null;
        paymentStatus?: string | null;
        checkoutPayload?: PaymentCheckoutPayload | null;
        clientSecret?: string | null;
      }>('/parcels/request', {
        pickupLatitude: pickupPoint.latitude,
        pickupLongitude: pickupPoint.longitude,
        dropoffLatitude: dropoffPoint.latitude,
        dropoffLongitude: dropoffPoint.longitude,
        pickupAddress: pickupAddress.trim() || 'Pinned Pickup',
        dropoffAddress: dropoffAddress.trim() || 'Pinned Dropoff',
        packageSize,
        packageDescription: packageDescription.trim() || undefined,
        recipientName: recipientName.trim(),
        recipientPhone: recipientPhone.trim(),
        imageUrl: parcelImageUrl,
        restrictedItemsConfirmed: true,
        paymentMethod,
        idempotencyKey: idempotencyKeyRef.current,
        ...buildProPayload(),
      });
      idempotencyKeyRef.current = null;
      setEstimate(null);
      setPackageDescription('');
      setExtraStops([]);
      appToast.success('Parcel booked', 'Searching for the nearest AllGo courier partner.');
      await loadParcels();

      const createdId = created?.deliveryJob?.id;
      if (createdId) {
        setSelectedParcelId(createdId);
      }
      const payStatus = created?.paymentStatus ?? created?.deliveryJob?.paymentStatus;
      if (paymentMethod === 'online' && createdId) {
        setPaymentModal({
          open: true,
          parcelId: createdId,
          provider: created?.provider ?? 'razorpay',
          status: payStatus === 'captured' ? 'success' : 'pending',
          amountLabel: created?.estimatedFee ? `₹${created.estimatedFee}` : undefined,
          providerTransactionId: created?.providerTransactionId ?? null,
          checkoutPayload: created?.checkoutPayload ?? null,
          clientSecret: created?.clientSecret ?? null,
          message:
            payStatus === 'captured'
              ? 'Payment confirmed! Courier partner dispatch is underway.'
              : 'Complete online payment below to confirm your courier booking.',
        });
      }
    } catch (err) {
      appToast.danger(
        'Booking failed',
        err instanceof Error ? err.message : 'Unable to book parcel',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const bookingMapStops = useMemo<SharedStopPoint[]>(() => {
    const out: SharedStopPoint[] = [];
    if (pickupPoint) {
      out.push({
        id: 'pickup',
        label: pickupAddress.trim() || 'Pickup',
        latitude: pickupPoint.latitude,
        longitude: pickupPoint.longitude,
        sequence: 1,
        kind: 'pickup',
      });
    }
    if (dropoffPoint) {
      out.push({
        id: 'dropoff-1',
        label: dropoffAddress.trim() || 'Dropoff 1',
        latitude: dropoffPoint.latitude,
        longitude: dropoffPoint.longitude,
        sequence: 2,
        kind: extraStops.some((s) => s.point !== null) ? 'stop' : 'dropoff',
      });
    }
    extraStops.forEach((stop, idx) => {
      if (stop.point) {
        out.push({
          id: stop.id,
          label: stop.address.trim() || `Stop ${idx + 2}`,
          latitude: stop.point.latitude,
          longitude: stop.point.longitude,
          sequence: idx + 3,
          kind: idx === extraStops.length - 1 ? 'dropoff' : 'stop',
        });
      }
    });
    return out;
  }, [dropoffAddress, dropoffPoint, extraStops, pickupAddress, pickupPoint]);

  const selectedParcel = parcels.find((p) => p.id === selectedParcelId) ?? null;

  const selectedParcelMapStops = useMemo<SharedStopPoint[]>(() => {
    if (!selectedParcel?.stops?.length) return [];
    return selectedParcel.stops.map((s) => ({
      id: s.id,
      label: s.addressLabel,
      latitude: s.latitude,
      longitude: s.longitude,
      sequence: s.sequence,
      kind: s.stopType === 'pickup' ? 'pickup' : 'dropoff',
    }));
  }, [selectedParcel]);

  const handleDownloadInvoice = (invoice: SharedInvoiceData) => {
    const lines = [
      `${invoice.sellerName}`,
      `Invoice: ${invoice.invoiceNumber} | Ref: ${invoice.orderNumber}`,
      `Issued: ${new Date(invoice.issuedAt).toLocaleString()}`,
      invoice.gstin ? `Seller GSTIN: ${invoice.gstin}` : '',
      invoice.buyerGstin ? `Buyer GSTIN: ${invoice.buyerGstin}` : '',
      '---',
      ...invoice.rows.map((r) => `${r.label}: ${invoice.currency} ${r.amount.toFixed(2)}`),
      '---',
      `Total: ${invoice.currency} ${invoice.totalAmount.toFixed(2)}`,
    ]
      .filter(Boolean)
      .join('\n');
    const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoice.invoiceNumber}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <Card className="rounded-3xl border border-border bg-surface p-2 shadow-surface sm:p-4">
        <Card.Header>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Card.Title className="text-xl font-bold">
                Send a Parcel (Porter Pro On-Demand Courier)
              </Card.Title>
              <p className="mt-1 text-xs text-muted">
                Multi-stop routes, loading helpers, transit insurance, scheduled pickup &amp; GST
                billing.
              </p>
            </div>
            <Chip size="sm" color="accent" variant="soft">
              Live Map Pin &amp; OTP Handoff
            </Chip>
          </div>
        </Card.Header>
        <Card.Content className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2 rounded-2xl border border-border bg-background/50 p-4">
              <p className="text-xs font-semibold tracking-wide text-success uppercase">
                1. Pickup Location
              </p>
              <LocationPicker
                value={pickupPoint}
                address={pickupAddress}
                isLocating={locatingField === 'pickup'}
                onUseCurrentLocation={() => void handleUseGps('pickup')}
                onChange={(pt, addr) => {
                  setPickupPoint(pt);
                  setPickupAddress(addr ?? '');
                  setEstimate(null);
                }}
              />
            </div>

            <div className="space-y-2 rounded-2xl border border-border bg-background/50 p-4">
              <p className="text-xs font-semibold tracking-wide text-danger uppercase">
                2. Primary Dropoff Location
              </p>
              <LocationPicker
                value={dropoffPoint}
                address={dropoffAddress}
                isLocating={locatingField === 'dropoff'}
                onUseCurrentLocation={() => void handleUseGps('dropoff')}
                onChange={(pt, addr) => {
                  setDropoffPoint(pt);
                  setDropoffAddress(addr ?? '');
                  setEstimate(null);
                }}
              />
            </div>
          </div>

          {/* Multi-stop Dropoffs */}
          <div className="space-y-3 rounded-2xl border border-border bg-background/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold tracking-wide text-muted uppercase">
                Multi-Stop Dropoffs (Up to 5 total dropoff stops)
              </p>
              {extraStops.length < MAX_EXTRA_STOPS ? (
                <AppButton
                  size="sm"
                  variant="outline"
                  onPress={() => {
                    setExtraStops((prev) => [
                      ...prev,
                      { id: `stop-${Date.now()}-${prev.length}`, point: null, address: '' },
                    ]);
                    setEstimate(null);
                  }}
                >
                  + Add Dropoff Stop
                </AppButton>
              ) : null}
            </div>
            {extraStops.length > 0 ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {extraStops.map((stop, idx) => (
                  <div
                    key={stop.id}
                    className="space-y-2 rounded-xl border border-border bg-surface p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">
                        Dropoff Stop {idx + 2}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => {
                          setExtraStops((prev) => prev.filter((item) => item.id !== stop.id));
                          setEstimate(null);
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                    <LocationPicker
                      value={stop.point}
                      address={stop.address}
                      onUseCurrentLocation={() => undefined}
                      onChange={(pt, addr) => {
                        setExtraStops((prev) =>
                          prev.map((item) =>
                            item.id === stop.id
                              ? { ...item, point: pt, address: addr ?? item.address }
                              : item,
                          ),
                        );
                        setEstimate(null);
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted">
                Need to deliver to multiple addresses on one trip? Click &ldquo;+ Add Dropoff
                Stop&rdquo;.
              </p>
            )}
          </div>

          {pickupPoint ? (
            <WebMapPreview
              point={pickupPoint}
              secondaryPoint={dropoffPoint}
              label={pickupAddress || 'Pickup'}
              secondaryLabel={dropoffAddress || 'Dropoff'}
              etaMinutes={estimate?.estimatedMinutes ?? null}
              stops={bookingMapStops.length > 0 ? bookingMapStops : undefined}
            />
          ) : null}

          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-muted uppercase">
              3. Choose Vehicle &amp; Package Tier
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {VEHICLE_TIERS.map((tier) => {
                const active = packageSize === tier.size;
                return (
                  <button
                    key={tier.size}
                    type="button"
                    onClick={() => {
                      setPackageSize(tier.size);
                      setEstimate(null);
                    }}
                    className={`rounded-2xl border p-3.5 text-left transition-all ${
                      active
                        ? 'border-accent bg-accent/10 shadow-sm'
                        : 'border-border bg-surface hover:border-foreground/30'
                    }`}
                  >
                    <p className="text-sm font-semibold text-foreground">{tier.vehicle}</p>
                    <p className="text-xs text-muted">{tier.title}</p>
                    <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-accent">
                      <span>{tier.capacity}</span>
                      <span>{tier.eta}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Weight, Dimensions, Goods Category & Insurance */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <AppInput
              name="weightKg"
              label="Weight (kg)"
              placeholder="e.g. 8.5"
              value={weightKg}
              onChange={(v) => {
                setWeightKg(v);
                setEstimate(null);
              }}
            />
            <AppInput
              name="lengthCm"
              label="Length (cm)"
              placeholder="L"
              value={lengthCm}
              onChange={(v) => {
                setLengthCm(v);
                setEstimate(null);
              }}
            />
            <AppInput
              name="widthCm"
              label="Width (cm)"
              placeholder="W"
              value={widthCm}
              onChange={(v) => {
                setWidthCm(v);
                setEstimate(null);
              }}
            />
            <AppInput
              name="heightCm"
              label="Height (cm)"
              placeholder="H"
              value={heightCm}
              onChange={(v) => {
                setHeightCm(v);
                setEstimate(null);
              }}
            />
            <AppSelect
              label="Goods Category"
              value={goodsCategory}
              onChange={setGoodsCategory}
              options={[...GOODS_CATEGORIES]}
            />
            <AppInput
              name="declaredValue"
              label="Declared Value (₹)"
              placeholder="For transit insurance"
              value={declaredValue}
              onChange={(v) => {
                setDeclaredValue(v);
                setEstimate(null);
              }}
            />
          </div>

          {/* Helpers & Floors */}
          <div className="grid gap-3 rounded-2xl border border-border bg-background/50 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <AppSelect
              label="Loading Helpers (₹150/each)"
              value={helperCount}
              onChange={(v) => {
                setHelperCount(v);
                setEstimate(null);
              }}
              options={[
                { value: '0', label: 'No helpers' },
                { value: '1', label: '1 Helper' },
                { value: '2', label: '2 Helpers' },
                { value: '3', label: '3 Helpers' },
                { value: '4', label: '4 Helpers' },
              ]}
            />
            <AppInput
              name="loadingFloor"
              label="Pickup Floor (0 = Ground)"
              placeholder="0"
              value={loadingFloor}
              onChange={(v) => {
                setLoadingFloor(v);
                setEstimate(null);
              }}
            />
            <AppInput
              name="unloadingFloor"
              label="Dropoff Floor (0 = Ground)"
              placeholder="0"
              value={unloadingFloor}
              onChange={(v) => {
                setUnloadingFloor(v);
                setEstimate(null);
              }}
            />
            <div className="flex flex-col justify-center gap-2 pt-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={hasLift}
                  onChange={(e) => {
                    setHasLift(e.target.checked);
                    setEstimate(null);
                  }}
                />
                Lift / Elevator available
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={isFragile}
                  onChange={(e) => setIsFragile(e.target.checked)}
                />
                Fragile handling required
              </label>
            </div>
          </div>

          {/* Schedule Picker */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={scheduleMode === 'asap' ? 'primary' : 'outline'}
                onPress={() => setScheduleMode('asap')}
              >
                Pickup ASAP
              </Button>
              <Button
                size="sm"
                variant={scheduleMode === 'scheduled' ? 'primary' : 'outline'}
                onPress={() => setScheduleMode('scheduled')}
              >
                Schedule Pickup Slot
              </Button>
            </div>
            {scheduleMode === 'scheduled' ? (
              <ScheduleSlotPicker
                title="Choose Pickup Window"
                slots={scheduleSlots}
                value={selectedSlotId}
                onChange={(slotId, slot) => {
                  setSelectedSlotId(slotId);
                  setSelectedSlotStartsAt(slot.startsAt);
                }}
              />
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <AppInput
              name="recipientName"
              label="Recipient Name"
              placeholder="Who is receiving?"
              isRequired
              value={recipientName}
              onChange={setRecipientName}
            />
            <AppInput
              name="recipientPhone"
              label="Recipient Phone"
              placeholder="10-digit mobile number"
              isRequired
              value={recipientPhone}
              onChange={setRecipientPhone}
            />
            <AppInput
              name="packageDescription"
              label="What's inside? (Optional)"
              placeholder="e.g. Laptop charger, tiffin, keys"
              value={packageDescription}
              onChange={setPackageDescription}
            />
            <AppSelect
              label="Who Pays?"
              value={payerRole}
              onChange={(val) => setPayerRole(val as 'sender' | 'receiver')}
              options={[
                { value: 'sender', label: 'Sender Pays' },
                { value: 'receiver', label: 'Receiver Pays' },
              ]}
            />
            <AppSelect
              label="Payment Method"
              value={paymentMethod}
              onChange={(val) => setPaymentMethod(val as 'online' | 'cod' | 'wallet')}
              options={[
                { value: 'online', label: 'Online / UPI' },
                { value: 'wallet', label: 'AllGo Wallet' },
                { value: 'cod', label: 'Cash on Delivery' },
              ]}
            />
          </div>

          <FileUpload
            label="Parcel Photo *"
            accept="image/png,image/jpeg,image/webp"
            maxSizeMb={5}
            value={parcelImageUrl}
            isUploading={uploadingImage}
            onUpload={(file) => handleUploadParcelPhoto(file as File)}
          />

          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-background/50 px-3.5 py-2.5 text-xs font-medium text-foreground">
            <input
              type="checkbox"
              checked={restrictedItemsConfirmed}
              onChange={(e) => setRestrictedItemsConfirmed(e.target.checked)}
            />
            I confirm this shipment does not contain prohibited, flammable, explosive, or illegal
            items.
          </label>

          {estimate ? (
            <div className="space-y-2">
              <p className="text-xs text-muted">
                Route Distance: {estimate.distanceKm.toFixed(1)} km · ETA ~
                {estimate.estimatedMinutes} min
              </p>
              <PriceSummary
                summary={{
                  subtotal: 0,
                  deliveryFee: estimate.baseDistanceFare,
                  taxAmount: estimate.gstAmount,
                  discountAmount: 0,
                  totalAmount: estimate.totalAmount,
                }}
                rows={estimate.rows.filter((r) => r.key !== 'base_distance' && r.key !== 'gst')}
                currency={estimate.currency ?? 'INR'}
              />
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-border bg-surface-secondary p-4">
            <AppButton
              variant="outline"
              isLoading={estimating}
              loadingText="Calculating..."
              isDisabled={!pickupPoint || !dropoffPoint}
              onPress={() => void handleEstimate()}
            >
              Get Fare Estimate
            </AppButton>
            <AppButton
              variant="primary"
              isLoading={submitting}
              loadingText="Booking courier..."
              isDisabled={
                !pickupPoint ||
                !dropoffPoint ||
                !recipientName.trim() ||
                !recipientPhone.trim() ||
                !parcelImageUrl ||
                !restrictedItemsConfirmed
              }
              onPress={() => void handleBookParcel()}
            >
              Book Parcel Pickup
            </AppButton>
          </div>
        </Card.Content>
      </Card>

      {parcels.length > 0 ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-border bg-surface p-5 shadow-surface lg:col-span-6">
            <h3 className="text-base font-semibold text-foreground">
              Your Recent Parcel Deliveries
            </h3>
            <div className="mt-3 divide-y divide-separator">
              {parcels.map((p) => {
                const isSelected = selectedParcel?.id === p.id;
                return (
                  <div
                    key={p.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl px-2 py-3 ${
                      isSelected ? 'bg-accent/5' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedParcelId(p.id)}
                      className="min-w-0 flex-1 space-y-0.5 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          #{p.orderNumber || p.id.slice(0, 8)}
                        </span>
                        <Chip size="sm" variant="soft" color="accent">
                          {(p.rtoStatus || p.status).replace(/_/g, ' ').toUpperCase()}
                        </Chip>
                        {p.packageSize ? (
                          <Chip size="sm" variant="soft" color="default">
                            {p.packageSize.toUpperCase()}
                          </Chip>
                        ) : null}
                      </div>
                      <p className="truncate text-xs text-muted">
                        {p.pickupAddress} → {p.dropoffAddress}
                      </p>
                      <p className="text-[11px] text-muted">
                        Recipient: {p.recipientName} ({p.recipientPhone})
                        {p.feeAmount ? ` · ${formatCurrency(Number(p.feeAmount))}` : ''}
                      </p>
                    </button>
                    <div className="flex items-center gap-2">
                      {['pending_assignment', 'offered', 'accepted'].includes(p.status) ? (
                        <Button
                          size="sm"
                          variant="danger-soft"
                          onPress={async () => {
                            try {
                              await customerApi.post(`/parcels/${p.id}/cancel`, {});
                              appToast.info('Parcel cancelled');
                              await loadParcels();
                            } catch (err) {
                              appToast.danger(
                                'Cancel failed',
                                err instanceof Error ? err.message : 'Unable to cancel parcel',
                              );
                            }
                          }}
                        >
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {selectedParcel ? (
            <div className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-surface lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-foreground">
                  Parcel #{selectedParcel.id.slice(0, 8).toUpperCase()} Details
                </h3>
                {['picked_up', 'arrived_at_customer', 'failed'].includes(selectedParcel.status) &&
                !selectedParcel.rtoStatus ? (
                  <AppButton
                    size="sm"
                    variant="outline"
                    isLoading={triggeringRtoId === selectedParcel.id}
                    onPress={async () => {
                      setTriggeringRtoId(selectedParcel.id);
                      try {
                        await customerApi.post(`/parcels/${selectedParcel.id}/rto`, {
                          reason: 'Customer requested return to origin',
                        });
                        appToast.info('RTO initiated', 'Parcel is returning to origin.');
                        await loadParcels();
                        await loadParcelInvoice(selectedParcel.id, gstinInput);
                      } catch (err) {
                        appToast.danger(
                          'RTO failed',
                          err instanceof Error ? err.message : 'Unable to trigger RTO',
                        );
                      } finally {
                        setTriggeringRtoId(null);
                      }
                    }}
                  >
                    Trigger RTO
                  </AppButton>
                ) : null}
              </div>

              <OrderStatusTimeline
                status={
                  (selectedParcel.status === 'cancelled' ? 'cancelled' : 'confirmed') as OrderStatus
                }
                stepDefs={PARCEL_TIMELINE_STEPS}
                currentKey={resolveParcelTimelineKey(
                  selectedParcel.status,
                  selectedParcel.rtoStatus,
                )}
              />

              {selectedParcelMapStops.length > 0 ? (
                <WebMapPreview
                  point={{
                    latitude: selectedParcelMapStops[0]!.latitude,
                    longitude: selectedParcelMapStops[0]!.longitude,
                  }}
                  secondaryPoint={
                    selectedParcelMapStops.length > 1
                      ? {
                          latitude:
                            selectedParcelMapStops[selectedParcelMapStops.length - 1]!.latitude,
                          longitude:
                            selectedParcelMapStops[selectedParcelMapStops.length - 1]!.longitude,
                        }
                      : null
                  }
                  label="Pickup"
                  secondaryLabel="Dropoff"
                  statusLabel={selectedParcel.rtoStatus || selectedParcel.status}
                  stops={selectedParcelMapStops}
                  compact
                />
              ) : null}

              {selectedParcel.publicTrackingToken &&
              !['delivered', 'cancelled', 'failed'].includes(selectedParcel.status) &&
              selectedParcel.rtoStatus !== 'rto_completed' ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/50 p-3 text-xs">
                  <span className="truncate font-mono text-muted">
                    /api/parcels/track/{selectedParcel.publicTrackingToken}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      void navigator.clipboard?.writeText(
                        `${window.location.origin}/api/parcels/track/${selectedParcel.publicTrackingToken}`,
                      );
                      appToast.success('Tracking link copied');
                    }}
                  >
                    Copy Link
                  </Button>
                </div>
              ) : null}

              {/* GST Invoice */}
              <div className="space-y-2">
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <AppInput
                      name="buyerGstin"
                      label="Buyer GSTIN (Optional)"
                      placeholder="29ABCDE1234F1Z5"
                      value={gstinInput}
                      onChange={setGstinInput}
                    />
                  </div>
                  <AppButton
                    size="sm"
                    variant="outline"
                    isLoading={loadingInvoice}
                    onPress={() => void loadParcelInvoice(selectedParcel.id, gstinInput)}
                  >
                    Update Invoice
                  </AppButton>
                </div>
                {invoiceData ? (
                  <InvoiceReceiptCard
                    data={invoiceData}
                    onDownload={() => handleDownloadInvoice(invoiceData)}
                    onShare={() => {
                      void navigator.clipboard?.writeText(
                        `Invoice ${invoiceData.invoiceNumber}: ${invoiceData.currency} ${invoiceData.totalAmount.toFixed(2)}`,
                      );
                      appToast.success('Invoice summary copied');
                    }}
                  />
                ) : null}
              </div>

              {(selectedParcel.status === 'delivered' ||
                selectedParcel.rtoStatus === 'rto_completed') &&
              (selectedParcel.customerRating === null ||
                selectedParcel.customerRating === undefined) ? (
                <StarRatingForm
                  title="Rate this Parcel Delivery"
                  tags={PARCEL_REVIEW_TAGS}
                  isSubmitting={submittingRating}
                  onSubmit={async (rating, comment, extras) => {
                    setSubmittingRating(true);
                    try {
                      await customerApi.post(`/parcels/${selectedParcel.id}/rate`, {
                        rating,
                        tags: extras?.tags,
                        review: comment || undefined,
                      });
                      appToast.success('Rating saved', 'Thank you for your feedback!');
                      await loadParcels();
                    } catch (err) {
                      appToast.danger(
                        'Rating failed',
                        err instanceof Error ? err.message : 'Unable to submit rating',
                      );
                    } finally {
                      setSubmittingRating(false);
                    }
                  }}
                />
              ) : selectedParcel.customerRating !== null &&
                selectedParcel.customerRating !== undefined ? (
                <div className="rounded-xl border border-border bg-background/50 p-3 text-xs">
                  <p className="font-semibold text-foreground">
                    Rated {selectedParcel.customerRating} / 5 ★
                  </p>
                  {selectedParcel.customerReview ? (
                    <p className="mt-1 text-muted">{selectedParcel.customerReview}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <PaymentGatewayModal
        open={paymentModal.open}
        title="Parcel Online Payment"
        provider={paymentModal.provider}
        status={paymentModal.status}
        amountLabel={paymentModal.amountLabel}
        providerTransactionId={paymentModal.providerTransactionId}
        checkoutPayload={paymentModal.checkoutPayload}
        clientSecret={paymentModal.clientSecret}
        message={paymentModal.message}
        onCheckStatus={
          paymentModal.parcelId ? () => checkParcelPaymentStatus(paymentModal.parcelId!) : undefined
        }
        onClose={() => setPaymentModal((prev) => ({ ...prev, open: false }))}
        primaryActionLabel="Done"
        onPrimaryAction={() => {
          setPaymentModal((prev) => ({ ...prev, open: false }));
          void loadParcels();
        }}
      />
    </div>
  );
}
