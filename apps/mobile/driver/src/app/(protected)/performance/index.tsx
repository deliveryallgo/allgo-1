import {
  useCallback,
  useEffect,
  useState } from 'react';
import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Button, Card } from 'heroui-native';
import { AppEmptyState, useToast ,  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../lib/auth';

interface PartnerRatingRow {
  id: string;
  rating: number;
  comment?: string | null;
  createdAt?: string;
}

interface EarningsSummary {
  todayTotal?: number | string;
  weekTotal?: number | string;
  availableBalance?: number | string;
  totalEarnings?: number | string;
  currency?: string;
}

export default function DriverPerformanceScreen() {
  const { showToast } = useToast();
  const [ratings, setRatings] = useState<PartnerRatingRow[]>([]);
  const [summary, setSummary] = useState<EarningsSummary>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadPerformance = useCallback(async () => {
    try {
      setLoadError(null);
      const [ratingList, earningsSummary] = await Promise.all([
        mobileDriverApi.request<PartnerRatingRow[]>('/partners/ratings'),
        mobileDriverApi.request<EarningsSummary>('/partners/earnings/summary'),
      ]);
      setRatings(Array.isArray(ratingList) ? ratingList : []);
      setSummary(earningsSummary ?? {});
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch performance metrics';
      setLoadError(message);
      showToast({
        title: 'Failed to load performance',
        description: message,
        tone: 'danger',
      });
    }
  }, [showToast]);

  useEffect(() => {
    setLoading(true);
    void loadPerformance().finally(() => setLoading(false));
  }, [loadPerformance]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <AppLoader size="lg" />
      </View>
    );
  }

  if (loadError) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
        <AppEmptyState
          title="Unable to load performance"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadPerformance().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  const totalRatings = ratings.length;
  const averageRating =
    totalRatings > 0
      ? ratings.reduce((sum, r) => sum + Number(r.rating || 0), 0) / totalRatings
      : 0;
  const starCounts = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: ratings.filter((r) => Math.round(Number(r.rating || 0)) === star).length,
  }));

  const currency = summary.currency ?? 'INR';
  const todayTotal = Number(summary.todayTotal ?? 0);
  const weekTotal = Number(summary.weekTotal ?? 0);
  const totalEarnings = Number(summary.totalEarnings ?? 0);
  const availableBalance = Number(summary.availableBalance ?? 0);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadPerformance();
            setRefreshing(false);
          }}
        />
      }
    >
      <Text className="text-lg font-semibold text-foreground">Earnings Metrics</Text>
      <View className="flex-row flex-wrap gap-3">
        <Card className="min-w-[45%] flex-1 rounded-2xl border border-border bg-surface p-3">
          <Text className="text-xs text-muted">Today</Text>
          <Text className="mt-1 text-base font-bold text-foreground">
            {currency} {todayTotal.toFixed(2)}
          </Text>
        </Card>
        <Card className="min-w-[45%] flex-1 rounded-2xl border border-border bg-surface p-3">
          <Text className="text-xs text-muted">This Week</Text>
          <Text className="mt-1 text-base font-bold text-foreground">
            {currency} {weekTotal.toFixed(2)}
          </Text>
        </Card>
        <Card className="min-w-[45%] flex-1 rounded-2xl border border-border bg-surface p-3">
          <Text className="text-xs text-muted">Total Earnings</Text>
          <Text className="mt-1 text-base font-bold text-foreground">
            {currency} {totalEarnings.toFixed(2)}
          </Text>
        </Card>
        <Card className="min-w-[45%] flex-1 rounded-2xl border border-border bg-surface p-3">
          <Text className="text-xs text-muted">Available Balance</Text>
          <Text className="mt-1 text-base font-bold text-accent">
            {currency} {availableBalance.toFixed(2)}
          </Text>
        </Card>
      </View>

      <Text className="text-lg font-semibold text-foreground">Rating Breakdown</Text>
      <Card className="rounded-2xl border border-border bg-surface p-4">
        <View className="flex-row items-center justify-between">
          <View>
            <Text className="text-2xl font-bold text-foreground">
              {totalRatings > 0 ? averageRating.toFixed(1) : '—'} ★
            </Text>
            <Text className="text-xs text-muted">
              {totalRatings} {totalRatings === 1 ? 'rating' : 'ratings'}
            </Text>
          </View>
          <View className="flex-1 gap-1 pl-6">
            {starCounts.map(({ star, count }) => (
              <View key={star} className="flex-row items-center justify-between">
                <Text className="text-xs font-medium text-muted">{star} ★</Text>
                <Text className="text-xs font-semibold text-foreground">{count}</Text>
              </View>
            ))}
          </View>
        </View>
      </Card>

      <Text className="text-base font-semibold text-foreground">Recent Customer Feedback</Text>
      {ratings.length === 0 ? (
        <AppEmptyState
          title="No ratings yet"
          description="Completed deliveries and rides with customer ratings will appear here."
        />
      ) : (
        ratings.slice(0, 10).map((r) => (
          <Card key={r.id} className="rounded-2xl border border-border bg-surface p-3">
            <View className="gap-1">
              <View className="flex-row items-center justify-between">
                <Text className="text-sm font-bold text-foreground">{r.rating} ★</Text>
                {r.createdAt ? (
                  <Text className="text-xs text-muted">
                    {new Date(r.createdAt).toLocaleDateString()}
                  </Text>
                ) : null}
              </View>
              {r.comment ? <Text className="text-xs text-muted">{r.comment}</Text> : null}
            </View>
          </Card>
        ))
      )}
    </ScrollView>
  );
}
