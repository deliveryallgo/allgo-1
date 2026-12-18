import { BadRequestException } from '@nestjs/common';
import { PAYMENT_STATUSES, RIDE_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RidesService } from '../../apps/api/src/rides/rides.service';

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

vi.mock('@org/env', () => ({ getServerEnv: () => ({ PAYMENT_PROVIDER: 'mock' }) }));

function makePartnerIdentity(): AuthenticatedIdentity {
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
  };
}

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-customer-1',
    email: 'customer@allgo.test',
    name: 'Customer One',
    role: 'customer',
    platformPermissions: [],
    appAccess: [],
    customerProfile: {
      id: 'customer-1',
      defaultCity: 'Bengaluru',
    },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makeRealtimeMock() {
  return {
    notifyUser: vi.fn().mockResolvedValue(undefined),
    broadcastToOnlinePartners: vi.fn().mockResolvedValue(undefined),
  };
}

const baseCategory = {
  id: '00000000-0000-0000-0000-000000000001',
  code: 'mini_cab',
  name: 'Mini Cab',
  vehicleType: 'hatchback',
  baseFare: '40.00',
  perKmRate: '12.00',
  perMinuteRate: '2.00',
  minimumFare: '60.00',
  waitingChargePerMinute: '1.50',
  cancellationFee: '20.00',
  platformCommissionPercent: '15.00',
  currency: 'INR',
  isActive: true,
};

describe('Ride Payment & Fare Integrity', () => {
  let service: RidesService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new RidesService(makeRealtimeMock() as never);
  });

  it('does NOT mark online payment captured or create partnerEarnings when arbitrary providerTransactionId is passed to completeTrip', async () => {
    let selectIdx = 0;
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [], // no GPS tracking points
          }),
          limit: async () => {
            const idx = selectIdx++;
            if (idx === 0) {
              return [
                {
                  id: 'trip-1',
                  rideRequestId: 'req-1',
                  customerId: 'customer-1',
                  partnerId: 'partner-1',
                  categoryId: baseCategory.id,
                  status: RIDE_STATUSES.IN_PROGRESS,
                  startedAt: new Date(Date.now() - 10 * 60_000),
                  startPin: '1234',
                },
              ];
            }
            if (idx === 1) {
              return [
                {
                  id: 'req-1',
                  customerId: 'customer-1',
                  paymentMethod: 'online',
                  estimatedDistanceKm: 6,
                  estimatedDurationMin: 12,
                  estimatedFare: '136.00',
                },
              ];
            }
            if (idx === 2) {
              return [baseCategory];
            }
            return [{ userId: 'user-customer-1' }];
          },
        }),
      }),
    }));

    const insertedTables: Array<{ values: Record<string, unknown> }> = [];
    mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        update: () => ({
          set: (setValues: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => [{ id: 'trip-1', ...setValues }],
            }),
          }),
        }),
        insert: () => ({
          values: async (values: Record<string, unknown>) => {
            insertedTables.push({ values });
            return [values];
          },
        }),
      };
      return cb(tx);
    });
    mockDb.update.mockReturnValue({
      set: () => ({ where: async () => undefined }),
    });

    const result = await service.completeTrip(makePartnerIdentity(), 'trip-1', {
      actualDistanceKm: 999,
      providerTransactionId: 'forged_tx_12345',
    });

    expect(result.payment.status).toBe(PAYMENT_STATUSES.PENDING);
    expect(result.payment.providerTransactionId).toBeTruthy();
    expect(result.payment.providerTransactionId).not.toBe('forged_tx_12345');
    // Distance must ignore untrusted driver-supplied actualDistanceKm (999) and use server-authoritative estimatedDistanceKm (6)
    expect(result.trip.actualDistanceKm).toBe(6);
    // No partnerEarnings row should be created for unconfirmed online payment
    const earningsInsert = insertedTables.find((entry) => 'netAmount' in entry.values);
    expect(earningsInsert).toBeUndefined();
  });

  it('rejects confirmRidePayment for uncaptured online payment even when arbitrary providerTransactionId is supplied', async () => {
    mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      let selectIdx = 0;
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => {
                const idx = selectIdx++;
                if (idx === 0) {
                  return [
                    {
                      id: 'trip-1',
                      customerId: 'customer-1',
                      partnerId: 'partner-1',
                      status: RIDE_STATUSES.COMPLETED,
                    },
                  ];
                }
                return [
                  {
                    id: 'pay-1',
                    rideTripId: 'trip-1',
                    paymentMethod: 'online',
                    amount: '136.00',
                    status: PAYMENT_STATUSES.PENDING,
                    providerTransactionId: null,
                  },
                ];
              },
            }),
          }),
        }),
      };
      return cb(tx);
    });

    await expect(
      service.confirmRidePayment(makeCustomerIdentity(), 'trip-1', {
        providerTransactionId: 'forged_tx_999',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects concurrent startTrip when conditional status update returns no rows', async () => {
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: 'trip-1',
              rideRequestId: 'req-1',
              customerId: 'customer-1',
              partnerId: 'partner-1',
              status: RIDE_STATUSES.PARTNER_ASSIGNED,
              startPin: '1234',
            },
          ],
        }),
      }),
    }));

    mockDb.update.mockImplementation(() => ({
      set: () => ({
        where: () => ({
          returning: async () => [], // concurrent update already changed status
        }),
      }),
    }));

    await expect(
      service.startTrip(makePartnerIdentity(), 'trip-1', { startPin: '1234' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
