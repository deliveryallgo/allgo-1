import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Button, Tabs } from 'heroui-native';
import {
  AppEmptyState,
  AppFlashList,
  NotificationItem,
  NotificationListSkeleton,
  ScreenErrorState,
  useLivePolling,
  useToast,
} from '@org/ui-mobile';
import { API_CONFIG, getApiErrorMessage } from '../../../config/api';
import type { NotificationRecord } from '../../../services/api/notifications.api';
import { useNotificationsStore } from '../../../store/notifications.store';

export default function CustomerNotificationsScreen() {
  const { showToast } = useToast();
  const items = useNotificationsStore((s) => s.items);
  const loading = useNotificationsStore((s) => s.loading);
  const refreshing = useNotificationsStore((s) => s.refreshing);
  const error = useNotificationsStore((s) => s.error);
  const hasLoaded = useNotificationsStore((s) => s.hasLoaded);
  const fetchNotifications = useNotificationsStore((s) => s.fetchNotifications);
  const markAsRead = useNotificationsStore((s) => s.markAsRead);
  const markAllAsRead = useNotificationsStore((s) => s.markAllAsRead);

  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [markingAll, setMarkingAll] = useState(false);

  const loadNotifications = useCallback(
    async (refresh = false) => {
      try {
        await fetchNotifications({ refresh });
      } catch (err) {
        if (refresh) {
          showToast({
            title: 'Notifications unavailable',
            description: getApiErrorMessage(err, 'Unable to load notifications'),
            tone: 'danger',
          });
        }
      }
    },
    [fetchNotifications, showToast],
  );

  useEffect(() => {
    void loadNotifications(false);
  }, [loadNotifications]);

  useLivePolling(() => {
    void fetchNotifications({ refresh: false }).catch(() => undefined);
  }, API_CONFIG.notificationsPollMs, true);

  const unreadCount = useMemo(() => items.filter((n) => !n.isRead).length, [items]);
  const filteredItems = useMemo(
    () => (filter === 'unread' ? items.filter((n) => !n.isRead) : items),
    [filter, items],
  );

  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await markAllAsRead();
      showToast({ title: 'All notifications marked as read', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: getApiErrorMessage(err, 'Unable to mark notifications as read'),
        tone: 'danger',
      });
    } finally {
      setMarkingAll(false);
    }
  };

  const header = (
    <View className="mb-3 gap-3">
      <View className="flex-row items-center justify-between gap-2">
        <Tabs
          value={filter}
          onValueChange={(next) => setFilter(next as 'all' | 'unread')}
          variant="secondary"
          className="flex-1"
        >
          <Tabs.List>
            <Tabs.Indicator />
            <Tabs.Trigger value="all">
              <Tabs.Label className="text-xs font-semibold">{`All (${items.length})`}</Tabs.Label>
            </Tabs.Trigger>
            <Tabs.Trigger value="unread">
              <Tabs.Label className="text-xs font-semibold">{`Unread (${unreadCount})`}</Tabs.Label>
            </Tabs.Trigger>
          </Tabs.List>
        </Tabs>
        {items.length > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            isDisabled={markingAll || unreadCount === 0}
            onPress={() => void handleMarkAllAsRead()}
          >
            <Button.Label>{markingAll ? 'Marking...' : 'Mark all as read'}</Button.Label>
          </Button>
        ) : null}
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <AppFlashList<NotificationRecord>
        data={loading && !hasLoaded ? [] : error && items.length === 0 ? [] : filteredItems}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshing={refreshing}
        onRefresh={() => void loadNotifications(true)}
        ListHeaderComponent={header}
        ItemSeparatorComponent={() => <View className="h-2.5" />}
        renderItem={({ item }) => (
          <NotificationItem
            item={item}
            onPress={(id) => {
              void markAsRead(id);
            }}
          />
        )}
        ListEmptyComponent={
          loading && !hasLoaded ? (
            <NotificationListSkeleton count={5} />
          ) : error && items.length === 0 ? (
            <ScreenErrorState
              title="Notifications unavailable"
              message={error}
              onRetry={() => void loadNotifications(true)}
            />
          ) : items.length === 0 ? (
            <AppEmptyState
              title="All caught up"
              description="Order status alerts, driver updates, and ride handoffs will appear here."
            />
          ) : (
            <AppEmptyState
              title="No unread notifications"
              description="You have read all your recent notifications."
              action={
                <Button size="sm" variant="secondary" onPress={() => setFilter('all')}>
                  <Button.Label>Show All</Button.Label>
                </Button>
              }
            />
          )
        }
      />
    </View>
  );
}
