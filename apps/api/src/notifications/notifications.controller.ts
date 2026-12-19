import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Sse,
  UseGuards,
  type MessageEvent,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedIdentity } from '@org/types';
import { updateNotificationPreferencesSchema } from '@org/validation';
import { EMPTY, catchError, from, interval, map, merge, type Observable } from 'rxjs';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { RealtimeService } from './realtime.service.js';
import { NotificationsService } from './notifications.service.js';

@ApiTags('Notifications')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  async listMyNotifications(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.notifications.listForUser(identity.userId);
  }

  @Get('preferences')
  async getPreferences(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.notifications.getPreferences(identity.userId);
  }

  @Patch('preferences')
  async updatePreferences(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body() body: unknown,
  ) {
    const parsed = updateNotificationPreferencesSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid notification preferences',
      );
    }
    return this.notifications.updatePreferences(identity.userId, parsed.data);
  }

  @Patch(':id/read')
  async markAsRead(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notifications.markAsRead(identity.userId, id);
  }

  @Patch('read-all')
  async markAllAsRead(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.notifications.markAllAsRead(identity.userId);
  }

  @Sse('stream')
  streamNotifications(
    @CurrentIdentity() identity: AuthenticatedIdentity,
  ): Observable<MessageEvent> {
    const heartbeatMs = Math.max(10_000, Number(process.env['REALTIME_HEARTBEAT_MS'] || 30_000));

    const initialSync$ = from(this.notifications.getUnreadSummary(identity.userId)).pipe(
      map((summary) => ({
        type: 'notifications.sync',
        data: summary,
      })),
      catchError(() => EMPTY),
    );

    const instant$ = this.realtime.streamForUser(identity.userId).pipe(
      map((event) => ({
        type: event.eventType,
        data: event,
      })),
    );

    // Lightweight zero-DB keepalive ping prevents proxy idle disconnects without polling PostgreSQL
    const keepalive$ = interval(heartbeatMs).pipe(
      map(() => ({
        type: 'ping',
        data: { ts: Date.now() },
      })),
    );

    return merge(initialSync$, instant$, keepalive$);
  }
}
