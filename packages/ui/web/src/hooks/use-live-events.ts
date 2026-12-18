'use client';

import { useEffect, useRef } from 'react';
import type { AppId } from '@org/constants';

export interface LiveStatusEvent {
  id: string;
  entityType: 'order' | 'parcel' | 'ride' | 'laundry';
  entityId: string;
  eventType: string;
  status: string;
  previousStatus: string | null;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface UseLiveEventsOptions {
  baseUrl?: string;
  appId: AppId;
  enabled?: boolean;
  onEvent: (event: LiveStatusEvent) => void;
}

/**
 * Subscribes to the backend SSE stream (`/api/events/stream`) using fetch so
 * custom `x-app-id` headers and session cookies are sent consistently.
 */
export function useLiveEvents({
  baseUrl = '',
  appId,
  enabled = true,
  onEvent,
}: UseLiveEventsOptions) {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }

    const controller = new AbortController();
    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelayMs = 2000;
    const streamUrl = `${baseUrl.replace(/\/+$/, '')}/api/events/stream`;

    const scheduleReconnect = () => {
      if (disposed || controller.signal.aborted) {
        return;
      }
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connectOnce();
      }, retryDelayMs);
      retryDelayMs = Math.min(30_000, retryDelayMs * 2);
    };

    const connectOnce = async () => {
      if (disposed || controller.signal.aborted) {
        return;
      }
      try {
        const response = await fetch(streamUrl, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            'x-app-id': appId,
          },
          credentials: 'include',
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`Stream unavailable (${response.status})`);
        }

        retryDelayMs = 2000;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const readNext = async (): Promise<void> => {
          if (disposed || controller.signal.aborted) {
            return;
          }
          const { value, done } = await reader.read();
          if (done) {
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of block.split(/\r?\n/)) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (
              eventName === 'ping' ||
              eventName === 'events.connected' ||
              dataLines.length === 0
            ) {
              continue;
            }
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as Partial<LiveStatusEvent>;
              if (parsed.entityType && parsed.entityId && parsed.eventType) {
                onEventRef.current(parsed as LiveStatusEvent);
              }
            } catch {
              // Ignore malformed SSE payloads
            }
          }

          await readNext();
        };

        await readNext();
      } catch {
        if (disposed || controller.signal.aborted) {
          return;
        }
      }

      scheduleReconnect();
    };

    void connectOnce();

    return () => {
      disposed = true;
      controller.abort();
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
    };
  }, [appId, baseUrl, enabled]);
}
