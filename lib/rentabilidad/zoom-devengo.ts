import { servicePeriodCandidate } from './devengo-servicios';
import type { ServicePeriodEvidence } from './devengo-servicios';

/** Zoom only. Text/Annual, invoice date and native accounting state never approve
 * a service window. All evidence stays non-additive; the existing service ledger
 * allocates the original fiscal TOTAL exactly once after explicit validation. */
export interface ZoomPeriodSources {
  sourceKey: string;
  lineDescription?: unknown;
  linePeriod?: unknown;
  invoicePeriod?: unknown;
  invoiceConcept?: unknown;
  approvedPeriod?: ServicePeriodEvidence | null;
}
export interface ZoomPeriodResolution {
  period: ServicePeriodEvidence | null;
  conflicts: string[];
}
const nextDay = (value: string): string | null => {
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};
function compatible(candidate: ServicePeriodEvidence, approved: ServicePeriodEvidence): boolean {
  if (candidate.start !== approved.start) return false;
  // Text has not decided inclusive/exclusive end. An explicit reviewed window
  // can settle that ambiguity, but cannot silently replace a different period.
  if (typeof approved.endInclusive !== 'boolean') return candidate.end === approved.end;
  const endExclusive = approved.endInclusive ? nextDay(approved.end) : approved.end;
  return endExclusive === candidate.end || endExclusive === nextDay(candidate.end);
}
export function resolveZoomServicePeriod(sources: ZoomPeriodSources): ZoomPeriodResolution {
  const candidates: ServicePeriodEvidence[] = [];
  const conflicts: string[] = [];
  const texts: Array<[string, unknown]> = [
    ['linea', sources.lineDescription], ['periodo-linea', sources.linePeriod],
    ['periodo-factura', sources.invoicePeriod], ['concepto-factura', sources.invoiceConcept],
  ];
  for (const [field, text] of texts) {
    const parsed = servicePeriodCandidate(text, `${sources.sourceKey}:${field}`);
    if (parsed.conflict) conflicts.push('ZOOM_PERIODO_DOCUMENTAL_CONFLICTIVO');
    if (parsed.period) candidates.push(parsed.period);
  }
  const distinct = new Map(candidates.map(p => [`${p.start}/${p.end}`, p]));
  if (distinct.size > 1) conflicts.push('ZOOM_PERIODOS_DISCREPANTES');
  if (sources.approvedPeriod && candidates.some(p => !compatible(p, sources.approvedPeriod!))) {
    conflicts.push('ZOOM_PERIODO_APROBADO_DISCREPANTE');
  }
  return {
    // Preserve even a conflicted candidate for review; conflicts forbid accrual.
    period: sources.approvedPeriod || candidates[0] || null,
    conflicts: [...new Set(conflicts)],
  };
}
