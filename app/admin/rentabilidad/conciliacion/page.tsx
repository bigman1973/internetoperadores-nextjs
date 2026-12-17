import { reconciliationWriteAccess, requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { notFound } from 'next/navigation';
import type { ReconciliationProvider } from '@/lib/rentabilidad/reconciliation-types';
import ReconciliationPanel from '../ReconciliationPanel';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** requireRentabilidadPage denies production, non-SUPER_ADMIN and impersonation before rendering. */
export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const auth = await requireRentabilidadPage();
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'staging' || process.env.RENTABILIDAD_ENABLED !== '1') notFound();
  const params = await searchParams;
  if (params.year !== undefined && params.year !== '2026') notFound();
  if (params.month !== undefined && (typeof params.month !== 'string' || !/^2026-(0[1-9]|1[0-2])$/.test(params.month))) notFound();
  const providers: ReconciliationProvider[] = ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'];
  if (params.provider !== undefined && (typeof params.provider !== 'string' || !providers.includes(params.provider as ReconciliationProvider))) notFound();
  const access = reconciliationWriteAccess(auth);
  return <>
    {!access.canWrite && <p role="note" aria-label="Permiso de escritura de conciliación">{access.reason} Este permiso es independiente del estado de publicación de la base.</p>}
    <ReconciliationPanel canWrite={access.canWrite} initialMonth={params.month as string | undefined} initialProvider={params.provider as ReconciliationProvider | undefined} />
  </>;
}
