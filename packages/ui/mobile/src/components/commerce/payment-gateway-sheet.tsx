import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { formatCurrency } from '@org/utils';
import { Button } from 'heroui-native';
import { AppBadge, type BadgeTone } from '../primitives/app-badge';
import { AppLoader } from '../primitives/app-loader';
import { BottomSheet } from '../primitives/bottom-sheet';
import { buildHostedCheckoutUrl } from './payment-checkout-url';

export type MobilePaymentGatewayProvider = 'razorpay' | 'stripe' | 'mock' | (string & {});
export type MobilePaymentGatewayStatus = 'initiating' | 'pending' | 'success' | 'failed';

export interface MobilePaymentCheckoutPayload {
  orderId?: string;
  keyId?: string;
  amountPaise?: number;
  currency?: string;
}

export interface PaymentGatewaySheetProps {
  visible: boolean;
  title?: string;
  provider?: MobilePaymentGatewayProvider | null;
  status: MobilePaymentGatewayStatus;
  message: string;
  providerTransactionId?: string | null;
  checkoutPayload?: MobilePaymentCheckoutPayload | null;
  clientSecret?: string | null;
  apiBaseUrl?: string | null;
  stripePublishableKey?: string | null;
  checkoutUrl?: string | null;
  onOpenCheckout?: (url: string) => Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
  onCheckStatus?: () => Promise<boolean | void>;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
}

function readPublicEnv(key: string): string | undefined {
  if (typeof process === 'undefined') return undefined;
  return (process as { env?: Record<string, string | undefined> }).env?.[key];
}

function resolveProviderBadge(provider?: MobilePaymentGatewayProvider | null): {
  label: string;
  tone: BadgeTone;
} {
  if (provider === 'razorpay') return { label: 'Razorpay', tone: 'info' };
  if (provider === 'stripe') return { label: 'Stripe', tone: 'info' };
  if (provider === 'mock') return { label: 'Test Gateway', tone: 'neutral' };
  if (provider) return { label: provider, tone: 'neutral' };
  return { label: 'Online Gateway', tone: 'neutral' };
}

export function PaymentGatewaySheet({
  visible,
  title = 'Online Payment',
  provider,
  status,
  message,
  providerTransactionId,
  checkoutPayload,
  clientSecret,
  apiBaseUrl,
  stripePublishableKey,
  checkoutUrl,
  onOpenCheckout,
  onClose,
  onRetry,
  onCheckStatus,
  primaryActionLabel,
  onPrimaryAction,
}: PaymentGatewaySheetProps) {
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [pollingActive, setPollingActive] = useState(false);
  const [launchingCheckout, setLaunchingCheckout] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);
  const statusRef = useRef(status);
  const pollingRunRef = useRef(0);
  const onCheckStatusRef = useRef(onCheckStatus);

  visibleRef.current = visible;
  statusRef.current = status;
  onCheckStatusRef.current = onCheckStatus;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pollingRunRef.current += 1;
    };
  }, []);

  const runPolling = useCallback(async () => {
    const checkFn = onCheckStatusRef.current;
    if (!checkFn) return;

    const runId = ++pollingRunRef.current;
    setPollingActive(true);

    const step = async (attempt: number): Promise<void> => {
      if (attempt >= 10) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 3000));
      if (
        !mountedRef.current ||
        !visibleRef.current ||
        statusRef.current !== 'pending' ||
        pollingRunRef.current !== runId
      ) {
        return;
      }
      setCheckingStatus(true);
      try {
        const confirmed = await checkFn();
        if (confirmed) return;
      } catch {
        // Continue polling until resolved or closed
      } finally {
        if (mountedRef.current && pollingRunRef.current === runId) {
          setCheckingStatus(false);
        }
      }
      await step(attempt + 1);
    };

    try {
      await step(0);
    } finally {
      if (mountedRef.current && pollingRunRef.current === runId) {
        setPollingActive(false);
        setCheckingStatus(false);
      }
    }
  }, []);

  useEffect(() => {
    if (visible && status === 'pending' && onCheckStatusRef.current) {
      void runPolling();
      return () => {
        pollingRunRef.current += 1;
      };
    }
    pollingRunRef.current += 1;
    setPollingActive(false);
    setCheckingStatus(false);
    return undefined;
  }, [runPolling, status, visible]);

  const handleManualCheckStatus = async () => {
    if (!onCheckStatus || checkingStatus) return;
    setCheckingStatus(true);
    try {
      await onCheckStatus();
    } finally {
      if (mountedRef.current) {
        setCheckingStatus(false);
      }
    }
  };

  const providerBadge = resolveProviderBadge(provider);
  const formattedAmount =
    typeof checkoutPayload?.amountPaise === 'number'
      ? formatCurrency(checkoutPayload.amountPaise / 100, checkoutPayload.currency || 'INR')
      : null;

  const resolvedApiBase = apiBaseUrl ?? readPublicEnv('EXPO_PUBLIC_API_URL');
  const resolvedStripeKey =
    stripePublishableKey ?? readPublicEnv('EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY');
  const resolvedCheckoutUrl =
    checkoutUrl ??
    buildHostedCheckoutUrl({
      apiBaseUrl: resolvedApiBase,
      provider,
      orderId: checkoutPayload?.orderId,
      keyId: checkoutPayload?.keyId,
      amountPaise: checkoutPayload?.amountPaise,
      currency: checkoutPayload?.currency,
      clientSecret,
      stripePublishableKey: resolvedStripeKey,
      title,
    });

  const handleOpenGatewayCheckout = async () => {
    if (!resolvedCheckoutUrl || launchingCheckout) return;
    setLaunchError(null);
    setLaunchingCheckout(true);
    try {
      if (onOpenCheckout) {
        await onOpenCheckout(resolvedCheckoutUrl);
      } else {
        await Linking.openURL(resolvedCheckoutUrl);
      }
      if (mountedRef.current && visibleRef.current && statusRef.current === 'pending') {
        void handleManualCheckStatus();
      }
    } catch (err) {
      if (mountedRef.current) {
        setLaunchError(
          err instanceof Error ? err.message : 'Unable to open gateway checkout browser.',
        );
      }
    } finally {
      if (mountedRef.current) {
        setLaunchingCheckout(false);
      }
    }
  };

  return (
    <BottomSheet
      visible={visible}
      title={title}
      onClose={() => {
        if (status === 'initiating') return;
        onClose();
      }}
    >
      <View className="gap-3.5">
        <View className="flex-row items-center justify-between gap-2">
          <AppBadge label={providerBadge.label} tone={providerBadge.tone} />
          {formattedAmount ? (
            <Text className="text-base font-extrabold text-foreground tabular-nums">
              {formattedAmount}
            </Text>
          ) : null}
        </View>

        <View className="gap-2 rounded-2xl border border-border bg-surface p-4">
          {status === 'initiating' ? (
            <View className="items-center gap-2.5 py-2">
              <AppLoader size="lg" color="accent" />
              <Text className="text-center text-sm font-semibold text-foreground">{message}</Text>
            </View>
          ) : (
            <View className="gap-1.5">
              <View className="flex-row items-center justify-between gap-2">
                <Text
                  className={`text-sm font-bold ${
                    status === 'success'
                      ? 'text-success'
                      : status === 'failed'
                        ? 'text-danger'
                        : 'text-warning'
                  }`}
                >
                  {status === 'success'
                    ? 'Payment Confirmed'
                    : status === 'failed'
                      ? 'Payment Failed'
                      : 'Payment Pending'}
                </Text>
                {pollingActive && status === 'pending' ? (
                  <Text className="text-[11px] font-semibold text-accent">Auto-checking...</Text>
                ) : null}
              </View>

              <Text className="text-xs leading-5 text-muted">{message}</Text>

              {checkoutPayload?.orderId || providerTransactionId || clientSecret ? (
                <View className="mt-1.5 gap-1 border-t border-separator pt-2">
                  {checkoutPayload?.orderId ? (
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-[11px] text-muted">Order Ref</Text>
                      <Text className="font-mono text-[11px] font-semibold text-foreground">
                        {checkoutPayload.orderId}
                      </Text>
                    </View>
                  ) : null}
                  {providerTransactionId ? (
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-[11px] text-muted">Transaction Ref</Text>
                      <Text className="font-mono text-[11px] font-semibold text-foreground">
                        {providerTransactionId}
                      </Text>
                    </View>
                  ) : null}
                  {clientSecret ? (
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="text-[11px] text-muted">Stripe Intent</Text>
                      <Text className="font-mono text-[11px] text-foreground">
                        {clientSecret.slice(0, 14)}...
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          )}
        </View>

        {launchError ? (
          <View className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2">
            <Text className="text-xs text-danger">{launchError}</Text>
          </View>
        ) : null}

        {status !== 'initiating' ? (
          <View className="gap-2">
            {status === 'pending' && resolvedCheckoutUrl ? (
              <Button
                className="rounded-full"
                isDisabled={launchingCheckout}
                onPress={() => void handleOpenGatewayCheckout()}
              >
                <Button.Label>
                  {launchingCheckout
                    ? 'Opening Checkout...'
                    : `Pay Now with ${providerBadge.label}`}
                </Button.Label>
              </Button>
            ) : null}

            {status === 'pending' && onCheckStatus ? (
              <Button
                variant={resolvedCheckoutUrl ? 'secondary' : 'primary'}
                className="rounded-full"
                isDisabled={checkingStatus}
                onPress={() => void handleManualCheckStatus()}
              >
                <Button.Label>
                  {checkingStatus ? 'Checking Payment Status...' : 'Check Payment Status'}
                </Button.Label>
              </Button>
            ) : null}

            {status !== 'success' && onRetry ? (
              <Button
                variant={status === 'pending' && onCheckStatus ? 'secondary' : 'primary'}
                className="rounded-full"
                onPress={onRetry}
              >
                <Button.Label>Retry Payment</Button.Label>
              </Button>
            ) : null}

            <Button
              variant={status === 'success' ? 'primary' : 'secondary'}
              className="rounded-full"
              onPress={onPrimaryAction ?? onClose}
            >
              <Button.Label>
                {primaryActionLabel ?? (status === 'success' ? 'Done' : 'Close')}
              </Button.Label>
            </Button>
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}
