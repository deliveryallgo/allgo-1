import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  Alert,
  Linking,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button, Input, PressableFeedback } from 'heroui-native';
import type { OrderSummary } from '@org/types';
import {
  AppEmptyState,
  BottomSheet,
  MapPreview,
  BrandHeader,
  DetailScreenSkeleton,
  DriverInfoCard,
  OrderDetailHeader,
  OrderItemsList,
  OrderStatusTimeline,
  PaymentGatewaySheet,
  ReviewForm,
  RideHandoffBanner,
  mobileAppName,
  useLivePolling,
  useToast,
  AppLoader,
  AppRefreshControl,
  type PaymentCheckoutPayload as MobilePaymentCheckoutPayload,
  type PaymentGatewayProvider as MobilePaymentGatewayProvider,
  type PaymentGatewayStatus as MobilePaymentGatewayStatus,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface LiveDriverTelemetry {
  id: string;
  name: string;
  phone?: string | null;
  vehicleType?: string | null;
  vehicleNumber?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  lastHeartbeatAt?: string | null;
}

interface OrderDetail extends OrderSummary {
  deliveryJobId?: string | null;
  deliveryStatus?: string | null;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  storeNameSnapshot?: string | null;
  notes?: string | null;
  packagingFee?: string | number | null;
  deliveryTip?: string | number | null;
  cutleryRequested?: boolean;
  deliveryInstructions?: string[];
  recipientName?: string | null;
  recipientPhone?: string | null;
  rideHandoffEligible?: boolean;
  rideHandoffExpiresAt?: string | null;
  driver?: LiveDriverTelemetry | null;
  items?: Array<{
    id: string;
    catalogItemId?: string | null;
    variantId?: string | null;
    name?: string;
    itemNameSnapshot?: string;
    quantity: number;
    unitPrice: number | string;
  }>;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function estimateDriverEtaMinutes(
  driverLat?: number | null,
  driverLon?: number | null,
  dropLat?: number | null,
  dropLon?: number | null,
): number | null {
  if (
    typeof driverLat !== 'number' ||
    typeof driverLon !== 'number' ||
    typeof dropLat !== 'number' ||
    typeof dropLon !== 'number' ||
    !Number.isFinite(driverLat) ||
    !Number.isFinite(driverLon) ||
    !Number.isFinite(dropLat) ||
    !Number.isFinite(dropLon)
  ) {
    return null;
  }
  const earthKm = 6371;
  const dLat = toRadians(dropLat - driverLat);
  const dLon = toRadians(dropLon - driverLon);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(driverLat)) * Math.cos(toRadians(dropLat)) * Math.sin(dLon / 2) ** 2;
  const distanceKm = earthKm * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  return Math.max(2, Math.round((distanceKm / 22) * 60));
}

function resolveOrderStageSummary(
  status: string,
  deliveryStatus: string | null | undefined,
  etaMinutes: number | null,
): { title: string; subtitle: string } {
  if (deliveryStatus === 'arrived_at_customer') {
    return {
      title: 'Partner arrived at your location',
      subtitle: 'Meet your delivery partner and share your 6-digit handover OTP.',
    };
  }
  switch (status) {
    case 'confirmed':
      return {
        title: 'Order confirmed',
        subtitle: 'Waiting for the restaurant to accept your order.',
      };
    case 'merchant_accepted':
      return {
        title: 'Restaurant accepted',
        subtitle: 'Your order is queued in the kitchen.',
      };
    case 'preparing':
      return {
        title: 'Preparing your food',
        subtitle: 'The kitchen is freshly preparing your order.',
      };
    case 'ready_for_pickup':
      return {
        title: 'Ready for pickup',
        subtitle: 'Packed and waiting for delivery partner pickup.',
      };
    case 'partner_assigned':
      return {
        title: 'Delivery partner assigned',
        subtitle: 'Your partner is heading to the restaurant to pick up your order.',
      };
    case 'picked_up':
    case 'in_transit':
      return {
        title: etaMinutes ? `Out for delivery · ~${etaMinutes} min away` : 'Out for delivery',
        subtitle: 'Your delivery partner is on the way to your address.',
      };
    case 'delivered':
      return {
        title: 'Delivered',
        subtitle: 'Order delivered. Enjoy your meal!',
      };
    case 'cancelled':
      return {
        title: 'Order cancelled',
        subtitle: 'This order has been cancelled.',
      };
    case 'refunded':
      return {
        title: 'Refund processed',
        subtitle: 'Refund has been completed for this order.',
      };
    default:
      return {
        title: 'Order placed',
        subtitle: 'Tracking updates will appear here automatically.',
      };
  }
}

const CANCELLABLE_STATUSES = new Set([
  'created',
  'payment_pending',
  'confirmed',
  'merchant_accepted',
  'preparing',
]);

const CANCELLATION_REASONS = [
  'Changed my mind',
  'Ordered by mistake',
  'Taking too long',
  'Found a better option',
  'Other',
] as const;

interface RideEligibilityResponse {
  eligible: boolean;
  expiresAt?: string | null;
  partnerName?: string | null;
}

interface OrderGstInvoiceResponse {
  invoiceNumber: string;
  issuedAt: string;
  orderNumber: string;
  store: {
    id: string;
    name: string;
    fssaiLicenseNumber?: string | null;
  };
  taxBreakdown: {
    cgstRatePercent: number;
    cgstAmount: number;
    sgstRatePercent: number;
    sgstAmount: number;
    totalTaxAmount: number;
  };
  subtotal: number;
  packagingFee: number;
  deliveryFee: number;
  platformFee: number;
  deliveryTip: number;
  discountAmount: number;
  totalAmount: number;
}

const ORDER_ISSUE_TYPES = [
  { value: 'missing_item', label: 'Missing item' },
  { value: 'wrong_item', label: 'Wrong item' },
  { value: 'damaged_packaging', label: 'Damaged packaging' },
  { value: 'quality_issue', label: 'Food quality' },
  { value: 'late_delivery', label: 'Late delivery' },
] as const;

type OrderIssueType = (typeof ORDER_ISSUE_TYPES)[number]['value'];

export default function OrderDetailScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { showToast } = useToast();
  const { cartsByStore, clearStoreCart, loadStoreCart, setActiveCartStore } = useSession();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [handoff, setHandoff] = useState<RideEligibilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [paymentSheet, setPaymentSheet] = useState<{
    visible: boolean;
    orderId: string | null;
    provider: MobilePaymentGatewayProvider | null;
    status: MobilePaymentGatewayStatus;
    message: string | null;
    providerTransactionId: string | null;
    checkoutPayload: MobilePaymentCheckoutPayload | null;
    clientSecret: string | null;
  }>({
    visible: false,
    orderId: null,
    provider: null,
    status: 'idle',
    message: null,
    providerTransactionId: null,
    checkoutPayload: null,
    clientSecret: null,
  });
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const [selectedCancelReason, setSelectedCancelReason] = useState<string>(CANCELLATION_REASONS[0]);
  const [customCancelReason, setCustomCancelReason] = useState('');
  const [receiptSheetOpen, setReceiptSheetOpen] = useState(false);
  const [invoiceSheetOpen, setInvoiceSheetOpen] = useState(false);
  const [invoiceData, setInvoiceData] = useState<OrderGstInvoiceResponse | null>(null);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [issueSheetOpen, setIssueSheetOpen] = useState(false);
  const [selectedIssueType, setSelectedIssueType] = useState<OrderIssueType>('missing_item');
  const [selectedAffectedItemIds, setSelectedAffectedItemIds] = useState<string[]>([]);
  const [issueDescription, setIssueDescription] = useState('');
  const [issueSubmitting, setIssueSubmitting] = useState(false);

  const openGstInvoice = async () => {
    if (!orderId) return;
    setInvoiceSheetOpen(true);
    setInvoiceLoading(true);
    try {
      const res = await mobileCustomerApi.request<OrderGstInvoiceResponse>(
        `/orders/${encodeURIComponent(orderId)}/invoice`,
      );
      setInvoiceData(res);
    } catch (err) {
      showToast({
        title: 'Unable to load GST invoice',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    } finally {
      setInvoiceLoading(false);
    }
  };

  const toggleAffectedItem = (itemId: string) => {
    setSelectedAffectedItemIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    );
  };

  const submitOrderIssue = async () => {
    if (!orderId || issueDescription.trim().length < 5) {
      showToast({
        title: 'More details needed',
        description: 'Please describe the issue in at least 5 characters.',
        tone: 'warning',
      });
      return;
    }
    setIssueSubmitting(true);
    try {
      await mobileCustomerApi.request(`/orders/${encodeURIComponent(orderId)}/issues`, {
        method: 'POST',
        body: JSON.stringify({
          issueType: selectedIssueType,
          ...(selectedAffectedItemIds.length > 0
            ? { affectedItemIds: selectedAffectedItemIds }
            : {}),
          description: issueDescription.trim(),
        }),
      });
      setIssueSheetOpen(false);
      setIssueDescription('');
      setSelectedAffectedItemIds([]);
      showToast({
        title: 'Issue ticket raised',
        description: 'Our support team has logged your order issue.',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Unable to submit issue',
        description: err instanceof Error ? err.message : 'Please try again',
        tone: 'danger',
      });
    } finally {
      setIssueSubmitting(false);
    }
  };

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoadError(null);
    try {
      const found = await mobileCustomerApi.request<OrderDetail>(
        `/orders/${encodeURIComponent(orderId)}`,
      );
      setOrder(found);

      if (found?.status === 'delivered' && found.deliveryJobId) {
        const eligibility = await mobileCustomerApi
          .request<RideEligibilityResponse>(
            `/partners/deliveries/${found.deliveryJobId}/ride-eligibility`,
          )
          .catch(() => null);
        setHandoff(eligibility);
      } else {
        setHandoff(null);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to fetch order');
      showToast({
        title: 'Failed to load order',
        description: err instanceof Error ? err.message : 'Unable to fetch order',
        tone: 'danger',
      });
    }
  }, [orderId, showToast]);

  useEffect(() => {
    setLoading(true);
    void loadOrder().finally(() => setLoading(false));
  }, [loadOrder]);

  const isTerminal = order?.status === 'cancelled' || order?.status === 'refunded';
  useLivePolling(loadOrder, 6_000, Boolean(orderId) && !isTerminal);

  if (loading) {
    return (
      <ScrollView className="flex-1 bg-background">
        <DetailScreenSkeleton rows={3} />
      </ScrollView>
    );
  }

  if (!order) {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Order not found"
          description="We could not locate this order in your account."
        />
      </View>
    );
  }

  const vehicleLabel = [order.driver?.vehicleType, order.driver?.vehicleNumber]
    .filter(Boolean)
    .join(' • ');
  const liveEtaMinutes =
    order.status === 'picked_up' ||
    order.status === 'in_transit' ||
    order.deliveryStatus === 'picked_up'
      ? estimateDriverEtaMinutes(
          order.driver?.latitude,
          order.driver?.longitude,
          order.deliveryLatitude,
          order.deliveryLongitude,
        )
      : null;
  const stageSummary = resolveOrderStageSummary(order.status, order.deliveryStatus, liveEtaMinutes);
  const showHandoverOtpReminder =
    order.status === 'picked_up' ||
    order.status === 'in_transit' ||
    order.deliveryStatus === 'picked_up' ||
    order.deliveryStatus === 'arrived_at_customer';

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadOrder();
            setRefreshing(false);
          }}
        />
      }
    >
      <Text className="text-xl font-extrabold text-foreground">Order Tracking</Text>
      <BrandHeader subtitle="LIVE ORDER TRACKING" />

      <View className="gap-1 rounded-2xl border border-accent/25 bg-accent/10 p-3.5">
        <Text className="text-sm font-extrabold text-accent">{stageSummary.title}</Text>
        <Text className="text-xs leading-4 text-foreground">{stageSummary.subtitle}</Text>
      </View>

      {showHandoverOtpReminder ? (
        <View className="gap-1 rounded-2xl border border-warning/30 bg-warning/10 p-3.5">
          <Text className="text-xs font-bold text-warning">Handover Verification</Text>
          <Text className="text-xs leading-4 text-foreground">
            Keep your 6-digit delivery OTP (sent via SMS) ready to share with your delivery partner
            at handover.
          </Text>
        </View>
      ) : null}

      {handoff?.eligible && handoff.expiresAt && order.deliveryJobId ? (
        <RideHandoffBanner
          mode="customer"
          expiresAt={handoff.expiresAt}
          partnerName={handoff.partnerName ?? order.driver?.name ?? undefined}
          onPrimaryAction={() => router.push(`/rides?deliveryJobId=${order.deliveryJobId ?? ''}`)}
        />
      ) : null}

      <OrderDetailHeader order={order} />

      {order.status === 'delivered' && !reviewSubmitted ? (
        <ReviewForm
          isSubmitting={actionBusy}
          onSubmit={async (rating, comment) => {
            setActionBusy(true);
            try {
              await mobileCustomerApi.request(`/orders/${order.id}/review`, {
                method: 'POST',
                body: JSON.stringify({
                  rating,
                  comment: comment.trim() || undefined,
                }),
              });
              setReviewSubmitted(true);
              showToast({ title: 'Thank you for your review!', tone: 'success' });
            } catch (err) {
              showToast({
                title: 'Review failed',
                description: err instanceof Error ? err.message : 'Unable to submit review',
                tone: 'danger',
              });
            } finally {
              setActionBusy(false);
            }
          }}
        />
      ) : null}

      {order.driver ? (
        <View className="gap-2">
          <DriverInfoCard
            name={order.driver.name}
            vehicleLabel={vehicleLabel || `${mobileAppName} Delivery Partner`}
          />
          {order.driver.phone ? (
            <View className="flex-row gap-2">
              <Button
                className="flex-1"
                variant="secondary"
                onPress={() => void Linking.openURL(`tel:${order.driver?.phone}`)}
              >
                <Button.Label>Call rider</Button.Label>
              </Button>
              <Button
                className="flex-1"
                variant="secondary"
                onPress={() => void Linking.openURL(`sms:${order.driver?.phone}`)}
              >
                <Button.Label>Message rider</Button.Label>
              </Button>
            </View>
          ) : null}
          {order.driver.latitude !== null &&
          order.driver.latitude !== undefined &&
          order.driver.longitude !== null &&
          order.driver.longitude !== undefined ? (
            <MapPreview
              point={{ latitude: order.driver.latitude, longitude: order.driver.longitude }}
              secondaryPoint={
                (order as { deliveryLatitude?: number; deliveryLongitude?: number })
                  .deliveryLatitude !== null &&
                (order as { deliveryLatitude?: number; deliveryLongitude?: number })
                  .deliveryLatitude !== undefined &&
                (order as { deliveryLatitude?: number; deliveryLongitude?: number })
                  .deliveryLongitude !== null &&
                (order as { deliveryLatitude?: number; deliveryLongitude?: number })
                  .deliveryLongitude !== undefined
                  ? {
                      latitude: (order as { deliveryLatitude?: number }).deliveryLatitude!,
                      longitude: (order as { deliveryLongitude?: number }).deliveryLongitude!,
                    }
                  : undefined
              }
              label={order.driver.name}
              secondaryLabel="Delivery location"
              statusLabel={order.deliveryStatus ?? order.status}
            />
          ) : null}
        </View>
      ) : null}

      <OrderStatusTimeline status={order.status} />

      {order.notes?.trim() ||
      order.cutleryRequested === false ||
      order.recipientName?.trim() ||
      (order.deliveryInstructions && order.deliveryInstructions.length > 0) ? (
        <View className="gap-1.5 rounded-2xl border border-border bg-surface p-3.5">
          <Text className="text-xs font-bold text-foreground">Order Notes &amp; Preferences</Text>
          {order.cutleryRequested === false ? (
            <Text className="text-xs font-semibold text-success">No cutlery requested</Text>
          ) : null}
          {order.recipientName?.trim() ? (
            <Text className="text-xs text-foreground">
              Recipient: {order.recipientName.trim()}
              {order.recipientPhone ? ` (${order.recipientPhone})` : ''}
            </Text>
          ) : null}
          {order.deliveryInstructions && order.deliveryInstructions.length > 0 ? (
            <Text className="text-xs text-muted">
              Delivery: {order.deliveryInstructions.join(' · ')}
            </Text>
          ) : null}
          {order.notes?.trim() ? (
            <Text className="text-xs leading-4 text-muted">{order.notes.trim()}</Text>
          ) : null}
        </View>
      ) : null}

      {loadError ? (
        <View className="gap-2 rounded-2xl border border-danger/30 bg-surface p-4">
          <Text className="text-sm text-danger">{loadError}</Text>
          <Button size="sm" variant="secondary" onPress={() => void loadOrder()}>
            <Button.Label>Retry</Button.Label>
          </Button>
        </View>
      ) : null}

      {order.items && order.items.length > 0 ? (
        <OrderItemsList items={order.items as never} />
      ) : null}

      <View className="gap-2">
        {order.status === 'payment_pending' ? (
          <Button
            isDisabled={actionBusy}
            onPress={async () => {
              setActionBusy(true);
              try {
                const payRes = await mobileCustomerApi.request<{
                  status?: string;
                  provider?: MobilePaymentGatewayProvider | null;
                  providerTransactionId?: string | null;
                  checkoutPayload?: MobilePaymentCheckoutPayload | null;
                  clientSecret?: string | null;
                }>(`/orders/${encodeURIComponent(order.id)}/payment/initiate`, {
                  method: 'POST',
                });
                const isCaptured = payRes.status === 'captured';
                setPaymentSheet({
                  visible: true,
                  orderId: order.id,
                  provider: payRes.provider ?? (isCaptured ? 'mock' : 'razorpay'),
                  status: isCaptured ? 'success' : 'pending',
                  message: isCaptured
                    ? 'Payment confirmed! Your order is now confirmed.'
                    : `Payment status is "${payRes.status ?? 'pending'}". Complete checkout or check status below.`,
                  providerTransactionId: payRes.providerTransactionId ?? null,
                  checkoutPayload: payRes.checkoutPayload ?? null,
                  clientSecret: payRes.clientSecret ?? null,
                });
                if (isCaptured) {
                  await loadOrder();
                }
              } catch (err) {
                showToast({
                  title: 'Payment failed',
                  description: err instanceof Error ? err.message : 'Unable to initiate payment',
                  tone: 'danger',
                });
              } finally {
                setActionBusy(false);
              }
            }}
          >
            <Button.Label>{actionBusy ? 'Processing...' : 'Complete Payment'}</Button.Label>
          </Button>
        ) : null}

        {CANCELLABLE_STATUSES.has(order.status) ? (
          <Button
            variant="danger"
            isDisabled={actionBusy}
            onPress={() => {
              setSelectedCancelReason(CANCELLATION_REASONS[0]);
              setCustomCancelReason('');
              setCancelSheetOpen(true);
            }}
          >
            <Button.Label>Cancel Order</Button.Label>
          </Button>
        ) : null}

        <Button variant="secondary" onPress={() => setReceiptSheetOpen(true)}>
          <Button.Label>View Order Receipt</Button.Label>
        </Button>

        <Button variant="secondary" onPress={() => void openGstInvoice()}>
          <Button.Label>View GST Tax Invoice</Button.Label>
        </Button>

        {order.status === 'delivered' ? (
          <Button
            variant="outline"
            onPress={() => {
              setSelectedIssueType('missing_item');
              setSelectedAffectedItemIds([]);
              setIssueDescription('');
              setIssueSheetOpen(true);
            }}
          >
            <Button.Label>Report Item Issue</Button.Label>
          </Button>
        ) : null}

        <Button variant="outline" onPress={() => router.push(`/support?orderId=${order.id}`)}>
          <Button.Label>Report an Order Problem</Button.Label>
        </Button>

        {order.items && order.items.length > 0 && order.storeId ? (
          <Button
            variant="secondary"
            isDisabled={actionBusy}
            onPress={() => {
              const storeId = order.storeId!;
              const runReorder = async () => {
                setActionBusy(true);
                try {
                  if ((cartsByStore[storeId]?.items.length ?? 0) > 0) {
                    await clearStoreCart(storeId);
                  }
                  const res = await mobileCustomerApi.request<{
                    storeId: string;
                    addedCount: number;
                    skippedItems?: Array<{ itemName: string; reason: string }>;
                  }>(`/orders/${encodeURIComponent(order.id)}/reorder`, { method: 'POST' });
                  await loadStoreCart(res.storeId || storeId, order.storeNameSnapshot ?? undefined);
                  setActiveCartStore(res.storeId || storeId);
                  const skipped = res.skippedItems?.length ?? 0;
                  showToast({
                    title:
                      res.addedCount > 0 ? 'Added items to cart' : 'No items could be reordered',
                    description:
                      skipped > 0
                        ? `${res.addedCount} added, ${skipped} unavailable item(s) skipped.`
                        : undefined,
                    tone: res.addedCount > 0 ? 'success' : 'warning',
                  });
                  if (res.addedCount > 0) {
                    router.push('/checkout');
                  }
                } catch (err) {
                  showToast({
                    title: 'Reorder failed',
                    description: err instanceof Error ? err.message : 'Unable to reorder items',
                    tone: 'danger',
                  });
                } finally {
                  setActionBusy(false);
                }
              };

              if ((cartsByStore[storeId]?.items.length ?? 0) > 0) {
                Alert.alert(
                  'Replace existing store cart?',
                  'You already have items in your cart for this store. Replace them with this order?',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Replace & Reorder', onPress: () => void runReorder() },
                  ],
                );
                return;
              }

              void runReorder();
            }}
          >
            <Button.Label>Reorder Items</Button.Label>
          </Button>
        ) : null}
      </View>

      <BottomSheet
        visible={cancelSheetOpen}
        title="Cancel Order"
        onClose={() => {
          if (!actionBusy) setCancelSheetOpen(false);
        }}
      >
        <View className="gap-3">
          <Text className="text-xs text-muted">
            Select a reason for cancelling order #{order.orderNumber}.
          </Text>
          <View className="gap-2">
            {CANCELLATION_REASONS.map((reason) => {
              const selected = selectedCancelReason === reason;
              return (
                <PressableFeedback
                  key={reason}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedCancelReason(reason)}
                  className={`flex-row items-center justify-between rounded-2xl border p-3.5 ${
                    selected ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                  }`}
                >
                  <Text className="text-sm font-semibold text-foreground">{reason}</Text>
                  {selected ? (
                    <Text className="text-xs font-bold text-accent">Selected</Text>
                  ) : null}
                </PressableFeedback>
              );
            })}
          </View>

          {selectedCancelReason === 'Other' ? (
            <Input
              value={customCancelReason}
              onChangeText={setCustomCancelReason}
              placeholder="Tell us why you're cancelling (optional)"
              maxLength={300}
            />
          ) : null}

          <View className="flex-row gap-2.5 pt-1">
            <Button
              variant="secondary"
              className="flex-1 rounded-full"
              isDisabled={actionBusy}
              onPress={() => setCancelSheetOpen(false)}
            >
              <Button.Label>Keep Order</Button.Label>
            </Button>
            <Button
              variant="danger"
              className="flex-1 rounded-full"
              isDisabled={actionBusy}
              onPress={() => {
                const reasonToSend =
                  selectedCancelReason === 'Other'
                    ? customCancelReason.trim() || 'Other'
                    : selectedCancelReason;
                void (async () => {
                  setActionBusy(true);
                  try {
                    await mobileCustomerApi.request(`/orders/${order.id}/cancel`, {
                      method: 'POST',
                      body: JSON.stringify({ reason: reasonToSend }),
                    });
                    setCancelSheetOpen(false);
                    showToast({ title: 'Order cancelled', tone: 'info' });
                    await loadOrder();
                  } catch (err) {
                    showToast({
                      title: 'Cancel failed',
                      description: err instanceof Error ? err.message : 'Unable to cancel order',
                      tone: 'danger',
                    });
                  } finally {
                    setActionBusy(false);
                  }
                })();
              }}
            >
              <Button.Label>{actionBusy ? 'Cancelling...' : 'Confirm Cancel'}</Button.Label>
            </Button>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={receiptSheetOpen}
        title="Order Receipt"
        onClose={() => setReceiptSheetOpen(false)}
      >
        <View className="gap-3">
          <View className="gap-1 rounded-2xl border border-border bg-surface p-3.5">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-medium text-muted">Order Number</Text>
              <Text className="text-xs font-bold text-foreground">#{order.orderNumber}</Text>
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-medium text-muted">Placed On</Text>
              <Text className="text-xs text-foreground">
                {new Date(order.createdAt).toLocaleString()}
              </Text>
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-medium text-muted">Payment Status</Text>
              <Text className="text-xs font-semibold text-foreground uppercase">
                {order.paymentStatus}
              </Text>
            </View>
          </View>

          {order.items && order.items.length > 0 ? (
            <View className="gap-2 rounded-2xl border border-border bg-surface p-3.5">
              <Text className="text-xs font-bold text-foreground uppercase">
                Itemized Breakdown
              </Text>
              {order.items.map((item) => {
                const unitPrice = Number.parseFloat(String(item.unitPrice)) || 0;
                const lineTotal = unitPrice * (Number(item.quantity) || 1);
                return (
                  <View key={item.id} className="flex-row items-center justify-between gap-2">
                    <Text className="flex-1 text-xs text-foreground" numberOfLines={1}>
                      {item.quantity} × {item.itemNameSnapshot || item.name || 'Item'}
                    </Text>
                    <Text className="text-xs font-semibold text-foreground tabular-nums">
                      ₹{lineTotal.toFixed(2)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}

          <View className="gap-1.5 rounded-2xl border border-border bg-surface p-3.5">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted">Subtotal</Text>
              <Text className="text-xs text-foreground tabular-nums">₹{order.subtotal}</Text>
            </View>
            {Number.parseFloat(String(order.packagingFee ?? '0')) > 0 ? (
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Restaurant Packaging</Text>
                <Text className="text-xs text-foreground tabular-nums">₹{order.packagingFee}</Text>
              </View>
            ) : null}
            <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted">Delivery Fee</Text>
              <Text className="text-xs text-foreground tabular-nums">₹{order.deliveryFee}</Text>
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-xs text-muted">Taxes</Text>
              <Text className="text-xs text-foreground tabular-nums">₹{order.taxAmount}</Text>
            </View>
            {Number.parseFloat(String(order.deliveryTip ?? '0')) > 0 ? (
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Delivery Partner Tip</Text>
                <Text className="text-xs text-foreground tabular-nums">₹{order.deliveryTip}</Text>
              </View>
            ) : null}
            {Number.parseFloat(order.discountAmount) > 0 ? (
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-success">Discount</Text>
                <Text className="text-xs font-semibold text-success tabular-nums">
                  −₹{order.discountAmount}
                </Text>
              </View>
            ) : null}
            <View className="mt-1 flex-row items-center justify-between border-t border-separator pt-2">
              <Text className="text-sm font-bold text-foreground">Total</Text>
              <Text className="text-base font-extrabold text-accent tabular-nums">
                ₹{order.totalAmount}
              </Text>
            </View>
          </View>

          <Button className="rounded-full" onPress={() => setReceiptSheetOpen(false)}>
            <Button.Label>Done</Button.Label>
          </Button>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={invoiceSheetOpen}
        title="GST Tax Invoice"
        onClose={() => setInvoiceSheetOpen(false)}
      >
        {invoiceLoading ? (
          <View className="items-center py-6">
            <AppLoader />
            <Text className="mt-2 text-xs text-muted">Loading tax invoice...</Text>
          </View>
        ) : invoiceData ? (
          <View className="gap-3">
            <View className="gap-1 rounded-2xl border border-border bg-surface p-3.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Invoice No.</Text>
                <Text className="text-xs font-bold text-foreground">
                  {invoiceData.invoiceNumber}
                </Text>
              </View>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Restaurant</Text>
                <Text className="text-xs font-semibold text-foreground">
                  {invoiceData.store.name}
                </Text>
              </View>
              {invoiceData.store.fssaiLicenseNumber ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">FSSAI Lic. No.</Text>
                  <Text className="text-xs font-semibold text-foreground">
                    {invoiceData.store.fssaiLicenseNumber}
                  </Text>
                </View>
              ) : null}
            </View>

            <View className="gap-1.5 rounded-2xl border border-border bg-surface p-3.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Items Subtotal</Text>
                <Text className="text-xs text-foreground tabular-nums">
                  ₹{invoiceData.subtotal.toFixed(2)}
                </Text>
              </View>
              {invoiceData.packagingFee > 0 ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Packaging Charges</Text>
                  <Text className="text-xs text-foreground tabular-nums">
                    ₹{invoiceData.packagingFee.toFixed(2)}
                  </Text>
                </View>
              ) : null}
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">
                  CGST ({invoiceData.taxBreakdown.cgstRatePercent}%)
                </Text>
                <Text className="text-xs text-foreground tabular-nums">
                  ₹{invoiceData.taxBreakdown.cgstAmount.toFixed(2)}
                </Text>
              </View>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">
                  SGST ({invoiceData.taxBreakdown.sgstRatePercent}%)
                </Text>
                <Text className="text-xs text-foreground tabular-nums">
                  ₹{invoiceData.taxBreakdown.sgstAmount.toFixed(2)}
                </Text>
              </View>
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted">Delivery &amp; Platform Fee</Text>
                <Text className="text-xs text-foreground tabular-nums">
                  ₹{(invoiceData.deliveryFee + invoiceData.platformFee).toFixed(2)}
                </Text>
              </View>
              {invoiceData.deliveryTip > 0 ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted">Delivery Partner Tip</Text>
                  <Text className="text-xs text-foreground tabular-nums">
                    ₹{invoiceData.deliveryTip.toFixed(2)}
                  </Text>
                </View>
              ) : null}
              <View className="mt-1 flex-row items-center justify-between border-t border-separator pt-2">
                <Text className="text-sm font-bold text-foreground">Invoice Total</Text>
                <Text className="text-base font-extrabold text-accent tabular-nums">
                  ₹{invoiceData.totalAmount.toFixed(2)}
                </Text>
              </View>
            </View>

            <Button className="rounded-full" onPress={() => setInvoiceSheetOpen(false)}>
              <Button.Label>Close</Button.Label>
            </Button>
          </View>
        ) : (
          <Button className="rounded-full" onPress={() => setInvoiceSheetOpen(false)}>
            <Button.Label>Close</Button.Label>
          </Button>
        )}
      </BottomSheet>

      <BottomSheet
        visible={issueSheetOpen}
        title="Report Item Issue"
        onClose={() => {
          if (!issueSubmitting) setIssueSheetOpen(false);
        }}
      >
        <View className="gap-3">
          <View className="flex-row flex-wrap gap-2">
            {ORDER_ISSUE_TYPES.map((issue) => {
              const selected = selectedIssueType === issue.value;
              return (
                <PressableFeedback
                  key={issue.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedIssueType(issue.value)}
                  className={`rounded-full border px-3 py-1.5 ${
                    selected ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      selected ? 'text-accent' : 'text-foreground'
                    }`}
                  >
                    {issue.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>

          {order.items && order.items.length > 0 ? (
            <View className="gap-1.5">
              <Text className="text-xs font-semibold text-muted">
                Select affected items (optional)
              </Text>
              {order.items.map((item) => {
                const checked = selectedAffectedItemIds.includes(item.id);
                return (
                  <PressableFeedback
                    key={item.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    onPress={() => toggleAffectedItem(item.id)}
                    className={`flex-row items-center justify-between rounded-xl border px-3 py-2 ${
                      checked ? 'border-accent bg-accent/10' : 'border-border bg-surface'
                    }`}
                  >
                    <Text className="flex-1 text-xs font-medium text-foreground" numberOfLines={1}>
                      {item.quantity} × {item.itemNameSnapshot || item.name || 'Item'}
                    </Text>
                    <Text className="text-xs font-bold text-accent">
                      {checked ? 'Selected' : 'Select'}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </View>
          ) : null}

          <Input
            value={issueDescription}
            onChangeText={setIssueDescription}
            placeholder="Describe what went wrong (minimum 5 characters)..."
            maxLength={500}
          />

          <Button
            className="rounded-full"
            isDisabled={issueSubmitting}
            onPress={() => void submitOrderIssue()}
          >
            <Button.Label>{issueSubmitting ? 'Submitting...' : 'Submit Issue'}</Button.Label>
          </Button>
        </View>
      </BottomSheet>

      <PaymentGatewaySheet
        visible={paymentSheet.visible}
        title="Order Payment"
        provider={paymentSheet.provider}
        status={paymentSheet.status}
        message={paymentSheet.message}
        providerTransactionId={paymentSheet.providerTransactionId}
        checkoutPayload={paymentSheet.checkoutPayload}
        clientSecret={paymentSheet.clientSecret}
        onOpenCheckout={async (url) => {
          await WebBrowser.openBrowserAsync(url);
        }}
        onCheckStatus={
          paymentSheet.orderId
            ? () => {
                const id = paymentSheet.orderId!;
                void (async () => {
                  try {
                    const updated = await mobileCustomerApi.request<OrderDetail>(
                      `/orders/${encodeURIComponent(id)}`,
                    );
                    if (
                      updated.paymentStatus === 'captured' ||
                      updated.status !== 'payment_pending'
                    ) {
                      setPaymentSheet((prev) => ({
                        ...prev,
                        status: 'success',
                        message: 'Payment confirmed! Your order is now confirmed.',
                      }));
                      await loadOrder();
                    } else {
                      setPaymentSheet((prev) => ({
                        ...prev,
                        status: 'pending',
                        message: `Payment status is "${updated.paymentStatus ?? 'pending'}".`,
                      }));
                    }
                  } catch (err) {
                    setPaymentSheet((prev) => ({
                      ...prev,
                      status: 'failed',
                      message: err instanceof Error ? err.message : 'Unable to verify payment',
                    }));
                  }
                })();
              }
            : undefined
        }
        onClose={() => {
          setPaymentSheet((prev) => ({ ...prev, visible: false }));
          void loadOrder();
        }}
      />
    </ScrollView>
  );
}
