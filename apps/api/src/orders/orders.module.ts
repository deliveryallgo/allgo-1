import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { CartController } from './cart.controller';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { ParcelsController } from './parcels.controller';
import { ParcelService } from './parcels/parcel.service';
import { PaymentsController } from './payments.controller';
import { PaymentWebhookService } from './payments/payment-webhook.service';

@Module({
  imports: [WalletModule],
  controllers: [OrdersController, CartController, ParcelsController, PaymentsController],
  providers: [OrdersService, ParcelService, PaymentWebhookService],
})
export class OrdersModule {}
