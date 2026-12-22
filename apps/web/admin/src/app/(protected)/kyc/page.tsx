import dynamic from 'next/dynamic';
import { AdminPageSkeleton } from '@org/ui-web';
import { serverAdminGet } from '../../../lib/server-auth';
import type { AdminKycDocumentRow } from './kyc-client';

const AdminKycClient = dynamic(
  () => import('./kyc-client').then((m) => m.AdminKycClient),
  { loading: () => <AdminPageSkeleton rowsCount={6} /> },
);

export default async function AdminKycPage() {
  const docs = await serverAdminGet<AdminKycDocumentRow[]>('/compliance/admin/kyc/documents');
  return <AdminKycClient initialDocuments={docs} />;
}
