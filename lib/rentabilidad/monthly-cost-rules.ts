/** Opt-in PURE STAGING proposal, January–December 2026. No IO, runtime imports,
 * payroll, database or publication hooks. Calling this does not change reports.
 * All amounts are signed integer cents; outputs use decimal integer strings.
 * Month bounds are inclusive SERVICE months, never invoice issue dates.
 */
export const MONTHLY_COST_MONTHS_2026 = Object.freeze([
  '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
  '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
] as const);
export type CostServiceMonth2026 = typeof MONTHLY_COST_MONTHS_2026[number];
export type CostCents = number | string;
export type MonthlyCostBasis = 'REAL' | 'ESTIMADO' | 'SIN_DATO';
export interface MonthlyCostScope {
  readonly provider: string;
  /** Stable originating feed/contract source, NOT an invoice id or a fuzzy alias. */
  readonly source: string;
  readonly component: string;
  readonly currency: string;
}
/** Omit source to let the unique effective rule choose it for this supplier/month. */
export type MonthlyCostQueryScope = Omit<MonthlyCostScope, 'source'> & { readonly source?: string };
export type MonthlyCostAssignment =
  | { readonly kind: 'CLIENTS'; readonly clientIds: readonly string[] }
  | { readonly kind: 'STRUCTURE_LFGD'; readonly explicitNoClient: true };
export interface MonthlyCostRule extends MonthlyCostScope {
  readonly ruleId: string;
  readonly version: string;
  /** Human/contract policy reference; not a fabricated document or byte hash. */
  readonly reference: string;
  readonly effectiveFrom: CostServiceMonth2026;
  readonly effectiveThrough: CostServiceMonth2026;
  /** Exact identities only. An unknown line never inherits this assignment. */
  readonly coveredLineIds: readonly string[];
  readonly contractAmountCents: CostCents | null;
  /** No allocation arithmetic: CLIENTS is an explicit known recipient set only. */
  readonly assignment?: MonthlyCostAssignment;
}
export interface MonthlyCostDocument extends MonthlyCostScope {
  readonly id: string;
  /** Explicit native documentary identity. Never derived from billing lines. */
  readonly documentId: string | null;
  readonly serviceMonth: string;
  readonly status: 'VALIDADA' | 'PENDIENTE' | 'ANULADA' | 'RECHAZADA' | 'ESTIMADO';
  readonly amountCents: CostCents | null;
}
export interface MonthlyCostMaterial extends MonthlyCostScope {
  readonly id: string;
  readonly serviceMonth: string;
  /** Required explicit assertion about the ENTIRE expected document set. */
  readonly expectedDocumentsCovered?: boolean;
  readonly documents: readonly MonthlyCostDocument[];
}
export interface MonthlyCostLine extends MonthlyCostScope {
  readonly lineId: string;
  readonly serviceMonth: string;
  readonly amountCents: CostCents | null;
}
export interface MonthlyCostInput {
  readonly serviceMonth: CostServiceMonth2026;
  readonly scope: MonthlyCostQueryScope;
  readonly rules: readonly MonthlyCostRule[];
  readonly materials?: readonly MonthlyCostMaterial[];
  readonly lines?: readonly MonthlyCostLine[];
}
export interface MonthlyCostPendingLine {
  readonly lineId: string;
  readonly amountCents: string | null;
  readonly reason: 'NEW_LINE' | 'ASSIGNMENT_PENDING' | 'DOCUMENTS_PENDING';
  readonly notice: string | null;
  readonly assignment: MonthlyCostAssignment | null;
}
export interface MonthlyCostResult {
  readonly serviceMonth: CostServiceMonth2026;
  /** Selected rule source when unambiguous; otherwise the original query scope. */
  readonly scope: MonthlyCostQueryScope;
  /** Does not assert that January–November are closed. December stays open. */
  readonly decemberOpen: boolean;
  readonly selectedRule: MonthlyCostRule | null;
  readonly error: { readonly code: 'NO_RULE' | 'AMBIGUOUS_RULE' | 'AMBIGUOUS_MATERIAL'; readonly candidates: readonly string[] } | null;
  readonly basis: MonthlyCostBasis;
  readonly amountCents: string | null;
  readonly sourceKind: 'INVOICE' | 'LAST_VALID_INVOICE' | 'CONTRACT_RULE' | null;
  readonly sourceIds: readonly string[];
  readonly documentIds: readonly string[];
  /** Historical evidence remains labelled with its own month, never transplanted. */
  readonly sourceServiceMonth: string | null;
  readonly notice: string | null;
  readonly action: 'ADJUNTAR_FACTURA' | null;
  readonly notices: readonly string[];
  /** Informational, not additive to amountCents; unknown is null, never zero. */
  readonly pendingLineAmounts: readonly MonthlyCostPendingLine[];
  readonly pendingDocumentAmounts: readonly { readonly id: string; readonly documentId: string | null; readonly amountCents: string | null }[];
  readonly lineAssignments: readonly { readonly lineId: string; readonly assignment: MonthlyCostAssignment }[];
}
export class MonthlyCostRulesError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'MonthlyCostRulesError'; }
}
const fail = (code: string): never => { throw new MonthlyCostRulesError(code); };
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v === v.trim();
const month = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const month2026 = (v: unknown): v is CostServiceMonth2026 => month(v) && v.startsWith('2026-');
const integer = (v: CostCents): bigint => {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === 'string' && /^-?(0|[1-9]\d*)$/.test(v)) return BigInt(v);
  return fail('INVALID_INTEGER_CENTS');
};
const cents = (v: CostCents | null): string | null => v === null ? null : integer(v).toString();
const same = (a: MonthlyCostScope, b: MonthlyCostScope): boolean =>
  a.provider === b.provider && a.source === b.source && a.component === b.component && a.currency === b.currency;
const matchesQuery = (a: MonthlyCostScope, q: MonthlyCostQueryScope): boolean =>
  a.provider === q.provider && a.component === q.component && a.currency === q.currency && (q.source === undefined || a.source === q.source);
function scopeValid(s: MonthlyCostScope): void {
  if (!s || ![s.provider, s.source, s.component, s.currency].every(isText) || !/^[A-Z]{3}$/.test(s.currency)) fail('INVALID_SCOPE');
}
/** Detached frozen plain-data snapshot. Reject accessors without invoking them.
 * This is local immutability/reference provenance, not a persistence/audit system.
 * Callers must supply ordinary data DTOs, not proxies or class instances. */
function snapshot<T>(value: T, visiting = new Set<object>()): T {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') fail('PLAIN_DATA_REQUIRED');
    return value;
  }
  if (visiting.has(value)) fail('CYCLIC_INPUT');
  const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) fail('PLAIN_DATA_REQUIRED');
  visiting.add(value);
  const out: Record<string, unknown> | unknown[] = array ? [] : {};
  for (const key of Reflect.ownKeys(value)) {
    if (array && key === 'length') continue;
    const d = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== 'string' || !('value' in d) || !d.enumerable || ['__proto__', 'constructor', 'prototype'].includes(key)) fail('PLAIN_DATA_REQUIRED');
    Object.defineProperty(out, key, { value: snapshot(d.value, visiting), enumerable: true, configurable: true, writable: true });
  }
  visiting.delete(value);
  return Object.freeze(out) as T;
}
export function defineMonthlyCostRules(rules: readonly MonthlyCostRule[]): readonly MonthlyCostRule[] {
  const copy = snapshot(rules), seen = new Set<string>();
  if (!Array.isArray(copy)) fail('INVALID_RULES');
  for (const rule of copy) {
    scopeValid(rule);
    if (![rule.ruleId, rule.version, rule.reference].every(isText)
      || !month2026(rule.effectiveFrom) || !month2026(rule.effectiveThrough) || rule.effectiveFrom > rule.effectiveThrough
      || !Array.isArray(rule.coveredLineIds) || !rule.coveredLineIds.every(isText)
      || new Set(rule.coveredLineIds).size !== rule.coveredLineIds.length) fail('INVALID_RULE');
    cents(rule.contractAmountCents);
    const key = JSON.stringify([rule.ruleId, rule.version]);
    if (seen.has(key)) fail('DUPLICATE_RULE_VERSION');
    seen.add(key);
    const a = rule.assignment;
    if (a && (a.kind === 'CLIENTS'
      ? !Array.isArray(a.clientIds) || !a.clientIds.length || !a.clientIds.every(isText) || new Set(a.clientIds).size !== a.clientIds.length
      : a.kind !== 'STRUCTURE_LFGD' || a.explicitNoClient !== true)) fail('INVALID_ASSIGNMENT');
    // Structure means explicit no-client, not an unresolved recipient.
    if (a?.kind === 'STRUCTURE_LFGD' && 'clientIds' in a) fail('INVALID_ASSIGNMENT');
  }
  return copy;
}
function validateMaterial(m: MonthlyCostMaterial): void {
  scopeValid(m);
  if (!isText(m.id) || !month(m.serviceMonth) || !Array.isArray(m.documents)
    || m.expectedDocumentsCovered !== undefined && typeof m.expectedDocumentsCovered !== 'boolean') fail('INVALID_MATERIAL');
  const ids = new Set<string>(), documents = new Set<string>();
  for (const d of m.documents) {
    scopeValid(d);
    if (!isText(d.id) || !month(d.serviceMonth) || d.documentId !== null && !isText(d.documentId)
      || !['VALIDADA', 'PENDIENTE', 'ANULADA', 'RECHAZADA', 'ESTIMADO'].includes(d.status)) fail('INVALID_DOCUMENT');
    cents(d.amountCents);
    if (ids.has(d.id) || d.documentId !== null && documents.has(d.documentId)) fail('DUPLICATE_DOCUMENT');
    ids.add(d.id);
    if (d.documentId !== null) documents.add(d.documentId);
  }
}
function realAmount(m: MonthlyCostMaterial): string | null {
  if (m.expectedDocumentsCovered !== true || !m.documents.length || m.documents.some(d =>
    !same(d, m) || d.serviceMonth !== m.serviceMonth || d.status !== 'VALIDADA' || !d.documentId || d.amountCents === null)) return null;
  return m.documents.reduce((total, d) => total + integer(d.amountCents!), BigInt(0)).toString();
}
/** Evaluate one exact supplier/source/component/currency and SERVICE month.
 * Re-evaluate the same immutable inputs after adding validated evidence: REAL
 * REPLACES the estimate; neither billing lines nor pending docs are added to it.
 * For a 12-month view, map MONTHLY_COST_MONTHS_2026 with the same input arrays.
 */
export function evaluateMonthlyCostMonth(raw: MonthlyCostInput): MonthlyCostResult {
  const input = snapshot(raw);
  if (!input || !month2026(input.serviceMonth)) fail('OUTSIDE_2026');
  if (!input.scope || input.scope.source !== undefined && !isText(input.scope.source)) fail('INVALID_SCOPE');
  scopeValid({ ...input.scope, source: input.scope.source ?? 'QUERY_SOURCE_NOT_SELECTED' });
  const rules = defineMonthlyCostRules(input.rules), materials = input.materials ?? [], lines = input.lines ?? [];
  if (!Array.isArray(materials) || !Array.isArray(lines)) fail('INVALID_INPUT_ARRAYS');
  materials.forEach(validateMaterial);
  const lineKeys = new Set<string>();
  for (const line of lines) {
    scopeValid(line);
    if (!isText(line.lineId) || !month(line.serviceMonth)) fail('INVALID_LINE');
    cents(line.amountCents);
    const key = JSON.stringify([line.provider, line.source, line.component, line.currency, line.serviceMonth, line.lineId]);
    if (lineKeys.has(key)) fail('DUPLICATE_LINE');
    lineKeys.add(key);
  }
  const candidates = rules.filter(r => matchesQuery(r, input.scope) && r.effectiveFrom <= input.serviceMonth && r.effectiveThrough >= input.serviceMonth);
  const rule = candidates.length === 1 ? candidates[0] : null;
  const selectedScope: MonthlyCostQueryScope = rule
    ? { provider: rule.provider, source: rule.source, component: rule.component, currency: rule.currency } : input.scope;
  const ownLines = lines.filter(l => matchesQuery(l, selectedScope) && l.serviceMonth === input.serviceMonth);
  let error: MonthlyCostResult['error'] = candidates.length === 1 ? null : {
    code: candidates.length ? 'AMBIGUOUS_RULE' : 'NO_RULE', candidates: candidates.map(r => `${r.ruleId}@${r.version}`).sort(),
  };
  const ownMaterials = materials.filter(m => matchesQuery(m, selectedScope) && m.serviceMonth <= input.serviceMonth);
  const current = ownMaterials.filter(m => m.serviceMonth === input.serviceMonth);
  let basis: MonthlyCostBasis = 'SIN_DATO', amountCents: string | null = null;
  let sourceKind: MonthlyCostResult['sourceKind'] = null, sourceServiceMonth: string | null = null;
  let sourceIds: string[] = [], documentIds: string[] = [];
  if (rule) {
    // Duplicate monthly observations are ambiguous even if one looks more complete.
    const months = new Map<string, MonthlyCostMaterial[]>();
    for (const m of ownMaterials) months.set(m.serviceMonth, [...(months.get(m.serviceMonth) ?? []), m]);
    const actual = current.length === 1 ? realAmount(current[0]) : null;
    let chosen = actual !== null ? current[0] : undefined;
    let chosenAmount = actual;
    let ambiguous = current.length > 1 ? current : undefined;
    if (!chosen && !ambiguous) {
      const past = [...months.entries()].filter(([m]) => m < input.serviceMonth).sort(([a], [b]) => a < b ? 1 : -1);
      for (const [, group] of past) {
        if (group.length > 1) { ambiguous = group; break; }
        const value = realAmount(group[0]);
        if (value !== null) { chosen = group[0]; chosenAmount = value; break; }
      }
    }
    if (ambiguous) error = { code: 'AMBIGUOUS_MATERIAL', candidates: ambiguous.map(m => m.id).sort() };
    else if (chosen) {
      basis = chosen.serviceMonth === input.serviceMonth ? 'REAL' : 'ESTIMADO';
      amountCents = chosenAmount;
      sourceKind = basis === 'REAL' ? 'INVOICE' : 'LAST_VALID_INVOICE';
      sourceServiceMonth = chosen.serviceMonth;
      sourceIds = [chosen.id, ...chosen.documents.map(d => d.id)];
      documentIds = chosen.documents.map(d => d.documentId!);
    } else if (rule.contractAmountCents !== null) {
      basis = 'ESTIMADO'; amountCents = cents(rule.contractAmountCents);
      sourceKind = 'CONTRACT_RULE'; sourceIds = [rule.reference];
    }
  }
  const notice = basis === 'REAL' ? null : `Falta factura: ${input.scope.provider} · ${input.serviceMonth}`;
  const pendingLineAmounts: MonthlyCostPendingLine[] = [], lineAssignments: { lineId: string; assignment: MonthlyCostAssignment }[] = [];
  const notices = notice ? [notice] : [];
  for (const line of ownLines) {
    const covered = rule !== null && rule.coveredLineIds.includes(line.lineId);
    const assignment = covered && !error ? rule.assignment ?? null : null;
    if (assignment) lineAssignments.push({ lineId: line.lineId, assignment });
    const newLine = !covered;
    if (newLine || !assignment || basis !== 'REAL') {
      const lineNotice = newLine ? 'Nueva línea: revisar asignación' : null;
      if (lineNotice && !notices.includes(lineNotice)) notices.push(lineNotice);
      pendingLineAmounts.push({ lineId: line.lineId, amountCents: cents(line.amountCents),
        reason: newLine ? 'NEW_LINE' : !assignment ? 'ASSIGNMENT_PENDING' : 'DOCUMENTS_PENDING', notice: lineNotice, assignment });
    }
  }
  const pendingDocumentAmounts = basis === 'REAL' ? [] : current.flatMap(m => m.documents
    .filter(d => matchesQuery(d, selectedScope) && d.serviceMonth === input.serviceMonth && !['ANULADA', 'RECHAZADA'].includes(d.status))
    .map(d => ({ id: d.id, documentId: d.documentId, amountCents: cents(d.amountCents) })));
  return snapshot({ serviceMonth: input.serviceMonth, scope: selectedScope, decemberOpen: input.serviceMonth === '2026-12',
    selectedRule: rule, error, basis, amountCents, sourceKind, sourceIds, documentIds, sourceServiceMonth,
    notice, action: notice ? 'ADJUNTAR_FACTURA' : null, notices, pendingLineAmounts, pendingDocumentAmounts, lineAssignments });
}
