import { BadRequestException, NotFoundException, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  catalogCategories,
  catalogItems,
  eq,
  foodItemDetails,
  gte,
  getDb,
  inArray,
  inAppNotifications,
  inventory,
  inventoryMovements,
  isNull,
  like,
  lte,
  mediaObjects,
  menuItems,
  menus,
  merchantAccounts,
  modifierGroups,
  modifierOptions,
  offers,
  or,
  productImages,
  productVariants,
  promotions,
  sql,
  stockAlerts,
  stores,
} from '@org/database';
import { estimateTravelMinutes } from '@org/location';
import { assertMerchantAccess } from '@org/permissions';
import type { AuthenticatedIdentity, ComboItemEntry } from '@org/types';
import { slugify, toMoneyString } from '@org/utils';
import {
  addProductImageSchema,
  bulkImportCatalogSchema,
  createCatalogCategorySchema,
  createCatalogItemSchema,
  createMenuSchema,
  createModifierGroupSchema,
  createOfferSchema,
  createProductVariantSchema,
  createPromotionSchema,
  updateCatalogItemSchema,
} from '@org/validation';
import { z } from 'zod';
import type { UpdateInventoryPayload } from './catalog.controller.js';

function parseMinutesOfDay(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function isWithinMenuWindow(
  availableFrom?: string | null,
  availableTo?: string | null,
  now: Date = new Date(),
): boolean {
  if (!availableFrom || !availableTo) return true;
  const start = parseMinutesOfDay(availableFrom);
  const end = parseMinutesOfDay(availableTo);
  if (start === null || end === null) return true;
  const current = now.getHours() * 60 + now.getMinutes();
  if (start <= end) {
    return current >= start && current <= end;
  }
  return current >= start || current <= end;
}

export function calculateCatalogDiscountPercent(
  basePrice: string | number,
  mrp?: string | number | null,
): number {
  const price = typeof basePrice === 'number' ? basePrice : Number.parseFloat(String(basePrice));
  const maxPrice =
    mrp === null || mrp === undefined
      ? Number.NaN
      : typeof mrp === 'number'
        ? mrp
        : Number.parseFloat(String(mrp));
  if (!Number.isFinite(price) || !Number.isFinite(maxPrice) || maxPrice <= 0 || maxPrice <= price) {
    return 0;
  }
  return Math.round(((maxPrice - price) / maxPrice) * 100);
}

@Injectable()
export class CatalogService {
  private hasMinimumComboUnits(comboItems: ComboItemEntry[] | undefined): boolean {
    if (!comboItems || comboItems.length === 0) return false;
    return comboItems.reduce((sum, entry) => sum + entry.quantity, 0) >= 2;
  }

  private async loadImagesByItemIds(
    db: Pick<ReturnType<typeof getDb>, 'select'>,
    itemIds: string[],
  ) {
    const map = new Map<string, Array<typeof productImages.$inferSelect>>();
    if (itemIds.length === 0) {
      return map;
    }
    const rows = await db
      .select()
      .from(productImages)
      .where(inArray(productImages.catalogItemId, itemIds))
      .orderBy(asc(productImages.sortOrder));
    for (const row of rows) {
      const list = map.get(row.catalogItemId);
      if (list) {
        list.push(row);
      } else {
        map.set(row.catalogItemId, [row]);
      }
    }
    return map;
  }

  private async assertItemCatalogAccess(identity: AuthenticatedIdentity, itemId: string) {
    const db = getDb();
    const [item] = await db
      .select()
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);

    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, item.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    return { db, item, store };
  }

  private extractMediaKeyFromUrl(url: string): string | null {
    const marker = '/api/media/';
    const idx = url.indexOf(marker);
    if (idx === -1) return null;
    const rawKey = url.slice(idx + marker.length).split('?')[0]?.trim();
    return rawKey ? decodeURIComponent(rawKey) : null;
  }

  private async validateComboItemsForStore(
    dbOrTx: Pick<ReturnType<typeof getDb>, 'select'>,
    storeId: string,
    comboItems: ComboItemEntry[],
    excludeItemId?: string,
  ) {
    const referencedIds = Array.from(
      new Set(
        comboItems.map((entry) => entry.catalogItemId).filter((id): id is string => Boolean(id)),
      ),
    );
    if (referencedIds.length === 0) return;

    if (excludeItemId && referencedIds.includes(excludeItemId)) {
      throw new BadRequestException('A combo item cannot reference itself');
    }

    const matchingItems = await dbOrTx
      .select({ id: catalogItems.id, storeId: catalogItems.storeId })
      .from(catalogItems)
      .where(and(inArray(catalogItems.id, referencedIds), isNull(catalogItems.deletedAt)));

    const storeByItemId = new Map(matchingItems.map((row) => [row.id, row.storeId]));
    for (const refId of referencedIds) {
      const refStoreId = storeByItemId.get(refId);
      if (!refStoreId || refStoreId !== storeId) {
        throw new BadRequestException('All referenced combo items must belong to the same store');
      }
    }
  }

  async listStoreItemsPage(
    storeId: string,
    query: { categoryId?: string; cursorName?: string; cursorId?: string; limit: number },
  ) {
    const db = getDb();
    const cursorName = query.cursorName ?? '';
    const cursorId = query.cursorId ?? '00000000-0000-0000-0000-000000000000';
    const categoryFilter = query.categoryId
      ? sql`AND ci.category_id = ${query.categoryId}::uuid`
      : sql``;

    const result = await db.execute(sql`
      SELECT ci.id,
             ci.store_id AS "storeId",
             ci.category_id AS "categoryId",
             ci.name,
             ci.slug,
             ci.item_type AS "itemType",
             ci.base_price AS "basePrice",
             ci.mrp,
             ci.unit_label AS "unitLabel",
             ci.is_available AS "isAvailable",
             ci.is_featured AS "isFeatured",
             EXISTS (
               SELECT 1 FROM inventory i
               WHERE i.catalog_item_id = ci.id
                 AND i.quantity_on_hand > i.reserved_quantity
             ) AS "inStock"
      FROM catalog_items ci
      WHERE ci.store_id = ${storeId}::uuid
        ${categoryFilter}
        AND ci.is_available = true
        AND ci.deleted_at IS NULL
        AND (ci.name, ci.id) > (${cursorName}, ${cursorId}::uuid)
      ORDER BY ci.name, ci.id
      LIMIT ${query.limit + 1}
    `);

    const rows = result.rows as Array<{ id: string; name: string } & Record<string, unknown>>;
    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const last = items[items.length - 1];

    return {
      items,
      nextCursor:
        hasMore && last
          ? {
              cursorName: String(last.name),
              cursorId: String(last.id),
            }
          : null,
    };
  }

  async searchStoreItems(storeId: string, q: string, limit: number) {
    const db = getDb();
    const result = await db.execute(sql`
      SELECT ci.id,
             ci.store_id AS "storeId",
             ci.category_id AS "categoryId",
             ci.name,
             ci.slug,
             ci.item_type AS "itemType",
             ci.base_price AS "basePrice",
             ci.mrp,
             ci.unit_label AS "unitLabel",
             similarity(ci.name, ${q}) AS "score"
      FROM catalog_items ci
      WHERE ci.store_id = ${storeId}::uuid
        AND ci.is_available = true
        AND ci.deleted_at IS NULL
        AND ci.name ILIKE ${`%${q}%`}
      ORDER BY similarity(ci.name, ${q}) DESC, ci.id
      LIMIT ${limit}
    `);

    return result.rows;
  }

  async listStoreItems(storeId: string) {
    const db = getDb();
    const rows = await db
      .select({
        id: catalogItems.id,
        storeId: catalogItems.storeId,
        name: catalogItems.name,
        slug: catalogItems.slug,
        description: catalogItems.description,
        itemType: catalogItems.itemType,
        basePrice: catalogItems.basePrice,
        compareAtPrice: catalogItems.compareAtPrice,
        mrp: catalogItems.mrp,
        brandName: catalogItems.brandName,
        unitLabel: catalogItems.unitLabel,
        shelfLifeDays: catalogItems.shelfLifeDays,
        countryOfOrigin: catalogItems.countryOfOrigin,
        sku: catalogItems.sku,
        currency: catalogItems.currency,
        isAvailable: catalogItems.isAvailable,
        isFeatured: catalogItems.isFeatured,
        isCombo: catalogItems.isCombo,
        comboItems: catalogItems.comboItems,
      })
      .from(catalogItems)
      .innerJoin(stores, eq(catalogItems.storeId, stores.id))
      .where(
        and(
          eq(catalogItems.storeId, storeId),
          isNull(stores.deletedAt),
          eq(catalogItems.isAvailable, true),
          isNull(catalogItems.deletedAt),
        ),
      );

    return rows.map((row) =>
      Object.assign({}, row, {
        discountPercent: calculateCatalogDiscountPercent(
          row.basePrice,
          row.mrp ?? row.compareAtPrice,
        ),
      }),
    );
  }

  async getCustomerMenu(storeId: string) {
    const db = getDb();
    const [store] = await db
      .select({
        id: stores.id,
        name: stores.name,
        isOpen: stores.isOpen,
        coverImageUrl: stores.coverImageUrl,
        logoUrl: stores.logoUrl,
        businessType: merchantAccounts.businessType,
        ratingAverage: stores.ratingAverage,
        ratingCount: stores.ratingCount,
        preparationTimeMinutes: stores.preparationTimeMinutes,
        busyDelayMinutes: stores.busyDelayMinutes,
        cuisines: stores.cuisines,
        costForTwo: stores.costForTwo,
        isPureVeg: stores.isPureVeg,
        fssaiLicenseNumber: stores.fssaiLicenseNumber,
      })
      .from(stores)
      .innerJoin(merchantAccounts, eq(stores.merchantAccountId, merchantAccounts.id))
      .where(and(eq(stores.id, storeId), isNull(stores.deletedAt)))
      .limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    const storeSummary = {
      id: store.id,
      name: store.name,
      isOpen: store.isOpen,
      coverImageUrl: store.coverImageUrl ?? null,
      logoUrl: store.logoUrl ?? null,
      businessType: store.businessType ?? null,
      ratingAverage: store.ratingAverage ?? null,
      ratingCount: store.ratingCount ?? null,
      cuisines: Array.isArray(store.cuisines) ? store.cuisines : [],
      costForTwo: store.costForTwo ?? null,
      isPureVeg: Boolean(store.isPureVeg),
      fssaiLicenseNumber: store.fssaiLicenseNumber ?? null,
      estimatedDeliveryMinutes:
        typeof store.preparationTimeMinutes === 'number'
          ? store.preparationTimeMinutes + (store.busyDelayMinutes ?? 0) + estimateTravelMinutes(2)
          : null,
    };

    const now = new Date();
    const [items, categories, activeOffers] = await Promise.all([
      db
        .select({
          id: catalogItems.id,
          storeId: catalogItems.storeId,
          categoryId: catalogItems.categoryId,
          categoryName: catalogCategories.name,
          name: catalogItems.name,
          slug: catalogItems.slug,
          description: catalogItems.description,
          itemType: catalogItems.itemType,
          basePrice: catalogItems.basePrice,
          compareAtPrice: catalogItems.compareAtPrice,
          mrp: catalogItems.mrp,
          brandName: catalogItems.brandName,
          unitLabel: catalogItems.unitLabel,
          shelfLifeDays: catalogItems.shelfLifeDays,
          countryOfOrigin: catalogItems.countryOfOrigin,
          sku: catalogItems.sku,
          currency: catalogItems.currency,
          isAvailable: catalogItems.isAvailable,
          snoozedUntil: catalogItems.snoozedUntil,
          isFeatured: catalogItems.isFeatured,
          isCombo: catalogItems.isCombo,
          comboItems: catalogItems.comboItems,
          ratingAverage: catalogItems.ratingAverage,
          ratingCount: catalogItems.ratingCount,
        })
        .from(catalogItems)
        .leftJoin(catalogCategories, eq(catalogItems.categoryId, catalogCategories.id))
        .where(and(eq(catalogItems.storeId, storeId), isNull(catalogItems.deletedAt)))
        .orderBy(asc(catalogCategories.sortOrder), asc(catalogItems.name)),
      db
        .select()
        .from(catalogCategories)
        .where(and(eq(catalogCategories.storeId, storeId), eq(catalogCategories.isActive, true)))
        .orderBy(asc(catalogCategories.sortOrder)),
      db
        .select()
        .from(offers)
        .where(
          and(
            eq(offers.storeId, storeId),
            eq(offers.scope, 'store'),
            eq(offers.isActive, true),
            or(isNull(offers.startsAt), lte(offers.startsAt, now)),
            or(isNull(offers.endsAt), gte(offers.endsAt, now)),
          ),
        ),
    ]);

    if (items.length === 0) {
      return {
        store: storeSummary,
        categories,
        items: [],
        offers: activeOffers,
      };
    }

    const itemIds = items.map((item) => item.id);
    const [variants, images, menuRows, inventoryRows, foodDetailsRows, modifierGroupRows] =
      await Promise.all([
        db
          .select()
          .from(productVariants)
          .where(
            and(
              inArray(productVariants.catalogItemId, itemIds),
              eq(productVariants.isAvailable, true),
            ),
          ),
        db
          .select()
          .from(productImages)
          .where(inArray(productImages.catalogItemId, itemIds))
          .orderBy(asc(productImages.sortOrder)),
        db
          .select({
            catalogItemId: menuItems.catalogItemId,
            sectionName: menuItems.sectionName,
            sortOrder: menuItems.sortOrder,
            availableFrom: menus.availableFrom,
            availableTo: menus.availableTo,
          })
          .from(menuItems)
          .innerJoin(menus, eq(menuItems.menuId, menus.id))
          .where(and(eq(menus.storeId, storeId), eq(menus.isActive, true)))
          .orderBy(asc(menuItems.sortOrder)),
        db
          .select({
            catalogItemId: inventory.catalogItemId,
            variantId: inventory.variantId,
            quantityOnHand: inventory.quantityOnHand,
            reservedQuantity: inventory.reservedQuantity,
          })
          .from(inventory)
          .where(inArray(inventory.catalogItemId, itemIds)),
        db
          .select({
            catalogItemId: foodItemDetails.catalogItemId,
            isVegetarian: foodItemDetails.isVegetarian,
            isVegan: foodItemDetails.isVegan,
            spiceLevel: foodItemDetails.spiceLevel,
            calories: foodItemDetails.calories,
            preparationTimeMinutes: foodItemDetails.preparationTimeMinutes,
            allergens: foodItemDetails.allergens,
            ingredients: foodItemDetails.ingredients,
          })
          .from(foodItemDetails)
          .where(inArray(foodItemDetails.catalogItemId, itemIds)),
        db
          .select()
          .from(modifierGroups)
          .where(
            and(inArray(modifierGroups.catalogItemId, itemIds), eq(modifierGroups.isActive, true)),
          )
          .orderBy(asc(modifierGroups.sortOrder)),
      ]);

    const groupIds = modifierGroupRows.map((group) => group.id);
    const modifierOptionRows =
      groupIds.length > 0
        ? await db
            .select()
            .from(modifierOptions)
            .where(
              and(
                inArray(modifierOptions.groupId, groupIds),
                eq(modifierOptions.isAvailable, true),
              ),
            )
            .orderBy(asc(modifierOptions.sortOrder))
        : [];

    const optionsByGroupId = new Map<string, typeof modifierOptionRows>();
    for (const option of modifierOptionRows) {
      const list = optionsByGroupId.get(option.groupId);
      if (list) {
        list.push(option);
      } else {
        optionsByGroupId.set(option.groupId, [option]);
      }
    }

    const modifierGroupsByItemId = new Map<
      string,
      Array<(typeof modifierGroupRows)[number] & { options: typeof modifierOptionRows }>
    >();
    for (const group of modifierGroupRows) {
      const enriched = Object.assign({}, group, {
        options: optionsByGroupId.get(group.id) ?? [],
      });
      const list = modifierGroupsByItemId.get(group.catalogItemId);
      if (list) {
        list.push(enriched);
      } else {
        modifierGroupsByItemId.set(group.catalogItemId, [enriched]);
      }
    }

    const foodDetailByItemId = new Map(
      foodDetailsRows.map((detail) => [detail.catalogItemId, detail]),
    );

    const visibleCatalogItems = items.filter((item) => {
      const itemMenuRows = menuRows.filter((row) => row.catalogItemId === item.id);
      if (itemMenuRows.length === 0) return true;
      return itemMenuRows.some((row) =>
        isWithinMenuWindow(row.availableFrom, row.availableTo, now),
      );
    });

    return {
      store: storeSummary,
      categories,
      offers: activeOffers,
      items: visibleCatalogItems.map((item) => {
        const itemInventory = inventoryRows.filter((row) => row.catalogItemId === item.id);
        const hasInventory = itemInventory.length > 0;
        const stockAvailable = hasInventory
          ? itemInventory.reduce(
              (sum, row) =>
                sum + Math.max(0, Number(row.quantityOnHand) - Number(row.reservedQuantity ?? 0)),
              0,
            )
          : null;
        const itemVariants = variants
          .filter((variant) => variant.catalogItemId === item.id)
          .map((variant) => {
            const variantInventory = itemInventory.filter((row) => row.variantId === variant.id);
            const variantDiscount = calculateCatalogDiscountPercent(variant.price, variant.mrp);
            if (variantInventory.length === 0) {
              return Object.assign({}, variant, { discountPercent: variantDiscount });
            }
            const variantStock = variantInventory.reduce(
              (sum, row) =>
                sum + Math.max(0, Number(row.quantityOnHand) - Number(row.reservedQuantity ?? 0)),
              0,
            );
            return Object.assign({}, variant, {
              discountPercent: variantDiscount,
              isAvailable: variant.isAvailable && variantStock > 0,
            });
          });
        const foodDetail = foodDetailByItemId.get(item.id);
        const activeMenuEntry = menuRows.find(
          (menuItem) =>
            menuItem.catalogItemId === item.id &&
            isWithinMenuWindow(menuItem.availableFrom, menuItem.availableTo, now),
        );

        const isSnoozed = Boolean(
          item.snoozedUntil && new Date(item.snoozedUntil).getTime() > now.getTime(),
        );
        return Object.assign({}, item, {
          mrp: item.mrp ?? null,
          discountPercent: calculateCatalogDiscountPercent(
            item.basePrice,
            item.mrp ?? item.compareAtPrice,
          ),
          brandName: item.brandName ?? null,
          unitLabel: item.unitLabel ?? null,
          shelfLifeDays: item.shelfLifeDays ?? null,
          countryOfOrigin: item.countryOfOrigin ?? null,
          snoozedUntil: item.snoozedUntil ?? null,
          isCombo: Boolean(item.isCombo),
          comboItems: Array.isArray(item.comboItems) ? item.comboItems : [],
          isVegetarian: foodDetail ? foodDetail.isVegetarian : null,
          isVegan: foodDetail ? (foodDetail.isVegan ?? false) : null,
          spiceLevel: foodDetail ? (foodDetail.spiceLevel ?? null) : null,
          calories: foodDetail ? (foodDetail.calories ?? null) : null,
          preparationTimeMinutes: foodDetail ? (foodDetail.preparationTimeMinutes ?? null) : null,
          allergens: foodDetail && Array.isArray(foodDetail.allergens) ? foodDetail.allergens : [],
          ingredients:
            foodDetail && Array.isArray(foodDetail.ingredients) ? foodDetail.ingredients : [],
          modifierGroups: modifierGroupsByItemId.get(item.id) ?? [],
          ratingAverage: item.ratingAverage ?? 0,
          ratingCount: item.ratingCount ?? 0,
          stockAvailable,
          isAvailable:
            item.isAvailable && !isSnoozed && (!hasInventory || (stockAvailable ?? 0) > 0),
          variants: itemVariants,
          images: images.filter((image) => image.catalogItemId === item.id),
          sectionName:
            activeMenuEntry?.sectionName ??
            menuRows.find((menuItem) => menuItem.catalogItemId === item.id)?.sectionName ??
            item.categoryName ??
            'Other',
        });
      }),
    };
  }

  async getItemById(itemId: string) {
    const db = getDb();
    const [row] = await db
      .select({
        id: catalogItems.id,
        storeId: catalogItems.storeId,
        categoryId: catalogItems.categoryId,
        name: catalogItems.name,
        slug: catalogItems.slug,
        description: catalogItems.description,
        itemType: catalogItems.itemType,
        basePrice: catalogItems.basePrice,
        compareAtPrice: catalogItems.compareAtPrice,
        mrp: catalogItems.mrp,
        brandName: catalogItems.brandName,
        unitLabel: catalogItems.unitLabel,
        shelfLifeDays: catalogItems.shelfLifeDays,
        countryOfOrigin: catalogItems.countryOfOrigin,
        sku: catalogItems.sku,
        currency: catalogItems.currency,
        isAvailable: catalogItems.isAvailable,
        snoozedUntil: catalogItems.snoozedUntil,
        isFeatured: catalogItems.isFeatured,
        isCombo: catalogItems.isCombo,
        comboItems: catalogItems.comboItems,
        quantityOnHand: inventory.quantityOnHand,
      })
      .from(catalogItems)
      .leftJoin(
        inventory,
        and(eq(inventory.catalogItemId, catalogItems.id), isNull(inventory.variantId)),
      )
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);
    if (!row) {
      throw new NotFoundException('Catalog item not found');
    }

    const [variants, images, inventoryRows, foodDetails, categoryRows] = await Promise.all([
      db.select().from(productVariants).where(eq(productVariants.catalogItemId, itemId)),
      db
        .select()
        .from(productImages)
        .where(eq(productImages.catalogItemId, itemId))
        .orderBy(asc(productImages.sortOrder)),
      db
        .select({
          variantId: inventory.variantId,
          quantityOnHand: inventory.quantityOnHand,
          reservedQuantity: inventory.reservedQuantity,
        })
        .from(inventory)
        .where(eq(inventory.catalogItemId, itemId)),
      db.select().from(foodItemDetails).where(eq(foodItemDetails.catalogItemId, itemId)),
      row.categoryId
        ? db.select().from(catalogCategories).where(eq(catalogCategories.id, row.categoryId))
        : Promise.resolve([]),
    ]);
    const foodDetail = foodDetails[0] ?? null;
    const category = categoryRows[0] ?? null;

    const stockAvailable =
      inventoryRows.length > 0
        ? inventoryRows.reduce(
            (sum, inventoryRow) =>
              sum +
              Math.max(
                0,
                Number(inventoryRow.quantityOnHand) - Number(inventoryRow.reservedQuantity ?? 0),
              ),
            0,
          )
        : null;
    const itemVariants = variants.map((variant) => {
      const variantInventory = inventoryRows.filter((inventoryRow) => {
        return inventoryRow.variantId === variant.id;
      });
      const variantDiscount = calculateCatalogDiscountPercent(variant.price, variant.mrp);
      if (variantInventory.length === 0) {
        return Object.assign({}, variant, { discountPercent: variantDiscount });
      }
      const variantStock = variantInventory.reduce(
        (sum, inventoryRow) =>
          sum +
          Math.max(
            0,
            Number(inventoryRow.quantityOnHand) - Number(inventoryRow.reservedQuantity ?? 0),
          ),
        0,
      );
      return Object.assign({}, variant, {
        discountPercent: variantDiscount,
        isAvailable: variant.isAvailable && variantStock > 0,
      });
    });

    return {
      ...row,
      categoryId: row.categoryId ?? null,
      categoryName: category?.name ?? null,
      compareAtPrice: row.compareAtPrice ?? null,
      mrp: row.mrp ?? null,
      discountPercent: calculateCatalogDiscountPercent(
        row.basePrice,
        row.mrp ?? row.compareAtPrice,
      ),
      brandName: row.brandName ?? null,
      unitLabel: row.unitLabel ?? null,
      shelfLifeDays: row.shelfLifeDays ?? null,
      countryOfOrigin: row.countryOfOrigin ?? null,
      snoozedUntil: row.snoozedUntil ?? null,
      rawIsAvailable: row.isAvailable,
      isVegetarian: foodDetail ? foodDetail.isVegetarian : null,
      isVegan: foodDetail ? (foodDetail.isVegan ?? false) : null,
      spiceLevel: foodDetail ? (foodDetail.spiceLevel ?? null) : null,
      calories: foodDetail ? (foodDetail.calories ?? null) : null,
      preparationTimeMinutes: foodDetail ? (foodDetail.preparationTimeMinutes ?? null) : null,
      allergens: foodDetail && Array.isArray(foodDetail.allergens) ? foodDetail.allergens : [],
      ingredients:
        foodDetail && Array.isArray(foodDetail.ingredients) ? foodDetail.ingredients : [],
      isCombo: Boolean(row.isCombo),
      comboItems: Array.isArray(row.comboItems) ? row.comboItems : [],
      stockAvailable,
      isAvailable: row.isAvailable && (stockAvailable === null || stockAvailable > 0),
      imageUrl: images[0]?.url ?? null,
      images,
      variants: itemVariants,
    };
  }

  async createItem(identity: AuthenticatedIdentity, body: z.infer<typeof createCatalogItemSchema>) {
    if (!body.imageUrl?.trim()) {
      throw new BadRequestException('Product image (imageUrl) is required');
    }
    if (body.isCombo && !this.hasMinimumComboUnits(body.comboItems)) {
      throw new BadRequestException('A combo must include at least 2 total items or units');
    }
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);

    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    if (body.categoryId) {
      const [category] = await db
        .select({ id: catalogCategories.id })
        .from(catalogCategories)
        .where(
          and(
            eq(catalogCategories.id, body.categoryId),
            eq(catalogCategories.storeId, store.id),
            eq(catalogCategories.isActive, true),
          ),
        )
        .limit(1);
      if (!category) {
        throw new BadRequestException('Category must belong to the selected store');
      }
    }

    return db.transaction(async (tx) => {
      if (body.comboItems && body.comboItems.length > 0) {
        await this.validateComboItemsForStore(tx, body.storeId, body.comboItems);
      }

      const [item] = await tx
        .insert(catalogItems)
        .values({
          storeId: body.storeId,
          categoryId: body.categoryId ?? null,
          name: body.name,
          slug: `${slugify(body.name)}-${Date.now().toString(36)}`,
          description: body.description ?? null,
          itemType: body.itemType,
          basePrice: toMoneyString(body.basePrice),
          compareAtPrice:
            body.compareAtPrice !== undefined && body.compareAtPrice !== null
              ? toMoneyString(body.compareAtPrice)
              : null,
          mrp: body.mrp !== undefined && body.mrp !== null ? toMoneyString(body.mrp) : null,
          brandName: body.brandName ?? null,
          unitLabel: body.unitLabel ?? null,
          shelfLifeDays: body.shelfLifeDays ?? null,
          countryOfOrigin: body.countryOfOrigin ?? null,
          sku: body.sku ?? null,
          isAvailable: true,
          isCombo: Boolean(body.isCombo),
          comboItems: body.comboItems ?? [],
        })
        .returning();

      if (body.itemType === 'food' || body.itemType === 'home_food') {
        await tx.insert(foodItemDetails).values({
          catalogItemId: item.id,
          preparationTimeMinutes: body.preparationTimeMinutes ?? 20,
          ingredients: body.ingredients ?? [],
          allergens: body.allergens ?? [],
          isVegetarian: body.isVegetarian ?? false,
          isVegan: body.isVegan ?? false,
          spiceLevel: body.spiceLevel ?? null,
          calories: body.calories ?? null,
        });
      }

      const [inv] = await tx
        .insert(inventory)
        .values({
          storeId: body.storeId,
          catalogItemId: item.id,
          quantityOnHand: body.stockQuantity,
          reservedQuantity: 0,
        })
        .returning();

      const uniqueImageUrls = Array.from(
        new Set(
          [body.imageUrl, ...(body.imageUrls ?? [])]
            .map((u) => u.trim())
            .filter(Boolean),
        ),
      );
      await tx.insert(productImages).values(
        uniqueImageUrls.map((url, idx) => ({
          catalogItemId: item.id,
          url,
          altText: body.name,
          sortOrder: idx,
        })),
      );

      return { item, inventory: inv };
    });
  }

  async updateInventory(
    identity: AuthenticatedIdentity,
    itemId: string,
    body: UpdateInventoryPayload,
  ) {
    const db = getDb();
    const [item] = await db.select().from(catalogItems).where(eq(catalogItems.id, itemId)).limit(1);

    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, item.storeId)).limit(1);

    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'inventory:manage', {
      storeId: store.id,
      brandId: store.brandId,
    });

    return db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(inventory)
        .where(and(eq(inventory.catalogItemId, itemId), isNull(inventory.variantId)))
        .limit(1);

      if (!inv) {
        throw new NotFoundException('Inventory record not found');
      }

      const [updated] = await tx
        .update(inventory)
        .set({
          quantityOnHand: sql`GREATEST(0, ${inventory.quantityOnHand} + ${body.delta})`,
        })
        .where(eq(inventory.id, inv.id))
        .returning();

      await tx.insert(inventoryMovements).values({
        inventoryId: inv.id,
        delta: body.delta,
        reason: body.reason,
      });

      if (inv.quantityOnHand <= 0 && updated.quantityOnHand > 0) {
        await this.triggerRestockAlertsInTx(tx, item.id, item.name, item.storeId);
      }

      return updated;
    });
  }

  private async triggerRestockAlertsInTx(
    tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
    catalogItemId: string,
    itemName: string,
    _storeId: string,
  ): Promise<number> {
    const pendingAlerts = await tx
      .select({ id: stockAlerts.id, userId: stockAlerts.userId })
      .from(stockAlerts)
      .where(and(eq(stockAlerts.catalogItemId, catalogItemId), isNull(stockAlerts.notifiedAt)));

    if (pendingAlerts.length === 0) {
      return 0;
    }

    const now = new Date();
    await tx
      .update(stockAlerts)
      .set({ notifiedAt: now })
      .where(
        inArray(
          stockAlerts.id,
          pendingAlerts.map((alert) => alert.id),
        ),
      );

    await tx.insert(inAppNotifications).values(
      pendingAlerts.map((alert) => ({
        userId: alert.userId,
        appId: 'customer',
        title: `${itemName} is back in stock`,
        body: 'An item you asked to be notified about is available again.',
        eventType: 'catalog.restock_alert',
      })),
    );

    return pendingAlerts.length;
  }

  async subscribeRestockAlert(identity: AuthenticatedIdentity, itemId: string) {
    const db = getDb();
    const [item] = await db
      .select({
        id: catalogItems.id,
        storeId: catalogItems.storeId,
        name: catalogItems.name,
      })
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);

    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [alert] = await db
      .insert(stockAlerts)
      .values({
        userId: identity.userId,
        catalogItemId: item.id,
        storeId: item.storeId,
        notifiedAt: null,
      })
      .onConflictDoUpdate({
        target: [stockAlerts.userId, stockAlerts.catalogItemId],
        set: { notifiedAt: null },
      })
      .returning();

    return { subscribed: true, alert };
  }

  async listStoreInventory(identity: AuthenticatedIdentity, storeId: string) {
    const db = getDb();
    const [store] = await db
      .select()
      .from(stores)
      .where(and(eq(stores.id, storeId), isNull(stores.deletedAt)))
      .limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'inventory:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    const rows = await db
      .select({
        id: catalogItems.id,
        storeId: catalogItems.storeId,
        name: catalogItems.name,
        description: catalogItems.description,
        sku: catalogItems.sku,
        itemType: catalogItems.itemType,
        basePrice: catalogItems.basePrice,
        compareAtPrice: catalogItems.compareAtPrice,
        mrp: catalogItems.mrp,
        brandName: catalogItems.brandName,
        unitLabel: catalogItems.unitLabel,
        shelfLifeDays: catalogItems.shelfLifeDays,
        countryOfOrigin: catalogItems.countryOfOrigin,
        currency: catalogItems.currency,
        isAvailable: catalogItems.isAvailable,
        snoozedUntil: catalogItems.snoozedUntil,
        isCombo: catalogItems.isCombo,
        comboItems: catalogItems.comboItems,
        quantityOnHand: inventory.quantityOnHand,
        reservedQuantity: inventory.reservedQuantity,
      })
      .from(catalogItems)
      .leftJoin(
        inventory,
        and(eq(inventory.catalogItemId, catalogItems.id), isNull(inventory.variantId)),
      )
      .where(and(eq(catalogItems.storeId, storeId), isNull(catalogItems.deletedAt)))
      .orderBy(asc(catalogItems.name));

    const imagesByItem = await this.loadImagesByItemIds(
      db,
      rows.map((r) => r.id),
    );

    return rows.map((row) => {
      const itemImages = imagesByItem.get(row.id) ?? [];
      return Object.assign({}, row, {
        quantityOnHand: row.quantityOnHand ?? 0,
        reservedQuantity: row.reservedQuantity ?? 0,
        isCombo: Boolean(row.isCombo),
        comboItems: Array.isArray(row.comboItems) ? row.comboItems : [],
        imageUrl: itemImages[0]?.url ?? null,
        images: itemImages,
        discountPercent: calculateCatalogDiscountPercent(
          row.basePrice,
          row.mrp ?? row.compareAtPrice,
        ),
      });
    });
  }

  async bulkImportItems(
    identity: AuthenticatedIdentity,
    storeId: string,
    body: z.infer<typeof bulkImportCatalogSchema>,
  ) {
    const db = getDb();
    const [store] = await db
      .select()
      .from(stores)
      .where(and(eq(stores.id, storeId), isNull(stores.deletedAt)))
      .limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    return db.transaction(async (tx) => {
      const skus = Array.from(new Set(body.items.map((entry) => entry.sku.trim())));
      const existingItems =
        skus.length > 0
          ? await tx
              .select()
              .from(catalogItems)
              .where(
                and(
                  eq(catalogItems.storeId, storeId),
                  inArray(catalogItems.sku, skus),
                  isNull(catalogItems.deletedAt),
                ),
              )
          : [];
      const existingBySku = new Map(
        existingItems.filter((row) => row.sku).map((row) => [row.sku!, row]),
      );

      let createdCount = 0;
      let updatedCount = 0;
      let restockAlertsTriggered = 0;

      for (const entry of body.items) {
        const sku = entry.sku.trim();
        const existing = existingBySku.get(sku);

        if (existing) {
          // oxlint-disable-next-line eslint/no-await-in-loop
          const [updatedItem] = await tx
            .update(catalogItems)
            .set({
              ...(entry.name !== undefined ? { name: entry.name } : {}),
              ...(entry.description !== undefined ? { description: entry.description } : {}),
              basePrice: toMoneyString(entry.basePrice),
              ...(entry.mrp !== undefined
                ? { mrp: entry.mrp === null ? null : toMoneyString(entry.mrp) }
                : {}),
              ...(entry.unitLabel !== undefined ? { unitLabel: entry.unitLabel } : {}),
              ...(entry.brandName !== undefined ? { brandName: entry.brandName } : {}),
              ...(entry.shelfLifeDays !== undefined ? { shelfLifeDays: entry.shelfLifeDays } : {}),
              ...(entry.countryOfOrigin !== undefined
                ? { countryOfOrigin: entry.countryOfOrigin }
                : {}),
              ...(entry.isAvailable !== undefined ? { isAvailable: entry.isAvailable } : {}),
            })
            .where(eq(catalogItems.id, existing.id))
            .returning();

          if (entry.stockQuantity !== undefined) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            const [inv] = await tx
              .select()
              .from(inventory)
              .where(and(eq(inventory.catalogItemId, existing.id), isNull(inventory.variantId)))
              .limit(1);

            if (inv) {
              const prevQty = inv.quantityOnHand;
              const delta = entry.stockQuantity - prevQty;
              // oxlint-disable-next-line eslint/no-await-in-loop
              await tx
                .update(inventory)
                .set({ quantityOnHand: entry.stockQuantity })
                .where(eq(inventory.id, inv.id));

              if (delta !== 0) {
                // oxlint-disable-next-line eslint/no-await-in-loop
                await tx.insert(inventoryMovements).values({
                  inventoryId: inv.id,
                  delta,
                  reason: delta > 0 ? 'restock' : 'adjustment',
                });
              }

              if (prevQty <= 0 && entry.stockQuantity > 0) {
                // oxlint-disable-next-line eslint/no-await-in-loop
                restockAlertsTriggered += await this.triggerRestockAlertsInTx(
                  tx,
                  existing.id,
                  updatedItem?.name ?? existing.name,
                  store.id,
                );
              }
            } else {
              // oxlint-disable-next-line eslint/no-await-in-loop
              await tx.insert(inventory).values({
                storeId: store.id,
                catalogItemId: existing.id,
                quantityOnHand: entry.stockQuantity,
                reservedQuantity: 0,
              });
            }
          }

          updatedCount += 1;
        } else {
          if (!entry.name?.trim()) {
            throw new BadRequestException(`Name is required for new SKU: ${sku}`);
          }
          // oxlint-disable-next-line eslint/no-await-in-loop
          const [createdItem] = await tx
            .insert(catalogItems)
            .values({
              storeId: store.id,
              name: entry.name.trim(),
              slug: `${slugify(entry.name)}-${Date.now().toString(36)}-${createdCount}`,
              description: entry.description ?? null,
              itemType: entry.itemType ?? 'grocery',
              basePrice: toMoneyString(entry.basePrice),
              mrp: entry.mrp !== undefined && entry.mrp !== null ? toMoneyString(entry.mrp) : null,
              brandName: entry.brandName ?? null,
              unitLabel: entry.unitLabel ?? null,
              shelfLifeDays: entry.shelfLifeDays ?? null,
              countryOfOrigin: entry.countryOfOrigin ?? null,
              sku,
              isAvailable: entry.isAvailable ?? true,
            })
            .returning();

          existingBySku.set(sku, createdItem);

          // oxlint-disable-next-line eslint/no-await-in-loop
          await tx.insert(inventory).values({
            storeId: store.id,
            catalogItemId: createdItem.id,
            quantityOnHand: entry.stockQuantity ?? 0,
            reservedQuantity: 0,
          });

          if (entry.imageUrl?.trim()) {
            // oxlint-disable-next-line eslint/no-await-in-loop
            await tx.insert(productImages).values({
              catalogItemId: createdItem.id,
              url: entry.imageUrl.trim(),
              altText: createdItem.name,
              sortOrder: 0,
            });
          }

          createdCount += 1;
        }
      }

      return {
        createdCount,
        updatedCount,
        totalProcessed: body.items.length,
        restockAlertsTriggered,
      };
    });
  }

  async listStoreCategories(storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(catalogCategories)
      .where(and(eq(catalogCategories.storeId, storeId), eq(catalogCategories.isActive, true)));
  }

  async createCategory(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof createCatalogCategorySchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    if (body.parentId) {
      const [parent] = await db
        .select({ id: catalogCategories.id })
        .from(catalogCategories)
        .where(
          and(
            eq(catalogCategories.id, body.parentId),
            eq(catalogCategories.storeId, store.id),
            eq(catalogCategories.isActive, true),
          ),
        )
        .limit(1);
      if (!parent) {
        throw new BadRequestException('Parent category must belong to the selected store');
      }
    }

    const [created] = await db
      .insert(catalogCategories)
      .values({
        storeId: body.storeId,
        parentId: body.parentId ?? null,
        name: body.name,
        slug: `${slugify(body.name)}-${Date.now().toString(36)}`,
        categoryType: body.categoryType,
        sortOrder: body.sortOrder,
        isActive: body.isActive,
      })
      .returning();

    return created;
  }

  async updateItem(
    identity: AuthenticatedIdentity,
    itemId: string,
    body: z.infer<typeof updateCatalogItemSchema>,
  ) {
    const db = getDb();
    const [item] = await db
      .select()
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);

    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, item.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    const effectiveIsCombo = body.isCombo ?? item.isCombo;
    const effectiveComboItems =
      body.comboItems ?? (Array.isArray(item.comboItems) ? item.comboItems : []);
    if (effectiveIsCombo && !this.hasMinimumComboUnits(effectiveComboItems)) {
      throw new BadRequestException('A combo must include at least 2 total items or units');
    }
    if (body.comboItems && body.comboItems.length > 0) {
      await this.validateComboItemsForStore(db, item.storeId, body.comboItems, itemId);
    }
    if (body.categoryId) {
      const [category] = await db
        .select({ id: catalogCategories.id })
        .from(catalogCategories)
        .where(
          and(
            eq(catalogCategories.id, body.categoryId),
            eq(catalogCategories.storeId, store.id),
            eq(catalogCategories.isActive, true),
          ),
        )
        .limit(1);
      if (!category) {
        throw new BadRequestException('Category must belong to the selected store');
      }
    }

    const itemUpdateSet = {
      ...(body.categoryId !== undefined ? { categoryId: body.categoryId } : {}),
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.basePrice !== undefined ? { basePrice: toMoneyString(body.basePrice) } : {}),
      ...(body.compareAtPrice !== undefined
        ? {
            compareAtPrice:
              body.compareAtPrice === null ? null : toMoneyString(body.compareAtPrice),
          }
        : {}),
      ...(body.mrp !== undefined
        ? { mrp: body.mrp === null ? null : toMoneyString(body.mrp) }
        : {}),
      ...(body.brandName !== undefined ? { brandName: body.brandName } : {}),
      ...(body.unitLabel !== undefined ? { unitLabel: body.unitLabel } : {}),
      ...(body.shelfLifeDays !== undefined ? { shelfLifeDays: body.shelfLifeDays } : {}),
      ...(body.countryOfOrigin !== undefined ? { countryOfOrigin: body.countryOfOrigin } : {}),
      ...(body.sku !== undefined ? { sku: body.sku } : {}),
      ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
      ...(body.isFeatured !== undefined ? { isFeatured: body.isFeatured } : {}),
      ...(body.isCombo !== undefined ? { isCombo: body.isCombo } : {}),
      ...(body.comboItems !== undefined ? { comboItems: body.comboItems } : {}),
    };

    const hasFoodUpdate =
      (item.itemType === 'food' || item.itemType === 'home_food') &&
      (body.preparationTimeMinutes !== undefined ||
        body.ingredients !== undefined ||
        body.allergens !== undefined ||
        body.isVegetarian !== undefined ||
        body.isVegan !== undefined ||
        body.spiceLevel !== undefined ||
        body.calories !== undefined);

    if (body.stockQuantity === undefined && !hasFoodUpdate) {
      const [updated] = await db
        .update(catalogItems)
        .set(itemUpdateSet)
        .where(eq(catalogItems.id, itemId))
        .returning();
      return updated;
    }

    return db.transaction(async (tx) => {
      const [updated] = await tx
        .update(catalogItems)
        .set(itemUpdateSet)
        .where(eq(catalogItems.id, itemId))
        .returning();

      if (body.stockQuantity !== undefined) {
        const [existingInv] = await tx
          .select()
          .from(inventory)
          .where(and(eq(inventory.catalogItemId, itemId), isNull(inventory.variantId)))
          .limit(1);

        if (existingInv) {
          const delta = body.stockQuantity - existingInv.quantityOnHand;
          await tx
            .update(inventory)
            .set({ quantityOnHand: body.stockQuantity })
            .where(eq(inventory.id, existingInv.id));
          if (delta !== 0) {
            await tx.insert(inventoryMovements).values({
              inventoryId: existingInv.id,
              delta,
              reason: 'adjustment',
            });
          }
        } else {
          const [createdInv] = await tx
            .insert(inventory)
            .values({
              storeId: item.storeId,
              catalogItemId: item.id,
              quantityOnHand: body.stockQuantity,
              reservedQuantity: 0,
            })
            .returning();
          if (createdInv && body.stockQuantity !== 0) {
            await tx.insert(inventoryMovements).values({
              inventoryId: createdInv.id,
              delta: body.stockQuantity,
              reason: 'restock',
            });
          }
        }
      }

      if (hasFoodUpdate) {
        await tx
          .insert(foodItemDetails)
          .values({
            catalogItemId: item.id,
            preparationTimeMinutes: body.preparationTimeMinutes ?? 20,
            ingredients: body.ingredients ?? [],
            allergens: body.allergens ?? [],
            isVegetarian: body.isVegetarian ?? false,
            isVegan: body.isVegan ?? false,
            spiceLevel: body.spiceLevel ?? null,
            calories: body.calories ?? null,
          })
          .onConflictDoUpdate({
            target: foodItemDetails.catalogItemId,
            set: {
              ...(body.preparationTimeMinutes !== undefined
                ? { preparationTimeMinutes: body.preparationTimeMinutes }
                : {}),
              ...(body.ingredients !== undefined ? { ingredients: body.ingredients } : {}),
              ...(body.allergens !== undefined ? { allergens: body.allergens } : {}),
              ...(body.isVegetarian !== undefined ? { isVegetarian: body.isVegetarian } : {}),
              ...(body.isVegan !== undefined ? { isVegan: body.isVegan } : {}),
              ...(body.spiceLevel !== undefined ? { spiceLevel: body.spiceLevel } : {}),
              ...(body.calories !== undefined ? { calories: body.calories } : {}),
            },
          });
      }

      return updated;
    });
  }

  async deleteItem(identity: AuthenticatedIdentity, itemId: string) {
    const db = getDb();
    const [item] = await db
      .select()
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);

    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, item.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    await db
      .update(catalogItems)
      .set({ deletedAt: new Date(), isAvailable: false })
      .where(eq(catalogItems.id, itemId));

    return { deleted: true };
  }

  async createVariant(
    identity: AuthenticatedIdentity,
    itemId: string,
    body: z.infer<typeof createProductVariantSchema>,
  ) {
    const db = getDb();
    const [item] = await db
      .select()
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);

    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, item.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    return db.transaction(async (tx) => {
      const [variant] = await tx
        .insert(productVariants)
        .values({
          catalogItemId: item.id,
          name: body.name,
          sku: body.sku ?? null,
          price: toMoneyString(body.price),
          mrp: body.mrp !== undefined && body.mrp !== null ? toMoneyString(body.mrp) : null,
          unitLabel: body.unitLabel ?? null,
          attributes: body.attributes,
          isAvailable: body.isAvailable,
        })
        .returning();

      if (body.stockQuantity !== undefined) {
        await tx.insert(inventory).values({
          storeId: item.storeId,
          catalogItemId: item.id,
          variantId: variant.id,
          quantityOnHand: body.stockQuantity,
          reservedQuantity: 0,
        });
      }

      return variant;
    });
  }

  private async applyImageSortOrders(
    tx: Pick<ReturnType<typeof getDb>, 'update'>,
    orderedRows: Array<typeof productImages.$inferSelect>,
    offset = 0,
  ) {
    const updates = orderedRows.map((row, idx) => {
      const nextSortOrder = idx + offset;
      if (row.sortOrder === nextSortOrder) {
        return Promise.resolve(row);
      }
      return tx
        .update(productImages)
        .set({ sortOrder: nextSortOrder })
        .where(eq(productImages.id, row.id))
        .returning()
        .then(([saved]) => saved ?? { ...row, sortOrder: nextSortOrder });
    });
    return Promise.all(updates);
  }

  async addImage(
    identity: AuthenticatedIdentity,
    itemId: string,
    body: z.infer<typeof addProductImageSchema>,
  ) {
    const { db, item } = await this.assertItemCatalogAccess(identity, itemId);

    return db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(productImages)
        .where(eq(productImages.catalogItemId, item.id))
        .orderBy(asc(productImages.sortOrder));

      let targetSortOrder = body.sortOrder;
      if (body.isPrimary) {
        await this.applyImageSortOrders(tx, existing, 1);
        targetSortOrder = 0;
      } else if (body.sortOrder === 0 && existing.length > 0) {
        const maxOrder = existing.reduce((max, row) => Math.max(max, row.sortOrder), -1);
        targetSortOrder = maxOrder + 1;
      }

      const [image] = await tx
        .insert(productImages)
        .values({
          catalogItemId: item.id,
          url: body.url,
          altText: body.altText ?? null,
          sortOrder: targetSortOrder,
        })
        .returning();

      return image;
    });
  }

  async setPrimaryImage(identity: AuthenticatedIdentity, itemId: string, imageId: string) {
    const { db, item } = await this.assertItemCatalogAccess(identity, itemId);

    return db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(productImages)
        .where(eq(productImages.catalogItemId, item.id))
        .orderBy(asc(productImages.sortOrder));

      const target = existing.find((img) => img.id === imageId);
      if (!target) {
        throw new NotFoundException('Product image not found');
      }

      const reordered = [target, ...existing.filter((img) => img.id !== imageId)];
      return this.applyImageSortOrders(tx, reordered, 0);
    });
  }

  async removeImage(identity: AuthenticatedIdentity, itemId: string, imageId: string) {
    const { db, item } = await this.assertItemCatalogAccess(identity, itemId);

    return db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(productImages)
        .where(eq(productImages.catalogItemId, item.id))
        .orderBy(asc(productImages.sortOrder));

      const target = existing.find((img) => img.id === imageId);
      if (!target) {
        throw new NotFoundException('Product image not found');
      }

      await tx.delete(productImages).where(eq(productImages.id, imageId));

      const remaining = existing.filter((img) => img.id !== imageId);
      await this.applyImageSortOrders(tx, remaining, 0);

      const mediaKey = this.extractMediaKeyFromUrl(target.url);
      if (mediaKey) {
        const [stillReferenced] = await tx
          .select({ id: productImages.id })
          .from(productImages)
          .where(like(productImages.url, `%/api/media/${mediaKey}`))
          .limit(1);
        const [storeReferenced] = stillReferenced
          ? [stillReferenced]
          : await tx
              .select({ id: stores.id })
              .from(stores)
              .where(like(stores.coverImageUrl, `%/api/media/${mediaKey}`))
              .limit(1);

        if (!stillReferenced && !storeReferenced) {
          await tx.delete(mediaObjects).where(eq(mediaObjects.key, mediaKey));
        }
      }

      return { deleted: true, remainingCount: remaining.length };
    });
  }

  async listStoreMenus(storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(menus)
      .where(and(eq(menus.storeId, storeId), eq(menus.isActive, true)));
  }

  async createMenu(identity: AuthenticatedIdentity, body: z.infer<typeof createMenuSchema>) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    return db.transaction(async (tx) => {
      const itemIds = Array.from(new Set((body.items ?? []).map((item) => item.catalogItemId)));
      if (itemIds.length > 0) {
        const matchingItems = await tx
          .select({ id: catalogItems.id })
          .from(catalogItems)
          .where(and(inArray(catalogItems.id, itemIds), eq(catalogItems.storeId, store.id)));
        if (matchingItems.length !== itemIds.length) {
          throw new BadRequestException('Every menu item must belong to the selected store');
        }
      }
      const [menu] = await tx
        .insert(menus)
        .values({
          storeId: body.storeId,
          name: body.name,
          description: body.description ?? null,
          availableFrom: body.availableFrom ?? null,
          availableTo: body.availableTo ?? null,
          isActive: body.isActive,
        })
        .returning();

      if (body.items && body.items.length > 0) {
        await tx.insert(menuItems).values(
          body.items.map(
            (mi: { catalogItemId: string; sectionName: string; sortOrder: number }) => ({
              menuId: menu.id,
              catalogItemId: mi.catalogItemId,
              sectionName: mi.sectionName,
              sortOrder: mi.sortOrder,
            }),
          ),
        );
      }

      return menu;
    });
  }

  async listStoreOffers(storeId: string) {
    const db = getDb();
    return db
      .select({
        id: offers.id,
        storeId: offers.storeId,
        code: offers.code,
        title: offers.title,
        discountType: offers.discountType,
        discountValue: offers.discountValue,
        minOrderAmount: offers.minOrderAmount,
        startsAt: offers.startsAt,
        endsAt: offers.endsAt,
        isActive: offers.isActive,
      })
      .from(offers)
      .innerJoin(stores, eq(offers.storeId, stores.id))
      .where(and(eq(offers.storeId, storeId), isNull(stores.deletedAt), eq(offers.isActive, true)));
  }

  async createOffer(identity: AuthenticatedIdentity, body: z.infer<typeof createOfferSchema>) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt <= startsAt) {
      throw new BadRequestException('Offer end time must be after start time');
    }
    if (body.discountType === 'percentage' && body.discountValue > 100) {
      throw new BadRequestException('Percentage discount cannot exceed 100%');
    }

    const [offer] = await db
      .insert(offers)
      .values({
        storeId: body.storeId,
        title: body.title,
        code: body.code ?? null,
        discountType: body.discountType,
        discountValue: toMoneyString(body.discountValue),
        minOrderAmount:
          body.minOrderAmount !== undefined ? toMoneyString(body.minOrderAmount) : null,
        startsAt,
        endsAt,
        isActive: body.isActive,
      })
      .returning();

    return offer;
  }

  async deactivateOffer(identity: AuthenticatedIdentity, offerId: string) {
    const db = getDb();
    const [offer] = await db.select().from(offers).where(eq(offers.id, offerId)).limit(1);
    if (!offer) {
      throw new NotFoundException('Offer not found');
    }
    if (!offer.storeId) {
      throw new NotFoundException('Store not found');
    }
    const [store] = await db.select().from(stores).where(eq(stores.id, offer.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    await db.update(offers).set({ isActive: false }).where(eq(offers.id, offerId));
    return { deactivated: true };
  }

  async listStorePromotions(storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(promotions)
      .where(and(eq(promotions.storeId, storeId), eq(promotions.isActive, true)));
  }

  async createPromotion(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof createPromotionSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    const [promotion] = await db
      .insert(promotions)
      .values({
        storeId: body.storeId,
        headline: body.headline,
        body: body.body,
        bannerImageUrl: body.bannerImageUrl ?? null,
        isActive: body.isActive,
      })
      .returning();

    return promotion;
  }

  async createModifierGroup(
    identity: AuthenticatedIdentity,
    itemId: string,
    body: z.infer<typeof createModifierGroupSchema>,
  ) {
    const db = getDb();
    const [item] = await db
      .select({ id: catalogItems.id, storeId: catalogItems.storeId })
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);
    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, item.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    const minSelect =
      body.selectionType === 'single'
        ? body.isRequired
          ? 1
          : 0
        : body.isRequired
          ? Math.max(1, body.minSelect)
          : body.minSelect;
    const maxSelect = body.selectionType === 'single' ? 1 : Math.max(minSelect, body.maxSelect);

    return db.transaction(async (tx) => {
      const [group] = await tx
        .insert(modifierGroups)
        .values({
          catalogItemId: item.id,
          name: body.name,
          selectionType: body.selectionType,
          isRequired: body.isRequired,
          minSelect,
          maxSelect,
          sortOrder: body.sortOrder,
          isActive: true,
        })
        .returning();

      const insertedOptions = await tx
        .insert(modifierOptions)
        .values(
          body.options.map((opt, idx) => ({
            groupId: group.id,
            name: opt.name,
            priceDelta: toMoneyString(opt.priceDelta),
            isVegetarian: opt.isVegetarian,
            isAvailable: opt.isAvailable,
            isDefault: opt.isDefault,
            sortOrder: opt.sortOrder ?? idx,
          })),
        )
        .returning();

      return Object.assign({}, group, { options: insertedOptions });
    });
  }

  async snoozeItem(
    identity: AuthenticatedIdentity,
    itemId: string,
    body: { duration: '2h' | 'today' | 'permanent' | 'resume' },
  ) {
    const db = getDb();
    const [item] = await db
      .select()
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);
    if (!item) {
      throw new NotFoundException('Catalog item not found');
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, item.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
      allowUnverified: true,
    });

    const now = new Date();
    let updates: Partial<typeof catalogItems.$inferInsert>;
    if (body.duration === '2h') {
      updates = { snoozedUntil: new Date(now.getTime() + 2 * 60 * 60 * 1000) };
    } else if (body.duration === 'today') {
      const endOfDay = new Date(now);
      endOfDay.setHours(23, 59, 59, 999);
      updates = { snoozedUntil: endOfDay };
    } else if (body.duration === 'permanent') {
      updates = { isAvailable: false, snoozedUntil: null };
    } else {
      updates = { isAvailable: true, snoozedUntil: null };
    }

    const [updated] = await db
      .update(catalogItems)
      .set(updates)
      .where(eq(catalogItems.id, itemId))
      .returning();

    return updated;
  }
}
