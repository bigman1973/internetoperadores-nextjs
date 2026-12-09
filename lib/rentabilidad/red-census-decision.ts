/** Decisión de censo de Red propia, no mapa de identidades ISP ni regla global.
 * Fuente factual privada: sólo se versionan códigos, bajas y compromisos públicos. */
export const VICTOR_RED_CENSUS_DECISION = Object.freeze({
  version: 'PR23-v4-censo-20261209-1118',
  authorizedBy: 'Víctor',
  authorizedAt: '2026-12-09T11:18:00+01:00',
  censusMonth: '2026-11',
  source: 'privado/20261209-pr23-censo-resultados.json',
  sourceSha256: '991dfd7e6f53e07ff92a430dd093af367baf0c32c4243f74e12ffef01a87a365',
  reason: 'Excluir bajas acreditadas al corte; mantener por verificar en ISP y sin ingreso en el mes dentro del censo de Red propia.',
  terminations: Object.freeze([
    Object.freeze({ code: '971', date: '2026-03-31', reason: 'Baja acreditada' }),
    Object.freeze({ code: '5672', date: '2026-11-30', reason: 'Baja acreditada' }),
    Object.freeze({ code: '5699', date: '2026-11-17', reason: 'Baja acreditada' }),
  ]),
  pendingCodes: Object.freeze(['310', '311', '5816', '5841', '5843', '5905', '5907']),
});
export interface RedCensusFlags {
  redCensusPending?: boolean;
  redCensusNoIncome?: boolean;
  redCensusDecision?: string;
}
export interface RedCensusSummary {
  decision: string; cutoff: string; active: number; pending: number; noIncome: number;
  pendingAndNoIncome: number; excluded: number;
  source: string; sourceSha256: string; reason: string;
}
/** Mes consultado = censo al último día de ese mes, no fecha de publicación.
 * La baja se aplica en su propio corte o después; los siete avisos sólo desde NOV2026. */
export function redCensusCutoff(month: string): string | null {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
}
export function redCensusTermination(code: string, month: string) {
  const cutoff = redCensusCutoff(month);
  return cutoff ? VICTOR_RED_CENSUS_DECISION.terminations.find(t => t.code === code && t.date <= cutoff) : undefined;
}
export function redCensusFlags(code: string, month: string, income: unknown): RedCensusFlags {
  return {
    redCensusPending: month >= VICTOR_RED_CENSUS_DECISION.censusMonth && VICTOR_RED_CENSUS_DECISION.pendingCodes.includes(code),
    // Aviso de ausencia de ingreso positivo; un abono conserva su importe y signo.
    redCensusNoIncome: typeof income === 'number' && Number.isFinite(income) && income <= 0,
    redCensusDecision: VICTOR_RED_CENSUS_DECISION.version,
  };
}
export function summarizeRedCensus(rows: RedCensusFlags[], month: string, excluded: number): RedCensusSummary {
  const d = VICTOR_RED_CENSUS_DECISION;
  return { decision: d.version, cutoff: redCensusCutoff(month)!, active: rows.length,
    pending: rows.filter(r => r.redCensusPending).length, noIncome: rows.filter(r => r.redCensusNoIncome).length,
    pendingAndNoIncome: rows.filter(r => r.redCensusPending && r.redCensusNoIncome).length, excluded,
    source: d.source, sourceSha256: d.sourceSha256, reason: d.reason };
}
export function redCensusNotice(s: RedCensusSummary): string {
  return `Red propia · censo al ${s.cutoff}: ${s.active} activos, ${s.pending} por verificar en ISP, ${s.noIncome} sin ingreso en el mes. Los avisos se superponen (${s.pendingAndNoIncome} con ambos); no se suman a los activos. ${s.excluded} bajas excluidas. Saldo proveedor sin contrato fuera del contador. Decisión ${s.decision}.`;
}
