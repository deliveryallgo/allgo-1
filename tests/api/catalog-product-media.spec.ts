import { MERCHANT_ROLES } from '@org/constants';
import * as database from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { isValidMediaInput } from '@org/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service';

const STORE_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const MERCHANT_ACC_ID = '33333333-3333-4333-8333-333333333333';

function makeMerchantIdentity(): AuthenticatedIdentity {
  return {
    userId: 'merchant-user-1',
    email: 'merchant@allgo.test',
    name: 'Merchant Owner',
    role: 'merchant',
    platformPermissions: [],
    appAccess: [],
    customerProfile: null,
    merchantMemberships: [
      {
        merchantAccountId: MERCHANT_ACC_ID,
        role: MERCHANT_ROLES.BUSINESS_OWNER,
        storeId: STORE_ID,
        brandId: null,
        status: 'active',
        verificationStatus: 'verified',
      },
    ],
    mobilityPartner: null,
  };
}

describe('Catalog product details + multi-image lifecycle', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('validates media inputs for DB relative paths, http, and https URLs', () => {
    expect(isValidMediaInput('/api/media/catalog-images/u1/dosa.jpg')).toBe(true);
    expect(isValidMediaInput('http://10.174.34.242:3000/api/media/catalog-images/u1/dosa.jpg')).toBe(
      true,
    );
    expect(isValidMediaInput('https://cdn.example.com/dosa.jpg')).toBe(true);
    expect(isValidMediaInput('/')).toBe(false);
    expect(isValidMediaInput('ftp://example.com/dosa.jpg')).toBe(false);
    expect(isValidMediaInput('')).toBe(false);
  });

  it('creates an item with deduplicated primary + gallery images and food details', async () => {
    const insertedImages: Array<Record<string, unknown>> = [];
    const insertedFood: Array<Record<string, unknown>> = [];

    const fakeTx = {
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown> | Array<Record<string, unknown>>) => {
          if (table === database.catalogItems) {
            return {
              returning: async () => [{ id: ITEM_ID, ...vals }],
            };
          }
          if (table === database.foodItemDetails) {
            insertedFood.push(vals as Record<string, unknown>);
            return Promise.resolve([]);
          }
          if (table === database.inventory) {
            return {
              returning: async () => [{ id: 'inv-1', ...vals }],
            };
          }
          if (table === database.productImages) {
            const list = Array.isArray(vals) ? vals : [vals];
            insertedImages.push(...list);
            return Promise.resolve([]);
          }
          return Promise.resolve([]);
        },
      }),
    };

    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: STORE_ID, merchantAccountId: MERCHANT_ACC_ID, brandId: null }],
          }),
        }),
      }),
      transaction: async (cb: (tx: typeof fakeTx) => Promise<unknown>) => cb(fakeTx),
    } as never);

    const service = new CatalogService();
    await service.createItem(makeMerchantIdentity(), {
      storeId: STORE_ID,
      name: 'Masala Dosa',
      itemType: 'food',
      imageUrl: '/api/media/catalog-images/merchant-user-1/dosa-1.jpg',
      imageUrls: [
        '/api/media/catalog-images/merchant-user-1/dosa-1.jpg',
        '/api/media/catalog-images/merchant-user-1/dosa-2.jpg',
      ],
      basePrice: 120,
      stockQuantity: 30,
      isVegetarian: true,
      spiceLevel: 'medium',
      calories: 380,
      ingredients: ['Rice', 'Urad Dal'],
      allergens: ['Dairy'],
    });

    expect(insertedImages).toHaveLength(2);
    expect(insertedImages[0]).toMatchObject({
      url: '/api/media/catalog-images/merchant-user-1/dosa-1.jpg',
      sortOrder: 0,
    });
    expect(insertedImages[1]).toMatchObject({
      url: '/api/media/catalog-images/merchant-user-1/dosa-2.jpg',
      sortOrder: 1,
    });
    expect(insertedFood[0]).toMatchObject({
      isVegetarian: true,
      spiceLevel: 'medium',
      calories: 380,
      ingredients: ['Rice', 'Urad Dal'],
      allergens: ['Dairy'],
    });
  });

  it('sets primary image sort order and removes image + orphaned DB media_objects row', async () => {
    const state = {
      images: [
        {
          id: 'img-1',
          catalogItemId: ITEM_ID,
          url: '/api/media/catalog-images/merchant-user-1/first.jpg',
          altText: 'First',
          sortOrder: 0,
        },
        {
          id: 'img-2',
          catalogItemId: ITEM_ID,
          url: '/api/media/catalog-images/merchant-user-1/second.jpg',
          altText: 'Second',
          sortOrder: 1,
        },
      ],
      deletedMediaKeys: [] as string[],
    };

    const fakeTx = {
      select: () => ({
        from: (table: unknown) => {
          if (table === database.productImages) {
            return {
              where: (cond: unknown) => {
                const eqVal = (cond as { eqValue?: string })?.eqValue;
                if (typeof eqVal === 'string' && eqVal.includes('/api/media/')) {
                  return { limit: async () => [] };
                }
                return {
                  limit: async () => [],
                  orderBy: async () => state.images.toSorted((a, b) => a.sortOrder - b.sortOrder),
                };
              },
            };
          }
          if (table === database.stores) {
            return {
              where: () => ({
                limit: async () => [],
              }),
            };
          }
          return { where: () => ({ limit: async () => [] }) };
        },
      }),
      update: (table: unknown) => ({
        set: (patch: { sortOrder?: number }) => ({
          where: (cond: { eqValue?: string }) => {
            if (table === database.productImages && typeof patch.sortOrder === 'number') {
              const target = state.images.find((r) => r.id === cond?.eqValue);
              if (target) target.sortOrder = patch.sortOrder;
            }
            return {
              returning: async () => {
                const target = state.images.find((r) => r.id === cond?.eqValue);
                return target ? [{ ...target }] : [];
              },
            };
          },
        }),
      }),
      delete: (table: unknown) => ({
        where: async (cond: { eqValue?: string }) => {
          if (table === database.productImages) {
            state.images = state.images.filter((r) => r.id !== cond?.eqValue);
          } else if (table === database.mediaObjects && cond?.eqValue) {
            state.deletedMediaKeys.push(cond.eqValue);
          }
        },
      }),
    };

    vi.spyOn(database, 'eq').mockImplementation(
      (_col: unknown, value: unknown) => ({ eqValue: value }) as never,
    );
    vi.spyOn(database, 'like').mockImplementation(
      (_col: unknown, value: unknown) => ({ eqValue: value }) as never,
    );

    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => {
              if (table === database.catalogItems) {
                return [{ id: ITEM_ID, storeId: STORE_ID, itemType: 'food' }];
              }
              if (table === database.stores) {
                return [{ id: STORE_ID, merchantAccountId: MERCHANT_ACC_ID, brandId: null }];
              }
              return [];
            },
          }),
        }),
      }),
      transaction: async (cb: (tx: typeof fakeTx) => Promise<unknown>) => cb(fakeTx),
    } as never);

    const service = new CatalogService();
    const reordered = await service.setPrimaryImage(makeMerchantIdentity(), ITEM_ID, 'img-2');
    expect(reordered.map((r) => r.id)).toEqual(['img-2', 'img-1']);
    expect(reordered.map((r) => r.sortOrder)).toEqual([0, 1]);

    const removed = await service.removeImage(makeMerchantIdentity(), ITEM_ID, 'img-1');
    expect(removed).toEqual({ deleted: true, remainingCount: 1 });
    expect(state.deletedMediaKeys).toContain('catalog-images/merchant-user-1/first.jpg');
  });

  it('updates stockQuantity and food details via updateItem atomically', async () => {
    const ops: Array<{ type: string; payload: Record<string, unknown> }> = [];

    const fakeTx = {
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => {
            ops.push({
              type: table === database.inventory ? 'update_inv' : 'update_item',
              payload: vals,
            });
            return {
              returning: async () => [{ id: ITEM_ID, ...vals }],
            };
          },
        }),
      }),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 'inv-1', quantityOnHand: 10 }],
          }),
        }),
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          ops.push({
            type: table === database.foodItemDetails ? 'upsert_food' : 'insert_movement',
            payload: vals,
          });
          return {
            onConflictDoUpdate: async (cfg: { set: Record<string, unknown> }) => {
              ops.push({ type: 'upsert_food_conflict_set', payload: cfg.set });
              return [];
            },
          };
        },
      }),
    };

    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => {
              if (table === database.catalogItems) {
                return [{ id: ITEM_ID, storeId: STORE_ID, itemType: 'food', isCombo: false }];
              }
              if (table === database.stores) {
                return [{ id: STORE_ID, merchantAccountId: MERCHANT_ACC_ID, brandId: null }];
              }
              return [];
            },
          }),
        }),
      }),
      transaction: async (cb: (tx: typeof fakeTx) => Promise<unknown>) => cb(fakeTx),
    } as never);

    const service = new CatalogService();
    await service.updateItem(makeMerchantIdentity(), ITEM_ID, {
      basePrice: 140,
      stockQuantity: 25,
      isVegetarian: true,
      preparationTimeMinutes: 15,
      spiceLevel: 'spicy',
      allergens: ['Gluten'],
    });

    expect(ops.find((o) => o.type === 'update_inv')?.payload).toMatchObject({
      quantityOnHand: 25,
    });
    expect(ops.find((o) => o.type === 'insert_movement')?.payload).toMatchObject({
      delta: 15,
      reason: 'adjustment',
    });
    expect(ops.find((o) => o.type === 'upsert_food_conflict_set')?.payload).toMatchObject({
      isVegetarian: true,
      preparationTimeMinutes: 15,
      spiceLevel: 'spicy',
      allergens: ['Gluten'],
    });
  });
});
