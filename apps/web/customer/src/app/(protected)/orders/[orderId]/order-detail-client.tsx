'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Chip } from '@heroui/react';
import { APP_IDS, type OrderStatus } from '@org/constants';
import {
  AppButton,
  AppErrorState,
  AppSpinner,
  MapPreview,
  OrderStatusTimeline,
  PriceSummary,
  StarRatingForm,
  appToast,
  useLiveEvents,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../../components/customer-shell';
import { API_BASE, customerApi } from '../../../../lib/auth';

interface OrderDetailResponse {
  id: string;
  orderNumber: string;
  storeId: string;
  storeNameSnapshot: string;
  orderType: string;
  status: OrderStatus;
  paymentStatus: string;
  paymentMethod: string;
  subtotal: string;
  deliveryFee: string;
  taxAmount: string;
  discountAmount: string;
  totalAmount: string;
  currency: string;
  createdAt: string;
  deliveryJobId?: string | null;
  deliveryStatus?: string | null;
  rideHandoffEligible?: boolean;
  items?: Array<{ id: string; itemName: string; quantity: number; lineTotal: string }>;
  timeline?: Array<{ toStatus: string; createdAt: string; reason?: string | null }>;
  driver?: {
    id: string;
    name: string;
    phone?: string | null;
    vehicleType?: string | null;
    vehicleNumber?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
}

export default function OrderDetailClient({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [order, setOrder] = useState<OrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(false);

  const loadOrder = useCallback(async () => {
    setError(null);
    try {
      const res = await customerApi.get<OrderDetailResponse>(`/orders/${orderId}`);
      setOrder(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.CUSTOMER,
    onEvent: (event) => {
      if (event.entityType === 'order' && event.entityId === orderId) {
        void loadOrder();
      }
    },
  });

  const isCancellable =
    order !== null &&
    ['created', 'payment_pending', 'confirmed', 'merchant_accepted', 'preparing'].includes(
      order.status,
    );

  const hasDriverCoords =
    order?.driver?.latitude !== null &&
    order?.driver?.latitude !== undefined &&
    order?.driver?.longitude !== null &&
    order?.driver?.longitude !== undefined;

  return (
    <CustomerShell activeNav="orders">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="outline" onPress={() => router.push('/dashboard?tab=orders')}>
            ← All Orders
          </Button>
          <Button size="sm" variant="ghost" onPress={() => void loadOrder()}>
            Refresh Live Status
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <AppSpinner label="Loading live order tracking..." />
          </div>
        ) : error ? (
          <AppErrorState
            title="Could not load order"
            message={error}
            onRetry={() => void loadOrder()}
          />
        ) : order ? (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-5 lg:col-span-7">
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Card.Title className="text-xl font-bold">
                        Order #{order.orderNumber}
                      </Card.Title>
                      <p className="text-xs text-muted">
                        {order.storeNameSnapshot} · {new Date(order.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <Chip size="sm" color="accent" variant="soft">
                      <span className="capitalize">{order.status.replace(/_/g, ' ')}</span>
                    </Chip>
                  </div>
                </Card.Header>
                <Card.Content className="space-y-5">
                  <OrderStatusTimeline status={order.status} />

                  <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                    {order.status === 'payment_pending' ? (
                      <AppButton
                        size="sm"
                        variant="primary"
                        isLoading={busyAction === 'pay'}
                        onPress={async () => {
                          setBusyAction('pay');
                          try {
                            await customerApi.post(`/orders/${order.id}/payment/initiate`);
                            appToast.success('Payment completed');
                            await loadOrder();
                          } catch (err) {
                            appToast.danger(
                              'Payment failed',
                              err instanceof Error ? err.message : 'Error',
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        Complete Payment
                      </AppButton>
                    ) : null}

                    {order.rideHandoffEligible ||
                    ['out_for_delivery', 'picked_up'].includes(order.status) ? (
                      <Button size="sm" variant="primary" onPress={() => router.push('/rides')}>
                        Book Ride Handoff →
                      </Button>
                    ) : null}

                    {order.status === 'delivered' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => setShowReview((prev) => !prev)}
                      >
                        Rate Order ★
                      </Button>
                    ) : null}

                    {isCancellable ? (
                      <AppButton
                        size="sm"
                        variant="danger"
                        isLoading={busyAction === 'cancel'}
                        onPress={async () => {
                          setBusyAction('cancel');
                          try {
                            await customerApi.post(`/orders/${order.id}/cancel`, {
                              reason: 'Cancelled by customer',
                            });
                            appToast.info('Order cancelled');
                            await loadOrder();
                          } catch (err) {
                            appToast.danger(
                              'Cancel failed',
                              err instanceof Error ? err.message : 'Error',
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        Cancel Order
                      </AppButton>
                    ) : null}
                  </div>
                </Card.Content>
              </Card>

              {showReview ? (
                <StarRatingForm
                  title="Rate Your Delivered Order"
                  placeholder="How was the quality and delivery?"
                  onCancel={() => setShowReview(false)}
                  onSubmit={async (rating, comment) => {
                    await customerApi.post(`/orders/${order.id}/review`, {
                      rating,
                      comment: comment || undefined,
                    });
                    appToast.success('Review submitted', 'Thank you for your feedback.');
                    setShowReview(false);
                  }}
                />
              ) : null}

              {order.driver ? (
                <Card className="rounded-2xl border border-border bg-surface p-2">
                  <Card.Header>
                    <Card.Title className="text-base font-semibold">
                      Assigned Partner: {order.driver.name}
                    </Card.Title>
                  </Card.Header>
                  <Card.Content className="space-y-3">
                    <p className="text-xs text-muted">
                      {[order.driver.vehicleType, order.driver.vehicleNumber, order.driver.phone]
                        .filter(Boolean)
                        .join(' · ') || 'Delivery partner en route'}
                    </p>
                    {hasDriverCoords ? (
                      <MapPreview
                        point={{
                          latitude: Number(order.driver.latitude),
                          longitude: Number(order.driver.longitude),
                        }}
                        label={`${order.driver.name} (Live Location)`}
                        statusLabel={order.deliveryStatus?.replace(/_/g, ' ') ?? order.status}
                        compact
                      />
                    ) : null}
                  </Card.Content>
                </Card>
              ) : null}
            </div>

            <div className="space-y-4 lg:col-span-5">
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">Order Items</Card.Title>
                </Card.Header>
                <Card.Content className="space-y-3">
                  {(order.items ?? []).length === 0 ? (
                    <p className="text-xs text-muted">No line items recorded.</p>
                  ) : (
                    <div className="divide-y divide-separator">
                      {(order.items ?? []).map((item) => (
                        <div key={item.id} className="flex justify-between py-2 text-sm">
                          <span>
                            {item.quantity}× {item.itemName}
                          </span>
                          <span className="font-medium tabular-nums">
                            {formatCurrency(item.lineTotal, order.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <PriceSummary
                    summary={{
                      subtotal: Number(order.subtotal),
                      deliveryFee: Number(order.deliveryFee),
                      taxAmount: Number(order.taxAmount),
                      discountAmount: Number(order.discountAmount),
                      totalAmount: Number(order.totalAmount),
                    }}
                    currency={order.currency}
                  />
                </Card.Content>
              </Card>

              {order.timeline && order.timeline.length > 0 ? (
                <Card className="rounded-2xl border border-border bg-surface p-2">
                  <Card.Header>
                    <Card.Title className="text-base font-semibold">Status History</Card.Title>
                  </Card.Header>
                  <Card.Content className="divide-y divide-separator">
                    {order.timeline.map((entry, idx) => (
                      <div key={`${entry.toStatus}-${idx}`} className="py-2 text-xs">
                        <p className="font-semibold text-foreground capitalize">
                          {entry.toStatus.replace(/_/g, ' ')}
                        </p>
                        <p className="text-muted">
                          {new Date(entry.createdAt).toLocaleString()}
                          {entry.reason ? ` · ${entry.reason}` : ''}
                        </p>
                      </div>
                    ))}
                  </Card.Content>
                </Card>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </CustomerShell>
  );
}
