import { Global, Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { RealtimeService } from './realtime.service.js';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, RealtimeService],
  exports: [RealtimeService],
})
export class NotificationsModule {}
