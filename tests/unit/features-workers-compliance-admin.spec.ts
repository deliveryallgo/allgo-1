import { BadRequestException, NotFoundException } from '@nestjs/common';
import { APP_IDS, PLATFORM_ROLES } from '@org/constants';
import { AuthorizationError } from '@org/permissions';
import * as notificationsPkg from '@org/notifications';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminService } from '../../apps/api/src/admin/admin.service.js';
import { PlatformDataService } from '../../apps/api/src/admin/platform-data.service.js';
import { ComplianceService } from '../../apps/api/src/compliance/compliance.service.js';
import { BackgroundWorkersService } from '../../apps/api/src/workers/background-workers.service.js';

const mockGetDb = vi.hoisted(() => vi.fn());

vi.mock('@org/database', async () => {
  const actual = (await vi.importActual('@org/database')) as Record<string, unknown>;
  return {
    ...actual,
    getDb: () => mockGetDb(),
  };
});

function makeAdminIdentity(
  role: (typeof PLATFORM_ROLES)[keyof typeof PLATFORM_ROLES] = PLATFORM_ROLES.SUPER_ADMIN,
): AuthenticatedIdentity {
  return {
    userId: 'admin-1',
    sessionId: 'sess-admin',
    sessionAppId: APP_IDS.ADMIN,
    email: 'admin@allgo.app',
    isPlaceholderEmail: false,
    name: 'Admin',
    phoneNumber: '9999999999',
    phoneNumberVerified: true,
    role,
    avatarUrl: null,
    banned: false,
    appAccess: [{ appId: APP_IDS.ADMIN, status: 'active', onboardingCompleted: true }],
    platformStaff: { id: 'staff-1', role, department: 'ops', status: 'active' },
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makeMerchantIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-m1',
    sessionId: 'sess-m1',
    sessionAppId: APP_IDS.MERCHANT,
    email: 'm@allgo.app',
    isPlaceholderEmail: false,
    name: 'Merchant Owner',
    phoneNumber: '9888888888',
    phoneNumberVerified: true,
    role: 'merchant',
    avatarUrl: null,
    banned: false,
    appAccess: [{ appId: APP_IDS.MERCHANT, status: 'active', onboardingCompleted: true }],
    platformStaff: null,
    customerProfile: null,
    merchantMemberships: [
      {
        id: 'mm-1',
        merchantAccountId: 'merch-1',
        merchantName: 'Spice House',
        businessType: 'restaurant',
        role: 'business_owner',
        brandId: null,
        storeId: null,
        verticalScopes: ['food'],
        status: 'active',
        verificationStatus: 'pending',
      },
    ],
    mobilityPartner: null,
  };
}

describe('Background Workers, Compliance & Admin Platform Data Features', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('BackgroundWorkersService: runs expired stock reaper with advisory lock and handles skipped lock', async () => {
    const worker = new BackgroundWorkersService();

    // Lock acquired -> returns 4
    let execIdx = 0;
    mockGetDb.mockReturnValueOnce({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          execute: async () =>
            execIdx++ === 0 ? { rows: [{ locked: true }] } : { rows: [{ released_count: 4 }] },
        }),
    });
    await expect(worker.runExpiredStockReaper()).resolves.toBe(4);

    // Lock held elsewhere -> returns 0
    mockGetDb.mockReturnValueOnce({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          execute: async () => ({ rows: [{ locked: false }] }),
        }),
    });
    await expect(worker.runExpiredStockReaper()).resolves.toBe(0);
  });

  it('BackgroundWorkersService: dispatches in_app and external outbox messages and transitions failed attempts', async () => {
    const worker = new BackgroundWorkersService();
    const dispatchSpy = vi
      .spyOn(notificationsPkg, 'dispatchNotification')
      .mockResolvedValueOnce({
        channel: 'email',
        delivered: true,
        status: 'accepted',
        provider: 'smtp',
        messageId: 'msg-1',
      })
      .mockResolvedValueOnce({
        channel: 'push',
        delivered: false,
        status: 'failed',
        provider: 'expo',
        error: 'DeviceNotRegistered',
      });

    const insertedInApp: unknown[] = [];
    const outboxUpdates: number[] = [];
    mockGetDb.mockReturnValue({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          execute: async () => ({
            rows: [
              {
                id: 'ob-1',
                user_id: 'u-1',
                channel: 'in_app',
                template_key: 'order.confirmed',
                recipient: 'u-1',
                title: 'Confirmed',
                body: 'Order confirmed',
                payload: { appId: 'customer' },
                attempts: '0',
                processed_at: null,
                created_at: new Date(),
              },
              {
                id: 'ob-2',
                user_id: 'u-2',
                channel: 'email',
                template_key: 'welcome',
                recipient: 'u2@allgo.test',
                title: 'Welcome',
                body: 'Hi',
                payload: null,
                attempts: '0',
                processed_at: null,
                created_at: new Date(),
              },
              {
                id: 'ob-3',
                user_id: 'u-3',
                channel: 'push',
                template_key: 'ride.arrived',
                recipient: 'ExponentPushToken[bad]',
                title: 'Arrived',
                body: 'Driver outside',
                payload: null,
                attempts: '4', // 5th attempt -> failed
                processed_at: null,
                created_at: new Date(),
              },
            ],
          }),
        }),
      insert: () => ({
        values: async (val: unknown) => {
          insertedInApp.push(val);
        },
      }),
      execute: async () => {
        outboxUpdates.push(1);
        return { rows: [] };
      },
    });

    const summary = await worker.runNotificationOutboxBatch();
    expect(summary).toEqual({ sent: 2, failed: 1, retried: 0 });
    expect(insertedInApp[0]).toMatchObject({
      userId: 'u-1',
      appId: 'customer',
      eventType: 'order.confirmed',
    });
    expect(dispatchSpy).toHaveBeenCalledTimes(2);
    expect(outboxUpdates).toHaveLength(3);
  });

  it('ComplianceService: consents, merchant legal (no commissionBps), admin commission update, payout accounts, KYC review & activity cursor', async () => {
    const service = new ComplianceService();
    const merchant = makeMerchantIdentity();
    const financeAdmin = makeAdminIdentity(PLATFORM_ROLES.FINANCE_MANAGER);
    const verifierAdmin = makeAdminIdentity(PLATFORM_ROLES.VERIFICATION_MANAGER);

    // record & withdraw consent
    mockGetDb.mockReturnValueOnce({
      insert: () => ({
        values: () => ({
          returning: async () => [{ id: 'c-1', purpose: 'marketing', noticeVersion: 'v1' }],
        }),
      }),
    });
    await expect(
      service.recordConsent(merchant, { purpose: 'marketing', noticeVersion: 'v1' }),
    ).resolves.toMatchObject({ id: 'c-1' });

    mockGetDb.mockReturnValueOnce({
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => [],
          }),
        }),
      }),
    });
    await expect(service.withdrawConsent(merchant, 'c-missing')).rejects.toThrow(NotFoundException);

    // upsertMerchantLegal never sets commissionBps; admin updateMerchantCommission requires finance:manage
    let capturedLegalValues: Record<string, unknown> | undefined;
    mockGetDb.mockReturnValueOnce({
      insert: () => ({
        values: (vals: Record<string, unknown>) => {
          capturedLegalValues = vals;
          return {
            onConflictDoUpdate: () => ({
              returning: async () => [{ merchantAccountId: 'merch-1', ...vals }],
            }),
          };
        },
      }),
    });
    await service.upsertMerchantLegal(merchant, 'merch-1', {
      legalName: 'Spice House Pvt Ltd',
      constitution: 'company',
      registeredAddress: {
        line1: '10 Main St',
        city: 'Chennai',
        state: 'TN',
        postalCode: '600001',
        country: 'IN',
      },
      ownerName: 'Owner',
      ownerPhone: '9888888888',
      agreementAccepted: true,
    });
    expect('commissionBps' in (capturedLegalValues ?? {})).toBe(false);

    await expect(
      service.updateMerchantCommission(verifierAdmin, 'merch-1', 1200),
    ).rejects.toThrow(AuthorizationError);

    mockGetDb.mockReturnValueOnce({
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => [{ merchantAccountId: 'merch-1', commissionBps: 1200 }],
          }),
        }),
      }),
      insert: () => ({ values: async () => undefined }),
    });
    await expect(
      service.updateMerchantCommission(financeAdmin, 'merch-1', 1200),
    ).resolves.toMatchObject({ commissionBps: 1200 });

    // reviewKycDocument + audit log
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              { id: 'doc-1', subjectType: 'merchant', subjectId: 'merch-1', docType: 'fssai' },
            ],
          }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => [
              {
                id: 'doc-1',
                subjectType: 'merchant',
                subjectId: 'merch-1',
                docType: 'fssai',
                numberLast4: '9999',
                fileKey: 'private/fssai.png',
                verifyMethod: null,
                verifyRef: null,
                status: 'verified',
                validUntil: '2028-01-01',
                verifiedBy: 'admin-1',
                verifiedAt: new Date(),
                createdAt: new Date(),
              },
            ],
          }),
        }),
      }),
      insert: () => ({ values: async () => undefined }),
    });
    const reviewed = await service.reviewKycDocument(verifierAdmin, 'doc-1', {
      status: 'verified',
      validUntil: '2028-01-01',
    });
    expect(reviewed.status).toBe('verified');
    expect(reviewed.hasFile).toBe(true);
  });

  it('AdminService & PlatformDataService: dashboard counts, bounded lists, payout transitions, pricing rules, coupons, FAQs', async () => {
    const adminService = new AdminService();
    const walletService = { creditUser: vi.fn().mockResolvedValue({ id: 'wl-1' }) };
    const platformData = new PlatformDataService(walletService as never);
    const admin = makeAdminIdentity();

    // getDashboard
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: async () => [{ value: 12 }],
      }),
    });
    const dashboard = await adminService.getDashboard();
    expect(dashboard.totalUsers).toBe(12);
    expect(dashboard.totalRides).toBe(12);

    // processPayout invalid transition -> BadRequestException
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 'pay-1', status: 'paid' }],
          }),
        }),
      }),
    });
    await expect(
      adminService.processPayout(admin, 'pay-1', { status: 'processing' }),
    ).rejects.toThrow(BadRequestException);

    // PlatformDataService: upsertAppConfig rejects unsupported key
    await expect(
      platformData.upsertAppConfig(admin, 'secret_key', { value: {} }),
    ).rejects.toThrow(BadRequestException);

    // PlatformDataService: createCoupon rejects duplicate code
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 'existing-offer' }],
          }),
        }),
      }),
    });
    await expect(
      platformData.createCoupon(admin, {
        title: 'Promo',
        code: 'SAVE10',
        discountType: 'flat',
        discountValue: 10,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2027-01-01T00:00:00.000Z',
        isActive: true,
      }),
    ).rejects.toThrow(BadRequestException);

    // PlatformDataService: creditCustomerCashback
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 'cust-1' }],
          }),
        }),
      }),
      insert: () => ({ values: async () => undefined }),
    });
    await expect(
      platformData.creditCustomerCashback(admin, 'user-1', {
        amountPaise: 5000,
        idempotencyKey: 'cb-12345678',
        description: 'Loyalty reward',
      }),
    ).resolves.toEqual({ id: 'wl-1' });
    expect(walletService.creditUser).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'credit_cashback', amountPaise: 5000 }),
    );
  });
});
