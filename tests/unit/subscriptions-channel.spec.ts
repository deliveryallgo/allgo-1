import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MERCHANT_ROLES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';

const mockSelect = vi.fn();
const mockGetDb = vi.fn(() => ({ select: mockSelect }));

vi.mock('@org/database', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getDb: () => mockGetDb(),
  };
});

import { SubscriptionsService } from '../../apps/api/src/subscriptions/subscriptions.service.js';

function makeCustomerIdentity(customerId: string): AuthenticatedIdentity {
  return {
    user: { id: 'user-1', email: 'c@example.com', name: 'Customer One', phoneNumber: null },
    session: { id: 'sess-1', expiresAt: new Date().toISOString() },
    appAccess: [],
    platformStaff: null,
    customerProfile: { id: customerId, displayName: 'Customer One', status: 'active' },
    merchantMemberships: [],
    driverProfile: null,
  } as unknown as AuthenticatedIdentity;
}

function makeMerchantIdentity(merchantAccountId: string, storeId: string): AuthenticatedIdentity {
  return {
    user: { id: 'user-m1', email: 'm@example.com', name: 'Merchant Owner', phoneNumber: null },
    session: { id: 'sess-m1', expiresAt: new Date().toISOString() },
    appAccess: [],
    platformStaff: null,
    customerProfile: null,
    merchantMemberships: [
      {
        id: 'mem-1',
        merchantAccountId,
        role: MERCHANT_ROLES.BUSINESS_OWNER,
        storeId,
        status: 'active',
        verificationStatus: 'approved',
      },
    ],
    driverProfile: null,
  } as unknown as AuthenticatedIdentity;
}

describe('SubscriptionsService store channel', () => {
  let service: SubscriptionsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new SubscriptionsService();
  });

  it('returns subscriber count and follow status for a customer', async () => {
    mockSelect
      .mockReturnValueOnce({
        from: () => ({
          where: () => Promise.resolve([{ count: 7 }]),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([{ id: 'sub-123' }]),
          }),
        }),
      });

    const stats = await service.getStoreChannelStats(
      makeCustomerIdentity('cust-1'),
      '11111111-1111-4111-8111-111111111111',
    );

    expect(stats).toEqual({
      storeId: '11111111-1111-4111-8111-111111111111',
      subscriberCount: 7,
      isFollowing: true,
      subscriptionId: 'sub-123',
    });
  });

  it('lists store subscribers for an authorized merchant', async () => {
    const storeId = '11111111-1111-4111-8111-111111111111';
    const merchantAccountId = '22222222-2222-4222-8222-222222222222';
    const followedAt = new Date('2026-12-21T10:00:00.000Z');

    mockSelect
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([{ id: storeId, name: 'Spice House', merchantAccountId }]),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          innerJoin: () => ({
            leftJoin: () => ({
              where: () => ({
                orderBy: () =>
                  Promise.resolve([
                    {
                      subscriptionId: 'sub-1',
                      customerId: 'cust-1',
                      displayName: 'Aarav',
                      avatarUrl: null,
                      followedAt,
                      notifyNewProducts: true,
                      notifyOffers: true,
                      notifyAnnouncements: false,
                    },
                  ]),
              }),
            }),
          }),
        }),
      });

    const result = await service.listStoreSubscribers(
      makeMerchantIdentity(merchantAccountId, storeId),
      storeId,
    );

    expect(result.storeName).toBe('Spice House');
    expect(result.totalSubscribers).toBe(1);
    expect(result.subscribers[0]).toEqual({
      subscriptionId: 'sub-1',
      customerId: 'cust-1',
      displayName: 'Aarav',
      avatarUrl: null,
      followedAt,
      notifyNewProducts: true,
      notifyOffers: true,
      notifyAnnouncements: false,
    });
  });
});
