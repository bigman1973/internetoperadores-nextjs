import { IP_AIRE_CLASSIFICATION_POLICY } from './classification-ip-aire';
import type { DocumentaryAllocation, DocumentaryPlan, DocumentaryPool } from './documentary-projection';
export type { DocumentaryPlan } from './documentary-projection';

/** Víctor, 16/12/2026 17:30. Own November report after billed/reconciliation, before annual.
 * Proposal only: no IO or mutation. All whole-source replacements occur on the first
 * pool; the executor withdraws every exact old placement, then emits six fragments
 * of five invoices. PBX is deliberately outside this declaration's replacement.
 */
export const AIRE_REAL_TARIFFS = Object.freeze({
  canario: Object.freeze([
    'CANARIO 3', 'CANARIO 5', 'CANARIO 7', 'CANARIO 10', 'CANARIO 10 2021',
    'CANARIO 15', 'CANARIO 16', 'CANARIO 20', 'CANARIO 25', 'CANARIO 40',
    'CANARIO 50', 'CANARIO 60', 'CANARIO 80', 'CANARIO 90', 'CANARIO 100',
    'CANARIO 160', 'CANARIO ILIMITADO', 'CANARIO INTERNACIONAL',
    'CANARIO SILVER MOVISTAR', 'CANARIO SÓLO VOZ', 'CANARIO VOZ',
  ]),
  fibre: Object.freeze(['AN- FIBRA 300', 'AN-FIBRA 300', 'AN-FIBRA 600']),
});
export const AIRE_REAL_DECLARATION = Object.freeze({
  month: '2026-11', provider: 'Aire Networks',
  estimateSource: 'estimacion:2026-11:aire networks:referencia', estimateCents: 302783,
  totalCents: 323771, pbxCents: 18403, replacementCents: 305368, groupDeltaCents: 2585,
  ipCents: 17239, ipAssignedCents: 14366, ipStructureCents: 2873, mobileCents: 214989,
  ftthCents: 25670, ionCents: 6370, satCents: 25000, circuitCents: 16100,
});
type Row = Record<string, any>;
type Fragment = 'ip' | 'mobile' | 'ftth' | 'ion' | 'sat' | 'circuit';
const D = AIRE_REAL_DECLARATION;
const INVOICES: Readonly<Record<Fragment, string>> = Object.freeze({
  ip: 'FA 2026/0098594', mobile: 'FA 2026/0098594', ftth: '2026T1-133315',
  ion: 'FA 2026/0093707', sat: 'FA 2026/0093559', circuit: 'FA 2026/0093786',
});
const FRAGMENTS: readonly Fragment[] = ['ip', 'mobile', 'ftth', 'ion', 'sat', 'circuit'];
const IP_CODES = [...IP_AIRE_CLASSIFICATION_POLICY.contractCodes].sort();
const ZERO = BigInt(0);
const own = (r: Row, key: string): boolean => Object.prototype.hasOwnProperty.call(r, key);
const lexical = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const sourceFor = (fragment: Fragment): string => `DECLARACION_DOCUMENTADA_VICTOR:20261216T1730:AIRE_REAL:2026-11:${fragment}`;
function fail(code: string): never { throw new Error(code); }
function rows(value: unknown, label: string): Row[] {
  if (!Array.isArray(value) || value.some(r => !r || typeof r !== 'object' || Array.isArray(r))) fail(`INVALID_${label}`);
  return value as Row[];
}
function income(row: Row): number | null {
  const value = own(row, 'rawIncome') ? row.rawIncome : row.income;
  return row.incomePending || typeof value !== 'number' || !Number.isFinite(value) ? null : value;
}
/** Preserve positive sub-cent revenue and scientific notation as decimal integers. */
function decimal(value: number): { units: bigint; scale: number } {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { units, scale };
}
function exactCents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('UNKNOWN_SOURCE_AMOUNT');
  const n = decimal(value), units = n.scale <= 2 ? n.units * BigInt(10) ** BigInt(2 - n.scale) : n.units;
  const divisor = n.scale <= 2 ? BigInt(1) : BigInt(10) ** BigInt(n.scale - 2);
  if (units % divisor !== ZERO || !Number.isSafeInteger(Number(units / divisor))) fail('SOURCE_NOT_EXACT_CENTS');
  return Number(units / divisor);
}
function apportion(total: number, census: Row[], label: string): DocumentaryAllocation[] {
  if (!census.length) fail(`CENSUS_REQUIRED:${label}`);
  const unknown = census.filter(r => income(r) === null).map(r => r.contractCode).sort();
  if (unknown.length) fail(`INCOME_REQUIRED:${label}:${unknown.join(',')}`);
  const values = census.map(r => ({ code: r.contractCode as string, value: decimal(Math.max(0, income(r)!)) })).sort((a, b) => lexical(a.code, b.code));
  const scale = Math.max(...values.map(v => v.value.scale));
  const weighted = values.map(v => ({ code: v.code, weight: v.value.units * BigInt(10) ** BigInt(scale - v.value.scale) }));
  const denominator = weighted.reduce((n, v) => n + v.weight, ZERO);
  if (denominator === ZERO) fail(`POSITIVE_INCOME_REQUIRED:${label}`);
  const shares = weighted.map(v => {
    const numerator = BigInt(total) * v.weight;
    return { contractCode: v.code, amountCents: Number(numerator / denominator), remainder: numerator % denominator };
  });
  const left = total - shares.reduce((n, v) => n + v.amountCents, 0);
  const ranked = [...shares].sort((a, b) => a.remainder === b.remainder ? lexical(a.contractCode, b.contractCode) : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < left; i += 1) ranked[i].amountCents += 1;
  return shares.map(({ contractCode, amountCents }) => ({ contractCode, amountCents }));
}
function indexContracts(report: Row): Map<string, Row> {
  const lists: Map<string, Row>[] = [];
  const add = (list: Row[], index: Map<string, Row>, client?: string): void => {
    for (const row of list) {
      if (typeof row.contractCode !== 'string' || !/^\d+$/.test(row.contractCode)) fail('NON_EXACT_CONTRACT_CODE');
      if (row.codigoContratoIsp != null && row.codigoContratoIsp !== row.contractCode) fail(`CONFLICTING_CONTRACT_CODE:${row.contractCode}`);
      if (index.has(row.contractCode)) fail(`DUPLICATE_CONTRACT:${row.contractCode}`);
      if (client !== undefined && row.clientCode !== undefined && row.clientCode !== client) fail('CLIENT_MISMATCH');
      index.set(row.contractCode, row);
    }
  };
  if (report.contracts !== undefined) { const map = new Map<string, Row>(); add(rows(report.contracts, 'CONTRACTS'), map); lists.push(map); }
  if (report.clients !== undefined) {
    const map = new Map<string, Row>();
    for (const c of rows(report.clients, 'CLIENTS')) add(rows(c.contracts ?? [], 'CLIENT_CONTRACTS'), map, c.clientCode);
    lists.push(map);
  }
  if (!lists.length) fail('CENSUS_REQUIRED:CONTRACTS');
  if (lists.length > 1) {
    for (const [code, a] of lists[0]) {
      const b = lists[1].get(code);
      if (!b || ['product', 'provider', 'tariff', 'clientCode'].some(k => a[k] !== b[k]) || income(a) !== income(b)
        || JSON.stringify(a.costSources ?? []) !== JSON.stringify(b.costSources ?? [])) fail(`CONTRADICTORY_CENSUS:${code}`);
    }
    if (lists[0].size !== lists[1].size) fail('CONTRADICTORY_CENSUS');
  }
  return lists[0];
}
function exactTariffCensus(contracts: Map<string, Row>, tariffs: readonly string[], label: string): Row[] {
  const selected = [...contracts.values()].filter(r => tariffs.includes(r.tariff) && r.product === D.provider && r.provider === D.provider);
  if (!selected.length) fail(`CENSUS_REQUIRED:${label}`);
  return selected;
}
function som(contracts: Map<string, Row>, code: string, tariff: string): Row {
  const row = contracts.get(code);
  if (!row || row.product !== D.provider || row.provider !== D.provider || row.tariff !== tariff) fail(`SOM_CENSUS_REQUIRED:${code}`);
  return row;
}
function replacementKeys(report: Row, products: Row[], contracts: Map<string, Row>): string[] {
  const entries = products.flatMap(p => rows(p.sources ?? [], 'PRODUCT_SOURCES').map(s => ({ product: p.product, source: s })));
  const matches = entries.filter(e => e.source.source === D.estimateSource);
  if (matches.length !== 1) fail(`NATIVE_SOURCE_REQUIRED:${D.estimateSource}:unique=${matches.length}`);
  const native = matches[0];
  if (native.product !== D.provider || native.source.provider !== D.provider || native.source.status !== 'ESTIMADO'
    || exactCents(native.source.amount) !== D.estimateCents || native.source.sourceId != null
    || native.source.sourceMonth != null && native.source.sourceMonth !== D.month) fail('NATIVE_SOURCE_IDENTITY_MISMATCH');
  const keys: string[] = [D.estimateSource];
  const descriptors = rows(report.nativeSourceData?.purchaseDescriptors ?? [], 'PURCHASE_DESCRIPTORS');
  const invoiceFor = (s: Row): string | undefined => {
    const docs = descriptors.filter(d => d.id === s.sourceId);
    if (s.sourceId != null && docs.length > 1) fail('AMBIGUOUS_DOCUMENT_IDENTITY');
    if (docs.length && (docs[0].provider !== s.provider || s.invoiceNumber != null && s.invoiceNumber !== docs[0].number)) fail('DOCUMENT_IDENTITY_CONFLICT');
    return s.invoiceNumber ?? docs[0]?.number;
  };
  const totals: Record<string, number> = {
    [INVOICES.mobile]: 232228, [INVOICES.ftth]: D.ftthCents, [INVOICES.ion]: D.ionCents,
    [INVOICES.sat]: D.satCents, [INVOICES.circuit]: D.circuitCents,
  };
  const real = new Map<string, Row[]>();
  const oldIp = 'DECLARACION_DOCUMENTADA_VICTOR:20261216:FA_2026_0098594:IP_ESTATICA';
  for (const { product, source: s } of entries) {
    if (FRAGMENTS.some(f => s.source === sourceFor(f))) fail(`PREEXISTING_REAL_COLLISION:${s.source}:restore-own-native-basis`);
    if (s.source === oldIp) {
      if (product !== D.provider || s.provider !== D.provider || s.status !== 'REAL' || exactCents(s.amount) !== D.ipCents
        || s.invoiceNumber !== INVOICES.ip || s.sourceId != null) fail('PREEXISTING_IP_IDENTITY_MISMATCH');
      const list = real.get(INVOICES.ip) ?? []; list.push(s); real.set(INVOICES.ip, list); continue;
    }
    if (s.provider !== D.provider) continue;
    const number = invoiceFor(s);
    if (!number || !own(totals, number)) continue; // PBX, credits and unrelated invoices remain untouched.
    if (product !== D.provider || s.status !== 'REAL' || typeof s.sourceId !== 'string' || !s.sourceId
      || typeof s.source !== 'string' || !s.source.startsWith(`factura:${s.sourceId}:linea:`)
      || !/^(0|[1-9]\d*)$/.test(s.source.slice(`factura:${s.sourceId}:linea:`.length))
      || s.sourceMonth != null && s.sourceMonth !== D.month) fail(`PREEXISTING_REAL_IDENTITY_MISMATCH:${number}`);
    const list = real.get(number) ?? []; list.push(s); real.set(number, list);
  }
  for (const [number, sources] of real) {
    if (new Set(sources.map(s => s.source)).size !== sources.length) fail(`AMBIGUOUS_REAL_SOURCE:${number}`);
    const total = sources.reduce((n, s) => n + exactCents(s.amount), 0);
    const ipOnly = number === INVOICES.ip && sources.length === 1 && total === D.ipCents
      && (sources[0].source === oldIp || sources[0].description === 'IP estática');
    if (total !== totals[number] && !ipOnly) fail(`PREEXISTING_REAL_SCOPE_MISMATCH:${number}:${total}`);
    keys.push(...sources.map(s => s.source));
  }
  for (const key of keys) {
    const entriesForKey = entries.filter(e => e.source.source === key);
    if (entriesForKey.length !== 1) fail(`AMBIGUOUS_REPLACEMENT_SOURCE:${key}`);
    const s = entriesForKey[0].source;
    for (const row of contracts.values()) {
      const placements = rows(row.costSources ?? [], 'COST_SOURCES').filter(v => v.source === key);
      if (placements.length > 1 || placements.some(v => v.provider !== s.provider || v.status !== s.status
        || (v.sourceId ?? null) !== (s.sourceId ?? null))) fail(`PLACEMENT_IDENTITY_MISMATCH:${row.contractCode}:${key}`);
      placements.forEach(v => exactCents(v.amount));
    }
  }
  // Orphan documentary fragments are collisions too, even without a product source.
  for (const row of contracts.values()) for (const s of rows(row.costSources ?? [], 'COST_SOURCES')) {
    if (FRAGMENTS.some(f => s.source === sourceFor(f)) || s.source === oldIp && !keys.includes(oldIp)) fail(`ORPHAN_REAL_COLLISION:${s.source}`);
    if (s.provider === D.provider && own(totals, invoiceFor(s) ?? '') && !keys.includes(s.source)) fail(`UNPROVEN_REAL_PLACEMENT:${s.source}`);
  }
  return keys;
}

/** Fail closed: any unresolved required census/source yields no partial financial pools.
 * Unknown income never becomes zero or contracted income. Known zero/negative weights
 * receive zero cents without claiming a free supplier service. The optional 5220 zero
 * is emitted only for an existing exact SERVICES VARIOS Aire contract.
 */
export function buildPlan(report: Record<string, any>): DocumentaryPlan {
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('DOCUMENTARY_AIRE_REAL_INVALID_REPORT');
  const month = report.period ?? report.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)
    || report.period !== undefined && report.month !== undefined && report.period !== report.month) throw new Error('DOCUMENTARY_AIRE_REAL_INVALID_MONTH');
  const plan: DocumentaryPlan = { id: 'aire-real', month, pools: [], notes: [], pending: [] };
  if (month !== D.month) { plan.notes.push('NOOP: autorización exclusiva de 2026-11, sin extrapolación mensual o anual.'); return plan; }
  plan.notes.push(
    'Declaración autoritativa de Víctor 16/12/2026 17:30: total Aire 323771c; PBX 18403c queda intacto bajo aire-pbx.',
    'Sustitución completa UNA VEZ de estimacion:2026-11:aire networks:referencia (302783c) por 305368c REAL: delta de grupo +2585c, no conservación presupuestaria.',
    'IP 17239c = 14366c para exactamente 20 códigos classification-ip-aire + 2873c estructura «IP sin asignar». Las cuatro IP incluidas no crean importe adicional; no se recalcula 7,18 × 4.',
    'Móvil restante 214989c: ingreso real repartido vigente positivo; rawIncome si existe, en su ausencia income. FTTH e ION comparten exclusivamente el censo de tarifas AN-FIBRA exactas.',
    'Fuentes de declaración únicas e invoiceNumber reales, sin inventar invoiceId/sourceId. Sólo el primer pool retira fuentes exactas completas; sin residual estimado, ni wildcard de proveedor.',
    '1025: excepción informativa preservada de otro plan; no es destinatario ni bloqueo de Aire real.',
  );
  try {
    if (report.mode !== undefined && report.mode !== 'real' || report.contractedBasis || report.documentaryProjectionBase
      || report.controls?.runtimePresentation || report.controls?.annualServices || report.controls?.annualServicesFinancial
      || report.annualServicesProjectionBase) fail('OWN_MONTH_BEFORE_ANNUAL_REQUIRED');
    const contracts = indexContracts(report);
    const products = rows(report.products, 'PRODUCTS');
    if (products.filter(p => p.product === D.provider).length !== 1) fail('AIRE_PRODUCT_REQUIRED');
    const ip = IP_CODES.map(code => {
      const row = contracts.get(code);
      if (!row || row.product !== D.provider) fail(`IP_CENSUS_REQUIRED:${code}:exactly-20`);
      return row;
    });
    const mobile = exactTariffCensus(contracts, AIRE_REAL_TARIFFS.canario, 'CANARIO');
    const fibre = exactTariffCensus(contracts, AIRE_REAL_TARIFFS.fibre, 'AN-FIBRA');
    som(contracts, '5754', 'AN-DATA PRO 500GB'); som(contracts, '5218', 'SERVICIOS VARIOS');
    if (contracts.has('5220')) som(contracts, '5220', 'SERVICIOS VARIOS');
    const allocations: Record<Fragment, DocumentaryAllocation[]> = {
      ip: [...apportion(D.ipAssignedCents, ip, 'IP-20'), { structureLabel: 'IP sin asignar', amountCents: D.ipStructureCents }],
      mobile: apportion(D.mobileCents, mobile, 'CANARIO'), ftth: apportion(D.ftthCents, fibre, 'AN-FIBRA'),
      ion: apportion(D.ionCents, fibre, 'AN-FIBRA'), sat: [{ contractCode: '5754', amountCents: D.satCents }],
      circuit: [{ contractCode: '5218', amountCents: D.circuitCents }, ...(contracts.has('5220') ? [{ contractCode: '5220', amountCents: 0 }] : [])],
    };
    const replacements = replacementKeys(report, products, contracts);
    const amounts: Record<Fragment, number> = { ip: D.ipCents, mobile: D.mobileCents, ftth: D.ftthCents, ion: D.ionCents, sat: D.satCents, circuit: D.circuitCents };
    const descriptions: Record<Fragment, string> = {
      ip: 'IP estática: 14366c clientes y 2873c IP sin asignar, cuatro IP incluidas.',
      mobile: 'Resto móvil de FA 2026/0098594: real repartido Canario de 214989c por ingreso real vigente positivo.',
      ftth: 'FTTH 2026T1-133315: 25670c, censo exacto AN-FIBRA.', ion: 'ION FA 2026/0093707: 6370c, mismo censo exacto AN-FIBRA.',
      sat: 'AireSAT FA 2026/0093559: 25000c a 5754.', circuit: 'Circuito ADE-GPON+/29 FA 2026/0093786: 16100c a 5218; 5220 incluido a coste adicional cero.',
    };
    plan.pools = FRAGMENTS.map((fragment, i): DocumentaryPool => ({
      key: `documentary:aire-real:2026-11:${fragment}`, provider: D.provider, amountCents: amounts[fragment], status: 'REAL',
      source: sourceFor(fragment), invoiceNumber: INVOICES[fragment], sourceMonth: D.month,
      description: `Declaración documentada de Víctor 16/12 17:30. ${descriptions[fragment]}`,
      allocations: allocations[fragment], replaceSourceKeys: i === 0 ? replacements : [],
    }));
    plan.notes.push(`Censo exacto observado: IP=${ip.length}; Canario=${mobile.length}; AN-FIBRA=${fibre.length}. Ingresos subcéntimo conservados; desempate largest remainder por código literal.`);
    if (replacements.length > 1) plan.notes.push('Hay fuentes REAL previas con identidad y alcance exactos confirmados: se retiran una vez además del estimado. El delta efectivo del ejecutor descuenta sus presupuestos nativos; +2585c corresponde a la base sin esos reales previos.');
  } catch (error) {
    plan.pools = [];
    plan.pending.push(`AIRE_REAL_PENDING:${(error as Error).message}; no aplicar una sustitución parcial.`);
  }
  return plan;
}
