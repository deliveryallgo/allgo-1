import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getServerIdentity } from '../../lib/server-auth';

export default async function CustomerProtectedLayout({ children }: { children: ReactNode }) {
  const result = await getServerIdentity();
  if (result.status === 'unauthenticated') {
    redirect('/login');
  }
  if (result.status === 'forbidden') {
    redirect('/forbidden');
  }

  return <>{children}</>;
}
