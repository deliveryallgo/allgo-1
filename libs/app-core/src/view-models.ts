import {
  DELIVERY_JOB_STATUSES,
  ORDER_STATUSES,
  RIDE_STATUSES,
  type DeliveryJobStatus,
  type OrderStatus,
  type RideStatus,
} from '@org/constants';
import type { FareEstimateResult } from '@org/types';
import { formatCurrency, roundMoney } from '@org/utils';
import type { CartLineItemData, OrderTimelineStep, PriceSummaryData } from './props';

const ORDER_HAPPY_PATH: OrderStatus[] = [
  ORDER_STATUSES.CONFIRMED,
  ORDER_STATUSES.MERCHANT_ACCEPTED,
  ORDER_STATUSES.PREPARING,
  ORDER_STATUSES.READY_FOR_PICKUP,
  ORDER_STATUSES.PARTNER_ASSIGNED,
  ORDER_STATUSES.PICKED_UP,
  ORDER_STATUSES.IN_TRANSIT,
  ORDER_STATUSES.DELIVERED,
];

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  created: 'Created',
  payment_pending: 'Payment Pending',
  confirmed: 'Confirmed',
  merchant_accepted: 'Accepted',
  preparing: 'Preparing',
  ready_for_pickup: 'Ready for Pickup',
  partner_assigned: 'Partner Assigned',
  picked_up: 'Picked Up',
  in_transit: 'In Transit',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  failed_delivery: 'Delivery Failed',
  refunded: 'Refunded',
};

const DELIVERY_STATUS_LABELS: Record<DeliveryJobStatus, string> = {
  pending_assignment: 'Pending Assignment',
  offered: 'Offered',
  accepted: 'Accepted',
  arrived_at_merchant: 'At Merchant',
  picked_up: 'Picked Up',
  arrived_at_customer: 'At Customer',
  delivered: 'Delivered',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const RIDE_STATUS_LABELS: Record<RideStatus, string> = {
  requested: 'Requested',
  handoff_offered: 'Ride Offer Pending',
  searching_partner: 'Searching Partner',
  partner_assigned: 'Partner Assigned',
  partner_arriving: 'Arriving',
  partner_arrived: 'Arrived',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled_by_customer: 'Cancelled by Customer',
  cancelled_by_partner: 'Cancelled by Partner',
  cancelled_by_system: 'Cancelled',
};

export function calculateCartSummary(
  items: CartLineItemData[],
  deliveryFee = 0,
  taxRatePercent = 0,
  discountAmount = 0,
): PriceSummaryData {
  const subtotal = roundMoney(
    items.reduce((sum, item) => sum + item.unitPrice * Math.max(0, item.quantity), 0),
  );
  const safeDelivery = roundMoney(Math.max(0, deliveryFee));
  const taxAmount = roundMoney((subtotal * Math.max(0, taxRatePercent)) / 100);
  const safeDiscount = roundMoney(Math.max(0, discountAmount));
  const totalAmount = roundMoney(Math.max(0, subtotal + safeDelivery + taxAmount - safeDiscount));
  return {
    subtotal,
    deliveryFee: safeDelivery,
    taxAmount,
    discountAmount: safeDiscount,
    totalAmount,
  };
}

export function getOrderStatusLabel(status: OrderStatus): string {
  return ORDER_STATUS_LABELS[status] ?? status;
}

export function getOrderTimelineSteps(currentStatus: OrderStatus): OrderTimelineStep[] {
  const currentIdx = ORDER_HAPPY_PATH.indexOf(currentStatus);
  return ORDER_HAPPY_PATH.map((status, idx) => ({
    status,
    label: getOrderStatusLabel(status),
    completed: currentIdx >= 0 && idx < currentIdx,
    current: idx === currentIdx,
  }));
}

export function getDeliveryStatusLabel(status: DeliveryJobStatus): string {
  return DELIVERY_STATUS_LABELS[status] ?? status;
}

export function getRideStatusLabel(status: RideStatus): string {
  return RIDE_STATUS_LABELS[status] ?? status;
}

export function formatRideEstimateSummary(estimate: FareEstimateResult): {
  title: string;
  fareLabel: string;
  etaLabel: string;
} {
  return {
    title: `${estimate.categoryName} (${estimate.vehicleType})`,
    fareLabel: formatCurrency(estimate.totalFare, estimate.currency),
    etaLabel: `${estimate.estimatedDurationMin} min • ${estimate.distanceKm} km`,
  };
}

export { DELIVERY_JOB_STATUSES, RIDE_STATUSES };

// ---------------------------------------------------------------------------
// Shared super-app view-model types (Food, Grocery, Rides, Laundry, Parcel)
// ---------------------------------------------------------------------------

export interface SharedLineItem {
  id: string;
  name: string;
  quantity: number;
  unitPrice: string | number;
  lineTotal?: string | number;
  mrp?: string | number;
  unitLabel?: string;
  modifiersSummary?: string;
  itemNote?: string;
  statusBadge?: string;
}

export type SharedFareRowTone = 'discount' | 'fee' | 'tax' | 'total';

export interface SharedFareRow {
  key: string;
  label: string;
  amount: number;
  tone?: SharedFareRowTone;
  hint?: string;
}

export interface SharedInvoiceData {
  invoiceNumber: string;
  orderNumber: string;
  issuedAt: string;
  sellerName: string;
  gstin?: string;
  buyerGstin?: string;
  fssaiLicenseNumber?: string;
  rows: SharedFareRow[];
  totalAmount: number;
  currency: string;
}

export interface SharedScheduleSlot {
  id: string;
  label: string;
  startsAt: string;
  endsAt: string;
  isAvailable: boolean;
}

export interface SharedStopPoint {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  sequence?: number;
  kind?: 'pickup' | 'stop' | 'dropoff';
}

export interface SharedTimelineStepDef {
  key: string;
  label: string;
}

export interface SharedIssueClaimValues {
  reasons: string[];
  itemIds: string[];
  note: string;
  photoUrls?: string[];
}

export interface SharedReviewExtras {
  tags: string[];
  subRatings: Record<string, number>;
}

/** Returns the whole-number percent discount when mrp exceeds price, otherwise 0. */
export function calculateDiscountPercent(price: string | number, mrp?: string | number): number {
  const p = Number(price);
  const m = Number(mrp);
  if (!Number.isFinite(p) || !Number.isFinite(m) || m <= 0 || m <= p) return 0;
  return Math.round(((m - p) / m) * 100);
}

/** Maps a flat list of step defs + current key onto completed/current flags. */
export function resolveTimelineSteps(
  defs: readonly SharedTimelineStepDef[],
  currentKey: string,
): Array<SharedTimelineStepDef & { completed: boolean; current: boolean }> {
  const currentIdx = defs.findIndex((d) => d.key === currentKey);
  return defs.map((d, idx) => ({
    ...d,
    completed: currentIdx >= 0 && idx < currentIdx,
    current: idx === currentIdx,
  }));
}
export const FOOD_TIMELINE_STEPS: readonly SharedTimelineStepDef[] = [
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'merchant_accepted', label: 'Accepted' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready_for_pickup', label: 'Ready for Pickup' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'in_transit', label: 'On the Way' },
  { key: 'delivered', label: 'Delivered' },
];

export const GROCERY_TIMELINE_STEPS: readonly SharedTimelineStepDef[] = [
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'picking', label: 'Picking Items' },
  { key: 'packed', label: 'Packed' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'in_transit', label: 'On the Way' },
  { key: 'delivered', label: 'Delivered' },
];

export const LAUNDRY_TIMELINE_STEPS: readonly SharedTimelineStepDef[] = [
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'intake', label: 'Intake & Count' },
  { key: 'washing', label: 'Washing' },
  { key: 'ironing', label: 'Ironing' },
  { key: 'ready_for_pickup', label: 'Ready for Delivery' },
  { key: 'in_transit', label: 'On the Way' },
  { key: 'delivered', label: 'Delivered' },
];

export const PARCEL_TIMELINE_STEPS: readonly SharedTimelineStepDef[] = [
  { key: 'confirmed', label: 'Booked' },
  { key: 'partner_assigned', label: 'Partner Assigned' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'rto', label: 'Returned to Sender' },
];

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function sortByKey<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    let idx = out.length;
    while (idx > 0 && keyOf(out[idx - 1]!).localeCompare(key) > 0) {
      idx -= 1;
    }
    out.splice(idx, 0, item);
  }
  return out;
}

/** Groups schedule slots by local calendar date (YYYY-MM-DD), sorted ascending; skips dates before minDate. */
export function groupSlotsByDate(
  slots: readonly SharedScheduleSlot[],
  minDate?: string | Date,
): Array<{ date: string; slots: SharedScheduleSlot[] }> {
  const minKey = minDate ? toDateKey(new Date(minDate)) : null;
  const groups = new Map<string, SharedScheduleSlot[]>();
  for (const slot of sortByKey(slots, (s) => s.startsAt)) {
    const start = new Date(slot.startsAt);
    if (Number.isNaN(start.getTime())) continue;
    const key = toDateKey(start);
    if (minKey && key < minKey) continue;
    const bucket = groups.get(key);
    if (bucket) bucket.push(slot);
    else groups.set(key, [slot]);
  }
  return sortByKey([...groups.entries()], ([date]) => date).map(([date, grouped]) => ({
    date,
    slots: grouped,
  }));
}

/** Sorts multi-stop route waypoints by sequence ascending without mutating the input array. */
export function sortStopsBySequence(stops: readonly SharedStopPoint[]): SharedStopPoint[] {
  const out: SharedStopPoint[] = [];
  for (const stop of stops) {
    const seq = stop.sequence ?? 0;
    let idx = out.length;
    while (idx > 0 && (out[idx - 1]!.sequence ?? 0) > seq) {
      idx -= 1;
    }
    out.splice(idx, 0, stop);
  }
  return out;
}
