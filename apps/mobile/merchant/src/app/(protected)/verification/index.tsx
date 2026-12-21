import { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Chip } from 'heroui-native';
import {
  ALL_MERCHANT_VERTICALS,
  MERCHANT_VERTICALS,
  VERTICAL_REGISTRY,
  resolveRequiredKycDocuments,
  type MerchantDocumentType,
  type MerchantVertical,
  type MerchantVerticalSubType,
  type VerificationStatus,
} from '@org/constants';
import type { StudioBootstrapResponse, StudioStoreSummary } from '@org/types';
import {
  AppEmptyState,
  AppKeyboardScrollView,
  AppLoader,
  AppRefreshControl,
  BrandHeader,
  KycChecklistCard,
  SelectField,
  StatusBadge,
  VerificationStatusBanner,
  useToast,
  type MobileFileAsset,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useOfflineOutbox } from '../../../lib/offline-outbox';
import { useSession } from '../../../store/session';

interface MerchantMembershipRecord {
  id?: string;
  merchantAccountId?: string;
  merchantName?: string;
  businessType?: string;
  role?: string;
  verificationStatus?: VerificationStatus;
  status?: string;
}

interface MerchantStoreVerificationRecord {
  id: string;
  name: string;
  verificationStatus?: VerificationStatus;
  isDiscoverable?: boolean;
  isOpen?: boolean;
}

interface UploadedDocumentRecord {
  id: string;
  merchantAccountId: string;
  documentType: string;
  documentNumber: string | null;
  documentUrl: string;
  status: string;
  createdAt: string;
}

interface VerticalKycSubmitResponse {
  vertical: { id: string; verticalType: MerchantVertical; kycStatus: VerificationStatus };
  documents: UploadedDocumentRecord[];
}

export default function MerchantVerificationScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const { pendingCount: outboxPendingCount, failedCount: outboxFailedCount } = useOfflineOutbox();

  const [merchantAccount, setMerchantAccount] = useState<MerchantMembershipRecord | null>(null);
  const [stores, setStores] = useState<MerchantStoreVerificationRecord[]>([]);
  const [studioStores, setStudioStores] = useState<StudioStoreSummary[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [selectedVertical, setSelectedVertical] = useState<MerchantVertical>(
    MERCHANT_VERTICALS.FOOD,
  );
  const [selectedSubType, setSelectedSubType] = useState<MerchantVerticalSubType | undefined>(
    VERTICAL_REGISTRY[MERCHANT_VERTICALS.FOOD].subTypes[0]?.code,
  );
  const [submittedDocs, setSubmittedDocs] = useState<UploadedDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [documentNumbers, setDocumentNumbers] = useState<
    Partial<Record<MerchantDocumentType, string>>
  >({});
  const [uploadingDocTypes, setUploadingDocTypes] = useState<
    Partial<Record<MerchantDocumentType, boolean>>
  >({});

  const loadVerification = useCallback(async () => {
    setLoadError(null);
    try {
      const [me, accounts, bootstrap] = await Promise.all([
        refreshIdentity(),
        mobileMerchantApi.request<MerchantMembershipRecord[]>('/merchants/mine'),
        mobileMerchantApi
          .request<StudioBootstrapResponse>('/merchants/studio/bootstrap')
          .catch(() => null),
      ]);
      const primary =
        accounts[0] ?? (me?.merchantMemberships[0] as MerchantMembershipRecord | undefined) ?? null;
      setMerchantAccount(primary);

      const merchantId = primary?.merchantAccountId ?? primary?.id ?? null;
      if (bootstrap && bootstrap.stores.length > 0) {
        setStudioStores(bootstrap.stores);
        setSelectedStoreId((prev) => prev ?? bootstrap.activeStoreId ?? bootstrap.stores[0].id);
        const firstVertical = bootstrap.stores[0].verticals[0];
        if (firstVertical) {
          setSelectedVertical((prev) => prev || firstVertical.verticalType);
        }
      } else {
        setStudioStores([]);
      }

      if (merchantId) {
        const storeRows = await mobileMerchantApi.request<MerchantStoreVerificationRecord[]>(
          `/merchants/${merchantId}/stores`,
        );
        setStores(storeRows);
        if (!bootstrap || bootstrap.stores.length === 0) {
          setSelectedStoreId((prev) => prev ?? storeRows[0]?.id ?? null);
        }
      } else {
        setStores([]);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load verification status';
      setLoadError(message);
      showToast({
        title: 'Verification unavailable',
        description: message,
        tone: 'danger',
      });
    }
  }, [refreshIdentity, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadVerification().finally(() => setLoading(false));
  }, [loadVerification]);

  const merchantId =
    merchantAccount?.merchantAccountId ??
    merchantAccount?.id ??
    identity?.merchantMemberships[0]?.merchantAccountId ??
    null;

  const verificationStatus: VerificationStatus =
    merchantAccount?.verificationStatus ??
    identity?.merchantMemberships[0]?.verificationStatus ??
    'pending';

  const activeStudioStore = useMemo(
    () => studioStores.find((s) => s.id === selectedStoreId) ?? studioStores[0] ?? null,
    [selectedStoreId, studioStores],
  );

  const selectedVerticalConfig = VERTICAL_REGISTRY[selectedVertical];

  const requiredDocRules = useMemo(
    () =>
      resolveRequiredKycDocuments([
        {
          verticalType: selectedVertical,
          verticalSubType: selectedSubType ?? null,
        },
      ]),
    [selectedSubType, selectedVertical],
  );

  const handleSelectVertical = (vertical: MerchantVertical) => {
    setSelectedVertical(vertical);
    const existing = activeStudioStore?.verticals.find((v) => v.verticalType === vertical);
    const fallbackSub = VERTICAL_REGISTRY[vertical].subTypes[0]?.code;
    setSelectedSubType(existing?.verticalSubType ?? fallbackSub);
  };

  const handleUploadAndSubmitDoc = async (
    docType: MerchantDocumentType,
    asset: MobileFileAsset,
  ) => {
    if (!merchantId) {
      showToast({
        title: 'Merchant account not found',
        description: 'Complete business onboarding before uploading KYC documents.',
        tone: 'danger',
      });
      return;
    }

    const rule = requiredDocRules.find((d) => d.documentType === docType);
    const docNum = documentNumbers[docType]?.trim();
    if (rule?.requiresNumber && !docNum) {
      showToast({
        title: `${rule.numberLabel ?? rule.label} required`,
        description: `Enter your ${rule.numberLabel ?? rule.label} before uploading the photo.`,
        tone: 'warning',
      });
      return;
    }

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

      const targetStoreId = activeStudioStore?.id ?? selectedStoreId;
      let createdDocs: UploadedDocumentRecord[] = [];
      if (targetStoreId) {
        const res = await mobileMerchantApi.post<VerticalKycSubmitResponse>(
          `/merchants/stores/${targetStoreId}/verticals/${selectedVertical}/kyc`,
          {
            ...(selectedSubType ? { verticalSubType: selectedSubType } : {}),
            documents: [
              {
                documentType: docType,
                ...(docNum ? { documentNumber: docNum } : {}),
                documentUrl: uploaded.url,
              },
            ],
          },
        );
        createdDocs = res.documents;
      } else {
        const created = await mobileMerchantApi.post<UploadedDocumentRecord>(
          `/merchants/${merchantId}/documents`,
          {
            documentType: docType,
            ...(docNum ? { documentNumber: docNum } : {}),
            documentUrl: uploaded.url,
          },
        );
        createdDocs = [created];
      }

      setSubmittedDocs((prev) => [...createdDocs, ...prev]);
      showToast({
        title: 'Document submitted',
        description: `${selectedVerticalConfig.shortLabel} ${rule?.label ?? docType.toUpperCase()} submitted.`,
        tone: 'success',
      });
      await loadVerification();
    } catch (err) {
      showToast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload verification document',
        tone: 'danger',
      });
    } finally {
      setUploadingDocTypes((prev) => ({ ...prev, [docType]: false }));
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadError && !merchantAccount) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Verification unavailable"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadVerification().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  return (
    <AppKeyboardScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            try {
              await loadVerification();
            } finally {
              setRefreshing(false);
            }
          }}
        />
      }
    >
      <BrandHeader roleLabel="Compliance Center" subtitle="MANDATORY VERIFICATION & LICENSES" />

      {outboxPendingCount > 0 || outboxFailedCount > 0 ? (
        <Card className="rounded-3xl border border-warning/35 bg-warning/10 p-3">
          <Text className="text-xs font-semibold text-warning">
            Offline queue: {outboxPendingCount} pending, {outboxFailedCount} failed updates waiting
            to sync.
          </Text>
        </Card>
      ) : null}

      <VerificationStatusBanner
        status={verificationStatus}
        reason={
          verificationStatus === 'approved'
            ? 'Your merchant account is verified. Each vertical must also remain approved and unexpired to stay live.'
            : verificationStatus === 'rejected'
              ? 'Verification needs updated documents. Resubmit clear compliance documents below.'
              : 'Stores and newly added verticals stay hidden from customers until mandatory KYC is approved.'
        }
        actionLabel="Refresh Status"
        onAction={() => void loadVerification()}
      />

      {merchantAccount ? (
        <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xs font-semibold tracking-wide text-muted uppercase">
            Merchant Account Summary
          </Text>
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-base font-bold text-foreground">
              {merchantAccount.merchantName || identity?.name || 'Merchant Business'}
            </Text>
            <StatusBadge kind="verification" status={verificationStatus} />
          </View>
          {merchantAccount.businessType ? (
            <Text className="text-xs text-muted capitalize">
              Business type: {merchantAccount.businessType.replaceAll('_', ' ')}
            </Text>
          ) : null}
          {merchantAccount.role ? (
            <Text className="text-xs text-muted capitalize">
              Your role: {merchantAccount.role.replaceAll('_', ' ')}
            </Text>
          ) : null}
        </Card>
      ) : null}

      {studioStores.length > 0 ? (
        <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xs font-semibold tracking-wide text-muted uppercase">
            Per-Vertical Compliance Status
          </Text>
          {studioStores.length > 1 ? (
            <View className="flex-row flex-wrap gap-2">
              {studioStores.map((store) => (
                <Chip
                  key={store.id}
                  size="sm"
                  variant={selectedStoreId === store.id ? 'primary' : 'secondary'}
                  color={selectedStoreId === store.id ? 'accent' : 'default'}
                  onPress={() => setSelectedStoreId(store.id)}
                >
                  <Chip.Label>{store.name}</Chip.Label>
                </Chip>
              ))}
            </View>
          ) : null}
          {activeStudioStore && activeStudioStore.verticals.length > 0 ? (
            activeStudioStore.verticals.map((vertical) => {
              const def = VERTICAL_REGISTRY[vertical.verticalType];
              const isApproved = vertical.kycStatus === 'approved';
              return (
                <View
                  key={vertical.id}
                  className="gap-1.5 rounded-2xl bg-surface-secondary px-3 py-2.5"
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="flex-1 text-sm font-semibold text-foreground">
                      {def.label}
                      {vertical.verticalSubType
                        ? ` · ${vertical.verticalSubType.replaceAll('_', ' ')}`
                        : ''}
                    </Text>
                    <StatusBadge kind="verification" status={vertical.kycStatus} />
                  </View>
                  <Text className="text-xs text-muted">
                    {isApproved
                      ? `Discoverable in ${def.shortLabel}`
                      : `Locked until mandatory ${def.shortLabel} KYC is approved`}
                  </Text>
                  {vertical.rejectionReason ? (
                    <Text className="text-xs text-danger">Reason: {vertical.rejectionReason}</Text>
                  ) : null}
                  {vertical.expiresAt ? (
                    <Text className="text-xs text-muted">
                      Expires: {new Date(vertical.expiresAt).toLocaleDateString()}
                    </Text>
                  ) : null}
                </View>
              );
            })
          ) : (
            <Text className="text-xs text-muted">
              No verticals submitted yet. Select a vertical below to submit mandatory KYC.
            </Text>
          )}
        </Card>
      ) : stores.length > 0 ? (
        <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xs font-semibold tracking-wide text-muted uppercase">
            Storefront Verification Status
          </Text>
          {stores.map((store) => (
            <View
              key={store.id}
              className="flex-row items-center justify-between gap-2 rounded-2xl bg-surface-secondary px-3 py-2.5"
            >
              <View className="flex-1 gap-0.5">
                <Text className="text-sm font-semibold text-foreground">{store.name}</Text>
                <Text className="text-xs text-muted">
                  {store.isDiscoverable ? 'Discoverable by customers' : 'Hidden until approved'}
                </Text>
              </View>
              <StatusBadge kind="verification" status={store.verificationStatus ?? 'pending'} />
            </View>
          ))}
        </Card>
      ) : null}

      <KycChecklistCard
        title="Submit or Add Vertical Documents"
        description="Choose a service vertical and take or upload clear photos of each document."
        headerContent={
          <View className="gap-3">
            <View className="flex-row flex-wrap gap-1.5">
              {ALL_MERCHANT_VERTICALS.map((vertical) => {
                const selected = selectedVertical === vertical;
                return (
                  <Chip
                    key={vertical}
                    size="sm"
                    variant={selected ? 'primary' : 'secondary'}
                    color={selected ? 'accent' : 'default'}
                    onPress={() => handleSelectVertical(vertical)}
                  >
                    <Chip.Label>{VERTICAL_REGISTRY[vertical].shortLabel}</Chip.Label>
                  </Chip>
                );
              })}
            </View>

            {selectedVerticalConfig.subTypes.length > 0 ? (
              <SelectField
                label={`${selectedVerticalConfig.shortLabel} Type`}
                value={selectedSubType ?? selectedVerticalConfig.subTypes[0].code}
                onChange={(value) => setSelectedSubType(value as MerchantVerticalSubType)}
                options={selectedVerticalConfig.subTypes.map((sub) => ({
                  label: sub.label,
                  value: sub.code,
                }))}
              />
            ) : null}
          </View>
        }
        documents={requiredDocRules}
        documentNumbers={documentNumbers}
        onChangeDocumentNumber={(docType, value) =>
          setDocumentNumbers((prev) => ({ ...prev, [docType]: value }))
        }
        uploadedDocUrls={submittedDocs.reduce<Partial<Record<MerchantDocumentType, string>>>(
          (acc, doc) => {
            acc[doc.documentType as MerchantDocumentType] = doc.documentUrl;
            return acc;
          },
          {},
        )}
        uploadingDocTypes={uploadingDocTypes}
        onUploadFile={handleUploadAndSubmitDoc}
      />

      {submittedDocs.length > 0 ? (
        <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xs font-semibold tracking-wide text-muted uppercase">
            Submitted This Session
          </Text>
          {submittedDocs.map((doc) => (
            <View key={doc.id} className="gap-1 rounded-2xl bg-surface-secondary px-3 py-2.5">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-bold text-foreground uppercase">
                  {doc.documentType.replaceAll('_', ' ')}
                  {doc.documentNumber ? ` · ${doc.documentNumber}` : ''}
                </Text>
                <StatusBadge kind="verification" status={doc.status as VerificationStatus} />
              </View>
              <Text className="text-xs text-muted" numberOfLines={1}>
                {doc.documentUrl}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}
    </AppKeyboardScrollView>
  );
}
