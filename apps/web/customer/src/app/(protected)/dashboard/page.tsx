import CustomerDashboardClient from './dashboard-client';

export default async function CustomerDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  return <CustomerDashboardClient initialTab={tab} />;
}
