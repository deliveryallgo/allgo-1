import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, Input, PressableFeedback } from 'heroui-native';
import type { FareEstimateResult, RideTripSummary } from '@org/types';
import {
  AppEmptyState,
  BottomSheet,
  BrandHeader,
  DriverInfoCard,
  RidePitStopCard,
  SegmentedControl,
  SosButton,
  TripStatusCard,
  detectCurrentLocation,
  isValidGeoPoint,
  mobileAppName,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { searchCustomerAddresses } from '../../../lib/geocoder';
import { useSession } from '../../../store/session';

interface RideCategory {
  id: string;
  name: string;
  vehicleType: string;
  baseFare?: string | number;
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

export default function CustomerRidesScreen() {
  const { deliveryJobId } = useLocalSearchParams<{ deliveryJobId?: string }>();
  const { showToast } = useToast();
  const { identity } = useSession();

  const [categories, setCategories] = useState<RideCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [trips, setTrips] = useState<RideTripSummary[]>([]);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddressSummary[]>([]);
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [pickupAddress, setPickupAddress] = useState('Current Location');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [dropoffCoords, setDropoffCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<RidePaymentMethod>('cash');
  const [pitStopEnabled, setPitStopEnabled] = useState(false);
  const [pitStopNote, setPitStopNote] = useState('');
  const [fareEstimates, setFareEstimates] = useState<FareEstimateResult[]>([]);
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
        setPickupAddress((prev) =>
          prev === 'Current Location' ? detected.displayName : prev,
        );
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

        const estimates = await mobileCustomerApi.request<FareEstimateResult[]>('/rides/estimate', {
          method: 'POST',
          body: JSON.stringify({
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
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
    [dropoffAddress, dropoffCoords, resolveEndpoints, showToast],
  );

  useEffect(() => {
    const hasPickup =
      Boolean(pickupCoords) ||
      Boolean(gpsPickup) ||
      pickupAddress.trim().length >= 3;
    const hasDropoff = Boolean(dropoffCoords) || dropoffAddress.trim().length >= 4;
    if (!hasPickup || !hasDropoff) {
      setFareEstimates([]);
      return;
    }

    const timer = setTimeout(() => {
      void fetchEstimate(true);
    }, 600);
    return () => clearTimeout(timer);
  }, [dropoffAddress, dropoffCoords, fetchEstimate, gpsPickup, pickupAddress, pickupCoords]);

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
        .request<FareEstimateResult[]>('/rides/estimate', {
          method: 'POST',
          body: JSON.stringify({
            pickupLatitude: resolvedPickup.lat,
            pickupLongitude: resolvedPickup.lng,
            dropoffLatitude: resolvedDropoff.lat,
            dropoffLongitude: resolvedDropoff.lng,
          }),
        })
        .catch(() => []);
      if (Array.isArray(estimates) && estimates.length > 0) {
        setFareEstimates(estimates);
      }

      const idempotencyKey = bookingKeyRef.current;
      if (deliveryJobId) {
        await mobileCustomerApi.request('/rides/handoff', {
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
        showToast({
          title: 'Handoff ride sent',
          description: 'Your delivery partner has been offered this ride directly.',
          tone: 'success',
        });
      } else {
        await mobileCustomerApi.request('/rides/request', {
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
          }),
        });
        showToast({
          title: 'Ride requested',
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
      await loadData();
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

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  const activeTrip = trips.find(
    (t) => t.status !== 'completed' && !t.status.startsWith('cancelled'),
  );
  const selectedEstimate =
    fareEstimates.find((e) => e.categoryId === selectedCategoryId) ?? fareEstimates[0] ?? null;

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadData();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader
        subtitle={deliveryJobId ? '3-MINUTE SAME-PARTNER HANDOFF' : 'BIKE, AUTO & CAR RIDES'}
      />

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <Text className="text-base font-bold text-foreground">
            {deliveryJobId ? 'Book Ride with Same Delivery Partner' : 'Where are you headed?'}
          </Text>
          <Input
            value={pickupAddress}
            onChangeText={(text) => {
              setPickupAddress(text);
              setPickupCoords(null);
            }}
            placeholder="Pickup location"
          />
          {!deliveryJobId && (savedAddresses.length > 0 || gpsPickup) ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
              <View className="flex-row gap-1.5 px-1">
                {gpsPickup ? (
                  <Chip
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      setPickupAddress('Current Location');
                      setPickupCoords(gpsPickup);
                    }}
                  >
                    <Chip.Label>Current GPS</Chip.Label>
                  </Chip>
                ) : null}
                {savedAddresses.map((addr) => (
                  <Chip
                    key={`pickup-${addr.id}`}
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      setPickupAddress(`${addr.addressLine1}, ${addr.city}`);
                      setPickupCoords({ lat: addr.latitude, lng: addr.longitude });
                    }}
                  >
                    <Chip.Label>{addr.label}</Chip.Label>
                  </Chip>
                ))}
              </View>
            </ScrollView>
          ) : null}

          <Input
            value={dropoffAddress}
            onChangeText={(text) => {
              setDropoffAddress(text);
              setDropoffCoords(null);
            }}
            placeholder="Enter dropoff destination"
          />
          {savedAddresses.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
              <View className="flex-row gap-1.5 px-1">
                {savedAddresses.map((addr) => (
                  <Chip
                    key={`dropoff-${addr.id}`}
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      setDropoffAddress(`${addr.addressLine1}, ${addr.city}`);
                      setDropoffCoords({ lat: addr.latitude, lng: addr.longitude });
                    }}
                  >
                    <Chip.Label>{addr.label}</Chip.Label>
                  </Chip>
                ))}
              </View>
            </ScrollView>
          ) : null}

          {selectedEstimate ? (
            <View className="flex-row items-center justify-between rounded-2xl bg-surface-secondary px-3.5 py-2.5">
              <View className="gap-0.5">
                <Text className="text-xs font-medium text-muted">
                  {selectedEstimate.distanceKm.toFixed(1)} km • ~{selectedEstimate.estimatedDurationMin} min
                </Text>
                <Text className="text-[11px] text-muted">{selectedEstimate.categoryName}</Text>
              </View>
              <Text className="text-base font-extrabold text-accent">
                ₹{selectedEstimate.totalFare}
              </Text>
            </View>
          ) : null}

          {categories.length > 0 ? (
            <View className="flex-row flex-wrap gap-2">
              {categories.map((cat) => {
                const selected = cat.id === selectedCategoryId;
                return (
                  <Button
                    key={cat.id}
                    variant={selected ? 'primary' : 'secondary'}
                    size="sm"
                    className="rounded-full"
                    onPress={() => setSelectedCategoryId(cat.id)}
                  >
                    <Button.Label>{cat.name}</Button.Label>
                  </Button>
                );
              })}
            </View>
          ) : null}

          <View className="gap-1.5">
            <Text className="text-xs font-semibold text-muted">Payment Method</Text>
            <SegmentedControl
              options={PAYMENT_OPTIONS}
              value={paymentMethod}
              onChange={setPaymentMethod}
            />
          </View>

          <RidePitStopCard
            enabled={pitStopEnabled}
            onToggle={setPitStopEnabled}
            pitStopNote={pitStopNote}
            onChangeNote={setPitStopNote}
          />

          <View className="flex-row gap-2">
            <Button
              variant="secondary"
              isDisabled={estimating || submitting}
              onPress={() => void fetchEstimate(false)}
              className="flex-1 rounded-full"
            >
              <Button.Label>{estimating ? 'Estimating...' : 'Get Fare Estimate'}</Button.Label>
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
              driver?: { name: string; latitude?: number | null; longitude?: number | null } | null;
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
                              err instanceof Error ? err.message : 'Unable to send safety alert',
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
        trips.map((trip) => (
          <PressableFeedback
            key={trip.id}
            onPress={() => router.push(`/rides/${trip.id}`)}
            accessibilityRole="button"
            accessibilityLabel={`View ride ${trip.id.slice(0, 8)}`}
          >
            <TripStatusCard trip={trip} />
          </PressableFeedback>
        ))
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
    </ScrollView>
  );
}
