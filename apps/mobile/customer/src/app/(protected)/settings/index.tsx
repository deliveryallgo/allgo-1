import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ProfileMenuChevron,
  ProfileMenuIcon,
  SettingsPage,
  type SystemNotificationPermission,
  useToast,
} from '@org/ui-mobile';
import { profileApi } from '../../../services/api/profile.api';
import { registerCustomerPushNotifications } from '../../../lib/notifications';
import { useSession } from '../../../store/session';

async function getCustomerOsNotificationPermission(): Promise<SystemNotificationPermission> {
  if (Platform.OS === 'web' || typeof Notifications.getPermissionsAsync !== 'function') {
    return 'unavailable';
  }
  const { status } = await Notifications.getPermissionsAsync();
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

async function requestCustomerOsNotificationPermission(): Promise<'granted' | 'denied' | 'unavailable'> {
  if (Platform.OS === 'web' || typeof Notifications.requestPermissionsAsync !== 'function') {
    return 'unavailable';
  }
  const existing = await Notifications.getPermissionsAsync();
  if (existing.status === 'granted') {
    void registerCustomerPushNotifications();
    return 'granted';
  }
  if (!existing.canAskAgain) {
    return 'denied';
  }
  const requested = await Notifications.requestPermissionsAsync();
  if (requested.status === 'granted') {
    void registerCustomerPushNotifications();
    return 'granted';
  }
  return 'denied';
}

export default function CustomerSettingsScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { showToast } = useToast();
  const { signOut } = useSession();

  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const chevron = <ProfileMenuChevron />;

  return (
    <SettingsPage
      initialTab={tab}
      appVersion={appVersion}
      generalItems={[
        {
          title: 'Saved Addresses',
          subtitle: 'Manage delivery locations',
          leading: <ProfileMenuIcon name="addresses" />,
          trailing: chevron,
          onPress: () => router.push('/addresses'),
        },
        {
          title: 'Shopping Cart',
          subtitle: 'Review items ready for checkout',
          leading: <ProfileMenuIcon name="cart" />,
          trailing: chevron,
          onPress: () => router.push('/cart'),
        },
      ]}
      aboutItems={[
        {
          title: 'Help & Support',
          subtitle: 'Browse FAQs or contact support',
          leading: <ProfileMenuIcon name="support" />,
          trailing: chevron,
          onPress: () => router.push('/support' as never),
        },
        {
          title: 'Privacy Policy',
          subtitle: 'Review how account data is used',
          leading: <ProfileMenuIcon name="privacy" />,
          trailing: chevron,
          onPress: () => router.push('/content/privacy' as never),
        },
        {
          title: 'Terms of Service',
          subtitle: 'Review the current service terms',
          leading: <ProfileMenuIcon name="terms" />,
          trailing: chevron,
          onPress: () => router.push('/content/terms' as never),
        },
        {
          title: 'About AllGo',
          subtitle: 'Learn more about AllGo',
          leading: <ProfileMenuIcon name="about" />,
          trailing: chevron,
          onPress: () => router.push('/content/about' as never),
        },
      ]}
      loadNotificationPreferences={() => profileApi.getNotificationPreferences()}
      onUpdateNotificationPreferences={(patch) => profileApi.updateNotificationPreferences(patch)}
      getSystemNotificationPermission={getCustomerOsNotificationPermission}
      requestSystemNotificationPermission={requestCustomerOsNotificationPermission}
      loadSessions={() => profileApi.listSessions()}
      onRevokeSession={async (sessionId) => {
        await profileApi.revokeSession(sessionId);
      }}
      onEditProfile={() => router.push('/profile/edit' as never)}
      onSwitchAccount={async () => {
        await signOut();
        router.replace('/(auth)/login');
      }}
      onSignOut={async () => {
        await signOut();
        showToast({ title: 'Signed Out', tone: 'info' });
        router.replace('/(auth)/login');
      }}
      onDeleteAccount={async () => {
        await profileApi.deleteAccount();
        await signOut();
        router.replace('/(auth)/login');
      }}
      deleteAccountDescription="This will deactivate your customer profile and sign you out. Historical order records remain archived."
    />
  );
}
