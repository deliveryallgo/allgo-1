import { MERCHANT_ROLES } from '@org/constants';
import * as database from '@org/database';
import { AuthorizationError } from '@org/permissions';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service';
import { MerchantsService } from '../../apps/api/src/merchants/merchants.service';

const STORE_ID = '550e8400-e29b-41d4-a716-446655440001';
const ITEM_ID = '550e8400-e29b-41d4-a716-446655440010';
const MERCH_ID = '550e8400-e29b-41d4-a716-446655440099';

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

describe('Merchant Food Ops (Busy Mode, Snooze Timers, ETA)', () => {
  const merchantIdentity = {
    userId: 'user-merch-1',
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
    appRoles: ['merchant'],
    platformStaff: null,
  } as never;

  const unrelatedIdentity = {
    userId: 'user-other',
    merchantMemberships: [],
    appRoles: [],
    platformStaff: null,
  } as never;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('snoozes and resumes catalog items across 2h, today, permanent, and resume durations', async () => {
    const catalogService = new CatalogService();

    const makeMockDb = (capturedSets: Array<Record<string, unknown>>) => {
      let selectIdx = 0;
      return {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => {
                const idx = selectIdx++;
                if (idx === 0) {
                  return [{ id: ITEM_ID, storeId: STORE_ID, name: 'Dosa', isAvailable: true }];
                }
                return [
                  { id: STORE_ID, merchantAccountId: MERCH_ID, brandId: null, name: 'Spice Villa' },
                ];
              },
            }),
          }),
        }),
        update: () => ({
          set: (vals: Record<string, unknown>) => {
            capturedSets.push(vals);
            return {
              where: () => ({
                returning: async () => [{ id: ITEM_ID, ...vals }],
              }),
            };
          },
        }),
      };
    };

    const sets2h: Array<Record<string, unknown>> = [];
    vi.spyOn(database, 'getDb').mockReturnValueOnce(makeMockDb(sets2h) as never);
    await catalogService.snoozeItem(merchantIdentity, ITEM_ID, { duration: '2h' });
    expect(sets2h[0]?.snoozedUntil).toBeInstanceOf(Date);
    expect((sets2h[0]?.snoozedUntil as Date).getTime()).toBeGreaterThan(
      Date.now() + 60 * 60 * 1000,
    );

    const setsToday: Array<Record<string, unknown>> = [];
    vi.spyOn(database, 'getDb').mockReturnValueOnce(makeMockDb(setsToday) as never);
    await catalogService.snoozeItem(merchantIdentity, ITEM_ID, { duration: 'today' });
    expect((setsToday[0]?.snoozedUntil as Date).getHours()).toBe(23);
    expect((setsToday[0]?.snoozedUntil as Date).getMinutes()).toBe(59);

    const setsPerm: Array<Record<string, unknown>> = [];
    vi.spyOn(database, 'getDb').mockReturnValueOnce(makeMockDb(setsPerm) as never);
    await catalogService.snoozeItem(merchantIdentity, ITEM_ID, { duration: 'permanent' });
    expect(setsPerm[0]).toEqual({ isAvailable: false, snoozedUntil: null });

    const setsResume: Array<Record<string, unknown>> = [];
    vi.spyOn(database, 'getDb').mockReturnValueOnce(makeMockDb(setsResume) as never);
    await catalogService.snoozeItem(merchantIdentity, ITEM_ID, { duration: 'resume' });
    expect(setsResume[0]).toEqual({ isAvailable: true, snoozedUntil: null });
  });

  it('marks future-snoozed items unavailable and adds busyDelayMinutes to ETA in getCustomerMenu', async () => {
    const futureSnooze = new Date(Date.now() + 60 * 60 * 1000);
    const pastSnooze = new Date(Date.now() - 60 * 60 * 1000);

    const responses: unknown[][] = [
      [
        {
          id: STORE_ID,
          name: 'Spice Villa',
          isOpen: true,
          coverImageUrl: null,
          businessType: 'restaurant',
          ratingAverage: 4.5,
          ratingCount: 50,
          preparationTimeMinutes: 20,
          busyDelayMinutes: 15,
          cuisines: ['North Indian'],
          costForTwo: 400,
          isPureVeg: false,
          fssaiLicenseNumber: null,
        },
      ], // 1. store
      [
        {
          id: ITEM_ID,
          storeId: STORE_ID,
          categoryId: null,
          categoryName: null,
          name: 'Snoozed Paneer',
          slug: 'snoozed-paneer',
          description: null,
          itemType: 'food',
          basePrice: '220.00',
          compareAtPrice: null,
          currency: 'INR',
          isAvailable: true,
          snoozedUntil: futureSnooze,
          isFeatured: false,
          isCombo: false,
          comboItems: [],
          ratingAverage: 0,
          ratingCount: 0,
        },
        {
          id: 'item-expired-snooze',
          storeId: STORE_ID,
          categoryId: null,
          categoryName: null,
          name: 'Fresh Naan',
          slug: 'fresh-naan',
          description: null,
          itemType: 'food',
          basePrice: '45.00',
          compareAtPrice: null,
          currency: 'INR',
          isAvailable: true,
          snoozedUntil: pastSnooze,
          isFeatured: false,
          isCombo: false,
          comboItems: [],
          ratingAverage: 0,
          ratingCount: 0,
        },
      ], // 2. items
      [], // 3. categories
      [], // 4. offers
      [], // 5. variants
      [], // 6. images
      [], // 7. menuRows
      [], // 8. inventoryRows
      [], // 9. foodDetailsRows
      [], // 10. modifierGroupRows
    ];

    vi.spyOn(database, 'getDb').mockReturnValue({
      select: () => createChain(responses.shift() ?? []),
    } as never);

    const menu = await new CatalogService().getCustomerMenu(STORE_ID);
    // preparationTimeMinutes (20) + busyDelayMinutes (15) + travel(2km = 5min) => 40
    expect(menu.store.estimatedDeliveryMinutes).toBe(40);
    expect(menu.items.find((i) => i.id === ITEM_ID)?.isAvailable).toBe(false);
    expect(menu.items.find((i) => i.id === 'item-expired-snooze')?.isAvailable).toBe(true);
  });

  it('updates busyDelayMinutes and packagingFee via MerchantsService.toggleStoreStatus and enforces access', async () => {
    const realtimeSpy = { emitToUser: vi.fn() };
    const merchantsService = new MerchantsService(realtimeSpy as never);

    vi.spyOn(database, 'getDb').mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: STORE_ID,
                merchantAccountId: MERCH_ID,
                brandId: null,
                name: 'Spice Villa',
                isOpen: true,
                verificationStatus: 'approved',
              },
            ],
          }),
        }),
      }),
    } as never);

    await expect(
      merchantsService.toggleStoreStatus(unrelatedIdentity, STORE_ID, { busyDelayMinutes: 30 }),
    ).rejects.toThrow(AuthorizationError);

    const updatedFields: Array<Record<string, unknown>> = [];
    vi.spyOn(database, 'getDb').mockReturnValueOnce({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: STORE_ID,
                merchantAccountId: MERCH_ID,
                brandId: null,
                name: 'Spice Villa',
                isOpen: true,
                verificationStatus: 'approved',
              },
            ],
          }),
        }),
      }),
      update: () => ({
        set: (vals: Record<string, unknown>) => {
          updatedFields.push(vals);
          return {
            where: () => ({
              returning: async () => [
                {
                  id: STORE_ID,
                  name: 'Spice Villa',
                  isOpen: true,
                  busyDelayMinutes: 30,
                  packagingFee: '20.00',
                },
              ],
            }),
          };
        },
      }),
    } as never);

    const updated = await merchantsService.toggleStoreStatus(merchantIdentity, STORE_ID, {
      busyDelayMinutes: 30,
      packagingFee: 20,
    });

    expect(updatedFields[0]).toEqual({
      busyDelayMinutes: 30,
      packagingFee: '20.00',
    });
    expect(updated.busyDelayMinutes).toBe(30);
    expect(realtimeSpy.emitToUser).toHaveBeenCalledTimes(1);
  });
});
