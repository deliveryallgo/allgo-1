import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { LaundryController } from './laundry.controller';
import { LaundryService } from './laundry.service';

@Module({
  imports: [WalletModule],
  controllers: [LaundryController],
  providers: [LaundryService],
  exports: [LaundryService],
})
export class LaundryModule {}
