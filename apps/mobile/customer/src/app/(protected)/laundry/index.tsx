import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, PressableFeedback, Typography } from 'heroui-native';
import {
  AppEmptyState,
  BrandHeader,
  ScreenErrorState,
  SectionHeader,
  StatusBadge,
  StoreCardSkeleton,
  AppRefreshControl,
} from '@org/ui-mobile';
import { useAsyncResource } from '../../../hooks/use-async-resource';
import { laundryApi } from '../../../services/api/services.api';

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
  const {
    data,
    loading,
    refreshing,
    error,
    reload,
    refresh,
  } = useAsyncResource(
    async () => {
      const [shopsRes, bookingsRes] = await Promise.all([
        laundryApi.listShops<LaundryShop[]>(),
        laundryApi.listBookings<LaundryBooking[]>().catch(() => [] as LaundryBooking[]),
      ]);
      return {
        shops: Array.isArray(shopsRes) ? shopsRes : [],
        bookings: Array.isArray(bookingsRes) ? bookingsRes : [],
      };
    },
    [],
    { errorFallback: 'Unable to load laundry shops' },
  );

  const shops = data?.shops ?? [];
  const bookings = data?.bookings ?? [];

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={<AppRefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <BrandHeader subtitle="ALLGO LAUNDRY • WASH, IRON & DRY CLEAN" />

      {loading ? (
        <StoreCardSkeleton count={3} />
      ) : error ? (
        <ScreenErrorState
          title="Unable to load laundry shops"
          message={error}
          retryLabel="Retry"
          onRetry={() => void reload()}
        />
      ) : (
        <>
          <View className="gap-2">
            <SectionHeader title="Laundry Shops" />
            {shops.length === 0 ? (
              <AppEmptyState
                title="No laundry shops available"
                description="Check back soon as AllGo laundry partners onboard in your area."
              />
            ) : (
              <View className="gap-3">
                {shops.map((shop) => (
                  <PressableFeedback
                    key={shop.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Select ${shop.name}`}
                    onPress={() => router.push(`/laundry/${shop.id}` as never)}
                  >
                    <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
                      <View className="flex-row items-center justify-between gap-2">
                        <Typography className="flex-1 text-base font-bold text-foreground">
                          {shop.name}
                        </Typography>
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
                        <Typography className="text-xs text-muted">
                          {[shop.addressLine1, shop.city].filter(Boolean).join(', ')}
                        </Typography>
                      ) : null}
                    </Card>
                  </PressableFeedback>
                ))}
              </View>
            )}
          </View>

          <View className="gap-2">
            <SectionHeader title="Your Laundry Bookings" />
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
                          <Typography className="flex-1 text-sm font-bold text-foreground">
                            {booking.storeName ||
                              booking.bookingNumber ||
                              `Booking #${booking.id.slice(0, 8)}`}
                          </Typography>
                          <StatusBadge kind="order" status={booking.status} />
                        </View>
                        {booking.pickupDate ? (
                          <Typography className="text-xs text-muted">
                            Pickup: {booking.pickupDate} {displaySlot}
                          </Typography>
                        ) : null}
                        <View className="flex-row items-center justify-between gap-2 pt-0.5">
                          {displayTotal !== undefined && displayTotal !== null ? (
                            <Typography className="text-xs font-semibold text-accent">
                              Total: ₹{Number(displayTotal).toFixed(2)}
                            </Typography>
                          ) : (
                            <View />
                          )}
                          <Typography className="text-xs font-semibold text-accent">Track →</Typography>
                        </View>
                      </Card>
                    </PressableFeedback>
                  );
                })}
              </View>
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}
