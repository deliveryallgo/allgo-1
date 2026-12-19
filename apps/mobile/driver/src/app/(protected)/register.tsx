import {
  Input,
  PressableFeedback } from 'heroui-native';
import { useCallback,
  useEffect,
  useState } from 'react';
import {
  Image,
  ScrollView,
  Text,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { PARTNER_CAPABILITIES, type PartnerCapability, type VerificationStatus } from '@org/constants';
import {
  MapPreview,
  SignOutButton,
  detectCurrentLocation,
  isValidGeoPoint,
  resolveCoordinatesFromAddress,
  VehicleForm,
  VerificationStatusBanner,
  WizardShell,
  useToast,
  type VehicleFormValues,
  AppLoader,
} from '@org/ui-mobile';
import { mobileDriverApi, mobileDriverAuthClient } from '../../lib/auth';
import { useSession } from '../../store/session';

const ONBOARDING_STEPS = [
  { id: 'profile', label: 'Profile' },
  { id: 'vehicle', label: 'Vehicle' },
  { id: 'documents', label: 'Documents' },
];

type PartnerDocumentType = 'driving_license' | 'national_id' | 'police_clearance';

export default function DriverRegisterScreen() {
  const { showToast } = useToast();
  const { signOut } = useSession();
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState<VerificationStatus | null>(null);

  const [currentStep, setCurrentStep] = useState(0);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [city, setCity] = useState('');
  const [serviceLatitude, setServiceLatitude] = useState('');
  const [serviceLongitude, setServiceLongitude] = useState('');
  const [isLocating, setIsLocating] = useState(false);
  const [capabilities, setCapabilities] = useState<PartnerCapability[]>([PARTNER_CAPABILITIES.DELIVERY]);
  const [vehicle, setVehicle] = useState<Partial<VehicleFormValues>>({});
  const [profilePhoto, setProfilePhoto] = useState<{ url: string | null; previewUri: string | null; uploading?: boolean }>({
    url: null,
    previewUri: null,
  });
  const [vehiclePhoto, setVehiclePhoto] = useState<{ url: string | null; previewUri: string | null; uploading?: boolean }>({
    url: null,
    previewUri: null,
  });

  const [documents, setDocuments] = useState<
    Record<PartnerDocumentType, { url: string | null; previewUri: string | null; number: string; uploading?: boolean }>
  >({
    driving_license: { url: null, previewUri: null, number: '' },
    national_id: { url: null, previewUri: null, number: '' },
    police_clearance: { url: null, previewUri: null, number: '' },
  });

  const refreshIdentity = useCallback(async () => {
    setIsLoading(true);
    try {
      const identity = await mobileDriverApi.getMe();
      const route = resolveIdentityRoute(identity, 'driver');
      if (route === 'home') {
        router.replace('/');
        return;
      }
      if (route === 'login') {
        await signOut();
        return;
      }
      if (identity.mobilityPartner?.verificationStatus) {
        setVerificationStatus(identity.mobilityPartner.verificationStatus as VerificationStatus);
        if (identity.mobilityPartner.fullName) {
          setFullName((prev) => prev || identity.mobilityPartner!.fullName);
        }
        const partnerMeta = identity.mobilityPartner as { city?: string };
        if (partnerMeta.city) {
          setCity((prev) => prev || partnerMeta.city!);
        }
      } else {
        setVerificationStatus(null);
      }
    } catch {
      // Keep onboarding form accessible if profile isn't created yet
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshIdentity();
  }, [refreshIdentity]);

  const toggleCapability = (cap: PartnerCapability) => {
    setCapabilities((prev) =>
      prev.includes(cap) ? (prev.length > 1 ? prev.filter((c) => c !== cap) : prev) : [...prev, cap]
    );
  };

  const pickAndUploadDocument = async (documentType: PartnerDocumentType) => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showToast({
        title: 'Permission required',
        description: 'Allow photo library access to upload your KYC document.',
        tone: 'warning',
      });
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.85,
    });

    if (result.canceled || !result.assets?.[0]) {
      return;
    }

    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > 5 * 1024 * 1024) {
      showToast({
        title: 'File too large',
        description: 'Please select an image smaller than 5 MB.',
        tone: 'warning',
      });
      return;
    }

    const mimeType = asset.mimeType ?? 'image/jpeg';
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mimeType.toLowerCase())) {
      showToast({
        title: 'Unsupported file type',
        description: 'Please upload a JPEG, PNG, or WebP image.',
        tone: 'warning',
      });
      return;
    }

    setDocuments((prev) => ({
      ...prev,
      [documentType]: { ...prev[documentType], previewUri: asset.uri, uploading: true },
    }));

    try {
      const apiBase = process.env['EXPO_PUBLIC_API_URL'] || (__DEV__ ? 'http://localhost:3000' : '');
      const formData = new FormData();
      const fileName = asset.fileName ?? `${documentType}-${Date.now()}.jpg`;
      formData.append('file', {
        uri: asset.uri,
        name: fileName,
        type: mimeType,
      } as unknown as Blob);

      const cookie = await mobileDriverAuthClient.getCookie();
      const deviceId = await mobileDriverAuthClient.getDeviceId();
      const headers: Record<string, string> = {};
      if (cookie) headers['Cookie'] = cookie;
      if (deviceId) headers['x-device-id'] = deviceId;

      const response = await fetch(`${apiBase}/uploads/avatar`, {
        method: 'POST',
        headers,
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`Upload failed (${response.status})`);
      }

      const data = (await response.json()) as { url?: string };
      const uploadedUrl = data.url ?? asset.uri;
      setDocuments((prev) => ({
        ...prev,
        [documentType]: { ...prev[documentType], url: uploadedUrl, previewUri: asset.uri, uploading: false },
      }));
      showToast({ title: 'Document uploaded', tone: 'success' });
    } catch (err) {
      setDocuments((prev) => ({
        ...prev,
        [documentType]: { ...prev[documentType], uploading: false },
      }));
      showToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload document',
        tone: 'danger',
      });
    }
  };

  const pickAndUploadPhoto = async (target: 'profile' | 'vehicle') => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showToast({
        title: 'Permission required',
        description: `Allow photo library access to upload your ${target} photo.`,
        tone: 'warning',
      });
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.85,
    });

    if (result.canceled || !result.assets?.[0]) {
      return;
    }

    const asset = result.assets[0];
    const setTarget = target === 'profile' ? setProfilePhoto : setVehiclePhoto;
    setTarget((prev) => ({ ...prev, previewUri: asset.uri, uploading: true }));

    try {
      const apiBase = process.env['EXPO_PUBLIC_API_URL'] || (__DEV__ ? 'http://localhost:3000' : '');
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: asset.fileName ?? `${target}-${Date.now()}.jpg`,
        type: asset.mimeType ?? 'image/jpeg',
      } as unknown as Blob);

      const cookie = await mobileDriverAuthClient.getCookie();
      const deviceId = await mobileDriverAuthClient.getDeviceId();
      const headers: Record<string, string> = {};
      if (cookie) headers['Cookie'] = cookie;
      if (deviceId) headers['x-device-id'] = deviceId;

      const response = await fetch(`${apiBase}/uploads/avatar`, {
        method: 'POST',
        headers,
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`Upload failed (${response.status})`);
      }

      const data = (await response.json()) as { url?: string };
      setTarget({ url: data.url ?? asset.uri, previewUri: asset.uri, uploading: false });
      showToast({ title: `${target === 'profile' ? 'Profile' : 'Vehicle'} photo uploaded`, tone: 'success' });
    } catch (err) {
      setTarget((prev) => ({ ...prev, uploading: false }));
      showToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload photo',
        tone: 'danger',
      });
    }
  };

  const handleSubmitAll = async () => {
    if (!fullName.trim() || !city.trim()) {
      showToast({ title: 'Missing profile details', description: 'Enter your full name and city.', tone: 'warning' });
      setCurrentStep(0);
      return;
    }
    if (!profilePhoto.url) {
      showToast({ title: 'Profile photo required', description: 'Upload your profile photo to continue.', tone: 'warning' });
      setCurrentStep(0);
      return;
    }
    if (!vehicle.make?.trim() || !vehicle.model?.trim() || !vehicle.registrationNumber?.trim()) {
      showToast({ title: 'Missing vehicle details', description: 'Complete your vehicle information.', tone: 'warning' });
      setCurrentStep(1);
      return;
    }
    if (!vehiclePhoto.url) {
      showToast({ title: 'Vehicle photo required', description: 'Upload a photo of your vehicle to continue.', tone: 'warning' });
      setCurrentStep(1);
      return;
    }
    if (!documents.driving_license.url || !documents.national_id.url || !documents.police_clearance.url) {
      showToast({
        title: 'Verification documents required',
        description: 'Upload your driving license, national ID, and police clearance to continue.',
        tone: 'warning',
      });
      setCurrentStep(2);
      return;
    }

    setIsSubmitting(true);
    try {
      let lat = Number(serviceLatitude);
      let lng = Number(serviceLongitude);
      if (!isValidGeoPoint(lat, lng)) {
        const resolved = await resolveCoordinatesFromAddress({ city });
        if (!resolved) {
          showToast({
            title: 'Service location required',
            description: 'Tap Use Current GPS or enter a recognizable city name.',
            tone: 'warning',
          });
          setCurrentStep(0);
          return;
        }
        lat = resolved.latitude;
        lng = resolved.longitude;
        setServiceLatitude(lat.toFixed(6));
        setServiceLongitude(lng.toFixed(6));
      }

      await mobileDriverApi.post('/partners/onboard', {
        fullName: fullName.trim(),
        email: email.trim() || undefined,
        emergencyContact: emergencyContact.trim() || undefined,
        city: city.trim(),
        serviceLatitude: lat,
        serviceLongitude: lng,
        capabilities,
        vehicle: {
          vehicleType: vehicle.vehicleType ?? 'motorcycle',
          make: vehicle.make.trim(),
          model: vehicle.model.trim(),
          registrationNumber: vehicle.registrationNumber.trim(),
        },
      });

      const docTypes: PartnerDocumentType[] = ['driving_license', 'national_id', 'police_clearance'];
      await Promise.all(
        docTypes
          .filter((documentType) => Boolean(documents[documentType].url))
          .map((documentType) => {
            const doc = documents[documentType];
            return mobileDriverApi.post('/partners/documents', {
              documentType,
              documentNumber: doc.number.trim() || undefined,
              documentUrl: doc.url,
            });
          }),
      );

      showToast({
        title: 'Application submitted',
        description: 'We will notify you once your documents are verified.',
        tone: 'success',
      });
      await refreshIdentity();
    } catch (err) {
      showToast({
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Unable to submit driver application',
        tone: 'danger',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (verificationStatus && verificationStatus !== 'approved') {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="flex-grow justify-center p-6 gap-4">
        <VerificationStatusBanner
          status={verificationStatus}
          actionLabel={verificationStatus === 'rejected' ? 'Re-upload Documents' : 'Refresh Status'}
          onAction={() => {
            if (verificationStatus === 'rejected') {
              setVerificationStatus(null);
              setCurrentStep(2);
              return;
            }
            void refreshIdentity();
          }}
        />
        <PressableFeedback
          onPress={() => router.push('/kyc' as never)}
          className="items-center rounded-full border border-accent bg-accent/10 px-4 py-3"
        >
          <Text className="text-sm font-semibold text-accent">
            Open KYC & Document Status
          </Text>
        </PressableFeedback>
        <SignOutButton
          onSignOut={async () => {
            await signOut();
            router.replace('/(auth)/login');
          }}
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="flex-grow p-6">
      <WizardShell
        title="Driver Onboarding"
        steps={ONBOARDING_STEPS}
        currentStep={currentStep}
        isSubmitting={isSubmitting}
        onBack={currentStep > 0 ? () => setCurrentStep((s) => Math.max(s - 1, 0)) : undefined}
        onNext={
          currentStep === 1
            ? undefined
            : () => {
                if (currentStep < ONBOARDING_STEPS.length - 1) {
                  setCurrentStep((s) => s + 1);
                  return;
                }
                void handleSubmitAll();
              }
        }
        nextLabel={currentStep === ONBOARDING_STEPS.length - 1 ? 'Submit Application' : 'Continue'}
      >
        {currentStep === 0 && (
          <View className="gap-4">
            <View className="gap-1">
              <Text className="text-sm font-medium text-foreground">Full Name</Text>
              <Input
                className="rounded-lg border border-border bg-surface px-3 py-2 text-foreground"
                placeholder="Enter your full name"
                value={fullName}
                onChangeText={setFullName}
              />
            </View>
            <View className="gap-1">
              <Text className="text-sm font-medium text-foreground">Email (Optional)</Text>
              <Input
                className="rounded-lg border border-border bg-surface px-3 py-2 text-foreground"
                placeholder="driver@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
            </View>
            <View className="gap-1">
              <Text className="text-sm font-medium text-foreground">Emergency Contact (Optional)</Text>
              <Input
                className="rounded-lg border border-border bg-surface px-3 py-2 text-foreground"
                placeholder="Phone number or contact name"
                value={emergencyContact}
                onChangeText={setEmergencyContact}
              />
            </View>
            <View className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-sm font-medium text-foreground">Service City & GPS</Text>
                <PressableFeedback
                  isDisabled={isLocating}
                  onPress={async () => {
                    setIsLocating(true);
                    try {
                      const detected = await detectCurrentLocation();
                      if (!detected) {
                        showToast({
                          title: 'GPS unavailable',
                          description: 'Enter your service city manually and we will locate it.',
                          tone: 'warning',
                        });
                        return;
                      }
                      if (detected.city) setCity(detected.city);
                      setServiceLatitude(detected.latitude.toFixed(6));
                      setServiceLongitude(detected.longitude.toFixed(6));
                      showToast({
                        title: 'Location detected',
                        description: detected.city || detected.displayName,
                        tone: 'success',
                      });
                    } finally {
                      setIsLocating(false);
                    }
                  }}
                  className="rounded-lg border border-accent bg-accent/10 px-3 py-1.5"
                >
                  <Text className="text-xs font-semibold text-accent">
                    {isLocating ? 'Locating...' : 'Use Current GPS'}
                  </Text>
                </PressableFeedback>
              </View>
              <Input
                className="rounded-lg border border-border bg-surface px-3 py-2 text-foreground"
                placeholder="Enter your city"
                value={city}
                onChangeText={setCity}
              />
            </View>
            <View className="flex-row gap-3">
              <View className="flex-1 gap-1">
                <Text className="text-sm font-medium text-foreground">Service Latitude</Text>
                <Input
                  className="rounded-lg border border-border bg-surface px-3 py-2 text-foreground"
                  placeholder="Auto-resolved"
                  keyboardType="numeric"
                  value={serviceLatitude}
                  onChangeText={setServiceLatitude}
                />
              </View>
              <View className="flex-1 gap-1">
                <Text className="text-sm font-medium text-foreground">Service Longitude</Text>
                <Input
                  className="rounded-lg border border-border bg-surface px-3 py-2 text-foreground"
                  placeholder="Auto-resolved"
                  keyboardType="numeric"
                  value={serviceLongitude}
                  onChangeText={setServiceLongitude}
                />
              </View>
            </View>
            {isValidGeoPoint(Number(serviceLatitude), Number(serviceLongitude)) ? (
              <MapPreview
                point={{ latitude: Number(serviceLatitude), longitude: Number(serviceLongitude) }}
                label={city.trim() || 'Service Area'}
                compact
              />
            ) : null}
            <View className="gap-2">
              <Text className="text-sm font-medium text-foreground">Capabilities</Text>
              <View className="flex-row gap-3">
                {([PARTNER_CAPABILITIES.DELIVERY, PARTNER_CAPABILITIES.RIDE] as PartnerCapability[]).map((cap) => {
                  const selected = capabilities.includes(cap);
                  return (
                    <PressableFeedback
                      key={cap}
                      onPress={() => toggleCapability(cap)}
                      className={`rounded-lg border px-4 py-2 ${selected ? 'border-accent bg-accent/10' : 'border-border bg-surface'}`}
                    >
                      <Text className="capitalize text-foreground">{cap}</Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            </View>
            <View className="gap-2 rounded-lg border border-border bg-surface p-3">
              <Text className="text-sm font-medium text-foreground">Profile Photo (Required)</Text>
              {profilePhoto.previewUri ? (
                <Image
                  source={{ uri: profilePhoto.previewUri }}
                  className="h-32 w-full rounded-lg bg-background"
                  resizeMode="cover"
                />
              ) : null}
              <PressableFeedback
                isDisabled={profilePhoto.uploading}
                onPress={() => void pickAndUploadPhoto('profile')}
                className="items-center rounded-lg border border-accent bg-accent/10 px-3 py-2"
              >
                <Text className="text-xs font-semibold text-accent">
                  {profilePhoto.uploading
                    ? 'Uploading...'
                    : profilePhoto.url
                      ? 'Profile Photo Uploaded (Tap to Replace)'
                      : 'Upload Profile Photo'}
                </Text>
              </PressableFeedback>
            </View>
          </View>
        )}

        {currentStep === 1 && (
          <View className="gap-4">
            <VehicleForm
              initialValues={vehicle}
              isSubmitting={isSubmitting}
              onSubmit={(values) => {
                setVehicle(values);
                setCurrentStep(2);
              }}
            />
            <View className="gap-2 rounded-lg border border-border bg-surface p-3">
              <Text className="text-sm font-medium text-foreground">Vehicle Photo (Required)</Text>
              {vehiclePhoto.previewUri ? (
                <Image
                  source={{ uri: vehiclePhoto.previewUri }}
                  className="h-32 w-full rounded-lg bg-background"
                  resizeMode="cover"
                />
              ) : null}
              <PressableFeedback
                isDisabled={vehiclePhoto.uploading}
                onPress={() => void pickAndUploadPhoto('vehicle')}
                className="items-center rounded-lg border border-accent bg-accent/10 px-3 py-2"
              >
                <Text className="text-xs font-semibold text-accent">
                  {vehiclePhoto.uploading
                    ? 'Uploading...'
                    : vehiclePhoto.url
                      ? 'Vehicle Photo Uploaded (Tap to Replace)'
                      : 'Upload Vehicle Photo'}
                </Text>
              </PressableFeedback>
            </View>
          </View>
        )}

        {currentStep === 2 && (
          <View className="gap-4">
            {(
              [
                { type: 'driving_license', label: 'Driver License (Required)' },
                { type: 'national_id', label: 'National ID (Required)' },
                { type: 'police_clearance', label: 'Police Clearance (Required)' },
              ] as const
            ).map(({ type, label }) => {
              const doc = documents[type];
              return (
                <View key={type} className="gap-2 rounded-xl border border-border bg-surface p-4">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm font-semibold text-foreground">{label}</Text>
                    <Text className="text-xs font-medium text-muted">
                      {doc.uploading ? 'Uploading...' : doc.url ? 'Uploaded' : 'Pending'}
                    </Text>
                  </View>
                  {doc.previewUri ? (
                    <Image
                      source={{ uri: doc.previewUri }}
                      className="h-36 w-full rounded-lg bg-background"
                      resizeMode="cover"
                    />
                  ) : null}
                  <PressableFeedback
                    isDisabled={Boolean(doc.uploading)}
                    onPress={() => void pickAndUploadDocument(type)}
                    className="items-center rounded-lg border border-accent bg-accent/10 px-4 py-2.5"
                  >
                    <Text className="text-sm font-semibold text-accent">
                      {doc.uploading ? 'Uploading...' : doc.url ? 'Replace Image' : 'Select & Upload Image'}
                    </Text>
                  </PressableFeedback>
                </View>
              );
            })}
          </View>
        )}
      </WizardShell>
    </ScrollView>
  );
}
