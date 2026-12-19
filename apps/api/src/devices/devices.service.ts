import { BadRequestException, NotFoundException, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  deviceSecurityEvents,
  deviceSessions,
  eq,
  getDb,
  ne,
  pushDeviceTokens,
  session,
  userDevices,
} from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import type { RegisterPushTokenPayload } from './devices.controller.js';

@Injectable()
export class DevicesService {
  async listSessions(identity: AuthenticatedIdentity) {
    const db = getDb();
    const rows = await db
      .select({
        sessionId: session.id,
        expiresAt: session.expiresAt,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        createdAt: session.createdAt,
        deviceId: userDevices.id,
        deviceName: userDevices.deviceName,
        deviceType: userDevices.deviceType,
        os: userDevices.os,
        browser: userDevices.browser,
        appId: userDevices.appId,
        appVersion: userDevices.appVersion,
        isTrusted: userDevices.isTrusted,
        lastActiveAt: userDevices.lastActiveAt,
      })
      .from(session)
      .leftJoin(deviceSessions, eq(deviceSessions.sessionId, session.id))
      .leftJoin(userDevices, eq(userDevices.id, deviceSessions.deviceId))
      .where(eq(session.userId, identity.userId))
      .orderBy(desc(session.createdAt))
      .limit(100);

    return rows;
  }

  async revokeSession(identity: AuthenticatedIdentity, sessionId: string) {
    const normalizedSessionId = sessionId?.trim();
    if (!normalizedSessionId || normalizedSessionId.length > 128) {
      throw new BadRequestException('Invalid sessionId');
    }
    const db = getDb();
    const deleted = await db
      .delete(session)
      .where(and(eq(session.id, normalizedSessionId), eq(session.userId, identity.userId)))
      .returning({ id: session.id });

    if (deleted.length === 0) {
      throw new NotFoundException('Session not found');
    }

    await db.insert(deviceSecurityEvents).values({
      userId: identity.userId,
      eventType: 'session_revoked',
      metadata: JSON.stringify({ revokedSessionId: normalizedSessionId }),
    });

    return { revoked: true, sessionId: normalizedSessionId };
  }

  async revokeOtherSessions(identity: AuthenticatedIdentity) {
    const db = getDb();
    const deleted = await db
      .delete(session)
      .where(and(eq(session.userId, identity.userId), ne(session.id, identity.sessionId)))
      .returning({ id: session.id });

    return { revokedCount: deleted.length };
  }

  async registerPushToken(identity: AuthenticatedIdentity, body: RegisterPushTokenPayload) {
    const db = getDb();
    const [device] = await db
      .insert(userDevices)
      .values({
        userId: identity.userId,
        installationId: body.installationId,
        deviceName: `${body.platform} device`,
        deviceType: body.platform === 'web' ? 'web' : 'mobile',
        appId: body.appId,
      })
      .onConflictDoUpdate({
        target: [userDevices.userId, userDevices.installationId, userDevices.appId],
        set: { lastActiveAt: new Date() },
      })
      .returning();

    const [tokenRow] = await db
      .insert(pushDeviceTokens)
      .values({
        deviceId: device.id,
        userId: identity.userId,
        platform: body.platform,
        token: body.token,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: pushDeviceTokens.token,
        set: { deviceId: device.id, userId: identity.userId, isActive: true },
      })
      .returning();

    return tokenRow;
  }

  async listSecurityEvents(identity: AuthenticatedIdentity) {
    const db = getDb();
    return db
      .select()
      .from(deviceSecurityEvents)
      .where(eq(deviceSecurityEvents.userId, identity.userId))
      .orderBy(desc(deviceSecurityEvents.createdAt))
      .limit(50);
  }
}
