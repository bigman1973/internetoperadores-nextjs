import type { DocumentaryPlan as BasePlan, DocumentaryAllocation, DocumentaryPool } from './documentary-projection';
import { restoreDocumentaryProjection } from './documentary-projection';
import { CARRIER_CACATUA_MOVED_CODES as AIRE_PBX_MOVED_CODES, allocateByCurrentIncome } from './production-carrier-allocation';
import { XFERA_FIBRE_LINES, YOIGO_REAL_GROUPS, CARRIER_MONTH, CARRIER_TOTALS } from './documentary-carrier-declarations';
import { validateCarrierLookup, type CarrierLookupEvidence, type CarrierPhoneLookup, type CarrierUnknownLine } from './documentary-carrier-lookup';
import { resolveCarrierContractMap } from './documentary-carrier-contract-map';

/** Pure November declaration proposal. No readers, IO, native reclassification or execution.
 * A caller must exclude the older family/Vola and PBX Xfera-release plans when this plan
 * has no blockingPending. The four whole-source claims belong to this plan, exactly once.
 * Without options, UNAVAILABLE/absent lookup retains the prior structure fallback,
 * not evidence that ISP was exhaustively searched and never a fabricated match.
 * carrierContractMap opts into instructions 141–142: unresolved costs stay pending
 * in the known product; only the three documented cancellations go to reclaim structure.
 */
export interface DocumentaryPlan extends BasePlan {
  unknownLines: CarrierUnknownLine[];
  blockingPending: string[];
  informationalPending: string[];
  /** All declared identities resolved to native recipients (intentional family excepted). */
  lookupComplete: boolean;
  /** Present only under the new explicit carrier-contract-map policy. */
  cancelledLines?: CarrierCancelledLine[];
  pendingLines?: CarrierPendingLine[];
}
export interface CarrierCancelledLine {
  phone: string; contractCode: string; cancellationDate: string; amountCents: number;
  reason: string; provenance: string; structureLabel: string;
}
export interface CarrierPendingLine {
  phone: string; group: string; amountCents: number; reason: string; candidates: string[];
  provenance: string; declaredCode?: string; pendingLabel: string; pendingProduct: string;
}
export interface XferaLineasOptions { carrierContractMap: true }
export type { CarrierLookupEvidence, CarrierUnknownLine } from './documentary-carrier-lookup';
type Row = Record<string, any>;
const PRODUCT = 'Cablemóvil/Xfera';
const VOLA = 'Xfera, Yoigo y Xtra pagados por Vola';
const VOLA_KEY = 'external-proposal:xfera yoigo y xtra pagados por vola:cablemovil xfera:vola:2026-11';
const JOINT = ['2038', '2815', '3208', '3862'] as const;
const FAMILY = new Set(['5368', '5407']);
const ACCOUNT_CLIENTS: Readonly<Record<string, string>> = { '5497': '2587', '5499': '2587', '5881': '2587', '5363': '13' };
const CANCELLED_FIBRES: Readonly<Record<string, { contractCode: string; cancellationDate: string }>> = {
  '973094024': { contractCode: '5367', cancellationDate: '2026-09-30' },
  '973092245': { contractCode: '5883', cancellationDate: '2026-10-31' },
  '973098783': { contractCode: '5489', cancellationDate: '2026-07-31' },
};
/** Instruction 141 supersedes the old ten-phone declaration only under explicit opt-in.
 * The 722446773 attachment reference is not a fifth group nor fabricated ISP evidence. */
const YOIGO_CANONICAL_GROUPS = [
  { group: 'Lleragent', phone: '973829553', amountCents: 6000, io: false },
  { group: 'Claveria Alcalá Binéfar', phone: '974096460', amountCents: 3600, io: false },
  { group: 'Vall Companys/Picber + SIC24', phone: '973093609', amountCents: 8300, io: false },
  { group: 'Bar Tofol', phone: '877651091', amountCents: 8088, io: true },
] as const;
const MOVED = new Set(AIRE_PBX_MOVED_CODES);
/** Literal reviewed November mobile tariffs, not a startsWith/regexp/fuzzy classifier.
 * Native Cablemóvil has no CANARIO tariff. CACATUA, bundles/fibres, LIFE and fixed/IP
 * tariffs are NOT mobile recipients. Unlisted strings never expand this census.
 */
export const XFERA_MOBILE_TARIFFS: readonly string[] = Object.freeze([
  'CM- 100', 'CM- 200 TTB', 'CM- 25 TTB', 'CM- 30', 'CM- 300',
  'CM- 40 TTB', 'CM- 60', 'CM- 60 TTB', 'CM- 80 TTB',
  'TARIFA MÓVIL 100 MIN VOZ Y 2GB DATOS PROMO', 'TARIFA MÓVIL 1GB SOLO DATOS ORANGE',
]);
const MOBILE = new Set(XFERA_MOBILE_TARIFFS);
type SourceSpec = { source: string; provider: string; status: 'REAL' | 'ESTIMADO'; payer: 'IO' | 'Vola'; amountCents: number; sourceId?: string };
const OLD: readonly SourceSpec[] = [
  { source: 'estimacion:2026-11:xfera:referencia', provider: 'Xfera', status: 'ESTIMADO', payer: 'IO', amountCents: 178800 },
  { source: 'factura:10aa06e0-9d97-455c-883e-7e946e150b06:linea:0', provider: 'XFERA MÓVILES, S.A.U.', status: 'REAL', payer: 'IO', amountCents: 40653, sourceId: '10aa06e0-9d97-455c-883e-7e946e150b06' },
  { source: 'factura:990b8736-ffd5-45e7-84a7-d9e10bb8f01f:linea:0', provider: 'XFERA MÓVILES, S.A.U.', status: 'REAL', payer: 'IO', amountCents: 8088, sourceId: '990b8736-ffd5-45e7-84a7-d9e10bb8f01f' },
  { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: VOLA, status: 'ESTIMADO', payer: 'Vola', amountCents: 29300 },
];
const own = (r: Row, key: string): boolean => Object.prototype.hasOwnProperty.call(r, key);
const lexical = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
function fail(code: string): never { throw Error(`DOCUMENTARY_XFERA_LINEAS_${code}`); }
function rows(value: any, label: string): Row[] {
  if (!Array.isArray(value)) fail(`ARRAY_REQUIRED:${label}`);
  return value;
}
function decimal(value: any): { units: bigint; scale: number } {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('INVALID_MONEY');
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { units, scale };
}
/** Financial sources/placements must already be exact cents. No rounding/tolerance. */
function cents(value: any): number {
  const d = decimal(value), denominator = BigInt(10) ** BigInt(d.scale);
  if (d.units * BigInt(100) % denominator !== BigInt(0)) fail('SOURCE_NOT_EXACT_CENTS');
  const n = Number(d.units * BigInt(100) / denominator);
  if (!Number.isSafeInteger(n) || n < 0) fail('INVALID_SOURCE_CENTS');
  return n;
}
function codeOf(row: Row): string {
  const values = [row.contractCode, row.codigoContratoIsp].filter(v => v !== undefined && v !== null);
  if (!values.length || values.some(v => typeof v !== 'string' || !/^\d+$/.test(v)) || new Set(values).size !== 1) fail('INVALID_CONTRACT_CODE');
  return values[0];
}
function stable(value: any): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
}
function census(report: Row): Map<string, Row> {
  if (!Array.isArray(report.contracts) && !Array.isArray(report.clients)) fail('MONTHLY_CENSUS_REQUIRED');
  const result = new Map<string, Row>();
  const identity = (r: Row) => stable([codeOf(r), r.clientCode, r.product, r.provider, r.tariff, r.active,
    r.operatorLineIdConflict, r.accountLabel, r.rawIncome, r.income, r.incomePending,
    r.rawContractedIncome, r.contractedIncome, r.contractedIncomePending,
    r.rawCost, r.cost, r.rawEstimatedCost, r.estimatedCost, r.costSources ?? []]);
  const visit = (list: Row[], nested: boolean, parent?: string) => {
    for (const row of list) {
      const code = codeOf(row);
      if (typeof row.clientCode !== 'string' || !row.clientCode || parent !== undefined && row.clientCode !== parent) fail(`CLIENT_IDENTITY:${code}`);
      if (result.has(code) && (!nested || identity(result.get(code)!) !== identity(row))) fail(`DUPLICATE_OR_CONTRADICTORY_CENSUS:${code}`);
      result.set(code, row);
    }
  };
  if (report.contracts !== undefined) visit(rows(report.contracts, 'contracts'), false);
  const nestedSeen = new Set<string>(), clientSeen = new Set<string>();
  for (const client of report.clients === undefined ? [] : rows(report.clients, 'clients')) {
    if (typeof client.clientCode !== 'string' || !client.clientCode || clientSeen.has(client.clientCode)) fail('DUPLICATE_OR_INVALID_CLIENT');
    clientSeen.add(client.clientCode);
    const list = rows(client.contracts, 'client.contracts');
    for (const row of list) { const code = codeOf(row); if (nestedSeen.has(code)) fail(`DUPLICATE_NESTED_CONTRACT:${code}`); nestedSeen.add(code); }
    visit(list, true, client.clientCode);
  }
  return result;
}
const raw = (r: Row, field: string): any => own(r, `raw${field[0].toUpperCase()}${field.slice(1)}`) ? r[`raw${field[0].toUpperCase()}${field.slice(1)}`] : r[field];
function financialBasis(row: Row, label: string): void {
  for (const field of ['cost', 'estimatedCost']) {
    const value = raw(row, field);
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(`FINANCIAL_BASIS_UNKNOWN:${label}:${field}`);
  }
}
function sourceIdentity(row: Row, spec: SourceSpec): void {
  if (row.source !== spec.source || row.provider !== spec.provider || row.status !== spec.status || row.payer !== spec.payer
    || (row.sourceId ?? undefined) !== spec.sourceId) fail(`SOURCE_IDENTITY:${spec.source}`);
  if (row.product !== undefined && row.product !== PRODUCT) fail(`SOURCE_PRODUCT:${spec.source}`);
  if (row.sourceMonth !== undefined && row.sourceMonth !== CARRIER_MONTH || row.month !== undefined && row.month !== CARRIER_MONTH) fail(`SOURCE_MONTH:${spec.source}`);
}
function validateSources(report: Row, index: Map<string, Row>): void {
  const products = rows(report.products, 'products');
  if (new Set(products.map(p => p.product)).size !== products.length) fail('DUPLICATE_PRODUCT');
  const entries = products.flatMap(p => rows(p.sources ?? [], 'product.sources').map(s => ({ p, s })));
  for (const spec of OLD) {
    // Provider+source uniqueness is global, including wrong products/IDs, not just Cable.
    const matched = entries.filter(e => e.s.source === spec.source && e.s.provider === spec.provider);
    if (matched.length !== 1) fail(`EXACT_UNIQUE_SOURCE_REQUIRED:${spec.provider}:${spec.source}`);
    const { p, s } = matched[0];
    if (p.product !== PRODUCT) fail(`SOURCE_PRODUCT:${spec.source}`);
    sourceIdentity(s, spec);
    financialBasis(p, p.product);
    if (cents(s.amount) !== spec.amountCents) fail(`SOURCE_AMOUNT:${spec.source}`);
    let total = BigInt(0);
    for (const [code, contract] of index) {
      const placements = rows(contract.costSources ?? [], 'costSources').filter(s => s.source === spec.source && s.provider === spec.provider);
      if (placements.length > 1) fail(`DUPLICATE_PLACEMENT:${code}:${spec.source}`);
      for (const placement of placements) {
        sourceIdentity(placement, spec);
        if (contract.product !== PRODUCT && !(contract.product === 'Aire Networks' && MOVED.has(code))) fail(`OLD_PLACEMENT_PRODUCT:${code}`);
        // Old product-wide attribution also covered native Yoigo / Xfera Móviles
        // contracts. Its FINANCIAL provider is the exact costSource provider above,
        // not contract.provider. Recipient identity rules remain strict below.
        financialBasis(contract, code);
        total += BigInt(cents(placement.amount));
      }
    }
    if (total !== BigInt(spec.amountCents)) fail(`FULL_OLD_PLACEMENTS_REQUIRED:${spec.source}`);
  }
  const external = rows(report.externalCosts, 'externalCosts').filter(e => e.key === VOLA_KEY);
  if (external.length !== 1) fail(`VOLA_EXTERNAL_IDENTITY_REQUIRED:${VOLA_KEY}`);
  const e = external[0];
  sourceIdentity(e, OLD[3]);
  if (e.month !== CARRIER_MONTH || e.product !== PRODUCT || cents(e.amount) !== 29300
    || e.state !== undefined && e.state !== 'ESTIMADO') fail('VOLA_EXTERNAL_IDENTITY_CONFLICT');
}

/** Exact largest remainder using *current* rawIncome (income only when raw is absent).
 * Unknown/pending/nonpositive/inactive rows are ineligible; contracted/billed/forecast
 * values never rescue them. Subcent positive weights remain positive, even 1e-300.
 */
export function allocateByMobileCurrentIncome(amountCents: number, native: readonly Row[]): DocumentaryAllocation[] {
  if (!Number.isSafeInteger(amountCents)) fail('INVALID_CENTS');
  const seen = new Set<string>();
  const eligible = native.flatMap(row => {
    const code = codeOf(row);
    if (seen.has(code)) fail('DUPLICATE_WEIGHT_CODE');
    seen.add(code);
    const value = raw(row, 'income');
    if (value !== undefined && value !== null && (typeof value !== 'number' || !Number.isFinite(value))) fail('INVALID_CURRENT_INCOME');
    if (row.active !== true || row.incomePending === true || value === undefined || value === null || value <= 0) return [];
    return [{ code, ...decimal(value) }];
  }).sort((a, b) => lexical(a.code, b.code));
  if (!eligible.length) fail('NO_POSITIVE_MOBILE_CURRENT_INCOME');
  const scale = Math.max(...eligible.map(e => e.scale));
  const weights = eligible.map(e => e.units * BigInt(10) ** BigInt(scale - e.scale));
  const denominator = weights.reduce((n, w) => n + w, BigInt(0));
  const absolute = BigInt(amountCents < 0 ? -amountCents : amountCents);
  const parts = eligible.map((e, i) => ({ code: e.code, cents: absolute * weights[i] / denominator, remainder: absolute * weights[i] % denominator }));
  let left = absolute - parts.reduce((n, p) => n + p.cents, BigInt(0));
  const ranked = [...parts].sort((a, b) => a.remainder === b.remainder ? lexical(a.code, b.code) : a.remainder > b.remainder ? -1 : 1);
  for (const p of ranked) { if (left === BigInt(0)) break; p.cents += BigInt(1); left -= BigInt(1); }
  return parts.map(p => ({ contractCode: p.code, amountCents: Number(p.cents) * (amountCents < 0 ? -1 : 1) || 0 }));
}
function pool(key: string, provider: string, amountCents: number, allocations: DocumentaryAllocation[], description: string, claim?: SourceSpec): DocumentaryPool {
  return { key, provider, amountCents, status: 'REAL', source: key, sourceMonth: CARRIER_MONTH,
    description, allocations, replaceSourceKeys: claim ? [claim.source] : [] };
}
function aggregate(allocations: DocumentaryAllocation[]): DocumentaryAllocation[] {
  const result = new Map<string, DocumentaryAllocation>();
  for (const a of allocations) {
    const key = a.contractCode ? `contract:${a.contractCode}` : `structure:${a.structureLabel}`;
    const old = result.get(key);
    if (old) old.amountCents += a.amountCents; else result.set(key, { ...a });
  }
  return [...result.values()];
}
function nativeReason(row: Row | undefined, fibre: boolean): string | undefined {
  if (!row) return 'NATIVE_CONTRACT_ABSENT';
  if (String(row.product).startsWith('Draxton') || row.product === 'Servicios IT') return 'PROTECTED_NATIVE_PRODUCT';
  if (fibre ? row.product !== PRODUCT || row.provider !== 'Cablemóvil'
    : !(row.product === PRODUCT && ['Cablemóvil', PRODUCT].includes(row.provider) || row.product === 'Telefónica')) return 'NATIVE_PRODUCT_OR_PROVIDER_MISMATCH';
  if (row.active !== true || row.operatorLineIdConflict === true) return 'NATIVE_INACTIVE_OR_CONFLICT';
  return undefined;
}

export function buildPlan(input: Record<string, any>, evidence?: CarrierLookupEvidence, options?: XferaLineasOptions): DocumentaryPlan {
  // Allows JSON-roundtrip idempotence when a caller builds again on a projected report.
  const report = restoreDocumentaryProjection(input);
  const mapEnabled = options?.carrierContractMap === true;
  const month = report.period ?? report.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) fail('INVALID_MONTH');
  if (report.period !== undefined && report.month !== undefined && report.period !== report.month) fail('CONTRADICTORY_MONTH');
  const plan: DocumentaryPlan = { id: 'xfera-lineas', month, pools: [], notes: [], pending: [], unknownLines: [], blockingPending: [], informationalPending: [], lookupComplete: false };
  if (mapEnabled) { plan.cancelledLines = []; plan.pendingLines = []; }
  if (month !== CARRIER_MONTH) { plan.notes.push('NOOP: sólo noviembre de 2026, sin extrapolación ni arrastre.'); return plan; }
  const info = (message: string): void => { plan.informationalPending.push(message); };
  try {
    const index = census(report);
    validateSources(report, index); // Lookup fallback never waives financial source guards.
    const lookup = evidence === undefined ? new Map<string, CarrierPhoneLookup>() : validateCarrierLookup(evidence);
    const productIndex = new Map(rows(report.products, 'products').map(p => [p.product, p]));
    const recipient = (row: Row): void => {
      const p = productIndex.get(row.product);
      if (!p) fail(`TARGET_PRODUCT_MISSING:${row.product}`);
      financialBasis(p, row.product); financialBasis(row, codeOf(row));
    };
    const mappedPending = (phone: string, amountCents: number, group: string, reason: string,
      candidates: string[], provenance: string, declaredCode?: string): DocumentaryAllocation => {
      const pendingLabel = `pendiente verificar — ${group} — ${phone} — ${reason}`;
      const product = productIndex.get(PRODUCT);
      if (!product) fail(`TARGET_PRODUCT_MISSING:${PRODUCT}`);
      financialBasis(product, PRODUCT);
      plan.pendingLines!.push({ phone, amountCents, group, reason, candidates: [...candidates], provenance,
        ...(declaredCode === undefined ? {} : { declaredCode }), pendingLabel, pendingProduct: PRODUCT });
      info(`${reason}:${group}:${phone}; ${amountCents}c conocidos pendientes en ${PRODUCT}, sin estructura, cliente asignado ni contrato creado; ${provenance}.`);
      return { pendingLabel, pendingProduct: PRODUCT, amountCents };
    };
    const cancelled = (phone: string, amountCents: number, contractCode: string, cancellationDate: string,
      reason: string, provenance: string): DocumentaryAllocation => {
      const structureLabel = `coste de línea dada de baja – reclamar a Xfera — ${phone} — contrato ${contractCode} — baja ${cancellationDate}`;
      plan.cancelledLines!.push({ phone, amountCents, contractCode, cancellationDate, reason, provenance, structureLabel });
      plan.notes.push(`${structureLabel}; ${amountCents}c, sin cargar al cliente ni crear contrato; ${provenance}.`);
      return { structureLabel, amountCents };
    };
    const mapReason = (row: Row | undefined, fibre: boolean): string | undefined => {
      if (!row) return 'NATIVE_CONTRACT_ABSENT';
      if (String(row.product).startsWith('Draxton') || row.product === 'Servicios IT') return 'PROTECTED_NATIVE_PRODUCT';
      if (row.active !== true || row.operatorLineIdConflict === true) return 'NATIVE_INACTIVE_OR_CONFLICT';
      if (fibre && row.product !== PRODUCT) return 'NATIVE_PRODUCT_OR_PROVIDER_MISMATCH';
      if (FAMILY.has(codeOf(row))) return 'FAMILY_NATIVE_PROTECTED';
      return undefined;
    };
    const mappedPhone = (phone: string, amountCents: number, group: string, fibre: boolean, declaredCode?: string): DocumentaryAllocation => {
      const resolution = resolveCarrierContractMap(report, fibre ? 'XFERA' : 'YOIGO', phone, evidence);
      if (resolution.status !== 'MATCHED' || !resolution.contractCode) return mappedPending(phone, amountCents, group,
        resolution.reason, resolution.candidates, resolution.provenance, declaredCode);
      const native = index.get(resolution.contractCode), reason = mapReason(native, fibre);
      if (reason) return mappedPending(phone, amountCents, group, reason, resolution.candidates, resolution.provenance, declaredCode);
      recipient(native!);
      plan.notes.push(`CARRIER_MAP_NATIVE_PRODUCT_PRESERVED:${phone}:${resolution.contractCode}:${native!.product}; ${resolution.provenance}; sin reclasificar producto/proveedor.`);
      return { contractCode: resolution.contractCode, amountCents };
    };
    const sharedYoigo = (): DocumentaryAllocation[] => {
      const phone = '973093609', group = 'Vall Companys/Picber + SIC24';
      const primary = resolveCarrierContractMap(report, 'YOIGO', phone, evidence);
      // This second number is the original attachment reference, not an inferred
      // telefono_contrato from operatorLineId. Only the resolver can attest a match.
      const sic = resolveCarrierContractMap(report, 'YOIGO', '722446773', evidence);
      const vallNative = primary.contractCode ? index.get(primary.contractCode) : undefined;
      const sicNative = sic.contractCode ? index.get(sic.contractCode) : undefined;
      const candidates = [...new Set([...primary.candidates, ...sic.candidates])].sort(lexical);
      const provenance = `${primary.provenance}; referencia original SIC24 722446773: ${sic.provenance}`;
      // Exact legal identities only: neither group 7's many contracts nor similar
      // client names/operatorLineId can supply an otherwise missing recipient.
      const identity = (value: any): string => typeof value === 'string'
        ? value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
      const named = (native: Row | undefined, names: readonly string[]): boolean => {
        if (!native) return false;
        const client = report.clients?.find((c: Row) => c.clientCode === native.clientCode);
        const knownNames = [native.clientName, client?.clientName].filter(n => typeof n === 'string' && n.trim());
        return knownNames.length > 0 && knownNames.every(n => names.includes(identity(n)));
      };
      if (primary.status !== 'MATCHED' || sic.status !== 'MATCHED'
        || mapReason(vallNative, false) || mapReason(sicNative, false)
        || sicNative!.clientCode !== '108' || vallNative!.clientCode === '108'
        || !named(vallNative, ['VALLCOMPANYS', 'PICBERSA']) || !named(sicNative, ['SIC24', 'SIC24SL'])
        || primary.contractCode === sic.contractCode) {
        return [mappedPending(phone, 8300, group, `SHARED_TWO_ACTIVE_CLIENTS_UNRESOLVED:${primary.reason}:${sic.reason}`,
          candidates, provenance)];
      }
      recipient(vallNative!); recipient(sicNative!);
      plan.notes.push(`YOIGO_SHARED_TWO_KNOWN_CLIENTS:${phone}:${primary.contractCode}:${sic.contractCode}; 4150c a cada cliente con contrato inequívoco activo; ${provenance}.`);
      return [{ contractCode: primary.contractCode, amountCents: 4150 }, { contractCode: sic.contractCode, amountCents: 4150 }];
    };
    const unknown = (phone: string, amountCents: number, group: string, reason: string, declaredCode?: string, candidates: string[] = []): DocumentaryAllocation => {
      const structureLabel = `Xfera sin identificar — ${group} — ${phone} — ${reason}`;
      plan.unknownLines.push({ phone, amountCents, group, reason, ...(declaredCode === undefined ? {} : { declaredCode }), candidates: [...candidates], structureLabel });
      info(`${reason}:${group}:${phone}; ${amountCents}c a estructura, sin cliente asignado ni contrato creado.`);
      return { structureLabel, amountCents };
    };
    const byPhone = (phone: string, amountCents: number, group: string, fibre: boolean, declaredCode?: string): DocumentaryAllocation => {
      const row = lookup.get(phone);
      if (!row || row.status !== 'MATCHED') return unknown(phone, amountCents, group,
        !row ? 'LOOKUP_ABSENT' : `LOOKUP_${row.status}`, declaredCode, row?.matches.map(m => m.contractCode) ?? []);
      const code = row.matches[0].contractCode, native = index.get(code), reason = nativeReason(native, fibre);
      if (reason) return unknown(phone, amountCents, group, reason, declaredCode, [code]);
      if (FAMILY.has(code)) {
        if (fibre) return { structureLabel: 'familia', amountCents };
        return unknown(phone, amountCents, group, 'FAMILY_NATIVE_PROTECTED', declaredCode, [code]);
      }
      recipient(native!);
      if (native!.product === 'Telefónica') plan.notes.push(`YOIGO_NATIVE_PRODUCT_PRESERVED:${phone}:${code}:Telefónica; coste adjunto por identificación telefónica exacta, sin reclasificar producto/proveedor.`);
      return { contractCode: code, amountCents };
    };
    for (const line of XFERA_FIBRE_LINES) {
      let allocation: DocumentaryAllocation;
      if (FAMILY.has(line.declaredCode)) allocation = { structureLabel: 'familia', amountCents: line.amountCents };
      else if (mapEnabled && CANCELLED_FIBRES[line.phone]) {
        const declaration = CANCELLED_FIBRES[line.phone];
        const resolution = resolveCarrierContractMap(report, 'XFERA', line.phone, evidence);
        allocation = cancelled(line.phone, line.amountCents, declaration.contractCode, declaration.cancellationDate,
          resolution.reason, `Instrucción 142 / hoja Contratos 2026; ${resolution.provenance}`);
      }
      else if (mapEnabled && (line.phone === '977090118' || line.phone === '973094703' || line.declaredCode.includes('?'))) {
        allocation = mappedPhone(line.phone, line.amountCents, 'fibras', true, line.phone === '977090118' ? '5756' : line.declaredCode);
      }
      else if (line.declaredCode.includes('?')) allocation = byPhone(line.phone, line.amountCents, 'fibras', true, line.declaredCode);
      else {
        const native = index.get(line.declaredCode), reason = nativeReason(native, true);
        const client = ACCOUNT_CLIENTS[line.declaredCode];
        if (reason) allocation = mapEnabled
          ? mappedPending(line.phone, line.amountCents, 'fibras', reason, [line.declaredCode], 'Censo nativo mensual por código declarado exacto', line.declaredCode)
          : unknown(line.phone, line.amountCents, 'fibras', reason, line.declaredCode);
        else if (client !== undefined && (native!.clientCode !== client || native!.accountLabel !== undefined && native!.accountLabel !== 'a cuenta')) {
          allocation = mapEnabled
            ? mappedPending(line.phone, line.amountCents, 'fibras', 'ACCOUNT_NATIVE_IDENTITY_CONFLICT', [line.declaredCode], 'Censo nativo mensual a cuenta', line.declaredCode)
            : unknown(line.phone, line.amountCents, 'fibras', 'ACCOUNT_NATIVE_IDENTITY_CONFLICT', line.declaredCode);
        } else {
          recipient(native!); allocation = { contractCode: line.declaredCode, amountCents: line.amountCents };
        }
      }
      plan.pools.push(pool(`declaracion:victor:2026-11:xfera:fibra:${line.phone}`, 'Xfera', line.amountCents, [allocation],
        `Declaración mensual REAL de Víctor: fibra ${line.phone}, código declarado ${line.declaredCode}, ${line.amountCents}c; no factura ISP inventada ni alta puntual.`, plan.pools.length === 0 ? OLD[0] : undefined));
    }
    const mobile = [...index.values()].filter(r => r.product === PRODUCT && MOBILE.has(r.tariff));
    if (!mobile.length) fail('MOBILE_LITERAL_CENSUS_REQUIRED');
    for (const row of mobile) if (!['Cablemóvil', PRODUCT].includes(row.provider) || row.operatorLineIdConflict === true) fail(`MOBILE_NATIVE_IDENTITY:${codeOf(row)}`);
    const shares = allocateByMobileCurrentIncome(40653, mobile);
    for (const a of shares) recipient(index.get(a.contractCode!)!);
    plan.pools.push(pool('declaracion:victor:2026-11:xfera:moviles', OLD[1].provider, 40653, shares,
      '40653c REAL: sólo tarifas móviles Cablemóvil literales de noviembre; reparto exacto por rawIncome vigente positivo (income sólo si raw ausente), nunca contratado/facturado/previsión.', OLD[1]));
    const joint = JOINT.map(code => index.get(code));
    const missing = JOINT.filter((_, i) => nativeReason(joint[i], true));
    if (missing.length) {
      plan.pools.push(pool('declaracion:victor:2026-11:xfera:fijos', VOLA, 3948,
        [{ structureLabel: 'Xfera fijos — censo conjunto incompleto', amountCents: 3948 }], '3948c: grupo conjunto completo pendiente, sin inferir reparto de subconjunto.', OLD[3]));
      fail(`FIXED_FULL_JOINT_CENSUS_REQUIRED:${missing.join(',')}`);
    }
    const fixed = allocateByCurrentIncome(3948, joint as Row[]);
    for (const a of fixed) recipient(index.get(a.contractCode)!);
    plan.pools.push(pool('declaracion:victor:2026-11:xfera:fijos', VOLA, 3948, fixed,
      '3948c REAL: grupo conjunto exacto 2038/2815/3208/3862; política previa rawContractedIncome positivo, sin redondear pesos subcéntimo ni inferir clientes ausentes.', OLD[3]));
    if (mapEnabled) for (const group of YOIGO_CANONICAL_GROUPS) {
      const allocations = group.phone === '973093609' ? sharedYoigo()
        : [mappedPhone(group.phone, group.amountCents, group.group, false)];
      plan.pools.push(pool(`declaracion:victor:2026-11:xfera:yoigo:${group.phone}`, group.io ? OLD[2].provider : VOLA,
        group.amountCents, allocations,
        `Instrucción 141: grupo canónico Yoigo ${group.group}, línea principal ${group.phone}, ${group.amountCents}c; sin dividir por teléfonos auxiliares, sin estructura. Producto/proveedor nativos preservados.`, group.io ? OLD[2] : undefined));
    }
    else for (const group of YOIGO_REAL_GROUPS) {
      // No individual declared costs: equal per PHONE, stable cent residual in declared
      // phone order, then aggregate distinct phones that identify the same contract.
      const base = Math.floor(group.amountCents / group.phones.length), remainder = group.amountCents % group.phones.length;
      const allocations = group.phones.map((phone, i) => byPhone(phone, base + (i < remainder ? 1 : 0), group.group, false));
      const io = group.group === 'Yoigo IO';
      plan.pools.push(pool(`declaracion:victor:2026-11:xfera:yoigo:${group.phones[0]}`, io ? OLD[2].provider : VOLA, group.amountCents,
        aggregate(allocations), `Declaración mensual REAL Yoigo ${group.group}: reparto igual por cada teléfono declarado, lookup exacto telefono_contrato; nunca por nombres ni operatorLineId. Producto nativo preservado.`, io ? OLD[2] : undefined));
    }
    const total = plan.pools.reduce((n, p) => n + BigInt(p.amountCents), BigInt(0));
    const fibreTotal = XFERA_FIBRE_LINES.reduce((n, l) => n + l.amountCents, 0);
    const claims = plan.pools.flatMap(p => p.replaceSourceKeys.map(source => ({ provider: p.provider, source })));
    if (XFERA_FIBRE_LINES.length !== 108 || fibreTotal !== CARRIER_TOTALS.xferaFibres || total !== BigInt(CARRIER_TOTALS.cableProviders)
      || claims.length !== 4 || OLD.some(s => claims.filter(c => c.provider === s.provider && c.source === s.source).length !== 1)
      || plan.pools.some(p => p.allocations.reduce((n, a) => n + a.amountCents, 0) !== p.amountCents)) fail('DECLARATION_BUDGET_OR_CLAIMS');
    plan.lookupComplete = plan.unknownLines.length === 0 && (!mapEnabled || plan.pendingLines!.length === 0);
    if (mapEnabled) plan.notes.push(
      'CARRIER_CONTRACT_MAP_OPT_IN: instrucciones 141–142; tres bajas reclamables sin cliente; pendientes conocidos en Cablemóvil/Xfera, nunca estructura por falta de identificación ni falso ISP NOT_FOUND.',
      `Total de bajas a reclamar a Xfera: ${plan.cancelledLines!.reduce((n, line) => n + line.amountCents, 0)}c; teléfono, contrato y fecha conservados.`,
    );
    plan.notes.push(
      'Presupuesto declarado noviembre 329877c = 108 fibras 259288c + móviles 40653c + fijos 3948c + Yoigo 25988c. REAL es la declaración del usuario, no promoción del documento nativo.',
      '5368/5407: 5783c a estructura familia aunque exista contrato; cuatro a cuenta conservan sus ingresos nativos cero y reciben coste directo. 5881 sólo 1647c recurrentes; alta 5000c excluida.',
      'Retirar las cuatro fuentes exactas completas de TODOS sus destinos antiguos, incluidos los 36 movidos a Aire. Sin reserveFromSource/replayResidual, ni borrado de proveedores wildcard; RIPE y AUTO de otros proveedores intactos.',
      'La estimación Xfera se reclama sólo en la primera fibra; el pool Vola sólo en fijos. Nuevas identidades declarativas sin invoiceId ni sourceId ficticio.',
      'El plan PBX independiente conserva su factura Aire; el padre coordina propiedad y excluye sus replays Xfera/Vola únicamente si blockingPending está vacío.',
    );
  } catch (error) {
    plan.blockingPending.push(`XFERA_LINEAS_VALIDATION_FAILED:${(error as Error).message}`);
    // Atomic source ownership: a blocked proposal must not seize even one old source.
    plan.pools = []; plan.lookupComplete = false;
    if (mapEnabled) { plan.cancelledLines = []; plan.pendingLines = []; plan.informationalPending = []; }
  }
  plan.pending = [...plan.blockingPending, ...plan.informationalPending];
  return plan;
}

/** Exact declarative execution inputs for the independent Runtime policy pin. */
export function xferaCarrierExecutionPolicy() { return structuredClone({ oldSources: OLD, joint: JOINT, family: [...FAMILY], accountClients: ACCOUNT_CLIENTS, cancelledFibres: CANCELLED_FIBRES, yoigoGroups: YOIGO_CANONICAL_GROUPS, mobileTariffs: XFERA_MOBILE_TARIFFS, movedCodes: [...MOVED] }); }
