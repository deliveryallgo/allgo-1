import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import { Alert,
  Image,
  Linking,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Card, PressableFeedback } from 'heroui-native';
import type {
  SharedFareRow,
  SharedInvoiceData,
  SharedIssueClaimValues,
  SharedLineItem,
  SharedScheduleSlot,
} from '@org/app-core';
import type { OrderStatus } from '@org/constants';
import {
  AppBadge,
  AppEmptyState,
  BottomSheet,
  BrandHeader,
  InvoiceReceiptCard,
  IssueClaimSheet,
  LAUNDRY_TIMELINE_STEPS,
  OrderItemsList,
  OrderStatusTimeline,
  PriceSummary,
  RatingStars,
  ReviewForm,
  ScheduleSlotPicker,
  SegmentedControl,
  SkeletonCard,
  useLivePolling,
  useToast,
  type BadgeTone,
  type OrderItemRow,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../../lib/auth';

interface LaundryBookingItem {
  id: string;
  serviceId: string;
  serviceName: string;
  quantity: number;
  unitPrice: string | number;
  lineTotal: string | number;
}

interface LaundryClaimRow {
  id: string;
  reasons: string[];
  note?: string | null;
  status: string;
  createdAt: string;
}

interface LaundryBookingDetail {
  id: string;
  customerId: string;
  storeId: string;
  pickupPartnerId?: string | null;
  deliveryPartnerId?: string | null;
  status: string;
  processingStage?: 'washing' | 'ironing' | 'ready' | string | null;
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
  stainNotes?: string | null;
  carePreference?: string | null;
  isExpress?: boolean;
  expressFee?: string | number | null;
  couponCode?: string | null;
  discountAmount?: string | number | null;
  subtotalAmount: string | number;
  deliveryFee: string | number;
  totalAmount: string | number;
  actualWeightKg?: string | number | null;
  adjustedTotalAmount?: string | number | null;
  intakeApprovalStatus?: 'not_required' | 'pending_customer' | 'approved' | 'rejected' | string;
  deltaAmount?: string | number | null;
  deltaPaymentStatus?: string | null;
  garmentTagCode?: string | null;
  inspectionPhotoUrls?: string[];
  pickupOtpRequired?: boolean;
  deliveryOtpRequired?: boolean;
  pickupProofUrl?: string | null;
  deliveryProofUrl?: string | null;
  paymentMethod: string;
  paymentStatus: string;
  rating?: number | null;
  reviewComment?: string | null;
  createdAt: string;
  updatedAt: string;
  items?: LaundryBookingItem[];
  claims?: LaundryClaimRow[];
}

const CANCELLABLE_STATUSES = new Set(['booking_placed', 'accepted']);
const TERMINAL_STATUSES = new Set(['delivered', 'cancelled', 'rejected']);
const PRE_PICKUP_STATUSES = new Set(['booking_placed', 'accepted', 'pickup_assigned']);

const STATUS_SEQUENCE = [
  'booking_placed',
  'accepted',
  'pickup_assigned',
  'picked_up',
  'processing',
  'ready',
  'out_for_delivery',
  'delivered',
] as const;

const STATUS_LABELS: Record<string, string> = {
  booking_placed: 'Booking Placed',
  accepted: 'Shop Accepted',
  rejected: 'Rejected',
  pickup_assigned: 'Pickup Driver Assigned',
  picked_up: 'Picked Up',
  processing: 'Hub Processing',
  ready: 'Ready for Delivery',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

const LAUNDRY_CLAIM_REASONS = [
  'Missing garment',
  'Stain not removed',
  'Color bleed or damage',
  'Wrong item returned',
  'Delayed delivery',
];

const SLOT_WINDOWS = [
  { id: 'morning', label: '09:00 AM - 12:00 PM', startHour: 9, endHour: 12 },
  { id: 'afternoon', label: '12:00 PM - 04:00 PM', startHour: 12, endHour: 16 },
  { id: 'evening', label: '04:00 PM - 08:00 PM', startHour: 16, endHour: 20 },
] as const;

function buildUpcomingLaundrySlots(days = 5): SharedScheduleSlot[] {
  const slots: SharedScheduleSlot[] = [];
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  for (let d = 0; d < days; d += 1) {
    const day = new Date(base.getTime() + d * 86_400_000);
    const yyyy = day.getFullYear();
    const mm = String(day.getMonth() + 1).padStart(2, '0');
    const dd = String(day.getDate()).padStart(2, '0');
    const dateStr = `${yyyy}-${mm}-${dd}`;
    for (const win of SLOT_WINDOWS) {
      const startsAt = new Date(day);
      startsAt.setHours(win.startHour, 0, 0, 0);
      const endsAt = new Date(day);
      endsAt.setHours(win.endHour, 0, 0, 0);
      slots.push({
        id: `${dateStr}|${win.label}`,
        label: win.label,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        isAvailable: endsAt.getTime() > Date.now(),
      });
    }
  }
  return slots;
}

function resolveLaundryTimelineKey(booking: LaundryBookingDetail): string {
  if (booking.status === 'delivered') return 'delivered';
  if (booking.status === 'out_for_delivery') return 'in_transit';
  if (booking.status === 'ready' || booking.processingStage === 'ready') return 'ready_for_pickup';
  if (booking.processingStage === 'ironing') return 'ironing';
  if (booking.processingStage === 'washing') return 'washing';
  if (booking.status === 'processing' || booking.garmentTagCode || booking.actualWeightKg) {
    return 'intake';
  }
  if (booking.status === 'picked_up') return 'picked_up';
  return 'confirmed';
}

function resolveStatusTone(status: string): BadgeTone {
  if (status === 'delivered') return 'success';
  if (status === 'cancelled' || status === 'rejected') return 'danger';
  if (status === 'booking_placed') return 'warning';
  return 'info';
}

function formatWindow(
  dateStr?: string | null,
  slotStr?: string | null,
  startIso?: string | null,
  endIso?: string | null,
): string {
  if (startIso && endIso) {
    try {
      const start = new Date(startIso);
      const end = new Date(endIso);
      if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
        const datePart = start.toLocaleDateString([], { month: 'short', day: 'numeric' });
        const startTime = start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const endTime = end.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        return `${datePart} · ${startTime} – ${endTime}`;
      }
    } catch {
      // Fall back to string fields
    }
  }
  return [dateStr, slotStr].filter(Boolean).join(' · ') || 'Scheduled';
}

function formatMoney(value: string | number | null | undefined): string {
  const num = Number(value);
  return Number.isFinite(num) ? `₹${num.toFixed(2)}` : '—';
}

export default function LaundryBookingTrackingScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const { showToast } = useToast();
  const [booking, setBooking] = useState<LaundryBookingDetail | null>(null);
  const [invoice, setInvoice] = useState<SharedInvoiceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [intakeResponding, setIntakeResponding] = useState(false);
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reschedule modal state
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<'pickup' | 'delivery'>('delivery');
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [selectedSlotObj, setSelectedSlotObj] = useState<SharedScheduleSlot | null>(null);
  const [rescheduling, setRescheduling] = useState(false);

  // Claim sheet state
  const [claimOpen, setClaimOpen] = useState(false);
  const [submittingClaim, setSubmittingClaim] = useState(false);

  // Refund & Handover OTP state
  const [refunding, setRefunding] = useState(false);
  const [handoverOtp, setHandoverOtp] = useState<{ leg: string; otp: string } | null>(null);
  const [generatingOtp, setGeneratingOtp] = useState(false);

  const upcomingSlots = useMemo(() => buildUpcomingLaundrySlots(5), []);

  const loadBooking = useCallback(async () => {
    if (!bookingId) return;
    setError(null);
    try {
      const [detail, invoiceData] = await Promise.all([
        mobileCustomerApi.request<LaundryBookingDetail>(
          `/laundry/bookings/${encodeURIComponent(bookingId)}`,
        ),
        mobileCustomerApi
          .request<SharedInvoiceData>(`/laundry/bookings/${encodeURIComponent(bookingId)}/invoice`)
          .catch(() => null),
      ]);
      setBooking(detail);
      if (invoiceData) {
        setInvoice(invoiceData);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load laundry booking');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [bookingId]);

  useEffect(() => {
    void loadBooking();
  }, [loadBooking]);

  useLivePolling(loadBooking, 6000, Boolean(booking && !TERMINAL_STATUSES.has(booking.status)));

  const handleCancelBooking = () => {
    if (!booking) return;
    Alert.alert(
      'Cancel Laundry Booking?',
      'Are you sure you want to cancel this laundry pickup booking?',
      [
        { text: 'Keep Booking', style: 'cancel' },
        {
          text: 'Cancel Booking',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setCancelling(true);
              try {
                await mobileCustomerApi.request(
                  `/laundry/bookings/${encodeURIComponent(booking.id)}/cancel`,
                  { method: 'POST' },
                );
                showToast({ title: 'Laundry booking cancelled', tone: 'info' });
                await loadBooking();
              } catch (err) {
                showToast({
                  title: 'Cancel failed',
                  description:
                    err instanceof Error ? err.message : 'Unable to cancel laundry booking',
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

  const handleIntakeRespond = async (decision: 'approve' | 'reject') => {
    if (!booking) return;
    setIntakeResponding(true);
    try {
      await mobileCustomerApi.request(
        `/laundry/bookings/${encodeURIComponent(booking.id)}/intake-respond`,
        {
          method: 'POST',
          body: JSON.stringify({ decision }),
        },
      );
      showToast({
        title: decision === 'approve' ? 'Adjustment approved' : 'Adjustment rejected',
        description:
          decision === 'approve'
            ? 'Your updated laundry bill has been confirmed.'
            : 'The hub has been notified of your rejection.',
        tone: decision === 'approve' ? 'success' : 'info',
      });
      await loadBooking();
    } catch (err) {
      showToast({
        title: 'Response failed',
        description: err instanceof Error ? err.message : 'Unable to respond to adjustment',
        tone: 'danger',
      });
    } finally {
      setIntakeResponding(false);
    }
  };

  const handleConfirmReschedule = async () => {
    if (!booking || !selectedSlotId || !selectedSlotObj) return;
    const [datePart, slotLabel] = selectedSlotId.split('|');
    if (!datePart || !slotLabel) return;
    setRescheduling(true);
    try {
      const payload =
        rescheduleTarget === 'pickup'
          ? {
              pickupDate: datePart,
              pickupSlot: slotLabel,
              pickupWindowStart: selectedSlotObj.startsAt,
              pickupWindowEnd: selectedSlotObj.endsAt,
            }
          : {
              deliveryDate: datePart,
              deliverySlot: slotLabel,
              deliveryWindowStart: selectedSlotObj.startsAt,
              deliveryWindowEnd: selectedSlotObj.endsAt,
            };
      await mobileCustomerApi.request(
        `/laundry/bookings/${encodeURIComponent(booking.id)}/reschedule`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setRescheduleOpen(false);
      showToast({
        title: `${rescheduleTarget === 'pickup' ? 'Pickup' : 'Delivery'} rescheduled`,
        description: `${datePart} · ${slotLabel}`,
        tone: 'success',
      });
      await loadBooking();
    } catch (err) {
      showToast({
        title: 'Reschedule failed',
        description: err instanceof Error ? err.message : 'Unable to reschedule slot',
        tone: 'danger',
      });
    } finally {
      setRescheduling(false);
    }
  };

  const handleGenerateOtp = async (leg: 'pickup' | 'delivery') => {
    if (!booking) return;
    setGeneratingOtp(true);
    try {
      const res = await mobileCustomerApi.request<{ leg: string; otp: string }>(
        `/laundry/bookings/${encodeURIComponent(booking.id)}/otp/${leg}`,
        { method: 'POST' },
      );
      setHandoverOtp(res);
      showToast({
        title: `${leg === 'pickup' ? 'Pickup' : 'Delivery'} OTP ready`,
        description: `Share ${res.otp} with your rider during handover.`,
        tone: 'info',
      });
    } catch (err) {
      showToast({
        title: 'OTP error',
        description: err instanceof Error ? err.message : 'Unable to generate OTP',
        tone: 'danger',
      });
    } finally {
      setGeneratingOtp(false);
    }
  };

  const handleRequestRefund = async () => {
    if (!booking) return;
    setRefunding(true);
    try {
      await mobileCustomerApi.request(
        `/laundry/bookings/${encodeURIComponent(booking.id)}/refund`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: 'Customer requested booking refund' }),
        },
      );
      showToast({
        title: 'Refund processed',
        description: 'Eligible refund has been credited to your AllGo wallet.',
        tone: 'success',
      });
      await loadBooking();
    } catch (err) {
      showToast({
        title: 'Refund unavailable',
        description: err instanceof Error ? err.message : 'Unable to process refund',
        tone: 'danger',
      });
    } finally {
      setRefunding(false);
    }
  };

  const handleSubmitClaim = async (values: SharedIssueClaimValues) => {
    if (!booking) return;
    setSubmittingClaim(true);
    try {
      await mobileCustomerApi.request(`/laundry/bookings/${encodeURIComponent(booking.id)}/claim`, {
        method: 'POST',
        body: JSON.stringify(values),
      });
      setClaimOpen(false);
      showToast({
        title: 'Issue claim submitted',
        description: 'Our support & laundry hub team will review your claim shortly.',
        tone: 'success',
      });
      await loadBooking();
    } catch (err) {
      showToast({
        title: 'Claim failed',
        description: err instanceof Error ? err.message : 'Unable to submit claim',
        tone: 'danger',
      });
    } finally {
      setSubmittingClaim(false);
    }
  };

  const handleRateBooking = async (rating: number, comment: string) => {
    if (!booking) return;
    const trimmedComment = comment.trim();
    setRatingSubmitting(true);
    setRatingError(null);
    try {
      const updated = await mobileCustomerApi.request<LaundryBookingDetail>(
        `/laundry/bookings/${encodeURIComponent(booking.id)}/rate`,
        {
          method: 'POST',
          body: JSON.stringify({
            rating,
            reviewComment: trimmedComment || undefined,
          }),
        },
      );
      setBooking((prev) =>
        prev
          ? {
              ...prev,
              rating: updated?.rating ?? rating,
              reviewComment: updated?.reviewComment ?? (trimmedComment || null),
            }
          : prev,
      );
      showToast({
        title: 'Thanks for your feedback',
        description: `You rated this laundry order ${rating} out of 5 stars.`,
        tone: 'success',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to submit laundry rating';
      setRatingError(message);
      showToast({
        title: 'Rating failed',
        description: message,
        tone: 'danger',
      });
    } finally {
      setRatingSubmitting(false);
    }
  };

  const statusIdx = booking
    ? STATUS_SEQUENCE.indexOf(booking.status as (typeof STATUS_SEQUENCE)[number])
    : -1;
  const isCancelledOrRejected = booking?.status === 'cancelled' || booking?.status === 'rejected';
  const canReschedule = Boolean(
    booking && !TERMINAL_STATUSES.has(booking.status) && booking.status !== 'out_for_delivery',
  );
  const canPickupReschedule = Boolean(booking && PRE_PICKUP_STATUSES.has(booking.status));

  const inspectionPhotos = Array.isArray(booking?.inspectionPhotoUrls)
    ? booking.inspectionPhotoUrls.filter((url) => typeof url === 'string' && url.trim().length > 0)
    : [];

  const orderItemRows: OrderItemRow[] = (booking?.items ?? []).map((item) => ({
    id: item.id,
    name: item.serviceName,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
  }));

  const sharedClaimItems: SharedLineItem[] = (booking?.items ?? []).map((item) => ({
    id: item.id,
    name: item.serviceName,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
  }));

  const expressFeeNum = Number(booking?.expressFee ?? 0) || 0;
  const discountNum = Number(booking?.discountAmount ?? 0) || 0;
  const deltaNum = Number(booking?.deltaAmount ?? 0) || 0;

  const extraFareRows: SharedFareRow[] = [];
  if (expressFeeNum > 0) {
    extraFareRows.push({
      key: 'express',
      label: 'Express Turnaround',
      amount: expressFeeNum,
      tone: 'fee',
    });
  }
  if (deltaNum !== 0) {
    extraFareRows.push({
      key: 'delta',
      label: 'Hub Intake Adjustment',
      amount: deltaNum,
      tone: deltaNum < 0 ? 'discount' : 'fee',
      hint: booking?.intakeApprovalStatus?.replace(/_/g, ' '),
    });
  }

  const effectiveTotal =
    booking?.adjustedTotalAmount !== null &&
    booking?.adjustedTotalAmount !== undefined &&
    booking?.intakeApprovalStatus !== 'rejected'
      ? Number(booking.adjustedTotalAmount)
      : Number(booking?.totalAmount ?? 0);

  const activeOtpLeg: 'pickup' | 'delivery' | null = booking
    ? booking.status === 'pickup_assigned' || booking.status === 'accepted'
      ? 'pickup'
      : booking.status === 'out_for_delivery' || booking.status === 'ready'
        ? 'delivery'
        : null
    : null;

  return (
    <>
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 p-4 pb-10"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadBooking();
            }}
          />
        }
      >
        <BrandHeader subtitle="LAUNDRY BOOKING TRACKING" />

        {loading ? (
          <View className="gap-3">
            <SkeletonCard />
            <SkeletonCard />
          </View>
        ) : error ? (
          <AppEmptyState
            title="Unable to load laundry booking"
            description={error}
            action={
              <Button
                onPress={() => {
                  setLoading(true);
                  void loadBooking();
                }}
              >
                <Button.Label>Retry</Button.Label>
              </Button>
            }
          />
        ) : booking ? (
          <>
            <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-1">
                  <Text className="text-xs font-medium text-muted">
                    Booking #{booking.id.slice(0, 8)}
                  </Text>
                  <Text className="text-base font-bold text-foreground">
                    {STATUS_LABELS[booking.status] ?? booking.status.replace(/_/g, ' ')}
                  </Text>
                </View>
                <View className="flex-row items-center gap-1.5">
                  {booking.isExpress ? <AppBadge label="Express" tone="warning" /> : null}
                  <AppBadge
                    label={STATUS_LABELS[booking.status] ?? booking.status}
                    tone={resolveStatusTone(booking.status)}
                  />
                </View>
              </View>
              <Text className="text-xs text-muted">Pickup Address: {booking.pickupAddress}</Text>
              <Text className="text-xs text-muted">
                Pickup:{' '}
                {formatWindow(
                  booking.pickupDate,
                  booking.pickupSlot,
                  booking.pickupWindowStart,
                  booking.pickupWindowEnd,
                )}
              </Text>
              <Text className="text-xs text-muted">
                Return:{' '}
                {formatWindow(
                  booking.deliveryDate,
                  booking.deliverySlot,
                  booking.deliveryWindowStart,
                  booking.deliveryWindowEnd,
                )}
              </Text>
              <View className="flex-row flex-wrap gap-2 pt-1">
                {booking.carePreference ? (
                  <AppBadge label={`Care: ${booking.carePreference}`} tone="info" />
                ) : null}
                {booking.couponCode ? (
                  <AppBadge label={`Coupon: ${booking.couponCode}`} tone="success" />
                ) : null}
              </View>
              {booking.instructions ? (
                <Text className="text-xs text-muted">Notes: {booking.instructions}</Text>
              ) : null}
              {booking.stainNotes ? (
                <Text className="text-xs text-foreground">Stain Notes: {booking.stainNotes}</Text>
              ) : null}
            </Card>

            {/* Shared Live Order Status Timeline */}
            {isCancelledOrRejected ? (
              <Card className="gap-1.5 rounded-3xl border border-danger/40 bg-danger/10 p-4">
                <Text className="text-sm font-bold text-danger">
                  {booking.status === 'rejected' ? 'Booking Declined by Hub' : 'Booking Cancelled'}
                </Text>
                <Text className="text-xs text-muted">
                  {booking.status === 'rejected'
                    ? 'This booking was declined by the laundry hub.'
                    : 'This laundry booking was cancelled.'}
                </Text>
              </Card>
            ) : (
              <OrderStatusTimeline
                status={(statusIdx >= 0 ? 'confirmed' : booking.status) as OrderStatus}
                stepDefs={LAUNDRY_TIMELINE_STEPS}
                currentKey={resolveLaundryTimelineKey(booking)}
              />
            )}

            {/* Intake Delta Approval Card */}
            {booking.intakeApprovalStatus === 'pending_customer' ? (
              <Card className="gap-3 rounded-3xl border-2 border-warning/50 bg-warning/10 p-4">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-bold text-foreground">
                    Hub Price Adjustment Approval
                  </Text>
                  <AppBadge label="Action Required" tone="warning" />
                </View>
                <Text className="text-xs text-muted">
                  After weighing ({booking.actualWeightKg ?? '—'} kg) and inspection, the hub
                  updated your total from {formatMoney(booking.totalAmount)} to{' '}
                  {formatMoney(booking.adjustedTotalAmount)} (
                  {deltaNum > 0
                    ? `+₹${deltaNum.toFixed(2)} payable`
                    : `-₹${Math.abs(deltaNum).toFixed(2)} wallet refund`}
                  ).
                </Text>
                <View className="flex-row gap-2">
                  <Button
                    size="sm"
                    className="flex-1"
                    isDisabled={intakeResponding}
                    onPress={() => void handleIntakeRespond('approve')}
                  >
                    <Button.Label>
                      {intakeResponding
                        ? 'Processing...'
                        : deltaNum > 0
                          ? `Approve (+₹${deltaNum.toFixed(2)})`
                          : 'Approve Refund'}
                    </Button.Label>
                  </Button>
                  <Button
                    size="sm"
                    variant="danger-soft"
                    className="flex-1"
                    isDisabled={intakeResponding}
                    onPress={() => void handleIntakeRespond('reject')}
                  >
                    <Button.Label>Reject</Button.Label>
                  </Button>
                </View>
              </Card>
            ) : null}

            {/* Handover OTP Card for Active Driver Leg */}
            {activeOtpLeg ? (
              <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-1">
                    <Text className="text-sm font-bold text-foreground">
                      {activeOtpLeg === 'pickup' ? 'Pickup Handover OTP' : 'Delivery Handover OTP'}
                    </Text>
                    <Text className="text-xs text-muted">
                      Share your 4-digit OTP with the driver to verify garment handover.
                    </Text>
                  </View>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={generatingOtp}
                    onPress={() => void handleGenerateOtp(activeOtpLeg)}
                  >
                    <Button.Label>{generatingOtp ? 'Issuing...' : 'Get OTP'}</Button.Label>
                  </Button>
                </View>
                {handoverOtp && handoverOtp.leg === activeOtpLeg ? (
                  <View className="items-center rounded-2xl border border-accent/30 bg-accent/10 py-2">
                    <Text className="text-lg font-extrabold tracking-widest text-accent">
                      {handoverOtp.otp}
                    </Text>
                  </View>
                ) : null}
              </Card>
            ) : null}

            {/* Hub Telemetry */}
            <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
              <Text className="text-sm font-bold text-foreground">Hub Inspection Telemetry</Text>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Garment Tag Code</Text>
                <Text className="text-xs font-semibold text-foreground">
                  {booking.garmentTagCode || 'Pending hub tagging'}
                </Text>
              </View>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Actual Weight</Text>
                <Text className="text-xs font-semibold text-foreground">
                  {booking.actualWeightKg !== null && booking.actualWeightKg !== undefined
                    ? `${Number(booking.actualWeightKg).toFixed(2)} kg`
                    : 'Pending weigh-in'}
                </Text>
              </View>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Payment</Text>
                <Text className="text-xs font-semibold text-foreground uppercase">
                  {booking.paymentMethod} · {booking.paymentStatus}
                </Text>
              </View>
            </Card>

            {inspectionPhotos.length > 0 ? (
              <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
                <Text className="text-sm font-bold text-foreground">
                  Hub Inspection Photos ({inspectionPhotos.length})
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View className="flex-row gap-3">
                    {inspectionPhotos.map((uri, index) => (
                      <PressableFeedback
                        key={`${uri}-${index}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Open inspection photo ${index + 1}`}
                        onPress={() => void Linking.openURL(uri).catch(() => undefined)}
                        className="overflow-hidden rounded-2xl border border-border bg-background"
                      >
                        <Image source={{ uri }} className="h-28 w-28" resizeMode="cover" />
                      </PressableFeedback>
                    ))}
                  </View>
                </ScrollView>
              </Card>
            ) : null}

            {/* Shared Garment Items List */}
            {orderItemRows.length > 0 ? (
              <View className="gap-2">
                <Text className="text-xs font-bold tracking-wider text-muted uppercase">
                  Garment Services
                </Text>
                <OrderItemsList items={orderItemRows} currency="INR" />
              </View>
            ) : null}

            {/* Shared Price Summary */}
            <PriceSummary
              summary={{
                subtotal: Number(booking.subtotalAmount) || 0,
                deliveryFee: Number(booking.deliveryFee) || 0,
                taxAmount: 0,
                discountAmount: discountNum,
                totalAmount: Number.isFinite(effectiveTotal) ? effectiveTotal : 0,
              }}
              rows={extraFareRows}
              currency="INR"
            />

            {/* Shared Invoice Receipt Card */}
            {invoice ? <InvoiceReceiptCard data={invoice} /> : null}

            {/* Reschedule / Claim / Refund / Cancel Action Row */}
            <View className="gap-2.5">
              {canReschedule ? (
                <Button
                  variant="secondary"
                  className="rounded-full"
                  onPress={() => {
                    setRescheduleTarget(canPickupReschedule ? 'pickup' : 'delivery');
                    setSelectedSlotId(null);
                    setSelectedSlotObj(null);
                    setRescheduleOpen(true);
                  }}
                >
                  <Button.Label>Reschedule Time Slot</Button.Label>
                </Button>
              ) : null}

              <Button
                variant="secondary"
                className="rounded-full"
                onPress={() => setClaimOpen(true)}
              >
                <Button.Label>Report an Issue / Claim</Button.Label>
              </Button>

              {TERMINAL_STATUSES.has(booking.status) && booking.paymentStatus === 'captured' ? (
                <Button
                  variant="secondary"
                  className="rounded-full"
                  isDisabled={refunding}
                  onPress={() => void handleRequestRefund()}
                >
                  <Button.Label>
                    {refunding ? 'Requesting Refund...' : 'Request Wallet Refund'}
                  </Button.Label>
                </Button>
              ) : null}

              {CANCELLABLE_STATUSES.has(booking.status) ? (
                <Button
                  variant="danger"
                  className="rounded-full"
                  isDisabled={cancelling}
                  onPress={handleCancelBooking}
                >
                  <Button.Label>{cancelling ? 'Cancelling...' : 'Cancel Booking'}</Button.Label>
                </Button>
              ) : null}
            </View>

            {booking.claims && booking.claims.length > 0 ? (
              <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
                <Text className="text-sm font-bold text-foreground">
                  Submitted Claims ({booking.claims.length})
                </Text>
                {booking.claims.map((claim) => (
                  <View
                    key={claim.id}
                    className="gap-1 rounded-2xl border border-border bg-background p-3"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="flex-1 text-xs font-semibold text-foreground">
                        {claim.reasons.join(', ')}
                      </Text>
                      <AppBadge label={claim.status} tone="warning" />
                    </View>
                    {claim.note ? <Text className="text-xs text-muted">{claim.note}</Text> : null}
                  </View>
                ))}
              </Card>
            ) : null}

            {booking.status === 'delivered' ? (
              typeof booking.rating === 'number' ? (
                <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
                  <Text className="text-sm font-bold text-foreground">
                    Thanks for rating your laundry order
                  </Text>
                  <RatingStars value={booking.rating} />
                  {booking.reviewComment ? (
                    <Text className="text-xs text-muted">{booking.reviewComment}</Text>
                  ) : null}
                </Card>
              ) : (
                <View className="gap-2">
                  <Text className="text-base font-bold text-foreground">
                    Rate Laundry Experience
                  </Text>
                  {ratingError ? (
                    <Text className="text-xs font-medium text-danger">{ratingError}</Text>
                  ) : null}
                  <ReviewForm
                    isSubmitting={ratingSubmitting}
                    tags={['Crisp Ironing', 'Fresh Scent', 'On Time', 'Stains Removed']}
                    subRatings={[
                      { key: 'wash', label: 'Wash Quality' },
                      { key: 'delivery', label: 'Pickup & Delivery' },
                    ]}
                    onSubmit={(rating, comment) => void handleRateBooking(rating, comment)}
                  />
                </View>
              )
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {/* Reschedule BottomSheet using shared ScheduleSlotPicker */}
      <BottomSheet
        visible={rescheduleOpen}
        title="Reschedule Laundry Slot"
        onClose={() => {
          if (!rescheduling) setRescheduleOpen(false);
        }}
      >
        <View className="gap-3 pb-2">
          {canPickupReschedule ? (
            <SegmentedControl
              options={[
                { label: 'Pickup Slot', value: 'pickup' },
                { label: 'Delivery Slot', value: 'delivery' },
              ]}
              value={rescheduleTarget}
              onChange={(val) => setRescheduleTarget(val as 'pickup' | 'delivery')}
            />
          ) : null}
          <ScheduleSlotPicker
            slots={upcomingSlots}
            value={selectedSlotId}
            onChange={(slotId, slot) => {
              setSelectedSlotId(slotId);
              setSelectedSlotObj(slot);
            }}
            title={`Choose ${rescheduleTarget === 'pickup' ? 'Pickup' : 'Return Delivery'} Window`}
          />
          <Button
            isDisabled={!selectedSlotId || rescheduling}
            onPress={() => void handleConfirmReschedule()}
          >
            <Button.Label>{rescheduling ? 'Saving...' : 'Confirm Reschedule'}</Button.Label>
          </Button>
        </View>
      </BottomSheet>

      {/* Shared IssueClaimSheet */}
      <IssueClaimSheet
        visible={claimOpen}
        title="Report Laundry Issue"
        reasons={LAUNDRY_CLAIM_REASONS}
        items={sharedClaimItems}
        isSubmitting={submittingClaim}
        onSubmit={(values) => void handleSubmitClaim(values)}
        onClose={() => {
          if (!submittingClaim) setClaimOpen(false);
        }}
      />
    </>
  );
}
