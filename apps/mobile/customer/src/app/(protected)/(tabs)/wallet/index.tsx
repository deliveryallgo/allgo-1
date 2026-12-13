import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button } from 'heroui-native';
import { AppEmptyState, MoneyText, SkeletonCard } from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../../lib/auth';

interface WalletTransaction {
  id: string;
  type: string;
  amountPaise: number;
  description: string;
  createdAt: string;
}

interface WalletResponse {
  balancePaise: number;
  currency: string;
  transactions: WalletTransaction[];
}

export default function CustomerWalletTab() {
  const [wallet, setWallet] = useState<WalletResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadWallet = useCallback(async () => {
    setError(null);
    try {
      const result = await mobileCustomerApi.request<WalletResponse>('/wallet/mine');
      setWallet(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wallet');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void loadWallet();
          }}
        />
      }
    >
      <Text className="text-xl font-bold text-foreground">My Wallet</Text>
      {loading ? (
        <View className="gap-3">
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : error ? (
        <AppEmptyState
          title="Unable to load wallet"
          description={error}
          action={
            <Button
              onPress={() => {
                setLoading(true);
                void loadWallet();
              }}
            >
              <Button.Label>Retry</Button.Label>
            </Button>
          }
        />
      ) : wallet ? (
        <>
          <View className="gap-3 rounded-3xl bg-accent p-5">
            <Text className="text-sm font-semibold text-accent-foreground">Wallet balance</Text>
            <MoneyText amount={wallet.balancePaise / 100} currency={wallet.currency} />
            <Text className="text-xs text-accent-foreground">Add money is unavailable</Text>
          </View>
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              variant="secondary"
              onPress={() => router.push('/services' as never)}
            >
              <Button.Label>Services</Button.Label>
            </Button>
            <Button className="flex-1" variant="secondary" onPress={() => router.push('/support' as never)}>
              <Button.Label>Help</Button.Label>
            </Button>
          </View>
          <Text className="text-base font-bold text-foreground">Recent transactions</Text>
          {wallet.transactions.length ? (
            wallet.transactions.map((transaction) => (
              <View
                key={transaction.id}
                className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4"
              >
                <View className="flex-1 gap-1">
                  <Text className="text-sm font-semibold text-foreground">
                    {transaction.description}
                  </Text>
                  <Text className="text-xs text-muted">
                    {new Date(transaction.createdAt).toLocaleDateString()}
                  </Text>
                </View>
                <Text
                  className={`text-sm font-bold ${transaction.amountPaise >= 0 ? 'text-success' : 'text-foreground'}`}
                >
                  {transaction.amountPaise >= 0 ? '+' : '-'}₹
                  {(Math.abs(transaction.amountPaise) / 100).toFixed(2)}
                </Text>
              </View>
            ))
          ) : (
            <AppEmptyState
              title="No transactions yet"
              description="Verified refunds and cashback will appear here."
            />
          )}
        </>
      ) : null}
    </ScrollView>
  );
}
