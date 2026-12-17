import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import type { DeviceSessionSummary } from '@org/types';
import {
  DeviceSessionsList,
  MobileThemeSwitch,
  ProfileHeader,
  SettingsList,
  SignOutButton,
  useToast,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../../lib/auth';
import { useSession } from '../../../../store/session';

export default function DriverProfileScreen() {
  const [sessions, setSessions] = useState<DeviceSessionSummary[]>([]);
  const { showToast } = useToast();
  const { identity, refreshIdentity, signOut } = useSession();

  useEffect(() => {
    if (!identity) {
      void refreshIdentity();
    }
    void mobileDriverApi
      .request<DeviceSessionSummary[]>('/devices/sessions')
      .then(setSessions)
      .catch(() => {
        // ignore transient session list fetch errors
      });
  }, [identity, refreshIdentity]);

  const displayName =
    identity?.mobilityPartner?.fullName || identity?.name || 'Driver';
  const phone = identity?.phoneNumber || '';
  const verificationStatus =
    identity?.mobilityPartner?.verificationStatus ?? 'pending';

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <ProfileHeader
        name={displayName}
        phone={phone}
        verificationStatus={verificationStatus}
      />

      <SettingsList
        title="Driver Settings"
        items={[
          {
            title: 'KYC & Vehicle Verification',
            subtitle: 'Document status, license, and vehicle details',
            onPress: () => router.push('/kyc' as never),
          },
          {
            title: 'Payouts & Earnings',
            subtitle: 'View daily payouts and trip ledger',
            onPress: () => router.push('/(protected)/(tabs)/earnings'),
          },
          {
            title: 'Notifications',
            subtitle: 'Trip alerts, payouts, and updates',
            onPress: () => router.push('/notifications' as never),
          },
          {
            title: 'Help & Support',
            subtitle: 'FAQs, contact channels, and tickets',
            onPress: () => router.push('/support' as never),
          },
        ]}
      />

      <SettingsList
        title="Legal & About"
        items={[
          {
            title: 'Terms of Service',
            onPress: () => router.push('/content/terms' as never),
          },
          {
            title: 'Privacy Policy',
            onPress: () => router.push('/content/privacy' as never),
          },
          {
            title: 'About',
            onPress: () => router.push('/content/about' as never),
          },
        ]}
      />

      <View className="rounded-3xl border border-border bg-surface p-4">
        <MobileThemeSwitch />
      </View>

      <DeviceSessionsList
        sessions={sessions}
        onRevoke={async (sessionId) => {
          try {
            await mobileDriverApi.request(`/devices/sessions/${sessionId}`, {
              method: 'DELETE',
            });
            setSessions((prev) => prev.filter((s) => s.id !== sessionId));
            showToast({ title: 'Session revoked', tone: 'info' });
          } catch (err) {
            showToast({
              title: 'Revoke Failed',
              description: err instanceof Error ? err.message : 'Unable to revoke session',
              tone: 'danger',
            });
          }
        }}
        onRevokeOthers={async () => {
          const others = sessions.filter((s) => !s.isCurrent);
          await Promise.allSettled(
            others.map((s) =>
              mobileDriverApi.request(`/devices/sessions/${s.id}`, {
                method: 'DELETE',
              }),
            ),
          );
          setSessions((prev) => prev.filter((s) => s.isCurrent));
          showToast({ title: 'Other sessions revoked', tone: 'info' });
        }}
      />

      <SignOutButton
        onSignOut={async () => {
          await signOut();
          showToast({ title: 'Signed out', tone: 'info' });
          router.replace('/(auth)/login');
        }}
      />

      <Text className="pb-4 text-center text-xs text-muted">
        Version {Constants.expoConfig?.version ?? '1.0.0'}
      </Text>
    </ScrollView>
  );
}
