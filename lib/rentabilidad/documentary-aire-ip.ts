import { IP_AIRE_CLASSIFICATION_POLICY } from './classification-ip-aire';

export type DocumentaryPlan = {
  id: string;
  month: string;
  pools: Array<{
    key: string;
    provider: string;
    amountCents: number;
    status: 'REAL' | 'ESTIMADO';
    source: string;
    sourceId?: string;
    invoiceNumber?: string;
    sourceMonth?: string;
    description: string;
    allocations: Array<{ contractCode?: string; structureLabel?: string; amountCents: number }>;
    replaceSourceKeys: string[];
    replaceProviderOnContractCodes?: string[];
  }>;
  notes: string[];
  pending: string[];
};

type Row = Record<string, any>;
const MONTH = IP_AIRE_CLASSIFICATION_POLICY.scope.authorizedMonth;
const PROVIDER = 'Aire Networks';
const INVOICE = 'FA 2026/0098594';
const AMOUNT = 17239;
const DECLARATION = 'DECLARACION_DOCUMENTADA_VICTOR:20261216:FA_2026_0098594:IP_ESTATICA';
const POOL = 'documentary:aire-ip:2026-11:FA-2026-0098594:ip-estatica';
const GLOBAL_ESTIMATE = 'estimacion:2026-11:aire networks:referencia';
const CODES = [...IP_AIRE_CLASSIFICATION_POLICY.contractCodes].sort();
const own = (r: Row, k: string): boolean => Object.prototype.hasOwnProperty.call(r, k);
const compareCode = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

function fail(code: string): never { throw new Error(`DOCUMENTARY_AIRE_IP_${code}`); }
function rows(value: unknown, field: string): Row[] {
  if (!Array.isArray(value) || value.some(r => !r || typeof r !== 'object' || Array.isArray(r))) fail(`INVALID_${field}`);
  return value as Row[];
}
function income(row: Row): number | null {
  const value = own(row, 'rawIncome') ? row.rawIncome : row.income;
  return row.incomePending || typeof value !== 'number' || !Number.isFinite(value) ? null : value;
}
function selectedCode(row: Row): string | undefined {
  const aliases = [row.contractCode, row.codigoContratoIsp].filter(v => v !== undefined && v !== null);
  if (!aliases.some(v => typeof v === 'string' && CODES.includes(v))) return undefined;
  if (aliases.some(v => typeof v !== 'string') || new Set(aliases).size !== 1) fail('CONFLICTING_CONTRACT_CODE');
  return aliases[0];
}
function indexContracts(report: Row): Map<string, Row> {
  const lists: Map<string, Row>[] = [];
  const read = (list: Row[], index: Map<string, Row>, clientCode?: string): void => {
    for (const row of list) {
      const code = selectedCode(row);
      if (!code) continue;
      if (index.has(code)) fail('DUPLICATE_CONTRACT');
      if (clientCode !== undefined && row.clientCode !== undefined && row.clientCode !== clientCode) fail('CLIENT_MISMATCH');
      index.set(code, row);
    }
  };
  if (report.contracts !== undefined) {
    const index = new Map<string, Row>();
    read(rows(report.contracts, 'CONTRACTS'), index);
    lists.push(index);
  }
  if (report.clients !== undefined) {
    const index = new Map<string, Row>();
    for (const client of rows(report.clients, 'CLIENTS')) {
      read(rows(client.contracts ?? [], 'CLIENT_CONTRACTS'), index, client.clientCode);
    }
    lists.push(index);
  }
  if (lists.length > 1) {
    for (const code of CODES) {
      const a = lists[0].get(code), b = lists[1].get(code);
      if (!!a !== !!b || a && b && (income(a) !== income(b) || a.clientCode !== b.clientCode || a.product !== b.product)) fail('CONTRADICTORY_CENSUS');
    }
  }
  return lists[0] ?? new Map<string, Row>();
}

/** Decimal weights retain sub-cent revenue. BigInt constructors support ES2017 targets. */
function decimal(value: number): { units: bigint; scale: number } {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { units, scale };
}
function distribute(index: Map<string, Row>): DocumentaryPlan['pools'][number]['allocations'] | null {
  const values = CODES.map(code => ({ code, value: decimal(Math.max(0, income(index.get(code)!)!)) }));
  const scale = Math.max(...values.map(v => v.value.scale));
  const weighted = values.map(v => ({ code: v.code, weight: v.value.units * BigInt(10) ** BigInt(scale - v.value.scale) }));
  const denominator = weighted.reduce((sum, v) => sum + v.weight, BigInt(0));
  if (denominator === BigInt(0)) return null;
  const shares = weighted.map(v => {
    const numerator = BigInt(AMOUNT) * v.weight;
    return { contractCode: v.code, amountCents: Number(numerator / denominator), remainder: numerator % denominator };
  });
  const left = AMOUNT - shares.reduce((sum, v) => sum + v.amountCents, 0);
  const ranked = [...shares].sort((a, b) => a.remainder === b.remainder ? compareCode(a.contractCode, b.contractCode) : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < left; i += 1) ranked[i].amountCents += 1;
  return shares.map(({ contractCode, amountCents }) => ({ contractCode, amountCents }));
}
function sourceCents(source: Row): number | null {
  const amount = source.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
  const value = Math.round(amount * 100);
  return Number.isSafeInteger(value) && Math.abs(amount * 100 - value) < 0.000001 ? value : null;
}
function sources(report: Row, contracts: Map<string, Row>): Row[] {
  const found: Row[] = [];
  for (const product of rows(report.products ?? [], 'PRODUCTS')) {
    for (const source of rows(product.sources ?? [], 'PRODUCT_SOURCES')) {
      if (product.product === PROVIDER || source.provider === PROVIDER || source.source === DECLARATION) found.push(source);
    }
  }
  // Contract fragments establish collision/scope, never the whole invoice total.
  for (const row of contracts.values()) {
    for (const source of rows(row.costSources ?? [], 'COST_SOURCES')) {
      if (source.provider === PROVIDER || source.source === DECLARATION) found.push(source);
    }
  }
  return found;
}

/**
 * Pure proposal only: never mutates, applies financials, calls IO, or promotes the
 * provider's global estimate. Caller must resolve SPLIT_REQUIRED/ambiguous pending
 * entries before applying a pool; adding this proposal to all mobile cost is unsafe.
 * Optional nativeSourceData.purchaseDescriptors uses the existing capture shape.
 * Only an exact documentary IP line, not a coincident invoice total, is reusable.
 */
export function buildPlan(report: Record<string, any>): DocumentaryPlan {
  if (!report || typeof report !== 'object' || Array.isArray(report)) fail('INVALID_REPORT');
  const month = report.period ?? report.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) fail('INVALID_MONTH');
  if (report.period !== undefined && report.month !== undefined && report.period !== report.month) fail('CONTRADICTORY_MONTH');
  const plan: DocumentaryPlan = { id: 'aire-ip', month, pools: [], notes: [], pending: [] };
  if (month !== MONTH) {
    plan.notes.push('NOOP: autorización limitada a 2026-11; no se extrapola a otros meses ni al anual.');
    return plan;
  }
  plan.notes.push(
    'Importe autoritativo declarado por Víctor: 17239 céntimos para IP estática; 11×4 + 13×9,876 es contexto, no una recomputación del total autorizado.',
    'Se reparte sobre el ingreso vigente positivo (rawIncome si existe, si no income). Ingreso cero/negativo recibe peso cero; no acredita gratuidad ni coste proveedor cero.',
    'Este plan no reclasifica productos, no modifica el informe, no añade IVA y no usa ISR.',
  );
  plan.pending.push('EXTRA_4_IP: cuatro IP adicionales del rango 16–40 para estructura; importe exacto pendiente de respuesta del usuario. No se crea pool ni importe cero.');
  const contracts = indexContracts(report);
  const missing = CODES.filter(code => !contracts.has(code));
  if (missing.length || contracts.size !== 20) {
    plan.pending.push(`CENSUS_REQUIRED: deben existir exactamente los 20 códigos de classification-ip-aire; faltan ${missing.join(',')}.`);
    return plan;
  }
  const unknown = CODES.filter(code => income(contracts.get(code)!) === null);
  if (unknown.length) {
    plan.pending.push(`INCOME_REQUIRED: ingreso vigente finito y conocido para ${unknown.join(',')}; no se sustituye por contratado ni por cero.`);
    return plan;
  }
  const allocations = distribute(contracts);
  if (!allocations) {
    plan.pending.push('POSITIVE_INCOME_REQUIRED: no existe denominador positivo; no se fabrica coste cero ni reparto igualitario.');
    return plan;
  }
  const candidates = sources(report, contracts);
  const productSources = rows(report.products ?? [], 'PRODUCTS').flatMap(p => rows(p.sources ?? [], 'PRODUCT_SOURCES'));
  const docs = report.nativeSourceData?.purchaseDescriptors === undefined ? [] : rows(report.nativeSourceData.purchaseDescriptors, 'PURCHASE_DESCRIPTORS');
  const exactDocs = docs.filter(d => d.provider === PROVIDER && d.number === INVOICE);
  const exactLines = productSources.filter(s => {
    if (s.provider !== PROVIDER || s.status !== 'REAL' || sourceCents(s) !== AMOUNT || typeof s.sourceId !== 'string') return false;
    const prefix = `factura:${s.sourceId}:linea:`;
    if (typeof s.source !== 'string' || !s.source.startsWith(prefix)) return false;
    const ordinal = s.source.slice(prefix.length);
    if (!/^(0|[1-9]\d*)$/.test(ordinal)) return false;
    const matchingDocs = exactDocs.filter(d => d.id === s.sourceId);
    if (matchingDocs.length !== 1) return false;
    const line = matchingDocs[0].lineDescriptors?.[Number(ordinal)];
    return line?.descripcion === 'IP estática' && sourceCents({ amount: line.importeNeto }) === AMOUNT;
  });
  const previous = productSources.filter(s => s.source === DECLARATION);
  let source = DECLARATION, sourceId: string | undefined;
  const replaceSourceKeys: string[] = [];
  if (exactLines.length === 1 && exactDocs.length === 1 && previous.length === 0) {
    source = exactLines[0].source;
    sourceId = exactLines[0].sourceId;
    replaceSourceKeys.push(source);
    plan.notes.push(`Documento y línea IP exactos verificados: ${source}; se redistribuye su importe, no se vuelve a sumar la factura móvil.`);
  } else {
    plan.notes.push('Fuente: declaración documentada de Víctor; no hay línea IP exacta verificable de FA 2026/0098594 en los datos aportados. invoiceNumber es la referencia declarada, no un ID de factura hallada.');
    if (exactDocs.length > 1 || exactLines.length > 1 || exactLines.length && previous.length) {
      plan.pending.push('AMBIGUOUS_DOCUMENT: más de una identidad documental/declarada; resolver antes de aplicar.');
    }
    if (exactDocs.length) plan.pending.push('DOCUMENT_LINE_REQUIRED: factura declarada presente, pero falta una única línea IP de 17239 céntimos con identidad y alcance exactos. No usar el total móvil.');
    if (previous.length === 1 && previous[0].provider === PROVIDER && previous[0].status === 'REAL' && sourceCents(previous[0]) === AMOUNT) {
      replaceSourceKeys.push(DECLARATION);
    } else if (previous.length || candidates.some(s => s.source === DECLARATION)) {
      plan.pending.push(`DECLARATION_COLLISION: ${DECLARATION}; falta un pool único de 17239 céntimos con status REAL. No sumar otro.`);
    }
  }
  const unresolved = new Set<string>();
  for (const s of candidates) {
    if (replaceSourceKeys.includes(s.source)) continue;
    if (s.source === GLOBAL_ESTIMATE || s.status === 'ESTIMADO' || s.invoiceNumber === INVOICE || exactDocs.some(d => d.id === s.sourceId)) {
      const identity = typeof s.source === 'string' && s.source ? s.source : `sourceId=${s.sourceId ?? 'ausente'}`;
      if (unresolved.has(identity)) continue;
      unresolved.add(identity);
      plan.pending.push(`SPLIT_REQUIRED: ${identity}; importe observado=${sourceCents(s) ?? 'desconocido'}c, status=${s.status ?? 'desconocido'}. Falta separar el alcance IP/móvil y los fragmentos originales; no borrar proveedor ni sumar 17239c sobre el total actual. Mantener pendiente el resto estimado.`);
    }
  }
  plan.pools.push({
    key: POOL, provider: PROVIDER, amountCents: AMOUNT, status: 'REAL', source,
    ...(sourceId ? { sourceId } : {}), invoiceNumber: INVOICE,
    description: sourceId ? 'IP estática: línea documental exacta, redistribución de 172,39 EUR.' : 'IP estática: declaración documentada de Víctor de 172,39 EUR; factura móvil citada, línea exacta no disponible.',
    allocations, replaceSourceKeys,
  });
  return plan;
}
