import { ForbiddenException } from '@nestjs/common';
import * as database from '@org/database';
import * as envModule from '@org/env';
import { createOrderSchema } from '@org/validation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersService } from '../../apps/api/src/orders/orders.service';

const STORE_ID = '550e8400-e29b-41d4-a716-446655440001';
const ADDRESS_ID = '550e8400-e29b-41d4-a716-446655440002';
const ORDER_ID = '550e8400-e29b-41d4-a716-446655440003';
const ITEM_AVAIL_ID = '550e8400-e29b-41d4-a716-446655440010';
const ITEM_UNAVAIL_ID = '550e8400-e29b-41d4-a716-446655440011';
const OPT_SPICY_ID = '550e8400-e29b-41d4-a716-446655440020';

describe('Food Checkout Tip, Packaging Fee, Instructions & Reorder', () => {
  const customerIdentity = {
    userId: 'user-cust-1',
    customerProfile: { id: 'cust-1' },
  } as never;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('validates deliveryTip, cutleryRequested, deliveryInstructions, and recipient fields in createOrderSchema', () => {
    const valid = createOrderSchema.parse({
      storeId: STORE_ID,
      addressId: ADDRESS_ID,
      orderType: 'food',
      paymentMethod: 'cod',
      deliveryTip: 50,
      cutleryRequested: false,
      deliveryInstructions: ['Leave at door', "Don't ring bell"],
      recipientName: 'Priya Sharma',
      recipientPhone: '+919876543210',
      idempotencyKey: 'food-order-key-1234',
    });

    expect(valid.deliveryTip).toBe(50);
    expect(valid.cutleryRequested).toBe(false);
    expect(valid.deliveryInstructions).toEqual(['Leave at door', "Don't ring bell"]);
    expect(valid.recipientName).toBe('Priya Sharma');
    expect(valid.recipientPhone).toBe('+919876543210');

    expect(() =>
      createOrderSchema.parse({
        storeId: STORE_ID,
        addressId: ADDRESS_ID,
        orderType: 'food',
        deliveryTip: -5,
        idempotencyKey: 'food-order-key-neg',
      }),
    ).toThrow();

    expect(() =>
      createOrderSchema.parse({
        storeId: STORE_ID,
        addressId: ADDRESS_ID,
        orderType: 'food',
        deliveryTip: 501,
        idempotencyKey: 'food-order-key-max',
      }),
    ).toThrow();
  });

  it('includes restaurant packagingFee and deliveryTip in quoteOrder total and line items', async () => {
    let selectIdx = 0;
    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: (table: unknown) => {
          if (table === database.pricingRules) {
            return {
              where: () => ({
                limit: async () => [
                  {
                    serviceType: 'default',
                    baseDeliveryFeePaise: 2500,
                    perKmFeePaise: 800,
                    platformFeePaise: 500,
                    taxRateBps: 500,
                    partnerPayoutBps: 8000,
                    sizeMultipliers: { document: 1, small: 1.15, medium: 1.4, large: 1.8 },
                    isActive: true,
                  },
                ],
              }),
            };
          }
          const idx = selectIdx++;
          if (idx === 4) {
            return {
              innerJoin: () => ({
                leftJoin: () => ({
                  where: async () => [
                    {
                      id: 'ci-1',
                      catalogItemId: ITEM_AVAIL_ID,
                      variantId: null,
                      quantity: 2,
                      version: 1,
                      itemName: 'Paneer Biryani',
                      basePrice: '100.00',
                      itemStoreId: STORE_ID,
                      itemIsAvailable: true,
                      variantCatalogItemId: null,
                      variantPrice: null,
                      variantIsAvailable: null,
                      selectedModifiers: [],
                    },
                  ],
                }),
              }),
            };
          }
          const responses = [
            [
              {
                id: STORE_ID,
                merchantAccountId: 'merch-1',
                name: 'Spice Villa',
                isOpen: true,
                verificationStatus: 'approved',
                serviceRadiusKm: 10,
                packagingFee: '15.00',
              },
            ],
            [{ storeId: STORE_ID, latitude: 12.9716, longitude: 77.5946 }],
            [
              {
                id: ADDRESS_ID,
                customerId: 'cust-1',
                latitude: 12.9716,
                longitude: 77.5946,
              },
            ],
            [{ id: 'cart-1', customerId: 'cust-1', storeId: STORE_ID }],
          ];
          return { where: () => ({ limit: async () => responses[idx] ?? [] }) };
        },
      }),
    } as never);

    const service = new OrdersService({ notifyOrderParties: vi.fn() } as never);
    const quote = await service.quoteOrder(customerIdentity, {
      storeId: STORE_ID,
      addressId: ADDRESS_ID,
      deliveryTip: 30,
    });

    // subtotal=200, packagingFee=15, tax=(200+15)*5%=10.75, delivery=25, platform=5, tip=30 => 285.75
    expect(quote.subtotal).toBe(200);
    expect(quote.packagingFee).toBe(15);
    expect(quote.deliveryTip).toBe(30);
    expect(quote.taxAmount).toBe(10.75);
    expect(quote.totalAmount).toBe(285.75);
    expect(quote.lines).toEqual([
      { label: 'Items subtotal', amount: 200 },
      { label: 'Restaurant packaging', amount: 15 },
      { label: 'Delivery fee', amount: 25 },
      { label: 'Platform fee', amount: 5 },
      { label: 'Discount', amount: -0 },
      { label: 'Taxes', amount: 10.75 },
      { label: 'Delivery partner tip', amount: 30 },
    ]);
  });

  it('persists packagingFee, deliveryTip, cutleryRequested, deliveryInstructions, and recipient in createOrder', async () => {
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue({
      NODE_ENV: 'test',
      PAYMENT_PROVIDER: 'mock',
    } as never);

    const insertedOrders: Array<Record<string, unknown>> = [];
    let selectIdx = 0;

    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: (table: unknown) => {
          if (table === database.pricingRules) {
            return {
              where: () => ({
                limit: async () => [
                  {
                    serviceType: 'default',
                    baseDeliveryFeePaise: 2500,
                    perKmFeePaise: 800,
                    platformFeePaise: 500,
                    taxRateBps: 500,
                    partnerPayoutBps: 8000,
                    sizeMultipliers: { document: 1, small: 1.15, medium: 1.4, large: 1.8 },
                    isActive: true,
                  },
                ],
              }),
            };
          }
          const idx = selectIdx++;
          if (idx === 5) {
            return {
              innerJoin: () => ({
                leftJoin: () => ({
                  where: async () => [
                    {
                      id: 'ci-1',
                      catalogItemId: ITEM_AVAIL_ID,
                      variantId: null,
                      quantity: 2,
                      version: 1,
                      itemName: 'Paneer Biryani',
                      basePrice: '100.00',
                      itemStoreId: STORE_ID,
                      itemIsAvailable: true,
                      variantCatalogItemId: null,
                      variantPrice: null,
                      variantIsAvailable: null,
                      selectedModifiers: [],
                    },
                  ],
                }),
              }),
            };
          }
          const responses = [
            [],
            [
              {
                id: STORE_ID,
                merchantAccountId: 'merch-1',
                name: 'Spice Villa',
                isOpen: true,
                verificationStatus: 'approved',
                serviceRadiusKm: 10,
                packagingFee: '15.00',
              },
            ],
            [{ storeId: STORE_ID, latitude: 12.9716, longitude: 77.5946 }],
            [
              {
                id: ADDRESS_ID,
                customerId: 'cust-1',
                label: 'Home',
                addressLine1: '12 Main Rd',
                city: 'Bengaluru',
                state: 'KA',
                postalCode: '560001',
                latitude: 12.9716,
                longitude: 77.5946,
              },
            ],
            [{ id: 'cart-1', customerId: 'cust-1', storeId: STORE_ID }],
          ];
          return { where: () => ({ limit: async () => responses[idx] ?? [] }) };
        },
      }),
      transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          execute: async () => [],
          select: () => ({
            from: (table: unknown) => ({
              where: () => {
                if (table === database.orderItems) {
                  return Promise.resolve([
                    {
                      sourceCartItemId: 'ci-1',
                      sourceCartItemVersion: 1,
                      catalogItemId: ITEM_AVAIL_ID,
                      quantity: 2,
                    },
                  ]);
                }
                return { limit: async () => [{ id: 'inv-1' }] };
              },
            }),
          }),
          update: () => ({
            set: () => ({
              where: () =>
                Object.assign(Promise.resolve([]), {
                  returning: async () => [{ id: 'inv-1', orderNumber: 'ORD-9001' }],
                }),
            }),
          }),
          insert: (table: unknown) => ({
            values: (vals: unknown) => {
              if (table === database.orders && vals && typeof vals === 'object') {
                insertedOrders.push(vals as Record<string, unknown>);
              }
              return Object.assign(Promise.resolve([vals]), {
                returning: async () => [
                  {
                    id: ORDER_ID,
                    orderNumber: 'ORD-9001',
                    storeId: STORE_ID,
                    status: 'confirmed',
                    paymentStatus: 'pending',
                  },
                ],
                onConflictDoNothing: () => ({ returning: async () => [] }),
              });
            },
          }),
          delete: () => ({ where: async () => [] }),
        }),
    } as never);

    const service = new OrdersService({ notifyOrderParties: vi.fn() } as never);
    await service.createOrder(customerIdentity, {
      storeId: STORE_ID,
      addressId: ADDRESS_ID,
      orderType: 'food',
      paymentMethod: 'cod',
      deliveryTip: 30,
      cutleryRequested: false,
      deliveryInstructions: ['Leave at door', 'Call on arrival'],
      recipientName: 'Priya Sharma',
      recipientPhone: '+919876543210',
      idempotencyKey: 'food-order-persist-1',
    });

    expect(insertedOrders).toHaveLength(1);
    expect(insertedOrders[0]).toMatchObject({
      packagingFee: '15.00',
      deliveryTip: '30.00',
      totalAmount: '285.75',
      cutleryRequested: false,
      deliveryInstructions: ['Leave at door', 'Call on arrival'],
      recipientName: 'Priya Sharma',
      recipientPhone: '+919876543210',
    });
  });

  it('reorders available items with modifiers, skips unavailable items, and blocks non-owner reorder', async () => {
    const service = new OrdersService({ notifyOrderParties: vi.fn() } as never);

    // Non-owner check
    vi.spyOn(database, 'getDb').mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: ORDER_ID, customerId: 'cust-other', storeId: STORE_ID }],
          }),
        }),
      }),
    } as never);

    await expect(service.reorder(customerIdentity, ORDER_ID)).rejects.toThrow(ForbiddenException);

    // Owner reorder: 1 available item + 1 unavailable item
    const addToCartSpy = vi.spyOn(service, 'addToCart').mockResolvedValue({
      cart: { id: 'cart-1', storeId: STORE_ID },
      item: { id: 'ci-added' },
    } as never);

    let callIdx = 0;
    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: () => ({
          where: (cond: unknown) => {
            void cond;
            const idx = callIdx++;
            if (idx === 0) {
              return {
                limit: async () => [{ id: ORDER_ID, customerId: 'cust-1', storeId: STORE_ID }],
              };
            }
            if (idx === 1) {
              return Promise.resolve([
                {
                  id: 'oi-1',
                  catalogItemId: ITEM_AVAIL_ID,
                  variantId: null,
                  itemNameSnapshot: 'Paneer Biryani',
                  quantity: 2,
                  selectedModifiers: [
                    {
                      groupId: 'grp-1',
                      groupName: 'Spice',
                      optionId: OPT_SPICY_ID,
                      optionName: 'Spicy',
                      priceDelta: '0.00',
                    },
                  ],
                },
                {
                  id: 'oi-2',
                  catalogItemId: ITEM_UNAVAIL_ID,
                  variantId: null,
                  itemNameSnapshot: 'Out of stock soup',
                  quantity: 1,
                  selectedModifiers: [],
                },
              ]);
            }
            // idx === 2: catalogItems
            return Promise.resolve([{ id: ITEM_AVAIL_ID, isAvailable: true }]);
          },
        }),
      }),
    } as never);

    const outcome = await service.reorder(customerIdentity, ORDER_ID);

    expect(addToCartSpy).toHaveBeenCalledTimes(1);
    expect(addToCartSpy).toHaveBeenCalledWith(customerIdentity, {
      storeId: STORE_ID,
      catalogItemId: ITEM_AVAIL_ID,
      selectedModifierOptionIds: [OPT_SPICY_ID],
      quantity: 2,
    });
    expect(outcome).toEqual({
      storeId: STORE_ID,
      addedCount: 1,
      skippedItems: [
        {
          itemName: 'Out of stock soup',
          reason: 'Item is currently unavailable',
        },
      ],
    });
  });
});
