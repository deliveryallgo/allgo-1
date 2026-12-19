import { Global, Module } from '@nestjs/common';
import { EventBusService } from './event-bus.interface.js';
import { EventsController } from './events.controller.js';
import { EventsService } from './events.service.js';
import { InMemoryEventBusService } from './in-memory-event-bus.service.js';
import { RedisEventBusService } from './redis-event-bus.service.js';

@Global()
@Module({
  controllers: [EventsController],
  providers: [
    {
      provide: EventBusService,
      useFactory: () => {
        const redisUrl = process.env['REDIS_URL'];
        if (redisUrl) {
          const service = new RedisEventBusService(redisUrl);
          service.onModuleInit();
          return service;
        }
        return new InMemoryEventBusService();
      },
    },
    EventsService,
  ],
  exports: [EventBusService, EventsService],
})
export class EventsModule {}
