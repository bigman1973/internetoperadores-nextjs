import { redirect } from 'next/navigation';
import { requireInvoiceAccess } from '@/lib/rentabilidad/invoice-permissions';
import InvoiceMissingPanel from '../InvoiceMissingPanel';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function MissingInvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requireInvoiceAccess();
  if ('error' in access) redirect(access.error.status === 401 ? '/login' : '/admin');
  const params = await searchParams;
  const year = typeof params.year === 'string' && /^20\d{2}$/.test(params.year) ? params.year : '2026';
  return <main className="wrap"><p><a href={`/admin/rentabilidad?period=${year}`}>Rentabilidad · año {year}</a> · <a href={`/admin/rentabilidad/conciliacion?year=${year}`}>Conciliación de proveedores</a></p><InvoiceMissingPanel period={year} /></main>;
}
