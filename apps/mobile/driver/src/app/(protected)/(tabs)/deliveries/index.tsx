import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Button, Card } from 'heroui-native';
import { Ionicons } from '@expo/vector-icons';
import type { DeliveryJobSummary } from '@org/types';
import { AppEmptyState, DeliveryJobCard, SearchBar, SegmentedControl, useLivePolling, useToast ,  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../../lib/auth';
import { useDriverEvents } from '../../../../hooks/use-driver-events';
import { useSession } from '../../../../store/session';

type DeliveryTab = 'all' | 'active' | 'available';
type LoadState = 'loading' | 'ready' | 'error' | 'unauthorized';

function isUnauthorizedError(err: unknown): boolean {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (status === 401 || status === 403) return true;
  }
  const message = err instanceof Error ? err.message.toLowerCase() : '';
  return message.includes('401') || message.includes('403') || message.includes('unauthorized');
}

export default function DriverDeliveriesScreen() {
  const { showToast } = useToast();
  const { identity } = useSession();
  const isOnline = Boolean((identity?.mobilityPartner as { isOnline?: boolean } | null)?.isOnline);
  const [activeJobs, setActiveJobs] = useState<DeliveryJobSummary[]>([]);
  const [jobs, setJobs] = useState<DeliveryJobSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTab, setSelectedTab] = useState<DeliveryTab>('all');
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadDeliveries = useCallback(async () => {
    try {
      setLoadError(null);
      const [activeList, availableList] = await Promise.all([
        mobileDriverApi.request<DeliveryJobSummary[]>('/partners/deliveries/active'),
        isOnline
          ? mobileDriverApi.request<DeliveryJobSummary[]>('/partners/deliveries/available')
          : Promise.resolve([]),
      ]);
      setActiveJobs(activeList);
      setJobs(availableList);
      setLoadState('ready');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch deliveries';
      setLoadError(message);
      setLoadState(isUnauthorizedError(err) ? 'unauthorized' : 'error');
      showToast({
        title: isUnauthorizedError(err) ? 'Session expired' : 'Failed to load deliveries',
        description: message,
        tone: 'danger',
      });
    }
  }, [isOnline, showToast]);

  useEffect(() => {
    setLoadState('loading');
    void loadDeliveries();
  }, [loadDeliveries]);

  useLivePolling(loadDeliveries, 15_000, loadState !== 'unauthorized');

  useDriverEvents({
    enabled: loadState !== 'unauthorized',
    entityTypes: ['order', 'parcel', 'laundry'],
    onEvent: () => {
      void loadDeliveries();
    },
  });

  if (loadState === 'loading') {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadState === 'unauthorized') {
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <AppEmptyState
          title="Unauthorized access"
          description={loadError ?? 'Your driver session is no longer valid. Please sign in again.'}
          action={
            <Button onPress={() => router.replace('/(auth)/login')}>
              <Button.Label>Sign In</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchesQuery = (job: DeliveryJobSummary) => {
    if (!normalizedQuery) return true;
    return (
      job.id.toLowerCase().includes(normalizedQuery) ||
      job.status.toLowerCase().includes(normalizedQuery)
    );
  };

  const filteredActive = activeJobs.filter(matchesQuery);
  const filteredAvailable = jobs.filter(matchesQuery);
  const showActive = selectedTab === 'all' || selectedTab === 'active';
  const showAvailable = selectedTab === 'all' || selectedTab === 'available';

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadDeliveries();
            setRefreshing(false);
          }}
        />
      }
    >
      <SearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Search deliveries by ID or status..."
      />

      <SegmentedControl
        options={[
          { value: 'all', label: 'All' },
          { value: 'active', label: 'Active' },
          { value: 'available', label: 'Available' },
        ]}
        value={selectedTab}
        onChange={setSelectedTab}
      />

      <Card className="gap-2 rounded-3xl border border-border bg-surface p-4">
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-2">
            <Ionicons name="shirt-outline" size={18} color="#2563EB" />
            <Text className="text-sm font-bold text-foreground">Laundry Pickup & Return Legs</Text>
          </View>
          <Button
            size="sm"
            variant="secondary"
            className="rounded-full"
            onPress={() => router.push('/laundry' as never)}
          >
            <Button.Label>Open</Button.Label>
          </Button>
        </View>
        <Text className="text-xs text-muted">
          View available laundry pickups and return deliveries in your area.
        </Text>
      </Card>

      {loadState === 'error' && loadError ? (
        <AppEmptyState
          title="Unable to load deliveries"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoadState('loading');
                void loadDeliveries();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : null}

      {showActive && filteredActive.length > 0 ? (
        <View className="gap-3">
          <Text className="text-lg font-semibold text-foreground">Active Deliveries</Text>
          {filteredActive.map((job) => (
            <Card key={job.id} className="rounded-3xl border-2 border-accent bg-surface p-4">
              <View className="gap-2">
                <Text className="text-sm font-bold text-foreground">
                  Delivery #{job.id.slice(0, 8)} · {job.status.replace(/_/g, ' ').toUpperCase()}
                </Text>
                <Button
                  className="rounded-full"
                  onPress={() => router.push(`/delivery/${job.id}`)}
                >
                  <Button.Label>Open Active Delivery</Button.Label>
                </Button>
              </View>
            </Card>
          ))}
        </View>
      ) : showActive && selectedTab === 'active' && !loadError ? (
        <AppEmptyState
          title="No active deliveries"
          description={normalizedQuery ? 'No active deliveries match your search.' : 'Accept an available delivery to get started.'}
        />
      ) : null}

      {showAvailable ? (
        <>
          <Text className="text-lg font-semibold text-foreground">Available Deliveries</Text>
          {filteredAvailable.length === 0 ? (
            <AppEmptyState
              title="No deliveries available"
              description={normalizedQuery ? 'No available deliveries match your search.' : 'Pull down to refresh for new delivery jobs.'}
            />
          ) : (
            filteredAvailable.map((job) => (
              <DeliveryJobCard
                key={job.id}
                job={job}
                onAccept={async (jobId) => {
                  try {
                    await mobileDriverApi.request(`/partners/deliveries/${jobId}/accept`, {
                      method: 'POST',
                    });
                    router.push(`/delivery/${jobId}`);
                  } catch (err) {
                    showToast({
                      title: 'Accept failed',
                      description: err instanceof Error ? err.message : 'Unable to accept job',
                      tone: 'danger',
                    });
                  }
                }}
              />
            ))
          )}
        </>
      ) : null}
    </ScrollView>
  );
}
