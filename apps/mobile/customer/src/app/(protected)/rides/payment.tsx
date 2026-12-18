import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, PressableFeedback } from 'heroui-native';

type RidePaymentMethod = 'cash' | 'online' | 'wallet';

const OPTIONS: Array<{ value: RidePaymentMethod; label: string; description: string }> = [
  { value: 'cash', label: 'Cash', description: 'Pay cash directly to the driver after the ride' },
  {
    value: 'online',
    label: 'Online (UPI / Card)',
    description: 'Pay digitally via Razorpay / UPI',
  },
  {
    value: 'wallet',
    label: 'AllGo Wallet',
    description: 'Instant payment from your wallet balance',
  },
];

export default function RidePaymentScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ current?: string }>();
  const initial: RidePaymentMethod =
    params.current === 'online' || params.current === 'wallet' ? params.current : 'cash';
  const [selected, setSelected] = useState<RidePaymentMethod>(initial);

  return (
    <View className="flex-1 gap-4 bg-background p-4">
      <View className="gap-1">
        <Text className="text-2xl font-bold text-foreground">Ride Payment</Text>
        <Text className="text-sm text-muted">Choose how you want to pay</Text>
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
      <View className="mt-auto rounded-2xl border border-border bg-surface p-4">
        <Button
          className="w-full rounded-full"
          onPress={() =>
            router.replace(`/rides?paymentMethod=${encodeURIComponent(selected)}` as never)
          }
        >
          <Button.Label>Confirm Payment Method</Button.Label>
        </Button>
      </View>
    </View>
  );
}
