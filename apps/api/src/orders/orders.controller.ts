import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ORDER_STATUSES } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import {
  addToCartSchema,
  createBundleOrderSchema,
  createOrderSchema,
  createRefundSchema,
  createReviewSchema,
  paymentWebhookSchema,
  quoteBundleOrderSchema,
  updateCartItemSchema,
} from '@org/validation';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ParcelService } from './parcels/parcel.service';
import { createParcelSchema, parcelEstimateSchema } from './parcels/parcel.schema';
import { PaymentWebhookService } from './payments/payment-webhook.service';
import { OrdersService } from './orders.service';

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
});

const quoteOrderSchema = z.object({
  storeId: z.string().uuid(),
  addressId: z.string().uuid(),
  offerCode: z.string().trim().max(64).optional(),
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

@ApiTags('Orders')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller()
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(
    private readonly service: OrdersService,
    private readonly parcelService: ParcelService,
  ) {}

  @Get('cart/mine')
  async listMyCarts(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listMyCarts(identity);
  }

  @Delete('cart/:storeId')
  async clearStoreCart(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.service.clearStoreCart(identity, storeId);
  }

  @Post('orders/quote')
  async quoteOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(quoteOrderSchema))
    body: z.infer<typeof quoteOrderSchema>,
  ) {
    return this.service.quoteOrder(identity, body);
  }

  @Get('cart/:storeId')
  async getCart(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.service.getCart(identity, storeId);
  }

  @Post('cart/items')
  async addToCart(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(addToCartSchema))
    body: z.infer<typeof addToCartSchema>,
  ) {
    return this.service.addToCart(identity, body);
  }

  @Post('orders')
  async createOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createOrderSchema))
    body: z.infer<typeof createOrderSchema>,
  ) {
    return this.service.createOrder(identity, body);
  }

  @Post('orders/bundle/quote')
  async quoteBundledOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(quoteBundleOrderSchema))
    body: z.infer<typeof quoteBundleOrderSchema>,
  ) {
    return this.service.quoteBundledOrder(identity, body);
  }

  @Post('orders/bundle')
  async createBundledOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createBundleOrderSchema))
    body: z.infer<typeof createBundleOrderSchema>,
  ) {
    return this.service.createBundledOrder(identity, body);
  }

  @Get('orders/mine')
  async listCustomerOrders(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query('limit') limitParam?: string,
    @Query('offset') offsetParam?: string,
  ) {
    return this.service.listCustomerOrders(identity, limitParam, offsetParam);
  }

  @Get('orders/:orderId')
  async getOrderTrackingDetail(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.service.getOrderTrackingDetail(identity, orderId);
  }

  @Get('orders/store/:storeId')
  async listStoreOrders(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('storeId', ParseUUIDPipe) storeId: string,
  ) {
    return this.service.listStoreOrders(identity, storeId);
  }

  @Post('orders/:orderId/payment/initiate')
  async initiateOrderPayment(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.service.initiateOrderPayment(identity, orderId);
  }

  @Post('orders/:orderId/cancel')
  async cancelCustomerOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(cancelOrderSchema))
    body: z.infer<typeof cancelOrderSchema> = {},
  ) {
    return this.service.cancelCustomerOrder(identity, orderId, body);
  }

  @Patch('orders/:orderId/status')
  async transitionOrderStatus(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(transitionOrderSchema))
    body: z.infer<typeof transitionOrderSchema>,
  ) {
    return this.service.transitionOrderStatus(identity, orderId, body);
  }

  @Patch('cart/items/:itemId')
  async updateCartItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateCartItemSchema))
    body: z.infer<typeof updateCartItemSchema>,
  ) {
    return this.service.updateCartItem(identity, itemId, body);
  }

  @Delete('cart/items/:itemId')
  async removeCartItem(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.service.removeCartItem(identity, itemId);
  }

  @Post('orders/:orderId/refund')
  async refundOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(createRefundSchema))
    body: z.infer<typeof createRefundSchema>,
  ) {
    return this.service.refundOrder(identity, orderId, body);
  }

  @Post('orders/:orderId/review')
  async reviewOrder(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(createReviewSchema))
    body: z.infer<typeof createReviewSchema>,
  ) {
    return this.service.reviewOrder(identity, orderId, body);
  }

  @Post('parcels/estimate')
  async estimateParcel(
    @Body(new ZodValidationPipe(parcelEstimateSchema))
    body: z.infer<typeof parcelEstimateSchema>,
  ) {
    return this.parcelService.estimateParcel(body);
  }

  @Post('parcels/request')
  async requestParcelDelivery(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(createParcelSchema))
    body: z.infer<typeof createParcelSchema>,
  ) {
    return this.parcelService.requestParcelDelivery(identity, body);
  }

  @Get('parcels/mine')
  async listMyParcels(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.parcelService.listMyParcels(identity);
  }

  @Get('parcels/:id')
  async getParcelById(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.parcelService.getParcelById(identity, id);
  }

  @Post('parcels/:id/cancel')
  async cancelParcel(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.parcelService.cancelParcel(identity, id);
  }
}

@ApiTags('Payments')
@Controller('payments')
@SkipThrottle()
export class PaymentsWebhookController {
  constructor(private readonly service: PaymentWebhookService) {}

  @Post('webhook/:provider')
  async handleWebhook(
    @Param('provider') provider: string,
    @Headers('x-webhook-signature') signature: string | undefined,
    @Req() req: { rawBody?: Buffer },
    @Body(new ZodValidationPipe(paymentWebhookSchema))
    body: z.infer<typeof paymentWebhookSchema>,
  ) {
    return this.service.handleWebhook(provider, signature, req, body);
  }
}
