import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  Location01Icon,
  StarIcon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { Button, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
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
  formatPaiseAsInr,
  MobileScreenHeader,
  parseDecimalStringToPaise,
  SearchBar,
  SegmentedControl,
  SkeletonCard,
  StoreCard,
  detectCurrentLocation,
  isValidGeoPoint,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { resolveApiMediaUrl } from '../../../config/api';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { mobileCustomerApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface ServicesResponse {
  items: Array<{ id: string; name: string; serviceType: string; status: string }>;
}

interface DiscoveryResponse {
  items: NearbyStoreResult[];
  page: number;
  limit: number;
  total: number;
}

interface Coordinates {
  latitude: number;
  longitude: number;
}

type QuickFilter =
  'all' | 'fast_delivery' | 'pure_veg' | 'under_300' | 'offers' | 'open' | 'top_rated';
type SortOption = 'distance' | 'delivery_time' | 'rating';

const PAGE_SIZE = 20;

const CUISINE_CHIPS = [
  'All',
  'Biryani',
  'South Indian',
  'North Indian',
  'Chinese',
  'Pizza',
  'Burgers',
  'Desserts',
  'Healthy',
] as const;

const QUICK_FILTERS: Array<{ id: QuickFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'fast_delivery', label: 'Fast (<30m)' },
  { id: 'pure_veg', label: 'Pure Veg' },
  { id: 'under_300', label: 'Under ₹300' },
  { id: 'offers', label: 'Offers' },
  { id: 'open', label: 'Open Now' },
  { id: 'top_rated', label: 'Rated 4.0+' },
];

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'distance', label: 'Distance' },
  { value: 'delivery_time', label: 'Delivery Time' },
  { value: 'rating', label: 'Rating' },
];

export default function StoreListingScreen() {
  const params = useLocalSearchParams<{ service?: string }>();
  const { showToast } = useToast();
  const [accent, warning] = useThemeColor(['accent', 'warning']);
  const {
    identity,
    cartsByStore,
    activeCartStoreId,
    setActiveCartStore,
    addItemToCart,
    clearStoreCart,
  } = useSession();
  const serviceType = typeof params.service === 'string' ? params.service : '';
  const profileLat = identity?.customerProfile?.defaultLatitude;
  const profileLon = identity?.customerProfile?.defaultLongitude;
  const [coords, setCoords] = useState<Coordinates | null>(() =>
    isValidGeoPoint(profileLat, profileLon)
      ? { latitude: profileLat as number, longitude: profileLon as number }
      : null,
  );
  const [services, setServices] = useState<ServicesResponse['items']>([]);
  const [stores, setStores] = useState<NearbyStoreResult[]>([]);
  const [popularDishes, setPopularDishes] = useState<DishDiscoveryItem[]>([]);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [spotlightRestaurant, setSpotlightRestaurant] = useState<SpotlightRestaurant | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [selectedCuisine, setSelectedCuisine] = useState<string>('All');
  const [sortBy, setSortBy] = useState<SortOption>('distance');
  const [vegOnlyDishes, setVegOnlyDishes] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = useMemo(
    () => services.find((service) => service.serviceType === serviceType)?.name ?? serviceType,
    [services, serviceType],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const resolveCoordinates = useCallback(async () => {
    if (isValidGeoPoint(profileLat, profileLon)) {
      setCoords({ latitude: profileLat as number, longitude: profileLon as number });
      return;
    }
    const addresses =
      await mobileCustomerApi.request<
        Array<{ latitude?: number; longitude?: number; isDefault?: boolean }>
      >('/customers/addresses');
    const preferred = addresses.find((address) => address.isDefault) ?? addresses[0];
    if (preferred && isValidGeoPoint(preferred.latitude, preferred.longitude)) {
      setCoords({
        latitude: preferred.latitude as number,
        longitude: preferred.longitude as number,
      });
      return;
    }
    const detected = await detectCurrentLocation();
    if (detected) setCoords({ latitude: detected.latitude, longitude: detected.longitude });
  }, [profileLat, profileLon]);

  const loadData = useCallback(
    async (nextPage = 1, append = false) => {
      setError(null);
      if (!coords) {
        try {
          await resolveCoordinates();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Unable to resolve delivery location');
        } finally {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
        return;
      }
      try {
        const query = new URLSearchParams({
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
          page: String(nextPage),
          limit: String(PAGE_SIZE),
          sortBy,
          ...(serviceType ? { serviceType } : {}),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(serviceType === 'food' && selectedCuisine !== 'All'
            ? { cuisine: selectedCuisine }
            : {}),
          ...(quickFilter === 'pure_veg' ? { pureVegOnly: 'true' } : {}),
          ...(quickFilter === 'fast_delivery' ? { maxDeliveryMinutes: '30' } : {}),
          ...(quickFilter === 'under_300' ? { maxCostForTwo: '300' } : {}),
          ...(quickFilter === 'offers' ? { offersOnly: 'true' } : {}),
          ...(quickFilter === 'open' ? { openNow: 'true' } : {}),
          ...(quickFilter === 'top_rated' ? { minRating: '4' } : {}),
        });
        const shouldFetchDishes = serviceType === 'food' && !append;
        const dishQuery = new URLSearchParams({
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
          limit: '12',
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        });

        const [serviceResult, discovery, dishesRes] = await Promise.all([
          mobileCustomerApi.request<ServicesResponse>('/services'),
          mobileCustomerApi.request<DiscoveryResponse>(`/discovery/nearby?${query.toString()}`),
          shouldFetchDishes
            ? mobileCustomerApi
                .request<DishDiscoveryResponse>(`/discovery/dishes?${dishQuery.toString()}`)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        setServices(serviceResult.items ?? []);
        setStores((current) => (append ? [...current, ...discovery.items] : discovery.items));
        setPage(discovery.page);
        setTotal(discovery.total);
        if (serviceType !== 'food') {
          setPopularDishes([]);
          setSpotlightRestaurant(null);
        } else if (shouldFetchDishes) {
          setPopularDishes(Array.isArray(dishesRes?.items) ? dishesRes.items : []);
          setSpotlightRestaurant(dishesRes?.spotlightRestaurant ?? null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load nearby stores');
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [
      coords,
      debouncedSearch,
      quickFilter,
      resolveCoordinates,
      selectedCuisine,
      serviceType,
      sortBy,
    ],
  );

  useEffect(() => {
    void resolveCoordinates().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Unable to resolve delivery location');
      setLoading(false);
    });
  }, [resolveCoordinates]);

  useEffect(() => {
    if (coords) void loadData(1, false);
  }, [coords, loadData]);

  const retry = () => {
    setLoading(true);
    setError(null);
    if (coords) {
      void loadData(1, false);
    } else {
      void resolveCoordinates().catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to resolve delivery location');
        setLoading(false);
      });
    }
  };

  const currentService = services.find((service) => service.serviceType === serviceType);
  const storeServices = services.filter(
    (service) => service.status !== 'disabled' && ['food', 'grocery'].includes(service.serviceType),
  );
  const unsupportedActiveService = Boolean(
    serviceType &&
    !['food', 'grocery'].includes(serviceType) &&
    currentService?.status !== 'disabled',
  );

  const filteredStores = useMemo(() => {
    const base =
      quickFilter === 'fast_delivery'
        ? stores.filter(
            (s) =>
              typeof s.estimatedDeliveryMinutes === 'number' && s.estimatedDeliveryMinutes <= 30,
          )
        : quickFilter === 'pure_veg'
          ? stores.filter((s) => Boolean(s.isPureVeg))
          : quickFilter === 'under_300'
            ? stores.filter((s) => typeof s.costForTwo === 'number' && s.costForTwo <= 300)
            : quickFilter === 'offers'
              ? stores.filter((s) => Boolean(s.activeOfferTitle?.trim()))
              : quickFilter === 'open'
                ? stores.filter((s) => s.isOpen)
                : quickFilter === 'top_rated'
                  ? stores.filter((s) => s.ratingCount > 0 && s.ratingAverage >= 4)
                  : stores;

    // oxlint-disable-next-line unicorn/no-array-sort
    return base.slice().sort((a, b) => {
      if (sortBy === 'delivery_time') {
        const aEta = a.estimatedDeliveryMinutes ?? Number.MAX_SAFE_INTEGER;
        const bEta = b.estimatedDeliveryMinutes ?? Number.MAX_SAFE_INTEGER;
        if (aEta !== bEta) {
          return aEta - bEta;
        }
        return a.distanceKm - b.distanceKm;
      }
      if (sortBy === 'rating') {
        if (b.ratingAverage !== a.ratingAverage) return b.ratingAverage - a.ratingAverage;
        if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
      }
      return a.distanceKm - b.distanceKm;
    });
  }, [quickFilter, sortBy, stores]);

  const visiblePopularDishes = useMemo(
    () => (vegOnlyDishes ? popularDishes.filter((dish) => dish.isVegetarian) : popularDishes),
    [popularDishes, vegOnlyDishes],
  );

  const categoryHeading =
    serviceType === 'food'
      ? 'Top Restaurants'
      : serviceType === 'grocery'
        ? 'Top Grocery Stores'
        : `Top ${title || 'Stores'}`;

  const cartSummaries = Object.values(cartsByStore);
  const cartItemCount = cartSummaries.reduce((totalCount, cart) => totalCount + cart.itemCount, 0);
  const cartSubtotalPaise = cartSummaries.reduce(
    (totalAmount, cart) => totalAmount + cart.subtotalPaise,
    0,
  );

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

  const renderHorizontalDishCard = (
    dish: DishDiscoveryItem,
    options?: { showStore?: boolean; compact?: boolean },
  ) => {
    const showStore = options?.showStore ?? true;
    const compact = options?.compact ?? false;
    const storeCart = cartsByStore[dish.storeId];
    const matchingLines = storeCart?.items.filter((line) => line.catalogItemId === dish.id) ?? [];
    const quantityInCart = matchingLines.reduce((sum, line) => sum + line.quantity, 0);

    return (
      <DishCard
        key={dish.id}
        name={dish.name}
        pricePaise={parseDecimalStringToPaise(dish.basePrice)}
        compareAtPricePaise={
          dish.compareAtPrice ? parseDecimalStringToPaise(dish.compareAtPrice) : null
        }
        imageUrl={resolveApiMediaUrl(dish.imageUrl)}
        storeName={showStore ? dish.storeName : null}
        isVegetarian={dish.isVegetarian}
        isFeatured={dish.isFeatured}
        isCombo={dish.isCombo}
        ratingAverage={showStore ? dish.storeRatingAverage : 0}
        ratingCount={showStore ? dish.storeRatingCount : 0}
        estimatedDeliveryMinutes={showStore ? dish.estimatedDeliveryMinutes : null}
        distanceKm={showStore ? dish.distanceKm : null}
        isOpen={dish.isOpen}
        size={compact ? 'compact' : 'default'}
        quantityInCart={quantityInCart}
        isAdding={addingDishId === dish.id}
        onOpen={() => router.push(`/products/${dish.id}`)}
        onStorePress={showStore ? () => router.push(`/stores/${dish.storeId}`) : undefined}
        onAdd={() => handleQuickAddDish(dish)}
        onViewCart={() => router.push('/cart')}
      />
    );
  };

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen
        options={{
          headerShown: true,
          header: () => (
            <MobileScreenHeader
              title={title || 'Nearby Stores'}
              description="Serviceable stores near your location"
              onBack={() => router.back()}
              actionLabel="Location"
              actionIcon={Location01Icon}
              onActionPress={() => setLocationSheetOpen(true)}
              actionAccessibilityLabel="Change delivery location"
              withSafeAreaTop
              bordered
            />
          ),
        }}
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 p-4 pb-24"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadData(1, false);
            }}
          />
        }
      >
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder={
            serviceType === 'food'
              ? 'Search for restaurants or dishes'
              : serviceType === 'grocery'
                ? 'Search grocery stores'
                : 'Search stores'
          }
        />

        {storeServices.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row gap-2">
              {storeServices.map((service) => {
                const selected = service.serviceType === serviceType;
                return (
                  <PressableFeedback
                    key={service.id}
                    onPress={() =>
                      router.replace(
                        `/stores?service=${encodeURIComponent(service.serviceType)}` as never,
                      )
                    }
                    className={`rounded-full border px-4 py-2 ${
                      selected ? 'border-accent bg-accent' : 'border-border bg-surface'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        selected ? 'text-white' : 'text-foreground'
                      }`}
                    >
                      {service.name}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </View>
          </ScrollView>
        ) : null}

        {!unsupportedActiveService ? (
          <View className="gap-2.5">
            {serviceType === 'food' ? (
              <View className="gap-1.5">
                <Text className="text-xs font-bold text-muted">What&apos;s on your mind?</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View className="flex-row gap-2">
                    {CUISINE_CHIPS.map((cuisine) => {
                      const active = selectedCuisine === cuisine;
                      return (
                        <PressableFeedback
                          key={cuisine}
                          onPress={() => setSelectedCuisine(cuisine)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          className={`rounded-full border px-3.5 py-1.5 ${
                            active ? 'border-accent bg-accent' : 'border-border bg-surface'
                          }`}
                        >
                          <Text
                            className={`text-xs font-semibold ${
                              active ? 'text-white' : 'text-foreground'
                            }`}
                          >
                            {cuisine}
                          </Text>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-2">
                {QUICK_FILTERS.map((chip) => {
                  const selected = quickFilter === chip.id;
                  return (
                    <PressableFeedback
                      key={chip.id}
                      onPress={() => setQuickFilter(chip.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      className={`rounded-full border px-3.5 py-1.5 ${
                        selected ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          selected ? 'text-accent' : 'text-foreground'
                        }`}
                      >
                        {chip.label}
                      </Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            </ScrollView>
            <View className="flex-row items-center justify-between gap-3">
              <Text className="text-xs font-semibold text-muted">Sort by</Text>
              <View className="w-64">
                <SegmentedControl options={SORT_OPTIONS} value={sortBy} onChange={setSortBy} />
              </View>
            </View>
          </View>
        ) : null}

        {!unsupportedActiveService &&
        !loading &&
        !error &&
        coords &&
        serviceType === 'food' &&
        popularDishes.length > 0 ? (
          <View className="gap-2.5">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-1">
                <Text className="text-base font-extrabold text-foreground">Popular Dishes</Text>
                <Text className="text-xs text-muted">Order top-rated dishes directly</Text>
              </View>
              <PressableFeedback
                onPress={() => setVegOnlyDishes((prev) => !prev)}
                accessibilityRole="button"
                accessibilityState={{ selected: vegOnlyDishes }}
                className={`flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 ${
                  vegOnlyDishes ? 'border-success bg-success/10' : 'border-border bg-surface'
                }`}
              >
                <View className="h-3 w-3 items-center justify-center rounded border border-success">
                  <View className="h-1.5 w-1.5 rounded-full bg-success" />
                </View>
                <Text
                  className={`text-[11px] font-semibold ${
                    vegOnlyDishes ? 'text-success' : 'text-foreground'
                  }`}
                >
                  Pure Veg
                </Text>
              </PressableFeedback>
              <Button
                variant="ghost"
                size="sm"
                onPress={() =>
                  router.push(
                    (debouncedSearch
                      ? `/dishes?search=${encodeURIComponent(debouncedSearch)}`
                      : '/dishes') as never,
                  )
                }
                className="min-h-10 rounded-xl px-2"
              >
                <Button.Label className="text-xs font-semibold text-accent">See all →</Button.Label>
              </Button>
            </View>
            {visiblePopularDishes.length === 0 ? (
              <View className="rounded-2xl border border-border bg-surface p-4">
                <Text className="text-xs text-muted">
                  No vegetarian dishes matched in this batch. Toggle Pure Veg off to see all dishes.
                </Text>
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
                <View className="flex-row gap-3 px-1">
                  {visiblePopularDishes.map((dish) =>
                    renderHorizontalDishCard(dish, { showStore: true }),
                  )}
                </View>
              </ScrollView>
            )}
          </View>
        ) : null}

        {!unsupportedActiveService &&
        !loading &&
        !error &&
        coords &&
        serviceType === 'food' &&
        !debouncedSearch &&
        spotlightRestaurant &&
        spotlightRestaurant.dishes.length > 0 ? (
          <View className="gap-2.5">
            <View className="flex-row items-center justify-between">
              <View>
                <Text className="text-[10px] font-bold tracking-wider text-accent uppercase">
                  One Restaurant Pick
                </Text>
                <Text className="text-base font-extrabold text-foreground">
                  Featured Restaurant
                </Text>
              </View>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
                className="min-h-10 rounded-xl px-2"
              >
                <Button.Label className="text-xs font-semibold text-accent">See all →</Button.Label>
              </Button>
            </View>

            <View className="gap-3 rounded-3xl border border-border bg-surface p-3.5 shadow-none">
              <PressableFeedback
                onPress={() => router.push(`/stores/${spotlightRestaurant.storeId}`)}
                accessibilityRole="button"
                accessibilityLabel={`Open ${spotlightRestaurant.storeName}`}
                className="flex-row items-center gap-3 active:opacity-85"
              >
                <View className="h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-accent/10">
                  {resolveApiMediaUrl(spotlightRestaurant.coverImageUrl) ? (
                    <Image
                      source={{ uri: resolveApiMediaUrl(spotlightRestaurant.coverImageUrl)! }}
                      className="h-full w-full"
                      resizeMode="cover"
                    />
                  ) : (
                    <Text className="text-lg font-extrabold text-accent">
                      {(spotlightRestaurant.storeName || 'R').trim().charAt(0).toUpperCase()}
                    </Text>
                  )}
                </View>

                <View className="flex-1 gap-0.5">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="flex-1 text-base font-bold text-foreground" numberOfLines={1}>
                      {spotlightRestaurant.storeName}
                    </Text>
                    <View
                      className={
                        spotlightRestaurant.isOpen
                          ? 'rounded-full bg-success/15 px-2 py-0.5'
                          : 'rounded-full bg-danger/10 px-2 py-0.5'
                      }
                    >
                      <Text
                        className={
                          spotlightRestaurant.isOpen
                            ? 'text-[10px] font-semibold text-success'
                            : 'text-[10px] font-semibold text-danger'
                        }
                      >
                        {spotlightRestaurant.isOpen ? 'Open' : 'Closed'}
                      </Text>
                    </View>
                  </View>

                  <View className="flex-row flex-wrap items-center gap-1.5">
                    {spotlightRestaurant.ratingCount > 0 ? (
                      <View className="flex-row items-center gap-0.5">
                        <HugeiconsIcon icon={StarIcon} size={11} color={warning} />
                        <Text className="text-xs font-semibold text-foreground">
                          {spotlightRestaurant.ratingAverage.toFixed(1)} (
                          {spotlightRestaurant.ratingCount})
                        </Text>
                        <Text className="text-xs text-muted">•</Text>
                      </View>
                    ) : null}
                    <Text className="text-xs font-medium text-muted">
                      {spotlightRestaurant.estimatedDeliveryMinutes} min •{' '}
                      {spotlightRestaurant.distanceKm.toFixed(1)} km
                    </Text>
                  </View>

                  {spotlightRestaurant.activeOfferTitle ? (
                    <View className="mt-0.5 flex-row items-center gap-1 self-start rounded-full border border-accent/20 bg-accent/10 px-2 py-0.5">
                      <HugeiconsIcon icon={Tag01Icon} size={10} color={accent} />
                      <Text className="text-[10px] font-bold text-accent" numberOfLines={1}>
                        {spotlightRestaurant.activeOfferTitle}
                      </Text>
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

        {unsupportedActiveService ? (
          <AppEmptyState
            title={
              currentService?.status === 'coming_soon'
                ? `${title || 'This service'} is coming soon`
                : 'This service is not available yet'
            }
            description="Store discovery is currently available for Food and Grocery services."
          />
        ) : loading ? (
          <View className="gap-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </View>
        ) : error ? (
          <AppEmptyState
            title="Unable to load stores"
            description={error}
            action={
              <Button onPress={retry}>
                <Button.Label>Retry</Button.Label>
              </Button>
            }
          />
        ) : !coords ? (
          <AppEmptyState
            title="Choose a delivery location"
            description="Stores are shown based on the location you select."
            action={
              <Button onPress={() => setLocationSheetOpen(true)}>
                <Button.Label>Choose address</Button.Label>
              </Button>
            }
          />
        ) : filteredStores.length === 0 ? (
          <AppEmptyState
            title={stores.length > 0 ? 'No matching stores' : 'No stores nearby'}
            description={
              stores.length > 0
                ? 'Try clearing your filter or search query.'
                : 'Try another service or update your delivery address.'
            }
            action={
              stores.length > 0 ? (
                <Button
                  variant="secondary"
                  onPress={() => {
                    setQuickFilter('all');
                    setSearch('');
                  }}
                >
                  <Button.Label>Reset filters</Button.Label>
                </Button>
              ) : (
                <Button variant="secondary" onPress={() => router.push('/addresses')}>
                  <Button.Label>Change address</Button.Label>
                </Button>
              )
            }
          />
        ) : (
          <View className="gap-3">
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-extrabold text-foreground">{categoryHeading}</Text>
              <Text className="text-xs font-medium text-muted">
                {filteredStores.length} of {total}
              </Text>
            </View>
            {filteredStores.map((store) => (
              <StoreCard
                key={store.storeId}
                store={store}
                onSelect={() => router.push(`/stores/${store.storeId}`)}
              />
            ))}
            {stores.length < total ? (
              <Button
                variant="secondary"
                className="rounded-full"
                isDisabled={loadingMore}
                onPress={() => {
                  setLoadingMore(true);
                  void loadData(page + 1, true);
                }}
              >
                {loadingMore ? <AppLoader /> : <Button.Label>Load more</Button.Label>}
              </Button>
            ) : null}
          </View>
        )}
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
        onLocationSelected={() => {
          void resolveCoordinates().then(() => retry());
        }}
      />
    </View>
  );
}
