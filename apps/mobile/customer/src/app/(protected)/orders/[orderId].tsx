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
import { Button } from 'heroui-native';
import type { OrderSummary } from '@org/types';
import {
  AppEmptyState,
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
import { normalizeCartOrderType } from '../../../store/canonical-cart';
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

const CANCELLABLE_STATUSES = new Set([
  'created',
  'payment_pending',
  'confirmed',
  'merchant_accepted',
  'preparing',
]);

interface RideEligibilityResponse {
  eligible: boolean;
  expiresAt?: string | null;
  partnerName?: string | null;
}

export default function OrderDetailScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { showToast } = useToast();
  const { cartsByStore, clearStoreCart, addItemToCart } = useSession();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [handoff, setHandoff] = useState<RideEligibilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoadError(null);
    try {
      const found = await mobileCustomerApi.request<OrderDetail>(`/orders/${orderId}`);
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
              <Button className="flex-1" variant="secondary" onPress={() => void Linking.openURL(`tel:${order.driver?.phone}`)}>
                <Button.Label>Call rider</Button.Label>
              </Button>
              <Button className="flex-1" variant="secondary" onPress={() => void Linking.openURL(`sms:${order.driver?.phone}`)}>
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
                  (order as { deliveryLatitude?: number; deliveryLongitude?: number }).deliveryLatitude !== null &&
                  (order as { deliveryLatitude?: number; deliveryLongitude?: number }).deliveryLatitude !== undefined &&
                  (order as { deliveryLatitude?: number; deliveryLongitude?: number }).deliveryLongitude !== null &&
                  (order as { deliveryLatitude?: number; deliveryLongitude?: number }).deliveryLongitude !== undefined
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
              Alert.alert('Cancel Order', 'Are you sure you want to cancel this order?', [
                { text: 'Keep Order', style: 'cancel' },
                {
                  text: 'Cancel Order',
                  style: 'destructive',
                  onPress: () => {
                    void (async () => {
                      setActionBusy(true);
                      try {
                        await mobileCustomerApi.request(`/orders/${order.id}/cancel`, {
                          method: 'POST',
                          body: JSON.stringify({ reason: 'Cancelled by customer' }),
                        });
                        showToast({ title: 'Order cancelled', tone: 'info' });
                        await loadOrder();
                      } catch (err) {
                        showToast({
                          title: 'Cancel failed',
                          description:
                            err instanceof Error ? err.message : 'Unable to cancel order',
                          tone: 'danger',
                        });
                      } finally {
                        setActionBusy(false);
                      }
                    })();
                  },
                },
              ]);
            }}
          >
            <Button.Label>Cancel Order</Button.Label>
          </Button>
        ) : null}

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
                  const itemType = normalizeCartOrderType(order.orderType);
                  for (const item of order.items ?? []) {
                    if (!item.catalogItemId) continue;
                    // oxlint-disable-next-line eslint/no-await-in-loop
                    await addItemToCart({
                      storeId,
                      catalogItemId: item.catalogItemId,
                      variantId: item.variantId ?? null,
                      name: item.itemNameSnapshot || item.name || 'Item',
                      itemType,
                      delta: Math.max(1, Number(item.quantity) || 1),
                    });
                  }
                  showToast({ title: 'Added items to cart', tone: 'success' });
                  router.push('/(protected)/(tabs)/cart');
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
    </ScrollView>
  );
}
