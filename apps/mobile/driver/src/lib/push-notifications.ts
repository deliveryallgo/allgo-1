import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { APP_IDS } from '@org/constants';
import { mobileDriverApi, mobileDriverAuthClient } from './auth';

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

export async function registerDriverPushToken(userId: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return null;
  }

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('driver-dispatch', {
        name: 'Ride & Delivery Dispatch',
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

    const rawDeviceId = mobileDriverAuthClient.getDeviceId();
    const installationId =
      rawDeviceId && rawDeviceId.length >= 4
        ? rawDeviceId.slice(0, 128)
        : `driver-${userId.slice(0, 24)}`;

    await mobileDriverApi.post('/devices/push-token', {
      installationId,
      appId: APP_IDS.DRIVER,
      platform: 'expo',
      token,
    });

    return token;
  } catch (err) {
    console.warn('Driver push token registration skipped:', err);
    return null;
  }
}
