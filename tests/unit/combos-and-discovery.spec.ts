import { BadRequestException } from '@nestjs/common';
import * as database from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import {
  createCatalogItemSchema,
  nearbyDishesSchema,
  updateCatalogItemSchema,
} from '@org/validation';
import { describe, expect, it, vi } from 'vitest';
import { CatalogController } from '../../apps/api/src/catalog/catalog.controller';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service';
import { DiscoveryController } from '../../apps/api/src/discovery/discovery.controller';
import { DiscoveryService } from '../../apps/api/src/discovery/discovery.service';

const STORE_ID_1 = '11111111-1111-4111-8111-111111111111';
const STORE_ID_2 = '22222222-2222-4222-8222-222222222222';
const ITEM_ID_1 = '33333333-3333-4333-8333-333333333333';
const ITEM_ID_2 = '44444444-4444-4444-8444-444444444444';
const OTHER_STORE_ITEM_ID = '55555555-5555-4555-8555-555555555555';

function makeMerchantIdentity(): AuthenticatedIdentity {
  return {
    userId: 'merch-user-1',
    sessionId: 'sess-1',
    sessionAppId: 'merchant',
    email: 'merchant@allgo.local',
    isPlaceholderEmail: false,
    name: 'Store Owner',
    phoneNumber: '9876543210',
    phoneNumberVerified: true,
    role: 'merchant',
    banned: false,
    appAccess: [],
    platformStaff: null,
    customerProfile: null,
    merchantMemberships: [
      {
        id: 'mem-1',
        merchantAccountId: 'merch-acc-1',
        merchantName: 'Fresh Basket',
        businessType: 'independent_store',
        role: 'business_owner',
        brandId: null,
        storeId: STORE_ID_1,
        status: 'active',
        verificationStatus: 'approved',
      },
    ],
    mobilityPartner: null,
  };
}

describe('Grocery combo validation schemas', () => {
  it('accepts optional compareAtPrice on create and enforces >= 2 total units when isCombo is true', () => {
    const single = createCatalogItemSchema.safeParse({
      storeId: STORE_ID_1,
      name: 'Cold Pressed Oil',
      itemType: 'grocery',
      imageUrl: 'https://cdn.example.com/oil.jpg',
      basePrice: 190,
      compareAtPrice: 220,
    });
    expect(single.success).toBe(true);

    const missingComboItems = createCatalogItemSchema.safeParse({
      storeId: STORE_ID_1,
      name: 'Pantry Saver Pack',
      itemType: 'grocery',
      imageUrl: 'https://cdn.example.com/pack.jpg',
      basePrice: 399,
      compareAtPrice: 460,
      isCombo: true,
    });
    expect(missingComboItems.success).toBe(false);

    const singleUnitCombo = createCatalogItemSchema.safeParse({
      storeId: STORE_ID_1,
      name: 'Pantry Saver Pack',
      itemType: 'grocery',
      imageUrl: 'https://cdn.example.com/pack.jpg',
      basePrice: 399,
      isCombo: true,
      comboItems: [{ name: 'Rice Bag', quantity: 1, unitLabel: '1 kg' }],
    });
    expect(singleUnitCombo.success).toBe(false);

    const twoUnitsSameEntry = createCatalogItemSchema.safeParse({
      storeId: STORE_ID_1,
      name: 'Twin Milk Pack',
      itemType: 'grocery',
      imageUrl: 'https://cdn.example.com/milk-pack.jpg',
      basePrice: 110,
      compareAtPrice: 124,
      isCombo: true,
      comboItems: [{ catalogItemId: ITEM_ID_1, name: 'Farm Milk', quantity: 2, unitLabel: '1 L' }],
    });
    expect(twoUnitsSameEntry.success).toBe(true);

    const twoDistinctEntries = createCatalogItemSchema.safeParse({
      storeId: STORE_ID_1,
      name: 'Breakfast Staples Combo',
      itemType: 'grocery',
      imageUrl: 'https://cdn.example.com/breakfast-combo.jpg',
      basePrice: 249,
      compareAtPrice: 300,
      isCombo: true,
      comboItems: [
        { catalogItemId: ITEM_ID_1, name: 'Rolled Oats', quantity: 1, unitLabel: '500 g' },
        { name: 'Wildflower Honey', quantity: 1, unitLabel: '250 g' },
      ],
    });
    expect(twoDistinctEntries.success).toBe(true);
  });

  it('validates updateCatalogItemSchema combo rules', () => {
    expect(updateCatalogItemSchema.safeParse({ compareAtPrice: 180 }).success).toBe(true);
    expect(
      updateCatalogItemSchema.safeParse({
        isCombo: true,
        comboItems: [{ name: 'Single Item', quantity: 1 }],
      }).success,
    ).toBe(false);
    expect(
      updateCatalogItemSchema.safeParse({
        isCombo: true,
        comboItems: [
          { name: 'Item A', quantity: 1 },
          { name: 'Item B', quantity: 1 },
        ],
      }).success,
    ).toBe(true);
  });

  it('parses nearbyDishesSchema query booleans accurately', () => {
    const parsedFalse = nearbyDishesSchema.parse({
      latitude: '12.9716',
      longitude: '77.5946',
      vegOnly: 'false',
      comboOnly: '0',
    });
    expect(parsedFalse.vegOnly).toBe(false);
    expect(parsedFalse.comboOnly).toBe(false);

    const parsedTrue = nearbyDishesSchema.parse({
      latitude: '12.9716',
      longitude: '77.5946',
      vegOnly: 'true',
      comboOnly: '1',
      storeId: STORE_ID_1,
      page: '2',
      limit: '10',
    });
    expect(parsedTrue.vegOnly).toBe(true);
    expect(parsedTrue.comboOnly).toBe(true);
    expect(parsedTrue.storeId).toBe(STORE_ID_1);
    expect(parsedTrue.page).toBe(2);
    expect(parsedTrue.limit).toBe(10);
  });
});

describe('CatalogService grocery combos & store metadata', () => {
  it('verifies referenced combo itemIds belong to the same storeId on createItem and updateItem', async () => {
    const insertedValues: Record<string, unknown>[] = [];
    const fakeTx = {
      select: () => ({
        from: () => ({
          where: async () => [
            { id: ITEM_ID_1, storeId: STORE_ID_1 },
            { id: OTHER_STORE_ITEM_ID, storeId: STORE_ID_2 },
          ],
        }),
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === database.catalogItems) {
            insertedValues.push(vals);
            return {
              returning: async () => [{ id: 'combo-1', ...vals }],
            };
          }
          if (table === database.inventory) {
            return {
              returning: async () => [{ id: 'inv-1', ...vals }],
            };
          }
          return Promise.resolve([]);
        },
      }),
    };

    const dbSpy = vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: (table: unknown) => {
          if (table === database.stores) {
            return {
              where: () => ({
                limit: async () => [
                  { id: STORE_ID_1, merchantAccountId: 'merch-acc-1', brandId: null },
                ],
              }),
            };
          }
          if (table === database.catalogItems) {
            return {
              where: () => ({
                limit: async () => [
                  {
                    id: 'combo-1',
                    storeId: STORE_ID_1,
                    isCombo: true,
                    comboItems: [
                      { name: 'Item A', quantity: 1 },
                      { name: 'Item B', quantity: 1 },
                    ],
                  },
                ],
              }),
            };
          }
          return { where: async () => [] };
        },
      }),
      transaction: async (cb: (tx: typeof fakeTx) => Promise<unknown>) => cb(fakeTx),
    } as never);

    try {
      const service = new CatalogService();
      const identity = makeMerchantIdentity();

      await expect(
        service.createItem(identity, {
          storeId: STORE_ID_1,
          name: 'Cross-store Combo',
          itemType: 'grocery',
          imageUrl: 'https://cdn.example.com/combo.jpg',
          basePrice: 200,
          compareAtPrice: 250,
          stockQuantity: 10,
          isCombo: true,
          comboItems: [
            { catalogItemId: ITEM_ID_1, name: 'Same Store Rice', quantity: 1 },
            { catalogItemId: OTHER_STORE_ITEM_ID, name: 'Foreign Dal', quantity: 1 },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      const created = await service.createItem(identity, {
        storeId: STORE_ID_1,
        name: 'Staple Value Combo',
        itemType: 'grocery',
        imageUrl: 'https://cdn.example.com/combo.jpg',
        basePrice: 220,
        compareAtPrice: 275,
        stockQuantity: 15,
        isCombo: true,
        comboItems: [
          { catalogItemId: ITEM_ID_1, name: 'Basmati Rice', quantity: 1, unitLabel: '1 kg' },
          { name: 'Toor Dal', quantity: 1, unitLabel: '1 kg' },
        ],
      });

      expect(created.item.isCombo).toBe(true);
      expect(created.item.compareAtPrice).toBe('275.00');
      expect(created.item.comboItems).toHaveLength(2);

      // Shrinking an existing combo below 2 total units on updateItem must fail
      await expect(
        service.updateItem(identity, 'combo-1', {
          comboItems: [{ name: 'Only One', quantity: 1 }],
        }),
      ).rejects.toThrow(BadRequestException);
    } finally {
      dbSpy.mockRestore();
    }
  });

  it('includes isCombo, comboItems, and compareAtPrice in listStoreItems and getItemById', async () => {
    const comboItems = [
      { catalogItemId: ITEM_ID_1, name: 'Basmati Rice', quantity: 1, unitLabel: '1 kg' },
      { catalogItemId: ITEM_ID_2, name: 'Toor Dal', quantity: 1, unitLabel: '1 kg' },
    ];
    const dbSpy = vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: (table: unknown) => {
          if (table === database.catalogItems) {
            return {
              innerJoin: () => ({
                where: async () => [
                  {
                    id: 'combo-1',
                    storeId: STORE_ID_1,
                    name: 'Staple Value Combo',
                    slug: 'staple-value-combo',
                    description: 'Rice and dal pack',
                    itemType: 'grocery',
                    basePrice: '220.00',
                    compareAtPrice: '275.00',
                    currency: 'INR',
                    isAvailable: true,
                    isFeatured: false,
                    isCombo: true,
                    comboItems,
                  },
                ],
              }),
              leftJoin: () => ({
                where: () => ({
                  limit: async () => [
                    {
                      id: 'combo-1',
                      storeId: STORE_ID_1,
                      name: 'Staple Value Combo',
                      slug: 'staple-value-combo',
                      description: 'Rice and dal pack',
                      itemType: 'grocery',
                      basePrice: '220.00',
                      compareAtPrice: '275.00',
                      currency: 'INR',
                      isAvailable: true,
                      isFeatured: false,
                      isCombo: true,
                      comboItems,
                      quantityOnHand: 15,
                    },
                  ],
                }),
              }),
            };
          }
          if (table === database.productImages) {
            return {
              where: () => ({
                orderBy: async () => [
                  {
                    id: 'img-1',
                    catalogItemId: 'combo-1',
                    url: 'https://cdn.example.com/combo.jpg',
                  },
                ],
              }),
            };
          }
          return { where: async () => [] };
        },
      }),
    } as never);

    try {
      const controller = new CatalogController(new CatalogService());
      const storeItems = await controller.listStoreItems(STORE_ID_1);
      expect(storeItems[0]).toMatchObject({
        id: 'combo-1',
        isCombo: true,
        compareAtPrice: '275.00',
        comboItems,
      });

      const detail = await controller.getItemById('combo-1');
      expect(detail).toMatchObject({
        id: 'combo-1',
        isCombo: true,
        compareAtPrice: '275.00',
        comboItems,
      });
    } finally {
      dbSpy.mockRestore();
    }
  });
});

describe('DiscoveryController.findNearbyDishes', () => {
  it('returns filtered dishes and 1 top spotlightRestaurant with up to 8 signature dishes', async () => {
    const storeRows = [
      {
        storeId: STORE_ID_1,
        storeName: 'Spice Courtyard',
        slug: 'spice-courtyard',
        businessType: 'restaurant',
        coverImageUrl: 'https://cdn.example.com/spice.jpg',
        brandCoverImageUrl: null,
        preparationTimeMinutes: 18,
        latitude: 12.972,
        longitude: 77.595,
        city: 'Bengaluru',
        hideExactAddress: false,
        addressLine1: '12 Residency Road',
        serviceRadiusKm: 8,
        isOpen: true,
        ratingAverage: 4.8,
        ratingCount: 120,
      },
      {
        storeId: STORE_ID_2,
        storeName: 'Garden Bowl',
        slug: 'garden-bowl',
        businessType: 'home_kitchen',
        coverImageUrl: null,
        brandCoverImageUrl: null,
        preparationTimeMinutes: 20,
        latitude: 12.974,
        longitude: 77.596,
        city: 'Bengaluru',
        hideExactAddress: true,
        addressLine1: 'Hidden Lane',
        serviceRadiusKm: 8,
        isOpen: true,
        ratingAverage: 4.4,
        ratingCount: 40,
      },
    ];

    const dishRows = [
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `dish-s1-${idx + 1}`,
        storeId: STORE_ID_1,
        name: `Signature Dish ${idx + 1}`,
        description: 'Freshly prepared',
        itemType: 'food',
        basePrice: `${180 + idx * 10}.00`,
        compareAtPrice: idx === 0 ? '240.00' : null,
        isFeatured: idx < 3,
        isCombo: idx === 0,
        comboItems:
          idx === 0
            ? [
                { name: 'Curry', quantity: 1 },
                { name: 'Naan', quantity: 2 },
              ]
            : [],
        categoryName: 'Mains',
        isVegetarian: idx % 2 === 0,
      })),
      {
        id: 'dish-s2-1',
        storeId: STORE_ID_2,
        name: 'Millet Khichdi Bowl',
        description: 'Homestyle comfort meal',
        itemType: 'home_food',
        basePrice: '160.00',
        compareAtPrice: null,
        isFeatured: false,
        isCombo: false,
        comboItems: [],
        categoryName: 'Bowls',
        isVegetarian: true,
      },
      {
        id: 'dish-zero-stock',
        storeId: STORE_ID_2,
        name: 'Sold Out Thali',
        description: 'Out of stock',
        itemType: 'home_food',
        basePrice: '210.00',
        compareAtPrice: null,
        isFeatured: true,
        isCombo: false,
        comboItems: [],
        categoryName: 'Meals',
        isVegetarian: true,
      },
    ];

    const dbSpy = vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: (table: unknown) => {
          if (table === database.stores) {
            return {
              innerJoin: () => ({
                innerJoin: () => ({
                  leftJoin: () => ({
                    where: async () => storeRows,
                  }),
                }),
              }),
            };
          }
          if (table === database.catalogItems) {
            return {
              leftJoin: () => ({
                leftJoin: () => ({
                  where: async () => dishRows,
                }),
              }),
            };
          }
          if (table === database.productImages) {
            return {
              where: () => ({
                orderBy: async () => [
                  {
                    catalogItemId: 'dish-s1-1',
                    url: 'https://cdn.example.com/d1.jpg',
                    sortOrder: 0,
                  },
                ],
              }),
            };
          }
          if (table === database.inventory) {
            return {
              where: async () => [
                { catalogItemId: 'dish-zero-stock', quantityOnHand: 2, reservedQuantity: 2 },
              ],
            };
          }
          if (table === database.offers) {
            return {
              where: () => ({
                orderBy: () => ({
                  limit: async () => [{ title: '15% Off Combos' }],
                }),
              }),
            };
          }
          return { where: async () => [] };
        },
      }),
    } as never);

    try {
      const controller = new DiscoveryController(new DiscoveryService());
      const res = await controller.findNearbyDishes({
        latitude: 12.9716,
        longitude: 77.5946,
        radiusKm: 10,
        page: 1,
        limit: 5,
      });

      expect(res.total).toBe(11);
      expect(res.items).toHaveLength(5);
      expect(res.items[0]).toMatchObject({
        storeId: STORE_ID_1,
        storeName: 'Spice Courtyard',
        storeRatingAverage: 4.8,
        storeRatingCount: 120,
        isOpen: true,
        isFeatured: true,
      });
      expect(res.items.some((item) => item.id === 'dish-zero-stock')).toBe(false);

      expect(res.spotlightRestaurant).not.toBeNull();
      expect(res.spotlightRestaurant?.storeId).toBe(STORE_ID_1);
      expect(res.spotlightRestaurant?.activeOfferTitle).toBe('15% Off Combos');
      expect(res.spotlightRestaurant?.dishes).toHaveLength(8);
    } finally {
      dbSpy.mockRestore();
    }
  });
});
