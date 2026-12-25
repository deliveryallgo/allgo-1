import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from 'react';
import {
  Alert,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowLeft01Icon,
  Location01Icon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { Button, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { resolveApiMediaUrl } from '../../../config/api';
import type { DishDiscoveryItem, DishDiscoveryResponse } from '@org/types';
import {
  AppEmptyState,
  CartFloatingBar,
  DishCard,
  SearchBar,
  SegmentedControl,
  SkeletonCard,
  detectCurrentLocation,
  formatPaiseAsInr,
  isValidGeoPoint,
  parseDecimalStringToPaise,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { mobileCustomerApi } from '../../../lib/auth';
import { useLocationStore } from '../../../store/location.store';
import { useSession } from '../../../store/session';

type SortOption = 'recommended' | 'rating' | 'price';

const PAGE_SIZE = 20;

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'recommended', label: 'Top Picks' },
  { value: 'rating', label: 'Rating' },
  { value: 'price', label: 'Price' },
];

export default function DishesExplorerScreen() {
  const params = useLocalSearchParams<{
    search?: string;
    vegOnly?: string;
    comboOnly?: string;
    offersOnly?: string;
  }>();
  const { showToast } = useToast();
  const [accent, foreground] = useThemeColor(['accent', 'foreground']);
  const {
    identity,
    cartsByStore,
    activeCartStoreId,
    setActiveCartStore,
    addItemToCart,
    clearStoreCart,
  } = useSession();

  const selectedLocation = useLocationStore((s) => s.selectedLocation);
  const profileLat = identity?.customerProfile?.defaultLatitude;
  const profileLon = identity?.customerProfile?.defaultLongitude;
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(() => {
    if (selectedLocation && isValidGeoPoint(selectedLocation.latitude, selectedLocation.longitude)) {
      return { latitude: selectedLocation.latitude, longitude: selectedLocation.longitude };
    }
    return isValidGeoPoint(profileLat, profileLon)
      ? { latitude: profileLat as number, longitude: profileLon as number }
      : null;
  });
  const coordsLat = coords?.latitude ?? null;
  const coordsLon = coords?.longitude ?? null;
  const requestIdRef = useRef(0);
  const inFlightQueryKeyRef = useRef<string | null>(null);

  const [dishes, setDishes] = useState<DishDiscoveryItem[]>([]);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [search, setSearch] = useState(typeof params.search === 'string' ? params.search : '');
  const [debouncedSearch, setDebouncedSearch] = useState(
    typeof params.search === 'string' ? params.search.trim() : '',
  );
  const [vegOnly, setVegOnly] = useState(params.vegOnly === 'true');
  const [comboOnly, setComboOnly] = useState(params.comboOnly === 'true');
  const [offersOnly, setOffersOnly] = useState(params.offersOnly === 'true');
  const [sortBy, setSortBy] = useState<SortOption>('recommended');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const updateCoordsIfChanged = useCallback((latitude: number, longitude: number) => {
    setCoords((prev) =>
      prev && prev.latitude === latitude && prev.longitude === longitude
        ? prev
        : { latitude, longitude },
    );
  }, []);

  const resolveCoordinates = useCallback(async () => {
    if (selectedLocation && isValidGeoPoint(selectedLocation.latitude, selectedLocation.longitude)) {
      updateCoordsIfChanged(selectedLocation.latitude, selectedLocation.longitude);
      return;
    }
    if (isValidGeoPoint(profileLat, profileLon)) {
      updateCoordsIfChanged(profileLat as number, profileLon as number);
      return;
    }
    try {
      const addresses =
        await mobileCustomerApi.request<
          Array<{ latitude?: number; longitude?: number; isDefault?: boolean }>
        >('/customers/addresses');
      const preferred = addresses.find((address) => address.isDefault) ?? addresses[0];
      if (preferred && isValidGeoPoint(preferred.latitude, preferred.longitude)) {
        updateCoordsIfChanged(preferred.latitude as number, preferred.longitude as number);
        return;
      }
    } catch {
      // Fall back to device location
    }
    const detected = await detectCurrentLocation();
    if (detected) {
      updateCoordsIfChanged(detected.latitude, detected.longitude);
    }
  }, [profileLat, profileLon, selectedLocation, updateCoordsIfChanged]);

  const loadDishes = useCallback(
    async (nextPage = 1, append = false, force = false) => {
      setError(null);
      if (coordsLat === null || coordsLon === null) {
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

      const queryKey = [
        coordsLat,
        coordsLon,
        nextPage,
        debouncedSearch,
        vegOnly ? 'veg' : 'all',
        comboOnly ? 'combo' : 'all',
        append ? 'append' : 'replace',
      ].join('|');

      if (!force && inFlightQueryKeyRef.current === queryKey) {
        return;
      }

      const requestId = ++requestIdRef.current;
      inFlightQueryKeyRef.current = queryKey;

      try {
        const query = new URLSearchParams({
          latitude: String(coordsLat),
          longitude: String(coordsLon),
          page: String(nextPage),
          limit: String(PAGE_SIZE),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(vegOnly ? { vegOnly: 'true' } : {}),
          ...(comboOnly ? { comboOnly: 'true' } : {}),
        });
        const response = await mobileCustomerApi.request<DishDiscoveryResponse>(
          `/discovery/dishes?${query.toString()}`,
        );
        if (requestId !== requestIdRef.current) return;
        const nextItems = Array.isArray(response.items) ? response.items : [];
        setDishes((current) => (append ? [...current, ...nextItems] : nextItems));
        setPage(response.page ?? nextPage);
        setTotal(response.total ?? nextItems.length);
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load dishes');
      } finally {
        if (inFlightQueryKeyRef.current === queryKey) {
          inFlightQueryKeyRef.current = null;
        }
        if (requestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [comboOnly, coordsLat, coordsLon, debouncedSearch, resolveCoordinates, vegOnly],
  );

  useEffect(() => {
    if (coordsLat !== null && coordsLon !== null) return;
    void resolveCoordinates().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Unable to resolve delivery location');
      setLoading(false);
    });
  }, [coordsLat, coordsLon, resolveCoordinates]);

  useEffect(() => {
    if (coordsLat !== null && coordsLon !== null) {
      setLoading(true);
      void loadDishes(1, false);
    }
  }, [coordsLat, coordsLon, loadDishes]);

  const retry = () => {
    setLoading(true);
    setError(null);
    if (coordsLat !== null && coordsLon !== null) {
      void loadDishes(1, false, true);
    } else {
      void resolveCoordinates().catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to resolve delivery location');
        setLoading(false);
      });
    }
  };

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

  const displayedDishes = useMemo(() => {
    const filtered = offersOnly
      ? dishes.filter((dish) => {
          const pricePaise = parseDecimalStringToPaise(dish.basePrice);
          const comparePaise = dish.compareAtPrice
            ? parseDecimalStringToPaise(dish.compareAtPrice)
            : 0;
          return comparePaise > pricePaise;
        })
      : dishes;

    if (sortBy === 'recommended') return filtered;

    // oxlint-disable-next-line unicorn/no-array-sort
    return filtered.slice().sort((a, b) => {
      if (sortBy === 'rating') {
        if (b.storeRatingAverage !== a.storeRatingAverage) {
          return b.storeRatingAverage - a.storeRatingAverage;
        }
        return a.distanceKm - b.distanceKm;
      }
      const priceA = parseDecimalStringToPaise(a.basePrice);
      const priceB = parseDecimalStringToPaise(b.basePrice);
      if (priceA !== priceB) return priceA - priceB;
      return a.distanceKm - b.distanceKm;
    });
  }, [dishes, offersOnly, sortBy]);

  const hasActiveFilters = vegOnly || comboOnly || offersOnly || Boolean(search.trim());
  const cartSummaries = Object.values(cartsByStore);
  const cartItemCount = cartSummaries.reduce((sum, cart) => sum + cart.itemCount, 0);
  const cartSubtotalPaise = cartSummaries.reduce((sum, cart) => sum + cart.subtotalPaise, 0);

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 p-4 pb-24"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadDishes(1, false, true);
            }}
          />
        }
      >
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-1 flex-row items-center gap-2.5">
            <PressableFeedback
              onPress={() => router.back()}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              className="h-9 w-9 items-center justify-center rounded-full border border-border bg-surface"
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} size={18} color={foreground} />
            </PressableFeedback>
            <View className="flex-1 gap-0.5">
              <Text className="text-xl font-extrabold text-foreground">Popular Dishes</Text>
              <Text className="text-xs text-muted" numberOfLines={1}>
                Fresh meals & value combos near you
              </Text>
            </View>
          </View>
          <PressableFeedback
            onPress={() => setLocationSheetOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Change delivery location"
            className="flex-row items-center gap-1 rounded-full border border-border bg-surface px-3 py-1.5"
          >
            <HugeiconsIcon icon={Location01Icon} size={14} color={accent} />
            <Text className="text-xs font-semibold text-accent">Location</Text>
          </PressableFeedback>
        </View>

        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search dishes, cuisines, or combos..."
        />

        <View className="gap-2.5">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row items-center gap-2">
              <PressableFeedback
                onPress={() => setVegOnly((prev) => !prev)}
                accessibilityRole="button"
                accessibilityState={{ selected: vegOnly }}
                className={`flex-row items-center gap-1.5 rounded-full border px-3.5 py-1.5 ${
                  vegOnly ? 'border-success bg-success/10' : 'border-border bg-surface'
                }`}
              >
                <View className="h-3.5 w-3.5 items-center justify-center rounded border border-success">
                  <View className="h-1.5 w-1.5 rounded-full bg-success" />
                </View>
                <Text
                  className={`text-xs font-semibold ${vegOnly ? 'text-success' : 'text-foreground'}`}
                >
                  Veg Only
                </Text>
              </PressableFeedback>

              <PressableFeedback
                onPress={() => setComboOnly((prev) => !prev)}
                accessibilityRole="button"
                accessibilityState={{ selected: comboOnly }}
                className={`rounded-full border px-3.5 py-1.5 ${
                  comboOnly ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    comboOnly ? 'text-accent' : 'text-foreground'
                  }`}
                >
                  Combos
                </Text>
              </PressableFeedback>

              <PressableFeedback
                onPress={() => setOffersOnly((prev) => !prev)}
                accessibilityRole="button"
                accessibilityState={{ selected: offersOnly }}
                className={`flex-row items-center gap-1 rounded-full border px-3.5 py-1.5 ${
                  offersOnly ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                }`}
              >
                <HugeiconsIcon
                  icon={Tag01Icon}
                  size={12}
                  color={offersOnly ? accent : foreground}
                />
                <Text
                  className={`text-xs font-semibold ${
                    offersOnly ? 'text-accent' : 'text-foreground'
                  }`}
                >
                  Offers
                </Text>
              </PressableFeedback>

              {hasActiveFilters ? (
                <PressableFeedback
                  onPress={() => {
                    setVegOnly(false);
                    setComboOnly(false);
                    setOffersOnly(false);
                    setSearch('');
                  }}
                  accessibilityRole="button"
                  className="rounded-full border border-border bg-surface-secondary px-3 py-1.5"
                >
                  <Text className="text-xs font-semibold text-muted">Reset</Text>
                </PressableFeedback>
              ) : null}
            </View>
          </ScrollView>

          <View className="flex-row items-center justify-between gap-3">
            <Text className="text-xs font-semibold text-muted">
              {loading ? 'Loading...' : `${displayedDishes.length} of ${total} dishes`}
            </Text>
            <View className="w-56">
              <SegmentedControl options={SORT_OPTIONS} value={sortBy} onChange={setSortBy} />
            </View>
          </View>
        </View>

        {loading ? (
          <View className="gap-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </View>
        ) : error ? (
          <AppEmptyState
            title="Unable to load dishes"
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
            description="Dishes are shown based on restaurants serviceable in your area."
            action={
              <Button onPress={() => setLocationSheetOpen(true)}>
                <Button.Label>Choose address</Button.Label>
              </Button>
            }
          />
        ) : displayedDishes.length === 0 ? (
          <AppEmptyState
            title={hasActiveFilters ? 'No matching dishes' : 'No dishes available nearby'}
            description={
              hasActiveFilters
                ? 'Try clearing your dietary, combo, or offer filters.'
                : 'Check back soon or update your delivery address.'
            }
            action={
              hasActiveFilters ? (
                <Button
                  variant="secondary"
                  onPress={() => {
                    setVegOnly(false);
                    setComboOnly(false);
                    setOffersOnly(false);
                    setSearch('');
                  }}
                >
                  <Button.Label>Reset filters</Button.Label>
                </Button>
              ) : (
                <Button variant="secondary" onPress={() => setLocationSheetOpen(true)}>
                  <Button.Label>Change address</Button.Label>
                </Button>
              )
            }
          />
        ) : (
          <View className="gap-5">
            {Array.from(
              { length: Math.ceil(displayedDishes.length / 2) },
              (_, rowIndex) => displayedDishes.slice(rowIndex * 2, rowIndex * 2 + 2),
            ).map((pair, rowIndex) => (
              <View key={`dish-row-${pair[0]?.id ?? rowIndex}`} className="flex-row gap-3">
                {pair.map((dish) => {
                  const storeCart = cartsByStore[dish.storeId];
                  const matchingLines =
                    storeCart?.items.filter((line) => line.catalogItemId === dish.id) ?? [];
                  const quantityInCart = matchingLines.reduce((sum, line) => sum + line.quantity, 0);

                  return (
                    <DishCard
                      key={dish.id}
                      name={dish.name}
                      pricePaise={parseDecimalStringToPaise(dish.basePrice)}
                      compareAtPricePaise={
                        dish.compareAtPrice
                          ? parseDecimalStringToPaise(dish.compareAtPrice)
                          : null
                      }
                      imageUrl={resolveApiMediaUrl(dish.imageUrl)}
                      storeName={dish.storeName}
                      isVegetarian={dish.isVegetarian}
                      isFeatured={dish.isFeatured}
                      isCombo={dish.isCombo}
                      ratingAverage={dish.storeRatingAverage}
                      ratingCount={dish.storeRatingCount}
                      estimatedDeliveryMinutes={dish.estimatedDeliveryMinutes}
                      distanceKm={dish.distanceKm}
                      isOpen={dish.isOpen}
                      quantityInCart={quantityInCart}
                      isAdding={addingDishId === dish.id}
                      fullWidth
                      onOpen={() => router.push(`/products/${dish.id}`)}
                      onStorePress={() => router.push(`/stores/${dish.storeId}`)}
                      onAdd={() => handleQuickAddDish(dish)}
                      onViewCart={() => router.push('/cart')}
                    />
                  );
                })}
                {pair.length === 1 ? <View className="flex-1" /> : null}
              </View>
            ))}

            {dishes.length < total && !offersOnly ? (
              <Button
                variant="secondary"
                className="rounded-full"
                isDisabled={loadingMore}
                onPress={() => {
                  setLoadingMore(true);
                  void loadDishes(page + 1, true);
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
