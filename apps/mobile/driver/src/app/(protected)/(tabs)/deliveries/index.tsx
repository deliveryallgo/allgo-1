import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card } from 'heroui-native';
import type { DeliveryJobSummary } from '@org/types';
import { AppEmptyState, DeliveryJobCard, SearchBar, SegmentedControl, useLivePolling, useToast } from '@org/ui-mobile';
import { mobileDriverApi } from '../../../../lib/auth';

type DeliveryTab = 'all' | 'active' | 'available';

export default function DriverDeliveriesScreen() {
  const { showToast } = useToast();
  const [activeJobs, setActiveJobs] = useState<DeliveryJobSummary[]>([]);
  const [jobs, setJobs] = useState<DeliveryJobSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTab, setSelectedTab] = useState<DeliveryTab>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadDeliveries = useCallback(async () => {
    try {
      setLoadError(null);
      const [activeList, availableList] = await Promise.all([
        mobileDriverApi
          .request<DeliveryJobSummary[]>('/partners/deliveries/active')
          .catch(() => []),
        mobileDriverApi.request<DeliveryJobSummary[]>('/partners/deliveries/available'),
      ]);
      setActiveJobs(activeList);
      setJobs(availableList);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch deliveries';
      setLoadError(message);
      showToast({
        title: 'Failed to load deliveries',
        description: message,
        tone: 'danger',
      });
    }
  }, [showToast]);

  useEffect(() => {
    setLoading(true);
    void loadDeliveries().finally(() => setLoading(false));
  }, [loadDeliveries]);

  useLivePolling(loadDeliveries, 10_000, true);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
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
        <RefreshControl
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

      {loadError ? (
        <AppEmptyState
          title="Unable to load deliveries"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadDeliveries().finally(() => setLoading(false));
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
