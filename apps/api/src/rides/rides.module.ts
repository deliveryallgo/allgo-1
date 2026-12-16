import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module';
import { RidesController } from './rides.controller';
import { RidesService } from './rides.service';

@Module({
  imports: [WalletModule],
  controllers: [RidesController],
  providers: [RidesService],
})
export class RidesModule {}
