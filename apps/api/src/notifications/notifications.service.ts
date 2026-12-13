import { Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, getDb, inAppNotifications, sql } from '@org/database';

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
}
