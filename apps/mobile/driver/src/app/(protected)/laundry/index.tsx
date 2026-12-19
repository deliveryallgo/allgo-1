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
import { Button, Card } from 'heroui-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AppEmptyState,
  BrandHeader,
  SegmentedControl,
  StatusBadge,
  useLivePolling,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../lib/auth';
import {
  getTrackedLaundryLegs,
  trackLaundryLeg,
  untrackLaundryLeg,
  type LaundryLegType,
  type TrackedLaundryLeg,
} from '../../../lib/active-laundry-legs';
import { useOfflineOutboxStatus } from '../../../lib/offline-outbox';
import { useDriverEvents } from '../../../hooks/use-driver-events';
import { useSession } from '../../../store/session';

interface AvailableLaundryLeg {
  id: string;
  leg: LaundryLegType;
  status: string;
  storeId: string;
  storeName: string;
  storeAddress: string | null;
  storeLatitude: number | null;
  storeLongitude: number | null;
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
  totalAmount: string;
  adjustedTotalAmount?: string | null;
  garmentTagCode?: string | null;
  createdAt: string;
}

interface ActiveLaundryLegView {
  bookingId: string;
  leg: LaundryLegType;
  status: string;
  storeName: string | null;
  storeAddress: string | null;
  pickupAddress: string;
  pickupDate: string;
  pickupSlot: string;
  deliveryDate: string;
  deliverySlot: string;
  totalAmount: string;
  adjustedTotalAmount?: string | null;
  garmentTagCode?: string | null;
}

type LaundryTab = 'all' | 'active' | 'available';

function isLegStillActive(status: string, leg: LaundryLegType): boolean {
  return leg === 'pickup' ? status === 'pickup_assigned' : status === 'out_for_delivery';
}

export default function DriverLaundryDispatchScreen() {
  const { showToast } = useToast();
  const { identity } = useSession();
  const { pendingCount, isFlushing, flushNow } = useOfflineOutboxStatus();
  const [selectedTab, setSelectedTab] = useState<LaundryTab>('all');
  const [activeLegs, setActiveLegs] = useState<ActiveLaundryLegView[]>([]);
  const [availableLegs, setAvailableLegs] = useState<AvailableLaundryLeg[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadLaundryLegs = useCallback(async () => {
    setLoadError(null);
    try {
      const [availableRes, tracked] = await Promise.all([
        mobileDriverApi.request<AvailableLaundryLeg[]>('/laundry/driver/available'),
        getTrackedLaundryLegs(),
      ]);

      const resolvedActive: ActiveLaundryLegView[] = [];
      if (tracked.length > 0) {
        const checks = await Promise.allSettled(
          tracked.map(async (item: TrackedLaundryLeg) => {
            const booking = await mobileDriverApi.request<{
              id: string;
              status: string;
              pickupAddress: string;
              pickupDate: string;
              pickupSlot: string;
              deliveryDate: string;
              deliverySlot: string;
              totalAmount: string;
              adjustedTotalAmount?: string | null;
              garmentTagCode?: string | null;
            }>(`/laundry/bookings/${item.bookingId}`);
            return { item, booking };
          }),
        );

        const untrackPromises: Promise<void>[] = [];
        for (let i = 0; i < checks.length; i += 1) {
          const outcome = checks[i];
          const trackedItem = tracked[i];
          if (!outcome || !trackedItem) continue;
          if (outcome.status === 'fulfilled') {
            const { item, booking } = outcome.value;
            if (isLegStillActive(booking.status, item.leg)) {
              resolvedActive.push({
                bookingId: booking.id,
                leg: item.leg,
                status: booking.status,
                storeName: item.storeName ?? null,
                storeAddress: item.storeAddress ?? null,
                pickupAddress: booking.pickupAddress,
                pickupDate: booking.pickupDate,
                pickupSlot: booking.pickupSlot,
                deliveryDate: booking.deliveryDate,
                deliverySlot: booking.deliverySlot,
                totalAmount: booking.totalAmount,
                adjustedTotalAmount: booking.adjustedTotalAmount,
                garmentTagCode: booking.garmentTagCode,
              });
            } else {
              untrackPromises.push(untrackLaundryLeg(item.bookingId, item.leg));
            }
          }
        }
        if (untrackPromises.length > 0) {
          await Promise.all(untrackPromises);
        }
      }

      setActiveLegs(resolvedActive);
      setAvailableLegs(Array.isArray(availableRes) ? availableRes : []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load laundry dispatch');
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void loadLaundryLegs().finally(() => setLoading(false));
  }, [loadLaundryLegs]);

  useLivePolling(loadLaundryLegs, 15_000, true);

  const streamState = useDriverEvents({
    enabled: true,
    entityTypes: ['laundry'],
    onEvent: (event) => {
      const partnerId = identity?.mobilityPartner?.id;
      const eventPartnerId = event.payload?.['partnerId'];
      const eventLeg = event.payload?.['leg'];
      if (
        event.eventType === 'laundry.driver_assigned' &&
        partnerId &&
        eventPartnerId === partnerId &&
        (eventLeg === 'pickup' || eventLeg === 'delivery')
      ) {
        void trackLaundryLeg({
          bookingId: event.entityId,
          leg: eventLeg,
          acceptedAt: event.occurredAt,
        }).then(() => loadLaundryLegs());
        return;
      }
      void loadLaundryLegs();
    },
  });

  const handleAcceptLeg = async (item: AvailableLaundryLeg) => {
    const key = `${item.id}:${item.leg}`;
    setBusyKey(key);
    try {
      await mobileDriverApi.request(`/laundry/bookings/${item.id}/driver/${item.leg}/accept`, {
        method: 'POST',
      });
      await trackLaundryLeg({
        bookingId: item.id,
        leg: item.leg,
        storeName: item.storeName,
        storeAddress: item.storeAddress,
        storeLatitude: item.storeLatitude,
        storeLongitude: item.storeLongitude,
        acceptedAt: new Date().toISOString(),
      });
      showToast({
        title: item.leg === 'pickup' ? 'Pickup leg accepted' : 'Return delivery accepted',
        description: `Navigate to ${item.leg === 'pickup' ? 'customer pickup' : item.storeName}.`,
        tone: 'success',
      });
      router.push(`/laundry/${item.id}?leg=${item.leg}` as never);
    } catch (err) {
      showToast({
        title: 'Unable to accept leg',
        description: err instanceof Error ? err.message : 'This leg may have been claimed.',
        tone: 'danger',
      });
      await loadLaundryLegs();
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  const showActive = selectedTab === 'all' || selectedTab === 'active';
  const showAvailable = selectedTab === 'all' || selectedTab === 'available';

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadLaundryLegs();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader
        roleLabel="PARTNER"
        subtitle="LAUNDRY PICKUP & RETURN DISPATCH"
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
              {pendingCount} offline update{pendingCount > 1 ? 's' : ''} waiting to sync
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

      <SegmentedControl
        options={[
          { value: 'all', label: `All (${activeLegs.length + availableLegs.length})` },
          { value: 'active', label: `Active (${activeLegs.length})` },
          { value: 'available', label: `Available (${availableLegs.length})` },
        ]}
        value={selectedTab}
        onChange={setSelectedTab}
      />

      {loadError ? (
        <Card className="items-center gap-3 rounded-3xl border border-danger/30 bg-surface p-5">
          <Text className="text-center text-sm text-danger">{loadError}</Text>
          <Button size="sm" onPress={() => void loadLaundryLegs()}>
            <Button.Label>Try Again</Button.Label>
          </Button>
        </Card>
      ) : null}

      {showActive ? (
        <View className="gap-3">
          <Text className="text-base font-bold text-foreground">Active Laundry Legs</Text>
          {activeLegs.length === 0 ? (
            <AppEmptyState
              title="No active laundry legs"
              description="Accept an available pickup or return leg below to start."
            />
          ) : (
            activeLegs.map((item) => (
              <Card
                key={`${item.bookingId}:${item.leg}`}
                className="gap-3 rounded-3xl border-2 border-accent bg-surface p-4"
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-row items-center gap-2">
                    <Ionicons
                      name={item.leg === 'pickup' ? 'shirt-outline' : 'arrow-undo-outline'}
                      size={18}
                      color="#2563EB"
                    />
                    <Text className="text-sm font-bold text-foreground">
                      {item.leg === 'pickup' ? 'Customer Pickup Leg' : 'Return Delivery Leg'}
                    </Text>
                  </View>
                  <StatusBadge kind="order" status={item.status} />
                </View>
                {item.storeName ? (
                  <Text className="text-xs font-semibold text-foreground">
                    Laundry Hub: {item.storeName}
                  </Text>
                ) : null}
                <Text className="text-xs text-muted">Address: {item.pickupAddress}</Text>
                <Text className="text-xs text-muted">
                  Slot:{' '}
                  {item.leg === 'pickup'
                    ? `${item.pickupDate} · ${item.pickupSlot}`
                    : `${item.deliveryDate} · ${item.deliverySlot}`}
                </Text>
                {item.garmentTagCode ? (
                  <Text className="text-xs font-medium text-accent">
                    Tag: {item.garmentTagCode}
                  </Text>
                ) : null}
                <Button
                  className="rounded-full"
                  onPress={() => router.push(`/laundry/${item.bookingId}?leg=${item.leg}` as never)}
                >
                  <Button.Label>Open Leg Details</Button.Label>
                </Button>
              </Card>
            ))
          )}
        </View>
      ) : null}

      {showAvailable ? (
        <View className="gap-3">
          <Text className="text-base font-bold text-foreground">Available Laundry Legs</Text>
          {availableLegs.length === 0 ? (
            <AppEmptyState
              title="No laundry legs waiting"
              description="New pickup and return delivery legs will appear here automatically."
            />
          ) : (
            availableLegs.map((item) => {
              const key = `${item.id}:${item.leg}`;
              const amount = item.adjustedTotalAmount ?? item.totalAmount;
              return (
                <Card key={key} className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-2">
                      <Ionicons
                        name={item.leg === 'pickup' ? 'bag-handle-outline' : 'car-outline'}
                        size={18}
                        color="#FF7A2F"
                      />
                      <Text className="text-sm font-bold text-foreground">
                        {item.leg === 'pickup' ? 'Pickup from Customer' : 'Return to Customer'}
                      </Text>
                    </View>
                    <Text className="text-xs font-bold text-accent">
                      ₹{Number(amount).toFixed(2)}
                    </Text>
                  </View>

                  <Text className="text-xs font-semibold text-foreground">
                    {item.storeName}
                    {item.storeAddress ? ` · ${item.storeAddress}` : ''}
                  </Text>
                  <Text className="text-xs text-muted">Customer: {item.pickupAddress}</Text>
                  <Text className="text-xs text-muted">
                    Window:{' '}
                    {item.leg === 'pickup'
                      ? `${item.pickupDate} (${item.pickupSlot})`
                      : `${item.deliveryDate} (${item.deliverySlot})`}
                  </Text>
                  {item.instructions ? (
                    <Text className="text-xs text-muted">Note: {item.instructions}</Text>
                  ) : null}

                  <View className="flex-row gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="rounded-full"
                      onPress={() => router.push(`/laundry/${item.id}?leg=${item.leg}` as never)}
                    >
                      <Button.Label>Inspect</Button.Label>
                    </Button>
                    <Button
                      size="sm"
                      className="flex-1 rounded-full"
                      isDisabled={busyKey === key}
                      onPress={() => void handleAcceptLeg(item)}
                    >
                      <Button.Label>
                        {busyKey === key
                          ? 'Accepting...'
                          : item.leg === 'pickup'
                            ? 'Accept Pickup Leg'
                            : 'Accept Return Leg'}
                      </Button.Label>
                    </Button>
                  </View>
                </Card>
              );
            })
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}
