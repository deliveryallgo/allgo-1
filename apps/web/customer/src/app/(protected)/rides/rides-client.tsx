'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Card, Chip } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import type { FareEstimateResult, GeoPoint, RideTripSummary } from '@org/types';
import {
  AppButton,
  AppEmptyState,
  AppSelect,
  AppSpinner,
  MapPreview,
  RideEstimateCard,
  RideRequestForm,
  StarRatingForm,
  appToast,
  useLiveEvents,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../components/customer-shell';
import { API_BASE, customerApi } from '../../../lib/auth';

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
  const [estimates, setEstimates] = useState<FareEstimateResult[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'online' | 'wallet'>('cash');
  const [requesting, setRequesting] = useState(false);
  const [rides, setRides] = useState<CustomerRideRow[]>([]);
  const [tripDetailsById, setTripDetailsById] = useState<Record<string, RideTripSummary>>({});
  const [ratingTripId, setRatingTripId] = useState<string | null>(null);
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

      const completedTripIds = list
        .filter((r) => r.status === 'completed' && r.tripId)
        .slice(0, 6)
        .map((r) => r.tripId as string);
      if (completedTripIds.length > 0) {
        const tripEntries = await Promise.all(
          completedTripIds.map(async (tid) => {
            try {
              const detail = await customerApi.get<RideTripSummary>(`/rides/trips/${tid}`);
              return [tid, detail] as const;
            } catch {
              return null;
            }
          }),
        );
        const map: Record<string, RideTripSummary> = {};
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

  const handleEstimate = async () => {
    if (!pickup || !dropoff) {
      appToast.danger('Locations required', 'Enter valid pickup and dropoff addresses.');
      return;
    }
    setEstimating(true);
    try {
      const list = await customerApi.post<FareEstimateResult[]>('/rides/estimate', {
        pickupLatitude: pickup.latitude,
        pickupLongitude: pickup.longitude,
        dropoffLatitude: dropoff.latitude,
        dropoffLongitude: dropoff.longitude,
      });
      const res = Array.isArray(list) ? list : [];
      setEstimates(res);
      if (res[0]) setSelectedCategoryId(res[0].categoryId);
    } catch (err) {
      appToast.danger(
        'Estimate failed',
        err instanceof Error ? err.message : 'Unable to estimate fare',
      );
    } finally {
      setEstimating(false);
    }
  };

  const handleRequestRide = async () => {
    if (!pickup || !dropoff || !selectedCategoryId) {
      appToast.warning('Select a ride option', 'Estimate fares and select a vehicle category.');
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
      await customerApi.post('/rides/request', {
        categoryId: selectedCategoryId,
        pickupAddress: pickupAddress.trim() || 'Pickup Point',
        pickupLatitude: pickup.latitude,
        pickupLongitude: pickup.longitude,
        dropoffAddress: dropoffAddress.trim() || 'Dropoff Point',
        dropoffLatitude: dropoff.latitude,
        dropoffLongitude: dropoff.longitude,
        paymentMethod,
        idempotencyKey: idempotencyRef.current.key,
      });
      idempotencyRef.current = null;
      setEstimates([]);
      appToast.success('Ride requested', 'Searching for a nearby mobility partner.');
      await loadRides();
    } catch (err) {
      appToast.danger('Request failed', err instanceof Error ? err.message : 'Unable to book ride');
    } finally {
      setRequesting(false);
    }
  };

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

            {estimates.length > 0 ? (
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">Select Vehicle Tier</Card.Title>
                </Card.Header>
                <Card.Content className="space-y-3">
                  {estimates.map((est) => (
                    <RideEstimateCard
                      key={est.categoryId}
                      estimate={est}
                      selected={selectedCategoryId === est.categoryId}
                      onSelect={setSelectedCategoryId}
                    />
                  ))}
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
                              </div>
                              <p className="text-xs text-muted">
                                {r.pickupAddress} → {r.dropoffAddress}
                              </p>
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

                          {ratingTripId && ratingTripId === r.tripId ? (
                            <StarRatingForm
                              title="Rate Your Completed Ride"
                              placeholder="How was your driver and ride experience?"
                              onCancel={() => setRatingTripId(null)}
                              onSubmit={async (rating, reviewComment) => {
                                await customerApi.post(`/rides/trips/${r.tripId}/rate`, {
                                  rating,
                                  reviewComment: reviewComment || undefined,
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
    </CustomerShell>
  );
}
