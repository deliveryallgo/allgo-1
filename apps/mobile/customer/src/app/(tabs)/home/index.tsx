import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from 'heroui-native/hooks';
import { Button } from 'heroui-native';
import type { NearbyStoreResult } from '@org/types';
import {
  AppEmptyState,
  CartFloatingBar,
  SearchBar,
  SkeletonCard,
  ServiceCategoryGrid,
  type ServiceCategoryItem,
  StoreCard,
  formatPaiseAsInr,
  detectCurrentLocation,
  isValidGeoPoint,
  useToast,
} from '@org/ui-mobile';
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
  const [accent, foreground] = useThemeColor(['accent', 'foreground']);
  const { identity, cartsByStore } = useSession();
  const [search, setSearch] = useState('');
  const [services, setServices] = useState<ApiServiceCategory[]>([]);
  const [banners, setBanners] = useState<ApiBanner[]>([]);
  const [stores, setStores] = useState<NearbyStoreResult[]>([]);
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
      const [servicesRes, bannersRes] = await Promise.all([
        mobileCustomerApi.request<{ items: ApiServiceCategory[] }>('/services?homeOnly=true'),
        mobileCustomerApi.request<{ items: ApiBanner[] }>('/banners?placement=home_carousel'),
      ]);
      setServices(servicesRes.items ?? []);
      setBanners(bannersRes.items ?? []);

      if (coords) {
        const storeServices = servicesRes.items.filter((service) =>
          ['food', 'grocery'].includes(service.serviceType),
        );
        const params = new URLSearchParams({
          latitude: String(coords.latitude),
          longitude: String(coords.longitude),
        });
        if (search.trim()) params.set('search', search.trim());
        const lists = await Promise.all(storeServices.map(async (service) => {
          const query = new URLSearchParams(params);
          query.set('serviceType', service.serviceType);
          const response = await mobileCustomerApi.request<{ items?: NearbyStoreResult[] }>(`/discovery/nearby?${query.toString()}`);
          return response.items ?? [];
        }));
        const merged = Array.from(new Map(lists.flat().map((store) => [store.storeId, store])).values())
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
  }, [coords, search]);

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
          <Pressable
            onPress={() => router.push('/addresses')}
            className="flex-1 flex-row items-center gap-2 pr-3"
            accessibilityRole="button"
            accessibilityLabel="Change delivery address"
          >
            <Ionicons name="location" size={20} color={accent} />
            <View className="flex-1">
              <Text className="text-[11px] font-medium text-muted">Deliver to</Text>
              <View className="flex-row items-center gap-1">
                <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
                  {locationLabel}
                </Text>
                <Ionicons name="chevron-down" size={14} color={foreground} />
              </View>
            </View>
          </Pressable>

          <Pressable
            onPress={() => router.push('/notifications')}
            className="h-11 w-11 items-center justify-center rounded-full border border-border bg-surface"
            accessibilityRole="button"
            accessibilityLabel="Notifications"
          >
            <Ionicons name="notifications-outline" size={20} color={foreground} />
          </Pressable>
        </View>

        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search food, groceries, rides, parcels..."
        />

        {banners.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="-mx-1">
            <View className="flex-row gap-3 px-1">
              {banners.map((banner) => (
                <Pressable
                  key={banner.id}
                  onPress={() => {
                    if (banner.deepLink) router.push(banner.deepLink as never);
                  }}
                  className="w-72 overflow-hidden rounded-3xl border border-border bg-surface"
                >
                  <Image
                    source={{ uri: banner.imageUrl }}
                    className="h-36 w-full"
                    resizeMode="cover"
                  />
                  <View className="p-3">
                    <Text className="text-sm font-bold text-foreground" numberOfLines={1}>
                      {banner.title}
                    </Text>
                    {banner.subtitle ? (
                      <Text className="text-xs text-muted" numberOfLines={1}>
                        {banner.subtitle}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        ) : null}

        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Text className="text-base font-bold text-foreground">Services</Text>
            <Pressable onPress={() => router.push('/services')} accessibilityRole="button">
              <Text className="text-xs font-semibold text-accent">See all</Text>
            </Pressable>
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

        <View className="gap-2">
          <Text className="text-base font-bold text-foreground">Popular Near You</Text>
          {unserviceable ? (
            <View className="rounded-2xl border border-warning/30 bg-surface p-4">
              <Text className="text-sm font-semibold text-warning">This area is not serviceable yet.</Text>
              <Pressable onPress={() => router.push('/addresses')}><Text className="mt-2 text-sm font-semibold text-accent">Choose another address</Text></Pressable>
            </View>
          ) : null}
          {loading ? (
            <View className="gap-3">
              <SkeletonCard />
              <SkeletonCard />
            </View>
          ) : error ? (
            <View className="items-center gap-3 rounded-3xl border border-border bg-surface p-6">
              <Text className="text-center text-sm text-danger">{error}</Text>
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
    </View>
  );
}
