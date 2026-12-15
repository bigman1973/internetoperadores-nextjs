import type { FastSummary } from './fast-summary';
import type { DerivedPublicationStatus } from './derived-publication-status';
import type { PublishedPeriodModel } from '../../app/admin/rentabilidad/published-period-model';
import { RentabilidadError } from './types';
import { detailCacheEnvironment, readPublishedDetailReports } from './detail-cache-store';

function checkedYear(year: string): string {
  if (typeof year !== 'string' || year.length !== 4 || !/^20\d{2}$/.test(year)) throw new RentabilidadError('PUBLISHED_PERIOD_YEAR_INVALID');
  return year;
}

/** FastSummary has no monthly array. Its sealed closedThrough and explicit open
 * exclusions define the January-to-last-closed interval; never include December
 * merely because December is the annual summary transport's selected period. */
function closedMonths(year: string, summary: FastSummary): string[] {
  const through = summary?.ytd?.closedThrough;
  if (summary?.period !== `${year}-12` || typeof summary.revision !== 'string' || !/^[1-9]\d*$/.test(summary.revision)
    || summary.revision.trim() !== summary.revision || typeof through !== 'string' || through.length !== 7
    || !new RegExp(`^${year}-(0[1-9]|1[0-2])$`).test(through)
    || summary.ytd.periodState?.state === 'ABIERTO') throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  const last = Number(through.slice(5));
  const months = Array.from({ length: last }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const excluded = summary.ytd.excludedOpenMonths ?? [];
  const remaining = Array.from({ length: 12 - last }, (_, i) => `${year}-${String(last + i + 1).padStart(2, '0')}`);
  // A partial year must account for every later month as open, without holes,
  // duplicates, cross-year months or an excluded month inside the closed prefix.
  if (!Array.isArray(excluded) || JSON.stringify(excluded) !== JSON.stringify(remaining)
    || summary.selected?.month !== `${year}-12`
    || last === 12 && summary.selected.periodState?.state === 'ABIERTO'
    || last < 12 && (summary.ytd.periodState?.state !== 'ACUMULADO_CERRADO'
      || summary.selected.periodState?.state !== 'ABIERTO')) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  return months;
}

/** Existing adapters remain in force for years outside the durable REAL 2026 package. */
async function legacySummary(year: string, environment: 'STAGING' | 'PRODUCTION'): Promise<FastSummary> {
  let summary: FastSummary | null;
  if (environment === 'STAGING') {
    const { readFastSummary } = await import('./fast-summary-store');
    summary = await readFastSummary(`${year}-12`);
  } else {
    // Resolve lazily: staging must never instantiate Production-only adapters.
    const { readProductionFastSummary } = await import('./fast-summary-production');
    summary = await readProductionFastSummary(`${year}-12`);
  }
  if (!summary) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  closedMonths(year, summary);
  return summary;
}

/** Live existing ACL on every invocation, including an older coherent HIT.
 * SSR reads December's summary only, not twelve documentary report JSONs. */
export async function readPublishedPeriodSummaryWithStatus(year: string): Promise<{
  summary: FastSummary; publicationStatus?: DerivedPublicationStatus;
}> {
  checkedYear(year);
  const { requireRentabilidadAdmin } = await import('./auth');
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', auth.error.status);
  const environment = detailCacheEnvironment();
  if (!environment) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  try {
    if (year === '2026') {
      const { readDurableRuntimePresentation } = await import('./durable-runtime-read');
      const result = await readDurableRuntimePresentation(`${year}-12`, 'summary');
      if (!result) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
      closedMonths(year, result.payload);
      return { summary: result.payload, publicationStatus: result.publicationStatus };
    }
    return { summary: await legacySummary(year, environment) };
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  }
}

/** Compatibility entry point: sealed financial DTO unchanged. */
export async function readPublishedPeriodSummary(year: string): Promise<FastSummary> {
  return (await readPublishedPeriodSummaryWithStatus(year)).summary;
}

/** One durable package for summary and all reports. Never re-project live
 * reconciliation or annual service sources over a historical coherent package. */
export async function readPublishedPeriod(year: string): Promise<{
  summary: FastSummary; model: PublishedPeriodModel; publicationStatus?: DerivedPublicationStatus;
}> {
  checkedYear(year);
  const { requireRentabilidadAdmin } = await import('./auth');
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', auth.error.status);
  const environment = detailCacheEnvironment();
  if (!environment) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  try {
    if (year === '2026') {
      const { readDurableRuntimeYear } = await import('./durable-runtime-read');
      const result = await readDurableRuntimeYear(year);
      if (!result) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
      const months = new Set(closedMonths(year, result.summary));
      const reports = result.reports.filter(report => months.has(report.period));
      const { buildPublishedPeriodModel } = await import('../../app/admin/rentabilidad/published-period-model');
      return { summary: result.summary, model: buildPublishedPeriodModel({ year, summary: result.summary, reports }), publicationStatus: result.publicationStatus };
    }
    const summary = await legacySummary(year, environment);
    let reports = await readPublishedDetailReports(closedMonths(year, summary), summary.revision);
    if (environment === 'STAGING') {
      const { readReconciliationReports } = await import('./reconciliation-report');
      reports = await readReconciliationReports(reports, { revision: summary.revision });
      const { readAnnualServicesReports } = await import('./annual-services-store');
      reports = await readAnnualServicesReports(reports, { revision: summary.revision });
    }
    const { buildPublishedPeriodModel } = await import('../../app/admin/rentabilidad/published-period-model');
    return { summary, model: buildPublishedPeriodModel({ year, summary, reports }) };
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    throw new RentabilidadError('PUBLISHED_PERIOD_MODEL_MISS', 503);
  }
}
