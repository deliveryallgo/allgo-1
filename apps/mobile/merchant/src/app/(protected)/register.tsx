import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Alert, Button, Card, Chip } from 'heroui-native';
import { useRouter } from 'expo-router';
import { resolveIdentityRoute } from '@org/auth/client';
import {
  MERCHANT_BUSINESS_TYPES,
  MERCHANT_DOCUMENT_TYPES,
  MERCHANT_VERTICALS,
  VERTICAL_REGISTRY,
  inferDefaultVerticalsForBusinessType,
  resolveRequiredKycDocuments,
  type MerchantBusinessType,
  type MerchantDocumentType,
  type MerchantVertical,
  type MerchantVerticalSelection,
  type MerchantVerticalSubType,
} from '@org/constants';
import type { StudioBootstrapResponse } from '@org/types';
import {
  AppLoader,
  FileUpload,
  ItemForm,
  KycChecklistCard,
  StoreForm,
  VerificationStatusBanner,
  VerticalDetailStep,
  VerticalSelectionStep,
  WizardShell,
  isValidGeoPoint,
  resolveCoordinatesFromAddress,
  useToast,
  type BusinessFormValues,
  type ItemFormValues,
  type MobileFileAsset,
  type StoreFormValues,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../lib/auth';
import { useSession } from '../../store/session';

type OnboardResponse = {
  merchantId?: string;
  id?: string;
  merchant?: { id?: string };
  store?: { id?: string };
};

export default function MerchantRegisterScreen() {
  const router = useRouter();
  const { signOut, refreshIdentity, refreshStudioBootstrap } = useSession();
  const { showToast } = useToast();
  const [step, setStep] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedVerticals, setSelectedVerticals] = useState<MerchantVerticalSelection[]>([
    {
      verticalType: MERCHANT_VERTICALS.FOOD,
      verticalSubType: VERTICAL_REGISTRY[MERCHANT_VERTICALS.FOOD].subTypes[0]?.code,
    },
  ]);
  const [verticalBusinessTypes, setVerticalBusinessTypes] = useState<
    Partial<Record<MerchantVerticalSelection['verticalType'], MerchantBusinessType>>
  >({});
  const [business, setBusiness] = useState<Partial<BusinessFormValues>>({});

  const wizardSteps = useMemo(
    () => [
      { id: 'services', label: 'Services' },
      ...selectedVerticals.map((entry) => ({
        id: `service-${entry.verticalType}`,
        label: VERTICAL_REGISTRY[entry.verticalType].shortLabel,
      })),
      { id: 'store', label: 'Store' },
      { id: 'documents', label: 'Documents' },
      { id: 'menu', label: 'Menu' },
    ],
    [selectedVerticals],
  );
  const storeStepIndex = 1 + selectedVerticals.length;
  const documentsStepIndex = 2 + selectedVerticals.length;
  const menuStepIndex = 3 + selectedVerticals.length;

  const [store, setStore] = useState<Partial<StoreFormValues>>({});
  const [merchantId, setMerchantId] = useState<string | null>(null);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [bootstrapVerticals, setBootstrapVerticals] = useState<MerchantVerticalSelection[]>([]);
  const [menuItems, setMenuItems] = useState<Array<{ id: string; name: string; price: string }>>(
    [],
  );
  const [menuItemImageUrl, setMenuItemImageUrl] = useState<string | undefined>(undefined);
  const [uploadingMenuImage, setUploadingMenuImage] = useState(false);
  const [creatingMenuItem, setCreatingMenuItem] = useState(false);
  const [menuItemError, setMenuItemError] = useState<string | null>(null);
  const [menuFormKey, setMenuFormKey] = useState(0);
  const [menuVertical, setMenuVertical] = useState<MerchantVertical>(MERCHANT_VERTICALS.FOOD);
  const [submittedForVerification, setSubmittedForVerification] = useState(false);

  const [documentNumbers, setDocumentNumbers] = useState<
    Partial<Record<MerchantDocumentType, string>>
  >({});
  const [uploadedDocUrls, setUploadedDocUrls] = useState<
    Partial<Record<MerchantDocumentType, string>>
  >({});
  const [uploadingDocTypes, setUploadingDocTypes] = useState<
    Partial<Record<MerchantDocumentType, boolean>>
  >({});

  const [ownerPhotoUrl, setOwnerPhotoUrl] = useState<string | undefined>(undefined);
  const [uploadingOwnerPhoto, setUploadingOwnerPhoto] = useState(false);
  const [shopExteriorUrl, setShopExteriorUrl] = useState<string | undefined>(undefined);
  const [uploadingShopExterior, setUploadingShopExterior] = useState(false);
  const [shopWithOwnerUrl, setShopWithOwnerUrl] = useState<string | undefined>(undefined);
  const [uploadingShopWithOwner, setUploadingShopWithOwner] = useState(false);
  const [imageValidationError, setImageValidationError] = useState<string | null>(null);

  const handleUploadPhoto = useCallback(
    async (asset: MobileFileAsset, target: 'owner' | 'shopExterior' | 'shopWithOwner') => {
      const setUploading =
        target === 'owner'
          ? setUploadingOwnerPhoto
          : target === 'shopExterior'
            ? setUploadingShopExterior
            : setUploadingShopWithOwner;
      const setUrl =
        target === 'owner'
          ? setOwnerPhotoUrl
          : target === 'shopExterior'
            ? setShopExteriorUrl
            : setShopWithOwnerUrl;
      const endpoint = target === 'owner' ? '/uploads/avatar' : '/uploads/catalog-image';
      const label =
        target === 'owner'
          ? 'Owner photo'
          : target === 'shopExterior'
            ? 'Shop front photo'
            : 'Shop + owner photo';

      setUploading(true);
      if (imageValidationError) {
        setImageValidationError(null);
      }
      try {
        const formData = new FormData();
        formData.append('file', {
          uri: asset.uri,
          name: asset.name,
          type: asset.type,
        } as unknown as Blob);
        const uploaded = await mobileMerchantApi.request<{ url: string }>(endpoint, {
          method: 'POST',
          body: formData,
        });
        setUrl(uploaded.url);
        showToast({ title: `${label} uploaded`, tone: 'success' });
      } catch (err) {
        showToast({
          title: 'Upload failed',
          description:
            err instanceof Error ? err.message : `Unable to upload ${label.toLowerCase()}`,
          tone: 'danger',
        });
      } finally {
        setUploading(false);
      }
    },
    [imageValidationError, showToast],
  );

  const activeVerticals = useMemo<MerchantVerticalSelection[]>(() => {
    if (business.verticals && business.verticals.length > 0) {
      return business.verticals;
    }
    if (selectedVerticals.length > 0) {
      return selectedVerticals;
    }
    if (bootstrapVerticals.length > 0) {
      return bootstrapVerticals;
    }
    return inferDefaultVerticalsForBusinessType(
      business.businessType ?? MERCHANT_BUSINESS_TYPES.RESTAURANT,
    ).map((entry) =>
      entry.verticalSubType
        ? { verticalType: entry.verticalType, verticalSubType: entry.verticalSubType }
        : { verticalType: entry.verticalType },
    );
  }, [bootstrapVerticals, business.businessType, business.verticals, selectedVerticals]);

  const step4Docs = useMemo(
    () =>
      resolveRequiredKycDocuments(activeVerticals).filter(
        (doc) => doc.documentType !== MERCHANT_DOCUMENT_TYPES.HYGIENE_CERT,
      ),
    [activeVerticals],
  );

  const mandatoryDocs = useMemo(
    () => step4Docs.filter((doc) => doc.required),
    [step4Docs],
  );

  const didInitRef = useRef(false);
  const documentsStepIndexRef = useRef(documentsStepIndex);
  documentsStepIndexRef.current = documentsStepIndex;

  const refreshStatus = useCallback(
    async (applyInitialStep = false) => {
      try {
        const identity = await mobileMerchantApi.getMe();
        const route = resolveIdentityRoute(identity, 'merchant');
        if (route === 'home') {
          router.replace('/');
          return;
        }
        if (route === 'login') {
          await signOut();
          return;
        }

        const membership = identity.merchantMemberships?.[0];
        if (membership) {
          const accountId =
            (membership as { merchantAccountId?: string; merchantId?: string })
              .merchantAccountId ??
            (membership as { merchantAccountId?: string; merchantId?: string }).merchantId;
          if (accountId) setMerchantId(accountId);
          if (applyInitialStep) {
            setStep(documentsStepIndexRef.current);
          }

        try {
          const studio = await mobileMerchantApi.request<StudioBootstrapResponse>(
            '/merchants/studio/bootstrap',
          );
          const primaryStore = studio.stores[0];
          if (primaryStore) {
            setStoreId(primaryStore.id);
            const primaryVerticals = primaryStore.verticals.map((v) =>
              v.verticalSubType
                ? { verticalType: v.verticalType, verticalSubType: v.verticalSubType }
                : { verticalType: v.verticalType },
            );
            setBootstrapVerticals(primaryVerticals);
            if (primaryVerticals[0]) {
              setMenuVertical(primaryVerticals[0].verticalType);
            }
            try {
              const existingItems = await mobileMerchantApi.request<
                Array<{ id: string; name: string; basePrice?: string | number }>
              >(`/catalog/stores/${primaryStore.id}/items`);
              if (existingItems.length > 0) {
                setMenuItems(
                  existingItems.map((it) => ({
                    id: it.id,
                    name: it.name,
                    price: `₹${it.basePrice ?? 0}`,
                  })),
                );
              }
            } catch {
              // Ignore catalog preload failure during onboarding
            }
          }
        } catch {
          // Keep existing local vertical selection if bootstrap endpoint is unavailable
        }
      }
      } catch {
        // Keep user on onboarding form if status check fails
      } finally {
        setIsLoading(false);
      }
    },
    [router, signOut],
  );

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    void refreshStatus(true);
  }, [refreshStatus]);

  const handleStoreStepSave = async (storeValues: StoreFormValues) => {
    if (!business.ownerName?.trim() || !business.businessName?.trim()) {
      showToast({
        title: 'Missing Business Info',
        description: 'Please complete your owner and business name first.',
        tone: 'danger',
      });
      setStep(1);
      return;
    }

    if (!ownerPhotoUrl) {
      showToast({
        title: 'Owner Photo Required',
        description: 'Please take or upload the owner photo first.',
        tone: 'warning',
      });
      setStep(1);
      return;
    }

    if (!shopExteriorUrl || !shopWithOwnerUrl) {
      const msg = 'Both Shop Front photo and Shop + Owner photo are required.';
      setImageValidationError(msg);
      showToast({
        title: 'Mandatory Shop Photos Required',
        description: msg,
        tone: 'danger',
      });
      return;
    }
    setImageValidationError(null);

    let latitude = storeValues.latitude;
    let longitude = storeValues.longitude;
    if (!isValidGeoPoint(latitude, longitude)) {
      const resolved = await resolveCoordinatesFromAddress({
        addressLine1: storeValues.addressLine1,
        city: storeValues.city,
        state: storeValues.state,
        postalCode: storeValues.postalCode,
      });
      if (!resolved) {
        showToast({
          title: 'Location Required',
          description:
            'Could not locate your store address. Tap Find or Use Current GPS to pin your store.',
          tone: 'warning',
        });
        return;
      }
      latitude = resolved.latitude;
      longitude = resolved.longitude;
    }

    setStore({
      ...storeValues,
      latitude,
      longitude,
    });
    setStep(documentsStepIndex);
  };

  const handleKycPhotoUpload = useCallback(
    async (docType: MerchantDocumentType, asset: MobileFileAsset) => {
      const docLabel =
        mandatoryDocs.find((d) => d.documentType === docType)?.label ??
        docType.replaceAll('_', ' ').toUpperCase();

      setUploadingDocTypes((prev) => ({ ...prev, [docType]: true }));
      try {
        const formData = new FormData();
        formData.append('file', {
          uri: asset.uri,
          name: asset.name,
          type: asset.type,
        } as unknown as Blob);

        const uploaded = await mobileMerchantApi.request<{ url: string }>(
          '/uploads/partner-document',
          {
            method: 'POST',
            body: formData,
          },
        );
        setUploadedDocUrls((prev) => ({ ...prev, [docType]: uploaded.url }));
        showToast({
          title: `${docLabel} uploaded`,
          tone: 'success',
        });
      } catch (err) {
        showToast({
          title: 'Upload Failed',
          description: err instanceof Error ? err.message : `Unable to upload ${docLabel}`,
          tone: 'danger',
        });
      } finally {
        setUploadingDocTypes((prev) => ({ ...prev, [docType]: false }));
      }
    },
    [mandatoryDocs, showToast],
  );

  const areAllMandatoryDocsReady = useMemo(
    () =>
      mandatoryDocs.every((doc) => {
        const hasPhoto = Boolean(uploadedDocUrls[doc.documentType]);
        const hasNumber = !doc.requiresNumber || Boolean(documentNumbers[doc.documentType]?.trim());
        return hasPhoto && hasNumber;
      }),
    [documentNumbers, mandatoryDocs, uploadedDocUrls],
  );

  const isAnyDocUploading = useMemo(
    () => Object.values(uploadingDocTypes).some(Boolean),
    [uploadingDocTypes],
  );

  const handleCompleteOnboarding = async () => {
    for (const doc of mandatoryDocs) {
      if (doc.requiresNumber && !documentNumbers[doc.documentType]?.trim()) {
        showToast({
          title: `${doc.numberLabel ?? doc.label} Required`,
          description: `Please enter your ${doc.numberLabel ?? doc.label}.`,
          tone: 'warning',
        });
        return;
      }
      if (!uploadedDocUrls[doc.documentType]) {
        showToast({
          title: `${doc.label} Photo Required`,
          description: `Please take or upload a clear photo of your ${doc.label}.`,
          tone: 'warning',
        });
        return;
      }
    }

    setIsSubmitting(true);
    try {
      let resolvedMerchantId = merchantId;
      let resolvedStoreId = storeId;

      if (!resolvedMerchantId) {
        const primaryVertical = selectedVerticals[0];
        const resolvedBusinessType =
          business.businessType ??
          (primaryVertical
            ? (verticalBusinessTypes[primaryVertical.verticalType] ??
              VERTICAL_REGISTRY[primaryVertical.verticalType].businessTypes[0].value)
            : MERCHANT_BUSINESS_TYPES.INDEPENDENT_STORE);

        if (
          !business.ownerName?.trim() ||
          !business.businessName?.trim() ||
          !shopExteriorUrl ||
          !shopWithOwnerUrl ||
          !store.storeName?.trim() ||
          !store.addressLine1?.trim() ||
          !store.city?.trim() ||
          !isValidGeoPoint(store.latitude, store.longitude)
        ) {
          showToast({
            title: 'Store Details Incomplete',
            description: 'Please review your business and store details before finishing.',
            tone: 'warning',
          });
          setStep(storeStepIndex);
          return;
        }

        const fssaiNum = documentNumbers[MERCHANT_DOCUMENT_TYPES.FSSAI]?.trim();
        const res = await mobileMerchantApi.post<OnboardResponse>('/merchants/onboard', {
          ownerName: business.ownerName.trim(),
          businessName: business.businessName.trim(),
          businessType: resolvedBusinessType,
          imageUrl: shopExteriorUrl,
          coverImageUrl: shopWithOwnerUrl,
          storeName: store.storeName.trim(),
          addressLine1: store.addressLine1.trim(),
          city: store.city.trim(),
          state: store.state?.trim() || store.city.trim(),
          postalCode: store.postalCode?.trim() || '000000',
          latitude: store.latitude,
          longitude: store.longitude,
          serviceRadiusKm: store.serviceRadiusKm ?? 5,
          ...(fssaiNum ? { fssaiLicenseNumber: fssaiNum } : {}),
          ...(selectedVerticals.length > 0 ? { verticals: selectedVerticals } : {}),
        });

        resolvedMerchantId = res.merchantId ?? res.id ?? res.merchant?.id ?? null;
        resolvedStoreId = res.store?.id ?? null;
        if (resolvedMerchantId) setMerchantId(resolvedMerchantId);
        if (resolvedStoreId) setStoreId(resolvedStoreId);
      }

      const docsPayload = step4Docs
        .map((doc) => {
          const url = uploadedDocUrls[doc.documentType];
          if (!url) return null;
          const num = documentNumbers[doc.documentType]?.trim();
          return {
            documentType: doc.documentType,
            ...(num ? { documentNumber: num } : {}),
            documentUrl: url,
          };
        })
        .filter((d): d is NonNullable<typeof d> => d !== null);

      if (docsPayload.length > 0) {
        if (resolvedStoreId && activeVerticals.length > 0) {
          await Promise.all(
            activeVerticals.map((verticalEntry) => {
              const verticalRequiredTypes = new Set(
                resolveRequiredKycDocuments([verticalEntry]).map((r) => r.documentType),
              );
              const verticalDocs = docsPayload.filter((d) =>
                verticalRequiredTypes.has(d.documentType),
              );
              if (verticalDocs.length === 0) return Promise.resolve();
              return mobileMerchantApi.post(
                `/merchants/stores/${resolvedStoreId}/verticals/${verticalEntry.verticalType}/kyc`,
                {
                  ...(verticalEntry.verticalSubType
                    ? { verticalSubType: verticalEntry.verticalSubType }
                    : {}),
                  documents: verticalDocs,
                },
              );
            }),
          );
        } else if (resolvedMerchantId) {
          await Promise.all(
            docsPayload.map((doc) =>
              mobileMerchantApi.post(`/merchants/${resolvedMerchantId}/documents`, doc),
            ),
          );
        }
      }

      await Promise.all([refreshIdentity(), refreshStudioBootstrap()]);
      setMenuVertical(activeVerticals[0]?.verticalType ?? MERCHANT_VERTICALS.FOOD);
      showToast({
        title: 'Documents Saved',
        description: 'Now add at least 1 menu item to submit your store for verification.',
        tone: 'success',
      });
      setStep(menuStepIndex);
    } catch (err) {
      showToast({
        title: 'Setup Failed',
        description: err instanceof Error ? err.message : 'Failed to save store details',
        tone: 'danger',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUploadMenuItemImage = useCallback(
    async (asset: MobileFileAsset) => {
      setUploadingMenuImage(true);
      try {
        const formData = new FormData();
        formData.append('file', {
          uri: asset.uri,
          name: asset.name,
          type: asset.type,
        } as unknown as Blob);
        const uploaded = await mobileMerchantApi.request<{ url: string }>(
          '/uploads/catalog-image',
          {
            method: 'POST',
            body: formData,
          },
        );
        setMenuItemImageUrl(uploaded.url);
        showToast({ title: 'Menu item photo uploaded', tone: 'success' });
      } catch (err) {
        showToast({
          title: 'Upload failed',
          description: err instanceof Error ? err.message : 'Unable to upload item photo',
          tone: 'danger',
        });
      } finally {
        setUploadingMenuImage(false);
      }
    },
    [showToast],
  );

  const handleAddMenuItem = async (values: ItemFormValues) => {
    if (!storeId) {
      showToast({
        title: 'Store not ready',
        description: 'Complete Step 4 (Documents) before adding menu items.',
        tone: 'warning',
      });
      setStep(documentsStepIndex);
      return;
    }
    if (!menuItemImageUrl) {
      const msg = 'Take or upload a photo for this menu item first.';
      setMenuItemError(msg);
      showToast({
        title: 'Item photo required',
        description: msg,
        tone: 'warning',
      });
      return;
    }

    setMenuItemError(null);
    setCreatingMenuItem(true);
    try {
      const extra = values.extraFieldValues ?? {};
      let createdId = `item-${Date.now()}`;
      if (menuVertical === MERCHANT_VERTICALS.LAUNDRY) {
        const created = await mobileMerchantApi.request<{ id?: string }>(
          `/laundry/shops/${storeId}/services`,
          {
            method: 'POST',
            body: JSON.stringify({
              name: values.name,
              category: String(extra['category'] || 'wash_fold'),
              unitType: String(extra['unitType'] || 'kg'),
              price: values.price,
              imageUrl: menuItemImageUrl,
              description: values.description || undefined,
              estimatedHours: Number(extra['estimatedHours']) || 24,
              isAvailable: true,
            }),
          },
        );
        if (created?.id) createdId = created.id;
      } else {
      const parsedMrp = Number(extra['mrp']);
      const parsedPrep = Number(extra['preparationTimeMinutes']);
      const created = await mobileMerchantApi.request<{ id?: string; item?: { id?: string } }>(
        '/catalog/items',
        {
          method: 'POST',
          body: JSON.stringify({
            storeId,
            name: values.name,
            description: values.description || undefined,
            itemType: values.itemType,
            imageUrl: menuItemImageUrl,
            basePrice: values.price,
            stockQuantity: values.stockQuantity,
            ...(values.compareAtPrice !== undefined
              ? { compareAtPrice: values.compareAtPrice }
              : {}),
            ...(extra['sku'] ? { sku: String(extra['sku']) } : {}),
            ...(extra['unitLabel'] ? { unitLabel: String(extra['unitLabel']) } : {}),
            ...(Number.isFinite(parsedMrp) && parsedMrp >= 0 ? { mrp: parsedMrp } : {}),
            ...(Number.isFinite(parsedPrep) && parsedPrep >= 1
              ? { preparationTimeMinutes: Math.round(parsedPrep) }
              : {}),
            ...(extra['isVegetarian'] !== undefined
              ? { isVegetarian: Boolean(extra['isVegetarian']) }
              : {}),
            isCombo: Boolean(values.isCombo),
            ...(values.isCombo ? { comboItems: values.comboItems ?? [] } : {}),
          }),
        },
      );
      if (created?.item?.id) createdId = created.item.id;
      else if (created?.id) createdId = created.id;
      }

      setMenuItems((prev) => [
        ...prev,
        { id: createdId, name: values.name, price: `₹${values.price}` },
      ]);
      setMenuItemImageUrl(undefined);
      setMenuFormKey((prev) => prev + 1);
      showToast({
        title: 'Menu item added',
        description: `${values.name} added to your store.`,
        tone: 'success',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save menu item';
      setMenuItemError(msg);
      showToast({
        title: 'Could not add item',
        description: msg,
        tone: 'danger',
      });
    } finally {
      setCreatingMenuItem(false);
    }
  };

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="flex-grow p-6">
      <WizardShell
        title=" Store"
        steps={wizardSteps}
        currentStep={step}
        onBack={step > 0 && !merchantId ? () => setStep((s) => s - 1) : undefined}
        isSubmitting={isSubmitting}
      >
        {step === 0 ? (
          <VerticalSelectionStep
            value={selectedVerticals}
            onChange={(next) => {
              setSelectedVerticals(next);
              setBusiness((prev) => ({ ...prev, verticals: next }));
            }}
            isSubmitting={isSubmitting}
            onContinue={() => setStep(1)}
          />
        ) : null}

        {step >= 1 && step < storeStepIndex
          ? (() => {
              const serviceIndex = step - 1;
              const currentVertical = selectedVerticals[serviceIndex];
              if (!currentVertical) return null;
              const nextVertical = selectedVerticals[serviceIndex + 1];
              const def = VERTICAL_REGISTRY[currentVertical.verticalType];
              const currentBusinessType =
                verticalBusinessTypes[currentVertical.verticalType] ?? def.businessTypes[0].value;

              return (
                <VerticalDetailStep
                  vertical={currentVertical}
                  serviceIndex={serviceIndex}
                  totalServices={selectedVerticals.length}
                  showAccountFields={serviceIndex === 0}
                  ownerName={business.ownerName ?? ''}
                  ownerPhotoSlot={
                    serviceIndex === 0 ? (
                      <FileUpload
                        label="Owner Photo *"
                        maxSizeMb={10}
                        value={ownerPhotoUrl}
                        isUploading={uploadingOwnerPhoto}
                        onUpload={(file) => handleUploadPhoto(file as MobileFileAsset, 'owner')}
                      />
                    ) : undefined
                  }
                  businessName={business.businessName ?? ''}
                  businessType={currentBusinessType}
                  isContinueDisabled={
                    serviceIndex === 0 && (!ownerPhotoUrl || uploadingOwnerPhoto)
                  }
                  isSubmitting={isSubmitting}
                  nextLabel={
                    nextVertical
                      ? `Next: ${VERTICAL_REGISTRY[nextVertical.verticalType].shortLabel}`
                      : 'Continue to Store'
                  }
                  onChangeOwnerName={(ownerName) =>
                    setBusiness((prev) => ({ ...prev, ownerName }))
                  }
                  onChangeBusinessName={(businessName) =>
                    setBusiness((prev) => ({ ...prev, businessName }))
                  }
                  onChangeBusinessType={(nextType) => {
                    setVerticalBusinessTypes((prev) => ({
                      ...prev,
                      [currentVertical.verticalType]: nextType,
                    }));
                    if (serviceIndex === 0) {
                      setBusiness((prev) => ({ ...prev, businessType: nextType }));
                    }
                  }}
                  onChangeSubType={(nextSubType: MerchantVerticalSubType) => {
                    setSelectedVerticals((prev) => {
                      const updated = prev.map((entry) =>
                        entry.verticalType === currentVertical.verticalType
                          ? { ...entry, verticalSubType: nextSubType }
                          : entry,
                      );
                      setBusiness((prevBiz) => ({ ...prevBiz, verticals: updated }));
                      return updated;
                    });
                  }}
                  onContinue={() => {
                    if (serviceIndex === 0 && !business.businessType) {
                      setBusiness((prev) => ({
                        ...prev,
                        businessType: currentBusinessType,
                        verticals: selectedVerticals,
                      }));
                    }
                    setStep(step + 1);
                  }}
                />
              );
            })()
          : null}

        {step === storeStepIndex ? (
          <View className="gap-4">
            <FileUpload
              label="Shop Front Photo *"
              maxSizeMb={10}
              value={shopExteriorUrl}
              isUploading={uploadingShopExterior}
              onUpload={(file) => handleUploadPhoto(file as MobileFileAsset, 'shopExterior')}
            />
            <FileUpload
              label="Shop + Owner Photo *"
              maxSizeMb={10}
              value={shopWithOwnerUrl}
              isUploading={uploadingShopWithOwner}
              onUpload={(file) => handleUploadPhoto(file as MobileFileAsset, 'shopWithOwner')}
            />
            {imageValidationError ? (
              <Alert status="danger" className="rounded-2xl">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{imageValidationError}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}
            <StoreForm
              initialValues={store}
              isSubmitting={isSubmitting || uploadingShopExterior || uploadingShopWithOwner}
              onSubmit={(values) => {
                void handleStoreStepSave(values);
              }}
            />
          </View>
        ) : null}

        {step === documentsStepIndex ? (
          <KycChecklistCard
            title="Business Documents"
            description="Enter your document details (PAN, FSSAI, Bank Proof, GST) and take or upload clear photos below."
            documents={step4Docs}
            documentNumbers={documentNumbers}
            onChangeDocumentNumber={(docType, value) =>
              setDocumentNumbers((prev) => ({ ...prev, [docType]: value }))
            }
            uploadedDocUrls={uploadedDocUrls}
            uploadingDocTypes={uploadingDocTypes}
            onUploadFile={handleKycPhotoUpload}
            submitLabel="Save & Continue to Menu"
            isSubmitting={isSubmitting}
            isSubmitDisabled={!areAllMandatoryDocsReady || isAnyDocUploading}
            onSubmit={() => void handleCompleteOnboarding()}
            footerContent={
              storeId ? (
                <Button variant="secondary" onPress={() => setStep(menuStepIndex)}>
                  <Button.Label>Continue to Step 5: Menu</Button.Label>
                </Button>
              ) : null
            }
          />
        ) : null}

        {step === menuStepIndex ? (
          submittedForVerification ? (
            <View className="gap-4">
              <VerificationStatusBanner
                status="pending"
                reason="All your store details, business documents, and menu items have been submitted. Our team will verify and approve your store shortly."
                actionLabel="Check Approval Status"
                onAction={() => void refreshStatus()}
              />
            </View>
          ) : (
            <View className="gap-4">
              <View className="gap-1">
                <Text className="text-base font-bold text-foreground">Add Your Menu Items</Text>
                <Text className="text-xs text-muted">
                  Add at least 1 item or service to your store. Verification starts once you submit.
                </Text>
              </View>

              {activeVerticals.length > 1 ? (
                <View className="flex-row flex-wrap gap-2">
                  {activeVerticals.map((entry) => {
                    const selected = menuVertical === entry.verticalType;
                    return (
                      <Chip
                        key={entry.verticalType}
                        size="sm"
                        variant={selected ? 'primary' : 'secondary'}
                        color={selected ? 'accent' : 'default'}
                        onPress={() => setMenuVertical(entry.verticalType)}
                      >
                        <Chip.Label>{VERTICAL_REGISTRY[entry.verticalType].shortLabel}</Chip.Label>
                      </Chip>
                    );
                  })}
                </View>
              ) : null}

              {menuItems.length > 0 ? (
                <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
                  <Card.Header className="p-0">
                    <Card.Title className="text-sm font-bold text-foreground">
                      Added Menu Items ({menuItems.length})
                    </Card.Title>
                  </Card.Header>
                  <Card.Body className="gap-2 p-0">
                    {menuItems.map((item) => (
                      <View
                        key={item.id}
                        className="flex-row items-center justify-between rounded-2xl bg-surface-secondary px-3 py-2"
                      >
                        <Text className="flex-1 text-sm font-medium text-foreground">
                          {item.name}
                        </Text>
                        <Text className="text-sm font-semibold text-accent">{item.price}</Text>
                      </View>
                    ))}
                  </Card.Body>
                </Card>
              ) : null}

              <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
                <FileUpload
                  label="Item Photo *"
                  maxSizeMb={10}
                  value={menuItemImageUrl}
                  isUploading={uploadingMenuImage}
                  onUpload={(file) => handleUploadMenuItemImage(file as MobileFileAsset)}
                />
                {menuItemError ? (
                  <Alert status="danger" className="rounded-2xl">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description className="text-xs">{menuItemError}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                ) : null}
                <ItemForm
                  key={menuFormKey}
                  vertical={menuVertical}
                  storeBusinessType={business.businessType ?? null}
                  enableComboMode={menuVertical === MERCHANT_VERTICALS.GROCERY}
                  isSubmitting={creatingMenuItem || uploadingMenuImage}
                  onSubmit={handleAddMenuItem}
                />
              </Card>

              <Button
                isDisabled={menuItems.length === 0 || creatingMenuItem || uploadingMenuImage}
                onPress={() => {
                  setSubmittedForVerification(true);
                  showToast({
                    title: 'Submitted for Verification',
                    description: 'Your store details, documents, and menu have been submitted.',
                    tone: 'success',
                  });
                }}
              >
                <Button.Label>Submit for Verification</Button.Label>
              </Button>
            </View>
          )
        ) : null}
      </WizardShell>
    </ScrollView>
  );
}
