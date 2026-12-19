import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { PlatformDataService } from './platform-data.service.js';
import { WalletModule } from '../wallet/wallet.module.js';

@Module({
  imports: [WalletModule],
  controllers: [AdminController],
  providers: [AdminService, PlatformDataService],
})
export class AdminModule {}
