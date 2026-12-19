import { MERCHANT_ROLES } from '@org/constants';
import * as database from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CatalogService,
  calculateCatalogDiscountPercent,
} from '../../apps/api/src/catalog/catalog.service';
import { OrdersService } from '../../apps/api/src/orders/orders.service';

const STORE_ID = '550e8400-e29b-41d4-a716-446655440001';
const ITEM_ID = '550e8400-e29b-41d4-a716-446655440010';
const MERCH_ID = '550e8400-e29b-41d4-a716-446655440099';
const ORDER_ID = '550e8400-e29b-41d4-a716-446655440200';
const ORDER_ITEM_ID = '550e8400-e29b-41d4-a716-446655440201';

function makeMerchantIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-merch-1',
    email: 'merchant@allgo.test',
    name: 'Grocery Merchant',
    role: 'merchant',
    platformPermissions: [],
    appAccess: [],
    customerProfile: null,
    merchantMemberships: [
      {
        merchantAccountId: MERCH_ID,
        role: MERCHANT_ROLES.BUSINESS_OWNER,
        status: 'active',
        verificationStatus: 'approved',
        storeId: null,
        brandId: null,
      },
    ],
    mobilityPartner: null,
  };
}

function makeCustomerIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-cust-1',
    email: 'cust@allgo.test',
    name: 'Grocery Shopper',
    role: 'customer',
    platformPermissions: [],
    appAccess: [],
    customerProfile: { id: 'cust-1', defaultCity: 'Bengaluru' },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

describe('Grocery Pro (MRP, Restock Alerts, Bulk Import & Substitution Refund)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('computes MRP discount percentages accurately only when MRP exceeds selling price', () => {
    expect(calculateCatalogDiscountPercent('80.00', '100.00')).toBe(20);
    expect(calculateCatalogDiscountPercent(100, 100)).toBe(0);
    expect(calculateCatalogDiscountPercent('90.00', null)).toBe(0);
  });

  it('subscribes a user to a restock alert and triggers notifications when bulk import restocks 0 -> >0', async () => {
    const catalogService = new CatalogService();
    const insertedNotifications: unknown[] = [];

    // 1. Subscribe restock alert
    let subSelectIdx = 0;
    const subscribeDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              if (subSelectIdx++ === 0) {
                return [{ id: ITEM_ID, storeId: STORE_ID, name: 'Basmati Rice 5kg' }];
              }
              return [];
            },
          }),
        }),
      }),
      insert: () => ({
        values: (vals: Record<string, unknown>) => ({
          onConflictDoUpdate: () => ({
            returning: async () => [{ id: 'alert-1', ...vals }],
          }),
        }),
      }),
    };
    vi.spyOn(database, 'getDb').mockReturnValueOnce(subscribeDb as never);
    const subRes = await catalogService.subscribeRestockAlert(makeCustomerIdentity(), ITEM_ID);
    expect(subRes.subscribed).toBe(true);

    // 2. Bulk import restocks an existing out-of-stock SKU from 0 -> 20
    const bulkDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              { id: STORE_ID, merchantAccountId: MERCH_ID, brandId: null, name: 'Fresh Mart' },
            ],
          }),
        }),
      }),
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        let txSelectIdx = 0;
        const tx = {
          select: () => ({
            from: () => ({
              where: () => {
                const idx = txSelectIdx++;
                if (idx === 0) {
                  return Promise.resolve([
                    {
                      id: ITEM_ID,
                      storeId: STORE_ID,
                      sku: 'SKU-RICE-5KG',
                      name: 'Basmati Rice 5kg',
                      basePrice: '420.00',
                    },
                  ]);
                }
                if (idx === 1) {
                  return {
                    limit: async () => [{ id: 'inv-1', quantityOnHand: 0, reservedQuantity: 0 }],
                  };
                }
                return Promise.resolve([{ id: 'alert-1', userId: 'user-cust-1' }]);
              },
            }),
          }),
          update: () => ({
            set: () => ({
              where: () => ({
                returning: async () => [{ id: ITEM_ID, name: 'Basmati Rice 5kg' }],
              }),
            }),
          }),
          insert: () => ({
            values: async (vals: unknown) => {
              if (Array.isArray(vals)) {
                insertedNotifications.push(...vals);
              }
              return [];
            },
          }),
        };
        return fn(tx);
      },
    };
    vi.spyOn(database, 'getDb').mockReturnValueOnce(bulkDb as never);
    const bulkResult = await catalogService.bulkImportItems(makeMerchantIdentity(), STORE_ID, {
      items: [
        {
          sku: 'SKU-RICE-5KG',
          name: 'Basmati Rice 5kg',
          basePrice: 420,
          mrp: 525,
          unitLabel: '5 kg',
          stockQuantity: 20,
        },
      ],
    });
    expect(bulkResult.updatedCount).toBe(1);
    expect(bulkResult.restockAlertsTriggered).toBe(1);
    expect(insertedNotifications).toHaveLength(1);
  });

  it('removes an unavailable grocery item on a paid order and credits partial refund to wallet', async () => {
    const realtime = {
      notifyUser: vi.fn().mockResolvedValue(undefined),
      notifyOrderParties: vi.fn().mockResolvedValue(undefined),
      broadcastToOnlinePartners: vi.fn().mockResolvedValue(undefined),
    };
    const walletService = {
      debitUser: vi.fn(),
      creditUser: vi.fn().mockResolvedValue({ ledgerId: 'wl-1' }),
    };
    const ordersService = new OrdersService(realtime as never, walletService as never);

    let outerSelectIdx = 0;
    const orderRow = {
      id: ORDER_ID,
      orderNumber: 'ORD-GROC-1',
      customerId: 'cust-1',
      customerUserId: 'user-cust-1',
      storeId: STORE_ID,
      merchantAccountId: MERCH_ID,
      bundleId: null,
      status: 'confirmed',
      paymentStatus: 'captured',
      paymentMethod: 'wallet',
      subtotal: '200.00',
      discountAmount: '0.00',
      packagingFee: '0.00',
      deliveryFee: '20.00',
      platformFee: '0.00',
      handlingFee: '5.00',
      smallCartFee: '0.00',
      taxAmount: '10.00',
      deliveryTip: '0.00',
      totalAmount: '235.00',
    };

    const subDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              if (outerSelectIdx++ === 0) return [orderRow];
              return [{ id: STORE_ID, brandId: null }];
            },
          }),
        }),
      }),
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        let txSelectIdx = 0;
        const tx = {
          execute: vi.fn().mockResolvedValue(undefined),
          select: () => ({
            from: () => ({
              where: () => {
                const idx = txSelectIdx++;
                if (idx === 0) return { limit: async () => [orderRow] };
                if (idx === 1) {
                  return {
                    limit: async () => [
                      {
                        id: ORDER_ITEM_ID,
                        orderId: ORDER_ID,
                        catalogItemId: ITEM_ID,
                        variantId: null,
                        itemNameSnapshot: 'Organic Milk 1L',
                        quantity: 1,
                        lineTotal: '100.00',
                      },
                    ],
                  };
                }
                if (idx === 2) {
                  return {
                    limit: async () => [{ id: 'inv-1', quantityOnHand: 9 }],
                  };
                }
                if (idx === 3) {
                  return { limit: async () => [{ id: 'op-1', orderId: ORDER_ID }] };
                }
                if (idx === 4) {
                  return Promise.resolve([]);
                }
                return { limit: async () => [{ userId: 'user-cust-1' }] };
              },
            }),
          }),
          update: () => ({
            set: (vals: Record<string, unknown>) => ({
              where: () => ({
                returning: async () => [{ ...orderRow, ...vals }],
              }),
            }),
          }),
          delete: () => ({
            where: async () => undefined,
          }),
          insert: () => ({
            values: (vals: Record<string, unknown>) => {
              const res = [{ id: 'refund-1', ...vals }];
              return Object.assign(Promise.resolve(res), {
                returning: async () => res,
              });
            },
          }),
        };
        return fn(tx);
      },
    };
    vi.spyOn(database, 'getDb').mockReturnValueOnce(subDb as never);

    const res = await ordersService.substituteOrderItem(
      makeMerchantIdentity(),
      ORDER_ID,
      ORDER_ITEM_ID,
      { action: 'remove', reason: 'Out of stock during picking' },
    );

    expect(res.refundedAmount).toBe(105);
    expect(walletService.creditUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-cust-1',
        amountPaise: 10500,
        type: 'credit_refund',
      }),
      expect.anything(),
    );
  });
});
