import { GoneException } from '@nestjs/common';
import { RIDE_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RidesService, calculateSurgeMultiplier } from '../../apps/api/src/rides/rides.service';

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

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-customer-1',
    email: 'customer@allgo.test',
    name: 'Customer One',
    role: 'customer',
    platformPermissions: [],
    appAccess: [],
    customerProfile: { id: 'customer-1', defaultCity: 'Bengaluru' },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

function makeChain(rows: unknown[]) {
  const p = Promise.resolve(rows);
  const chain: Record<string, unknown> = {
    from: vi.fn(() => chain),
    leftJoin: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(() => chain),
    limit: vi.fn(() => p),
    then: p.then.bind(p),
  };
  return chain;
}

describe('Rides Pro (Surge Cap, Waypoints/Scheduled, Share Privacy, Tip & Receipt)', () => {
  const realtime = {
    notifyUser: vi.fn().mockResolvedValue(undefined),
    broadcastToOnlinePartners: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calculates dynamic surge capped at 2.5x and returns 1x when supply meets demand', () => {
    expect(calculateSurgeMultiplier(2, 4)).toBe(1);
    expect(calculateSurgeMultiplier(4, 2)).toBe(1.35);
    expect(calculateSurgeMultiplier(50, 1)).toBe(2.5);
  });

  it('computes multi-stop route distance and suppresses surge for future scheduled rides', async () => {
    const service = new RidesService(realtime as never);
    mockDb.select.mockReturnValueOnce(
      makeChain([
        {
          id: 'cat-1',
          code: 'mini_cab',
          name: 'Mini Cab',
          vehicleType: 'hatchback',
          baseFare: '40.00',
          perKmRate: '12.00',
          perMinuteRate: '2.00',
          minimumFare: '60.00',
          currency: 'INR',
          isActive: true,
        },
      ]),
    );

    const direct = await service.estimateFares({
      pickupLatitude: 12.9716,
      pickupLongitude: 77.5946,
      dropoffLatitude: 12.9352,
      dropoffLongitude: 77.6245,
      scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });

    mockDb.select.mockReturnValueOnce(
      makeChain([
        {
          id: 'cat-1',
          code: 'mini_cab',
          name: 'Mini Cab',
          vehicleType: 'hatchback',
          baseFare: '40.00',
          perKmRate: '12.00',
          perMinuteRate: '2.00',
          minimumFare: '60.00',
          currency: 'INR',
          isActive: true,
        },
      ]),
    );

    const multiStop = await service.estimateFares({
      pickupLatitude: 12.9716,
      pickupLongitude: 77.5946,
      dropoffLatitude: 12.9352,
      dropoffLongitude: 77.6245,
      waypoints: [{ address: 'MG Road Stop', latitude: 12.9756, longitude: 77.6066 }],
      scheduledAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });

    expect(direct[0]?.surgeMultiplier).toBe(1);
    expect(multiStop[0]?.distanceKm).toBeGreaterThan(direct[0]?.distanceKm ?? 0);
  });

  it('serves sanitized public tracking for active rides without PII and returns 410 Gone after completion', async () => {
    const service = new RidesService(realtime as never);

    mockDb.select
      .mockReturnValueOnce(
        makeChain([
          {
            id: 'trip-1',
            rideRequestId: 'req-1',
            partnerId: 'partner-1',
            status: RIDE_STATUSES.IN_PROGRESS,
            shareToken: 'share-tok-1234',
          },
        ]),
      )
      .mockReturnValueOnce(
        makeChain([
          {
            estimatedDistanceKm: 4.5,
            estimatedDurationMin: 14,
            pickupLatitude: 12.97,
            pickupLongitude: 77.59,
            dropoffLatitude: 12.93,
            dropoffLongitude: 77.62,
          },
        ]),
      )
      .mockReturnValueOnce(
        makeChain([{ fullName: 'Ramesh Kumar', latitude: 12.96, longitude: 77.6 }]),
      )
      .mockReturnValueOnce(
        makeChain([
          {
            vehicleType: 'hatchback',
            make: 'Maruti',
            model: 'Swift',
            color: 'White',
            registrationNumber: 'KA01AB1234',
          },
        ]),
      );

    const shared = await service.getShareTripByToken('share-tok-1234');
    expect(shared.status).toBe(RIDE_STATUSES.IN_PROGRESS);
    expect(shared.driverFirstName).toBe('Ramesh');
    expect(JSON.stringify(shared)).not.toContain('phone');
    expect(JSON.stringify(shared)).not.toContain('customer');

    mockDb.select.mockReturnValueOnce(
      makeChain([
        {
          id: 'trip-1',
          rideRequestId: 'req-1',
          partnerId: 'partner-1',
          status: RIDE_STATUSES.COMPLETED,
          shareToken: 'share-tok-1234',
        },
      ]),
    );
    await expect(service.getShareTripByToken('share-tok-1234')).rejects.toThrow(GoneException);
  });

  it('records a ride tip and generates an itemized receipt', async () => {
    const walletService = {
      debitUser: vi.fn().mockResolvedValue({ ledgerId: 'wl-tip-1' }),
    };
    const service = new RidesService(realtime as never, walletService as never);

    mockDb.transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: vi
          .fn()
          .mockReturnValueOnce(
            makeChain([
              {
                id: 'trip-1',
                rideRequestId: 'req-1',
                customerId: 'customer-1',
                partnerId: 'partner-1',
                status: RIDE_STATUSES.COMPLETED,
                finalFare: '180.00',
                tipAmount: '0.00',
                currency: 'INR',
              },
            ]),
          )
          .mockReturnValueOnce(
            makeChain([
              {
                id: 'fare-1',
                rideTripId: 'trip-1',
                totalFare: '180.00',
                partnerEarnings: '150.00',
                tipAmount: '0.00',
              },
            ]),
          )
          .mockReturnValueOnce(makeChain([{ id: 'pay-1', paymentMethod: 'wallet' }]))
          .mockReturnValueOnce(makeChain([{ userId: 'user-customer-1' }]))
          .mockReturnValueOnce(makeChain([])),
        update: () => ({
          set: () => ({
            where: async () => undefined,
          }),
        }),
        insert: () => ({
          values: () => ({
            returning: async () => [{ id: 'rp-tip-1' }],
          }),
        }),
      };
      return fn(tx);
    });

    const tipped = await service.tipTrip(makeCustomerIdentity(), 'trip-1', { tipAmount: 40 });
    expect(tipped.tipAmount).toBe('40.00');
    expect(tipped.totalFare).toBe('220.00');

    mockDb.select
      .mockReturnValueOnce(
        makeChain([
          {
            id: 'trip-1',
            tripCode: 'TRP-901',
            rideRequestId: 'req-1',
            customerId: 'customer-1',
            status: RIDE_STATUSES.COMPLETED,
            finalFare: '220.00',
            waitTimeMinutes: 2,
            tollFee: '20.00',
            tipAmount: '40.00',
            currency: 'INR',
            createdAt: new Date(),
          },
        ]),
      )
      .mockReturnValueOnce(
        makeChain([
          {
            baseFare: '40.00',
            distanceFare: '100.00',
            timeFare: '20.00',
            surgeMultiplier: '1.00',
            surgeFare: '0.00',
            waitTimeFee: '0.00',
            tollFee: '20.00',
            discountAmount: '0.00',
            tipAmount: '40.00',
            totalFare: '220.00',
          },
        ]),
      )
      .mockReturnValueOnce(makeChain([{ paymentMethod: 'wallet', status: 'captured' }]))
      .mockReturnValueOnce(makeChain([{ couponCode: null, discountAmount: '0.00' }]));

    const receipt = await service.getTripReceipt(makeCustomerIdentity(), 'trip-1');
    expect(receipt.totalAmount).toBe(220);
    expect(receipt.rows.some((r) => r.key === 'tip' && r.amount === 40)).toBe(true);
  });
});
