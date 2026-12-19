import { Injectable, NotFoundException } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  getDb,
  inAppNotifications,
  sql,
  userNotificationPreferences,
} from '@org/database';
import type { NotificationPreferences } from '@org/types';

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  pushEnabled: true,
  orderUpdates: true,
  promotions: true,
  securityAlerts: true,
};

export async function fetchUnreadNotificationSummary(db: ReturnType<typeof getDb>, userId: string) {
  const whereClause = and(
    eq(inAppNotifications.userId, userId),
    eq(inAppNotifications.isRead, false),
  );
  const [items, countRows] = await Promise.all([
    db
      .select()
      .from(inAppNotifications)
      .where(whereClause)
      .orderBy(desc(inAppNotifications.createdAt))
      .limit(10),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(inAppNotifications)
      .where(whereClause),
  ]);
  return {
    unreadCount: countRows[0]?.total ?? items.length,
    items,
  };
}

@Injectable()
export class NotificationsService {
  async listForUser(userId: string) {
    return getDb()
      .select()
      .from(inAppNotifications)
      .where(eq(inAppNotifications.userId, userId))
      .orderBy(desc(inAppNotifications.createdAt))
      .limit(50);
  }

  async markAsRead(userId: string, id: string) {
    const [updated] = await getDb()
      .update(inAppNotifications)
      .set({ isRead: true })
      .where(and(eq(inAppNotifications.id, id), eq(inAppNotifications.userId, userId)))
      .returning();
    if (!updated) {
      throw new NotFoundException('Notification not found');
    }
    return updated;
  }

  async markAllAsRead(userId: string) {
    const updated = await getDb()
      .update(inAppNotifications)
      .set({ isRead: true })
      .where(and(eq(inAppNotifications.userId, userId), eq(inAppNotifications.isRead, false)))
      .returning({ id: inAppNotifications.id });
    return { updatedCount: updated.length };
  }

  getUnreadSummary(userId: string) {
    return fetchUnreadNotificationSummary(getDb(), userId);
  }

  async getPreferences(userId: string): Promise<NotificationPreferences> {
    const [row] = await getDb()
      .select({
        pushEnabled: userNotificationPreferences.pushEnabled,
        orderUpdates: userNotificationPreferences.orderUpdates,
        promotions: userNotificationPreferences.promotions,
        securityAlerts: userNotificationPreferences.securityAlerts,
      })
      .from(userNotificationPreferences)
      .where(eq(userNotificationPreferences.userId, userId))
      .limit(1);

    return row ?? { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }

  async updatePreferences(
    userId: string,
    patch: Partial<NotificationPreferences>,
  ): Promise<NotificationPreferences> {
    const current = await this.getPreferences(userId);
    const next: NotificationPreferences = {
      pushEnabled: patch.pushEnabled ?? current.pushEnabled,
      orderUpdates: patch.orderUpdates ?? current.orderUpdates,
      promotions: patch.promotions ?? current.promotions,
      securityAlerts: patch.securityAlerts ?? current.securityAlerts,
    };

    const [saved] = await getDb()
      .insert(userNotificationPreferences)
      .values({
        userId,
        ...next,
      })
      .onConflictDoUpdate({
        target: userNotificationPreferences.userId,
        set: {
          ...next,
          updatedAt: new Date(),
        },
      })
      .returning({
        pushEnabled: userNotificationPreferences.pushEnabled,
        orderUpdates: userNotificationPreferences.orderUpdates,
        promotions: userNotificationPreferences.promotions,
        securityAlerts: userNotificationPreferences.securityAlerts,
      });

    return saved ?? next;
  }
}
