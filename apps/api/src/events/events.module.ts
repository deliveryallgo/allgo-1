import { Global, Module } from '@nestjs/common';
import { EventBusService } from './event-bus.interface';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { InMemoryEventBusService } from './in-memory-event-bus.service';

@Global()
@Module({
  controllers: [EventsController],
  providers: [
    {
      provide: EventBusService,
      useClass: InMemoryEventBusService,
    },
    EventsService,
  ],
  exports: [EventBusService, EventsService],
})
export class EventsModule {}
