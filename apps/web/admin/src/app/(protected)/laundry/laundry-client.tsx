'use client';

import { useEffect, useMemo, useState } from 'react';
import { Chip, Tabs } from '@heroui/react';
import { AdminDataTable, type AdminDataTableColumn } from '@org/ui-web';
import { adminApi } from '../../../lib/auth';

export interface AdminLaundryShopRow {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isOpen?: boolean | null;
}

export interface AdminLaundryBookingRow {
  id: string;
  storeId: string;
  customerId: string;
  status: string;
  processingStage?: string | null;
  totalAmount?: string | number | null;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  createdAt?: string | Date | null;
}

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
}: {
  initialShops: AdminLaundryShopRow[] | null;
  initialBookings: AdminLaundryBookingRow[] | null;
}) {
  const [shops, setShops] = useState<AdminLaundryShopRow[] | null>(initialShops);
  const [bookings, setBookings] = useState<AdminLaundryBookingRow[] | null>(initialBookings);
  const [view, setView] = useState<'bookings' | 'shops'>('bookings');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (initialShops === null) {
      void adminApi
        .get<AdminLaundryShopRow[]>('/laundry/shops')
        .then(setShops)
        .catch(() => setShops([]));
    }
    if (initialBookings === null) {
      void adminApi
        .get<AdminLaundryBookingRow[]>('/laundry/admin/bookings')
        .then(setBookings)
        .catch(() => setBookings([]));
    }
  }, [initialShops, initialBookings]);

  const filteredBookings = useMemo(() => {
    if (!bookings) return null;
    const term = search.trim().toLowerCase();
    if (!term) return bookings;
    return bookings.filter((b) =>
      [b.id, b.storeId, b.customerId, b.status, b.processingStage ?? '', b.paymentStatus ?? '']
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [bookings, search]);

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
        header: 'Booking',
        cell: (b) => (
          <div className="flex flex-col">
            <span className="font-mono text-xs font-medium text-foreground">
              {b.id.slice(0, 8)}
            </span>
            <span className="font-mono text-[11px] text-muted">Store {b.storeId.slice(0, 8)}</span>
          </div>
        ),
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
        id: 'stage',
        header: 'Stage',
        cell: (b) => (
          <span className="text-xs capitalize text-muted">
            {b.processingStage ? b.processingStage.replace(/_/g, ' ') : '—'}
          </span>
        ),
      },
      {
        id: 'amount',
        header: 'Total',
        cell: (b) => (
          <span className="text-sm font-semibold text-foreground">
            {b.totalAmount != null ? `₹${Number(b.totalAmount).toFixed(2)}` : '—'}
          </span>
        ),
      },
      {
        id: 'payment',
        header: 'Payment',
        cell: (b) => (
          <span className="text-xs capitalize text-muted">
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

  const viewTabs = (
    <Tabs
      selectedKey={view}
      onSelectionChange={(key) => setView(String(key) as 'bookings' | 'shops')}
      aria-label="Laundry management view"
    >
      <Tabs.ListContainer>
        <Tabs.List>
          <Tabs.Tab id="bookings">
            Bookings ({bookings?.length ?? 0})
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
      <AdminDataTable
        title="Laundry Shops"
        description="Active MERVHAT laundry partners."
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
    );
  }

  return (
    <AdminDataTable
      title="Laundry Bookings"
      description="Monitor laundry pickup, washing, ironing, and delivery bookings."
      items={filteredBookings}
      getRowKey={(b) => b.id}
      columns={bookingColumns}
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder="Search booking ID, store, or status..."
      emptyIcon="orders"
      emptyTitle="No laundry bookings found"
      emptyDescription="Customer laundry bookings will appear here."
      filterBar={viewTabs}
    />
  );
}
