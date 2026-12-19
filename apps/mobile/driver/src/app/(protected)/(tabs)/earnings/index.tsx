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
import {
  AppEmptyState,
  EarningsList,
  PayoutCard,
  SegmentedControl,
  useToast,
  AppLoader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { mobileDriverApi } from '../../../../lib/auth';

interface PartnerEarningSummary {
  id: string;
  sourceType: string;
  sourceId: string;
  grossAmount: string;
  platformCommission: string;
  netAmount: string;
  createdAt: string;
}

interface PartnerPayoutRow {
  id: string;
  amount: string;
  currency: string;
  status: string;
  createdAt: string;
}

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
  items?: PartnerEarningSummary[];
}

interface CodLedgerSummary {
  floatingCashAmount: number;
  floatingCashLimit: number;
  limitExceeded: boolean;
  deliveredCodOrdersCount: number;
  currency: string;
}

type EarningsTab = 'summary' | 'ledger' | 'payouts';

export default function DriverEarningsScreen() {
  const { showToast } = useToast();
  const [selectedTab, setSelectedTab] = useState<EarningsTab>('summary');
  const [earnings, setEarnings] = useState<EarningsSummary>({});
  const [ledgerItems, setLedgerItems] = useState<PartnerEarningSummary[]>([]);
  const [payouts, setPayouts] = useState<PartnerPayoutRow[]>([]);
  const [ratings, setRatings] = useState<PartnerRatingRow[]>([]);
  const [codLedger, setCodLedger] = useState<CodLedgerSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setLoadError(null);
      const [summary, ledger, payoutList, ratingList, codLedgerData] = await Promise.all([
        mobileDriverApi.request<EarningsSummary>('/partners/earnings/summary'),
        mobileDriverApi.request<PartnerEarningSummary[]>('/partners/earnings').catch(() => []),
        mobileDriverApi.request<PartnerPayoutRow[]>('/partners/payouts').catch(() => []),
        mobileDriverApi.request<PartnerRatingRow[]>('/partners/ratings').catch(() => []),
        mobileDriverApi
          .request<CodLedgerSummary | null>('/partners/me/cod-ledger')
          .catch(() => null),
      ]);
      setEarnings(summary);
      setLedgerItems(Array.isArray(ledger) ? ledger : []);
      setPayouts(Array.isArray(payoutList) ? payoutList : []);
      setRatings(Array.isArray(ratingList) ? ratingList : []);
      setCodLedger(codLedgerData);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to fetch earnings';
      setLoadError(message);
      showToast({
        title: 'Failed to load earnings',
        description: message,
        tone: 'danger',
      });
    }
  }, [showToast]);

  useEffect(() => {
    setLoading(true);
    void loadData().finally(() => setLoading(false));
  }, [loadData]);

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
          title="Unable to load earnings"
          description={loadError}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadData().finally(() => setLoading(false));
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      </View>
    );
  }

  const items = ledgerItems.length > 0 ? ledgerItems : (earnings.items ?? []);
  const availableBalance = Number(earnings.availableBalance ?? 0);
  const totalEarnings = Number(earnings.totalEarnings ?? 0);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <AppRefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await loadData();
            setRefreshing(false);
          }}
        />
      }
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-lg font-semibold text-foreground">Earnings & Payouts</Text>
        <Button
          size="sm"
          variant="secondary"
          className="rounded-full"
          onPress={() => router.push('/performance')}
        >
          <Button.Label>Performance</Button.Label>
        </Button>
      </View>

      <SegmentedControl
        options={[
          { value: 'summary', label: 'Summary' },
          { value: 'ledger', label: 'Ledger' },
          { value: 'payouts', label: 'Payouts' },
        ]}
        value={selectedTab}
        onChange={setSelectedTab}
      />

      {selectedTab === 'summary' ? (
        <>
          <PayoutCard
            availableBalance={availableBalance}
            onRequestPayout={async () => {
              if (availableBalance <= 0) {
                showToast({
                  title: 'No balance available',
                  description: 'Complete deliveries or rides before requesting a payout.',
                  tone: 'warning',
                });
                return;
              }
              try {
                await mobileDriverApi.request('/partners/payouts/request', {
                  method: 'POST',
                  body: JSON.stringify({
                    amount: availableBalance,
                    currency: earnings.currency ?? 'INR',
                  }),
                });
                showToast({ title: 'Payout requested', tone: 'success' });
                await loadData();
              } catch (err) {
                showToast({
                  title: 'Payout request failed',
                  description: err instanceof Error ? err.message : 'Unable to request payout',
                  tone: 'danger',
                });
              }
            }}
          />

          <View className="gap-2">
            {codLedger ? (
              <Card
                className={`mb-2 gap-1.5 rounded-2xl border p-3.5 ${
                  codLedger.limitExceeded
                    ? 'border-danger/40 bg-danger/10'
                    : 'border-border bg-surface'
                }`}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-bold text-foreground">COD Cash-in-Hand</Text>
                  {codLedger.limitExceeded ? (
                    <Text className="text-xs font-extrabold text-danger">Limit Reached</Text>
                  ) : null}
                </View>
                <Text className="text-base font-extrabold text-foreground tabular-nums">
                  ₹{codLedger.floatingCashAmount.toFixed(2)} / ₹{codLedger.floatingCashLimit}
                </Text>
                <Text className="text-xs text-muted">
                  {codLedger.deliveredCodOrdersCount} delivered COD order(s) recorded
                </Text>
              </Card>
            ) : null}

            <View className="flex-row items-center justify-between">
              <Text className="text-base font-semibold text-foreground">Customer Ratings</Text>
              {ratings.length > 0 ? (
                <Text className="text-xs font-bold text-accent">
                  {(
                    ratings.reduce((sum, r) => sum + Number(r.rating || 0), 0) / ratings.length
                  ).toFixed(1)}{' '}
                  ★ ({ratings.length})
                </Text>
              ) : null}
            </View>
            {ratings.length === 0 ? (
              <Card className="rounded-2xl border border-border bg-surface p-3">
                <Text className="text-xs text-muted">No customer ratings yet.</Text>
              </Card>
            ) : (
              ratings.slice(0, 5).map((r) => (
                <Card key={r.id} className="rounded-2xl border border-border bg-surface p-3">
                  <View className="gap-1">
                    <Text className="text-sm font-bold text-foreground">{r.rating} ★</Text>
                    {r.comment ? <Text className="text-xs text-muted">{r.comment}</Text> : null}
                  </View>
                </Card>
              ))
            )}
          </View>
        </>
      ) : null}

      {selectedTab === 'ledger' ? (
        <EarningsList items={items} totalEarnings={totalEarnings} />
      ) : null}

      {selectedTab === 'payouts' ? (
        payouts.length > 0 ? (
          <View className="gap-2">
            <Text className="text-base font-semibold text-foreground">Payout History</Text>
            {payouts.map((p) => (
              <Card key={p.id} className="rounded-2xl border border-border bg-surface p-3">
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-semibold text-foreground">
                    {p.currency} {p.amount}
                  </Text>
                  <Text className="text-xs font-medium text-muted capitalize">{p.status}</Text>
                </View>
              </Card>
            ))}
          </View>
        ) : (
          <AppEmptyState
            title="No payouts yet"
            description="Your requested payouts will appear here."
          />
        )
      ) : null}
    </ScrollView>
  );
}
