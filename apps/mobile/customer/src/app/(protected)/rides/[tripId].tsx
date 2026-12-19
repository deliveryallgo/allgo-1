import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import { Alert,
  Linking,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, Input } from 'heroui-native';
import type { RideTripSummary } from '@org/types';
import type {
  SharedFareRow,
  SharedInvoiceData,
  SharedIssueClaimValues,
  SharedReviewExtras,
  SharedStopPoint,
} from '@org/app-core';
import {
  AppEmptyState,
  BottomSheet,
  DriverInfoCard,
  InvoiceReceiptCard,
  IssueClaimSheet,
  MapPreview,
  PriceSummary,
  RatingStars,
  ReviewForm,
  SkeletonCard,
  StatusBadge,
  useLivePolling,
  useToast,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

type RideWaypoint = {
  id: string;
  sequence: number;
  address: string;
  latitude: number;
  longitude: number;
};

type RideDetail = RideTripSummary & {
  tripId?: string | null;
  surgeMultiplier?: string | null;
  scheduledAt?: string | null;
  couponCode?: string | null;
  discountAmount?: string | null;
  guestName?: string | null;
  waitTimeMinutes?: number;
  waitTimeFee?: string | null;
  tollFee?: string | null;
  tipAmount?: string | null;
  shareToken?: string | null;
  feedbackTags?: string[];
  waypoints?: RideWaypoint[];
};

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

const CANCEL_REASONS = [
  'Changed my mind',
  'Driver taking too long',
  'Booked by mistake',
  'Found another ride',
  'Other',
] as const;

export default function RideTrackingScreen() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const { showToast } = useToast();
  const [trip, setTrip] = useState<RideDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState<string>(CANCEL_REASONS[0]);
  const [customCancelReason, setCustomCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SharedInvoiceData | null>(null);
  const [tipInput, setTipInput] = useState('');
  const [tipSubmitting, setTipSubmitting] = useState(false);
  const [lostItemOpen, setLostItemOpen] = useState(false);
  const [lostItemSubmitting, setLostItemSubmitting] = useState(false);
  const [sharingTrip, setSharingTrip] = useState(false);

  const load = useCallback(async () => {
    if (!tripId) return;
    setError(null);
    try {
      const detail = await mobileCustomerApi
        .request<RideDetail>(`/rides/trips/${tripId}`)
        .catch(() => mobileCustomerApi.request<RideDetail>(`/rides/requests/${tripId}`));
      setTrip(detail);
      const resolvedTripId = detail.tripId || detail.id;
      if (detail.status === 'completed' && resolvedTripId) {
        const inv = await mobileCustomerApi
          .request<SharedInvoiceData>(`/rides/trips/${encodeURIComponent(resolvedTripId)}/receipt`)
          .catch(() => null);
        if (inv) setReceipt(inv);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ride');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  const isTerminal = Boolean(
    trip && (trip.status === 'completed' || trip.status.startsWith('cancelled')),
  );
  useLivePolling(load, 6000, Boolean(trip && !isTerminal));

  const handleConfirmCancel = () => {
    if (!trip) return;
    const requestId = trip.rideRequestId || trip.id;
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
                await mobileCustomerApi.request(`/rides/${requestId}/cancel`, {
                  method: 'POST',
                  body: JSON.stringify({ reason: reasonToSend }),
                });
                showToast({ title: 'Ride cancelled', tone: 'info' });
                setCancelSheetOpen(false);
                setCustomCancelReason('');
                await load();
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

  const handleRateTrip = async (rating: number, comment: string, extras?: SharedReviewExtras) => {
    if (!trip) return;
    const targetTripId = trip.tripId || trip.id;
    const trimmedComment = comment.trim();
    setRatingSubmitting(true);
    setRatingError(null);
    try {
      await mobileCustomerApi.request(`/rides/trips/${encodeURIComponent(targetTripId)}/rate`, {
        method: 'POST',
        body: JSON.stringify({
          rating,
          reviewComment: trimmedComment || undefined,
          tags: extras?.tags?.length ? extras.tags : undefined,
        }),
      });
      setTrip((prev) =>
        prev
          ? {
              ...prev,
              rating,
              reviewComment: trimmedComment || null,
              feedbackTags: extras?.tags ?? [],
            }
          : prev,
      );
      showToast({
        title: 'Thanks for your feedback',
        description: `You rated this trip ${rating} out of 5 stars.`,
        tone: 'success',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to submit trip rating';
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

  const handleTipDriver = async (amount: number) => {
    if (!trip || !Number.isFinite(amount) || amount <= 0) {
      showToast({ title: 'Enter a valid tip amount', tone: 'warning' });
      return;
    }
    const targetTripId = trip.tripId || trip.id;
    setTipSubmitting(true);
    try {
      await mobileCustomerApi.request(`/rides/trips/${encodeURIComponent(targetTripId)}/tip`, {
        method: 'POST',
        body: JSON.stringify({ tipAmount: amount }),
      });
      showToast({
        title: 'Tip sent to driver',
        description: `Added ${trip.currency} ${amount.toFixed(2)} tip.`,
        tone: 'success',
      });
      setTipInput('');
      await load();
    } catch (err) {
      showToast({
        title: 'Tip failed',
        description: err instanceof Error ? err.message : 'Unable to add tip',
        tone: 'danger',
      });
    } finally {
      setTipSubmitting(false);
    }
  };

  const handleShareLiveTrip = async () => {
    if (!trip) return;
    const targetTripId = trip.tripId || trip.id;
    setSharingTrip(true);
    try {
      const res = await mobileCustomerApi.request<{ shareToken: string; sharePath: string }>(
        `/rides/trips/${encodeURIComponent(targetTripId)}/share`,
        { method: 'POST' },
      );
      await Share.share({
        message: `Track my live AllGo ride: ${res.sharePath} (Token: ${res.shareToken})`,
      });
    } catch (err) {
      showToast({
        title: 'Share failed',
        description: err instanceof Error ? err.message : 'Unable to create share link',
        tone: 'danger',
      });
    } finally {
      setSharingTrip(false);
    }
  };

  const handleLostItemSubmit = async (values: SharedIssueClaimValues) => {
    if (!trip) return;
    const targetTripId = trip.tripId || trip.id;
    setLostItemSubmitting(true);
    try {
      await mobileCustomerApi.request(
        `/rides/trips/${encodeURIComponent(targetTripId)}/lost-item`,
        {
          method: 'POST',
          body: JSON.stringify({
            category: values.reasons[0] ?? 'Other',
            description:
              values.note && values.note.length >= 5
                ? values.note
                : `Lost item: ${values.reasons.join(', ')}`,
            photoUrls: values.photoUrls,
          }),
        },
      );
      showToast({
        title: 'Lost item reported',
        description: 'Your driver has been notified about your lost item claim.',
        tone: 'success',
      });
      setLostItemOpen(false);
    } catch (err) {
      showToast({
        title: 'Report failed',
        description: err instanceof Error ? err.message : 'Unable to report lost item',
        tone: 'danger',
      });
    } finally {
      setLostItemSubmitting(false);
    }
  };

  const mapStops = useMemo<SharedStopPoint[]>(() => {
    if (!trip) return [];
    const out: SharedStopPoint[] = [];
    if (typeof trip.pickupLatitude === 'number' && typeof trip.pickupLongitude === 'number') {
      out.push({
        id: 'pickup',
        label: trip.pickupAddress,
        latitude: trip.pickupLatitude,
        longitude: trip.pickupLongitude,
        sequence: 0,
        kind: 'pickup',
      });
    }
    (trip.waypoints ?? []).forEach((wp, idx) => {
      out.push({
        id: wp.id,
        label: wp.address,
        latitude: wp.latitude,
        longitude: wp.longitude,
        sequence: wp.sequence ?? idx + 1,
        kind: 'stop',
      });
    });
    if (typeof trip.dropoffLatitude === 'number' && typeof trip.dropoffLongitude === 'number') {
      out.push({
        id: 'dropoff',
        label: trip.dropoffAddress,
        latitude: trip.dropoffLatitude,
        longitude: trip.dropoffLongitude,
        sequence: (trip.waypoints?.length ?? 0) + 1,
        kind: 'dropoff',
      });
    }
    return out;
  }, [trip]);

  const fareRows = useMemo<SharedFareRow[]>(() => {
    if (receipt?.rows?.length) return receipt.rows;
    if (!trip) return [];
    const rows: SharedFareRow[] = [];
    const surge = Number.parseFloat(trip.surgeMultiplier ?? '1');
    if (surge > 1) {
      rows.push({
        key: 'surge',
        label: 'Peak Surge',
        amount: 0,
        tone: 'fee',
        hint: `${surge.toFixed(2)}x`,
      });
    }
    const waitFee = Number.parseFloat(trip.waitTimeFee ?? '0');
    if (waitFee > 0) {
      rows.push({
        key: 'wait',
        label: 'Wait Time Fee',
        amount: waitFee,
        tone: 'fee',
        hint: `${trip.waitTimeMinutes ?? 0} min`,
      });
    }
    const toll = Number.parseFloat(trip.tollFee ?? '0');
    if (toll > 0) {
      rows.push({ key: 'toll', label: 'Toll Charges', amount: toll, tone: 'fee' });
    }
    const discount = Number.parseFloat(trip.discountAmount ?? '0');
    if (discount > 0) {
      rows.push({
        key: 'discount',
        label: trip.couponCode ? `Promo (${trip.couponCode})` : 'Promo Discount',
        amount: discount,
        tone: 'discount',
      });
    }
    const tip = Number.parseFloat(trip.tipAmount ?? '0');
    if (tip > 0) {
      rows.push({ key: 'tip', label: 'Driver Tip', amount: tip, tone: 'fee' });
    }
    return rows;
  }, [receipt, trip]);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
        />
      }
    >
      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <AppEmptyState
          title="Unable to load ride"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void load();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : trip ? (
        <>
          <Text className="text-xl font-bold text-foreground">Ride Tracking</Text>
          <View className="gap-2 rounded-2xl border border-border bg-surface p-4">
            <View className="flex-row items-center justify-between gap-3">
              <Text className="flex-1 text-sm font-bold text-foreground">
                {trip.pickupAddress} → {trip.dropoffAddress}
              </Text>
              <StatusBadge kind="ride" status={trip.status} />
            </View>
            {trip.guestName || trip.scheduledAt || Number(trip.surgeMultiplier ?? 1) > 1 ? (
              <View className="flex-row flex-wrap gap-1.5">
                {trip.guestName ? (
                  <Chip size="sm" variant="secondary" color="accent">
                    <Chip.Label>Guest: {trip.guestName}</Chip.Label>
                  </Chip>
                ) : null}
                {trip.scheduledAt ? (
                  <Chip size="sm" variant="secondary">
                    <Chip.Label>
                      Scheduled: {new Date(trip.scheduledAt).toLocaleString()}
                    </Chip.Label>
                  </Chip>
                ) : null}
                {Number(trip.surgeMultiplier ?? 1) > 1 ? (
                  <Chip size="sm" variant="secondary" color="warning">
                    <Chip.Label>{Number(trip.surgeMultiplier).toFixed(2)}x Surge</Chip.Label>
                  </Chip>
                ) : null}
              </View>
            ) : null}
          </View>

          {typeof trip.pickupLatitude === 'number' &&
          typeof trip.pickupLongitude === 'number' &&
          typeof trip.dropoffLatitude === 'number' &&
          typeof trip.dropoffLongitude === 'number' ? (
            <MapPreview
              point={
                trip.partner?.latitude !== null &&
                trip.partner?.latitude !== undefined &&
                trip.partner.longitude !== null &&
                trip.partner.longitude !== undefined
                  ? { latitude: trip.partner.latitude, longitude: trip.partner.longitude }
                  : { latitude: trip.pickupLatitude, longitude: trip.pickupLongitude }
              }
              secondaryPoint={{
                latitude: trip.dropoffLatitude,
                longitude: trip.dropoffLongitude,
              }}
              label={trip.partner?.name ?? 'Pickup'}
              secondaryLabel="Destination"
              statusLabel={trip.status}
              stops={mapStops.length > 2 ? mapStops : undefined}
            />
          ) : null}

          {trip.partner ? (
            <DriverInfoCard
              name={trip.partner.name ?? ''}
              vehicleLabel={[trip.partner.vehicleType, trip.partner.vehicleNumber]
                .filter(Boolean)
                .join(' · ')}
            />
          ) : null}

          {trip.partner?.phone ? (
            <Button
              variant="secondary"
              className="rounded-full"
              onPress={() => void Linking.openURL(`tel:${trip.partner?.phone}`)}
            >
              <Button.Label>Call driver</Button.Label>
            </Button>
          ) : null}

          <PriceSummary
            summary={{
              subtotal: Number.parseFloat(trip.finalFare ?? trip.estimatedFare) || 0,
              deliveryFee: 0,
              taxAmount: 0,
              discountAmount: Number.parseFloat(trip.discountAmount ?? '0') || 0,
              totalAmount: Number.parseFloat(trip.finalFare ?? trip.estimatedFare) || 0,
            }}
            currency={trip.currency}
            rows={fareRows.length > 0 ? fareRows : undefined}
          />

          {!isTerminal ? (
            <View className="gap-2">
              {trip.partner ? (
                <Button
                  variant="secondary"
                  className="rounded-full"
                  isDisabled={sharingTrip}
                  onPress={() => void handleShareLiveTrip()}
                >
                  <Button.Label>
                    {sharingTrip ? 'Creating Share Link...' : 'Share Live Trip'}
                  </Button.Label>
                </Button>
              ) : null}
              <Button
                variant="danger-soft"
                className="rounded-full"
                onPress={() => {
                  setCancelReason(CANCEL_REASONS[0]);
                  setCustomCancelReason('');
                  setCancelSheetOpen(true);
                }}
              >
                <Button.Label>Cancel Ride</Button.Label>
              </Button>
            </View>
          ) : null}

          {trip.status === 'completed' ? (
            <>
              {(Number.parseFloat(trip.tipAmount ?? '0') || 0) <= 0 ? (
                <Card className="rounded-3xl border border-border bg-surface p-4">
                  <View className="gap-2.5">
                    <Text className="text-sm font-bold text-foreground">
                      Add a Tip for Your Driver
                    </Text>
                    <View className="flex-row gap-2">
                      {TIP_PRESETS.map((amt) => (
                        <Button
                          key={amt}
                          size="sm"
                          variant="secondary"
                          isDisabled={tipSubmitting}
                          className="flex-1 rounded-full"
                          onPress={() => void handleTipDriver(amt)}
                        >
                          <Button.Label>₹{amt}</Button.Label>
                        </Button>
                      ))}
                    </View>
                    <View className="flex-row items-center gap-2">
                      <Input
                        value={tipInput}
                        onChangeText={setTipInput}
                        keyboardType="numeric"
                        placeholder="Custom tip (₹)"
                        className="flex-1"
                      />
                      <Button
                        size="sm"
                        isDisabled={tipSubmitting || !tipInput.trim()}
                        onPress={() => void handleTipDriver(Number.parseFloat(tipInput))}
                      >
                        <Button.Label>{tipSubmitting ? 'Sending...' : 'Tip'}</Button.Label>
                      </Button>
                    </View>
                  </View>
                </Card>
              ) : null}

              {receipt ? (
                <InvoiceReceiptCard
                  data={receipt}
                  onShare={() => {
                    void Share.share({
                      message: `AllGo Ride Receipt #${receipt.invoiceNumber}: ${receipt.currency} ${receipt.totalAmount.toFixed(2)}`,
                    });
                  }}
                />
              ) : null}

              <Button
                variant="secondary"
                className="rounded-full"
                onPress={() => setLostItemOpen(true)}
              >
                <Button.Label>Report Lost Item</Button.Label>
              </Button>

              {typeof trip.rating === 'number' ? (
                <Card className="rounded-3xl border border-border bg-surface p-4">
                  <View className="gap-2">
                    <Text className="text-sm font-bold text-foreground">
                      Thanks for rating your trip
                    </Text>
                    <RatingStars value={trip.rating} />
                    {trip.feedbackTags && trip.feedbackTags.length > 0 ? (
                      <View className="flex-row flex-wrap gap-1.5">
                        {trip.feedbackTags.map((tag) => (
                          <Chip key={tag} size="sm" variant="secondary">
                            <Chip.Label>{tag}</Chip.Label>
                          </Chip>
                        ))}
                      </View>
                    ) : null}
                    {trip.reviewComment ? (
                      <Text className="text-xs text-muted">{trip.reviewComment}</Text>
                    ) : null}
                  </View>
                </Card>
              ) : (
                <View className="gap-2">
                  <Text className="text-base font-bold text-foreground">Rate Driver & Trip</Text>
                  {ratingError ? (
                    <Text className="text-xs font-medium text-danger">{ratingError}</Text>
                  ) : null}
                  <ReviewForm
                    tags={RIDE_REVIEW_TAGS}
                    isSubmitting={ratingSubmitting}
                    onSubmit={(rating, comment, extras) =>
                      void handleRateTrip(rating, comment, extras)
                    }
                  />
                </View>
              )}
            </>
          ) : null}
        </>
      ) : null}

      <BottomSheet
        visible={cancelSheetOpen}
        title="Why are you cancelling?"
        onClose={() => {
          if (!cancelling) setCancelSheetOpen(false);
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
              onPress={() => setCancelSheetOpen(false)}
              className="flex-1 rounded-full"
            >
              <Button.Label>Keep Ride</Button.Label>
            </Button>
            <Button
              variant="danger"
              isDisabled={cancelling}
              onPress={handleConfirmCancel}
              className="flex-1 rounded-full"
            >
              <Button.Label>{cancelling ? 'Cancelling...' : 'Continue'}</Button.Label>
            </Button>
          </View>
        </View>
      </BottomSheet>

      <IssueClaimSheet
        visible={lostItemOpen}
        title="Report Lost Item"
        reasons={LOST_ITEM_REASONS}
        isSubmitting={lostItemSubmitting}
        onSubmit={(values) => void handleLostItemSubmit(values)}
        onClose={() => {
          if (!lostItemSubmitting) setLostItemOpen(false);
        }}
      />
    </ScrollView>
  );
}
