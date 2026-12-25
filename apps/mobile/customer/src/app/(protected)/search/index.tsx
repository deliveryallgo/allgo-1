import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowLeft01Icon,
  Cancel01Icon,
  Car01Icon,
  Clock01Icon,
  Location01Icon,
  PackageIcon,
} from '@hugeicons/core-free-icons';
import { Button, Card, PressableFeedback, Tabs, Typography } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import type { NearbyStoreResult } from '@org/types';
import {
  AppEmptyState,
  AppFlashList,
  CartFloatingBar,
  ScreenErrorState,
  SearchBar,
  SegmentedControl,
  StoreCard,
  StoreCardSkeleton,
  detectCurrentLocation,
  formatPaiseAsInr,
  isValidGeoPoint,
} from '@org/ui-mobile';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { getApiErrorMessage } from '../../../config/api';
import { addressesApi } from '../../../services/api/addresses.api';
import { catalogApi } from '../../../services/api/catalog.api';
import { useLocationStore } from '../../../store/location.store';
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
  items?: NearbyStoreResult[];
}

export default function GlobalSearchScreen() {
  const insets = useSafeAreaInsets();
  const [accent, foreground, muted] = useThemeColor(['accent', 'foreground', 'muted']);
  const { identity, cartsByStore } = useSession();
  const selectedLocation = useLocationStore((s) => s.selectedLocation);
  const setSelectedLocation = useLocationStore((s) => s.setSelectedLocation);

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
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(() => {
    if (selectedLocation) {
      return { latitude: selectedLocation.latitude, longitude: selectedLocation.longitude };
    }
    return isValidGeoPoint(profileLat, profileLon)
      ? { latitude: profileLat as number, longitude: profileLon as number }
      : null;
  });
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);

  const [stores, setStores] = useState<NearbyStoreResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        // SecureStore may be unavailable on web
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

  const coordsLat = coords?.latitude ?? null;
  const coordsLon = coords?.longitude ?? null;
  const requestIdRef = useRef(0);
  const inFlightQueryKeyRef = useRef<string | null>(null);

  const updateCoordsIfChanged = useCallback((latitude: number, longitude: number) => {
    setCoords((prev) =>
      prev && prev.latitude === latitude && prev.longitude === longitude
        ? prev
        : { latitude, longitude },
    );
  }, []);

  const resolveCoordinates = useCallback(async () => {
    if (selectedLocation) {
      updateCoordsIfChanged(selectedLocation.latitude, selectedLocation.longitude);
      return;
    }
    if (isValidGeoPoint(profileLat, profileLon)) {
      updateCoordsIfChanged(profileLat as number, profileLon as number);
      return;
    }
    try {
      const addresses = await addressesApi.list<{
        label?: string;
        city?: string;
        latitude?: number;
        longitude?: number;
        isDefault?: boolean;
      }>();
      const preferred = addresses.find((a) => a.isDefault) ?? addresses[0];
      if (preferred && isValidGeoPoint(preferred.latitude, preferred.longitude)) {
        const lat = preferred.latitude as number;
        const lon = preferred.longitude as number;
        updateCoordsIfChanged(lat, lon);
        setSelectedLocation({
          label: preferred.label || preferred.city || 'Saved Location',
          latitude: lat,
          longitude: lon,
        });
        return;
      }
    } catch {
      // Fall back to device location
    }
    const detected = await detectCurrentLocation();
    if (detected) {
      updateCoordsIfChanged(detected.latitude, detected.longitude);
      setSelectedLocation({
        label: detected.city || detected.displayName || 'Current Location',
        latitude: detected.latitude,
        longitude: detected.longitude,
      });
    }
  }, [profileLat, profileLon, selectedLocation, setSelectedLocation, updateCoordsIfChanged]);

  useEffect(() => {
    if (coordsLat !== null && coordsLon !== null) return;
    void resolveCoordinates();
  }, [coordsLat, coordsLon, resolveCoordinates]);

  const isStoreVertical = vertical === 'all' || vertical === 'food' || vertical === 'grocery';

  const loadStores = useCallback(async (force = false) => {
    if (!isStoreVertical || coordsLat === null || coordsLon === null) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const queryKey = `${coordsLat},${coordsLon}|${vertical}|${debouncedSearch}`;
    if (!force && inFlightQueryKeyRef.current === queryKey) return;
    const requestId = ++requestIdRef.current;
    inFlightQueryKeyRef.current = queryKey;
    setError(null);
    try {
      const query = new URLSearchParams({
        latitude: String(coordsLat),
        longitude: String(coordsLon),
        limit: '40',
      });
      if (vertical === 'food' || vertical === 'grocery') {
        query.set('serviceType', vertical);
      }
      if (debouncedSearch) {
        query.set('search', debouncedSearch);
      }
      const res = (await catalogApi.getNearbyStores(query)) as DiscoveryResponse | NearbyStoreResult[];
      if (requestId !== requestIdRef.current) return;
      setStores(Array.isArray(res) ? res : (res.items ?? []));
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError(getApiErrorMessage(err, 'Unable to search nearby stores'));
    } finally {
      if (inFlightQueryKeyRef.current === queryKey) {
        inFlightQueryKeyRef.current = null;
      }
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [coordsLat, coordsLon, debouncedSearch, isStoreVertical, vertical]);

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

  const listHeader = (
    <View className="mb-3 gap-3">
      {/* Animated scrollable HeroUI Native Tabs */}
      <Tabs
        value={vertical}
        onValueChange={(next) => setVertical(next as VerticalFilter)}
        variant="secondary"
      >
        <Tabs.List className="w-full">
          <Tabs.ScrollView scrollAlign="center" showsHorizontalScrollIndicator={false}>
            <Tabs.Indicator />
            {VERTICAL_CHIPS.map((chip) => (
              <Tabs.Trigger key={chip.id} value={chip.id}>
                <Tabs.Label className="text-xs font-semibold">{chip.label}</Tabs.Label>
              </Tabs.Trigger>
            ))}
          </Tabs.ScrollView>
        </Tabs.List>
      </Tabs>

      {/* Recent searches (minimal list rows when input is empty) */}
      {recentSearches.length > 0 && !searchInput.trim() ? (
        <View className="gap-1 pt-1">
          <View className="flex-row items-center justify-between">
            <Typography className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Recent
            </Typography>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => void persistRecentSearches([])}
              className="min-h-8 px-2"
            >
              <Button.Label className="text-xs font-medium text-accent">Clear</Button.Label>
            </Button>
          </View>
          <View>
            {recentSearches.map((term, idx) => (
              <View
                key={term}
                className={`flex-row items-center justify-between py-2.5 ${
                  idx < recentSearches.length - 1 ? 'border-b border-border/50' : ''
                }`}
              >
                <PressableFeedback
                  onPress={() => setSearchInput(term)}
                  accessibilityRole="button"
                  accessibilityLabel={`Search ${term}`}
                  className="flex-1 flex-row items-center gap-2.5 pr-2"
                >
                  <HugeiconsIcon icon={Clock01Icon} size={15} color={muted} />
                  <Typography className="text-sm text-foreground" numberOfLines={1}>
                    {term}
                  </Typography>
                </PressableFeedback>
                <PressableFeedback
                  onPress={() =>
                    void persistRecentSearches(recentSearches.filter((item) => item !== term))
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${term} from recent searches`}
                  className="h-7 w-7 items-center justify-center rounded-full"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={14} color={muted} />
                </PressableFeedback>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Quick vertical cards for Rides & Parcels */}
      {vertical === 'rides' ? (
        <Card variant="secondary" className="gap-3 rounded-2xl p-4">
          <View className="flex-row items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-accent/10">
              <HugeiconsIcon icon={Car01Icon} size={20} color={accent} />
            </View>
            <View className="flex-1">
              <Typography className="text-sm font-bold text-foreground">Book a Ride</Typography>
              <Typography className="text-xs text-muted">
                Instant fare estimates and quick pickups.
              </Typography>
            </View>
          </View>
          <Button size="sm" onPress={() => router.push('/rides')}>
            <Button.Label>Go to Rides</Button.Label>
          </Button>
        </Card>
      ) : vertical === 'parcels' ? (
        <Card variant="secondary" className="gap-3 rounded-2xl p-4">
          <View className="flex-row items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-accent/10">
              <HugeiconsIcon icon={PackageIcon} size={20} color={accent} />
            </View>
            <View className="flex-1">
              <Typography className="text-sm font-bold text-foreground">Send a Parcel</Typography>
              <Typography className="text-xs text-muted">
                Fast local pickup and doorstep delivery.
              </Typography>
            </View>
          </View>
          <Button size="sm" onPress={() => router.push('/parcel')}>
            <Button.Label>Go to Parcels</Button.Label>
          </Button>
        </Card>
      ) : (
        <View className="gap-2.5 pt-1">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-4" contentContainerClassName="gap-2 px-4">
            {[
              { active: filterOpenNow, label: 'Open now', toggle: () => setFilterOpenNow((v) => !v) },
              { active: filterOffers, label: 'Offers', toggle: () => setFilterOffers((v) => !v) },
              { active: filterTopRated, label: '4.0+ Rated', toggle: () => setFilterTopRated((v) => !v) },
            ].map((chip) => (
              <PressableFeedback
                key={chip.label}
                onPress={chip.toggle}
                accessibilityRole="button"
                accessibilityState={{ selected: chip.active }}
                className={`rounded-full px-3 py-1.5 ${
                  chip.active ? 'bg-foreground' : 'bg-surface-secondary'
                }`}
              >
                <Typography
                  className={`text-xs font-medium ${
                    chip.active ? 'text-background' : 'text-foreground'
                  }`}
                >
                  {chip.label}
                </Typography>
              </PressableFeedback>
            ))}
          </ScrollView>
          <SegmentedControl
            options={SORT_OPTIONS}
            value={sortBy}
            onChange={(val) => setSortBy(val as SortOption)}
          />
        </View>
      )}
    </View>
  );

  return (
    <KeyboardAvoidingView behavior="padding" className="flex-1 bg-background">
      {/* Sticky minimalist search header */}
      <View
        style={{ paddingTop: insets.top + 8 }}
        className="flex-row items-center gap-2 border-b border-border/50 bg-background px-3 pb-2.5"
      >
        <Button
          variant="ghost"
          isIconOnly
          hitSlop={4}
          onPress={() => router.back()}
          className="h-9 w-9 rounded-full"
          accessibilityLabel="Go back"
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} size={18} color={foreground} />
        </Button>

        <View className="flex-1">
          <SearchBar
            value={searchInput}
            onChangeText={setSearchInput}
            placeholder="Search stores, dishes…"
            variant="minimal"
            autoFocus
            returnKeyType="search"
            onSubmitEditing={() => {
              const trimmed = searchInput.trim();
              setDebouncedSearch(trimmed);
              if (trimmed.length >= 2) recordRecentSearch(trimmed);
            }}
          />
        </View>

        <Button
          variant="ghost"
          isIconOnly
          hitSlop={4}
          onPress={() => setLocationSheetOpen(true)}
          className="h-9 w-9 rounded-full bg-surface-secondary"
          accessibilityLabel="Change delivery location"
        >
          <HugeiconsIcon icon={Location01Icon} size={16} color={accent} />
        </Button>
      </View>

      <AppFlashList<NearbyStoreResult>
        data={!isStoreVertical || loading || error || !coords ? [] : filteredAndSortedStores}
        keyExtractor={(store) => store.storeId}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, paddingBottom: cartItemCount > 0 ? 112 : 32 }}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void loadStores();
        }}
        ListHeaderComponent={listHeader}
        ItemSeparatorComponent={() => <View className="h-3" />}
        renderItem={({ item: store }) => (
          <StoreCard
            store={store}
            onSelect={(storeId) => router.push(`/stores/${storeId}`)}
          />
        )}
        ListEmptyComponent={
          !isStoreVertical ? null : !coords ? (
            <AppEmptyState
              title="Set your delivery location"
              description="Choose where you want your order delivered to search nearby stores."
              action={
                <Button size="sm" onPress={() => setLocationSheetOpen(true)}>
                  <Button.Label>Choose location</Button.Label>
                </Button>
              }
            />
          ) : loading ? (
            <StoreCardSkeleton count={3} />
          ) : error ? (
            <ScreenErrorState
              title="Search unavailable"
              message={error}
              retryLabel="Retry"
              onRetry={() => void loadStores()}
            />
          ) : (
            <AppEmptyState
              title="No matching stores"
              description={
                debouncedSearch
                  ? `No results found for "${debouncedSearch}". Try a different keyword or filter.`
                  : 'No nearby stores match your selected filters.'
              }
            />
          )
        }
      />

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
          setSelectedLocation(null);
          await resolveCoordinates();
          await loadStores();
        }}
      />
    </KeyboardAvoidingView>
  );
}
