import { AppState, Platform, type AppStateStatus } from 'react-native';
import { APP_IDS } from '@org/constants';
import { mobileDriverAuthClient } from './auth';

export type EventEntityType = 'order' | 'parcel' | 'ride' | 'laundry';

export interface DriverStreamEvent {
  id: string;
  entityType: EventEntityType;
  entityId: string;
  eventType: string;
  status: string;
  previousStatus: string | null;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export type StreamConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export type DriverEventListener = (event: DriverStreamEvent) => void;
export type ConnectionStateListener = (state: StreamConnectionState) => void;

const API_BASE = (
  process.env['EXPO_PUBLIC_API_URL'] || (__DEV__ ? 'http://localhost:3000' : '')
).replace(/\/+$/, '');

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

interface SseFrame {
  id?: string;
  event?: string;
  data: string;
}

function parseSseChunks(buffer: string): { frames: SseFrame[]; remainder: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const frames: SseFrame[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let id: string | undefined;
    let event: string | undefined;
    const dataLines: string[] = [];

    for (const rawLine of block.split('\n')) {
      if (!rawLine || rawLine.startsWith(':')) continue;
      const colonIdx = rawLine.indexOf(':');
      const field = colonIdx === -1 ? rawLine : rawLine.slice(0, colonIdx);
      const value =
        colonIdx === -1
          ? ''
          : rawLine.slice(colonIdx + 1).startsWith(' ')
            ? rawLine.slice(colonIdx + 2)
            : rawLine.slice(colonIdx + 1);

      if (field === 'id') id = value;
      else if (field === 'event') event = value;
      else if (field === 'data') dataLines.push(value);
    }

    if (dataLines.length > 0) {
      frames.push({ id, event, data: dataLines.join('\n') });
    }
  }

  return { frames, remainder };
}

class DriverEventsStreamClient {
  private eventListeners = new Set<DriverEventListener>();
  private stateListeners = new Set<ConnectionStateListener>();
  private state: StreamConnectionState = 'idle';
  private backoffMs = INITIAL_BACKOFF_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private abortCurrent: (() => void) | null = null;
  private running = false;
  private appState: AppStateStatus | string | null | undefined = AppState.currentState;
  private appStateSub: { remove(): void } | null = null;

  subscribe(listener: DriverEventListener): () => void {
    this.eventListeners.add(listener);
    if (this.eventListeners.size === 1) {
      this.start();
    }
    return () => {
      this.eventListeners.delete(listener);
      if (this.eventListeners.size === 0) {
        this.stop();
      }
    };
  }

  subscribeState(listener: ConnectionStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private setState(next: StreamConnectionState) {
    if (this.state === next) return;
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  private start() {
    if (this.running) return;
    this.running = true;
    this.backoffMs = INITIAL_BACKOFF_MS;

    this.appStateSub = AppState.addEventListener('change', (nextState) => {
      const wasActive = this.appState === 'active';
      this.appState = nextState;
      if (!this.running) return;
      if (nextState !== 'active' && wasActive) {
        this.teardownConnection();
        this.setState('idle');
      } else if (nextState === 'active' && !wasActive) {
        this.backoffMs = INITIAL_BACKOFF_MS;
        this.connect();
      }
    });

    if (this.appState === 'active') {
      this.connect();
    }
  }

  private stop() {
    this.running = false;
    this.teardownConnection();
    this.appStateSub?.remove();
    this.appStateSub = null;
    this.setState('idle');
  }

  private teardownConnection() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.abortCurrent) {
      const abort = this.abortCurrent;
      this.abortCurrent = null;
      abort();
    }
  }

  private scheduleReconnect(unauthorized = false) {
    if (!this.running || this.appState !== 'active') return;
    if (unauthorized) {
      this.setState('error');
      return;
    }
    if (this.reconnectTimer) return;

    this.setState('reconnecting');
    const jitter = Math.floor(Math.random() * 400);
    const delay = this.backoffMs + jitter;
    this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.running && this.appState === 'active') {
        this.connect();
      }
    }, delay);
  }

  private handleFrame(frame: SseFrame) {
    if (frame.event === 'events.connected') {
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.setState('connected');
      return;
    }
    if (frame.event === 'ping') {
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.setState('connected');
      return;
    }
    try {
      const parsed = JSON.parse(frame.data) as Partial<DriverStreamEvent>;
      if (!parsed || !parsed.entityType || !parsed.entityId) return;
      const event: DriverStreamEvent = {
        id: parsed.id ?? frame.id ?? `${Date.now()}`,
        entityType: parsed.entityType,
        entityId: parsed.entityId,
        eventType: parsed.eventType ?? frame.event ?? 'status_changed',
        status: parsed.status ?? '',
        previousStatus: parsed.previousStatus ?? null,
        occurredAt: parsed.occurredAt ?? new Date().toISOString(),
        payload: parsed.payload ?? {},
      };
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.setState('connected');
      for (const listener of this.eventListeners) {
        listener(event);
      }
    } catch {
      // Ignore malformed SSE JSON frames
    }
  }

  private connect() {
    if (!this.running || !API_BASE) return;
    this.teardownConnection();
    this.setState('connecting');

    void this.openStream();
  }

  private async openStream() {
    const isBrowserRuntime =
      Platform.OS === 'web' &&
      'window' in globalThis &&
      'document' in globalThis &&
      typeof (globalThis as { document?: unknown }).document !== 'undefined';

    const [cookie, deviceId] = await Promise.all([
      !isBrowserRuntime
        ? mobileDriverAuthClient.getCookie().catch(() => null)
        : Promise.resolve(null),
      mobileDriverAuthClient.getDeviceIdAsync().catch(() => mobileDriverAuthClient.getDeviceId()),
    ]);

    if (!this.running || this.appState !== 'active') return;

    const url = `${API_BASE}/api/events/stream`;
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
      'x-app-id': APP_IDS.DRIVER,
    };
    if (cookie) headers['Cookie'] = cookie;
    if (deviceId) headers['x-device-id'] = deviceId;

    if (typeof fetch === 'function') {
      const controller = new AbortController();
      let aborted = false;
      this.abortCurrent = () => {
        aborted = true;
        controller.abort();
      };

      try {
        const response = await fetch(url, {
          method: 'GET',
          headers,
          signal: controller.signal,
          credentials: isBrowserRuntime || !cookie ? 'include' : 'omit',
        });

        if (response.status === 401 || response.status === 403) {
          this.scheduleReconnect(true);
          return;
        }
        if (!response.ok) {
          this.scheduleReconnect(false);
          return;
        }

        const reader = response.body?.getReader?.();
        if (reader) {
          const decoder = new TextDecoder('utf-8');
          let buffer = '';
          this.setState('connected');
          this.backoffMs = INITIAL_BACKOFF_MS;

          const readNext = async (): Promise<void> => {
            if (aborted || !this.running) {
              return;
            }
            const { value, done } = await reader.read();
            if (done) {
              return;
            }
            if (value) {
              buffer += decoder.decode(value, { stream: true });
              const { frames, remainder } = parseSseChunks(buffer);
              buffer = remainder;
              for (const frame of frames) {
                this.handleFrame(frame);
              }
            }
            await readNext();
          };

          await readNext();
          if (!aborted && this.running) {
            this.scheduleReconnect(false);
          }
          return;
        }
        // If fetch succeeded without ReadableStream (classic RN whatwg-fetch), abort fetch & use XHR progressive stream.
        controller.abort();
      } catch {
        if (aborted || !this.running) return;
        // Fall through to XHR streaming or reconnect
        if (typeof XMLHttpRequest === 'undefined') {
          this.scheduleReconnect(false);
          return;
        }
      }
    }

    this.openXhrStream(url, headers, isBrowserRuntime);
  }

  private openXhrStream(url: string, headers: Record<string, string>, withCredentials: boolean) {
    if (typeof XMLHttpRequest === 'undefined') {
      this.scheduleReconnect(false);
      return;
    }

    const xhr = new XMLHttpRequest();
    let aborted = false;
    let lastOffset = 0;
    let buffer = '';

    this.abortCurrent = () => {
      aborted = true;
      try {
        xhr.abort();
      } catch {
        // ignore
      }
    };

    xhr.open('GET', url, true);
    xhr.withCredentials = withCredentials;
    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value);
    }

    const processProgress = () => {
      if (aborted || !this.running) return;
      const text = xhr.responseText ?? '';
      if (text.length > lastOffset) {
        const delta = text.slice(lastOffset);
        lastOffset = text.length;
        buffer += delta;
        const { frames, remainder } = parseSseChunks(buffer);
        buffer = remainder;
        for (const frame of frames) {
          this.handleFrame(frame);
        }
      }
    };

    xhr.addEventListener('readystatechange', () => {
      if (aborted || !this.running) return;
      if (xhr.readyState === 2) {
        if (xhr.status === 401 || xhr.status === 403) {
          aborted = true;
          xhr.abort();
          this.scheduleReconnect(true);
          return;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          this.backoffMs = INITIAL_BACKOFF_MS;
          this.setState('connected');
        }
      } else if (xhr.readyState === 3) {
        processProgress();
      } else if (xhr.readyState === 4) {
        processProgress();
        if (!aborted && this.running) {
          const unauthorized = xhr.status === 401 || xhr.status === 403;
          this.scheduleReconnect(unauthorized);
        }
      }
    });

    xhr.addEventListener('error', () => {
      if (!aborted && this.running) {
        this.scheduleReconnect(false);
      }
    });

    xhr.send();
  }
}

export const driverEventsStream = new DriverEventsStreamClient();
