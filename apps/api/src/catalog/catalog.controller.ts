import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  and,
  asc,
  catalogCategories,
  catalogItems,
  eq,
  foodItemDetails,
  getDb,
  gte,
  inArray,
  inventory,
  inventoryMovements,
  isNull,
  lte,
  menuItems,
  menus,
  offers,
  or,
  productImages,
  productVariants,
  promotions,
  sql,
  stores,
} from '@org/database';
import { assertMerchantAccess } from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { slugify, toMoneyString } from '@org/utils';
import {
  addProductImageSchema,
  createCatalogCategorySchema,
  createCatalogItemSchema,
  createMenuSchema,
  createOfferSchema,
  createProductVariantSchema,
  createPromotionSchema,
  updateCatalogItemSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';

const updateInventorySchema = z.object({
  delta: z.number().int(),
  reason: z.enum(['restock', 'adjustment']),
});

@ApiTags('Catalog')
@Controller('catalog')
export class CatalogController {
  @Get('stores/:storeId/items')
  async listStoreItems(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const db = getDb();
    return db
      .select({
        id: catalogItems.id,
        storeId: catalogItems.storeId,
        name: catalogItems.name,
        slug: catalogItems.slug,
        description: catalogItems.description,
        itemType: catalogItems.itemType,
        basePrice: catalogItems.basePrice,
        currency: catalogItems.currency,
        isAvailable: catalogItems.isAvailable,
        quantityOnHand: inventory.quantityOnHand,
      })
      .from(catalogItems)
      .leftJoin(inventory, and(eq(inventory.catalogItemId, catalogItems.id), isNull(inventory.variantId)))
      .where(and(eq(catalogItems.storeId, storeId), isNull(catalogItems.deletedAt)));
  }

  @Get('stores/:storeId/customer-menu')
  async getCustomerMenu(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const db = getDb();
    const [store] = await db
      .select({
        id: stores.id,
        name: stores.name,
        isOpen: stores.isOpen,
        coverImageUrl: stores.coverImageUrl,
      })
      .from(stores)
      .where(and(eq(stores.id, storeId), isNull(stores.deletedAt)))
      .limit(1);
    if (!store) throw new NotFoundException('Store not found');
    const now = new Date();
    const [items, categories, offersForStore] = await Promise.all([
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
          currency: catalogItems.currency,
          isAvailable: catalogItems.isAvailable,
          isFeatured: catalogItems.isFeatured,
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
    const ids = items.map((item) => item.id);
    if (!ids.length) {
      return {
        store: { ...store, coverImageUrl: store.coverImageUrl ?? null },
        categories,
        items: [],
        offers: offersForStore,
      };
    }
    const [variants, images, menuRows, inventoryRows] = await Promise.all([
      db
        .select()
        .from(productVariants)
        .where(and(inArray(productVariants.catalogItemId, ids), eq(productVariants.isAvailable, true))),
      db
        .select()
        .from(productImages)
        .where(inArray(productImages.catalogItemId, ids))
        .orderBy(asc(productImages.sortOrder)),
      db
        .select({
          catalogItemId: menuItems.catalogItemId,
          sectionName: menuItems.sectionName,
          sortOrder: menuItems.sortOrder,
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
        .where(inArray(inventory.catalogItemId, ids)),
    ]);

    return {
      store: { ...store, coverImageUrl: store.coverImageUrl ?? null },
      categories,
      offers: offersForStore,
      items: items.map((item) => {
        const itemInvRows = inventoryRows.filter((row) => row.catalogItemId === item.id);
        const hasInventory = itemInvRows.length > 0;
        const stockAvailable = hasInventory
          ? itemInvRows.reduce(
              (sum, row) =>
                sum + Math.max(0, Number(row.quantityOnHand) - Number(row.reservedQuantity ?? 0)),
              0,
            )
          : null;
        const itemVariants = variants
          .filter((variant) => variant.catalogItemId === item.id)
          .map((variant) => {
            const varInvRows = itemInvRows.filter((row) => row.variantId === variant.id);
            if (varInvRows.length === 0) return variant;
            const varStock = varInvRows.reduce(
              (sum, row) =>
                sum + Math.max(0, Number(row.quantityOnHand) - Number(row.reservedQuantity ?? 0)),
              0,
            );
            return Object.assign({}, variant, {
              isAvailable: variant.isAvailable && varStock > 0,
            });
          });
        return Object.assign({}, item, {
          stockAvailable,
          isAvailable: item.isAvailable && (!hasInventory || (stockAvailable ?? 0) > 0),
          variants: itemVariants,
          images: images.filter((image) => image.catalogItemId === item.id),
          sectionName:
            menuRows.find((menuItem) => menuItem.catalogItemId === item.id)?.sectionName ??
            item.categoryName ??
            'Other',
        });
      }),
    };
  }

  @Get('items/:itemId')
  async getItemById(@Param('itemId', ParseUUIDPipe) itemId: string) {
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
        currency: catalogItems.currency,
        isAvailable: catalogItems.isAvailable,
        isFeatured: catalogItems.isFeatured,
      })
      .from(catalogItems)
      .where(and(eq(catalogItems.id, itemId), isNull(catalogItems.deletedAt)))
      .limit(1);
    if (!row) {
      throw new NotFoundException('Catalog item not found');
    }

    const [variants, images, invRows] = await Promise.all([
      db
        .select()
        .from(productVariants)
        .where(and(eq(productVariants.catalogItemId, row.id), eq(productVariants.isAvailable, true))),
      db
        .select()
        .from(productImages)
        .where(eq(productImages.catalogItemId, row.id))
        .orderBy(asc(productImages.sortOrder)),
      db
        .select({
          variantId: inventory.variantId,
          quantityOnHand: inventory.quantityOnHand,
          reservedQuantity: inventory.reservedQuantity,
        })
        .from(inventory)
        .where(eq(inventory.catalogItemId, row.id)),
    ]);

    const hasInventory = invRows.length > 0;
    const stockAvailable = hasInventory
      ? invRows.reduce(
          (sum, inv) =>
            sum + Math.max(0, Number(inv.quantityOnHand) - Number(inv.reservedQuantity ?? 0)),
          0,
        )
      : null;
    const quantityOnHand = hasInventory
      ? invRows.reduce((sum, inv) => sum + Math.max(0, Number(inv.quantityOnHand)), 0)
      : null;

    const resolvedVariants = variants.map((variant) => {
      const varInvRows = invRows.filter((inv) => inv.variantId === variant.id);
      if (varInvRows.length === 0) return variant;
      const varStock = varInvRows.reduce(
        (sum, inv) =>
          sum + Math.max(0, Number(inv.quantityOnHand) - Number(inv.reservedQuantity ?? 0)),
        0,
      );
      return Object.assign({}, variant, {
        isAvailable: variant.isAvailable && varStock > 0,
      });
    });

    return {
      ...row,
      isAvailable: row.isAvailable && (!hasInventory || (stockAvailable ?? 0) > 0),
      stockAvailable,
      quantityOnHand,
      imageUrl: images[0]?.url ?? null,
      images,
      variants: resolvedVariants,
    };
  }

  @Post('items')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createCatalogItemSchema))
    body: z.infer<typeof createCatalogItemSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);

    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
    });

    return db.transaction(async (tx) => {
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
          sku: body.sku ?? null,
          isAvailable: true,
        })
        .returning();

      if (body.itemType === 'food' || body.itemType === 'home_food') {
        await tx.insert(foodItemDetails).values({
          catalogItemId: item.id,
          preparationTimeMinutes: body.preparationTimeMinutes ?? 20,
          ingredients: body.ingredients ?? [],
          allergens: body.allergens ?? [],
          isVegetarian: body.isVegetarian ?? false,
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

      return { item, inventory: inv };
    });
  }

  @Patch('items/:itemId/inventory')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async updateInventory(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateInventorySchema))
    body: z.infer<typeof updateInventorySchema>,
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

      return updated;
    });
  }

  @Get('stores/:storeId/categories')
  async listStoreCategories(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(catalogCategories)
      .where(and(eq(catalogCategories.storeId, storeId), eq(catalogCategories.isActive, true)));
  }

  @Post('categories')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createCategory(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createCatalogCategorySchema))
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
    });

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

  @Patch('items/:itemId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async updateItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateCatalogItemSchema))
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
    });

    const [updated] = await db
      .update(catalogItems)
      .set({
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
        ...(body.sku !== undefined ? { sku: body.sku } : {}),
        ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
        ...(body.isFeatured !== undefined ? { isFeatured: body.isFeatured } : {}),
      })
      .where(eq(catalogItems.id, itemId))
      .returning();

    return updated;
  }

  @Delete('items/:itemId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async deleteItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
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
    });

    await db
      .update(catalogItems)
      .set({ deletedAt: new Date(), isAvailable: false })
      .where(eq(catalogItems.id, itemId));

    return { deleted: true };
  }

  @Post('items/:itemId/variants')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createVariant(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(createProductVariantSchema))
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
    });

    return db.transaction(async (tx) => {
      const [variant] = await tx
        .insert(productVariants)
        .values({
          catalogItemId: item.id,
          name: body.name,
          sku: body.sku ?? null,
          price: toMoneyString(body.price),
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

  @Post('items/:itemId/images')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async addImage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(addProductImageSchema))
    body: z.infer<typeof addProductImageSchema>,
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
    });

    const [image] = await db
      .insert(productImages)
      .values({
        catalogItemId: item.id,
        url: body.url,
        altText: body.altText ?? null,
        sortOrder: body.sortOrder,
      })
      .returning();

    return image;
  }

  @Get('stores/:storeId/menus')
  async listStoreMenus(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(menus)
      .where(and(eq(menus.storeId, storeId), eq(menus.isActive, true)));
  }

  @Post('menus')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createMenu(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createMenuSchema))
    body: z.infer<typeof createMenuSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
    });

    return db.transaction(async (tx) => {
      const [menu] = await tx
        .insert(menus)
        .values({
          storeId: body.storeId,
          name: body.name,
          description: body.description ?? null,
          isActive: body.isActive,
        })
        .returning();

      if (body.items && body.items.length > 0) {
        await tx.insert(menuItems).values(
          body.items.map((mi) => ({
            menuId: menu.id,
            catalogItemId: mi.catalogItemId,
            sectionName: mi.sectionName,
            sortOrder: mi.sortOrder,
          })),
        );
      }

      return menu;
    });
  }

  @Get('stores/:storeId/offers')
  async listStoreOffers(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(offers)
      .where(and(eq(offers.storeId, storeId), eq(offers.scope, 'store'), eq(offers.isActive, true)));
  }

  @Post('offers')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createOffer(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createOfferSchema))
    body: z.infer<typeof createOfferSchema>,
  ) {
    const db = getDb();
    const [store] = await db.select().from(stores).where(eq(stores.id, body.storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }

    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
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
        code: body.code?.toUpperCase() ?? null,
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

  @Delete('offers/:offerId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async deactivateOffer(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    const db = getDb();
    const [offer] = await db.select().from(offers).where(eq(offers.id, offerId)).limit(1);
    if (!offer) {
      throw new NotFoundException('Offer not found');
    }
    if (offer.scope !== 'store') {
      throw new ForbiddenException('Platform coupons are managed by platform administrators');
    }
    if (!offer.storeId) throw new NotFoundException('Offer store not found');
    const storeId = offer.storeId as string;
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      throw new NotFoundException('Store not found');
    }
    assertMerchantAccess(identity, store.merchantAccountId, 'catalog:manage', {
      storeId: store.id,
      brandId: store.brandId,
    });

    await db.update(offers).set({ isActive: false }).where(eq(offers.id, offerId));
    return { deactivated: true };
  }

  @Get('stores/:storeId/promotions')
  async listStorePromotions(@Param('storeId', ParseUUIDPipe) storeId: string) {
    const db = getDb();
    return db
      .select()
      .from(promotions)
      .where(and(eq(promotions.storeId, storeId), eq(promotions.isActive, true)));
  }

  @Post('promotions')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createPromotion(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createPromotionSchema))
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
}
