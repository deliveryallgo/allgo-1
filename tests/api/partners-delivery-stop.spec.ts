import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  DELIVERY_JOB_STATUSES,
  DELIVERY_STOP_STATUSES,
  DELIVERY_STOP_TYPES,
  ORDER_STATUSES,
} from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof import('@org/database')>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

function makePartnerIdentity(
  overrides: Partial<AuthenticatedIdentity> = {},
): AuthenticatedIdentity {
  return {
    userId: 'user-partner-1',
    email: 'partner@allgo.test',
    name: 'Partner One',
    role: 'partner',
    platformPermissions: [],
    appAccess: [],
    customerProfile: null,
    merchantMemberships: [],
    mobilityPartner: {
      id: 'partner-1',
      verificationStatus: 'approved',
      status: 'active',
      capabilities: ['delivery', 'ride'],
    },
    ...overrides,
  };
}

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.orderBy = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  chain.then = (resolve: (val: unknown[]) => void) => Promise.resolve(rows).then(resolve);
  return chain;
}

describe('PartnersService.completeDeliveryStop', () => {
  let service: PartnersService;
  let mockRealtime: { notifyOrderParties: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockRealtime = {
      notifyOrderParties: vi.fn().mockResolvedValue(undefined),
    };
    service = new PartnersService(mockRealtime as never);
  });

  it('completes stops in normal pickup sequence and transitions job when all pickups are done', async () => {
    const identity = makePartnerIdentity();
    const job = { id: 'job-1', partnerId: 'partner-1', status: DELIVERY_JOB_STATUSES.ACCEPTED };
    const stop1 = {
      id: 'stop-1',
      deliveryJobId: 'job-1',
      sequence: 1,
      stopType: DELIVERY_STOP_TYPES.PICKUP,
      status: DELIVERY_STOP_STATUSES.PENDING,
      orderId: 'order-1',
    };
    const stop2 = {
      id: 'stop-2',
      deliveryJobId: 'job-1',
      sequence: 2,
      stopType: DELIVERY_STOP_TYPES.PICKUP,
      status: DELIVERY_STOP_STATUSES.PENDING,
      orderId: 'order-2',
    };

    mockDb.select
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([stop1]));

    const txUpdateReturning = vi
      .fn()
      .mockResolvedValueOnce([{ ...stop1, status: DELIVERY_STOP_STATUSES.COMPLETED }])
      .mockResolvedValueOnce([{ id: 'order-1', status: ORDER_STATUSES.PICKED_UP }]);

    const txUpdateWhere = vi.fn().mockReturnValue({ returning: txUpdateReturning });
    const txUpdateSet = vi.fn().mockReturnValue({ where: txUpdateWhere });
    const txInsertValues = vi.fn().mockResolvedValue(undefined);

    const tx = {
      select: vi.fn().mockReturnValue(makeSelectChain([stop1, stop2])),
      update: vi.fn().mockReturnValue({ set: txUpdateSet }),
      insert: vi.fn().mockReturnValue({ values: txInsertValues }),
    };

    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    const result = await service.completeDeliveryStop(identity, 'job-1', 'stop-1');

    expect(result.status).toBe(DELIVERY_STOP_STATUSES.COMPLETED);
    expect(txInsertValues).toHaveBeenCalledTimes(1);
    expect(mockRealtime.notifyOrderParties).toHaveBeenCalledTimes(1);
  });

  it('rejects out-of-order stop completion when a prior stop is not completed', async () => {
    const identity = makePartnerIdentity();
    const job = { id: 'job-1', partnerId: 'partner-1', status: DELIVERY_JOB_STATUSES.ACCEPTED };
    const stop1 = {
      id: 'stop-1',
      deliveryJobId: 'job-1',
      sequence: 1,
      stopType: DELIVERY_STOP_TYPES.PICKUP,
      status: DELIVERY_STOP_STATUSES.PENDING,
      orderId: 'order-1',
    };
    const stop2 = {
      id: 'stop-2',
      deliveryJobId: 'job-1',
      sequence: 2,
      stopType: DELIVERY_STOP_TYPES.PICKUP,
      status: DELIVERY_STOP_STATUSES.PENDING,
      orderId: 'order-2',
    };

    mockDb.select
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([stop2]));

    const tx = {
      select: vi.fn().mockReturnValue(makeSelectChain([stop1, stop2])),
      update: vi.fn(),
      insert: vi.fn(),
    };
    mockDb.transaction.mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

    await expect(service.completeDeliveryStop(identity, 'job-1', 'stop-2')).rejects.toThrow(
      BadRequestException,
    );
    expect(tx.update).not.toHaveBeenCalled();
    expect(mockRealtime.notifyOrderParties).not.toHaveBeenCalled();
  });

  it('rejects repeated completion of an already completed stop', async () => {
    const identity = makePartnerIdentity();
    const job = { id: 'job-1', partnerId: 'partner-1', status: DELIVERY_JOB_STATUSES.PICKED_UP };
    const stop1 = {
      id: 'stop-1',
      deliveryJobId: 'job-1',
      sequence: 1,
      stopType: DELIVERY_STOP_TYPES.PICKUP,
      status: DELIVERY_STOP_STATUSES.COMPLETED,
      orderId: 'order-1',
    };

    mockDb.select
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([stop1]));

    await expect(service.completeDeliveryStop(identity, 'job-1', 'stop-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(mockRealtime.notifyOrderParties).not.toHaveBeenCalled();
  });

  it('protects against concurrent completion requests using conditional DB update', async () => {
    const identity = makePartnerIdentity();
    const job = { id: 'job-1', partnerId: 'partner-1', status: DELIVERY_JOB_STATUSES.ACCEPTED };
    const stop1 = {
      id: 'stop-1',
      deliveryJobId: 'job-1',
      sequence: 1,
      stopType: DELIVERY_STOP_TYPES.PICKUP,
      status: DELIVERY_STOP_STATUSES.PENDING,
      orderId: 'order-1',
    };

    mockDb.select
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([stop1]))
      .mockReturnValueOnce(makeSelectChain([stop1]));

    let stopUpdated = false;
    mockDb.transaction.mockImplementation(async (cb: (t: unknown) => Promise<unknown>) => {
      const tx = {
        select: vi.fn().mockReturnValue(makeSelectChain([stop1])),
        update: vi.fn().mockImplementation(() => ({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              returning: vi.fn().mockImplementation(async () => {
                if (!stopUpdated) {
                  stopUpdated = true;
                  return [{ ...stop1, status: DELIVERY_STOP_STATUSES.COMPLETED }];
                }
                return [];
              }),
            }),
          }),
        })),
        insert: vi.fn().mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) }),
      };
      return cb(tx);
    });

    const results = await Promise.allSettled([
      service.completeDeliveryStop(identity, 'job-1', 'stop-1'),
      service.completeDeliveryStop(identity, 'job-1', 'stop-1'),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);
    expect(mockRealtime.notifyOrderParties).toHaveBeenCalledTimes(1);
  });

  it('rejects unauthorized driver', async () => {
    const otherPartner = makePartnerIdentity({
      mobilityPartner: {
        id: 'partner-2',
        verificationStatus: 'approved',
        status: 'active',
        capabilities: ['delivery'],
      },
    });
    const job = { id: 'job-1', partnerId: 'partner-1', status: DELIVERY_JOB_STATUSES.ACCEPTED };
    mockDb.select.mockReturnValueOnce(makeSelectChain([job]));

    await expect(service.completeDeliveryStop(otherPartner, 'job-1', 'stop-1')).rejects.toThrow(
      'Cannot access another mobility partner resource',
    );
  });

  it('rejects invalid delivery job', async () => {
    const identity = makePartnerIdentity();
    mockDb.select.mockReturnValueOnce(makeSelectChain([]));

    await expect(service.completeDeliveryStop(identity, 'missing-job', 'stop-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects already completed delivery job', async () => {
    const identity = makePartnerIdentity();
    const job = { id: 'job-1', partnerId: 'partner-1', status: DELIVERY_JOB_STATUSES.DELIVERED };
    mockDb.select.mockReturnValueOnce(makeSelectChain([job]));

    await expect(service.completeDeliveryStop(identity, 'job-1', 'stop-1')).rejects.toThrow(
      BadRequestException,
    );
  });
});
