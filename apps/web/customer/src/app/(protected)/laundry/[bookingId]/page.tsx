import LaundryDetailClient from './laundry-detail-client';

export default async function CustomerLaundryDetailPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = await params;
  return <LaundryDetailClient bookingId={bookingId} />;
}
