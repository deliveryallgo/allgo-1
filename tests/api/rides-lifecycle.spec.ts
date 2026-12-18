import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  PAYMENT_STATUSES,
  RIDE_STATUSES,
} from '@org/constants';
import { rideCategories } from '@org/database';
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
  const actual = await vi.importActual<typeof import('@org/database')>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

vi.mock('@org/env', () => ({ getServerEnv: () => ({ PAYMENT_PROVIDER: 'mock' }) }));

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

function makeCustomerIdentity(
  overrides: Partial<AuthenticatedIdentity> = {},
): AuthenticatedIdentity {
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
    ...overrides,
  };
}

let broadcastToOnlinePartners = vi.fn().mockResolvedValue(undefined);

function makeRealtimeMock() {
  broadcastToOnlinePartners = vi.fn().mockResolvedValue(undefined);
  return {
    notifyUser: vi.fn().mockResolvedValue(undefined),
    broadcastToOnlinePartners,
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

function setupCompleteTripSelects(paymentMethod: 'cash' | 'wallet' | 'online') {
  let idx = 0;
  mockDb.select.mockImplementation(() => ({
    from: () => ({
      where: () => ({
        orderBy: () => ({
          limit: async () => [], // locationPoints
        }),
        limit: async () => {
          const call = idx++;
          if (call === 0) {
            return [
              {
                id: 'trip-1',
                rideRequestId: 'req-1',
                customerId: 'customer-1',
                partnerId: 'partner-1',
                categoryId: baseCategory.id,
                status: RIDE_STATUSES.IN_PROGRESS,
                startedAt: new Date(Date.now() - 10 * 60 * 1000),
                currency: 'INR',
              },
            ];
          }
          if (call === 1) {
            return [
              {
                id: 'req-1',
                customerId: 'customer-1',
                paymentMethod,
                estimatedDistanceKm: 5,
                estimatedDurationMin: 10,
                estimatedFare: '120.00',
              },
            ];
          }
          if (call === 2) {
            return [baseCategory];
          }
          // post-commit customer userId lookup
          return [{ userId: 'user-customer-1' }];
        },
      }),
    }),
  }));
}

describe('Rides lifecycle, concurrency, payment states & earnings (#3, #4, #5, #6, #26)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('#3 & #26: Payment state separation, confirmation, and earnings integrity', () => {
    it('leaves cash payment pending and creates no partnerEarnings until cash collection is confirmed', async () => {
      const partner = makePartnerIdentity();
      const customer = makeCustomerIdentity();
      setupCompleteTripSelects('cash');

      const insertedRows: unknown[] = [];
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [{ id: 'trip-1', status: RIDE_STATUSES.COMPLETED }],
              }),
            }),
          }),
          insert: () => ({
            values: async (vals: unknown) => {
              insertedRows.push(vals);
            },
          }),
        };
        return cb(tx);
      });
      const service = new RidesService(makeRealtimeMock() as never);
      const result = await service.completeTrip(partner, 'trip-1', {
        actualDistanceKm: 5,
        actualDurationMin: 10,
        waitingMinutes: 2,
      });

      expect(result.payment.status).toBe(PAYMENT_STATUSES.PENDING);
      expect(result.payment.paymentMethod).toBe('cash');

      // Fare record must exist with exact totals & waitingFare
      const fareInsert = insertedRows.find(
        (r) => typeof r === 'object' && r !== null && 'baseFare' in r,
      ) as Record<string, unknown>;
      expect(fareInsert).toBeDefined();
      expect(fareInsert.waitingFare).toBe('3.00');
      expect(
        Number(fareInsert.platformCommission) + Number(fareInsert.partnerEarnings),
      ).toBeCloseTo(Number(fareInsert.totalFare), 2);

      // No partnerEarnings before cash confirmation
      const earningBeforeConfirm = insertedRows.find(
        (r) => typeof r === 'object' && r !== null && 'sourceType' in r,
      );
      expect(earningBeforeConfirm).toBeUndefined();

      // Customer cannot self-confirm cash collection
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        let txIdx = 0;
        const tx = {
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => {
                  if (txIdx++ === 0) {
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
                      paymentMethod: 'cash',
                      amount: String(fareInsert.totalFare),
                      status: PAYMENT_STATUSES.PENDING,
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
        service.confirmRidePayment(customer, 'trip-1', { cashCollected: true }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Partner confirms cash collection -> payment becomes captured and partnerEarnings is created
      const confirmInserts: unknown[] = [];
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        let txIdx = 0;
        const tx = {
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => {
                  const step = txIdx++;
                  if (step === 0) {
                    return [
                      {
                        id: 'trip-1',
                        customerId: 'customer-1',
                        partnerId: 'partner-1',
                        status: RIDE_STATUSES.COMPLETED,
                      },
                    ];
                  }
                  if (step === 1) {
                    return [
                      {
                        id: 'pay-1',
                        rideTripId: 'trip-1',
                        paymentMethod: 'cash',
                        amount: String(fareInsert.totalFare),
                        status: PAYMENT_STATUSES.PENDING,
                      },
                    ];
                  }
                  if (step === 2) {
                    return [fareInsert];
                  }
                  return []; // no existing partnerEarnings
                },
              }),
            }),
          }),
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [
                  {
                    id: 'pay-1',
                    rideTripId: 'trip-1',
                    paymentMethod: 'cash',
                    amount: String(fareInsert.totalFare),
                    status: PAYMENT_STATUSES.CAPTURED,
                  },
                ],
              }),
            }),
          }),
          insert: () => ({
            values: async (vals: unknown) => {
              confirmInserts.push(vals);
            },
          }),
        };
        return cb(tx);
      });

      const confirmed = await service.confirmRidePayment(partner, 'trip-1', {
        cashCollected: true,
      });
      expect(confirmed.payment.status).toBe(PAYMENT_STATUSES.CAPTURED);
      expect(confirmed.alreadyCaptured).toBe(false);
      expect(confirmInserts).toHaveLength(1);
      const earning = confirmInserts[0] as Record<string, unknown>;
      expect(earning.grossAmount).toBe(fareInsert.totalFare);
      expect(earning.platformCommission).toBe(fareInsert.platformCommission);
      expect(earning.netAmount).toBe(fareInsert.partnerEarnings);
    });

    it('keeps online payment pending at completion and requires verified providerTransactionId', async () => {
      const partner = makePartnerIdentity();
      const customer = makeCustomerIdentity();
      setupCompleteTripSelects('online');

      const insertedRows: unknown[] = [];
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [{ id: 'trip-1', status: RIDE_STATUSES.COMPLETED }],
              }),
            }),
          }),
          insert: () => ({
            values: async (vals: unknown) => {
              insertedRows.push(vals);
            },
          }),
        };
        return cb(tx);
      });
      mockDb.update.mockReturnValue({
        set: () => ({ where: async () => undefined }),
      });

      const service = new RidesService(makeRealtimeMock() as never);
      const result = await service.completeTrip(partner, 'trip-1', {
        actualDistanceKm: 5,
        actualDurationMin: 10,
      });

      expect(result.payment.status).toBe(PAYMENT_STATUSES.PENDING);
      expect(
        insertedRows.find((r) => typeof r === 'object' && r !== null && 'sourceType' in r),
      ).toBeUndefined();

      // Missing providerTransactionId must reject
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        let txIdx = 0;
        const tx = {
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => {
                  if (txIdx++ === 0) {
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
                      id: 'pay-online-1',
                      rideTripId: 'trip-1',
                      paymentMethod: 'online',
                      amount: '120.00',
                      status: PAYMENT_STATUSES.PENDING,
                    },
                  ];
                },
              }),
            }),
          }),
        };
        return cb(tx);
      });

      await expect(service.confirmRidePayment(customer, 'trip-1', {})).rejects.toBeInstanceOf(
        BadRequestException,
      );

      // Re-confirming an already captured payment is idempotent and does not duplicate earnings
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        let txIdx = 0;
        const tx = {
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => {
                  if (txIdx++ === 0) {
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
                      id: 'pay-online-1',
                      rideTripId: 'trip-1',
                      paymentMethod: 'online',
                      amount: '120.00',
                      status: PAYMENT_STATUSES.CAPTURED,
                      providerTransactionId: 'rzp_pay_12345',
                    },
                  ];
                },
              }),
            }),
          }),
        };
        return cb(tx);
      });

      const idempotent = await service.confirmRidePayment(customer, 'trip-1', {
        providerTransactionId: 'rzp_pay_12345',
      });
      expect(idempotent.alreadyCaptured).toBe(true);
    });

    it('debits wallet on wallet ride completion and marks failed without earnings if balance is insufficient', async () => {
      const partner = makePartnerIdentity();

      // 1. Successful wallet debit -> captured + partnerEarnings
      setupCompleteTripSelects('wallet');
      const debitUserOk = vi.fn().mockResolvedValue({ id: 'wallet-ledger-1' });
      const insertsOk: unknown[] = [];
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => [{ userId: 'user-customer-1' }],
              }),
            }),
          }),
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [{ id: 'trip-1', status: RIDE_STATUSES.COMPLETED }],
              }),
            }),
          }),
          insert: () => ({
            values: async (vals: unknown) => {
              insertsOk.push(vals);
            },
          }),
        };
        return cb(tx);
      });

      const serviceOk = new RidesService(
        makeRealtimeMock() as never,
        { debitUser: debitUserOk } as never,
      );
      const resOk = await serviceOk.completeTrip(partner, 'trip-1', {
        actualDistanceKm: 5,
        actualDurationMin: 10,
      });
      expect(debitUserOk).toHaveBeenCalledTimes(1);
      expect(resOk.payment.status).toBe(PAYMENT_STATUSES.CAPTURED);
      expect(resOk.payment.providerTransactionId).toBe('wallet-ledger-1');
      expect(
        insertsOk.find((r) => typeof r === 'object' && r !== null && 'sourceType' in r),
      ).toBeDefined();

      // 2. Insufficient wallet balance -> failed + NO partnerEarnings
      setupCompleteTripSelects('wallet');
      const debitUserFail = vi
        .fn()
        .mockRejectedValue(new BadRequestException('Insufficient wallet balance'));
      const insertsFail: unknown[] = [];
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => [{ userId: 'user-customer-1' }],
              }),
            }),
          }),
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [{ id: 'trip-1', status: RIDE_STATUSES.COMPLETED }],
              }),
            }),
          }),
          insert: () => ({
            values: async (vals: unknown) => {
              insertsFail.push(vals);
            },
          }),
        };
        return cb(tx);
      });

      const serviceFail = new RidesService(
        makeRealtimeMock() as never,
        { debitUser: debitUserFail } as never,
      );
      const resFail = await serviceFail.completeTrip(partner, 'trip-1', {
        actualDistanceKm: 5,
        actualDurationMin: 10,
      });
      expect(resFail.payment.status).toBe(PAYMENT_STATUSES.FAILED);
      expect(
        insertsFail.find((r) => typeof r === 'object' && r !== null && 'sourceType' in r),
      ).toBeUndefined();
    });

    it('never creates earnings or confirms payment on cancelled rides', async () => {
      const partner = makePartnerIdentity();
      const service = new RidesService(makeRealtimeMock() as never);

      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => [
                  {
                    id: 'trip-cancelled',
                    customerId: 'customer-1',
                    partnerId: 'partner-1',
                    status: RIDE_STATUSES.CANCELLED_BY_CUSTOMER,
                  },
                ],
              }),
            }),
          }),
        };
        return cb(tx);
      });

      await expect(
        service.confirmRidePayment(partner, 'trip-cancelled', { cashCollected: true }),
      ).rejects.toThrow('Payment can only be confirmed for completed rides');
    });
  });

  describe('#4: Concurrent driver acceptance serialized inside transaction', () => {
    it('prevents a driver from accepting two rides concurrently', async () => {
      const partner = makePartnerIdentity();
      const service = new RidesService(makeRealtimeMock() as never);

      mockDb.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ status: 'active', id: 'cap-1', userId: 'user-customer-1' }],
          }),
        }),
      }));

      // Simulate serialized transaction lock: first call has no active trip, second sees the trip created by first
      let hasActiveTrip = false;
      let txChain = Promise.resolve();
      const executeCalls: unknown[] = [];

      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        const run = txChain.then(async () => {
          const tx = {
            execute: vi.fn(async (q: unknown) => {
              executeCalls.push(q);
            }),
            select: () => ({
              from: () => ({
                where: () => ({
                  limit: async () => (hasActiveTrip ? [{ id: 'trip-first' }] : []),
                }),
              }),
            }),
            update: () => ({
              set: () => ({
                where: () => ({
                  returning: async () => [
                    {
                      id: 'req-accepted',
                      customerId: 'customer-1',
                      categoryId: baseCategory.id,
                      status: RIDE_STATUSES.PARTNER_ASSIGNED,
                    },
                  ],
                }),
              }),
            }),
            insert: () => ({
              values: () => ({
                returning: async () => {
                  hasActiveTrip = true;
                  return [
                    {
                      id: 'trip-first',
                      rideRequestId: 'req-accepted',
                      customerId: 'customer-1',
                      partnerId: 'partner-1',
                      status: RIDE_STATUSES.PARTNER_ASSIGNED,
                      startPin: '1234',
                    },
                  ];
                },
              }),
            }),
          };
          return cb(tx);
        });
        txChain = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      });

      const [first, second] = await Promise.allSettled([
        service.acceptRideRequest(partner, 'req-1'),
        service.acceptRideRequest(partner, 'req-2'),
      ]);

      expect(executeCalls).toHaveLength(2);
      expect(first.status).toBe('fulfilled');
      expect(second.status).toBe('rejected');
      if (second.status === 'rejected') {
        expect(second.reason).toBeInstanceOf(BadRequestException);
      }
    });
  });

  describe('#5: Ride handoff decline uses conditional update inside transaction', () => {
    it('rejects handoff decline if status is no longer HANDOFF_OFFERED', async () => {
      const partner = makePartnerIdentity();
      const service = new RidesService(makeRealtimeMock() as never);

      mockDb.select.mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: 'req-handoff-1',
                preferredPartnerId: 'partner-1',
                status: RIDE_STATUSES.HANDOFF_OFFERED,
                handoffExpiresAt: new Date(Date.now() + 60_000),
              },
            ],
          }),
        }),
      });

      const assignmentsInserted: unknown[] = [];
      mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [], // concurrent status change -> 0 rows updated
              }),
            }),
          }),
          insert: () => ({
            values: async (vals: unknown) => {
              assignmentsInserted.push(vals);
            },
          }),
        };
        return cb(tx);
      });

      await expect(
        service.respondToRideHandoff(partner, 'req-handoff-1', { accept: false }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(assignmentsInserted).toHaveLength(0);
    });
  });

  describe('#6: Per-customer serialization in requestRide', () => {
    it('prevents concurrent ride requests with different idempotency keys for the same customer', async () => {
      const customer = makeCustomerIdentity();
      const service = new RidesService(makeRealtimeMock() as never);

      // Outer fast-path checks pass for both concurrent requests regardless of interleaving
      mockDb.select.mockImplementation(() => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => (table === rideCategories ? [baseCategory] : []),
          }),
        }),
      }));

      let customerHasActive = false;
      let txChain = Promise.resolve();
      const lockCalls: unknown[] = [];

      mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        const run = txChain.then(async () => {
          let txSelectIdx = 0;
          const tx = {
            execute: vi.fn(async (q: unknown) => {
              lockCalls.push(q);
            }),
            select: () => ({
              from: () => ({
                where: () => ({
                  limit: async () => {
                    const step = txSelectIdx++;
                    if (step === 0) return []; // txExisting
                    return customerHasActive
                      ? [{ id: 'req-created-1', status: RIDE_STATUSES.SEARCHING_PARTNER }]
                      : [];
                  },
                }),
              }),
            }),
            insert: () => ({
              values: () => ({
                returning: async () => {
                  customerHasActive = true;
                  return [
                    {
                      id: 'req-created-1',
                      customerId: 'customer-1',
                      status: RIDE_STATUSES.SEARCHING_PARTNER,
                    },
                  ];
                },
              }),
            }),
          };
          return cb(tx);
        });
        txChain = run.then(
          () => undefined,
          () => undefined,
        );
        return run;
      });

      const payloadBase = {
        categoryId: baseCategory.id,
        pickupAddress: 'MG Road',
        pickupLatitude: 12.9716,
        pickupLongitude: 77.5946,
        dropoffAddress: 'Indiranagar',
        dropoffLatitude: 12.9784,
        dropoffLongitude: 77.6408,
        paymentMethod: 'cash' as const,
      };

      const [r1, r2] = await Promise.allSettled([
        service.requestRide(customer, { ...payloadBase, idempotencyKey: 'idem-key-0001' }),
        service.requestRide(customer, { ...payloadBase, idempotencyKey: 'idem-key-0002' }),
      ]);

      expect(lockCalls).toHaveLength(2);
      expect(r1.status).toBe('fulfilled');
      expect(r2.status).toBe('rejected');
      expect(broadcastToOnlinePartners).toHaveBeenCalledTimes(1);
      const publicOffer = broadcastToOnlinePartners.mock.calls[0]?.[0];
      expect(publicOffer.body).not.toContain(payloadBase.pickupAddress);
      expect(publicOffer.body).not.toContain(payloadBase.dropoffAddress);
      if (r2.status === 'rejected') {
        expect(r2.reason).toBeInstanceOf(BadRequestException);
      }
    });
  });
});
