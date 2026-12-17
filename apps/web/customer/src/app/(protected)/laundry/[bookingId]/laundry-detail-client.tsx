'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Chip } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import {
  AppButton,
  AppErrorState,
  AppSpinner,
  StarRatingForm,
  appToast,
  useLiveEvents,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../../components/customer-shell';
import { API_BASE, customerApi } from '../../../../lib/auth';

interface LaundryBookingDetail {
  id: string;
  storeId: string;
  status: string;
  processingStage?: string | null;
  pickupDate: string;
  pickupSlot: string;
  deliveryDate: string;
  deliverySlot: string;
  pickupAddress: string;
  instructions?: string | null;
  subtotalAmount: string;
  deliveryFee: string;
  totalAmount: string;
  actualWeightKg?: string | null;
  adjustedTotalAmount?: string | null;
  garmentTagCode?: string | null;
  inspectionPhotoUrls?: string[];
  paymentMethod: string;
  paymentStatus: string;
  rating?: number | null;
  reviewComment?: string | null;
  createdAt: string;
  items?: Array<{
    id: string;
    serviceName: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
}

const LAUNDRY_STEPS = [
  { key: 'booking_placed', label: 'Booking Placed' },
  { key: 'accepted', label: 'Hub Accepted' },
  { key: 'pickup_assigned', label: 'Pickup Partner Assigned' },
  { key: 'picked_up', label: 'Garments Picked Up' },
  { key: 'processing', label: 'Washing & Ironing' },
  { key: 'ready', label: 'Ready for Return' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'delivered', label: 'Delivered' },
] as const;

export default function LaundryDetailClient({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [booking, setBooking] = useState<LaundryBookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadBooking = useCallback(async () => {
    setError(null);
    try {
      const res = await customerApi.get<LaundryBookingDetail>(`/laundry/bookings/${bookingId}`);
      setBooking(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load laundry booking');
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    void loadBooking();
  }, [loadBooking]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.CUSTOMER,
    onEvent: (event) => {
      if (event.entityType === 'laundry' && event.entityId === bookingId) {
        void loadBooking();
      }
    },
  });

  const currentIdx = booking
    ? LAUNDRY_STEPS.findIndex((s) => s.key === booking.status)
    : -1;

  return (
    <CustomerShell activeNav="laundry">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="outline" onPress={() => router.push('/laundry')}>
            ← Back to Laundry
          </Button>
          <Button size="sm" variant="ghost" onPress={() => void loadBooking()}>
            Refresh Status
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <AppSpinner label="Loading laundry booking..." />
          </div>
        ) : error ? (
          <AppErrorState
            title="Could not load booking"
            message={error}
            onRetry={() => void loadBooking()}
          />
        ) : booking ? (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-5 lg:col-span-7">
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Card.Title className="text-xl font-bold">
                        Laundry Booking #{booking.id.slice(0, 8)}
                      </Card.Title>
                      <p className="text-xs text-muted">
                        Pickup {booking.pickupDate} ({booking.pickupSlot}) · Return{' '}
                        {booking.deliveryDate} ({booking.deliverySlot})
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Chip size="sm" color="accent" variant="soft">
                        <span className="capitalize">{booking.status.replace(/_/g, ' ')}</span>
                      </Chip>
                      {booking.processingStage ? (
                        <Chip size="sm" color="success" variant="soft">
                          <span className="capitalize">{booking.processingStage}</span>
                        </Chip>
                      ) : null}
                    </div>
                  </div>
                </Card.Header>
                <Card.Content className="space-y-4">
                  <div className="space-y-2.5">
                    {LAUNDRY_STEPS.map((step, idx) => {
                      const completed = currentIdx >= 0 && idx < currentIdx;
                      const current = idx === currentIdx;
                      return (
                        <div key={step.key} className="flex items-center gap-3">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                              completed
                                ? 'border-success bg-success text-white'
                                : current
                                  ? 'border-accent bg-accent text-accent-foreground'
                                  : 'border-border bg-surface text-muted'
                            }`}
                          >
                            {completed ? '✓' : idx + 1}
                          </span>
                          <span
                            className={`text-sm ${
                              completed || current ? 'font-medium text-foreground' : 'text-muted'
                            }`}
                          >
                            {step.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {['booking_placed', 'accepted'].includes(booking.status) ? (
                    <div className="border-t border-border pt-3">
                      <AppButton
                        size="sm"
                        variant="danger"
                        isLoading={cancelling}
                        onPress={async () => {
                          setCancelling(true);
                          try {
                            await customerApi.post(`/laundry/bookings/${booking.id}/cancel`);
                            appToast.info('Laundry booking cancelled');
                            await loadBooking();
                          } catch (err) {
                            appToast.danger('Cancel failed', err instanceof Error ? err.message : 'Error');
                          } finally {
                            setCancelling(false);
                          }
                        }}
                      >
                        Cancel Booking
                      </AppButton>
                    </div>
                  ) : null}
                </Card.Content>
              </Card>

              {booking.status === 'delivered' && !booking.rating ? (
                <StarRatingForm
                  title="Rate Your Laundry Service"
                  placeholder="How were the wash quality, folding, and delivery?"
                  onSubmit={async (rating, reviewComment) => {
                    await customerApi.post(`/laundry/bookings/${booking.id}/rate`, {
                      rating,
                      reviewComment: reviewComment || undefined,
                    });
                    appToast.success('Thank you!', 'Laundry rating submitted.');
                    await loadBooking();
                  }}
                />
              ) : booking.rating ? (
                <Card className="rounded-2xl border border-border bg-surface p-4">
                  <p className="text-sm font-semibold text-foreground">
                    Your Rating: {booking.rating} ★
                  </p>
                  {booking.reviewComment ? (
                    <p className="mt-1 text-xs text-muted">{booking.reviewComment}</p>
                  ) : null}
                </Card>
              ) : null}
            </div>

            <div className="space-y-4 lg:col-span-5">
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">Hub Intake &amp; Garments</Card.Title>
                </Card.Header>
                <Card.Content className="space-y-3 text-sm">
                  <div className="rounded-xl border border-border bg-surface-secondary p-3 text-xs">
                    <p className="font-medium text-foreground">Pickup &amp; Return Address</p>
                    <p className="mt-0.5 text-muted">{booking.pickupAddress}</p>
                    {booking.instructions ? (
                      <p className="mt-1 italic text-muted">Note: {booking.instructions}</p>
                    ) : null}
                  </div>

                  {(booking.garmentTagCode ||
                    booking.actualWeightKg ||
                    booking.adjustedTotalAmount) ? (
                    <div className="space-y-1 rounded-xl border border-accent/30 bg-accent/5 p-3 text-xs">
                      <p className="font-semibold text-foreground">Hub Inspection Telemetry</p>
                      {booking.garmentTagCode ? (
                        <p className="font-mono text-muted">Garment Tag: {booking.garmentTagCode}</p>
                      ) : null}
                      {booking.actualWeightKg ? (
                        <p className="text-muted">Weighed at Hub: {booking.actualWeightKg} kg</p>
                      ) : null}
                      {booking.adjustedTotalAmount ? (
                        <p className="font-semibold text-foreground">
                          Adjusted Total: {formatCurrency(Number(booking.adjustedTotalAmount), 'INR')}
                        </p>
                      ) : null}
                      {booking.inspectionPhotoUrls && booking.inspectionPhotoUrls.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {booking.inspectionPhotoUrls.map((url, idx) => (
                            <a
                              key={`${url}-${idx}`}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-accent underline"
                            >
                              Inspection Photo #{idx + 1}
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="divide-y divide-separator">
                    {(booking.items ?? []).map((item) => (
                      <div key={item.id} className="flex justify-between py-2 text-xs">
                        <span>
                          {item.quantity}× {item.serviceName}
                        </span>
                        <span className="font-medium tabular-nums">
                          {formatCurrency(Number(item.lineTotal), 'INR')}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1 border-t border-border pt-2 text-xs">
                    <div className="flex justify-between text-muted">
                      <span>Subtotal</span>
                      <span>{formatCurrency(Number(booking.subtotalAmount), 'INR')}</span>
                    </div>
                    <div className="flex justify-between text-muted">
                      <span>Pickup &amp; Delivery Fee</span>
                      <span>{formatCurrency(Number(booking.deliveryFee), 'INR')}</span>
                    </div>
                    <div className="flex justify-between text-sm font-semibold text-foreground">
                      <span>Final Total</span>
                      <span>
                        {formatCurrency(
                          Number(booking.adjustedTotalAmount ?? booking.totalAmount),
                          'INR',
                        )}
                      </span>
                    </div>
                  </div>
                </Card.Content>
              </Card>
            </div>
          </div>
        ) : null}
      </div>
    </CustomerShell>
  );
}
