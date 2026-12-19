import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Typography } from 'heroui-native';
import {
  AppEmptyState,
  MoneyText,
  ScreenErrorState,
  SkeletonCard,
  SectionHeader,
  AppRefreshControl,
} from '@org/ui-mobile';
import { useAsyncResource } from '../../../../hooks/use-async-resource';
import { walletApi } from '../../../../services/api/services.api';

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
  const {
    data: wallet,
    loading,
    refreshing,
    error,
    reload,
    refresh,
  } = useAsyncResource<WalletResponse>(
    () => walletApi.getMine<WalletResponse>(),
    [],
    { errorFallback: 'Unable to load wallet' },
  );

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-4 p-4 pb-8"
      refreshControl={<AppRefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <Typography className="text-xl font-bold tracking-tight text-foreground" accessibilityRole="header">
        My Wallet
      </Typography>
      {loading ? (
        <View className="gap-3">
          <SkeletonCard lines={3} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </View>
      ) : error ? (
        <ScreenErrorState
          title="Unable to load wallet"
          message={error}
          retryLabel="Retry"
          onRetry={() => void reload()}
        />
      ) : wallet ? (
        <>
          <Card className="gap-3 rounded-3xl bg-accent p-5">
            <Typography className="text-sm font-semibold text-accent-foreground">
              Wallet balance
            </Typography>
            <MoneyText amount={wallet.balancePaise / 100} currency={wallet.currency} />
            <Typography className="text-xs text-accent-foreground/80">
              Add money is unavailable
            </Typography>
          </Card>
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              variant="secondary"
              onPress={() => router.push('/services' as never)}
            >
              <Button.Label>Services</Button.Label>
            </Button>
            <Button
              className="flex-1"
              variant="secondary"
              onPress={() => router.push('/support' as never)}
            >
              <Button.Label>Help</Button.Label>
            </Button>
          </View>
          <SectionHeader title="Recent transactions" />
          {wallet.transactions.length ? (
            wallet.transactions.map((transaction) => (
              <Card
                key={transaction.id}
                variant="secondary"
                className="flex-row items-center justify-between gap-3 rounded-2xl border border-border p-4"
              >
                <View className="min-w-0 flex-1 gap-1">
                  <Typography className="text-sm font-semibold text-foreground">
                    {transaction.description}
                  </Typography>
                  <Typography className="text-xs text-muted">
                    {new Date(transaction.createdAt).toLocaleDateString()}
                  </Typography>
                </View>
                <Typography
                  className={`text-sm font-bold ${transaction.amountPaise >= 0 ? 'text-success' : 'text-foreground'}`}
                >
                  {transaction.amountPaise >= 0 ? '+' : '-'}₹
                  {(Math.abs(transaction.amountPaise) / 100).toFixed(2)}
                </Typography>
              </Card>
            ))
          ) : (
            <AppEmptyState
              title="No transactions yet"
              description="Wallet refunds and credits will appear here."
            />
          )}
        </>
      ) : null}
    </ScrollView>
  );
}
