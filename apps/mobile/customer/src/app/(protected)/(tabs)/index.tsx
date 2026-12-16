import { useCallback, useEffect, useState } from 'react';
import { Image, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowDown01Icon,
  Clock01Icon,
  Location01Icon,
  Notification01Icon,
  Search01Icon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { useThemeColor } from 'heroui-native/hooks';
import { Button, Card, PressableFeedback, Typography } from 'heroui-native';
import type { NearbyStoreResult, OrderSummary } from '@org/types';
import {
  AppEmptyState,
  BundlePromoBanner,
  CartFloatingBar,
  OrderCard,
  SkeletonCard,
  ServiceCategoryGrid,
  type ServiceCategoryItem,
  StoreCard,
  formatPaiseAsInr,
  detectCurrentLocation,
  isValidGeoPoint,
  useToast,
} from '@org/ui-mobile';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { mobileCustomerApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface ApiServiceCategory {
  id: string;
  slug: string;
  name: string;
  iconUrl?: string | null;
  serviceType: string;
  status: 'active' | 'coming_soon' | 'disabled';
}

interface ApiBanner {
  id: string;
  title: string;
  subtitle?: string | null;
  imageUrl: string;
  deepLink?: string | null;
}

export default function CustomerHomeScreen() {
  const { showToast } = useToast();
  const [accent, foreground, muted] = useThemeColor(['accent', 'foreground', 'muted']);
  const { identity, cartsByStore } = useSession();
  const [services, setServices] = useState<ApiServiceCategory[]>([]);
  const [banners, setBanners] = useState<ApiBanner[]>([]);
  const [stores, setStores] = useState<NearbyStoreResult[]>([]);
  const [recentOrders, setRecentOrders] = useState<OrderSummary[]>([]);
  const [unserviceable, setUnserviceable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rawLat = identity?.customerProfile?.defaultLatitude;
  const rawLon = identity?.customerProfile?.defaultLongitude;
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(() =>
    isValidGeoPoint(rawLat, rawLon)
      ? { latitude: rawLat as number, longitude: rawLon as number }
      : null,
  );
  const [locationLabel, setLocationLabel] = useState<string>('Select location');
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);

  const resolveCustomerLocation = useCallback(async () => {
    if (isValidGeoPoint(rawLat, rawLon)) {
      setCoords({ latitude: rawLat as number, longitude: rawLon as number });
      setLocationLabel('Saved Delivery Area');
      return;
    }
    const detected = await detectCurrentLocation();
    if (detected) {
      setCoords({ latitude: detected.latitude, longitude: detected.longitude });
      setLocationLabel(detected.city || detected.displayName);
      return;
    }
    try {
      const addresses =
        await mobileCustomerApi.request<
          Array<{ latitude?: number; longitude?: number; city?: string; isDefault?: boolean }>
        >('/customers/addresses');
      const preferred = addresses.find((a) => a.isDefault) ?? addresses[0];
      if (preferred && isValidGeoPoint(preferred.latitude, preferred.longitude)) {
        setCoords({
          latitude: preferred.latitude as number,
          longitude: preferred.longitude as number,
        });
        setLocationLabel(preferred.city || 'Saved Delivery Area');
      }
    } catch {
      // Ignore address lookup failure
    }
  }, [rawLat, rawLon]);

  const loadHomeData = useCallback(async () => {
    setError(null);
    try {
      const [servicesRes, bannersRes, ordersRes] = await Promise.all([
        mobileCustomerApi.request<{ items: ApiServiceCategory[] }>('/services?homeOnly=true'),
        mobileCustomerApi.request<{ items: ApiBanner[] }>('/banners?placement=home_carousel'),
        identity?.customerProfile
          ? mobileCustomerApi
              .request<OrderSummary[]>('/orders/mine?limit=3&offset=0')
              .catch(() => [] as OrderSummary[])
          : Promise.resolve([] as OrderSummary[]),
      ]);
      setServices(servicesRes.items ?? []);
      setBanners(bannersRes.items ?? []);
      setRecentOrders(Array.isArray(ordersRes) ? ordersRes : []);

      if (coords) {
        const storeServices = servicesRes.items.filter((service) =>
          ['food', 'grocery'].includes(service.serviceType),
        );
        const params = new URLSearchParams({
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
        });
        const lists = await Promise.all(
          storeServices.map(async (service) => {
            const query = new URLSearchParams(params);
            query.set('serviceType', service.serviceType);
            const response = await mobileCustomerApi.request<{ items?: NearbyStoreResult[] }>(
              `/discovery/nearby?${query.toString()}`,
            );
            return response.items ?? [];
          }),
        );
        const merged = Array.from(
          new Map(lists.flat().map((store) => [store.storeId, store])).values(),
        )
          .slice()
          // oxlint-disable-next-line unicorn/no-array-sort
          .sort((a, b) => a.distanceKm - b.distanceKm);
        setStores(merged);
        setUnserviceable(merged.length === 0);
      } else {
        setStores([]);
        setUnserviceable(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load home data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [coords, identity?.customerProfile]);

  useEffect(() => {
    void resolveCustomerLocation();
  }, [resolveCustomerLocation]);

  useEffect(() => {
    void loadHomeData();
  }, [loadHomeData]);

  const handleServicePress = (svc: ApiServiceCategory) => {
    if (svc.status === 'coming_soon') {
      showToast({ title: svc.name, description: 'Coming soon to your area.' });
      return;
    }
    if (svc.serviceType === 'mobility') {
      router.push('/rides');
    } else if (svc.serviceType === 'parcel' || svc.serviceType === 'documents') {
      router.push('/parcel');
    } else {
      router.push(`/stores?service=${encodeURIComponent(svc.serviceType)}` as never);
    }
  };

  const gridItems: ServiceCategoryItem[] = services.map((svc) => ({
    id: svc.id,
    slug: svc.slug,
    name: svc.name,
    iconUrl: svc.iconUrl,
    serviceType: svc.serviceType,
    status: svc.status,
    onPress: () => handleServicePress(svc),
  }));

  const cartSummaries = Object.values(cartsByStore);
  const cartItemCount = cartSummaries.reduce((total, cart) => total + cart.itemCount, 0);
  const cartSubtotalPaise = cartSummaries.reduce((total, cart) => total + cart.subtotalPaise, 0);

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 p-4 pb-24"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadHomeData();
            }}
          />
        }
      >
        <View className="flex-row items-center justify-between">
          <Button
            variant="ghost"
            onPress={() => setLocationSheetOpen(true)}
            className="min-h-12 flex-1 flex-row justify-start gap-2 rounded-xl p-0 pr-3"
            accessibilityLabel="Change delivery address"
          >
            <HugeiconsIcon icon={Location01Icon} size={20} color={accent} />
            <View className="flex-1">
              <Typography className="text-[11px] font-medium text-muted">Deliver to</Typography>
              <View className="flex-row items-center gap-1">
                <Typography className="text-sm font-bold text-foreground" numberOfLines={1}>
                  {locationLabel}
                </Typography>
                <HugeiconsIcon icon={ArrowDown01Icon} size={14} color={foreground} />
              </View>
            </View>
          </Button>

          <Button
            variant="secondary"
            onPress={() => router.push('/notifications')}
            className="h-11 w-11 items-center justify-center rounded-full"
            accessibilityLabel="Notifications"
          >
            <HugeiconsIcon icon={Notification01Icon} size={20} color={foreground} />
          </Button>
        </View>

        <PressableFeedback
          onPress={() => router.push('/search')}
          accessibilityRole="search"
          accessibilityLabel="Search food, groceries, rides, parcels"
          className="min-h-12 flex-row items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5"
        >
          <HugeiconsIcon icon={Search01Icon} size={18} color={muted} />
          <Typography className="flex-1 text-sm font-medium text-muted">
            Search food, groceries, rides, parcels...
          </Typography>
        </PressableFeedback>

        <View className="flex-row gap-3">
          <PressableFeedback
            onPress={() => router.push('/offers')}
            accessibilityRole="button"
            accessibilityLabel="View Offers and Coupons"
            className="flex-1 flex-row items-center gap-2.5 rounded-2xl border border-border bg-surface p-3"
          >
            <View className="h-9 w-9 items-center justify-center rounded-xl bg-accent/10">
              <HugeiconsIcon icon={Tag01Icon} size={18} color={accent} />
            </View>
            <View className="flex-1">
              <Typography className="text-xs font-bold text-foreground">Offers</Typography>
              <Typography className="text-[11px] text-muted" numberOfLines={1}>
                Deals & coupons
              </Typography>
            </View>
          </PressableFeedback>

          <PressableFeedback
            onPress={() => router.push('/orders')}
            accessibilityRole="button"
            accessibilityLabel="View Recent Orders"
            className="flex-1 flex-row items-center gap-2.5 rounded-2xl border border-border bg-surface p-3"
          >
            <View className="h-9 w-9 items-center justify-center rounded-xl bg-accent/10">
              <HugeiconsIcon icon={Clock01Icon} size={18} color={accent} />
            </View>
            <View className="flex-1">
              <Typography className="text-xs font-bold text-foreground">Recent Orders</Typography>
              <Typography className="text-[11px] text-muted" numberOfLines={1}>
                Track & reorder
              </Typography>
            </View>
          </PressableFeedback>
        </View>

        {banners.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
            <View className="flex-row gap-3 px-1">
              {banners.map((banner) => (
                <Card
                  key={banner.id}
                  className="w-72 overflow-hidden rounded-3xl border border-border"
                >
                  {banner.deepLink ? (
                    <Button
                      variant="ghost"
                      onPress={() => router.push(banner.deepLink as never)}
                      accessibilityLabel={`${banner.title}${banner.subtitle ? `, ${banner.subtitle}` : ''}`}
                      className="w-full flex-col items-stretch justify-start gap-0 rounded-none p-0"
                    >
                      <Image
                        source={{ uri: banner.imageUrl }}
                        className="h-36 w-full"
                        resizeMode="cover"
                        accessible={false}
                      />
                      <View className="w-full gap-1 p-3">
                        <Button.Label
                          className="text-left text-sm font-bold text-foreground"
                          numberOfLines={1}
                        >
                          {banner.title}
                        </Button.Label>
                        {banner.subtitle ? (
                          <Typography className="text-left text-xs text-muted" numberOfLines={1}>
                            {banner.subtitle}
                          </Typography>
                        ) : null}
                      </View>
                    </Button>
                  ) : (
                    <View>
                      <Image
                        source={{ uri: banner.imageUrl }}
                        className="h-36 w-full"
                        resizeMode="cover"
                        accessible={false}
                      />
                      <View className="gap-1 p-3">
                        <Typography className="text-sm font-bold text-foreground" numberOfLines={1}>
                          {banner.title}
                        </Typography>
                        {banner.subtitle ? (
                          <Typography className="text-xs text-muted" numberOfLines={1}>
                            {banner.subtitle}
                          </Typography>
                        ) : null}
                      </View>
                    </View>
                  )}
                </Card>
              ))}
            </View>
          </ScrollView>
        ) : null}

        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Typography className="text-base font-bold text-foreground">Services</Typography>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => router.push('/services' as never)}
              className="min-h-11 rounded-xl px-2"
            >
              <Button.Label className="text-xs font-semibold text-accent">See all</Button.Label>
            </Button>
          </View>
          {loading ? (
            <SkeletonCard />
          ) : gridItems.length > 0 ? (
            <ServiceCategoryGrid items={gridItems} />
          ) : !loading ? (
            <AppEmptyState
              title="No services available"
              description="Services configured in admin will appear here."
            />
          ) : null}
        </View>

        <BundlePromoBanner
          badgeLabel="ONEGO MULTI-STORE BUNDLE • 1 FEE"
          title="Bundle Food & Grocery Stores"
          description="Combine 2–3 nearby Food or Grocery stores into one delivery with 1 shared fee. Parcel & Rides are booked separately."
          ctaLabel="Build OneGo Bundle →"
          onPress={() => router.push('/bundle')}
        />

        <PressableFeedback
          onPress={() => router.push('/laundry' as never)}
          accessibilityRole="button"
          accessibilityLabel="MERVHAT Laundry Service"
          className="flex-row items-center justify-between gap-3 rounded-3xl border border-border bg-surface p-4"
        >
          <View className="flex-1 gap-1">
            <Typography className="text-xs font-bold uppercase text-accent">
              MERVHAT Laundry
            </Typography>
            <Typography className="text-base font-bold text-foreground">
              Wash, Iron &amp; Dry Clean
            </Typography>
            <Typography className="text-xs text-muted">
              Schedule doorstep pickup &amp; delivery from nearby laundry shops.
            </Typography>
          </View>
          <Button
            size="sm"
            variant="secondary"
            className="rounded-full"
            onPress={() => router.push('/laundry' as never)}
          >
            <Button.Label>Book →</Button.Label>
          </Button>
        </PressableFeedback>

        {recentOrders.length > 0 ? (
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <Typography className="text-base font-bold text-foreground">Recent Orders</Typography>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => router.push('/orders')}
                className="min-h-11 rounded-xl px-2"
              >
                <Button.Label className="text-xs font-semibold text-accent">See all</Button.Label>
              </Button>
            </View>
            <View className="gap-3">
              {recentOrders.map((order) => (
                <PressableFeedback
                  key={order.id}
                  onPress={() => router.push(`/orders/${order.id}`)}
                >
                  <OrderCard order={order} />
                </PressableFeedback>
              ))}
            </View>
          </View>
        ) : null}

        <View className="gap-2">
          <Typography className="text-base font-bold text-foreground">Popular Near You</Typography>
          {unserviceable ? (
            <Card variant="secondary" className="gap-2 rounded-2xl border border-warning/30 p-4">
              <Typography className="text-sm font-semibold text-warning">
                This area is not serviceable yet.
              </Typography>
              <Button
                variant="ghost"
                onPress={() => router.push('/addresses')}
                className="min-h-11 self-start rounded-xl px-2"
              >
                <Button.Label className="text-sm font-semibold text-accent">
                  Choose another address
                </Button.Label>
              </Button>
            </Card>
          ) : null}
          {loading ? (
            <View className="gap-3">
              <SkeletonCard />
              <SkeletonCard />
            </View>
          ) : error ? (
            <View className="items-center gap-3 rounded-3xl border border-border bg-surface p-6">
              <Typography className="text-center text-sm text-danger">{error}</Typography>
              <Button size="sm" onPress={() => void loadHomeData()}>
                Retry
              </Button>
            </View>
          ) : stores.length === 0 ? (
            <AppEmptyState
              title="No stores nearby"
              description="Try updating your delivery location or check back shortly."
            />
          ) : (
            <View className="gap-3">
              {stores.map((store) => (
                <StoreCard
                  key={store.storeId}
                  store={store}
                  onSelect={() => router.push(`/stores/${store.storeId}`)}
                />
              ))}
            </View>
          )}
        </View>
      </ScrollView>
      {cartItemCount > 0 ? (
        <View className="absolute right-4 bottom-3 left-4">
          <CartFloatingBar
            itemCount={cartItemCount}
            totalLabel={formatPaiseAsInr(cartSubtotalPaise)}
            onPress={() => router.push('/cart')}
          />
        </View>
      ) : null}
      <LocationPickerSheet
        visible={locationSheetOpen}
        onClose={() => setLocationSheetOpen(false)}
        onLocationSelected={async () => {
          await resolveCustomerLocation();
          await loadHomeData();
        }}
      />
    </View>
  );
}
