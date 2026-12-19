import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { type Observable, Subject } from 'rxjs';
import {
  type DomainStatusEvent,
  EventBusService,
  type PublishStatusEventInput,
} from './event-bus.interface.js';

@Injectable()
export class InMemoryEventBusService extends EventBusService implements OnModuleDestroy {
  private readonly subject = new Subject<DomainStatusEvent>();

  onModuleDestroy(): void {
    this.subject.complete();
  }

  publish(input: PublishStatusEventInput): void {
    this.subject.next({
      ...input,
      id: input.id ?? randomUUID(),
      occurredAt: input.occurredAt ?? new Date().toISOString(),
    });
  }

  stream(): Observable<DomainStatusEvent> {
    return this.subject.asObservable();
  }
}
