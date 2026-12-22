import { Button, Card, Input, Label, PressableFeedback, TextField, Typography } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import { PARTNER_CAPABILITIES, type PartnerCapability, type VerificationStatus } from '@org/constants';
import {
  AppLoader,
  FileUpload,
  MapPreview,
  SignOutButton,
  VerificationStatusBanner,
  WizardShell,
  detectCurrentLocation,
  isValidGeoPoint,
  resolveCoordinatesFromAddress,
  useToast,
  type MobileFileAsset,
  type VehicleFormValues,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../lib/auth';
import { useSession } from '../../store/session';

const ONBOARDING_STEPS = [
  { id: 'profile', label: 'Basic Info' },
  { id: 'service', label: 'Service Area' },
  { id: 'vehicle', label: 'Vehicle' },
  { id: 'documents', label: 'Documents' },
];

const VEHICLE_CHOICES = [
  { id: 'car', label: 'Car', vehicleType: 'car', icon: 'car-side' as const },
  { id: 'bike', label: 'Bike', vehicleType: 'motorcycle', icon: 'motorbike' as const },
  { id: 'auto', label: 'Auto', vehicleType: 'auto', icon: 'rickshaw' as const },
  { id: 'van', label: 'Van', vehicleType: 'van', icon: 'van-utility' as const },
  { id: 'cycle', label: 'Cycle', vehicleType: 'bicycle', icon: 'bicycle' as const },
  { id: 'walk', label: 'Walk', vehicleType: 'walk', icon: 'walk' as const },
] as const;

const VEHICLE_ROWS = [
  [VEHICLE_CHOICES[0], VEHICLE_CHOICES[1]],
  [VEHICLE_CHOICES[2], VEHICLE_CHOICES[3]],
  [VEHICLE_CHOICES[4], VEHICLE_CHOICES[5]],
] as const;

const CAPABILITY_ROWS: ReadonlyArray<
  ReadonlyArray<{ value: PartnerCapability; label: string; icon: keyof typeof MaterialCommunityIcons.glyphMap }>
> = [
  [
    { value: PARTNER_CAPABILITIES.DELIVERY, label: 'Delivery', icon: 'moped-outline' },
    { value: PARTNER_CAPABILITIES.RIDE, label: 'Ride', icon: 'car-outline' },
  ],
  [
    { value: PARTNER_CAPABILITIES.PARCEL, label: 'Parcel', icon: 'package-variant-closed' },
    { value: PARTNER_CAPABILITIES.LAUNDRY, label: 'Laundry', icon: 'washing-machine' },
  ],
];

type VehicleChoiceId = (typeof VEHICLE_CHOICES)[number]['id'];

type PartnerDocumentType = 'driving_license' | 'national_id';

export default function DriverRegisterScreen() {
  const { showToast } = useToast();
  const {
    identity: sessionIdentity,
    refreshIdentity: refreshSessionIdentity,
    signOut,
  } = useSession();
  const [accentColor, foregroundColor] = useThemeColor(['accent', 'foreground']);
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
  const [selectedVehicleChoice, setSelectedVehicleChoice] = useState<VehicleChoiceId>('bike');
  const [vehicle, setVehicle] = useState<Partial<VehicleFormValues>>({ vehicleType: 'motorcycle' });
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
  });

  const refreshIdentity = useCallback(async () => {
    setIsLoading(true);
    try {
      const identity = await refreshSessionIdentity();
      if (!identity) {
        return;
      }
      const route = resolveIdentityRoute(identity, 'driver');
      if (route === 'login') {
        await signOut();
        return;
      }
      if (route === 'home') {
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
  }, [refreshSessionIdentity, signOut]);

  useEffect(() => {
    if (resolveIdentityRoute(sessionIdentity, 'driver') === 'home') {
      router.replace('/(protected)/(tabs)' as never);
    }
  }, [sessionIdentity]);

  useEffect(() => {
    void refreshIdentity();
  }, [refreshIdentity]);

  const toggleCapability = (cap: PartnerCapability) => {
    setCapabilities((prev) =>
      prev.includes(cap) ? (prev.length > 1 ? prev.filter((c) => c !== cap) : prev) : [...prev, cap]
    );
  };

  const handleUploadDocument = async (
    documentType: PartnerDocumentType,
    asset: MobileFileAsset,
  ) => {
    setDocuments((prev) => ({
      ...prev,
      [documentType]: { ...prev[documentType], previewUri: asset.uri, uploading: true },
    }));

    try {
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: asset.name || `${documentType}-${Date.now()}.jpg`,
        type: asset.type || 'image/jpeg',
      } as unknown as Blob);

      const data = await mobileDriverApi.request<{ url?: string }>('/uploads/partner-document', {
        method: 'POST',
        body: formData,
      });
      if (!data?.url) {
        throw new Error('Upload response did not return a URL');
      }
      const uploadedUrl = data.url;
      setDocuments((prev) => ({
        ...prev,
        [documentType]: {
          ...prev[documentType],
          url: uploadedUrl,
          previewUri: asset.uri,
          uploading: false,
        },
      }));
      showToast({ title: 'Document uploaded', tone: 'success' });
    } catch (err) {
      console.error('[DriverRegisterUpload]', err);
      setDocuments((prev) => ({
        ...prev,
        [documentType]: { ...prev[documentType], uploading: false },
      }));
      showToast({
        title: 'Upload failed',
        description:
          err instanceof Error && err.message ? err.message : 'Unable to upload document',
        tone: 'danger',
      });
    }
  };

  const handleUploadPhoto = async (target: 'profile' | 'vehicle', asset: MobileFileAsset) => {
    const setTarget = target === 'profile' ? setProfilePhoto : setVehiclePhoto;
    setTarget((prev) => ({ ...prev, previewUri: asset.uri, uploading: true }));

    try {
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: asset.name || `${target}-${Date.now()}.jpg`,
        type: asset.type || 'image/jpeg',
      } as unknown as Blob);

      const data = await mobileDriverApi.request<{ url?: string }>('/uploads/avatar', {
        method: 'POST',
        body: formData,
      });
      if (!data?.url) {
        throw new Error('Upload response did not return a URL');
      }
      setTarget({ url: data.url, previewUri: asset.uri, uploading: false });
      showToast({
        title: `${target === 'profile' ? 'Profile' : 'Vehicle'} photo uploaded`,
        tone: 'success',
      });
    } catch (err) {
      console.error('[DriverRegisterUpload]', err);
      setTarget((prev) => ({ ...prev, uploading: false }));
      showToast({
        title: 'Upload failed',
        description:
          err instanceof Error && err.message ? err.message : 'Unable to upload photo',
        tone: 'danger',
      });
    }
  };

  const handleSubmitAll = async () => {
    if (!fullName.trim()) {
      showToast({ title: 'Missing profile details', description: 'Enter your full name.', tone: 'warning' });
      setCurrentStep(0);
      return;
    }
    if (!city.trim()) {
      showToast({ title: 'Service city required', description: 'Enter your service city.', tone: 'warning' });
      setCurrentStep(1);
      return;
    }
    if (!profilePhoto.url) {
      showToast({ title: 'Profile photo required', description: 'Upload your profile photo to continue.', tone: 'warning' });
      setCurrentStep(1);
      return;
    }
    if (!vehicle.make?.trim() || !vehicle.model?.trim() || !vehicle.registrationNumber?.trim()) {
      showToast({ title: 'Missing vehicle details', description: 'Complete your vehicle make, model, and registration number.', tone: 'warning' });
      setCurrentStep(2);
      return;
    }
    if (!vehiclePhoto.url) {
      showToast({ title: 'Vehicle photo required', description: 'Upload a photo of your vehicle to continue.', tone: 'warning' });
      setCurrentStep(2);
      return;
    }
    if (!documents.driving_license.url || !documents.national_id.url) {
      showToast({
        title: 'Verification documents required',
        description: 'Upload your driving license and Aadhaar Card or PAN Card to continue.',
        tone: 'warning',
      });
      setCurrentStep(3);
      return;
    }
    if (documents.driving_license.number.trim().length < 2) {
      showToast({
        title: 'Driver License number required',
        description: 'Enter your Driver License number to continue.',
        tone: 'warning',
      });
      setCurrentStep(3);
      return;
    }
    if (documents.national_id.number.trim().length < 2) {
      showToast({
        title: 'Aadhaar or PAN number required',
        description: 'Enter your Aadhaar or PAN Card number to continue.',
        tone: 'warning',
      });
      setCurrentStep(3);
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
          setCurrentStep(1);
          return;
        }
        lat = resolved.latitude;
        lng = resolved.longitude;
        setServiceLatitude(lat.toFixed(6));
        setServiceLongitude(lng.toFixed(6));
      }

      const docTypes: PartnerDocumentType[] = ['driving_license', 'national_id'];
      const submittedDocs = docTypes
        .filter((documentType) => Boolean(documents[documentType].url))
        .map((documentType) => ({
          documentType,
          documentNumber: documents[documentType].number.trim() || undefined,
          documentUrl: documents[documentType].url!,
        }));

      await mobileDriverApi.post('/partners/onboard', {
        fullName: fullName.trim(),
        avatarUrl: profilePhoto.url,
        vehicleImageUrl: vehiclePhoto.url,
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
        documents: submittedDocs,
      });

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
              setCurrentStep(3);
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
        onNext={() => {
          if (currentStep === 0) {
            if (!fullName.trim()) {
              showToast({
                title: 'Full name required',
                description: 'Enter your full name to continue.',
                tone: 'warning',
              });
              return;
            }
            setCurrentStep(1);
            return;
          }
          if (currentStep === 1) {
            if (!city.trim()) {
              showToast({
                title: 'Service city required',
                description: 'Enter your service city to continue.',
                tone: 'warning',
              });
              return;
            }
            if (!isValidGeoPoint(Number(serviceLatitude), Number(serviceLongitude))) {
              showToast({
                title: 'Service coordinates required',
                description: 'Tap Use Current GPS or enter valid latitude and longitude.',
                tone: 'warning',
              });
              return;
            }
            if (capabilities.length === 0) {
              showToast({
                title: 'Capabilities required',
                description: 'Select at least one capability.',
                tone: 'warning',
              });
              return;
            }
            if (!profilePhoto.url) {
              showToast({
                title: 'Profile photo required',
                description: 'Upload your profile photo to continue.',
                tone: 'warning',
              });
              return;
            }
            setCurrentStep(2);
            return;
          }
          if (currentStep === 2) {
            if (!vehicle.make?.trim() || !vehicle.model?.trim() || !vehicle.registrationNumber?.trim()) {
              showToast({
                title: 'Vehicle details required',
                description: 'Enter vehicle make, model, and registration number.',
                tone: 'warning',
              });
              return;
            }
            if (!vehiclePhoto.url) {
              showToast({
                title: 'Vehicle photo required',
                description: 'Upload a photo of your vehicle to continue.',
                tone: 'warning',
              });
              return;
            }
            setCurrentStep(3);
            return;
          }
          void handleSubmitAll();
        }}
        nextLabel={currentStep === ONBOARDING_STEPS.length - 1 ? 'Submit Application' : 'Continue'}
      >
        {currentStep === 0 && (
          <View className="gap-3">
            <TextField isRequired isDisabled={isSubmitting}>
              <Label>Full Name</Label>
              <Input
                placeholder="Enter your full name"
                value={fullName}
                onChangeText={setFullName}
              />
            </TextField>

            <TextField isDisabled={isSubmitting}>
              <Label>Email</Label>
              <Input
                placeholder="driver@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
            </TextField>

            <View className="gap-2">
              <Label>Vehicle</Label>
              <View className="gap-2.5">
                {VEHICLE_ROWS.map((row, rowIndex) => (
                  <View key={rowIndex} className="flex-row gap-2.5">
                    {row.map((choice) => {
                      const isSelected = selectedVehicleChoice === choice.id;
                      return (
                        <PressableFeedback
                          key={choice.id}
                          onPress={() => {
                            setSelectedVehicleChoice(choice.id);
                            setVehicle((prev) => ({
                              ...prev,
                              vehicleType: choice.vehicleType as VehicleFormValues['vehicleType'],
                            }));
                          }}
                          className="flex-1"
                        >
                          <Card
                            variant="secondary"
                            className={`items-center justify-center gap-1.5 rounded-2xl border px-3 py-2.5 ${
                              isSelected
                                ? 'border-accent bg-accent/10'
                                : 'border-border bg-surface'
                            }`}
                          >
                            <View
                              className={`h-10 w-10 items-center justify-center rounded-full ${
                                isSelected ? 'bg-accent/15' : 'bg-default/50'
                              }`}
                            >
                              <MaterialCommunityIcons
                                name={choice.icon}
                                size={22}
                                color={isSelected ? accentColor : foregroundColor}
                              />
                            </View>
                            <Typography
                              className={`text-xs font-bold ${
                                isSelected ? 'text-accent' : 'text-foreground'
                              }`}
                            >
                              {choice.label}
                            </Typography>
                          </Card>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>
          </View>
        )}

        {currentStep === 1 && (
          <View className="gap-4">
            <View className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Label>Service City & GPS</Label>
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={isLocating || isSubmitting}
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
                >
                  <Button.Label>{isLocating ? 'Locating...' : 'Use Current GPS'}</Button.Label>
                </Button>
              </View>
              <TextField isDisabled={isSubmitting}>
                <Input placeholder="Enter your service city" value={city} onChangeText={setCity} />
              </TextField>
            </View>

            <View className="flex-row gap-3">
              <TextField isDisabled={isSubmitting} className="flex-1">
                <Label>Latitude</Label>
                <Input
                  placeholder="Auto-resolved"
                  keyboardType="numeric"
                  value={serviceLatitude}
                  onChangeText={setServiceLatitude}
                />
              </TextField>
              <TextField isDisabled={isSubmitting} className="flex-1">
                <Label>Longitude</Label>
                <Input
                  placeholder="Auto-resolved"
                  keyboardType="numeric"
                  value={serviceLongitude}
                  onChangeText={setServiceLongitude}
                />
              </TextField>
            </View>

            {isValidGeoPoint(Number(serviceLatitude), Number(serviceLongitude)) ? (
              <MapPreview
                point={{ latitude: Number(serviceLatitude), longitude: Number(serviceLongitude) }}
                label={city.trim() || 'Service Area'}
                compact
              />
            ) : null}

            <View className="gap-2">
              <Label>Capabilities</Label>
              <View className="gap-2.5">
                {CAPABILITY_ROWS.map((row, rowIndex) => (
                  <View key={rowIndex} className="flex-row gap-2.5">
                    {row.map((cap) => {
                      const selected = capabilities.includes(cap.value);
                      return (
                        <PressableFeedback
                          key={cap.value}
                          onPress={() => toggleCapability(cap.value)}
                          className="flex-1"
                        >
                          <Card
                            variant="secondary"
                            className={`flex-row items-center justify-center gap-2 rounded-2xl border px-3 py-3 ${
                              selected
                                ? 'border-accent bg-accent/10'
                                : 'border-border bg-surface'
                            }`}
                          >
                            <MaterialCommunityIcons
                              name={cap.icon}
                              size={18}
                              color={selected ? accentColor : foregroundColor}
                            />
                            <Typography
                              className={`text-xs font-bold ${
                                selected ? 'text-accent' : 'text-foreground'
                              }`}
                            >
                              {cap.label}
                            </Typography>
                          </Card>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>

            <FileUpload
              label="Profile Photo"
              maxSizeMb={10}
              value={profilePhoto.url ?? undefined}
              isUploading={Boolean(profilePhoto.uploading)}
              onUpload={(asset) => handleUploadPhoto('profile', asset as MobileFileAsset)}
            />
          </View>
        )}

        {currentStep === 2 && (
          <View className="gap-4">
            <TextField isDisabled={isSubmitting}>
              <Label>Vehicle Make</Label>
              <Input
                placeholder="e.g. Honda, Bajaj, Maruti"
                value={vehicle.make ?? ''}
                onChangeText={(value) => setVehicle((prev) => ({ ...prev, make: value }))}
              />
            </TextField>

            <TextField isDisabled={isSubmitting}>
              <Label>Vehicle Model</Label>
              <Input
                placeholder="e.g. Activa 6G, Swift"
                value={vehicle.model ?? ''}
                onChangeText={(value) => setVehicle((prev) => ({ ...prev, model: value }))}
              />
            </TextField>

            <TextField isDisabled={isSubmitting}>
              <Label>Registration Number</Label>
              <Input
                placeholder="e.g. TN 01 AB 1234"
                autoCapitalize="characters"
                value={vehicle.registrationNumber ?? ''}
                onChangeText={(value) =>
                  setVehicle((prev) => ({ ...prev, registrationNumber: value }))
                }
              />
            </TextField>

            <TextField isDisabled={isSubmitting}>
              <Label>Emergency Contact (Optional)</Label>
              <Input
                placeholder="Phone number or contact name"
                value={emergencyContact}
                onChangeText={setEmergencyContact}
              />
            </TextField>

            <FileUpload
              label="Vehicle Photo"
              maxSizeMb={10}
              value={vehiclePhoto.url ?? undefined}
              isUploading={Boolean(vehiclePhoto.uploading)}
              onUpload={(asset) => handleUploadPhoto('vehicle', asset as MobileFileAsset)}
            />
          </View>
        )}

        {currentStep === 3 && (
          <View className="gap-4">
            {(
              [
                {
                  type: 'driving_license',
                  label: 'Driver License Photo',
                  numberLabel: 'Driver License Number',
                  numberPlaceholder: 'e.g. TN0120230012345',
                },
                {
                  type: 'national_id',
                  label: 'Aadhaar Card or PAN Card Photo',
                  numberLabel: 'Aadhaar or PAN Number',
                  numberPlaceholder: 'e.g. 1234 5678 9012 or ABCDE1234F',
                },
              ] as const
            ).map(({ type, label, numberLabel, numberPlaceholder }) => {
              const doc = documents[type];
              return (
                <View key={type} className="gap-2.5">
                  <TextField isDisabled={isSubmitting || Boolean(doc.uploading)}>
                    <Label>{numberLabel}</Label>
                    <Input
                      placeholder={numberPlaceholder}
                      autoCapitalize="characters"
                      value={doc.number}
                      onChangeText={(value) =>
                        setDocuments((prev) => ({
                          ...prev,
                          [type]: { ...prev[type], number: value },
                        }))
                      }
                    />
                  </TextField>
                  <FileUpload
                    label={label}
                    maxSizeMb={10}
                    value={doc.url ?? undefined}
                    isUploading={Boolean(doc.uploading)}
                    onUpload={(asset) => handleUploadDocument(type, asset as MobileFileAsset)}
                  />
                </View>
              );
            })}
          </View>
        )}
      </WizardShell>
    </ScrollView>
  );
}
