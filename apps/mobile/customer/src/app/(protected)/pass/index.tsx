import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Button, Card, Chip, Typography } from 'heroui-native';
import type {
  CustomerPassEntitlements,
  CustomerPassFeatureDefinition,
  CustomerPassTier,
} from '@org/constants';
import {
  AppEmptyState,
  AppLoader,
  AppRefreshControl,
  BrandHeader,
  SegmentedControl,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

interface PassPlanResponse {
  tier: CustomerPassTier;
  name: string;
  tagline: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  currency: 'INR';
  recommended?: boolean;
  featureDetails: CustomerPassFeatureDefinition[];
}

interface ActivePassResponse {
  subscription: {
    id: string;
    planTier: CustomerPassTier;
    billingCycle: 'monthly' | 'annual';
    priceAmount: string;
    status: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  } | null;
  plan: PassPlanResponse | null;
  entitlements: CustomerPassEntitlements;
}

export default function CustomerAllGoPassScreen() {
  const { showToast } = useToast();
  const [plans, setPlans] = useState<PassPlanResponse[]>([]);
  const [activePass, setActivePass] = useState<ActivePassResponse | null>(null);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyTier, setBusyTier] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPassData = useCallback(async () => {
    setError(null);
    try {
      const [planList, mine] = await Promise.all([
        mobileCustomerApi.request<PassPlanResponse[]>('/subscriptions/pass/plans'),
        mobileCustomerApi.request<ActivePassResponse>('/subscriptions/pass/mine'),
      ]);
      setPlans(planList);
      setActivePass(mine);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load AllGo Pass plans');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadPassData();
  }, [loadPassData]);

  const handleSubscribe = async (planTier: CustomerPassTier) => {
    setBusyTier(planTier);
    try {
      const result = await mobileCustomerApi.request<ActivePassResponse>(
        '/subscriptions/pass/subscribe',
        {
          method: 'POST',
          body: JSON.stringify({ planTier, billingCycle }),
        },
      );
      setActivePass(result);
      showToast(`${result.plan?.name ?? 'AllGo Pass'} activated!`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not activate subscription', 'error');
    } finally {
      setBusyTier(null);
    }
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await mobileCustomerApi.request('/subscriptions/pass/cancel', { method: 'DELETE' });
      showToast('Auto-renewal cancelled. Benefits remain active until period end.');
      await loadPassData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not cancel subscription', 'error');
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return <AppLoader label="Loading AllGo Pass…" />;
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
            void loadPassData();
          }}
        />
      }
    >
      <BrandHeader
        title="AllGo Pass"
        subtitle="No Ads, Early Features, Stop-Wise Rides & Multi-Vertical Combos"
        badge={
          activePass?.subscription ? (
            <Chip size="sm" variant="soft" color="success">
              <Chip.Label>{activePass.plan?.name ?? 'Active'}</Chip.Label>
            </Chip>
          ) : (
            <Chip size="sm" variant="soft" color="accent">
              <Chip.Label>Membership</Chip.Label>
            </Chip>
          )
        }
      />

      {activePass?.subscription ? (
        <Card className="gap-3 rounded-3xl border border-success/40 bg-success/10 p-4">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1 gap-0.5">
              <Typography className="text-base font-bold text-foreground">
                {activePass.plan?.name ?? 'AllGo Pass'} Active
              </Typography>
              <Typography className="text-xs text-muted">
                {activePass.subscription.cancelAtPeriodEnd
                  ? `Ends on ${new Date(activePass.subscription.currentPeriodEnd).toLocaleDateString()}`
                  : `Renews on ${new Date(activePass.subscription.currentPeriodEnd).toLocaleDateString()} (${activePass.subscription.billingCycle})`}
              </Typography>
            </View>
            {!activePass.subscription.cancelAtPeriodEnd ? (
              <Button
                size="sm"
                variant="secondary"
                isDisabled={cancelling}
                onPress={() => void handleCancel()}
              >
                <Button.Label>{cancelling ? 'Cancelling…' : 'Cancel Renewal'}</Button.Label>
              </Button>
            ) : null}
          </View>
        </Card>
      ) : null}

      <SegmentedControl
        options={[
          { label: 'Monthly', value: 'monthly' },
          { label: 'Annual (Save 25%)', value: 'annual' },
        ]}
        value={billingCycle}
        onChange={(next) => setBillingCycle(next as 'monthly' | 'annual')}
      />

      {error ? (
        <AppEmptyState
          title="Could not load plans"
          description={error}
          action={
            <Button size="sm" variant="secondary" onPress={() => void loadPassData()}>
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : (
        <View className="gap-4">
          {plans.map((plan) => {
            const isCurrent = activePass?.subscription?.planTier === plan.tier;
            const price =
              billingCycle === 'annual' ? plan.annualPriceInr : plan.monthlyPriceInr;
            const cycleSuffix = billingCycle === 'annual' ? '/year' : '/month';

            return (
              <Card
                key={plan.tier}
                variant="secondary"
                className={`gap-3 rounded-3xl border p-4 ${
                  plan.recommended ? 'border-accent' : 'border-border'
                }`}
              >
                <View className="flex-row items-start justify-between gap-2">
                  <View className="flex-1 gap-1">
                    <View className="flex-row items-center gap-2">
                      <Typography className="text-lg font-extrabold text-foreground">
                        {plan.name}
                      </Typography>
                      {plan.recommended ? (
                        <Chip size="sm" variant="soft" color="accent">
                          <Chip.Label>Best Value</Chip.Label>
                        </Chip>
                      ) : null}
                    </View>
                    <Typography className="text-xs text-muted">{plan.tagline}</Typography>
                  </View>
                  <View className="items-end">
                    <Typography className="text-xl font-extrabold text-foreground">
                      ₹{price}
                    </Typography>
                    <Typography className="text-[11px] text-muted">{cycleSuffix}</Typography>
                  </View>
                </View>

                <View className="gap-2 border-t border-border/60 pt-3">
                  {plan.featureDetails.map((feature) => (
                    <View key={feature.key} className="flex-row items-start gap-2">
                      <Chip size="sm" variant="soft" color="success">
                        <Chip.Label>✓</Chip.Label>
                      </Chip>
                      <View className="flex-1 gap-0.5">
                        <Typography className="text-xs font-bold text-foreground">
                          {feature.label}
                        </Typography>
                        <Typography className="text-[11px] text-muted">
                          {feature.description}
                        </Typography>
                      </View>
                    </View>
                  ))}
                </View>

                <Button
                  variant={isCurrent ? 'secondary' : 'primary'}
                  isDisabled={isCurrent || busyTier !== null}
                  onPress={() => void handleSubscribe(plan.tier)}
                >
                  <Button.Label>
                    {busyTier === plan.tier
                      ? 'Activating…'
                      : isCurrent
                        ? 'Current Plan'
                        : `Subscribe to ${plan.name}`}
                  </Button.Label>
                </Button>
              </Card>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}
