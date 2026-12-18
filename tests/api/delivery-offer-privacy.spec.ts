import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnersService } from '../../apps/api/src/partners/partners.service';

const mockDb = vi.hoisted(() => ({ select: vi.fn() }));

vi.mock('@org/database', async () => {
  const actual = await vi.importActual('@org/database');
  return { ...actual, getDb: () => mockDb };
});

const identity = {
  userId: 'driver-user-1',
  mobilityPartner: {
    id: 'driver-1',
    verificationStatus: 'approved',
  },
} as AuthenticatedIdentity;

describe('available delivery offer privacy', () => {
  beforeEach(() => vi.clearAllMocks());

  it('omits recipient and precise location data until a driver accepts the offer', async () => {
    const sensitiveJob = {
      id: 'job-1',
      orderId: 'order-1',
      partnerId: null,
      status: 'pending_assignment',
      estimatedDistanceKm: 5.2,
      payoutAmount: '80.00',
      currency: 'INR',
      customerId: 'customer-1',
      recipientName: 'Customer Name',
      recipientPhone: '+919999999999',
      pickupLatitude: 12.9716,
      pickupLongitude: 77.5946,
      dropoffLatitude: 12.9352,
      dropoffLongitude: 77.6245,
    };
    let selectIndex = 0;
    mockDb.select.mockImplementation(() => {
      const index = selectIndex++;
      const query: Record<string, unknown> = {};
      query.from = vi.fn().mockReturnValue(query);
      query.where = vi.fn().mockReturnValue(query);
      query.orderBy = vi.fn().mockReturnValue(query);
      query.limit = vi
        .fn()
        .mockResolvedValue(
          index === 0 ? [{ status: 'active' }] : index === 1 ? [{ id: 'cap-1' }] : [sensitiveJob],
        );
      if (index === 2) query.where = vi.fn().mockResolvedValue([]);
      return query;
    });

    const service = new PartnersService({} as never);
    const offers = await service.listAvailableDeliveries(identity);

    expect(offers).toEqual([
      {
        id: 'job-1',
        orderId: 'order-1',
        status: 'pending_assignment',
        estimatedDistanceKm: 5.2,
        payoutAmount: '80.00',
        currency: 'INR',
      },
    ]);
    expect(offers[0]).not.toHaveProperty('recipientPhone');
    expect(offers[0]).not.toHaveProperty('customerId');
    expect(offers[0]).not.toHaveProperty('pickupLatitude');
  });
});
