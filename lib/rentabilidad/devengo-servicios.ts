/**
 * Devengo de servicios, puro y sin I/O. No modifica facturas, cobros ni Tesorería.
 *
 * Una operación tiene una única identidad y dos patas independientes (income/cost).
 * amountCents es el TOTAL fiscal firmado, nunca PRECIO unitario ni un devengo previo.
 * No se deduce cobertura de fecha de factura, nombre, importe o fecha de alta/baja.
 * Periodos no acreditados, abonos sin vínculo, conflictos y documentos pendientes
 * conservan el original y monthly=null (desconocido, no cero).
 *
 * DAILY reparte el total por días de los meses naturales. EQUAL_CYCLES reparte
 * primero en ciclos mensuales iguales (12 para una licencia anual acreditada),
 * luego cada ciclo por días entre los meses naturales que toca. No se confunden
 * doce ciclos con los trece meses naturales de una licencia que empieza intrames.
 * Largest remainder, desempate cronológico, conserva cada céntimo incluso negativo.
 * El calendario completo se calcula ANTES de seleccionar un ejercicio/mes.
 */
export type ServiceProduct = 'Zoom' | 'Acens' | 'Cloud 101' | 'Google Workspace';
export type ServiceAllocation = 'DAILY' | 'EQUAL_CYCLES';
export type ServiceState = 'REAL' | 'ESTIMADO' | 'PENDIENTE' | 'CONFLICTO' | 'REFERENCIA';
export interface ApprovedServicePolicy {
  readonly id: 'STAGING_SERVICES_20261204';
  readonly environment: 'staging';
  readonly annualAllocation: ServiceAllocation;
  readonly monthlyAllocation: ServiceAllocation;
  readonly acensBillingMonths: 1;
}
/** Opt-in analítico exclusivamente staging; no acredita por sí solo un documento. */
export const STAGING_SERVICES_DEVENGO_POLICY: ApprovedServicePolicy = Object.freeze({
  id: 'STAGING_SERVICES_20261204', environment: 'staging',
  annualAllocation: 'EQUAL_CYCLES', monthlyAllocation: 'DAILY', acensBillingMonths: 1,
});
export interface ServicePeriodEvidence {
  start: string;
  end: string;
  /** null = fin inclusivo/exclusivo todavía no acreditado. */
  endInclusive: boolean | null;
  evidence: string;
  validated: boolean;
  /** Compromiso/cobertura, distinto de periodicidad de cobro o pago. */
  cycleMonths?: 1 | 3 | 6 | 12;
}
export interface ServiceFinancialDates {
  invoice?: string | null;
  transfer?: string | null;
  collection?: string | null;
  payment?: string | null;
}
export interface ServiceLeg {
  sourceKey: string;
  amountCents: string | null;
  amountBasis: 'TOTAL' | 'UNIT_PRICE' | 'ALREADY_ACCRUED';
  documentKind: 'INVOICE' | 'CREDIT' | 'ESTIMATE' | 'REFERENCE' | 'PENDING_DOCUMENT';
  documentState: 'VALIDATED' | 'PENDING' | 'CONFLICT';
  period: ServicePeriodEvidence | null;
  financialDates: ServiceFinancialDates;
  billingMonths?: 1 | 3 | 6 | 12 | null;
  creditOf?: string | null;
  conflicts?: readonly string[];
}
export interface ServiceOperation {
  operationKey: string;
  product: ServiceProduct;
  provider?: string | null;
  /** Identidad de licencia/contrato acreditada; null no se resuelve por importe. */
  serviceIdentity?: string | null;
  income: ServiceLeg | null;
  cost: ServiceLeg | null;
}
export interface ServicePortion {
  month: string;
  start: string;
  endExclusive: string;
  cycle: number;
  amountCents: string;
}
export interface AccruedServiceLeg {
  original: ServiceLeg;
  state: ServiceState;
  reasons: string[];
  period: { start: string; endExclusive: string; days: number } | null;
  /** Único ledger aditivo de esta pata; null != []. */
  monthly: ServicePortion[] | null;
  totalCents: string | null;
}
export interface AccruedServiceOperation {
  original: ServiceOperation;
  policyId: ApprovedServicePolicy['id'];
  income: AccruedServiceLeg | null;
  cost: AccruedServiceLeg | null;
}
const DAY = 86400000;
const integer = (value: string): bigint => {
  if (!/^-?\d+$/.test(value)) throw new Error('INVALID_SERVICE_CENTS');
  return BigInt(value);
};
/** Conserva precisión de la cadena original; redondea el total una sola vez. */
export function serviceMoneyToCents(value: string): string {
  if (!/^-?\d+(?:\.\d{1,40})?$/.test(value)) throw new Error('INVALID_SERVICE_MONEY');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const absolute = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0').slice(0, 2)) + (Number(fraction[2] || 0) >= 5 ? BigInt(1) : BigInt(0));
  return (negative ? -absolute : absolute).toString();
}
function day(value: string): number {
  if (!/^(?:19|20|21)\d{2}-\d{2}-\d{2}$/.test(value)) throw new Error('INVALID_SERVICE_DATE');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('INVALID_SERVICE_DATE');
  return date.getTime() / DAY;
}
function iso(value: number): string { return new Date(value * DAY).toISOString().slice(0, 10); }
/** Anclaje al día original, con último día válido; evita deriva 31/01 -> 28/02 -> 28/03. */
function addMonths(start: number, months: number): number {
  const date = new Date(start * DAY);
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(date.getUTCDate(), lastDay)) / DAY;
}
function portions(start: number, end: number, cycle: number): Array<Omit<ServicePortion, 'amountCents'> & { weight: number }> {
  const out: Array<Omit<ServicePortion, 'amountCents'> & { weight: number }> = [];
  for (let cursor = start; cursor < end;) {
    const date = new Date(cursor * DAY);
    const next = Math.min(end, Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY);
    out.push({ month: iso(cursor).slice(0, 7), start: iso(cursor), endExclusive: iso(next), cycle, weight: next - cursor });
    cursor = next;
  }
  return out;
}
/** Pesos enteros exactos. Admite importes mayores que Number.MAX_SAFE_INTEGER. */
export function allocateServiceCents(total: string, weights: readonly number[]): string[] {
  const value = integer(total), absolute = value < BigInt(0) ? -value : value;
  if (!weights.length || weights.some(w => !Number.isSafeInteger(w) || w <= 0)) throw new Error('INVALID_SERVICE_WEIGHTS');
  const sum = weights.reduce((s, w) => s + BigInt(w), BigInt(0));
  const rows = weights.map((w, index) => ({ index, amount: absolute * BigInt(w) / sum, remainder: absolute * BigInt(w) % sum }));
  const remaining = absolute - rows.reduce((s, r) => s + r.amount, BigInt(0));
  const ranking = [...rows].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; BigInt(i) < remaining; i++) ranking[i].amount += BigInt(1);
  return rows.map(r => (value < BigInt(0) ? -r.amount : r.amount).toString());
}
/** Parseo de fechas completas únicamente. Varias parejas diferentes = conflicto. No infiere año. */
export function servicePeriodCandidate(text: unknown, evidence: string): { period: ServicePeriodEvidence | null; conflict: boolean } {
  const dates = [...String(text ?? '').matchAll(/\b((?:19|20|21)\d{2})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})[\/-](\d{1,2})[\/-]((?:19|20|21)\d{2})\b/g)].map(m => `${m[1] || m[6]}-${String(Number(m[2] || m[5])).padStart(2, '0')}-${String(Number(m[3] || m[4])).padStart(2, '0')}`);
  if (!dates.length) return { period: null, conflict: false };
  if (dates.length !== 2) return { period: null, conflict: true };
  try {
    const start = day(dates[0]), end = day(dates[1]);
    if (end < start) return { period: null, conflict: true };
    // Identifica tamaño del ciclo como candidato, sin decidir silenciosamente el fin.
    const cycleMonths = ([1, 3, 6, 12] as const).find(m => addMonths(start, m) === end || addMonths(start, m) === end + 1);
    return { period: { start: dates[0], end: dates[1], endInclusive: null, evidence, validated: false, ...(cycleMonths ? { cycleMonths } : {}) }, conflict: false };
  } catch { return { period: null, conflict: true }; }
}
function accrueLeg(leg: ServiceLeg, policy: ApprovedServicePolicy): AccruedServiceLeg {
  const original: ServiceLeg = { ...leg, financialDates: { ...leg.financialDates }, period: leg.period ? { ...leg.period } : null, conflicts: leg.conflicts ? [...leg.conflicts] : undefined };
  const result: AccruedServiceLeg = { original, state: 'PENDIENTE', reasons: [], period: null, monthly: null, totalCents: null };
  let amount: string | null = null;
  try { amount = leg.amountCents === null ? null : integer(leg.amountCents).toString(); }
  catch { result.reasons.push('IMPORTE_INVALIDO'); }
  if (leg.amountBasis !== 'TOTAL') result.reasons.push(leg.amountBasis === 'ALREADY_ACCRUED' ? 'NO_REDEVENGAR' : 'TOTAL_FISCAL_PENDIENTE');
  if (amount === null) result.reasons.push('IMPORTE_PENDIENTE');
  if (leg.documentKind === 'REFERENCE') { result.state = 'REFERENCIA'; result.reasons.push('REFERENCIA_NO_OPERATIVA'); return result; }
  if (leg.documentState === 'CONFLICT' || leg.conflicts?.length) { result.state = 'CONFLICTO'; result.reasons.push(...(leg.conflicts || ['DOCUMENTO_CONFLICTIVO'])); return result; }
  if (leg.documentState !== 'VALIDATED' || leg.documentKind === 'PENDING_DOCUMENT') result.reasons.push('DOCUMENTO_PENDIENTE');
  if (leg.documentKind === 'CREDIT' && !leg.creditOf) result.reasons.push('ABONO_SIN_VINCULO');
  if (amount !== null && leg.documentKind === 'CREDIT' && integer(amount) > BigInt(0)) { result.state = 'CONFLICTO'; result.reasons.push('ABONO_SIGNO_INCOMPATIBLE'); return result; }
  const period = leg.period;
  if (!period || !period.validated || !period.evidence) result.reasons.push('PERIODO_NO_ACREDITADO');
  if (period && typeof period.endInclusive !== 'boolean') result.reasons.push('FIN_INCLUSIVO_EXCLUSIVO_PENDIENTE');
  if (result.reasons.length) return result;
  try {
    const start = day(period!.start), end = day(period!.end) + (period!.endInclusive ? 1 : 0);
    if (end <= start || end - start > 3660) throw new Error('INVALID_SERVICE_WINDOW');
    const allocation = period!.cycleMonths === 12 ? policy.annualAllocation : policy.monthlyAllocation;
    let monthly: ServicePortion[];
    if (allocation === 'EQUAL_CYCLES') {
      const count = period!.cycleMonths;
      if (!count || addMonths(start, count) !== end) throw new Error('CICLOS_NO_RECONCILIADOS');
      const cycleAmounts = allocateServiceCents(amount!, Array.from({ length: count }, () => 1));
      monthly = cycleAmounts.flatMap((cycleAmount, index) => {
        const rows = portions(addMonths(start, index), addMonths(start, index + 1), index + 1);
        const cents = allocateServiceCents(cycleAmount, rows.map(r => r.weight));
        return rows.map(({ weight: _weight, ...row }, i) => ({ ...row, amountCents: cents[i] }));
      });
    } else {
      const rows = portions(start, end, 1), cents = allocateServiceCents(amount!, rows.map(r => r.weight));
      monthly = rows.map(({ weight: _weight, ...row }, i) => ({ ...row, amountCents: cents[i] }));
    }
    result.period = { start: iso(start), endExclusive: iso(end), days: end - start };
    result.monthly = monthly;
    result.totalCents = amount;
    result.state = leg.documentKind === 'ESTIMATE' ? 'ESTIMADO' : 'REAL';
  } catch (error) { result.state = 'CONFLICTO'; result.reasons.push(error instanceof Error ? error.message : 'PERIODO_INVALIDO'); }
  return result;
}
export function devengarOperacionServicio(operation: ServiceOperation, policy: ApprovedServicePolicy): AccruedServiceOperation {
  if (policy?.id !== 'STAGING_SERVICES_20261204' || policy.environment !== 'staging' || policy.acensBillingMonths !== 1 || !['DAILY', 'EQUAL_CYCLES'].includes(policy.annualAllocation) || !['DAILY', 'EQUAL_CYCLES'].includes(policy.monthlyAllocation)) throw new Error('UNAPPROVED_SERVICE_POLICY');
  if (!operation.operationKey || !['Zoom', 'Acens', 'Cloud 101', 'Google Workspace'].includes(operation.product)) throw new Error('INVALID_SERVICE_OPERATION');
  const resolve = (leg: ServiceLeg | null): AccruedServiceLeg | null => {
    if (!leg) return null;
    if (operation.product === 'Zoom') {
      const result = accrueLeg(leg, policy);
      // The approved Zoom basis is invoice date, not service coverage. Keep validation/conflicts,
      // but never spread the fiscal amount or use an annual licence as future monthly business.
      const date = String(leg.financialDates.invoice ?? '').slice(0, 10);
      try {
        day(date);
        if (leg.amountBasis !== 'TOTAL' || leg.amountCents === null || leg.documentState === 'CONFLICT' || leg.conflicts?.length || leg.documentKind === 'REFERENCE' || leg.documentKind === 'CREDIT' && (!leg.creditOf || integer(leg.amountCents) > BigInt(0))) return result;
        const amount = integer(leg.amountCents).toString();
        result.period = null; result.monthly = [{ month: date.slice(0, 7), start: date, endExclusive: iso(day(date) + 1), cycle: 1, amountCents: amount }];
        result.totalCents = amount; result.state = leg.documentState === 'VALIDATED' && leg.documentKind !== 'ESTIMATE' ? 'REAL' : 'ESTIMADO';
        result.reasons = ['ZOOM_INVOICE_MONTH_VICTOR_20261206', ...(leg.documentState !== 'VALIDATED' ? ['DOCUMENTO_PENDIENTE_VALIDACION'] : [])];
      } catch { result.monthly = null; result.totalCents = null; result.reasons.push('FECHA_FACTURA_PENDIENTE'); }
      return result;
    }
    const result = accrueLeg(leg, policy);
    // Un compromiso/licencia anual no prueba un pago/cobro anual Acens.
    // Se retiene como candidato; no se cambia su importe ni se convierte en /12.
    const annualWindow = result.period ? addMonths(day(result.period.start), 12) === day(result.period.endExclusive) : false;
    if (operation.product === 'Acens' && (leg.period?.cycleMonths === 12 || leg.billingMonths === 12 || annualWindow) && result.state !== 'CONFLICTO' && result.state !== 'REFERENCIA') {
      result.state = 'PENDIENTE'; result.monthly = null; result.totalCents = null;
      result.reasons.push('ACENS_MENSUAL_COBERTURA_ANUAL_CANDIDATA');
    }
    return result;
  };
  return { original: { ...operation }, policyId: policy.id, income: resolve(operation.income), cost: resolve(operation.cost) };
}
/** Sin mezclar coste/ingreso ni estados; cero sólo para una pata acreditada fuera del mes. */
export function serviceAccrualInMonth(leg: AccruedServiceLeg | null, month: string): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('INVALID_SERVICE_MONTH');
  return leg?.monthly ? leg.monthly.filter(r => r.month === month).reduce((s, r) => s + integer(r.amountCents), BigInt(0)).toString() : null;
}
/** Rechaza doble representación (cabecera+detalle, libro+espejo, factura+línea analítica). */
export function devengarOperacionesServicios(operations: readonly ServiceOperation[], policy: ApprovedServicePolicy): AccruedServiceOperation[] {
  const keys = new Set<string>(), sources = new Set<string>();
  for (const operation of operations) {
    if (keys.has(operation.operationKey)) throw new Error('DUPLICATE_SERVICE_OPERATION');
    keys.add(operation.operationKey);
    for (const side of ['income', 'cost'] as const) {
      const leg = operation[side]; if (!leg) continue;
      const identity = `${side}:${leg.sourceKey}`;
      if (!leg.sourceKey || sources.has(identity)) throw new Error('DUPLICATE_SERVICE_SOURCE');
      sources.add(identity);
    }
  }
  return operations.map(operation => devengarOperacionServicio(operation, policy));
}
