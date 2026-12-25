import {
  useCallback,
  useEffect,
  useRef,
  useState } from 'react';
import { Alert,
  Image,
  ScrollView,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowDown01Icon,
  CheckmarkBadge01Icon,
  Clock01Icon,
  Location01Icon,
  Notification01Icon,
  StarIcon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { useThemeColor } from 'heroui-native/hooks';
import { Button, Card, PressableFeedback, Typography } from 'heroui-native';
import type {
  DishDiscoveryItem,
  DishDiscoveryResponse,
  NearbyStoreResult,
  SpotlightRestaurant,
} from '@org/types';
import {
  AppEmptyState,
  CartFloatingBar,
  DishCard,
  DishRowSkeleton,
  PromoBannerCard,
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
import { resolveApiMediaUrl } from '../../../config/api';
import { mobileCustomerApi } from '../../../lib/auth';
import { reverseCustomerAddress } from '../../../lib/geocoder';
import { detectCustomerCurrentLocation } from '../../../lib/location';
import { addressesApi } from '../../../services/api/addresses.api';
import { type ApiServiceCategory } from '../../../services/api/catalog.api';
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
/* Screen                                                                      */
/* -------------------------------------------------------------------------- */

export default function CustomerHomeScreen() {
  const { showToast } = useToast();
  const [accent, foreground, success, warning] = useThemeColor([
    'accent',
    'foreground',
    'success',
    'warning',
  ]);
  const {
    identity,
    cartsByStore,
    activeCartStoreId,
    setActiveCartStore,
    addItemToCart,
    clearStoreCart,
  } = useSession();
  const unreadCount = useUnreadNotificationCount();
  const fetchServices = useCatalogStore((s) => s.fetchServices);
  const fetchBanners = useCatalogStore((s) => s.fetchBanners);
  const banners = useBannersByPlacement('home_carousel');
  const [services, setServices] = useState<ApiServiceCategory[]>([]);
  const [stores, setStores] = useState<NearbyStoreResult[]>([]);
  const [popularDishes, setPopularDishes] = useState<DishDiscoveryItem[]>([]);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [spotlightRestaurant, setSpotlightRestaurant] = useState<SpotlightRestaurant | null>(null);
  const [unserviceable, setUnserviceable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rawLat = identity?.customerProfile?.defaultLatitude;
  const rawLon = identity?.customerProfile?.defaultLongitude;
  const hasCustomerProfile = Boolean(identity?.customerProfile);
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
  const coordsLat = coords?.latitude ?? null;
  const coordsLon = coords?.longitude ?? null;
  const homeRequestIdRef = useRef(0);
  const inFlightHomeKeyRef = useRef<string | null>(null);
  const [locationLabel, setLocationLabel] = useState<string>(
    () => selectedLocation?.label || 'Locating…',
  );
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);

  const resolveCustomerLocation = useCallback(async () => {
    const applyLocation = (lat: number, lon: number, label: string, addressLine?: string | null) => {
      setCoords((prev) =>
        prev && prev.latitude === lat && prev.longitude === lon
          ? prev
          : { latitude: lat, longitude: lon },
      );
      setLocationLabel(label);
      setSelectedLocation({ label, addressLine: addressLine ?? null, latitude: lat, longitude: lon });
    };

    // 1. Check saved addresses first for a real human-readable default label
    if (hasCustomerProfile) {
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
  }, [hasCustomerProfile, rawLat, rawLon, setSelectedLocation]);

  const loadHomeData = useCallback(async (force = false) => {
    const key = coordsLat !== null && coordsLon !== null ? `${coordsLat},${coordsLon}` : 'no-coords';
    if (!force && inFlightHomeKeyRef.current === key) {
      return;
    }
    const requestId = ++homeRequestIdRef.current;
    inFlightHomeKeyRef.current = key;
    setError(null);
    try {
      const [servicesItems] = await Promise.all([
        fetchServices({ homeOnly: true, force }),
        fetchBanners('home_carousel', { force }),
      ]);
      if (requestId !== homeRequestIdRef.current) return;
      const apiItems = servicesItems.filter((item) => item.status === 'active');
      const existingTypes = new Set(apiItems.map((item) => item.serviceType));
      setServices([
        ...apiItems,
        ...FALLBACK_SERVICES.filter((svc) => !existingTypes.has(svc.serviceType)),
      ]);

      if (coordsLat !== null && coordsLon !== null) {
        const storeServices = apiItems.filter((service) =>
          ['food', 'grocery'].includes(service.serviceType),
        );
        const params = new URLSearchParams({
          latitude: String(coordsLat),
          longitude: String(coordsLon),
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
        if (requestId !== homeRequestIdRef.current) return;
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
      if (requestId !== homeRequestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load home data');
    } finally {
      if (inFlightHomeKeyRef.current === key) {
        inFlightHomeKeyRef.current = null;
      }
      if (requestId === homeRequestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [coordsLat, coordsLon, fetchBanners, fetchServices]);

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
    setAddingDishId(dish.id);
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
      const message = err instanceof Error ? err.message : 'Unable to add item to cart';
      const needsOptions = /modifier|variant|option|customi/i.test(message);
      showToast({
        title: needsOptions ? 'Select dish options' : 'Unable to add to cart',
        description: message,
        tone: needsOptions ? 'info' : 'danger',
      });
      if (needsOptions) {
        router.push(`/products/${dish.id}`);
      }
    } finally {
      setAddingDishId((current) => (current === dish.id ? null : current));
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
      `Your cart has items from ${otherName}. Keep both carts or clear the previous cart?`,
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

  const renderDish = (dish: DishDiscoveryItem, options?: { showStore?: boolean; compact?: boolean }) => (
    <DishCard
      key={dish.id}
      name={dish.name}
      pricePaise={parseDecimalStringToPaise(dish.basePrice)}
      compareAtPricePaise={
        dish.compareAtPrice ? parseDecimalStringToPaise(dish.compareAtPrice) : null
      }
      imageUrl={resolveApiMediaUrl(dish.imageUrl)}
      storeName={options?.showStore === false ? null : dish.storeName}
      isVegetarian={dish.isVegetarian}
      isFeatured={dish.isFeatured}
      isCombo={dish.isCombo}
      ratingAverage={options?.showStore === false ? 0 : dish.storeRatingAverage}
      ratingCount={options?.showStore === false ? 0 : dish.storeRatingCount}
      estimatedDeliveryMinutes={
        options?.showStore === false ? null : dish.estimatedDeliveryMinutes
      }
      distanceKm={options?.showStore === false ? null : dish.distanceKm}
      isOpen={dish.isOpen}
      size={options?.compact ? 'compact' : 'default'}
      quantityInCart={getDishCartLines(dish).reduce((sum, line) => sum + line.quantity, 0)}
      isAdding={addingDishId === dish.id}
      onOpen={() => router.push(`/products/${dish.id}`)}
      onStorePress={
        options?.showStore === false ? undefined : () => router.push(`/stores/${dish.storeId}`)
      }
      onAdd={() => handleQuickAddDish(dish)}
      onViewCart={() => router.push('/cart')}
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

        {/* Quick links: Offers & Orders */}
        <View className="flex-row gap-3">
          <PressableFeedback
            onPress={() => router.push('/offers')}
            accessibilityRole="button"
            accessibilityLabel="Offers and deals"
            className="min-h-[60px] flex-1 flex-row items-center gap-3 rounded-2xl border border-border/70 bg-surface px-3.5 py-2.5"
          >
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-accent/10">
              <HugeiconsIcon icon={Tag01Icon} size={18} color={accent} />
            </View>
            <View className="min-w-0 flex-1">
              <Typography className="text-sm font-bold text-foreground" numberOfLines={1}>
                Offers
              </Typography>
              <Typography className="text-[11px] text-muted" numberOfLines={1}>
                Coupons & deals
              </Typography>
            </View>
          </PressableFeedback>

          <PressableFeedback
            onPress={() => router.push('/orders')}
            accessibilityRole="button"
            accessibilityLabel="Orders and tracking"
            className="min-h-[60px] flex-1 flex-row items-center gap-3 rounded-2xl border border-border/70 bg-surface px-3.5 py-2.5"
          >
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-success/15">
              <HugeiconsIcon icon={Clock01Icon} size={18} color={success} />
            </View>
            <View className="min-w-0 flex-1">
              <Typography className="text-sm font-bold text-foreground" numberOfLines={1}>
                Orders
              </Typography>
              <Typography className="text-[11px] text-muted" numberOfLines={1}>
                Track & reorder
              </Typography>
            </View>
          </PressableFeedback>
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
                imageUrl={resolveApiMediaUrl(banner.imageUrl) ?? undefined}
                width={BANNER_WIDTH}
                onPress={banner.deepLink ? () => router.push(banner.deepLink as never) : undefined}
              />
            ))}
          </ScrollView>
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
          <View className="gap-2">
            <SectionHeader
              title="Popular dishes"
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
          <View className="gap-2">
            <SectionHeader
              title="Featured restaurant"
              onAction={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
              actionLabel="View store"
            />

            <View className="overflow-hidden rounded-3xl border border-border bg-surface">
              {/* Top cover banner */}
              <PressableFeedback
                onPress={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
                accessibilityRole="button"
                accessibilityLabel={`Open ${spotlightRestaurant.storeName}`}
              >
                <View className="h-24 w-full bg-accent/10">
                  {resolveApiMediaUrl(spotlightRestaurant.coverImageUrl) ? (
                    <Image
                      source={{ uri: resolveApiMediaUrl(spotlightRestaurant.coverImageUrl)! }}
                      className="h-full w-full"
                      resizeMode="cover"
                      accessible={false}
                    />
                  ) : null}
                  <View
                    className={`absolute top-2.5 right-2.5 flex-row items-center gap-1 rounded-full px-2.5 py-0.5 ${
                      spotlightRestaurant.isOpen ? 'bg-surface/95' : 'bg-foreground/80'
                    }`}
                  >
                    <View
                      className={`h-1.5 w-1.5 rounded-full ${
                        spotlightRestaurant.isOpen ? 'bg-success' : 'bg-danger'
                      }`}
                    />
                    <Typography
                      className={`text-[10px] font-bold ${
                        spotlightRestaurant.isOpen ? 'text-success' : 'text-background'
                      }`}
                    >
                      {spotlightRestaurant.isOpen ? 'Open' : 'Closed'}
                    </Typography>
                  </View>
                </View>

                {/* Distinct circular logo + name + meta */}
                <View className="flex-row items-center gap-3 px-3.5 pt-3">
                  <View className="h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-secondary">
                    {resolveApiMediaUrl(spotlightRestaurant.logoUrl) ? (
                      <Image
                        source={{ uri: resolveApiMediaUrl(spotlightRestaurant.logoUrl)! }}
                        className="h-full w-full"
                        resizeMode="cover"
                        accessible={false}
                      />
                    ) : (
                      <Typography className="text-lg font-extrabold text-foreground">
                        {(spotlightRestaurant.storeName || 'R').trim().charAt(0).toUpperCase()}
                      </Typography>
                    )}
                  </View>

                  <View className="min-w-0 flex-1 gap-0.5">
                    <View className="flex-row items-center gap-1">
                      <Typography
                        className="shrink text-base font-extrabold text-foreground"
                        numberOfLines={1}
                      >
                        {spotlightRestaurant.storeName}
                      </Typography>
                      <HugeiconsIcon icon={CheckmarkBadge01Icon} size={15} color={accent} />
                    </View>

                    <View className="flex-row flex-wrap items-center gap-x-1.5">
                      {spotlightRestaurant.ratingCount > 0 ? (
                        <View className="flex-row items-center gap-0.5">
                          <HugeiconsIcon icon={StarIcon} size={11} color={warning} />
                          <Typography className="text-xs font-semibold text-foreground">
                            {spotlightRestaurant.ratingAverage.toFixed(1)}
                          </Typography>
                        </View>
                      ) : null}
                      <Typography className="text-xs text-muted">
                        {spotlightRestaurant.estimatedDeliveryMinutes} min ·{' '}
                        {spotlightRestaurant.distanceKm.toFixed(1)} km
                      </Typography>
                    </View>
                  </View>
                </View>

                {spotlightRestaurant.activeOfferTitle ? (
                  <View className="mx-3.5 mt-2 flex-row items-center gap-1.5 self-start rounded-full border border-accent/25 bg-accent/10 px-2.5 py-0.5">
                    <HugeiconsIcon icon={Tag01Icon} size={11} color={accent} />
                    <Typography className="text-[11px] font-bold text-accent" numberOfLines={1}>
                      {spotlightRestaurant.activeOfferTitle}
                    </Typography>
                  </View>
                ) : null}
              </PressableFeedback>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                className="mt-3"
                contentContainerClassName="gap-3 px-3.5 pb-3.5"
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