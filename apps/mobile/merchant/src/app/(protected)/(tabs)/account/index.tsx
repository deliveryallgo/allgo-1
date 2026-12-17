import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import type { DeviceSessionSummary } from '@org/types';
import { Card } from 'heroui-native';
import {
  DeviceSessionsList,
  MobileThemeSwitch,
  ProfileHeader,
  SettingsList,
  SignOutButton,
  useToast,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../../lib/auth';
import { useSession } from '../../../../store/session';

export default function MerchantAccountScreen() {
  const { showToast } = useToast();
  const { identity, refreshIdentity, signOut } = useSession();
  const [sessions, setSessions] = useState<DeviceSessionSummary[]>([]);

  useEffect(() => {
    if (!identity) {
      void refreshIdentity();
    }
    void mobileMerchantApi
      .request<DeviceSessionSummary[]>('/devices/sessions')
      .then(setSessions)
      .catch(() => {
        // ignore transient session list fetch errors
      });
  }, [identity, refreshIdentity]);

  const primaryMerchant = identity?.merchantMemberships[0];
  const displayName =
    (primaryMerchant as { businessName?: string; merchantName?: string } | undefined)?.businessName || identity?.name || 'Merchant';
  const phone = identity?.phoneNumber || '';
  const verificationStatus = primaryMerchant?.verificationStatus ?? 'pending';

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
      <ProfileHeader
        name={displayName}
        phone={phone}
        verificationStatus={verificationStatus}
      />

      <Card className="rounded-3xl border border-border bg-surface p-4">
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-1 gap-0.5">
            <Text className="text-sm font-semibold text-foreground">Theme Settings</Text>
            <Text className="text-xs text-muted">Switch between light and dark mode</Text>
          </View>
          <MobileThemeSwitch />
        </View>
      </Card>

      <SettingsList
        title="Merchant Settings"
        items={[
          {
            title: 'Analytics',
            subtitle: 'Revenue and order trends',
            onPress: () => router.push('/analytics'),
          },
          {
            title: 'Inventory',
            subtitle: 'Stock levels and adjustments',
            onPress: () => router.push('/inventory'),
          },
          {
            title: 'Business Verification',
            subtitle: 'KYC status & compliance documents',
            onPress: () => router.push('/verification' as never),
          },
          {
            title: 'Laundry Services',
            subtitle: 'Manage wash, ironing & bookings',
            onPress: () => router.push('/laundry' as never),
          },
          {
            title: 'Earnings',
            subtitle: 'Payouts and settlement history',
            onPress: () => router.push('/earnings' as never),
          },
          {
            title: 'Notifications',
            subtitle: 'Order alerts and store updates',
            onPress: () => router.push('/notifications' as never),
          },
          {
            title: 'Help & Support',
            subtitle: 'FAQs, +91 6383364683, and support tickets',
            onPress: () => router.push('/support' as never),
          },
        ]}
      />

      <SettingsList
        title="Legal & About"
        items={[
          {
            title: 'Terms of Service',
            subtitle: 'Platform terms and conditions',
            onPress: () => router.push('/content/terms' as never),
          },
          {
            title: 'Privacy Policy',
            subtitle: 'How we handle your data',
            onPress: () => router.push('/content/privacy' as never),
          },
          {
            title: 'About',
            subtitle: 'App information',
            onPress: () => router.push('/content/about' as never),
          },
        ]}
      />

      <DeviceSessionsList
        sessions={sessions}
        onRevoke={async (sessionId) => {
          try {
            await mobileMerchantApi.request(`/devices/sessions/${sessionId}`, {
              method: 'DELETE',
            });
            setSessions((prev) => prev.filter((s) => s.id !== sessionId));
            showToast({ title: 'Session Revoked', tone: 'info' });
          } catch (err) {
            showToast({
              title: 'Revoke Failed',
              description: err instanceof Error ? err.message : 'Unable to revoke session',
              tone: 'danger',
            });
          }
        }}
      />

      <SignOutButton
        onSignOut={async () => {
          await signOut();
          showToast({ title: 'Signed Out', tone: 'info' });
          router.replace('/(auth)/login');
        }}
      />

      <Text className="pb-4 text-center text-xs text-muted">
        MERVHAT Merchant · Version {Constants.expoConfig?.version ?? '1.0.0'}
      </Text>
    </ScrollView>
  );
}
