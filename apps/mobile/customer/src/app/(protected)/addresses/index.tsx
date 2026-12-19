import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  Alert,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isValidGeoPoint } from '@org/app-core';
import { AddressPicker, AppEmptyState, AppKeyboardScrollView, BrandHeader, SkeletonCard, useToast, AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { Button, Card, Chip, Input, PressableFeedback } from 'heroui-native';
import { LocationPickerSheet } from '../../../components/location-picker-sheet';
import { mobileCustomerApi } from '../../../lib/auth';
import { getCustomerCurrentCoordinates } from '../../../lib/location';
import {
  reverseCustomerAddress,
  searchCustomerAddresses,
  type CustomerGeocodedLocation,
} from '../../../lib/geocoder';
import { useSession } from '../../../store/session';

interface CustomerAddressSummary {
  id: string;
  label: string;
  addressLine1: string;
  city: string;
  state?: string | null;
  postalCode?: string | null;
  latitude: number;
  longitude: number;
  isDefault: boolean;
}

type ServiceabilityState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; serviceableCount: number }
  | { status: 'error'; message: string };

const LABEL_PRESETS = ['Home', 'Work', 'Other'] as const;

export default function CustomerAddressesScreen() {
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();

  const [addresses, setAddresses] = useState<CustomerAddressSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [label, setLabel] = useState('Home');
  const [addressLine1, setAddressLine1] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [locating, setLocating] = useState(false);
  const [nudgeLoading, setNudgeLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [searchingSuggestions, setSearchingSuggestions] = useState(false);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [selectedServiceability, setSelectedServiceability] = useState<ServiceabilityState>({
    status: 'idle',
  });
  const [draftServiceability, setDraftServiceability] = useState<ServiceabilityState>({
    status: 'idle',
  });

  const checkServiceability = useCallback(
    async (
      lat: number,
      lng: number,
      setter: (state: ServiceabilityState) => void,
    ) => {
      if (!isValidGeoPoint(lat, lng)) {
        setter({ status: 'idle' });
        return;
      }
      setter({ status: 'loading' });
      try {
        const params = new URLSearchParams({
          latitude: String(lat),
          longitude: String(lng),
          radiusKm: '50',
          limit: '50',
        });
        const result = await mobileCustomerApi.request<{
          items: Array<{ isServiceable: boolean }>;
          total?: number;
        }>(`/discovery/nearby?${params.toString()}`);
        const serviceableItems = (result.items ?? []).filter((store) => store.isServiceable);
        const totalCount =
          typeof result.total === 'number' ? result.total : serviceableItems.length;
        setter({
          status: 'ready',
          serviceableCount:
            serviceableItems.length > 0 ? Math.max(serviceableItems.length, totalCount) : 0,
        });
      } catch (err) {
        setter({
          status: 'error',
          message: err instanceof Error ? err.message : 'Unable to check area coverage',
        });
      }
    },
    [],
  );

  useEffect(() => {
    if (addressLine1.trim().length < 3) {
      setSuggestions([]);
      setSuggestionError(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        setSearchingSuggestions(true);
        try {
          const queryParts = [addressLine1, city, stateName, postalCode]
            .map((part) => part.trim())
            .filter(Boolean)
            .join(', ');
          const items = await searchCustomerAddresses(queryParts);
          if (active) {
            setSuggestions(items);
            setSuggestionError(null);
          }
        } catch (err: unknown) {
          if (active) {
            setSuggestions([]);
            setSuggestionError(
              err instanceof Error ? err.message : 'Licensed address search is unavailable',
            );
          }
        } finally {
          if (active) setSearchingSuggestions(false);
        }
      })();
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [addressLine1, city, stateName, postalCode]);

  const loadAddresses = useCallback(async () => {
    setLoadError(null);
    try {
      const list =
        await mobileCustomerApi.request<CustomerAddressSummary[]>('/customers/addresses');
      const items = Array.isArray(list) ? list : [];
      setAddresses(items);
      const def = items.find((a) => a.isDefault) ?? items[0];
      if (def) {
        setSelectedId((prev) =>
          prev && items.some((item) => item.id === prev) ? prev : def.id,
        );
      } else {
        setSelectedId(undefined);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load addresses';
      setLoadError(msg);
      showToast({
        title: 'Unable to load addresses',
        description: msg,
        tone: 'danger',
      });
    }
  }, [showToast]);

  useEffect(() => {
    setLoading(true);
    void loadAddresses().finally(() => setLoading(false));
  }, [loadAddresses]);

  const selectedAddress = useMemo(
    () => addresses.find((a) => a.id === selectedId) ?? null,
    [addresses, selectedId],
  );

  useEffect(() => {
    if (!selectedAddress) {
      setSelectedServiceability({ status: 'idle' });
      return;
    }
    void checkServiceability(
      selectedAddress.latitude,
      selectedAddress.longitude,
      setSelectedServiceability,
    );
  }, [checkServiceability, selectedAddress]);

  const parsedDraftCoords = useMemo(() => {
    const lat = Number(latitude);
    const lng = Number(longitude);
    return isValidGeoPoint(lat, lng) ? { latitude: lat, longitude: lng } : null;
  }, [latitude, longitude]);

  const handleUseCurrentLocation = async () => {
    setLocating(true);
    setSuggestionError(null);
    try {
      const point = await getCustomerCurrentCoordinates();
      if (!point) {
        showToast({
          title: 'Location unavailable',
          description: 'Allow location permission or search your address manually.',
          tone: 'warning',
        });
        return;
      }
      const reversed = await reverseCustomerAddress(point.latitude, point.longitude);
      if (reversed) {
        setAddressLine1(reversed.displayName);
        setCity(reversed.city || '');
        setStateName(reversed.state || '');
        setPostalCode(reversed.postalCode || '');
        setLatitude(String(reversed.latitude));
        setLongitude(String(reversed.longitude));
        setSuggestions([]);
        void checkServiceability(
          reversed.latitude,
          reversed.longitude,
          setDraftServiceability,
        );
      } else {
        setLatitude(String(point.latitude));
        setLongitude(String(point.longitude));
        void checkServiceability(point.latitude, point.longitude, setDraftServiceability);
      }
    } catch (err) {
      showToast({
        title: 'Current location failed',
        description: err instanceof Error ? err.message : 'Unable to detect current location',
        tone: 'danger',
      });
    } finally {
      setLocating(false);
    }
  };

  const handleNudgeDraftPin = async (dLat: number, dLng: number) => {
    if (!parsedDraftCoords) return;
    const nextLat = Number((parsedDraftCoords.latitude + dLat).toFixed(6));
    const nextLng = Number((parsedDraftCoords.longitude + dLng).toFixed(6));
    setLatitude(String(nextLat));
    setLongitude(String(nextLng));
    setNudgeLoading(true);
    try {
      const reversed = await reverseCustomerAddress(nextLat, nextLng);
      if (reversed) {
        setAddressLine1(reversed.displayName);
        if (reversed.city) setCity(reversed.city);
        if (reversed.state) setStateName(reversed.state);
        if (reversed.postalCode) setPostalCode(reversed.postalCode);
      }
      await checkServiceability(nextLat, nextLng, setDraftServiceability);
    } catch (err) {
      showToast({
        title: 'Pin check failed',
        description: err instanceof Error ? err.message : 'Unable to resolve adjusted coordinates',
        tone: 'warning',
      });
    } finally {
      setNudgeLoading(false);
    }
  };

  const handleSetDefaultAddress = async (addrId: string) => {
    try {
      await mobileCustomerApi.request(`/customers/addresses/${addrId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true }),
      });
      await refreshIdentity();
      showToast({ title: 'Default address updated', tone: 'success' });
      await loadAddresses();
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to set default',
        tone: 'danger',
      });
    }
  };

  if (loading) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={3} />
        <SkeletonCard lines={2} />
      </ScrollView>
    );
  }

  return (
    <>
    <AppKeyboardScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingBottom: Math.max(32, insets.bottom + 16) }}
      contentContainerClassName="gap-4 p-4"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadAddresses();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader subtitle="SAVED DELIVERY ADDRESSES" />

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-base font-bold text-foreground">
              {editingId ? 'Edit Address' : 'Add New Address'}
            </Text>
            <View className="flex-row gap-2">
              <Button
                size="sm"
                variant="secondary"
                isDisabled={locating}
                onPress={() => void handleUseCurrentLocation()}
              >
                <Button.Label>{locating ? 'Locating...' : 'Use Current GPS'}</Button.Label>
              </Button>
              <Button
                size="sm"
                variant="tertiary"
                onPress={() => setLocationSheetOpen(true)}
              >
                <Button.Label>Location Setup</Button.Label>
              </Button>
            </View>
          </View>

          <View className="flex-row flex-wrap gap-2">
            {LABEL_PRESETS.map((preset) => {
              const active = label === preset;
              return (
                <Chip
                  key={preset}
                  size="md"
                  variant={active ? 'primary' : 'secondary'}
                  color={active ? 'accent' : 'default'}
                  onPress={() => setLabel(preset)}
                >
                  <Chip.Label className="text-xs font-semibold">{preset}</Chip.Label>
                </Chip>
              );
            })}
          </View>

          <Input value={label} onChangeText={setLabel} placeholder="Label (Home, Work, Other)" />
          <Input
            value={addressLine1}
            onChangeText={setAddressLine1}
            placeholder="Street address & landmark"
          />

          {searchingSuggestions ? (
            <View className="flex-row items-center gap-2">
              <AppLoader size="sm" />
              <Text className="text-xs text-muted">Searching licensed addresses...</Text>
            </View>
          ) : null}

          {suggestionError ? <Text className="text-xs text-warning">{suggestionError}</Text> : null}

          {suggestions.slice(0, 5).map((suggestion) => (
            <PressableFeedback
              key={suggestion.id}
              onPress={() => {
                setAddressLine1(suggestion.displayName);
                setCity(suggestion.city);
                setStateName(suggestion.state);
                setPostalCode(suggestion.postalCode);
                setLatitude(String(suggestion.latitude));
                setLongitude(String(suggestion.longitude));
                setSuggestions([]);
                void checkServiceability(
                  suggestion.latitude,
                  suggestion.longitude,
                  setDraftServiceability,
                );
              }}
              className="rounded-xl border border-border bg-background p-3"
            >
              <Text className="text-xs font-medium text-foreground">
                {suggestion.displayName}
              </Text>
            </PressableFeedback>
          ))}

          <View className="flex-row gap-2">
            <Input className="flex-1" value={city} onChangeText={setCity} placeholder="City" />
            <Input
              className="flex-1"
              value={stateName}
              onChangeText={setStateName}
              placeholder="State"
            />
          </View>
          <Input
            value={postalCode}
            onChangeText={setPostalCode}
            placeholder="Postal Code"
            keyboardType="numeric"
          />
          <View className="flex-row gap-2">
            <Input
              className="flex-1"
              value={latitude}
              onChangeText={setLatitude}
              placeholder="Latitude (optional)"
              keyboardType="numeric"
            />
            <Input
              className="flex-1"
              value={longitude}
              onChangeText={setLongitude}
              placeholder="Longitude (optional)"
              keyboardType="numeric"
            />
          </View>

          {parsedDraftCoords ? (
            <View className="gap-2 rounded-2xl border border-border bg-background p-3">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-semibold text-foreground">
                  Adjust Pin ({parsedDraftCoords.latitude.toFixed(5)},{' '}
                  {parsedDraftCoords.longitude.toFixed(5)})
                </Text>
                {nudgeLoading ? <AppLoader size="sm" /> : null}
              </View>
              <View className="flex-row justify-between gap-2">
                {(
                  [
                    { dir: 'N', dLat: 0.0005, dLng: 0 },
                    { dir: 'S', dLat: -0.0005, dLng: 0 },
                    { dir: 'W', dLat: 0, dLng: -0.0005 },
                    { dir: 'E', dLat: 0, dLng: 0.0005 },
                  ] as const
                ).map((step) => (
                  <Button
                    key={step.dir}
                    size="sm"
                    variant="secondary"
                    isDisabled={nudgeLoading}
                    onPress={() => void handleNudgeDraftPin(step.dLat, step.dLng)}
                  >
                    <Button.Label>{step.dir}</Button.Label>
                  </Button>
                ))}
              </View>
            </View>
          ) : null}

          {draftServiceability.status === 'loading' ? (
            <Text className="text-xs text-muted">Checking store delivery coverage...</Text>
          ) : draftServiceability.status === 'ready' ? (
            <Text
              className={`text-xs font-semibold ${
                draftServiceability.serviceableCount > 0 ? 'text-success' : 'text-warning'
              }`}
            >
              {draftServiceability.serviceableCount > 0
                ? `${draftServiceability.serviceableCount} ${draftServiceability.serviceableCount === 1 ? 'store delivers' : 'stores deliver'} here`
                : 'Not serviceable yet in this area'}
            </Text>
          ) : draftServiceability.status === 'error' ? (
            <View className="flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-xs text-danger">{draftServiceability.message}</Text>
              {parsedDraftCoords ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() =>
                    void checkServiceability(
                      parsedDraftCoords.latitude,
                      parsedDraftCoords.longitude,
                      setDraftServiceability,
                    )
                  }
                >
                  <Button.Label>Retry</Button.Label>
                </Button>
              ) : null}
            </View>
          ) : null}

          <View className="flex-row gap-2">
            {editingId ? (
              <Button
                variant="secondary"
                className="rounded-full"
                isDisabled={submitting}
                onPress={() => {
                  setEditingId(null);
                  setLabel('Home');
                  setAddressLine1('');
                  setCity('');
                  setStateName('');
                  setPostalCode('');
                  setLatitude('');
                  setLongitude('');
                  setDraftServiceability({ status: 'idle' });
                }}
              >
                <Button.Label>Cancel</Button.Label>
              </Button>
            ) : null}
            <Button
              className="flex-1 rounded-full bg-accent"
              isDisabled={
                submitting ||
                addressLine1.trim().length < 3 ||
                city.trim().length < 2 ||
                stateName.trim().length < 2 ||
                postalCode.trim().length < 3
              }
              onPress={async () => {
                setSubmitting(true);
                try {
                  let lat = Number(latitude);
                  let lng = Number(longitude);
                  if (
                    !latitude.trim() ||
                    !longitude.trim() ||
                    !isValidGeoPoint(lat, lng)
                  ) {
                    const results = await searchCustomerAddresses(
                      `${addressLine1.trim()}, ${city.trim()}, ${stateName.trim()}, ${postalCode.trim()}`,
                    );
                    const geo = results[0]
                      ? { lat: results[0].latitude, lng: results[0].longitude }
                      : null;
                    if (geo && isValidGeoPoint(geo.lat, geo.lng)) {
                      lat = geo.lat;
                      lng = geo.lng;
                    } else if (
                      identity?.customerProfile &&
                      isValidGeoPoint(
                        identity.customerProfile.defaultLatitude,
                        identity.customerProfile.defaultLongitude,
                      )
                    ) {
                      lat = identity.customerProfile.defaultLatitude as number;
                      lng = identity.customerProfile.defaultLongitude as number;
                    } else {
                      throw new Error(
                        'Could not resolve coordinates. Select a search suggestion or use GPS.',
                      );
                    }
                  }

                  const editedWasDefault = Boolean(
                    editingId && addresses.find((a) => a.id === editingId)?.isDefault,
                  );
                  const creatingAsDefault = !editingId && addresses.length === 0;

                  if (editingId) {
                    await mobileCustomerApi.request(`/customers/addresses/${editingId}`, {
                      method: 'PATCH',
                      body: JSON.stringify({
                        label: label.trim() || 'Home',
                        addressLine1: addressLine1.trim(),
                        city: city.trim(),
                        state: stateName.trim(),
                        postalCode: postalCode.trim(),
                        latitude: lat,
                        longitude: lng,
                      }),
                    });
                    setEditingId(null);
                  } else {
                    await mobileCustomerApi.request('/customers/addresses', {
                      method: 'POST',
                      body: JSON.stringify({
                        label: label.trim() || 'Home',
                        addressLine1: addressLine1.trim(),
                        city: city.trim(),
                        state: stateName.trim(),
                        postalCode: postalCode.trim(),
                        latitude: lat,
                        longitude: lng,
                        isDefault: creatingAsDefault,
                      }),
                    });
                  }
                  if (editedWasDefault || creatingAsDefault) {
                    await refreshIdentity();
                  }
                  setAddressLine1('');
                  setCity('');
                  setStateName('');
                  setPostalCode('');
                  setLatitude('');
                  setLongitude('');
                  setDraftServiceability({ status: 'idle' });
                  showToast({ title: 'Address saved', tone: 'success' });
                  await loadAddresses();
                } catch (err) {
                  showToast({
                    title: 'Save failed',
                    description: err instanceof Error ? err.message : 'Unable to save address',
                    tone: 'danger',
                  });
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              <Button.Label className="text-accent-foreground">
                {submitting ? 'Saving...' : editingId ? 'Update Address' : 'Save Address'}
              </Button.Label>
            </Button>
          </View>
        </View>
      </Card>

      <Text className="text-base font-bold text-foreground">Your Addresses</Text>

      {loadError ? (
        <AppEmptyState
          title="Unable to load saved addresses"
          description={loadError}
          action={
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setLoading(true);
                void loadAddresses().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : addresses.length === 0 ? (
        <AppEmptyState
          title="No saved addresses"
          description="Add a delivery address above or use guided location setup."
          action={
            <Button size="sm" onPress={() => setLocationSheetOpen(true)}>
              <Button.Label>Enable Location</Button.Label>
            </Button>
          }
        />
      ) : (
        <View className="gap-3">
          {selectedAddress ? (
            <View className="rounded-2xl border border-border bg-surface px-3.5 py-2.5">
              {selectedServiceability.status === 'loading' ? (
                <Text className="text-xs text-muted">
                  Checking delivery coverage for {selectedAddress.label}...
                </Text>
              ) : selectedServiceability.status === 'ready' ? (
                <Text
                  className={`text-xs font-semibold ${
                    selectedServiceability.serviceableCount > 0 ? 'text-success' : 'text-warning'
                  }`}
                >
                  {selectedAddress.label}:{' '}
                  {selectedServiceability.serviceableCount > 0
                    ? `${selectedServiceability.serviceableCount} ${selectedServiceability.serviceableCount === 1 ? 'store delivers' : 'stores deliver'} here`
                    : 'Not serviceable yet in this area'}
                </Text>
              ) : selectedServiceability.status === 'error' ? (
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="flex-1 text-xs text-danger">
                    {selectedServiceability.message}
                  </Text>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() =>
                      void checkServiceability(
                        selectedAddress.latitude,
                        selectedAddress.longitude,
                        setSelectedServiceability,
                      )
                    }
                  >
                    <Button.Label>Retry</Button.Label>
                  </Button>
                </View>
              ) : null}
            </View>
          ) : null}

          <AddressPicker addresses={addresses} selectedId={selectedId} onSelect={setSelectedId} />
          {addresses.map((addr) => (
            <View
              key={addr.id}
              className="flex-row items-center justify-between rounded-2xl border border-border bg-surface px-3 py-2"
            >
              <Text className="text-xs font-medium text-foreground">
                {addr.label} {addr.isDefault ? '(Default)' : ''}
              </Text>
              <View className="flex-row gap-2">
                {!addr.isDefault ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => void handleSetDefaultAddress(addr.id)}
                  >
                    <Button.Label>Set Default</Button.Label>
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    setEditingId(addr.id);
                    setLabel(addr.label);
                    setAddressLine1(addr.addressLine1);
                    setCity(addr.city);
                    setStateName(addr.state ?? '');
                    setPostalCode(addr.postalCode ?? '');
                    setLatitude(String(addr.latitude));
                    setLongitude(String(addr.longitude));
                    void checkServiceability(
                      addr.latitude,
                      addr.longitude,
                      setDraftServiceability,
                    );
                  }}
                >
                  <Button.Label>Edit</Button.Label>
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onPress={() => {
                    Alert.alert(
                      'Delete Address',
                      `Remove "${addr.label}" from your saved addresses?`,
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: () => {
                            void (async () => {
                              try {
                                await mobileCustomerApi.request(`/customers/addresses/${addr.id}`, {
                                  method: 'DELETE',
                                });
                                if (editingId === addr.id) setEditingId(null);
                                if (addr.isDefault) {
                                  await refreshIdentity();
                                }
                                showToast({ title: 'Address deleted', tone: 'info' });
                                await loadAddresses();
                              } catch (err) {
                                showToast({
                                  title: 'Delete failed',
                                  description:
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to delete address',
                                  tone: 'danger',
                                });
                              }
                            })();
                          },
                        },
                      ],
                    );
                  }}
                >
                  <Button.Label>Delete</Button.Label>
                </Button>
              </View>
            </View>
          ))}
        </View>
      )}
    </AppKeyboardScrollView>
    <LocationPickerSheet
      visible={locationSheetOpen}
      onClose={() => setLocationSheetOpen(false)}
      onLocationSelected={loadAddresses}
    />
    </>
  );
}
