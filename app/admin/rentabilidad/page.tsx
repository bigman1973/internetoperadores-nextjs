import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { getRentabilidadReport } from '@/lib/rentabilidad/report';
import { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';
import { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';
import RentabilidadClient from './RentabilidadClient';
import FastSummaryClient from './FastSummaryClient';
import { readProductionFastSummary } from '@/lib/rentabilidad/fast-summary-production';
import { checkedMonth } from '@/lib/rentabilidad/report';
import { notFound } from 'next/navigation';
import { parsePublishedPeriodQuery } from './published-period-query';
import PublishedPeriodClient from './PublishedPeriodClient';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function RentabilidadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const auth = await requireRentabilidadPage();
  const params = await searchParams;
  if (params.period !== undefined) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
    let year: string;
    try { year = parsePublishedPeriodQuery(query); } catch { notFound(); }
    const { readPublishedPeriodSummary } = await import('@/lib/rentabilidad/published-period-read');
    const summary = await readPublishedPeriodSummary(year);
    return <PublishedPeriodClient initialSummary={summary} />;
  }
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
