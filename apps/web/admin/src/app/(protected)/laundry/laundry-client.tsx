'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Chip, Link, Tabs } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import {
  AdminDataTable,
  AdminIcon,
  renderNextLink,
  useLiveEvents,
  type AdminDataTableColumn,
} from '@org/ui-web';
import type {
  AdminLaundryBookingRow,
  AdminLaundryShopRow,
  AdminOrderRow,
  AdminSafetyEventRow,
} from '../../../lib/admin-types';
import { API_BASE, adminApi } from '../../../lib/auth';
import {
  getOverdueLaundryLeg,
  isActiveSafetyEvent,
  isUnassignedOrderOver5Min,
} from '../../../lib/exceptions';

function bookingStatusColor(
  status: string,
): 'success' | 'warning' | 'danger' | 'accent' | 'default' {
  if (status === 'delivered' || status === 'ready') return 'success';
  if (status === 'cancelled' || status === 'rejected') return 'danger';
  if (status === 'processing' || status === 'out_for_delivery' || status === 'picked_up') {
    return 'accent';
  }
  if (status === 'booking_placed' || status === 'accepted' || status === 'pickup_assigned') {
    return 'warning';
  }
  return 'default';
}

export function AdminLaundryClient({
  initialShops,
  initialBookings,
  initialOrders = null,
  initialSafetyEvents = null,
  initialFilter,
}: {
  initialShops: AdminLaundryShopRow[] | null;
  initialBookings: AdminLaundryBookingRow[] | null;
  initialOrders?: AdminOrderRow[] | null;
  initialSafetyEvents?: AdminSafetyEventRow[] | null;
  initialFilter?: 'overdue';
}) {
  const [shops, setShops] = useState<AdminLaundryShopRow[] | null>(initialShops);
  const [bookings, setBookings] = useState<AdminLaundryBookingRow[] | null>(initialBookings);
  const [orders, setOrders] = useState<AdminOrderRow[]>(initialOrders ?? []);
  const [safetyEvents, setSafetyEvents] = useState<AdminSafetyEventRow[]>(
    initialSafetyEvents ?? [],
  );
  const [view, setView] = useState<'bookings' | 'overdue' | 'shops'>(
    initialFilter === 'overdue' ? 'overdue' : 'bookings',
  );
  const [search, setSearch] = useState('');

  const refreshAll = useCallback(async () => {
    const [s, b, o, se] = await Promise.all([
      adminApi
        .get<AdminLaundryShopRow[]>('/laundry/shops')
        .catch(() => [] as AdminLaundryShopRow[]),
      adminApi
        .get<AdminLaundryBookingRow[]>('/laundry/admin/bookings')
        .catch(() => [] as AdminLaundryBookingRow[]),
      adminApi.get<AdminOrderRow[]>('/admin/orders').catch(() => [] as AdminOrderRow[]),
      adminApi
        .get<AdminSafetyEventRow[]>('/admin/safety-events?limit=100')
        .catch(() => [] as AdminSafetyEventRow[]),
    ]);
    setShops(s);
    setBookings(b);
    setOrders(o);
    setSafetyEvents(se);
  }, []);

  useEffect(() => {
    if (initialFilter === 'overdue') {
      setView('overdue');
    }
  }, [initialFilter]);

  useEffect(() => {
    if (
      initialShops !== null &&
      initialBookings !== null &&
      initialOrders !== null &&
      initialSafetyEvents !== null
    ) {
      return;
    }
    void refreshAll();
  }, [initialShops, initialBookings, initialOrders, initialSafetyEvents, refreshAll]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.ADMIN,
    onEvent: (event) => {
      if (
        event.entityType === 'laundry' ||
        event.entityType === 'order' ||
        event.entityType === 'ride'
      ) {
        void refreshAll();
      }
    },
  });

  const overdueBookings = useMemo(() => {
    if (!bookings) return null;
    return bookings.filter((b) => getOverdueLaundryLeg(b) !== null);
  }, [bookings]);

  const unassignedOrderCount = useMemo(
    () => orders.filter((o) => isUnassignedOrderOver5Min(o)).length,
    [orders],
  );
  const activeSafetyCount = useMemo(
    () => safetyEvents.filter((e) => isActiveSafetyEvent(e)).length,
    [safetyEvents],
  );

  const filteredBookings = useMemo(() => {
    const source = view === 'overdue' ? overdueBookings : bookings;
    if (!source) return null;
    const term = search.trim().toLowerCase();
    if (!term) return source;
    return source.filter((b) =>
      [
        b.id,
        b.storeId,
        b.customerId,
        b.status,
        b.processingStage ?? '',
        b.garmentTagCode ?? '',
        b.paymentStatus ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [bookings, overdueBookings, search, view]);

  const filteredShops = useMemo(() => {
    if (!shops) return null;
    const term = search.trim().toLowerCase();
    if (!term) return shops;
    return shops.filter((s) =>
      [s.id, s.name, s.slug, s.description ?? ''].join(' ').toLowerCase().includes(term),
    );
  }, [shops, search]);

  const bookingColumns: AdminDataTableColumn<AdminLaundryBookingRow>[] = useMemo(
    () => [
      {
        id: 'id',
        header: 'Booking & Tag',
        cell: (b) => {
          const overdueLeg = getOverdueLaundryLeg(b);
          return (
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-medium text-foreground">
                  {b.id.slice(0, 8)}
                </span>
                {overdueLeg ? (
                  <Chip size="sm" variant="soft" color="danger">
                    <Chip.Label className="uppercase">Overdue {overdueLeg}</Chip.Label>
                  </Chip>
                ) : null}
              </div>
              <span className="font-mono text-[11px] text-muted">
                Store {b.storeId.slice(0, 8)}
                {b.garmentTagCode ? ` · Tag ${b.garmentTagCode}` : ''}
              </span>
            </div>
          );
        },
      },
      {
        id: 'status',
        header: 'Status',
        allowsSorting: true,
        sortValue: (b) => b.status,
        cell: (b) => (
          <Chip size="sm" variant="soft" color={bookingStatusColor(b.status)}>
            <Chip.Label className="capitalize">{b.status.replace(/_/g, ' ')}</Chip.Label>
          </Chip>
        ),
      },
      {
        id: 'schedule',
        header: 'Pickup / Return',
        cell: (b) => (
          <div className="flex flex-col text-xs text-muted">
            <span>
              Pickup: {b.pickupDate ?? '—'} {b.pickupSlot ? `(${b.pickupSlot})` : ''}
            </span>
            <span>
              Return: {b.deliveryDate ?? '—'} {b.deliverySlot ? `(${b.deliverySlot})` : ''}
            </span>
          </div>
        ),
      },
      {
        id: 'stage',
        header: 'Stage & Weight',
        cell: (b) => (
          <div className="flex flex-col text-xs text-muted">
            <span className="capitalize">
              {b.processingStage ? b.processingStage.replace(/_/g, ' ') : '—'}
            </span>
            {b.actualWeightKg ? <span>{b.actualWeightKg} kg weighed</span> : null}
          </div>
        ),
      },
      {
        id: 'amount',
        header: 'Total',
        cell: (b) => {
          const displayAmount = b.adjustedTotalAmount ?? b.totalAmount;
          return (
            <span className="text-sm font-semibold text-foreground">
              {displayAmount !== null && displayAmount !== undefined
                ? `₹${Number(displayAmount).toFixed(2)}`
                : '—'}
            </span>
          );
        },
      },
      {
        id: 'payment',
        header: 'Payment',
        cell: (b) => (
          <span className="text-xs text-muted capitalize">
            {[b.paymentMethod, b.paymentStatus].filter(Boolean).join(' · ') || '—'}
          </span>
        ),
      },
    ],
    [],
  );

  const shopColumns: AdminDataTableColumn<AdminLaundryShopRow>[] = useMemo(
    () => [
      {
        id: 'name',
        header: 'Laundry Shop',
        allowsSorting: true,
        sortValue: (s) => s.name,
        cell: (s) => (
          <div className="flex flex-col">
            <span className="text-sm font-medium text-foreground">{s.name}</span>
            <span className="font-mono text-[11px] text-muted">{s.slug}</span>
          </div>
        ),
      },
      {
        id: 'description',
        header: 'Description',
        cell: (s) => <span className="text-xs text-muted">{s.description || '—'}</span>,
      },
      {
        id: 'isOpen',
        header: 'Status',
        cell: (s) => (
          <Chip size="sm" variant="soft" color={s.isOpen ? 'success' : 'default'}>
            <Chip.Label>{s.isOpen ? 'Open' : 'Closed'}</Chip.Label>
          </Chip>
        ),
      },
    ],
    [],
  );

  const exceptionsQueueCard = (
    <Card className="rounded-2xl border border-border bg-surface p-4 shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">Exceptions Queue</h2>
            <Chip
              size="sm"
              variant="soft"
              color={(overdueBookings?.length ?? 0) > 0 ? 'warning' : 'success'}
            >
              <Chip.Label className="tabular-nums">
                {overdueBookings?.length ?? 0} overdue laundry legs
              </Chip.Label>
            </Chip>
          </div>
          <p className="text-xs text-muted">
            Triage overdue laundry pickup/return legs alongside unassigned orders and open SOS
            alerts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={view === 'overdue' ? 'primary' : 'outline'}
            onPress={() => setView(view === 'overdue' ? 'bookings' : 'overdue')}
          >
            {view === 'overdue'
              ? 'Show All Bookings'
              : `Filter Overdue Legs (${overdueBookings?.length ?? 0})`}
          </Button>
          <Link
            href="/orders?filter=unassigned"
            render={renderNextLink('/orders?filter=unassigned')}
            className="rounded-xl border border-border bg-surface-secondary px-3 py-1.5 text-xs font-medium text-foreground no-underline hover:border-accent/50"
          >
            Unassigned Orders ({unassignedOrderCount})
          </Link>
          <Link
            href="/safety?status=open"
            render={renderNextLink('/safety?status=open')}
            className="rounded-xl border border-border bg-surface-secondary px-3 py-1.5 text-xs font-medium text-foreground no-underline hover:border-accent/50"
          >
            Active Safety ({activeSafetyCount})
          </Link>
          <Button size="sm" variant="ghost" onPress={() => void refreshAll()}>
            <AdminIcon name="refresh" />
          </Button>
        </div>
      </div>
    </Card>
  );

  const viewTabs = (
    <Tabs
      selectedKey={view}
      onSelectionChange={(key) => setView(String(key) as 'bookings' | 'overdue' | 'shops')}
      aria-label="Laundry management view"
    >
      <Tabs.ListContainer>
        <Tabs.List>
          <Tabs.Tab id="bookings">
            All Bookings ({bookings?.length ?? 0})
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="overdue">
            Overdue Legs ({overdueBookings?.length ?? 0})
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab id="shops">
            Laundry Shops ({shops?.length ?? 0})
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>
  );

  if (view === 'shops') {
    return (
      <div className="space-y-4">
        {exceptionsQueueCard}
        <AdminDataTable
          title="Laundry Shops"
          description="Active AllGo laundry partners."
          items={filteredShops}
          getRowKey={(s) => s.id}
          columns={shopColumns}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search laundry shops..."
          emptyIcon="merchants"
          emptyTitle="No laundry shops found"
          emptyDescription="Registered laundry shops will appear here."
          filterBar={viewTabs}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {exceptionsQueueCard}
      <AdminDataTable
        title={view === 'overdue' ? 'Overdue Laundry Pickup & Return Legs' : 'Laundry Bookings'}
        description={
          view === 'overdue'
            ? 'Bookings past their scheduled pickup or return window awaiting driver assignment or completion.'
            : 'Monitor laundry pickup, hub intake, washing, ironing, and delivery bookings.'
        }
        items={filteredBookings}
        getRowKey={(b) => b.id}
        columns={bookingColumns}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search booking ID, store, garment tag, or status..."
        emptyIcon="orders"
        emptyTitle={view === 'overdue' ? 'No overdue laundry legs' : 'No laundry bookings found'}
        emptyDescription={
          view === 'overdue'
            ? 'All pickup and return legs are currently within SLA.'
            : 'Customer laundry bookings will appear here.'
        }
        filterBar={viewTabs}
      />
    </div>
  );
}
