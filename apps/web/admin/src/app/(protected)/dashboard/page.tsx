import dynamic from 'next/dynamic';
import { AdminPageSkeleton } from '@org/ui-web';
import type {
  AdminLaundryBookingRow,
  AdminOrderRow,
  AdminSafetyEventRow,
  DashboardMetrics,
} from '../../../lib/admin-types';
import { serverAdminGet } from '../../../lib/server-auth';

const AdminAnalyticsClient = dynamic(
  () => import('../analytics-client').then((m) => m.AdminAnalyticsClient),
  { loading: () => <AdminPageSkeleton statsCount={8} rowsCount={3} /> },
);

export default async function AdminDashboardPage() {
  const [metrics, orders, safetyEvents, laundryBookings] = await Promise.all([
    serverAdminGet<DashboardMetrics>('/admin/dashboard'),
    serverAdminGet<AdminOrderRow[]>('/admin/orders'),
    serverAdminGet<AdminSafetyEventRow[]>('/admin/safety-events?limit=100'),
    serverAdminGet<AdminLaundryBookingRow[]>('/laundry/admin/bookings'),
  ]);

  return (
    <AdminAnalyticsClient
      initialMetrics={metrics}
      initialOrders={orders}
      initialSafetyEvents={safetyEvents}
      initialLaundryBookings={laundryBookings}
    />
  );
}
