import { useEffect } from 'react';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ProfileHubPage, ProfileMenuChevron, ProfileMenuIcon, useToast } from '@org/ui-mobile';
import { resolveApiMediaUrl } from '../../../../config/api';
import { useSession } from '../../../../store/session';

export default function CustomerAccountScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity, signOut } = useSession();

  useEffect(() => {
    if (!identity) {
      void refreshIdentity();
    }
  }, [identity, refreshIdentity]);

  const displayName = identity?.customerProfile?.displayName || identity?.name || 'Customer';
  const phone = identity?.phoneNumber || '';
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const chevron = <ProfileMenuChevron />;

  return (
    <ProfileHubPage
      name={displayName}
      phone={phone}
      avatarUri={resolveApiMediaUrl(identity?.avatarUrl)}
      isVerified={Boolean(identity?.phoneNumberVerified)}
      onEditProfile={() => router.push('/profile/edit' as never)}
      sections={[
        {
          title: 'Account',
          items: [
            {
              title: 'AllGo Pass',
              subtitle: 'No Ads, Early Features, Ride Combos & Stop-Wise Rides',
              leading: <ProfileMenuIcon name="wallet" />,
              trailing: chevron,
              onPress: () => router.push('/pass' as never),
            },
            {
              title: 'Saved Addresses',
              subtitle: 'Manage delivery locations',
              leading: <ProfileMenuIcon name="addresses" />,
              trailing: chevron,
              onPress: () => router.push('/addresses'),
            },
            {
              title: 'Notifications',
              subtitle: 'Live order and ride updates',
              leading: <ProfileMenuIcon name="notifications" />,
              trailing: chevron,
              onPress: () => router.push('/notifications'),
            },
          ],
        },
        {
          title: 'Activity',
          items: [
            {
              title: 'My Orders',
              subtitle: 'Track active and past deliveries',
              leading: <ProfileMenuIcon name="orders" />,
              trailing: chevron,
              onPress: () => router.push('/(protected)/(tabs)/orders' as never),
            },
            {
              title: 'My Rides & Handoffs',
              subtitle: 'Book rides or view trip history',
              leading: <ProfileMenuIcon name="rides" />,
              trailing: chevron,
              onPress: () => router.push('/rides'),
            },
            {
              title: 'Shopping Cart',
              subtitle: 'Review items ready for checkout',
              leading: <ProfileMenuIcon name="cart" />,
              trailing: chevron,
              onPress: () => router.push('/cart'),
            },
          ],
        },
        {
          title: 'Preferences & Help',
          items: [
            {
              title: 'Settings',
              subtitle: 'Theme, security, account, and legal',
              leading: <ProfileMenuIcon name="settings" />,
              trailing: chevron,
              onPress: () => router.push('/settings' as never),
            },
            {
              title: 'Help & Support',
              subtitle: 'Browse FAQs or contact support',
              leading: <ProfileMenuIcon name="support" />,
              trailing: chevron,
              onPress: () => router.push('/support' as never),
            },
          ],
        },
      ]}
      onSignOut={async () => {
        await signOut();
        showToast({ title: 'Signed Out', tone: 'info' });
        router.replace('/(auth)/login');
      }}
      versionLabel={`App Version ${appVersion}`}
    />
  );
}
