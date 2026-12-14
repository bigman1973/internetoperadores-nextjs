import { createHash } from 'node:crypto';
import type { IspBookPage } from '../area1/isp-advanced-client';
import { projectBilledDocuments } from '../area1/isp-billed-document-probe';
import { ISP_BILLED_HEADER_FIELDS, type IspBilledInvoiceInspection } from '../area1/isp-billed-lines-probe';
import { buildCensus, type SourceRow } from './isp-libro-comparacion';
import { canonicalDecimal, isoDate } from './types';
import { computeBilledLineIncome, reconcileBilledInvoiceIncome, type BilledLineIncomeInput, type BilledLineDiscountKind } from './billed-line-income';

/** Explicit manual staging preflight, NEVER a daily/source adapter activation.
 * No env, transport, connection, persistence, worker, import or report dependencies.
 * All raw records/identities stay inside this call. Output is counters and closed codes.
 * Caller owns the existing Bearer + exact live DB/user + active system actor proof.
 */
export const ADVANCED_DAILY_PREFLIGHT_VERSION = 'ISP_ADVANCED_DAILY_PREFLIGHT_V1' as const;
export const ADVANCED_DAILY_PREFLIGHT_LIMITS = Object.freeze({ batch: 25, maxPages: 2, maxPage: 200, maxManifest: 1000, maxCensus: 100000 });
type Row = Readonly<Record<string, unknown>>;
export type AdvancedDailyPage = Readonly<{
  records: readonly Row[]; receivedRecords?: number; truncated?: boolean;
  envelope?: string; http?: number;
}>;
export type AdvancedDailyPlan = Readonly<{ periodo: string; pagina: number; maxPages?: 1 | 2 }>;
/** SERVER-owned, exact ordered PR25 manifest. Sealing/freshness is the caller's job.
 * A manifest closure is only known-set coverage, not an ISP terminal/atomic snapshot.
 */
export type AdvancedDailyManifest = Readonly<{ period: string; invoices: readonly IspBilledInvoiceInspection[] }>;
export type AdvancedDailyIdentityCensus = Readonly<{
  clients: readonly SourceRow[]; contracts: readonly SourceRow[]; complete: boolean;
}>;
export type AdvancedDailyNativeBook = Readonly<{
  /** Reuse the existing native census upstream; don't query a second identity graph. */
  headers: readonly Readonly<{ invoice: string; date: string; baseNet: string; clientId: string | null; clientCode: string | null }>[];
  complete: boolean;
}>;
export type AdvancedDailyMoneyContract = Readonly<{
  /** Explicit SERVER accreditation. Absent policy does NOT imply no discount. */
  discountKind: BilledLineDiscountKind;
  discountField?: 'descuento' | 'total_descuento' | 'descuento_total';
  priceMeaning: 'NET_UNIT';
  vatMeaning: 'AMOUNT';
  collectionMeaning: 'GROSS_COLLECTION';
}>;
export type AdvancedDailyIdentityContract = Readonly<{
  /** SERVER-accredited namespaces; neither `id` nor numeric equivalence is a fallback. */
  headerClientNamespace: 'REMOTE' | 'ISP_ID';
  lineContractCodeField: 'contrato' | 'codigo';
}>;
export type AdvancedDailyReaders = Readonly<{
  readPage: (operation: 'facturas_avanzadas', page: IspBookPage) => Promise<AdvancedDailyPage>;
  readIdentityCensus?: () => Promise<AdvancedDailyIdentityCensus>;
  readNativeBook?: (period: string) => Promise<AdvancedDailyNativeBook>;
}>;
type Check = { codigo: string; estado: 'OK' | 'PENDIENTE' | 'BLOQUEADO'; cantidad: number };
class PreflightError extends Error { constructor(readonly code: string) { super(code); } }
const fail = (code: string): never => { throw new PreflightError(code); };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function literal(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.\/-]{0,99}$/.test(value) ? value : null;
}
/** JSON fractional numbers cannot attest the original decimal lexeme. Never coerce them. */
export function advancedDailyDecimal(value: unknown): string | null {
  if (typeof value !== 'string' || !/^-?\d{1,40}(?:\.\d{1,40})?$/.test(value)) return null;
  return canonicalDecimal(value);
}
function identity(row: IspBilledInvoiceInspection, period: string): string {
  const number = literal(row.cabecera.factura), date = row.cabecera.fecha;
  if (!number || typeof date !== 'string' || date.slice(0, 7) !== period) return fail('PREFLIGHT_DOCUMENT_IDENTITY_INVALID');
  try { isoDate(date.slice(0, 10)); } catch { return fail('PREFLIGHT_DOCUMENT_IDENTITY_INVALID'); }
  // Upstream `id` is sometimes a CLIENT id, not the invoice id.
  return JSON.stringify([number, date.slice(0, 10)]);
}
function economic(row: IspBilledInvoiceInspection, period: string): string {
  const header = Object.fromEntries(ISP_BILLED_HEADER_FIELDS.filter(k => k !== 'id').map(k => [k, row.cabecera[k] ?? null]));
  return digest([identity(row, period), header, row.estadoLineasFacturas, row.lineasRecibidas,
    (row.lineas_facturas ?? []).map(line => Object.fromEntries(Object.entries(line).filter(([k]) => !['description', 'descripcion', 'description_hash', 'descripcion_hash'].includes(k)).sort(([a], [b]) => a.localeCompare(b))))]);
}
function exactSum(a: string, b: string): string {
  const parts = (s: string) => { const [w, f = ''] = s.replace(/^-/, '').split('.'); return { n: BigInt(w + f) * (s.startsWith('-') ? -BigInt(1) : BigInt(1)), scale: f.length }; };
  const x = parts(a), y = parts(b), scale = Math.max(x.scale, y.scale);
  const n = x.n * BigInt(10) ** BigInt(scale - x.scale) + y.n * BigInt(10) ** BigInt(scale - y.scale);
  const digits = (n < BigInt(0) ? -n : n).toString().padStart(scale + 1, '0');
  return canonicalDecimal(`${n < BigInt(0) ? '-' : ''}${scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits}`);
}
export function advancedDailyPagePlan(plan: AdvancedDailyPlan) {
  if (!plan || !/^2026-(0[1-9]|1[0-2])$/.test(plan.periodo) || !Number.isSafeInteger(plan.pagina) || plan.pagina < 0
    || plan.pagina > ADVANCED_DAILY_PREFLIGHT_LIMITS.maxPage || ![1, 2].includes(plan.maxPages ?? 1)
    || plan.pagina + (plan.maxPages ?? 1) - 1 > ADVANCED_DAILY_PREFLIGHT_LIMITS.maxPage) return fail('PREFLIGHT_PLAN_INVALID');
  return Array.from({ length: plan.maxPages ?? 1 }, (_, i): IspBookPage => ({ pagina: plan.pagina + i, periodo: plan.periodo, campos: 'billed-match-v2', mostrar: 25 }));
}

export async function runAdvancedDailyPreflight(options: Readonly<{
  plan: AdvancedDailyPlan; readers: AdvancedDailyReaders;
  manifest?: AdvancedDailyManifest; moneyContract?: AdvancedDailyMoneyContract;
  identityContract?: AdvancedDailyIdentityContract;
}>) {
  const checks: Check[] = [];
  const check = (codigo: string, estado: Check['estado'], cantidad = 1) => checks.push({ codigo, estado, cantidad });
  let pages = 0, received = 0, parsed = 0, skipped = 0, lines = 0, formulaKnown = 0, taxMatched = 0, detailValid = 0;
  let manifestMatched = 0, terminalObserved = false, terminalVerified = false, manifestComplete = false;
  const seen = new Set<string>();
  let status = 200;
  let plan: ReturnType<typeof advancedDailyPagePlan> = [];
  try {
    plan = advancedDailyPagePlan(options.plan);
    if (typeof options.readers?.readPage !== 'function') fail('PREFLIGHT_READER_REQUIRED');
    const period = options.plan.periodo;
    const identityPolicy = options.identityContract;
    if (identityPolicy && (!['REMOTE', 'ISP_ID'].includes(identityPolicy.headerClientNamespace)
      || !['contrato', 'codigo'].includes(identityPolicy.lineContractCodeField))) fail('PREFLIGHT_IDENTITY_CONTRACT_INVALID');
    if (!identityPolicy) check('IDENTITY_FIELD_SEMANTICS_PENDING', 'PENDIENTE');
    const policy = options.moneyContract;
    if (policy && (!['NONE', 'AMOUNT', 'PERCENT', 'UNKNOWN'].includes(policy.discountKind)
      || policy.priceMeaning !== 'NET_UNIT' || policy.vatMeaning !== 'AMOUNT' || policy.collectionMeaning !== 'GROSS_COLLECTION'
      || policy.discountField !== undefined && !['descuento', 'total_descuento', 'descuento_total'].includes(policy.discountField)
      || ['AMOUNT', 'PERCENT'].includes(policy.discountKind) && !policy.discountField
      || policy.discountKind === 'NONE' && policy.discountField !== undefined)) fail('PREFLIGHT_MONEY_CONTRACT_INVALID');
    if (!policy) check('MONEY_FIELD_SEMANTICS_PENDING', 'PENDIENTE');
    const manifest = options.manifest;
    const manifestKeys: string[] = [];
    if (manifest) {
      if (manifest.period !== period || !Array.isArray(manifest.invoices) || !manifest.invoices.length || manifest.invoices.length > ADVANCED_DAILY_PREFLIGHT_LIMITS.maxManifest) fail('PREFLIGHT_MANIFEST_INVALID');
      for (const row of manifest.invoices) {
        if (row.truncado !== false) fail('PREFLIGHT_MANIFEST_INVALID');
        const key = identity(row, period);
        if (manifestKeys.includes(key)) fail('PREFLIGHT_MANIFEST_INVALID');
        manifestKeys.push(key);
      }
    }
    let census: ReturnType<typeof buildCensus> | undefined;
    let censusSource: AdvancedDailyIdentityCensus | undefined;
    if (options.readers.readIdentityCensus) {
      censusSource = await options.readers.readIdentityCensus();
      if (!Array.isArray(censusSource.clients) || !Array.isArray(censusSource.contracts) || censusSource.clients.length > ADVANCED_DAILY_PREFLIGHT_LIMITS.maxCensus || censusSource.contracts.length > ADVANCED_DAILY_PREFLIGHT_LIMITS.maxCensus) fail('PREFLIGHT_IDENTITY_CENSUS_INVALID');
      // Existing native/book identity bridge preserves internal id, remote id and business code.
      try { census = buildCensus([...censusSource.clients], [...censusSource.contracts]); } catch { fail('PREFLIGHT_IDENTITY_CENSUS_INVALID'); }
      const contractCodes = new Set<string>();
      const clientCodes = censusSource.clients.map(c => typeof c.codigo === 'string' ? literal(c.codigo) : null);
      if (clientCodes.some(c => !c) || new Set(clientCodes).size !== clientCodes.length) fail('PREFLIGHT_CLIENT_CODE_AMBIGUOUS');
      for (const contract of censusSource.contracts) {
        const code = typeof contract.numero_contrato === 'string' ? literal(contract.numero_contrato) : null;
        if (!code || contractCodes.has(code)) fail('PREFLIGHT_CONTRACT_CODE_UNVERIFIED');
        contractCodes.add(code);
        if (!census.clientsByRemote.has(String(contract.clienteid))) fail('PREFLIGHT_CONTRACT_CLIENT_MISMATCH');
      }
      check('IDENTITY_CENSUS', censusSource.complete ? 'OK' : 'PENDIENTE', censusSource.clients.length + censusSource.contracts.length);
    } else check('IDENTITY_CENSUS_NOT_READ', 'PENDIENTE');
    const native = options.readers.readNativeBook ? await options.readers.readNativeBook(period) : undefined;
    if (native && (!Array.isArray(native.headers) || native.headers.length > ADVANCED_DAILY_PREFLIGHT_LIMITS.maxCensus)) fail('PREFLIGHT_NATIVE_CENSUS_INVALID');
    const nativeMap = new Map<string, NonNullable<typeof native>['headers'][number]>();
    for (const header of native?.headers ?? []) {
      let date: string;
      try { date = isoDate(header.date); } catch { fail('PREFLIGHT_NATIVE_CENSUS_INVALID'); }
      const key = JSON.stringify([header.invoice, date]);
      if (!literal(header.invoice) || date.slice(0, 7) !== period || !advancedDailyDecimal(header.baseNet) || nativeMap.has(key)) fail('PREFLIGHT_NATIVE_CENSUS_INVALID');
      nativeMap.set(key, header);
    }
    check(native ? 'NATIVE_BOOK_CENSUS' : 'NATIVE_BOOK_NOT_READ', native?.complete ? 'OK' : 'PENDIENTE', native?.headers.length ?? 0);
    let shortPage = false;
    for (const page of plan) {
      const response = await options.readers.readPage('facturas_avanzadas', page);
      pages++;
      if (response.http !== undefined && response.http !== 200) fail('PREFLIGHT_UPSTREAM_HTTP_FAILED');
      if (!Array.isArray(response.records) || response.records.length > 25 || response.truncated === true
        || (response.receivedRecords ?? response.records.length) !== response.records.length
        || !['ARRAY', 'ENVELOPE', 'TERMINAL_MESSAGE'].includes(response.envelope ?? '')) fail('PREFLIGHT_PAGE_INVALID');
      received += response.records.length;
      if (response.envelope === 'TERMINAL_MESSAGE') {
        if (response.records.length) fail('PREFLIGHT_TERMINAL_INVALID');
        terminalObserved = true;
        // Terminal page alone/after a gap never certifies preceding pages.
        terminalVerified = options.plan.pagina === 0 && (page.pagina === 0 || seen.size > 0) && skipped === 0;
        if (manifest && seen.size !== manifest.invoices.length) fail('PREFLIGHT_MANIFEST_TERMINAL_MISMATCH');
        break;
      }
      if (shortPage && response.records.length) fail('PREFLIGHT_DATA_AFTER_SHORT_PAGE');
      shortPage = response.records.length < 25;
      const projection = projectBilledDocuments(response.records);
      skipped += projection.skipped.length;
      parsed += projection.billedInvoices.length;
      // Compare slots even for skipped documents: invalid is NOT an accepted zero/omission.
      if (manifest) {
        const offset = page.pagina * 25;
        if (response.records.length !== Math.max(0, Math.min(25, manifest.invoices.length - offset))) fail('PREFLIGHT_MANIFEST_CENSUS_MISMATCH');
        for (const row of projection.billedInvoices) {
          const expected = manifest.invoices[offset + row.index];
          if (!expected || economic(row, period) !== economic(expected, period)) fail('PREFLIGHT_MANIFEST_SOURCE_MISMATCH');
          manifestMatched++;
        }
        for (const skip of projection.skipped) {
          const expected = manifest.invoices[offset + skip.index];
          if (!expected || skip.invoiceHash !== createHash('sha256').update(String(expected.cabecera.factura)).digest('hex')) fail('PREFLIGHT_MANIFEST_SOURCE_MISMATCH');
        }
      }
      for (const invoice of projection.billedInvoices) {
        const key = identity(invoice, period);
        if (seen.has(key)) fail('PREFLIGHT_REPEATED_DOCUMENT');
        seen.add(key);
        const header = invoice.cabecera;
        const base = advancedDailyDecimal(header.base_imponible ?? header.base_imponible_operacion ?? header.base);
        if (base === null) check('HEADER_NET_PRECISION_UNVERIFIED', 'PENDIENTE');
        const bases = ['base', 'base_imponible', 'base_imponible_operacion'].map(k => header[k]).filter(v => v !== undefined && v !== null).map(advancedDailyDecimal);
        if (bases.some(v => v === null)) check('HEADER_BASE_PAIR_PRECISION_UNVERIFIED', 'PENDIENTE');
        if (bases.filter(v => v !== null).some(v => base !== null && v !== base)) fail('PREFLIGHT_HEADER_NET_MISMATCH');
        const client = identityPolicy?.headerClientNamespace === 'REMOTE'
          ? census?.clientsByRemote.get(String(header.clienteid ?? ''))
          : identityPolicy?.headerClientNamespace === 'ISP_ID' ? census?.clientsByIspId.get(String(header.clienteid ?? '')) : undefined;
        const codes = ['clientcode', 'codigo_cliente', 'cod_cliente'].map(k => header[k]).filter(v => v !== undefined && v !== null);
        if (codes.some(code => literal(code) === null) || new Set(codes).size > 1) fail('PREFLIGHT_CLIENT_CODE_MISMATCH');
        const clientCode = codes[0] ?? client?.code;
        if (client && codes.length && codes[0] !== client.code) fail('PREFLIGHT_CLIENT_ID_CODE_MISMATCH');
        if (census && identityPolicy && header.clienteid !== undefined && !client) {
          if (censusSource?.complete) fail('PREFLIGHT_CLIENT_ID_UNRESOLVED');
          check('CLIENT_ID_UNRESOLVED', 'PENDIENTE');
        }
        if (!client || !clientCode) check('DOCUMENT_CLIENT_IDENTITY_PENDING', 'PENDIENTE');
        const nativeHeader = nativeMap.get(key);
        if (native?.complete && !nativeHeader) fail('PREFLIGHT_NATIVE_DOCUMENT_MISSING');
        if (nativeHeader && (base !== advancedDailyDecimal(nativeHeader.baseNet)
          || nativeHeader.clientId !== null && String(header.clienteid ?? '') !== nativeHeader.clientId
          || nativeHeader.clientCode !== null && clientCode !== nativeHeader.clientCode)) fail('PREFLIGHT_NATIVE_HEADER_MISMATCH');
        const inputs: BilledLineIncomeInput[] = [];
        for (const [ordinal, line] of (invoice.lineas_facturas ?? []).entries()) {
          lines++;
          const quantity = advancedDailyDecimal(line.cantidad), price = advancedDailyDecimal(line.precio);
          const vat = advancedDailyDecimal(line.iva), collection = advancedDailyDecimal(line.importe_remesar);
          const discounts = ['descuento', 'total_descuento', 'descuento_total'].filter(k => line[k] !== undefined && line[k] !== null);
          if (policy?.discountKind === 'NONE' && discounts.some(k => advancedDailyDecimal(line[k]) !== '0')) fail('PREFLIGHT_DISCOUNT_SEMANTICS_CONFLICT');
          if (policy?.discountField && discounts.some(k => k !== policy.discountField && advancedDailyDecimal(line[k]) !== '0')) check('OTHER_DISCOUNT_FIELD_UNRESOLVED', 'PENDIENTE');
          const discount = policy?.discountField ? advancedDailyDecimal(line[policy.discountField]) : null;
          // Separate business code `contrato` from internal `id_contrato`; never use id as code.
          const contractId = literal(line.id_contrato), contractCode = identityPolicy ? literal(line[identityPolicy.lineContractCodeField]) : null;
          if (contractId && censusSource) {
            const contract = censusSource.contracts.find(c => String(c.id) === contractId);
            if (!contract) { if (censusSource.complete) fail('PREFLIGHT_CONTRACT_ID_UNRESOLVED'); check('CONTRACT_ID_UNRESOLVED', 'PENDIENTE'); }
            else if ((contractCode && contractCode !== String(contract.numero_contrato)) || (contract && client && String(contract.clienteid) !== client.remote)) fail('PREFLIGHT_CONTRACT_ID_CODE_MISMATCH');
          }
          if (!contractId || !contractCode || !censusSource) check('LINE_CONTRACT_IDENTITY_PENDING', 'PENDIENTE');
          const input: BilledLineIncomeInput = { invoiceId: key, lineId: String(ordinal), quantity, unitPrice: price,
            discountKind: policy?.discountKind ?? 'UNKNOWN',
            ...(policy?.discountKind === 'AMOUNT' ? { discountAmount: discount } : {}),
            ...(policy?.discountKind === 'PERCENT' ? { discountPercent: discount } : {}),
            // Generic total/importe_remesar are not net authority.
          };
          const result = computeBilledLineIncome(input);
          inputs.push(input);
          if (result.status === 'CONFLICT') fail('PREFLIGHT_LINE_MONEY_CONFLICT');
          if (result.status === 'KNOWN') formulaKnown++;
          else check('QUANTITY_PRICE_DISCOUNT_PENDING', 'PENDIENTE');
          if (quantity === null || price === null || vat === null || collection === null) check('DECIMAL_OR_TAX_COLLECTION_PENDING', 'PENDIENTE');
          if (vat !== null && collection !== null && result.formulaNetDecimalExact !== null) {
            if (exactSum(result.formulaNetDecimalExact, vat) !== collection) fail('PREFLIGHT_TAX_COLLECTION_MISMATCH');
            taxMatched++;
          }
        }
        const reconciliation = reconcileBilledInvoiceIncome({ invoiceId: key, baseNet: base, lines: invoice.lineas_facturas === undefined || invoice.lineas_facturas === null ? null : inputs,
          detailExhaustive: invoice.estadoLineasFacturas === 'VALUE' || invoice.estadoLineasFacturas === 'EMPTY' });
        if (reconciliation.detailComplete) detailValid++;
        else check('DOCUMENT_NET_DETAIL_PENDING', 'PENDIENTE');
        if (inputs.length && inputs.every(i => computeBilledLineIncome(i).status === 'KNOWN') && reconciliation.reasons.includes('DETAIL_BASE_MISMATCH')) fail('PREFLIGHT_NET_DETAIL_MISMATCH');
      }
    }
    manifestComplete = !!manifest && options.plan.pagina === 0 && manifestMatched === manifest.invoices.length && skipped === 0;
    check('PR25_DOCUMENTS_PARSED', skipped ? 'PENDIENTE' : 'OK', parsed);
    if (skipped) check('PR25_DOCUMENTS_SKIPPED', 'PENDIENTE', skipped);
    check('KNOWN_MANIFEST_COVERAGE', manifestComplete ? 'OK' : 'PENDIENTE', manifestMatched);
    check('EXPLICIT_TERMINAL_COVERAGE', terminalVerified ? 'OK' : 'PENDIENTE', terminalObserved ? 1 : 0);
    check('SOURCE_SNAPSHOT_ATOMICITY_NOT_ACCREDITED', 'PENDIENTE');
  } catch (error) {
    status = error instanceof PreflightError && error.code === 'PREFLIGHT_PLAN_INVALID' ? 400 : 502;
    // A later mismatch revokes coverage conclusions; partial counters remain diagnostic only.
    terminalVerified = false;
    manifestComplete = false;
    check(error instanceof PreflightError ? error.code : 'PREFLIGHT_READER_OR_SCHEMA_FAILED', 'BLOQUEADO');
  }
  // Aggregate repeated closed codes; never return raw hashes, IDs, names, text, URLs or exceptions.
  const aggregated = new Map<string, Check>();
  for (const row of checks) { const key = `${row.codigo}:${row.estado}`, old = aggregated.get(key); if (old) old.cantidad += row.cantidad; else aggregated.set(key, { ...row }); }
  const blocked = checks.some(c => c.estado === 'BLOQUEADO');
  const coverage = manifestComplete ? 'MANIFIESTO_CONOCIDO_COMPLETO' : terminalVerified ? 'TERMINAL_EXPLICITO_DESDE_CERO' : 'PAGINA_PARCIAL';
  return { status, body: { diagnostico: 'isp-avanzada' as const, modo: 'diario-seco' as const, version: ADVANCED_DAILY_PREFLIGHT_VERSION,
    estado: blocked ? 'BLOQUEADO' as const : checks.some(c => c.estado === 'PENDIENTE' && c.codigo !== 'SOURCE_SNAPSHOT_ATOMICITY_NOT_ACCREDITED' && !(manifestComplete && c.codigo === 'EXPLICIT_TERMINAL_COVERAGE') && !(terminalVerified && c.codigo === 'KNOWN_MANIFEST_COVERAGE')) ? 'PROVISIONAL' as const : 'READ_ONLY_DRY_RUN' as const,
    periodo: plan[0]?.periodo ?? null, pagina: plan[0]?.pagina ?? null, mostrar: 25,
    plan: { basePagina: 0, maxPaginas: plan.length, paginasLeidas: pages, siguientePagina: terminalObserved ? null : plan[0] ? plan[0].pagina + pages : null, reanudableSinPersistencia: true },
    cobertura: coverage, manifestComplete, terminalObserved, terminalVerified, snapshotAtomico: false,
    contadores: { recibidos: received, documentosValidos: parsed, omitidos: skipped, lineas: lines, formulasNetasConocidas: formulaKnown, ivaCobroCorroborados: taxMatched, documentosDetalleNetoValidos: detailValid },
    checks: [...aggregated.values()], integracionDiariaActivada: false, integracionCompletaValidada: false, rutaNormal: 'LEGACY_SIN_CAMBIOS',
    escriturasISP: 0, escriturasBD: 0, importaciones: 0, sincronizaciones: 0, recalculos: 0, snapshots: 0, workers: 0 } };
}
