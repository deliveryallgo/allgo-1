import { Injectable, type MessageEvent } from '@nestjs/common';
import { APP_IDS } from '@org/constants';
import type { AuthenticatedIdentity } from '@org/types';
import { filter, interval, map, merge, type Observable, of } from 'rxjs';
import { type DomainStatusEvent, EventBusService } from './event-bus.interface.js';

export interface PublicStatusEventData {
  id: string;
  entityType: DomainStatusEvent['entityType'];
  entityId: string;
  eventType: string;
  status: string;
  previousStatus: string | null;
  occurredAt: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class EventsService {
  private eventSeq = 0;

  constructor(private readonly eventBus: EventBusService) {}

  private nextEventId(prefix: string): string {
    this.eventSeq += 1;
    return `${prefix}-${Date.now()}-${this.eventSeq}`;
  }

  isEventRelevantToIdentity(
    event: DomainStatusEvent,
    identity: AuthenticatedIdentity,
    appHeader?: string,
  ): boolean {
    const { audience } = event;
    if (audience.userIds?.includes(identity.userId)) {
      return true;
    }

    const activeApp = appHeader ?? identity.sessionAppId ?? undefined;

    const matchesAdmin = () => {
      const isAdmin = identity.platformStaff?.status === 'active';
      if (!isAdmin) return false;
      return audience.broadcastAdmins === true || Boolean(audience.roles?.includes('admin'));
    };

    const matchesCustomer = () =>
      Boolean(
        identity.customerProfile && audience.customerIds?.includes(identity.customerProfile.id),
      );

    const matchesDriver = () => {
      if (!identity.mobilityPartner || identity.mobilityPartner.status !== 'active') return false;
      if (audience.partnerIds?.includes(identity.mobilityPartner.id)) {
        return true;
      }
      return (
        audience.broadcastDrivers === true &&
        identity.mobilityPartner.verificationStatus === 'approved'
      );
    };

    const matchesMerchant = () => {
      if (!identity.merchantMemberships.length) return false;
      return identity.merchantMemberships.some((membership) => {
        if (membership.status !== 'active') return false;
        if (membership.storeId) {
          return Boolean(audience.storeIds?.includes(membership.storeId));
        }
        return Boolean(audience.merchantAccountIds?.includes(membership.merchantAccountId));
      });
    };

    if (activeApp === APP_IDS.ADMIN) return matchesAdmin();
    if (activeApp === APP_IDS.CUSTOMER) return matchesCustomer();
    if (activeApp === APP_IDS.DRIVER) return matchesDriver();
    if (activeApp === APP_IDS.MERCHANT) return matchesMerchant();

    return matchesAdmin() || matchesCustomer() || matchesDriver() || matchesMerchant();
  }

  streamForIdentity(identity: AuthenticatedIdentity, appHeader?: string): Observable<MessageEvent> {
    const heartbeatMs = Math.max(10_000, Number(process.env['REALTIME_HEARTBEAT_MS'] || 30_000));

    const connected$: Observable<MessageEvent> = of({
      id: this.nextEventId('connected'),
      type: 'events.connected',
      data: {
        userId: identity.userId,
        appId: appHeader ?? identity.sessionAppId ?? null,
        connectedAt: new Date().toISOString(),
      },
    });

    const live$: Observable<MessageEvent> = this.eventBus.stream().pipe(
      filter((event) => this.isEventRelevantToIdentity(event, identity, appHeader)),
      map((event) => {
        const publicData: PublicStatusEventData = {
          id: event.id,
          entityType: event.entityType,
          entityId: event.entityId,
          eventType: event.eventType,
          status: event.status,
          previousStatus: event.previousStatus ?? null,
          occurredAt: event.occurredAt,
          payload: event.payload ?? {},
        };
        return {
          id: event.id,
          type: event.eventType,
          data: publicData,
        };
      }),
    );

    const keepalive$: Observable<MessageEvent> = interval(heartbeatMs).pipe(
      map(() => ({
        id: this.nextEventId('ping'),
        type: 'ping',
        data: { ts: Date.now() },
      })),
    );

    return merge(connected$, live$, keepalive$);
  }
}
