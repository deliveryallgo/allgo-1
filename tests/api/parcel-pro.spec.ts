import { BadRequestException, GoneException } from '@nestjs/common';
import { DELIVERY_JOB_STATUSES, PARCEL_SIZES } from '@org/constants';
import type * as OrgDatabase from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ParcelService } from '../../apps/api/src/orders/parcels/parcel.service';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    transaction: vi.fn(),
  },
}));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual<typeof OrgDatabase>('@org/database');
  return {
    ...actual,
    getDb: () => mockDb,
  };
});

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-cust-1',
    email: 'cust@allgo.test',
    name: 'Parcel Sender',
    role: 'customer',
    platformPermissions: [],
    appAccess: [],
    customerProfile: { id: 'cust-1', defaultCity: 'Bengaluru' },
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

describe('Parcel / Porter Pro (Pricing, Tracking Privacy, RTO, GST Invoice & Rating)', () => {
  const realtime = {
    notifyUser: vi.fn().mockResolvedValue(undefined),
    broadcastToOnlinePartners: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prices weight/dimensions, helper + floor/lift, declared-value insurance, and multi-stop drops', async () => {
    const service = new ParcelService(realtime as never);

    const quote = await service.estimateParcel({
      pickupLatitude: 12.9716,
      pickupLongitude: 77.5946,
      dropoffLatitude: 12.9352,
      dropoffLongitude: 77.6245,
      stops: [
        { address: 'Koramangala 4th Block', latitude: 12.9352, longitude: 77.6245 },
        { address: 'HSR Layout Sector 2', latitude: 12.9121, longitude: 77.6446 },
      ],
      packageSize: PARCEL_SIZES.MEDIUM,
      weightKg: 18,
      helperCount: 2,
      loadingFloor: 2,
      unloadingFloor: 3,
      hasLift: false,
      declaredValue: 10000,
      restrictedItemsConfirmed: true,
    });

    expect(quote.weightSurcharge).toBeGreaterThan(0);
    expect(quote.helperFee).toBeGreaterThan(0);
    expect(quote.insuranceFee).toBeGreaterThan(0);
    expect(quote.extraStopsFee).toBe(25);
    expect(quote.gstAmount).toBeGreaterThan(0);
    expect(quote.rows.some((r) => r.key === 'insurance')).toBe(true);

    await expect(
      service.requestParcelDelivery(makeCustomerIdentity(), {
        pickupLatitude: 12.9716,
        pickupLongitude: 77.5946,
        pickupAddress: 'Origin',
        dropoffLatitude: 12.9352,
        dropoffLongitude: 77.6245,
        dropoffAddress: 'Dest',
        packageSize: PARCEL_SIZES.SMALL,
        imageUrl: 'https://cdn.allgo.test/parcel.jpg',
        paymentMethod: 'cod',
        idempotencyKey: 'parcel-restricted-check-1',
        restrictedItemsConfirmed: false,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('serves sanitized tracking links without PII and returns 410 Gone after delivery', async () => {
    const service = new ParcelService(realtime as never);

    mockDb.select
      .mockReturnValueOnce(
        makeChain([
          {
            id: 'pcl-1',
            customerId: 'cust-1',
            partnerId: 'partner-1',
            status: DELIVERY_JOB_STATUSES.PICKED_UP,
            rtoStatus: null,
            publicTrackingToken: 'trk_1234567890abcdef',
            estimatedDistanceKm: 4.2,
            dropoffAddress: 'Secret Door #99, Indiranagar',
            recipientPhone: '+919900011223',
            parcelNotes: 'Gate PIN 9999',
          },
        ]),
      )
      .mockReturnValueOnce(
        makeChain([
          {
            id: 'stop-1',
            stopType: 'pickup',
            sequence: 1,
            status: 'completed',
            addressLabel: 'Koramangala',
          },
          {
            id: 'stop-2',
            stopType: 'dropoff',
            sequence: 2,
            status: 'pending',
            addressLabel: 'Indiranagar',
          },
        ]),
      )
      .mockReturnValueOnce(makeChain([]))
      .mockReturnValueOnce(makeChain([{ name: 'Suresh Rider', latitude: 12.95, longitude: 77.61 }]))
      .mockReturnValueOnce(
        makeChain([{ vehicleType: 'mini_truck', registrationNumber: 'KA05CD5678' }]),
      );

    const tracking = await service.trackByToken('trk_1234567890abcdef');
    expect(tracking.vehicle?.vehicleNumberMasked).toBe('****5678');
    expect(tracking.vehicle?.partnerFirstName).toBe('Suresh');
    const serialized = JSON.stringify(tracking);
    expect(serialized).not.toContain('9900011223');
    expect(serialized).not.toContain('Gate PIN 9999');

    mockDb.select.mockReturnValueOnce(
      makeChain([
        {
          id: 'pcl-1',
          status: DELIVERY_JOB_STATUSES.DELIVERED,
          rtoStatus: null,
          publicTrackingToken: 'trk_1234567890abcdef',
        },
      ]),
    );
    await expect(service.trackByToken('trk_1234567890abcdef')).rejects.toThrow(GoneException);
  });

  it('triggers RTO legs, generates GST invoice with buyerGstin, and saves parcel ratings', async () => {
    const service = new ParcelService(realtime as never);
    const activeParcel = {
      id: 'pcl-rto-1',
      customerId: 'cust-1',
      partnerId: 'partner-1',
      status: DELIVERY_JOB_STATUSES.ARRIVED_AT_CUSTOMER,
      rtoStatus: null,
      feeAmount: '200.00',
      payoutAmount: '200.00',
      helperFee: '100.00',
      insuranceFee: '40.00',
      rtoFee: '0.00',
      estimatedDistanceKm: 5.5,
      currency: 'INR',
      createdAt: new Date(),
    };

    mockDb.select.mockReturnValueOnce(makeChain([activeParcel])).mockReturnValueOnce(
      makeChain([
        {
          stopType: 'pickup',
          sequence: 1,
          addressLabel: 'Warehouse A',
          latitude: 12.97,
          longitude: 77.59,
        },
      ]),
    );
    mockDb.transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        update: () => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => [{ ...activeParcel, ...vals }],
            }),
          }),
        }),
        insert: () => ({ values: async () => [] }),
      }),
    );

    const rto = await service.triggerRto(makeCustomerIdentity(), 'pcl-rto-1', {
      reason: 'Receiver unavailable',
    });
    expect(rto.rtoStatus).toBe('rto_initiated');
    expect(rto.rtoFee).toBe(100);

    mockDb.select
      .mockReturnValueOnce(makeChain([{ ...activeParcel, rtoFee: '100.00' }]))
      .mockReturnValueOnce(makeChain([{ stopType: 'dropoff', addressLabel: 'Drop B' }]));
    const invoice = await service.getParcelInvoice(
      makeCustomerIdentity(),
      'pcl-rto-1',
      '29ABCDE1234F1Z5',
    );
    expect(invoice.buyerGstin).toBe('29ABCDE1234F1Z5');
    expect(invoice.rows.some((r) => r.key === 'rto' && r.amount === 100)).toBe(true);

    mockDb.select.mockReturnValueOnce(
      makeChain([
        { ...activeParcel, status: DELIVERY_JOB_STATUSES.DELIVERED, customerRating: null },
      ]),
    );
    mockDb.update = vi.fn(() => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => [{ id: 'pcl-rto-1', ...vals }],
        }),
      }),
    }));
    const rated = await service.rateParcel(makeCustomerIdentity(), 'pcl-rto-1', {
      rating: 5,
      tags: ['Careful handling', 'On-time'],
      review: 'Safe delivery',
    });
    expect(rated.customerRating).toBe(5);
    expect(rated.tags).toEqual(['Careful handling', 'On-time']);
  });
});
