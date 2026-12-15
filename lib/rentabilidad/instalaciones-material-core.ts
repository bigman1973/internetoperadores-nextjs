import { RentabilidadError, sourceHash } from './types';
import { configuredArea4OwnerId } from '../area4/policy';
import { validateSaleCostCoverage, type SaleCostCoverage } from './instalaciones-estimacion';

/** Pure, read-only analytical overlay. No DB, invoice mutations, estimates or VAT.
 * DTO v1: scope + pilot15[] + totals + recommendations + source references.
 * All *Cents are SAFE INTEGER base cents; null means unknown, never implicit zero.
 * Manual plans REPLACE auto for their sale, including an explicitly empty plan.
 * materialComplete is Víctor's explicit declaration, not company/full labour margin.
 * allSales must be the complete global competition universe for any AUTO proof.
 * API: parseMaterialLines(rawLines: unknown, baseCents?: number | null): ParsedMaterialLines;
 * saleFingerprint(sale: InstallationSale): string; purchaseFingerprint(purchase: MaterialPurchase): string;
 * validateMaterialPlan(input: MaterialPlanInput): MaterialPlanValidation; throws RentabilidadError(code).
 * buildInstallationMaterialPilot(input: InstallationMaterialPilotInput): InstallationMaterialPilot.
 * Coverage = sale-line base-value-weighted fraction of documented units covered;
 * NEVER allocated purchase cost / sale revenue. Unknown detail => null.
 */
export const INSTALLATION_MATERIAL_SCHEMA = 'instalaciones-material-20261204-v1' as const;
export type InstallationSale = {
  saleId: string; number: string; series: string; date: string; clientName: string;
  idCliente: number | null; baseCents: number; nativeId: number | null; issuedId: string | null;
  identityConflict: boolean; rawLines: unknown;
};
export type MaterialPurchase = {
  id: string; number: string | null; provider: string; date: string; baseCents: number | null;
  rawLines: unknown; state: string; quality: string; nature: string; copyOfId: string | null;
  identityConflict: boolean; externalDuplicate: boolean; materialLabel: boolean | null;
  /** Native allocations to OTHER sources; must not also be included in decisions. */
  reservedCents: number; blockedReasons: string[];
};
export type MaterialAllocation = {
  purchaseId: string; purchaseLineKey: string | null; saleLineKey: string | null;
  amountCents: number; /** Exact positive decimal in units of the chosen line, not a %. */
  quantity: string | null;
};
export type InstallationDecision = {
  saleId: string; allocations: MaterialAllocation[]; materialComplete: boolean; reason: string;
  saleCostCoverage?: SaleCostCoverage;
  version: number; hash: string; actorId: number; recordedAt: string;
  saleFingerprint: string; purchaseFingerprints: Record<string, string>;
};
export type MaterialLine = {
  key: string; index: number; description: string | null; reference: string | null;
  specificReference: boolean; quantity: string | null; unitPriceCents: number | null;
  amountCents: number | null; kind: 'MATERIAL' | 'SERVICE' | 'UNKNOWN'; issues: string[];
};
export type ParsedMaterialLines = {
  lines: MaterialLine[]; status: 'KNOWN' | 'UNKNOWN'; issues: string[];
  reconciled: boolean; baseCents: number | null; detailCents: number | null;
};
export type MaterialCandidate = {
  saleId: string; saleLineKey: string | null; purchaseId: string; purchaseLineKey: string | null;
  level: 'AUTO_INEQUIVOCO' | 'MEDIA' | 'BAJA'; score: number;
  quantity: string | null; amountCents: number | null; daysBeforeSale: number | null;
  evidence: string[]; missingEvidence: string[]; blockedReasons: string[];
};
export type MaterialPlanInput = {
  sale: InstallationSale; purchases: MaterialPurchase[]; allocations: MaterialAllocation[];
  materialComplete: boolean; reason: string; actorId: number;
  saleCostCoverage?: SaleCostCoverage;
  /** ALL latest decisions, including outside the pilot/year. Current sale is replaced. */
  decisions: InstallationDecision[]; allSales?: InstallationSale[];
  /** Optimistic source proofs, required for every saved manual plan. */
  saleFingerprint: string; purchaseFingerprints: Record<string, string>;
};
export type MaterialPlanValidation = {
  valid: true; knownCostCents: number; materialComplete: boolean;
  purchaseUsage: { purchaseId: string; amountCents: number; reservedCents: number; usagePct: number }[];
};
export type InstallationMaterialRow = {
  sale: Omit<InstallationSale, 'rawLines'>; saleFingerprint: string; lines: ParsedMaterialLines;
  revenueCents: number; knownCostCents: number; costCents: number | null;
  fullMaterialCostCents: number | null; marginAfterMaterialCents: number | null; marginAfterMaterialPct: number | null;
  materialComplete: boolean; status: 'PENDIENTE' | 'AUTO_INEQUIVOCO' | 'MANUAL';
  costStatus: 'PENDIENTE' | 'AUTO_INEQUIVOCO' | 'MANUAL';
  label: string; coveragePct: number | null;
  coverageBasis: 'CANTIDAD_PONDERADA_VALOR_LINEA' | 'DECLARADO_MANUAL' | 'DESCONOCIDA';
  allocations: MaterialAllocation[]; candidates: MaterialCandidate[]; warnings: string[];
  /** References only: AUTO is never a saved decision. */
  history: { saleId: string; version: number; hash: string; recordedAt: string; stale: boolean } | null;
  sourceHref: string;
};
export type InstallationMaterialPilotInput = {
  sales: InstallationSale[]; purchases: MaterialPurchase[]; decisions: InstallationDecision[];
  allSales?: InstallationSale[]; year: 2026; limit: 15; excludedSaleIds?: string[];
  /** True only with an exhaustive excludedSaleIds census resolving ON/OFF > ID selector.
   * Omitted/false (or absent census) keeps the safe automatic selector fallback.
   * Classification context never changes the original sale identity/fingerprint. */
  mayoristaExclusionsResolved?: boolean;
};
export type InstallationMaterialPilot = {
  schema: typeof INSTALLATION_MATERIAL_SCHEMA;
  scope: { year: 2026; limit: 15; series: 'INST'; noMayorista: true; readOnly: true;
    globalCompetitionProvided: boolean; excludedSaleIds: string[]; marginBasis: 'TRAS_MATERIAL_SIN_PERSONAL';
    fiscalReconciled: false; companyMargin: null };
  pilot15: InstallationMaterialRow[];
  totals: { allInstCount: number; allInstRevenueCents: number; pilotCount: number; outsidePilotCount: number;
    pilotRevenueCents: number; knownCostCents: number; fullMaterialCostCents: number | null;
    costCents: number | null; marginAfterMaterialCents: number | null; pendingCount: number; completeCount: number;
    coveragePct: number | null };
  recommendations: { saleId: string; code: string; message: string }[];
  references: { sales: { saleId: string; fingerprint: string }[];
    purchases: { purchaseId: string; fingerprint: string }[];
    decisions: { saleId: string; version: number; hash: string }[]; analyticalHash: string };
  notes: string[];
};

const SCALE = BigInt('1000000000000');
const ZERO = BigInt(0);
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const norm = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
const safeInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
function fail(code: string): never { throw new RentabilidadError(`INSTALLATION_MATERIAL_${code}`, 409); }
function integer(value: bigint): number {
  if (value > MAX || value < -MAX) return fail('AMOUNT_OVERFLOW');
  return Number(value);
}
function sumCents(values: number[]): number { return integer(values.reduce((s, n) => s + BigInt(n), ZERO)); }
function decimal(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  const text = String(value).trim();
  if (!/^-?\d{1,18}(?:\.\d{1,12})?$/.test(text)) return null;
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
  const unsigned = `${BigInt(whole)}${fraction.replace(/0+$/, '') ? `.${fraction.replace(/0+$/, '')}` : ''}`;
  return negative && unsigned !== '0' ? `-${unsigned}` : unsigned;
}
function units(value: unknown): bigint | null {
  const text = decimal(value); if (text === null) return null;
  const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
  return (BigInt(whole) * SCALE + BigInt(fraction.padEnd(12, '0'))) * (text.startsWith('-') ? -BigInt(1) : BigInt(1));
}
function centsOf(value: unknown): number | null {
  const n = units(value);
  if (n === null || n * BigInt(100) % SCALE !== ZERO) return null;
  const cents = n * BigInt(100) / SCALE;
  return cents <= MAX && cents >= -MAX ? Number(cents) : null;
}
function productCents(quantity: string | null, price: string | null): number | null {
  const q = units(quantity), p = units(price);
  if (q === null || p === null || q <= ZERO || p < ZERO) return null;
  const n = q * p * BigInt(100), d = SCALE * SCALE;
  if (n % d !== ZERO || n / d > MAX) return null;
  return Number(n / d);
}
function quantityText(n: bigint): string {
  const whole = n / SCALE, fraction = (n % SCALE).toString().padStart(12, '0').replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''}`;
}
function percentage(n: bigint, d: bigint): number | null {
  if (d <= ZERO) return null;
  if (n < ZERO) return -percentage(-n, d)!;
  return Number((n * BigInt(10000) + d / BigInt(2)) / d) / 100;
}
function dateDay(value: string): number | null {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date.getTime() / 86400000 : null;
}
/** JSON number lexemes stay decimal text: JSON.parse must not first round long amounts. */
function exactJson(raw: string): unknown {
  if (raw.length > 256000) throw new Error('DETAIL_TOO_LARGE');
  JSON.parse(raw); // syntax check only; its rounded values are deliberately discarded
  let protectedJson = '', quoted = false;
  for (let i = 0; i < raw.length;) {
    const ch = raw[i];
    if (quoted) {
      protectedJson += ch; i++;
      if (ch === '\\' && i < raw.length) protectedJson += raw[i++];
      else if (ch === '"') quoted = false;
    } else if (ch === '"') { quoted = true; protectedJson += ch; i++; }
    else if (ch === '-' || /\d/.test(ch)) {
      const token = raw.slice(i).match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)![0];
      protectedJson += JSON.stringify(token); i += token.length;
    } else { protectedJson += ch; i++; }
  }
  return JSON.parse(protectedJson);
}
function jsonForHash(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw === undefined ? null : raw;
  try { return exactJson(raw); } catch { return raw; }
}
function rawHash(raw: unknown): string {
  try { return sourceHash(jsonForHash(raw)); }
  catch { return sourceHash({ invalid: true, type: typeof raw }); }
}
export function saleFingerprint(sale: InstallationSale): string {
  return sourceHash({ saleId: sale.saleId, number: sale.number, series: sale.series, date: sale.date,
    clientName: sale.clientName, idCliente: sale.idCliente, baseCents: sale.baseCents,
    nativeId: sale.nativeId, issuedId: sale.issuedId, identityConflict: sale.identityConflict, detailHash: rawHash(sale.rawLines) });
}
export function purchaseFingerprint(p: MaterialPurchase): string {
  return sourceHash({ id: p.id, number: p.number, provider: p.provider, date: p.date, baseCents: p.baseCents,
    detailHash: rawHash(p.rawLines), state: p.state, quality: p.quality, nature: p.nature,
    copyOfId: p.copyOfId, identityConflict: p.identityConflict, externalDuplicate: p.externalDuplicate,
    materialLabel: p.materialLabel, reservedCents: p.reservedCents, blockedReasons: [...p.blockedReasons].sort() });
}
const GENERIC_REFS = new Set(['MATERIAL', 'MATERIALES', 'VARIOS', 'OTROS', 'SERVICIO', 'SERVICIOS', 'ROUTER', 'SWITCH', 'CABLE', 'EQUIPO', 'HARDWARE', 'REF', 'REFERENCIA', 'N/A', 'NA', 'SIN REFERENCIA', 'S/N', '0', '0000', '1']);
function specificReference(value: string | null): boolean {
  if (!value) return false;
  const text = norm(value);
  return text.length >= 4 && text.length <= 120 && !GENERIC_REFS.has(text)
    && !/^(?:MATERIAL|MATERIALES|VARIOS|OTROS|SERVICIO|SERVICIOS|REFERENCIA|SIN REF|SIN REFERENCIA|CABLE|ROUTER|SWITCH)[\s_.-]*(?:GENERIC[OA]|VARIOS|\d{0,3})?$/.test(text)
    && !/^(?:ARTICULO|PRODUCTO|ITEM|REF|MATERIAL)[\s_-]*\d{0,3}$/.test(text)
    && !/^(\d)\1+$/.test(text);
}
const SERVICE = /\b(?:SERVICIO|SERVICIOS|MANO DE OBRA|INSTALACION|CONFIGURACION|MANTENIMIENTO|SUSCRIPCION|RECURRENTE|MENSUAL|CUOTA|LICENCIA|LICENCIAS|MICROSOFT|HOSTING|DOMINIO|TELEFONIA|CONECTIVIDAD|SAAS|SUPPORT|SUBSCRIPTION)\b/;
const HARDWARE = /\b(?:SWITCH|ROUTER|CABLE|CABLEADO|CAMARA|CAMARAS|ANTENA|ANTENAS|SFP|TRANSCEPTOR|RACK|PATCH|PANEL|PUNTO DE ACCESO|ACCESS POINT|SSD|DISCO|ORDENADOR|PORTATIL|MONITOR|UPS|SAI|FIREWALL|LATIGUILLO|CONECTOR|MATERIAL|EQUIPO|HARDWARE)\b/;
type RecordValue = Record<string, unknown>;
function record(value: unknown): value is RecordValue { return !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
function alias<T extends string | number>(row: RecordValue, keys: string[], parse: (v: unknown) => T | null, issues: string[], code: string): T | null {
  const values = keys.filter(k => Object.prototype.hasOwnProperty.call(row, k)).map(k => parse(row[k]));
  if (!values.length) return null;
  if (values.some(v => v === null) || values.some(v => v !== values[0])) { issues.push(code); return null; }
  return values[0];
}
const textValue = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : null;
/** Only explicit line arrays (including origenforma JSON arrays). No header totals,
 * no invented `Factura Ventas` lines, no price-as-total without positive quantity.
 * Aliases are exact semantic keys; conflicting aliases make the line UNKNOWN.
 * Decimal multiplication is exact; fractional cents are unknown, not rounded.
 */
export function parseMaterialLines(rawLines: unknown, baseCents: number | null = null): ParsedMaterialLines {
  const issues: string[] = [];
  const empty = (code: string): ParsedMaterialLines => ({ lines: [], status: 'UNKNOWN', issues: [code], reconciled: false, baseCents, detailCents: null });
  if (baseCents !== null && !safeInt(baseCents)) return empty('BASE_UNKNOWN');
  let root: unknown;
  try { root = typeof rawLines === 'string' ? exactJson(rawLines) : rawLines; } catch { return empty('DETAIL_NOT_JSON'); }
  if (record(root)) {
    const wrappers = ['lineas', 'lines'].filter(k => Object.prototype.hasOwnProperty.call(root, k));
    if (wrappers.length !== 1) return empty('DETAIL_NOT_LINE_ARRAY');
    root = root[wrappers[0]];
  }
  if (!Array.isArray(root) || !root.length || root.length > 1000) return empty('DETAIL_MISSING');
  const lines: MaterialLine[] = root.map((raw, index) => {
    const key = `${index}:${rawHash(raw).slice(0, 24)}`;
    const rowIssues: string[] = [];
    const unknown: MaterialLine = { key, index, description: null, reference: null, specificReference: false,
      quantity: null, unitPriceCents: null, amountCents: null, kind: 'UNKNOWN', issues: ['LINE_NOT_OBJECT'] };
    if (!record(raw)) return unknown;
    const description = alias(raw, ['descripcion', 'concepto', 'description', 'detalle'], textValue, rowIssues, 'DESCRIPTION_CONFLICT');
    const reference = alias(raw, ['referencia', 'reference', 'ref', 'sku', 'codigoArticulo', 'codigo_articulo'], v => { const t = textValue(v); return t ? norm(t) : null; }, rowIssues, 'REFERENCE_CONFLICT');
    let quantity = alias(raw, ['cantidad', 'quantity', 'qty', 'unidades'], decimal, rowIssues, 'QUANTITY_CONFLICT');
    const unitPrice = alias(raw, ['precio', 'precioUnitario', 'precio_unitario', 'unitPrice', 'unit_price'], decimal, rowIssues, 'PRICE_CONFLICT');
    const net = alias(raw, ['importeNeto', 'importe_neto', 'base', 'base_imponible', 'baseImponible', 'subtotal', 'netAmount'], centsOf, rowIssues, 'NET_AMOUNT_CONFLICT');
    const gross = alias(raw, ['importe', 'amount', 'importeLinea', 'importe_linea', 'lineAmount'], centsOf, rowIssues, 'AMOUNT_CONFLICT');
    const discount = alias(raw, ['descuento', 'discount'], decimal, rowIssues, 'DISCOUNT_CONFLICT');
    if (quantity !== null && units(quantity)! <= ZERO) { quantity = null; rowIssues.push('QUANTITY_NOT_POSITIVE'); }
    const calculated = productCents(quantity, unitPrice);
    const discountUnits = discount === null ? ZERO : units(discount)!;
    const hundred = SCALE * BigInt(100);
    let calculatedNet: number | null = calculated;
    if (discountUnits < ZERO || discountUnits > hundred) rowIssues.push('DISCOUNT_INVALID');
    else if (discountUnits !== ZERO) {
      const sourceGross = calculated ?? gross;
      const numerator = sourceGross === null ? null : BigInt(sourceGross) * (hundred - discountUnits);
      calculatedNet = numerator !== null && numerator % hundred === ZERO ? integer(numerator / hundred) : null;
      if (calculatedNet === null) rowIssues.push('DISCOUNT_UNVERIFIED');
    }
    let amountCents = net ?? (discountUnits !== ZERO ? calculatedNet : gross) ?? calculatedNet;
    if (net !== null && gross !== null && discountUnits === ZERO && net !== gross) rowIssues.push('NET_GROSS_CONTRADICTION');
    if (calculated !== null && gross !== null && calculated !== gross) rowIssues.push('GROSS_QUANTITY_PRICE_CONTRADICTION');
    if (net !== null && calculatedNet !== null && net !== calculatedNet) rowIssues.push('NET_QUANTITY_PRICE_CONTRADICTION');
    if (unitPrice !== null && quantity !== null && calculated === null) rowIssues.push('QUANTITY_PRICE_CONTRADICTION');
    if (amountCents !== null && amountCents < 0) rowIssues.push('NEGATIVE_LINE_UNSUPPORTED');
    if (!description && !reference) rowIssues.push('LINE_IDENTITY_UNKNOWN');
    if (description && norm(description) === 'FACTURA VENTAS') rowIssues.push('HEADER_NOT_DETAIL');
    const specific = specificReference(reference);
    let kind: MaterialLine['kind'] = description && SERVICE.test(norm(description)) ? 'SERVICE'
      : specific || description && HARDWARE.test(norm(description)) ? 'MATERIAL' : 'UNKNOWN';
    const materialFlags = ['material', 'esMaterial', 'materialLabel'].filter(k => Object.prototype.hasOwnProperty.call(raw, k)).map(k => raw[k]);
    if (materialFlags.some(v => typeof v !== 'boolean') || materialFlags.some(v => v !== materialFlags[0])) rowIssues.push('MATERIAL_FLAG_CONFLICT');
    if (raw.material === true || raw.esMaterial === true || raw.materialLabel === true) kind = kind === 'SERVICE' ? 'SERVICE' : 'MATERIAL';
    if (raw.material === false || raw.esMaterial === false || raw.materialLabel === false) kind = 'SERVICE';
    if (rowIssues.length) { amountCents = null; quantity = null; kind = 'UNKNOWN'; }
    return { key, index, description, reference, specificReference: specific, quantity,
      unitPriceCents: unitPrice === null ? null : centsOf(unitPrice), amountCents, kind, issues: rowIssues };
  });
  if (lines.some(l => l.issues.includes('HEADER_NOT_DETAIL'))) return empty('HEADER_NOT_DETAIL');
  const detailKnown = lines.every(l => l.amountCents !== null && !l.issues.length);
  let detailCents: number | null = null;
  if (detailKnown) {
    const total = lines.reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
    if (total <= MAX && total >= -MAX) detailCents = Number(total); else issues.push('DETAIL_OVERFLOW');
  }
  const reconciled = baseCents !== null && detailCents !== null && baseCents === detailCents;
  if (baseCents !== null && detailCents !== null && !reconciled) issues.push('DETAIL_BASE_MISMATCH');
  if (lines.some(l => l.issues.length)) issues.push('CONTRADICTORY_LINE');
  if (lines.some(l => l.amountCents === null)) issues.push('LINE_AMOUNT_UNKNOWN');
  return { lines, status: issues.length || !detailKnown ? 'UNKNOWN' : 'KNOWN', issues, reconciled, baseCents, detailCents };
}

function purchaseBlocks(p: MaterialPurchase): string[] {
  return [...new Set([
    ...p.blockedReasons,
    ...(!['VALIDADA', 'CONTABILIZADA'].includes(p.state) ? ['PURCHASE_NOT_VALIDATED'] : []),
    ...(p.quality !== 'VALIDA' ? ['PURCHASE_QUALITY_PENDING'] : []),
    ...(p.nature !== 'FACTURA_RECIBIDA' ? ['PURCHASE_NATURE_INVALID'] : []),
    ...(p.copyOfId ? ['PURCHASE_COPY'] : []),
    ...(p.identityConflict ? ['PURCHASE_IDENTITY_CONFLICT'] : []),
    ...(p.externalDuplicate ? ['PURCHASE_EXTERNAL_DUPLICATE'] : []),
    ...(!safeInt(p.baseCents) || p.baseCents <= 0 ? ['PURCHASE_BASE_UNKNOWN'] : []),
    ...(!safeInt(p.reservedCents) || p.reservedCents < 0 ? ['PURCHASE_RESERVE_INVALID'] : []),
  ])].sort();
}
function assertUnique<T>(rows: T[], key: (r: T) => string, code: string): Map<string, T> {
  const map = new Map<string, T>();
  for (const r of rows) { const id = key(r); if (!id || map.has(id)) fail(code); map.set(id, r); }
  return map;
}
function decisionsMap(decisions: InstallationDecision[]): Map<string, InstallationDecision> {
  for (const d of decisions) {
    if (!Array.isArray(d.allocations) || d.allocations.length > 1000 || !safeInt(d.version) || d.version < 1
      || typeof d.hash !== 'string' || !/^[a-f0-9]{64}$/.test(d.hash)
      || typeof d.materialComplete !== 'boolean' || !record(d.purchaseFingerprints)) fail('DECISION_INVALID');
    if (d.allocations.some(a => !a || typeof a !== 'object')) fail('ALLOCATION_INVALID');
  }
  return assertUnique(decisions, d => d.saleId, 'DUPLICATE_LATEST_DECISION');
}
/** Object-keyed memoization lives only for one public call. Separate source objects
 * (including local/global copies of the same ID) retain independent proofs. */
function materialCallContext() {
  const memo = <T extends object, V>(compute: (value: T) => V) => {
    const values = new Map<T, V>();
    return (value: T): V => {
      if (!values.has(value)) values.set(value, compute(value));
      return values.get(value)!;
    };
  };
  return {
    saleLines: memo((s: InstallationSale) => parseMaterialLines(s.rawLines, s.baseCents)),
    purchaseLines: memo((p: MaterialPurchase) => parseMaterialLines(p.rawLines, p.baseCents)),
    saleFingerprint: memo(saleFingerprint), purchaseFingerprint: memo(purchaseFingerprint),
  };
}
type MaterialCallContext = ReturnType<typeof materialCallContext>;
function sourceMatches(d: Pick<InstallationDecision, 'saleFingerprint' | 'purchaseFingerprints' | 'allocations'>, s: InstallationSale, purchases: Map<string, MaterialPurchase>, context: MaterialCallContext): boolean {
  return !!d.purchaseFingerprints && d.saleFingerprint === context.saleFingerprint(s) && d.allocations.every(a => {
    const p = purchases.get(a.purchaseId); return !!p && d.purchaseFingerprints[a.purchaseId] === context.purchaseFingerprint(p);
  });
}
type GraphRow = { saleId: string; allocation: MaterialAllocation };
type Usage = { amount: bigint; lineAmounts: Map<string, bigint>; lineQuantities: Map<string, bigint>; unknownQuantityLines: Set<string>; headerQuantity: boolean };
function allocationGraph(rows: GraphRow[], purchases: Map<string, MaterialPurchase>, sales: Map<string, InstallationSale>, context: MaterialCallContext): Map<string, Usage> {
  const usage = new Map<string, Usage>();
  const saleQuantities = new Map<string, bigint>();
  const seen = new Set<string>();
  for (const { saleId, allocation: a } of rows) {
    if (!a || typeof a !== 'object') fail('ALLOCATION_INVALID');
    const p = purchases.get(a.purchaseId); if (!p) fail('PURCHASE_NOT_FOUND');
    if (!safeInt(p.baseCents) || p.baseCents < 0) fail('PURCHASE_BASE_UNKNOWN');
    if (!safeInt(p.reservedCents) || p.reservedCents < 0) fail('PURCHASE_RESERVE_INVALID');
    if (!safeInt(a.amountCents) || a.amountCents <= 0) fail('AMOUNT_INVALID');
    if (a.purchaseLineKey !== null && (typeof a.purchaseLineKey !== 'string' || !a.purchaseLineKey)) fail('PURCHASE_LINE_INVALID');
    if (a.saleLineKey !== null && (typeof a.saleLineKey !== 'string' || !a.saleLineKey)) fail('SALE_LINE_INVALID');
    const key = JSON.stringify([saleId, p.id, a.purchaseLineKey, a.saleLineKey]);
    if (seen.has(key)) fail('DUPLICATE_ALLOCATION'); seen.add(key);
    const q = a.quantity === null ? null : units(a.quantity);
    if (a.quantity !== null && (typeof a.quantity !== 'string' || q === null || q <= ZERO)) fail('QUANTITY_INVALID');
    let u = usage.get(p.id);
    if (!u) { u = { amount: ZERO, lineAmounts: new Map(), lineQuantities: new Map(), unknownQuantityLines: new Set(), headerQuantity: false }; usage.set(p.id, u); }
    u.amount += BigInt(a.amountCents);
    if (a.purchaseLineKey !== null) {
      const parsed = context.purchaseLines(p);
      const line = parsed.lines.find(l => l.key === a.purchaseLineKey);
      if (!line) fail('PURCHASE_LINE_NOT_FOUND');
      if (line.amountCents === null || line.issues.length) fail('PURCHASE_LINE_UNKNOWN');
      u.lineAmounts.set(line.key, (u.lineAmounts.get(line.key) ?? ZERO) + BigInt(a.amountCents));
      if (u.lineAmounts.get(line.key)! > BigInt(line.amountCents)) fail('PURCHASE_LINE_AMOUNT_EXCEEDED');
      if (q !== null) {
        const available = units(line.quantity);
        if (available === null || available <= ZERO) fail('PURCHASE_LINE_QUANTITY_UNKNOWN');
        u.lineQuantities.set(line.key, (u.lineQuantities.get(line.key) ?? ZERO) + q);
        if (u.lineQuantities.get(line.key)! > available) fail('PURCHASE_LINE_QUANTITY_EXCEEDED');
        // Quantity also consumes at least its proportional line value. A cheap
        // one-cent allocation must not silently reserve all remaining units.
        if (BigInt(a.amountCents) * available < BigInt(line.amountCents) * q) fail('QUANTITY_AMOUNT_INCOMPATIBLE');
      } else u.unknownQuantityLines.add(line.key);
    } else if (q !== null) fail('QUANTITY_REQUIRES_PURCHASE_LINE');
    else u.headerQuantity = true;
    if (a.saleLineKey !== null) {
      const sale = sales.get(saleId); if (!sale) fail('SALE_NOT_FOUND_FOR_LINE');
      const parsed = context.saleLines(sale);
      const line = parsed.lines.find(l => l.key === a.saleLineKey);
      if (!line) fail('SALE_LINE_NOT_FOUND');
      if (q !== null) {
        const available = units(line.quantity);
        if (available === null || available <= ZERO) fail('SALE_LINE_QUANTITY_UNKNOWN');
        const sq = JSON.stringify([saleId, line.key]);
        saleQuantities.set(sq, (saleQuantities.get(sq) ?? ZERO) + q);
        if (saleQuantities.get(sq)! > available) fail('SALE_LINE_QUANTITY_EXCEEDED');
      }
    }
  }
  for (const [id, u] of usage) {
    const p = purchases.get(id)!;
    if (u.amount + BigInt(p.reservedCents) > BigInt(p.baseCents!)) fail('PURCHASE_AMOUNT_EXCEEDED');
    // Header amounts and amount-only line fragments consume unknown units.
    // Do not mix them with purported exact quantity coverage of the same stock.
    for (const key of u.lineQuantities.keys()) {
      if (u.headerQuantity || u.unknownQuantityLines.has(key) || p.reservedCents > 0) fail('PURCHASE_QUANTITY_RESERVED_UNKNOWN');
    }
  }
  return usage;
}
/** Complete replacement plan. Empty allocations + false explicitly unmarks a sale.
 * Checks ALL latest decisions (outside top15 too), native reservations, invoice
 * and chosen-line caps, and exact units. Header partials need no invented line.
 * Ownership/authentication is checked by the API; complete additionally requires
 * the configured native owner ID, never a display name. No session/DB access.
 */
export function validateMaterialPlan(input: MaterialPlanInput): MaterialPlanValidation {
  return validateMaterialPlanWithContext(input, materialCallContext());
}
function validateMaterialPlanWithContext(input: MaterialPlanInput, context: MaterialCallContext): MaterialPlanValidation {
  const { sale, allocations } = input;
  if (!sale.saleId || sale.identityConflict) fail('SALE_IDENTITY_CONFLICT');
  if (!safeInt(sale.baseCents) || sale.baseCents <= 0) fail('SALE_BASE_UNKNOWN');
  if (!Array.isArray(allocations) || allocations.length > 1000) fail('ALLOCATIONS_INVALID');
  if (typeof input.materialComplete !== 'boolean') fail('MATERIAL_COMPLETE_INVALID');
  if (input.materialComplete && allocations.length === 0) fail('COMPLETE_REQUIRES_LINKED_MATERIAL');
  if (!safeInt(input.actorId) || input.actorId <= 0) fail('ACTOR_REQUIRED');
  if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 4000) fail('REASON_REQUIRED');
  if (input.materialComplete && input.actorId !== configuredArea4OwnerId()) fail('OWNER_DECLARATION_REQUIRED');
  if (input.saleCostCoverage !== undefined) {
    if (input.actorId !== configuredArea4OwnerId()) fail('OWNER_DECLARATION_REQUIRED');
    validateSaleCostCoverage(input.saleCostCoverage, sale.baseCents, allocations.length);
  }
  const purchases = assertUnique(input.purchases, p => p.id, 'DUPLICATE_PURCHASE');
  const decisions = decisionsMap(input.decisions);
  if (allocations.some(a => !a || typeof a !== 'object')) fail('ALLOCATION_INVALID');
  if (!sourceMatches(input, sale, purchases, context)) fail('SOURCE_FINGERPRINT_STALE');
  const saleDay = dateDay(sale.date); if (saleDay === null) fail('SALE_DATE_INVALID');
  for (const a of allocations) {
    const p = purchases.get(a.purchaseId); if (!p) fail('PURCHASE_NOT_FOUND');
    const blocks = purchaseBlocks(p); if (blocks.length) fail(blocks[0]);
    const pDay = dateDay(p.date); if (pDay === null) fail('PURCHASE_DATE_INVALID');
    if (pDay > saleDay) fail('PURCHASE_FUTURE');
    // No 120-day cap on explicitly justified old manual stock: only the
    // suggestion window is capped. Manual validation is documentary, not scoring.
  }
  const sales = new Map((input.allSales ?? []).map(s => [s.saleId, s])); sales.set(sale.saleId, sale);
  const rows: GraphRow[] = [...decisions.values()].filter(d => d.saleId !== sale.saleId)
    .flatMap(d => d.allocations.map(allocation => ({ saleId: d.saleId, allocation })));
  rows.push(...allocations.map(allocation => ({ saleId: sale.saleId, allocation })));
  const usage = allocationGraph(rows, purchases, sales, context);
  return { valid: true, knownCostCents: sumCents(allocations.map(a => a.amountCents)), materialComplete: input.materialComplete,
    purchaseUsage: [...usage].sort(([a], [b]) => a.localeCompare(b)).map(([id, u]) => {
      const p = purchases.get(id)!;
      return { purchaseId: id, amountCents: integer(u.amount), reservedCents: p.reservedCents,
        usagePct: percentage(u.amount + BigInt(p.reservedCents), BigInt(p.baseCents!))! };
    }) };
}

type CandidateLine = { line: MaterialLine; tokens: Set<string>; quantity: bigint | null };
function candidateLine(line: MaterialLine): CandidateLine {
  return { line, tokens: new Set(norm(line.description ?? '').split(/[^A-Z0-9]+/).filter(t => t.length > 2)),
    quantity: units(line.quantity) };
}
function similarity(x: Set<string>, y: Set<string>): number {
  let intersection = 0;
  for (const token of x) if (y.has(token)) intersection++;
  const union = x.size + y.size - intersection;
  return union ? intersection / union : 0;
}
function reasonableUnitCost(s: MaterialLine, p: MaterialLine, sq: bigint | null, pq: bigint | null): boolean {
  if (sq === null || pq === null || sq <= ZERO || pq <= ZERO || !s.amountCents || !p.amountCents) return false;
  const cost = BigInt(p.amountCents) * sq, revenue = BigInt(s.amountCents) * pq;
  // A deliberately broad sanity band, not a rule that cost must equal revenue.
  return cost * BigInt(100) >= revenue && cost <= revenue * BigInt(4);
}
function candidateFor(s: InstallationSale, saleLine: CandidateLine, p: MaterialPurchase, purchaseLine: CandidateLine,
  saleLines: ParsedMaterialLines, purchaseLines: ParsedMaterialLines, global: boolean, days: number | null,
  blocks: () => string[]): MaterialCandidate | null {
  const sl = saleLine.line, pl = purchaseLine.line;
  const exact = !!sl.reference && sl.reference === pl.reference;
  const sim = similarity(saleLine.tokens, purchaseLine.tokens);
  if (!exact && sim < 0.2) return null;
  if (p.materialLabel === false || !(p.materialLabel === true || pl.reference || pl.kind === 'MATERIAL')) return null;
  if (days !== null && days > 120) return null;
  const evidence: string[] = [], missing: string[] = [];
  let score = 0;
  if (exact && sl.specificReference && pl.specificReference) { score += 45; evidence.push('REFERENCIA_ESPECIFICA_EXACTA'); }
  else missing.push(exact ? 'REFERENCIA_GENERICA' : 'REFERENCIA_EXACTA_AUSENTE');
  if (sim > 0) { score += Math.round(sim * 20); evidence.push(`SIMILITUD_DESCRIPCION_${Math.round(sim * 100)}PCT`); }
  const q = saleLine.quantity, pq = purchaseLine.quantity, quantityExact = q !== null && q > ZERO && q === pq;
  if (quantityExact) { score += 15; evidence.push('CANTIDAD_DOCUMENTADA_EXACTA'); }
  else missing.push('CANTIDAD_EXACTA_NO_ACREDITADA');
  if (days !== null && days >= 0 && days <= 60) { score += 10; evidence.push('COMPRA_ANTERIOR_0_60_DIAS'); }
  else missing.push(days !== null && days < 0 ? 'COMPRA_FUTURA' : days !== null && days <= 120 ? 'VENTANA_61_120_SOLO_MANUAL' : 'FECHA_DESCONOCIDA');
  if (reasonableUnitCost(sl, pl, q, pq)) { score += 10; evidence.push('COSTE_UNITARIO_RAZONABLE_NO_IGUALDAD_VENTA'); }
  else missing.push('COSTE_UNITARIO_NO_VERIFICADO');
  if (!purchaseLines.reconciled || purchaseLines.status !== 'KNOWN') missing.push('DETALLE_COMPRA_NO_RECONCILIADO');
  else evidence.push('DETALLE_COMPRA_RECONCILIADO_BASE');
  if (!saleLines.reconciled || saleLines.status !== 'KNOWN') missing.push('DETALLE_VENTA_NO_RECONCILIADO');
  else evidence.push('DETALLE_VENTA_RECONCILIADO_BASE');
  if (sl.kind !== 'MATERIAL' || pl.kind === 'SERVICE') missing.push('NATURALEZA_MATERIAL_NO_ACREDITADA');
  if (sl.issues.length || pl.issues.length) missing.push('LINEA_CONTRADICTORIA');
  if (!global) missing.push('UNIVERSO_GLOBAL_NO_APORTADO');
  if (s.identityConflict) missing.push('VENTA_CONFLICTO_IDENTIDAD');
  const blocked = blocks();
  if (blocked.length) missing.push('COMPRA_BLOQUEADA');
  if (!blocked.length) evidence.push('COMPRA_VALIDADA_SIN_CONFLICTOS_RESERVAS');
  return { saleId: s.saleId, saleLineKey: sl.key, purchaseId: p.id, purchaseLineKey: pl.key,
    score, level: score >= 55 ? 'MEDIA' : 'BAJA', quantity: quantityExact ? sl.quantity : null,
    amountCents: quantityExact ? pl.amountCents : null, daysBeforeSale: days,
    evidence, missingEvidence: missing, blockedReasons: [...new Set(blocked)].sort() };
}
function globalCandidates(sales: InstallationSale[], purchases: MaterialPurchase[], decisions: InstallationDecision[], global: boolean,
  context: MaterialCallContext): MaterialCandidate[] {
  const used = new Set(decisions.flatMap(d => d.allocations.map(a => a.purchaseId)));
  // Inverted indices only skip pairs which cannot have an exact reference or
  // any shared description token. Never filter on score, quality or evidence:
  // ambiguous/pending rivals must still compete, in the original line order.
  const details = purchases.map(p => {
    const parsed = context.purchaseLines(p), lines = parsed.lines.map(candidateLine);
    const references = new Map<string, number[]>(), tokens = new Map<string, number[]>();
    const holes: number[] = [];
    for (let position = 0; position < lines.length; position++) if (!(position in lines)) holes.push(position);
    const add = (index: Map<string, number[]>, key: string, position: number) => {
      const positions = index.get(key);
      if (positions) positions.push(position); else index.set(key, [position]);
    };
    lines.forEach((item, position) => {
      if (item.line.reference) add(references, item.line.reference, position);
      for (const token of item.tokens) add(tokens, token, position);
    });
    let blocked: string[] | undefined;
    const blocks = () => {
      if (!blocked) {
        blocked = purchaseBlocks(p);
        if (p.reservedCents > 0) blocked.push('RESERVA_NATIVA');
        if (used.has(p.id)) blocked.push('COMPRA_YA_ASIGNADA_DECISION_GLOBAL');
      }
      return blocked;
    };
    return { purchase: p, parsed, lines, references, tokens, holes, blocks, day: dateDay(p.date),
      hasReference: parsed.lines.some(l => l.kind !== 'SERVICE' && !!l.reference) };
  });
  const candidates: MaterialCandidate[] = [];
  for (const s of sales) {
    const sd = context.saleLines(s);
    const saleLines = sd.lines.filter(l => l.kind !== 'SERVICE').map(candidateLine), saleDay = dateDay(s.date);
    for (const detail of details) {
      const p = detail.purchase, pd = detail.parsed;
      const days = saleDay !== null && detail.day !== null ? saleDay - detail.day : null;
      if (!saleLines.length && !sd.lines.length && p.materialLabel !== false
        && (p.materialLabel === true || detail.hasReference)) {
        if (days === null || days <= 120) {
          const blocked = detail.blocks();
          candidates.push({ saleId: s.saleId, saleLineKey: null, purchaseId: p.id, purchaseLineKey: null,
            level: 'BAJA', score: days !== null && days >= 0 && days <= 60 ? 10 : 0, quantity: null, amountCents: null, daysBeforeSale: days,
            evidence: [p.materialLabel === true ? 'ETIQUETA_MATERIAL_EXPLICITA' : 'REFERENCIA_LINEA_COMPRA_DOCUMENTADA'],
            missingEvidence: ['DETALLE_VENTA_AUSENTE', 'ENLACE_MANUAL_REQUERIDO', ...(days !== null && days < 0 ? ['COMPRA_FUTURA'] : [])],
            blockedReasons: [...new Set(blocked)].sort() });
        }
      }
      for (const sl of saleLines) {
        const positions = new Set<number>([...detail.holes, ...(sl.line.reference ? detail.references.get(sl.line.reference) ?? [] : [])]);
        for (const token of sl.tokens) for (const position of detail.tokens.get(token) ?? []) positions.add(position);
        for (const position of [...positions].sort((a, b) => a - b)) {
          // Sparse detail must retain the original pair's rejection, not vanish from the index.
          const pl = detail.lines[position] ?? { line: pd.lines[position],
            get tokens() { return candidateLine(pd.lines[position]).tokens; }, quantity: null };
          const candidate = candidateFor(s, sl, p, pl, sd, pd, global, days, detail.blocks);
          if (candidate) candidates.push(candidate);
        }
      }
      if (!pd.lines.length && p.materialLabel === true && saleLines.length) {
        if (days !== null && days > 120) continue;
        candidates.push({ saleId: s.saleId, saleLineKey: null, purchaseId: p.id, purchaseLineKey: null,
          level: 'BAJA', score: 0, quantity: null, amountCents: null, daysBeforeSale: days,
          evidence: ['ETIQUETA_MATERIAL_EXPLICITA'], missingEvidence: ['DETALLE_COMPRA_AUSENTE', 'ENLACE_MANUAL_REQUERIDO'], blockedReasons: purchaseBlocks(p) });
      }
    }
  }
  // Count plausible exact-reference rivals even when OCR/quantity validation is
  // pending: incomplete evidence on a rival must never make another pair unique.
  const saleRivals = new Map<string, number>(), purchaseRivals = new Map<string, number>();
  for (const c of candidates) if (c.evidence.includes('REFERENCIA_ESPECIFICA_EXACTA') && c.daysBeforeSale !== null && c.daysBeforeSale >= 0 && c.daysBeforeSale <= 120) {
    const sk = JSON.stringify([c.saleId, c.saleLineKey]), pk = JSON.stringify([c.purchaseId, c.purchaseLineKey]);
    saleRivals.set(sk, (saleRivals.get(sk) ?? 0) + 1); purchaseRivals.set(pk, (purchaseRivals.get(pk) ?? 0) + 1);
  }
  for (const c of candidates) {
    const sk = JSON.stringify([c.saleId, c.saleLineKey]), pk = JSON.stringify([c.purchaseId, c.purchaseLineKey]);
    if (saleRivals.get(sk) !== 1) c.missingEvidence.push('COMPRA_UNICA_PARA_LINEA_NO_ACREDITADA');
    if (purchaseRivals.get(pk) !== 1) c.missingEvidence.push('VENTA_UNICA_GLOBAL_PARA_LINEA_NO_ACREDITADA');
    if (saleRivals.get(sk) === 1 && purchaseRivals.get(pk) === 1) c.evidence.push('UNICIDAD_BIDIRECCIONAL_GLOBAL');
    if (!c.missingEvidence.length && !c.blockedReasons.length) c.level = 'AUTO_INEQUIVOCO';
  }
  return candidates.sort((a, b) => a.saleId.localeCompare(b.saleId) || b.score - a.score || a.purchaseId.localeCompare(b.purchaseId)
    || (a.purchaseLineKey ?? '').localeCompare(b.purchaseLineKey ?? '') || (a.saleLineKey ?? '').localeCompare(b.saleLineKey ?? ''));
}
function coverage(detail: ParsedMaterialLines, allocations: MaterialAllocation[]): { pct: number | null; complete: boolean } {
  const lines = detail.lines.filter(l => l.kind === 'MATERIAL');
  if (!detail.reconciled || detail.status !== 'KNOWN' || !lines.length || detail.lines.some(l => l.kind === 'UNKNOWN')
    || lines.some(l => !l.quantity || !l.amountCents || units(l.quantity)! <= ZERO)) return { pct: null, complete: false };
  let weighted = ZERO, denominator = ZERO;
  let complete = true;
  for (const line of lines) {
    const q = units(line.quantity)!;
    const assigned = allocations.filter(a => a.saleLineKey === line.key);
    // A header/amount-only link says nothing about quantities covered.
    if (assigned.some(a => a.quantity === null) || allocations.some(a => a.saleLineKey === null)) return { pct: null, complete: false };
    const covered = assigned.reduce((s, a) => s + (units(a.quantity) ?? ZERO), ZERO);
    if (covered > q) return { pct: null, complete: false };
    complete &&= covered === q;
    const weight = BigInt(line.amountCents!);
    weighted += weight * covered * SCALE / q;
    denominator += weight * SCALE;
  }
  return { pct: percentage(weighted, denominator), complete };
}
function isInst(s: InstallationSale): boolean { return /^INST(?:26|2026)?$/.test(s.series) || /^INST(?:26|2026)\//.test(s.number); }
function isMayorista(s: InstallationSale): boolean { return s.idCliente === 1969 || s.idCliente === 1851 || s.idCliente === 1967; }
function unionSales(input: InstallationMaterialPilotInput, context: MaterialCallContext): InstallationSale[] {
  const local = assertUnique(input.sales, s => s.saleId, 'DUPLICATE_SALE');
  const global = assertUnique(input.allSales ?? [], s => s.saleId, 'DUPLICATE_GLOBAL_SALE');
  for (const [id, s] of local) {
    const other = global.get(id); if (other && context.saleFingerprint(other) !== context.saleFingerprint(s)) fail('GLOBAL_SALE_SOURCE_MISMATCH');
    global.set(id, s);
  }
  const issued = new Set<string>(), native = new Set<number>();
  for (const s of global.values()) {
    if (s.issuedId && issued.has(s.issuedId) || s.nativeId !== null && native.has(s.nativeId)) fail('DUPLICATE_SALE_IDENTITY');
    if (s.issuedId) issued.add(s.issuedId); if (s.nativeId !== null) native.add(s.nativeId);
    if (!safeInt(s.baseCents)) fail('SALE_BASE_UNKNOWN');
  }
  return [...global.values()].sort((a, b) => a.saleId.localeCompare(b.saleId));
}
/** INST positive 2026/noMayorista only. Top15 is a pilot, NOT the block total.
 * Global AUTO proof runs before slicing top15, over ALL supplied sales/decisions.
 * Manual plan always suppresses AUTO for its sale, even stale/empty plans.
 * fullMaterialCostCents and marginAfterMaterialCents exist ONLY when complete.
 */
export function buildInstallationMaterialPilot(input: InstallationMaterialPilotInput): InstallationMaterialPilot {
  if (input.year !== 2026 || input.limit !== 15) fail('PILOT_SCOPE_INVALID');
  const context = materialCallContext();
  const globalSales = unionSales(input, context), globalMap = new Map(globalSales.map(s => [s.saleId, s]));
  const purchases = assertUnique(input.purchases, p => p.id, 'DUPLICATE_PURCHASE');
  const decisions = decisionsMap(input.decisions);
  const excluded = new Set(input.excludedSaleIds ?? []);
  const mayoristaResolved = input.mayoristaExclusionsResolved === true && Array.isArray(input.excludedSaleIds);
  const eligible = input.sales.filter(s => isInst(s) && (mayoristaResolved || !isMayorista(s)) && !s.identityConflict && !excluded.has(s.saleId)
    && s.baseCents > 0 && dateDay(s.date) !== null && s.date.startsWith('2026-'))
    .slice().sort((a, b) => b.baseCents - a.baseCents || a.saleId.localeCompare(b.saleId));
  const candidates = globalCandidates(globalSales, [...purchases.values()].sort((a, b) => a.id.localeCompare(b.id)), input.decisions, input.allSales !== undefined, context);
  const manualResults = new Map<string, { valid: boolean; warning: string | null; stale: boolean }>();
  const graphRows = input.decisions.flatMap(d => d.allocations.map(allocation => ({ saleId: d.saleId, allocation })));
  let graphError: string | null = null;
  try { allocationGraph(graphRows, purchases, globalMap, context); } catch (e) { graphError = e instanceof RentabilidadError ? e.code : 'INSTALLATION_MATERIAL_GRAPH_INVALID'; }
  if (graphError) for (const c of candidates) if (c.level === 'AUTO_INEQUIVOCO') {
    c.level = 'MEDIA'; c.missingEvidence.push(graphError);
  }
  for (const d of decisions.values()) {
    const sale = globalMap.get(d.saleId);
    if (!sale) { manualResults.set(d.saleId, { valid: false, stale: true, warning: 'INSTALLATION_MATERIAL_SALE_SOURCE_UNAVAILABLE' }); continue; }
    const stale = !sourceMatches(d, sale, purchases, context);
    if (stale) { manualResults.set(d.saleId, { valid: false, stale: true, warning: 'INSTALLATION_MATERIAL_SOURCE_FINGERPRINT_STALE' }); continue; }
    if (graphError) { manualResults.set(d.saleId, { valid: false, stale: false, warning: graphError }); continue; }
    try {
      validateMaterialPlanWithContext({ sale, purchases: input.purchases, allocations: d.allocations, materialComplete: d.materialComplete,
        reason: d.reason, actorId: d.actorId, saleCostCoverage: d.saleCostCoverage, decisions: input.decisions, allSales: globalSales,
        saleFingerprint: d.saleFingerprint, purchaseFingerprints: d.purchaseFingerprints }, context);
      manualResults.set(d.saleId, { valid: true, stale: false, warning: null });
    } catch (e) { manualResults.set(d.saleId, { valid: false, stale: false, warning: e instanceof RentabilidadError ? e.code : 'INSTALLATION_MATERIAL_MANUAL_PLAN_INVALID' }); }
  }
  // One analytical allocation graph. Accepted AUTO consumes stock globally, not
  // independently for each visible sale; saved decisions retain priority.
  const autoBySale = new Map<string, MaterialAllocation[]>();
  let acceptedRows = [...graphRows];
  if (!graphError) for (const c of candidates.filter(c => c.level === 'AUTO_INEQUIVOCO')) {
    if (decisions.has(c.saleId)) continue;
    const allocation: MaterialAllocation = { purchaseId: c.purchaseId, purchaseLineKey: c.purchaseLineKey,
      saleLineKey: c.saleLineKey, amountCents: c.amountCents!, quantity: c.quantity };
    const proposed = [...acceptedRows, { saleId: c.saleId, allocation }];
    try {
      allocationGraph(proposed, purchases, globalMap, context); acceptedRows = proposed;
      autoBySale.set(c.saleId, [...(autoBySale.get(c.saleId) ?? []), allocation]);
    } catch (e) {
      c.level = 'MEDIA'; c.missingEvidence.push(e instanceof RentabilidadError ? e.code : 'GLOBAL_ALLOCATION_INVALID');
    }
  }
  const pilot15: InstallationMaterialRow[] = eligible.slice(0, 15).map(sale => {
    const decision = decisions.get(sale.saleId), validation = manualResults.get(sale.saleId);
    const lines = context.saleLines(sale);
    const warnings: string[] = [];
    if (graphError) warnings.push(graphError);
    if (validation?.warning) warnings.push(validation.warning);
    const allocations = decision ? validation?.valid ? decision.allocations.map(a => ({ ...a })) : [] : autoBySale.get(sale.saleId) ?? [];
    const knownCostCents = sumCents(allocations.map(a => a.amountCents));
    const covered = coverage(lines, allocations);
    const complete = decision ? validation?.valid === true && decision.materialComplete : covered.complete && allocations.length > 0;
    const manual = !!decision && !!validation?.valid;
    const coveragePct = complete && manual ? 100 : covered.pct;
    const basis: InstallationMaterialRow['coverageBasis'] = complete && manual ? 'DECLARADO_MANUAL'
      : coveragePct === null ? 'DESCONOCIDA' : 'CANTIDAD_PONDERADA_VALOR_LINEA';
    const status: InstallationMaterialRow['status'] = manual ? 'MANUAL' : allocations.length ? 'AUTO_INEQUIVOCO' : 'PENDIENTE';
    const { rawLines: _raw, ...saleDTO } = sale;
    const margin = complete ? integer(BigInt(sale.baseCents) - BigInt(knownCostCents)) : null;
    return { sale: saleDTO, saleFingerprint: context.saleFingerprint(sale), lines, revenueCents: sale.baseCents,
      knownCostCents, fullMaterialCostCents: complete ? knownCostCents : null, costCents: complete ? knownCostCents : null,
      marginAfterMaterialCents: margin, marginAfterMaterialPct: margin === null ? null : percentage(BigInt(margin), BigInt(sale.baseCents)),
      materialComplete: complete, status, costStatus: complete ? manual ? 'MANUAL' : 'AUTO_INEQUIVOCO' : 'PENDIENTE',
      label: manual ? complete ? 'MANUAL (Víctor) · material declarado completo' : 'MANUAL (Víctor) · material pendiente'
        : allocations.length ? 'AUTO_INEQUIVOCO · overlay analítico / no decisión guardada' : 'PENDIENTE · 0 vinculado · coste material completo desconocido',
      coveragePct, coverageBasis: basis, allocations, candidates: candidates.filter(c => c.saleId === sale.saleId), warnings: [...new Set(warnings)],
      history: decision ? { saleId: sale.saleId, version: decision.version, hash: decision.hash, recordedAt: decision.recordedAt, stale: validation?.stale ?? true } : null,
      sourceHref: sale.nativeId !== null ? `/admin/finanzas/analitica-costes?facturaIspId=${sale.nativeId}`
        : `/admin/finanzas/analitica-costes?ventaId=${encodeURIComponent(sale.issuedId ?? sale.saleId)}` };
  });
  const pilotRevenueCents = sumCents(pilot15.map(r => r.revenueCents)), knownCostCents = sumCents(pilot15.map(r => r.knownCostCents));
  const pendingCount = pilot15.filter(r => !r.materialComplete).length, allComplete = pilot15.length > 0 && pendingCount === 0;
  const references: InstallationMaterialPilot['references'] = {
    sales: globalSales.map(s => ({ saleId: s.saleId, fingerprint: context.saleFingerprint(s) })),
    purchases: [...purchases.values()].map(p => ({ purchaseId: p.id, fingerprint: context.purchaseFingerprint(p) })).sort((a, b) => a.purchaseId.localeCompare(b.purchaseId)),
    decisions: [...decisions.values()].map(d => ({ saleId: d.saleId, version: d.version, hash: d.hash })).sort((a, b) => a.saleId.localeCompare(b.saleId)), analyticalHash: '' };
  references.analyticalHash = sourceHash({ schema: INSTALLATION_MATERIAL_SCHEMA, references, excluded: [...excluded].sort(),
    pilot: pilot15.map(r => ({ saleId: r.sale.saleId, knownCostCents: r.knownCostCents, complete: r.materialComplete,
      coveragePct: r.coveragePct, allocations: r.allocations, history: r.history, warnings: r.warnings })) });
  // Aggregate coverage cannot mix unknown denominators or manual declarations
  // with documentary percentages. All-manual-complete is explicitly 100.
  let coveragePct: number | null = null;
  if (pilot15.length && pilot15.every(r => r.materialComplete)) coveragePct = 100;
  else if (pilot15.length && pilot15.every(r => r.coveragePct !== null && r.coverageBasis !== 'DECLARADO_MANUAL')) {
    const materialWeight = (r: InstallationMaterialRow) => r.lines.lines.filter(l => l.kind === 'MATERIAL').reduce((s, l) => s + BigInt(l.amountCents ?? 0), ZERO);
    const denominator = pilot15.reduce((s, r) => s + materialWeight(r), ZERO);
    const numerator = pilot15.reduce((s, r) => s + materialWeight(r) * BigInt(Math.round(r.coveragePct! * 100)), ZERO);
    coveragePct = denominator > ZERO ? Number((numerator + denominator / BigInt(2)) / denominator) / 100 : null;
  }
  return { schema: INSTALLATION_MATERIAL_SCHEMA,
    scope: { year: 2026, limit: 15, series: 'INST', noMayorista: true, readOnly: true, globalCompetitionProvided: input.allSales !== undefined,
      excludedSaleIds: [...excluded].sort(), marginBasis: 'TRAS_MATERIAL_SIN_PERSONAL', fiscalReconciled: false, companyMargin: null }, pilot15,
    totals: { allInstCount: eligible.length, allInstRevenueCents: sumCents(eligible.map(s => s.baseCents)), pilotCount: pilot15.length,
      outsidePilotCount: Math.max(0, eligible.length - pilot15.length), pilotRevenueCents, knownCostCents,
      fullMaterialCostCents: allComplete ? knownCostCents : null, costCents: allComplete ? knownCostCents : null,
      marginAfterMaterialCents: allComplete ? integer(BigInt(pilotRevenueCents) - BigInt(knownCostCents)) : null,
      pendingCount, completeCount: pilot15.length - pendingCount, coveragePct },
    recommendations: pilot15.filter(r => !r.materialComplete || r.warnings.length).map(r => ({ saleId: r.sale.saleId,
      code: r.history?.stale ? 'RECONFIRMAR_FUENTES' : r.warnings.length ? 'REVISAR_PLAN_GLOBAL' : r.lines.status === 'UNKNOWN' ? 'APORTAR_DETALLE' : 'REVISAR_MATERIAL_CON_VICTOR',
      message: r.history?.stale ? 'Fuentes cambiadas: reconfirmar el plan; no se restaura AUTO ni se aplica coste antiguo.'
        : 'Material pendiente: revisar referencias, cantidades y compras; declarar completo sólo con revisión explícita de Víctor.' })),
    references, notes: [
      'Piloto top15 INST positivas 2026 noMayorista; NO total del bloque ni margen global de empresa. Proyectos fuera de INST no se agregan.',
      'Base imponible sin IVA; margen TRAS MATERIAL exclusivamente. Mano de obra y personal siguen fuera y pendientes.',
      'knownCostCents conserva fragmentos validados; coste completo y margen null mientras no haya completitud material.',
      'Cobertura documental: fracción de cantidades de líneas materiales ponderada por valor base de dichas líneas. Nunca coste/ingreso. Detalle desconocido: null.',
      'DECLARADO_MANUAL = 100% por declaración explícita de Víctor; no deducido por asignar el 100% de una compra.',
      'AUTO_INEQUIVOCO es overlay analítico determinista, no factura modificada ni decisión guardada; manual sustituye AUTO, nunca suma.',
      '0..60 días ventana principal; 61..120 días sólo candidatos manuales. Recurrencias/servicios y coincidencias de nombres no prueban material.',
      ...(input.allSales === undefined ? ['AUTO bloqueado: no se ha aportado universo completo allSales.'] : []),
    ] };
}
