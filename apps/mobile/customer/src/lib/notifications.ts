import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { APP_IDS } from '@org/constants';
import { mobileCustomerApi, mobileCustomerAuthClient } from './auth';

let notificationHandlerConfigured = false;

/**
 * Configures foreground notification presentation behavior once on supported platforms.
 */
export function ensureCustomerNotificationHandler(): void {
  if (notificationHandlerConfigured || Platform.OS === 'web') return;
  try {
    if (typeof Notifications.setNotificationHandler === 'function') {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
    }
    notificationHandlerConfigured = true;
  } catch {
    // Ignore unsupported notification handler initialization on web/simulators.
  }
}

function readStringField(
  data: Record<string, unknown>,
  key: string,
): string | null {
  const value = data[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Maps a notification payload to an in-app customer tracking route.
 */
export function resolveNotificationDeepLink(
  rawData: Record<string, unknown> | null | undefined,
): string | null {
  if (!rawData || typeof rawData !== 'object') return null;

  const entityType = readStringField(rawData, 'entityType')?.toLowerCase();
  const entityId = readStringField(rawData, 'entityId');
  const eventType = readStringField(rawData, 'eventType')?.toLowerCase() ?? '';
  const type = readStringField(rawData, 'type')?.toLowerCase() ?? '';

  const orderId =
    readStringField(rawData, 'orderId') ?? (entityType === 'order' ? entityId : null);
  if (orderId) {
    return `/orders/${encodeURIComponent(orderId)}`;
  }

  const bookingId =
    readStringField(rawData, 'bookingId') ??
    readStringField(rawData, 'laundryBookingId') ??
    (entityType === 'laundry' ? entityId : null);
  if (bookingId) {
    return `/laundry/bookings/${encodeURIComponent(bookingId)}`;
  }

  const tripId =
    readStringField(rawData, 'tripId') ??
    readStringField(rawData, 'rideRequestId') ??
    (entityType === 'ride' ? entityId : null);
  if (tripId) {
    return `/rides/${encodeURIComponent(tripId)}`;
  }

  const parcelId =
    readStringField(rawData, 'parcelId') ??
    (entityType === 'parcel' ? entityId : null) ??
    (type === 'parcel' || eventType.startsWith('parcel.')
      ? readStringField(rawData, 'deliveryJobId')
      : null) ??
    readStringField(rawData, 'deliveryJobId');
  if (parcelId) {
    return `/parcel/${encodeURIComponent(parcelId)}`;
  }

  return null;
}

/**
 * Requests push permissions on native platforms and registers the device's Expo push token
 * with `POST /devices/push-token`. Safe to call on simulators, web, or when denied.
 */
export async function registerCustomerPushNotifications(): Promise<string | null> {
  if (Platform.OS === 'web') return null;

  ensureCustomerNotificationHandler();

  try {
    if (
      typeof Notifications.getPermissionsAsync !== 'function' ||
      typeof Notifications.requestPermissionsAsync !== 'function' ||
      typeof Notifications.getExpoPushTokenAsync !== 'function'
    ) {
      return null;
    }

    if (
      Platform.OS === 'android' &&
      typeof Notifications.setNotificationChannelAsync === 'function'
    ) {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Default',
        importance: Notifications.AndroidImportance.MAX,
      }).catch(() => undefined);
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }
    if (status !== 'granted') {
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.['eas']?.projectId ??
      Constants.easConfig?.projectId;

    const tokenResponse = await Notifications.getExpoPushTokenAsync(
      typeof projectId === 'string' && projectId.trim().length > 0
        ? { projectId: projectId.trim() }
        : undefined,
    );
    const token = tokenResponse?.data?.trim();
    if (!token || token.length < 8) {
      return null;
    }

    const installationId = await mobileCustomerAuthClient.getDeviceIdAsync();
    await mobileCustomerApi.request('/devices/push-token', {
      method: 'POST',
      body: JSON.stringify({
        installationId,
        appId: APP_IDS.CUSTOMER,
        platform: 'expo',
        token,
      }),
    });

    return token;
  } catch {
    // Non-fatal on simulators/emulators without push entitlements or offline boots.
    return null;
  }
}
