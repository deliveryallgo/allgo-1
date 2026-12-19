import { ApiClientError } from '@org/api-client';
import { mobileCustomerApi } from '../lib/auth';

/**
 * Centralized API timing, polling, and cache configuration for the customer mobile app.
 */
export const API_CONFIG = {
  /** Base URL resolved from Expo public env (trailing slashes normalized). */
  baseUrl: (process.env['EXPO_PUBLIC_API_URL'] ?? '').replace(/\/+$/, ''),
  /** Default request timeout in milliseconds. */
  timeoutMs: 15_000,
  /** TTL for cached discovery data (services, banners, nearby stores). */
  catalogCacheTtlMs: 60_000,
  /** Live polling interval for notifications screen. */
  notificationsPollMs: 15_000,
  /** Live polling interval for active order/parcel/ride tracking. */
  trackingPollMs: 10_000,
} as const;

/**
 * Single source of truth for customer API endpoint paths.
 */
export const API_ENDPOINTS = {
  services: {
    list: (homeOnly = false) => (homeOnly ? '/services?homeOnly=true' : '/services'),
  },
  banners: {
    list: (placement?: string) =>
      placement ? `/banners?placement=${encodeURIComponent(placement)}` : '/banners',
  },
  discovery: {
    nearby: (params: URLSearchParams | string) => {
      const qs = typeof params === 'string' ? params : params.toString();
      return qs ? `/discovery/nearby?${qs}` : '/discovery/nearby';
    },
    dishes: (params: URLSearchParams | string) => {
      const qs = typeof params === 'string' ? params : params.toString();
      return qs ? `/discovery/dishes?${qs}` : '/discovery/dishes';
    },
  },
  catalog: {
    storeMenu: (storeId: string) => `/catalog/stores/${encodeURIComponent(storeId)}/customer-menu`,
    storeOffers: (storeId: string) => `/catalog/stores/${encodeURIComponent(storeId)}/offers`,
    item: (productId: string) => `/catalog/items/${encodeURIComponent(productId)}`,
    notifyMe: (itemId: string) => `/catalog/items/${encodeURIComponent(itemId)}/notify-me`,
  },
  cart: {
    mine: () => '/cart/mine',
    store: (storeId: string) => `/cart/${encodeURIComponent(storeId)}`,
    items: () => '/cart/items',
    item: (lineItemId: string) => `/cart/items/${encodeURIComponent(lineItemId)}`,
  },
  orders: {
    create: () => '/orders',
    mine: (limit = 50, offset = 0) => `/orders/mine?limit=${limit}&offset=${offset}`,
    detail: (orderId: string) => `/orders/${encodeURIComponent(orderId)}`,
    quote: () => '/orders/quote',
    bundleQuote: () => '/orders/bundle/quote',
    cancel: (orderId: string) => `/orders/${encodeURIComponent(orderId)}/cancel`,
    review: (orderId: string) => `/orders/${encodeURIComponent(orderId)}/review`,
    invoice: (orderId: string) => `/orders/${encodeURIComponent(orderId)}/invoice`,
    issues: (orderId: string) => `/orders/${encodeURIComponent(orderId)}/issues`,
    initiatePayment: (orderId: string) =>
      `/orders/${encodeURIComponent(orderId)}/payment/initiate`,
  },
  notifications: {
    list: () => '/notifications',
    preferences: () => '/notifications/preferences',
    markRead: (id: string) => `/notifications/${encodeURIComponent(id)}/read`,
    markAllRead: () => '/notifications/read-all',
  },
  customers: {
    account: () => '/customers/account',
    profile: () => '/customers/profile',
    addresses: () => '/customers/addresses',
    address: (id: string) => `/customers/addresses/${encodeURIComponent(id)}`,
    favorites: () => '/customers/favorites',
    toggleFavorite: () => '/customers/favorites/toggle',
  },
  devices: {
    sessions: () => '/devices/sessions',
    session: (sessionId: string) => `/devices/sessions/${encodeURIComponent(sessionId)}`,
  },
  wallet: {
    mine: () => '/wallet/mine',
  },
  content: {
    bySlug: (slug: string) => `/content/${encodeURIComponent(slug)}`,
  },
  support: {
    config: () => '/support/config',
    tickets: () => '/support/tickets',
    ticket: (ticketId: string) => `/support/tickets/${encodeURIComponent(ticketId)}`,
    messages: (ticketId: string) => `/support/tickets/${encodeURIComponent(ticketId)}/messages`,
  },
  laundry: {
    shops: () => '/laundry/shops',
    shopServices: (storeId: string) => `/laundry/shops/${encodeURIComponent(storeId)}/services`,
    bookings: () => '/laundry/bookings',
    booking: (bookingId: string) => `/laundry/bookings/${encodeURIComponent(bookingId)}`,
    cancel: (bookingId: string) => `/laundry/bookings/${encodeURIComponent(bookingId)}/cancel`,
    claim: (bookingId: string) => `/laundry/bookings/${encodeURIComponent(bookingId)}/claim`,
    intakeRespond: (bookingId: string) =>
      `/laundry/bookings/${encodeURIComponent(bookingId)}/intake-respond`,
    otp: (bookingId: string, leg: string) =>
      `/laundry/bookings/${encodeURIComponent(bookingId)}/otp/${encodeURIComponent(leg)}`,
    rate: (bookingId: string) => `/laundry/bookings/${encodeURIComponent(bookingId)}/rate`,
    refund: (bookingId: string) => `/laundry/bookings/${encodeURIComponent(bookingId)}/refund`,
    reschedule: (bookingId: string) =>
      `/laundry/bookings/${encodeURIComponent(bookingId)}/reschedule`,
    initiatePayment: (bookingId: string) =>
      `/laundry/bookings/${encodeURIComponent(bookingId)}/payment/initiate`,
  },
  parcels: {
    mine: () => '/parcels/mine',
    estimate: () => '/parcels/estimate',
    request: () => '/parcels/request',
    detail: (id: string) => `/parcels/${encodeURIComponent(id)}`,
    cancel: (id: string) => `/parcels/${encodeURIComponent(id)}/cancel`,
    proof: (id: string) => `/parcels/${encodeURIComponent(id)}/proof`,
    rate: (id: string) => `/parcels/${encodeURIComponent(id)}/rate`,
    rto: (id: string) => `/parcels/${encodeURIComponent(id)}/rto`,
    invoice: (id: string, query = '') => `/parcels/${encodeURIComponent(id)}/invoice${query}`,
  },
  rides: {
    categories: () => '/rides/categories',
    estimate: () => '/rides/estimate',
    handoff: () => '/rides/handoff',
    mine: () => '/rides/mine',
    request: () => '/rides/request',
    requestDetail: (tripId: string) => `/rides/requests/${encodeURIComponent(tripId)}`,
    cancel: (id: string) => `/rides/${encodeURIComponent(id)}/cancel`,
    trip: (tripId: string) => `/rides/trips/${encodeURIComponent(tripId)}`,
    lostItem: (tripId: string) => `/rides/trips/${encodeURIComponent(tripId)}/lost-item`,
    rate: (tripId: string) => `/rides/trips/${encodeURIComponent(tripId)}/rate`,
    share: (tripId: string) => `/rides/trips/${encodeURIComponent(tripId)}/share`,
    tip: (tripId: string) => `/rides/trips/${encodeURIComponent(tripId)}/tip`,
    safetyEvent: (tripId: string) => `/rides/trips/${encodeURIComponent(tripId)}/safety-event`,
    paymentIntent: (tripId: string) => `/rides/trips/${encodeURIComponent(tripId)}/payment/intent`,
  },
  uploads: {
    avatar: () => '/uploads/avatar',
    parcel: () => '/uploads/parcel',
  },
} as const;

/**
 * Resolve API media paths against `API_CONFIG.baseUrl`.
 */
export function resolveApiMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) {
    return API_CONFIG.baseUrl ? `${API_CONFIG.baseUrl}${trimmed}` : trimmed;
  }
  return trimmed;
}

/**
 * Safely extract a user-facing error message from API errors or unknown thrown values.
 */
export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof ApiClientError) {
    return err.message || fallback;
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

/**
 * Shared configured API client instance for customer service modules.
 */
export const customerApi = mobileCustomerApi;
