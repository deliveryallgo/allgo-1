import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { APP_IDS } from '@org/constants';
import { mobileMerchantApi, mobileMerchantAuthClient } from './auth';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function resolveMerchantNotificationRoute(
  data: Record<string, unknown> | undefined,
): string | null {
  if (!data) {
    return null;
  }

  const orderId = asNonEmptyString(data['orderId']);
  if (orderId) {
    return `/orders/${encodeURIComponent(orderId)}`;
  }

  const entityType = asNonEmptyString(data['entityType'])?.toLowerCase();
  const notifType = (
    asNonEmptyString(data['type']) ??
    asNonEmptyString(data['eventType']) ??
    ''
  ).toLowerCase();

  if (
    entityType === 'laundry' ||
    asNonEmptyString(data['bookingId']) ||
    asNonEmptyString(data['laundryBookingId']) ||
    notifType.includes('laundry')
  ) {
    return '/laundry';
  }

  const route = asNonEmptyString(data['route']) ?? asNonEmptyString(data['url']);
  if (route) {
    if (route.startsWith('/orders/') || route === '/laundry') {
      return route;
    }
  }

  return null;
}

export async function registerMerchantPushToken(userId: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return null;
  }

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('merchant-orders', {
        name: 'Incoming Orders & Laundry',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        sound: 'default',
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') {
      return null;
    }

    const extra = Constants.expoConfig?.extra as
      | { eas?: { projectId?: string } }
      | undefined;
    const projectId = extra?.eas?.projectId ?? Constants.easConfig?.projectId;

    const tokenResult = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    const token = tokenResult.data;
    if (!token || token.length < 8) {
      return null;
    }

    const rawDeviceId = mobileMerchantAuthClient.getDeviceId();
    const installationId =
      rawDeviceId && rawDeviceId.length >= 4
        ? rawDeviceId.slice(0, 128)
        : `merchant-${userId.slice(0, 24)}`;

    await mobileMerchantApi.post('/devices/push-token', {
      installationId,
      appId: APP_IDS.MERCHANT,
      platform: 'expo',
      token,
    });

    return token;
  } catch (err) {
    console.warn('Merchant push token registration skipped:', err);
    return null;
  }
}

export interface UseMerchantPushNotificationsOptions {
  enabled: boolean;
  userId: string | null | undefined;
  onForegroundNotification?: (data: Record<string, unknown> | undefined) => void;
}

export function useMerchantPushNotifications({
  enabled,
  userId,
  onForegroundNotification,
}: UseMerchantPushNotificationsOptions) {
  const registeredUserRef = useRef<string | null>(null);
  const handledResponseIdsRef = useRef<Set<string>>(new Set());
  const onForegroundRef = useRef(onForegroundNotification);
  onForegroundRef.current = onForegroundNotification;

  useEffect(() => {
    if (!enabled || !userId) {
      registeredUserRef.current = null;
      return;
    }
    if (registeredUserRef.current === userId) {
      return;
    }
    registeredUserRef.current = userId;
    void registerMerchantPushToken(userId);
  }, [enabled, userId]);

  useEffect(() => {
    if (!enabled || Platform.OS === 'web') {
      return;
    }

    const handleResponse = (response: Notifications.NotificationResponse | null | undefined) => {
      if (!response) {
        return;
      }
      const identifier = response.notification.request.identifier;
      if (handledResponseIdsRef.current.has(identifier)) {
        return;
      }
      handledResponseIdsRef.current.add(identifier);

      const data = response.notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      const targetRoute = resolveMerchantNotificationRoute(data);
      if (targetRoute) {
        router.push(targetRoute as never);
      }
    };

    void Notifications.getLastNotificationResponseAsync()
      .then(handleResponse)
      .catch(() => undefined);

    const receivedSub = Notifications.addNotificationReceivedListener((notification) => {
      const data = notification.request.content.data as Record<string, unknown> | undefined;
      onForegroundRef.current?.(data);
    });

    const responseSub = Notifications.addNotificationResponseReceivedListener(handleResponse);

    return () => {
      receivedSub.remove();
      responseSub.remove();
    };
  }, [enabled]);
}
