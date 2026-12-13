import { redirect } from 'next/navigation';
import { getServerIdentity } from '../../lib/server-auth';

export default async function MerchantHomePage() {
  const result = await getServerIdentity();
  if (result.status === 'authenticated') {
    redirect('/dashboard');
  }
  if (result.status === 'forbidden') {
    redirect('/forbidden');
  }
  redirect('/login');
}
