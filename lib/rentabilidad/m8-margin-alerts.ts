/** M8: clasificación de métricas ya publicadas. Sin IO, cálculo financiero ni reparto. */
export const MARGIN_ALERT_LABELS = {
  MARGEN_NEGATIVO: 'Margen negativo',
  MARGEN_BAJO: 'Margen inferior al 5 %',
  COSTE_SIN_VENTA: 'Coste sin venta',
  VENTA_SIN_COSTE: 'Venta sin coste',
} as const;
export type MarginAlertType = keyof typeof MARGIN_ALERT_LABELS;
export type MarginAlertScope = 'cliente' | 'servicio';
export type MarginAlertCandidate = {
  key: string;
  scope: MarginAlertScope;
  period: string;
  clientCode: string | null;
  clientName: string;
  service: string | null;
  contractCode: string | null;
  income: number | null;
  cost: number | null;
  margin: number | null;
  /** Puntos porcentuales del informe: 4 significa 4 %, no 0,04. */
  marginPct: number | null;
  source: string;
  estimated?: boolean;
  partial?: boolean;
  /** Un cero acreditado en la fuente no es una venta pendiente de coste. */
  validatedZeroCost?: boolean;
  /** La presentación canónica puede excluir una fila del margen. */
  marginEligible?: boolean;
};
export type MarginAlert = MarginAlertCandidate & { types: MarginAlertType[] };
export type MarginAlertFilters = {
  scope?: MarginAlertScope | '';
  type?: MarginAlertType | '';
  client?: string;
  service?: string;
  period?: string;
};

export const knownMarginAmount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Una ausencia no equivale a cero; un margen excluido nunca reaparece por resta.
 * Las filas de cliente y servicio son ámbitos distintos y no se suman entre sí. */
export function buildMarginAlerts(candidates: readonly MarginAlertCandidate[]): MarginAlert[] {
  const seen = new Set<string>();
  const result: MarginAlert[] = [];
  for (const candidate of candidates) {
    const identity = JSON.stringify([candidate.period, candidate.scope, candidate.key]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const income = knownMarginAmount(candidate.income), cost = knownMarginAmount(candidate.cost);
    const eligible = candidate.marginEligible !== false && income !== null && cost !== null;
    const margin = eligible ? knownMarginAmount(candidate.margin) : null;
    const marginPct = eligible && income !== 0 ? knownMarginAmount(candidate.marginPct) : null;
    const types: MarginAlertType[] = [];
    if (margin !== null && margin < 0 || marginPct !== null && marginPct < 0) types.push('MARGEN_NEGATIVO');
    else if (marginPct !== null && marginPct < 5) types.push('MARGEN_BAJO');
    if (cost !== null && cost !== 0 && (income === null || income === 0)) types.push('COSTE_SIN_VENTA');
    if (income !== null && income !== 0 && (cost === null || cost === 0 && !candidate.validatedZeroCost)) types.push('VENTA_SIN_COSTE');
    if (types.length) result.push({ ...candidate, income, cost, margin, marginPct, types });
  }
  return result.sort((a, b) => {
    const severity = (row: MarginAlert) => row.types.includes('MARGEN_NEGATIVO') ? 0 : row.types.includes('MARGEN_BAJO') ? 1 : 2;
    return severity(a) - severity(b) || (a.margin ?? Infinity) - (b.margin ?? Infinity)
      || a.clientName.localeCompare(b.clientName, 'es') || a.key.localeCompare(b.key, 'es');
  });
}

const searchable = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
/** Filtros locales, sin mutar el informe ni disparar peticiones. */
export function filterMarginAlerts(alerts: readonly MarginAlert[], filters: MarginAlertFilters = {}): MarginAlert[] {
  const client = searchable(filters.client ?? ''), service = searchable(filters.service ?? '');
  return alerts.filter(row => (!filters.scope || row.scope === filters.scope)
    && (!filters.type || row.types.includes(filters.type))
    && (!filters.period || row.period === filters.period)
    && (!client || searchable(`${row.clientName} ${row.clientCode ?? ''}`).includes(client))
    && (!service || searchable(`${row.service ?? ''} ${row.contractCode ?? ''}`).includes(service)));
}
