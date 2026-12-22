import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Avatar, Button, Card, Chip, Typography } from 'heroui-native';
import {
  AppEmptyState,
  AppLoader,
  AppRefreshControl,
  BrandHeader,
} from '@org/ui-mobile';
import { mobileMerchantApi } from '../../../lib/auth';
import { useSession } from '../../../store/session';

interface StoreSubscriberRow {
  subscriptionId: string;
  customerId: string;
  displayName: string;
  avatarUrl: string | null;
  followedAt: string;
  notifyNewProducts: boolean;
  notifyOffers: boolean;
  notifyAnnouncements: boolean;
}

interface StoreSubscribersResponse {
  storeId: string;
  storeName: string;
  totalSubscribers: number;
  subscribers: StoreSubscriberRow[];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'C';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function MerchantSubscribersScreen() {
  const { identity, activeStore, refreshIdentity, refreshStudioBootstrap } = useSession();
  const [data, setData] = useState<StoreSubscribersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSubscribers = useCallback(async () => {
    setError(null);
    try {
      const [me, studio] = await Promise.all([
        identity ? Promise.resolve(identity) : refreshIdentity(),
        refreshStudioBootstrap(),
      ]);
      const resolvedStore =
        studio?.stores.find((s) => s.id === activeStore?.id) ?? studio?.stores[0] ?? activeStore;
      const membership = me?.merchantMemberships[0] as { storeId?: string } | undefined;
      const storeId = resolvedStore?.id ?? membership?.storeId ?? null;
      if (!storeId) {
        setData(null);
        return;
      }
      const response = await mobileMerchantApi.request<StoreSubscribersResponse>(
        `/subscriptions/stores/${storeId}/subscribers`,
      );
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load subscribers');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeStore, identity, refreshIdentity, refreshStudioBootstrap]);

  useEffect(() => {
    void loadSubscribers();
  }, [loadSubscribers]);

  if (loading) {
    return <AppLoader label="Loading channel subscribers…" />;
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-10"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadSubscribers();
          }}
        />
      }
    >
      <BrandHeader
        title="Channel Subscribers"
        subtitle={
          data?.storeName
            ? `Customers following ${data.storeName} for new items & offers`
            : 'Customers following your store channel'
        }
        badge={
          <Chip size="sm" variant="soft" color="accent">
            <Chip.Label>
              {data?.totalSubscribers ?? 0}{' '}
              {(data?.totalSubscribers ?? 0) === 1 ? 'Subscriber' : 'Subscribers'}
            </Chip.Label>
          </Chip>
        }
      />

      {error ? (
        <AppEmptyState
          title="Could not load subscribers"
          description={error}
          action={
            <Button size="sm" variant="secondary" onPress={() => void loadSubscribers()}>
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : !data || data.subscribers.length === 0 ? (
        <AppEmptyState
          title="No subscribers yet"
          description="When customers follow your store channel, they will appear here and get notified about your new menu items and offers."
        />
      ) : (
        <View className="gap-3">
          {data.subscribers.map((subscriber) => {
            const followedDate = new Date(subscriber.followedAt);
            const followedLabel = Number.isNaN(followedDate.getTime())
              ? 'Followed recently'
              : `Followed ${followedDate.toLocaleDateString()}`;

            return (
              <Card
                key={subscriber.subscriptionId}
                variant="secondary"
                className="gap-3 rounded-3xl border border-border p-4"
              >
                <View className="flex-row items-center gap-3">
                  <Avatar size="md" alt={subscriber.displayName}>
                    {subscriber.avatarUrl ? (
                      <Avatar.Image source={{ uri: subscriber.avatarUrl }} />
                    ) : null}
                    <Avatar.Fallback>{getInitials(subscriber.displayName)}</Avatar.Fallback>
                  </Avatar>
                  <View className="flex-1 gap-0.5">
                    <Typography className="text-sm font-bold text-foreground">
                      {subscriber.displayName}
                    </Typography>
                    <Typography className="text-xs text-muted">{followedLabel}</Typography>
                  </View>
                  <Chip size="sm" variant="soft" color="success">
                    <Chip.Label>Following</Chip.Label>
                  </Chip>
                </View>

                <View className="flex-row flex-wrap gap-1.5">
                  {subscriber.notifyNewProducts ? (
                    <Chip size="sm" variant="secondary">
                      <Chip.Label>New Items</Chip.Label>
                    </Chip>
                  ) : null}
                  {subscriber.notifyOffers ? (
                    <Chip size="sm" variant="secondary">
                      <Chip.Label>Offers</Chip.Label>
                    </Chip>
                  ) : null}
                  {subscriber.notifyAnnouncements ? (
                    <Chip size="sm" variant="secondary">
                      <Chip.Label>Updates</Chip.Label>
                    </Chip>
                  ) : null}
                </View>
              </Card>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}
