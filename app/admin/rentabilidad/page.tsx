import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { getRentabilidadReport } from '@/lib/rentabilidad/report';
import { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';
import { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';
import RentabilidadClient from './RentabilidadClient';
import FastSummaryClient from './FastSummaryClient';
import { readFastSummary } from '@/lib/rentabilidad/fast-summary-store';
import { checkedMonth } from '@/lib/rentabilidad/report';
import { getStagingCostReview } from '@/lib/rentabilidad/cost-review';
import { notFound } from 'next/navigation';
import { parsePublishedPeriodQuery } from './published-period-query';
import PublishedPeriodClient from './PublishedPeriodClient';
import { readRedCostPresentation } from '@/lib/rentabilidad/red-cost-presentation-reader';
import { readReconciliationReport } from '@/lib/rentabilidad/reconciliation-report';
import { readAnnualServicesRuntime } from '@/lib/rentabilidad/annual-services-store';
import { detailCacheEnvironment, readDetailCache } from '@/lib/rentabilidad/detail-cache-store';
import { readDetailLivePresentation, publicDetailLivePresentation } from '@/lib/rentabilidad/detail-cache-live';
import { RentabilidadError } from '@/lib/rentabilidad/types';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function RentabilidadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const started = Date.now();
  await requireRentabilidadPage();
  const accessMs = Date.now() - started;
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
  const costReview = await getStagingCostReview();
  const month = typeof params.month === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
  const mode = params.mode === 'contratado' ? 'contratado' : 'real';
  if (mode === 'real') {
    const period = checkedMonth(month);
    if (detailCacheEnvironment() === 'STAGING' && /^2026-/.test(period)) {
      const { readRuntimePresentation } = await import('@/lib/rentabilidad/runtime-presentation-store');
      const summary = await readRuntimePresentation(period, 'summary');
      if (summary) {
        console.info('[rentabilidad-runtime]', JSON.stringify({ phase: 'ssr-summary-hit', period, accessMs, elapsedMs: Date.now() - started, bytes: Buffer.byteLength(JSON.stringify(summary)) }));
        return <FastSummaryClient initialSummary={summary} costReview={costReview} />;
      }
    }
    const summary = await readFastSummary(checkedMonth(month));
    if (summary) return <FastSummaryClient initialSummary={summary} costReview={costReview} />;
    // PR25 needs a current sealed base. A MISS cannot become valid by scanning
    // legacy sources, and GET must never publish/rebuild a missing revision.
    if (detailCacheEnvironment() === 'STAGING') {
      const cached = await readDetailCache(checkedMonth(month), 'real');
      if (!cached) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
      const live = publicDetailLivePresentation(await readDetailLivePresentation());
      const initialReport = { ...cached.report, ...live, productCatalog: cached.report.productCatalog ?? INITIAL_PRODUCTS };
      return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;
    }
  }
  const report = await getRentabilidadReport(month, mode);
  const initialReport = { ...report, productCatalog: report.productCatalog ?? INITIAL_PRODUCTS,
    syncStatus: report.syncStatus ?? rentabilidadAutomationStatus(report.runs ?? []),
  };
  return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;
}
