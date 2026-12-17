import type { Observable } from 'rxjs';

export type EventEntityType = 'order' | 'parcel' | 'ride' | 'laundry';
export type EventAudienceRole = 'customer' | 'driver' | 'merchant' | 'admin';

export interface EventTargetAudience {
  userIds?: string[];
  customerIds?: string[];
  partnerIds?: string[];
  merchantAccountIds?: string[];
  storeIds?: string[];
  roles?: EventAudienceRole[];
  broadcastDrivers?: boolean;
  broadcastAdmins?: boolean;
}

export interface DomainStatusEvent {
  id: string;
  entityType: EventEntityType;
  entityId: string;
  eventType: string;
  status: string;
  previousStatus?: string | null;
  occurredAt: string;
  payload?: Record<string, unknown>;
  audience: EventTargetAudience;
}

export type PublishStatusEventInput = Omit<DomainStatusEvent, 'id' | 'occurredAt'> & {
  id?: string;
  occurredAt?: string;
};

export interface IEventBusService {
  publish(event: PublishStatusEventInput): void;
  stream(): Observable<DomainStatusEvent>;
}

/**
 * Abstract DI token & contract for domain status event broadcasting.
 * Swap InMemoryEventBusService for a Redis Pub/Sub implementation in EventsModule without changing callers.
 */
export abstract class EventBusService implements IEventBusService {
  abstract publish(event: PublishStatusEventInput): void;
  abstract stream(): Observable<DomainStatusEvent>;
}
