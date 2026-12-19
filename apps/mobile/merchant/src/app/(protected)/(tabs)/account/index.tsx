import { useEffect } from 'react';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ProfileHubPage, ProfileMenuChevron, ProfileMenuIcon, useToast } from '@org/ui-mobile';
import { useSession } from '../../../../store/session';

export default function MerchantAccountScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity, signOut } = useSession();

  useEffect(() => {
    if (!identity) {
      void refreshIdentity();
    }
  }, [identity, refreshIdentity]);

  const primaryMerchant = identity?.merchantMemberships[0];
  const displayName =
    (primaryMerchant as { businessName?: string; merchantName?: string } | undefined)
      ?.businessName ||
    primaryMerchant?.merchantName ||
    identity?.name ||
    'Merchant';
  const phone = identity?.phoneNumber || '';
  const isVerified = primaryMerchant?.verificationStatus === 'approved';
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const chevron = <ProfileMenuChevron />;

  return (
    <ProfileHubPage
      name={displayName}
      phone={phone}
      avatarUri={identity?.avatarUrl ?? null}
      isVerified={isVerified}
      sections={[
        {
          title: 'Business',
          items: [
            {
              title: 'Analytics',
              subtitle: 'Revenue and order trends',
              leading: <ProfileMenuIcon name="analytics" />,
              trailing: chevron,
              onPress: () => router.push('/analytics'),
            },
            {
              title: 'Inventory',
              subtitle: 'Stock levels and adjustments',
              leading: <ProfileMenuIcon name="inventory" />,
              trailing: chevron,
              onPress: () => router.push('/inventory'),
            },
            {
              title: 'Business Verification',
              subtitle: 'KYC status & compliance documents',
              leading: <ProfileMenuIcon name="kyc" />,
              trailing: chevron,
              onPress: () => router.push('/verification' as never),
            },
            {
              title: 'Laundry Services',
              subtitle: 'Manage wash, ironing & bookings',
              leading: <ProfileMenuIcon name="laundry" />,
              trailing: chevron,
              onPress: () => router.push('/laundry' as never),
            },
            {
              title: 'Earnings',
              subtitle: 'Payouts and settlement history',
              leading: <ProfileMenuIcon name="wallet" />,
              trailing: chevron,
              onPress: () => router.push('/earnings' as never),
            },
          ],
        },
        {
          title: 'Preferences & Help',
          items: [
            {
              title: 'Notifications',
              subtitle: 'Order alerts and store updates',
              leading: <ProfileMenuIcon name="notifications" />,
              trailing: chevron,
              onPress: () => router.push('/notifications' as never),
            },
            {
              title: 'Settings',
              subtitle: 'Theme, security, account, and legal',
              leading: <ProfileMenuIcon name="settings" />,
              trailing: chevron,
              onPress: () => router.push('/settings' as never),
            },
            {
              title: 'Help & Support',
              subtitle: 'FAQs, +91 6383364683, and support tickets',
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
      versionLabel={`AllGo Merchant · Version ${appVersion}`}
    />
  );
}
