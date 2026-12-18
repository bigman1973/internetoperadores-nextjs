import { createHash } from 'node:crypto';
import { isProxy } from 'node:util/types';
import { exactCents, moneyText } from '../rentabilidad/isp-libro-comparacion';
import type {
  CompleteBookClient, CompleteBookClientPeriod, CompleteBookNormalization,
} from './isp-complete-book-reader';

/** Offline, pure, headers ONLY. No transport, contract, line, cost or publisher.
 * Field provenance: isp-libro-comparacion.ts buildCensus / documentIdentity /
 * aggregateBook. Header `id` is a CLIENT id, never an invoice id. The three
 * client namespaces are compared exactly, without padding/numeric code bridges.
 * Historical corroboration: privado/isp-cruce-libro-20261202/resumen.json and
 * the original facturacion comparison: documento 3 = Factura Ventas, 18 =
 * Factura Rectificativa Ventas; anulado observed 0. This is NOT accreditation
 * for other document/state codes. tipo/tipo_documento supply NO semantics.
 * The initial 18/12 capture had terminalObserved=false; later controls closed
 * traversal only. Neither records nor those controls accredit an external manifest.
 *
 * Money: signed source base net EXCLUDING VAT, at most two decimal places;
 * exactCents/moneyText perform exact BigInt arithmetic, never rounding. Both
 * bases must exist and agree; iva_operacion is a VAT AMOUNT (not `iva`), and
 * base + VAT must equal total. No credit-note sign inversion, abs, prices,
 * discounts, currency conversion or fallback to 299/Excel/Rentabilidad.
 * No currency is inferred from moneda_facturacion=null. If currency labels
 * are supplied they must be consistent; result amounts remain source units.
 */
export type IspBookHeaderRow = Readonly<Record<string, unknown>>;
export type IspBookHeaderSemanticKey =
  'clientIdentity' | 'invoiceIdentity' | 'invoiceClient' | 'invoiceState' | 'money';
export type IspBookHeaderSemanticRefs = Readonly<Partial<Record<IspBookHeaderSemanticKey, string>>>;
export type IspBookHeaderPage = Readonly<{
  page: number; receivedRecords: number; acceptedRecords: number;
  http: number; truncated: boolean; terminal: boolean;
  envelope: 'ARRAY' | 'ENVELOPE' | 'TERMINAL_MESSAGE'; evidence: string;
}>;
/** Prepared traversal evidence, NOT a request to read pages. Only a final empty
 * page with an explicit evidence reference closes traversal; short != terminal.
 * The caller must independently accredit any provider terminal signature. */
export type IspBookHeaderTraversal = Readonly<{
  operation: 'clientes' | 'facturas_avanzadas'; period?: string;
  pageBase: 0 | 1; pages: readonly IspBookHeaderPage[];
  terminalObserved: boolean; terminalEvidence: string; failure: string | null;
}>;
export type IspBookHeaderExternalRevision = Readonly<{
  source: 'EXTERNAL_KNOWN_MANIFEST'; verified: boolean;
  revision: string; evidence: string; asOfDate: string;
  freshness: Readonly<{ state: 'FRESH' | 'STALE' | 'UNKNOWN'; asOfDate: string; evidence: string }>;
  semanticRefs: IspBookHeaderSemanticRefs; traversal: IspBookHeaderTraversal;
}>;
export type IspBookHeaderCensusProof = Readonly<IspBookHeaderExternalRevision & {
  /** Canonical [id, clienteid, codigo] tuples, prepared independently. */
  clientKeys: readonly string[];
}>;
export type IspBookHeaderPeriodProof = Readonly<IspBookHeaderExternalRevision & {
  period: string;
  /** Canonical [documento, serie, factura, fecha] tuples, never customer ids. */
  documentKeys: readonly string[];
  /** Exact set of series represented by documentKeys; allSeries attests scope. */
  series: readonly string[]; allSeries: boolean;
}>;
export type IspBookHeaderPeriodInput = Readonly<{
  period: string; records: readonly IspBookHeaderRow[]; proof?: IspBookHeaderPeriodProof;
}>;
/** Trust boundary: the caller verifies external provenance, not this projector.
 * Never derive clientKeys/documentKeys/series from these records to self-attest.
 * A pre-existing independently known manifest is supported; no manifest factory
 * or default semantic evidence is provided. Synthetic refs are NOT real authority.
 * asOfDate is the caller-supplied Madrid calendar day, not the server timezone.
 */
export type IspBookHeaderProjectionInput = Readonly<{
  clients: readonly IspBookHeaderRow[]; censusProof?: IspBookHeaderCensusProof;
  periods: readonly IspBookHeaderPeriodInput[]; asOfDate: string; preparedAt: string;
}>;
export type IspBookHeader = Readonly<{
  documentType: '3' | '18'; series: string; number: string; date: string;
  client: Readonly<{ id: string; remoteId: string; code: string }>;
  baseNetCents: bigint; vatAmountCents: bigint; totalCents: bigint;
  currency: string | null;
}>;
export type IspBookHeaderIssue = Readonly<{ code: string; scope: string; row?: number }>;
export type IspBookHeaderAudit = Readonly<{
  sumBasis: 'NORMALIZED_ROWS_INCLUDING_DUPLICATES_NOT_PUBLISHED';
  receivedRows: number; normalizedRows: number; rejectedRows: number;
  distinctDocumentKeys: number;
  observedBaseNeta: string | null; observedIvaImporte: string | null; observedTotal: string | null;
  clients: readonly Readonly<{
    ispClienteId: string; ispClienteRemoteId: string; ispClienteCodigo: string;
    observedDocumentRows: number; observedBaseNeta: string | null;
  }>[];
}>;
export type IspBookHeaderPeriodResult = Readonly<{
  period: string; complete: boolean;
  coverage: 'COMPLETE_KNOWN_MANIFEST_HEADERS_ONLY' | 'NO_VERIFICABLE';
  detailCoverage: 'NOT_ACCREDITED'; manifestIdentity: string | null;
  audit: IspBookHeaderAudit; issues: readonly IspBookHeaderIssue[];
}>;
export type IspBookHeaderProjectionResult = Readonly<{
  complete: boolean; coverage: 'COMPLETE_KNOWN_MANIFEST_HEADERS_ONLY' | 'NO_VERIFICABLE';
  detailCoverage: 'NOT_ACCREDITED'; snapshotAtomic: false; productionReady: false; dailyConnected: false;
  asOfDate: string; preparedAt: string;
  clientPeriods: readonly CompleteBookClientPeriod[];
  periods: readonly IspBookHeaderPeriodResult[]; issues: readonly IspBookHeaderIssue[];
}>;
export class IspBookHeaderProjectionError extends Error {
  constructor(public readonly code: string) { super(code); this.name = 'IspBookHeaderProjectionError'; }
}
function fail(code: string): never { throw new IspBookHeaderProjectionError(code); }
const semanticKeys: readonly IspBookHeaderSemanticKey[] =
  ['clientIdentity', 'invoiceIdentity', 'invoiceClient', 'invoiceState', 'money'];
const reference = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 500;
const token = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.\/-]{0,99}$/.test(v);
function literal(v: unknown): string | null {
  return token(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
}
function date(v: unknown): v is string {
  if (typeof v !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) return false;
  const y = Number(v.slice(0, 4)), m = Number(v.slice(5, 7)), d = Number(v.slice(8));
  const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= days[m - 1];
}
function timestamp(v: unknown): v is string {
  if (typeof v !== 'string' || !date(v.slice(0, 10))) return false;
  return /^20\d{2}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(v)
    && !/[+-]14:(?!00)/.test(v);
}
const month = (v: unknown): v is string => typeof v === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(v);
function record(v: unknown): v is IspBookHeaderRow {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
}
/** Reject every accessor (including unused/nested fields) BEFORE any field read.
 * No getters, toJSON, proxy traps, custom prototypes, holes or cyclic payloads.
 * This preflight validates passive JSON-shaped data, not provider semantics. */
function passiveData(value: unknown): void {
  const ancestors = new WeakSet<object>();
  let nodes = 0;
  const visit = (v: unknown, depth: number): void => {
    if (++nodes > 2_000_000 || depth > 32) fail('HEADER_INPUT_LIMIT');
    if (v === null || v === undefined || typeof v === 'bigint' || typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v)) return;
    if (typeof v !== 'object' || isProxy(v)) fail('HEADER_INPUT_NOT_PASSIVE');
    if (ancestors.has(v)) fail('HEADER_INPUT_CYCLE');
    const array = Array.isArray(v), prototype: unknown = Object.getPrototypeOf(v);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail('HEADER_INPUT_NOT_PASSIVE');
    ancestors.add(v);
    const keys = Reflect.ownKeys(v);
    if (array && keys.length !== Object.getOwnPropertyDescriptor(v, 'length')?.value + 1) fail('HEADER_INPUT_ARRAY_INVALID');
    for (const key of keys) {
      if (typeof key !== 'string') fail('HEADER_INPUT_NOT_PASSIVE');
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d || !Object.hasOwn(d, 'value')) fail('HEADER_ACCESSOR_NOT_ALLOWED');
      if (array && key !== 'length' && !/^(0|[1-9]\d*)$/.test(key)) fail('HEADER_INPUT_ARRAY_INVALID');
      const child: unknown = d.value;
      visit(child, depth + 1);
    }
    ancestors.delete(v);
  };
  visit(value, 0);
}
export function ispBookHeaderClientKey(client: Pick<CompleteBookClient, 'id' | 'remoteId' | 'code'>): string {
  passiveData(client);
  if (![client.id, client.remoteId, client.code].every(token)) fail('HEADER_CLIENT_IDENTITY_INVALID');
  return JSON.stringify([client.id, client.remoteId, client.code]);
}
/** Same tuple order as completeBookDocumentKey, without importing that runtime. */
export function ispBookHeaderDocumentKey(header: Pick<IspBookHeader, 'documentType' | 'series' | 'number' | 'date'>): string {
  passiveData(header);
  if (!['3', '18'].includes(header.documentType) || !token(header.series) || !token(header.number) || !date(header.date)) fail('HEADER_DOCUMENT_IDENTITY_INVALID');
  return JSON.stringify([header.documentType, header.series, header.number, header.date]);
}
/** No lifecycle assertions: lifecycle is irrelevant to already billed headers. */
export function normalizeIspBookHeaderClient(row: IspBookHeaderRow): CompleteBookNormalization<CompleteBookClient> {
  passiveData(row);
  if (!record(row)) return { value: null, blockers: ['HEADER_CLIENT_ROW_INVALID'] };
  const id = literal(row.id), remoteId = literal(row.clienteid), code = literal(row.codigo);
  return id && remoteId && code ? { value: { id, remoteId, code, state: 'UNKNOWN' } }
    : { value: null, blockers: ['HEADER_CLIENT_IDENTITY_MISSING'] };
}
/** Narrow observed header adapter. It validates fields, NOT external authority.
 * `estado=0`, if present, is only an observed-code guard, not proof of issuance.
 * Other estado values block; tipo/tipo_documento/iva/contrato/lines are ignored. */
export function normalizeIspBookHeader(row: IspBookHeaderRow, period: string, asOfDate: string): CompleteBookNormalization<IspBookHeader> {
  passiveData(row);
  if (!record(row)) return { value: null, blockers: ['HEADER_DOCUMENT_ROW_INVALID'] };
  if (!month(period) || !date(asOfDate)) return { value: null, blockers: ['HEADER_NORMALIZATION_SCOPE_INVALID'] };
  const blockers: string[] = [];
  const documentType = literal(row.documento), series = literal(row.serie), number = literal(row.factura);
  const id = literal(row.id), remoteId = literal(row.clienteid), code = literal(row.codigo);
  if (documentType !== '3' && documentType !== '18') blockers.push('HEADER_DOCUMENT_CODE_UNACCREDITED');
  if (!series || !number) blockers.push('HEADER_DOCUMENT_IDENTITY_MISSING');
  if (!id || !remoteId || !code) blockers.push('HEADER_DOCUMENT_CLIENT_IDENTITY_MISSING');
  if (!date(row.fecha)) blockers.push('HEADER_EMISSION_DATE_INVALID');
  else {
    if (row.fecha.slice(0, 7) !== period) blockers.push('HEADER_EMISSION_PERIOD_MISMATCH');
    if (row.fecha > asOfDate) blockers.push('HEADER_DOCUMENT_AFTER_AS_OF');
  }
  if (row.anulado !== 0 && row.anulado !== '0') blockers.push('HEADER_ANULADO_UNACCREDITED');
  if (row.estado !== undefined && row.estado !== 0 && row.estado !== '0') blockers.push('HEADER_STATE_AMBIGUOUS');
  let base: bigint | null = null, vat: bigint | null = null, total: bigint | null = null;
  try {
    const headerBase = exactCents(row.base_imponible), operationBase = exactCents(row.base_imponible_operacion);
    if (headerBase !== operationBase) blockers.push('HEADER_BASE_PAIR_MISMATCH');
    else base = headerBase;
    vat = exactCents(row.iva_operacion); total = exactCents(row.total);
    if (base !== null && base + vat !== total) blockers.push('HEADER_TOTAL_EQUATION_MISMATCH');
  } catch { blockers.push('HEADER_MONEY_MISSING_OR_PRECISION_UNSUPPORTED'); }
  const currency = row.moneda_facturacion === undefined || row.moneda_facturacion === null ? null : literal(row.moneda_facturacion);
  if (row.moneda_facturacion !== undefined && row.moneda_facturacion !== null && !currency) blockers.push('HEADER_CURRENCY_INVALID');
  if (blockers.length || documentType !== '3' && documentType !== '18' || !series || !number || !id || !remoteId || !code || !date(row.fecha) || base === null || vat === null || total === null) return { value: null, blockers };
  return { value: { documentType, series, number, date: row.fecha, client: { id, remoteId, code }, baseNetCents: base, vatAmountCents: vat, totalCents: total, currency } };
}
const identity = (h: IspBookHeader): string => [h.documentType, h.series, h.number].join('|');
// Only semantic/identity fields enter this fingerprint; unused provider fields do not.
const fingerprint = (h: IspBookHeader): string => JSON.stringify([
  h.documentType, h.series, h.number, h.date, h.client.id, h.client.remoteId, h.client.code,
  h.baseNetCents.toString(), h.vatAmountCents.toString(), h.totalCents.toString(), h.currency,
]);
const digest = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const uniqueStrings = (v: unknown): v is readonly string[] => Array.isArray(v) && v.length <= 100_000
  && v.every(reference) && new Set(v).size === v.length;
function validClientKey(key: string): boolean {
  try {
    const v: unknown = JSON.parse(key);
    return Array.isArray(v) && v.length === 3 && v.every(token) && JSON.stringify(v) === key;
  } catch { return false; }
}
function validDocumentKey(key: string): boolean {
  try {
    const v: unknown = JSON.parse(key);
    return Array.isArray(v) && v.length === 4 && (v[0] === '3' || v[0] === '18')
      && token(v[1]) && token(v[2]) && date(v[3]) && JSON.stringify(v) === key;
  } catch { return false; }
}
function equalSets(actual: readonly string[], expected: readonly string[]): boolean {
  const a = new Set(actual), e = new Set(expected);
  return a.size === e.size && [...a].every(k => e.has(k));
}
function assessRevision(proof: IspBookHeaderExternalRevision, asOfDate: string, required: readonly IspBookHeaderSemanticKey[], add: (code: string) => void): void {
  if (!record(proof) || proof.source !== 'EXTERNAL_KNOWN_MANIFEST' || proof.verified !== true
    || !reference(proof.revision) || !reference(proof.evidence)) add('HEADER_EXTERNAL_REVISION_UNVERIFIED');
  if (proof.asOfDate !== asOfDate || !record(proof.freshness) || proof.freshness.state !== 'FRESH'
    || proof.freshness.asOfDate !== asOfDate || !reference(proof.freshness.evidence)) add('HEADER_FRESHNESS_UNVERIFIED');
  const refs = proof.semanticRefs;
  if (!record(refs) || Object.keys(refs).some(k => !semanticKeys.some(s => s === k))) add('HEADER_SEMANTIC_REFS_INVALID');
  for (const k of required) if (!record(refs) || !reference(refs[k])) add(`HEADER_SEMANTIC_${k.replace(/[A-Z]/g, c => `_${c}`).toUpperCase()}_MISSING`);
}
function assessTraversal(t: IspBookHeaderTraversal | undefined, operation: 'clientes' | 'facturas_avanzadas', period: string | undefined, rows: number, add: (code: string) => void): void {
  if (!t || !record(t) || t.operation !== operation || t.period !== period || ![0, 1].includes(t.pageBase)
    || !Array.isArray(t.pages) || !t.pages.length || t.pages.length > 202
    || t.terminalObserved !== true || !reference(t.terminalEvidence) || t.failure !== null) {
    add('HEADER_TRAVERSAL_UNVERIFIED'); return;
  }
  let received = 0;
  for (let i = 0; i < t.pages.length; i++) {
    const p = t.pages[i], terminal = i === t.pages.length - 1;
    if (!record(p) || p.page !== t.pageBase + i || p.page > 201 || typeof p.receivedRecords !== 'number' || !Number.isSafeInteger(p.receivedRecords)
      || p.receivedRecords < 0 || p.receivedRecords > 100 || p.acceptedRecords !== p.receivedRecords
      || p.http !== 200 || p.truncated !== false || p.terminal !== terminal || !reference(p.evidence)
      || typeof p.envelope !== 'string' || !['ARRAY', 'ENVELOPE', 'TERMINAL_MESSAGE'].includes(p.envelope)
      || terminal && p.receivedRecords !== 0 || !terminal && (p.receivedRecords === 0 || p.envelope === 'TERMINAL_MESSAGE')) {
      add('HEADER_TRAVERSAL_PAGE_INVALID'); return;
    }
    received += p.receivedRecords;
  }
  if (received !== rows) add('HEADER_TRAVERSAL_ROW_COUNT_MISMATCH');
}
const observedSum = (headers: readonly IspBookHeader[], amount: (h: IspBookHeader) => bigint): string | null =>
  headers.length ? moneyText(headers.reduce((sum, h) => sum + amount(h), BigInt(0))) : null;

/** Pure synchronous projection. A bad row invalidates its ENTIRE period; bad or
 * unverified census invalidates all periods. Complete means ONLY closure against
 * a caller-verified known manifest, not atomicity, detail, accrual or Production.
 * No invoices: document count may be 0 with complete proof; baseNeta stays null.
 */
export function projectIspBookHeaders(input: IspBookHeaderProjectionInput): IspBookHeaderProjectionResult {
  passiveData(input);
  if (!record(input) || !Array.isArray(input.clients) || input.clients.length > 100_000
    || !Array.isArray(input.periods) || !input.periods.length || input.periods.length > 120
    || !date(input.asOfDate) || !timestamp(input.preparedAt)) fail('HEADER_INPUT_INVALID');
  const issues: IspBookHeaderIssue[] = [];
  const add = (code: string, scope: string, row?: number): void => { issues.push({ code, scope, ...(row === undefined ? {} : { row }) }); };
  const censusAdd = (code: string): void => add(code, 'clientes');
  const clients: CompleteBookClient[] = [];
  const emittedClientIds = new Set<string>();
  const byId = new Map<string, CompleteBookClient>(), byRemote = new Map<string, CompleteBookClient>(), byCode = new Map<string, CompleteBookClient>();
  input.clients.forEach((row, index) => {
    const n = normalizeIspBookHeaderClient(row);
    for (const code of n.blockers ?? []) add(code, 'clientes', index);
    if (!n.value) return;
    const c = n.value;
    for (const [map, key, code] of [
      [byId, c.id, 'HEADER_CLIENT_ID_DUPLICATE'], [byRemote, c.remoteId, 'HEADER_CLIENT_REMOTE_DUPLICATE'],
      [byCode, c.code, 'HEADER_CLIENT_CODE_AMBIGUOUS'],
    ] satisfies readonly (readonly [Map<string, CompleteBookClient>, string, string])[]) {
      const old = map.get(key);
      if (old) { censusAdd(code); if (ispBookHeaderClientKey(old) !== ispBookHeaderClientKey(c)) censusAdd('HEADER_CLIENT_CONTRADICTION'); }
      else map.set(key, c);
    }
    if (!emittedClientIds.has(c.id)) { emittedClientIds.add(c.id); clients.push(c); }
  });
  const cp = input.censusProof;
  if (!cp || !record(cp)) censusAdd('HEADER_CENSUS_PROOF_MISSING');
  else {
    assessRevision(cp, input.asOfDate, ['clientIdentity'], censusAdd);
    if (!uniqueStrings(cp.clientKeys) || !cp.clientKeys.every(validClientKey)) censusAdd('HEADER_CENSUS_MANIFEST_INVALID');
    else if (!equalSets(clients.map(ispBookHeaderClientKey), cp.clientKeys)) censusAdd('HEADER_CENSUS_MANIFEST_MISMATCH');
    assessTraversal(cp.traversal, 'clientes', undefined, input.clients.length, censusAdd);
  }
  const censusVerified = !issues.length;
  const prepared: Array<{ input: IspBookHeaderPeriodInput; headers: IspBookHeader[] }> = [];
  const periodNames = new Set<string>();
  const periodInputs: readonly IspBookHeaderPeriodInput[] = input.periods;
  for (const p of periodInputs) {
    if (!record(p) || !month(p.period) || !Array.isArray(p.records) || p.records.length > 100_000) fail('HEADER_PERIOD_INPUT_INVALID');
    if (periodNames.has(p.period)) add('HEADER_PERIOD_DUPLICATE', p.period);
    periodNames.add(p.period);
    if (p.period > input.asOfDate.slice(0, 7)) add('HEADER_PERIOD_AFTER_AS_OF', p.period);
    const headers: IspBookHeader[] = [];
    p.records.forEach((row, index) => {
      const n = normalizeIspBookHeader(row, p.period, input.asOfDate);
      for (const code of n.blockers ?? []) add(code, p.period, index);
      if (n.value) headers.push(n.value);
    });
    prepared.push({ input: p, headers });
  }
  // Also detect a natural document repeated with a different date/period/client.
  const seen = new Map<string, { header: IspBookHeader; scope: string }>();
  for (const p of prepared) {
    const currencies = new Set<string>();
    for (const h of p.headers) {
      const old = seen.get(identity(h));
      if (old) {
        const code = fingerprint(old.header) === fingerprint(h) ? 'HEADER_DOCUMENT_DUPLICATE' : 'HEADER_DOCUMENT_CONTRADICTION';
        add(code, p.input.period); if (old.scope !== p.input.period) add(code, old.scope);
      } else seen.set(identity(h), { header: h, scope: p.input.period });
      const c = byRemote.get(h.client.remoteId);
      if (!c || byId.get(h.client.id) !== c || byCode.get(h.client.code) !== c || c.id !== h.client.id || c.code !== h.client.code) add('HEADER_CLIENT_ID_CODE_UNRESOLVED', p.input.period);
      if (h.currency !== null) currencies.add(h.currency);
    }
    if (currencies.size > 1 || currencies.size > 0 && p.headers.some(h => h.currency === null)) add('HEADER_CURRENCY_NOT_COMPARABLE', p.input.period);
  }
  const clientPeriods: CompleteBookClientPeriod[] = [];
  const periods: IspBookHeaderPeriodResult[] = [];
  for (const p of prepared) {
    const period = p.input.period, proof = p.input.proof;
    const periodAdd = (code: string): void => add(code, period);
    if (!proof || !record(proof)) periodAdd('HEADER_PERIOD_PROOF_MISSING');
    else {
      assessRevision(proof, input.asOfDate, semanticKeys, periodAdd);
      if (proof.period !== period || proof.allSeries !== true) periodAdd('HEADER_PERIOD_MANIFEST_SCOPE_UNVERIFIED');
      if (!uniqueStrings(proof.documentKeys) || !proof.documentKeys.every(validDocumentKey)) periodAdd('HEADER_DOCUMENT_MANIFEST_INVALID');
      else if (!equalSets(p.headers.map(ispBookHeaderDocumentKey), proof.documentKeys)) periodAdd('HEADER_DOCUMENT_MANIFEST_MISMATCH');
      if (!uniqueStrings(proof.series) || !proof.series.every(token)) periodAdd('HEADER_SERIES_MANIFEST_INVALID');
      else if (!equalSets(p.headers.map(h => h.series), proof.series)) periodAdd('HEADER_SERIES_MANIFEST_MISMATCH');
      assessTraversal(proof.traversal, 'facturas_avanzadas', period, p.input.records.length, periodAdd);
    }
    const periodIssues = issues.filter(i => i.scope === 'clientes' || i.scope === period);
    const complete = censusVerified && !!proof && !periodIssues.length;
    const manifestIdentity = complete ? digest(['ISP_HEADERS_KNOWN_EXTERNAL_V1', cp, proof]) : null;
    const captureIdentity = complete ? digest([manifestIdentity, input.asOfDate, input.preparedAt]) : null;
    const auditClients: IspBookHeaderAudit['clients'][number][] = [];
    for (const c of clients) {
      const headers = p.headers.filter(h => h.client.id === c.id && h.client.remoteId === c.remoteId && h.client.code === c.code);
      const sum = observedSum(headers, h => h.baseNetCents);
      clientPeriods.push({
        ispClienteId: c.id, ispClienteRemoteId: c.remoteId, ispClienteCodigo: c.code, period,
        identidadVerificada: censusVerified, coverage: complete ? 'COMPLETA' : 'NO_VERIFICABLE',
        baseNeta: complete ? sum : null, documentoCount: complete ? headers.length : null,
        manifestIdentity, captureIdentity,
      });
      auditClients.push({ ispClienteId: c.id, ispClienteRemoteId: c.remoteId, ispClienteCodigo: c.code,
        observedDocumentRows: headers.length, observedBaseNeta: sum });
    }
    periods.push({ period, complete, coverage: complete ? 'COMPLETE_KNOWN_MANIFEST_HEADERS_ONLY' : 'NO_VERIFICABLE',
      detailCoverage: 'NOT_ACCREDITED', manifestIdentity, issues: periodIssues,
      audit: { sumBasis: 'NORMALIZED_ROWS_INCLUDING_DUPLICATES_NOT_PUBLISHED', receivedRows: p.input.records.length,
        normalizedRows: p.headers.length, rejectedRows: p.input.records.length - p.headers.length,
        distinctDocumentKeys: new Set(p.headers.map(ispBookHeaderDocumentKey)).size,
        observedBaseNeta: observedSum(p.headers, h => h.baseNetCents),
        observedIvaImporte: observedSum(p.headers, h => h.vatAmountCents), observedTotal: observedSum(p.headers, h => h.totalCents), clients: auditClients } });
  }
  const complete = periods.every(p => p.complete);
  return { complete, coverage: complete ? 'COMPLETE_KNOWN_MANIFEST_HEADERS_ONLY' : 'NO_VERIFICABLE',
    detailCoverage: 'NOT_ACCREDITED', snapshotAtomic: false, productionReady: false, dailyConnected: false,
    asOfDate: input.asOfDate, preparedAt: input.preparedAt, clientPeriods, periods, issues };
}
