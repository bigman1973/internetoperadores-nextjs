import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { getRentabilidadReport } from '@/lib/rentabilidad/report';
import { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';
import { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';
import RentabilidadClient from './RentabilidadClient';
import FastSummaryClient from './FastSummaryClient';
import { readProductionFastSummary } from '@/lib/rentabilidad/fast-summary-production';
import { detailCacheEnvironment, readDetailCache } from '@/lib/rentabilidad/detail-cache-store';
import { RentabilidadError } from '@/lib/rentabilidad/types';
import { readProductionRuntimePresentation, productionRuntimePresentationConfigured } from '@/lib/rentabilidad/runtime-presentation-production';
import { checkedMonth } from '@/lib/rentabilidad/report';
import { notFound } from 'next/navigation';
import { parsePublishedPeriodQuery } from './published-period-query';
import PublishedPeriodClient from './PublishedPeriodClient';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function RentabilidadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const auth = await requireRentabilidadPage();
  const publicationReadOnly = auth.userId !== 3 || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1';
  const params = await searchParams;
  if (params.period !== undefined) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
    let year: string;
    try { year = parsePublishedPeriodQuery(query); } catch { notFound(); }
    const { readPublishedPeriodSummaryWithStatus } = await import('@/lib/rentabilidad/published-period-read');
    const { summary, publicationStatus } = await readPublishedPeriodSummaryWithStatus(year);
    return <PublishedPeriodClient initialSummary={summary} publicationStatus={publicationStatus} publicationReadOnly={publicationReadOnly} />;
  }
  const month = typeof params.month === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
  const mode = params.mode === 'contratado' ? 'contratado' : 'real';
  if (mode === 'real') {
    const period = checkedMonth(month);
    if (detailCacheEnvironment() && /^2026-/.test(period)) {
      const { readDurableRuntimePresentation } = await import('@/lib/rentabilidad/durable-runtime-read');
      const presentation = await readDurableRuntimePresentation(period, 'summary');
      if (!presentation) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
      return <FastSummaryClient initialSummary={presentation.payload} publicationStatus={presentation.publicationStatus} publicationReadOnly={publicationReadOnly} readOnly={auth.readOnly || detailCacheEnvironment() === 'PRODUCTION'} />;
    }
    if (productionRuntimePresentationConfigured()) {
      const summary = await readProductionRuntimePresentation(period, 'summary');
      if (!summary) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
      return <FastSummaryClient initialSummary={summary} readOnly={true} publicationReadOnly={publicationReadOnly} />;
    }
    if (detailCacheEnvironment() === 'STAGING') {
      const { readRuntimePresentation } = await import('@/lib/rentabilidad/runtime-presentation-store');
      const runtime = await readRuntimePresentation(period, 'summary');
      if (runtime) return <FastSummaryClient initialSummary={runtime} readOnly={auth.readOnly} publicationReadOnly={publicationReadOnly} />;
      const cached = await readDetailCache(period, 'real');
      if (!cached) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
      const { readDetailLivePresentation, publicDetailLivePresentation } = await import('@/lib/rentabilidad/detail-cache-live');
      const { readReconciliationReport } = await import('@/lib/rentabilidad/reconciliation-report');
      const { readRedCostPresentation } = await import('@/lib/rentabilidad/red-cost-presentation-reader');
      const { readAnnualServicesRuntime } = await import('@/lib/rentabilidad/annual-services-store');
      const report = { ...cached.report, ...publicDetailLivePresentation(await readDetailLivePresentation()) };
      return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(report)))} publicationReadOnly={publicationReadOnly} />;
    }
    const summary = await readProductionFastSummary(period);
    if (summary) return <FastSummaryClient initialSummary={summary} readOnly={true} publicationReadOnly={publicationReadOnly} />;
  }
  const report = await getRentabilidadReport(month, mode);
  const initialReport = { ...report, readOnly: auth.readOnly || report.readOnly === true, productCatalog: report.productCatalog ?? INITIAL_PRODUCTS,
    syncStatus: report.syncStatus ?? rentabilidadAutomationStatus(report.runs ?? []),
  };
  return <RentabilidadClient initialReport={initialReport} publicationReadOnly={publicationReadOnly} />;
}
