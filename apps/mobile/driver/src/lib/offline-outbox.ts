import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Network from 'expo-network';
import { ApiClientError } from '@org/api-client';
import { mobileDriverApi } from './auth';

export type OutboxEntityType = 'delivery' | 'ride' | 'laundry';
export type OutboxHttpMethod = 'POST' | 'PATCH';

export interface OutboxMutation {
  id: string;
  idempotencyKey: string;
  entityType: OutboxEntityType;
  entityId: string;
  actionLabel: string;
  path: string;
  method: OutboxHttpMethod;
  body: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface ExecuteMutationOptions {
  entityType: OutboxEntityType;
  entityId: string;
  actionLabel: string;
  path: string;
  method?: OutboxHttpMethod;
  body?: unknown;
  idempotencyKey?: string;
}

export type ExecuteMutationResult<T> =
  | { queued: false; data: T; idempotencyKey: string }
  | { queued: true; idempotencyKey: string; error: unknown };

export interface FlushOutboxResult {
  flushed: number;
  remaining: number;
  dropped: number;
}

export interface OfflineOutboxSnapshot {
  pendingCount: number;
  isFlushing: boolean;
  lastFlushResult: FlushOutboxResult | null;
}

interface SqliteDatabaseLike {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: unknown[]): Promise<unknown>;
  getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]>;
}

interface ExpoSqliteModuleLike {
  openDatabaseAsync(databaseName: string): Promise<SqliteDatabaseLike>;
}

interface OutboxRow {
  id: string;
  idempotency_key: string;
  entity_type: OutboxEntityType;
  entity_id: string;
  action_label: string;
  path: string;
  method: OutboxHttpMethod;
  body: string | null;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

const DB_NAME = 'allgo_driver_outbox.db';
const FALLBACK_STORAGE_KEY = 'allgo_driver_offline_outbox_v1';

let sqliteDbPromise: Promise<SqliteDatabaseLike | null> | null = null;
let memoryFallbackQueue: OutboxMutation[] = loadWebFallbackQueue();
let activeFlushPromise: Promise<FlushOutboxResult> | null = null;
let syncStopFn: (() => void) | null = null;

let snapshot: OfflineOutboxSnapshot = {
  pendingCount: memoryFallbackQueue.length,
  isFlushing: false,
  lastFlushResult: null,
};

const listeners = new Set<(state: OfflineOutboxSnapshot) => void>();

function notifyListeners(partial?: Partial<OfflineOutboxSnapshot>) {
  if (partial) {
    snapshot = { ...snapshot, ...partial };
  }
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function generateIdempotencyKey(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadWebFallbackQueue(): OutboxMutation[] {
  if (Platform.OS !== 'web') return [];
  try {
    if (typeof globalThis.localStorage === 'undefined') return [];
    const raw = globalThis.localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OutboxMutation[]) : [];
  } catch {
    return [];
  }
}

function saveWebFallbackQueue(items: OutboxMutation[]): void {
  memoryFallbackQueue = items;
  if (Platform.OS !== 'web') return;
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignore quota or storage restriction errors
  }
}

async function getSqliteDatabase(): Promise<SqliteDatabaseLike | null> {
  if (Platform.OS === 'web') {
    return null;
  }
  if (sqliteDbPromise) {
    return sqliteDbPromise;
  }
  sqliteDbPromise = (async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sqlite = require('expo-sqlite') as ExpoSqliteModuleLike | undefined;
      if (!sqlite || typeof sqlite.openDatabaseAsync !== 'function') {
        return null;
      }
      const db = await sqlite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS offline_outbox (
          id TEXT PRIMARY KEY NOT NULL,
          idempotency_key TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          action_label TEXT NOT NULL,
          path TEXT NOT NULL,
          method TEXT NOT NULL,
          body TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL
        );
      `);
      return db;
    } catch {
      return null;
    }
  })();
  return sqliteDbPromise;
}

function mapRowToMutation(row: OutboxRow): OutboxMutation {
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actionLabel: row.action_label,
    path: row.path,
    method: row.method,
    body: row.body,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

export async function listPendingOutboxMutations(): Promise<OutboxMutation[]> {
  const db = await getSqliteDatabase();
  if (!db) {
    return [...memoryFallbackQueue];
  }
  const rows = await db.getAllAsync<OutboxRow>(
    'SELECT id, idempotency_key, entity_type, entity_id, action_label, path, method, body, attempts, last_error, created_at FROM offline_outbox ORDER BY created_at ASC',
  );
  return rows.map(mapRowToMutation);
}

async function enqueueOutboxMutation(mutation: OutboxMutation): Promise<void> {
  const db = await getSqliteDatabase();
  if (!db) {
    saveWebFallbackQueue([...memoryFallbackQueue, mutation]);
    notifyListeners({ pendingCount: memoryFallbackQueue.length });
    return;
  }
  await db.runAsync(
    `INSERT OR REPLACE INTO offline_outbox (
      id, idempotency_key, entity_type, entity_id, action_label, path, method, body, attempts, last_error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    mutation.id,
    mutation.idempotencyKey,
    mutation.entityType,
    mutation.entityId,
    mutation.actionLabel,
    mutation.path,
    mutation.method,
    mutation.body,
    mutation.attempts,
    mutation.lastError,
    mutation.createdAt,
  );
  const all = await listPendingOutboxMutations();
  notifyListeners({ pendingCount: all.length });
}

async function removeOutboxMutation(id: string): Promise<void> {
  const db = await getSqliteDatabase();
  if (!db) {
    saveWebFallbackQueue(memoryFallbackQueue.filter((item) => item.id !== id));
    return;
  }
  await db.runAsync('DELETE FROM offline_outbox WHERE id = ?', id);
}

async function markOutboxAttemptFailure(
  id: string,
  attempts: number,
  lastError: string,
): Promise<void> {
  const db = await getSqliteDatabase();
  if (!db) {
    const updatedQueue: OutboxMutation[] = [];
    for (const item of memoryFallbackQueue) {
      updatedQueue.push(item.id === id ? { ...item, attempts, lastError } : item);
    }
    saveWebFallbackQueue(updatedQueue);
    return;
  }
  await db.runAsync(
    'UPDATE offline_outbox SET attempts = ?, last_error = ? WHERE id = ?',
    attempts,
    lastError,
    id,
  );
}

export function isNetworkOrTransientError(err: unknown): boolean {
  if (err instanceof ApiClientError) {
    return err.statusCode === 408 || err.statusCode === 429 || err.statusCode >= 500;
  }
  if (typeof err === 'object' && err !== null && 'statusCode' in err) {
    const code = (err as { statusCode?: unknown }).statusCode;
    if (typeof code === 'number') {
      return code === 408 || code === 429 || code >= 500;
    }
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      err.name === 'TypeError' ||
      msg.includes('network') ||
      msg.includes('failed to fetch') ||
      msg.includes('timed out') ||
      msg.includes('timeout') ||
      msg.includes('offline') ||
      msg.includes('connection')
    );
  }
  return true;
}

export async function executeOrQueueMutation<T = unknown>(
  options: ExecuteMutationOptions,
): Promise<ExecuteMutationResult<T>> {
  const method = options.method ?? 'POST';
  const idempotencyKey = options.idempotencyKey ?? generateIdempotencyKey();
  const serializedBody = options.body !== undefined ? JSON.stringify(options.body) : undefined;

  try {
    const data = await mobileDriverApi.request<T>(options.path, {
      method,
      body: serializedBody,
      headers: {
        'x-idempotency-key': idempotencyKey,
      },
    });
    return { queued: false, data, idempotencyKey };
  } catch (err) {
    if (!isNetworkOrTransientError(err)) {
      throw err;
    }

    const mutation: OutboxMutation = {
      id: generateIdempotencyKey(),
      idempotencyKey,
      entityType: options.entityType,
      entityId: options.entityId,
      actionLabel: options.actionLabel,
      path: options.path,
      method,
      body: serializedBody ?? null,
      attempts: 1,
      lastError: err instanceof Error ? err.message : 'Network unavailable',
      createdAt: new Date().toISOString(),
    };
    await enqueueOutboxMutation(mutation);
    return { queued: true, idempotencyKey, error: err };
  }
}

async function isDeviceOnline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    if (state.isConnected === false) return false;
    if (state.isInternetReachable === false) return false;
    return true;
  } catch {
    return typeof navigator !== 'undefined' && 'onLine' in navigator
      ? Boolean(navigator.onLine)
      : true;
  }
}

export async function flushOutbox(): Promise<FlushOutboxResult> {
  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  activeFlushPromise = (async () => {
    const pending = await listPendingOutboxMutations();
    notifyListeners({ pendingCount: pending.length, isFlushing: pending.length > 0 });

    if (pending.length === 0) {
      return { flushed: 0, remaining: 0, dropped: 0 };
    }

    const online = await isDeviceOnline();
    if (!online) {
      notifyListeners({ pendingCount: pending.length, isFlushing: false });
      return { flushed: 0, remaining: pending.length, dropped: 0 };
    }

    let flushed = 0;
    let dropped = 0;

    const processNext = async (index: number): Promise<void> => {
      const item = pending[index];
      if (!item) {
        return;
      }
      try {
        await mobileDriverApi.request(item.path, {
          method: item.method,
          body: item.body ?? undefined,
          headers: {
            'x-idempotency-key': item.idempotencyKey,
          },
        });
        await removeOutboxMutation(item.id);
        flushed += 1;
      } catch (err) {
        if (!isNetworkOrTransientError(err)) {
          // Permanent 4xx state/validation rejection: discard so subsequent queued transitions aren't blocked.
          await removeOutboxMutation(item.id);
          dropped += 1;
          await processNext(index + 1);
          return;
        }
        const message = err instanceof Error ? err.message : 'Replay failed';
        await markOutboxAttemptFailure(item.id, item.attempts + 1, message);
        return;
      }
      await processNext(index + 1);
    };

    await processNext(0);

    const remainingList = await listPendingOutboxMutations();
    const result: FlushOutboxResult = {
      flushed,
      remaining: remainingList.length,
      dropped,
    };
    notifyListeners({
      pendingCount: remainingList.length,
      isFlushing: false,
      lastFlushResult: result,
    });
    return result;
  })().finally(() => {
    activeFlushPromise = null;
  });

  return activeFlushPromise;
}

function handleWindowOnline(): void {
  void flushOutbox();
}

export function startOutboxSync(): () => void {
  if (syncStopFn) {
    return syncStopFn;
  }

  void listPendingOutboxMutations().then((items) => {
    notifyListeners({ pendingCount: items.length });
    if (items.length > 0) {
      void flushOutbox();
    }
    return undefined;
  });

  let networkSub: { remove(): void } | null = null;
  try {
    networkSub = Network.addNetworkStateListener((state) => {
      if (state.isConnected !== false && state.isInternetReachable !== false) {
        void flushOutbox();
      }
    });
  } catch {
    // Ignore listener setup error on unsupported environments
  }

  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      void flushOutbox();
    }
  });

  const browserWindow = (
    globalThis as typeof globalThis & {
      window?: {
        addEventListener?: (type: string, listener: () => void) => void;
        removeEventListener?: (type: string, listener: () => void) => void;
      };
    }
  ).window;
  if (Platform.OS === 'web' && browserWindow?.addEventListener) {
    browserWindow.addEventListener('online', handleWindowOnline);
  }

  syncStopFn = () => {
    networkSub?.remove();
    appStateSub.remove();
    if (Platform.OS === 'web' && browserWindow?.removeEventListener) {
      browserWindow.removeEventListener('online', handleWindowOnline);
    }
    syncStopFn = null;
  };

  return syncStopFn;
}

export function subscribeOutboxStatus(
  listener: (state: OfflineOutboxSnapshot) => void,
): () => void {
  listeners.add(listener);
  listener(snapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function useOfflineOutboxStatus(): OfflineOutboxSnapshot & {
  flushNow: () => Promise<FlushOutboxResult>;
} {
  const [state, setState] = useState<OfflineOutboxSnapshot>(snapshot);

  useEffect(() => {
    const unsub = subscribeOutboxStatus(setState);
    void listPendingOutboxMutations().then((items) => {
      if (items.length !== snapshot.pendingCount) {
        notifyListeners({ pendingCount: items.length });
      }
      return undefined;
    });
    return unsub;
  }, []);

  return {
    ...state,
    flushNow: flushOutbox,
  };
}
