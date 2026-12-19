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
import { mobileDriverApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

async function getDriverOsNotificationPermission(): Promise<SystemNotificationPermission> {
  if (Platform.OS === 'web' || typeof Notifications.getPermissionsAsync !== 'function') {
    return 'unavailable';
  }
  const { status } = await Notifications.getPermissionsAsync();
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

async function requestDriverOsNotificationPermission(): Promise<'granted' | 'denied' | 'unavailable'> {
  if (Platform.OS === 'web' || typeof Notifications.requestPermissionsAsync !== 'function') {
    return 'unavailable';
  }
  const existing = await Notifications.getPermissionsAsync();
  if (existing.status === 'granted') return 'granted';
  if (!existing.canAskAgain) return 'denied';
  const requested = await Notifications.requestPermissionsAsync();
  return requested.status === 'granted' ? 'granted' : 'denied';
}

export default function DriverSettingsScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { showToast } = useToast();
  const { signOut } = useSession();

  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const chevron = <ProfileMenuChevron />;

  return (
    <SettingsPage
      initialTab={tab}
      appVersion={appVersion}
      aboutItems={[
        {
          title: 'Help & Support',
          subtitle: 'FAQs, contact channels, and tickets',
          leading: <ProfileMenuIcon name="support" />,
          trailing: chevron,
          onPress: () => router.push('/support' as never),
        },
        {
          title: 'Terms of Service',
          leading: <ProfileMenuIcon name="terms" />,
          trailing: chevron,
          onPress: () => router.push('/content/terms' as never),
        },
        {
          title: 'Privacy Policy',
          leading: <ProfileMenuIcon name="privacy" />,
          trailing: chevron,
          onPress: () => router.push('/content/privacy' as never),
        },
        {
          title: 'About',
          leading: <ProfileMenuIcon name="about" />,
          trailing: chevron,
          onPress: () => router.push('/content/about' as never),
        },
      ]}
      loadNotificationPreferences={() =>
        mobileDriverApi.request<NotificationPreferences>('/notifications/preferences')
      }
      onUpdateNotificationPreferences={(patch) =>
        mobileDriverApi.request<NotificationPreferences>('/notifications/preferences', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
      }
      getSystemNotificationPermission={getDriverOsNotificationPermission}
      requestSystemNotificationPermission={requestDriverOsNotificationPermission}
      loadSessions={() => mobileDriverApi.request<DeviceSessionSummary[]>('/devices/sessions')}
      onRevokeSession={async (sessionId) => {
        await mobileDriverApi.request(`/devices/sessions/${sessionId}`, {
          method: 'DELETE',
        });
      }}
      onRevokeOtherSessions={async (currentSessions) => {
        const others = currentSessions.filter((s) => !s.isCurrent);
        await Promise.allSettled(
          others.map((s) =>
            mobileDriverApi.request(`/devices/sessions/${s.sessionId || s.id}`, {
              method: 'DELETE',
            }),
          ),
        );
      }}
      onSignOut={async () => {
        await signOut();
        showToast({ title: 'Signed out', tone: 'info' });
        router.replace('/(auth)/login');
      }}
    />
  );
}
