import { useEffect, useRef, useState } from 'react';
import {
  driverEventsStream,
  type DriverStreamEvent,
  type EventEntityType,
  type StreamConnectionState,
} from '../lib/events-stream';

export interface UseDriverEventsOptions {
  enabled?: boolean;
  entityTypes?: EventEntityType[];
  entityId?: string;
  onEvent: (event: DriverStreamEvent) => void;
}

export function useDriverEvents({
  enabled = true,
  entityTypes,
  entityId,
  onEvent,
}: UseDriverEventsOptions): StreamConnectionState {
  const [connectionState, setConnectionState] = useState<StreamConnectionState>('idle');
  const onEventRef = useRef(onEvent);
  const entityTypesRef = useRef(entityTypes);
  const entityIdRef = useRef(entityId);

  onEventRef.current = onEvent;
  entityTypesRef.current = entityTypes;
  entityIdRef.current = entityId;

  useEffect(() => {
    if (!enabled) {
      setConnectionState('idle');
      return;
    }

    const unsubState = driverEventsStream.subscribeState(setConnectionState);
    const unsubEvents = driverEventsStream.subscribe((event) => {
      const types = entityTypesRef.current;
      if (types && types.length > 0 && !types.includes(event.entityType)) {
        return;
      }
      const targetId = entityIdRef.current;
      if (targetId && event.entityId !== targetId && event.payload?.['deliveryJobId'] !== targetId) {
        return;
      }
      onEventRef.current(event);
    });

    return () => {
      unsubEvents();
      unsubState();
    };
  }, [enabled]);

  return connectionState;
}
