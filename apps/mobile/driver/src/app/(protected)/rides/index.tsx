import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Button, Card, Chip, Input } from 'heroui-native';
import {
  AppEmptyState,
  BottomSheet,
  BrandHeader,
  MapPreview,
  NavigateButton,
  RideHandoffBanner,
  mobileAppName,
  useLivePolling,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../lib/auth';
import { executeOrQueueMutation, useOfflineOutboxStatus } from '../../../lib/offline-outbox';
import { useDriverEvents } from '../../../hooks/use-driver-events';

interface RideWaypointRow {
  id: string;
  sequence: number;
  address: string;
  latitude: number;
  longitude: number;
}

interface AvailableRideRequest {
  id: string;
  tripId?: string | null;
  status: string;
  pickupAddress?: string;
  dropoffAddress?: string;
  estimatedFare?: string | number;
  handoffExpiresAt?: string | null;
  scheduledAt?: string | null;
  guestName?: string | null;
  surgeMultiplier?: string | null;
  waypoints?: RideWaypointRow[];
}

interface ActivePartnerTrip {
  id: string;
  rideRequestId: string;
  status: string;
  pickupAddress: string;
  dropoffAddress: string;
  pickupLatitude?: number | null;
  pickupLongitude?: number | null;
  dropoffLatitude?: number | null;
  dropoffLongitude?: number | null;
  estimatedFare?: string;
  paymentMethod?: string;
  scheduledAt?: string | null;
  guestName?: string | null;
  guestPhone?: string | null;
  surgeMultiplier?: string | null;
  waitTimeMinutes?: number;
  tollFee?: string | null;
  waypoints?: RideWaypointRow[];
  passenger?: { name: string; phone: string | null } | null;
}

const DRIVER_CANCEL_REASONS = [
  'Passenger not reachable',
  'Vehicle issue',
  'Wrong pickup',
  'Other',
] as const;

export default function DriverRidesScreen() {
  const { showToast } = useToast();
  const [requests, setRequests] = useState<AvailableRideRequest[]>([]);
  const [handoffOffers, setHandoffOffers] = useState<AvailableRideRequest[]>([]);
  const [activeTrip, setActiveTrip] = useState<ActivePartnerTrip | null>(null);
  const [startPin, setStartPin] = useState('');
  const [waitMinutesInput, setWaitMinutesInput] = useState('');
  const [tollFeeInput, setTollFeeInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState<string>(DRIVER_CANCEL_REASONS[0]);
  const [customCancelReason, setCustomCancelReason] = useState('');
  const { pendingCount, isFlushing, flushNow } = useOfflineOutboxStatus();

  const loadRides = useCallback(async () => {
    try {
      const [partnerState, availableList] = await Promise.all([
        mobileDriverApi
          .request<{
            activeTrip: ActivePartnerTrip | null;
            handoffOffers: AvailableRideRequest[];
          }>('/rides/partner/active')
          .catch(() => ({ activeTrip: null, handoffOffers: [] })),
        mobileDriverApi.request<AvailableRideRequest[]>('/rides/available').catch(() => []),
      ]);
      setActiveTrip(partnerState?.activeTrip ?? null);
      if (partnerState?.activeTrip) {
        if (partnerState.activeTrip.waitTimeMinutes) {
          setWaitMinutesInput(String(partnerState.activeTrip.waitTimeMinutes));
        }
        if (Number.parseFloat(partnerState.activeTrip.tollFee ?? '0') > 0) {
          setTollFeeInput(String(partnerState.activeTrip.tollFee));
        }
      }
      setHandoffOffers(partnerState?.handoffOffers ?? []);
      setRequests(availableList);
    } catch (err) {
      showToast({
        title: 'Unable to load ride requests',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    }
  }, [showToast]);

  useEffect(() => {
    setLoading(true);
    void loadRides().finally(() => setLoading(false));
  }, [loadRides]);

  useLivePolling(loadRides, 12_000, true);

  useDriverEvents({
    enabled: true,
    entityTypes: ['ride'],
    onEvent: () => {
      void loadRides();
    },
  });

  const openMaps = (destination: { latitude: number; longitude: number }, label: string) => {
    const coords = `${destination.latitude},${destination.longitude}`;
    const encoded = encodeURIComponent(label);
    const url =
      Platform.OS === 'ios'
        ? `maps:0,0?q=${encoded}@${coords}`
        : `geo:${coords}?q=${coords}(${encoded})`;
    void Linking.openURL(url).catch(() => {
      showToast({ title: 'Unable to open maps', tone: 'danger' });
    });
  };

  const respondHandoff = async (requestId: string, accept: boolean) => {
    setBusyId(requestId);
    try {
      await mobileDriverApi.request(`/rides/${requestId}/handoff-respond`, {
        method: 'POST',
        body: JSON.stringify({ accept }),
      });
      showToast({
        title: accept ? 'Handoff ride accepted' : 'Handoff declined',
        description: accept
          ? 'Enter the passenger 4-digit PIN below to start the ride.'
          : 'Ride returned to the nearby partner pool.',
        tone: accept ? 'success' : 'info',
      });
      await loadRides();
    } catch (err) {
      showToast({
        title: 'Response failed',
        description: err instanceof Error ? err.message : 'Unable to respond to ride offer',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const acceptStandardRide = async (requestId: string) => {
    setBusyId(requestId);
    try {
      await mobileDriverApi.request(`/rides/${requestId}/accept`, { method: 'POST' });
      showToast({ title: 'Ride accepted', tone: 'success' });
      await loadRides();
    } catch (err) {
      showToast({
        title: 'Accept failed',
        description: err instanceof Error ? err.message : 'Unable to accept ride',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleArrived = async () => {
    if (!activeTrip) return;
    setBusyId(activeTrip.id);
    try {
      const res = await executeOrQueueMutation({
        entityType: 'ride',
        entityId: activeTrip.id,
        actionLabel: 'Arrived at Pickup',
        path: `/rides/trips/${activeTrip.id}/arrived`,
        method: 'POST',
      });
      if (res.queued) {
        showToast({
          title: 'Arrival queued offline',
          description: 'Will sync automatically when reconnected.',
          tone: 'warning',
        });
      } else {
        showToast({ title: 'Passenger notified of arrival', tone: 'success' });
        await loadRides();
      }
    } catch (err) {
      showToast({
        title: 'Could not notify arrival',
        description: err instanceof Error ? err.message : 'Unable to update',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleStartTrip = async () => {
    if (!activeTrip || startPin.trim().length !== 4) {
      showToast({
        title: '4-digit PIN required',
        description: 'Ask the passenger for their 4-digit ride start PIN.',
        tone: 'warning',
      });
      return;
    }
    setBusyId(activeTrip.id);
    try {
      const res = await executeOrQueueMutation({
        entityType: 'ride',
        entityId: activeTrip.id,
        actionLabel: 'Start Ride',
        path: `/rides/trips/${activeTrip.id}/start`,
        method: 'POST',
        body: { startPin: startPin.trim() },
      });
      setStartPin('');
      if (res.queued) {
        showToast({
          title: 'Start ride queued offline',
          description: 'Will sync automatically when reconnected.',
          tone: 'warning',
        });
      } else {
        showToast({ title: 'Ride started', tone: 'success' });
        await loadRides();
      }
    } catch (err) {
      showToast({
        title: 'Could not start ride',
        description: err instanceof Error ? err.message : 'Invalid PIN or trip state',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCharges = async () => {
    if (!activeTrip) return;
    const waitingMinutes = waitMinutesInput.trim()
      ? Math.max(0, Math.round(Number.parseFloat(waitMinutesInput) || 0))
      : undefined;
    const tollFee = tollFeeInput.trim()
      ? Math.max(0, Number.parseFloat(tollFeeInput) || 0)
      : undefined;
    if (waitingMinutes === undefined && tollFee === undefined) {
      showToast({ title: 'Enter wait time or toll fee', tone: 'warning' });
      return;
    }
    setBusyId(activeTrip.id);
    try {
      await mobileDriverApi.request(`/rides/trips/${activeTrip.id}/charges`, {
        method: 'POST',
        body: JSON.stringify({ waitingMinutes, tollFee }),
      });
      showToast({ title: 'Trip charges saved', tone: 'success' });
      await loadRides();
    } catch (err) {
      showToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save charges',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteTrip = async () => {
    if (!activeTrip) return;
    const waitingMinutes = waitMinutesInput.trim()
      ? Math.max(0, Math.round(Number.parseFloat(waitMinutesInput) || 0))
      : undefined;
    const tollFee = tollFeeInput.trim()
      ? Math.max(0, Number.parseFloat(tollFeeInput) || 0)
      : undefined;
    setBusyId(activeTrip.id);
    try {
      const res = await executeOrQueueMutation({
        entityType: 'ride',
        entityId: activeTrip.id,
        actionLabel: 'Complete Ride',
        path: `/rides/trips/${activeTrip.id}/complete`,
        method: 'POST',
        body: {
          ...(waitingMinutes !== undefined ? { waitingMinutes } : {}),
          ...(tollFee !== undefined ? { tollFee } : {}),
          ...(activeTrip.paymentMethod?.toLowerCase() === 'cash'
            ? { cashCollected: true }
            : {}),
        },
      });
      if (res.queued) {
        showToast({
          title: 'Completion queued offline',
          description: 'Will sync automatically when reconnected.',
          tone: 'warning',
        });
      } else {
        showToast({ title: 'Ride completed', tone: 'success' });
        await loadRides();
      }
    } catch (err) {
      showToast({
        title: 'Could not complete ride',
        description: err instanceof Error ? err.message : 'Unable to complete trip',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const performCancelTrip = async (reason: string) => {
    if (!activeTrip) return;
    setBusyId(activeTrip.id);
    try {
      const res = await executeOrQueueMutation({
        entityType: 'ride',
        entityId: activeTrip.id,
        actionLabel: 'Cancel Ride',
        path: `/rides/trips/${activeTrip.id}/cancel`,
        method: 'POST',
        body: { reason },
      });
      setCancelSheetOpen(false);
      setCustomCancelReason('');
      if (res.queued) {
        showToast({
          title: 'Cancellation queued offline',
          description: 'Will sync automatically when reconnected.',
          tone: 'warning',
        });
      } else {
        showToast({ title: 'Ride cancelled', tone: 'info' });
        await loadRides();
      }
    } catch (err) {
      showToast({
        title: 'Cancel failed',
        description: err instanceof Error ? err.message : 'Unable to cancel ride',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancelTrip = () => {
    if (!activeTrip) return;
    const resolvedReason =
      cancelReason === 'Other' ? customCancelReason.trim() || 'Other' : cancelReason;

    Alert.alert('Cancel this ride?', `Reason: ${resolvedReason}`, [
      { text: 'Keep Ride', style: 'cancel' },
      {
        text: 'Cancel Ride',
        style: 'destructive',
        onPress: () => void performCancelTrip(resolvedReason),
      },
    ]);
  };

  const handleSos = async () => {
    if (!activeTrip) return;
    setBusyId(activeTrip.id);
    try {
      await mobileDriverApi.request(`/rides/trips/${activeTrip.id}/safety-event`, {
        method: 'POST',
        body: JSON.stringify({
          eventType: 'sos',
          notes: 'Driver triggered emergency SOS alert',
        }),
      });
      showToast({
        title: 'SOS Alert Sent',
        description: `${mobileAppName} Safety Team has been notified.`,
        tone: 'danger',
      });
    } catch (err) {
      showToast({
        title: 'SOS failed',
        description: err instanceof Error ? err.message : 'Please call emergency services directly',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  const tripStarted = activeTrip?.status === 'in_progress';
  const navLat = tripStarted ? activeTrip?.dropoffLatitude : activeTrip?.pickupLatitude;
  const navLng = tripStarted ? activeTrip?.dropoffLongitude : activeTrip?.pickupLongitude;
  const hasNavCoords = Boolean(navLat && navLng);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadRides();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader roleLabel="PARTNER" subtitle="RIDES & 3-MIN HANDOFF OFFERS" />

      {pendingCount > 0 ? (
        <Card className="rounded-2xl border border-warning/40 bg-warning/10 p-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-xs font-semibold text-foreground">
              {pendingCount} offline ride update{pendingCount > 1 ? 's' : ''} queued
            </Text>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={isFlushing}
              onPress={() => void flushNow()}
            >
              <Button.Label>{isFlushing ? 'Syncing...' : 'Sync Now'}</Button.Label>
            </Button>
          </View>
        </Card>
      ) : null}

      {activeTrip ? (
        <Card className="rounded-3xl border-2 border-accent bg-surface p-4">
          <View className="gap-3">
            <Text className="text-base font-bold text-foreground">
              {tripStarted
                ? 'Trip In Progress'
                : activeTrip.status === 'partner_arrived'
                  ? 'Arrived — Verify Passenger PIN'
                  : 'Heading to Pickup'}
            </Text>
            {activeTrip.guestName ||
            activeTrip.scheduledAt ||
            (activeTrip.waypoints && activeTrip.waypoints.length > 0) ||
            Number.parseFloat(activeTrip.surgeMultiplier ?? '1') > 1 ? (
              <View className="flex-row flex-wrap gap-1.5">
                {activeTrip.guestName ? (
                  <Chip size="sm" variant="secondary" color="accent">
                    <Chip.Label>Guest: {activeTrip.guestName}</Chip.Label>
                  </Chip>
                ) : null}
                {activeTrip.scheduledAt ? (
                  <Chip size="sm" variant="secondary">
                    <Chip.Label>
                      Scheduled: {new Date(activeTrip.scheduledAt).toLocaleString()}
                    </Chip.Label>
                  </Chip>
                ) : null}
                {activeTrip.waypoints && activeTrip.waypoints.length > 0 ? (
                  <Chip size="sm" variant="secondary">
                    <Chip.Label>{activeTrip.waypoints.length} Extra Stop(s)</Chip.Label>
                  </Chip>
                ) : null}
                {Number.parseFloat(activeTrip.surgeMultiplier ?? '1') > 1 ? (
                  <Chip size="sm" variant="secondary" color="warning">
                    <Chip.Label>{Number(activeTrip.surgeMultiplier).toFixed(2)}x Surge</Chip.Label>
                  </Chip>
                ) : null}
              </View>
            ) : null}
            <Text className="text-xs text-muted">Pickup: {activeTrip.pickupAddress}</Text>
            {activeTrip.waypoints && activeTrip.waypoints.length > 0 ? (
              <View className="gap-1 rounded-2xl border border-border bg-background p-2.5">
                {activeTrip.waypoints.map((wp) => (
                  <Text key={wp.id} className="text-xs text-foreground">
                    Stop {wp.sequence}: {wp.address}
                  </Text>
                ))}
              </View>
            ) : null}
            <Text className="text-xs text-muted">
              Dropoff: {activeTrip.dropoffAddress}
              {activeTrip.estimatedFare ? ` • Est. ₹${activeTrip.estimatedFare}` : ''}
            </Text>
            {activeTrip.pickupLatitude && activeTrip.pickupLongitude ? (
              <MapPreview
                point={{
                  latitude: activeTrip.pickupLatitude,
                  longitude: activeTrip.pickupLongitude,
                }}
                secondaryPoint={
                  activeTrip.dropoffLatitude && activeTrip.dropoffLongitude
                    ? {
                        latitude: activeTrip.dropoffLatitude,
                        longitude: activeTrip.dropoffLongitude,
                      }
                    : null
                }
                label="Pickup"
                secondaryLabel="Dropoff"
                stops={
                  activeTrip.waypoints && activeTrip.waypoints.length > 0
                    ? [
                        {
                          id: 'pickup',
                          label: activeTrip.pickupAddress,
                          latitude: activeTrip.pickupLatitude,
                          longitude: activeTrip.pickupLongitude,
                          sequence: 0,
                          kind: 'pickup',
                        },
                        ...activeTrip.waypoints.map((wp) => ({
                          id: wp.id,
                          label: wp.address,
                          latitude: wp.latitude,
                          longitude: wp.longitude,
                          sequence: wp.sequence,
                          kind: 'stop' as const,
                        })),
                        ...(activeTrip.dropoffLatitude && activeTrip.dropoffLongitude
                          ? [
                              {
                                id: 'dropoff',
                                label: activeTrip.dropoffAddress,
                                latitude: activeTrip.dropoffLatitude,
                                longitude: activeTrip.dropoffLongitude,
                                sequence: activeTrip.waypoints.length + 1,
                                kind: 'dropoff' as const,
                              },
                            ]
                          : []),
                      ]
                    : undefined
                }
                compact
              />
            ) : null}
            {activeTrip.passenger ? (
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-medium text-foreground">
                  Passenger: {activeTrip.passenger.name}
                </Text>
                {activeTrip.passenger.phone ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="rounded-full"
                    onPress={() => void Linking.openURL(`tel:${activeTrip.passenger!.phone}`)}
                  >
                    <Button.Label>Call</Button.Label>
                  </Button>
                ) : null}
              </View>
            ) : null}

            {hasNavCoords ? (
              <NavigateButton
                destination={{ latitude: Number(navLat), longitude: Number(navLng) }}
                label={tripStarted ? 'Navigate to Dropoff' : 'Navigate to Pickup'}
                onPress={(dest) => openMaps(dest, tripStarted ? 'Ride Dropoff' : 'Ride Pickup')}
              />
            ) : null}

            {!tripStarted ? (
              <>
                {activeTrip.status !== 'partner_arrived' ? (
                  <Button
                    variant="secondary"
                    className="rounded-full"
                    isDisabled={busyId === activeTrip.id}
                    onPress={() => void handleArrived()}
                  >
                    <Button.Label>Arrived at Pickup</Button.Label>
                  </Button>
                ) : null}
                <Input
                  value={startPin}
                  onChangeText={setStartPin}
                  keyboardType="numeric"
                  maxLength={4}
                  placeholder="Enter 4-digit start PIN"
                />
                <Button
                  className="rounded-full"
                  isDisabled={busyId === activeTrip.id}
                  onPress={() => void handleStartTrip()}
                >
                  <Button.Label>Start Ride</Button.Label>
                </Button>
                <Button
                  variant="danger-soft"
                  className="rounded-full"
                  isDisabled={busyId === activeTrip.id}
                  onPress={() => {
                    setCancelReason(DRIVER_CANCEL_REASONS[0]);
                    setCustomCancelReason('');
                    setCancelSheetOpen(true);
                  }}
                >
                  <Button.Label>Cancel Ride</Button.Label>
                </Button>
              </>
            ) : (
              <>
                <View className="gap-2 rounded-2xl border border-border bg-background p-3">
                  <Text className="text-xs font-bold text-foreground">
                    Extra Charges (Optional)
                  </Text>
                  <View className="flex-row gap-2">
                    <Input
                      value={waitMinutesInput}
                      onChangeText={setWaitMinutesInput}
                      keyboardType="numeric"
                      placeholder="Wait min"
                      className="flex-1"
                    />
                    <Input
                      value={tollFeeInput}
                      onChangeText={setTollFeeInput}
                      keyboardType="numeric"
                      placeholder="Toll ₹"
                      className="flex-1"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={busyId === activeTrip.id}
                      onPress={() => void handleSaveCharges()}
                    >
                      <Button.Label>Save</Button.Label>
                    </Button>
                  </View>
                </View>
                <Button
                  className="rounded-full"
                  isDisabled={busyId === activeTrip.id}
                  onPress={() => void handleCompleteTrip()}
                >
                  <Button.Label>Complete Ride</Button.Label>
                </Button>
                <Button
                  variant="danger-soft"
                  className="rounded-full"
                  isDisabled={busyId === activeTrip.id}
                  onPress={() => void handleSos()}
                >
                  <Button.Label>Emergency SOS</Button.Label>
                </Button>
              </>
            )}
          </View>
        </Card>
      ) : null}

      {handoffOffers.map((offer) => (
        <RideHandoffBanner
          key={offer.id}
          mode="driver"
          expiresAt={offer.handoffExpiresAt as string}
          dropoffLabel={offer.dropoffAddress}
          estimatedFare={offer.estimatedFare}
          isSubmitting={busyId === offer.id}
          onPrimaryAction={() => void respondHandoff(offer.id, true)}
          onDecline={() => void respondHandoff(offer.id, false)}
        />
      ))}

      <Text className="text-base font-bold text-foreground">Available Ride Requests</Text>
      {requests.length === 0 ? (
        <AppEmptyState
          title="No nearby ride requests"
          description="Pull down to refresh or complete a delivery to unlock 3-minute ride handoffs."
        />
      ) : (
        requests.map((req) => (
          <Card key={req.id} className="rounded-3xl border border-border bg-surface p-4">
            <View className="gap-2">
              {req.guestName ||
              req.scheduledAt ||
              (req.waypoints && req.waypoints.length > 0) ||
              Number.parseFloat(req.surgeMultiplier ?? '1') > 1 ? (
                <View className="flex-row flex-wrap gap-1.5">
                  {req.guestName ? (
                    <Chip size="sm" variant="secondary" color="accent">
                      <Chip.Label>Guest Ride</Chip.Label>
                    </Chip>
                  ) : null}
                  {req.scheduledAt ? (
                    <Chip size="sm" variant="secondary">
                      <Chip.Label>
                        Scheduled: {new Date(req.scheduledAt).toLocaleString()}
                      </Chip.Label>
                    </Chip>
                  ) : null}
                  {req.waypoints && req.waypoints.length > 0 ? (
                    <Chip size="sm" variant="secondary">
                      <Chip.Label>{req.waypoints.length} Stop(s)</Chip.Label>
                    </Chip>
                  ) : null}
                  {Number.parseFloat(req.surgeMultiplier ?? '1') > 1 ? (
                    <Chip size="sm" variant="secondary" color="warning">
                      <Chip.Label>{Number(req.surgeMultiplier).toFixed(2)}x Surge</Chip.Label>
                    </Chip>
                  ) : null}
                </View>
              ) : null}
              <Text className="text-sm font-bold text-foreground">
                Pickup: {req.pickupAddress ?? 'Nearby'}
              </Text>
              {req.waypoints && req.waypoints.length > 0 ? (
                <Text className="text-xs text-muted">
                  Stops: {req.waypoints.map((w) => w.address).join(' → ')}
                </Text>
              ) : null}
              <Text className="text-xs text-muted">
                Dropoff: {req.dropoffAddress ?? 'Destination'}
                {req.estimatedFare !== undefined && req.estimatedFare !== null
                  ? ` • Est. ₹${req.estimatedFare}`
                  : ''}
              </Text>
              <Button
                className="mt-1 rounded-full"
                isDisabled={busyId === req.id || Boolean(activeTrip)}
                onPress={() => void acceptStandardRide(req.id)}
              >
                <Button.Label>{busyId === req.id ? 'Accepting...' : 'Accept Ride'}</Button.Label>
              </Button>
            </View>
          </Card>
        ))
      )}

      <BottomSheet
        visible={cancelSheetOpen}
        title="Why are you cancelling?"
        onClose={() => {
          if (busyId !== activeTrip?.id) setCancelSheetOpen(false);
        }}
      >
        <View className="gap-3">
          <View className="gap-2">
            {DRIVER_CANCEL_REASONS.map((reason) => {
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
              isDisabled={busyId === activeTrip?.id}
              onPress={() => setCancelSheetOpen(false)}
              className="flex-1 rounded-full"
            >
              <Button.Label>Keep Ride</Button.Label>
            </Button>
            <Button
              variant="danger"
              isDisabled={busyId === activeTrip?.id}
              onPress={handleConfirmCancelTrip}
              className="flex-1 rounded-full"
            >
              <Button.Label>
                {busyId === activeTrip?.id ? 'Cancelling...' : 'Continue'}
              </Button.Label>
            </Button>
          </View>
        </View>
      </BottomSheet>
    </ScrollView>
  );
}
