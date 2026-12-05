import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { getRentabilidadReport } from '@/lib/rentabilidad/report';
import { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';
import { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';
import RentabilidadClient from './RentabilidadClient';
import FastSummaryClient from './FastSummaryClient';
import { readProductionFastSummary } from '@/lib/rentabilidad/fast-summary-production';
import { checkedMonth } from '@/lib/rentabilidad/report';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function RentabilidadPage({ searchParams }: { searchParams: Promise<{ month?: string; mode?: string }> }) {
  const auth = await requireRentabilidadPage();
  const params = await searchParams;
  const month = typeof params.month === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
  const mode = params.mode === 'contratado' ? 'contratado' : 'real';
  if (mode === 'real') {
    const summary = await readProductionFastSummary(checkedMonth(month));
    if (summary) return <FastSummaryClient initialSummary={summary} readOnly={true} />;
  }
  const report = await getRentabilidadReport(month, mode);
  const initialReport = { ...report, readOnly: auth.readOnly || report.readOnly === true, productCatalog: report.productCatalog ?? INITIAL_PRODUCTS,
    syncStatus: report.syncStatus ?? rentabilidadAutomationStatus(report.runs ?? []),
  };
  return <RentabilidadClient initialReport={initialReport} />;
}
