import { Module } from '@nestjs/common';
import { MediaController } from './media.controller.js';
import { StorageService } from './storage.service.js';
import { UploadsController } from './uploads.controller.js';
import { UploadsService } from './uploads.service.js';

@Module({
  controllers: [UploadsController, MediaController],
  providers: [StorageService, UploadsService],
  exports: [StorageService],
})
export class UploadsModule {}
