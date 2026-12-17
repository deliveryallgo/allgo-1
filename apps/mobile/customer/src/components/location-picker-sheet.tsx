import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { HugeiconsIcon } from '@hugeicons/react-native';
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  CancelCircleIcon,
  Gps01Icon,
  Location01Icon,
  Search01Icon,
} from '@hugeicons/core-free-icons';
import { BottomSheet, useToast } from '@org/ui-mobile';
import { getCustomerCurrentCoordinates } from '../lib/location';
import {
  Button,
  Card,
  Chip,
  Description,
  FieldError,
  Input,
  InputGroup,
  Label,
  PressableFeedback,
  Separator,
  Spinner,
  TextField,
  Typography,
} from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { mobileCustomerApi } from '../lib/auth';
import {
  reverseCustomerAddress,
  searchCustomerAddresses,
  type CustomerGeocodedLocation,
} from '../lib/geocoder';
import { useSession } from '../store/session';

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

export interface LocationPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  onLocationSelected?: () => void | Promise<void>;
}

export function LocationPickerSheet({
  visible,
  onClose,
  onLocationSelected,
}: LocationPickerSheetProps) {
  const [accent, foreground, muted, accentForeground] = useThemeColor([
    'accent',
    'foreground',
    'muted',
    'accent-foreground',
  ]);
  const { showToast } = useToast();
  const { refreshIdentity } = useSession();

  const searchInputRef = useRef<ComponentRef<typeof Input>>(null);
  const [query, setQuery] = useState('');
  const [searchTrigger, setSearchTrigger] = useState(0);
  const [suggestions, setSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchTouched, setSearchTouched] = useState(false);

  const [locating, setLocating] = useState(false);
  const [selected, setSelected] = useState<CustomerGeocodedLocation | null>(null);
  const [pinDirty, setPinDirty] = useState(false);
  const [reverseLoading, setReverseLoading] = useState(false);

  const [label, setLabel] = useState('Home');
  const [labelTouched, setLabelTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [serviceability, setServiceability] = useState<ServiceabilityState>({ status: 'idle' });

  const [savedAddresses, setSavedAddresses] = useState<SavedAddressSummary[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [switchingAddressId, setSwitchingAddressId] = useState<string | null>(null);

  const supportsLiveMapProvider = Boolean(process.env['EXPO_PUBLIC_MAPS_PROVIDER']);

  const searchValidationError =
    searchTouched && query.trim().length > 0 && query.trim().length < 2
      ? 'Enter at least 2 characters to search addresses.'
      : null;
  const searchFieldError = searchError ?? searchValidationError;

  const labelValidationError =
    labelTouched && label.trim().length === 0 ? 'Enter an address label (e.g. Home).' : null;
  const labelFieldError = saveError ?? labelValidationError;

  const loadSavedAddresses = useCallback(async () => {
    setAddressesLoading(true);
    try {
      const list = await mobileCustomerApi.request<SavedAddressSummary[]>('/customers/addresses');
      setSavedAddresses(Array.isArray(list) ? list : []);
    } catch (err) {
      showToast({
        title: 'Unable to load saved addresses',
        description: err instanceof Error ? err.message : 'Please try again.',
        tone: 'danger',
      });
    } finally {
      setAddressesLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!visible) return;
    void loadSavedAddresses();
  }, [loadSavedAddresses, visible]);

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
          serviceableCount:
            serviceableItems.length > 0 ? Math.max(serviceableItems.length, totalCount) : 0,
          totalCount,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to check delivery availability';
        setServiceability({
          status: 'error',
          message,
        });
        showToast({
          title: 'Coverage check failed',
          description: message,
          tone: 'warning',
          actionLabel: 'Retry',
          onActionPress: ({ hide }) => {
            hide();
            void checkServiceability(point);
          },
        });
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (!visible) return;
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
            const message =
              err instanceof Error ? err.message : 'Address search is currently unavailable.';
            setSuggestions([]);
            setSearchError(message);
            showToast({
              title: 'Address search failed',
              description: message,
              tone: 'danger',
              actionLabel: 'Retry',
              onActionPress: ({ hide }) => {
                hide();
                setSearchTrigger((n) => n + 1);
              },
            });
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
  }, [query, searchTrigger, showToast, visible]);

  const handleUseCurrentLocation = async () => {
    setLocating(true);
    setSaveError(null);
    try {
      const point = await getCustomerCurrentCoordinates();
      if (!point) {
        showToast({
          title: 'Location access needed',
          description: 'GPS permission was denied or unavailable. Search your address below.',
          tone: 'warning',
          actionLabel: 'Search',
          onActionPress: ({ hide }) => {
            hide();
            searchInputRef.current?.focus();
          },
        });
        return;
      }
      const location = await reverseCustomerAddress(point.latitude, point.longitude);
      if (!location) {
        showToast({
          title: 'Address not resolved',
          description: 'Found your GPS coordinates, but could not match a street address.',
          tone: 'warning',
          actionLabel: 'Search',
          onActionPress: ({ hide }) => {
            hide();
            searchInputRef.current?.focus();
          },
        });
        return;
      }
      setSelected(location);
      setPinDirty(false);
      setQuery(location.displayName);
      setSuggestions([]);
      setSearchError(null);
      showToast({
        title: 'Current location detected',
        description: location.displayName,
        tone: 'success',
      });
      await checkServiceability(location);
    } catch (err) {
      showToast({
        title: 'Unable to detect location',
        description: err instanceof Error ? err.message : 'Please try again or search manually.',
        tone: 'danger',
      });
    } finally {
      setLocating(false);
    }
  };

  const handleSelectSuggestion = (item: CustomerGeocodedLocation) => {
    setSelected(item);
    setPinDirty(false);
    setSaveError(null);
    setSearchError(null);
    setQuery(item.displayName);
    setSuggestions([]);
    void checkServiceability(item);
  };

  const handleNudgePin = (direction: 'north' | 'south' | 'east' | 'west') => {
    if (!selected) return;
    const delta = 0.0005;
    const nextLat = Number(
      (
        selected.latitude + (direction === 'north' ? delta : direction === 'south' ? -delta : 0)
      ).toFixed(6),
    );
    const nextLng = Number(
      (
        selected.longitude + (direction === 'east' ? delta : direction === 'west' ? -delta : 0)
      ).toFixed(6),
    );
    setSelected({
      ...selected,
      latitude: nextLat,
      longitude: nextLng,
    });
    setPinDirty(true);
  };

  const handleConfirmPin = async () => {
    if (!selected) return;
    setReverseLoading(true);
    try {
      const resolved = await reverseCustomerAddress(selected.latitude, selected.longitude);
      const nextLocation = resolved ?? selected;
      setSelected(nextLocation);
      setQuery(nextLocation.displayName);
      setPinDirty(false);
      showToast({
        title: 'Pin coordinates verified',
        description: nextLocation.displayName,
        tone: 'success',
      });
      await checkServiceability(nextLocation);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to verify pinned coordinates right now';
      showToast({
        title: 'Pin verification failed',
        description: message,
        tone: 'danger',
        actionLabel: 'Retry',
        onActionPress: ({ hide }) => {
          hide();
          void handleConfirmPin();
        },
      });
    } finally {
      setReverseLoading(false);
    }
  };

  const handleSaveSelectedLocation = async () => {
    if (!selected) return;
    setLabelTouched(true);
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setSaveError('Enter an address label before saving.');
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      await mobileCustomerApi.request('/customers/addresses', {
        method: 'POST',
        body: JSON.stringify({
          label: trimmedLabel,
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
      showToast({
        title: 'Delivery location saved',
        description: `Delivering to ${trimmedLabel}.`,
        tone: 'success',
      });
      onClose();
      await onLocationSelected?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save delivery location';
      setSaveError(message);
      showToast({
        title: 'Could not save location',
        description: message,
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSelectSavedAddress = async (addr: SavedAddressSummary) => {
    setSwitchingAddressId(addr.id);
    try {
      if (!addr.isDefault) {
        await mobileCustomerApi.request(`/customers/addresses/${addr.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isDefault: true }),
        });
      }
      await refreshIdentity();
      showToast({
        title: `Delivering to ${addr.label}`,
        description: `${addr.addressLine1}, ${addr.city}`,
        tone: 'success',
      });
      onClose();
      await onLocationSelected?.();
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

  return (
    <BottomSheet visible={visible} title="Set Delivery Location" onClose={onClose}>
      <ScrollView
        className="max-h-[75vh]"
        contentContainerClassName="gap-4 pb-2"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Button
          size="sm"
          variant="primary"
          className="w-full"
          isDisabled={locating}
          onPress={() => void handleUseCurrentLocation()}
        >
          {locating ? (
            <View className="flex-row items-center gap-2">
              <Spinner size="sm" color={accentForeground} />
              <Button.Label className="font-semibold text-accent-foreground">
                Detecting Location...
              </Button.Label>
            </View>
          ) : (
            <View className="flex-row items-center gap-2">
              <HugeiconsIcon icon={Gps01Icon} size={14} color={accentForeground} />
              <Button.Label className="font-semibold text-accent-foreground">
                Use Current Location
              </Button.Label>
            </View>
          )}
        </Button>

        <TextField isInvalid={Boolean(searchFieldError)} className="w-full gap-1.5">
          <Label>Search Address</Label>
          <InputGroup className="w-full">
            <InputGroup.Prefix>
              <HugeiconsIcon icon={Search01Icon} size={18} color={muted} />
            </InputGroup.Prefix>
            <InputGroup.Input
              ref={searchInputRef}
              value={query}
              onChangeText={(value) => {
                setQuery(value);
                setSelected(null);
                setPinDirty(false);
                setSearchError(null);
                setServiceability({ status: 'idle' });
              }}
              onBlur={() => setSearchTouched(true)}
              onSubmitEditing={() => {
                setSearchTouched(true);
                if (query.trim().length >= 2) {
                  setSearchTrigger((n) => n + 1);
                }
              }}
              placeholder="Search street, area, landmark, or pincode"
              returnKeyType="search"
              accessibilityLabel="Search delivery address"
              className="flex-1"
            />
            {query.length > 0 ? (
              <InputGroup.Suffix>
                <Button
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  onPress={() => {
                    setQuery('');
                    setSuggestions([]);
                    setSearchError(null);
                    setSearchTouched(false);
                    setSelected(null);
                    setServiceability({ status: 'idle' });
                  }}
                  accessibilityLabel="Clear address search"
                  className="h-9 w-9 rounded-full"
                >
                  <HugeiconsIcon icon={CancelCircleIcon} size={18} color={muted} />
                </Button>
              </InputGroup.Suffix>
            ) : null}
          </InputGroup>
          {searchFieldError ? (
            <FieldError classNames={{ container: 'mt-1', text: 'text-xs font-medium' }}>
              {searchFieldError}
            </FieldError>
          ) : null}
        </TextField>

        {searching ? (
          <View className="flex-row items-center gap-2 py-1">
            <Spinner size="sm" />
            <Typography.Paragraph type="body-xs" color="muted">
              Searching addresses...
            </Typography.Paragraph>
          </View>
        ) : null}

        {!searching &&
        !searchFieldError &&
        !selected &&
        query.trim().length >= 2 &&
        suggestions.length === 0 ? (
          <Typography.Paragraph type="body-xs" color="muted">
            No matching addresses found. Try adding your city or postal code.
          </Typography.Paragraph>
        ) : null}

        {suggestions.length > 0 && !selected ? (
          <View className="gap-2">
            {suggestions.map((item) => (
              <PressableFeedback
                key={item.id}
                onPress={() => handleSelectSuggestion(item)}
                accessibilityRole="button"
                className="flex-row items-start gap-2.5 rounded-2xl border border-border bg-surface p-3"
              >
                <HugeiconsIcon icon={Location01Icon} size={18} color={accent} />
                <View className="flex-1 gap-0.5">
                  <Typography type="body-sm" weight="semibold" className="text-foreground">
                    {item.displayName}
                  </Typography>
                  {item.city || item.state || item.postalCode ? (
                    <Typography type="body-xs" color="muted">
                      {[item.city, item.state, item.postalCode].filter(Boolean).join(', ')}
                    </Typography>
                  ) : null}
                </View>
              </PressableFeedback>
            ))}
          </View>
        ) : null}

        {selected ? (
          <Card className="rounded-2xl border border-border p-3.5">
            <Card.Header className="flex-row items-center justify-between pb-2">
              <Card.Title className="text-sm font-bold">Confirm Delivery Pin</Card.Title>
              <Chip size="sm" variant="secondary">
                <Chip.Label className="text-[11px] font-medium">
                  {supportsLiveMapProvider ? 'Pin adjustment ready' : 'Vector pin mode'}
                </Chip.Label>
              </Chip>
            </Card.Header>

            <Card.Body className="gap-3 pt-1">
              <View className="h-36 items-center justify-center overflow-hidden rounded-2xl border border-border bg-surface-secondary">
                <View className="absolute inset-x-0 top-1/2 h-px bg-border" />
                <View className="absolute inset-y-0 left-1/2 w-px bg-border" />
                <View className="items-center">
                  <View className="h-9 w-9 items-center justify-center rounded-full bg-accent/15">
                    <View className="h-3.5 w-3.5 rounded-full bg-accent" />
                  </View>
                </View>
                <View className="absolute inset-x-0 bottom-2 flex-row items-center justify-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    isIconOnly
                    onPress={() => handleNudgePin('west')}
                    isDisabled={reverseLoading}
                    accessibilityLabel="Move pin west"
                  >
                    <HugeiconsIcon icon={ArrowLeft01Icon} size={16} color={foreground} />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    isIconOnly
                    onPress={() => handleNudgePin('north')}
                    isDisabled={reverseLoading}
                    accessibilityLabel="Move pin north"
                  >
                    <HugeiconsIcon icon={ArrowUp01Icon} size={16} color={foreground} />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    isIconOnly
                    onPress={() => handleNudgePin('south')}
                    isDisabled={reverseLoading}
                    accessibilityLabel="Move pin south"
                  >
                    <HugeiconsIcon icon={ArrowDown01Icon} size={16} color={foreground} />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    isIconOnly
                    onPress={() => handleNudgePin('east')}
                    isDisabled={reverseLoading}
                    accessibilityLabel="Move pin east"
                  >
                    <HugeiconsIcon icon={ArrowRight01Icon} size={16} color={foreground} />
                  </Button>
                </View>
                {reverseLoading ? (
                  <View className="absolute top-2.5 right-2.5">
                    <Spinner size="sm" />
                  </View>
                ) : null}
              </View>

              <View className="gap-0.5">
                <Typography type="body-sm" weight="semibold" className="text-foreground">
                  {selected.displayName}
                </Typography>
                <Typography type="body-xs" color="muted">
                  Coordinates: {selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}
                </Typography>
              </View>

              {pinDirty ? (
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={reverseLoading}
                  onPress={() => void handleConfirmPin()}
                >
                  {reverseLoading ? <Spinner size="sm" /> : null}
                  <Button.Label>
                    {reverseLoading ? 'Verifying pin...' : 'Confirm Adjusted Pin'}
                  </Button.Label>
                </Button>
              ) : null}

              {serviceability.status === 'loading' ? (
                <View className="flex-row items-center gap-2 rounded-xl border border-border bg-background px-3 py-2">
                  <Spinner size="sm" />
                  <Typography type="body-xs" color="muted">
                    Checking store coverage in this area...
                  </Typography>
                </View>
              ) : serviceability.status === 'ready' ? (
                <View className="flex-row items-center">
                  <Chip
                    size="md"
                    variant="soft"
                    color={serviceability.serviceableCount > 0 ? 'success' : 'warning'}
                  >
                    <Chip.Label className="text-xs font-semibold">
                      {serviceability.serviceableCount > 0
                        ? `${serviceability.serviceableCount} ${serviceability.serviceableCount === 1 ? 'store delivers' : 'stores deliver'} here`
                        : 'Not serviceable yet in this area'}
                    </Chip.Label>
                  </Chip>
                </View>
              ) : serviceability.status === 'error' ? (
                <View className="flex-row items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2">
                  <Typography type="body-xs" color="muted" className="flex-1">
                    Coverage check unavailable
                  </Typography>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => void checkServiceability(selected)}
                  >
                    <Button.Label>Retry</Button.Label>
                  </Button>
                </View>
              ) : null}

              <Separator />

              <View className="gap-2">
                <View className="flex-row flex-wrap gap-2">
                  {LABEL_PRESETS.map((preset) => {
                    const active = label === preset;
                    return (
                      <Chip
                        key={preset}
                        size="md"
                        variant={active ? 'primary' : 'secondary'}
                        color={active ? 'accent' : 'default'}
                        onPress={() => {
                          setLabel(preset);
                          setLabelTouched(true);
                          setSaveError(null);
                        }}
                      >
                        <Chip.Label className="text-xs font-semibold">{preset}</Chip.Label>
                      </Chip>
                    );
                  })}
                </View>

                <TextField
                  isRequired
                  isInvalid={Boolean(labelFieldError)}
                  isDisabled={saving}
                  className="w-full gap-1.5"
                >
                  <Label>Save As</Label>
                  <Input
                    value={label}
                    onChangeText={(value) => {
                      setLabel(value);
                      setSaveError(null);
                    }}
                    onBlur={() => setLabelTouched(true)}
                    placeholder="Address label (e.g. Home)"
                    accessibilityLabel="Address label"
                  />
                  <Description className="text-xs">
                    Choose a preset or enter a custom label.
                  </Description>
                  {labelFieldError ? (
                    <FieldError classNames={{ container: 'mt-1', text: 'text-xs font-medium' }}>
                      {labelFieldError}
                    </FieldError>
                  ) : null}
                </TextField>
              </View>
            </Card.Body>

            <Card.Footer className="pt-3">
              <Button
                size="lg"
                variant="primary"
                className="min-h-12 w-full rounded-2xl"
                isDisabled={saving || reverseLoading}
                onPress={() => void handleSaveSelectedLocation()}
              >
                {saving ? <Spinner size="sm" color={accentForeground} /> : null}
                <Button.Label className="font-semibold text-accent-foreground">
                  {saving ? 'Saving Location...' : 'Confirm & Save Location'}
                </Button.Label>
              </Button>
            </Card.Footer>
          </Card>
        ) : null}

        {addressesLoading ? (
          <View className="items-center py-3">
            <Spinner size="sm" />
          </View>
        ) : savedAddresses.length > 0 ? (
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <Typography type="body-sm" weight="bold" className="text-foreground">
                Saved Addresses
              </Typography>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => {
                  onClose();
                  router.push('/addresses');
                }}
              >
                <Button.Label className="text-xs font-semibold text-accent">
                  Manage Saved
                </Button.Label>
              </Button>
            </View>
            {savedAddresses.map((addr) => {
              const switching = switchingAddressId === addr.id;
              return (
                <PressableFeedback
                  key={addr.id}
                  isDisabled={switching}
                  onPress={() => void handleSelectSavedAddress(addr)}
                  accessibilityRole="button"
                  className={`flex-row items-center justify-between gap-3 rounded-2xl border p-3 ${
                    addr.isDefault ? 'border-accent bg-accent/5' : 'border-border bg-surface'
                  }`}
                >
                  <View className="flex-1 gap-1">
                    <View className="flex-row items-center gap-2">
                      <Typography type="body-sm" weight="semibold" className="text-foreground">
                        {addr.label}
                      </Typography>
                      {addr.isDefault ? (
                        <Chip size="sm" variant="soft" color="accent">
                          <Chip.Label className="text-[11px] font-semibold">Default</Chip.Label>
                        </Chip>
                      ) : null}
                    </View>
                    <Typography type="body-xs" color="muted" numberOfLines={2}>
                      {addr.addressLine1}, {addr.city}
                    </Typography>
                  </View>
                  <Typography type="body-xs" weight="semibold" className="text-accent">
                    {switching ? 'Switching...' : addr.isDefault ? 'Use' : 'Set Default'}
                  </Typography>
                </PressableFeedback>
              );
            })}
          </View>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}
