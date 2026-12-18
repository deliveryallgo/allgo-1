import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { APP_IDS, PAYMENT_STATUSES, RIDE_STATUSES } from '@org/constants';
import type * as OrgDatabase from '@org/database';
import type * as OrgEnv from '@org/env';
import type * as OrgPayments from '@org/payments';
import type { AuthenticatedIdentity } from '@org/types';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../../apps/api/src/common/auth.guard';
import { GlobalExceptionFilter } from '../../apps/api/src/common/http-exception.filter';
import { RidesController } from '../../apps/api/src/rides/rides.controller';
import { RidesService } from '../../apps/api/src/rides/rides.service';

const { mockResolveAuthenticatedIdentity, mockDb, mockCreatePaymentIntent } = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/allgo_test';
  process.env.BETTER_AUTH_SECRET ??= 'test-secret-at-least-32-characters-long-1234';
  process.env.BETTER_AUTH_URL ??= 'http://localhost:3000';
  return {
    mockResolveAuthenticatedIdentity: vi.fn(),
    mockDb: {
      select: vi.fn(),
      update: vi.fn(),
    },
    mockCreatePaymentIntent: vi.fn(),
  };
});

vi.mock('@org/auth', () => ({
  resolveAuthenticatedIdentity: mockResolveAuthenticatedIdentity,
}));

vi.mock('../../libs/auth/src/index.js', () => ({
  resolveAuthenticatedIdentity: mockResolveAuthenticatedIdentity,
}));

vi.mock('../../libs/auth/src/identity.js', () => ({
  resolveAuthenticatedIdentity: mockResolveAuthenticatedIdentity,
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof OrgDatabase>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

vi.mock('@org/env', async (importOriginal) => {
  const actual = await importOriginal<typeof OrgEnv>();
  return {
    ...actual,
    getServerEnv: () => ({
      ...actual.getServerEnv(),
      NODE_ENV: 'test',
      PAYMENT_PROVIDER: 'mock',
    }),
  };
});

vi.mock('@org/payments', async () => {
  const actual = await vi.importActual<typeof OrgPayments>('@org/payments');
  return {
    ...actual,
    createMockOrProviderPaymentIntent: mockCreatePaymentIntent,
  };
});

const TRIP_ID = '11111111-1111-4111-8111-111111111111';

function makeCustomerIdentity(customerId: string, userId: string): AuthenticatedIdentity {
  return {
    userId,
    email: `${userId}@allgo.test`,
    name: `Customer ${customerId}`,
    role: 'customer',
    platformPermissions: [],
    appAccess: [{ appId: APP_IDS.CUSTOMER, status: 'active' }],
    customerProfile: {
      id: customerId,
      defaultCity: 'Bengaluru',
    },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('RidesController.createOnlinePaymentIntent Auth & Ownership', () => {
  let baseUrl = '';
  let closeApp: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    vi.clearAllMocks();

    if (!closeApp) {
      // Vitest uses esbuild without emitDecoratorMetadata, so register Nest DI metadata explicitly.
      Reflect.defineMetadata('design:paramtypes', [Reflector], AuthGuard);
      Reflect.defineMetadata('design:paramtypes', [RidesService], RidesController);

      const ridesService = new RidesService({
        notifyUser: vi.fn(),
        broadcastToOnlinePartners: vi.fn(),
      } as never);

      const moduleRef = await Test.createTestingModule({
        controllers: [RidesController],
        providers: [
          Reflector,
          AuthGuard,
          {
            provide: RidesService,
            useValue: ridesService,
          },
        ],
      }).compile();

      const app = moduleRef.createNestApplication();
      app.useGlobalFilters(new GlobalExceptionFilter());
      await app.init();
      await app.listen(0);
      baseUrl = await app.getUrl();
      closeApp = () => app.close();
    }
  });

  afterAll(async () => {
    await closeApp?.();
  });

  it('attaches AuthGuard to RidesController.createOnlinePaymentIntent', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      RidesController.prototype.createOnlinePaymentIntent,
    ) as unknown[] | undefined;

    expect(guards).toBeDefined();
    expect(guards).toContain(AuthGuard);
  });

  it('rejects unauthenticated requests with 401 before invoking RidesService', async () => {
    mockResolveAuthenticatedIdentity.mockResolvedValueOnce(null);

    const guard = new AuthGuard(new Reflector());
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-app-id': APP_IDS.CUSTOMER } }),
      }),
      getHandler: () => RidesController.prototype.createOnlinePaymentIntent,
      getClass: () => RidesController,
    };

    await expect(guard.canActivate(context as never)).rejects.toThrow(UnauthorizedException);

    mockResolveAuthenticatedIdentity.mockResolvedValueOnce(null);
    const res = await fetch(`${baseUrl}/rides/trips/${TRIP_ID}/payment/intent`, {
      method: 'POST',
      headers: { 'x-app-id': APP_IDS.CUSTOMER },
    });

    expect(res.status).toBe(401);
    expect(mockDb.select).not.toHaveBeenCalled();
  });

  it('rejects a different customer with 403 ForbiddenException', async () => {
    const wrongCustomer = makeCustomerIdentity('customer-other', 'user-other');
    mockResolveAuthenticatedIdentity.mockResolvedValueOnce(wrongCustomer);
    mockDb.select.mockReturnValueOnce(
      makeSelectChain([
        {
          id: TRIP_ID,
          customerId: 'customer-owner',
          partnerId: 'partner-1',
          status: RIDE_STATUSES.COMPLETED,
          currency: 'INR',
        },
      ]),
    );

    const res = await fetch(`${baseUrl}/rides/trips/${TRIP_ID}/payment/intent`, {
      method: 'POST',
      headers: {
        'x-app-id': APP_IDS.CUSTOMER,
        authorization: 'Bearer token-other',
      },
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { success?: boolean; error?: { message?: string } };
    expect(body.success).toBe(false);
    expect(body.error?.message).toContain('not authorized');
    expect(mockCreatePaymentIntent).not.toHaveBeenCalled();

    // Direct service check verifies ForbiddenException type as well.
    mockDb.select.mockReturnValueOnce(
      makeSelectChain([
        {
          id: TRIP_ID,
          customerId: 'customer-owner',
          partnerId: 'partner-1',
          status: RIDE_STATUSES.COMPLETED,
          currency: 'INR',
        },
      ]),
    );
    const service = new RidesService({} as never);
    await expect(service.createOnlinePaymentIntent(wrongCustomer, TRIP_ID)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('creates and returns payment intent for the trip customer', async () => {
    const owner = makeCustomerIdentity('customer-owner', 'user-owner');
    mockResolveAuthenticatedIdentity.mockResolvedValueOnce(owner);

    mockDb.select
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: TRIP_ID,
            customerId: 'customer-owner',
            partnerId: 'partner-1',
            status: RIDE_STATUSES.COMPLETED,
            currency: 'INR',
          },
        ]),
      )
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: 'pay-1',
            rideTripId: TRIP_ID,
            paymentMethod: 'online',
            amount: '185.50',
            status: PAYMENT_STATUSES.PENDING,
            providerTransactionId: null,
          },
        ]),
      );

    mockCreatePaymentIntent.mockResolvedValueOnce({
      provider: 'mock',
      providerTransactionId: `mock_${TRIP_ID}_ride-trip`,
      status: 'captured',
      amount: 185.5,
      currency: 'INR',
      clientSecret: 'cs_test_123',
    });

    mockDb.update.mockReturnValueOnce({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(undefined),
      }),
    });

    const res = await fetch(`${baseUrl}/rides/trips/${TRIP_ID}/payment/intent`, {
      method: 'POST',
      headers: {
        'x-app-id': APP_IDS.CUSTOMER,
        authorization: 'Bearer token-owner',
      },
    });

    expect(res.ok).toBe(true);
    expect([200, 201]).toContain(res.status);
    const body = (await res.json()) as {
      alreadyCaptured: boolean;
      payment: { providerTransactionId: string };
      checkout: {
        provider: string;
        providerTransactionId: string;
        amount: number;
        currency: string;
      };
    };

    expect(body.alreadyCaptured).toBe(false);
    expect(body.checkout).toMatchObject({
      provider: 'mock',
      providerTransactionId: `mock_${TRIP_ID}_ride-trip`,
      amount: 185.5,
      currency: 'INR',
    });
    expect(body.payment.providerTransactionId).toBe(`mock_${TRIP_ID}_ride-trip`);
    expect(mockCreatePaymentIntent).toHaveBeenCalledWith(
      'mock',
      expect.objectContaining({
        referenceId: TRIP_ID,
        amount: 185.5,
        currency: 'INR',
        customerUserId: 'user-owner',
      }),
    );
  });
});
