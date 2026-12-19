import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  Image,
  Platform,
  Text,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { Button, Card, Input, PressableFeedback } from 'heroui-native';
import { Ionicons } from '@expo/vector-icons';
import {
  PARTNER_CAPABILITIES,
  type PartnerCapability,
  type VerificationStatus,
} from '@org/constants';
import type { PartnerDocumentSummary } from '@org/types';
import {
  AppKeyboardScrollView,
  BrandHeader,
  StatusBadge,
  VehicleForm,
  VerificationStatusBanner,
  detectCurrentLocation,
  isValidGeoPoint,
  resolveCoordinatesFromAddress,
  useToast,
  type VehicleFormValues,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi, mobileDriverAuthClient } from '../../../lib/auth';
import { useSession } from '../../../store/session';

type KycDocumentType = 'driving_license' | 'national_id' | 'police_clearance';

interface StoredKycState {
  documents: Partial<Record<KycDocumentType, PartnerDocumentSummary>>;
  vehicle?: Partial<VehicleFormValues> & { vehicleImageUrl?: string | null };
  avatarUrl?: string | null;
  city?: string;
}

interface PartnerMeResponse {
  id: string;
  fullName: string;
  verificationStatus: VerificationStatus;
  capabilities: PartnerCapability[];
  isOnline: boolean;
  activeCapability: PartnerCapability | null;
}

const DOC_TYPES: Array<{
  type: KycDocumentType;
  label: string;
  placeholder: string;
}> = [
  {
    type: 'driving_license',
    label: 'Driving License',
    placeholder: 'License number (e.g. DL-0420190012345)',
  },
  {
    type: 'national_id',
    label: 'National ID / Aadhaar / PAN',
    placeholder: 'Government ID number',
  },
  {
    type: 'police_clearance',
    label: 'Police Clearance Certificate',
    placeholder: 'Clearance certificate number',
  },
];

function getStorageKey(userId?: string | null): string {
  return `allgo_driver_kyc_cache_${userId ?? 'default'}`;
}

async function readKycCache(userId?: string | null): Promise<StoredKycState> {
  const key = getStorageKey(userId);
  try {
    const raw =
      Platform.OS === 'web'
        ? typeof globalThis.localStorage !== 'undefined'
          ? globalThis.localStorage.getItem(key)
          : null
        : await SecureStore.getItemAsync(key);
    if (!raw) return { documents: {} };
    const parsed = JSON.parse(raw) as StoredKycState;
    return parsed && typeof parsed === 'object' ? parsed : { documents: {} };
  } catch {
    return { documents: {} };
  }
}

async function writeKycCache(userId: string | null | undefined, state: StoredKycState): Promise<void> {
  const key = getStorageKey(userId);
  const serialized = JSON.stringify(state);
  try {
    if (Platform.OS === 'web') {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(key, serialized);
      }
      return;
    }
    await SecureStore.setItemAsync(key, serialized);
  } catch {
    // Ignore storage errors
  }
}

export default function DriverKycVerificationScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [partner, setPartner] = useState<PartnerMeResponse | null>(null);

  const [docNumbers, setDocNumbers] = useState<Record<KycDocumentType, string>>({
    driving_license: '',
    national_id: '',
    police_clearance: '',
  });
  const [submittedDocs, setSubmittedDocs] = useState<
    Partial<Record<KycDocumentType, PartnerDocumentSummary>>
  >({});
  const [uploadingDoc, setUploadingDoc] = useState<KycDocumentType | null>(null);
  const [submittingDoc, setSubmittingDoc] = useState<KycDocumentType | null>(null);

  const [showVehicleResubmit, setShowVehicleResubmit] = useState(false);
  const [fullName, setFullName] = useState('');
  const [city, setCity] = useState('');
  const [serviceLatitude, setServiceLatitude] = useState('');
  const [serviceLongitude, setServiceLongitude] = useState('');
  const [isLocating, setIsLocating] = useState(false);
  const [capabilities, setCapabilities] = useState<PartnerCapability[]>([
    PARTNER_CAPABILITIES.DELIVERY,
  ]);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [vehicleImageUrl, setVehicleImageUrl] = useState<string | null>(null);
  const [uploadingPhotoTarget, setUploadingPhotoTarget] = useState<'avatar' | 'vehicle' | null>(
    null,
  );
  const [vehicleValues, setVehicleValues] = useState<Partial<VehicleFormValues>>({});
  const [submittingVehicle, setSubmittingVehicle] = useState(false);

  const loadKycStatus = useCallback(async () => {
    try {
      const [me, partnerProfile] = await Promise.all([
        refreshIdentity(),
        mobileDriverApi.request<PartnerMeResponse | null>('/partners/me').catch(() => null),
      ]);
      const resolvedPartner =
        partnerProfile ?? (me?.mobilityPartner as PartnerMeResponse | null) ?? null;
      setPartner(resolvedPartner);

      if (resolvedPartner?.fullName) {
        setFullName((prev) => prev || resolvedPartner.fullName);
      }
      if (resolvedPartner?.capabilities?.length) {
        setCapabilities(resolvedPartner.capabilities);
      }

      const cached = await readKycCache(me?.userId ?? identity?.userId);
      setSubmittedDocs(cached.documents ?? {});
      setDocNumbers((prev) => ({
        driving_license:
          prev.driving_license || cached.documents?.driving_license?.documentNumber || '',
        national_id: prev.national_id || cached.documents?.national_id?.documentNumber || '',
        police_clearance:
          prev.police_clearance || cached.documents?.police_clearance?.documentNumber || '',
      }));
      if (cached.vehicle) {
        setVehicleValues((prev) => (prev.make ? prev : cached.vehicle!));
        if (cached.vehicle.vehicleImageUrl) {
          setVehicleImageUrl((prev) => prev || cached.vehicle!.vehicleImageUrl || null);
        }
      }
      if (cached.avatarUrl) {
        setAvatarUrl((prev) => prev || cached.avatarUrl || null);
      }
      if (cached.city) {
        setCity((prev) => prev || cached.city || '');
      }
    } catch (err) {
      showToast({
        title: 'Status refresh failed',
        description: err instanceof Error ? err.message : 'Unable to load verification status',
        tone: 'danger',
      });
    }
  }, [identity?.userId, refreshIdentity, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadKycStatus().finally(() => setLoading(false));
  }, [loadKycStatus]);

  const uploadImageFile = async (
    endpoint: '/uploads/partner-document' | '/uploads/avatar',
    prefix: string,
    useCamera = false,
  ): Promise<string | null> => {
    const permission = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      showToast({
        title: 'Permission required',
        description: useCamera
          ? 'Allow camera access to capture your document.'
          : 'Allow photo library access to upload your document.',
        tone: 'warning',
      });
      return null;
    }

    const result = useCamera
      ? await ImagePicker.launchCameraAsync({ allowsEditing: true, quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          quality: 0.85,
        });

    if (result.canceled || !result.assets?.[0]) return null;
    const asset = result.assets[0];

    if (asset.fileSize && asset.fileSize > 5 * 1024 * 1024) {
      showToast({
        title: 'File too large',
        description: 'Select an image smaller than 5 MB.',
        tone: 'warning',
      });
      return null;
    }

    const apiBase =
      process.env['EXPO_PUBLIC_API_URL'] || (__DEV__ ? 'http://localhost:3000' : '');
    const formData = new FormData();
    formData.append('file', {
      uri: asset.uri,
      name: asset.fileName ?? `${prefix}-${Date.now()}.jpg`,
      type: asset.mimeType ?? 'image/jpeg',
    } as unknown as Blob);

    const cookie = await mobileDriverAuthClient.getCookie();
    const deviceId = await mobileDriverAuthClient.getDeviceId();
    const headers: Record<string, string> = {};
    if (cookie) headers['Cookie'] = cookie;
    if (deviceId) headers['x-device-id'] = deviceId;

    const response = await fetch(`${apiBase}${endpoint}`, {
      method: 'POST',
      headers,
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`Upload failed (${response.status})`);
    }
    const data = (await response.json()) as { url?: string };
    if (!data.url) {
      throw new Error('Upload response did not return a URL');
    }
    return data.url;
  };

  const handleUploadAndSubmitDocument = async (
    documentType: KycDocumentType,
    useCamera: boolean,
  ) => {
    const trimmedNumber = docNumbers[documentType].trim();
    if (trimmedNumber.length > 0 && trimmedNumber.length < 2) {
      showToast({
        title: 'Invalid document number',
        description: 'Enter at least 2 characters or leave the number blank.',
        tone: 'warning',
      });
      return;
    }

    setUploadingDoc(documentType);
    try {
      const uploadedUrl = await uploadImageFile(
        '/uploads/partner-document',
        documentType,
        useCamera,
      );
      if (!uploadedUrl) return;

      setUploadingDoc(null);
      setSubmittingDoc(documentType);

      const saved = await mobileDriverApi.post<PartnerDocumentSummary>('/partners/documents', {
        documentType,
        documentNumber: trimmedNumber || undefined,
        documentUrl: uploadedUrl,
      });

      const nextDocs = { ...submittedDocs, [documentType]: saved };
      setSubmittedDocs(nextDocs);
      await writeKycCache(identity?.userId, {
        documents: nextDocs,
        vehicle: { ...vehicleValues, vehicleImageUrl },
        avatarUrl,
        city,
      });

      showToast({
        title: 'KYC document submitted',
        description: 'Your document has been queued for admin verification.',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Document submission failed',
        description: err instanceof Error ? err.message : 'Unable to upload KYC document',
        tone: 'danger',
      });
    } finally {
      setUploadingDoc(null);
      setSubmittingDoc(null);
    }
  };

  const handleSubmitVehicleAndProfile = async (values: VehicleFormValues) => {
    if (!fullName.trim() || !city.trim()) {
      showToast({
        title: 'Missing details',
        description: 'Enter your full name and service city.',
        tone: 'warning',
      });
      return;
    }
    if (!avatarUrl || !vehicleImageUrl) {
      showToast({
        title: 'Photos required',
        description: 'Upload both your profile photo and vehicle photo.',
        tone: 'warning',
      });
      return;
    }

    const docEntries = Object.values(submittedDocs).filter(
      (doc): doc is PartnerDocumentSummary => Boolean(doc?.documentUrl),
    );
    if (docEntries.length === 0) {
      showToast({
        title: 'KYC document required',
        description: 'Upload at least one verification document above before submitting.',
        tone: 'warning',
      });
      return;
    }

    setSubmittingVehicle(true);
    try {
      let lat = Number(serviceLatitude);
      let lng = Number(serviceLongitude);
      if (!isValidGeoPoint(lat, lng)) {
        const resolved = await resolveCoordinatesFromAddress({ city });
        if (!resolved) {
          showToast({
            title: 'Location required',
            description: 'Tap Use Current GPS or enter a valid city.',
            tone: 'warning',
          });
          return;
        }
        lat = resolved.latitude;
        lng = resolved.longitude;
        setServiceLatitude(lat.toFixed(6));
        setServiceLongitude(lng.toFixed(6));
      }

      await mobileDriverApi.post('/partners/onboard', {
        fullName: fullName.trim(),
        avatarUrl,
        vehicleImageUrl,
        city: city.trim(),
        serviceLatitude: lat,
        serviceLongitude: lng,
        capabilities,
        vehicle: {
          vehicleType: values.vehicleType,
          make: values.make.trim(),
          model: values.model.trim(),
          registrationNumber: values.registrationNumber.trim().toUpperCase(),
        },
        documents: docEntries.map((doc) => ({
          documentType: doc.documentType as KycDocumentType,
          documentNumber: doc.documentNumber ?? undefined,
          documentUrl: doc.documentUrl,
        })),
      });

      setVehicleValues(values);
      await writeKycCache(identity?.userId, {
        documents: submittedDocs,
        vehicle: { ...values, vehicleImageUrl },
        avatarUrl,
        city: city.trim(),
      });

      showToast({
        title: 'Verification package submitted',
        description: 'Your vehicle and KYC documents are pending review.',
        tone: 'success',
      });
      setShowVehicleResubmit(false);
      await loadKycStatus();
    } catch (err) {
      showToast({
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Unable to save vehicle & profile',
        tone: 'danger',
      });
    } finally {
      setSubmittingVehicle(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  const verificationStatus = (partner?.verificationStatus ?? 'pending') as VerificationStatus;

  return (
    <AppKeyboardScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadKycStatus();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader roleLabel="PARTNER" subtitle="KYC & VEHICLE VERIFICATION" />

      {partner ? (
        <VerificationStatusBanner
          status={verificationStatus}
          reason={
            verificationStatus === 'approved'
              ? 'Your partner profile is verified. You can still upload updated KYC documents anytime.'
              : verificationStatus === 'rejected'
                ? 'Please re-upload clear document photos or update your vehicle details for review.'
                : 'Your documents are under compliance review. Pull down to refresh verification status.'
          }
          actionLabel="Refresh Status"
          onAction={() => void loadKycStatus()}
        />
      ) : (
        <Card className="gap-3 rounded-3xl border border-warning/40 bg-warning/10 p-4">
          <Text className="text-sm font-bold text-foreground">Onboarding Incomplete</Text>
          <Text className="text-xs text-muted">
            Complete driver onboarding to create your partner profile and submit KYC documents.
          </Text>
          <Button size="sm" onPress={() => router.push('/register' as never)}>
            <Button.Label>Open Onboarding Wizard</Button.Label>
          </Button>
        </Card>
      )}

      {partner ? (
        <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm font-bold text-foreground">{partner.fullName}</Text>
            <StatusBadge kind="verification" status={verificationStatus} />
          </View>
          <Text className="text-xs text-muted">
            Capabilities:{' '}
            {partner.capabilities?.length
              ? partner.capabilities.map((c) => c.toUpperCase()).join(' · ')
              : 'DELIVERY'}
          </Text>
          {vehicleValues.registrationNumber ? (
            <Text className="text-xs text-foreground">
              Vehicle: {vehicleValues.make} {vehicleValues.model} ({vehicleValues.registrationNumber})
            </Text>
          ) : null}
        </Card>
      ) : null}

      <View className="gap-3">
        <Text className="text-base font-bold text-foreground">KYC Documents</Text>
        {DOC_TYPES.map((docDef) => {
          const submitted = submittedDocs[docDef.type];
          const isBusy = uploadingDoc === docDef.type || submittingDoc === docDef.type;
          return (
            <Card
              key={docDef.type}
              className="gap-3 rounded-3xl border border-border bg-surface p-4"
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-row items-center gap-2">
                  <Ionicons name="document-text-outline" size={18} color="#2563EB" />
                  <Text className="text-sm font-bold text-foreground">{docDef.label}</Text>
                </View>
                {submitted ? (
                  <StatusBadge
                    kind="verification"
                    status={(submitted.status as VerificationStatus) || 'pending'}
                  />
                ) : (
                  <Text className="text-xs font-medium text-muted">Not uploaded</Text>
                )}
              </View>

              {submitted?.documentUrl ? (
                <Image
                  source={{ uri: submitted.documentUrl }}
                  className="h-32 w-full rounded-2xl bg-background"
                  resizeMode="cover"
                />
              ) : null}

              <Input
                value={docNumbers[docDef.type]}
                onChangeText={(text) =>
                  setDocNumbers((prev) => ({ ...prev, [docDef.type]: text }))
                }
                placeholder={docDef.placeholder}
                className="min-h-10 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
              />

              <View className="flex-row gap-2">
                <PressableFeedback
                  isDisabled={isBusy || !partner}
                  onPress={() => void handleUploadAndSubmitDocument(docDef.type, true)}
                  className="flex-1 items-center rounded-xl border border-accent bg-accent/10 px-3 py-2.5"
                >
                  <Text className="text-xs font-semibold text-accent">
                    {isBusy ? 'Submitting...' : 'Camera'}
                  </Text>
                </PressableFeedback>
                <PressableFeedback
                  isDisabled={isBusy || !partner}
                  onPress={() => void handleUploadAndSubmitDocument(docDef.type, false)}
                  className="flex-1 items-center rounded-xl border border-border bg-background px-3 py-2.5"
                >
                  <Text className="text-xs font-semibold text-foreground">
                    {isBusy ? 'Submitting...' : submitted ? 'Replace File' : 'Choose File'}
                  </Text>
                </PressableFeedback>
              </View>
            </Card>
          );
        })}
      </View>

      <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
        <View className="flex-row items-center justify-between">
          <Text className="text-sm font-bold text-foreground">Vehicle & Profile Details</Text>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => setShowVehicleResubmit((prev) => !prev)}
          >
            <Button.Label>{showVehicleResubmit ? 'Hide Form' : 'Update / Resubmit'}</Button.Label>
          </Button>
        </View>

        {showVehicleResubmit ? (
          <View className="gap-3 pt-1">
            <View className="gap-1">
              <Text className="text-xs font-medium text-muted">Full Name</Text>
              <Input
                value={fullName}
                onChangeText={setFullName}
                placeholder="Enter your full name"
                className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
              />
            </View>

            <View className="gap-1">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs font-medium text-muted">Service City</Text>
                <PressableFeedback
                  isDisabled={isLocating}
                  onPress={async () => {
                    setIsLocating(true);
                    try {
                      const detected = await detectCurrentLocation();
                      if (!detected) {
                        showToast({ title: 'GPS unavailable', tone: 'warning' });
                        return;
                      }
                      if (detected.city) setCity(detected.city);
                      setServiceLatitude(detected.latitude.toFixed(6));
                      setServiceLongitude(detected.longitude.toFixed(6));
                    } finally {
                      setIsLocating(false);
                    }
                  }}
                >
                  <Text className="text-xs font-semibold text-accent">
                    {isLocating ? 'Locating...' : 'Use Current GPS'}
                  </Text>
                </PressableFeedback>
              </View>
              <Input
                value={city}
                onChangeText={setCity}
                placeholder="City"
                className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
              />
            </View>

            <View className="flex-row gap-2">
              <PressableFeedback
                isDisabled={uploadingPhotoTarget !== null}
                onPress={async () => {
                  setUploadingPhotoTarget('avatar');
                  try {
                    const url = await uploadImageFile('/uploads/avatar', 'avatar', false);
                    if (url) setAvatarUrl(url);
                  } catch (err) {
                    showToast({
                      title: 'Avatar upload failed',
                      description: err instanceof Error ? err.message : 'Unable to upload',
                      tone: 'danger',
                    });
                  } finally {
                    setUploadingPhotoTarget(null);
                  }
                }}
                className="flex-1 items-center rounded-xl border border-border bg-background px-3 py-2.5"
              >
                <Text className="text-xs font-semibold text-foreground">
                  {uploadingPhotoTarget === 'avatar'
                    ? 'Uploading...'
                    : avatarUrl
                      ? 'Profile Photo Ready'
                      : 'Upload Profile Photo'}
                </Text>
              </PressableFeedback>

              <PressableFeedback
                isDisabled={uploadingPhotoTarget !== null}
                onPress={async () => {
                  setUploadingPhotoTarget('vehicle');
                  try {
                    const url = await uploadImageFile('/uploads/avatar', 'vehicle', false);
                    if (url) setVehicleImageUrl(url);
                  } catch (err) {
                    showToast({
                      title: 'Vehicle photo failed',
                      description: err instanceof Error ? err.message : 'Unable to upload',
                      tone: 'danger',
                    });
                  } finally {
                    setUploadingPhotoTarget(null);
                  }
                }}
                className="flex-1 items-center rounded-xl border border-border bg-background px-3 py-2.5"
              >
                <Text className="text-xs font-semibold text-foreground">
                  {uploadingPhotoTarget === 'vehicle'
                    ? 'Uploading...'
                    : vehicleImageUrl
                      ? 'Vehicle Photo Ready'
                      : 'Upload Vehicle Photo'}
                </Text>
              </PressableFeedback>
            </View>

            <VehicleForm
              initialValues={vehicleValues}
              isSubmitting={submittingVehicle}
              onSubmit={(values) => void handleSubmitVehicleAndProfile(values)}
            />
          </View>
        ) : (
          <Text className="text-xs text-muted">
            Use Update / Resubmit to update your vehicle registration, profile photo, or service city for review.
          </Text>
        )}
      </Card>
    </AppKeyboardScrollView>
  );
}
