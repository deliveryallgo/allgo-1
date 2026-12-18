import * as database from '../../libs/database/src';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service';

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

describe('CatalogService.getCustomerMenu food metadata', () => {
  const mockDb = {
    select: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(database, 'getDb').mockReturnValue(mockDb as never);
  });

  it('returns rich foodItemDetails fields and safe defaults when details are absent', async () => {
    const storeRow = {
      id: 'store-1',
      name: 'Spice Villa',
      isOpen: true,
      coverImageUrl: null,
      businessType: 'restaurant',
      ratingAverage: 4.5,
      ratingCount: 120,
      preparationTimeMinutes: 20,
      cuisines: ['North Indian', 'Biryani'],
      costForTwo: 450,
      isPureVeg: true,
      fssaiLicenseNumber: '11223344556677',
    };
    const itemRows = [
      {
        id: 'item-food-1',
        storeId: 'store-1',
        categoryId: 'cat-1',
        categoryName: 'Mains',
        name: 'Paneer Tikka Masala',
        slug: 'paneer-tikka-masala',
        description: 'Smoky cottage cheese curry',
        itemType: 'food',
        basePrice: '280.00',
        compareAtPrice: null,
        currency: 'INR',
        isAvailable: true,
        isFeatured: true,
        isCombo: false,
        comboItems: [],
      },
      {
        id: 'item-drink-2',
        storeId: 'store-1',
        categoryId: 'cat-1',
        categoryName: 'Beverages',
        name: 'Fresh Lime Soda',
        slug: 'fresh-lime-soda',
        description: 'Chilled citrus cooler',
        itemType: 'food',
        basePrice: '90.00',
        compareAtPrice: null,
        currency: 'INR',
        isAvailable: true,
        isFeatured: false,
        isCombo: false,
        comboItems: [],
      },
    ];
    const foodDetailRows = [
      {
        catalogItemId: 'item-food-1',
        isVegetarian: true,
        isVegan: false,
        spiceLevel: 'medium',
        calories: 520,
        preparationTimeMinutes: 18,
        allergens: ['dairy'],
        ingredients: ['paneer', 'tomato', 'cream'],
      },
    ];

    const responses: unknown[][] = [
      [storeRow], // 1. store lookup
      itemRows, // 2. catalog items
      [{ id: 'cat-1', name: 'Mains', sortOrder: 0 }], // 3. categories
      [], // 4. active offers
      [], // 5. product variants
      [], // 6. product images
      [], // 7. menu items
      [], // 8. inventory
      foodDetailRows, // 9. foodItemDetails
      [], // 10. modifierGroups
    ];

    mockDb.select.mockImplementation(() => createChain(responses.shift() ?? []));

    const menu = await new CatalogService().getCustomerMenu('store-1');
    expect(menu.store).toMatchObject({
      cuisines: ['North Indian', 'Biryani'],
      costForTwo: 450,
      isPureVeg: true,
      fssaiLicenseNumber: '11223344556677',
    });
    expect(menu.items).toHaveLength(2);

    const paneer = menu.items.find((i) => i.id === 'item-food-1');
    expect(paneer).toMatchObject({
      isVegetarian: true,
      isVegan: false,
      spiceLevel: 'medium',
      calories: 520,
      preparationTimeMinutes: 18,
      allergens: ['dairy'],
      ingredients: ['paneer', 'tomato', 'cream'],
      modifierGroups: [],
    });

    const soda = menu.items.find((i) => i.id === 'item-drink-2');
    expect(soda).toMatchObject({
      isVegetarian: null,
      isVegan: null,
      spiceLevel: null,
      calories: null,
      preparationTimeMinutes: null,
      allergens: [],
      ingredients: [],
      modifierGroups: [],
    });
  });
});
