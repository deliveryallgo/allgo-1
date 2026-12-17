import { useCallback, useEffect, useState } from 'react';
import { Alert, Image, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowDown01Icon,
  Clock01Icon,
  Location01Icon,
  Notification01Icon,
  Restaurant01Icon,
  Search01Icon,
  StarIcon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { useThemeColor } from 'heroui-native/hooks';
import { Button, Card, PressableFeedback, Typography } from 'heroui-native';
import type {
  DishDiscoveryItem,
  DishDiscoveryResponse,
  NearbyStoreResult,
  OrderSummary,
  SpotlightRestaurant,
} from '@org/types';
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
  isValidGeoPoint,
  parseDecimalStringToPaise,
  useToast,
} from '@org/ui-mobile';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { mobileCustomerApi } from '../../../lib/auth';
import { detectCustomerCurrentLocation } from '../../../lib/location';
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
  const [accent, foreground, muted, warning] = useThemeColor([
    'accent',
    'foreground',
    'muted',
    'warning',
  ]);
  const {
    identity,
    cartsByStore,
    activeCartStoreId,
    setActiveCartStore,
    addItemToCart,
    updateLineQuantity,
    clearStoreCart,
  } = useSession();
  const [services, setServices] = useState<ApiServiceCategory[]>([]);
  const [banners, setBanners] = useState<ApiBanner[]>([]);
  const [stores, setStores] = useState<NearbyStoreResult[]>([]);
  const [popularDishes, setPopularDishes] = useState<DishDiscoveryItem[]>([]);
  const [spotlightRestaurant, setSpotlightRestaurant] = useState<SpotlightRestaurant | null>(null);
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
    const detected = await detectCustomerCurrentLocation();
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
      const apiItems = (servicesRes.items ?? []).filter((item) => item.status === 'active');
      const fallbackServices: ApiServiceCategory[] = [
        {
          id: 'svc-food',
          slug: 'food',
          name: 'Food',
          iconUrl: null,
          serviceType: 'food',
          status: 'active',
        },
        {
          id: 'svc-grocery',
          slug: 'grocery',
          name: 'Grocery',
          iconUrl: null,
          serviceType: 'grocery',
          status: 'active',
        },
        {
          id: 'svc-ride',
          slug: 'ride',
          name: 'Ride',
          iconUrl: null,
          serviceType: 'ride',
          status: 'active',
        },
        {
          id: 'svc-parcel',
          slug: 'parcel',
          name: 'Delivery',
          iconUrl: null,
          serviceType: 'parcel',
          status: 'active',
        },
        {
          id: 'svc-laundry',
          slug: 'laundry',
          name: 'Laundry',
          iconUrl: null,
          serviceType: 'laundry',
          status: 'active',
        },
      ];
      const existingTypes = new Set(apiItems.map((item) => item.serviceType));
      const mergedServices = [
        ...apiItems,
        ...fallbackServices.filter((svc) => !existingTypes.has(svc.serviceType)),
      ];
      setServices(mergedServices);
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
        const dishParams = new URLSearchParams(params);
        dishParams.set('limit', '12');

        const [lists, dishesRes] = await Promise.all([
          Promise.all(
            storeServices.map(async (service) => {
              const query = new URLSearchParams(params);
              query.set('serviceType', service.serviceType);
              const response = await mobileCustomerApi.request<{ items?: NearbyStoreResult[] }>(
                `/discovery/nearby?${query.toString()}`,
              );
              return response.items ?? [];
            }),
          ),
          mobileCustomerApi
            .request<DishDiscoveryResponse>(`/discovery/dishes?${dishParams.toString()}`)
            .catch(() => null),
        ]);
        const merged = Array.from(
          new Map(lists.flat().map((store) => [store.storeId, store])).values(),
        )
          .slice()
          // oxlint-disable-next-line unicorn/no-array-sort
          .sort((a, b) => a.distanceKm - b.distanceKm);
        setStores(merged);
        setUnserviceable(merged.length === 0);
        setPopularDishes(Array.isArray(dishesRes?.items) ? dishesRes.items : []);
        setSpotlightRestaurant(dishesRes?.spotlightRestaurant ?? null);
      } else {
        setStores([]);
        setPopularDishes([]);
        setSpotlightRestaurant(null);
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
    } else if (svc.serviceType === 'laundry') {
      router.push('/laundry' as never);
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

  const addDishDirectly = async (dish: DishDiscoveryItem) => {
    try {
      await addItemToCart({
        storeId: dish.storeId,
        storeName: dish.storeName,
        catalogItemId: dish.id,
        variantId: null,
        name: dish.name,
        itemType: 'food',
        delta: 1,
      });
      showToast({ title: 'Added to cart', description: dish.name, tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Select dish options',
        description: err instanceof Error ? err.message : 'Choose options on dish page',
        tone: 'info',
      });
      router.push(`/products/${dish.id}`);
    }
  };

  const handleQuickAddDish = (dish: DishDiscoveryItem) => {
    if (!dish.isOpen) {
      showToast({ title: `${dish.storeName} is currently closed`, tone: 'warning' });
      return;
    }
    const existingStoreCart = cartsByStore[dish.storeId];
    const otherStoreId =
      activeCartStoreId &&
      activeCartStoreId !== dish.storeId &&
      (cartsByStore[activeCartStoreId]?.items.length ?? 0) > 0
        ? activeCartStoreId
        : null;

    if (!otherStoreId || existingStoreCart) {
      void addDishDirectly(dish);
      return;
    }

    const otherName = cartsByStore[otherStoreId]?.storeName ?? '';
    Alert.alert(
      'Cart from another store',
      `Your cart has items from ${otherName}. Keep both for a bundle or clear the previous cart?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Keep both',
          onPress: () => {
            setActiveCartStore(dish.storeId);
            void addDishDirectly(dish);
          },
        },
        {
          text: 'Clear previous cart',
          style: 'destructive',
          onPress: () => {
            void clearStoreCart(otherStoreId)
              .then(() => addDishDirectly(dish))
              .catch((err) =>
                showToast({
                  title: 'Unable to clear previous cart',
                  description: err instanceof Error ? err.message : 'Please try again',
                  tone: 'danger',
                }),
              );
          },
        },
      ],
    );
  };

  const renderHorizontalDishCard = (
    dish: DishDiscoveryItem,
    options?: { showStore?: boolean; compact?: boolean },
  ) => {
    const showStore = options?.showStore ?? true;
    const compact = options?.compact ?? false;
    const pricePaise = parseDecimalStringToPaise(dish.basePrice);
    const compareAtPaise = dish.compareAtPrice ? parseDecimalStringToPaise(dish.compareAtPrice) : 0;
    const showCompareAt = compareAtPaise > pricePaise;
    const savingsPaise = showCompareAt ? compareAtPaise - pricePaise : 0;

    const storeCart = cartsByStore[dish.storeId];
    const matchingLines = storeCart?.items.filter((line) => line.catalogItemId === dish.id) ?? [];
    const quantityInCart = matchingLines.reduce((sum, line) => sum + line.quantity, 0);

    return (
      <View
        key={dish.id}
        className={`${compact ? 'w-40 bg-background' : 'w-44 bg-surface'} justify-between rounded-3xl border border-border p-2.5 shadow-sm`}
      >
        <PressableFeedback
          onPress={() => router.push(`/products/${dish.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`View ${dish.name}`}
          className="gap-1.5 active:opacity-85"
        >
          <View className="relative">
            {dish.imageUrl ? (
              <Image
                source={{ uri: dish.imageUrl }}
                className={`${compact ? 'h-24' : 'h-28'} w-full rounded-2xl bg-surface-secondary`}
                resizeMode="cover"
              />
            ) : (
              <View
                className={`${compact ? 'h-24' : 'h-28'} w-full items-center justify-center rounded-2xl bg-accent/10`}
              >
                <HugeiconsIcon icon={Restaurant01Icon} size={24} color={accent} />
              </View>
            )}
            <View className="absolute top-2 left-2 rounded bg-surface/95 p-0.5 shadow-sm">
              <View
                className={`h-3.5 w-3.5 items-center justify-center rounded border ${
                  dish.isVegetarian ? 'border-success' : 'border-danger'
                }`}
              >
                <View
                  className={`h-1.5 w-1.5 rounded-full ${
                    dish.isVegetarian ? 'bg-success' : 'bg-danger'
                  }`}
                />
              </View>
            </View>
            {savingsPaise > 0 ? (
              <View className="absolute right-2 bottom-2 rounded-full bg-success px-2 py-0.5">
                <Text className="text-[10px] font-bold text-white">
                  Save {formatPaiseAsInr(savingsPaise)}
                </Text>
              </View>
            ) : dish.isCombo ? (
              <View className="absolute right-2 bottom-2 rounded-full bg-accent px-2 py-0.5">
                <Text className="text-[10px] font-bold text-white">Combo</Text>
              </View>
            ) : null}
          </View>

          <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
            {dish.name}
          </Text>

          {showStore ? (
            <View className="gap-0.5">
              <PressableFeedback
                onPress={() => router.push(`/stores/${dish.storeId}`)}
                accessibilityRole="button"
                accessibilityLabel={`Open ${dish.storeName}`}
              >
                <Text className="text-[11px] font-semibold text-muted" numberOfLines={1}>
                  {dish.storeName}
                </Text>
              </PressableFeedback>
              <View className="flex-row items-center gap-1.5">
                <Text className="text-[11px] font-medium text-muted">
                  {dish.estimatedDeliveryMinutes} min
                </Text>
                {dish.storeRatingCount > 0 ? (
                  <View className="flex-row items-center gap-0.5">
                    <HugeiconsIcon icon={StarIcon} size={10} color={warning} />
                    <Text className="text-[11px] font-semibold text-foreground">
                      {dish.storeRatingAverage.toFixed(1)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          ) : null}
        </PressableFeedback>

        <View className="mt-2 flex-row items-center justify-between gap-1.5">
          <View className="flex-1">
            <Text className="text-sm font-extrabold text-foreground">
              {formatPaiseAsInr(pricePaise)}
            </Text>
            {showCompareAt ? (
              <Text className="text-[10px] font-medium text-muted line-through">
                {formatPaiseAsInr(compareAtPaise)}
              </Text>
            ) : null}
          </View>

          {quantityInCart > 0 ? (
            <View className="flex-row items-center gap-1 rounded-full border border-accent/25 bg-accent/10 p-0.5">
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel={`Decrease ${dish.name} quantity`}
                onPress={() => {
                  const line = matchingLines.at(-1);
                  if (!line) return;
                  void updateLineQuantity({
                    storeId: line.storeId,
                    lineItemId: line.lineItemId,
                    quantity: Math.max(0, line.quantity - 1),
                  }).catch((err) =>
                    showToast({
                      title: 'Unable to update quantity',
                      description: err instanceof Error ? err.message : 'Please try again',
                      tone: 'danger',
                    }),
                  );
                }}
                className="h-6 w-6 items-center justify-center rounded-full bg-surface"
              >
                <Text className="text-xs font-bold text-accent">−</Text>
              </PressableFeedback>
              <Text className="min-w-4 text-center text-xs font-extrabold text-foreground">
                {quantityInCart}
              </Text>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel={`Increase ${dish.name} quantity`}
                onPress={() => handleQuickAddDish(dish)}
                className="h-6 w-6 items-center justify-center rounded-full bg-accent"
              >
                <Text className="text-xs font-bold text-white">+</Text>
              </PressableFeedback>
            </View>
          ) : (
            <Button
              size="sm"
              isDisabled={!dish.isOpen}
              className="h-8 min-w-14 rounded-full px-3"
              onPress={() => handleQuickAddDish(dish)}
            >
              <Button.Label className="text-xs font-bold">Add</Button.Label>
            </Button>
          )}
        </View>
      </View>
    );
  };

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

        {!loading && popularDishes.length > 0 ? (
          <View className="gap-2.5">
            <View className="flex-row items-center justify-between">
              <View>
                <Typography className="text-base font-bold text-foreground">
                  Popular Dishes
                </Typography>
                <Typography className="text-xs text-muted">Fresh picks ready to add</Typography>
              </View>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => router.push('/dishes' as never)}
                className="min-h-11 rounded-xl px-2"
              >
                <Button.Label className="text-xs font-semibold text-accent">See all →</Button.Label>
              </Button>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
              <View className="flex-row gap-3 px-1">
                {popularDishes.map((dish) => renderHorizontalDishCard(dish, { showStore: true }))}
              </View>
            </ScrollView>
          </View>
        ) : null}

        {!loading && spotlightRestaurant && spotlightRestaurant.dishes.length > 0 ? (
          <View className="gap-2.5">
            <View className="flex-row items-center justify-between">
              <View>
                <Typography className="text-[10px] font-bold tracking-wider text-accent uppercase">
                  One Restaurant Pick
                </Typography>
                <Typography className="text-base font-bold text-foreground">
                  Featured Restaurant
                </Typography>
              </View>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
                className="min-h-11 rounded-xl px-2"
              >
                <Button.Label className="text-xs font-semibold text-accent">See all →</Button.Label>
              </Button>
            </View>

            <View className="gap-3 rounded-3xl border border-border bg-surface p-3.5 shadow-sm">
              <PressableFeedback
                onPress={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
                accessibilityRole="button"
                accessibilityLabel={`Open ${spotlightRestaurant.storeName}`}
                className="flex-row items-center gap-3 active:opacity-85"
              >
                <View className="h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-accent/10">
                  {spotlightRestaurant.coverImageUrl ? (
                    <Image
                      source={{ uri: spotlightRestaurant.coverImageUrl }}
                      className="h-full w-full"
                      resizeMode="cover"
                    />
                  ) : (
                    <Typography className="text-lg font-extrabold text-accent">
                      {(spotlightRestaurant.storeName || 'R').trim().charAt(0).toUpperCase()}
                    </Typography>
                  )}
                </View>

                <View className="flex-1 gap-0.5">
                  <View className="flex-row items-center justify-between gap-2">
                    <Typography
                      className="flex-1 text-base font-bold text-foreground"
                      numberOfLines={1}
                    >
                      {spotlightRestaurant.storeName}
                    </Typography>
                    <View
                      className={
                        spotlightRestaurant.isOpen
                          ? 'rounded-full bg-success/15 px-2 py-0.5'
                          : 'rounded-full bg-danger/10 px-2 py-0.5'
                      }
                    >
                      <Typography
                        className={
                          spotlightRestaurant.isOpen
                            ? 'text-[10px] font-semibold text-success'
                            : 'text-[10px] font-semibold text-danger'
                        }
                      >
                        {spotlightRestaurant.isOpen ? 'Open' : 'Closed'}
                      </Typography>
                    </View>
                  </View>

                  <View className="flex-row flex-wrap items-center gap-1.5">
                    {spotlightRestaurant.ratingCount > 0 ? (
                      <View className="flex-row items-center gap-0.5">
                        <HugeiconsIcon icon={StarIcon} size={11} color={warning} />
                        <Typography className="text-xs font-semibold text-foreground">
                          {spotlightRestaurant.ratingAverage.toFixed(1)} (
                          {spotlightRestaurant.ratingCount})
                        </Typography>
                        <Typography className="text-xs text-muted">•</Typography>
                      </View>
                    ) : null}
                    <Typography className="text-xs font-medium text-muted">
                      {spotlightRestaurant.estimatedDeliveryMinutes} min •{' '}
                      {spotlightRestaurant.distanceKm.toFixed(1)} km
                    </Typography>
                  </View>

                  {spotlightRestaurant.activeOfferTitle ? (
                    <View className="mt-0.5 flex-row items-center gap-1 self-start rounded-full border border-accent/20 bg-accent/10 px-2 py-0.5">
                      <HugeiconsIcon icon={Tag01Icon} size={10} color={accent} />
                      <Typography className="text-[10px] font-bold text-accent" numberOfLines={1}>
                        {spotlightRestaurant.activeOfferTitle}
                      </Typography>
                    </View>
                  ) : null}
                </View>
              </PressableFeedback>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
                <View className="flex-row gap-2.5 px-1">
                  {spotlightRestaurant.dishes.map((dish) =>
                    renderHorizontalDishCard(dish, { showStore: false, compact: true }),
                  )}
                </View>
              </ScrollView>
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
