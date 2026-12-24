import {
  Alert,
  Button,
  Input,
  Label,
  PressableFeedback,
  Surface,
  TextField,
} from 'heroui-native';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ApiClientError } from '@org/api-client';
import { getCurrentDevicePosition, isValidGeoPoint, type MobileFileAsset } from '@org/app-core';
import { resolveIdentityRoute, type IdentityRouteState } from '@org/auth/client';
import {
  AppLoader,
  FileUpload,
  SkeletonCard,
  VerificationStatusBanner,
  WizardShell,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../lib/auth';
import {
  reverseCustomerAddress,
  searchCustomerAddresses,
  type CustomerGeocodedLocation,
} from '../../lib/geocoder';
import { useSession } from '../../store/session';

const CUSTOMER_ONBOARDING_STEPS = [
  { id: 'profile', label: 'Profile' },
  { id: 'address', label: 'Address' },
];

export default function CustomerRegisterScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const { refreshIdentity, signOut } = useSession();

  const [step, setStep] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [routeState, setRouteState] = useState<IdentityRouteState>('onboarding');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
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
    if (!adultConfirmed) {
      showToast({
        title: 'Age Confirmation Required',
        description: 'Please confirm that you are 18 years or older.',
        tone: 'warning',
      });
      return;
    }
    if (!termsAccepted) {
      showToast({
        title: 'Consent Required',
        description: 'Please accept the Terms of Service and Privacy Policy.',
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
        avatarUrl,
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
      await Promise.all([
        mobileCustomerApi
          .patch('/compliance/customer/profile', { adultConfirmed: true })
          .catch(() => null),
        mobileCustomerApi
          .post('/compliance/consents', {
            purpose: 'terms_and_privacy',
            noticeVersion: '2026-12',
          })
          .catch(() => null),
      ]);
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
      contentContainerClassName="flex-grow gap-4 p-6"
      keyboardShouldPersistTaps="handled"
    >
      <WizardShell
        title="Complete Your Profile"
        subtitle="Tell us a bit about yourself to start ordering and riding with Allgo."
        steps={CUSTOMER_ONBOARDING_STEPS}
        currentStep={step}
        isSubmitting={isSubmitting}
        isNextDisabled={step === 0 ? !displayName.trim() : false}
        onBack={step > 0 ? () => setStep((s) => Math.max(s - 1, 0)) : undefined}
        onNext={() => {
          if (step === 0) {
            if (!displayName.trim()) {
              showToast({
                title: 'Name Required',
                description: 'Please enter your display name.',
                tone: 'warning',
              });
              return;
            }
            setStep(1);
            return;
          }
          void handleOnboard();
        }}
        nextLabel={step === 0 ? 'Continue' : isSubmitting ? 'Saving...' : 'Complete Setup'}
      >
        {step === 0 ? (
          <View className="gap-4">
            <FileUpload
              label="Profile Photo *"
              accept="image/jpeg"
              maxSizeMb={5}
              value={avatarUrl}
              isUploading={uploadingAvatar}
              onUpload={(file) => handleUploadAvatar(file as MobileFileAsset)}
            />

            <TextField isRequired isDisabled={isSubmitting}>
              <Label>Display Name</Label>
              <Input
                placeholder="Your full name"
                value={displayName}
                onChangeText={setDisplayName}
              />
            </TextField>

            <TextField isDisabled={isSubmitting}>
              <Label>Contact Email (Optional)</Label>
              <Input
                placeholder="you@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                value={contactEmail}
                onChangeText={setContactEmail}
              />
            </TextField>
          </View>
        ) : null}

        {step === 1 ? (
          <View className="gap-4">
            <View className="flex-row items-center justify-between gap-2">
              <Label>Default Address (Optional)</Label>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => void handleUseCurrentLocation()}
                isDisabled={isSubmitting || locating}
              >
                <Button.Label>{locating ? 'Locating...' : 'Use Current Location'}</Button.Label>
              </Button>
            </View>

            <TextField isDisabled={isSubmitting}>
              <Label>Street Address</Label>
              <Input
                placeholder="Street address"
                value={addressLine1}
                onChangeText={(value) => {
                  setAddressLine1(value);
                  setSelectedCoords(null);
                }}
              />
            </TextField>

            {searchingSuggestions ? (
              <View className="flex-row items-center gap-2">
                <AppLoader size="sm" />
                <Text className="text-xs text-muted">Searching addresses...</Text>
              </View>
            ) : null}

            {suggestionError ? (
              <Alert status="warning" className="rounded-2xl">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{suggestionError}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}

            {suggestions.slice(0, 5).map((suggestion) => (
              <PressableFeedback
                key={suggestion.id}
                onPress={() => handleSelectSuggestion(suggestion)}
              >
                <Surface variant="default" className="rounded-2xl border border-border p-3">
                  <Text className="text-xs font-medium text-foreground">
                    {suggestion.displayName}
                  </Text>
                </Surface>
              </PressableFeedback>
            ))}

            {addressLine1.trim().length > 0 ? (
              <View className="gap-3">
                <TextField isDisabled={isSubmitting}>
                  <Label>City</Label>
                  <Input placeholder="City" value={city} onChangeText={setCity} />
                </TextField>
                <View className="flex-row gap-3">
                  <TextField isDisabled={isSubmitting} className="flex-1">
                    <Label>State</Label>
                    <Input placeholder="State" value={stateName} onChangeText={setStateName} />
                  </TextField>
                  <TextField isDisabled={isSubmitting} className="flex-1">
                    <Label>Postal Code</Label>
                    <Input
                      placeholder="Postal Code"
                      value={postalCode}
                      onChangeText={setPostalCode}
                    />
                  </TextField>
                </View>
              </View>
            ) : null}

            <View className="mt-2 gap-3 rounded-2xl border border-border bg-surface p-4">
              <PressableFeedback
                accessibilityRole="checkbox"
                accessibilityState={{ checked: adultConfirmed }}
                onPress={() => setAdultConfirmed((prev) => !prev)}
                isDisabled={isSubmitting}
              >
                <View className="flex-row items-center gap-3">
                  <View
                    className={`h-5 w-5 items-center justify-center rounded border ${
                      adultConfirmed ? 'border-accent bg-accent' : 'border-border bg-background'
                    }`}
                  >
                    {adultConfirmed ? (
                      <Text className="text-xs font-bold text-accent-foreground">✓</Text>
                    ) : null}
                  </View>
                  <Text className="flex-1 text-sm text-foreground">
                    I confirm that I am 18 years of age or older.
                  </Text>
                </View>
              </PressableFeedback>

              <PressableFeedback
                accessibilityRole="checkbox"
                accessibilityState={{ checked: termsAccepted }}
                onPress={() => setTermsAccepted((prev) => !prev)}
                isDisabled={isSubmitting}
              >
                <View className="flex-row items-center gap-3">
                  <View
                    className={`h-5 w-5 items-center justify-center rounded border ${
                      termsAccepted ? 'border-accent bg-accent' : 'border-border bg-background'
                    }`}
                  >
                    {termsAccepted ? (
                      <Text className="text-xs font-bold text-accent-foreground">✓</Text>
                    ) : null}
                  </View>
                  <Text className="flex-1 text-sm text-foreground">
                    I agree to the Terms of Service and Privacy Policy.
                  </Text>
                </View>
              </PressableFeedback>
            </View>
          </View>
        ) : null}
      </WizardShell>

      <Button variant="ghost" onPress={handleSignOut} isDisabled={isSubmitting}>
        <Button.Label>Sign Out</Button.Label>
      </Button>
    </ScrollView>
  );
}
