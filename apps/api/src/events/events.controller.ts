import { Controller, Headers, Sse, UseGuards, type MessageEvent } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedIdentity } from '@org/types';
import type { Observable } from 'rxjs';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { EventsService } from './events.service.js';

@ApiTags('Events')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('events')
@UseGuards(AuthGuard)
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Sse('stream')
  streamEvents(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Headers('x-app-id') appId?: string,
  ): Observable<MessageEvent> {
    return this.eventsService.streamForIdentity(identity, appId);
  }
}
