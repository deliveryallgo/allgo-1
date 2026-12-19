import {
  useCallback,
  useEffect,
  useState } from 'react';
import { Alert,
  Image,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowDown01Icon,
  Clock01Icon,
  Location01Icon,
  Notification01Icon,
  Restaurant01Icon,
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
  DishRowSkeleton,
  OrderCard,
  PromoBannerCard,
  QuickLinkCard,
  ScreenErrorState,
  SearchTrigger,
  SectionHeader,
  ServiceCategoryGrid,
  ServiceGridSkeleton,
  StoreCard,
  StoreCardSkeleton,
  type ServiceCategoryItem,
  formatPaiseAsInr,
  isValidGeoPoint,
  parseDecimalStringToPaise,
  useToast,
  AppRefreshControl,
} from '@org/ui-mobile';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { mobileCustomerApi } from '../../../lib/auth';
import { reverseCustomerAddress } from '../../../lib/geocoder';
import { detectCustomerCurrentLocation } from '../../../lib/location';
import { addressesApi } from '../../../services/api/addresses.api';
import { type ApiServiceCategory } from '../../../services/api/catalog.api';
import { ordersApi } from '../../../services/api/orders.api';
import { useBannersByPlacement, useCatalogStore } from '../../../store/catalog.store';
import { useLocationStore } from '../../../store/location.store';
import { useUnreadNotificationCount } from '../../../store/notifications.store';
import { useSession } from '../../../store/session';

const FALLBACK_SERVICES: ApiServiceCategory[] = [
  { id: 'svc-food', slug: 'food', name: 'Food', iconUrl: null, serviceType: 'food', status: 'active' },
  { id: 'svc-grocery', slug: 'grocery', name: 'Grocery', iconUrl: null, serviceType: 'grocery', status: 'active' },
  { id: 'svc-ride', slug: 'ride', name: 'Ride', iconUrl: null, serviceType: 'ride', status: 'active' },
  { id: 'svc-parcel', slug: 'parcel', name: 'Delivery', iconUrl: null, serviceType: 'parcel', status: 'active' },
  { id: 'svc-laundry', slug: 'laundry', name: 'Laundry', iconUrl: null, serviceType: 'laundry', status: 'active' },
];

/** Banner card width + gap, used for snap scrolling. */
const BANNER_WIDTH = 288;
const BANNER_GAP = 12;

/* -------------------------------------------------------------------------- */
/* Dish card                                                                   */
/* -------------------------------------------------------------------------- */

interface DishCardProps {
  dish: DishDiscoveryItem;
  showStore?: boolean;
  compact?: boolean;
  quantityInCart: number;
  accent: string;
  warning: string;
  onOpen: () => void;
  onAdd: () => void;
  onDecrease: () => void;
}

function DishCard({
  dish,
  showStore = true,
  compact = false,
  quantityInCart,
  accent,
  warning,
  onOpen,
  onAdd,
  onDecrease,
}: DishCardProps) {
  const pricePaise = parseDecimalStringToPaise(dish.basePrice);
  const compareAtPaise = dish.compareAtPrice ? parseDecimalStringToPaise(dish.compareAtPrice) : 0;
  const showCompareAt = compareAtPaise > pricePaise;
  const savingsPaise = showCompareAt ? compareAtPaise - pricePaise : 0;
  const imageHeight = compact ? 'h-24' : 'h-28';

  return (
    <View
      className={`${compact ? 'w-40 bg-background' : 'w-44 bg-surface'} justify-between rounded-3xl border border-border p-2.5`}
    >
      <PressableFeedback
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`View ${dish.name}${dish.isOpen ? '' : ', store closed'}`}
        className="gap-1.5"
      >
        <View className="relative">
          {dish.imageUrl ? (
            <Image
              source={{ uri: dish.imageUrl }}
              className={`${imageHeight} w-full rounded-2xl bg-surface-secondary ${dish.isOpen ? '' : 'opacity-50'}`}
              resizeMode="cover"
            />
          ) : (
            <View className={`${imageHeight} w-full items-center justify-center rounded-2xl bg-accent/10`}>
              <HugeiconsIcon icon={Restaurant01Icon} size={24} color={accent} />
            </View>
          )}

          {/* Veg / non-veg marker */}
          <View
            accessibilityLabel={dish.isVegetarian ? 'Vegetarian' : 'Non-vegetarian'}
            className="absolute top-2 left-2 rounded bg-surface p-0.5"
          >
            <View
              className={`h-3.5 w-3.5 items-center justify-center rounded border ${
                dish.isVegetarian ? 'border-success' : 'border-danger'
              }`}
            >
              <View
                className={`h-1.5 w-1.5 rounded-full ${dish.isVegetarian ? 'bg-success' : 'bg-danger'}`}
              />
            </View>
          </View>

          {!dish.isOpen ? (
            <View className="absolute inset-0 items-center justify-center">
              <View className="rounded-full bg-foreground/80 px-2.5 py-1">
                <Text className="text-[11px] font-semibold text-background">Closed</Text>
              </View>
            </View>
          ) : savingsPaise > 0 ? (
            <View className="absolute right-2 bottom-2 rounded-full bg-success px-2 py-0.5">
              <Text className="text-[11px] font-bold text-success-foreground">
                Save {formatPaiseAsInr(savingsPaise)}
              </Text>
            </View>
          ) : dish.isCombo ? (
            <View className="absolute right-2 bottom-2 rounded-full bg-accent px-2 py-0.5">
              <Text className="text-[11px] font-bold text-accent-foreground">Combo</Text>
            </View>
          ) : null}
        </View>

        <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
          {dish.name}
        </Text>

        {showStore ? (
          <View className="gap-0.5">
            <Text className="text-xs font-medium text-muted" numberOfLines={1}>
              {dish.storeName}
            </Text>
            <View className="flex-row items-center gap-2">
              <Text className="text-xs text-muted">{dish.estimatedDeliveryMinutes} min</Text>
              {dish.storeRatingCount > 0 ? (
                <View className="flex-row items-center gap-0.5">
                  <HugeiconsIcon icon={StarIcon} size={11} color={warning} />
                  <Text className="text-xs font-semibold text-foreground">
                    {dish.storeRatingAverage.toFixed(1)}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
      </PressableFeedback>

      <View className="mt-2.5 min-h-9 flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-extrabold text-foreground">{formatPaiseAsInr(pricePaise)}</Text>
          {showCompareAt ? (
            <Text className="text-[11px] text-muted line-through">{formatPaiseAsInr(compareAtPaise)}</Text>
          ) : null}
        </View>

        {quantityInCart > 0 ? (
          <View className="flex-row items-center rounded-full border border-accent/25 bg-accent/10 p-0.5">
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={`Decrease ${dish.name} quantity`}
              hitSlop={6}
              onPress={onDecrease}
              className="h-8 w-8 items-center justify-center rounded-full bg-surface"
            >
              <Text className="text-base font-bold text-accent">−</Text>
            </PressableFeedback>
            <Text
              accessibilityLabel={`${quantityInCart} in cart`}
              className="min-w-6 text-center text-sm font-extrabold text-foreground"
            >
              {quantityInCart}
            </Text>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={`Increase ${dish.name} quantity`}
              hitSlop={6}
              onPress={onAdd}
              className="h-8 w-8 items-center justify-center rounded-full bg-accent"
            >
              <Text className="text-base font-bold text-accent-foreground">+</Text>
            </PressableFeedback>
          </View>
        ) : (
          <Button
            size="sm"
            isDisabled={!dish.isOpen}
            hitSlop={6}
            accessibilityLabel={`Add ${dish.name} to cart`}
            className="min-w-16 rounded-full"
            onPress={onAdd}
          >
            <Button.Label className="text-xs font-bold">Add</Button.Label>
          </Button>
        )}
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Screen                                                                      */
/* -------------------------------------------------------------------------- */

export default function CustomerHomeScreen() {
  const { showToast } = useToast();
  const [accent, foreground, warning] = useThemeColor([
    'accent',
    'foreground',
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
  const unreadCount = useUnreadNotificationCount();
  const fetchServices = useCatalogStore((s) => s.fetchServices);
  const fetchBanners = useCatalogStore((s) => s.fetchBanners);
  const banners = useBannersByPlacement('home_carousel');
  const [services, setServices] = useState<ApiServiceCategory[]>([]);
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
  const selectedLocation = useLocationStore((s) => s.selectedLocation);
  const setSelectedLocation = useLocationStore((s) => s.setSelectedLocation);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(() => {
    if (selectedLocation) {
      return { latitude: selectedLocation.latitude, longitude: selectedLocation.longitude };
    }
    return isValidGeoPoint(rawLat, rawLon)
      ? { latitude: rawLat as number, longitude: rawLon as number }
      : null;
  });
  const [locationLabel, setLocationLabel] = useState<string>(
    () => selectedLocation?.label || 'Locating…',
  );
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);

  const resolveCustomerLocation = useCallback(async () => {
    const applyLocation = (lat: number, lon: number, label: string, addressLine?: string | null) => {
      setCoords({ latitude: lat, longitude: lon });
      setLocationLabel(label);
      setSelectedLocation({ label, addressLine: addressLine ?? null, latitude: lat, longitude: lon });
    };

    // 1. Check saved addresses first for a real human-readable default label
    if (identity?.customerProfile) {
      try {
        const addresses = await addressesApi.list<{
          label?: string;
          addressLine1?: string;
          latitude?: number;
          longitude?: number;
          city?: string;
          isDefault?: boolean;
        }>();
        const preferred = addresses.find((a) => a.isDefault) ?? addresses[0];
        if (preferred && isValidGeoPoint(preferred.latitude, preferred.longitude)) {
          const readableLabel =
            preferred.label?.trim() || preferred.city?.trim() || preferred.addressLine1?.trim() || 'Saved Location';
          applyLocation(
            preferred.latitude as number,
            preferred.longitude as number,
            readableLabel,
            preferred.addressLine1 ?? preferred.city ?? null,
          );
          return;
        }
      } catch {
        // Fall through to profile coords or GPS auto-detection
      }
    }

    // 2. If profile has default coordinates, reverse-geocode for a real area name
    if (isValidGeoPoint(rawLat, rawLon)) {
      const lat = rawLat as number;
      const lon = rawLon as number;
      try {
        const resolved = await reverseCustomerAddress(lat, lon);
        if (resolved) {
          applyLocation(
            lat,
            lon,
            resolved.city || resolved.displayName || 'Current Location',
            resolved.displayName,
          );
          return;
        }
      } catch {
        // Fall back to coordinate label
      }
      applyLocation(lat, lon, 'Saved Location');
      return;
    }

    // 3. Auto-detect current device GPS location
    const detected = await detectCustomerCurrentLocation();
    if (detected) {
      applyLocation(
        detected.latitude,
        detected.longitude,
        detected.city || detected.displayName || 'Current Location',
        detected.displayName,
      );
      return;
    }

    setLocationLabel('Select location');
  }, [identity?.customerProfile, rawLat, rawLon, setSelectedLocation]);

  const loadHomeData = useCallback(async () => {
    setError(null);
    try {
      const [servicesItems, , ordersRes] = await Promise.all([
        fetchServices({ homeOnly: true }),
        fetchBanners('home_carousel'),
        identity?.customerProfile
          ? ordersApi.listMine(3, 0).catch(() => [] as OrderSummary[])
          : Promise.resolve([] as OrderSummary[]),
      ]);
      const apiItems = servicesItems.filter((item) => item.status === 'active');
      const existingTypes = new Set(apiItems.map((item) => item.serviceType));
      setServices([
        ...apiItems,
        ...FALLBACK_SERVICES.filter((svc) => !existingTypes.has(svc.serviceType)),
      ]);
      setRecentOrders(Array.isArray(ordersRes) ? ordersRes : []);

      if (coords) {
        const storeServices = apiItems.filter((service) =>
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
    // `ride` comes from the fallback list, `mobility` from the API.
    if (svc.serviceType === 'mobility' || svc.serviceType === 'ride') {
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

  const getDishCartLines = (dish: DishDiscoveryItem) =>
    cartsByStore[dish.storeId]?.items.filter((line) => line.catalogItemId === dish.id) ?? [];

  const handleDecreaseDish = (dish: DishDiscoveryItem) => {
    const line = getDishCartLines(dish).at(-1);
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
  };

  const renderDish = (dish: DishDiscoveryItem, options?: { showStore?: boolean; compact?: boolean }) => (
    <DishCard
      key={dish.id}
      dish={dish}
      showStore={options?.showStore}
      compact={options?.compact}
      quantityInCart={getDishCartLines(dish).reduce((sum, line) => sum + line.quantity, 0)}
      accent={accent}
      warning={warning}
      onOpen={() => router.push(`/products/${dish.id}`)}
      onAdd={() => handleQuickAddDish(dish)}
      onDecrease={() => handleDecreaseDish(dish)}
    />
  );

  const hasLocation = coords !== null;

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 px-4 pt-3 pb-28"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            tintColor={accent}
            colors={[accent]}
            onRefresh={() => {
              setRefreshing(true);
              void loadHomeData();
            }}
          />
        }
      >
        {/* Location + notifications */}
        <View className="flex-row items-center justify-between gap-2">
          <Button
            variant="ghost"
            onPress={() => setLocationSheetOpen(true)}
            className="min-h-11 min-w-0 flex-1 flex-row justify-start gap-2 rounded-xl p-0 pr-2"
            accessibilityLabel={`Delivery location: ${locationLabel}. Tap to change`}
          >
            <View className="h-8 w-8 items-center justify-center rounded-full bg-accent/10">
              <HugeiconsIcon icon={Location01Icon} size={16} color={accent} />
            </View>
            <View className="min-w-0 flex-1">
              <Typography className="text-[11px] leading-tight text-muted">Deliver to</Typography>
              <View className="flex-row items-center gap-0.5">
                <Typography
                  className="shrink text-sm font-semibold text-foreground"
                  numberOfLines={1}
                >
                  {locationLabel}
                </Typography>
                <HugeiconsIcon icon={ArrowDown01Icon} size={14} color={foreground} />
              </View>
            </View>
          </Button>

          <Button
            variant="secondary"
            isIconOnly
            hitSlop={4}
            onPress={() => router.push('/notifications')}
            className="relative h-9 w-9 rounded-full"
            accessibilityLabel={
              unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'
            }
          >
            <HugeiconsIcon icon={Notification01Icon} size={17} color={foreground} />
            {unreadCount > 0 ? (
              <View className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full border border-surface bg-danger" />
            ) : null}
          </Button>
        </View>

        {/* Search */}
        <SearchTrigger
          placeholder="Search food, groceries, rides…"
          onPress={() => router.push('/search')}
        />

        {/* Load error: one clear place, with a retry */}
        {error && !loading ? (
          <ScreenErrorState
            title="Unable to refresh home"
            message={error}
            retryLabel="Retry"
            onRetry={() => void loadHomeData()}
          />
        ) : null}

        {/* Services come first: frameless, airy 4-column grid */}
        <View className="gap-1">
          <SectionHeader title="Services" onAction={() => router.push('/services' as never)} />
          {loading ? (
            <ServiceGridSkeleton count={8} framed={false} />
          ) : gridItems.length > 0 ? (
            <ServiceCategoryGrid items={gridItems} framed={false} />
          ) : (
            <AppEmptyState
              title="No services available"
              description="Services configured in admin will appear here."
            />
          )}
        </View>

        {/* Quick links */}
        <View className="flex-row gap-2.5">
          <QuickLinkCard
            icon={<HugeiconsIcon icon={Tag01Icon} size={16} color={accent} />}
            title="Offers"
            caption="Deals"
            onPress={() => router.push('/offers')}
            className="min-h-14 border-border/60 p-2.5"
          />
          <QuickLinkCard
            icon={<HugeiconsIcon icon={Clock01Icon} size={16} color={accent} />}
            title="Orders"
            caption="Track"
            onPress={() => router.push('/orders')}
            className="min-h-14 border-border/60 p-2.5"
          />
        </View>

        {/* Banners: edge-to-edge, snap to each card */}
        {banners.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={BANNER_WIDTH + BANNER_GAP}
            decelerationRate="fast"
            className="-mx-4"
            contentContainerClassName="gap-3 px-4"
          >
            {banners.map((banner) => (
              <PromoBannerCard
                key={banner.id}
                title={banner.title}
                subtitle={banner.subtitle}
                imageUrl={banner.imageUrl}
                width={BANNER_WIDTH}
                onPress={banner.deepLink ? () => router.push(banner.deepLink as never) : undefined}
              />
            ))}
          </ScrollView>
        ) : null}

        <BundlePromoBanner
          badgeLabel="OneGo bundle"
          title="Bundle stores, 1 delivery fee"
          description="Combine 2–3 food or grocery stores in one delivery."
          ctaLabel="Build bundle"
          onPress={() => router.push('/bundle')}
        />

        {recentOrders.length > 0 ? (
          <View className="gap-1">
            <SectionHeader title="Recent orders" onAction={() => router.push('/orders')} />
            <View className="gap-3">
              {recentOrders.map((order) => (
                <PressableFeedback
                  key={order.id}
                  onPress={() => router.push(`/orders/${order.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel="Open order details"
                >
                  <OrderCard order={order} />
                </PressableFeedback>
              ))}
            </View>
          </View>
        ) : null}

        {/* Popular dishes */}
        {hasLocation && loading ? (
          <View className="gap-2">
            <SectionHeader title="Popular dishes" />
            <ScrollView
              horizontal
              scrollEnabled={false}
              showsHorizontalScrollIndicator={false}
              className="-mx-4"
              contentContainerClassName="px-4"
            >
              <DishRowSkeleton count={3} />
            </ScrollView>
          </View>
        ) : null}

        {!loading && popularDishes.length > 0 ? (
          <View className="gap-1">
            <SectionHeader
              title="Popular dishes"
              subtitle="Fresh picks ready to add"
              onAction={() => router.push('/dishes' as never)}
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="-mx-4"
              contentContainerClassName="gap-3 px-4"
            >
              {popularDishes.map((dish) => renderDish(dish, { showStore: true }))}
            </ScrollView>
          </View>
        ) : null}

        {/* Featured restaurant */}
        {!loading && spotlightRestaurant && spotlightRestaurant.dishes.length > 0 ? (
          <View className="gap-1">
            <SectionHeader
              title="Featured restaurant"
              subtitle="Our pick near you"
              onAction={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
              actionLabel="Open"
            />

            <View className="gap-3 rounded-3xl border border-border bg-surface p-3.5">
              <PressableFeedback
                onPress={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
                accessibilityRole="button"
                accessibilityLabel={`Open ${spotlightRestaurant.storeName}`}
                className="flex-row items-center gap-3"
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

                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row items-center justify-between gap-2">
                    <Typography
                      className="flex-1 text-base font-bold text-foreground"
                      numberOfLines={1}
                    >
                      {spotlightRestaurant.storeName}
                    </Typography>
                    <View
                      className={`rounded-full px-2 py-0.5 ${
                        spotlightRestaurant.isOpen ? 'bg-success-soft' : 'bg-danger/10'
                      }`}
                    >
                      <Typography
                        className={`text-[11px] font-semibold ${
                          spotlightRestaurant.isOpen ? 'text-success' : 'text-danger'
                        }`}
                      >
                        {spotlightRestaurant.isOpen ? 'Open' : 'Closed'}
                      </Typography>
                    </View>
                  </View>

                  <View className="flex-row flex-wrap items-center gap-x-1.5">
                    {spotlightRestaurant.ratingCount > 0 ? (
                      <View className="flex-row items-center gap-0.5">
                        <HugeiconsIcon icon={StarIcon} size={12} color={warning} />
                        <Typography className="text-xs font-semibold text-foreground">
                          {spotlightRestaurant.ratingAverage.toFixed(1)} (
                          {spotlightRestaurant.ratingCount})
                        </Typography>
                      </View>
                    ) : null}
                    <Typography className="text-xs text-muted">
                      {spotlightRestaurant.estimatedDeliveryMinutes} min •{' '}
                      {spotlightRestaurant.distanceKm.toFixed(1)} km
                    </Typography>
                  </View>

                  {spotlightRestaurant.activeOfferTitle ? (
                    <View className="mt-1 flex-row items-center gap-1 self-start rounded-full bg-accent/10 px-2 py-0.5">
                      <HugeiconsIcon icon={Tag01Icon} size={11} color={accent} />
                      <Typography className="text-[11px] font-bold text-accent" numberOfLines={1}>
                        {spotlightRestaurant.activeOfferTitle}
                      </Typography>
                    </View>
                  ) : null}
                </View>
              </PressableFeedback>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                className="-mx-3.5"
                contentContainerClassName="gap-2.5 px-3.5"
              >
                {spotlightRestaurant.dishes.map((dish) =>
                  renderDish(dish, { showStore: false, compact: true }),
                )}
              </ScrollView>
            </View>
          </View>
        ) : null}

        {/* Stores near you */}
        <View className="gap-1">
          <SectionHeader title="Popular near you" />
          {loading ? (
            <StoreCardSkeleton count={3} />
          ) : !hasLocation ? (
            <Card className="items-start gap-3 rounded-2xl border border-border p-4">
              <Typography className="text-sm font-semibold text-foreground">
                Set your delivery location
              </Typography>
              <Typography className="text-xs text-muted">
                Add where you want your order delivered to see stores and dishes near you.
              </Typography>
              <Button size="sm" onPress={() => setLocationSheetOpen(true)}>
                <Button.Label>Choose location</Button.Label>
              </Button>
            </Card>
          ) : unserviceable ? (
            <Card variant="secondary" className="items-start gap-2 rounded-2xl border border-warning/30 p-4">
              <Typography className="text-sm font-semibold text-foreground">
                We don’t deliver here yet
              </Typography>
              <Typography className="text-xs text-muted">
                Try a different address to see stores near you.
              </Typography>
              <Button size="sm" variant="secondary" onPress={() => router.push('/addresses')}>
                <Button.Label>Choose another address</Button.Label>
              </Button>
            </Card>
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