import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  Cancel01Icon,
  Clock01Icon,
  Car01Icon,
  Location01Icon,
  PackageIcon,
} from '@hugeicons/core-free-icons';
import { Button, Card, PressableFeedback, Typography } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import type { NearbyStoreResult } from '@org/types';
import {
  AppEmptyState,
  CartFloatingBar,
  SearchBar,
  SegmentedControl,
  SkeletonCard,
  StoreCard,
  detectCurrentLocation,
  formatPaiseAsInr,
  isValidGeoPoint,
} from '@org/ui-mobile';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { mobileCustomerApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

const RECENT_SEARCHES_KEY = 'allgo_customer_recent_searches';
const MAX_RECENT_SEARCHES = 8;

type VerticalFilter = 'all' | 'food' | 'grocery' | 'rides' | 'parcels';
type SortOption = 'distance' | 'rating';

const VERTICAL_CHIPS: Array<{ id: VerticalFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'food', label: 'Food' },
  { id: 'grocery', label: 'Grocery' },
  { id: 'rides', label: 'Rides' },
  { id: 'parcels', label: 'Parcels' },
];

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'distance', label: 'Distance' },
  { value: 'rating', label: 'Rating' },
];

interface DiscoveryResponse {
  items: NearbyStoreResult[];
  page: number;
  limit: number;
  total: number;
}

export default function GlobalSearchScreen() {
  const [accent, muted] = useThemeColor(['accent', 'muted']);
  const { identity, cartsByStore } = useSession();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [vertical, setVertical] = useState<VerticalFilter>('all');
  const [filterOpenNow, setFilterOpenNow] = useState(false);
  const [filterOffers, setFilterOffers] = useState(false);
  const [filterTopRated, setFilterTopRated] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('distance');

  const profileLat = identity?.customerProfile?.defaultLatitude;
  const profileLon = identity?.customerProfile?.defaultLongitude;
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(() =>
    isValidGeoPoint(profileLat, profileLon)
      ? { latitude: profileLat as number, longitude: profileLon as number }
      : null,
  );
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);

  const [stores, setStores] = useState<NearbyStoreResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load persisted recent searches
  useEffect(() => {
    void (async () => {
      try {
        const raw = await SecureStore.getItemAsync(RECENT_SEARCHES_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            setRecentSearches(
              parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0),
            );
          }
        }
      } catch {
        // SecureStore may be unavailable on web/unsupported environments
      }
    })();
  }, []);

  const persistRecentSearches = useCallback(async (next: string[]) => {
    setRecentSearches(next);
    try {
      await SecureStore.setItemAsync(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Ignore persistence failure
    }
  }, []);

  const recordRecentSearch = useCallback(
    (term: string) => {
      const normalized = term.trim();
      if (normalized.length < 2) return;
      const next = [
        normalized,
        ...recentSearches.filter((item) => item.toLowerCase() !== normalized.toLowerCase()),
      ].slice(0, MAX_RECENT_SEARCHES);
      void persistRecentSearches(next);
    },
    [persistRecentSearches, recentSearches],
  );

  // 350ms debounce for search input
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim();
      setDebouncedSearch(trimmed);
      if (trimmed.length >= 2) {
        recordRecentSearch(trimmed);
      }
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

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
      const preferred = addresses.find((a) => a.isDefault) ?? addresses[0];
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

  useEffect(() => {
    void resolveCoordinates();
  }, [resolveCoordinates]);

  const isStoreVertical = vertical === 'all' || vertical === 'food' || vertical === 'grocery';

  const loadStores = useCallback(async () => {
    if (!isStoreVertical) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (!coords) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setError(null);
    try {
      const query = new URLSearchParams({
        latitude: String(coords.latitude),
        longitude: String(coords.longitude),
        limit: '40',
      });
      if (vertical === 'food' || vertical === 'grocery') {
        query.set('serviceType', vertical);
      }
      if (debouncedSearch) {
        query.set('search', debouncedSearch);
      }
      const res = await mobileCustomerApi.request<DiscoveryResponse>(
        `/discovery/nearby?${query.toString()}`,
      );
      setStores(res.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to search nearby stores');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [coords, debouncedSearch, isStoreVertical, vertical]);

  useEffect(() => {
    setLoading(true);
    void loadStores();
  }, [loadStores]);

  const filteredAndSortedStores = useMemo(() => {
    const filtered = stores.filter((store) => {
      if (filterOpenNow && !store.isOpen) return false;
      if (filterOffers && !store.activeOfferTitle?.trim()) return false;
      if (filterTopRated && !(store.ratingCount > 0 && store.ratingAverage >= 4)) return false;
      return true;
    });

    // oxlint-disable-next-line unicorn/no-array-sort
    return filtered.slice().sort((a, b) => {
      if (sortBy === 'rating') {
        if (b.ratingAverage !== a.ratingAverage) return b.ratingAverage - a.ratingAverage;
        if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
      }
      return a.distanceKm - b.distanceKm;
    });
  }, [filterOffers, filterOpenNow, filterTopRated, sortBy, stores]);

  const cartSummaries = Object.values(cartsByStore);
  const cartItemCount = cartSummaries.reduce((total, cart) => total + cart.itemCount, 0);
  const cartSubtotalPaise = cartSummaries.reduce((total, cart) => total + cart.subtotalPaise, 0);

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 p-4 pb-24"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadStores();
            }}
          />
        }
      >
        <View className="flex-row items-center gap-2">
          <View className="flex-1">
            <SearchBar
              value={searchInput}
              onChangeText={setSearchInput}
              placeholder="Search stores, dishes, groceries..."
            />
          </View>
          <PressableFeedback
            onPress={() => setLocationSheetOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Change delivery location"
            className="h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface"
          >
            <HugeiconsIcon icon={Location01Icon} size={18} color={accent} />
          </PressableFeedback>
        </View>

        {/* Vertical / Category Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View className="flex-row gap-2">
            {VERTICAL_CHIPS.map((chip) => {
              const selected = vertical === chip.id;
              return (
                <PressableFeedback
                  key={chip.id}
                  onPress={() => setVertical(chip.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  className={`rounded-full border px-4 py-2 ${
                    selected ? 'border-accent bg-accent' : 'border-border bg-surface'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      selected ? 'text-white' : 'text-foreground'
                    }`}
                  >
                    {chip.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>
        </ScrollView>

        {/* Recent Searches */}
        {recentSearches.length > 0 && !searchInput.trim() ? (
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <Typography className="text-xs font-semibold uppercase tracking-wide text-muted">
                Recent Searches
              </Typography>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => void persistRecentSearches([])}
                className="min-h-8 px-2"
              >
                <Button.Label className="text-xs font-semibold text-accent">Clear</Button.Label>
              </Button>
            </View>
            <View className="flex-row flex-wrap gap-2">
              {recentSearches.map((term) => (
                <View
                  key={term}
                  className="flex-row items-center rounded-full border border-border bg-surface pl-3 pr-1.5 py-1"
                >
                  <PressableFeedback
                    onPress={() => setSearchInput(term)}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${term}`}
                    className="flex-row items-center gap-1.5 pr-1.5"
                  >
                    <HugeiconsIcon icon={Clock01Icon} size={13} color={muted} />
                    <Text className="text-xs font-medium text-foreground">{term}</Text>
                  </PressableFeedback>
                  <PressableFeedback
                    onPress={() =>
                      void persistRecentSearches(recentSearches.filter((item) => item !== term))
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${term} from recent searches`}
                    className="h-5 w-5 items-center justify-center rounded-full"
                  >
                    <HugeiconsIcon icon={Cancel01Icon} size={12} color={muted} />
                  </PressableFeedback>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Rides / Parcels Quick Verticals */}
        {vertical === 'rides' ? (
          <Card className="gap-3 rounded-3xl border border-border p-4">
            <View className="flex-row items-center gap-3">
              <View className="h-11 w-11 items-center justify-center rounded-2xl bg-accent/10">
                <HugeiconsIcon icon={Car01Icon} size={22} color={accent} />
              </View>
              <View className="flex-1">
                <Typography className="text-base font-bold text-foreground">
                  Book a Ride
                </Typography>
                <Typography className="text-xs text-muted">
                  Get instant fare estimates and quick pickups near you.
                </Typography>
              </View>
            </View>
            <Button onPress={() => router.push('/rides')}>
              <Button.Label>Go to Rides</Button.Label>
            </Button>
          </Card>
        ) : vertical === 'parcels' ? (
          <Card className="gap-3 rounded-3xl border border-border p-4">
            <View className="flex-row items-center gap-3">
              <View className="h-11 w-11 items-center justify-center rounded-2xl bg-accent/10">
                <HugeiconsIcon icon={PackageIcon} size={22} color={accent} />
              </View>
              <View className="flex-1">
                <Typography className="text-base font-bold text-foreground">
                  Send a Parcel
                </Typography>
                <Typography className="text-xs text-muted">
                  Same-day courier delivery for packages and documents.
                </Typography>
              </View>
            </View>
            <Button onPress={() => router.push('/parcel')}>
              <Button.Label>Send a Parcel</Button.Label>
            </Button>
          </Card>
        ) : (
          <>
            {/* Filter Chips + Sort Control */}
            <View className="gap-2.5">
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View className="flex-row gap-2">
                  <PressableFeedback
                    onPress={() => setFilterOpenNow((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: filterOpenNow }}
                    className={`rounded-full border px-3.5 py-1.5 ${
                      filterOpenNow ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        filterOpenNow ? 'text-accent' : 'text-foreground'
                      }`}
                    >
                      Open Now
                    </Text>
                  </PressableFeedback>
                  <PressableFeedback
                    onPress={() => setFilterOffers((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: filterOffers }}
                    className={`rounded-full border px-3.5 py-1.5 ${
                      filterOffers ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        filterOffers ? 'text-accent' : 'text-foreground'
                      }`}
                    >
                      Offers
                    </Text>
                  </PressableFeedback>
                  <PressableFeedback
                    onPress={() => setFilterTopRated((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: filterTopRated }}
                    className={`rounded-full border px-3.5 py-1.5 ${
                      filterTopRated ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        filterTopRated ? 'text-accent' : 'text-foreground'
                      }`}
                    >
                      Rated 4.0+
                    </Text>
                  </PressableFeedback>
                </View>
              </ScrollView>

              <View className="flex-row items-center justify-between gap-3">
                <Typography className="text-xs font-semibold text-muted">Sort by</Typography>
                <View className="w-48">
                  <SegmentedControl options={SORT_OPTIONS} value={sortBy} onChange={setSortBy} />
                </View>
              </View>
            </View>

            {/* Results */}
            {!coords ? (
              <AppEmptyState
                title="Choose a delivery location"
                description="Select your location to search nearby stores and offers."
                action={
                  <Button onPress={() => setLocationSheetOpen(true)}>
                    <Button.Label>Choose address</Button.Label>
                  </Button>
                }
              />
            ) : loading ? (
              <View className="gap-3">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </View>
            ) : error ? (
              <AppEmptyState
                title="Search failed"
                description={error}
                action={
                  <Button
                    onPress={() => {
                      setLoading(true);
                      void loadStores();
                    }}
                  >
                    <Button.Label>Retry</Button.Label>
                  </Button>
                }
              />
            ) : filteredAndSortedStores.length === 0 ? (
              <AppEmptyState
                title="No matching stores"
                description={
                  debouncedSearch
                    ? `No stores found for "${debouncedSearch}". Try another keyword or clear filters.`
                    : 'Try adjusting your filters or changing your delivery location.'
                }
                action={
                  filterOpenNow || filterOffers || filterTopRated || searchInput ? (
                    <Button
                      variant="secondary"
                      onPress={() => {
                        setSearchInput('');
                        setFilterOpenNow(false);
                        setFilterOffers(false);
                        setFilterTopRated(false);
                      }}
                    >
                      <Button.Label>Reset filters</Button.Label>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <View className="gap-3">
                <Typography className="text-xs font-semibold text-muted">
                  {filteredAndSortedStores.length}{' '}
                  {filteredAndSortedStores.length === 1 ? 'store' : 'stores'} found
                </Typography>
                {filteredAndSortedStores.map((store) => (
                  <StoreCard
                    key={store.storeId}
                    store={store}
                    onSelect={() => router.push(`/stores/${store.storeId}`)}
                  />
                ))}
              </View>
            )}
          </>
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
          void resolveCoordinates();
        }}
      />
    </View>
  );
}
