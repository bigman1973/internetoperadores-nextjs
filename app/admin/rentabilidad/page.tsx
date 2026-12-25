import { Suspense, type ReactNode } from 'react';
import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { getRentabilidadReport } from '@/lib/rentabilidad/report';
import { INITIAL_PRODUCTS } from '@/lib/rentabilidad/types';
import { rentabilidadAutomationStatus } from '@/lib/rentabilidad/status';
import RentabilidadClient from './RentabilidadClient';
import FastSummaryClient from './FastSummaryClient';
import { checkedMonth } from '@/lib/rentabilidad/report';
import { getStagingCostReview } from '@/lib/rentabilidad/cost-review';
import { notFound } from 'next/navigation';
import { parsePublishedPeriodQuery } from './published-period-query';
import PublishedPeriodClient from './PublishedPeriodClient';
import { detailCacheEnvironment, readDetailCache } from '@/lib/rentabilidad/detail-cache-store';
import { RentabilidadError } from '@/lib/rentabilidad/types';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default async function RentabilidadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const started = Date.now();
  const auth = await requireRentabilidadPage();
  const publicationReadOnly = auth.userId !== 3 || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1';
  const accessMs = Date.now() - started;
  const params = await searchParams;
  let year: string | undefined;
  if (params.period !== undefined) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
    try { year = parsePublishedPeriodQuery(query); } catch { notFound(); }
  }
  const read = () => readRentabilidadContent({ params, year, publicationReadOnly, started, accessMs });
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging') {
    return <Suspense fallback={<section aria-busy="true"><h1>Rentabilidad</h1><p role="status">Cargando el informe…</p></section>}>
      <RentabilidadReady read={read} />
    </Suspense>;
  }
  return read();
}

async function RentabilidadReady({ read }: { read: () => Promise<ReactNode> }) {
  return read();
}

/** Same native readers, local server request; not a client authority or cache. */
async function readRentabilidadContent({ params, year, publicationReadOnly, started, accessMs }: {
  params: Record<string, string | string[] | undefined>;
  year?: string;
  publicationReadOnly: boolean;
  started: number;
  accessMs: number;
}) {
  if (year !== undefined) {
    const { readPublishedPeriodSummaryWithStatus } = await import('@/lib/rentabilidad/published-period-read');
    const { summary, publicationStatus } = await readPublishedPeriodSummaryWithStatus(year);
    return <PublishedPeriodClient initialSummary={summary} publicationStatus={publicationStatus} publicationReadOnly={publicationReadOnly} />;
  }
  const costReview = await getStagingCostReview();
  const month = typeof params.month === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
  const mode = params.mode === 'contratado' ? 'contratado' : 'real';
  if (mode === 'real') {
    const period = checkedMonth(month);
    if (detailCacheEnvironment() && /^2026-/.test(period)) {
      const { readDurableRuntimePresentation } = await import('@/lib/rentabilidad/durable-runtime-read');
      const presentation = await readDurableRuntimePresentation(period, 'summary');
      if (!presentation) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
      console.info('[rentabilidad-runtime]', JSON.stringify({ phase: 'ssr-summary-hit', period, accessMs, elapsedMs: Date.now() - started, bytes: Buffer.byteLength(JSON.stringify(presentation.payload)) }));
      return <FastSummaryClient initialSummary={presentation.payload} publicationStatus={presentation.publicationStatus} publicationReadOnly={publicationReadOnly} costReview={costReview} />;
    }
    const { readFastSummary } = await import('@/lib/rentabilidad/fast-summary-store');
    const summary = await readFastSummary(checkedMonth(month));
    if (summary) return <FastSummaryClient initialSummary={summary} costReview={costReview} />;
    // PR25 needs a current sealed base. A MISS cannot become valid by scanning
    // legacy sources, and GET must never publish/rebuild a missing revision.
    if (detailCacheEnvironment() === 'STAGING') {
      const cached = await readDetailCache(checkedMonth(month), 'real');
      if (!cached) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
      const { readDetailLivePresentation, publicDetailLivePresentation } = await import('@/lib/rentabilidad/detail-cache-live');
      const live = publicDetailLivePresentation(await readDetailLivePresentation());
      const initialReport = { ...cached.report, ...live, productCatalog: cached.report.productCatalog ?? INITIAL_PRODUCTS };
      const { readReconciliationReport } = await import('@/lib/rentabilidad/reconciliation-report');
      const { readRedCostPresentation } = await import('@/lib/rentabilidad/red-cost-presentation-reader');
      const { readAnnualServicesRuntime } = await import('@/lib/rentabilidad/annual-services-store');
      return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;
    }
  }
  const report = await getRentabilidadReport(month, mode);
  const initialReport = { ...report, productCatalog: report.productCatalog ?? INITIAL_PRODUCTS,
    syncStatus: report.syncStatus ?? rentabilidadAutomationStatus(report.runs ?? []),
  };
  const { readReconciliationReport } = await import('@/lib/rentabilidad/reconciliation-report');
  const { readRedCostPresentation } = await import('@/lib/rentabilidad/red-cost-presentation-reader');
  const { readAnnualServicesRuntime } = await import('@/lib/rentabilidad/annual-services-store');
  return <RentabilidadClient initialReport={await readAnnualServicesRuntime(await readRedCostPresentation(await readReconciliationReport(initialReport)))} costReview={costReview} />;
}
