import { createHash } from 'node:crypto';
import type { IspBookPage } from './isp-advanced-client';
import { projectBilledLineInspection } from './isp-billed-lines-probe';
import { canonicalDecimal, isoDate } from '../rentabilidad/types';
import { computeBilledLineIncome, reconcileBilledInvoiceIncome, type BilledLineIncomeInput } from '../rentabilidad/billed-line-income';
import { ISP_DOCUMENTED_BOOK_NORMALIZERS } from './isp-documented-book-normalizers';

/** Finite RO orchestrator, NOT an importer/publisher or a transport authorization.
 * No env, clock, network, DB, sessions or writers. Pass an already guarded transport.
 * Checkpoints/normalizers/manifests are trusted SERVER inputs, never user payloads.
 * Existing readBookPage accepts 2026 ONLY: 2027 needs independently accredited
 * compatible transport; this module does not widen or bypass that original guard.
 * Records/checkpoints contain internal identities: do not send them to UI/logs.
 */
export type CompleteBookOperation = 'clientes' | 'contratos_todos' | 'facturas_avanzadas';
type Row = Readonly<Record<string, unknown>>;
export type CompleteBookPage = Readonly<{ records: readonly Row[]; receivedRecords?: number; truncated?: boolean; envelope?: string; http?: number }>;
export type CompleteBookTransport = Readonly<{
  readBookPage(operation: CompleteBookOperation, page: IspBookPage): Promise<CompleteBookPage>;
}>;
export type CompleteBookClient = Readonly<{ id: string; remoteId: string; code: string; state: 'ACTIVE' | 'INACTIVE' | 'UNKNOWN' }>;
export type CompleteBookContract = Readonly<{
  id: string; code: string; clientRemoteId: string; state: 'ACTIVE' | 'INACTIVE' | 'CANCELLED' | 'UNKNOWN';
  validFrom: string | null; validThrough: string | null; openEnd: boolean;
}>;
export type CompleteBookLine = Readonly<Pick<BilledLineIncomeInput,
  'quantity' | 'unitPrice' | 'discountKind' | 'discountAmount' | 'discountPercent' | 'explicitNet'> & {
  lineId: string; contractId: string | null; contractCode: string | null;
}>;
export type CompleteBookInvoice = Readonly<{
  number: string; date: string; documentType: string | null; series: string | null;
  client: Readonly<{ namespace: 'REMOTE' | 'ISP_ID'; id: string | null; code: string | null }> | null;
  state: 'ISSUED' | 'CANCELLED' | 'DRAFT' | 'DUPLICATE' | 'UNSAFE' | 'UNKNOWN';
  baseNet: string | null; lines: readonly CompleteBookLine[] | null; detailExhaustive: boolean;
}>;
export type CompleteBookNormalization<T> = Readonly<{ value: T | null; blockers?: readonly string[] }>;
/** Evidence references must describe observed field semantics, NOT a claim made
 * by this reader. An absent reference never becomes accreditation by default.
 * Synthetic test references have no authority over the real upstream schema.
 */
export type CompleteBookEvidence = Readonly<Partial<Record<
  'clientIdentity' | 'clientLifecycle' | 'contractIdentity' | 'contractLifecycle' |
  'invoiceIdentity' | 'invoiceState' | 'invoiceClient' | 'lineContract' | 'money' | 'detail', string>>>;
export type CompleteBookNormalizers = Readonly<{
  version: string; evidence: CompleteBookEvidence;
  client(row: Row): CompleteBookNormalization<CompleteBookClient>;
  contract(row: Row): CompleteBookNormalization<CompleteBookContract>;
  invoice(row: Row, period: string): CompleteBookNormalization<CompleteBookInvoice>;
}>;
export type CompleteBookSourceRevision = Readonly<{
  revision: string; evidence: string;
  /** Assessed by prepared dependencies, not the reader's clock or GET latency.
   * asOfDate is a Madrid calendar date, supplied explicitly by the caller. */
  freshness: Readonly<{ asOfDate: string; state: 'FRESH' | 'STALE' | 'UNKNOWN'; evidence: string }>;
}>;
export type CompleteBookManifest = Readonly<{
  /** Sealing/freshness belongs to the caller. All identifiers, not money/text. */
  clients: readonly string[]; contracts: readonly string[];
  periods: readonly Readonly<CompleteBookSourceRevision & { period: string; documentKeys: readonly string[]; series: readonly string[]; allSeries: true }>[];
}> & CompleteBookSourceRevision;
export type CompleteBookPlan = Readonly<{ periods: readonly string[]; asOf: string; pageBase?: 0 | 1; maxPage?: number }>;
export type CompleteBookIssue = Readonly<{ code: string; scope: string; page?: number; row?: number; key?: string }>;
/** Prepared/cacheable CRM DTO. No local PK mapping or persistence is performed.
 * captureIdentity identifies the trusted plan/manifest, NOT an atomic snapshot. */
export type CompleteBookClientPeriod = Readonly<{
  ispClienteId: string; ispClienteRemoteId: string; ispClienteCodigo: string; period: string;
  identidadVerificada: boolean; coverage: 'COMPLETA' | 'PARCIAL' | 'NO_VERIFICABLE';
  baseNeta: string | null; documentoCount: number | null;
  manifestIdentity: string | null; captureIdentity: string | null;
}>;
type Scope = { operation: CompleteBookOperation; period?: string; nextPage: number; pagesRead: number; terminalObserved: boolean };
export type CompleteBookCheckpoint = Readonly<{
  version: 'ISP_COMPLETE_BOOK_CHECKPOINT_V1'; configKey: string;
  scopes: readonly Readonly<Scope>[]; clients: readonly CompleteBookClient[];
  contracts: readonly CompleteBookContract[]; invoices: readonly CompleteBookInvoice[];
  issues: readonly CompleteBookIssue[];
}>;
export class IspCompleteBookError extends Error {
  constructor(public readonly code: string) { super(code); this.name = 'IspCompleteBookError'; }
}
const fail = (code: string): never => { throw new IspCompleteBookError(code); };
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const scopeKey = (s: Pick<Scope, 'operation' | 'period'>) => s.period ?? s.operation;
const evidenceKeys = ['clientIdentity', 'clientLifecycle', 'contractIdentity', 'contractLifecycle', 'invoiceIdentity', 'invoiceState', 'invoiceClient', 'lineContract', 'money', 'detail'] as const;
const token = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.\/-]{0,99}$/.test(v);
const reference = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 500;
const date = (v: unknown): v is string => { try { return typeof v === 'string' && isoDate(v) === v; } catch { return false; } };
export function completeBookDecimal(v: unknown): string | null {
  return typeof v === 'string' && /^-?\d{1,40}(?:\.\d{1,40})?$/.test(v) ? canonicalDecimal(v) : null;
}
/** Pure helper; no server/local timezone or rolling 365-day approximation. */
export function completeBookCalendarPeriods(asOfDate: string, months = 12): string[] {
  if (!date(asOfDate) || !Number.isSafeInteger(months) || months < 1 || months > 120) fail('BOOK_CALENDAR_INVALID');
  const [year, month] = asOfDate.split('-').map(Number), last = year * 12 + month - 1;
  return Array.from({ length: months }, (_, i) => {
    const n = last - months + 1 + i;
    return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`;
  });
}
export function completeBookDocumentKey(r: Pick<CompleteBookInvoice, 'documentType' | 'series' | 'number' | 'date'>): string {
  // `id` in the billed projection can be a CUSTOMER id. Never use it here.
  return JSON.stringify([r.documentType, r.series, r.number, r.date]);
}
function own(row: Row, field: string): unknown {
  const d = Object.getOwnPropertyDescriptor(row, field);
  if (d && !('value' in d)) return fail('BOOK_ACCESSOR_NOT_ALLOWED');
  return d?.value;
}
function literal(v: unknown): string | null {
  return token(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
}
/** Partial adapters based ONLY on fields used by buildCensus / billed probes.
 * No guessed upstream status, series, dates, discount meanings or namespaces.
 * They intentionally block real completeness/revenue until accredited adapters
 * replace them; unknown/null is not zero, active, no-discount or empty detail.
 */
export const ISP_LEGACY_OBSERVED_BOOK_NORMALIZERS: CompleteBookNormalizers = Object.freeze({
  version: 'OBSERVED_FIELDS_PARTIAL_V1',
  evidence: { clientIdentity: 'isp-libro-comparacion.ts:buildCensus', contractIdentity: 'advanced-daily-preflight.ts:contract-id/numero_contrato/clienteid' },
  client(row: Row) {
    const id = literal(own(row, 'id')), remoteId = literal(own(row, 'clienteid')), code = literal(own(row, 'codigo'));
    return { value: id && remoteId && code ? { id, remoteId, code, state: 'UNKNOWN' as const } : null,
      blockers: ['CLIENT_LIFECYCLE_UNACCREDITED'] };
  },
  contract(row: Row) {
    const id = literal(own(row, 'id')), code = literal(own(row, 'numero_contrato')), clientRemoteId = literal(own(row, 'clienteid'));
    return { value: id && code && clientRemoteId ? { id, code, clientRemoteId, state: 'UNKNOWN' as const, validFrom: null, validThrough: null, openEnd: false } : null,
      blockers: ['CONTRACT_LIFECYCLE_UNACCREDITED'] };
  },
  invoice(row: Row) {
    const p = projectBilledLineInspection([row]).billedInvoices[0];
    const number = literal(p.cabecera.factura), rawDate = p.cabecera.fecha;
    const invoiceDate = typeof rawDate === 'string' ? rawDate.slice(0, 10) : null;
    if (!number || !date(invoiceDate)) return { value: null, blockers: ['DOCUMENT_IDENTITY_MISSING'] };
    return { value: { number, date: invoiceDate, documentType: null, series: null, client: null, state: 'UNKNOWN' as const,
      baseNet: completeBookDecimal(p.cabecera.base_imponible), detailExhaustive: false,
      lines: p.lineas_facturas == null ? null : p.lineas_facturas.map((line, ordinal) => ({
        lineId: literal(line.id_linea) ?? String(ordinal), contractId: literal(line.id_contrato), contractCode: null,
        quantity: completeBookDecimal(line.cantidad), unitPrice: completeBookDecimal(line.precio), discountKind: 'UNKNOWN' as const,
        discountAmount: completeBookDecimal(line.total_descuento), discountPercent: completeBookDecimal(line.descuento),
        // Generic total / importe_remesar are deliberately NOT explicitNet.
      })) }, blockers: ['DOCUMENT_SERIES_TYPE_UNACCREDITED', 'DOCUMENT_STATE_UNACCREDITED', 'DOCUMENT_CLIENT_NAMESPACE_UNACCREDITED', 'MONEY_SEMANTICS_UNACCREDITED', 'DETAIL_EXHAUSTIVENESS_UNACCREDITED'] };
  },
});
/** Default remains incomplete: PDF/observed subset, no guessed authority. */
export const ISP_OBSERVED_BOOK_NORMALIZERS: CompleteBookNormalizers = ISP_DOCUMENTED_BOOK_NORMALIZERS;

function validatePlan(plan: CompleteBookPlan) {
  if (!plan || !Array.isArray(plan.periods) || !plan.periods.length || plan.periods.length > 120 ||
    plan.periods.some(p => typeof p !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(p)) || new Set(plan.periods).size !== plan.periods.length ||
    !date(plan.asOf) || ![0, 1].includes(plan.pageBase ?? 0) || !Number.isSafeInteger(plan.maxPage ?? 200) ||
    (plan.maxPage ?? 200) < (plan.pageBase ?? 0) || (plan.maxPage ?? 200) > 200) fail('BOOK_PLAN_INVALID');
  return { periods: [...plan.periods], asOf: plan.asOf, pageBase: plan.pageBase ?? 0, maxPage: plan.maxPage ?? 200 };
}
function validateManifest(m: CompleteBookManifest | undefined, periods: readonly string[]) {
  if (!m) return;
  const unique = (v: readonly string[]) => Array.isArray(v) && v.length <= 100_000 && v.every(reference) && new Set(v).size === v.length;
  const revision = (r: CompleteBookSourceRevision) => reference(r?.revision) && reference(r?.evidence) && date(r?.freshness?.asOfDate) &&
    ['FRESH', 'STALE', 'UNKNOWN'].includes(r?.freshness?.state) && reference(r?.freshness?.evidence);
  if (!revision(m) || !unique(m.clients) || !unique(m.contracts) || !Array.isArray(m.periods) || m.periods.length !== periods.length ||
    new Set(m.periods.map(p => p.period)).size !== periods.length || m.periods.some(p => !revision(p) || !periods.includes(p.period) || p.allSeries !== true || !unique(p.documentKeys) || !unique(p.series) || p.series.some((s: string) => !token(s)))) fail('BOOK_MANIFEST_INVALID');
}
function validateNormalized(operation: CompleteBookOperation, value: unknown, period?: string) {
  if (!value || typeof value !== 'object') fail('BOOK_NORMALIZED_RECORD_INVALID');
  if (operation === 'clientes') {
    const r = value as CompleteBookClient;
    if (![r.id, r.remoteId, r.code].every(token) || !['ACTIVE', 'INACTIVE', 'UNKNOWN'].includes(r.state)) fail('BOOK_CLIENT_INVALID');
  } else if (operation === 'contratos_todos') {
    const r = value as CompleteBookContract;
    if (![r.id, r.code, r.clientRemoteId].every(token) || !['ACTIVE', 'INACTIVE', 'CANCELLED', 'UNKNOWN'].includes(r.state) || typeof r.openEnd !== 'boolean' ||
      r.validFrom !== null && !date(r.validFrom) || r.validThrough !== null && !date(r.validThrough) ||
      r.openEnd && r.validThrough !== null || r.validFrom && r.validThrough && r.validFrom > r.validThrough) fail('BOOK_CONTRACT_INVALID');
  } else {
    const r = value as CompleteBookInvoice;
    if (!token(r.number) || !date(r.date) || r.date.slice(0, 7) !== period || r.series !== null && !token(r.series) || r.documentType !== null && !reference(r.documentType) ||
      !['ISSUED', 'CANCELLED', 'DRAFT', 'DUPLICATE', 'UNSAFE', 'UNKNOWN'].includes(r.state) || typeof r.detailExhaustive !== 'boolean' ||
      r.baseNet !== null && completeBookDecimal(r.baseNet) === null || r.lines !== null && (!Array.isArray(r.lines) || r.lines.length > 1000)) fail('BOOK_INVOICE_INVALID');
    if (r.client !== null && (!r.client || !['REMOTE', 'ISP_ID'].includes(r.client.namespace) || r.client.id !== null && !token(r.client.id) || r.client.code !== null && !token(r.client.code))) fail('BOOK_INVOICE_CLIENT_INVALID');
    for (const l of r.lines ?? []) {
      if (!token(l.lineId) || l.contractId !== null && !token(l.contractId) || l.contractCode !== null && !token(l.contractCode) ||
        !['NONE', 'AMOUNT', 'PERCENT', 'UNKNOWN'].includes(l.discountKind) ||
        [l.quantity, l.unitPrice, l.discountAmount, l.discountPercent, l.explicitNet].some(v => v != null && completeBookDecimal(v) === null)) fail('BOOK_LINE_INVALID');
    }
  }
}
/** Known-manifest closure is separate from atomic ISP snapshot/Production readiness.
 * Empty/short/terminal pages close a traversal only, NEVER prove a whole book.
 * A budget or read failure returns the next uncommitted page for safe resumption.
 */
export async function readIspCompleteBook(options: Readonly<{
  plan: CompleteBookPlan; transport: CompleteBookTransport; normalizers?: CompleteBookNormalizers;
  manifest?: CompleteBookManifest; resume?: CompleteBookCheckpoint; maxPagesThisRun?: number;
  /** Prepared dependency timestamp, never inferred from a reader-owned clock. */
  preparedAt?: string;
  checkpoint?: (state: CompleteBookCheckpoint) => Promise<void>;
}>) {
  const plan = validatePlan(options.plan), normalizers = options.normalizers ?? ISP_OBSERVED_BOOK_NORMALIZERS;
  if (options.preparedAt !== undefined && (typeof options.preparedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(options.preparedAt) || !Number.isFinite(Date.parse(options.preparedAt)))) fail('BOOK_PREPARED_AT_INVALID');
  if (typeof options.transport?.readBookPage !== 'function' || !reference(normalizers.version) || !normalizers.evidence ||
    !['client', 'contract', 'invoice'].every(k => typeof normalizers[k as 'client' | 'contract' | 'invoice'] === 'function')) fail('BOOK_ADAPTER_INVALID');
  const budget = options.maxPagesThisRun ?? 1000;
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > 24_522) fail('BOOK_BUDGET_INVALID');
  validateManifest(options.manifest, plan.periods);
  const configKey = hash([plan, normalizers.version, evidenceKeys.map(k => normalizers.evidence[k] ?? null), options.manifest ?? null]);
  let scopes: Scope[] = [{ operation: 'clientes', nextPage: plan.pageBase, pagesRead: 0, terminalObserved: false },
    { operation: 'contratos_todos', nextPage: plan.pageBase, pagesRead: 0, terminalObserved: false },
    ...plan.periods.map(period => ({ operation: 'facturas_avanzadas' as const, period, nextPage: plan.pageBase, pagesRead: 0, terminalObserved: false }))];
  let clients: CompleteBookClient[] = [], contracts: CompleteBookContract[] = [], invoices: CompleteBookInvoice[] = [], issues: CompleteBookIssue[] = [];
  if (options.resume) {
    const r = options.resume;
    if (r.version !== 'ISP_COMPLETE_BOOK_CHECKPOINT_V1' || r.configKey !== configKey || !Array.isArray(r.scopes) || r.scopes.length !== scopes.length ||
      ![r.clients, r.contracts, r.invoices, r.issues].every(Array.isArray)) fail('BOOK_CHECKPOINT_INVALID');
    r.scopes.forEach((s, i) => {
      if (s.operation !== scopes[i].operation || s.period !== scopes[i].period || !Number.isSafeInteger(s.pagesRead) || s.pagesRead < 0 ||
        s.nextPage !== plan.pageBase + s.pagesRead || s.nextPage > plan.maxPage + 1 || typeof s.terminalObserved !== 'boolean' || s.terminalObserved && !s.pagesRead) fail('BOOK_CHECKPOINT_CURSOR_INVALID');
    });
    for (const r of options.resume.clients) validateNormalized('clientes', r);
    for (const r of options.resume.contracts) validateNormalized('contratos_todos', r);
    for (const r of options.resume.invoices) validateNormalized('facturas_avanzadas', r, r.date.slice(0, 7));
    if (r.invoices.some(i => !plan.periods.includes(i.date.slice(0, 7))) || r.issues.some(i => !/^[A-Z0-9_]{1,100}$/.test(i.code))) fail('BOOK_CHECKPOINT_RECORDS_INVALID');
    // Deep copy prevents mutations by caller/checkpoint callbacks across runs.
    ({ scopes, clients, contracts, invoices, issues } = JSON.parse(JSON.stringify(r)));
  }
  const makeCheckpoint = (): CompleteBookCheckpoint => JSON.parse(JSON.stringify({ version: 'ISP_COMPLETE_BOOK_CHECKPOINT_V1', configKey, scopes, clients, contracts, invoices, issues }));
  let pagesThisRun = 0, failure: string | null = null;
  outer: for (const scope of scopes) {
    while (!scope.terminalObserved) {
      if (pagesThisRun >= budget) { failure = 'BOOK_PAGE_BUDGET_EXHAUSTED'; break outer; }
      if (scope.nextPage > plan.maxPage) { failure = 'BOOK_FINITE_PAGE_LIMIT'; break outer; }
      try {
        const page: IspBookPage = scope.period ? { pagina: scope.nextPage, periodo: scope.period, campos: 'billed-match-v2', mostrar: 25 } : { pagina: scope.nextPage };
        const response = await options.transport.readBookPage(scope.operation, page);
        const batch = scope.period ? 25 : 100;
        if (!Array.isArray(response.records) || response.records.length > batch || response.truncated === true ||
          (response.receivedRecords ?? response.records.length) !== response.records.length || response.http !== undefined && response.http !== 200 ||
          !['ARRAY', 'ENVELOPE', 'TERMINAL_MESSAGE'].includes(response.envelope ?? '') || response.envelope === 'TERMINAL_MESSAGE' && response.records.length) fail('BOOK_PAGE_INVALID');
        const additions: Array<CompleteBookClient | CompleteBookContract | CompleteBookInvoice> = [], pageIssues: CompleteBookIssue[] = [];
        for (let row = 0; row < response.records.length; row++) {
          let normalized: CompleteBookNormalization<CompleteBookClient | CompleteBookContract | CompleteBookInvoice>;
          try {
            const raw = response.records[row];
            if (!raw || typeof raw !== 'object' || Array.isArray(raw) || ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) ||
              Object.values(Object.getOwnPropertyDescriptors(raw)).some(d => !('value' in d))) fail('BOOK_RAW_RECORD_INVALID');
            normalized = scope.operation === 'clientes' ? normalizers.client(raw) : scope.operation === 'contratos_todos' ? normalizers.contract(raw) : normalizers.invoice(raw, scope.period!);
            if (!normalized || !('value' in normalized) || normalized.blockers !== undefined && (!Array.isArray(normalized.blockers) || normalized.blockers.some(c => !/^[A-Z0-9_]{1,100}$/.test(c)))) fail('BOOK_NORMALIZER_INVALID');
            if (normalized.value !== null) validateNormalized(scope.operation, normalized.value, scope.period);
          } catch { normalized = { value: null, blockers: ['BOOK_NORMALIZATION_FAILED'] }; }
          const key = normalized.value ? scope.operation === 'facturas_avanzadas' ? completeBookDocumentKey(normalized.value as CompleteBookInvoice) : (normalized.value as CompleteBookClient | CompleteBookContract).id : undefined;
          for (const code of normalized.blockers ?? []) pageIssues.push({ code, scope: scopeKey(scope), page: scope.nextPage, row, ...(key ? { key } : {}) });
          if (normalized.value) additions.push(normalized.value);
          else pageIssues.push({ code: 'BOOK_NORMALIZED_ROW_MISSING', scope: scopeKey(scope), page: scope.nextPage, row });
        }
        // Commit one page atomically. Errors before this point leave its cursor intact.
        if (scope.operation === 'clientes') clients.push(...additions as CompleteBookClient[]);
        else if (scope.operation === 'contratos_todos') contracts.push(...additions as CompleteBookContract[]);
        else invoices.push(...additions as CompleteBookInvoice[]);
        issues.push(...pageIssues); scope.nextPage++; scope.pagesRead++; pagesThisRun++;
        scope.terminalObserved = response.records.length === 0;
        await options.checkpoint?.(makeCheckpoint());
      } catch (error) {
        failure = error instanceof IspCompleteBookError ? error.code : 'BOOK_READ_OR_CHECKPOINT_FAILED';
        break outer; // No raw provider exception, URL, headers or credentials escape.
      }
    }
  }
  const missing: CompleteBookIssue[] = [...issues];
  const add = (code: string, scope: string, key?: string) => missing.push({ code, scope, ...(key === undefined ? {} : { key }) });
  for (const k of evidenceKeys) if (!reference(normalizers.evidence[k])) add(`BOOK_EVIDENCE_${k.replace(/[A-Z]/g, c => `_${c}`).toUpperCase()}_MISSING`, 'schema');
  if (failure) add(failure, 'reader');
  const clientIds = new Map<string, CompleteBookClient>(), remoteIds = new Map<string, CompleteBookClient>(), contractIds = new Map<string, CompleteBookContract>();
  const duplicateClients = new Set<string>(), duplicateContracts = new Set<string>(), duplicateDocuments = new Set<string>();
  const uniqueIndex = <T>(rows: readonly T[], key: (r: T) => string, code: string, scope: string, bad: Set<string>) => {
    const m = new Map<string, T>();
    for (const r of rows) { const id = key(r); if (m.has(id)) { bad.add(id); add(code, scope, id); } else m.set(id, r); }
    return m;
  };
  for (const [id, c] of uniqueIndex(clients, r => r.id, 'BOOK_CLIENT_ID_DUPLICATE', 'clientes', duplicateClients)) clientIds.set(id, c);
  for (const [id, c] of uniqueIndex(clients, r => r.remoteId, 'BOOK_CLIENT_REMOTE_DUPLICATE', 'clientes', duplicateClients)) remoteIds.set(id, c);
  const clientCodes = uniqueIndex(clients, r => r.code, 'BOOK_CLIENT_CODE_DUPLICATE', 'clientes', duplicateClients);
  for (const [id, c] of uniqueIndex(contracts, r => r.id, 'BOOK_CONTRACT_ID_DUPLICATE', 'contratos_todos', duplicateContracts)) contractIds.set(id, c);
  const contractCodes = uniqueIndex(contracts, r => r.code, 'BOOK_CONTRACT_CODE_DUPLICATE', 'contratos_todos', duplicateContracts);
  uniqueIndex(invoices, completeBookDocumentKey, 'BOOK_DOCUMENT_DUPLICATE', 'facturas_avanzadas', duplicateDocuments);
  for (const c of clients) if (c.state === 'UNKNOWN') add('BOOK_CLIENT_STATE_MISSING', 'clientes', c.id);
  for (const c of contracts) {
    if (!remoteIds.has(c.clientRemoteId)) add('BOOK_CONTRACT_CLIENT_MISSING', 'contratos_todos', c.id);
    if (c.state === 'UNKNOWN' || !c.validFrom || !c.openEnd && !c.validThrough || c.state === 'CANCELLED' && c.openEnd) add('BOOK_CONTRACT_VALIDITY_MISSING', 'contratos_todos', c.id);
  }
  // Business census: current means no discharge date, not XLSX/client status or
  // a future discharge. This read-only list never changes a contract lifecycle.
  const activeContracts = contracts.filter(c => c.openEnd === true && c.validThrough === null && remoteIds.has(c.clientRemoteId) &&
    ![c.id, c.code].some(k => duplicateContracts.has(k)) &&
    ![remoteIds.get(c.clientRemoteId)?.id, c.clientRemoteId, remoteIds.get(c.clientRemoteId)?.code].some(k => k !== undefined && duplicateClients.has(k)) &&
    !issues.some(i => i.scope === 'contratos_todos' && i.key === c.id || i.scope === 'clientes' && i.key === remoteIds.get(c.clientRemoteId)?.id) &&
    reference(normalizers.evidence.contractIdentity) && reference(normalizers.evidence.clientIdentity) &&
    reference(normalizers.evidence.contractLifecycle));
  const assessedInvoices = invoices.map(invoice => {
    const key = completeBookDocumentKey(invoice), reasons: string[] = [];
    const reject = (code: string) => { reasons.push(code); add(code, invoice.date.slice(0, 7), key); };
    if (issues.some(i => i.key === key && i.scope === invoice.date.slice(0, 7))) reasons.push('BOOK_DOCUMENT_NORMALIZATION_INCOMPLETE');
    if (invoice.date > plan.asOf) reject('BOOK_DOCUMENT_AFTER_AS_OF');
    if (!invoice.documentType || !invoice.series) reject('BOOK_DOCUMENT_SERIES_TYPE_MISSING');
    if (invoice.state === 'UNKNOWN' || invoice.state === 'UNSAFE') reject('BOOK_DOCUMENT_STATE_UNSAFE');
    if (duplicateDocuments.has(key)) reasons.push('BOOK_DOCUMENT_DUPLICATE');
    const ref = invoice.client, client = ref ? (ref.namespace === 'REMOTE' ? remoteIds : clientIds).get(ref.id ?? '') : undefined;
    if (!client || ref?.code !== client.code || clientCodes.get(client.code) !== client || [client.id, client.remoteId, client.code].some(k => duplicateClients.has(k))) reject('BOOK_DOCUMENT_CLIENT_ID_CODE_UNRESOLVED');
    if (client && issues.some(i => i.scope === 'clientes' && i.key === client.id)) reject('BOOK_DOCUMENT_CLIENT_EVIDENCE_INCOMPLETE');
    if (invoice.state !== 'ISSUED') reasons.push(`BOOK_DOCUMENT_EXCLUDED_${invoice.state}`);
    const inputs: BilledLineIncomeInput[] = [];
    if (invoice.state === 'ISSUED') {
      for (const line of invoice.lines ?? []) {
        const contract = contractIds.get(line.contractId ?? '');
        if (!contract || !line.contractCode || contract.code !== line.contractCode || contractCodes.get(line.contractCode) !== contract ||
          contract.clientRemoteId !== client?.remoteId || [contract.id, contract.code].some(k => duplicateContracts.has(k))) reject('BOOK_LINE_CONTRACT_ID_CODE_UNRESOLVED');
        else if (issues.some(i => i.scope === 'contratos_todos' && i.key === contract.id)) reject('BOOK_LINE_CONTRACT_EVIDENCE_INCOMPLETE');
        else if (!contract.validFrom || invoice.date < contract.validFrom || !contract.openEnd && (!contract.validThrough || invoice.date > contract.validThrough) ||
          contract.state === 'UNKNOWN' || contract.state === 'CANCELLED' && contract.openEnd) reject('BOOK_LINE_OUTSIDE_CONTRACT_VALIDITY');
        const input: BilledLineIncomeInput = { invoiceId: key, lineId: line.lineId, quantity: line.quantity, unitPrice: line.unitPrice,
          discountKind: line.discountKind, discountAmount: line.discountAmount, discountPercent: line.discountPercent, explicitNet: line.explicitNet };
        inputs.push(input);
        if (computeBilledLineIncome(input).status !== 'KNOWN') reject('BOOK_LINE_MONEY_UNRESOLVED');
      }
      if (new Set(inputs.map(l => l.lineId)).size !== inputs.length) reject('BOOK_LINE_ID_DUPLICATE');
    }
    const economic = invoice.state === 'ISSUED' ? reconcileBilledInvoiceIncome({ invoiceId: key, baseNet: invoice.baseNet,
      lines: invoice.lines === null ? null : inputs, detailExhaustive: invoice.detailExhaustive }) : null;
    if (economic && !economic.detailComplete) reject('BOOK_DOCUMENT_NET_DETAIL_UNRESOLVED');
    const semanticEvidence = ['invoiceIdentity', 'invoiceState', 'invoiceClient', 'lineContract', 'money', 'detail', 'contractIdentity', 'contractLifecycle', 'clientIdentity'] as const;
    if (semanticEvidence.some(k => !reference(normalizers.evidence[k]))) reasons.push('BOOK_DOCUMENT_EVIDENCE_MISSING');
    return { invoice, key, incomeNetDecimalExact: reasons.length || !economic ? null : economic.knownNetDecimalExact,
      incomeNetCents: reasons.length || !economic ? null : economic.knownNetCents, reasons: [...new Set(reasons)] };
  });
  const compare = (actual: readonly string[], expected: readonly string[], scope: string) => {
    const a = new Set(actual), e = new Set(expected);
    for (const key of e) if (!a.has(key)) add('BOOK_MANIFEST_ID_MISSING', scope, key);
    for (const key of a) if (!e.has(key)) add('BOOK_MANIFEST_UNEXPECTED_ID', scope, key);
  };
  if (options.manifest) {
    if (options.manifest.freshness.state !== 'FRESH' || options.manifest.freshness.asOfDate !== plan.asOf) add('BOOK_CENSUS_FRESHNESS_UNVERIFIED', 'coverage');
    compare(clients.map(c => c.id), options.manifest.clients, 'clientes');
    compare(contracts.map(c => c.id), options.manifest.contracts, 'contratos_todos');
    for (const p of options.manifest.periods) {
      if (p.freshness.state !== 'FRESH' || p.freshness.asOfDate !== plan.asOf) add('BOOK_PERIOD_FRESHNESS_UNVERIFIED', p.period);
      const rows = invoices.filter(i => i.date.slice(0, 7) === p.period);
      compare(rows.map(completeBookDocumentKey), p.documentKeys, p.period);
      // Census may list a series with zero documents; don't manufacture one or zero revenue.
      if (rows.some(i => i.series !== null && !p.series.includes(i.series))) add('BOOK_MANIFEST_SERIES_UNEXPECTED', p.period);
    }
  } else add('BOOK_MANIFEST_OR_CENSUS_MISSING', 'coverage');
  for (const scope of scopes) if (!scope.terminalObserved) add('BOOK_SCOPE_TRAVERSAL_PENDING', scopeKey(scope));
  const complete = !!options.manifest && !missing.length;
  const provisional = (i: CompleteBookIssue) => ['BOOK_MANIFEST_OR_CENSUS_MISSING', 'BOOK_SCOPE_TRAVERSAL_PENDING', 'BOOK_PAGE_BUDGET_EXHAUSTED'].includes(i.code) ||
    i.code === 'BOOK_MANIFEST_ID_MISSING' && scopes.some(s => scopeKey(s) === i.scope && !s.terminalObserved);
  const blocked = missing.some(i => !provisional(i));
  const periodCoverage = plan.periods.map(period => {
    const periodMissing = missing.filter(i => i.scope === period || ['schema', 'coverage', 'reader', 'clientes', 'contratos_todos'].includes(i.scope));
    return { period, state: !periodMissing.length ? 'COMPLETE_KNOWN_MANIFEST' as const : 'PROVISIONAL' as const,
      missing: periodMissing, revision: options.manifest?.periods.find(p => p.period === period) ?? null };
  });
  const manifestIdentity = options.manifest ? hash(options.manifest) : null;
  const clientPeriods: CompleteBookClientPeriod[] = [...clientIds.values()].flatMap(client => plan.periods.map(period => {
    const identidadVerificada = reference(normalizers.evidence.clientIdentity) &&
      ![client.id, client.remoteId, client.code].some(k => duplicateClients.has(k)) &&
      !issues.some(i => i.scope === 'clientes' && i.key === client.id);
    const p = periodCoverage.find(p => p.period === period)!;
    const periodVerifiable = identidadVerificada && !!options.manifest && !p.missing.some(i => !provisional(i));
    const coverage: CompleteBookClientPeriod['coverage'] = !periodVerifiable ? 'NO_VERIFICABLE' : p.state === 'COMPLETE_KNOWN_MANIFEST' ? 'COMPLETA' : 'PARCIAL';
    const documents = assessedInvoices.filter(({ invoice }) => invoice.date.slice(0, 7) === period && invoice.client?.code === client.code &&
      (invoice.client.namespace === 'REMOTE' ? invoice.client.id === client.remoteId : invoice.client.id === client.id));
    const amounts = documents.flatMap(d => d.incomeNetDecimalExact === null ? [] : [d.incomeNetDecimalExact]);
    // No binary floats or per-document cents summation; no amount is a key.
    let coefficient = BigInt(0), scale = 0;
    for (const amount of amounts) {
      const [whole, fraction = ''] = amount.replace(/^-/, '').split('.'), nextScale = Math.max(scale, fraction.length);
      coefficient = coefficient * BigInt(10) ** BigInt(nextScale - scale) +
        BigInt(whole + fraction) * (amount.startsWith('-') ? -BigInt(1) : BigInt(1)) * BigInt(10) ** BigInt(nextScale - fraction.length);
      scale = nextScale;
    }
    const digits = (coefficient < BigInt(0) ? -coefficient : coefficient).toString().padStart(scale + 1, '0');
    const fractional = scale ? digits.slice(-scale).replace(/0+$/, '') : '';
    const total = `${coefficient < BigInt(0) ? '-' : ''}${scale ? digits.slice(0, -scale) : digits}${fractional ? `.${fractional}` : ''}`;
    return { ispClienteId: client.id, ispClienteRemoteId: client.remoteId, ispClienteCodigo: client.code, period,
      identidadVerificada, coverage, baseNeta: coverage === 'COMPLETA' && amounts.length ? total : null,
      documentoCount: identidadVerificada && (coverage === 'COMPLETA' || documents.length > 0) ? documents.length : null, manifestIdentity,
      captureIdentity: options.manifest ? configKey : null };
  }));
  return { state: complete ? 'COMPLETE_KNOWN_BOOK' as const : blocked ? 'BLOCKED' as const : 'PROVISIONAL' as const,
    coverage: complete ? 'COMPLETE_KNOWN_MANIFEST_ALL_SERIES' as const : 'PROVISIONAL' as const,
    complete, snapshotAtomic: false as const, periods: plan.periods, scopes: scopes.map(s => ({ ...s })),
    clients, contracts, activeContracts, invoices: assessedInvoices, missing, periodCoverage, clientPeriods, failure, pagesThisRun,
    checkpoint: makeCheckpoint(), dailyConnected: false as const, productionReady: false as const,
    preparedAt: options.preparedAt ?? null, asOfDate: plan.asOf, sourceRevision: options.manifest ?? null,
    ispWrites: 0 as const, databaseWrites: 0 as const };
}
export type CompleteBookReadResult = Awaited<ReturnType<typeof readIspCompleteBook>>;
