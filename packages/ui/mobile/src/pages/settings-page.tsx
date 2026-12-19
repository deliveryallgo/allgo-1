import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Surface } from 'heroui-native';
import { useThemeColor } from 'heroui-native/hooks';
import { HugeiconsIcon } from '@hugeicons/react-native';
import { UserEdit01Icon, UserSwitchIcon } from '@hugeicons/core-free-icons';
import { useUniwind } from 'uniwind';
import type { DeviceSessionSummary, NotificationPreferences } from '@org/types';
import { DeviceSessionsList } from '../components/account/device-sessions-list';
import { SettingsList } from '../components/account/settings-list';
import { SignOutButton } from '../components/account/sign-out-button';
import { ScreenErrorState } from '../components/feedback/screen-error-state';
import { AppRefreshControl } from '../components/primitives/app-refresh-control';
import { Divider } from '../components/primitives/divider';
import type { ListRowProps } from '../components/primitives/list-row';
import { SkeletonCard } from '../components/primitives/skeleton';
import { SwitchRow } from '../components/primitives/switch-row';
import { useToast } from '../components/primitives/toast';
import { setMobileTheme } from '../lib/theme-persistence';
import { ProfileMenuChevron } from './profile-hub-page';

export type SettingsPageTab = 'general' | 'security' | 'account' | 'about';

const DEFAULT_PREFS: NotificationPreferences = {
  pushEnabled: true,
  orderUpdates: true,
  promotions: true,
  securityAlerts: true,
};

export type SystemNotificationPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';

export interface SettingsPageProps {
  /** @deprecated Tabs were replaced by a single scrollable page. Kept optional for compatibility. */
  initialTab?: string;
  appVersion: string;
  generalItems?: ListRowProps[];
  securityItems?: ListRowProps[];
  aboutItems?: ListRowProps[];
  loadNotificationPreferences?: () => Promise<NotificationPreferences>;
  onUpdateNotificationPreferences?: (
    patch: Partial<NotificationPreferences>,
  ) => Promise<NotificationPreferences>;
  getSystemNotificationPermission?: () => Promise<SystemNotificationPermission>;
  requestSystemNotificationPermission?: () => Promise<Exclude<SystemNotificationPermission, 'undetermined'>>;
  loadSessions: () => Promise<DeviceSessionSummary[]>;
  onRevokeSession: (sessionId: string) => Promise<void>;
  onRevokeOtherSessions?: (sessions: DeviceSessionSummary[]) => Promise<void>;
  onEditProfile?: () => void;
  onSwitchAccount?: () => void | Promise<void>;
  onSignOut: () => void | Promise<void>;
  onDeleteAccount?: () => Promise<void>;
  deleteAccountDescription?: string;
}

export function SettingsPage({
  appVersion,
  generalItems = [],
  securityItems = [],
  aboutItems = [],
  loadNotificationPreferences,
  onUpdateNotificationPreferences,
  getSystemNotificationPermission,
  requestSystemNotificationPermission,
  loadSessions,
  onRevokeSession,
  onRevokeOtherSessions,
  onEditProfile,
  onSwitchAccount,
  onSignOut,
  onDeleteAccount,
  deleteAccountDescription = 'Deactivate your profile and sign out. Historical records remain archived.',
}: SettingsPageProps) {
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const { theme } = useUniwind();
  const [mutedColor] = useThemeColor(['muted']);

  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_PREFS);
  const [prefsLoading, setPrefsLoading] = useState(Boolean(loadNotificationPreferences));
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [savingPrefKey, setSavingPrefKey] = useState<keyof NotificationPreferences | null>(null);
  const [systemPermission, setSystemPermission] =
    useState<SystemNotificationPermission>('unavailable');

  const [sessions, setSessions] = useState<DeviceSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  const isDark = theme === 'dark';

  const fetchPreferences = useCallback(async () => {
    if (!loadNotificationPreferences) return;
    setPrefsError(null);
    try {
      const data = await loadNotificationPreferences();
      setPrefs(data);
      setPrefsLoaded(true);
    } catch (err) {
      setPrefsError(
        err instanceof Error ? err.message : 'Unable to load notification preferences',
      );
    } finally {
      setPrefsLoading(false);
    }
  }, [loadNotificationPreferences]);

  const fetchSessions = useCallback(async () => {
    setSessionsError(null);
    try {
      const data = await loadSessions();
      setSessions(data);
      setSessionsLoaded(true);
    } catch (err) {
      setSessionsError(err instanceof Error ? err.message : 'Unable to load active sessions');
    } finally {
      setSessionsLoading(false);
    }
  }, [loadSessions]);

  const checkSystemPermission = useCallback(async () => {
    if (!getSystemNotificationPermission) return;
    try {
      const status = await getSystemNotificationPermission();
      setSystemPermission(status);
    } catch {
      setSystemPermission('unavailable');
    }
  }, [getSystemNotificationPermission]);

  useEffect(() => {
    void fetchSessions();
    if (loadNotificationPreferences) {
      void fetchPreferences();
    }
    void checkSystemPermission();
  }, [checkSystemPermission, fetchPreferences, fetchSessions, loadNotificationPreferences]);

  useEffect(() => {
    if (!getSystemNotificationPermission) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void checkSystemPermission();
      }
    });
    return () => sub.remove();
  }, [checkSystemPermission, getSystemNotificationPermission]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      fetchSessions(),
      loadNotificationPreferences ? fetchPreferences() : Promise.resolve(),
      checkSystemPermission(),
    ]);
    setRefreshing(false);
  };

  const handleTogglePreference = async (
    key: keyof NotificationPreferences,
    nextValue: boolean,
  ) => {
    if (!onUpdateNotificationPreferences || savingPrefKey) return;

    if (
      key === 'pushEnabled' &&
      nextValue &&
      requestSystemNotificationPermission &&
      systemPermission !== 'granted' &&
      systemPermission !== 'unavailable'
    ) {
      setSavingPrefKey('pushEnabled');
      try {
        const result = await requestSystemNotificationPermission();
        setSystemPermission(result);
        if (result === 'denied') {
          Alert.alert(
            'Notifications Disabled',
            'Enable notifications in your device settings to receive real-time order, ride, and security alerts.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open Settings', onPress: () => void Linking.openSettings() },
            ],
          );
          setSavingPrefKey(null);
          return;
        }
      } catch {
        // Proceed with saving preference even if OS check fails (e.g. simulator).
      }
      setSavingPrefKey(null);
    }

    const previous = prefs;
    setPrefs((prev) => ({ ...prev, [key]: nextValue }));
    setSavingPrefKey(key);
    try {
      const saved = await onUpdateNotificationPreferences({ [key]: nextValue });
      setPrefs(saved);
    } catch (err) {
      setPrefs(previous);
      showToast({
        title: 'Update failed',
        description:
          err instanceof Error ? err.message : 'Unable to update notification preference',
        tone: 'danger',
      });
    } finally {
      setSavingPrefKey(null);
    }
  };

  const handleRevoke = async (sessionId: string) => {
    try {
      await onRevokeSession(sessionId);
      setSessions((prev) => prev.filter((s) => (s.sessionId || s.id) !== sessionId));
      showToast({ title: 'Session revoked', tone: 'info' });
    } catch (err) {
      showToast({
        title: 'Revoke failed',
        description: err instanceof Error ? err.message : 'Unable to revoke session',
        tone: 'danger',
      });
    }
  };

  const handleRevokeOthers = onRevokeOtherSessions
    ? async () => {
        try {
          await onRevokeOtherSessions(sessions);
          setSessions((prev) => prev.filter((s) => s.isCurrent));
          showToast({ title: 'Other sessions revoked', tone: 'info' });
        } catch (err) {
          showToast({
            title: 'Revoke failed',
            description: err instanceof Error ? err.message : 'Unable to revoke other sessions',
            tone: 'danger',
          });
        }
      }
    : undefined;

  const handleSwitchAccount = () => {
    if (!onSwitchAccount) return;
    Alert.alert(
      'Switch Account',
      'Sign out of your current account to sign in with another phone number?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Switch Account',
          style: 'destructive',
          onPress: () => {
            void onSwitchAccount();
          },
        },
      ],
    );
  };

  const handleDeleteAccount = () => {
    if (!onDeleteAccount) return;
    Alert.alert('Delete Account', deleteAccountDescription, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete Account',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await onDeleteAccount();
              showToast({ title: 'Account deleted', tone: 'info' });
            } catch (err) {
              showToast({
                title: 'Delete failed',
                description: err instanceof Error ? err.message : 'Unable to delete account',
                tone: 'danger',
              });
            }
          })();
        },
      },
    ]);
  };

  const accessItems: ListRowProps[] = [
    ...securityItems,
    ...(onSwitchAccount
      ? [
          {
            title: 'Switch Account',
            subtitle: 'Sign in with another phone number',
            leading: <HugeiconsIcon icon={UserSwitchIcon} size={20} color={mutedColor} />,
            trailing: <ProfileMenuChevron />,
            onPress: handleSwitchAccount,
          },
        ]
      : []),
  ];

  const hasNotificationControls = Boolean(
    loadNotificationPreferences && onUpdateNotificationPreferences,
  );

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-6 px-4 pt-5"
      contentContainerStyle={{ paddingBottom: Math.max(36, insets.bottom + 24) }}
      refreshControl={
        <AppRefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} />
      }
    >
      <View className="gap-2">
        <Text className="px-1.5 text-xs font-bold tracking-wider text-muted uppercase">
          Appearance
        </Text>
        <Surface className="rounded-3xl border border-border bg-surface px-4 py-1.5">
          <SwitchRow
            label="Dark Mode"
            description={isDark ? 'Using dark appearance' : 'Using light appearance'}
            value={isDark}
            onValueChange={(enabled) => setMobileTheme(enabled ? 'dark' : 'light')}
          />
        </Surface>
      </View>

      {hasNotificationControls ? (
        <View className="gap-2">
          <Text className="px-1.5 text-xs font-bold tracking-wider text-muted uppercase">
            Notifications
          </Text>
          {prefsLoading && !prefsLoaded ? (
            <SkeletonCard lines={3} />
          ) : prefsError && !prefsLoaded ? (
            <ScreenErrorState
              title="Unable to load notifications"
              message={prefsError}
              retryLabel="Retry"
              onRetry={() => {
                setPrefsLoading(true);
                void fetchPreferences();
              }}
            />
          ) : (
            <Surface className="rounded-3xl border border-border bg-surface px-4 py-1">
              {systemPermission === 'denied' ? (
                <>
                  <View className="flex-row items-center justify-between gap-3 py-2.5">
                    <View className="flex-1 gap-0.5">
                      <Text className="text-xs font-semibold text-warning">
                        Device notifications are off
                      </Text>
                      <Text className="text-xs text-muted">
                        Allow notifications in device settings to receive push alerts.
                      </Text>
                    </View>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => void Linking.openSettings()}
                    >
                      <Button.Label>Open</Button.Label>
                    </Button>
                  </View>
                  <Divider />
                </>
              ) : null}
              <SwitchRow
                label="Push Notifications"
                description="Receive real-time alerts on this device"
                value={prefs.pushEnabled}
                disabled={savingPrefKey === 'pushEnabled'}
                onValueChange={(next) => void handleTogglePreference('pushEnabled', next)}
              />
              <Divider />
              <SwitchRow
                label="Order & Trip Updates"
                description="Status updates for orders, rides, and deliveries"
                value={prefs.orderUpdates}
                disabled={!prefs.pushEnabled || savingPrefKey === 'orderUpdates'}
                onValueChange={(next) => void handleTogglePreference('orderUpdates', next)}
              />
              <Divider />
              <SwitchRow
                label="Offers & Promotions"
                description="Discounts, coupons, and special deals"
                value={prefs.promotions}
                disabled={!prefs.pushEnabled || savingPrefKey === 'promotions'}
                onValueChange={(next) => void handleTogglePreference('promotions', next)}
              />
              <Divider />
              <SwitchRow
                label="Security Alerts"
                description="New sign-ins and device session changes"
                value={prefs.securityAlerts}
                disabled={!prefs.pushEnabled || savingPrefKey === 'securityAlerts'}
                onValueChange={(next) => void handleTogglePreference('securityAlerts', next)}
              />
            </Surface>
          )}
        </View>
      ) : null}

      {generalItems.length > 0 ? <SettingsList title="Preferences" items={generalItems} /> : null}

      <View className="gap-2.5">
        <Text className="px-1.5 text-xs font-bold tracking-wider text-muted uppercase">
          Active Sessions
        </Text>
        {sessionsLoading && !sessionsLoaded ? (
          <View className="gap-2.5">
            <SkeletonCard lines={2} />
            <SkeletonCard lines={2} />
          </View>
        ) : sessionsError && !sessionsLoaded ? (
          <ScreenErrorState
            title="Unable to load sessions"
            message={sessionsError}
            retryLabel="Retry"
            onRetry={() => {
              setSessionsLoading(true);
              void fetchSessions();
            }}
          />
        ) : (
          <DeviceSessionsList
            sessions={sessions}
            onRevoke={(sessionId) => void handleRevoke(sessionId)}
            onRevokeOthers={handleRevokeOthers ? () => void handleRevokeOthers() : undefined}
          />
        )}
      </View>

      {accessItems.length > 0 ? <SettingsList title="Access" items={accessItems} /> : null}

      {onEditProfile ? (
        <SettingsList
          title="Profile"
          items={[
            {
              title: 'Edit Profile',
              subtitle: 'Update your photo, name, and email',
              leading: <HugeiconsIcon icon={UserEdit01Icon} size={20} color={mutedColor} />,
              trailing: <ProfileMenuChevron />,
              onPress: onEditProfile,
            },
          ]}
        />
      ) : null}

      {aboutItems.length > 0 ? <SettingsList title="Support & Legal" items={aboutItems} /> : null}

      <View className="gap-2">
        <Text className="px-1.5 text-xs font-bold tracking-wider text-muted uppercase">
          Session
        </Text>
        <SignOutButton onSignOut={onSignOut} />
      </View>

      {onDeleteAccount ? (
        <View className="gap-2">
          <Text className="px-1.5 text-xs font-bold tracking-wider text-muted uppercase">
            Danger Zone
          </Text>
          <Card className="gap-3 rounded-3xl border border-danger/30 bg-surface p-4">
            <View className="gap-1">
              <Text className="text-sm font-semibold text-foreground">Delete Account</Text>
              <Text className="text-xs leading-5 text-muted">{deleteAccountDescription}</Text>
            </View>
            <Button variant="danger" onPress={handleDeleteAccount}>
              <Button.Label>Delete Account</Button.Label>
            </Button>
          </Card>
        </View>
      ) : null}

      <Surface className="flex-row items-center justify-between rounded-3xl border border-border bg-surface px-4 py-3.5">
        <Text className="text-sm font-medium text-foreground">App Version</Text>
        <Text className="text-sm text-muted">{appVersion}</Text>
      </Surface>
    </ScrollView>
  );
}
