'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, Chip, Form } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import {
  AppButton,
  AppEmptyState,
  AppInput,
  AppSelect,
  AppSpinner,
  appToast,
  useLiveEvents,
} from '@org/ui-web';
import { formatCurrency } from '@org/utils';
import { API_BASE, merchantApi } from '../../../lib/auth';

interface LaundryBookingRow {
  id: string;
  storeId: string;
  customerId: string;
  status: string;
  processingStage?: string | null;
  pickupDate: string;
  pickupSlot: string;
  deliveryDate: string;
  deliverySlot: string;
  pickupAddress: string;
  instructions?: string | null;
  totalAmount: string;
  actualWeightKg?: string | null;
  adjustedTotalAmount?: string | null;
  garmentTagCode?: string | null;
  inspectionPhotoUrls?: string[];
  paymentMethod: string;
  paymentStatus: string;
  createdAt: string;
}

interface LaundryServiceRow {
  id: string;
  name: string;
  category: string;
  unitType: string;
  price: string;
  estimatedHours: number;
  isAvailable: boolean;
}

export function MerchantLaundryPanel({ storeId }: { storeId: string }) {
  const [bookings, setBookings] = useState<LaundryBookingRow[]>([]);
  const [services, setServices] = useState<LaundryServiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Hub Intake form state per active booking
  const [intakeBookingId, setIntakeBookingId] = useState<string | null>(null);
  const [actualWeightKg, setActualWeightKg] = useState('');
  const [adjustedTotalAmount, setAdjustedTotalAmount] = useState('');
  const [garmentTagCode, setGarmentTagCode] = useState('');
  const [inspectionPhotosText, setInspectionPhotosText] = useState('');
  const [intakeStage, setIntakeStage] = useState<'washing' | 'ironing' | 'ready'>('washing');
  const [savingIntake, setSavingIntake] = useState(false);

  // New laundry service form
  const [svcName, setSvcName] = useState('');
  const [svcCategory, setSvcCategory] = useState<'wash_fold' | 'wash_iron' | 'dry_clean' | 'steam_iron' | 'shoe_clean'>('wash_fold');
  const [svcUnitType, setSvcUnitType] = useState<'piece' | 'kg' | 'pair'>('kg');
  const [svcPrice, setSvcPrice] = useState('');
  const [creatingSvc, setCreatingSvc] = useState(false);

  const loadLaundry = useCallback(async () => {
    if (!storeId) {
      setBookings([]);
      setServices([]);
      setLoading(false);
      return;
    }
    try {
      const [bookingsRes, servicesRes] = await Promise.all([
        merchantApi.get<LaundryBookingRow[]>(`/laundry/stores/${storeId}/bookings`).catch(() => []),
        merchantApi.get<LaundryServiceRow[]>(`/laundry/shops/${storeId}/services`).catch(() => []),
      ]);
      setBookings(Array.isArray(bookingsRes) ? bookingsRes : []);
      setServices(Array.isArray(servicesRes) ? servicesRes : []);
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadLaundry();
  }, [loadLaundry]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.MERCHANT,
    onEvent: (event) => {
      if (event.entityType === 'laundry') {
        void loadLaundry();
      }
    },
  });

  const handleStatusTransition = async (
    bookingId: string,
    status: string,
    processingStage?: 'washing' | 'ironing' | 'ready',
  ) => {
    setBusyId(bookingId);
    try {
      await merchantApi.patch(`/laundry/bookings/${bookingId}/status`, {
        status,
        ...(processingStage ? { processingStage } : {}),
      });
      appToast.success(
        'Laundry updated',
        `Booking transitioned to ${(processingStage ?? status).replace(/_/g, ' ')}.`,
      );
      await loadLaundry();
    } catch (err) {
      appToast.danger('Update failed', err instanceof Error ? err.message : 'Unable to update booking');
    } finally {
      setBusyId(null);
    }
  };

  const openIntakeForm = (booking: LaundryBookingRow) => {
    setIntakeBookingId(booking.id);
    setActualWeightKg(booking.actualWeightKg ?? '');
    setAdjustedTotalAmount(booking.adjustedTotalAmount ?? '');
    setGarmentTagCode(booking.garmentTagCode ?? '');
    setInspectionPhotosText((booking.inspectionPhotoUrls ?? []).join('\n'));
    setIntakeStage((booking.processingStage as 'washing' | 'ironing' | 'ready') || 'washing');
  };

  const handleSaveIntake = async (e: FormEvent) => {
    e.preventDefault();
    if (!intakeBookingId) return;

    const payload: Record<string, unknown> = {};
    const parsedWeight = Number.parseFloat(actualWeightKg);
    if (actualWeightKg.trim() && Number.isFinite(parsedWeight) && parsedWeight > 0) {
      payload.actualWeightKg = parsedWeight;
    }
    const parsedTotal = Number.parseFloat(adjustedTotalAmount);
    if (adjustedTotalAmount.trim() && Number.isFinite(parsedTotal) && parsedTotal >= 0) {
      payload.adjustedTotalAmount = parsedTotal;
    }
    if (garmentTagCode.trim()) {
      payload.garmentTagCode = garmentTagCode.trim();
    }
    const photoUrls = inspectionPhotosText
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (photoUrls.length > 0) {
      payload.inspectionPhotoUrls = photoUrls;
    }
    payload.processingStage = intakeStage;

    setSavingIntake(true);
    try {
      await merchantApi.patch(`/laundry/bookings/${intakeBookingId}/intake`, payload);
      appToast.success('Hub intake recorded', 'Weight, garment tag, and stage saved.');
      setIntakeBookingId(null);
      await loadLaundry();
    } catch (err) {
      appToast.danger('Intake failed', err instanceof Error ? err.message : 'Unable to save intake');
    } finally {
      setSavingIntake(false);
    }
  };

  const handleCreateService = async (e: FormEvent) => {
    e.preventDefault();
    const parsedPrice = Number.parseFloat(svcPrice);
    if (!storeId || svcName.trim().length < 2 || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      appToast.danger('Invalid service', 'Enter service name and a valid positive price.');
      return;
    }
    setCreatingSvc(true);
    try {
      await merchantApi.post('/laundry/services', {
        storeId,
        name: svcName.trim(),
        category: svcCategory,
        unitType: svcUnitType,
        price: parsedPrice,
        imageUrl: '/images/hero-superapp.jpg',
        estimatedHours: 24,
        isAvailable: true,
      });
      setSvcName('');
      setSvcPrice('');
      appToast.success('Laundry service added');
      await loadLaundry();
    } catch (err) {
      appToast.danger('Create failed', err instanceof Error ? err.message : 'Unable to add service');
    } finally {
      setCreatingSvc(false);
    }
  };

  if (!storeId) {
    return (
      <AppEmptyState
        title="No store selected"
        description="Select a store in Stores & Branches to manage laundry bookings and hub intake."
      />
    );
  }

  return (
    <div className="space-y-6">
      <Card className="rounded-2xl border border-border bg-surface p-2">
        <Card.Header>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Card.Title className="text-lg font-semibold">
                Laundry Hub Bookings &amp; Intake ({bookings.length})
              </Card.Title>
              <p className="text-xs text-muted">
                Accept bookings, record hub weight/tag intake, and advance washing, ironing, and ready stages.
              </p>
            </div>
            <Button size="sm" variant="outline" onPress={() => void loadLaundry()}>
              Refresh
            </Button>
          </div>
        </Card.Header>
        <Card.Content>
          {loading ? (
            <AppSpinner label="Loading laundry bookings..." />
          ) : bookings.length === 0 ? (
            <AppEmptyState
              title="No laundry bookings yet"
              description="Customer laundry pickups for this store will appear here."
            />
          ) : (
            <div className="divide-y divide-separator">
              {bookings.map((b) => {
                const canIntake = !['cancelled', 'rejected', 'delivered'].includes(b.status);
                return (
                  <div key={b.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground">
                            #{b.id.slice(0, 8)}
                          </span>
                          <Chip size="sm" variant="soft" color="accent">
                            <span className="capitalize">{b.status.replace(/_/g, ' ')}</span>
                          </Chip>
                          {b.processingStage ? (
                            <Chip size="sm" variant="soft" color="success">
                              <span className="capitalize">{b.processingStage}</span>
                            </Chip>
                          ) : null}
                          {b.garmentTagCode ? (
                            <Chip size="sm" variant="soft" color="default">
                              Tag: {b.garmentTagCode}
                            </Chip>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted">
                          Pickup: {b.pickupDate} ({b.pickupSlot}) · Return: {b.deliveryDate} ({b.deliverySlot})
                        </p>
                        <p className="text-xs text-muted">{b.pickupAddress}</p>
                        {(b.actualWeightKg || b.adjustedTotalAmount) ? (
                          <p className="text-xs font-medium text-foreground">
                            {b.actualWeightKg ? `Weight: ${b.actualWeightKg} kg` : ''}
                            {b.actualWeightKg && b.adjustedTotalAmount ? ' · ' : ''}
                            {b.adjustedTotalAmount
                              ? `Adjusted Total: ${formatCurrency(Number(b.adjustedTotalAmount), 'INR')}`
                              : ''}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {b.status === 'booking_placed' ? (
                          <>
                            <Button
                              size="sm"
                              variant="primary"
                              isDisabled={busyId === b.id}
                              onPress={() => void handleStatusTransition(b.id, 'accepted')}
                            >
                              Accept
                            </Button>
                            <Button
                              size="sm"
                              variant="danger-soft"
                              isDisabled={busyId === b.id}
                              onPress={() => void handleStatusTransition(b.id, 'rejected')}
                            >
                              Reject
                            </Button>
                          </>
                        ) : null}

                        {canIntake ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onPress={() =>
                              intakeBookingId === b.id ? setIntakeBookingId(null) : openIntakeForm(b)
                            }
                          >
                            {intakeBookingId === b.id ? 'Close Intake' : 'Hub Intake'}
                          </Button>
                        ) : null}

                        {(b.status === 'picked_up' || b.status === 'processing') ? (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              isDisabled={busyId === b.id}
                              onPress={() =>
                                void handleStatusTransition(b.id, 'processing', 'washing')
                              }
                            >
                              Washing
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              isDisabled={busyId === b.id}
                              onPress={() =>
                                void handleStatusTransition(b.id, 'processing', 'ironing')
                              }
                            >
                              Ironing
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              isDisabled={busyId === b.id}
                              onPress={() => void handleStatusTransition(b.id, 'ready', 'ready')}
                            >
                              Mark Ready
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </div>

                    {intakeBookingId === b.id ? (
                      <Form
                        onSubmit={handleSaveIntake}
                        className="grid gap-3 rounded-2xl border border-accent/30 bg-surface-secondary p-4 sm:grid-cols-2 lg:grid-cols-5"
                      >
                        <AppInput
                          name="actualWeightKg"
                          type="number"
                          label="Actual Weight (kg)"
                          placeholder="e.g. 4.5"
                          value={actualWeightKg}
                          onChange={setActualWeightKg}
                        />
                        <AppInput
                          name="adjustedTotalAmount"
                          type="number"
                          label="Adjusted Total (INR)"
                          placeholder="e.g. 320"
                          value={adjustedTotalAmount}
                          onChange={setAdjustedTotalAmount}
                        />
                        <AppInput
                          name="garmentTagCode"
                          label="Garment Tag Code"
                          placeholder="TAG-1042"
                          value={garmentTagCode}
                          onChange={setGarmentTagCode}
                        />
                        <AppSelect
                          label="Processing Stage"
                          value={intakeStage}
                          onChange={(v) => setIntakeStage(v as 'washing' | 'ironing' | 'ready')}
                          options={[
                            { value: 'washing', label: 'Washing' },
                            { value: 'ironing', label: 'Ironing' },
                            { value: 'ready', label: 'Ready for Return' },
                          ]}
                        />
                        <div className="flex items-end gap-2">
                          <AppButton
                            type="submit"
                            variant="primary"
                            isLoading={savingIntake}
                            loadingText="Saving..."
                            className="w-full"
                          >
                            Save Intake
                          </AppButton>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-5">
                          <AppInput
                            name="inspectionPhotos"
                            label="Inspection Photo URLs (comma-separated, optional)"
                            placeholder="https://..."
                            value={inspectionPhotosText}
                            onChange={setInspectionPhotosText}
                          />
                        </div>
                      </Form>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </Card.Content>
      </Card>

      <Card className="rounded-2xl border border-border bg-surface p-2">
        <Card.Header>
          <Card.Title className="text-lg font-semibold">
            Laundry Services ({services.length})
          </Card.Title>
        </Card.Header>
        <Card.Content className="space-y-4">
          <Form onSubmit={handleCreateService} className="grid items-end gap-3 sm:grid-cols-5">
            <AppInput
              name="svcName"
              label="Service Name"
              placeholder="Wash & Fold"
              isRequired
              value={svcName}
              onChange={setSvcName}
            />
            <AppSelect
              label="Category"
              value={svcCategory}
              onChange={(v) =>
                setSvcCategory(
                  v as 'wash_fold' | 'wash_iron' | 'dry_clean' | 'steam_iron' | 'shoe_clean',
                )
              }
              options={[
                { value: 'wash_fold', label: 'Wash & Fold' },
                { value: 'wash_iron', label: 'Wash & Iron' },
                { value: 'dry_clean', label: 'Dry Clean' },
                { value: 'steam_iron', label: 'Steam Iron' },
                { value: 'shoe_clean', label: 'Shoe Clean' },
              ]}
            />
            <AppSelect
              label="Unit"
              value={svcUnitType}
              onChange={(v) => setSvcUnitType(v as 'piece' | 'kg' | 'pair')}
              options={[
                { value: 'kg', label: 'Per Kg' },
                { value: 'piece', label: 'Per Piece' },
                { value: 'pair', label: 'Per Pair' },
              ]}
            />
            <AppInput
              name="svcPrice"
              type="number"
              label="Price (INR)"
              placeholder="79"
              isRequired
              value={svcPrice}
              onChange={setSvcPrice}
            />
            <AppButton type="submit" variant="primary" isLoading={creatingSvc} className="w-full">
              Add Service
            </AppButton>
          </Form>

          {services.length > 0 ? (
            <div className="divide-y divide-separator">
              {services.map((svc) => (
                <div key={svc.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <span className="font-medium text-foreground">{svc.name}</span>
                    <span className="ml-2 text-xs text-muted">
                      {formatCurrency(svc.price, 'INR')} / {svc.unitType}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="danger-soft"
                    onPress={async () => {
                      await merchantApi.delete(`/laundry/services/${svc.id}`);
                      appToast.info('Service removed');
                      await loadLaundry();
                    }}
                  >
                    Delete
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </Card.Content>
      </Card>
    </div>
  );
}
