import type {
  AdminLaundryBookingRow,
  AdminOrderRow,
  AdminSafetyEventRow,
} from './admin-types';

const UNASSIGNED_ORDER_STATUSES = new Set([
  'confirmed',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
]);

const PICKUP_PENDING_LAUNDRY_STATUSES = new Set([
  'booking_placed',
  'accepted',
  'pickup_assigned',
]);

const RETURN_PENDING_LAUNDRY_STATUSES = new Set(['ready', 'out_for_delivery']);

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;

export function getOrderAgeMinutes(
  createdAt: string | Date | undefined,
  nowMs = Date.now(),
): number | null {
  if (!createdAt) return null;
  const ts = new Date(createdAt).getTime();
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.floor((nowMs - ts) / 60_000));
}

export function isUnassignedOrderOver5Min(
  order: AdminOrderRow,
  nowMs = Date.now(),
): boolean {
  if (!UNASSIGNED_ORDER_STATUSES.has(order.status)) return false;
  if (!order.createdAt) return false;
  const createdMs = new Date(order.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs > FIVE_MINUTES_MS;
}

export function isActiveSafetyEvent(event: AdminSafetyEventRow): boolean {
  return event.status === 'open' || event.status === 'acknowledged';
}

export function getOverdueLaundryLeg(
  booking: AdminLaundryBookingRow,
  nowMs = Date.now(),
): 'pickup' | 'delivery' | null {
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);

  if (PICKUP_PENDING_LAUNDRY_STATUSES.has(booking.status)) {
    if (booking.pickupWindowEnd) {
      const endMs = new Date(booking.pickupWindowEnd).getTime();
      if (Number.isFinite(endMs) && nowMs > endMs) return 'pickup';
    }
    if (
      booking.status === 'accepted' &&
      !booking.pickupPartnerId &&
      booking.createdAt
    ) {
      const createdMs = new Date(booking.createdAt).getTime();
      if (Number.isFinite(createdMs) && nowMs - createdMs > THIRTY_MINUTES_MS) {
        return 'pickup';
      }
    }
    if (booking.pickupDate && booking.pickupDate < todayStr) {
      return 'pickup';
    }
    return null;
  }

  if (RETURN_PENDING_LAUNDRY_STATUSES.has(booking.status)) {
    if (booking.deliveryWindowEnd) {
      const endMs = new Date(booking.deliveryWindowEnd).getTime();
      if (Number.isFinite(endMs) && nowMs > endMs) return 'delivery';
    }
    if (
      booking.status === 'ready' &&
      !booking.deliveryPartnerId &&
      (booking.updatedAt || booking.createdAt)
    ) {
      const refMs = new Date(booking.updatedAt ?? booking.createdAt ?? '').getTime();
      if (Number.isFinite(refMs) && nowMs - refMs > THIRTY_MINUTES_MS) {
        return 'delivery';
      }
    }
    if (booking.deliveryDate && booking.deliveryDate < todayStr) {
      return 'delivery';
    }
    return null;
  }

  return null;
}
