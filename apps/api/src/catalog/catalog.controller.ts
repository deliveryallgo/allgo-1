import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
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
import type { AuthenticatedIdentity } from '@org/types';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CatalogService } from './catalog.service.js';

const updateInventorySchema = z.object({
  delta: z.number().int(),
  reason: z.enum(['restock', 'adjustment']),
});

const catalogPageQuerySchema = z.object({
  categoryId: z.string().uuid().optional(),
  cursorName: z.string().max(200).optional(),
  cursorId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const catalogSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type UpdateInventoryPayload = z.infer<typeof updateInventorySchema>;

@ApiTags('Catalog')
@Controller('catalog')
export class CatalogController {
  constructor(private readonly service: CatalogService) {}

  @Get('stores/:storeId/items')
  async listStoreItems(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.service.listStoreItems(storeId);
  }

  @Get('stores/:storeId/items/page')
  async listStoreItemsPage(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodValidationPipe(catalogPageQuerySchema))
    query: z.infer<typeof catalogPageQuerySchema>,
  ) {
    return this.service.listStoreItemsPage(storeId, query);
  }

  @Get('stores/:storeId/items/search')
  async searchStoreItems(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodValidationPipe(catalogSearchQuerySchema))
    query: z.infer<typeof catalogSearchQuerySchema>,
  ) {
    return this.service.searchStoreItems(storeId, query.q, query.limit);
  }

  @Get('stores/:storeId/inventory')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async listStoreInventory(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.service.listStoreInventory(identity, storeId);
  }

  @Post('stores/:storeId/bulk-import')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async bulkImportItems(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Body(new ZodValidationPipe(bulkImportCatalogSchema))
    body: z.infer<typeof bulkImportCatalogSchema>,
  ) {
    return this.service.bulkImportItems(identity, storeId, body);
  }

  @Get('stores/:storeId/customer-menu')
  async getCustomerMenu(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.service.getCustomerMenu(storeId);
  }

  @Get('items/:itemId')
  async getItemById(@Param('itemId', ParseUUIDPipe) itemId: string) {
    return this.service.getItemById(itemId);
  }

  @Post('items/:itemId/notify-me')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async subscribeRestockAlert(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.service.subscribeRestockAlert(identity, itemId);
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
    return this.service.createItem(identity, body);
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
    return this.service.updateInventory(identity, itemId, body);
  }

  @Get('stores/:storeId/categories')
  async listStoreCategories(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.service.listStoreCategories(storeId);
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
    return this.service.createCategory(identity, body);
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
    return this.service.updateItem(identity, itemId, body);
  }

  @Patch('items/:itemId/snooze')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async snoozeItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(
      new ZodValidationPipe(z.object({ duration: z.enum(['2h', 'today', 'permanent', 'resume']) })),
    )
    body: { duration: '2h' | 'today' | 'permanent' | 'resume' },
  ) {
    return this.service.snoozeItem(identity, itemId, body);
  }

  @Delete('items/:itemId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async deleteItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.service.deleteItem(identity, itemId);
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
    return this.service.createVariant(identity, itemId, body);
  }

  @Post('items/:itemId/modifier-groups')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async createModifierGroup(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(createModifierGroupSchema))
    body: z.infer<typeof createModifierGroupSchema>,
  ) {
    return this.service.createModifierGroup(identity, itemId, body);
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
    return this.service.addImage(identity, itemId, body);
  }

  @Patch('items/:itemId/images/:imageId/primary')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async setPrimaryImage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.service.setPrimaryImage(identity, itemId, imageId);
  }

  @Delete('items/:itemId/images/:imageId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async removeImage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.service.removeImage(identity, itemId, imageId);
  }

  @Get('stores/:storeId/menus')
  async listStoreMenus(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.service.listStoreMenus(storeId);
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
    return this.service.createMenu(identity, body);
  }

  @Get('stores/:storeId/offers')
  async listStoreOffers(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.service.listStoreOffers(storeId);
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
    return this.service.createOffer(identity, body);
  }

  @Delete('offers/:offerId')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiCookieAuth('allgo.session_token')
  async deactivateOffer(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('offerId', ParseUUIDPipe) offerId: string,
  ) {
    return this.service.deactivateOffer(identity, offerId);
  }

  @Get('stores/:storeId/promotions')
  async listStorePromotions(@Param('storeId', ParseUUIDPipe) storeId: string) {
    return this.service.listStorePromotions(storeId);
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
    return this.service.createPromotion(identity, body);
  }
}
