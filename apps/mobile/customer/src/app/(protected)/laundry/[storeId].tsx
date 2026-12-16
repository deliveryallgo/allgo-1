import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Input } from 'heroui-native';
import { AppEmptyState, BrandHeader, useToast } from '@org/ui-mobile';
import { mobileCustomerApi } from '../../../lib/auth';

interface LaundryServiceItem {
  id: string;
  name: string;
  category?: string | null;
  price: string | number;
  unit?: string | null;
}

export default function CustomerLaundryBookingScreen() {
  const { storeId } = useLocalSearchParams<{ storeId: string }>();
  const { showToast } = useToast();
  const [services, setServices] = useState<LaundryServiceItem[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [pickupDate, setPickupDate] = useState('');
  const [pickupTimeSlot, setPickupTimeSlot] = useState('10:00 AM - 12:00 PM');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadServices = useCallback(async () => {
    if (!storeId) return;
    setError(null);
    try {
      const res = await mobileCustomerApi.request<LaundryServiceItem[]>(
        `/laundry/shops/${encodeURIComponent(storeId)}/services`,
      );
      setServices(Array.isArray(res) ? res : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load laundry services');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  const selectedItems = useMemo(
    () =>
      services
        .filter((s) => (quantities[s.id] ?? 0) > 0)
        .map((s) => ({
          serviceId: s.id,
          quantity: quantities[s.id] ?? 0,
          price: Number(s.price),
        })),
    [services, quantities],
  );

  const estimatedTotal = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.price * item.quantity, 0),
    [selectedItems],
  );

  const handleBook = async () => {
    if (!storeId || selectedItems.length === 0) {
      showToast({
        title: 'Select items',
        description: 'Choose at least one laundry service item.',
        tone: 'warning',
      });
      return;
    }
    if (!pickupDate.trim()) {
      showToast({
        title: 'Pickup date required',
        description: 'Enter a pickup date (e.g. 2026-12-17).',
        tone: 'warning',
      });
      return;
    }

    setSubmitting(true);
    try {
      await mobileCustomerApi.request('/laundry/bookings', {
        method: 'POST',
        body: JSON.stringify({
          storeId,
          items: selectedItems.map(({ serviceId, quantity }) => ({ serviceId, quantity })),
          pickupDate: pickupDate.trim(),
          pickupTimeSlot: pickupTimeSlot.trim(),
          deliveryDate: deliveryDate.trim() || undefined,
          specialInstructions: specialInstructions.trim() || undefined,
        }),
      });
      showToast({
        title: 'Laundry booking placed',
        description: 'Track your booking status on the Laundry screen.',
        tone: 'success',
      });
      router.replace('/laundry' as never);
    } catch (err) {
      showToast({
        title: 'Booking failed',
        description: err instanceof Error ? err.message : 'Unable to place laundry booking',
        tone: 'danger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-10">
      <BrandHeader subtitle="SCHEDULE LAUNDRY PICKUP" />

      {error ? (
        <View className="items-center gap-3 rounded-3xl border border-border bg-surface p-6">
          <Text className="text-center text-sm text-danger">{error}</Text>
          <Button size="sm" onPress={() => void loadServices()}>
            <Button.Label>Retry</Button.Label>
          </Button>
        </View>
      ) : services.length === 0 ? (
        <AppEmptyState
          title="No laundry services listed"
          description="This shop has not published its laundry rate card yet."
        />
      ) : (
        <View className="gap-3">
          {services.map((service) => {
            const qty = quantities[service.id] ?? 0;
            return (
              <Card
                key={service.id}
                className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3.5"
              >
                <View className="flex-1">
                  <Text className="text-sm font-bold text-foreground">{service.name}</Text>
                  <Text className="text-xs text-muted">
                    ₹{Number(service.price).toFixed(2)} {service.unit ? `/ ${service.unit}` : ''}
                  </Text>
                </View>
                <View className="flex-row items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={qty === 0}
                    onPress={() =>
                      setQuantities((prev) => ({
                        ...prev,
                        [service.id]: Math.max(0, (prev[service.id] ?? 0) - 1),
                      }))
                    }
                  >
                    <Button.Label>-</Button.Label>
                  </Button>
                  <Text className="w-6 text-center text-sm font-bold text-foreground">{qty}</Text>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() =>
                      setQuantities((prev) => ({
                        ...prev,
                        [service.id]: (prev[service.id] ?? 0) + 1,
                      }))
                    }
                  >
                    <Button.Label>+</Button.Label>
                  </Button>
                </View>
              </Card>
            );
          })}
        </View>
      )}

      <View className="gap-2 rounded-3xl border border-border bg-surface p-4">
        <Text className="text-sm font-bold text-foreground">Pickup &amp; Delivery Schedule</Text>
        <Input
          placeholder="Pickup Date (YYYY-MM-DD)"
          value={pickupDate}
          onChangeText={setPickupDate}
        />
        <Input
          placeholder="Pickup Time Slot (e.g. 10:00 AM - 12:00 PM)"
          value={pickupTimeSlot}
          onChangeText={setPickupTimeSlot}
        />
        <Input
          placeholder="Preferred Delivery Date (Optional)"
          value={deliveryDate}
          onChangeText={setDeliveryDate}
        />
        <Input
          placeholder="Special Instructions (Optional)"
          value={specialInstructions}
          onChangeText={setSpecialInstructions}
        />
      </View>

      <View className="flex-row items-center justify-between rounded-2xl border border-border bg-surface p-4">
        <Text className="text-sm font-semibold text-muted">Estimated Total</Text>
        <Text className="text-lg font-extrabold text-accent">₹{estimatedTotal.toFixed(2)}</Text>
      </View>

      <Button
        className="rounded-full"
        isDisabled={submitting || selectedItems.length === 0}
        onPress={() => void handleBook()}
      >
        <Button.Label>{submitting ? 'Placing Booking...' : 'Confirm Laundry Pickup'}</Button.Label>
      </Button>
    </ScrollView>
  );
}
