'use client';

import type { ComponentProps } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Chip } from '@heroui/react';
import { APP_IDS, type OrderStatus } from '@org/constants';
import {
  AppButton,
  AppDrawer,
  AppErrorState,
  AppSpinner,
  InvoiceReceiptCard,
  IssueClaimSheet,
  LAUNDRY_TIMELINE_STEPS,
  OrderItemsList,
  OrderStatusTimeline,
  PriceSummary,
  ScheduleSlotPicker,
  StarRatingForm,
  appToast,
  useLiveEvents,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../../components/customer-shell';
import { API_BASE, customerApi } from '../../../../lib/auth';

type SharedInvoiceData = ComponentProps<typeof InvoiceReceiptCard>['data'];
type SharedScheduleSlot = ComponentProps<typeof ScheduleSlotPicker>['slots'][number];
type SharedFareRow = NonNullable<ComponentProps<typeof PriceSummary>['rows']>[number];
type SharedLineItem = ComponentProps<typeof OrderItemsList>['items'][number];
type SharedIssueClaimValues = Parameters<ComponentProps<typeof IssueClaimSheet>['onSubmit']>[0];

interface LaundryClaimRow {
  id: string;
  reasons: string[];
  note?: string | null;
  status: string;
  createdAt: string;
}

interface LaundryBookingDetail {
  id: string;
  storeId: string;
  status: string;
  processingStage?: string | null;
  pickupDate: string;
  pickupSlot: string;
  pickupWindowStart?: string | null;
  pickupWindowEnd?: string | null;
  deliveryDate: string;
  deliverySlot: string;
  deliveryWindowStart?: string | null;
  deliveryWindowEnd?: string | null;
  pickupAddress: string;
  instructions?: string | null;
  stainNotes?: string | null;
  carePreference?: string | null;
  isExpress?: boolean;
  expressFee?: string | number | null;
  couponCode?: string | null;
  discountAmount?: string | number | null;
  subtotalAmount: string;
  deliveryFee: string;
  totalAmount: string;
  actualWeightKg?: string | null;
  adjustedTotalAmount?: string | null;
  intakeApprovalStatus?: 'not_required' | 'pending_customer' | 'approved' | 'rejected' | string;
  deltaAmount?: string | number | null;
  deltaPaymentStatus?: string | null;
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
  claims?: LaundryClaimRow[];
}

const TERMINAL_STATUSES = new Set(['delivered', 'cancelled', 'rejected']);
const PRE_PICKUP_STATUSES = new Set(['booking_placed', 'accepted', 'pickup_assigned']);

const LAUNDRY_CLAIM_REASONS = [
  'Missing garment',
  'Stain not removed',
  'Color bleed or damage',
  'Wrong item returned',
  'Delayed delivery',
];

const SLOT_WINDOWS = [
  { label: '09:00 AM - 12:00 PM', startHour: 9, endHour: 12 },
  { label: '12:00 PM - 04:00 PM', startHour: 12, endHour: 16 },
  { label: '04:00 PM - 08:00 PM', startHour: 16, endHour: 20 },
] as const;

function buildUpcomingSlots(days = 5): SharedScheduleSlot[] {
  const slots: SharedScheduleSlot[] = [];
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  for (let d = 0; d < days; d += 1) {
    const day = new Date(base.getTime() + d * 86_400_000);
    const yyyy = day.getFullYear();
    const mm = String(day.getMonth() + 1).padStart(2, '0');
    const dd = String(day.getDate()).padStart(2, '0');
    const dateStr = `${yyyy}-${mm}-${dd}`;
    for (const win of SLOT_WINDOWS) {
      const startsAt = new Date(day);
      startsAt.setHours(win.startHour, 0, 0, 0);
      const endsAt = new Date(day);
      endsAt.setHours(win.endHour, 0, 0, 0);
      slots.push({
        id: `${dateStr}|${win.label}`,
        label: win.label,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        isAvailable: endsAt.getTime() > Date.now(),
      });
    }
  }
  return slots;
}

function resolveLaundryTimelineKey(booking: LaundryBookingDetail): string {
  if (booking.status === 'delivered') return 'delivered';
  if (booking.status === 'out_for_delivery') return 'in_transit';
  if (booking.status === 'ready' || booking.processingStage === 'ready') return 'ready_for_pickup';
  if (booking.processingStage === 'ironing') return 'ironing';
  if (booking.processingStage === 'washing') return 'washing';
  if (booking.status === 'processing' || booking.garmentTagCode || booking.actualWeightKg) {
    return 'intake';
  }
  if (booking.status === 'picked_up') return 'picked_up';
  return 'confirmed';
}

export default function LaundryDetailClient({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [booking, setBooking] = useState<LaundryBookingDetail | null>(null);
  const [invoice, setInvoice] = useState<SharedInvoiceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [intakeResponding, setIntakeResponding] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [handoverOtp, setHandoverOtp] = useState<{ leg: string; otp: string } | null>(null);
  const [generatingOtp, setGeneratingOtp] = useState(false);

  // Reschedule drawer
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<'pickup' | 'delivery'>('delivery');
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [selectedSlotObj, setSelectedSlotObj] = useState<SharedScheduleSlot | null>(null);
  const [rescheduling, setRescheduling] = useState(false);

  // Issue claim sheet
  const [claimOpen, setClaimOpen] = useState(false);
  const [submittingClaim, setSubmittingClaim] = useState(false);

  const upcomingSlots = useMemo(() => buildUpcomingSlots(5), []);

  const loadBooking = useCallback(async () => {
    setError(null);
    try {
      const [res, invoiceRes] = await Promise.all([
        customerApi.get<LaundryBookingDetail>(`/laundry/bookings/${bookingId}`),
        customerApi
          .get<SharedInvoiceData>(`/laundry/bookings/${bookingId}/invoice`)
          .catch(() => null),
      ]);
      setBooking(res);
      if (invoiceRes) {
        setInvoice(invoiceRes);
      }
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

  const handleIntakeRespond = async (decision: 'approve' | 'reject') => {
    if (!booking) return;
    setIntakeResponding(true);
    try {
      await customerApi.post(`/laundry/bookings/${booking.id}/intake-respond`, { decision });
      appToast.success(
        decision === 'approve' ? 'Adjustment approved' : 'Adjustment rejected',
        decision === 'approve'
          ? 'Your updated laundry bill has been confirmed.'
          : 'The laundry hub has been notified.',
      );
      await loadBooking();
    } catch (err) {
      appToast.danger('Response failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setIntakeResponding(false);
    }
  };

  const handleConfirmReschedule = async () => {
    if (!booking || !selectedSlotId || !selectedSlotObj) return;
    const [datePart, slotLabel] = selectedSlotId.split('|');
    if (!datePart || !slotLabel) return;
    setRescheduling(true);
    try {
      const payload =
        rescheduleTarget === 'pickup'
          ? {
              pickupDate: datePart,
              pickupSlot: slotLabel,
              pickupWindowStart: selectedSlotObj.startsAt,
              pickupWindowEnd: selectedSlotObj.endsAt,
            }
          : {
              deliveryDate: datePart,
              deliverySlot: slotLabel,
              deliveryWindowStart: selectedSlotObj.startsAt,
              deliveryWindowEnd: selectedSlotObj.endsAt,
            };
      await customerApi.post(`/laundry/bookings/${booking.id}/reschedule`, payload);
      setRescheduleOpen(false);
      appToast.success('Slot rescheduled', `${datePart} · ${slotLabel}`);
      await loadBooking();
    } catch (err) {
      appToast.danger('Reschedule failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setRescheduling(false);
    }
  };

  const handleSubmitClaim = async (values: SharedIssueClaimValues) => {
    if (!booking) return;
    setSubmittingClaim(true);
    try {
      await customerApi.post(`/laundry/bookings/${booking.id}/claim`, values);
      setClaimOpen(false);
      appToast.success('Issue claim submitted', 'Our team will review your claim shortly.');
      await loadBooking();
    } catch (err) {
      appToast.danger('Claim failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setSubmittingClaim(false);
    }
  };

  const handleGenerateOtp = async (leg: 'pickup' | 'delivery') => {
    if (!booking) return;
    setGeneratingOtp(true);
    try {
      const res = await customerApi.post<{ leg: string; otp: string }>(
        `/laundry/bookings/${booking.id}/otp/${leg}`,
      );
      setHandoverOtp(res);
      appToast.info(`${leg === 'pickup' ? 'Pickup' : 'Delivery'} OTP`, `Code: ${res.otp}`);
    } catch (err) {
      appToast.danger('OTP error', err instanceof Error ? err.message : 'Error');
    } finally {
      setGeneratingOtp(false);
    }
  };

  const handleRequestRefund = async () => {
    if (!booking) return;
    setRefunding(true);
    try {
      await customerApi.post(`/laundry/bookings/${booking.id}/refund`, {
        reason: 'Customer requested booking refund',
      });
      appToast.success('Refund processed', 'Eligible refund credited to your wallet.');
      await loadBooking();
    } catch (err) {
      appToast.danger('Refund failed', err instanceof Error ? err.message : 'Error');
    } finally {
      setRefunding(false);
    }
  };

  const isCancelledOrRejected = booking?.status === 'cancelled' || booking?.status === 'rejected';
  const canReschedule = Boolean(
    booking && !TERMINAL_STATUSES.has(booking.status) && booking.status !== 'out_for_delivery',
  );
  const canPickupReschedule = Boolean(booking && PRE_PICKUP_STATUSES.has(booking.status));

  const sharedItems: SharedLineItem[] = (booking?.items ?? []).map((item) => ({
    id: item.id,
    name: item.serviceName,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
  }));

  const expressFeeNum = Number(booking?.expressFee ?? 0) || 0;
  const discountNum = Number(booking?.discountAmount ?? 0) || 0;
  const deltaNum = Number(booking?.deltaAmount ?? 0) || 0;
  const effectiveTotal =
    booking?.adjustedTotalAmount !== null &&
    booking?.adjustedTotalAmount !== undefined &&
    booking?.intakeApprovalStatus !== 'rejected'
      ? Number(booking.adjustedTotalAmount)
      : Number(booking?.totalAmount ?? 0);

  const extraFareRows: SharedFareRow[] = [];
  if (expressFeeNum > 0) {
    extraFareRows.push({
      key: 'express',
      label: 'Express Turnaround',
      amount: expressFeeNum,
      tone: 'fee',
    });
  }
  if (deltaNum !== 0) {
    extraFareRows.push({
      key: 'delta',
      label: 'Hub Intake Adjustment',
      amount: deltaNum,
      tone: deltaNum < 0 ? 'discount' : 'fee',
      hint: booking?.intakeApprovalStatus?.replace(/_/g, ' '),
    });
  }

  const activeOtpLeg: 'pickup' | 'delivery' | null = booking
    ? booking.status === 'pickup_assigned' || booking.status === 'accepted'
      ? 'pickup'
      : booking.status === 'out_for_delivery' || booking.status === 'ready'
        ? 'delivery'
        : null
    : null;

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
                    <div className="flex flex-wrap items-center gap-2">
                      {booking.isExpress ? (
                        <Chip size="sm" color="warning" variant="soft">
                          Express
                        </Chip>
                      ) : null}
                      {booking.carePreference ? (
                        <Chip size="sm" color="default" variant="soft">
                          <span className="capitalize">Care: {booking.carePreference}</span>
                        </Chip>
                      ) : null}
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
                  {isCancelledOrRejected ? (
                    <div className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm font-medium text-danger">
                      {booking.status === 'rejected'
                        ? 'This booking was declined by the laundry hub.'
                        : 'This laundry booking was cancelled.'}
                    </div>
                  ) : (
                    <OrderStatusTimeline
                      status={'confirmed' as OrderStatus}
                      stepDefs={LAUNDRY_TIMELINE_STEPS}
                      currentKey={resolveLaundryTimelineKey(booking)}
                    />
                  )}

                  {booking.intakeApprovalStatus === 'pending_customer' ? (
                    <div className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
                      <p className="text-sm font-semibold text-foreground">
                        Hub Intake Adjustment Approval Required
                      </p>
                      <p className="text-xs text-muted">
                        After weighing ({booking.actualWeightKg ?? '—'} kg), the total changed from{' '}
                        {formatCurrency(Number(booking.totalAmount), 'INR')} to{' '}
                        {formatCurrency(Number(booking.adjustedTotalAmount), 'INR')} (
                        {deltaNum > 0
                          ? `+${formatCurrency(deltaNum, 'INR')} payable`
                          : `${formatCurrency(Math.abs(deltaNum), 'INR')} wallet refund`}
                        ).
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <AppButton
                          size="sm"
                          variant="primary"
                          isLoading={intakeResponding}
                          onPress={() => void handleIntakeRespond('approve')}
                        >
                          {deltaNum > 0
                            ? `Approve (+${formatCurrency(deltaNum, 'INR')})`
                            : 'Approve Refund'}
                        </AppButton>
                        <AppButton
                          size="sm"
                          variant="danger"
                          isLoading={intakeResponding}
                          onPress={() => void handleIntakeRespond('reject')}
                        >
                          Reject Adjustment
                        </AppButton>
                      </div>
                    </div>
                  ) : null}

                  {activeOtpLeg ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-secondary p-3">
                      <div className="text-xs">
                        <p className="font-semibold text-foreground">
                          {activeOtpLeg === 'pickup'
                            ? 'Pickup Handover OTP'
                            : 'Delivery Handover OTP'}
                        </p>
                        <p className="text-muted">
                          Generate a 4-digit OTP to verify garment handover with the rider.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {handoverOtp && handoverOtp.leg === activeOtpLeg ? (
                          <code className="rounded-lg bg-accent/10 px-3 py-1 font-mono text-base font-bold tracking-widest text-accent">
                            {handoverOtp.otp}
                          </code>
                        ) : null}
                        <AppButton
                          size="sm"
                          variant="secondary"
                          isLoading={generatingOtp}
                          onPress={() => void handleGenerateOtp(activeOtpLeg)}
                        >
                          Get OTP
                        </AppButton>
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                    {canReschedule ? (
                      <AppButton
                        size="sm"
                        variant="secondary"
                        onPress={() => {
                          setRescheduleTarget(canPickupReschedule ? 'pickup' : 'delivery');
                          setSelectedSlotId(null);
                          setSelectedSlotObj(null);
                          setRescheduleOpen(true);
                        }}
                      >
                        Reschedule Slot
                      </AppButton>
                    ) : null}
                    <AppButton size="sm" variant="secondary" onPress={() => setClaimOpen(true)}>
                      Report an Issue
                    </AppButton>
                    {TERMINAL_STATUSES.has(booking.status) &&
                    booking.paymentStatus === 'captured' ? (
                      <AppButton
                        size="sm"
                        variant="secondary"
                        isLoading={refunding}
                        onPress={() => void handleRequestRefund()}
                      >
                        Request Wallet Refund
                      </AppButton>
                    ) : null}
                    {['booking_placed', 'accepted'].includes(booking.status) ? (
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
                            appToast.danger(
                              'Cancel failed',
                              err instanceof Error ? err.message : 'Error',
                            );
                          } finally {
                            setCancelling(false);
                          }
                        }}
                      >
                        Cancel Booking
                      </AppButton>
                    ) : null}
                  </div>
                </Card.Content>
              </Card>

              {booking.claims && booking.claims.length > 0 ? (
                <Card className="rounded-2xl border border-border bg-surface p-4">
                  <p className="mb-2 text-sm font-semibold text-foreground">
                    Submitted Claims ({booking.claims.length})
                  </p>
                  <div className="space-y-2">
                    {booking.claims.map((claim) => (
                      <div
                        key={claim.id}
                        className="rounded-xl border border-border bg-surface-secondary p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {claim.reasons.join(', ')}
                          </span>
                          <Chip size="sm" color="warning" variant="soft">
                            {claim.status}
                          </Chip>
                        </div>
                        {claim.note ? <p className="mt-1 text-muted">{claim.note}</p> : null}
                      </div>
                    ))}
                  </div>
                </Card>
              ) : null}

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
                  <Card.Title className="text-base font-semibold">
                    Hub Intake &amp; Garments
                  </Card.Title>
                </Card.Header>
                <Card.Content className="space-y-3 text-sm">
                  <div className="rounded-xl border border-border bg-surface-secondary p-3 text-xs">
                    <p className="font-medium text-foreground">Pickup &amp; Return Address</p>
                    <p className="mt-0.5 text-muted">{booking.pickupAddress}</p>
                    {booking.instructions ? (
                      <p className="mt-1 text-muted italic">Note: {booking.instructions}</p>
                    ) : null}
                    {booking.stainNotes ? (
                      <p className="mt-1 text-foreground">Stain Notes: {booking.stainNotes}</p>
                    ) : null}
                  </div>

                  {booking.garmentTagCode ||
                  booking.actualWeightKg ||
                  booking.adjustedTotalAmount ? (
                    <div className="space-y-1 rounded-xl border border-accent/30 bg-accent/5 p-3 text-xs">
                      <p className="font-semibold text-foreground">Hub Inspection Telemetry</p>
                      {booking.garmentTagCode ? (
                        <p className="font-mono text-muted">
                          Garment Tag: {booking.garmentTagCode}
                        </p>
                      ) : null}
                      {booking.actualWeightKg ? (
                        <p className="text-muted">Weighed at Hub: {booking.actualWeightKg} kg</p>
                      ) : null}
                      {booking.adjustedTotalAmount ? (
                        <p className="font-semibold text-foreground">
                          Adjusted Total:{' '}
                          {formatCurrency(Number(booking.adjustedTotalAmount), 'INR')}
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

                  {sharedItems.length > 0 ? (
                    <OrderItemsList items={sharedItems} currency="INR" />
                  ) : null}

                  <PriceSummary
                    summary={{
                      subtotal: Number.parseFloat(booking.subtotalAmount) || 0,
                      deliveryFee: Number.parseFloat(booking.deliveryFee) || 0,
                      taxAmount: 0,
                      discountAmount: discountNum,
                      totalAmount: Number.isFinite(effectiveTotal) ? effectiveTotal : 0,
                    }}
                    rows={extraFareRows}
                    currency="INR"
                  />
                </Card.Content>
              </Card>

              {invoice ? <InvoiceReceiptCard data={invoice} /> : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Reschedule Drawer with shared ScheduleSlotPicker */}
      <AppDrawer
        isOpen={rescheduleOpen}
        onOpenChange={(open) => {
          if (!rescheduling) setRescheduleOpen(open);
        }}
        title="Reschedule Laundry Slot"
        footer={
          <AppButton
            variant="primary"
            className="w-full"
            isDisabled={!selectedSlotId}
            isLoading={rescheduling}
            onPress={() => void handleConfirmReschedule()}
          >
            Confirm Reschedule
          </AppButton>
        }
      >
        <div className="space-y-4">
          {canPickupReschedule ? (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={rescheduleTarget === 'pickup' ? 'primary' : 'outline'}
                onPress={() => setRescheduleTarget('pickup')}
              >
                Pickup Slot
              </Button>
              <Button
                size="sm"
                variant={rescheduleTarget === 'delivery' ? 'primary' : 'outline'}
                onPress={() => setRescheduleTarget('delivery')}
              >
                Delivery Slot
              </Button>
            </div>
          ) : null}
          <ScheduleSlotPicker
            slots={upcomingSlots}
            value={selectedSlotId}
            onChange={(slotId, slot) => {
              setSelectedSlotId(slotId);
              setSelectedSlotObj(slot);
            }}
            title={`Select ${rescheduleTarget === 'pickup' ? 'Pickup' : 'Return Delivery'} Window`}
          />
        </div>
      </AppDrawer>

      {/* Shared IssueClaimSheet */}
      <IssueClaimSheet
        open={claimOpen}
        title="Report Laundry Issue"
        reasons={LAUNDRY_CLAIM_REASONS}
        items={sharedItems}
        isSubmitting={submittingClaim}
        onSubmit={(values) => void handleSubmitClaim(values)}
        onClose={() => {
          if (!submittingClaim) setClaimOpen(false);
        }}
      />
    </CustomerShell>
  );
}
