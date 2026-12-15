import { Prisma } from '@prisma/client';
import type { FastSummary } from './fast-summary';
import type { PublishedPeriodModel } from '../../app/admin/rentabilidad/published-period-model';
import type { DerivedPublicationStatus } from './derived-publication-status';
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
export async function readPublishedPeriodSummaryWithStatus(year: string): Promise<{ summary: FastSummary; publicationStatus?: DerivedPublicationStatus }> {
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

/** Existing adapters stay unchanged outside the durable REAL 2026 package. */
async function legacySummary(year: string, environment: 'STAGING' | 'PRODUCTION'): Promise<FastSummary> {
  try {
    let summary: FastSummary | null;
    const { productionRuntimePresentationConfigured, readProductionRuntimePresentation } = await import('./runtime-presentation-production');
    if (productionRuntimePresentationConfigured()) {
      summary = await readProductionRuntimePresentation(`${year}-12`, 'summary');
      if (!summary) throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
      closedMonths(year, summary);
      return summary;
    }
    if (environment === 'STAGING') {
      const { readRuntimePresentation } = await import('./runtime-presentation-store');
      summary = await readRuntimePresentation(`${year}-12`, 'summary');
      if (summary) { closedMonths(year, summary); return summary; }
      // The staging adapter is absent from this Production candidate. A missing
      // module is a sanitized MISS, never a shim or a fallback to another reader.
      const stagingReader = './fast-summary-store';
      const { readFastSummary } = await import(stagingReader);
      summary = await readFastSummary(`${year}-12`);
    } else {
      // Keep the accepted Production adapter literal for Next.js output tracing.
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

/** Compatibility reader returns the original sealed financial DTO only. */
export async function readPublishedPeriodSummary(year: string): Promise<FastSummary> {
  return (await readPublishedPeriodSummaryWithStatus(year)).summary;
}

/** REAL 2026 uses one package and a pure model, never a live historical projector.
 * Other years retain their existing sealed readers and revision-race protection. */
export async function readPublishedPeriod(year: string): Promise<{ summary: FastSummary; model: PublishedPeriodModel; publicationStatus?: DerivedPublicationStatus }> {
  checkedYear(year);
  const { requireRentabilidadAdmin } = await import('./auth');
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', auth.error.status);
  const environment = detailCacheEnvironment();
  if (!environment) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
  if (year === '2026') {
    try {
      const { readDurableRuntimeYear } = await import('./durable-runtime-read');
      const result = await readDurableRuntimeYear(year);
      if (!result) throw new RentabilidadError('PUBLISHED_PERIOD_SUMMARY_MISS', 503);
      const months = new Set(closedMonths(year, result.summary));
      const reports = result.reports.filter(report => months.has(report.period));
      const { buildPublishedPeriodModel } = await import('../../app/admin/rentabilidad/published-period-model');
      return { summary: result.summary, model: buildPublishedPeriodModel({ year, summary: result.summary, reports }), publicationStatus: result.publicationStatus };
    } catch (error) {
      if (error instanceof RentabilidadError) throw error;
      throw new RentabilidadError('PUBLISHED_PERIOD_MODEL_MISS', 503);
    }
  }
  const actorId = auth.userId;
  const { productionRuntimePresentationConfigured, readProductionRuntimePresentation, readProductionRuntimeSource } = await import('./runtime-presentation-production');
  const production = productionRuntimePresentationConfigured();
  // Each pin is an existing private RR/RO read with current identity/actor proof.
  // Append-only source versions make a changed source fail closed; no DTO field
  // or unchanged financial revision can conceal an event/context race.
  async function pin(): Promise<string> {
    const { withPrivateRentabilidadRead, assertPrivateSelect } = await import('./private-read');
    return withPrivateRentabilidadRead(actorId, async tx => {
      const q = (sql: string, args: unknown[] = []) => {
        assertPrivateSelect(sql);
        const strings: string[] = [], values: unknown[] = []; let start = 0;
        for (const match of sql.matchAll(/\$(\d+)/g)) {
          const index = Number(match[1]) - 1;
          if (index < 0 || index >= args.length) throw new RentabilidadError('RENTABILIDAD_INVALID_BIND');
          strings.push(sql.slice(start, match.index)); values.push(args[index]); start = match.index! + match[0].length;
        }
        strings.push(sql.slice(start));
        return tx.$queryRaw<any[]>(Prisma.sql(strings as unknown as TemplateStringsArray, ...values));
      };
      return (await readProductionRuntimeSource(q)).sourceHash;
    });
  }
  try {
    const before = production ? await pin() : null;
    const summary = await readPublishedPeriodSummary(year);
    let reports: any[];
    if (production) {
      reports = await Promise.all(closedMonths(year, summary).map(async period => {
        const report = await readProductionRuntimePresentation(period, 'report');
        if (!report || report.period !== period || report.mode !== 'real') throw new RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503);
        return report;
      }));
      // A context/event/source race must not create a mixed-year result even when
      // financial revision stays unchanged. The December transport pins the package.
      const current = await readProductionRuntimePresentation(`${year}-12`, 'summary');
      if (await pin() !== before || JSON.stringify(current) !== JSON.stringify(summary)) throw new RentabilidadError('PUBLISHED_PERIOD_MODEL_MISS', 503);
    } else {
      reports = await readPublishedDetailReports(closedMonths(year, summary), summary.revision);
      if (detailCacheEnvironment() === 'STAGING') {
        const { readReconciliationReports } = await import('./reconciliation-report');
        const { readAnnualServicesReports } = await import('./annual-services-store');
        reports = await readAnnualServicesReports(await readReconciliationReports(reports,{revision:summary.revision}),{revision:summary.revision});
      }
    }
    const { buildPublishedPeriodModel } = await import('../../app/admin/rentabilidad/published-period-model');
    return { summary, model: buildPublishedPeriodModel({ year, summary, reports }) };
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    throw new RentabilidadError('PUBLISHED_PERIOD_MODEL_MISS', 503);
  }
}
