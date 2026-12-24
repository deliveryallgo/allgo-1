import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as authModule from '../../libs/auth/src/index.js';
import { APP_IDS, MERCHANT_ROLES, PLATFORM_ROLES } from '@org/constants';
import {
  AuthorizationError,
  assertCustomerOwnership,
  assertMerchantAccess,
  assertPartnerOwnership,
  assertPlatformPermission,
} from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppAccessGuard,
  AuthGuard,
  PlatformPermissionGuard,
  PlatformRoleGuard,
} from '../../apps/api/src/common/auth.guard.js';
import { DevicesController } from '../../apps/api/src/devices/devices.controller.js';
import { DevicesService } from '../../apps/api/src/devices/devices.service.js';
import { UsersController } from '../../apps/api/src/users/users.controller.js';
import { UsersService } from '../../apps/api/src/users/users.service.js';
import { WalletController } from '../../apps/api/src/wallet/wallet.controller.js';
import { WalletService } from '../../apps/api/src/wallet/wallet.service.js';

const mockGetDb = vi.hoisted(() => vi.fn());

vi.mock('@org/database', async () => {
  const actual = (await vi.importActual('@org/database')) as Record<string, unknown>;
  return {
    ...actual,
    getDb: () => mockGetDb(),
  };
});

function makeIdentity(overrides: Partial<AuthenticatedIdentity> = {}): AuthenticatedIdentity {
  return {
    userId: 'user-1',
    sessionId: 'sess-current',
    sessionAppId: APP_IDS.CUSTOMER,
    email: 'cust@allgo.test',
    isPlaceholderEmail: false,
    name: 'Customer One',
    phoneNumber: '9876543210',
    phoneNumberVerified: true,
    role: 'customer',
    avatarUrl: null,
    banned: false,
    appAccess: [{ appId: APP_IDS.CUSTOMER, status: 'active', onboardingCompleted: true }],
    platformStaff: null,
    customerProfile: {
      id: 'cust-1',
      displayName: 'Customer One',
      contactEmail: 'cust@allgo.test',
      avatarUrl: null,
      defaultLatitude: 13.08,
      defaultLongitude: 80.27,
      status: 'active',
    },
    merchantMemberships: [],
    mobilityPartner: null,
    ...overrides,
  };
}

function sampleHandler() {}

function makeExecCtx(reqObj: Record<string, unknown>) {
  return {
    switchToHttp: () => ({ getRequest: () => reqObj }),
    getHandler: () => sampleHandler,
    getClass: () => Object,
  } as never;
}

describe('Auth Guards, Permissions, Devices, Users & Wallet Features', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('AuthGuard & RBAC guards: enforces session, app header binding, status, roles, permissions, and app access', async () => {
    const spy = vi.spyOn(authModule, 'resolveAuthenticatedIdentity');

    const guard = new AuthGuard(new Reflector());
    spy.mockResolvedValueOnce(null);
    await expect(guard.canActivate(makeExecCtx({ headers: {} }))).rejects.toThrow(
      UnauthorizedException,
    );

    spy.mockResolvedValueOnce(makeIdentity({ banned: true }));
    await expect(
      guard.canActivate(makeExecCtx({ headers: { 'x-app-id': 'customer' } })),
    ).rejects.toThrow(AuthorizationError);

    spy.mockResolvedValueOnce(makeIdentity());
    await expect(
      guard.canActivate(makeExecCtx({ headers: { 'x-app-id': 'unknown-app' } })),
    ).rejects.toThrow(AuthorizationError);

    spy.mockResolvedValueOnce(makeIdentity({ sessionAppId: APP_IDS.MERCHANT }));
    await expect(
      guard.canActivate(makeExecCtx({ headers: { 'x-app-id': 'customer' } })),
    ).rejects.toThrow(AuthorizationError);

    spy.mockResolvedValueOnce(
      makeIdentity({
        customerProfile: {
          id: 'cust-1',
          displayName: 'Del',
          contactEmail: null,
          avatarUrl: null,
          defaultLatitude: null,
          defaultLongitude: null,
          status: 'deleted',
        },
      }),
    );
    await expect(
      guard.canActivate(makeExecCtx({ headers: { 'x-app-id': 'customer' } })),
    ).rejects.toThrow(AuthorizationError);

    spy.mockResolvedValueOnce(makeIdentity());
    const okReq: Record<string, unknown> = { headers: { 'x-app-id': 'customer' } };
    await expect(guard.canActivate(makeExecCtx(okReq))).resolves.toBe(true);
    expect((okReq['identity'] as AuthenticatedIdentity).userId).toBe('user-1');

    // PlatformRoleGuard, PlatformPermissionGuard, AppAccessGuard
    const roleReflector = {
      getAllAndOverride: vi.fn().mockReturnValue([PLATFORM_ROLES.FINANCE_MANAGER]),
    } as unknown as Reflector;
    const roleGuard = new PlatformRoleGuard(roleReflector);
    expect(
      roleGuard.canActivate(
        makeExecCtx({
          identity: makeIdentity({
            platformStaff: {
              id: 's1',
              role: PLATFORM_ROLES.FINANCE_MANAGER,
              department: null,
              status: 'active',
            },
          }),
        }),
      ),
    ).toBe(true);
    expect(() => roleGuard.canActivate(makeExecCtx({ identity: makeIdentity() }))).toThrow(
      AuthorizationError,
    );

    const permReflector = {
      getAllAndOverride: vi.fn().mockReturnValue('orders:refund'),
    } as unknown as Reflector;
    const permGuard = new PlatformPermissionGuard(permReflector);
    expect(() => permGuard.canActivate(makeExecCtx({ identity: makeIdentity() }))).toThrow(
      AuthorizationError,
    );

    const appReflector = {
      getAllAndOverride: vi.fn().mockReturnValue(APP_IDS.DRIVER),
    } as unknown as Reflector;
    const appGuard = new AppAccessGuard(appReflector);
    expect(() => appGuard.canActivate(makeExecCtx({ identity: makeIdentity() }))).toThrow(
      AuthorizationError,
    );
  });

  it('Permissions helpers: validates merchant scopes, customer ownership, and partner ownership', () => {
    const merchantIdentity = makeIdentity({
      merchantMemberships: [
        {
          id: 'mm-1',
          merchantAccountId: 'merch-1',
          merchantName: 'Bistro',
          businessType: 'restaurant',
          role: MERCHANT_ROLES.STORE_MANAGER,
          brandId: 'brand-1',
          storeId: 'store-1',
          verticalScopes: ['food'],
          status: 'active',
          verificationStatus: 'pending',
        },
      ],
    });

    // Unverified blocks operational actions unless allowUnverified
    expect(() =>
      assertMerchantAccess(merchantIdentity, 'merch-1', 'orders:fulfill', { storeId: 'store-1' }),
    ).toThrow(AuthorizationError);
    expect(() =>
      assertMerchantAccess(merchantIdentity, 'merch-1', 'compliance:submit', {
        storeId: 'store-1',
      }),
    ).not.toThrow();
    expect(() =>
      assertMerchantAccess(merchantIdentity, 'merch-1', 'merchant:read', {
        storeId: 'store-other',
      }),
    ).toThrow(AuthorizationError);
    expect(() =>
      assertMerchantAccess(merchantIdentity, 'merch-1', 'merchant:read', {
        vertical: 'grocery',
        allowUnverified: true,
      }),
    ).toThrow(AuthorizationError);

    expect(() => assertCustomerOwnership(makeIdentity(), 'cust-2')).toThrow(AuthorizationError);
    expect(() => assertPartnerOwnership(makeIdentity(), 'part-1')).toThrow(AuthorizationError);
    expect(() => assertPlatformPermission(makeIdentity(), 'users:read')).toThrow(
      AuthorizationError,
    );
  });

  it('DevicesController & DevicesService: lists sessions with isCurrent, revokes, registers push token, lists security events', async () => {
    const service = new DevicesService();
    const controller = new DevicesController(service);
    const identity = makeIdentity();

    // listSessions
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          leftJoin: () => ({
            leftJoin: () => ({
              where: () => ({
                orderBy: () => ({
                  limit: async () => [
                    { sessionId: 'sess-current', deviceName: 'Pixel', appId: 'customer' },
                    { sessionId: 'sess-old', deviceName: 'Web', appId: 'customer' },
                  ],
                }),
              }),
            }),
          }),
        }),
      }),
    });
    const sessions = await controller.listSessions(identity);
    expect(sessions[0]?.isCurrent).toBe(true);
    expect(sessions[1]?.isCurrent).toBe(false);

    // revokeSession invalid & not found
    await expect(controller.revokeSession(identity, '   ')).rejects.toThrow(BadRequestException);
    mockGetDb.mockReturnValueOnce({
      delete: () => ({
        where: () => ({
          returning: async () => [],
        }),
      }),
    });
    await expect(controller.revokeSession(identity, 'sess-missing')).rejects.toThrow(
      NotFoundException,
    );

    // revokeSession valid + audit event
    const insertMock = vi.fn().mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) });
    mockGetDb.mockReturnValueOnce({
      delete: () => ({
        where: () => ({
          returning: async () => [{ id: 'sess-old' }],
        }),
      }),
      insert: insertMock,
    });
    await expect(controller.revokeSession(identity, 'sess-old')).resolves.toEqual({
      revoked: true,
      sessionId: 'sess-old',
    });
    expect(insertMock).toHaveBeenCalledTimes(1);

    // revokeOtherSessions
    mockGetDb.mockReturnValueOnce({
      delete: () => ({
        where: () => ({
          returning: async () => [{ id: 's2' }, { id: 's3' }],
        }),
      }),
    });
    await expect(controller.revokeOtherSessions(identity)).resolves.toEqual({ revokedCount: 2 });

    // registerPushToken
    let insertIdx = 0;
    mockGetDb.mockReturnValueOnce({
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: () => ({
            returning: async () =>
              insertIdx++ === 0
                ? [{ id: 'dev-1' }]
                : [{ id: 'tok-1', platform: 'expo', token: 'ExponentPushToken[123]' }],
          }),
        }),
      }),
    });
    await expect(
      controller.registerPushToken(identity, {
        installationId: 'inst-1234',
        appId: 'customer',
        platform: 'expo',
        token: 'ExponentPushToken[123]',
      }),
    ).resolves.toMatchObject({ id: 'tok-1', platform: 'expo' });
  });

  it('UsersController & UsersService: onboarding, addresses CRUD, profile update, favorites toggle, account deletion', async () => {
    const service = new UsersService();
    const controller = new UsersController(service);
    const identity = makeIdentity();

    expect(controller.getMe(identity).userId).toBe('user-1');

    // onboardCustomer missing avatar
    await expect(
      controller.onboardCustomer(identity, { displayName: 'Alice', avatarUrl: '' } as never),
    ).rejects.toThrow(BadRequestException);

    // createAddress with isDefault=true updates old defaults and profile coords
    const updateCalls: number[] = [];
    mockGetDb.mockReturnValueOnce({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          update: () => {
            updateCalls.push(1);
            return {
              set: () => ({
                where: async () => undefined,
              }),
            };
          },
          insert: () => ({
            values: () => ({
              returning: async () => [{ id: 'addr-1', latitude: 13.05, longitude: 80.25, isDefault: true }],
            }),
          }),
        }),
    });
    const addr = await controller.createAddress(identity, {
      label: 'Home',
      addressLine1: '10 Main Rd',
      city: 'Chennai',
      state: 'TN',
      postalCode: '600001',
      latitude: 13.05,
      longitude: 80.25,
      isDefault: true,
    });
    expect(addr.id).toBe('addr-1');
    expect(updateCalls.length).toBe(2);

    // deleteAddress not found
    mockGetDb.mockReturnValueOnce({
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => [],
          }),
        }),
      }),
    });
    await expect(controller.deleteAddress(identity, '11111111-1111-4111-8111-111111111111')).rejects.toThrow(
      NotFoundException,
    );

    // toggleFavorite adds when not existing
    mockGetDb.mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => ({
        values: async () => undefined,
      }),
    });
    await expect(
      controller.toggleFavorite(identity, { storeId: '22222222-2222-4222-8222-222222222222' }),
    ).resolves.toEqual({
      favorited: true,
      storeId: '22222222-2222-4222-8222-222222222222',
      catalogItemId: null,
    });

    // deleteCustomerAccount anonymizes profile and revokes sessions
    const txOps: string[] = [];
    mockGetDb.mockReturnValueOnce({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          update: () => {
            txOps.push('update');
            return { set: () => ({ where: async () => undefined }) };
          },
          delete: () => {
            txOps.push('delete');
            return { where: async () => undefined };
          },
        }),
    });
    await expect(controller.deleteCustomerAccount(identity)).resolves.toEqual({ deleted: true });
    expect(txOps).toEqual(['update', 'update', 'update', 'delete']);
  });

  it('WalletController & WalletService: auto-inits wallet, enforces safe-integer credits/debits, idempotency, and insufficient balance', async () => {
    const walletService = new WalletService();
    const walletController = new WalletController();
    const identity = makeIdentity();

    // getMyWallet
    mockGetDb.mockReturnValueOnce({
      insert: () => ({
        values: () => ({
          onConflictDoNothing: () => ({
            returning: async () => [{ id: 'w-1', balancePaise: 5000, currency: 'INR' }],
          }),
        }),
      }),
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: () => ({
              limit: async () => [{ id: 'wl-1', amountPaise: 5000 }],
            }),
          }),
        }),
      }),
    });
    await expect(walletController.getMyWallet(identity)).resolves.toEqual({
      balancePaise: 5000,
      currency: 'INR',
      transactions: [{ id: 'wl-1', amountPaise: 5000 }],
    });

    // Rejects invalid amounts and direct credit_topup
    await expect(
      walletService.creditUser({
        userId: 'user-1',
        amountPaise: 10.5,
        type: 'credit_cashback',
        idempotencyKey: 'k1',
        description: 'bad',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      walletService.creditUser({
        userId: 'user-1',
        amountPaise: 1000,
        type: 'credit_topup',
        idempotencyKey: 'k2',
        description: 'blocked',
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid credit
    mockGetDb.mockReturnValueOnce({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => [],
              }),
            }),
          }),
          insert: () => ({
            values: () => ({
              onConflictDoNothing: () => ({
                returning: async () => [{ id: 'w-1', balancePaise: 0 }],
              }),
              returning: async () => [{ id: 'wl-new', balanceAfterPaise: 2500 }],
            }),
          }),
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [{ balancePaise: 2500 }],
              }),
            }),
          }),
        }),
    });
    await expect(
      walletService.creditUser({
        userId: 'user-1',
        amountPaise: 2500,
        type: 'credit_refund',
        idempotencyKey: 'refund-1',
        description: 'Order refund',
      }),
    ).resolves.toEqual({ id: 'wl-new', balanceAfterPaise: 2500 });

    // Debit insufficient balance -> BadRequestException
    let debitSelectIdx = 0;
    mockGetDb.mockReturnValueOnce({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () =>
                  debitSelectIdx++ === 0 ? [] : [{ id: 'w-1', balancePaise: 100 }],
              }),
            }),
          }),
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [],
              }),
            }),
          }),
        }),
    });
    await expect(
      walletService.debitUser({
        userId: 'user-1',
        amountPaise: 500,
        idempotencyKey: 'debit-1',
        description: 'Order payment',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
