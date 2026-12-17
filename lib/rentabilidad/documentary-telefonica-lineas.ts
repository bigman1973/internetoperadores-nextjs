import { CARRIER_TOTALS, TELEFONICA_REAL_LINES } from './documentary-carrier-declarations';
import { validateCarrierLookup } from './documentary-carrier-lookup';
import type { CarrierLookupEvidence, CarrierUnknownLine } from './documentary-carrier-lookup';
import { resolveCarrierContractMap } from './documentary-carrier-contract-map';
import { restoreDocumentaryProjection } from './documentary-projection';
import type { DocumentaryAllocation, DocumentaryPlan, DocumentaryPool } from './documentary-projection';

export type { CarrierLookupEvidence, CarrierUnknownLine } from './documentary-carrier-lookup';
export interface DocumentaryTelefonicaLineasOptions { carrierContractMap: true }
export interface CarrierPendingLine extends Omit<CarrierUnknownLine, 'structureLabel'> {
  status: 'PENDING' | 'CANCELLED';
  pendingLabel: string;
  pendingProduct: 'Telefónica';
  provenance: string;
  structureLabel?: never;
}
export interface CarrierMatchedLine {
  phone: string;
  group: 'T' | 'M';
  amountCents: number;
  contractCode: string;
  reason: string;
  candidates: string[];
  provenance: string;
}
export interface CarrierReclaimLine {
  phone: string;
  group: 'M';
  contractCode: string;
  cancellationDate: string | null;
  amountCents: number;
  reason: string;
  provenance: string;
  structureLabel: string;
}
export interface DocumentaryTelefonicaLineasPlan extends DocumentaryPlan {
  unknownLines: Array<CarrierUnknownLine | CarrierPendingLine>;
  blockingPending: string[];
  informationalPending: string[];
  lookupComplete: boolean;
  /** Only the opt-in contract-map policy exposes these documentary observations. */
  pendingLines?: CarrierPendingLine[];
  matchedLines?: CarrierMatchedLine[];
  cancelledLines?: CarrierReclaimLine[];
  documentaryProvenance?: string[];
}

export interface LegacyDocumentaryTelefonicaLineasPlan extends DocumentaryTelefonicaLineasPlan {
  unknownLines: CarrierUnknownLine[];
}

type Row = Record<string, any>;
const MONTH = '2026-11';
const PRODUCT = 'Telefónica';
const ESPANA = 'Telefónica de España';
const MOVILES = 'Telefónica Móviles';
const MOVILES_SA = 'Telefónica Móviles España, S.A.';
const STRUCTURE = 'Telefónica sin identificar';
const PREFIX = 'declaracion:Victor:20261216:telefonica-lineas:2026-11:';
const OLD_5022 = 'declaracion:Victor:20261216:telefonica-5022:2026-11';
/** Explicit follow-up from Víctor; not a rule for all cancelled native contracts. */
const MOVISTAR_RECLAIMS: Readonly<Record<string, { contractCode: string; cancellationDate: string | null }>> = {
  '669811576': { contractCode: '4864', cancellationDate: '2026-10-31' },
  '649053436': { contractCode: '4865', cancellationDate: '2026-10-31' },
  '693487894': { contractCode: '5276', cancellationDate: null },
};
const ZERO = BigInt(0), ONE = BigInt(1), TEN = BigInt(10);
const own = (row: Row, key: string) => Object.prototype.hasOwnProperty.call(row, key);
const sourceFor = (phone: string) => `${PREFIX}${phone}`;
const raw = (row: Row, key: string) => own(row, `raw${key[0].toUpperCase()}${key.slice(1)}`)
  ? row[`raw${key[0].toUpperCase()}${key.slice(1)}`] : row[key];
function fail(code: string): never { throw Error(code); }
function rows(value: unknown, label: string): Row[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(row => !row || typeof row !== 'object' || Array.isArray(row))) fail(`INVALID_${label}`);
  return value as Row[];
}
/** Decimal arithmetic only. Declaration strings retain their original sub-cent precision. */
function decimal(value: string | number): { units: bigint; scale: number } {
  if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) fail('INVALID_AMOUNT');
  const text = String(value);
  if (!/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)) fail('INVALID_DECIMAL');
  const [mantissa, exponent = '0'] = text.toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (!Number.isSafeInteger(scale) || Math.abs(scale) > 100) fail('UNSAFE_DECIMAL_SCALE');
  if (scale < 0) { units *= TEN ** BigInt(-scale); scale = 0; }
  return { units, scale };
}
function toCents(value: string | number, rounded: boolean): number {
  const d = decimal(value), sign = d.units < ZERO ? -ONE : ONE, abs = d.units < ZERO ? -d.units : d.units;
  const divisor = d.scale > 2 ? TEN ** BigInt(d.scale - 2) : ONE;
  if (!rounded && abs % divisor !== ZERO) fail('FRACTIONAL_SOURCE_CENTS');
  const n = sign * (d.scale <= 2 ? abs * TEN ** BigInt(2 - d.scale)
    : abs / divisor + (rounded && abs % divisor * BigInt(2) >= divisor ? ONE : ZERO));
  if (!Number.isSafeInteger(Number(n))) fail('UNSAFE_CENTS');
  return Number(n);
}
function nativeCents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('NATIVE_AMOUNT_UNPROVEN');
  return toCents(value, false);
}
function validateDeclaration(): void {
  const phones = new Set<string>();
  const totals = { T: ZERO, M: ZERO }, counts = { T: 0, M: 0 };
  for (const line of TELEFONICA_REAL_LINES) {
    if (!/^\d{9}$/.test(line.phone) || phones.has(line.phone) || !['T', 'M'].includes(line.kind)
      || !Number.isSafeInteger(line.amountCents) || toCents(line.decimal, true) !== line.amountCents) fail('DECLARATION_INVALID');
    phones.add(line.phone); counts[line.kind] += 1; totals[line.kind] += BigInt(line.amountCents);
  }
  if (phones.size !== 121 || counts.T !== 27 || counts.M !== 94 || totals.T !== BigInt(89005)
    || totals.M !== BigInt(170208) || totals.T + totals.M !== BigInt(259213)
    || CARRIER_TOTALS.telefonica !== 259213) fail('DECLARATION_TOTAL_INVALID');
}
function invoice(provider: string, sourceId: string, amountCents: number) {
  return { provider, source: `estimacion:${MONTH}:factura:${sourceId}:linea:0`, sourceId, amountCents };
}
const NATIVE = [
  invoice(ESPANA, '7f1190af-718a-452f-a487-c2633c4d3874', 16805),
  invoice(ESPANA, '8fd5449b-6bd8-47b6-869c-0d0c8f0f54b9', 2440),
  { provider: ESPANA, source: 'estimacion:2026-11:telefonica de espana:referencia', amountCents: 17510, sourceId: undefined },
  invoice(MOVILES_SA, '3a4c0b36-74be-438b-a183-a6a840ba33cb', 2100),
  { provider: MOVILES, source: 'estimacion:2026-11:telefonica moviles:referencia', amountCents: 68504, sourceId: undefined },
] as const;
function contractIndex(report: Row): { contracts: Map<string, Row>; clients: Set<string> } {
  const contracts = new Map<string, Row>(), clients = new Set<string>(), nested = new Set<string>();
  const signature = (row: Row) => JSON.stringify([
    row.clientCode, row.product, raw(row, 'cost'), raw(row, 'estimatedCost'), row.costSources ?? [],
  ]);
  const add = (row: Row, parent?: string, mirror = false) => {
    const code = row.contractCode;
    if (typeof code !== 'string' || !/^\d+$/.test(code)
      || row.codigoContratoIsp != null && row.codigoContratoIsp !== code) fail('CONTRACT_IDENTITY_INVALID');
    if (parent !== undefined && row.clientCode !== parent) fail('NATIVE_CLIENT_CONFLICT');
    const old = contracts.get(code);
    if (old && (!mirror || signature(old) !== signature(row))) fail('CONTRACT_CENSUS_CONFLICT');
    if (!old) contracts.set(code, row);
  };
  for (const client of rows(report.clients, 'CLIENTS')) {
    if (typeof client.clientCode !== 'string' || !client.clientCode.trim() || clients.has(client.clientCode)) fail('CLIENT_CENSUS_INVALID');
    clients.add(client.clientCode);
    for (const row of rows(client.contracts, 'CLIENT_CONTRACTS')) {
      if (nested.has(row.contractCode)) fail('DUPLICATE_NESTED_CONTRACT');
      nested.add(row.contractCode); add(row, client.clientCode);
    }
  }
  const top = new Set<string>();
  for (const row of rows(report.contracts, 'CONTRACTS')) {
    if (top.has(row.contractCode)) fail('DUPLICATE_TOP_CONTRACT');
    top.add(row.contractCode); add(row, undefined, true);
  }
  return { contracts, clients };
}
function validateSources(products: Row[], contracts: Map<string, Row>): void {
  const entries = products.flatMap(product => rows(product.sources, 'PRODUCT_SOURCES').map(source => ({ product, source })));
  const validIdentity = (s: Row, expected: typeof NATIVE[number]) => s.source === expected.source && s.provider === expected.provider
    && (s.sourceId ?? undefined) === expected.sourceId && s.status === 'ESTIMADO' && s.payer === 'IO'
    && (s.sourceMonth == null || s.sourceMonth === MONTH) && s.documentary !== true;
  let budget = ZERO;
  for (const expected of NATIVE) {
    // The executor's whole replacement is source+provider scoped. Reject same-provider
    // duplicate IDs, but do not claim unrelated sources or a provider-wide pool.
    const candidates = entries.filter(e => e.source.source === expected.source && e.source.provider === expected.provider);
    if (candidates.length !== 1) fail(`NATIVE_SOURCE_REQUIRED:${expected.source}:unique=${candidates.length}`);
    const { product, source } = candidates[0];
    if (product.product !== PRODUCT || !validIdentity(source, expected) || nativeCents(source.amount) !== expected.amountCents) fail(`NATIVE_SOURCE_IDENTITY_DRIFT:${expected.source}`);
    budget += BigInt(expected.amountCents);
    let placed = ZERO;
    for (const contract of contracts.values()) {
      const placements = rows(contract.costSources, 'COST_SOURCES').filter(s => s.source === expected.source);
      if (placements.length > 1) fail(`NATIVE_PLACEMENT_DUPLICATE:${contract.contractCode}:${expected.source}`);
      for (const placement of placements) {
        if (contract.product !== PRODUCT || !validIdentity(placement, expected)) fail(`NATIVE_PLACEMENT_IDENTITY_DRIFT:${contract.contractCode}:${expected.source}`);
        const n = nativeCents(placement.amount);
        if (n < 0) fail('NATIVE_PLACEMENT_SIGN_DRIFT');
        placed += BigInt(n);
      }
    }
    if (placed !== BigInt(expected.amountCents)) fail(`NATIVE_PLACEMENT_SUM_DRIFT:${expected.source}:${placed}`);
  }
  if (budget !== BigInt(107359)) fail('NATIVE_BUDGET_DRIFT');
}
function block<T extends DocumentaryTelefonicaLineasPlan>(plan: T, reason: string): T {
  plan.pools = [];
  plan.blockingPending.push(reason);
  if (reason.startsWith('LOOKUP_REQUIRED') && !plan.lookupComplete) {
    plan.unknownLines = TELEFONICA_REAL_LINES.map(line => ({ phone: line.phone, amountCents: line.amountCents,
      group: line.kind, reason: 'LOOKUP_UNAVAILABLE_NOT_SEARCHED', candidates: [], structureLabel: STRUCTURE }));
  }
  plan.pending = [...plan.blockingPending, ...plan.informationalPending];
  return plan;
}
/** Pure proposal, no ISP/DB/network calls. A complete reviewed phone lookup is mandatory.
 * NOT_FOUND/AMBIGUOUS are exhaustive outcomes, not synonyms for failed lookup.
 * Native product/client identity wins over a declaration name; no classification is moved.
 * Whole retirement uses existing executor support, never replaceContractEstimates.
 */
function buildLegacyPlan(report: Row, evidence?: CarrierLookupEvidence): LegacyDocumentaryTelefonicaLineasPlan {
  if (!report || typeof report !== 'object' || Array.isArray(report)) fail('DOCUMENTARY_TELEFONICA_LINEAS_INVALID_REPORT');
  const month = report.period ?? report.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)
    || report.period !== undefined && report.month !== undefined && report.period !== report.month) fail('DOCUMENTARY_TELEFONICA_LINEAS_INVALID_MONTH');
  const plan: LegacyDocumentaryTelefonicaLineasPlan = { id: 'telefonica-lineas', month, pools: [], notes: [], pending: [],
    unknownLines: [], blockingPending: [], informationalPending: [], lookupComplete: false };
  if (month !== MONTH) { plan.notes.push('NOOP: sólo noviembre de 2026; sin extensión anual ni inspección de otros meses.'); return plan; }
  plan.notes.push(
    'Declaración documentada de Víctor / Lorena 16/12/2026: 121 teléfonos literales, T=27/89005c, M=94/170208c; total REAL 259213c. No acredita factura encontrada ni aporta invoice ID.',
    'Lookup exhaustivo por telefono_contrato exacto vía evidencia ISP_READONLY o ISP_EXPORT; nunca por nombre, operatorLineId, tarifa o código declarado.',
    'Retiro completo una sola vez de cinco fuentes ESTIMADO IO / Telefónica (107359c). Delta de grupo +151854c; no añadir el presupuesto estimado a la declaración REAL.',
    'Dos teléfonos T pueden compartir 5022: 3086c cada uno, 6172c entre ambos; móvil 690309730 es una línea independiente. Sin límite global de 6172c para ese contrato.',
  );
  validateDeclaration();
  let lookup: ReturnType<typeof validateCarrierLookup>;
  try {
    if (!evidence) return block(plan, 'LOOKUP_REQUIRED: falta evidencia completa de los 121 teléfonos; no ejecutar ningún pool Telefónica.');
    lookup = validateCarrierLookup(evidence);
    if (!evidence.complete || TELEFONICA_REAL_LINES.some(line => !lookup.has(line.phone) || lookup.get(line.phone)!.status === 'UNAVAILABLE'))
      return block(plan, 'LOOKUP_REQUIRED: evidencia incompleta o UNAVAILABLE; no tratar errores como NOT_FOUND ni ejecutar ningún pool Telefónica.');
    plan.lookupComplete = true;
  } catch (error) {
    return block(plan, `LOOKUP_REQUIRED:${(error as Error).message}; evidencia inválida, sin pools financieros.`);
  }
  try {
    // Rebuilding the same policy from a JSON round-trip of its own projection is pure.
    // A caller changing policies must explicitly restore the outer projection first.
    const base = restoreDocumentaryProjection(report);
    if (base.mode !== undefined && base.mode !== 'real' || base.contractedBasis || base.controls?.runtimePresentation
      || base.controls?.annualServices || base.controls?.annualServicesFinancial || base.annualServicesProjectionBase) fail('OWN_MONTH_BEFORE_ANNUAL_REQUIRED');
    const products = rows(base.products, 'PRODUCTS');
    if (products.filter(p => p.product === PRODUCT).length !== 1) fail('UNIQUE_TELEFONICA_PRODUCT_REQUIRED');
    const product = products.find(p => p.product === PRODUCT)!;
    for (const key of ['cost', 'estimatedCost']) if (typeof raw(product, key) !== 'number' || !Number.isFinite(raw(product, key))) fail('NATIVE_PRODUCT_TOTAL_UNPROVEN');
    const { contracts, clients } = contractIndex(base);
    const documentary = (s: Row) => typeof s.source === 'string' && (s.source.startsWith(PREFIX) || s.source === OLD_5022);
    if (products.some(p => rows(p.sources, 'PRODUCT_SOURCES').some(documentary))
      || [...contracts.values()].some(k => rows(k.costSources, 'COST_SOURCES').some(documentary))
      || rows(base.controls?.documentaryStructure?.lines, 'STRUCTURE_LINES').some(documentary)) fail('DOCUMENT_ALREADY_PRESENT_UNOWNED:restore-own-native-basis');
    validateSources(products, contracts);
    const pools: DocumentaryPool[] = [];
    const claimed = new Set<string>();
    for (const line of TELEFONICA_REAL_LINES) {
      const match = lookup.get(line.phone)!;
      const code = match.status === 'MATCHED' ? match.matches[0].contractCode : undefined;
      const contract = code === undefined ? undefined : contracts.get(code);
      let reason: string | undefined;
      if (match.status !== 'MATCHED') reason = match.status;
      else if (!contract) reason = 'NATIVE_CONTRACT_ABSENT';
      else if (contract.product !== PRODUCT) reason = 'NATIVE_PRODUCT_CONFLICT';
      else if (typeof contract.clientCode !== 'string' || !contract.clientCode.trim()
        || base.clients !== undefined && !clients.has(contract.clientCode)) reason = 'NATIVE_CLIENT_UNPROVEN';
      else if (['cost', 'estimatedCost'].some(key => typeof raw(contract, key) !== 'number' || !Number.isFinite(raw(contract, key)))) fail(`NATIVE_CONTRACT_TOTAL_UNPROVEN:${code}`);
      const allocation: DocumentaryAllocation = reason ? { structureLabel: STRUCTURE, amountCents: line.amountCents }
        : { contractCode: code!, amountCents: line.amountCents };
      if (reason) {
        plan.unknownLines.push({ phone: line.phone, amountCents: line.amountCents, group: line.kind, reason,
          candidates: match.matches.map(m => m.contractCode), structureLabel: STRUCTURE });
        plan.informationalPending.push(`TELEFONICA_LINE_UNKNOWN:${line.phone}:${reason}:candidates=${match.matches.map(m => m.contractCode).join(',') || 'ninguno'}:${line.amountCents}c a ${STRUCTURE}.`);
      }
      const provider = line.kind === 'T' ? ESPANA : MOVILES;
      const replacements = claimed.has(provider) ? [] : NATIVE.filter(s => s.provider === provider).map(s => s.source);
      claimed.add(provider);
      pools.push({ key: `documentary:telefonica-lineas:${MONTH}:${line.phone}`, provider, amountCents: line.amountCents,
        status: 'REAL', source: sourceFor(line.phone), sourceMonth: MONTH,
        description: `Declaración documentada de Víctor / Lorena: teléfono ${line.phone}; ${line.kind}; ${line.declaredClient}; importe original ${line.decimal} EUR (${line.amountCents}c). Sin factura exacta ni invoice ID.${reason ? ` ${reason}; candidatos: ${match.matches.map(m => m.contractCode).join(',') || 'ninguno'}; ${STRUCTURE}.` : ` Contrato nativo ${code}, cliente ${contract!.clientCode}.`}`,
        allocations: [allocation], replaceSourceKeys: replacements });
    }
    pools.push({ key: `documentary:telefonica-lineas:${MONTH}:retirada-moviles-sa`, provider: MOVILES_SA,
      amountCents: 0, status: 'REAL', source: `${PREFIX}retirada-moviles-sa`, sourceMonth: MONTH,
      description: 'Retiro completo de 2100c ESTIMADO Telefónica Móviles España, S.A.; sin asignación ni gasto REAL adicional. Las líneas M se declaran bajo Telefónica Móviles.',
      allocations: [], replaceSourceKeys: NATIVE.filter(s => s.provider === MOVILES_SA).map(s => s.source) });
    if (pools.reduce((sum, p) => sum + BigInt(p.amountCents), ZERO) !== BigInt(259213)
      || pools.flatMap(p => p.replaceSourceKeys).length !== 5
      || pools.some(p => p.allocations.reduce((sum, a) => sum + BigInt(a.amountCents), ZERO) !== BigInt(p.amountCents))) fail('PLAN_BUDGET_INVALID');
    plan.pools = pools;
    plan.pending = [...plan.informationalPending];
    plan.notes.push(`Lookup completo; líneas en estructura=${plan.unknownLines.length}; presupuesto sin identificar=${plan.unknownLines.reduce((sum, l) => sum + BigInt(l.amountCents), ZERO)}c. Los pendientes informativos no bloquean el plan; aplicar sólo si blockingPending está vacío.`);
  } catch (error) {
    return block(plan, `TELEFONICA_LINEAS_PENDING:${(error as Error).message}; no ejecutar sustitución parcial.`);
  }
  return plan;
}

/** The reviewed contract map is documentary authority, not an ISP export. Financial
 * replacement remains atomic and exact; unresolved lines keep their known amount
 * on Telefónica without assigning a client or turning the amount into structure. */
function buildContractMapPlan(report: Row, evidence?: CarrierLookupEvidence): DocumentaryTelefonicaLineasPlan {
  if (!report || typeof report !== 'object' || Array.isArray(report)) fail('DOCUMENTARY_TELEFONICA_LINEAS_INVALID_REPORT');
  const month = report.period ?? report.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)
    || report.period !== undefined && report.month !== undefined && report.period !== report.month) fail('DOCUMENTARY_TELEFONICA_LINEAS_INVALID_MONTH');
  const pendingLines: CarrierPendingLine[] = [], matchedLines: CarrierMatchedLine[] = [], documentaryProvenance: string[] = [];
  const cancelledLines: CarrierReclaimLine[] = [];
  const plan: DocumentaryTelefonicaLineasPlan = { id: 'telefonica-lineas', month, pools: [], notes: [], pending: [],
    unknownLines: [], blockingPending: [], informationalPending: [], lookupComplete: false,
    pendingLines, matchedLines, cancelledLines, documentaryProvenance };
  if (month !== MONTH) { plan.notes.push('NOOP: sólo noviembre de 2026; sin extensión anual ni inspección de otros meses.'); return plan; }
  plan.notes.push(
    'Opt-in carrierContractMap: mapa documental de Lorena / Contratos 2026 y clientes declarados; el mapa no acredita una exportación ni un lookup ISP completo. Si hay evidencia ISP válida, ISP manda.',
    '121 declaraciones literales: T=27/89005c, M=94/170208c; suma REAL 259213c calculada desde las líneas, no un objetivo financiero forzado. Sin factura exacta ni invoice ID.',
    'Retiro completo una sola vez de las mismas cinco fuentes ESTIMADO IO / Telefónica por 107359c, sólo tras validar fuentes y colocaciones nativas. Sin sustitución parcial ni doble coste del antiguo plan 5022.',
    'Cada teléfono se aplica una vez: las dos fibras Mont Romies suman 6172c en 5022; móvil 690309730 es independiente y se resuelve a 5025. El producto nativo se conserva salvo protección Draxton / Servicios IT.',
    'Las líneas sin destinatario inequívoco conservan el coste conocido en Telefónica pendiente verificar, sin cliente ni estructura. Sólo las tres bajas Movistar expresamente validadas se presentan como estructura reclamable sin cliente; ISP completo prevalece también sobre esas bajas.',
  );
  validateDeclaration();
  if (evidence) {
    try {
      const lookup = validateCarrierLookup(evidence);
      plan.lookupComplete = evidence.complete && TELEFONICA_REAL_LINES.every(line => {
        const result = lookup.get(line.phone);
        return result !== undefined && result.status !== 'UNAVAILABLE';
      });
    } catch (error) {
      plan.notes.push(`Evidencia ISP inválida: ${error instanceof Error ? error.message : String(error)}; nunca marcar lookupComplete por el mapa documental.`);
    }
  }
  try {
    const base = restoreDocumentaryProjection(report);
    if (base.mode !== undefined && base.mode !== 'real' || base.contractedBasis || base.controls?.runtimePresentation
      || base.controls?.annualServices || base.controls?.annualServicesFinancial || base.annualServicesProjectionBase) fail('OWN_MONTH_BEFORE_ANNUAL_REQUIRED');
    const products = rows(base.products, 'PRODUCTS');
    if (products.filter(p => p.product === PRODUCT).length !== 1) fail('UNIQUE_TELEFONICA_PRODUCT_REQUIRED');
    const product = products.find(p => p.product === PRODUCT)!;
    for (const key of ['cost', 'estimatedCost']) if (typeof raw(product, key) !== 'number' || !Number.isFinite(raw(product, key))) fail('NATIVE_PRODUCT_TOTAL_UNPROVEN');
    const { contracts, clients } = contractIndex(base);
    const documentary = (s: Row) => typeof s.source === 'string' && (s.source.startsWith(PREFIX) || s.source === OLD_5022);
    if (products.some(p => rows(p.sources, 'PRODUCT_SOURCES').some(documentary))
      || [...contracts.values()].some(k => rows(k.costSources, 'COST_SOURCES').some(documentary))
      || rows(base.controls?.documentaryStructure?.lines, 'STRUCTURE_LINES').some(documentary)
      || rows(base.controls?.documentaryPending?.lines, 'PENDING_LINES').some(documentary)) fail('DOCUMENT_ALREADY_PRESENT_UNOWNED:restore-own-native-basis');
    validateSources(products, contracts);
    const pools: DocumentaryPool[] = [], claimed = new Set<string>(), provenance = new Set<string>();
    for (const line of TELEFONICA_REAL_LINES) {
      const resolution = resolveCarrierContractMap(base, line.kind, line.phone, evidence);
      const code = resolution.status === 'MATCHED' ? resolution.contractCode : undefined;
      const contract = code === undefined ? undefined : contracts.get(code);
      let reason: string | undefined;
      if (resolution.status !== 'MATCHED') reason = resolution.reason;
      else if (!contract) reason = 'NATIVE_CONTRACT_ABSENT';
      else if (contract.active !== true) reason = 'NATIVE_CONTRACT_NOT_ACTIVE';
      else if (typeof contract.clientCode !== 'string' || !contract.clientCode.trim()
        || base.clients !== undefined && !clients.has(contract.clientCode)) reason = 'NATIVE_CLIENT_UNPROVEN';
      else if (typeof contract.product !== 'string' || !contract.product.trim()) reason = 'NATIVE_PRODUCT_UNPROVEN';
      else if (contract.product.startsWith('Draxton') || contract.product === 'Servicios IT') reason = 'NATIVE_PRODUCT_PROTECTED';
      else if (!products.some(p => p.product === contract.product)) reason = 'NATIVE_PRODUCT_ABSENT';
      else {
        if (['cost', 'estimatedCost'].some(key => typeof raw(contract, key) !== 'number' || !Number.isFinite(raw(contract, key)))) fail(`NATIVE_CONTRACT_TOTAL_UNPROVEN:${code}`);
        const targetProduct = products.find(p => p.product === contract.product)!;
        if (['cost', 'estimatedCost'].some(key => typeof raw(targetProduct, key) !== 'number' || !Number.isFinite(raw(targetProduct, key)))) fail(`NATIVE_TARGET_PRODUCT_TOTAL_UNPROVEN:${contract.product}`);
      }
      let allocation: DocumentaryAllocation;
      const reclaim = line.kind === 'M' ? MOVISTAR_RECLAIMS[line.phone] : undefined;
      const isReclaim = resolution.status === 'CANCELLED'
        && resolution.reason === 'DOCUMENTED_CANCELLED_COST_RECLAIM_MOVISTAR_NO_CLIENT_CHARGE'
        && reclaim !== undefined && resolution.candidates.length === 1 && resolution.candidates[0] === reclaim.contractCode;
      if (isReclaim) {
        const structureLabel = `línea de baja – reclamar a Movistar — ${line.phone} — contrato ${reclaim.contractCode}`;
        allocation = { structureLabel, amountCents: line.amountCents };
        cancelledLines.push({ phone: line.phone, group: 'M', contractCode: reclaim.contractCode,
          cancellationDate: reclaim.cancellationDate, amountCents: line.amountCents,
          reason: resolution.reason, provenance: resolution.provenance, structureLabel });
        plan.notes.push(`MOVISTAR_RECLAIM:${line.phone}:${reclaim.contractCode}:${line.amountCents}c; baja ${reclaim.cancellationDate ?? 'definitiva sin fecha documental'}; sin cargo a cliente ni reactivación; ${resolution.provenance}.`);
      } else if (reason !== undefined) {
        const pendingLabel = `Telefónica pendiente verificar — ${line.phone} — ${reason}`;
        allocation = { pendingLabel, pendingProduct: PRODUCT, amountCents: line.amountCents };
        const pending: CarrierPendingLine = { phone: line.phone, group: line.kind, amountCents: line.amountCents,
          status: resolution.status === 'CANCELLED' ? 'CANCELLED' : 'PENDING', reason,
          candidates: [...resolution.candidates], pendingLabel, pendingProduct: PRODUCT, provenance: resolution.provenance };
        pendingLines.push(pending); plan.unknownLines.push(pending);
        plan.informationalPending.push(`TELEFONICA_LINE_PENDING:${line.phone}:${pending.status}:${reason}:candidates=${resolution.candidates.join(',') || 'ninguno'}:${line.amountCents}c conocidos sin cliente ni estructura; ${resolution.provenance}.`);
      } else {
        if (code === undefined || contract === undefined) fail('CONTRACT_MAP_MATCH_IDENTITY_INVALID');
        allocation = { contractCode: code, amountCents: line.amountCents };
        matchedLines.push({ phone: line.phone, group: line.kind, amountCents: line.amountCents, contractCode: code,
          reason: resolution.reason, candidates: [...resolution.candidates], provenance: resolution.provenance });
      }
      provenance.add(resolution.provenance);
      const provider = line.kind === 'T' ? ESPANA : MOVILES;
      const replacements = claimed.has(provider) ? [] : NATIVE.filter(s => s.provider === provider).map(s => s.source);
      claimed.add(provider);
      pools.push({ key: `documentary:telefonica-lineas:${MONTH}:${line.phone}`, provider, amountCents: line.amountCents,
        status: 'REAL', source: sourceFor(line.phone), sourceMonth: MONTH,
        description: `Declaración documentada de Víctor / Lorena: teléfono ${line.phone}; ${line.kind}; ${line.declaredClient}; importe original ${line.decimal} EUR (${line.amountCents}c). Sin factura exacta ni invoice ID. ${isReclaim ? `${allocation.structureLabel}; baja ${reclaim!.cancellationDate ?? 'definitiva sin fecha documental'}; coste reclamable en estructura sin cargo a cliente.` : reason !== undefined ? `${allocation.pendingLabel}; candidatos: ${resolution.candidates.join(',') || 'ninguno'}; sin cliente ni estructura.` : `Contrato nativo ${code}, cliente ${contract!.clientCode}, producto nativo ${contract!.product}; sin reclasificar.`} Procedencia documental: ${resolution.provenance}; resolución: ${resolution.status}/${resolution.reason}.`,
        allocations: [allocation], replaceSourceKeys: replacements });
    }
    pools.push({ key: `documentary:telefonica-lineas:${MONTH}:retirada-moviles-sa`, provider: MOVILES_SA,
      amountCents: 0, status: 'REAL', source: `${PREFIX}retirada-moviles-sa`, sourceMonth: MONTH,
      description: 'Retiro completo de 2100c ESTIMADO Telefónica Móviles España, S.A.; sin asignación ni gasto REAL adicional. Las líneas M se declaran bajo Telefónica Móviles.',
      allocations: [], replaceSourceKeys: NATIVE.filter(s => s.provider === MOVILES_SA).map(s => s.source) });
    if (pools.reduce((total, pool) => total + BigInt(pool.amountCents), ZERO) !== BigInt(CARRIER_TOTALS.telefonica)
      || pools.flatMap(pool => pool.replaceSourceKeys).length !== 5
      || new Set(pools.map(pool => pool.source)).size !== pools.length
      || pendingLines.length + matchedLines.length + cancelledLines.length !== TELEFONICA_REAL_LINES.length
      || pools.some(pool => pool.allocations.reduce((total, a) => total + BigInt(a.amountCents), ZERO) !== BigInt(pool.amountCents))) fail('PLAN_BUDGET_INVALID');
    plan.pools = pools;
    plan.pending = [...plan.informationalPending];
    documentaryProvenance.push(...provenance);
    plan.notes.push(`Mapa documental: ${matchedLines.length} líneas casadas, ${pendingLines.length} pendientes por ${pendingLines.reduce((total, line) => total + BigInt(line.amountCents), ZERO)}c, ${cancelledLines.length} bajas reclamables por ${cancelledLines.reduce((total, line) => total + BigInt(line.amountCents), ZERO)}c; lookup ISP realmente completo=${plan.lookupComplete}. Aplicar sólo con blockingPending vacío.`);
  } catch (error) {
    return block(plan, `TELEFONICA_LINEAS_PENDING:${error instanceof Error ? error.message : String(error)}; no ejecutar sustitución parcial.`);
  }
  return plan;
}

export function buildPlan(report: Row, evidence?: CarrierLookupEvidence, options?: undefined): LegacyDocumentaryTelefonicaLineasPlan;
export function buildPlan(report: Row, evidence: CarrierLookupEvidence | undefined, options: DocumentaryTelefonicaLineasOptions | undefined): DocumentaryTelefonicaLineasPlan;
export function buildPlan(report: Row, evidence?: CarrierLookupEvidence, options?: DocumentaryTelefonicaLineasOptions): DocumentaryTelefonicaLineasPlan {
  return options?.carrierContractMap === true ? buildContractMapPlan(report, evidence) : buildLegacyPlan(report, evidence);
}

/** Exact declarative execution inputs for the independent Runtime policy pin. */
export function telefonicaCarrierExecutionPolicy() { return structuredClone({ oldSources: NATIVE, reclaims: MOVISTAR_RECLAIMS, month: MONTH, prefix: PREFIX, previous5022: OLD_5022 }); }
