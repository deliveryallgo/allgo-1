import dynamic from 'next/dynamic';
import { AdminPageSkeleton } from '@org/ui-web';
import type {
  AdminLaundryBookingRow,
  AdminLaundryShopRow,
  AdminOrderRow,
  AdminSafetyEventRow,
} from '../../../lib/admin-types';
import { serverAdminGet } from '../../../lib/server-auth';

const AdminLaundryClient = dynamic(
  () => import('./laundry-client').then((m) => m.AdminLaundryClient),
  { loading: () => <AdminPageSkeleton rowsCount={6} /> },
);

export default async function AdminLaundryPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const { filter } = await searchParams;
  const [shops, bookings, orders, safetyEvents] = await Promise.all([
    serverAdminGet<AdminLaundryShopRow[]>('/laundry/shops'),
    serverAdminGet<AdminLaundryBookingRow[]>('/laundry/admin/bookings'),
    serverAdminGet<AdminOrderRow[]>('/admin/orders'),
    serverAdminGet<AdminSafetyEventRow[]>('/admin/safety-events?limit=100'),
  ]);

  return (
    <AdminLaundryClient
      initialShops={shops}
      initialBookings={bookings}
      initialOrders={orders}
      initialSafetyEvents={safetyEvents}
      initialFilter={filter === 'overdue' ? 'overdue' : undefined}
    />
  );
}
