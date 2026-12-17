import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, PressableFeedback } from 'heroui-native';
import { AppEmptyState, BrandHeader, StatusBadge, useToast } from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

interface LaundryShop {
  id: string;
  name: string;
  city?: string | null;
  addressLine1?: string | null;
  ratingAverage?: string | number | null;
}

interface LaundryBooking {
  id: string;
  bookingNumber?: string;
  storeName?: string;
  status: string;
  pickupDate?: string;
  pickupSlot?: string;
  pickupTimeSlot?: string;
  totalAmount?: string | number;
  adjustedTotalAmount?: string | number | null;
  createdAt: string;
}

export default function CustomerLaundryHomeScreen() {
  const { showToast } = useToast();
  const [shops, setShops] = useState<LaundryShop[]>([]);
  const [bookings, setBookings] = useState<LaundryBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [shopsRes, bookingsRes] = await Promise.all([
        mobileCustomerApi.request<LaundryShop[]>('/laundry/shops'),
        mobileCustomerApi.request<LaundryBooking[]>('/laundry/bookings').catch(() => []),
      ]);
      setShops(Array.isArray(shopsRes) ? shopsRes : []);
      setBookings(Array.isArray(bookingsRes) ? bookingsRes : []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load laundry shops';
      setError(msg);
      showToast({ title: 'Laundry load failed', description: msg, tone: 'danger' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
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
          onRefresh={() => {
            setRefreshing(true);
            void loadData();
          }}
        />
      }
    >
      <BrandHeader subtitle="MERVHAT LAUNDRY • WASH, IRON & DRY CLEAN" />

      {error ? (
        <View className="items-center gap-3 rounded-3xl border border-border bg-surface p-6">
          <Text className="text-center text-sm text-danger">{error}</Text>
          <Button size="sm" onPress={() => void loadData()}>
            <Button.Label>Retry</Button.Label>
          </Button>
        </View>
      ) : null}

      <View className="gap-2">
        <Text className="text-base font-bold text-foreground">Laundry Shops</Text>
        {shops.length === 0 ? (
          <AppEmptyState
            title="No laundry shops available"
            description="Check back soon as MERVHAT laundry partners onboard in your area."
          />
        ) : (
          <View className="gap-3">
            {shops.map((shop) => (
              <PressableFeedback
                key={shop.id}
                onPress={() => router.push(`/laundry/${shop.id}` as never)}
              >
                <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="flex-1 text-base font-bold text-foreground">{shop.name}</Text>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="rounded-full"
                      onPress={() => router.push(`/laundry/${shop.id}` as never)}
                    >
                      <Button.Label>Select →</Button.Label>
                    </Button>
                  </View>
                  {shop.addressLine1 || shop.city ? (
                    <Text className="text-xs text-muted">
                      {[shop.addressLine1, shop.city].filter(Boolean).join(', ')}
                    </Text>
                  ) : null}
                </Card>
              </PressableFeedback>
            ))}
          </View>
        )}
      </View>

      <View className="gap-2">
        <Text className="text-base font-bold text-foreground">Your Laundry Bookings</Text>
        {bookings.length === 0 ? (
          <AppEmptyState
            title="No laundry bookings yet"
            description="Pick a laundry shop above to schedule a pickup."
          />
        ) : (
          <View className="gap-3">
            {bookings.map((booking) => {
              const displayTotal = booking.adjustedTotalAmount ?? booking.totalAmount;
              const displaySlot = booking.pickupSlot ?? booking.pickupTimeSlot ?? '';
              return (
                <PressableFeedback
                  key={booking.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Track laundry booking ${booking.id.slice(0, 8)}`}
                  onPress={() => router.push(`/laundry/bookings/${booking.id}` as never)}
                >
                  <Card className="gap-1.5 rounded-3xl border border-border bg-surface p-4">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="flex-1 text-sm font-bold text-foreground">
                        {booking.storeName ||
                          booking.bookingNumber ||
                          `Booking #${booking.id.slice(0, 8)}`}
                      </Text>
                      <StatusBadge kind="order" status={booking.status} />
                    </View>
                    {booking.pickupDate ? (
                      <Text className="text-xs text-muted">
                        Pickup: {booking.pickupDate} {displaySlot}
                      </Text>
                    ) : null}
                    <View className="flex-row items-center justify-between gap-2 pt-0.5">
                      {displayTotal !== undefined && displayTotal !== null ? (
                        <Text className="text-xs font-semibold text-accent">
                          Total: ₹{Number(displayTotal).toFixed(2)}
                        </Text>
                      ) : (
                        <View />
                      )}
                      <Text className="text-xs font-semibold text-accent">Track →</Text>
                    </View>
                  </Card>
                </PressableFeedback>
              );
            })}
          </View>
        )}
      </View>
    </ScrollView>
  );
}
