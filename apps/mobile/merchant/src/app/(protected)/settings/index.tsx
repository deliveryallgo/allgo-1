import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router, useLocalSearchParams } from 'expo-router';
import type { DeviceSessionSummary, NotificationPreferences } from '@org/types';
import {
  ProfileMenuChevron,
  ProfileMenuIcon,
  SettingsPage,
  type SystemNotificationPermission,
  useToast,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { registerMerchantPushToken } from '../../../lib/push-notifications';
import { useSession } from '../../../store/session';

async function getMerchantOsNotificationPermission(): Promise<SystemNotificationPermission> {
  if (Platform.OS === 'web' || typeof Notifications.getPermissionsAsync !== 'function') {
    return 'unavailable';
  }
  const { status } = await Notifications.getPermissionsAsync();
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

async function requestMerchantOsNotificationPermission(
  userId?: string,
): Promise<'granted' | 'denied' | 'unavailable'> {
  if (Platform.OS === 'web' || typeof Notifications.requestPermissionsAsync !== 'function') {
    return 'unavailable';
  }
  const existing = await Notifications.getPermissionsAsync();
  if (existing.status === 'granted') {
    if (userId) void registerMerchantPushToken(userId);
    return 'granted';
  }
  if (!existing.canAskAgain) {
    return 'denied';
  }
  const requested = await Notifications.requestPermissionsAsync();
  if (requested.status === 'granted') {
    if (userId) void registerMerchantPushToken(userId);
    return 'granted';
  }
  return 'denied';
}

export default function MerchantSettingsScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { showToast } = useToast();
  const { identity, signOut } = useSession();

  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const chevron = <ProfileMenuChevron />;

  return (
    <SettingsPage
      initialTab={tab}
      appVersion={appVersion}
      aboutItems={[
        {
          title: 'Help & Support',
          subtitle: 'FAQs, +91 6383364683, and support tickets',
          leading: <ProfileMenuIcon name="support" />,
          trailing: chevron,
          onPress: () => router.push('/support' as never),
        },
        {
          title: 'Terms of Service',
          subtitle: 'Platform terms and conditions',
          leading: <ProfileMenuIcon name="terms" />,
          trailing: chevron,
          onPress: () => router.push('/content/terms' as never),
        },
        {
          title: 'Privacy Policy',
          subtitle: 'How we handle your data',
          leading: <ProfileMenuIcon name="privacy" />,
          trailing: chevron,
          onPress: () => router.push('/content/privacy' as never),
        },
        {
          title: 'About',
          subtitle: 'App information',
          leading: <ProfileMenuIcon name="about" />,
          trailing: chevron,
          onPress: () => router.push('/content/about' as never),
        },
      ]}
      loadNotificationPreferences={() =>
        mobileMerchantApi.request<NotificationPreferences>('/notifications/preferences')
      }
      onUpdateNotificationPreferences={(patch) =>
        mobileMerchantApi.request<NotificationPreferences>('/notifications/preferences', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
      }
      getSystemNotificationPermission={getMerchantOsNotificationPermission}
      requestSystemNotificationPermission={() =>
        requestMerchantOsNotificationPermission(identity?.userId)
      }
      loadSessions={() => mobileMerchantApi.request<DeviceSessionSummary[]>('/devices/sessions')}
      onRevokeSession={async (sessionId) => {
        await mobileMerchantApi.request(`/devices/sessions/${sessionId}`, {
          method: 'DELETE',
        });
      }}
      onSignOut={async () => {
        await signOut();
        showToast({ title: 'Signed Out', tone: 'info' });
        router.replace('/(auth)/login');
      }}
    />
  );
}
