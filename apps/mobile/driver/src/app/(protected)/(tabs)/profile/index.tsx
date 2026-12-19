import { useEffect } from 'react';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ProfileHubPage, ProfileMenuChevron, ProfileMenuIcon, useToast } from '@org/ui-mobile';
import { useSession } from '../../../../store/session';

export default function DriverProfileScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity, signOut } = useSession();

  useEffect(() => {
    if (!identity) {
      void refreshIdentity();
    }
  }, [identity, refreshIdentity]);

  const displayName = identity?.mobilityPartner?.fullName || identity?.name || 'Driver';
  const phone = identity?.phoneNumber || '';
  const isVerified = identity?.mobilityPartner?.verificationStatus === 'approved';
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
          title: 'Driver',
          items: [
            {
              title: 'KYC & Vehicle Verification',
              subtitle: 'Document status, license, and vehicle details',
              leading: <ProfileMenuIcon name="kyc" />,
              trailing: chevron,
              onPress: () => router.push('/kyc' as never),
            },
            {
              title: 'Payouts & Earnings',
              subtitle: 'View daily payouts and trip ledger',
              leading: <ProfileMenuIcon name="wallet" />,
              trailing: chevron,
              onPress: () => router.push('/(protected)/(tabs)/earnings'),
            },
            {
              title: 'Performance & Ratings',
              subtitle: 'Trip ratings and service quality',
              leading: <ProfileMenuIcon name="performance" />,
              trailing: chevron,
              onPress: () => router.push('/performance' as never),
            },
          ],
        },
        {
          title: 'Preferences & Help',
          items: [
            {
              title: 'Notifications',
              subtitle: 'Trip alerts, payouts, and updates',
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
              subtitle: 'FAQs, contact channels, and tickets',
              leading: <ProfileMenuIcon name="support" />,
              trailing: chevron,
              onPress: () => router.push('/support' as never),
            },
          ],
        },
      ]}
      onSignOut={async () => {
        await signOut();
        showToast({ title: 'Signed out', tone: 'info' });
        router.replace('/(auth)/login');
      }}
      signOutLabel="Sign out"
      versionLabel={`Version ${appVersion}`}
    />
  );
}
