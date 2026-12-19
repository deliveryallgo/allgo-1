import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module.js';
import { RidesController } from './rides.controller.js';
import { RidesService } from './rides.service.js';

@Module({
  imports: [WalletModule],
  controllers: [RidesController],
  providers: [RidesService],
})
export class RidesModule {}
