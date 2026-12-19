import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import { z } from 'zod';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DevicesService } from './devices.service.js';

const registerPushTokenSchema = z.object({
  installationId: z.string().min(4).max(128),
  appId: z.enum(['admin', 'customer', 'merchant', 'driver']),
  platform: z.enum(['web', 'expo', 'fcm', 'apns']),
  token: z.string().min(8).max(512),
});

export type RegisterPushTokenPayload = z.infer<typeof registerPushTokenSchema>;

@ApiTags('Devices')
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
@Controller('devices')
@UseGuards(AuthGuard)
export class DevicesController {
  constructor(private readonly service: DevicesService) {}

  @Get('sessions')
  async listSessions(@CurrentIdentity() identity: AuthenticatedIdentity) {
    const rows = await this.service.listSessions(identity);
    return rows.map((row) => ({
      sessionId: row.sessionId,
      expiresAt: row.expiresAt,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      createdAt: row.createdAt,
      deviceId: row.deviceId,
      deviceName: row.deviceName,
      deviceType: row.deviceType,
      os: row.os,
      browser: row.browser,
      appId: row.appId,
      appVersion: row.appVersion,
      isTrusted: row.isTrusted,
      lastActiveAt: row.lastActiveAt,
      isCurrent: row.sessionId === identity.sessionId,
    }));
  }

  @Delete('sessions/:sessionId')
  async revokeSession(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sessionId') sessionId: string,
  ) {
    return this.service.revokeSession(identity, sessionId);
  }

  @Post('sessions/revoke-others')
  async revokeOtherSessions(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.revokeOtherSessions(identity);
  }

  @Post('push-token')
  async registerPushToken(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body(new ZodValidationPipe(registerPushTokenSchema))
    body: z.infer<typeof registerPushTokenSchema>,
  ) {
    return this.service.registerPushToken(identity, body);
  }

  @Get('security-events')
  async listSecurityEvents(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return this.service.listSecurityEvents(identity);
  }
}
