import { BadRequestException } from '@nestjs/common';
import {
  DELIVERY_JOB_STATUSES,
  DELIVERY_STOP_STATUSES,
  DELIVERY_STOP_TYPES,
  ORDER_STATUSES,
} from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';
import { UploadsService } from '../../apps/api/src/uploads/uploads.service';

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

function makePartnerIdentity(partnerId = 'partner-1'): AuthenticatedIdentity {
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
      id: partnerId,
      verificationStatus: 'approved',
      status: 'active',
      capabilities: ['delivery', 'ride'],
    },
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

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe('AG-07 Cross-App Lifecycle (Customer -> Merchant -> Driver -> Customer)', () => {
  let partnersService: PartnersService;
  let uploadsService: UploadsService;
  let mockRealtime: { notifyOrderParties: ReturnType<typeof vi.fn> };
  let mockStorage: { uploadObject: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    mockRealtime = { notifyOrderParties: vi.fn().mockResolvedValue(undefined) };
    mockStorage = {
      uploadObject: vi.fn().mockImplementation(async ({ key }: { key: string }) => ({
        key,
        url: `https://api.allgo.test/api/media/${key}`,
      })),
    };
    partnersService = new PartnersService(mockRealtime as never);
    uploadsService = new UploadsService(mockStorage as never);
  });

  it('completes pickup stop -> uploads POD -> rejects out-of-order stop', async () => {
    const driver = makePartnerIdentity('partner-1');
    const job = { id: 'job-1', partnerId: 'partner-1', status: DELIVERY_JOB_STATUSES.ACCEPTED };
    const pickupStop = {
      id: 'stop-1',
      deliveryJobId: 'job-1',
      sequence: 1,
      stopType: DELIVERY_STOP_TYPES.PICKUP,
      status: DELIVERY_STOP_STATUSES.PENDING,
      orderId: 'order-1',
    };
    const dropoffStop = {
      id: 'stop-2',
      deliveryJobId: 'job-1',
      sequence: 2,
      stopType: DELIVERY_STOP_TYPES.DROPOFF,
      status: DELIVERY_STOP_STATUSES.PENDING,
      orderId: 'order-1',
    };

    // 1. Out-of-order dropoff before pickup must fail
    mockDb.select
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([dropoffStop]));
    mockDb.transaction.mockImplementationOnce(async (cb: (t: unknown) => Promise<unknown>) =>
      cb({
        select: vi.fn().mockReturnValue(makeSelectChain([pickupStop, dropoffStop])),
        update: vi.fn(),
        insert: vi.fn(),
      }),
    );

    await expect(
      partnersService.completeDeliveryStop(driver, 'job-1', 'stop-2'),
    ).rejects.toThrow(BadRequestException);

    // 2. Pickup stop succeeds and transitions order + job
    mockDb.select
      .mockReturnValueOnce(makeSelectChain([job]))
      .mockReturnValueOnce(makeSelectChain([pickupStop]));
    const txUpdateReturning = vi
      .fn()
      .mockResolvedValueOnce([{ ...pickupStop, status: DELIVERY_STOP_STATUSES.COMPLETED }])
      .mockResolvedValueOnce([{ id: 'order-1', status: ORDER_STATUSES.PICKED_UP }]);
    mockDb.transaction.mockImplementationOnce(async (cb: (t: unknown) => Promise<unknown>) =>
      cb({
        select: vi.fn().mockReturnValue(makeSelectChain([pickupStop, dropoffStop])),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({ returning: txUpdateReturning }),
          }),
        }),
        insert: vi.fn().mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) }),
      }),
    );

    const completedPickup = await partnersService.completeDeliveryStop(driver, 'job-1', 'stop-1');
    expect(completedPickup.status).toBe(DELIVERY_STOP_STATUSES.COMPLETED);
    expect(mockRealtime.notifyOrderParties).toHaveBeenCalledTimes(1);

    // 3. Driver uploads POD for deliveryId
    mockDb.select.mockReturnValueOnce(
      makeSelectChain([{ id: 'job-1', partnerId: 'partner-1' }]),
    );
    const pod = await uploadsService.uploadDeliveryProof(
      driver,
      { mimetype: 'image/png', buffer: VALID_PNG_BUFFER },
      'https://api.allgo.test',
      'job-1',
    );
    expect(pod.deliveryId).toBe('job-1');
    expect(pod.url).toContain('/api/media/delivery-proofs/user-partner-1/');
  });
});
