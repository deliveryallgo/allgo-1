import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Typography } from 'heroui-native';
import { Ionicons } from '@expo/vector-icons';
import type { DeliveryJobSummary } from '@org/types';
import {
  AppEmptyState,
  BrandHeader,
  DutyToggle,
  JobOfferCard,
  useLivePolling,
  useToast,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../lib/auth';
import { getTrackedLaundryLegs } from '../../../lib/active-laundry-legs';
import { useOfflineOutboxStatus } from '../../../lib/offline-outbox';
import { useDriverEvents } from '../../../hooks/use-driver-events';
import { useDriverLocation } from '../../../hooks/use-driver-location';
import { useSession } from '../../../store/session';

export default function DriverHomeScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [isOnline, setIsOnline] = useState(
    Boolean((identity?.mobilityPartner as { isOnline?: boolean } | null)?.isOnline),
  );
  const [jobs, setJobs] = useState<DeliveryJobSummary[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeRideId, setActiveRideId] = useState<string | null>(null);
  const [handoffCount, setHandoffCount] = useState(0);
  const [laundryAvailableCount, setLaundryAvailableCount] = useState(0);
  const [laundryActiveCount, setLaundryActiveCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { locationStatus, accuracy, lastUpdatedAt } = useDriverLocation(isOnline);
  const { pendingCount, isFlushing, flushNow } = useOfflineOutboxStatus();

  const loadJobs = useCallback(async () => {
    setLoadError(null);
    try {
      const [activeDeliveries, rideState, available, laundryAvailable, trackedLaundry] =
        await Promise.all([
          mobileDriverApi.request<Array<{ id: string }>>('/partners/deliveries/active'),
          mobileDriverApi.request<{
            activeTrip: { id: string } | null;
            handoffOffers: unknown[];
          }>('/rides/partner/active'),
          isOnline
            ? mobileDriverApi.request<DeliveryJobSummary[]>('/partners/deliveries/available')
            : Promise.resolve([]),
          isOnline
            ? mobileDriverApi
                .request<Array<{ id: string }>>('/laundry/driver/available')
                .catch(() => [])
            : Promise.resolve([]),
          getTrackedLaundryLegs(),
        ]);
      setActiveJobId(activeDeliveries[0]?.id ?? null);
      setActiveRideId(rideState?.activeTrip?.id ?? null);
      setHandoffCount(rideState?.handoffOffers?.length ?? 0);
      setLaundryAvailableCount(Array.isArray(laundryAvailable) ? laundryAvailable.length : 0);
      setLaundryActiveCount(trackedLaundry.length);
      setJobs(available);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load current offers');
    }
  }, [isOnline]);

  useEffect(() => {
    if (!identity) {
      void (async () => {
        const me = await refreshIdentity();
        const online = Boolean((me?.mobilityPartner as { isOnline?: boolean } | null)?.isOnline);
        setIsOnline(online);
      })();
    }
  }, [identity, refreshIdentity]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useLivePolling(loadJobs, 15_000, isOnline || Boolean(activeJobId) || Boolean(activeRideId));

  const streamState = useDriverEvents({
    enabled: Boolean(identity),
    entityTypes: ['order', 'parcel', 'ride', 'laundry'],
    onEvent: () => {
      void loadJobs();
    },
  });

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadJobs();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader
        roleLabel="PARTNER"
        subtitle="DELIVERIES & INSTANT RIDES"
        rightSlot={
          <View className="flex-row items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1">
            <View
              className={`h-2 w-2 rounded-full ${
                streamState === 'connected'
                  ? 'bg-success'
                  : streamState === 'reconnecting' || streamState === 'connecting'
                    ? 'bg-warning'
                    : 'bg-muted'
              }`}
            />
            <Text className="text-[11px] font-semibold text-muted">
              {streamState === 'connected' ? 'Live' : 'Sync'}
            </Text>
          </View>
        }
      />

      {pendingCount > 0 ? (
        <Card className="rounded-2xl border border-warning/40 bg-warning/10 p-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-xs font-semibold text-foreground">
              {pendingCount} offline status update{pendingCount > 1 ? 's' : ''} queued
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

      <DutyToggle
        isOnline={isOnline}
        onToggle={async (next) => {
          try {
            await mobileDriverApi.request('/partners/availability', {
              method: 'PATCH',
              body: JSON.stringify({ isOnline: next }),
            });
            setIsOnline(next);
            void refreshIdentity();
            showToast({
              title: next ? 'You are online' : 'You are offline',
              tone: 'info',
            });
          } catch (err) {
            showToast({
              title: 'Availability update failed',
              description: err instanceof Error ? err.message : 'Unable to update duty status',
              tone: 'danger',
            });
          }
        }}
      />

      {isOnline ? (
        <Card
          variant="secondary"
          className={
            locationStatus === 'permission_denied' || locationStatus === 'error'
              ? 'gap-1 rounded-2xl border border-danger/30 p-3'
              : 'gap-1 rounded-2xl p-3'
          }
        >
          <Typography
            className={
              locationStatus === 'permission_denied' || locationStatus === 'error'
                ? 'text-xs font-semibold text-danger'
                : 'text-xs font-semibold text-foreground'
            }
          >
            {locationStatus === 'permission_denied'
              ? 'Location permission required'
              : locationStatus === 'error'
                ? 'Location update failed'
                : locationStatus === 'tracking'
                  ? 'GPS tracking active'
                  : 'Starting GPS tracking...'}
          </Typography>
          <Typography className="text-xs text-muted">
            {locationStatus === 'permission_denied'
              ? 'Enable location permissions in device settings to receive nearby offers.'
              : locationStatus === 'error'
                ? 'Unable to report your current position. Retrying on next movement.'
                : lastUpdatedAt
                  ? `Last updated ${lastUpdatedAt.toLocaleTimeString()}${accuracy !== null && accuracy !== undefined ? ` · ±${Math.round(accuracy)}m` : ''}`
                  : 'Waiting for first GPS fix'}
          </Typography>
        </Card>
      ) : null}

      {activeJobId ? (
        <Button className="rounded-full" onPress={() => router.push(`/delivery/${activeJobId}`)}>
          <Button.Label>Resume Active Delivery</Button.Label>
        </Button>
      ) : null}

      <Button
        variant={activeRideId || handoffCount > 0 ? 'primary' : 'secondary'}
        className="rounded-full"
        onPress={() => router.push('/rides')}
      >
        <Button.Label>
          {activeRideId
            ? 'Resume Active Passenger Ride'
            : handoffCount > 0
              ? `Open Rides (${handoffCount} Handoff Offer${handoffCount > 1 ? 's' : ''})`
              : 'Open Rides & 3-Min Handoff Offers'}
        </Button.Label>
      </Button>

      <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-2">
            <Ionicons name="shirt-outline" size={18} color="#2563EB" />
            <Text className="text-sm font-bold text-foreground">Laundry Dispatch</Text>
          </View>
          <Text className="text-xs font-semibold text-accent">
            {laundryActiveCount > 0
              ? `${laundryActiveCount} active`
              : `${laundryAvailableCount} available`}
          </Text>
        </View>
        <Text className="text-xs text-muted">
          Claim garment pickup legs and return deliveries with bag count & photo verification.
        </Text>
        <Button
          size="sm"
          variant={laundryActiveCount > 0 || laundryAvailableCount > 0 ? 'primary' : 'secondary'}
          className="rounded-full"
          onPress={() => router.push('/laundry' as never)}
        >
          <Button.Label>
            {laundryActiveCount > 0
              ? `Open Active Laundry (${laundryActiveCount})`
              : laundryAvailableCount > 0
                ? `View Laundry Legs (${laundryAvailableCount})`
                : 'Open Laundry Dispatch'}
          </Button.Label>
        </Button>
      </Card>

      <View className="flex-row gap-3">
        <Button
          variant="secondary"
          className="flex-1 rounded-full"
          onPress={() => router.push('/notifications')}
        >
          <Button.Label>Notifications</Button.Label>
        </Button>
        <Button
          variant="secondary"
          className="flex-1 rounded-full"
          onPress={() => router.push('/support')}
        >
          <Button.Label>Support</Button.Label>
        </Button>
      </View>

      <Typography className="text-lg font-bold text-foreground">
        Available Delivery Offers
      </Typography>
      {loadError ? (
        <Card
          variant="secondary"
          className="items-center gap-3 rounded-3xl border border-danger/30 p-5"
        >
          <Typography className="text-center text-sm text-danger">{loadError}</Typography>
          <Button size="sm" onPress={() => void loadJobs()}>
            <Button.Label>Try again</Button.Label>
          </Button>
        </Card>
      ) : !isOnline ? (
        <AppEmptyState
          title="You are offline"
          description="Go online to start receiving delivery and ride handoff offers."
        />
      ) : jobs.length === 0 ? (
        <AppEmptyState
          title="No offers right now"
          description="Pull down to refresh for new delivery requests."
        />
      ) : (
        <View className="gap-3">
          {jobs.map((job) => (
            <JobOfferCard
              key={job.id}
              job={job}
              onAccept={async (jobId) => {
                try {
                  await mobileDriverApi.request(`/partners/deliveries/${jobId}/accept`, {
                    method: 'POST',
                  });
                  router.push(`/delivery/${jobId}`);
                } catch (err) {
                  showToast({
                    title: 'Accept failed',
                    description: err instanceof Error ? err.message : 'Unable to accept job',
                    tone: 'danger',
                  });
                }
              }}
              onDecline={(jobId) => {
                setJobs((prev) => prev.filter((j) => j.id !== jobId));
                void mobileDriverApi
                  .request(`/partners/deliveries/${jobId}/decline`, { method: 'POST' })
                  .catch((err: unknown) => {
                    showToast({
                      title: 'Unable to decline offer',
                      description: err instanceof Error ? err.message : 'Please try again.',
                      tone: 'danger',
                    });
                  });
              }}
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}
