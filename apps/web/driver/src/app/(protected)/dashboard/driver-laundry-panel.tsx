'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Chip } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import { AppEmptyState, AppSpinner, MapPreview, appToast, useLiveEvents } from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { API_BASE, driverApi } from '../../../lib/auth';

interface AvailableLaundryLeg {
  id: string;
  storeId: string;
  status: string;
  leg: 'pickup' | 'delivery';
  pickupDate: string;
  pickupSlot: string;
  deliveryDate: string;
  deliverySlot: string;
  pickupAddress: string;
  totalAmount: string;
  adjustedTotalAmount?: string | null;
  garmentTagCode?: string | null;
  storeName: string;
  storeAddress: string | null;
  storeLatitude: number | null;
  storeLongitude: number | null;
}

interface StoredActiveLeg {
  bookingId: string;
  leg: 'pickup' | 'delivery';
  storeName?: string;
}

interface ActiveLaundryBooking {
  id: string;
  leg: 'pickup' | 'delivery';
  storeName?: string;
  status: string;
  pickupAddress: string;
  pickupDate: string;
  pickupSlot: string;
  deliveryDate: string;
  deliverySlot: string;
  garmentTagCode?: string | null;
  totalAmount: string;
  adjustedTotalAmount?: string | null;
}

function getStorageKey(partnerId: string): string {
  return `allgo_driver_laundry_legs_${partnerId}`;
}

export function DriverLaundryPanel({ partnerId }: { partnerId: string }) {
  const [availableLegs, setAvailableLegs] = useState<AvailableLaundryLeg[]>([]);
  const [activeLegs, setActiveLegs] = useState<ActiveLaundryBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadLegs = useCallback(async () => {
    try {
      const avail = await driverApi.get<AvailableLaundryLeg[]>('/laundry/driver/available');
      setAvailableLegs(Array.isArray(avail) ? avail : []);

      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(getStorageKey(partnerId));
        const stored: StoredActiveLeg[] = raw ? (JSON.parse(raw) as StoredActiveLeg[]) : [];
        if (stored.length > 0) {
          const hydrated = await Promise.all(
            stored.map(async (entry) => {
              try {
                const detail = await driverApi.get<ActiveLaundryBooking>(
                  `/laundry/bookings/${entry.bookingId}`,
                );
                const stillActive =
                  (entry.leg === 'pickup' && detail.status === 'pickup_assigned') ||
                  (entry.leg === 'delivery' && detail.status === 'out_for_delivery');
                if (!stillActive) return null;
                return Object.assign({}, detail, {
                  leg: entry.leg,
                  storeName: entry.storeName,
                });
              } catch {
                return null;
              }
            }),
          );
          const valid = hydrated.filter((item) => item !== null);
          setActiveLegs(valid);
          window.localStorage.setItem(
            getStorageKey(partnerId),
            JSON.stringify(
              valid.map((v) => ({ bookingId: v.id, leg: v.leg, storeName: v.storeName })),
            ),
          );
        } else {
          setActiveLegs([]);
        }
      }
    } catch (err) {
      appToast.danger('Laundry legs unavailable', err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  }, [partnerId]);

  useEffect(() => {
    void loadLegs();
  }, [loadLegs]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.DRIVER,
    onEvent: (event) => {
      if (event.entityType === 'laundry') {
        void loadLegs();
      }
    },
  });

  const handleAcceptLeg = async (item: AvailableLaundryLeg) => {
    const key = `${item.id}:${item.leg}`;
    setBusyKey(key);
    try {
      await driverApi.post(`/laundry/bookings/${item.id}/driver/${item.leg}/accept`);
      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(getStorageKey(partnerId));
        const stored: StoredActiveLeg[] = raw ? (JSON.parse(raw) as StoredActiveLeg[]) : [];
        const next = [
          ...stored.filter((s) => !(s.bookingId === item.id && s.leg === item.leg)),
          { bookingId: item.id, leg: item.leg, storeName: item.storeName },
        ];
        window.localStorage.setItem(getStorageKey(partnerId), JSON.stringify(next));
      }
      appToast.success(
        `${item.leg === 'pickup' ? 'Pickup' : 'Return'} leg accepted`,
        `Proceed to ${item.leg === 'pickup' ? item.pickupAddress : item.storeName}.`,
      );
      await loadLegs();
    } catch (err) {
      appToast.danger('Accept failed', err instanceof Error ? err.message : 'Unable to accept leg');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCompleteLeg = async (item: ActiveLaundryBooking) => {
    const key = `${item.id}:${item.leg}`;
    setBusyKey(key);
    try {
      await driverApi.post(`/laundry/bookings/${item.id}/driver/${item.leg}/complete`);
      if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(getStorageKey(partnerId));
        const stored: StoredActiveLeg[] = raw ? (JSON.parse(raw) as StoredActiveLeg[]) : [];
        const next = stored.filter((s) => !(s.bookingId === item.id && s.leg === item.leg));
        window.localStorage.setItem(getStorageKey(partnerId), JSON.stringify(next));
      }
      appToast.success(`${item.leg === 'pickup' ? 'Pickup' : 'Delivery'} leg completed!`);
      await loadLegs();
    } catch (err) {
      appToast.danger(
        'Complete failed',
        err instanceof Error ? err.message : 'Unable to complete leg',
      );
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {activeLegs.length > 0 ? (
        <Card className="rounded-2xl border border-accent/40 bg-surface p-2">
          <Card.Header>
            <Card.Title className="text-lg font-semibold">
              Active Laundry Legs ({activeLegs.length})
            </Card.Title>
          </Card.Header>
          <Card.Content className="divide-y divide-separator">
            {activeLegs.map((item) => (
              <div
                key={`${item.id}-${item.leg}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      #{item.id.slice(0, 8)}
                    </span>
                    <Chip size="sm" color="accent" variant="soft">
                      <span className="uppercase">{item.leg} LEG</span>
                    </Chip>
                    <Chip size="sm" color="default" variant="soft">
                      <span className="capitalize">{item.status.replace(/_/g, ' ')}</span>
                    </Chip>
                  </div>
                  <p className="text-xs text-muted">
                    {item.storeName ? `${item.storeName} · ` : ''}
                    {item.pickupAddress}
                  </p>
                  <p className="text-[11px] text-muted">
                    {item.leg === 'pickup'
                      ? `Pickup: ${item.pickupDate} (${item.pickupSlot})`
                      : `Return: ${item.deliveryDate} (${item.deliverySlot})`}
                    {item.garmentTagCode ? ` · Tag: ${item.garmentTagCode}` : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  isDisabled={busyKey === `${item.id}:${item.leg}`}
                  onPress={() => void handleCompleteLeg(item)}
                >
                  Complete {item.leg === 'pickup' ? 'Pickup' : 'Delivery'} Leg
                </Button>
              </div>
            ))}
          </Card.Content>
        </Card>
      ) : null}

      <Card className="rounded-2xl border border-border bg-surface p-2">
        <Card.Header>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Card.Title className="text-lg font-semibold">
                Available Laundry Pickup &amp; Return Legs ({availableLegs.length})
              </Card.Title>
              <p className="text-xs text-muted">
                Accept customer garment pickups or return deliveries from laundry hubs.
              </p>
            </div>
            <Button size="sm" variant="outline" onPress={() => void loadLegs()}>
              Refresh
            </Button>
          </div>
        </Card.Header>
        <Card.Content>
          {loading ? (
            <AppSpinner label="Loading laundry legs..." />
          ) : availableLegs.length === 0 ? (
            <AppEmptyState
              title="No laundry legs available"
              description="Unassigned pickup and return legs will appear here."
            />
          ) : (
            <div className="divide-y divide-separator">
              {availableLegs.map((item) => {
                const hasStoreCoords =
                  item.storeLatitude !== null &&
                  item.storeLongitude !== null &&
                  (item.storeLatitude !== 0 || item.storeLongitude !== 0);
                return (
                  <div
                    key={`${item.id}-${item.leg}`}
                    className="space-y-3 py-4 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground">
                            #{item.id.slice(0, 8)}
                          </span>
                          <Chip
                            size="sm"
                            color={item.leg === 'pickup' ? 'warning' : 'success'}
                            variant="soft"
                          >
                            <span className="uppercase">{item.leg} LEG</span>
                          </Chip>
                          {item.garmentTagCode ? (
                            <Chip size="sm" variant="soft" color="default">
                              Tag: {item.garmentTagCode}
                            </Chip>
                          ) : null}
                        </div>
                        <p className="text-sm font-medium text-foreground">{item.storeName}</p>
                        <p className="text-xs text-muted">Customer Address: {item.pickupAddress}</p>
                        <p className="text-xs text-muted">
                          {item.leg === 'pickup'
                            ? `Pickup Window: ${item.pickupDate} (${item.pickupSlot})`
                            : `Return Window: ${item.deliveryDate} (${item.deliverySlot})`}
                          {' · '}
                          Order Total:{' '}
                          {formatCurrency(
                            Number(item.adjustedTotalAmount ?? item.totalAmount),
                            'INR',
                          )}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="primary"
                        isDisabled={busyKey === `${item.id}:${item.leg}`}
                        onPress={() => void handleAcceptLeg(item)}
                      >
                        Accept {item.leg === 'pickup' ? 'Pickup' : 'Return'} Leg
                      </Button>
                    </div>
                    {hasStoreCoords ? (
                      <MapPreview
                        point={{
                          latitude: Number(item.storeLatitude),
                          longitude: Number(item.storeLongitude),
                        }}
                        label={item.storeName}
                        statusLabel={item.leg}
                        compact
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
  );
}
