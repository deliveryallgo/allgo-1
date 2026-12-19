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
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { addToCartSchema, updateCartItemSchema } from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { OrdersService } from './orders.service.js';

@ApiTags('Cart')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('cart')
@UseGuards(AuthGuard)
export class CartController {
  constructor(private readonly service: OrdersService) {}

  @Get('mine')
  async listMyCarts(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listMyCarts(identity);
  }

  @Get(':storeId')
  async getCart(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.service.getCart(identity, storeId);
  }

  @Delete(':storeId')
  async clearStoreCart(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.service.clearStoreCart(identity, storeId);
  }

  @Post('items')
  async addToCart(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(addToCartSchema))
    body: z.infer<typeof addToCartSchema>,
  ) {
    return this.service.addToCart(identity, body);
  }

  @Patch('items/:itemId')
  async updateCartItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateCartItemSchema))
    body: z.infer<typeof updateCartItemSchema>,
  ) {
    return this.service.updateCartItem(identity, itemId, body);
  }

  @Delete('items/:itemId')
  async removeCartItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.service.removeCartItem(identity, itemId);
  }
}
