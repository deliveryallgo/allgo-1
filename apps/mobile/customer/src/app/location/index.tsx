import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Ellipse, Path, Polygon, Rect } from 'react-native-svg';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getCurrentDevicePosition } from '@org/app-core';
import { AppEmptyState, useToast } from '@org/ui-mobile';
import { Button, Input } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { mobileCustomerApi } from '../../lib/auth';
import {
  reverseCustomerAddress,
  searchCustomerAddresses,
  type CustomerGeocodedLocation,
} from '../../lib/geocoder';
import { useSession } from '../../store/session';

interface SavedAddressSummary {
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
  | { status: 'ready'; serviceableCount: number; totalCount: number }
  | { status: 'error'; message: string };

const LABEL_PRESETS = ['Home', 'Work', 'Other'] as const;

function LocationPinIllustration({ accent }: { accent: string }) {
  return (
    <View className="items-center justify-center py-2">
      <Svg width={156} height={132} viewBox="0 0 156 132" fill="none">
        <Polygon
          points="16,96 42,66 116,66 142,96 122,122 36,122"
          fill="#E8EEF8"
          stroke="#CBD5E1"
          strokeWidth={1.5}
        />
        <Polygon points="28,94 46,72 110,72 128,94 114,114 42,114" fill="#F8FAFC" />
        <Path
          d="M36 90 L118 82 M54 72 L46 114 M88 72 L100 114"
          stroke="#DCE5F3"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
        <Ellipse cx="78" cy="96" rx="14" ry="5" fill={accent} opacity={0.18} />
        <Path
          d="M78 18C61.43 18 48 31.43 48 48C48 69.25 74.3 91.5 76.25 93.12C77.26 93.96 78.74 93.96 79.75 93.12C81.7 91.5 108 69.25 108 48C108 31.43 94.57 18 78 18Z"
          fill={accent}
        />
        <Rect x="67" y="37" width="22" height="22" rx="11" fill="#FFFFFF" />
      </Svg>
    </View>
  );
}

export default function CustomerLocationScreen() {
  const insets = useSafeAreaInsets();
  const [accent, foreground] = useThemeColor(['accent', 'foreground']);
  const { showToast } = useToast();
  const { refreshIdentity } = useSession();

  const searchInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [manualExpanded, setManualExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [searchTrigger, setSearchTrigger] = useState(0);
  const [suggestions, setSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [selected, setSelected] = useState<CustomerGeocodedLocation | null>(null);
  const [pinDirty, setPinDirty] = useState(false);
  const [reverseLoading, setReverseLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const [label, setLabel] = useState('Home');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [serviceability, setServiceability] = useState<ServiceabilityState>({ status: 'idle' });

  const [savedAddresses, setSavedAddresses] = useState<SavedAddressSummary[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(true);
  const [addressesError, setAddressesError] = useState<string | null>(null);
  const [switchingAddressId, setSwitchingAddressId] = useState<string | null>(null);

  const supportsLiveMapProvider = Boolean(process.env['EXPO_PUBLIC_MAPS_PROVIDER']);

  const loadSavedAddresses = useCallback(async () => {
    setAddressesLoading(true);
    setAddressesError(null);
    try {
      const list = await mobileCustomerApi.request<SavedAddressSummary[]>('/customers/addresses');
      setSavedAddresses(Array.isArray(list) ? list : []);
    } catch (err) {
      setAddressesError(err instanceof Error ? err.message : 'Unable to load saved addresses');
    } finally {
      setAddressesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSavedAddresses();
  }, [loadSavedAddresses]);

  const checkServiceability = useCallback(
    async (point: { latitude: number; longitude: number }) => {
      setServiceability({ status: 'loading' });
      try {
        const params = new URLSearchParams({
          latitude: String(point.latitude),
          longitude: String(point.longitude),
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
        setServiceability({
          status: 'ready',
          serviceableCount: serviceableItems.length > 0 ? Math.max(serviceableItems.length, totalCount) : 0,
          totalCount,
        });
      } catch (err) {
        setServiceability({
          status: 'error',
          message: err instanceof Error ? err.message : 'Unable to check delivery availability',
        });
      }
    },
    [],
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSearchError(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        setSearching(true);
        setSearchError(null);
        try {
          const items = await searchCustomerAddresses(trimmed);
          if (active) {
            setSuggestions(items);
          }
        } catch (err: unknown) {
          if (active) {
            setSuggestions([]);
            setSearchError(err instanceof Error ? err.message : 'Address search is unavailable');
          }
        } finally {
          if (active) setSearching(false);
        }
      })();
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, searchTrigger]);

  const handleUseCurrentLocation = async () => {
    setLocating(true);
    setLocationError(null);
    setSaveError(null);
    try {
      const point = await getCurrentDevicePosition();
      if (!point) {
        setLocationError(
          'Location permission was denied or GPS is unavailable. Enter your location manually below.',
        );
        return;
      }
      const location = await reverseCustomerAddress(point.latitude, point.longitude);
      if (!location) {
        setLocationError(
          'We found your GPS coordinates, but could not resolve a street address. Try searching manually.',
        );
        return;
      }
      setSelected(location);
      setPinDirty(false);
      setPinError(null);
      setQuery(location.displayName);
      setSuggestions([]);
      await checkServiceability(location);
    } catch (err) {
      setLocationError(err instanceof Error ? err.message : 'Unable to access current location');
    } finally {
      setLocating(false);
    }
  };

  const handleSelectSuggestion = (item: CustomerGeocodedLocation) => {
    setSelected(item);
    setPinDirty(false);
    setPinError(null);
    setLocationError(null);
    setSaveError(null);
    setQuery(item.displayName);
    setSuggestions([]);
    void checkServiceability(item);
  };

  const handleNudgePin = (direction: 'north' | 'south' | 'east' | 'west') => {
    if (!selected) return;
    const delta = 0.0005;
    const nextLat = Number(
      (selected.latitude + (direction === 'north' ? delta : direction === 'south' ? -delta : 0)).toFixed(6),
    );
    const nextLng = Number(
      (selected.longitude + (direction === 'east' ? delta : direction === 'west' ? -delta : 0)).toFixed(6),
    );
    setSelected({
      ...selected,
      latitude: nextLat,
      longitude: nextLng,
    });
    setPinDirty(true);
    setPinError(null);
  };

  const handleConfirmPin = async () => {
    if (!selected) return;
    setReverseLoading(true);
    setPinError(null);
    try {
      const resolved = await reverseCustomerAddress(selected.latitude, selected.longitude);
      const nextLocation = resolved ?? selected;
      setSelected(nextLocation);
      setQuery(nextLocation.displayName);
      setPinDirty(false);
      await checkServiceability(nextLocation);
    } catch (err) {
      setPinError(
        err instanceof Error ? err.message : 'Unable to verify pinned coordinates right now',
      );
    } finally {
      setReverseLoading(false);
    }
  };

  const handleSaveSelectedLocation = async () => {
    if (!selected) return;
    setSaving(true);
    setSaveError(null);
    try {
      await mobileCustomerApi.request('/customers/addresses', {
        method: 'POST',
        body: JSON.stringify({
          label: label.trim() || 'Home',
          addressLine1: selected.displayName,
          city: selected.city || 'Unknown',
          state: selected.state || 'Unknown',
          postalCode: selected.postalCode || '000000',
          latitude: selected.latitude,
          longitude: selected.longitude,
          isDefault: true,
        }),
      });
      await refreshIdentity();
      showToast({ title: 'Delivery location saved', tone: 'success' });
      router.replace('/(tabs)/home');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save delivery location');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectSavedAddress = async (addr: SavedAddressSummary) => {
    setSwitchingAddressId(addr.id);
    setAddressesError(null);
    try {
      if (!addr.isDefault) {
        await mobileCustomerApi.request(`/customers/addresses/${addr.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isDefault: true }),
        });
      }
      await refreshIdentity();
      showToast({ title: `Delivering to ${addr.label}`, tone: 'success' });
      router.replace('/(tabs)/home');
    } catch (err) {
      showToast({
        title: 'Unable to switch address',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    } finally {
      setSwitchingAddressId(null);
    }
  };

  const handleEnterManually = () => {
    setManualExpanded(true);
    setLocationError(null);
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
  };

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{
        paddingTop: Math.max(12, insets.top > 0 ? 12 : 16),
        paddingBottom: Math.max(24, insets.bottom + 16),
        paddingHorizontal: 20,
      }}
      contentContainerClassName="flex-grow gap-5"
      keyboardShouldPersistTaps="handled"
    >
      {/* Top Bar */}
      <View className="flex-row items-center justify-between">
        <Pressable
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(tabs)/home');
            }
          }}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          className="h-10 w-10 items-center justify-center rounded-full border border-border bg-surface"
        >
          <Ionicons name="chevron-back" size={20} color={foreground} />
        </Pressable>
        {savedAddresses.length > 0 ? (
          <Pressable
            onPress={() => router.push('/addresses')}
            accessibilityRole="button"
            className="rounded-full border border-border bg-surface px-3.5 py-1.5"
          >
            <Text className="text-xs font-semibold text-accent">Manage Saved</Text>
          </Pressable>
        ) : (
          <View className="w-10" />
        )}
      </View>

      {/* Design Screen 4 Hero ("Enable Location") */}
      <View className="items-center gap-3 px-2 pt-2">
        <LocationPinIllustration accent={accent} />
        <Text className="text-center text-2xl font-extrabold text-foreground">Enable Location</Text>
        <Text className="max-w-xs text-center text-sm leading-5 text-muted">
          To find the best services near you, please allow location access.
        </Text>
      </View>

      {/* Primary Royal-Blue & Secondary Manual CTAs */}
      <View className="gap-2.5">
        <Button
          size="lg"
          className="min-h-13 w-full rounded-2xl bg-accent"
          isDisabled={locating}
          onPress={() => void handleUseCurrentLocation()}
        >
          {locating ? (
            <View className="flex-row items-center gap-2">
              <ActivityIndicator color="#FFFFFF" size="small" />
              <Button.Label className="font-semibold text-accent-foreground">
                Detecting Location...
              </Button.Label>
            </View>
          ) : (
            <Button.Label className="font-semibold text-accent-foreground">
              Use Current Location
            </Button.Label>
          )}
        </Button>

        <Pressable
          onPress={handleEnterManually}
          accessibilityRole="button"
          className="min-h-11 items-center justify-center rounded-xl py-2"
        >
          <Text className="text-sm font-semibold text-accent">Enter Location Manually</Text>
        </Pressable>
      </View>

      {/* Retryable Location Error */}
      {locationError ? (
        <View className="gap-2.5 rounded-2xl border border-danger/30 bg-surface p-4">
          <Text className="text-sm font-semibold text-danger">Location Access Needed</Text>
          <Text className="text-xs text-muted">{locationError}</Text>
          <View className="flex-row gap-2">
            <Button
              size="sm"
              variant="secondary"
              onPress={() => void handleUseCurrentLocation()}
              isDisabled={locating}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
            <Button size="sm" variant="tertiary" onPress={handleEnterManually}>
              <Button.Label>Search Manually</Button.Label>
            </Button>
          </View>
        </View>
      ) : null}

      {/* Licensed Manual Search (/locations/search) */}
      {manualExpanded || query.trim().length > 0 || selected ? (
        <View className="gap-3 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-sm font-bold text-foreground">Search Delivery Address</Text>
          <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-background px-3.5 py-2.5">
            <Ionicons name="search-outline" size={18} color="#64748B" />
            <TextInput
              ref={searchInputRef}
              value={query}
              onChangeText={(value) => {
                setQuery(value);
                setSelected(null);
                setPinDirty(false);
                setServiceability({ status: 'idle' });
              }}
              placeholder="Search street, area, landmark, or pincode"
              placeholderTextColor="#94A3B8"
              returnKeyType="search"
              className="flex-1 text-sm text-foreground"
            />
            {query.length > 0 ? (
              <Pressable
                onPress={() => {
                  setQuery('');
                  setSuggestions([]);
                  setSearchError(null);
                  setSelected(null);
                  setServiceability({ status: 'idle' });
                }}
                accessibilityRole="button"
                accessibilityLabel="Clear address search"
              >
                <Ionicons name="close-circle" size={18} color="#94A3B8" />
              </Pressable>
            ) : null}
          </View>

          {searching ? (
            <View className="flex-row items-center gap-2 py-1">
              <ActivityIndicator size="small" />
              <Text className="text-xs text-muted">Searching licensed addresses...</Text>
            </View>
          ) : null}

          {searchError ? (
            <View className="gap-2 rounded-2xl border border-danger/30 bg-background p-3">
              <Text className="text-xs font-medium text-danger">{searchError}</Text>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => setSearchTrigger((n) => n + 1)}
              >
                <Button.Label>Retry Search</Button.Label>
              </Button>
            </View>
          ) : null}

          {!searching &&
          !searchError &&
          !selected &&
          query.trim().length >= 2 &&
          suggestions.length === 0 ? (
            <Text className="text-xs text-muted">
              No matching addresses found. Try adding your city or postal code.
            </Text>
          ) : null}

          {suggestions.length > 0 && !selected ? (
            <View className="gap-2">
              {suggestions.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => handleSelectSuggestion(item)}
                  className="flex-row items-start gap-2.5 rounded-2xl border border-border bg-background p-3"
                >
                  <Ionicons name="location-outline" size={18} color={accent} />
                  <View className="flex-1 gap-0.5">
                    <Text className="text-sm font-semibold text-foreground">
                      {item.displayName}
                    </Text>
                    {item.city || item.state || item.postalCode ? (
                      <Text className="text-xs text-muted">
                        {[item.city, item.state, item.postalCode].filter(Boolean).join(', ')}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Selected Location Pin Fine-Tune + Serviceability + Save */}
      {selected ? (
        <View className="gap-3.5 rounded-3xl border border-border bg-surface p-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm font-bold text-foreground">Confirm Delivery Pin</Text>
            <Text className="text-[11px] font-medium text-muted">
              {supportsLiveMapProvider ? 'Pin adjustment ready' : 'Vector pin mode'}
            </Text>
          </View>

          {/* Pin Nudge Grid (No OSM tiles) */}
          <View className="h-44 items-center justify-center overflow-hidden rounded-2xl border border-border bg-surface-secondary">
            <View className="absolute inset-x-0 top-1/2 h-px bg-border" />
            <View className="absolute inset-y-0 left-1/2 w-px bg-border" />
            <View className="items-center">
              <View className="h-10 w-10 items-center justify-center rounded-full bg-accent/15">
                <View className="h-4 w-4 rounded-full bg-accent" />
              </View>
            </View>
            <View className="absolute inset-x-0 bottom-2.5 flex-row items-center justify-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onPress={() => handleNudgePin('west')}
                isDisabled={reverseLoading}
              >
                <Button.Label>←</Button.Label>
              </Button>
              <View className="flex-row gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => handleNudgePin('north')}
                  isDisabled={reverseLoading}
                >
                  <Button.Label>↑</Button.Label>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => handleNudgePin('south')}
                  isDisabled={reverseLoading}
                >
                  <Button.Label>↓</Button.Label>
                </Button>
              </View>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => handleNudgePin('east')}
                isDisabled={reverseLoading}
              >
                <Button.Label>→</Button.Label>
              </Button>
            </View>
            {reverseLoading ? (
              <View className="absolute top-3 right-3">
                <ActivityIndicator size="small" />
              </View>
            ) : null}
          </View>

          <View className="gap-1">
            <Text className="text-sm font-semibold text-foreground">{selected.displayName}</Text>
            <Text className="text-xs text-muted">
              Coordinates: {selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}
            </Text>
          </View>

          {pinDirty ? (
            <Button
              size="sm"
              variant="secondary"
              isDisabled={reverseLoading}
              onPress={() => void handleConfirmPin()}
            >
              <Button.Label>
                {reverseLoading ? 'Verifying pin...' : 'Confirm Adjusted Pin'}
              </Button.Label>
            </Button>
          ) : null}

          {pinError ? (
            <View className="gap-2 rounded-2xl border border-danger/30 bg-background p-3">
              <Text className="text-xs text-danger">{pinError}</Text>
              <Button size="sm" variant="secondary" onPress={() => void handleConfirmPin()}>
                <Button.Label>Retry Pin Check</Button.Label>
              </Button>
            </View>
          ) : null}

          {/* Serviceability Check Feedback */}
          {serviceability.status === 'loading' ? (
            <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-background px-3 py-2.5">
              <ActivityIndicator size="small" />
              <Text className="text-xs text-muted">Checking store coverage in this area...</Text>
            </View>
          ) : serviceability.status === 'ready' ? (
            <View
              className={`rounded-2xl border px-3.5 py-2.5 ${
                serviceability.serviceableCount > 0
                  ? 'border-success/40 bg-success/10'
                  : 'border-warning/40 bg-warning/10'
              }`}
            >
              <Text
                className={`text-xs font-semibold ${
                  serviceability.serviceableCount > 0 ? 'text-success' : 'text-warning'
                }`}
              >
                {serviceability.serviceableCount > 0
                  ? `${serviceability.serviceableCount} ${serviceability.serviceableCount === 1 ? 'store delivers' : 'stores deliver'} here`
                  : 'Not serviceable yet in this area'}
              </Text>
            </View>
          ) : serviceability.status === 'error' ? (
            <View className="gap-2 rounded-2xl border border-danger/30 bg-background p-3">
              <Text className="text-xs text-danger">{serviceability.message}</Text>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => void checkServiceability(selected)}
              >
                <Button.Label>Retry Coverage Check</Button.Label>
              </Button>
            </View>
          ) : null}

          {/* Label Selection */}
          <View className="gap-2">
            <Text className="text-xs font-semibold text-muted">Save As</Text>
            <View className="flex-row gap-2">
              {LABEL_PRESETS.map((preset) => {
                const active = label === preset;
                return (
                  <Pressable
                    key={preset}
                    onPress={() => setLabel(preset)}
                    className={`rounded-full border px-3.5 py-1.5 ${
                      active ? 'border-accent bg-accent/10' : 'border-border bg-background'
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        active ? 'text-accent' : 'text-foreground'
                      }`}
                    >
                      {preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Input value={label} onChangeText={setLabel} placeholder="Address label (e.g. Home)" />
          </View>

          {saveError ? (
            <Text className="text-xs font-medium text-danger">{saveError}</Text>
          ) : null}

          <Button
            size="lg"
            className="min-h-12 rounded-2xl bg-accent"
            isDisabled={saving || reverseLoading}
            onPress={() => void handleSaveSelectedLocation()}
          >
            <Button.Label className="font-semibold text-accent-foreground">
              {saving ? 'Saving Location...' : 'Confirm & Save Location'}
            </Button.Label>
          </Button>
        </View>
      ) : null}

      {/* Saved Addresses Section */}
      {addressesLoading ? (
        <View className="items-center py-4">
          <ActivityIndicator size="small" />
        </View>
      ) : addressesError ? (
        <AppEmptyState
          title="Unable to load saved addresses"
          description={addressesError}
          action={
            <Button size="sm" variant="secondary" onPress={() => void loadSavedAddresses()}>
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : savedAddresses.length > 0 ? (
        <View className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-sm font-bold text-foreground">Saved Addresses</Text>
          {savedAddresses.map((addr) => {
            const switching = switchingAddressId === addr.id;
            return (
              <Pressable
                key={addr.id}
                disabled={switching}
                onPress={() => void handleSelectSavedAddress(addr)}
                className={`flex-row items-center justify-between gap-3 rounded-2xl border p-3 ${
                  addr.isDefault ? 'border-accent bg-accent/5' : 'border-border bg-background'
                }`}
              >
                <View className="flex-1 gap-0.5">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-sm font-semibold text-foreground">{addr.label}</Text>
                    {addr.isDefault ? (
                      <Text className="text-[11px] font-semibold text-accent">Default</Text>
                    ) : null}
                  </View>
                  <Text className="text-xs text-muted" numberOfLines={2}>
                    {addr.addressLine1}, {addr.city}
                  </Text>
                </View>
                <Text className="text-xs font-semibold text-accent">
                  {switching ? 'Switching...' : addr.isDefault ? 'Use' : 'Set Default'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </ScrollView>
  );
}
