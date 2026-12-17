import StoreDetailClient from './store-detail-client';

export default async function CustomerStoreDetailPage({
  params,
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  return <StoreDetailClient storeId={storeId} />;
}
