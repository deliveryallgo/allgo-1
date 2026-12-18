import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { APP_IDS } from '@org/constants';
import { MERCHANT_API_BASE, mobileMerchantAuthClient } from './auth';

export type MerchantStreamEntityType = 'order' | 'parcel' | 'ride' | 'laundry';

export interface MerchantStreamEvent {
  id: string;
  entityType: MerchantStreamEntityType;
  entityId: string;
  eventType: string;
  status: string;
  previousStatus: string | null;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export type StreamConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface SubscribeEventsStreamOptions {
  entityTypes?: readonly MerchantStreamEntityType[];
  onEvent: (event: MerchantStreamEvent) => void;
  onStatusChange?: (status: StreamConnectionStatus) => void;
  onReconnect?: () => void;
  onUnauthorized?: () => void;
}

const MAX_BACKOFF_MS = 30_000;
const BASE_BACKOFF_MS = 1_000;
const STALE_WATCHDOG_MS = 65_000;

function parseSseFrames(
  rawChunk: string,
  state: { buffer: string },
  onFrame: (eventName: string, dataText: string) => void,
) {
  state.buffer += rawChunk.replace(/\r\n/g, '\n');

  let delimiterIndex = state.buffer.indexOf('\n\n');
  while (delimiterIndex !== -1) {
    const rawFrame = state.buffer.slice(0, delimiterIndex);
    state.buffer = state.buffer.slice(delimiterIndex + 2);
    delimiterIndex = state.buffer.indexOf('\n\n');

    if (!rawFrame.trim()) {
      continue;
    }

    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of rawFrame.split('\n')) {
      if (line.startsWith(':')) {
        continue;
      }
      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      const value =
        colonIdx === -1
          ? ''
          : line.slice(colonIdx + 1).startsWith(' ')
            ? line.slice(colonIdx + 2)
            : line.slice(colonIdx + 1);

      if (field === 'event') {
        eventName = value || 'message';
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length > 0) {
      onFrame(eventName, dataLines.join('\n'));
    }
  }
}

export function subscribeMerchantEventsStream(options: SubscribeEventsStreamOptions): () => void {
  let closed = false;
  let attempt = 0;
  let hasConnectedOnce = false;
  let activeXhr: XMLHttpRequest | null = null;
  let activeXhrListeners: {
    onProgress: () => void;
    onReadyStateChange: () => void;
    onError: () => void;
  } | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let appState: AppStateStatus | string = AppState.currentState ?? 'active';

  const entityFilter = options.entityTypes ? new Set(options.entityTypes) : null;

  const setStatus = (next: StreamConnectionStatus) => {
    if (!closed) {
      options.onStatusChange?.(next);
    }
  };

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const cleanupRequest = () => {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
    if (activeXhr) {
      const xhr = activeXhr;
      const listeners = activeXhrListeners;
      activeXhr = null;
      activeXhrListeners = null;
      if (listeners) {
        xhr.removeEventListener('progress', listeners.onProgress);
        xhr.removeEventListener('readystatechange', listeners.onReadyStateChange);
        xhr.removeEventListener('error', listeners.onError);
      }
      try {
        xhr.abort();
      } catch {
        // ignore abort failures
      }
    }
  };

  const scheduleReconnect = () => {
    if (closed || appState !== 'active') {
      return;
    }
    cleanupRequest();
    clearTimers();
    setStatus('reconnecting');
    const delay =
      Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt) + Math.floor(Math.random() * 500);
    attempt = Math.min(attempt + 1, 6);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  };

  const resetWatchdog = () => {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
    }
    watchdogTimer = setTimeout(() => {
      scheduleReconnect();
    }, STALE_WATCHDOG_MS);
  };

  const connect = async () => {
    if (closed || appState !== 'active') {
      return;
    }

    cleanupRequest();
    setStatus(attempt > 0 ? 'reconnecting' : 'connecting');

    const isBrowserRuntime =
      'window' in globalThis &&
      'document' in globalThis &&
      typeof (globalThis as { document?: unknown }).document !== 'undefined';

    let cookie: string | null = null;
    if (!isBrowserRuntime) {
      try {
        cookie = await mobileMerchantAuthClient.getCookie();
      } catch {
        cookie = null;
      }
    }
    if (closed || appState !== 'active') {
      return;
    }

    const xhr = new XMLHttpRequest();
    activeXhr = xhr;
    const streamUrl = `${MERCHANT_API_BASE.replace(/\/+$/, '')}/api/events/stream`;
    let processedLength = 0;
    const frameState = { buffer: '' };

    const handleIncomingText = () => {
      if (closed || activeXhr !== xhr) {
        return;
      }
      const text = xhr.responseText ?? '';
      if (text.length <= processedLength) {
        return;
      }
      const chunk = text.slice(processedLength);
      processedLength = text.length;
      resetWatchdog();

      parseSseFrames(chunk, frameState, (eventName, dataText) => {
        if (eventName === 'ping') {
          return;
        }
        if (eventName === 'events.connected') {
          const wasReconnect = hasConnectedOnce;
          hasConnectedOnce = true;
          attempt = 0;
          setStatus('connected');
          if (wasReconnect) {
            options.onReconnect?.();
          }
          return;
        }
        try {
          const parsed = JSON.parse(dataText) as MerchantStreamEvent;
          if (!parsed || typeof parsed !== 'object' || !parsed.entityType) {
            return;
          }
          if (entityFilter && !entityFilter.has(parsed.entityType)) {
            return;
          }
          options.onEvent(parsed);
        } catch {
          // Ignore malformed non-JSON SSE payloads
        }
      });
    };

    xhr.open('GET', streamUrl, true);
    xhr.withCredentials = isBrowserRuntime;
    xhr.setRequestHeader('Accept', 'text/event-stream');
    xhr.setRequestHeader('Cache-Control', 'no-cache');
    xhr.setRequestHeader('x-app-id', APP_IDS.MERCHANT);

    const deviceId = mobileMerchantAuthClient.getDeviceId();
    if (deviceId) {
      xhr.setRequestHeader('x-device-id', deviceId);
    }
    if (cookie) {
      xhr.setRequestHeader('Cookie', cookie);
    }

    const onProgress = () => {
      handleIncomingText();
    };
    const onReadyStateChange = () => {
      if (closed || activeXhr !== xhr) {
        return;
      }
      if (xhr.readyState === XMLHttpRequest.HEADERS_RECEIVED) {
        if (xhr.status === 401 || xhr.status === 403) {
          cleanupRequest();
          setStatus('disconnected');
          options.onUnauthorized?.();
          return;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resetWatchdog();
        }
      }
      if (xhr.readyState === XMLHttpRequest.LOADING) {
        handleIncomingText();
      }
      if (xhr.readyState === XMLHttpRequest.DONE) {
        handleIncomingText();
        if (xhr.status === 401 || xhr.status === 403) {
          cleanupRequest();
          setStatus('disconnected');
          options.onUnauthorized?.();
          return;
        }
        scheduleReconnect();
      }
    };
    activeXhrListeners = { onProgress, onReadyStateChange, onError: scheduleReconnect };
    xhr.addEventListener('progress', onProgress);
    xhr.addEventListener('readystatechange', onReadyStateChange);
    xhr.addEventListener('error', scheduleReconnect);

    resetWatchdog();
    try {
      xhr.send();
    } catch {
      scheduleReconnect();
    }
  };

  const appStateSub = AppState.addEventListener('change', (nextState) => {
    const prev = appState;
    appState = nextState;
    if (nextState !== 'active') {
      clearTimers();
      cleanupRequest();
      setStatus('disconnected');
      return;
    }
    if (prev !== 'active' && nextState === 'active') {
      attempt = 0;
      options.onReconnect?.();
      void connect();
    }
  });

  void connect();

  return () => {
    closed = true;
    appStateSub.remove();
    clearTimers();
    cleanupRequest();
    options.onStatusChange?.('disconnected');
  };
}

export interface UseMerchantEventsStreamOptions {
  enabled?: boolean;
  entityTypes?: readonly MerchantStreamEntityType[];
  onEvent: (event: MerchantStreamEvent) => void;
  onReconnect?: () => void;
}

export function useMerchantEventsStream({
  enabled = true,
  entityTypes,
  onEvent,
  onReconnect,
}: UseMerchantEventsStreamOptions): { status: StreamConnectionStatus } {
  const [status, setStatus] = useState<StreamConnectionStatus>('disconnected');
  const onEventRef = useRef(onEvent);
  const onReconnectRef = useRef(onReconnect);
  onEventRef.current = onEvent;
  onReconnectRef.current = onReconnect;

  const entityKey = entityTypes ? entityTypes.join(',') : '*';

  useEffect(() => {
    if (!enabled) {
      setStatus('disconnected');
      return;
    }
    const parsedTypes =
      entityKey === '*'
        ? undefined
        : (entityKey.split(',').filter(Boolean) as MerchantStreamEntityType[]);

    return subscribeMerchantEventsStream({
      entityTypes: parsedTypes,
      onEvent: (event) => onEventRef.current(event),
      onReconnect: () => onReconnectRef.current?.(),
      onStatusChange: setStatus,
    });
  }, [enabled, entityKey]);

  return { status };
}
