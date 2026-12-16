import dynamic from 'next/dynamic';
import { AdminPageSkeleton } from '@org/ui-web';
import { serverAdminGet } from '../../../lib/server-auth';
import type { AdminLaundryBookingRow, AdminLaundryShopRow } from './laundry-client';

const AdminLaundryClient = dynamic(
  () => import('./laundry-client').then((m) => m.AdminLaundryClient),
  { loading: () => <AdminPageSkeleton rowsCount={6} /> },
);

export default async function AdminLaundryPage() {
  const [shops, bookings] = await Promise.all([
    serverAdminGet<AdminLaundryShopRow[]>('/laundry/shops'),
    serverAdminGet<AdminLaundryBookingRow[]>('/laundry/admin/bookings'),
  ]);
  return <AdminLaundryClient initialShops={shops} initialBookings={bookings} />;
}
