import { requireRentabilidadReconciliationAdmin } from '@/lib/rentabilidad/auth';
import { notFound, redirect } from 'next/navigation';
import { assertReconciliationRuntime } from '@/lib/rentabilidad/reconciliation-store';
import type { ReconciliationProvider } from '@/lib/rentabilidad/reconciliation-types';
import ReconciliationPanel from '../ReconciliationPanel';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const auth = await requireRentabilidadReconciliationAdmin();
  if ('error' in auth) redirect(auth.error.status === 401 ? '/login' : '/admin');
  try { assertReconciliationRuntime(); } catch { notFound(); }
  const params = await searchParams;
  if (Object.keys(params).some(key => !['year','month','provider'].includes(key))) notFound();
  if (params.year !== undefined && params.year !== '2026') notFound();
  if (params.month !== undefined && (typeof params.month !== 'string' || !/^2026-(0[1-9]|1[0-2])$/.test(params.month))) notFound();
  const providers: ReconciliationProvider[] = ['ZOOM','CLOUD_101','ACENS','GOOGLE_WORKSPACE'];
  if (params.provider !== undefined && (typeof params.provider !== 'string' || !providers.includes(params.provider as ReconciliationProvider))) notFound();
  const writeAccess = await requireRentabilidadReconciliationAdmin({ write: true });
  return <ReconciliationPanel canWrite={!('error' in writeAccess)} initialMonth={params.month as string | undefined} initialProvider={params.provider as ReconciliationProvider | undefined} />;
}
