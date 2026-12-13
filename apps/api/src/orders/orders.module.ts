import { Module } from '@nestjs/common';
import { OrdersController, PaymentsWebhookController } from './orders.controller';
import { WalletModule } from '../wallet/wallet.module';

@Module({
  imports: [WalletModule],
  controllers: [OrdersController, PaymentsWebhookController],
})
export class OrdersModule {}
