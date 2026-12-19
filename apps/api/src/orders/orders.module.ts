import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module.js';
import { CartController } from './cart.controller.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { ParcelsController } from './parcels.controller.js';
import { ParcelService } from './parcels/parcel.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentWebhookService } from './payments/payment-webhook.service.js';

@Module({
  imports: [WalletModule],
  controllers: [OrdersController, CartController, ParcelsController, PaymentsController],
  providers: [OrdersService, ParcelService, PaymentWebhookService],
})
export class OrdersModule {}
