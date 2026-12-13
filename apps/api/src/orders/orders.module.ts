import { Module } from '@nestjs/common';
import { OrdersController, PaymentsWebhookController } from './orders.controller';
import { ParcelService } from './parcels/parcel.service';
import { PaymentWebhookService } from './payments/payment-webhook.service';
import { OrdersService } from './orders.service';

@Module({
  controllers: [OrdersController, PaymentsWebhookController],
  providers: [OrdersService, ParcelService, PaymentWebhookService],
})
export class OrdersModule {}
