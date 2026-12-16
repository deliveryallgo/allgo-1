import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Button, Card, Chip, Input } from 'heroui-native';
import { AppEmptyState, BrandHeader, SegmentedControl, useToast } from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface LaundryService {
  id: string;
  name: string;
  pricePerKg?: number | string | null;
  pricePerItem?: number | string | null;
  isAvailable?: boolean;
}

interface LaundryBooking {
  id: string;
  bookingNumber?: string | null;
  customerName?: string | null;
  status: string;
  totalAmount?: number | string | null;
  pickupTimeSlot?: string | null;
  createdAt?: string;
}

type LaundryTab = 'bookings' | 'services';

const NEXT_STATUS_MAP: Record<string, { next: string; label: string } | undefined> = {
  accepted: { next: 'washing', label: 'Start Washing' },
  picked_up: { next: 'washing', label: 'Start Washing' },
  washing: { next: 'ironing', label: 'Start Ironing' },
  ironing: { next: 'ready', label: 'Mark Ready' },
};

export default function MerchantLaundryScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [activeTab, setActiveTab] = useState<LaundryTab>('bookings');
  const [shopId, setShopId] = useState<string | null>(null);
  const [bookings, setBookings] = useState<LaundryBooking[]>([]);
  const [services, setServices] = useState<LaundryService[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const [serviceName, setServiceName] = useState('');
  const [servicePrice, setServicePrice] = useState('');
  const [creatingService, setCreatingService] = useState(false);

  const resolveShopId = useCallback(async () => {
    if (shopId) return shopId;
    const me = identity ?? (await refreshIdentity());
    const membership = me?.merchantMemberships[0] as
      | { storeId?: string; merchantAccountId?: string; merchantId?: string }
      | undefined;
    let sid = membership?.storeId ?? null;
    if (!sid) {
      const accountId = membership?.merchantAccountId ?? membership?.merchantId;
      if (accountId) {
        const stores = await mobileMerchantApi.request<Array<{ id: string }>>(
          `/merchants/${accountId}/stores`,
        );
        sid = stores[0]?.id ?? null;
      }
    }
    setShopId(sid);
    return sid;
  }, [identity, refreshIdentity, shopId]);

  const loadLaundryData = useCallback(async () => {
    setLoadError(null);
    try {
      const sid = await resolveShopId();
      if (!sid) {
        setBookings([]);
        setServices([]);
        return;
      }
      const [bookingRows, serviceRows] = await Promise.all([
        mobileMerchantApi.request<LaundryBooking[]>(`/laundry/shops/${sid}/bookings`),
        mobileMerchantApi.request<LaundryService[]>(`/laundry/shops/${sid}/services`),
      ]);
      setBookings(bookingRows);
      setServices(serviceRows);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load laundry data';
      setLoadError(message);
      showToast({ title: 'Laundry unavailable', description: message, tone: 'danger' });
    }
  }, [resolveShopId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadLaundryData().finally(() => setLoading(false));
  }, [loadLaundryData]);

  const updateBookingStatus = async (bookingId: string, status: string) => {
    setUpdatingId(bookingId);
    try {
      await mobileMerchantApi.request(`/laundry/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      showToast({ title: `Booking updated to ${status}`, tone: 'success' });
      await loadLaundryData();
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to update booking status',
        tone: 'danger',
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCreateService = async () => {
    if (!shopId || !serviceName.trim()) return;
    setCreatingService(true);
    try {
      const parsedPrice = Number.parseFloat(servicePrice);
      await mobileMerchantApi.request(`/laundry/shops/${shopId}/services`, {
        method: 'POST',
        body: JSON.stringify({
          name: serviceName.trim(),
          pricePerKg: Number.isFinite(parsedPrice) ? parsedPrice : undefined,
        }),
      });
      setServiceName('');
      setServicePrice('');
      showToast({ title: 'Laundry service added', tone: 'success' });
      await loadLaundryData();
    } catch (err) {
      showToast({
        title: 'Create failed',
        description: err instanceof Error ? err.message : 'Unable to add laundry service',
        tone: 'danger',
      });
    } finally {
      setCreatingService(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (loadError && bookings.length === 0 && services.length === 0) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Laundry unavailable"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadLaundryData().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            try {
              await loadLaundryData();
            } finally {
              setRefreshing(false);
            }
          }}
        />
      }
    >
      <BrandHeader roleLabel="MERVHAT Laundry" subtitle="SERVICES & BOOKING WORKFLOW" />

      <SegmentedControl
        options={[
          { label: `Bookings (${bookings.length})`, value: 'bookings' },
          { label: `Services (${services.length})`, value: 'services' },
        ]}
        value={activeTab}
        onChange={(value) => setActiveTab(value as LaundryTab)}
      />

      {activeTab === 'bookings' ? (
        bookings.length === 0 ? (
          <AppEmptyState
            title="No laundry bookings"
            description="Incoming laundry pickup and wash bookings will appear here."
          />
        ) : (
          <View className="gap-3">
            {bookings.map((booking) => {
              const nextAction = NEXT_STATUS_MAP[booking.status];
              const isBusy = updatingId === booking.id;
              return (
                <Card key={booking.id} className="gap-3 rounded-3xl border border-border bg-surface p-4">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-bold text-foreground">
                      {booking.bookingNumber ?? `Booking #${booking.id.slice(0, 8)}`}
                    </Text>
                    <Chip size="sm" variant="soft">
                      <Chip.Label>{booking.status.replaceAll('_', ' ')}</Chip.Label>
                    </Chip>
                  </View>
                  {booking.customerName ? (
                    <Text className="text-sm text-muted">Customer: {booking.customerName}</Text>
                  ) : null}
                  {booking.pickupTimeSlot ? (
                    <Text className="text-xs text-muted">Pickup: {booking.pickupTimeSlot}</Text>
                  ) : null}

                  {booking.status === 'pending' ? (
                    <View className="flex-row gap-2">
                      <Button
                        className="flex-1"
                        isDisabled={isBusy}
                        onPress={() => void updateBookingStatus(booking.id, 'accepted')}
                      >
                        <Button.Label>Accept</Button.Label>
                      </Button>
                      <Button
                        className="flex-1"
                        variant="secondary"
                        isDisabled={isBusy}
                        onPress={() => void updateBookingStatus(booking.id, 'cancelled')}
                      >
                        <Button.Label>Reject</Button.Label>
                      </Button>
                    </View>
                  ) : nextAction ? (
                    <Button
                      isDisabled={isBusy}
                      onPress={() => void updateBookingStatus(booking.id, nextAction.next)}
                    >
                      <Button.Label>{nextAction.label}</Button.Label>
                    </Button>
                  ) : null}
                </Card>
              );
            })}
          </View>
        )
      ) : (
        <View className="gap-4">
          <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
            <Text className="text-base font-bold text-foreground">Add Laundry Service</Text>
            <Input
              value={serviceName}
              onChangeText={setServiceName}
              placeholder="Service name (e.g. Wash & Fold)"
            />
            <Input
              value={servicePrice}
              onChangeText={setServicePrice}
              placeholder="Price per kg (INR)"
              keyboardType="decimal-pad"
            />
            <Button
              isDisabled={creatingService || !serviceName.trim() || !shopId}
              onPress={() => void handleCreateService()}
            >
              <Button.Label>{creatingService ? 'Adding…' : 'Add Service'}</Button.Label>
            </Button>
          </Card>

          {services.length === 0 ? (
            <AppEmptyState
              title="No laundry services"
              description="Add your wash, dry-clean, or ironing services above."
            />
          ) : (
            <View className="gap-3">
              {services.map((service) => (
                <Card
                  key={service.id}
                  className="flex-row items-center justify-between rounded-3xl border border-border bg-surface p-4"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="text-sm font-bold text-foreground">{service.name}</Text>
                    {service.pricePerKg !== undefined && service.pricePerKg !== null ? (
                      <Text className="text-xs text-muted">₹{service.pricePerKg} / kg</Text>
                    ) : null}
                  </View>
                  <Chip size="sm" variant="soft">
                    <Chip.Label>{service.isAvailable === false ? 'Paused' : 'Active'}</Chip.Label>
                  </Chip>
                </Card>
              ))}
            </View>
          )}
        </View>
      )}
    </ScrollView>
  );
}
