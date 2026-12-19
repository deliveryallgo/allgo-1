import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Button, Card, Chip, Input } from 'heroui-native';
import {
  AppEmptyState,
  BottomSheet,
  BrandHeader,
  SegmentedControl,
  useLivePolling,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useMerchantEventsStream } from '../../../lib/events-stream';
import { executeOrQueueTransition, useOfflineOutbox } from '../../../lib/offline-outbox';
import { useSession } from '../../../store/session';

type LaundryProcessingStage = 'washing' | 'ironing' | 'ready';
type LaundryCategory = 'wash_fold' | 'wash_iron' | 'dry_clean' | 'steam_iron' | 'shoe_clean';
type LaundryUnitType = 'piece' | 'kg' | 'pair';

interface LaundryService {
  id: string;
  name: string;
  category?: LaundryCategory;
  unitType?: LaundryUnitType;
  price?: number | string | null;
  pricePerKg?: number | string | null;
  pricePerItem?: number | string | null;
  estimatedHours?: number;
  isAvailable?: boolean;
}

interface LaundryBooking {
  id: string;
  storeId: string;
  status: string;
  processingStage?: LaundryProcessingStage | null;
  pickupDate?: string | null;
  pickupSlot?: string | null;
  deliveryDate?: string | null;
  deliverySlot?: string | null;
  pickupAddress?: string | null;
  instructions?: string | null;
  stainNotes?: string | null;
  carePreference?: string | null;
  isExpress?: boolean;
  expressFee?: number | string | null;
  couponCode?: string | null;
  discountAmount?: number | string | null;
  intakeApprovalStatus?: string | null;
  deltaAmount?: number | string | null;
  totalAmount?: number | string | null;
  actualWeightKg?: number | string | null;
  adjustedTotalAmount?: number | string | null;
  garmentTagCode?: string | null;
  inspectionPhotoUrls?: string[] | null;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  createdAt?: string;
}

type LaundryTab = 'bookings' | 'services';

const CATEGORY_OPTIONS: Array<{ value: LaundryCategory; label: string }> = [
  { value: 'wash_fold', label: 'Wash & Fold' },
  { value: 'wash_iron', label: 'Wash & Iron' },
  { value: 'dry_clean', label: 'Dry Clean' },
  { value: 'steam_iron', label: 'Steam Iron' },
  { value: 'shoe_clean', label: 'Shoe Clean' },
];

const UNIT_OPTIONS: Array<{ value: LaundryUnitType; label: string }> = [
  { value: 'piece', label: 'Per Piece' },
  { value: 'kg', label: 'Per Kg' },
  { value: 'pair', label: 'Per Pair' },
];

const STAGE_STEPS: Array<{ key: string; label: string }> = [
  { key: 'received', label: 'Received' },
  { key: 'washing', label: 'Washing' },
  { key: 'ironing', label: 'Ironing' },
  { key: 'ready', label: 'Ready' },
];

type LaundryCarePreference = 'fold' | 'hang' | 'starch' | 'delicate';
const CARE_PREFERENCE_OPTIONS: Array<{ value: LaundryCarePreference; label: string }> = [
  { value: 'fold', label: 'Fold' },
  { value: 'hang', label: 'Hang' },
  { value: 'starch', label: 'Starch' },
  { value: 'delicate', label: 'Delicate' },
];

const TERMINAL_BOOKING_STATUSES = new Set(['cancelled', 'rejected', 'delivered']);

function getNextStageAction(
  booking: LaundryBooking,
): { status: string; processingStage?: LaundryProcessingStage; label: string } | null {
  if (
    booking.status === 'accepted' ||
    booking.status === 'pickup_assigned' ||
    booking.status === 'picked_up'
  ) {
    return { status: 'processing', processingStage: 'washing', label: 'Receive & Start Washing' };
  }
  if (booking.status === 'processing') {
    if (!booking.processingStage) {
      return { status: 'processing', processingStage: 'washing', label: 'Start Washing' };
    }
    if (booking.processingStage === 'washing') {
      return { status: 'processing', processingStage: 'ironing', label: 'Start Ironing' };
    }
    if (booking.processingStage === 'ironing') {
      return { status: 'ready', processingStage: 'ready', label: 'QC & Mark Ready' };
    }
  }
  return null;
}

function getCompletedStageCount(booking: LaundryBooking): number {
  if (
    booking.status === 'ready' ||
    booking.status === 'out_for_delivery' ||
    booking.status === 'delivered' ||
    booking.processingStage === 'ready'
  ) {
    return 4;
  }
  if (booking.processingStage === 'ironing') {
    return 3;
  }
  if (booking.processingStage === 'washing') {
    return 2;
  }
  if (booking.status === 'picked_up' || booking.status === 'processing') {
    return 1;
  }
  return 0;
}

export default function MerchantLaundryScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity } = useSession();
  const [activeTab, setActiveTab] = useState<LaundryTab>('bookings');
  const [shopId, setShopId] = useState<string | null>(null);
  const [bookings, setBookings] = useState<LaundryBooking[]>([]);
  const [services, setServices] = useState<LaundryService[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // Add service form state
  const [serviceName, setServiceName] = useState('');
  const [servicePrice, setServicePrice] = useState('');
  const [serviceCategory, setServiceCategory] = useState<LaundryCategory>('wash_fold');
  const [serviceUnit, setServiceUnit] = useState<LaundryUnitType>('kg');
  const [serviceImageUrl, setServiceImageUrl] = useState('');
  const [creatingService, setCreatingService] = useState(false);

  // Intake & Weighing modal state
  const [intakeBooking, setIntakeBooking] = useState<LaundryBooking | null>(null);
  const [intakeWeightKg, setIntakeWeightKg] = useState('');
  const [intakeTagCode, setIntakeTagCode] = useState('');
  const [intakeAdjustedTotal, setIntakeAdjustedTotal] = useState('');
  const [intakePhotoInput, setIntakePhotoInput] = useState('');
  const [intakePhotoUrls, setIntakePhotoUrls] = useState<string[]>([]);
  const [intakeStage, setIntakeStage] = useState<LaundryProcessingStage | null>(null);
  const [intakeStainNotes, setIntakeStainNotes] = useState('');
  const [intakeCarePreference, setIntakeCarePreference] = useState<LaundryCarePreference>('fold');
  const [submittingIntake, setSubmittingIntake] = useState(false);

  const resolveShopId = useCallback(async () => {
    if (shopId) return shopId;
    const me = identity ?? (await refreshIdentity());
    const membership = me?.merchantMemberships[0] as
      { storeId?: string; merchantAccountId?: string; merchantId?: string } | undefined;
    let sid = membership?.storeId ?? null;
    if (!sid) {
      const accountId = membership?.merchantAccountId ?? membership?.merchantId;
      if (accountId) {
        const stores = await mobileMerchantApi.request<Array<{ id: string }>>(
          `/merchants/${accountId}/stores`,
        );
        sid = stores[0]?.id ?? null;
      }
    }
    setShopId(sid);
    return sid;
  }, [identity, refreshIdentity, shopId]);

  const loadLaundryData = useCallback(async () => {
    setLoadError(null);
    try {
      const sid = await resolveShopId();
      if (!sid) {
        setBookings([]);
        setServices([]);
        return;
      }
      const [bookingRows, serviceRows] = await Promise.all([
        mobileMerchantApi.request<LaundryBooking[]>(`/laundry/stores/${sid}/bookings`),
        mobileMerchantApi.request<LaundryService[]>(`/laundry/shops/${sid}/services`),
      ]);
      setBookings(bookingRows);
      setServices(serviceRows);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load laundry data';
      setLoadError(message);
      showToast({ title: 'Laundry unavailable', description: message, tone: 'danger' });
    }
  }, [resolveShopId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadLaundryData().finally(() => setLoading(false));
  }, [loadLaundryData]);

  const { status: streamStatus } = useMerchantEventsStream({
    enabled: Boolean(shopId),
    entityTypes: ['laundry'],
    onEvent: () => {
      void loadLaundryData();
    },
    onReconnect: () => {
      void loadLaundryData();
    },
  });

  useLivePolling(loadLaundryData, 20_000, Boolean(shopId) && streamStatus !== 'connected');

  const {
    pendingCount: outboxPendingCount,
    failedCount: outboxFailedCount,
    isReplaying: outboxReplaying,
    replayNow,
  } = useOfflineOutbox((replayedCount) => {
    showToast({
      title: 'Offline laundry updates synced',
      description: `Replayed ${replayedCount} queued update${replayedCount === 1 ? '' : 's'}.`,
      tone: 'success',
    });
    void loadLaundryData();
  });

  const updateBookingStatus = async (
    bookingId: string,
    status: string,
    processingStage?: LaundryProcessingStage,
  ) => {
    setUpdatingId(bookingId);
    try {
      const payload = processingStage ? { status, processingStage } : { status };
      const result = await executeOrQueueTransition<LaundryBooking>({
        entityType: 'laundry_status',
        entityId: bookingId,
        endpoint: `/laundry/bookings/${bookingId}/status`,
        method: 'PATCH',
        body: payload,
      });

      if (result.queued) {
        setBookings((prev) =>
          prev.map((item) =>
            item.id === bookingId
              ? {
                  ...item,
                  status,
                  ...(processingStage ? { processingStage } : {}),
                }
              : item,
          ),
        );
        showToast({
          title: 'Queued offline',
          description: `Stage change to ${processingStage ?? status} will sync automatically when online.`,
          tone: 'info',
        });
        return;
      }

      showToast({
        title: `Booking updated to ${(processingStage ?? status).replaceAll('_', ' ')}`,
        tone: 'success',
      });
      await loadLaundryData();
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to update booking status',
        tone: 'danger',
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const openIntakeModal = (booking: LaundryBooking) => {
    setIntakeBooking(booking);
    setIntakeWeightKg(
      booking.actualWeightKg !== undefined && booking.actualWeightKg !== null
        ? String(booking.actualWeightKg)
        : '',
    );
    setIntakeTagCode(booking.garmentTagCode ?? '');
    const initialTotal = booking.adjustedTotalAmount ?? booking.totalAmount;
    setIntakeAdjustedTotal(
      initialTotal !== undefined && initialTotal !== null ? String(initialTotal) : '',
    );
    setIntakePhotoInput('');
    setIntakePhotoUrls(
      Array.isArray(booking.inspectionPhotoUrls) ? booking.inspectionPhotoUrls : [],
    );
    setIntakeStage(booking.processingStage ?? 'washing');
    setIntakeStainNotes(booking.stainNotes ?? '');
    const pref = booking.carePreference;
    setIntakeCarePreference(
      pref === 'hang' || pref === 'starch' || pref === 'delicate' ? pref : 'fold',
    );
  };

  const handleAddIntakePhotoUrl = () => {
    const trimmed = intakePhotoInput.trim();
    if (!trimmed) return;
    if (!/^https?:\/\/\S+$/i.test(trimmed)) {
      showToast({
        title: 'Invalid photo URL',
        description: 'Enter a valid http:// or https:// image proof URL.',
        tone: 'warning',
      });
      return;
    }
    if (intakePhotoUrls.length >= 20) {
      showToast({
        title: 'Photo limit reached',
        description: 'Maximum 20 inspection photos per booking.',
        tone: 'warning',
      });
      return;
    }
    if (!intakePhotoUrls.includes(trimmed)) {
      setIntakePhotoUrls((prev) => [...prev, trimmed]);
    }
    setIntakePhotoInput('');
  };

  const handleSubmitIntake = async () => {
    if (!intakeBooking) return;
    const body: {
      actualWeightKg?: number;
      adjustedTotalAmount?: number;
      garmentTagCode?: string;
      inspectionPhotoUrls?: string[];
      processingStage?: LaundryProcessingStage;
      stainNotes?: string;
      carePreference?: LaundryCarePreference;
    } = {};

    const weightText = intakeWeightKg.trim();
    if (weightText) {
      const parsedWeight = Number.parseFloat(weightText);
      if (!Number.isFinite(parsedWeight) || parsedWeight <= 0 || parsedWeight > 500) {
        showToast({
          title: 'Invalid weight',
          description: 'Actual weight must be between 0.01 and 500 kg.',
          tone: 'warning',
        });
        return;
      }
      body.actualWeightKg = parsedWeight;
    }

    const totalText = intakeAdjustedTotal.trim();
    if (totalText) {
      const parsedTotal = Number.parseFloat(totalText);
      if (!Number.isFinite(parsedTotal) || parsedTotal < 0 || parsedTotal > 1_000_000) {
        showToast({
          title: 'Invalid adjusted total',
          description: 'Adjusted total must be 0 or greater.',
          tone: 'warning',
        });
        return;
      }
      body.adjustedTotalAmount = parsedTotal;
    }

    const tagText = intakeTagCode.trim();
    if (tagText) {
      body.garmentTagCode = tagText.slice(0, 64);
    }

    if (intakePhotoUrls.length > 0) {
      body.inspectionPhotoUrls = intakePhotoUrls;
    }

    if (intakeStage) {
      body.processingStage = intakeStage;
    }

    const trimmedStainNotes = intakeStainNotes.trim();
    if (trimmedStainNotes) {
      body.stainNotes = trimmedStainNotes.slice(0, 500);
    }

    if (intakeCarePreference) {
      body.carePreference = intakeCarePreference;
    }

    if (
      body.actualWeightKg === undefined &&
      body.adjustedTotalAmount === undefined &&
      body.garmentTagCode === undefined &&
      body.inspectionPhotoUrls === undefined &&
      body.processingStage === undefined &&
      body.stainNotes === undefined &&
      body.carePreference === undefined
    ) {
      showToast({
        title: 'Intake details required',
        description: 'Provide weight, garment tag, adjusted total, or proof photo.',
        tone: 'warning',
      });
      return;
    }

    setSubmittingIntake(true);
    try {
      const result = await executeOrQueueTransition<LaundryBooking>({
        entityType: 'laundry_intake',
        entityId: intakeBooking.id,
        endpoint: `/laundry/bookings/${intakeBooking.id}/intake`,
        method: 'PATCH',
        body,
      });

      if (result.queued) {
        setBookings((prev) =>
          prev.map((item) =>
            item.id === intakeBooking.id
              ? {
                  ...item,
                  ...(body.actualWeightKg !== undefined
                    ? { actualWeightKg: body.actualWeightKg.toFixed(2) }
                    : {}),
                  ...(body.adjustedTotalAmount !== undefined
                    ? { adjustedTotalAmount: body.adjustedTotalAmount.toFixed(2) }
                    : {}),
                  ...(body.garmentTagCode !== undefined
                    ? { garmentTagCode: body.garmentTagCode }
                    : {}),
                  ...(body.inspectionPhotoUrls !== undefined
                    ? { inspectionPhotoUrls: body.inspectionPhotoUrls }
                    : {}),
                  ...(body.processingStage !== undefined
                    ? { processingStage: body.processingStage }
                    : {}),
                  ...(body.stainNotes !== undefined ? { stainNotes: body.stainNotes } : {}),
                  ...(body.carePreference !== undefined
                    ? { carePreference: body.carePreference }
                    : {}),
                  status: item.status === 'picked_up' ? 'processing' : item.status,
                }
              : item,
          ),
        );
        setIntakeBooking(null);
        showToast({
          title: 'Intake queued offline',
          description: 'Intake & weighing details will sync automatically when online.',
          tone: 'info',
        });
        return;
      }

      setIntakeBooking(null);
      showToast({ title: 'Intake & weighing saved', tone: 'success' });
      await loadLaundryData();
    } catch (err) {
      showToast({
        title: 'Intake failed',
        description: err instanceof Error ? err.message : 'Unable to save intake details',
        tone: 'danger',
      });
    } finally {
      setSubmittingIntake(false);
    }
  };

  const handleCreateService = async () => {
    if (!shopId || !serviceName.trim()) return;
    const parsedPrice = Number.parseFloat(servicePrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      showToast({
        title: 'Invalid price',
        description: 'Enter a positive service price.',
        tone: 'warning',
      });
      return;
    }
    const imageUrl = serviceImageUrl.trim() || 'https://cdn.allgo.app/laundry-service.png';

    setCreatingService(true);
    try {
      await mobileMerchantApi.request('/laundry/services', {
        method: 'POST',
        body: JSON.stringify({
          storeId: shopId,
          name: serviceName.trim(),
          category: serviceCategory,
          unitType: serviceUnit,
          price: parsedPrice,
          imageUrl,
          estimatedHours: 24,
          isAvailable: true,
        }),
      });
      setServiceName('');
      setServicePrice('');
      setServiceImageUrl('');
      showToast({ title: 'Laundry service added', tone: 'success' });
      await loadLaundryData();
    } catch (err) {
      showToast({
        title: 'Create failed',
        description: err instanceof Error ? err.message : 'Unable to add laundry service',
        tone: 'danger',
      });
    } finally {
      setCreatingService(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadError && bookings.length === 0 && services.length === 0) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Laundry unavailable"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadLaundryData().finally(() => setLoading(false));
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
    <>
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 p-4 pb-10"
        refreshControl={
          <AppRefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              try {
                await loadLaundryData();
              } finally {
                setRefreshing(false);
              }
            }}
          />
        }
      >
        <BrandHeader
          roleLabel="Laundry Hub"
          subtitle="INTAKE, WEIGHING & STAGE PIPELINE"
          rightSlot={
            <Chip
              size="sm"
              variant="soft"
              color={streamStatus === 'connected' ? 'success' : 'warning'}
            >
              <Chip.Label>{streamStatus === 'connected' ? 'Live' : 'Syncing'}</Chip.Label>
            </Chip>
          }
        />

        {outboxPendingCount > 0 || outboxFailedCount > 0 ? (
          <Card className="flex-row items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-3">
            <View className="flex-1 gap-0.5">
              <Text className="text-xs font-bold text-foreground">
                {outboxPendingCount > 0
                  ? `${outboxPendingCount} offline update${outboxPendingCount === 1 ? '' : 's'} queued`
                  : `${outboxFailedCount} update${outboxFailedCount === 1 ? '' : 's'} failed to sync`}
              </Text>
              <Text className="text-[11px] text-muted">
                Queued updates replay automatically with idempotency protection on reconnect.
              </Text>
            </View>
            {outboxPendingCount > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                isDisabled={outboxReplaying}
                onPress={() => void replayNow()}
              >
                <Button.Label>{outboxReplaying ? 'Syncing…' : 'Sync Now'}</Button.Label>
              </Button>
            ) : null}
          </Card>
        ) : null}

        <SegmentedControl
          options={[
            { label: `Bookings (${bookings.length})`, value: 'bookings' },
            { label: `Services (${services.length})`, value: 'services' },
          ]}
          value={activeTab}
          onChange={(value) => setActiveTab(value as LaundryTab)}
        />

        {activeTab === 'bookings' ? (
          bookings.length === 0 ? (
            <AppEmptyState
              title="No laundry bookings"
              description="Incoming laundry pickup and wash bookings will appear here."
            />
          ) : (
            <View className="gap-3">
              {bookings.map((booking) => {
                const nextAction = getNextStageAction(booking);
                const isBusy = updatingId === booking.id;
                const canIntake = !TERMINAL_BOOKING_STATUSES.has(booking.status);
                const completedStages = getCompletedStageCount(booking);
                const effectiveTotal = booking.adjustedTotalAmount ?? booking.totalAmount;
                const photoCount = Array.isArray(booking.inspectionPhotoUrls)
                  ? booking.inspectionPhotoUrls.length
                  : 0;

                return (
                  <Card
                    key={booking.id}
                    className="gap-3 rounded-3xl border border-border bg-surface p-4"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-1 gap-0.5">
                        <Text className="text-base font-bold text-foreground">
                          Booking #{booking.id.slice(0, 8).toUpperCase()}
                        </Text>
                        {booking.garmentTagCode ? (
                          <Text className="text-xs font-semibold text-accent">
                            Tag: {booking.garmentTagCode}
                          </Text>
                        ) : null}
                      </View>
                      <View className="items-end gap-1">
                        <View className="flex-row items-center gap-1.5">
                          {booking.isExpress ? (
                            <Chip size="sm" variant="soft" color="warning">
                              <Chip.Label>Express</Chip.Label>
                            </Chip>
                          ) : null}
                          <Chip size="sm" variant="soft">
                            <Chip.Label className="capitalize">
                              {booking.status.replaceAll('_', ' ')}
                            </Chip.Label>
                          </Chip>
                        </View>
                        {booking.processingStage ? (
                          <Text className="text-[11px] font-semibold text-muted uppercase">
                            Stage: {booking.processingStage}
                          </Text>
                        ) : null}
                      </View>
                    </View>

                    <View className="gap-1">
                      {booking.pickupDate || booking.pickupSlot ? (
                        <Text className="text-xs text-muted">
                          Pickup:{' '}
                          {[booking.pickupDate, booking.pickupSlot].filter(Boolean).join(' · ')}
                        </Text>
                      ) : null}
                      {booking.deliveryDate || booking.deliverySlot ? (
                        <Text className="text-xs text-muted">
                          Delivery:{' '}
                          {[booking.deliveryDate, booking.deliverySlot].filter(Boolean).join(' · ')}
                        </Text>
                      ) : null}
                      {booking.pickupAddress ? (
                        <Text className="text-xs text-muted" numberOfLines={2}>
                          Address: {booking.pickupAddress}
                        </Text>
                      ) : null}
                      {booking.instructions ? (
                        <Text className="text-xs text-foreground">
                          Notes: {booking.instructions}
                        </Text>
                      ) : null}
                      {booking.carePreference ? (
                        <Text className="text-xs text-muted capitalize">
                          Care Preference: {booking.carePreference}
                        </Text>
                      ) : null}
                      {booking.stainNotes ? (
                        <Text className="text-xs text-foreground">
                          Stain Notes: {booking.stainNotes}
                        </Text>
                      ) : null}
                      {booking.intakeApprovalStatus &&
                      booking.intakeApprovalStatus !== 'not_required' ? (
                        <Text className="text-xs font-semibold text-accent capitalize">
                          Delta Approval: {booking.intakeApprovalStatus.replaceAll('_', ' ')}
                          {booking.deltaAmount ? ` (₹${booking.deltaAmount})` : ''}
                        </Text>
                      ) : null}
                    </View>

                    <View className="flex-row flex-wrap gap-2 rounded-2xl bg-surface-secondary p-2.5">
                      {effectiveTotal !== undefined && effectiveTotal !== null ? (
                        <Text className="text-xs font-semibold text-foreground">
                          Total: ₹{effectiveTotal}
                          {booking.adjustedTotalAmount ? ' (Adjusted)' : ''}
                        </Text>
                      ) : null}
                      {booking.actualWeightKg !== undefined && booking.actualWeightKg !== null ? (
                        <Text className="text-xs font-semibold text-foreground">
                          · {booking.actualWeightKg} kg
                        </Text>
                      ) : null}
                      {photoCount > 0 ? (
                        <Text className="text-xs text-muted">
                          · {photoCount} inspection photo{photoCount === 1 ? '' : 's'}
                        </Text>
                      ) : null}
                    </View>

                    {!TERMINAL_BOOKING_STATUSES.has(booking.status) ? (
                      <View className="flex-row gap-1.5">
                        {STAGE_STEPS.map((stage, index) => {
                          const isDone = index < completedStages;
                          return (
                            <View
                              key={stage.key}
                              className={`flex-1 items-center rounded-xl py-1.5 ${
                                isDone ? 'bg-accent/15' : 'bg-surface-secondary'
                              }`}
                            >
                              <Text
                                className={`text-[10px] font-semibold ${
                                  isDone ? 'text-accent' : 'text-muted'
                                }`}
                              >
                                {stage.label}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}

                    {booking.status === 'booking_placed' ? (
                      <View className="flex-row gap-2">
                        <Button
                          className="flex-1"
                          isDisabled={isBusy}
                          onPress={() => void updateBookingStatus(booking.id, 'accepted')}
                        >
                          <Button.Label>Accept</Button.Label>
                        </Button>
                        <Button
                          className="flex-1"
                          variant="danger-soft"
                          isDisabled={isBusy}
                          onPress={() => void updateBookingStatus(booking.id, 'rejected')}
                        >
                          <Button.Label>Reject</Button.Label>
                        </Button>
                      </View>
                    ) : (
                      <View className="flex-row gap-2">
                        {canIntake ? (
                          <Button
                            className="flex-1"
                            variant="secondary"
                            isDisabled={isBusy}
                            onPress={() => openIntakeModal(booking)}
                          >
                            <Button.Label>
                              {booking.actualWeightKg || booking.garmentTagCode
                                ? 'Edit Intake'
                                : 'Intake & Weigh'}
                            </Button.Label>
                          </Button>
                        ) : null}
                        {nextAction ? (
                          <Button
                            className="flex-1"
                            isDisabled={isBusy}
                            onPress={() =>
                              void updateBookingStatus(
                                booking.id,
                                nextAction.status,
                                nextAction.processingStage,
                              )
                            }
                          >
                            <Button.Label>{nextAction.label}</Button.Label>
                          </Button>
                        ) : null}
                      </View>
                    )}

                    {booking.status === 'ready' ? (
                      <Text className="text-xs font-medium text-success">
                        Ready for delivery — awaiting rider pickup.
                      </Text>
                    ) : null}
                  </Card>
                );
              })}
            </View>
          )
        ) : (
          <View className="gap-4">
            <Card className="gap-3 rounded-3xl border border-border bg-surface p-4">
              <Text className="text-base font-bold text-foreground">Add Laundry Service</Text>
              <Input
                value={serviceName}
                onChangeText={setServiceName}
                placeholder="Service name (e.g. Wash & Fold)"
              />
              <View className="flex-row flex-wrap gap-1.5">
                {CATEGORY_OPTIONS.map((option) => {
                  const selected = serviceCategory === option.value;
                  return (
                    <Chip
                      key={option.value}
                      size="sm"
                      variant={selected ? 'primary' : 'secondary'}
                      color={selected ? 'accent' : 'default'}
                      onPress={() => setServiceCategory(option.value)}
                    >
                      <Chip.Label>{option.label}</Chip.Label>
                    </Chip>
                  );
                })}
              </View>
              <View className="flex-row gap-1.5">
                {UNIT_OPTIONS.map((option) => {
                  const selected = serviceUnit === option.value;
                  return (
                    <Chip
                      key={option.value}
                      size="sm"
                      variant={selected ? 'primary' : 'secondary'}
                      color={selected ? 'accent' : 'default'}
                      onPress={() => setServiceUnit(option.value)}
                    >
                      <Chip.Label>{option.label}</Chip.Label>
                    </Chip>
                  );
                })}
              </View>
              <Input
                value={servicePrice}
                onChangeText={setServicePrice}
                placeholder={`Price per ${serviceUnit} (INR)`}
                keyboardType="decimal-pad"
              />
              <Input
                value={serviceImageUrl}
                onChangeText={setServiceImageUrl}
                placeholder="Service image URL (https://...)"
                autoCapitalize="none"
                keyboardType="url"
              />
              <Button
                isDisabled={creatingService || !serviceName.trim() || !shopId}
                onPress={() => void handleCreateService()}
              >
                <Button.Label>{creatingService ? 'Adding…' : 'Add Service'}</Button.Label>
              </Button>
            </Card>

            {services.length === 0 ? (
              <AppEmptyState
                title="No laundry services"
                description="Add your wash, dry-clean, or ironing services above."
              />
            ) : (
              <View className="gap-3">
                {services.map((service) => {
                  const displayPrice =
                    service.price ?? service.pricePerKg ?? service.pricePerItem ?? null;
                  const displayUnit = service.unitType ?? 'kg';
                  return (
                    <Card
                      key={service.id}
                      className="flex-row items-center justify-between rounded-3xl border border-border bg-surface p-4"
                    >
                      <View className="flex-1 gap-0.5">
                        <Text className="text-sm font-bold text-foreground">{service.name}</Text>
                        {displayPrice !== null ? (
                          <Text className="text-xs text-muted">
                            ₹{displayPrice} / {displayUnit}
                          </Text>
                        ) : null}
                      </View>
                      <Chip size="sm" variant="soft">
                        <Chip.Label>
                          {service.isAvailable === false ? 'Paused' : 'Active'}
                        </Chip.Label>
                      </Chip>
                    </Card>
                  );
                })}
              </View>
            )}
          </View>
        )}
      </ScrollView>

      <BottomSheet
        visible={Boolean(intakeBooking)}
        title={
          intakeBooking
            ? `Intake & Weighing · #${intakeBooking.id.slice(0, 8).toUpperCase()}`
            : 'Intake & Weighing'
        }
        onClose={() => {
          if (!submittingIntake) {
            setIntakeBooking(null);
          }
        }}
      >
        <ScrollView className="max-h-[460px]" contentContainerClassName="gap-3 pb-2">
          <View className="gap-1">
            <Text className="text-xs font-semibold text-muted">Actual Weight (kg)</Text>
            <Input
              value={intakeWeightKg}
              onChangeText={setIntakeWeightKg}
              placeholder="e.g. 4.50"
              keyboardType="decimal-pad"
              accessibilityLabel="Actual weight in kilograms"
            />
          </View>

          <View className="gap-1">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold text-muted">Garment Tag Code</Text>
              {intakeBooking ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() =>
                    setIntakeTagCode(`TAG-${intakeBooking.id.slice(0, 6).toUpperCase()}`)
                  }
                >
                  <Button.Label>Auto-tag</Button.Label>
                </Button>
              ) : null}
            </View>
            <Input
              value={intakeTagCode}
              onChangeText={setIntakeTagCode}
              placeholder="e.g. TAG-1042"
              autoCapitalize="characters"
              accessibilityLabel="Garment tag code"
            />
          </View>

          <View className="gap-1">
            <Text className="text-xs font-semibold text-muted">Adjusted Total (INR)</Text>
            <Input
              value={intakeAdjustedTotal}
              onChangeText={setIntakeAdjustedTotal}
              placeholder="e.g. 420.00"
              keyboardType="decimal-pad"
              accessibilityLabel="Adjusted total amount"
            />
          </View>

          <View className="gap-1.5">
            <Text className="text-xs font-semibold text-muted">
              Stain / Damage Proof Photo URLs ({intakePhotoUrls.length}/20)
            </Text>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Input
                  value={intakePhotoInput}
                  onChangeText={setIntakePhotoInput}
                  placeholder="https://..."
                  autoCapitalize="none"
                  keyboardType="url"
                  accessibilityLabel="Inspection photo URL"
                />
              </View>
              <Button size="sm" variant="secondary" onPress={handleAddIntakePhotoUrl}>
                <Button.Label>Add</Button.Label>
              </Button>
            </View>
            {intakePhotoUrls.length > 0 ? (
              <View className="gap-1.5">
                {intakePhotoUrls.map((url) => (
                  <View
                    key={url}
                    className="flex-row items-center justify-between gap-2 rounded-xl bg-surface-secondary px-3 py-2"
                  >
                    <Text className="flex-1 text-xs text-foreground" numberOfLines={1}>
                      {url}
                    </Text>
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() =>
                        setIntakePhotoUrls((prev) => prev.filter((item) => item !== url))
                      }
                    >
                      <Button.Label>Remove</Button.Label>
                    </Button>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          <View className="gap-1.5">
            <Text className="text-xs font-semibold text-muted">Care Preference</Text>
            <View className="flex-row flex-wrap gap-1.5">
              {CARE_PREFERENCE_OPTIONS.map((option) => {
                const selected = intakeCarePreference === option.value;
                return (
                  <Chip
                    key={option.value}
                    size="sm"
                    variant={selected ? 'primary' : 'secondary'}
                    color={selected ? 'accent' : 'default'}
                    onPress={() => setIntakeCarePreference(option.value)}
                  >
                    <Chip.Label>{option.label}</Chip.Label>
                  </Chip>
                );
              })}
            </View>
          </View>

          <View className="gap-1">
            <Text className="text-xs font-semibold text-muted">Stain &amp; Damage Notes</Text>
            <Input
              value={intakeStainNotes}
              onChangeText={setIntakeStainNotes}
              placeholder="e.g. Collar ink stain, delicate embroidery"
              accessibilityLabel="Stain and damage notes"
            />
          </View>

          <View className="gap-1.5">
            <Text className="text-xs font-semibold text-muted">Processing Stage</Text>
            <View className="flex-row flex-wrap gap-1.5">
              {(['washing', 'ironing', 'ready'] as const).map((stage) => {
                const selected = intakeStage === stage;
                return (
                  <Chip
                    key={stage}
                    size="sm"
                    variant={selected ? 'primary' : 'secondary'}
                    color={selected ? 'accent' : 'default'}
                    onPress={() => setIntakeStage(selected ? null : stage)}
                  >
                    <Chip.Label className="capitalize">{stage}</Chip.Label>
                  </Chip>
                );
              })}
            </View>
          </View>

          <View className="flex-row gap-2 pt-2">
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              isDisabled={submittingIntake}
              onPress={() => setIntakeBooking(null)}
            >
              <Button.Label>Cancel</Button.Label>
            </Button>
            <Button
              size="sm"
              className="flex-1"
              isDisabled={submittingIntake}
              onPress={() => void handleSubmitIntake()}
            >
              <Button.Label>{submittingIntake ? 'Saving…' : 'Save Intake'}</Button.Label>
            </Button>
          </View>
        </ScrollView>
      </BottomSheet>
    </>
  );
}
