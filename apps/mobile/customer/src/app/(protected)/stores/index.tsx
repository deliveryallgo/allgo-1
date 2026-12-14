import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { ArrowLeft01Icon, Location01Icon } from '@hugeicons/core-free-icons';
import { Button, PressableFeedback } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import type { NearbyStoreResult } from '@org/types';
import {
  AppEmptyState,
  CartFloatingBar,
  formatPaiseAsInr,
  SearchBar,
  SegmentedControl,
  SkeletonCard,
  StoreCard,
  detectCurrentLocation,
  isValidGeoPoint,
} from '@org/ui-mobile';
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

type QuickFilter = 'all' | 'offers' | 'open' | 'top_rated';
type SortOption = 'distance' | 'rating';

const PAGE_SIZE = 20;

const QUICK_FILTERS: Array<{ id: QuickFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'offers', label: 'Offers' },
  { id: 'open', label: 'Open Now' },
  { id: 'top_rated', label: 'Rated 4.0+' },
];

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'distance', label: 'Distance' },
  { value: 'rating', label: 'Rating' },
];

export default function StoreListingScreen() {
  const params = useLocalSearchParams<{ service?: string }>();
  const [accent, foreground] = useThemeColor(['accent', 'foreground']);
  const { identity, cartsByStore } = useSession();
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
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('distance');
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
          ...(serviceType ? { serviceType } : {}),
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        });
        const [serviceResult, discovery] = await Promise.all([
          mobileCustomerApi.request<ServicesResponse>('/services'),
          mobileCustomerApi.request<DiscoveryResponse>(`/discovery/nearby?${query.toString()}`),
        ]);
        setServices(serviceResult.items ?? []);
        setStores((current) => (append ? [...current, ...discovery.items] : discovery.items));
        setPage(discovery.page);
        setTotal(discovery.total);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load nearby stores');
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [coords, debouncedSearch, resolveCoordinates, serviceType],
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
    (service) =>
      service.status !== 'disabled' && ['food', 'grocery'].includes(service.serviceType),
  );
  const unsupportedActiveService = Boolean(
    serviceType &&
    !['food', 'grocery'].includes(serviceType) &&
    currentService?.status !== 'disabled',
  );

  const filteredStores = useMemo(() => {
    const base =
      quickFilter === 'offers'
        ? stores.filter((s) => Boolean(s.activeOfferTitle?.trim()))
        : quickFilter === 'open'
          ? stores.filter((s) => s.isOpen)
          : quickFilter === 'top_rated'
            ? stores.filter((s) => s.ratingCount > 0 && s.ratingAverage >= 4)
            : stores;

    // oxlint-disable-next-line unicorn/no-array-sort
    return base.slice().sort((a, b) => {
      if (sortBy === 'rating') {
        if (b.ratingAverage !== a.ratingAverage) return b.ratingAverage - a.ratingAverage;
        if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
      }
      return a.distanceKm - b.distanceKm;
    });
  }, [quickFilter, sortBy, stores]);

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
              void loadData(1, false);
            }}
          />
        }
      >
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-row items-center gap-2.5">
            <PressableFeedback
              onPress={() => router.back()}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              className="h-9 w-9 items-center justify-center rounded-full border border-border bg-surface"
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} size={18} color={foreground} />
            </PressableFeedback>
            <View className="gap-0.5">
              <Text className="text-xl font-extrabold text-foreground capitalize">
                {title || 'Nearby Stores'}
              </Text>
              <Text className="text-xs text-muted">Serviceable stores near your location</Text>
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
              <View className="w-48">
                <SegmentedControl options={SORT_OPTIONS} value={sortBy} onChange={setSortBy} />
              </View>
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
                {loadingMore ? <ActivityIndicator /> : <Button.Label>Load more</Button.Label>}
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
