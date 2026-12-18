'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Chip } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import {
  AppButton,
  AppEmptyState,
  AppErrorState,
  AppInput,
  AppSelect,
  AppSpinner,
  appToast,
  useLiveEvents,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { CustomerShell } from '../../../components/customer-shell';
import { API_BASE, customerApi } from '../../../lib/auth';

interface LaundryShopRow {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isOpen?: boolean | null;
}

interface LaundryServiceRow {
  id: string;
  storeId: string;
  name: string;
  category: string;
  unitType: string;
  price: string;
  description?: string | null;
  estimatedHours: number;
  isAvailable: boolean;
}

interface LaundryBookingRow {
  id: string;
  storeId: string;
  status: string;
  processingStage?: string | null;
  pickupDate: string;
  pickupSlot: string;
  deliveryDate: string;
  deliverySlot: string;
  totalAmount: string;
  adjustedTotalAmount?: string | null;
  actualWeightKg?: string | null;
  garmentTagCode?: string | null;
  createdAt: string;
}

interface CustomerAddressRow {
  id: string;
  label: string;
  addressLine1: string;
  city: string;
  isDefault?: boolean;
}

const SLOT_OPTIONS = [
  { value: '09:00 AM - 12:00 PM', label: 'Morning (09:00 AM - 12:00 PM)' },
  { value: '12:00 PM - 04:00 PM', label: 'Afternoon (12:00 PM - 04:00 PM)' },
  { value: '04:00 PM - 08:00 PM', label: 'Evening (04:00 PM - 08:00 PM)' },
];

function getTodayDateString(offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return date.toISOString().slice(0, 10);
}

export default function LaundryClient() {
  const router = useRouter();
  const [shops, setShops] = useState<LaundryShopRow[]>([]);
  const [selectedShopId, setSelectedShopId] = useState<string>('');
  const [services, setServices] = useState<LaundryServiceRow[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [bookings, setBookings] = useState<LaundryBookingRow[]>([]);
  const [pickupDate, setPickupDate] = useState(getTodayDateString(0));
  const [pickupSlot, setPickupSlot] = useState(SLOT_OPTIONS[0].value);
  const [deliveryDate, setDeliveryDate] = useState(getTodayDateString(2));
  const [deliverySlot, setDeliverySlot] = useState(SLOT_OPTIONS[2].value);
  const [pickupAddress, setPickupAddress] = useState('');
  const [instructions, setInstructions] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'wallet' | 'online'>('cod');
  const [loading, setLoading] = useState(true);
  const [loadingServices, setLoadingServices] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInitial = useCallback(async () => {
    setError(null);
    try {
      const [shopsRes, bookingsRes, addrRes] = await Promise.all([
        customerApi.get<LaundryShopRow[]>('/laundry/shops'),
        customerApi.get<LaundryBookingRow[]>('/laundry/bookings'),
        customerApi.get<CustomerAddressRow[]>('/customers/addresses').catch(() => []),
      ]);
      const nextShops = Array.isArray(shopsRes) ? shopsRes : [];
      setShops(nextShops);
      setBookings(Array.isArray(bookingsRes) ? bookingsRes : []);
      if (nextShops[0]) {
        setSelectedShopId((prev) => prev || nextShops[0].id);
      }
      if (Array.isArray(addrRes) && addrRes.length > 0) {
        const def = addrRes.find((a) => a.isDefault) ?? addrRes[0];
        setPickupAddress((prev) => prev || `${def.addressLine1}, ${def.city}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load laundry hub');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (!selectedShopId) {
      setServices([]);
      return;
    }
    let cancelled = false;
    setLoadingServices(true);
    void customerApi
      .get<LaundryServiceRow[]>(`/laundry/shops/${selectedShopId}/services`)
      .then((res) => {
        if (!cancelled) {
          setServices(Array.isArray(res) ? res : []);
          setQuantities({});
        }
        return res;
      })
      .catch(() => {
        if (!cancelled) setServices([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingServices(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedShopId]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.CUSTOMER,
    onEvent: (event) => {
      if (event.entityType === 'laundry') {
        void loadInitial();
      }
    },
  });

  const selectedItems = useMemo(
    () =>
      services
        .map((svc) => ({ service: svc, quantity: quantities[svc.id] ?? 0 }))
        .filter((entry) => entry.quantity > 0),
    [quantities, services],
  );

  const subtotal = selectedItems.reduce(
    (sum, entry) => sum + Number(entry.service.price) * entry.quantity,
    0,
  );
  const deliveryFee = selectedItems.length > 0 ? 30 : 0;

  const handleBookLaundry = async () => {
    if (!selectedShopId) {
      appToast.warning('Select a laundry hub', 'Choose a laundry partner first.');
      return;
    }
    if (selectedItems.length === 0) {
      appToast.warning('Add garments', 'Select at least one laundry service.');
      return;
    }
    if (pickupAddress.trim().length < 5) {
      appToast.warning('Address required', 'Enter a pickup & delivery address.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await customerApi.post<{ id: string }>('/laundry/bookings', {
        storeId: selectedShopId,
        pickupDate,
        pickupSlot,
        deliveryDate,
        deliverySlot,
        pickupAddress: pickupAddress.trim(),
        instructions: instructions.trim() || undefined,
        paymentMethod,
        items: selectedItems.map((entry) => ({
          serviceId: entry.service.id,
          quantity: entry.quantity,
        })),
      });
      appToast.success('Laundry pickup booked!', 'Track pickup, hub weighing, and delivery below.');
      setQuantities({});
      setInstructions('');
      router.push(`/laundry/${created.id}`);
    } catch (err) {
      appToast.danger(
        'Booking failed',
        err instanceof Error ? err.message : 'Unable to book laundry',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CustomerShell activeNav="laundry">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Laundry &amp; Dry Clean</h1>
          <p className="text-xs text-muted">
            Schedule doorstep pickup, hub weighing &amp; tagging, wash/iron tracking, and return
            delivery.
          </p>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <AppSpinner label="Loading laundry shops..." />
          </div>
        ) : error ? (
          <AppErrorState
            title="Could not load laundry"
            message={error}
            onRetry={() => void loadInitial()}
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">1. Choose Laundry Hub</Card.Title>
                </Card.Header>
                <Card.Content>
                  {shops.length === 0 ? (
                    <AppEmptyState
                      title="No laundry hubs available"
                      description="Laundry shops will appear once merchants register."
                    />
                  ) : (
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {shops.map((shop) => {
                        const selected = shop.id === selectedShopId;
                        return (
                          <button
                            key={shop.id}
                            type="button"
                            onClick={() => setSelectedShopId(shop.id)}
                            className={`rounded-2xl border p-3.5 text-left transition ${
                              selected
                                ? 'border-accent bg-accent/10'
                                : 'border-border bg-background hover:border-foreground/30'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {shop.name}
                              </span>
                              <Chip
                                size="sm"
                                variant="soft"
                                color={shop.isOpen ? 'success' : 'default'}
                              >
                                {shop.isOpen ? 'Open' : 'Closed'}
                              </Chip>
                            </div>
                            {shop.description ? (
                              <p className="mt-1 line-clamp-2 text-xs text-muted">
                                {shop.description}
                              </p>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </Card.Content>
              </Card>

              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">
                    2. Select Garment Services
                  </Card.Title>
                </Card.Header>
                <Card.Content>
                  {loadingServices ? (
                    <AppSpinner label="Loading services..." />
                  ) : services.length === 0 ? (
                    <AppEmptyState
                      title="No active services"
                      description="This shop has not listed laundry services yet."
                    />
                  ) : (
                    <div className="divide-y divide-separator">
                      {services.map((svc) => {
                        const qty = quantities[svc.id] ?? 0;
                        return (
                          <div
                            key={svc.id}
                            className="flex flex-wrap items-center justify-between gap-3 py-3"
                          >
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-foreground">
                                  {svc.name}
                                </span>
                                <Chip size="sm" variant="soft" color="default">
                                  <span className="capitalize">
                                    {svc.category.replace(/_/g, ' ')}
                                  </span>
                                </Chip>
                              </div>
                              <p className="text-xs text-muted">
                                {formatCurrency(svc.price, 'INR')} / {svc.unitType} · ~
                                {svc.estimatedHours}h turnaround
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                isDisabled={qty <= 0}
                                onPress={() =>
                                  setQuantities((prev) => ({
                                    ...prev,
                                    [svc.id]: Math.max(0, (prev[svc.id] ?? 0) - 1),
                                  }))
                                }
                              >
                                -
                              </Button>
                              <span className="w-6 text-center text-sm font-semibold tabular-nums">
                                {qty}
                              </span>
                              <Button
                                size="sm"
                                variant="primary"
                                onPress={() =>
                                  setQuantities((prev) => ({
                                    ...prev,
                                    [svc.id]: (prev[svc.id] ?? 0) + 1,
                                  }))
                                }
                              >
                                +
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card.Content>
              </Card>
            </div>

            <div className="space-y-4 lg:col-span-5">
              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">
                    3. Pickup &amp; Delivery Schedule
                  </Card.Title>
                </Card.Header>
                <Card.Content className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <AppInput
                      name="pickupDate"
                      type="date"
                      label="Pickup Date"
                      value={pickupDate}
                      onChange={setPickupDate}
                    />
                    <AppSelect
                      label="Pickup Slot"
                      value={pickupSlot}
                      onChange={setPickupSlot}
                      options={SLOT_OPTIONS}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <AppInput
                      name="deliveryDate"
                      type="date"
                      label="Return Date"
                      value={deliveryDate}
                      onChange={setDeliveryDate}
                    />
                    <AppSelect
                      label="Return Slot"
                      value={deliverySlot}
                      onChange={setDeliverySlot}
                      options={SLOT_OPTIONS}
                    />
                  </div>
                  <AppInput
                    name="pickupAddress"
                    label="Pickup & Return Address"
                    placeholder="Flat, street, landmark..."
                    isRequired
                    value={pickupAddress}
                    onChange={setPickupAddress}
                  />
                  <AppInput
                    name="instructions"
                    label="Care Instructions (Optional)"
                    placeholder="Delicates, starch level, stain notes..."
                    value={instructions}
                    onChange={setInstructions}
                  />
                  <AppSelect
                    label="Payment Method"
                    value={paymentMethod}
                    onChange={(v) => setPaymentMethod(v as 'cod' | 'wallet' | 'online')}
                    options={[
                      { value: 'cod', label: 'Cash on Delivery' },
                      { value: 'wallet', label: 'AllGo Wallet' },
                      { value: 'online', label: 'Online / UPI' },
                    ]}
                  />

                  <div className="space-y-1 rounded-xl border border-border bg-surface-secondary p-3 text-sm">
                    <div className="flex justify-between text-xs text-muted">
                      <span>Estimated Garments</span>
                      <span>{formatCurrency(subtotal, 'INR')}</span>
                    </div>
                    <div className="flex justify-between text-xs text-muted">
                      <span>Pickup &amp; Return Fee</span>
                      <span>{formatCurrency(deliveryFee, 'INR')}</span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-foreground">
                      <span>Estimated Total</span>
                      <span>{formatCurrency(subtotal + deliveryFee, 'INR')}</span>
                    </div>
                  </div>

                  <AppButton
                    variant="primary"
                    className="w-full"
                    isLoading={submitting}
                    loadingText="Scheduling pickup..."
                    isDisabled={selectedItems.length === 0 || !selectedShopId}
                    onPress={() => void handleBookLaundry()}
                  >
                    Book Laundry Pickup
                  </AppButton>
                </Card.Content>
              </Card>

              <Card className="rounded-2xl border border-border bg-surface p-2">
                <Card.Header>
                  <Card.Title className="text-base font-semibold">
                    Your Laundry Bookings ({bookings.length})
                  </Card.Title>
                </Card.Header>
                <Card.Content>
                  {bookings.length === 0 ? (
                    <p className="text-xs text-muted">No laundry bookings yet.</p>
                  ) : (
                    <div className="divide-y divide-separator">
                      {bookings.map((b) => (
                        <div
                          key={b.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-foreground">
                                #{b.id.slice(0, 8)}
                              </span>
                              <Chip size="sm" variant="soft" color="accent">
                                <span className="capitalize">{b.status.replace(/_/g, ' ')}</span>
                              </Chip>
                              {b.processingStage ? (
                                <Chip size="sm" variant="soft" color="default">
                                  <span className="capitalize">{b.processingStage}</span>
                                </Chip>
                              ) : null}
                            </div>
                            <p className="text-xs text-muted">
                              Pickup: {b.pickupDate} ({b.pickupSlot})
                            </p>
                            {b.garmentTagCode ? (
                              <p className="font-mono text-[11px] text-muted">
                                Tag: {b.garmentTagCode}
                                {b.actualWeightKg ? ` · ${b.actualWeightKg} kg` : ''}
                              </p>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold tabular-nums">
                              {formatCurrency(
                                Number(b.adjustedTotalAmount ?? b.totalAmount),
                                'INR',
                              )}
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              onPress={() => router.push(`/laundry/${b.id}`)}
                            >
                              Track
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card.Content>
              </Card>
            </div>
          </div>
        )}
      </div>
    </CustomerShell>
  );
}
