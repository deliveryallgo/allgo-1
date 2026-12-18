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
  packagingFee?: string;
  deliveryFee: string;
  deliveryTip?: string;
  taxAmount: string;
  discountAmount: string;
  totalAmount: string;
  currency: string;
  cutleryRequested?: boolean;
  deliveryInstructions?: string[];
  recipientName?: string | null;
  recipientPhone?: string | null;
  notes?: string | null;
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

interface OrderGstInvoice {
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
  totalAmount: number;
}

const ISSUE_OPTIONS = [
  { value: 'missing_item', label: 'Missing Item' },
  { value: 'wrong_item', label: 'Wrong Item' },
  { value: 'damaged_packaging', label: 'Damaged Packaging' },
  { value: 'quality_issue', label: 'Food Quality Issue' },
  { value: 'late_delivery', label: 'Late Delivery' },
] as const;

export default function OrderDetailClient({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [order, setOrder] = useState<OrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceData, setInvoiceData] = useState<OrderGstInvoice | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueType, setIssueType] =
    useState<(typeof ISSUE_OPTIONS)[number]['value']>('missing_item');
  const [issueDescription, setIssueDescription] = useState('');
  const [affectedItemIds, setAffectedItemIds] = useState<string[]>([]);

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
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onPress={() => setShowReview((prev) => !prev)}
                        >
                          Rate Order ★
                        </Button>
                        <Button size="sm" variant="outline" onPress={() => setIssueOpen(true)}>
                          Report Item Issue
                        </Button>
                      </>
                    ) : null}

                    <AppButton
                      size="sm"
                      variant="outline"
                      isLoading={busyAction === 'invoice'}
                      onPress={async () => {
                        setBusyAction('invoice');
                        try {
                          const inv = await customerApi.get<OrderGstInvoice>(
                            `/orders/${order.id}/invoice`,
                          );
                          setInvoiceData(inv);
                          setInvoiceOpen(true);
                        } catch (err) {
                          appToast.danger(
                            'Invoice unavailable',
                            err instanceof Error ? err.message : 'Unable to load GST invoice',
                          );
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                    >
                      View GST Invoice
                    </AppButton>

                    {order.storeId && (order.items?.length ?? 0) > 0 ? (
                      <AppButton
                        size="sm"
                        variant="secondary"
                        isLoading={busyAction === 'reorder'}
                        onPress={async () => {
                          setBusyAction('reorder');
                          try {
                            const res = await customerApi.post<{
                              addedCount: number;
                              skippedItems?: Array<{ itemName: string; reason: string }>;
                            }>(`/orders/${order.id}/reorder`);
                            const skipped = res.skippedItems?.length ?? 0;
                            appToast.success(
                              'Reorder ready',
                              skipped > 0
                                ? `${res.addedCount} added, ${skipped} unavailable skipped.`
                                : `${res.addedCount} item(s) added to cart.`,
                            );
                            if (res.addedCount > 0) {
                              router.push('/checkout');
                            }
                          } catch (err) {
                            appToast.danger(
                              'Reorder failed',
                              err instanceof Error ? err.message : 'Unable to reorder',
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        Reorder Items
                      </AppButton>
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

                  {order.cutleryRequested === false ||
                  order.recipientName ||
                  (order.deliveryInstructions?.length ?? 0) > 0 ||
                  Number(order.packagingFee ?? 0) > 0 ||
                  Number(order.deliveryTip ?? 0) > 0 ? (
                    <div className="space-y-1 rounded-xl border border-border bg-surface-secondary p-3 text-xs">
                      {order.cutleryRequested === false ? (
                        <p className="font-semibold text-success">No cutlery requested</p>
                      ) : null}
                      {order.recipientName ? (
                        <p className="text-foreground">
                          Recipient: {order.recipientName}
                          {order.recipientPhone ? ` (${order.recipientPhone})` : ''}
                        </p>
                      ) : null}
                      {order.deliveryInstructions && order.deliveryInstructions.length > 0 ? (
                        <p className="text-muted">
                          Delivery: {order.deliveryInstructions.join(' · ')}
                        </p>
                      ) : null}
                      {Number(order.packagingFee ?? 0) > 0 ? (
                        <p className="text-muted">
                          Restaurant Packaging: ₹{Number(order.packagingFee).toFixed(2)}
                        </p>
                      ) : null}
                      {Number(order.deliveryTip ?? 0) > 0 ? (
                        <p className="text-muted">
                          Delivery Partner Tip: ₹{Number(order.deliveryTip).toFixed(2)}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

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

        {invoiceOpen && invoiceData ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setInvoiceOpen(false)}
          >
            <div
              className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-surface p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-foreground">GST Tax Invoice</h3>
                <Button size="sm" variant="ghost" onPress={() => setInvoiceOpen(false)}>
                  ✕
                </Button>
              </div>
              <div className="space-y-1 rounded-xl border border-border bg-surface-secondary p-3 text-xs">
                <p className="font-semibold text-foreground">{invoiceData.invoiceNumber}</p>
                <p className="text-muted">{invoiceData.store.name}</p>
                {invoiceData.store.fssaiLicenseNumber ? (
                  <p className="text-muted">
                    FSSAI Lic. No. {invoiceData.store.fssaiLicenseNumber}
                  </p>
                ) : null}
              </div>
              <div className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted">Subtotal</span>
                  <span>₹{invoiceData.subtotal.toFixed(2)}</span>
                </div>
                {invoiceData.packagingFee > 0 ? (
                  <div className="flex justify-between">
                    <span className="text-muted">Packaging Fee</span>
                    <span>₹{invoiceData.packagingFee.toFixed(2)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between">
                  <span className="text-muted">
                    CGST ({invoiceData.taxBreakdown.cgstRatePercent}%)
                  </span>
                  <span>₹{invoiceData.taxBreakdown.cgstAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">
                    SGST ({invoiceData.taxBreakdown.sgstRatePercent}%)
                  </span>
                  <span>₹{invoiceData.taxBreakdown.sgstAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between border-t border-separator pt-2 text-sm font-bold">
                  <span>Invoice Total</span>
                  <span>₹{invoiceData.totalAmount.toFixed(2)}</span>
                </div>
              </div>
              <Button className="w-full" variant="primary" onPress={() => setInvoiceOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        ) : null}

        {issueOpen && order ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setIssueOpen(false)}
          >
            <div
              className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-surface p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-foreground">Report Order Issue</h3>
                <Button size="sm" variant="ghost" onPress={() => setIssueOpen(false)}>
                  ✕
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ISSUE_OPTIONS.map((opt) => (
                  <Button
                    key={opt.value}
                    size="sm"
                    variant={issueType === opt.value ? 'primary' : 'outline'}
                    onPress={() => setIssueType(opt.value)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
              {(order.items ?? []).length > 0 ? (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted">Affected items (optional)</p>
                  {(order.items ?? []).map((item) => {
                    const checked = affectedItemIds.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg border border-border px-3 py-1.5 text-xs"
                      >
                        <span>
                          {item.quantity}× {item.itemName}
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAffectedItemIds((prev) =>
                              checked ? prev.filter((id) => id !== item.id) : [...prev, item.id],
                            )
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              ) : null}
              <textarea
                rows={3}
                value={issueDescription}
                onChange={(e) => setIssueDescription(e.target.value)}
                placeholder="Describe what happened (at least 5 characters)..."
                className="w-full rounded-xl border border-border bg-background p-2.5 text-xs text-foreground"
              />
              <AppButton
                className="w-full"
                variant="primary"
                isLoading={busyAction === 'issue'}
                onPress={async () => {
                  if (issueDescription.trim().length < 5) {
                    appToast.warning('Description required', 'Enter at least 5 characters.');
                    return;
                  }
                  setBusyAction('issue');
                  try {
                    await customerApi.post(`/orders/${order.id}/issues`, {
                      issueType,
                      ...(affectedItemIds.length > 0 ? { affectedItemIds } : {}),
                      description: issueDescription.trim(),
                    });
                    appToast.success('Issue submitted', 'Support ticket created for this order.');
                    setIssueOpen(false);
                    setIssueDescription('');
                    setAffectedItemIds([]);
                  } catch (err) {
                    appToast.danger(
                      'Submit failed',
                      err instanceof Error ? err.message : 'Unable to submit issue',
                    );
                  } finally {
                    setBusyAction(null);
                  }
                }}
              >
                Submit Issue
              </AppButton>
            </div>
          </div>
        ) : null}
      </div>
    </CustomerShell>
  );
}
