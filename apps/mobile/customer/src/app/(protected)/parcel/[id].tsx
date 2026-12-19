import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Card, Input } from 'heroui-native';
import type {
  SharedFareRow,
  SharedInvoiceData,
  SharedIssueClaimValues,
  SharedReviewExtras,
  SharedStopPoint,
} from '@org/app-core';
import type { OrderStatus } from '@org/constants';
import {
  AppEmptyState,
  DriverInfoCard,
  InvoiceReceiptCard,
  IssueClaimSheet,
  MapPreview,
  OrderStatusTimeline,
  PARCEL_TIMELINE_STEPS,
  PriceSummary,
  ProofOfDeliveryForm,
  ReviewForm,
  SkeletonCard,
  StatusBadge,
  useLivePolling,
  useToast,
  type ProofOfDeliveryValues,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

interface ParcelStopRow {
  id: string;
  stopType: string;
  sequence: number;
  addressLabel: string;
  latitude: number;
  longitude: number;
  status: string;
}

interface ParcelDetail {
  id: string;
  status: string;
  rtoStatus?: string | null;
  rtoFee?: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  pickupLatitude: number;
  pickupLongitude: number;
  dropoffLatitude: number;
  dropoffLongitude: number;
  estimatedDistanceKm?: number;
  feeAmount: string | null;
  helperFee?: string | null;
  insuranceFee?: string | null;
  helperCount?: number;
  goodsCategory?: string | null;
  isFragile?: boolean;
  payerRole?: string | null;
  publicTrackingToken?: string | null;
  pickupProofUrl?: string | null;
  customerRating?: number | null;
  customerReview?: string | null;
  scheduledAt?: string | null;
  currency: string;
  stops?: ParcelStopRow[];
  driver?: { name: string; latitude: number | null; longitude: number | null } | null;
}

const CANCELLABLE_PARCEL_STATUSES = new Set(['pending_assignment', 'offered', 'accepted']);
const RTO_ELIGIBLE_STATUSES = new Set(['picked_up', 'arrived_at_customer', 'failed']);

const PARCEL_ISSUE_REASONS = [
  'Package Damaged',
  'Missing Item',
  'Driver Delay',
  'Wrong Dropoff',
  'RTO Dispute',
  'Billing Issue',
];

const PARCEL_REVIEW_TAGS = [
  'On Time',
  'Careful Handling',
  'Polite Partner',
  'Smooth Handover',
  'Great Packaging',
];

function resolveParcelTimelineKey(status: string, rtoStatus?: string | null): string {
  if (
    rtoStatus === 'rto_initiated' ||
    rtoStatus === 'rto_in_transit' ||
    rtoStatus === 'rto_completed'
  ) {
    return 'rto';
  }
  switch (status) {
    case 'pending_assignment':
    case 'offered':
      return 'confirmed';
    case 'accepted':
    case 'arrived_at_merchant':
      return 'partner_assigned';
    case 'picked_up':
      return 'picked_up';
    case 'arrived_at_customer':
      return 'in_transit';
    case 'delivered':
      return 'delivered';
    default:
      return 'confirmed';
  }
}

async function openExternalMapPoint(
  latitude: number,
  longitude: number,
  label: string,
): Promise<void> {
  const coords = `${latitude},${longitude}`;
  const encodedLabel = encodeURIComponent(label);
  const primaryUrl = Platform.select({
    ios: `maps:0,0?q=${encodedLabel}@${coords}`,
    android: `geo:${coords}?q=${coords}(${encodedLabel})`,
    default: `https://maps.google.com/?q=${coords}`,
  });
  const fallbackUrl =
    Platform.OS === 'ios'
      ? `https://maps.apple.com/?ll=${coords}&q=${encodedLabel}`
      : `https://maps.google.com/?q=${coords}`;

  try {
    await Linking.openURL(primaryUrl);
  } catch {
    await Linking.openURL(fallbackUrl);
  }
}

export default function ParcelTrackingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { showToast } = useToast();
  const [parcel, setParcel] = useState<ParcelDetail | null>(null);
  const [invoice, setInvoice] = useState<SharedInvoiceData | null>(null);
  const [gstinInput, setGstinInput] = useState('');
  const [loadingInvoice, setLoadingInvoice] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [triggeringRto, setTriggeringRto] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [showPodForm, setShowPodForm] = useState(false);
  const [issueSheetOpen, setIssueSheetOpen] = useState(false);
  const [submittingIssue, setSubmittingIssue] = useState(false);
  const [submittingRating, setSubmittingRating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInvoice = useCallback(
    async (parcelId: string, gstin?: string) => {
      setLoadingInvoice(true);
      try {
        const query = gstin?.trim() ? `?gstin=${encodeURIComponent(gstin.trim())}` : '';
        const inv = await mobileCustomerApi.request<SharedInvoiceData>(
          `/parcels/${encodeURIComponent(parcelId)}/invoice${query}`,
        );
        setInvoice(inv);
      } catch (err) {
        if (gstin?.trim()) {
          showToast({
            title: 'Invoice error',
            description: err instanceof Error ? err.message : 'Invalid GSTIN or invoice error',
            tone: 'danger',
          });
        }
      } finally {
        setLoadingInvoice(false);
      }
    },
    [showToast],
  );

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const detail = await mobileCustomerApi.request<ParcelDetail>(`/parcels/${id}`);
      setParcel(detail);
      void loadInvoice(detail.id, gstinInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load parcel');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [gstinInput, id, loadInvoice]);

  useEffect(() => {
    void load();
  }, [load]);

  useLivePolling(
    load,
    6000,
    Boolean(
      parcel &&
      !['delivered', 'cancelled', 'failed'].includes(parcel.status) &&
      parcel.rtoStatus !== 'rto_completed',
    ),
  );

  const mapStops = useMemo<SharedStopPoint[]>(() => {
    if (!parcel) return [];
    if (parcel.stops && parcel.stops.length > 0) {
      return parcel.stops.map((s) => ({
        id: s.id,
        label: s.addressLabel,
        latitude: s.latitude,
        longitude: s.longitude,
        sequence: s.sequence,
        kind: s.stopType === 'pickup' ? 'pickup' : 'dropoff',
      }));
    }
    return [
      {
        id: 'pickup',
        label: parcel.pickupAddress,
        latitude: parcel.pickupLatitude,
        longitude: parcel.pickupLongitude,
        sequence: 1,
        kind: 'pickup',
      },
      {
        id: 'dropoff',
        label: parcel.dropoffAddress,
        latitude: parcel.dropoffLatitude,
        longitude: parcel.dropoffLongitude,
        sequence: 2,
        kind: 'dropoff',
      },
    ];
  }, [parcel]);

  const fareRows = useMemo<SharedFareRow[]>(() => {
    if (invoice?.rows?.length) {
      return invoice.rows;
    }
    if (!parcel) return [];
    const total = Number.parseFloat(parcel.feeAmount ?? '0') || 0;
    const helper = Number.parseFloat(parcel.helperFee ?? '0') || 0;
    const insurance = Number.parseFloat(parcel.insuranceFee ?? '0') || 0;
    const rto = Number.parseFloat(parcel.rtoFee ?? '0') || 0;
    const rows: SharedFareRow[] = [];
    if (helper > 0) {
      rows.push({ key: 'helper', label: 'Helpers & Floor Handling', amount: helper, tone: 'fee' });
    }
    if (insurance > 0) {
      rows.push({ key: 'insurance', label: 'Transit Insurance', amount: insurance, tone: 'fee' });
    }
    if (rto > 0) {
      rows.push({ key: 'rto', label: 'Return-To-Origin (RTO)', amount: rto, tone: 'fee' });
    }
    if (rows.length === 0 && total > 0) {
      rows.push({ key: 'total_fee', label: 'Courier Delivery Fare', amount: total, tone: 'fee' });
    }
    return rows;
  }, [invoice, parcel]);

  const handleCancelParcel = () => {
    if (!parcel) return;
    Alert.alert('Cancel Parcel', 'Are you sure you want to cancel this parcel pickup?', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel Parcel',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setCancelling(true);
            try {
              await mobileCustomerApi.request(`/parcels/${parcel.id}/cancel`, {
                method: 'POST',
              });
              showToast({ title: 'Parcel cancelled', tone: 'info' });
              await load();
            } catch (err) {
              showToast({
                title: 'Cancel failed',
                description: err instanceof Error ? err.message : 'Unable to cancel parcel',
                tone: 'danger',
              });
            } finally {
              setCancelling(false);
            }
          })();
        },
      },
    ]);
  };

  const handleTriggerRto = () => {
    if (!parcel) return;
    Alert.alert(
      'Return to Origin (RTO)',
      'Trigger a Return-to-Origin leg? An additional RTO charge will be added to your invoice.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Trigger RTO',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setTriggeringRto(true);
              try {
                await mobileCustomerApi.request(`/parcels/${parcel.id}/rto`, {
                  method: 'POST',
                  body: JSON.stringify({ reason: 'Customer requested return to origin' }),
                });
                showToast({
                  title: 'RTO initiated',
                  description: 'Partner notified to return parcel to origin.',
                  tone: 'info',
                });
                await load();
              } catch (err) {
                showToast({
                  title: 'RTO failed',
                  description: err instanceof Error ? err.message : 'Unable to trigger RTO',
                  tone: 'danger',
                });
              } finally {
                setTriggeringRto(false);
              }
            })();
          },
        },
      ],
    );
  };

  const handleShareTrackingLink = async () => {
    if (!parcel?.publicTrackingToken) return;
    const path = `/parcels/track/${parcel.publicTrackingToken}`;
    await Share.share({
      message: `Track my AllGo parcel live: ${path}`,
      title: 'Live Parcel Tracking',
    }).catch(() => undefined);
  };

  const handleSubmitProof = async (values: ProofOfDeliveryValues) => {
    if (!parcel) return;
    setSubmittingProof(true);
    const mode =
      parcel.status === 'picked_up' || parcel.status === 'arrived_at_customer'
        ? 'delivery'
        : 'pickup';
    try {
      await mobileCustomerApi.request(`/parcels/${parcel.id}/proof`, {
        method: 'POST',
        body: JSON.stringify({
          mode,
          recipientName: values.recipientName.trim(),
          otpCode: values.otpCode.trim() || undefined,
          notes: values.notes.trim() || undefined,
          photoUrl: values.photoUri ?? undefined,
        }),
      });
      showToast({
        title: `Proof of ${mode} saved`,
        tone: 'success',
      });
      setShowPodForm(false);
      await load();
    } catch (err) {
      showToast({
        title: 'Proof submission failed',
        description: err instanceof Error ? err.message : 'Unable to record handover proof',
        tone: 'danger',
      });
    } finally {
      setSubmittingProof(false);
    }
  };

  const handleSubmitIssue = async (values: SharedIssueClaimValues) => {
    if (!parcel) return;
    setSubmittingIssue(true);
    try {
      const details = [
        `Parcel ID: ${parcel.id}`,
        `Reasons: ${values.reasons.join(', ')}`,
        values.note ? `Notes: ${values.note}` : null,
        values.photoUrls?.length ? `Photos: ${values.photoUrls.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      await mobileCustomerApi.request('/support/tickets', {
        method: 'POST',
        body: JSON.stringify({
          subject: `Parcel #${parcel.id.slice(0, 8).toUpperCase()}: ${values.reasons[0] ?? 'Issue'}`,
          category: 'parcel',
          message: details,
        }),
      });
      showToast({
        title: 'Issue reported',
        description: 'Support ticket created for your parcel.',
        tone: 'success',
      });
      setIssueSheetOpen(false);
    } catch (err) {
      showToast({
        title: 'Failed to submit issue',
        description: err instanceof Error ? err.message : 'Unable to create support ticket',
        tone: 'danger',
      });
    } finally {
      setSubmittingIssue(false);
    }
  };

  const handleSubmitRating = async (
    rating: number,
    comment: string,
    extras?: SharedReviewExtras,
  ) => {
    if (!parcel) return;
    setSubmittingRating(true);
    try {
      await mobileCustomerApi.request(`/parcels/${parcel.id}/rate`, {
        method: 'POST',
        body: JSON.stringify({
          rating,
          tags: extras?.tags,
          review: comment.trim() || undefined,
        }),
      });
      showToast({ title: 'Thanks for rating!', tone: 'success' });
      await load();
    } catch (err) {
      showToast({
        title: 'Rating failed',
        description: err instanceof Error ? err.message : 'Unable to submit rating',
        tone: 'danger',
      });
    } finally {
      setSubmittingRating(false);
    }
  };

  const podMode =
    parcel && (parcel.status === 'picked_up' || parcel.status === 'arrived_at_customer')
      ? 'delivery'
      : 'pickup';

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
        />
      }
    >
      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <AppEmptyState
          title="Unable to load parcel"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void load();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : parcel ? (
        <>
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-xl font-bold text-foreground">Parcel Tracking</Text>
            <StatusBadge kind="delivery" status={parcel.status} />
          </View>

          <View className="gap-1 rounded-2xl border border-border bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">
              {parcel.pickupAddress} → {parcel.dropoffAddress}
            </Text>
            {parcel.goodsCategory || parcel.isFragile ? (
              <Text className="text-xs text-muted">
                {parcel.goodsCategory ?? 'Parcel'}
                {parcel.isFragile ? ' • Fragile' : ''}
                {parcel.payerRole
                  ? ` • ${parcel.payerRole === 'receiver' ? 'Receiver pays' : 'Sender pays'}`
                  : ''}
              </Text>
            ) : null}
            {parcel.scheduledAt ? (
              <Text className="text-xs text-accent">
                Scheduled: {new Date(parcel.scheduledAt).toLocaleString()}
              </Text>
            ) : null}
          </View>

          <OrderStatusTimeline
            status={(parcel.status === 'cancelled' ? 'cancelled' : 'confirmed') as OrderStatus}
            stepDefs={PARCEL_TIMELINE_STEPS}
            currentKey={resolveParcelTimelineKey(parcel.status, parcel.rtoStatus)}
          />

          <MapPreview
            point={{ latitude: parcel.pickupLatitude, longitude: parcel.pickupLongitude }}
            secondaryPoint={{
              latitude: parcel.dropoffLatitude,
              longitude: parcel.dropoffLongitude,
            }}
            label="Pickup"
            secondaryLabel="Drop-off"
            statusLabel={parcel.rtoStatus || parcel.status}
            stops={mapStops}
          />

          {parcel.driver ? <DriverInfoCard name={parcel.driver.name} /> : null}
          {parcel.driver?.latitude !== null &&
          parcel.driver?.latitude !== undefined &&
          parcel.driver.longitude !== null &&
          parcel.driver.longitude !== undefined ? (
            <Button
              variant="secondary"
              className="rounded-full"
              onPress={() => {
                const lat = parcel.driver?.latitude;
                const lng = parcel.driver?.longitude;
                if (typeof lat !== 'number' || typeof lng !== 'number') return;
                void openExternalMapPoint(lat, lng, parcel.driver?.name || 'Driver location').catch(
                  () => {
                    showToast({
                      title: 'Unable to open maps',
                      description: 'No maps application is available on this device.',
                      tone: 'warning',
                    });
                  },
                );
              }}
            >
              <Button.Label>Open driver location in Maps</Button.Label>
            </Button>
          ) : null}

          {parcel.publicTrackingToken &&
          !['delivered', 'cancelled', 'failed'].includes(parcel.status) &&
          parcel.rtoStatus !== 'rto_completed' ? (
            <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
              <Text className="text-xs font-bold tracking-wider text-muted uppercase">
                Public Tracking Link
              </Text>
              <Text className="font-mono text-xs text-foreground" numberOfLines={1}>
                /api/parcels/track/{parcel.publicTrackingToken}
              </Text>
              <Button size="sm" variant="secondary" onPress={() => void handleShareTrackingLink()}>
                <Button.Label>Share Live Tracking Link</Button.Label>
              </Button>
            </Card>
          ) : null}

          <PriceSummary
            summary={{
              subtotal:
                invoice?.rows.filter((r) => r.tone !== 'tax').reduce((s, r) => s + r.amount, 0) ??
                (Number.parseFloat(parcel.feeAmount ?? '0') || 0),
              deliveryFee: 0,
              taxAmount: invoice?.rows.find((r) => r.key === 'gst')?.amount ?? 0,
              discountAmount: 0,
              totalAmount:
                invoice?.totalAmount ??
                (Number.parseFloat(parcel.feeAmount ?? '0') || 0) +
                  (Number.parseFloat(parcel.rtoFee ?? '0') || 0),
            }}
            lines={
              fareRows.length > 0
                ? [{ label: fareRows[0]!.label, amount: fareRows[0]!.amount }]
                : undefined
            }
            rows={fareRows.slice(1)}
            currency={parcel.currency}
          />

          {/* Handover Proof of Pickup / Delivery */}
          {!['cancelled'].includes(parcel.status) ? (
            <View className="gap-2">
              <Button
                variant="secondary"
                className="rounded-full"
                onPress={() => setShowPodForm((prev) => !prev)}
              >
                <Button.Label>
                  {showPodForm
                    ? 'Hide Handover Proof Form'
                    : podMode === 'pickup'
                      ? 'Record Pickup Handover Proof'
                      : 'Record Delivery Handover Proof'}
                </Button.Label>
              </Button>
              {showPodForm ? (
                <ProofOfDeliveryForm
                  mode={podMode}
                  isSubmitting={submittingProof}
                  onSubmit={(values) => void handleSubmitProof(values)}
                />
              ) : null}
            </View>
          ) : null}

          {/* GST Invoice Card */}
          <View className="gap-2 rounded-3xl border border-border bg-surface p-4">
            <Text className="text-xs font-bold tracking-wider text-muted uppercase">
              GST Tax Invoice
            </Text>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Input
                  value={gstinInput}
                  onChangeText={setGstinInput}
                  placeholder="Optional Buyer GSTIN (e.g. 29ABCDE1234F1Z5)"
                  autoCapitalize="characters"
                />
              </View>
              <Button
                size="sm"
                variant="secondary"
                isDisabled={loadingInvoice}
                onPress={() => void loadInvoice(parcel.id, gstinInput)}
              >
                <Button.Label>{loadingInvoice ? 'Loading...' : 'Apply'}</Button.Label>
              </Button>
            </View>
            {invoice ? (
              <InvoiceReceiptCard
                data={invoice}
                onShare={() => {
                  void Share.share({
                    title: `Invoice ${invoice.invoiceNumber}`,
                    message: `AllGo Tax Invoice ${invoice.invoiceNumber}: Total ${invoice.currency} ${invoice.totalAmount.toFixed(2)}`,
                  }).catch(() => undefined);
                }}
              />
            ) : null}
          </View>

          {/* Rating & Review */}
          {(parcel.status === 'delivered' || parcel.rtoStatus === 'rto_completed') &&
          (parcel.customerRating === null || parcel.customerRating === undefined) ? (
            <ReviewForm
              tags={PARCEL_REVIEW_TAGS}
              isSubmitting={submittingRating}
              onSubmit={(rating, comment, extras) =>
                void handleSubmitRating(rating, comment, extras)
              }
            />
          ) : parcel.customerRating !== null && parcel.customerRating !== undefined ? (
            <View className="gap-1 rounded-3xl border border-border bg-surface p-4">
              <Text className="text-xs font-bold tracking-wider text-muted uppercase">
                Your Rating
              </Text>
              <Text className="text-sm font-bold text-foreground">
                {parcel.customerRating} / 5 ★
              </Text>
              {parcel.customerReview ? (
                <Text className="text-xs text-muted">{parcel.customerReview}</Text>
              ) : null}
            </View>
          ) : null}

          {/* Actions: RTO, Issue Claim, Cancel */}
          <View className="gap-2">
            {RTO_ELIGIBLE_STATUSES.has(parcel.status) && !parcel.rtoStatus ? (
              <Button
                variant="secondary"
                className="rounded-full"
                isDisabled={triggeringRto}
                onPress={handleTriggerRto}
              >
                <Button.Label>
                  {triggeringRto ? 'Triggering RTO...' : 'Trigger Return-To-Origin (RTO)'}
                </Button.Label>
              </Button>
            ) : null}

            <Button
              variant="secondary"
              className="rounded-full"
              onPress={() => setIssueSheetOpen(true)}
            >
              <Button.Label>Report an Issue / Claim</Button.Label>
            </Button>

            {CANCELLABLE_PARCEL_STATUSES.has(parcel.status) ? (
              <Button
                variant="danger"
                className="rounded-full"
                isDisabled={cancelling}
                onPress={handleCancelParcel}
              >
                <Button.Label>{cancelling ? 'Cancelling...' : 'Cancel Parcel'}</Button.Label>
              </Button>
            ) : null}
          </View>

          <IssueClaimSheet
            visible={issueSheetOpen}
            title="Report Parcel Issue"
            reasons={PARCEL_ISSUE_REASONS}
            isSubmitting={submittingIssue}
            onSubmit={(values) => void handleSubmitIssue(values)}
            onClose={() => setIssueSheetOpen(false)}
          />
        </>
      ) : null}
    </ScrollView>
  );
}
