import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Input, PressableFeedback } from 'heroui-native';
import type { OrderSummary } from '@org/types';
import {
  AppEmptyState,
  BottomSheet,
  MapPreview,
  BrandHeader,
  DriverInfoCard,
  OrderDetailHeader,
  OrderItemsList,
  OrderStatusTimeline,
  ReviewForm,
  RideHandoffBanner,
  mobileAppName,
  useLivePolling,
  useToast,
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

export default function OrderDetailScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { showToast } = useToast();
  const { cartsByStore, clearStoreCart, loadStoreCart, setActiveCartStore } = useSession();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [handoff, setHandoff] = useState<RideEligibilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const [selectedCancelReason, setSelectedCancelReason] = useState<string>(CANCELLATION_REASONS[0]);
  const [customCancelReason, setCustomCancelReason] = useState('');
  const [receiptSheetOpen, setReceiptSheetOpen] = useState(false);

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
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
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
        <RefreshControl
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
                await mobileCustomerApi.request(`/orders/${order.id}/payment/initiate`, {
                  method: 'POST',
                });
                showToast({ title: 'Payment initiated', tone: 'success' });
                await loadOrder();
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
    </ScrollView>
  );
}
