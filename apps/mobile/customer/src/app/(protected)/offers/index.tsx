import {
  useCallback,
  useEffect,
  useRef,
  useState } from 'react';
import { Image,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { Copy01Icon, Location01Icon, Store01Icon, Tag01Icon } from '@hugeicons/core-free-icons';
import { Button, Card, PressableFeedback, Typography } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import type { NearbyStoreResult } from '@org/types';
import {
  AppEmptyState,
  CartFloatingBar,
  SkeletonCard,
  detectCurrentLocation,
  formatPaiseAsInr,
  isValidGeoPoint,
  parseDecimalStringToPaise,
  useToast,
  AppRefreshControl,
} from '@org/ui-mobile';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { resolveApiMediaUrl } from '../../../config/api';
import { mobileCustomerApi } from '../../../lib/auth';
import { useLocationStore } from '../../../store/location.store';
import { useSession } from '../../../store/session';

interface ApiBanner {
  id: string;
  title: string;
  subtitle?: string | null;
  imageUrl: string;
  deepLink?: string | null;
  placement?: string | null;
}

interface StoreOfferApiRow {
  id: string;
  storeId: string;
  title: string;
  description?: string | null;
  code?: string | null;
  discountType?: string;
  discountValue?: string;
  minOrderAmount?: string | null;
}

interface StoreOfferEntry {
  key: string;
  store: NearbyStoreResult;
  offerId?: string;
  title: string;
  description?: string | null;
  code?: string | null;
  minOrderAmount?: string | null;
}

export default function OffersScreen() {
  const { showToast } = useToast();
  const [accent, foreground] = useThemeColor(['accent', 'foreground']);
  const {
    identity,
    cartsByStore,
    appliedOfferByStore,
    setAppliedOfferCode,
    clearAppliedOfferCode,
  } = useSession();

  const profileLat = identity?.customerProfile?.defaultLatitude;
  const selectedLocation = useLocationStore((s) => s.selectedLocation);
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
  const inFlightKeyRef = useRef<string | null>(null);
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);

  const [banners, setBanners] = useState<ApiBanner[]>([]);
  const [storeOffers, setStoreOffers] = useState<StoreOfferEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      const preferred = addresses.find((a) => a.isDefault) ?? addresses[0];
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

  useEffect(() => {
    if (coordsLat !== null && coordsLon !== null) return;
    void resolveCoordinates();
  }, [coordsLat, coordsLon, resolveCoordinates]);

  const loadOffers = useCallback(async (force = false) => {
    const key = coordsLat !== null && coordsLon !== null ? `${coordsLat},${coordsLon}` : 'no-coords';
    if (!force && inFlightKeyRef.current === key) return;
    const requestId = ++requestIdRef.current;
    inFlightKeyRef.current = key;
    setError(null);
    try {
      const bannersRes = await mobileCustomerApi.request<{ items: ApiBanner[] }>('/banners');
      if (requestId !== requestIdRef.current) return;
      setBanners(bannersRes.items ?? []);

      if (coordsLat === null || coordsLon === null) {
        setStoreOffers([]);
        return;
      }

      const query = new URLSearchParams({
        latitude: String(coordsLat),
        longitude: String(coordsLon),
        limit: '40',
      });
      const nearbyRes = await mobileCustomerApi.request<{ items?: NearbyStoreResult[] }>(
        `/discovery/nearby?${query.toString()}`,
      );
      if (requestId !== requestIdRef.current) return;
      const nearbyStores = nearbyRes.items ?? [];
      const candidateStores = nearbyStores
        .filter((store) => Boolean(store.activeOfferTitle?.trim()))
        .slice(0, 10);
      const storesToQuery =
        candidateStores.length > 0 ? candidateStores : nearbyStores.slice(0, 5);

      const detailedLists = await Promise.all(
        storesToQuery.map(async (store) => {
          try {
            const offers = await mobileCustomerApi.request<StoreOfferApiRow[]>(
              `/catalog/stores/${store.storeId}/offers`,
            );
            if (Array.isArray(offers) && offers.length > 0) {
              return offers.map<StoreOfferEntry>((offer) => ({
                key: `${store.storeId}-${offer.id}`,
                store,
                offerId: offer.id,
                title: offer.title,
                description: offer.description,
                code: offer.code,
                minOrderAmount: offer.minOrderAmount,
              }));
            }
          } catch {
            // Fall back to nearby summary offer title if store offers request fails
          }
          if (store.activeOfferTitle?.trim()) {
            return [
              {
                key: `${store.storeId}-summary`,
                store,
                title: store.activeOfferTitle.trim(),
              },
            ];
          }
          return [];
        }),
      );

      if (requestId !== requestIdRef.current) return;
      setStoreOffers(detailedLists.flat());
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load offers');
    } finally {
      if (inFlightKeyRef.current === key) {
        inFlightKeyRef.current = null;
      }
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [coordsLat, coordsLon]);

  useEffect(() => {
    setLoading(true);
    void loadOffers();
  }, [loadOffers]);

  const handleToggleOfferCode = (store: NearbyStoreResult, code: string) => {
    const applied = appliedOfferByStore[store.storeId];
    if (applied === code) {
      clearAppliedOfferCode(store.storeId);
      showToast({
        title: 'Coupon removed',
        description: `${code} removed for ${store.storeName}.`,
        tone: 'info',
      });
    } else {
      setAppliedOfferCode(store.storeId, code);
      showToast({
        title: `Coupon ${code} applied`,
        description: `Ready to use at ${store.storeName} in Cart & Checkout.`,
        tone: 'success',
      });
    }
  };

  const handleCopyOrShareCode = async (code: string) => {
    try {
      await Share.share({ message: code });
    } catch {
      showToast({
        title: `Offer code: ${code}`,
        description: 'Tap Apply to use this code at checkout.',
        tone: 'info',
      });
    }
  };

  const cartSummaries = Object.values(cartsByStore);
  const cartItemCount = cartSummaries.reduce((total, cart) => total + cart.itemCount, 0);
  const cartSubtotalPaise = cartSummaries.reduce((total, cart) => total + cart.subtotalPaise, 0);

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-5 p-4 pb-24"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadOffers();
            }}
          />
        }
      >
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-1 gap-0.5">
            <Typography className="text-lg font-extrabold text-foreground">
              Deals & Promo Codes
            </Typography>
            <Typography className="text-xs text-muted">
              Active platform banners and nearby store offers
            </Typography>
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

        {loading ? (
          <View className="gap-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </View>
        ) : error ? (
          <AppEmptyState
            title="Unable to load offers"
            description={error}
            action={
              <Button
                onPress={() => {
                  setLoading(true);
                  void loadOffers();
                }}
              >
                <Button.Label>Retry</Button.Label>
              </Button>
            }
          />
        ) : (
          <>
            {banners.length > 0 ? (
              <View className="gap-2.5">
                <Typography className="text-base font-bold text-foreground">
                  Featured Promotions
                </Typography>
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
                              source={{ uri: resolveApiMediaUrl(banner.imageUrl) ?? banner.imageUrl }}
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
                                <Typography
                                  className="text-left text-xs text-muted"
                                  numberOfLines={1}
                                >
                                  {banner.subtitle}
                                </Typography>
                              ) : null}
                            </View>
                          </Button>
                        ) : (
                          <View>
                            <Image
                              source={{ uri: resolveApiMediaUrl(banner.imageUrl) ?? banner.imageUrl }}
                              className="h-36 w-full"
                              resizeMode="cover"
                              accessible={false}
                            />
                            <View className="gap-1 p-3">
                              <Typography
                                className="text-sm font-bold text-foreground"
                                numberOfLines={1}
                              >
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
              </View>
            ) : null}

            <View className="gap-3">
              <Typography className="text-base font-bold text-foreground">
                Nearby Store Offers
              </Typography>

              {!coords ? (
                <AppEmptyState
                  title="Choose a delivery location"
                  description="Select your delivery address to see offers from nearby stores."
                  action={
                    <Button onPress={() => setLocationSheetOpen(true)}>
                      <Button.Label>Choose address</Button.Label>
                    </Button>
                  }
                />
              ) : storeOffers.length === 0 ? (
                <AppEmptyState
                  title="No active store offers nearby"
                  description="Check back soon or browse nearby stores for new deals."
                  action={
                    <Button variant="secondary" onPress={() => router.push('/stores')}>
                      <Button.Label>Browse stores</Button.Label>
                    </Button>
                  }
                />
              ) : (
                <View className="gap-3">
                  {storeOffers.map((entry) => {
                    const code = entry.code?.trim();
                    const isApplied = Boolean(code && appliedOfferByStore[entry.store.storeId] === code);
                    const minOrderPaise = entry.minOrderAmount
                      ? parseDecimalStringToPaise(entry.minOrderAmount)
                      : 0;

                    return (
                      <Card
                        key={entry.key}
                        className="gap-3 rounded-3xl border border-border p-4"
                      >
                        <PressableFeedback
                          onPress={() => router.push(`/stores/${entry.store.storeId}`)}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${entry.store.storeName}`}
                          className="flex-row items-center justify-between gap-2"
                        >
                          <View className="flex-1 flex-row items-center gap-2.5">
                            <View className="h-9 w-9 items-center justify-center rounded-xl bg-accent/10">
                              <HugeiconsIcon icon={Store01Icon} size={18} color={accent} />
                            </View>
                            <View className="flex-1">
                              <Typography
                                className="text-sm font-bold text-foreground"
                                numberOfLines={1}
                              >
                                {entry.store.storeName}
                              </Typography>
                              <Typography className="text-xs text-muted">
                                {entry.store.distanceKm.toFixed(1)} km away •{' '}
                                {entry.store.isOpen ? 'Open now' : 'Closed'}
                              </Typography>
                            </View>
                          </View>
                          <Text className="text-xs font-semibold text-accent">View store</Text>
                        </PressableFeedback>

                        <View className="gap-1 rounded-2xl border border-accent/20 bg-accent/5 p-3">
                          <View className="flex-row items-center gap-2">
                            <HugeiconsIcon icon={Tag01Icon} size={15} color={accent} />
                            <Typography className="flex-1 text-sm font-bold text-foreground">
                              {entry.title}
                            </Typography>
                          </View>
                          {entry.description ? (
                            <Typography className="text-xs text-muted">
                              {entry.description}
                            </Typography>
                          ) : null}
                          {minOrderPaise > 0 ? (
                            <Typography className="text-[11px] font-medium text-muted">
                              Min. order {formatPaiseAsInr(minOrderPaise)}
                            </Typography>
                          ) : null}
                        </View>

                        <View className="flex-row items-center justify-between gap-2">
                          {code ? (
                            <View className="flex-1 flex-row items-center gap-2">
                              <View className="rounded-xl border border-dashed border-accent/40 bg-surface-secondary px-3 py-1.5">
                                <Text className="text-xs font-extrabold tracking-wider text-foreground uppercase">
                                  {code}
                                </Text>
                              </View>
                              <PressableFeedback
                                onPress={() => void handleCopyOrShareCode(code)}
                                accessibilityRole="button"
                                accessibilityLabel={`Copy or share code ${code}`}
                                className="h-9 w-9 items-center justify-center rounded-xl border border-border bg-surface"
                              >
                                <HugeiconsIcon icon={Copy01Icon} size={15} color={foreground} />
                              </PressableFeedback>
                            </View>
                          ) : (
                            <View className="flex-1" />
                          )}

                          {code ? (
                            <Button
                              size="sm"
                              variant={isApplied ? 'secondary' : 'primary'}
                              onPress={() => handleToggleOfferCode(entry.store, code)}
                              className="rounded-full px-4"
                            >
                              <Button.Label>{isApplied ? 'Applied ✓' : 'Apply Code'}</Button.Label>
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              onPress={() => router.push(`/stores/${entry.store.storeId}`)}
                              className="rounded-full px-4"
                            >
                              <Button.Label>Shop Store</Button.Label>
                            </Button>
                          )}
                        </View>
                      </Card>
                    );
                  })}
                </View>
              )}
            </View>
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
