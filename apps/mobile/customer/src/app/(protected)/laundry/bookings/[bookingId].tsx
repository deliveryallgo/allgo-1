import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Card, PressableFeedback } from 'heroui-native';
import {
  AppBadge,
  AppEmptyState,
  BrandHeader,
  RatingStars,
  ReviewForm,
  SkeletonCard,
  useLivePolling,
  useToast,
  type BadgeTone,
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
  subtotalAmount: string | number;
  deliveryFee: string | number;
  totalAmount: string | number;
  actualWeightKg?: string | number | null;
  adjustedTotalAmount?: string | number | null;
  garmentTagCode?: string | null;
  inspectionPhotoUrls?: string[];
  paymentMethod: string;
  paymentStatus: string;
  rating?: number | null;
  reviewComment?: string | null;
  createdAt: string;
  updatedAt: string;
  items?: LaundryBookingItem[];
}

const CANCELLABLE_STATUSES = new Set(['booking_placed', 'accepted']);
const TERMINAL_STATUSES = new Set(['delivered', 'cancelled', 'rejected']);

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

const PROCESSING_STAGES = [
  { key: 'washing', label: 'Washing' },
  { key: 'ironing', label: 'Ironing' },
  { key: 'ready', label: 'Ready' },
] as const;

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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBooking = useCallback(async () => {
    if (!bookingId) return;
    setError(null);
    try {
      const detail = await mobileCustomerApi.request<LaundryBookingDetail>(
        `/laundry/bookings/${encodeURIComponent(bookingId)}`,
      );
      setBooking(detail);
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

  useLivePolling(
    loadBooking,
    6000,
    Boolean(booking && !TERMINAL_STATUSES.has(booking.status)),
  );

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
  const isCancelledOrRejected =
    booking?.status === 'cancelled' || booking?.status === 'rejected';

  const pickupLegActive = statusIdx >= STATUS_SEQUENCE.indexOf('pickup_assigned') && statusIdx < STATUS_SEQUENCE.indexOf('processing');
  const pickupLegDone = statusIdx >= STATUS_SEQUENCE.indexOf('picked_up');
  const hubProcessingActive =
    booking?.status === 'processing' || booking?.status === 'picked_up';
  const hubProcessingDone = statusIdx >= STATUS_SEQUENCE.indexOf('ready');
  const deliveryLegActive = booking?.status === 'out_for_delivery';
  const deliveryLegDone = booking?.status === 'delivered';

  const processingIdx = booking?.processingStage
    ? PROCESSING_STAGES.findIndex((s) => s.key === booking.processingStage)
    : booking?.status === 'ready' || statusIdx >= STATUS_SEQUENCE.indexOf('ready')
      ? 2
      : -1;

  const inspectionPhotos = Array.isArray(booking?.inspectionPhotoUrls)
    ? booking.inspectionPhotoUrls.filter((url) => typeof url === 'string' && url.trim().length > 0)
    : [];

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <RefreshControl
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
              <AppBadge
                label={STATUS_LABELS[booking.status] ?? booking.status}
                tone={resolveStatusTone(booking.status)}
              />
            </View>
            <Text className="text-xs text-muted">Pickup Address: {booking.pickupAddress}</Text>
            {booking.instructions ? (
              <Text className="text-xs text-muted">Notes: {booking.instructions}</Text>
            ) : null}
          </Card>

          <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">2-Leg Laundry Journey</Text>

            {isCancelledOrRejected ? (
              <View className="rounded-2xl border border-danger/30 bg-danger/10 p-3">
                <Text className="text-xs font-semibold text-danger">
                  This booking was {booking.status === 'rejected' ? 'declined by the laundry hub' : 'cancelled'}.
                </Text>
              </View>
            ) : null}

            {/* Leg 1: Pickup Driver */}
            <View className="gap-1 rounded-2xl border border-border bg-background p-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-bold text-foreground">
                  Leg 1 · Pickup Driver
                </Text>
                <AppBadge
                  label={
                    pickupLegDone
                      ? 'Picked Up'
                      : pickupLegActive
                        ? 'Driver Assigned'
                        : booking.status === 'accepted'
                          ? 'Awaiting Driver'
                          : booking.status === 'booking_placed'
                            ? 'Awaiting Hub'
                            : STATUS_LABELS[booking.status] ?? booking.status
                  }
                  tone={pickupLegDone ? 'success' : pickupLegActive ? 'info' : 'warning'}
                />
              </View>
              <Text className="text-xs text-muted">
                Pickup Window:{' '}
                {formatWindow(
                  booking.pickupDate,
                  booking.pickupSlot,
                  booking.pickupWindowStart,
                  booking.pickupWindowEnd,
                )}
              </Text>
              {booking.pickupPartnerId ? (
                <Text className="text-[11px] font-medium text-accent">
                  Pickup partner assigned ({booking.pickupPartnerId.slice(0, 8)})
                </Text>
              ) : null}
            </View>

            {/* Hub Processing Stage */}
            <View className="gap-2 rounded-2xl border border-border bg-background p-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-bold text-foreground">
                  Hub Processing Stage
                </Text>
                <AppBadge
                  label={
                    hubProcessingDone
                      ? 'Ready'
                      : booking.processingStage
                        ? booking.processingStage.toUpperCase()
                        : hubProcessingActive
                          ? 'In Progress'
                          : 'Pending Pickup'
                  }
                  tone={hubProcessingDone ? 'success' : hubProcessingActive ? 'info' : 'warning'}
                />
              </View>
              <View className="flex-row gap-2">
                {PROCESSING_STAGES.map((stage, idx) => {
                  const completed = processingIdx > idx || hubProcessingDone;
                  const current =
                    !hubProcessingDone && processingIdx === idx && booking.status === 'processing';
                  return (
                    <View
                      key={stage.key}
                      className={`flex-1 items-center rounded-xl border px-2 py-2 ${
                        completed
                          ? 'border-success/40 bg-success/10'
                          : current
                            ? 'border-accent bg-accent/10'
                            : 'border-border bg-surface'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          completed
                            ? 'text-success'
                            : current
                              ? 'text-accent'
                              : 'text-muted'
                        }`}
                      >
                        {stage.label}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Leg 2: Delivery Driver */}
            <View className="gap-1 rounded-2xl border border-border bg-background p-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-bold text-foreground">
                  Leg 2 · Delivery Driver
                </Text>
                <AppBadge
                  label={
                    deliveryLegDone
                      ? 'Delivered'
                      : deliveryLegActive
                        ? 'Out for Delivery'
                        : booking.status === 'ready'
                          ? 'Awaiting Driver'
                          : 'Scheduled'
                  }
                  tone={deliveryLegDone ? 'success' : deliveryLegActive ? 'info' : 'warning'}
                />
              </View>
              <Text className="text-xs text-muted">
                Delivery Window:{' '}
                {formatWindow(
                  booking.deliveryDate,
                  booking.deliverySlot,
                  booking.deliveryWindowStart,
                  booking.deliveryWindowEnd,
                )}
              </Text>
              {booking.deliveryPartnerId ? (
                <Text className="text-[11px] font-medium text-accent">
                  Delivery partner assigned ({booking.deliveryPartnerId.slice(0, 8)})
                </Text>
              ) : null}
            </View>
          </Card>

          {/* Weight, Garment Tag & Price Adjustment Details */}
          <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">
              Intake &amp; Billing Summary
            </Text>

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
              <Text className="text-xs text-muted">Subtotal</Text>
              <Text className="text-xs text-foreground tabular-nums">
                {formatMoney(booking.subtotalAmount)}
              </Text>
            </View>

            <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted">Pickup &amp; Delivery Fee</Text>
              <Text className="text-xs text-foreground tabular-nums">
                {formatMoney(booking.deliveryFee)}
              </Text>
            </View>

            <View className="flex-row items-center justify-between border-t border-border pt-2">
              <Text className="text-xs font-semibold text-muted">Estimated Total</Text>
              <Text
                className={`text-sm font-bold tabular-nums ${
                  booking.adjustedTotalAmount !== null &&
                  booking.adjustedTotalAmount !== undefined
                    ? 'text-muted line-through'
                    : 'text-accent'
                }`}
              >
                {formatMoney(booking.totalAmount)}
              </Text>
            </View>

            {booking.adjustedTotalAmount !== null && booking.adjustedTotalAmount !== undefined ? (
              <View className="flex-row items-center justify-between rounded-2xl border border-accent/30 bg-accent/10 px-3 py-2">
                <Text className="text-xs font-bold text-accent">
                  Adjusted Final Total
                </Text>
                <Text className="text-base font-extrabold text-accent tabular-nums">
                  {formatMoney(booking.adjustedTotalAmount)}
                </Text>
              </View>
            ) : null}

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
                      <Image
                        source={{ uri }}
                        className="h-28 w-28"
                        resizeMode="cover"
                      />
                    </PressableFeedback>
                  ))}
                </View>
              </ScrollView>
            </Card>
          ) : null}

          {booking.items && booking.items.length > 0 ? (
            <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
              <Text className="text-sm font-bold text-foreground">Garment Services</Text>
              {booking.items.map((item) => (
                <View
                  key={item.id}
                  className="flex-row items-center justify-between gap-2 border-b border-border/60 py-1.5 last:border-b-0"
                >
                  <Text className="flex-1 text-xs font-medium text-foreground">
                    {item.quantity} × {item.serviceName}
                  </Text>
                  <Text className="text-xs font-semibold text-foreground tabular-nums">
                    {formatMoney(item.lineTotal)}
                  </Text>
                </View>
              ))}
            </Card>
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
                  onSubmit={(rating, comment) => void handleRateBooking(rating, comment)}
                />
              </View>
            )
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}
