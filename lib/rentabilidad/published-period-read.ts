import type { FastSummary } from './fast-summary';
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

/** Live existing admin/active-role/impersonation gate on EVERY invocation, HITs
 * included. No new role, delegated actor, cached ACL or environment exception. */
export async function readPublishedPeriodSummary(year: string): Promise<FastSummary> {
  checkedYear(year);
  const { requireRentabilidadAdmin } = await import('./auth');
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', auth.error.status);
  const environment = detailCacheEnvironment();
  if (!environment) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  try {
    let summary: FastSummary | null;
    if (environment === 'STAGING') {
      const { readFastSummary } = await import('./fast-summary-store');
      summary = await readFastSummary(`${year}-12`);
    } else {
      // This accepted Production-only adapter is intentionally absent on staging.
      // Resolve lazily so staging never imports or instantiates Production code.
      const { readProductionFastSummary } = await import('./fast-summary-production');
      summary = await readProductionFastSummary(`${year}-12`);
    }
    if (!summary) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
    closedMonths(year, summary);
    return summary;
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  }
}

/** Only sealed, public, REAL cache rows at the FastSummary revision reach the
 * pure model builder. Separate transactions fail closed across a revision race. */
export async function readPublishedPeriod(year: string): Promise<{ summary: FastSummary; model: PublishedPeriodModel }> {
  const summary = await readPublishedPeriodSummary(year);
  try {
    let reports = await readPublishedDetailReports(closedMonths(year, summary), summary.revision);
    if (detailCacheEnvironment() === 'STAGING') {
      const { readReconciliationReports } = await import('./reconciliation-report');
      reports = await readReconciliationReports(reports,{revision:summary.revision});
      const { readAnnualServicesReports } = await import('./annual-services-store');
      reports = await readAnnualServicesReports(reports,{revision:summary.revision});
    }
    const { buildPublishedPeriodModel } = await import('../../app/admin/rentabilidad/published-period-model');
    return { summary, model: buildPublishedPeriodModel({ year, summary, reports }) };
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    throw new RentabilidadError('PUBLISHED_PERIOD_MODEL_MISS', 503);
  }
}
