import * as database from '@org/database';
import { AuthorizationError } from '@org/permissions';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersService } from '../../apps/api/src/orders/orders.service';
import { UsersService } from '../../apps/api/src/users/users.service';

const STORE_ID = '550e8400-e29b-41d4-a716-446655440001';
const ORDER_ID = '550e8400-e29b-41d4-a716-446655440002';
const ITEM_ID = '550e8400-e29b-41d4-a716-446655440010';
const ORDER_ITEM_ID = '550e8400-e29b-41d4-a716-446655440020';

describe('Food Dual/Dish Ratings, GST Tax Invoice, Item Issues & Favorites', () => {
  const customerIdentity = {
    userId: 'user-cust-1',
    customerProfile: { id: 'cust-1' },
    merchantMemberships: [],
    appRoles: [],
    platformStaff: null,
  } as never;

  const otherIdentity = {
    userId: 'user-cust-2',
    customerProfile: { id: 'cust-2' },
    merchantMemberships: [],
    appRoles: [],
    platformStaff: null,
  } as never;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('persists dual ratings, feedbackTags, and dishRatings aggregates in reviewOrder', async () => {
    const insertedReviews: Array<Record<string, unknown>> = [];
    const insertedDishRatings: Array<Record<string, unknown>> = [];
    const updatedCatalogRatings: Array<Record<string, unknown>> = [];

    let txSelectIdx = 0;
    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: ORDER_ID,
                customerId: 'cust-1',
                storeId: STORE_ID,
                status: 'delivered',
              },
            ],
          }),
        }),
      }),
      transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          insert: (table: unknown) => ({
            values: (vals: unknown) => {
              if (table === database.customerReviews && vals && typeof vals === 'object') {
                insertedReviews.push(vals as Record<string, unknown>);
              }
              if (table === database.dishRatings && Array.isArray(vals)) {
                insertedDishRatings.push(...(vals as Array<Record<string, unknown>>));
              }
              return Object.assign(Promise.resolve([vals]), {
                returning: async () => [{ id: 'rev-1', ...(vals as Record<string, unknown>) }],
                onConflictDoNothing: async () => [],
              });
            },
          }),
          select: () => ({
            from: () => ({
              where: async () => {
                const idx = txSelectIdx++;
                if (idx === 0) return [{ avgRating: 4.5, totalCount: 10 }];
                return [{ avgRating: 4.8, totalCount: 4 }];
              },
            }),
          }),
          update: (table: unknown) => ({
            set: (vals: Record<string, unknown>) => {
              if (table === database.catalogItems) {
                updatedCatalogRatings.push(vals);
              }
              return {
                where: async () => [],
              };
            },
          }),
        }),
    } as never);

    const service = new OrdersService({ notifyOrderParties: vi.fn() } as never);
    await service.reviewOrder(customerIdentity, ORDER_ID, {
      rating: 5,
      packagingRating: 4,
      deliveryRating: 5,
      feedbackTags: ['Hot food', 'Spill-free'],
      itemRatings: [{ catalogItemId: ITEM_ID, rating: 5 }],
      comment: 'Fresh and well packed',
    });

    expect(insertedReviews).toEqual([
      {
        customerId: 'cust-1',
        storeId: STORE_ID,
        orderId: ORDER_ID,
        rating: 5,
        packagingRating: 4,
        deliveryRating: 5,
        feedbackTags: ['Hot food', 'Spill-free'],
        comment: 'Fresh and well packed',
      },
    ]);
    expect(insertedDishRatings).toEqual([
      {
        orderId: ORDER_ID,
        catalogItemId: ITEM_ID,
        customerId: 'cust-1',
        rating: 5,
      },
    ]);
    expect(updatedCatalogRatings).toEqual([{ ratingAverage: 4.8, ratingCount: 4 }]);
  });

  it('returns GST CGST/SGST tax breakdown + FSSAI number in getOrderInvoice and blocks unauthorized users', async () => {
    vi.spyOn(database, 'getDb').mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: ORDER_ID,
                customerId: 'cust-1',
                merchantAccountId: 'merch-1',
                storeId: STORE_ID,
              },
            ],
          }),
        }),
      }),
    } as never);

    const service = new OrdersService({ notifyOrderParties: vi.fn() } as never);
    await expect(service.getOrderInvoice(otherIdentity, ORDER_ID)).rejects.toThrow(
      AuthorizationError,
    );

    let callIdx = 0;
    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => {
            const idx = callIdx++;
            if (idx === 0) {
              return {
                limit: async () => [
                  {
                    id: ORDER_ID,
                    orderNumber: 'ORD-5001',
                    customerId: 'cust-1',
                    merchantAccountId: 'merch-1',
                    storeId: STORE_ID,
                    storeNameSnapshot: 'Spice Villa',
                    orderType: 'food',
                    paymentMethod: 'online',
                    paymentStatus: 'captured',
                    currency: 'INR',
                    deliveryAddressSnapshot: { city: 'Bengaluru' },
                    subtotal: '200.00',
                    packagingFee: '15.00',
                    deliveryFee: '25.00',
                    platformFee: '5.00',
                    deliveryTip: '20.00',
                    discountAmount: '0.00',
                    taxAmount: '10.75',
                    totalAmount: '275.75',
                    createdAt: new Date('2026-12-18T10:00:00.000Z'),
                  },
                ],
              };
            }
            if (idx === 1) {
              return {
                limit: async () => [
                  {
                    id: STORE_ID,
                    name: 'Spice Villa',
                    fssaiLicenseNumber: '11223344556677',
                  },
                ],
              };
            }
            return Promise.resolve([
              {
                id: ORDER_ITEM_ID,
                itemNameSnapshot: 'Paneer Biryani',
                variantNameSnapshot: null,
                quantity: 1,
                unitPrice: '200.00',
                lineTotal: '200.00',
                selectedModifiers: [],
              },
            ]);
          },
        }),
      }),
    } as never);

    const invoice = await service.getOrderInvoice(customerIdentity, ORDER_ID);
    expect(invoice.invoiceNumber).toBe('INV-ORD-5001');
    expect(invoice.store.fssaiLicenseNumber).toBe('11223344556677');
    expect(invoice.taxBreakdown).toEqual({
      cgstRatePercent: 2.5,
      cgstAmount: 5.38,
      sgstRatePercent: 2.5,
      sgstAmount: 5.37,
      totalTaxAmount: 10.75,
    });
    expect(invoice.totalAmount).toBe(275.75);
  });

  it('creates support ticket and message with affected item names in reportOrderIssue', async () => {
    const insertedTickets: Array<Record<string, unknown>> = [];
    const insertedMessages: Array<Record<string, unknown>> = [];

    let callIdx = 0;
    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => {
            const idx = callIdx++;
            if (idx === 0) {
              return {
                limit: async () => [
                  {
                    id: ORDER_ID,
                    orderNumber: 'ORD-5001',
                    customerId: 'cust-1',
                    storeId: STORE_ID,
                  },
                ],
              };
            }
            return Promise.resolve([
              {
                id: ORDER_ITEM_ID,
                catalogItemId: ITEM_ID,
                itemNameSnapshot: 'Masala Dosa',
                quantity: 2,
              },
            ]);
          },
        }),
      }),
      transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          insert: (table: unknown) => ({
            values: (vals: Record<string, unknown>) => {
              if (table === database.supportTickets) insertedTickets.push(vals);
              if (table === database.supportMessages) insertedMessages.push(vals);
              return {
                returning: async () => [{ id: 'row-1', ...vals }],
              };
            },
          }),
        }),
    } as never);

    const service = new OrdersService({ notifyOrderParties: vi.fn() } as never);
    const result = await service.reportOrderIssue(customerIdentity, ORDER_ID, {
      issueType: 'missing_item',
      affectedItemIds: [ORDER_ITEM_ID],
      description: 'Second masala dosa was missing from bag',
    });

    expect(insertedTickets[0]).toMatchObject({
      userId: 'user-cust-1',
      category: 'order_issue',
      orderId: ORDER_ID,
      status: 'open',
      subject: 'Order #ORD-5001: Missing Item',
    });
    expect(insertedMessages[0]).toMatchObject({
      senderId: 'user-cust-1',
      senderRole: 'customer',
    });
    expect(String(insertedMessages[0]?.body)).toContain('2x Masala Dosa');
    expect(result.ticket).toBeTruthy();
  });

  it('toggles customer store favorites cleanly via UsersService.toggleFavorite', async () => {
    const usersService = new UsersService();

    // Case 1: Add favorite when not present
    vi.spyOn(database, 'getDb').mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => ({
        values: async () => [],
      }),
    } as never);

    const added = await usersService.toggleFavorite(customerIdentity, { storeId: STORE_ID });
    expect(added).toEqual({ favorited: true, storeId: STORE_ID, catalogItemId: null });

    // Case 2: Remove favorite when already saved
    vi.spyOn(database, 'getDb').mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 'fav-1' }],
          }),
        }),
      }),
      delete: () => ({
        where: async () => [],
      }),
    } as never);

    const removed = await usersService.toggleFavorite(customerIdentity, { storeId: STORE_ID });
    expect(removed).toEqual({ favorited: false, storeId: STORE_ID, catalogItemId: null });
  });
});
