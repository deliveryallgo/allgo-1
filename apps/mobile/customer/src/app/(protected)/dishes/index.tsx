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
import { router, useLocalSearchParams } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowLeft01Icon,
  Location01Icon,
  Restaurant01Icon,
  StarIcon,
  Tag01Icon,
} from '@hugeicons/core-free-icons';
import { Button, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { resolveApiMediaUrl } from '../../../config/api';
import type { DishDiscoveryItem, DishDiscoveryResponse } from '@org/types';
import {
  AppEmptyState,
  CartFloatingBar,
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
  const [accent, foreground, warning] = useThemeColor(['accent', 'foreground', 'warning']);
  const {
    identity,
    cartsByStore,
    activeCartStoreId,
    setActiveCartStore,
    addItemToCart,
    updateLineQuantity,
    clearStoreCart,
  } = useSession();

  const profileLat = identity?.customerProfile?.defaultLatitude;
  const profileLon = identity?.customerProfile?.defaultLongitude;
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(() =>
    isValidGeoPoint(profileLat, profileLon)
      ? { latitude: profileLat as number, longitude: profileLon as number }
      : null,
  );

  const [dishes, setDishes] = useState<DishDiscoveryItem[]>([]);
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

  const resolveCoordinates = useCallback(async () => {
    if (isValidGeoPoint(profileLat, profileLon)) {
      setCoords({ latitude: profileLat as number, longitude: profileLon as number });
      return;
    }
    try {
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
    } catch {
      // Fall back to device location
    }
    const detected = await detectCurrentLocation();
    if (detected) {
      setCoords({ latitude: detected.latitude, longitude: detected.longitude });
    }
  }, [profileLat, profileLon]);

  const loadDishes = useCallback(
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
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(vegOnly ? { vegOnly: 'true' } : {}),
          ...(comboOnly ? { comboOnly: 'true' } : {}),
        });
        const response = await mobileCustomerApi.request<DishDiscoveryResponse>(
          `/discovery/dishes?${query.toString()}`,
        );
        const nextItems = Array.isArray(response.items) ? response.items : [];
        setDishes((current) => (append ? [...current, ...nextItems] : nextItems));
        setPage(response.page ?? nextPage);
        setTotal(response.total ?? nextItems.length);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load dishes');
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [comboOnly, coords, debouncedSearch, resolveCoordinates, vegOnly],
  );

  useEffect(() => {
    void resolveCoordinates().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Unable to resolve delivery location');
      setLoading(false);
    });
  }, [resolveCoordinates]);

  useEffect(() => {
    if (coords) {
      setLoading(true);
      void loadDishes(1, false);
    }
  }, [coords, loadDishes]);

  const retry = () => {
    setLoading(true);
    setError(null);
    if (coords) {
      void loadDishes(1, false);
    } else {
      void resolveCoordinates().catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to resolve delivery location');
        setLoading(false);
      });
    }
  };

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
      const message = err instanceof Error ? err.message : 'Please choose options on item page';
      showToast({
        title: 'Select dish options',
        description: message,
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
              void loadDishes(1, false);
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
          <View className="gap-3">
            {displayedDishes.map((dish) => {
              const pricePaise = parseDecimalStringToPaise(dish.basePrice);
              const compareAtPaise = dish.compareAtPrice
                ? parseDecimalStringToPaise(dish.compareAtPrice)
                : 0;
              const showCompareAt = compareAtPaise > pricePaise;
              const savingsPaise = showCompareAt ? compareAtPaise - pricePaise : 0;

              const storeCart = cartsByStore[dish.storeId];
              const matchingLines =
                storeCart?.items.filter((line) => line.catalogItemId === dish.id) ?? [];
              const quantityInCart = matchingLines.reduce((sum, line) => sum + line.quantity, 0);

              return (
                <View
                  key={dish.id}
                  className="rounded-3xl border border-border bg-surface p-3.5 shadow-none"
                >
                  <View className="flex-row items-start justify-between gap-3">
                    <PressableFeedback
                      onPress={() => router.push(`/products/${dish.id}`)}
                      accessibilityRole="button"
                      accessibilityLabel={`View ${dish.name}`}
                      className="flex-1 gap-1.5 active:opacity-85"
                    >
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        <View
                          className={`h-4 w-4 items-center justify-center rounded border ${
                            dish.isVegetarian ? 'border-success' : 'border-danger'
                          }`}
                          accessibilityLabel={dish.isVegetarian ? 'Vegetarian' : 'Non-vegetarian'}
                        >
                          <View
                            className={`h-2 w-2 rounded-full ${
                              dish.isVegetarian ? 'bg-success' : 'bg-danger'
                            }`}
                          />
                        </View>
                        {dish.isFeatured ? (
                          <View className="rounded-full bg-warning/15 px-2 py-0.5">
                            <Text className="text-[10px] font-bold text-warning">Bestseller</Text>
                          </View>
                        ) : null}
                        {dish.isCombo ? (
                          <View className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5">
                            <Text className="text-[10px] font-bold text-accent">
                              {dish.comboItems.length > 0
                                ? `Combo · ${dish.comboItems.length} items`
                                : 'Combo Pack'}
                            </Text>
                          </View>
                        ) : null}
                        {savingsPaise > 0 ? (
                          <View className="rounded-full bg-success/15 px-2 py-0.5">
                            <Text className="text-[10px] font-bold text-success">
                              Save {formatPaiseAsInr(savingsPaise)}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Text className="text-base font-bold text-foreground" numberOfLines={2}>
                        {dish.name}
                      </Text>

                      {dish.categoryName ? (
                        <Text className="text-[11px] font-medium text-muted" numberOfLines={1}>
                          {dish.categoryName}
                        </Text>
                      ) : null}

                      {dish.description ? (
                        <Text className="text-xs leading-4 text-muted" numberOfLines={2}>
                          {dish.description}
                        </Text>
                      ) : null}

                      <View className="mt-0.5 flex-row flex-wrap items-center gap-2">
                        <Text className="text-base font-extrabold text-foreground">
                          {formatPaiseAsInr(pricePaise)}
                        </Text>
                        {showCompareAt ? (
                          <Text className="text-xs font-medium text-muted line-through">
                            {formatPaiseAsInr(compareAtPaise)}
                          </Text>
                        ) : null}
                      </View>
                    </PressableFeedback>

                    <View className="w-24 items-center gap-2">
                      <PressableFeedback
                        onPress={() => router.push(`/products/${dish.id}`)}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${dish.name}`}
                      >
                        {resolveApiMediaUrl(dish.imageUrl) ? (
                          <Image
                            source={{ uri: resolveApiMediaUrl(dish.imageUrl)! }}
                            className="h-20 w-24 rounded-2xl bg-background"
                            resizeMode="cover"
                          />
                        ) : (
                          <View className="h-20 w-24 items-center justify-center rounded-2xl bg-accent/10">
                            <HugeiconsIcon icon={Restaurant01Icon} size={24} color={accent} />
                          </View>
                        )}
                      </PressableFeedback>

                      {quantityInCart > 0 ? (
                        <View className="flex-row items-center gap-1 rounded-full border border-accent/25 bg-accent/10 p-1">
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
                                  description:
                                    err instanceof Error ? err.message : 'Please try again',
                                  tone: 'danger',
                                }),
                              );
                            }}
                            className="h-7 w-7 items-center justify-center rounded-full bg-surface"
                          >
                            <Text className="text-sm font-bold text-accent">−</Text>
                          </PressableFeedback>
                          <Text className="min-w-6 text-center text-xs font-extrabold text-foreground">
                            {quantityInCart}
                          </Text>
                          <PressableFeedback
                            accessibilityRole="button"
                            accessibilityLabel={`Increase ${dish.name} quantity`}
                            onPress={() => handleQuickAddDish(dish)}
                            className="h-7 w-7 items-center justify-center rounded-full bg-accent"
                          >
                            <Text className="text-sm font-bold text-white">+</Text>
                          </PressableFeedback>
                        </View>
                      ) : (
                        <Button
                          size="sm"
                          isDisabled={!dish.isOpen}
                          className="min-w-20 rounded-full"
                          onPress={() => handleQuickAddDish(dish)}
                        >
                          <Button.Label>Add</Button.Label>
                        </Button>
                      )}
                    </View>
                  </View>

                  <View className="mt-3 flex-row items-center justify-between border-t border-border pt-2.5">
                    <PressableFeedback
                      onPress={() => router.push(`/stores/${dish.storeId}`)}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${dish.storeName}`}
                      className="flex-1 flex-row items-center gap-2 pr-2"
                    >
                      <Text
                        className="flex-shrink text-xs font-bold text-foreground"
                        numberOfLines={1}
                      >
                        {dish.storeName}
                      </Text>
                      {dish.storeRatingCount > 0 ? (
                        <View className="flex-row items-center gap-0.5">
                          <HugeiconsIcon icon={StarIcon} size={11} color={warning} />
                          <Text className="text-[11px] font-semibold text-foreground">
                            {dish.storeRatingAverage.toFixed(1)}
                          </Text>
                        </View>
                      ) : null}
                      <Text className="text-[11px] font-medium text-muted">
                        • {dish.estimatedDeliveryMinutes} min • {dish.distanceKm.toFixed(1)} km
                      </Text>
                    </PressableFeedback>

                    <PressableFeedback
                      onPress={() => router.push(`/stores/${dish.storeId}`)}
                      accessibilityRole="button"
                      accessibilityLabel={`View store ${dish.storeName}`}
                      className="rounded-full bg-accent/10 px-2.5 py-1"
                    >
                      <Text className="text-[11px] font-bold text-accent">View Store →</Text>
                    </PressableFeedback>
                  </View>
                </View>
              );
            })}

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
