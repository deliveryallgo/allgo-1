import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ORDER_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import {
  createBundleOrderSchema,
  createOrderSchema,
  createRefundSchema,
  createReviewSchema,
  quoteBundleOrderSchema,
  reportOrderIssueSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { OrdersService } from './orders.service.js';

const cancelOrderSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  scope: z.enum(['order', 'bundle']).optional(),
});

const transitionOrderSchema = z.object({
  status: z.enum([
    ORDER_STATUSES.MERCHANT_ACCEPTED,
    ORDER_STATUSES.PREPARING,
    ORDER_STATUSES.READY_FOR_PICKUP,
    ORDER_STATUSES.CANCELLED,
  ]),
  reason: z.string().max(300).optional(),
  estimatedPrepMinutes: z.number().int().min(5).max(180).optional(),
  expectedVersion: z.number().int().positive().optional(),
});

const quoteOrderSchema = z.object({
  storeId: z.string().uuid(),
  addressId: z.string().uuid(),
  offerCode: z.string().trim().max(64).optional(),
  deliveryTip: z.number().min(0).max(500).optional(),
  handlingFee: z.number().min(0).max(500).optional(),
  smallCartFee: z.number().min(0).max(500).optional(),
  substitutionPreference: z.enum(['call_me', 'best_match', 'refund_item']).optional(),
  deliverySlotStart: z.string().datetime().optional(),
  deliverySlotEnd: z.string().datetime().optional(),
  items: z
    .array(
      z.object({
        catalogItemId: z.string().uuid(),
        variantId: z.string().uuid().optional(),
        quantity: z.number().int().min(1).max(50),
      }),
    )
    .min(1)
    .optional(),
});

const groceryCreateOrderSchema = createOrderSchema.extend({
  substitutionPreference: z.enum(['call_me', 'best_match', 'refund_item']).optional(),
  deliverySlotStart: z.string().datetime().optional(),
  deliverySlotEnd: z.string().datetime().optional(),
  handlingFee: z.number().min(0).max(500).optional(),
  smallCartFee: z.number().min(0).max(500).optional(),
});

const substituteOrderItemSchema = z
  .object({
    action: z.enum(['substitute', 'remove']).default('substitute'),
    substituteCatalogItemId: z.string().uuid().optional(),
    substituteVariantId: z.string().uuid().optional(),
    substituteQuantity: z.number().int().min(1).max(50).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'substitute' && !data.substituteCatalogItemId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['substituteCatalogItemId'],
        message: 'substituteCatalogItemId is required when substituting an item',
      });
    }
  });

@ApiTags('Orders')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('orders')
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(private readonly service: OrdersService) { }

  @Post('quote')
  async quoteOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(quoteOrderSchema))
    body: z.infer<typeof quoteOrderSchema>,
  ) {
    return this.service.quoteOrder(identity, body);
  }

  @Post()
  async createOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(groceryCreateOrderSchema))
    body: z.infer<typeof groceryCreateOrderSchema>,
  ) {
    return this.service.createOrder(identity, body);
  }

  @Post('bundle/quote')
  async quoteBundledOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(quoteBundleOrderSchema))
    body: z.infer<typeof quoteBundleOrderSchema>,
  ) {
    return this.service.quoteBundledOrder(identity, body);
  }

  @Post('bundle')
  async createBundledOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createBundleOrderSchema))
    body: z.infer<typeof createBundleOrderSchema>,
  ) {
    return this.service.createBundledOrder(identity, body);
  }

  @Get('mine')
  async listCustomerOrders(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query('limit') limitParam?: string,
    @Query('offset') offsetParam?: string,
  ) {
    return this.service.listCustomerOrders(identity, limitParam, offsetParam);
  }

  @Get('store/:storeId')
  async listStoreOrders(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.service.listStoreOrders(identity, storeId);
  }

  @Get(':orderId')
  async getOrderTrackingDetail(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.service.getOrderTrackingDetail(identity, orderId);
  }

  @Get(':orderId/invoice')
  async getOrderInvoice(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.service.getOrderInvoice(identity, orderId);
  }

  @Post(':orderId/payment/initiate')
  async initiateOrderPayment(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.service.initiateOrderPayment(identity, orderId);
  }

  @Post(':orderId/cancel')
  async cancelCustomerOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(cancelOrderSchema))
    body: z.infer<typeof cancelOrderSchema> = {},
  ) {
    return this.service.cancelCustomerOrder(identity, orderId, body);
  }

  @Patch(':orderId/status')
  async transitionOrderStatus(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(transitionOrderSchema))
    body: z.infer<typeof transitionOrderSchema>,
  ) {
    return this.service.transitionOrderStatus(identity, orderId, body);
  }

  @Post(':orderId/refund')
  async refundOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(createRefundSchema))
    body: z.infer<typeof createRefundSchema>,
  ) {
    return this.service.refundOrder(identity, orderId, body);
  }

  @Post(':orderId/review')
  async reviewOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(createReviewSchema))
    body: z.infer<typeof createReviewSchema>,
  ) {
    return this.service.reviewOrder(identity, orderId, body);
  }

  @Post(':orderId/reorder')
  async reorder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.service.reorder(identity, orderId);
  }

  @Post(':orderId/issues')
  async reportOrderIssue(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(reportOrderIssueSchema))
    body: z.infer<typeof reportOrderIssueSchema>,
  ) {
    return this.service.reportOrderIssue(identity, orderId, body);
  }

  @Patch(':orderId/items/:orderItemId/substitute')
  async substituteOrderItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('orderItemId', ParseUUIDPipe) orderItemId: string,
    @Body(new ZodValidationPipe(substituteOrderItemSchema))
    body: z.infer<typeof substituteOrderItemSchema>,
  ) {
    return this.service.substituteOrderItem(identity, orderId, orderItemId, body);
  }
}
