import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { resolveNotificationDeepLink } from '../lib/notifications';

/**
 * Routes notification taps to their deep link. If the app isn't ready to
 * navigate yet (booting, signed out, onboarding), the route is queued and
 * replayed as soon as `canNavigate` becomes true.
 */
export function useNotificationRouting(canNavigate: boolean) {
  const handledIdsRef = useRef<Set<string>>(new Set());
  const pendingRouteRef = useRef<string | null>(null);

  const handleResponse = useCallback(
    (response: Notifications.NotificationResponse | null | undefined) => {
      if (!response) return;

      const { identifier, content } = response.notification.request;
      if (identifier && handledIdsRef.current.has(identifier)) return;

      const target = resolveNotificationDeepLink(
        content.data as Record<string, unknown> | undefined,
      );
      if (!target) return;

      if (identifier) handledIdsRef.current.add(identifier);

      if (canNavigate) {
        router.push(target as never);
      } else {
        pendingRouteRef.current = target;
      }
    },
    [canNavigate],
  );

  useEffect(() => {
    if (Platform.OS === 'web') return;

    let active = true;

    if (typeof Notifications.getLastNotificationResponseAsync === 'function') {
      Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          if (active) handleResponse(response);
          return undefined;
        })
        .catch(() => undefined);
    }

    const subscription =
      typeof Notifications.addNotificationResponseReceivedListener === 'function'
        ? Notifications.addNotificationResponseReceivedListener(handleResponse)
        : null;

    return () => {
      active = false;
      subscription?.remove();
    };
  }, [handleResponse]);

  useEffect(() => {
    if (canNavigate && pendingRouteRef.current) {
      const target = pendingRouteRef.current;
      pendingRouteRef.current = null;
      router.push(target as never);
    }
  }, [canNavigate]);
}
