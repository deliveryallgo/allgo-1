import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { Button, PressableFeedback } from 'heroui-native';
import {
  type MobilePaymentCheckoutPayload,
  type MobilePaymentGatewayProvider,
  type MobilePaymentGatewayStatus,
  PaymentGatewaySheet,
  useToast,
} from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

type RidePaymentMethod = 'cash' | 'online' | 'wallet';

const RIDE_PAYMENT_PREF_KEY = 'allgo_preferred_ride_payment_method';

const OPTIONS: Array<{ value: RidePaymentMethod; label: string; description: string }> = [
  { value: 'cash', label: 'Cash', description: 'Pay cash directly to the driver after the ride' },
  {
    value: 'online',
    label: 'Online (UPI / Card)',
    description: 'Pay digitally via Razorpay / Stripe / UPI',
  },
  {
    value: 'wallet',
    label: 'AllGo Wallet',
    description: 'Instant payment from your wallet balance',
  },
];

function parseRidePaymentMethod(value?: string | null): RidePaymentMethod | null {
  if (value === 'cash' || value === 'online' || value === 'wallet') {
    return value;
  }
  return null;
}

function getWebStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
} | null {
  const storage = (
    globalThis as {
      localStorage?: {
        getItem(key: string): string | null;
        setItem(key: string, value: string): void;
      };
    }
  ).localStorage;
  return storage ?? null;
}

async function readPreferredRidePaymentMethod(): Promise<RidePaymentMethod | null> {
  try {
    const stored =
      Platform.OS === 'web'
        ? (getWebStorage()?.getItem(RIDE_PAYMENT_PREF_KEY) ?? null)
        : await SecureStore.getItemAsync(RIDE_PAYMENT_PREF_KEY);
    return parseRidePaymentMethod(stored);
  } catch {
    return null;
  }
}

async function savePreferredRidePaymentMethod(method: RidePaymentMethod): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      getWebStorage()?.setItem(RIDE_PAYMENT_PREF_KEY, method);
      return;
    }
    await SecureStore.setItemAsync(RIDE_PAYMENT_PREF_KEY, method);
  } catch {
    // Ignore storage failures in restricted runtimes
  }
}

interface TripPaymentSheetState {
  visible: boolean;
  tripId: string | null;
  provider?: MobilePaymentGatewayProvider | null;
  status: MobilePaymentGatewayStatus;
  message: string;
  providerTransactionId?: string | null;
  checkoutPayload?: MobilePaymentCheckoutPayload | null;
  clientSecret?: string | null;
}

interface TripPaymentIntentResponse {
  status?: string;
  paymentStatus?: string;
  provider?: MobilePaymentGatewayProvider | null;
  providerTransactionId?: string | null;
  checkoutPayload?: MobilePaymentCheckoutPayload | null;
  clientSecret?: string | null;
}

export default function RidePaymentScreen() {
  const router = useRouter();
  const { showToast } = useToast();
  const params = useLocalSearchParams<{ current?: string; tripId?: string }>();
  const initialFromParam = parseRidePaymentMethod(params.current);
  const [selected, setSelected] = useState<RidePaymentMethod>(initialFromParam ?? 'cash');
  const [saving, setSaving] = useState(false);
  const [paymentSheet, setPaymentSheet] = useState<TripPaymentSheetState>({
    visible: false,
    tripId: null,
    status: 'initiating',
    message: '',
  });

  useEffect(() => {
    if (initialFromParam) {
      setSelected(initialFromParam);
      return;
    }
    let active = true;
    void (async () => {
      const stored = await readPreferredRidePaymentMethod();
      if (active && stored) {
        setSelected(stored);
      }
    })();
    return () => {
      active = false;
    };
  }, [initialFromParam]);

  const initiateTripPayment = useCallback(
    async (tripId: string) => {
      setPaymentSheet({
        visible: true,
        tripId,
        status: 'initiating',
        message: 'Creating online ride payment session...',
      });
      try {
        const res = await mobileCustomerApi.request<TripPaymentIntentResponse>(
          `/rides/trips/${encodeURIComponent(tripId)}/payment/intent`,
          { method: 'POST' },
        );
        const resolvedStatus = res.paymentStatus ?? res.status;
        if (resolvedStatus === 'captured') {
          setPaymentSheet({
            visible: true,
            tripId,
            provider: res.provider ?? 'mock',
            status: 'success',
            message: 'Ride payment confirmed! Thank you for riding with AllGo.',
            providerTransactionId: res.providerTransactionId ?? null,
            checkoutPayload: res.checkoutPayload ?? null,
            clientSecret: res.clientSecret ?? null,
          });
          showToast({ title: 'Ride payment confirmed', tone: 'success' });
          return;
        }
        setPaymentSheet({
          visible: true,
          tripId,
          provider: res.provider ?? 'razorpay',
          status: 'pending',
          message: 'Complete your online ride payment or check payment status below.',
          providerTransactionId: res.providerTransactionId ?? null,
          checkoutPayload: res.checkoutPayload ?? null,
          clientSecret: res.clientSecret ?? null,
        });
      } catch (err) {
        setPaymentSheet({
          visible: true,
          tripId,
          status: 'failed',
          message:
            err instanceof Error ? err.message : 'Unable to initiate ride payment. Please retry.',
        });
      }
    },
    [showToast],
  );

  const checkTripPaymentStatus = useCallback(
    async (tripId: string): Promise<boolean> => {
      const detail = await mobileCustomerApi.request<{ paymentStatus?: string }>(
        `/rides/trips/${encodeURIComponent(tripId)}`,
      );
      if (detail.paymentStatus === 'captured') {
        setPaymentSheet((prev) => ({
          ...prev,
          status: 'success',
          message: 'Ride payment confirmed!',
        }));
        showToast({ title: 'Ride payment confirmed', tone: 'success' });
        return true;
      }
      if (detail.paymentStatus === 'failed') {
        setPaymentSheet((prev) => ({
          ...prev,
          status: 'failed',
          message: 'Ride payment failed. Please retry.',
        }));
      }
      return false;
    },
    [showToast],
  );

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await savePreferredRidePaymentMethod(selected);
      if (params.tripId && selected === 'online') {
        await initiateTripPayment(params.tripId);
        return;
      }
      router.replace(`/rides?paymentMethod=${encodeURIComponent(selected)}` as never);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="flex-1 gap-4 bg-background p-4">
      <View className="gap-1">
        <Text className="text-2xl font-bold text-foreground">Ride Payment</Text>
        <Text className="text-sm text-muted">
          {params.tripId
            ? `Choose and complete payment for trip #${params.tripId.slice(0, 8)}`
            : 'Choose your preferred way to pay for rides'}
        </Text>
      </View>
      <View className="gap-3">
        {OPTIONS.map((opt) => {
          const active = selected === opt.value;
          return (
            <PressableFeedback
              key={opt.value}
              onPress={() => setSelected(opt.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              className={`rounded-2xl border p-4 ${
                active ? 'border-accent bg-accent/10' : 'border-border bg-surface'
              }`}
            >
              <Text className="text-base font-bold text-foreground">{opt.label}</Text>
              <Text className="mt-1 text-xs text-muted">{opt.description}</Text>
            </PressableFeedback>
          );
        })}
      </View>
      <View className="mt-auto gap-2 rounded-2xl border border-border bg-surface p-4">
        <Button
          className="w-full rounded-full"
          isDisabled={saving}
          onPress={() => void handleConfirm()}
        >
          <Button.Label>
            {saving
              ? 'Saving...'
              : params.tripId && selected === 'online'
                ? 'Save & Pay Online'
                : 'Confirm Payment Method'}
          </Button.Label>
        </Button>
      </View>

      <PaymentGatewaySheet
        visible={paymentSheet.visible}
        title="Ride Online Payment"
        provider={paymentSheet.provider}
        status={paymentSheet.status}
        message={paymentSheet.message}
        providerTransactionId={paymentSheet.providerTransactionId}
        checkoutPayload={paymentSheet.checkoutPayload}
        clientSecret={paymentSheet.clientSecret}
        onOpenCheckout={async (url) => {
          await WebBrowser.openBrowserAsync(url);
        }}
        onCheckStatus={
          paymentSheet.tripId ? () => checkTripPaymentStatus(paymentSheet.tripId!) : undefined
        }
        onRetry={
          paymentSheet.tripId ? () => void initiateTripPayment(paymentSheet.tripId!) : undefined
        }
        primaryActionLabel={paymentSheet.status === 'success' ? 'Back to Rides' : 'Done'}
        onPrimaryAction={() => {
          setPaymentSheet((prev) => ({ ...prev, visible: false }));
          router.replace(`/rides?paymentMethod=${encodeURIComponent(selected)}` as never);
        }}
        onClose={() => {
          if (paymentSheet.status === 'initiating') return;
          setPaymentSheet((prev) => ({ ...prev, visible: false }));
        }}
      />
    </View>
  );
}
