import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Card, Input } from 'heroui-native';
import type { RideTripSummary } from '@org/types';
import {
  AppEmptyState,
  BottomSheet,
  DriverInfoCard,
  MapPreview,
  RatingStars,
  ReviewForm,
  SkeletonCard,
  StatusBadge,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

type RideDetail = RideTripSummary;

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

  const load = useCallback(async () => {
    if (!tripId) return;
    setError(null);
    try {
      const detail = await mobileCustomerApi
        .request<RideDetail>(`/rides/trips/${tripId}`)
        .catch(() => mobileCustomerApi.request<RideDetail>(`/rides/requests/${tripId}`));
      setTrip(detail);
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

  const handleRateTrip = async (rating: number, comment: string) => {
    if (!trip) return;
    const targetTripId =
      (trip as RideDetail & { tripId?: string | null }).tripId || trip.id;
    const trimmedComment = comment.trim();
    setRatingSubmitting(true);
    setRatingError(null);
    try {
      await mobileCustomerApi.request(
        `/rides/trips/${encodeURIComponent(targetTripId)}/rate`,
        {
          method: 'POST',
          body: JSON.stringify({
            rating,
            reviewComment: trimmedComment || undefined,
          }),
        },
      );
      setTrip((prev) =>
        prev
          ? {
              ...prev,
              rating,
              reviewComment: trimmedComment || null,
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

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <RefreshControl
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
          <View className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
            <Text className="flex-1 text-sm font-bold text-foreground">
              {trip.pickupAddress} → {trip.dropoffAddress}
            </Text>
            <StatusBadge kind="ride" status={trip.status} />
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

          <View className="rounded-2xl border border-border bg-surface p-4">
            <Text className="text-xs text-muted">
              {trip.finalFare ? 'Final fare' : 'Estimated fare'}
            </Text>
            <Text className="text-lg font-bold text-accent">
              {trip.currency} {trip.finalFare ?? trip.estimatedFare}
            </Text>
          </View>

          {!isTerminal ? (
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
          ) : null}

          {trip.status === 'completed' ? (
            typeof trip.rating === 'number' ? (
              <Card className="rounded-3xl border border-border bg-surface p-4">
                <View className="gap-2">
                  <Text className="text-sm font-bold text-foreground">
                    Thanks for rating your trip
                  </Text>
                  <RatingStars value={trip.rating} />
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
                  isSubmitting={ratingSubmitting}
                  onSubmit={(rating, comment) => void handleRateTrip(rating, comment)}
                />
              </View>
            )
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
    </ScrollView>
  );
}
