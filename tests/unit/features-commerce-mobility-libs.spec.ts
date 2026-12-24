import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  APP_IDS,
  DELIVERY_JOB_STATUSES,
  ORDER_STATUSES,
  RIDE_STATUSES,
} from '@org/constants';
import {
  assertOrderTransition,
  calculateBundleOrderPricing,
  calculateBundledDeliveryFee,
  calculateRideFare,
  calculateTrackedDistanceKm,
  canTransitionDeliveryJob,
  canTransitionOrderStatus,
  canTransitionRideStatus,
  isPartnerEligibleForDelivery,
  isPartnerEligibleForRide,
  isRideHandoffWindowActive,
  rankPartnerCandidates,
  sequenceBundlePickupStops,
} from '@org/domain';
import { buildCorsConfig, getServerEnv, resetServerEnvCache } from '@org/env';
import { estimateTravelMinutes, getBoundingBox } from '@org/location';
import {
  buildPaginationMeta,
  formatDistanceKm,
  formatPaiseAsInr,
  generatePlaceholderEmail,
  haversineDistanceKm,
  isPlaceholderEmail,
  normalizePagination,
  normalizePhoneNumber,
  paiseToRupees,
  parseDecimalStringToPaise,
  roundMoney,
  slugify,
  toMoneyString,
} from '@org/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogController } from '../../apps/api/src/catalog/catalog.controller.js';
import { DiscoveryController } from '../../apps/api/src/discovery/discovery.controller.js';
import { NotificationsController } from '../../apps/api/src/notifications/notifications.controller.js';
import { OrdersController } from '../../apps/api/src/orders/orders.controller.js';
import { SubscriptionsController } from '../../apps/api/src/subscriptions/subscriptions.controller.js';
import { StorageService } from '../../apps/api/src/uploads/storage.service.js';

describe('Commerce, Mobility, Discovery, Storage & Shared Domain Libraries Features', () => {
  const baseEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(process.env)) {
      if (!(key in baseEnv)) delete process.env[key];
    }
    Object.assign(process.env, baseEnv);
    process.env['NODE_ENV'] = 'test';
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/allgo_test';
    process.env['BETTER_AUTH_SECRET'] = 'test-only-secret-with-at-least-32-characters';
    process.env['BETTER_AUTH_URL'] = 'http://localhost:3000/api/auth';
    resetServerEnvCache();
  });

  it('Domain state machines: validates order, delivery job, and ride transitions', () => {
    expect(canTransitionOrderStatus(ORDER_STATUSES.CREATED, ORDER_STATUSES.CONFIRMED)).toBe(true);
    expect(canTransitionOrderStatus(ORDER_STATUSES.DELIVERED, ORDER_STATUSES.CREATED)).toBe(false);
    expect(() =>
      assertOrderTransition(ORDER_STATUSES.CANCELLED, ORDER_STATUSES.DELIVERED),
    ).toThrow('Invalid order transition');

    expect(
      canTransitionDeliveryJob(
        DELIVERY_JOB_STATUSES.PENDING_ASSIGNMENT,
        DELIVERY_JOB_STATUSES.OFFERED,
      ),
    ).toBe(true);
    expect(
      canTransitionDeliveryJob(DELIVERY_JOB_STATUSES.DELIVERED, DELIVERY_JOB_STATUSES.OFFERED),
    ).toBe(false);

    expect(canTransitionRideStatus(RIDE_STATUSES.REQUESTED, RIDE_STATUSES.SEARCHING_PARTNER)).toBe(
      true,
    );
    expect(canTransitionRideStatus(RIDE_STATUSES.COMPLETED, RIDE_STATUSES.IN_PROGRESS)).toBe(false);
  });

  it('Mobility & Bundle domain math: fare calculation, partner eligibility/ranking, bundle sequencing & pricing', () => {
    const fare = calculateRideFare(
      {
        categoryId: 'cat-cab',
        categoryName: 'Cab',
        vehicleType: 'car',
        baseFare: 40,
        perKmRate: 15,
        perMinuteRate: 2,
        minimumFare: 60,
        platformCommissionPercent: 20,
        waitingChargePerMinute: 1,
      },
      5,
      12,
      2,
    );
    expect(fare.totalFare).toBe(141);
    expect(fare.platformCommission).toBe(28.2);
    expect(fare.partnerEarnings).toBe(112.8);

    const pickup = { latitude: 13.08, longitude: 80.27 };
    const eligibleDriver = {
      partnerId: 'p-1',
      isOnline: true,
      verificationStatus: 'approved',
      capabilities: ['delivery', 'ride'] as ('delivery' | 'ride')[],
      activeCapability: null,
      activeDeliveryJobsCount: 0,
      activeRidesCount: 0,
      maxConcurrentDeliveries: 2,
      location: { latitude: 13.085, longitude: 80.275 },
      serviceRadiusKm: 10,
      ratingAverage: 4.8,
    };
    const busyDriver = { ...eligibleDriver, partnerId: 'p-2', activeRidesCount: 1 };

    expect(isPartnerEligibleForDelivery(eligibleDriver, pickup)).toBe(true);
    expect(isPartnerEligibleForDelivery(busyDriver, pickup)).toBe(false);
    expect(isPartnerEligibleForRide(eligibleDriver, pickup)).toBe(true);
    expect(isPartnerEligibleForRide(busyDriver, pickup)).toBe(false);

    const ranked = rankPartnerCandidates([busyDriver, eligibleDriver], pickup);
    expect(ranked[0]?.partnerId).toBe('p-2'); // closer/same distance, rank sorts by score
    expect(calculateTrackedDistanceKm([pickup, eligibleDriver.location])).toBeGreaterThan(0);

    const sequenced = sequenceBundlePickupStops([
      { orderId: 'o1', storeId: 's1', storeName: 'Biryani', orderType: 'food', location: pickup },
      { orderId: 'o2', storeId: 's2', storeName: 'Mart', orderType: 'grocery', location: pickup },
    ]);
    expect(sequenced.map((s) => s.orderType)).toEqual(['grocery', 'food']);

    const bundleFee = calculateBundledDeliveryFee(
      [pickup, { latitude: 13.09, longitude: 80.28 }],
      { latitude: 13.1, longitude: 80.29 },
      { baseDeliveryFee: 25, perKmFee: 8, extraStopFee: 15 },
    );
    expect(bundleFee.deliveryFee).toBeGreaterThanOrEqual(40);

    const bundlePricing = calculateBundleOrderPricing(
      [
        { storeId: 's1', storeName: 'Mart', orderType: 'grocery', subtotal: 200, location: pickup },
        { storeId: 's2', storeName: 'Kitchen', orderType: 'food', subtotal: 300, location: pickup },
      ],
      { latitude: 13.1, longitude: 80.29 },
      { baseDeliveryFee: 25, perKmFee: 8, extraStopFee: 15, platformFee: 5, taxRateBps: 500 },
    );
    expect(bundlePricing.subtotal).toBe(500);
    expect(bundlePricing.extraStopCount).toBe(1);
    expect(bundlePricing.taxAmount).toBe(25);

    expect(isRideHandoffWindowActive(new Date(Date.now() + 60_000))).toBe(true);
    expect(isRideHandoffWindowActive(new Date(Date.now() - 60_000))).toBe(false);
    expect(isRideHandoffWindowActive(null)).toBe(false);
  });

  it('Utils & Location libs: exact decimal money parsing, pagination, distance, bounding box, phone & email helpers', () => {
    expect(normalizePhoneNumber('+91 98765-43210')).toBe('9876543210');
    expect(roundMoney(10.125)).toBe(10.13);
    expect(toMoneyString(10.5)).toBe('10.50');
    expect(parseDecimalStringToPaise('199.99')).toBe(19999);
    expect(parseDecimalStringToPaise('10.005')).toBe(1001);
    expect(() => parseDecimalStringToPaise('-1.00')).toThrow(RangeError);
    expect(paiseToRupees(19999)).toBe(199.99);
    expect(formatPaiseAsInr(105)).toBe('1.05');

    const dist = haversineDistanceKm(
      { latitude: 13.0827, longitude: 80.2707 },
      { latitude: 13.0674, longitude: 80.2376 },
    );
    expect(dist).toBeGreaterThan(3);
    expect(formatDistanceKm(0.45)).toBe('450 m');
    expect(formatDistanceKm(3.45)).toBe('3.5 km');

    const pag = normalizePagination({ page: 2, limit: 250 });
    expect(pag).toEqual({ page: 2, limit: 100, offset: 100 });
    expect(buildPaginationMeta(2, 20, 45)).toEqual({
      page: 2,
      limit: 20,
      total: 45,
      totalPages: 3,
    });
    expect(slugify('  AllGo Super App! ')).toBe('allgo-super-app');

    const placeholder = generatePlaceholderEmail('9876543210');
    expect(isPlaceholderEmail(placeholder)).toBe(true);
    expect(isPlaceholderEmail('real@allgo.app')).toBe(false);

    const bbox = getBoundingBox({ latitude: 13.08, longitude: 80.27 }, 5);
    expect(bbox.maxLat).toBeGreaterThan(bbox.minLat);
    expect(estimateTravelMinutes(10, 30)).toBe(20);
  });

  it('Env & StorageService: validates prod payment/KYC rules (keeping console OTP allowed), blocks CORS wildcard & path traversal', async () => {
    // Production rejects mock payments & missing KYC key, while keeping console SMS allowed
    expect(() =>
      getServerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://u:p@db/app',
        BETTER_AUTH_SECRET: 'a-very-long-secret-string-at-least-32-chars',
        BETTER_AUTH_URL: 'https://api.allgo.app/api/auth',
        PAYMENT_PROVIDER: 'mock',
        SMS_PROVIDER: 'console',
        ALLOW_CONSOLE_SMS_IN_PROD: 'true',
      }),
    ).toThrow('PAYMENT_PROVIDER=mock is forbidden');

    const prodEnv = getServerEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@db/app',
      BETTER_AUTH_SECRET: 'a-very-long-secret-string-at-least-32-chars',
      BETTER_AUTH_URL: 'https://api.allgo.app/api/auth',
      KYC_ENCRYPTION_KEY: 'a-very-long-kyc-key-at-least-32-chars-ok',
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: 'rzp_live_123',
      RAZORPAY_KEY_SECRET: 'rzp_secret',
      PAYMENT_WEBHOOK_SECRET: 'whsec_123',
      STORAGE_PROVIDER: 'local',
      SMS_PROVIDER: 'console',
      ALLOW_CONSOLE_SMS_IN_PROD: 'true',
      CORS_ORIGINS: 'https://allgo.app',
    });
    expect(prodEnv.SMS_PROVIDER).toBe('console');
    expect(() => buildCorsConfig({ ...prodEnv, CORS_ORIGINS: '*' })).toThrow('Wildcard CORS');

    const storage = new StorageService();
    await expect(storage.readObject('../etc/passwd')).rejects.toThrow(NotFoundException);
    await expect(storage.readObjectStream('../../secret')).rejects.toThrow(NotFoundException);
    expect(() =>
      (storage as unknown as { resolveLocalPath: (k: string) => string }).resolveLocalPath(
        '../../escape.txt',
      ),
    ).toThrow(BadRequestException);
  });

  it('Controllers delegation: Discovery, Catalog, Orders, Subscriptions & Notifications validate and forward calls', async () => {
    const discoveryService = { findNearbyStoresPostGis: vi.fn().mockResolvedValue({ items: [] }) };
    const discovery = new DiscoveryController(discoveryService as never);
    await discovery.findNearbyStoresPostGis({
      latitude: 13.08,
      longitude: 80.27,
      radiusMeters: 5000,
      limit: 20,
    });
    expect(discoveryService.findNearbyStoresPostGis).toHaveBeenCalledTimes(1);

    const catalogService = {
      listStoreItemsPage: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      searchStoreItems: vi.fn().mockResolvedValue([]),
    };
    const catalog = new CatalogController(catalogService as never);
    await catalog.searchStoreItems('11111111-1111-4111-8111-111111111111', { q: 'dosa', limit: 10 });
    expect(catalogService.searchStoreItems).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      'dosa',
      10,
    );

    const ordersService = { quoteOrder: vi.fn().mockResolvedValue({ totalAmount: 100 }) };
    const orders = new OrdersController(ordersService as never);
    const identity = { userId: 'u1', sessionAppId: APP_IDS.CUSTOMER } as unknown as never;
    await orders.quoteOrder(identity, {
      storeId: '11111111-1111-4111-8111-111111111111',
      addressId: '22222222-2222-4222-8222-222222222222',
    });
    expect(ordersService.quoteOrder).toHaveBeenCalledTimes(1);

    const subsService = { listCustomerPassPlans: vi.fn().mockReturnValue([{ tier: 'allgo_plus' }]) };
    const subs = new SubscriptionsController(subsService as never);
    expect(subs.listCustomerPassPlans()).toEqual([{ tier: 'allgo_plus' }]);

    const notificationsService = {
      markAllAsRead: vi.fn().mockResolvedValue({ updatedCount: 3 }),
      updatePreferences: vi.fn(),
    };
    const notifCtrl = new NotificationsController(
      { streamForUser: vi.fn() } as never,
      notificationsService as never,
    );
    await expect(notifCtrl.markAllAsRead(identity)).resolves.toEqual({ updatedCount: 3 });
    await expect(notifCtrl.updatePreferences(identity, { pushEnabled: 'yes' })).rejects.toThrow(
      BadRequestException,
    );
  });
});
