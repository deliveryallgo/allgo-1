import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module.js';
import { LaundryController } from './laundry.controller.js';
import { LaundryService } from './laundry.service.js';

@Module({
  imports: [WalletModule],
  controllers: [LaundryController],
  providers: [LaundryService],
  exports: [LaundryService],
})
export class LaundryModule {}
