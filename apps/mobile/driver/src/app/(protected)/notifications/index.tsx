import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  ScrollView,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Button, Chip } from 'heroui-native';
import { AppEmptyState, BrandHeader, NotificationList, useLivePolling, useToast ,  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../lib/auth';

interface NotificationRecord {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  isRead: boolean;
  type?: string;
  data?: Record<string, unknown>;
}

function resolveNotificationRoute(item: NotificationRecord): string | null {
  const data = item.data ?? {};
  const deliveryId = data['deliveryId'] ?? data['jobId'];
  if (typeof deliveryId === 'string' && deliveryId.trim()) {
    return `/delivery/${encodeURIComponent(deliveryId.trim())}`;
  }
  const rideId = data['rideId'] ?? data['tripId'];
  if (typeof rideId === 'string' && rideId.trim()) {
    return '/rides';
  }
  const laundryId = data['bookingId'] ?? data['laundryBookingId'];
  if (typeof laundryId === 'string' && laundryId.trim()) {
    return `/laundry/${encodeURIComponent(laundryId.trim())}`;
  }
  const ticketId = data['ticketId'];
  if (typeof ticketId === 'string' && ticketId.trim()) {
    return `/support/tickets/${encodeURIComponent(ticketId.trim())}`;
  }
  const type = (item.type ?? '').toLowerCase();
  if (type.includes('laundry')) {
    return '/laundry';
  }
  if (type.includes('earnings') || type.includes('payout')) {
    return '/(protected)/(tabs)/earnings';
  }
  if (type.includes('support')) {
    return '/support';
  }
  return null;
}

export default function DriverNotificationsScreen() {
  const { showToast } = useToast();
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [markingAll, setMarkingAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    setLoadError(null);
    try {
      const list = await mobileDriverApi.request<NotificationRecord[]>('/notifications');
      setItems(list);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load notifications');
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void loadNotifications().finally(() => setLoading(false));
  }, [loadNotifications]);

  useLivePolling(loadNotifications, 15_000, true);

  const unreadCount = useMemo(() => items.filter((n) => !n.isRead).length, [items]);
  const filteredItems = useMemo(
    () => (filter === 'unread' ? items.filter((n) => !n.isRead) : items),
    [filter, items],
  );

  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await mobileDriverApi.request('/notifications/read-all', { method: 'PATCH' });
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
      showToast({ title: 'All notifications marked as read', tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to mark notifications as read',
        tone: 'danger',
      });
    } finally {
      setMarkingAll(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadNotifications();
            setRefreshing(false);
          }}
        />
      }
    >
      <BrandHeader subtitle="NOTIFICATIONS & UPDATES" />
      {loadError ? (
        <AppEmptyState
          title="Notifications unavailable"
          description={loadError}
          action={
            <Button
              size="sm"
              onPress={() => {
                setLoading(true);
                void loadNotifications().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : (
        <>
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <View className="flex-row gap-2">
              {(
                [
                  { key: 'all', label: `All (${items.length})` },
                  { key: 'unread', label: `Unread (${unreadCount})` },
                ] as const
              ).map((tab) => {
                const active = filter === tab.key;
                return (
                  <Chip
                    key={tab.key}
                    size="md"
                    variant={active ? 'primary' : 'secondary'}
                    color={active ? 'accent' : 'default'}
                    onPress={() => setFilter(tab.key)}
                  >
                    <Chip.Label className="text-xs font-semibold">{tab.label}</Chip.Label>
                  </Chip>
                );
              })}
            </View>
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
          {items.length === 0 ? (
            <AppEmptyState
              title="All caught up"
              description="Delivery alerts, ride updates, and payout notifications will appear here."
            />
          ) : filteredItems.length === 0 ? (
            <AppEmptyState
              title="No unread notifications"
              description="You have read all your recent notifications."
              action={
                <Button size="sm" variant="secondary" onPress={() => setFilter('all')}>
                  <Button.Label>Show All</Button.Label>
                </Button>
              }
            />
          ) : (
            <NotificationList
              items={filteredItems as never}
              onPressItem={(id: string) => {
                const target = items.find((n) => n.id === id);
                void (async () => {
                  try {
                    await mobileDriverApi.request(`/notifications/${id}/read`, { method: 'PATCH' });
                    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
                  } catch {
                    // ignore transient read-mark errors
                  }
                  if (target) {
                    const route = resolveNotificationRoute(target);
                    if (route) {
                      router.push(route as never);
                    }
                  }
                })();
              }}
            />
          )}
        </>
      )}
    </ScrollView>
  );
}
