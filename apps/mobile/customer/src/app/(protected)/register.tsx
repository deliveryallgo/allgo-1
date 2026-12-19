import {
  Input,
  PressableFeedback } from 'heroui-native';
import { useEffect,
  useRef,
  useState } from 'react';
import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { ApiClientError } from '@org/api-client';
import { getCurrentDevicePosition, isValidGeoPoint, type MobileFileAsset } from '@org/app-core';
import { resolveIdentityRoute, type IdentityRouteState } from '@org/auth/client';
import { FileUpload, SkeletonCard, useToast, VerificationStatusBanner ,  AppLoader,
} from '@org/ui-mobile';
import { Button } from 'heroui-native/button';
import { mobileCustomerApi } from '../../lib/auth';
import {
  reverseCustomerAddress,
  searchCustomerAddresses,
  type CustomerGeocodedLocation,
} from '../../lib/geocoder';
import { useSession } from '../../store/session';

export default function CustomerRegisterScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const { refreshIdentity, signOut } = useSession();

  const [isLoading, setIsLoading] = useState(true);
  const [routeState, setRouteState] = useState<IdentityRouteState>('onboarding');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [addressLine1, setAddressLine1] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [selectedCoords, setSelectedCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [locating, setLocating] = useState(false);
  const [suggestions, setSuggestions] = useState<CustomerGeocodedLocation[]>([]);
  const [searchingSuggestions, setSearchingSuggestions] = useState(false);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const skipNextSearchRef = useRef(false);

  useEffect(() => {
    let active = true;

    async function loadIdentity() {
      try {
        const identity = await mobileCustomerApi.getMe();
        const resolved = resolveIdentityRoute(identity, 'customer');
        if (!active) return;

        if (resolved === 'home') {
          router.replace('/');
          return;
        }
        if (resolved === 'login') {
          await signOut();
          return;
        }
        if (identity.name) {
          setDisplayName((prev) => prev || identity.name || '');
        }
        setRouteState(resolved);
      } catch {
        if (active) {
          await signOut();
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    loadIdentity();
    return () => {
      active = false;
    };
  }, [router, signOut]);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }
    const trimmed = addressLine1.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSuggestionError(null);
      return;
    }

    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        setSearchingSuggestions(true);
        try {
          const items = await searchCustomerAddresses(trimmed);
          if (active) {
            setSuggestions(items);
            setSuggestionError(null);
          }
        } catch (err: unknown) {
          if (active) {
            setSuggestions([]);
            setSuggestionError(
              err instanceof Error ? err.message : 'Address search is currently unavailable.',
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
  }, [addressLine1]);

  const handleUploadAvatar = async (asset: MobileFileAsset) => {
    setUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: asset.name,
        type: asset.type,
      } as unknown as Blob);
      const uploaded = await mobileCustomerApi.request<{ url: string }>('/uploads/avatar', {
        method: 'POST',
        body: formData,
      });
      setAvatarUrl(uploaded.url);
      showToast({ title: 'Profile photo uploaded', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload profile photo',
        tone: 'danger',
      });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleUseCurrentLocation = async () => {
    setLocating(true);
    setSuggestionError(null);
    try {
      const point = await getCurrentDevicePosition();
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
        skipNextSearchRef.current = true;
        setAddressLine1(reversed.displayName);
        setCity(reversed.city || '');
        setStateName(reversed.state || '');
        setPostalCode(reversed.postalCode || '');
        setSelectedCoords(
          isValidGeoPoint(reversed.latitude, reversed.longitude)
            ? { latitude: reversed.latitude, longitude: reversed.longitude }
            : { latitude: point.latitude, longitude: point.longitude },
        );
        setSuggestions([]);
      } else {
        setSelectedCoords({ latitude: point.latitude, longitude: point.longitude });
        showToast({
          title: 'Address not resolved',
          description: 'Found your GPS coordinates. Please enter street, city, and postal code.',
          tone: 'warning',
        });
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

  const handleSelectSuggestion = (suggestion: CustomerGeocodedLocation) => {
    skipNextSearchRef.current = true;
    setAddressLine1(suggestion.displayName);
    setCity(suggestion.city || '');
    setStateName(suggestion.state || '');
    setPostalCode(suggestion.postalCode || '');
    setSelectedCoords(
      isValidGeoPoint(suggestion.latitude, suggestion.longitude)
        ? { latitude: suggestion.latitude, longitude: suggestion.longitude }
        : null,
    );
    setSuggestions([]);
    setSuggestionError(null);
  };

  const handleSignOut = async () => {
    try {
      await signOut();
    } finally {
      router.replace('/(auth)/login');
    }
  };

  const handleOnboard = async () => {
    if (!avatarUrl) {
      showToast({
        title: 'Profile photo required',
        description: 'Please upload a profile photo to complete your profile.',
        tone: 'warning',
      });
      return;
    }
    const trimmedName = displayName.trim();
    if (trimmedName.length < 2) {
      showToast({
        title: 'Invalid Name',
        description: 'Display name must be at least 2 characters.',
        tone: 'warning',
      });
      return;
    }

    const trimmedEmail = contactEmail.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      showToast({
        title: 'Invalid Email',
        description: 'Please enter a valid email address or leave it blank.',
        tone: 'warning',
      });
      return;
    }

    const trimmedAddress = addressLine1.trim();
    if (trimmedAddress && trimmedAddress.length < 3) {
      showToast({
        title: 'Invalid Address',
        description: 'Street address must be at least 3 characters (or leave blank).',
        tone: 'warning',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        displayName: trimmedName,
      };
      if (trimmedEmail) {
        payload.contactEmail = trimmedEmail;
      }
      if (trimmedAddress) {
        if (city.trim().length < 2 || stateName.trim().length < 2 || postalCode.trim().length < 3) {
          showToast({
            title: 'Incomplete Address',
            description: 'Enter city, state, and postal code for your default address.',
            tone: 'warning',
          });
          setIsSubmitting(false);
          return;
        }
        let lat = selectedCoords?.latitude ?? 0;
        let lng = selectedCoords?.longitude ?? 0;
        if (lat === 0 && lng === 0) {
          try {
            const q = `${trimmedAddress}, ${city.trim()}, ${stateName.trim()}, ${postalCode.trim()}`;
            const matches = await searchCustomerAddresses(q);
            const first = matches[0];
            if (
              first &&
              Number.isFinite(first.latitude) &&
              Number.isFinite(first.longitude) &&
              (first.latitude !== 0 || first.longitude !== 0)
            ) {
              lat = first.latitude;
              lng = first.longitude;
            }
          } catch (geoErr) {
            showToast({
              title: 'Location Search Unavailable',
              description:
                geoErr instanceof Error
                  ? geoErr.message
                  : 'Licensed address lookup is unavailable. Please try again.',
              tone: 'danger',
            });
            setIsSubmitting(false);
            return;
          }
        }
        if (lat === 0 && lng === 0) {
          showToast({
            title: 'Location not resolved',
            description:
              'Could not geocode this address. Please check street, city, and postal code.',
            tone: 'warning',
          });
          setIsSubmitting(false);
          return;
        }
        payload.defaultAddress = {
          label: 'Home',
          addressLine1: trimmedAddress,
          city: city.trim(),
          state: stateName.trim(),
          postalCode: postalCode.trim(),
          latitude: lat,
          longitude: lng,
        };
      }

      await mobileCustomerApi.post('/customers/onboard', payload);
      const identity = await refreshIdentity();
      const nextRoute = resolveIdentityRoute(identity, 'customer');

      showToast({ title: 'Profile Completed', description: 'Welcome to Allgo', tone: 'success' });
      if (nextRoute === 'home') {
        router.replace('/');
      } else {
        setRouteState(nextRoute);
      }
    } catch (err) {
      let description = err instanceof Error ? err.message : 'Could not complete onboarding';
      if (err instanceof ApiClientError && Array.isArray(err.details) && err.details.length > 0) {
        const first = err.details[0] as { path?: string; message?: string };
        if (first?.message) {
          description = first.path ? `${first.path}: ${first.message}` : first.message;
        }
      }
      showToast({
        title: 'Onboarding Failed',
        description,
        tone: 'danger',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={4} />
        <SkeletonCard lines={2} />
      </ScrollView>
    );
  }

  if (routeState === 'suspended' || routeState === 'rejected') {
    return (
      <View className="flex-1 justify-center gap-6 bg-background p-6">
        <VerificationStatusBanner
          status={routeState}
          reason={
            routeState === 'suspended'
              ? 'Your customer account is currently suspended. Please contact support.'
              : 'Your customer account could not be verified.'
          }
          actionLabel="Sign Out"
          onAction={handleSignOut}
        />
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="flex-grow justify-center gap-5 p-6"
      keyboardShouldPersistTaps="handled"
    >
      <View className="gap-1">
        <Text className="text-2xl font-bold text-foreground">Complete Your Profile</Text>
        <Text className="text-sm text-muted">
          Tell us a bit about yourself to start ordering and riding with Allgo.
        </Text>
      </View>

      <View className="gap-3">
        <FileUpload
          label="Profile Photo *"
          accept="image/jpeg"
          maxSizeMb={5}
          value={avatarUrl}
          isUploading={uploadingAvatar}
          onUpload={(file) => handleUploadAvatar(file as MobileFileAsset)}
        />

        <View className="gap-1">
          <Text className="text-sm font-medium text-foreground">Display Name *</Text>
          <Input
            className="rounded-lg border border-border bg-surface px-3 py-2.5 text-foreground"
            placeholder="Your full name"
            value={displayName}
            onChangeText={setDisplayName}
            editable={!isSubmitting}
          />
        </View>

        <View className="gap-1">
          <Text className="text-sm font-medium text-foreground">Contact Email (Optional)</Text>
          <Input
            className="rounded-lg border border-border bg-surface px-3 py-2.5 text-foreground"
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            value={contactEmail}
            onChangeText={setContactEmail}
            editable={!isSubmitting}
          />
        </View>

        <View className="mt-2 gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-sm font-medium text-foreground">Default Address (Optional)</Text>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => void handleUseCurrentLocation()}
              isDisabled={isSubmitting || locating}
            >
              <Button.Label>{locating ? 'Locating...' : 'Use Current Location'}</Button.Label>
            </Button>
          </View>
          <Input
            className="rounded-lg border border-border bg-surface px-3 py-2.5 text-foreground"
            placeholder="Street address"
            value={addressLine1}
            onChangeText={(value) => {
              setAddressLine1(value);
              setSelectedCoords(null);
            }}
            editable={!isSubmitting}
          />
          {searchingSuggestions ? (
            <View className="flex-row items-center gap-2">
              <AppLoader size="sm" />
              <Text className="text-xs text-muted">Searching addresses...</Text>
            </View>
          ) : null}
          {suggestionError ? <Text className="text-xs text-warning">{suggestionError}</Text> : null}
          {suggestions.slice(0, 5).map((suggestion) => (
            <PressableFeedback
              key={suggestion.id}
              onPress={() => handleSelectSuggestion(suggestion)}
              className="rounded-xl border border-border bg-surface p-3"
            >
              <Text className="text-xs font-medium text-foreground">{suggestion.displayName}</Text>
            </PressableFeedback>
          ))}
        </View>

        {addressLine1.trim().length > 0 && (
          <View className="gap-3">
            <Input
              className="rounded-lg border border-border bg-surface px-3 py-2.5 text-foreground"
              placeholder="City"
              value={city}
              onChangeText={setCity}
              editable={!isSubmitting}
            />
            <View className="flex-row gap-3">
              <Input
                className="flex-1 rounded-lg border border-border bg-surface px-3 py-2.5 text-foreground"
                placeholder="State"
                value={stateName}
                onChangeText={setStateName}
                editable={!isSubmitting}
              />
              <Input
                className="flex-1 rounded-lg border border-border bg-surface px-3 py-2.5 text-foreground"
                placeholder="Postal Code"
                value={postalCode}
                onChangeText={setPostalCode}
                editable={!isSubmitting}
              />
            </View>
          </View>
        )}
      </View>

      <Button onPress={handleOnboard} isDisabled={isSubmitting || !displayName.trim()}>
        {isSubmitting ? 'Saving...' : 'Continue'}
      </Button>

      <Button variant="ghost" onPress={handleSignOut} isDisabled={isSubmitting}>
        Sign Out
      </Button>
    </ScrollView>
  );
}
