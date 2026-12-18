import { BadRequestException } from '@nestjs/common';
import * as database from '@org/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService, isWithinMenuWindow } from '../../apps/api/src/catalog/catalog.service';
import { DiscoveryService } from '../../apps/api/src/discovery/discovery.service';
import { OrdersService } from '../../apps/api/src/orders/orders.service';

function createChain(rows: unknown[]) {
  const resultPromise = Promise.resolve(rows);
  const chain: Record<string, unknown> = {
    from: () => chain,
    innerJoin: () => chain,
    leftJoin: () => chain,
    where: () => chain,
    orderBy: () => resultPromise,
    limit: () => resultPromise,
    then: resultPromise.then.bind(resultPromise),
  };
  return chain;
}

describe('Food Discovery, Day-Parting Menus & Modifier Pricing', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('DiscoveryService.findNearbyStores', () => {
    const baseStoreRows = [
      {
        storeId: 'store-veg',
        storeName: 'Udupi Palace',
        slug: 'udupi-palace',
        merchantAccountId: 'merch-1',
        businessType: 'restaurant',
        brandId: null,
        brandName: null,
        coverImageUrl: null,
        brandCoverImageUrl: null,
        preparationTimeMinutes: 15,
        cuisines: ['South Indian', 'Biryani'],
        costForTwo: 250,
        isPureVeg: true,
        fssaiLicenseNumber: '11223344556677',
        latitude: '12.9716',
        longitude: '77.5946',
        city: 'Bengaluru',
        hideExactAddress: false,
        addressLine1: 'MG Road',
        serviceRadiusKm: 8,
        isOpen: true,
        ratingAverage: 4.8,
        ratingCount: 320,
      },
      {
        storeId: 'store-nonveg',
        storeName: 'Royal Biryani House',
        slug: 'royal-biryani-house',
        merchantAccountId: 'merch-2',
        businessType: 'restaurant',
        brandId: null,
        brandName: null,
        coverImageUrl: null,
        brandCoverImageUrl: null,
        preparationTimeMinutes: 40,
        cuisines: ['Biryani', 'Mughlai'],
        costForTwo: 600,
        isPureVeg: false,
        fssaiLicenseNumber: '99887766554433',
        latitude: '12.9750',
        longitude: '77.5990',
        city: 'Bengaluru',
        hideExactAddress: false,
        addressLine1: 'Indiranagar',
        serviceRadiusKm: 8,
        isOpen: true,
        ratingAverage: 4.2,
        ratingCount: 150,
      },
      {
        storeId: 'store-closed',
        storeName: 'Night Owl Dosa',
        slug: 'night-owl-dosa',
        merchantAccountId: 'merch-3',
        businessType: 'restaurant',
        brandId: null,
        brandName: null,
        coverImageUrl: null,
        brandCoverImageUrl: null,
        preparationTimeMinutes: 12,
        cuisines: ['South Indian'],
        costForTwo: 180,
        isPureVeg: true,
        fssaiLicenseNumber: null,
        latitude: '12.9716',
        longitude: '77.5946',
        city: 'Bengaluru',
        hideExactAddress: false,
        addressLine1: 'Brigade Road',
        serviceRadiusKm: 8,
        isOpen: false,
        ratingAverage: 4.9,
        ratingCount: 90,
      },
    ];

    function mockDiscoveryQueries(storeRows: unknown[], offerRows: unknown[]) {
      const responses = [storeRows, offerRows];
      vi.spyOn(database, 'getDb').mockReturnValue({
        select: () => createChain(responses.shift() ?? []),
      } as never);
    }

    it('filters by cuisine, pureVegOnly, minRating, maxDeliveryMinutes, maxCostForTwo, offersOnly, and openNow', async () => {
      mockDiscoveryQueries(baseStoreRows, [
        { storeId: 'store-veg', title: '20% OFF up to Rs.80', createdAt: new Date() },
      ]);

      const service = new DiscoveryService();
      const result = await service.findNearbyStores({
        latitude: 12.9716,
        longitude: 77.5946,
        radiusKm: 5,
        cuisine: 'biryani',
        pureVegOnly: true,
        minRating: 4.5,
        maxDeliveryMinutes: 30,
        maxCostForTwo: 300,
        offersOnly: true,
        openNow: true,
        page: 1,
        limit: 20,
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.storeId).toBe('store-veg');
      expect(result.items[0]?.isPureVeg).toBe(true);
      expect(result.items[0]?.costForTwo).toBe(250);
    });

    it('sorts stores by delivery_time, rating, cost_low_to_high, and cost_high_to_low', async () => {
      const service = new DiscoveryService();

      mockDiscoveryQueries(baseStoreRows, []);
      const byTime = await service.findNearbyStores({
        latitude: 12.9716,
        longitude: 77.5946,
        radiusKm: 5,
        sortBy: 'delivery_time',
        page: 1,
        limit: 20,
      });
      expect(byTime.items.map((s) => s.storeId)).toEqual([
        'store-closed',
        'store-veg',
        'store-nonveg',
      ]);

      mockDiscoveryQueries(baseStoreRows, []);
      const byRating = await service.findNearbyStores({
        latitude: 12.9716,
        longitude: 77.5946,
        radiusKm: 5,
        sortBy: 'rating',
        page: 1,
        limit: 20,
      });
      expect(byRating.items.map((s) => s.storeId)).toEqual([
        'store-closed',
        'store-veg',
        'store-nonveg',
      ]);

      mockDiscoveryQueries(baseStoreRows, []);
      const byCostLow = await service.findNearbyStores({
        latitude: 12.9716,
        longitude: 77.5946,
        radiusKm: 5,
        sortBy: 'cost_low_to_high',
        page: 1,
        limit: 20,
      });
      expect(byCostLow.items.map((s) => s.storeId)).toEqual([
        'store-closed',
        'store-veg',
        'store-nonveg',
      ]);

      mockDiscoveryQueries(baseStoreRows, []);
      const byCostHigh = await service.findNearbyStores({
        latitude: 12.9716,
        longitude: 77.5946,
        radiusKm: 5,
        sortBy: 'cost_high_to_low',
        page: 1,
        limit: 20,
      });
      expect(byCostHigh.items.map((s) => s.storeId)).toEqual([
        'store-nonveg',
        'store-veg',
        'store-closed',
      ]);
    });
  });

  describe('Menu Day-Parting & Nested Modifier Groups', () => {
    it('evaluates standard and overnight HH:MM windows accurately', () => {
      expect(isWithinMenuWindow('08:00', '11:00', new Date(2026, 5, 1, 9, 30, 0))).toBe(true);
      expect(isWithinMenuWindow('08:00', '11:00', new Date(2026, 5, 1, 13, 0, 0))).toBe(false);
      expect(isWithinMenuWindow('22:00', '02:00', new Date(2026, 5, 1, 23, 45, 0))).toBe(true);
      expect(isWithinMenuWindow('22:00', '02:00', new Date(2026, 5, 1, 1, 15, 0))).toBe(true);
      expect(isWithinMenuWindow('22:00', '02:00', new Date(2026, 5, 1, 15, 0, 0))).toBe(false);
    });

    it('hides out-of-window breakfast items and attaches nested modifierGroups + options', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 5, 1, 13, 0, 0));

      try {
        const responses: unknown[][] = [
          [
            {
              id: 'store-1',
              name: 'Spice Villa',
              isOpen: true,
              coverImageUrl: null,
              businessType: 'restaurant',
              ratingAverage: 4.6,
              ratingCount: 210,
              preparationTimeMinutes: 22,
              cuisines: ['North Indian'],
              costForTwo: 450,
              isPureVeg: true,
              fssaiLicenseNumber: '11223344556677',
            },
          ], // 1. store
          [
            {
              id: 'item-lunch',
              storeId: 'store-1',
              categoryId: 'cat-1',
              categoryName: 'Mains',
              name: 'Paneer Biryani',
              slug: 'paneer-biryani',
              description: 'Aromatic dum biryani',
              itemType: 'food',
              basePrice: '250.00',
              compareAtPrice: null,
              currency: 'INR',
              isAvailable: true,
              isFeatured: true,
              isCombo: false,
              comboItems: [],
            },
            {
              id: 'item-breakfast',
              storeId: 'store-1',
              categoryId: 'cat-1',
              categoryName: 'Breakfast',
              name: 'Poha',
              slug: 'poha',
              description: 'Morning special',
              itemType: 'food',
              basePrice: '80.00',
              compareAtPrice: null,
              currency: 'INR',
              isAvailable: true,
              isFeatured: false,
              isCombo: false,
              comboItems: [],
            },
          ], // 2. items
          [{ id: 'cat-1', name: 'Mains', sortOrder: 0 }], // 3. categories
          [], // 4. offers
          [], // 5. variants
          [], // 6. images
          [
            {
              catalogItemId: 'item-breakfast',
              menuId: 'menu-breakfast',
              menuName: 'Breakfast',
              availableFrom: '07:00',
              availableTo: '11:00',
            },
            {
              catalogItemId: 'item-lunch',
              menuId: 'menu-lunch',
              menuName: 'Lunch',
              availableFrom: '12:00',
              availableTo: '16:00',
            },
          ], // 7. menuRows
          [], // 8. inventoryRows
          [], // 9. foodDetailsRows
          [
            {
              id: 'grp-size',
              catalogItemId: 'item-lunch',
              name: 'Portion Size',
              isRequired: true,
              minSelect: 1,
              maxSelect: 1,
              sortOrder: 0,
              isActive: true,
            },
          ], // 10. modifierGroupRows
          [
            {
              id: 'opt-full',
              groupId: 'grp-size',
              name: 'Full Portion',
              priceDelta: '90.00',
              isVegetarian: true,
              isDefault: false,
              isAvailable: true,
              sortOrder: 0,
            },
          ], // 11. modifierOptionRows
        ];

        vi.spyOn(database, 'getDb').mockReturnValue({
          select: () => createChain(responses.shift() ?? []),
        } as never);

        const menu = await new CatalogService().getCustomerMenu('store-1');
        expect(menu.items.map((item) => item.id)).toEqual(['item-lunch']);
        expect(menu.items[0]?.modifierGroups).toHaveLength(1);
        expect(menu.items[0]?.modifierGroups[0]?.options).toEqual([
          expect.objectContaining({
            id: 'opt-full',
            name: 'Full Portion',
            priceDelta: '90.00',
          }),
        ]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('OrdersService.addToCart modifier validation & pricing', () => {
    const customerIdentity = {
      userId: 'user-1',
      customerProfile: { id: 'cust-1' },
    } as never;

    const itemRow = {
      id: 'item-biryani',
      storeId: 'store-1',
      name: 'Paneer Biryani',
      basePrice: '250.00',
      isAvailable: true,
    };

    const modifierGroupRows = [
      {
        id: 'grp-spice',
        catalogItemId: 'item-biryani',
        name: 'Spice Level',
        isRequired: true,
        minSelect: 1,
        maxSelect: 1,
        isActive: true,
      },
      {
        id: 'grp-addons',
        catalogItemId: 'item-biryani',
        name: 'Add-ons',
        isRequired: false,
        minSelect: 0,
        maxSelect: 1,
        isActive: true,
      },
    ];

    const modifierOptionRows = [
      {
        id: 'opt-med',
        groupId: 'grp-spice',
        name: 'Medium Spice',
        priceDelta: '0.00',
        isAvailable: true,
      },
      {
        id: 'opt-raita',
        groupId: 'grp-addons',
        name: 'Boondi Raita',
        priceDelta: '40.00',
        isAvailable: true,
      },
      {
        id: 'opt-gulab',
        groupId: 'grp-addons',
        name: 'Gulab Jamun',
        priceDelta: '30.00',
        isAvailable: true,
      },
    ];

    it('rejects addToCart when required modifier group is unsatisfied or maxSelect is exceeded', async () => {
      const ordersService = new OrdersService({ notifyOrderParties: vi.fn() } as never);

      // Missing required Spice Level group (only optional addon selected)
      const missingReqResponses: unknown[][] = [[itemRow], modifierGroupRows, modifierOptionRows];
      vi.spyOn(database, 'getDb').mockReturnValue({
        select: () => createChain(missingReqResponses.shift() ?? []),
      } as never);

      await expect(
        ordersService.addToCart(customerIdentity, {
          storeId: 'store-1',
          catalogItemId: 'item-biryani',
          quantity: 1,
          selectedModifierOptionIds: ['opt-raita'],
        }),
      ).rejects.toThrow(BadRequestException);

      // Exceeds maxSelect = 1 on Add-ons group
      const maxSelectResponses: unknown[][] = [[itemRow], modifierGroupRows, modifierOptionRows];
      vi.spyOn(database, 'getDb').mockReturnValue({
        select: () => createChain(maxSelectResponses.shift() ?? []),
      } as never);

      await expect(
        ordersService.addToCart(customerIdentity, {
          storeId: 'store-1',
          catalogItemId: 'item-biryani',
          quantity: 1,
          selectedModifierOptionIds: ['opt-med', 'opt-raita', 'opt-gulab'],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('sums modifier priceDelta onto basePrice and persists selectedModifiers snapshot', async () => {
      const ordersService = new OrdersService({ notifyOrderParties: vi.fn() } as never);
      const insertedCartItemValues: Array<Record<string, unknown>> = [];

      const selectResponses: unknown[][] = [[itemRow], modifierGroupRows, modifierOptionRows];
      const txSelectResponses: unknown[][] = [[{ id: 'cart-1', storeId: 'store-1' }], []];

      vi.spyOn(database, 'getDb').mockReturnValue({
        select: () => createChain(selectResponses.shift() ?? []),
        transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            select: () => createChain(txSelectResponses.shift() ?? []),
            insert: () => ({
              values: (vals: Record<string, unknown>) => {
                insertedCartItemValues.push(vals);
                return {
                  returning: async () => [{ id: 'ci-new', ...vals }],
                };
              },
            }),
          }),
      } as never);

      const res = await ordersService.addToCart(customerIdentity, {
        storeId: 'store-1',
        catalogItemId: 'item-biryani',
        quantity: 2,
        selectedModifierOptionIds: ['opt-med', 'opt-raita'],
      });

      expect(insertedCartItemValues).toHaveLength(1);
      expect(insertedCartItemValues[0]?.unitPrice).toBe('290.00');
      expect(insertedCartItemValues[0]?.selectedModifiers).toEqual([
        {
          groupId: 'grp-spice',
          groupName: 'Spice Level',
          optionId: 'opt-med',
          optionName: 'Medium Spice',
          priceDelta: '0.00',
        },
        {
          groupId: 'grp-addons',
          groupName: 'Add-ons',
          optionId: 'opt-raita',
          optionName: 'Boondi Raita',
          priceDelta: '40.00',
        },
      ]);
      expect(res.item).toMatchObject({ unitPrice: '290.00', quantity: 2 });
    });
  });
});
