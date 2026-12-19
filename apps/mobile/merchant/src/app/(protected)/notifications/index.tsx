import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import {
  ScrollView,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Chip } from 'heroui-native';
import { AppEmptyState, BrandHeader, NotificationList, useLivePolling, useToast ,  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';

interface NotificationRecord {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  isRead: boolean;
  type?: string;
  orderId?: string;
  data?: {
    orderId?: string;
    productId?: string;
    itemId?: string;
    ticketId?: string;
    type?: string;
  };
}

export default function MerchantNotificationsScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [markingAll, setMarkingAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      setLoadError(null);
      const list = await mobileMerchantApi.request<NotificationRecord[]>('/notifications');
      setItems(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load notifications';
      setLoadError(msg);
      showToast({
        title: 'Notifications unavailable',
        description: msg,
        tone: 'danger',
      });
    }
  }, [showToast]);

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
      await mobileMerchantApi.request('/notifications/read-all', { method: 'PATCH' });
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
      {loadError ? (
        <AppEmptyState
          title="Could not load notifications"
          description={loadError}
          action={
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setLoading(true);
                void loadNotifications().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <AppEmptyState
          title="All caught up"
          description="Order alerts, payout updates, and store notifications will appear here."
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
            const data = target?.data;
            const orderId = data?.orderId ?? target?.orderId;
            const productId = data?.productId ?? data?.itemId;
            const ticketId = data?.ticketId;
            const notifType = (data?.type ?? target?.type ?? '').toLowerCase();

            void (async () => {
              try {
                await mobileMerchantApi.request(`/notifications/${id}/read`, { method: 'PATCH' });
                setItems((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
              } catch {
                // ignore transient read-mark errors
              }

              if (orderId) {
                router.push(`/orders/${encodeURIComponent(orderId)}`);
              } else if (productId) {
                router.push(`/products/${productId}`);
              } else if (ticketId) {
                router.push(`/support/tickets/${ticketId}`);
              } else if (notifType.includes('payment') || notifType.includes('earnings')) {
                router.push('/earnings');
              } else if (notifType.includes('inventory') || notifType.includes('low_stock')) {
                router.push('/inventory');
              } else if (notifType.includes('verification') || notifType.includes('store')) {
                router.push('/(protected)/(tabs)/store');
              } else if (notifType.includes('offer') || notifType.includes('promo')) {
                router.push('/offers');
              } else if (notifType.includes('support')) {
                router.push('/support');
              }
            })();
          }}
        />
      )}
    </ScrollView>
  );
}
