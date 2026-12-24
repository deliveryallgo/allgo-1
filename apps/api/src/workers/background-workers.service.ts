import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { type NotificationChannel } from '@org/constants';
import {
  getDb,
  inAppNotifications,
  sql,
} from '@org/database';
import { dispatchNotification } from '@org/notifications';

const STOCK_REAPER_INTERVAL_MS = 30_000;
const OUTBOX_POLL_INTERVAL_MS = 10_000;
const OUTBOX_BATCH_SIZE = 25;
const OUTBOX_MAX_ATTEMPTS = 5;
const STOCK_REAPER_ADVISORY_LOCK_ID = 7_801_001;

interface OutboxRow {
  id: string;
  user_id: string | null;
  channel: string;
  template_key: string;
  recipient: string;
  title: string | null;
  body: string;
  payload: Record<string, unknown> | null;
  attempts: string;
  processed_at: Date | null;
  created_at: Date;
}

@Injectable()
export class BackgroundWorkersService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(BackgroundWorkersService.name);
  private stockTimer: NodeJS.Timeout | null = null;
  private outboxTimer: NodeJS.Timeout | null = null;
  private stockInFlight: Promise<number> | null = null;
  private outboxInFlight: Promise<{ sent: number; failed: number; retried: number }> | null = null;
  private stopped = false;

  onModuleInit(): void {
    if (process.env['NODE_ENV'] === 'test' || process.env['DISABLE_BACKGROUND_WORKERS'] === 'true') {
      return;
    }

    this.stockTimer = setInterval(() => {
      void this.runExpiredStockReaper();
    }, STOCK_REAPER_INTERVAL_MS);
    this.stockTimer.unref?.();

    this.outboxTimer = setInterval(() => {
      void this.runNotificationOutboxBatch();
    }, OUTBOX_POLL_INTERVAL_MS);
    this.outboxTimer.unref?.();

    this.logger.log(
      `Background workers started (stockReaper=${STOCK_REAPER_INTERVAL_MS}ms, outbox=${OUTBOX_POLL_INTERVAL_MS}ms)`,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.stockTimer) {
      clearInterval(this.stockTimer);
      this.stockTimer = null;
    }
    if (this.outboxTimer) {
      clearInterval(this.outboxTimer);
      this.outboxTimer = null;
    }
    await Promise.allSettled([
      this.stockInFlight ?? Promise.resolve(),
      this.outboxInFlight ?? Promise.resolve(),
    ]);
  }

  async runExpiredStockReaper(): Promise<number> {
    if (this.stopped || this.stockInFlight) return 0;

    const job = (async () => {
      try {
        const db = getDb();
        const released = await db.transaction(async (tx) => {
          const lockRes = await tx.execute(
            sql`SELECT pg_try_advisory_xact_lock(${STOCK_REAPER_ADVISORY_LOCK_ID}) AS locked`,
          );
          const locked = Boolean((lockRes.rows[0] as { locked?: boolean } | undefined)?.locked);
          if (!locked) return 0;

          const res = await tx.execute(sql`SELECT release_expired_stock() AS released_count`);
          return Number((res.rows[0] as { released_count?: number } | undefined)?.released_count ?? 0);
        });

        if (released > 0) {
          this.logger.log(`Released ${released} expired stock reservation(s)`);
        }
        return released;
      } catch (err) {
        this.logger.error(
          `Expired stock reaper failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return 0;
      } finally {
        this.stockInFlight = null;
      }
    })();

    this.stockInFlight = job;
    return job;
  }

  async runNotificationOutboxBatch(): Promise<{ sent: number; failed: number; retried: number }> {
    if (this.stopped || this.outboxInFlight) {
      return { sent: 0, failed: 0, retried: 0 };
    }

    const job = (async () => {
      const summary = { sent: 0, failed: 0, retried: 0 };
      try {
        const db = getDb();
        const rows = await db.transaction(async (tx) => {
          const claimed = await tx.execute(sql`
            WITH next_batch AS (
              SELECT id
              FROM notification_outbox
              WHERE (
                status = 'pending'
                AND (
                  COALESCE(NULLIF(attempts, ''), '0')::int = 0
                  OR COALESCE(processed_at, created_at) <= NOW() - (
                    LEAST(300, 10 * POWER(2, GREATEST(0, COALESCE(NULLIF(attempts, ''), '0')::int - 1)))
                    * INTERVAL '1 second'
                  )
                )
              ) OR (
                status = 'processing'
                AND processed_at < NOW() - INTERVAL '5 minutes'
              )
              ORDER BY created_at ASC
              LIMIT ${OUTBOX_BATCH_SIZE}
              FOR UPDATE SKIP LOCKED
            )
            UPDATE notification_outbox o
            SET status = 'processing',
                processed_at = NOW()
            FROM next_batch
            WHERE o.id = next_batch.id
            RETURNING o.id, o.user_id, o.channel, o.template_key, o.recipient, o.title, o.body, o.payload, o.attempts, o.processed_at, o.created_at
          `);
          return claimed.rows as unknown as OutboxRow[];
        });

        for (const row of rows) {
          if (this.stopped) break;

          const currentAttempts = Number.parseInt(row.attempts || '0', 10) || 0;
          const nextAttempts = currentAttempts + 1;
          try {
            // oxlint-disable-next-line eslint/no-await-in-loop
            await this.dispatchOutboxRow(row);
            // oxlint-disable-next-line eslint/no-await-in-loop
            await db.execute(sql`
              UPDATE notification_outbox
              SET status = 'sent',
                  attempts = ${String(nextAttempts)},
                  processed_at = NOW()
              WHERE id = ${row.id}
            `);
            summary.sent += 1;
          } catch (err) {
            const nextStatus = nextAttempts >= OUTBOX_MAX_ATTEMPTS ? 'failed' : 'pending';
            // oxlint-disable-next-line eslint/no-await-in-loop
            await db.execute(sql`
              UPDATE notification_outbox
              SET status = ${nextStatus},
                  attempts = ${String(nextAttempts)},
                  processed_at = NOW()
              WHERE id = ${row.id}
            `);
            if (nextStatus === 'failed') {
              summary.failed += 1;
            } else {
              summary.retried += 1;
            }
            this.logger.warn(
              `Outbox dispatch failed (id=${row.id}, channel=${row.channel}, attempt=${nextAttempts}/${OUTBOX_MAX_ATTEMPTS}): ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      } catch (err) {
        this.logger.error(
          `Notification outbox worker failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        this.outboxInFlight = null;
      }
      return summary;
    })();

    this.outboxInFlight = job;
    return job;
  }

  private async dispatchOutboxRow(row: OutboxRow): Promise<void> {
    if (row.channel === 'in_app') {
      if (!row.user_id) {
        return;
      }
      const appId =
        typeof row.payload?.['appId'] === 'string' && row.payload['appId'].trim()
          ? row.payload['appId'].trim()
          : 'customer';
      await getDb().insert(inAppNotifications).values({
        userId: row.user_id,
        appId,
        title: row.title ?? row.template_key,
        body: row.body,
        eventType: row.template_key,
      });
      return;
    }

    const result = await dispatchNotification({
      userId: row.user_id ?? undefined,
      channel: row.channel as NotificationChannel,
      recipient: row.recipient,
      templateKey: row.template_key,
      title: row.title ?? undefined,
      body: row.body,
      metadata: row.payload ?? undefined,
    });

    if (!result.delivered && result.status !== 'queued' && result.status !== 'accepted') {
      throw new Error(result.error ?? `Notification delivery failed (${result.status})`);
    }
  }
}
