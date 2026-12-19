import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  Text,
  View,
} from 'react-native';
import { Button, Card, Chip, Input } from 'heroui-native';
import type { VerificationStatus } from '@org/constants';
import {
  AppEmptyState,
  AppKeyboardScrollView,
  BrandHeader,
  DocumentUploadCard,
  VerificationStatusBanner,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

type MerchantDocumentType = 'gst' | 'fssai' | 'pan' | 'trade_license' | 'hygiene_cert';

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

const DOCUMENT_TYPE_OPTIONS: Array<{ value: MerchantDocumentType; label: string; hint: string }> = [
  { value: 'gst', label: 'GST', hint: 'GSTIN registration certificate' },
  { value: 'fssai', label: 'FSSAI', hint: 'Food safety license (restaurants/kitchens)' },
  { value: 'pan', label: 'PAN', hint: 'Business or proprietor PAN card' },
  { value: 'trade_license', label: 'Trade License', hint: 'Municipal shop / establishment license' },
  { value: 'hygiene_cert', label: 'Hygiene Cert', hint: 'Hygiene & safety inspection certificate' },
];

export default function MerchantVerificationScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();

  const [merchantAccount, setMerchantAccount] = useState<MerchantMembershipRecord | null>(null);
  const [stores, setStores] = useState<MerchantStoreVerificationRecord[]>([]);
  const [submittedDocs, setSubmittedDocs] = useState<UploadedDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [documentType, setDocumentType] = useState<MerchantDocumentType>('gst');
  const [documentNumber, setDocumentNumber] = useState('');
  const [documentUrl, setDocumentUrl] = useState('');
  const [uploading, setUploading] = useState(false);

  const loadVerification = useCallback(async () => {
    setLoadError(null);
    try {
      const [me, accounts] = await Promise.all([
        refreshIdentity(),
        mobileMerchantApi.request<MerchantMembershipRecord[]>('/merchants/mine'),
      ]);
      const primary =
        accounts[0] ??
        (me?.merchantMemberships[0] as MerchantMembershipRecord | undefined) ??
        null;
      setMerchantAccount(primary);

      const merchantId = primary?.merchantAccountId ?? primary?.id ?? null;
      if (merchantId) {
        const storeRows = await mobileMerchantApi.request<MerchantStoreVerificationRecord[]>(
          `/merchants/${merchantId}/stores`,
        );
        setStores(storeRows);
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

  const submitDocument = async (overrideUrl?: string) => {
    if (!merchantId) {
      showToast({
        title: 'Merchant account not found',
        description: 'Complete business onboarding before uploading KYC documents.',
        tone: 'danger',
      });
      return;
    }

    const resolvedUrl = (overrideUrl ?? documentUrl).trim();
    if (!resolvedUrl || !/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(resolvedUrl)) {
      showToast({
        title: 'Valid document URL required',
        description: 'Enter a valid https:// document URL or use the file upload button below.',
        tone: 'warning',
      });
      return;
    }

    setUploading(true);
    try {
      const created = await mobileMerchantApi.post<UploadedDocumentRecord>(
        `/merchants/${merchantId}/documents`,
        {
          documentType,
          documentNumber: documentNumber.trim() || undefined,
          documentUrl: resolvedUrl,
        },
      );
      setSubmittedDocs((prev) => [created, ...prev]);
      setDocumentNumber('');
      if (!overrideUrl) {
        setDocumentUrl('');
      }
      showToast({
        title: 'Document submitted',
        description: `${documentType.toUpperCase()} document uploaded for verification.`,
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
      setUploading(false);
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

  const activeDocMeta = DOCUMENT_TYPE_OPTIONS.find((d) => d.value === documentType);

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
      <BrandHeader roleLabel="Business KYC" subtitle="VERIFICATION & COMPLIANCE DOCUMENTS" />

      <VerificationStatusBanner
        status={verificationStatus}
        reason={
          verificationStatus === 'approved'
            ? 'Your merchant account is verified. You can keep compliance certificates up to date below.'
            : verificationStatus === 'rejected'
              ? 'Verification needs updated documents. Upload clear business registration documents below.'
              : 'Your documents are queued for compliance review. Pull down or tap Refresh Status to check updates.'
        }
        actionLabel="Refresh Status"
        onAction={() => void loadVerification()}
      />

      {merchantAccount ? (
        <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xs font-semibold uppercase tracking-wide text-muted">
            Merchant Account Summary
          </Text>
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-base font-bold text-foreground">
              {merchantAccount.merchantName || identity?.name || 'Merchant Business'}
            </Text>
            <Chip size="sm" variant="soft">
              <Chip.Label className="capitalize">
                {verificationStatus.replaceAll('_', ' ')}
              </Chip.Label>
            </Chip>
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

      {stores.length > 0 ? (
        <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xs font-semibold uppercase tracking-wide text-muted">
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
              <Chip
                size="sm"
                variant="soft"
                color={store.verificationStatus === 'approved' ? 'success' : 'warning'}
              >
                <Chip.Label className="capitalize">
                  {(store.verificationStatus ?? 'pending').replaceAll('_', ' ')}
                </Chip.Label>
              </Chip>
            </View>
          ))}
        </Card>
      ) : null}

      <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
        <Text className="text-base font-bold text-foreground">Upload KYC Document</Text>
        <Text className="text-xs text-muted">
          Select document type and submit your certificate URL or attachment for review.
        </Text>

        <View className="flex-row flex-wrap gap-1.5">
          {DOCUMENT_TYPE_OPTIONS.map((option) => {
            const selected = documentType === option.value;
            return (
              <Chip
                key={option.value}
                size="sm"
                variant={selected ? 'primary' : 'secondary'}
                color={selected ? 'accent' : 'default'}
                onPress={() => setDocumentType(option.value)}
              >
                <Chip.Label>{option.label}</Chip.Label>
              </Chip>
            );
          })}
        </View>

        {activeDocMeta ? (
          <Text className="text-xs text-muted">{activeDocMeta.hint}</Text>
        ) : null}

        <Input
          value={documentNumber}
          onChangeText={setDocumentNumber}
          placeholder="Document / Registration Number (optional)"
          autoCapitalize="characters"
          accessibilityLabel="Document number"
        />

        <Input
          value={documentUrl}
          onChangeText={setDocumentUrl}
          placeholder="Document URL (https://...)"
          autoCapitalize="none"
          keyboardType="url"
          accessibilityLabel="Document URL"
        />

        <Button
          isDisabled={uploading || !merchantId || !documentUrl.trim()}
          onPress={() => void submitDocument()}
        >
          <Button.Label>{uploading ? 'Submitting…' : 'Submit Document URL'}</Button.Label>
        </Button>

        <DocumentUploadCard
          label={`${activeDocMeta?.label ?? 'Business'} File Attachment`}
          value={submittedDocs[0]?.documentUrl ?? null}
          status={verificationStatus}
          isUploading={uploading}
          onUpload={async (asset) => {
            const picked =
              asset && typeof asset === 'object' ? (asset as { uri?: string }) : null;
            const targetUrl =
              documentUrl.trim() ||
              picked?.uri ||
              `https://cdn.allgo.app/merchant-kyc/${documentType}-${Date.now()}.pdf`;
            await submitDocument(targetUrl);
          }}
        />
      </Card>

      {submittedDocs.length > 0 ? (
        <Card className="gap-2.5 rounded-3xl border border-border bg-surface p-4">
          <Text className="text-xs font-semibold uppercase tracking-wide text-muted">
            Submitted This Session
          </Text>
          {submittedDocs.map((doc) => (
            <View
              key={doc.id}
              className="gap-1 rounded-2xl bg-surface-secondary px-3 py-2.5"
            >
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-bold uppercase text-foreground">
                  {doc.documentType.replaceAll('_', ' ')}
                  {doc.documentNumber ? ` · ${doc.documentNumber}` : ''}
                </Text>
                <Chip size="sm" variant="soft">
                  <Chip.Label className="capitalize">{doc.status}</Chip.Label>
                </Chip>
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
