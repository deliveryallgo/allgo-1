import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Network from 'expo-network';
import * as SQLite from 'expo-sqlite';
import { ApiClientError } from '@org/api-client';
import { mobileMerchantApi } from './auth';

export type OutboxEntityType = 'order' | 'laundry_status' | 'laundry_intake';
export type OutboxItemStatus = 'pending' | 'replaying' | 'failed';

export interface OutboxEntry {
  id: string;
  entityType: OutboxEntityType;
  entityId: string;
  endpoint: string;
  method: 'PATCH' | 'POST';
  payload: string;
  idempotencyKey: string;
  status: OutboxItemStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExecuteOrQueueInput {
  entityType: OutboxEntityType;
  entityId: string;
  endpoint: string;
  method?: 'PATCH' | 'POST';
  body: Record<string, unknown>;
  idempotencyKey?: string;
}

export type ExecuteOrQueueResult<T> =
  { queued: false; data: T } | { queued: true; entry: OutboxEntry };

interface OutboxRow {
  id: string;
  entity_type: OutboxEntityType;
  entity_id: string;
  endpoint: string;
  method: 'PATCH' | 'POST';
  payload: string;
  idempotency_key: string;
  status: OutboxItemStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

const DB_NAME = 'merchant_offline_outbox.db';
const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS outbox_transitions (
    id TEXT PRIMARY KEY NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    method TEXT NOT NULL,
    payload TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`;

let dbPromise: Promise<SQLite.SQLiteDatabase | null> | null = null;
let memoryFallback: OutboxEntry[] = [];
let activeReplayPromise: Promise<number> | null = null;
const changeListeners = new Set<(replayedCount?: number) => void>();

function notifyListeners(replayedCount?: number) {
  for (const listener of changeListeners) {
    listener(replayedCount);
  }
}

function mapRowToEntry(row: OutboxRow): OutboxEntry {
  return {
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    endpoint: row.endpoint,
    method: row.method,
    payload: row.payload,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function generateIdempotencyKey(entityType: OutboxEntityType, entityId: string): string {
  const random =
    typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `merchant-${entityType}-${entityId.slice(0, 8)}-${random}`;
}

function isPermanentClientError(error: unknown): boolean {
  if (error instanceof ApiClientError) {
    return (
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      error.statusCode !== 408 &&
      error.statusCode !== 429
    );
  }
  return false;
}

async function getDatabase(): Promise<SQLite.SQLiteDatabase | null> {
  if (Platform.OS === 'web') {
    return null;
  }
  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        const db = await SQLite.openDatabaseAsync(DB_NAME);
        await db.execAsync(CREATE_TABLE_SQL);
        return db;
      } catch (err) {
        console.warn('SQLite outbox unavailable, using in-memory fallback:', err);
        return null;
      }
    })();
  }
  return dbPromise;
}

async function isDeviceOnline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    if (state.isConnected === false) {
      return false;
    }
    if (state.isInternetReachable === false) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

function sortEntriesByCreatedAt(entries: readonly OutboxEntry[]): OutboxEntry[] {
  const sorted = [...entries];
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    if (!current) continue;
    let j = i - 1;
    while (j >= 0) {
      const prev = sorted[j];
      if (!prev || prev.createdAt.localeCompare(current.createdAt) <= 0) {
        break;
      }
      sorted[j + 1] = prev;
      j -= 1;
    }
    sorted[j + 1] = current;
  }
  return sorted;
}

export async function listOutboxEntries(): Promise<OutboxEntry[]> {
  const db = await getDatabase();
  if (!db) {
    return sortEntriesByCreatedAt(memoryFallback);
  }
  const rows = await db.getAllAsync<OutboxRow>(
    'SELECT * FROM outbox_transitions ORDER BY created_at ASC',
  );
  return rows.map(mapRowToEntry);
}

export async function enqueueOutboxTransition(input: ExecuteOrQueueInput): Promise<OutboxEntry> {
  const now = new Date().toISOString();
  const idempotencyKey =
    input.idempotencyKey ?? generateIdempotencyKey(input.entityType, input.entityId);
  const entry: OutboxEntry = {
    id: idempotencyKey,
    entityType: input.entityType,
    entityId: input.entityId,
    endpoint: input.endpoint,
    method: input.method ?? 'PATCH',
    payload: JSON.stringify(input.body),
    idempotencyKey,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  const db = await getDatabase();
  if (!db) {
    memoryFallback = [...memoryFallback.filter((item) => item.id !== entry.id), entry];
    notifyListeners();
    return entry;
  }

  await db.runAsync(
    `INSERT OR REPLACE INTO outbox_transitions (
      id, entity_type, entity_id, endpoint, method, payload, idempotency_key,
      status, attempts, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.entityType,
      entry.entityId,
      entry.endpoint,
      entry.method,
      entry.payload,
      entry.idempotencyKey,
      entry.status,
      entry.attempts,
      entry.lastError,
      entry.createdAt,
      entry.updatedAt,
    ],
  );
  notifyListeners();
  return entry;
}

export async function removeOutboxEntry(id: string): Promise<void> {
  const db = await getDatabase();
  if (!db) {
    memoryFallback = memoryFallback.filter((item) => item.id !== id);
    notifyListeners();
    return;
  }
  await db.runAsync('DELETE FROM outbox_transitions WHERE id = ?', [id]);
  notifyListeners();
}

export async function retryFailedOutboxEntries(): Promise<number> {
  const now = new Date().toISOString();
  const db = await getDatabase();
  if (!db) {
    memoryFallback = memoryFallback.map((item) =>
      item.status === 'failed' ? { ...item, status: 'pending', updatedAt: now } : item,
    );
  } else {
    await db.runAsync(
      "UPDATE outbox_transitions SET status = 'pending', updated_at = ? WHERE status = 'failed'",
      [now],
    );
  }
  notifyListeners();
  return replayOutbox();
}

export async function clearFailedOutboxEntries(): Promise<void> {
  const db = await getDatabase();
  if (!db) {
    memoryFallback = memoryFallback.filter((item) => item.status !== 'failed');
    notifyListeners();
    return;
  }
  await db.runAsync("DELETE FROM outbox_transitions WHERE status = 'failed'");
  notifyListeners();
}

async function updateEntryFailure(
  id: string,
  status: OutboxItemStatus,
  attempts: number,
  lastError: string,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const db = await getDatabase();
  if (!db) {
    const nextFallback: OutboxEntry[] = [];
    for (const item of memoryFallback) {
      nextFallback.push(
        item.id === id ? { ...item, status, attempts, lastError, updatedAt } : item,
      );
    }
    memoryFallback = nextFallback;
    return;
  }
  await db.runAsync(
    'UPDATE outbox_transitions SET status = ?, attempts = ?, last_error = ?, updated_at = ? WHERE id = ?',
    [status, attempts, lastError, updatedAt, id],
  );
}

export async function replayOutbox(): Promise<number> {
  if (activeReplayPromise) {
    return activeReplayPromise;
  }

  activeReplayPromise = (async () => {
    const online = await isDeviceOnline();
    if (!online) {
      return 0;
    }

    const entries = await listOutboxEntries();
    const pendingEntries = entries.filter((entry) => entry.status === 'pending');
    if (pendingEntries.length === 0) {
      return 0;
    }

    let replayedCount = 0;

    const processNext = async (index: number): Promise<void> => {
      const entry = pendingEntries[index];
      if (!entry) {
        return;
      }
      try {
        await mobileMerchantApi.request(entry.endpoint, {
          method: entry.method,
          body: entry.payload,
          headers: {
            'x-idempotency-key': entry.idempotencyKey,
          },
        });
        await removeOutboxEntry(entry.id);
        replayedCount += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Replay failed';
        if (isPermanentClientError(err)) {
          await updateEntryFailure(entry.id, 'failed', entry.attempts + 1, message);
          notifyListeners();
          await processNext(index + 1);
          return;
        }
        await updateEntryFailure(entry.id, 'pending', entry.attempts + 1, message);
        notifyListeners();
        return;
      }
      await processNext(index + 1);
    };

    await processNext(0);

    if (replayedCount > 0) {
      notifyListeners(replayedCount);
    }
    return replayedCount;
  })().finally(() => {
    activeReplayPromise = null;
  });

  return activeReplayPromise;
}

export async function executeOrQueueTransition<TResponse = unknown>(
  input: ExecuteOrQueueInput,
): Promise<ExecuteOrQueueResult<TResponse>> {
  const idempotencyKey =
    input.idempotencyKey ?? generateIdempotencyKey(input.entityType, input.entityId);
  const online = await isDeviceOnline();
  if (!online) {
    const entry = await enqueueOutboxTransition({ ...input, idempotencyKey });
    return { queued: true, entry };
  }

  try {
    const data = await mobileMerchantApi.request<TResponse>(input.endpoint, {
      method: input.method ?? 'PATCH',
      body: JSON.stringify(input.body),
      headers: {
        'x-idempotency-key': idempotencyKey,
      },
    });
    return { queued: false, data };
  } catch (err) {
    if (isPermanentClientError(err)) {
      throw err;
    }
    const entry = await enqueueOutboxTransition({ ...input, idempotencyKey });
    return { queued: true, entry };
  }
}

export function startOutboxNetworkMonitor(): () => void {
  const networkSub = Network.addNetworkStateListener((state) => {
    if (state.isConnected && state.isInternetReachable !== false) {
      void replayOutbox();
    }
  });

  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      void replayOutbox();
    }
  });

  void replayOutbox();

  return () => {
    networkSub.remove();
    appStateSub.remove();
  };
}

export function useOfflineOutbox(onReplayed?: (count: number) => void) {
  const [entries, setEntries] = useState<OutboxEntry[]>([]);
  const [isReplaying, setIsReplaying] = useState(false);
  const onReplayedRef = useRef(onReplayed);
  onReplayedRef.current = onReplayed;

  const refresh = useCallback(async () => {
    try {
      const next = await listOutboxEntries();
      setEntries(next);
    } catch {
      // ignore transient read errors
    }
  }, []);

  useEffect(() => {
    void refresh();
    const listener = (replayedCount?: number) => {
      void refresh();
      if (typeof replayedCount === 'number' && replayedCount > 0) {
        onReplayedRef.current?.(replayedCount);
      }
    };
    changeListeners.add(listener);
    return () => {
      changeListeners.delete(listener);
    };
  }, [refresh]);

  const replayNow = useCallback(async () => {
    setIsReplaying(true);
    try {
      return await replayOutbox();
    } finally {
      setIsReplaying(false);
      await refresh();
    }
  }, [refresh]);

  const retryFailed = useCallback(async () => {
    setIsReplaying(true);
    try {
      return await retryFailedOutboxEntries();
    } finally {
      setIsReplaying(false);
      await refresh();
    }
  }, [refresh]);

  const dismissEntry = useCallback(
    async (id: string) => {
      await removeOutboxEntry(id);
      await refresh();
    },
    [refresh],
  );

  const clearFailed = useCallback(async () => {
    await clearFailedOutboxEntries();
    await refresh();
  }, [refresh]);

  const pendingCount = entries.filter((item) => item.status === 'pending').length;
  const failedCount = entries.filter((item) => item.status === 'failed').length;

  return {
    entries,
    pendingCount,
    failedCount,
    isReplaying,
    replayNow,
    retryFailed,
    dismissEntry,
    clearFailed,
  };
}
