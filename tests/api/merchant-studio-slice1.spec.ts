import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  APP_IDS,
  MERCHANT_BUSINESS_TYPES,
  MERCHANT_DOCUMENT_TYPES,
  MERCHANT_ROLES,
  MERCHANT_VERTICALS,
  ORDER_STATUSES,
  ORDER_TYPES,
  VERIFICATION_STATUSES,
  VERTICAL_OPERATIONAL_STATUSES,
} from '@org/constants';
import type * as OrgDatabase from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LaundryService } from '../../apps/api/src/laundry/laundry.service';
import { MerchantsService } from '../../apps/api/src/merchants/merchants.service';
import { OrdersService } from '../../apps/api/src/orders/orders.service';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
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

vi.mock('@org/env', () => ({
  getServerEnv: () => ({ NODE_ENV: 'test', PAYMENT_PROVIDER: 'mock' }),
}));

function makeMerchantIdentity(
  overrides: Partial<AuthenticatedIdentity['merchantMemberships'][number]> = {},
): AuthenticatedIdentity {
  return {
    userId: 'user-merch-1',
    sessionId: 'sess-1',
    name: 'Merchant User',
    email: 'merchant@allgo.test',
    isPlaceholderEmail: false,
    phoneNumber: '+919876543210',
    phoneNumberVerified: true,
    role: 'merchant',
    banned: false,
    appAccess: [{ appId: APP_IDS.MERCHANT, status: 'active', onboardingCompleted: true }],
    platformStaff: null,
    customerProfile: null,
    merchantMemberships: [
      {
        id: 'mem-1',
        merchantAccountId: 'merch-1',
        merchantName: 'Hybrid Mart',
        businessType: MERCHANT_BUSINESS_TYPES.RESTAURANT,
        role: MERCHANT_ROLES.BUSINESS_OWNER,
        brandId: null,
        storeId: null,
        verticalScopes: [],
        status: 'active',
        verificationStatus: VERIFICATION_STATUSES.APPROVED,
        ...overrides,
      },
    ],
    mobilityPartner: null,
  };
}

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockImplementation(() => {
    const p = Promise.resolve(rows);
    return Object.assign(p, { limit: vi.fn().mockResolvedValue(rows) });
  });
  return chain;
}

describe('Merchant Studio Slice 1 (Bootstrap, Mandatory Vertical KYC, Laundry Filter, Order Version)', () => {
  const realtimeMock = { emitToUser: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('getStudioBootstrap returns staff-scoped accessible approved verticals and dashboard mode', async () => {
    const service = new MerchantsService(realtimeMock as never);

    mockDb.select
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: 'store-1',
            merchantAccountId: 'merch-1',
            brandId: null,
            name: 'Hybrid Mart',
            isOpen: true,
            verificationStatus: VERIFICATION_STATUSES.APPROVED,
          },
        ]),
      )
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: 'sv-1',
            storeId: 'store-1',
            verticalType: MERCHANT_VERTICALS.FOOD,
            verticalSubType: 'restaurant',
            kycStatus: VERIFICATION_STATUSES.APPROVED,
            operationalStatus: VERTICAL_OPERATIONAL_STATUSES.ONLINE,
            operatingHours: {},
            capabilities: ['kot_print', 'prep_timer'],
            schemaVersion: 1,
            rejectionReason: null,
            expiresAt: null,
          },
          {
            id: 'sv-2',
            storeId: 'store-1',
            verticalType: MERCHANT_VERTICALS.GROCERY,
            verticalSubType: 'supermarket',
            kycStatus: VERIFICATION_STATUSES.PENDING,
            operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
            operatingHours: {},
            capabilities: ['sku_inventory'],
            schemaVersion: 1,
            rejectionReason: null,
            expiresAt: null,
          },
        ]),
      );

    const bootstrap = await service.getStudioBootstrap(makeMerchantIdentity());
    expect(bootstrap.activeStoreId).toBe('store-1');
    expect(bootstrap.stores[0].approvedVerticals).toEqual([MERCHANT_VERTICALS.FOOD]);
    expect(bootstrap.stores[0].pendingVerticals).toEqual([MERCHANT_VERTICALS.GROCERY]);
    expect(bootstrap.stores[0].dashboardMode).toBe('single');
    expect(bootstrap.stores[0].capabilities).toEqual(['kot_print', 'prep_timer']);
  });

  it('updateStoreVerticalStatus blocks unverified vertical from going online and allows approved vertical', async () => {
    const service = new MerchantsService(realtimeMock as never);
    const identity = makeMerchantIdentity();

    mockDb.select
      .mockReturnValueOnce(
        makeSelectChain([
          { id: 'store-1', merchantAccountId: 'merch-1', brandId: null, name: 'Hybrid Mart' },
        ]),
      )
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: 'sv-2',
            storeId: 'store-1',
            verticalType: MERCHANT_VERTICALS.FOOD,
            kycStatus: VERIFICATION_STATUSES.PENDING,
            operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
          },
        ]),
      );

    await expect(
      service.updateStoreVerticalStatus(identity, 'store-1', MERCHANT_VERTICALS.FOOD, {
        operationalStatus: VERTICAL_OPERATIONAL_STATUSES.ONLINE,
      }),
    ).rejects.toThrow(ForbiddenException);

    mockDb.select
      .mockReturnValueOnce(
        makeSelectChain([
          { id: 'store-1', merchantAccountId: 'merch-1', brandId: null, name: 'Hybrid Mart' },
        ]),
      )
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: 'sv-1',
            storeId: 'store-1',
            verticalType: MERCHANT_VERTICALS.FOOD,
            kycStatus: VERIFICATION_STATUSES.APPROVED,
            operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
          },
        ]),
      );
    mockDb.update.mockReturnValueOnce({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([
            {
              id: 'sv-1',
              storeId: 'store-1',
              verticalType: MERCHANT_VERTICALS.FOOD,
              operationalStatus: VERTICAL_OPERATIONAL_STATUSES.ONLINE,
            },
          ]),
        }),
      }),
    });

    const updated = await service.updateStoreVerticalStatus(
      identity,
      'store-1',
      MERCHANT_VERTICALS.FOOD,
      { operationalStatus: VERTICAL_OPERATIONAL_STATUSES.ONLINE },
    );
    expect(updated.operationalStatus).toBe(VERTICAL_OPERATIONAL_STATUSES.ONLINE);
    expect(realtimeMock.emitToUser).toHaveBeenCalledTimes(1);
  });

  it('submitStoreVerticalKyc allows pending merchant to submit KYC docs and sets vertical offline/pending', async () => {
    const service = new MerchantsService(realtimeMock as never);
    const pendingIdentity = makeMerchantIdentity({
      verificationStatus: VERIFICATION_STATUSES.PENDING,
    });

    mockDb.select.mockReturnValueOnce(
      makeSelectChain([
        { id: 'store-1', merchantAccountId: 'merch-1', brandId: null, name: 'Hybrid Mart' },
      ]),
    );
    mockDb.transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        insert: vi
          .fn()
          .mockReturnValueOnce({
            values: vi.fn().mockReturnValue({
              onConflictDoUpdate: vi.fn().mockReturnValue({
                returning: vi.fn().mockResolvedValue([
                  {
                    id: 'sv-food',
                    storeId: 'store-1',
                    verticalType: MERCHANT_VERTICALS.FOOD,
                    kycStatus: VERIFICATION_STATUSES.PENDING,
                    operationalStatus: VERTICAL_OPERATIONAL_STATUSES.OFFLINE,
                  },
                ]),
              }),
            }),
          })
          .mockReturnValueOnce({
            values: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([
                {
                  id: 'doc-1',
                  documentType: MERCHANT_DOCUMENT_TYPES.FSSAI,
                  status: 'pending',
                },
              ]),
            }),
          }),
      };
      return cb(tx);
    });

    const result = await service.submitStoreVerticalKyc(
      pendingIdentity,
      'store-1',
      MERCHANT_VERTICALS.FOOD,
      {
        verticalSubType: 'restaurant',
        documents: [
          {
            documentType: MERCHANT_DOCUMENT_TYPES.FSSAI,
            documentNumber: '12345678901234',
            documentUrl: 'https://cdn.example.com/fssai.pdf',
          },
        ],
      },
    );
    expect(result.vertical.kycStatus).toBe(VERIFICATION_STATUSES.PENDING);
    expect(result.vertical.operationalStatus).toBe(VERTICAL_OPERATIONAL_STATUSES.OFFLINE);
    expect(result.documents).toHaveLength(1);
  });

  it('LaundryService.listShops inner-joins store_verticals for approved laundry stores', async () => {
    const service = new LaundryService();
    const chain = makeSelectChain([
      {
        id: 'store-laundry-1',
        name: 'Sparkle Laundry',
        slug: 'sparkle-laundry',
        description: null,
        isOpen: true,
        coverImageUrl: 'https://cdn.example.com/laundry.jpg',
      },
    ]);
    mockDb.select.mockReturnValueOnce(chain);

    const shops = await service.listShops();
    expect(shops).toHaveLength(1);
    expect(chain.innerJoin).toHaveBeenCalledTimes(1);
  });

  it('OrdersService.transitionOrderStatus throws ConflictException on expectedVersion mismatch', async () => {
    const service = new OrdersService();
    mockDb.select
      .mockReturnValueOnce(
        makeSelectChain([
          {
            id: 'order-1',
            storeId: 'store-1',
            merchantAccountId: 'merch-1',
            orderType: ORDER_TYPES.FOOD,
            status: ORDER_STATUSES.CONFIRMED,
            version: 3,
          },
        ]),
      )
      .mockReturnValueOnce(makeSelectChain([{ brandId: null }]));

    await expect(
      service.transitionOrderStatus(makeMerchantIdentity(), 'order-1', {
        status: ORDER_STATUSES.MERCHANT_ACCEPTED,
        expectedVersion: 2,
      }),
    ).rejects.toThrow(ConflictException);
  });
});
