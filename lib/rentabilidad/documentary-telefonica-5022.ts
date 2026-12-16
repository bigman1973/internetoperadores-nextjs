/** Plan documental local: sin IO, mutaciones, ejecución financiera ni fuentes inventadas. */
export type DocumentaryStatus = 'REAL' | 'ESTIMADO';
export type DocumentaryPlan = {
  id: string;
  month: string;
  pools: Array<{
    key: string;
    provider: string;
    amountCents: number;
    status: DocumentaryStatus;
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
const ID = 'telefonica-5022';
const MONTH = '2026-11';
const PROVIDER = 'Telefónica de España';
const DOCUMENT = 'declaracion:Victor:20261216:telefonica-5022:2026-11';
const FIBERS = ['973280500', '973500477'];
const TOTAL = 6172;
const ZERO = BigInt(0);
const ONE = BigInt(1);
const own = (v: Row, key: string) => Object.prototype.hasOwnProperty.call(v, key);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function fail(code: string): never { throw new Error(`DOCUMENTARY_TELEFONICA_5022_${code}`); }
function rows(value: unknown): Row[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(v => !v || typeof v !== 'object' || Array.isArray(v))) fail('INVALID_ROWS');
  return value;
}
function decimal(value: unknown): { units: bigint; scale: number } {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('INVALID_AMOUNT');
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { units, scale };
}
function cents(value: unknown): number {
  const d = decimal(value);
  const divisor = d.scale > 2 ? BigInt(10) ** BigInt(d.scale - 2) : ONE;
  // Source totals must already be integral cents. Never silently round a budget.
  if (d.scale > 2 && d.units % divisor !== ZERO) fail('FRACTIONAL_SOURCE_CENTS');
  const result = Number(d.scale > 2 ? d.units / divisor : d.units * BigInt(10) ** BigInt(2 - d.scale));
  if (!Number.isSafeInteger(result)) fail('UNSAFE_AMOUNT');
  return result;
}

/** Largest remainder over exact positive current-income decimals; ASCII code tie-break.
 * Signed budgets (including credits) conserve cents. Nonpositive weights are excluded.
 * Exported for isolated arithmetic tests; it does not authorise a source or a census.
 */
export function allocateTelefonica5022Cents(
  amountCents: number,
  census: Array<{ contractCode: string; income: number }>,
): Array<{ contractCode: string; amountCents: number }> {
  if (!Number.isSafeInteger(amountCents)) fail('UNSAFE_AMOUNT');
  const seen = new Set<string>();
  const weights = census.map(row => {
    if (typeof row.contractCode !== 'string' || !/^[0-9]+$/.test(row.contractCode)
      || seen.has(row.contractCode)) fail('INVALID_CENSUS');
    seen.add(row.contractCode);
    return { contractCode: row.contractCode, ...decimal(row.income) };
  }).filter(row => row.units > ZERO).sort((a, b) => compare(a.contractCode, b.contractCode));
  if (!weights.length) fail('NO_POSITIVE_CURRENT_INCOME');
  const scale = Math.max(...weights.map(row => row.scale));
  const normalized = weights.map(row => ({ ...row, weight: row.units * BigInt(10) ** BigInt(scale - row.scale) }));
  const denominator = normalized.reduce((sum, row) => sum + row.weight, ZERO);
  const negative = amountCents < 0;
  const budget = BigInt(amountCents) * (negative ? -ONE : ONE);
  const portions = normalized.map(row => ({ contractCode: row.contractCode,
    units: budget * row.weight / denominator, remainder: budget * row.weight % denominator }));
  const remainder = Number(budget - portions.reduce((sum, row) => sum + row.units, ZERO));
  const ranked = [...portions].sort((a, b) => a.remainder === b.remainder
    ? compare(a.contractCode, b.contractCode) : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < remainder; i += 1) ranked[i].units += ONE;
  return portions.map(row => ({ contractCode: row.contractCode,
    amountCents: row.units === ZERO ? 0 : Number(row.units) * (negative ? -1 : 1) }));
}

function contractIndex(report: Row): Map<string, Row> {
  const index = new Map<string, Row>();
  const mirrors = ['clientCode', 'product', 'active', 'incomePending', 'income', 'rawIncome', 'contractedIncome', 'rawContractedIncome'];
  const visit = (values: Row[], parent?: string) => {
    const seen = new Set<string>();
    for (const row of values) {
      const code = row.contractCode;
      if (typeof code !== 'string' || !/^[0-9]+$/.test(code) || seen.has(code)) fail('INVALID_CENSUS');
      seen.add(code);
      if (typeof row.clientCode !== 'string' || !row.clientCode || parent !== undefined && row.clientCode !== parent
        || row.codigoContratoIsp !== undefined && row.codigoContratoIsp !== code) fail('CONTRACT_IDENTITY');
      const old = index.get(code);
      if (old && mirrors.some(key => old[key] !== row[key])) fail('CONFLICTING_CENSUS');
      if (!old) index.set(code, row);
    }
  };
  visit(rows(report.contracts));
  const seenClients = new Set<string>(), seenNested = new Set<string>();
  for (const client of rows(report.clients)) {
    if (typeof client.clientCode !== 'string' || !client.clientCode || seenClients.has(client.clientCode)) fail('INVALID_CLIENT_CENSUS');
    seenClients.add(client.clientCode);
    const nested = rows(client.contracts);
    for (const row of nested) {
      if (seenNested.has(row.contractCode)) fail('DUPLICATE_NESTED_CONTRACT');
      seenNested.add(row.contractCode);
    }
    visit(nested, client.clientCode);
  }
  return index;
}
function currentIncome(contract: Row): number {
  if (contract.active !== true || contract.incomePending === true) fail('CURRENT_INCOME_UNPROVEN');
  const value = own(contract, 'rawIncome') ? contract.rawIncome : contract.income;
  if (decimal(value).units <= ZERO) fail('NO_POSITIVE_CURRENT_INCOME');
  return value;
}
function scoped(source: Row): boolean {
  return source.directContract === '5022'
    && (source.directClient === undefined || source.directClient === null || source.directClient === '2509');
}
function sourceKey(source: Row): boolean {
  return typeof source.source === 'string' && source.source.length > 0 && !/[\r\n*]/.test(source.source)
    && (source.source.startsWith(`estimacion:${MONTH}:`)
      || source.source.startsWith('factura:') && (source.sourceMonth === MONTH
        || typeof source.sourceDate === 'string' && source.sourceDate.startsWith(`${MONTH}-`)));
}

/**
 * Noviembre de 2026 solamente. Declaración autorizada por Víctor: Lorena,
 * RELACIÓN TOTAL_CONVERGENTES+LINEAS/CONSUMOS2026, two fibres at 30.86 EUR.
 * REAL means that declaration, not a discovered supplier invoice.
 * No split of a larger/unspecified pool: return pending and exact candidates.
 * The caller must not apply a plan with pending entries.
 */
export function buildPlan(report: Record<string, any>): DocumentaryPlan {
  const month = typeof report?.period === 'string' ? report.period : '';
  const plan: DocumentaryPlan = { id: ID, month, pools: [], notes: [
    'Declaración documentada de Víctor: hoja Lorena RELACIÓN TOTAL_CONVERGENTES+LINEAS/CONSUMOS2026; 5022, cliente 2509; fibras 973280500 y 973500477, 30,86 EUR cada una; total mensual 61,72 EUR.',
    'No se ha encontrado factura exacta. La declaración no aporta invoice ID ni número de factura; no inferir IVA, ISR ni otro coste. El plan no modifica report ni ejecuta financieros.',
  ], pending: [] };
  if (!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) || month.length !== 7) fail('INVALID_MONTH');
  if (month !== MONTH) { plan.notes.push('NO_OP: sólo noviembre de 2026 está autorizado; sin extensión anual implícita.'); return plan; }
  if (report.mode !== 'real') { plan.pending.push('REQUIRES_REAL_REPORT'); return plan; }
  const index = contractIndex(report), contract = index.get('5022');
  if (!contract || contract.clientCode !== '2509') { plan.pending.push('EXACT_CENSUS_5022_CLIENT_2509_REQUIRED'); return plan; }
  const income = currentIncome(contract);
  if (contract.product !== 'Telefónica') { plan.pending.push('CLASSIFICATION_5022_TO_TELEFONICA_REQUIRED'); return plan; }
  const products = rows(report.products), ownProducts = products.filter(p => p.product === 'Telefónica');
  if (ownProducts.length !== 1) { plan.pending.push('UNIQUE_TELEFONICA_PRODUCT_REQUIRED'); return plan; }
  const sources = rows(ownProducts[0].sources);
  const documented = sources.filter(s => s.source === DOCUMENT);
  const allDocuments = products.flatMap(p => rows(p.sources).filter(s => s.source === DOCUMENT));
  const contractDocuments = rows(contract.costSources).filter(s => s.source === DOCUMENT);
  const elsewhere = [...index.values()].some(k => k.contractCode !== '5022'
    && rows(k.costSources).some(s => s.source === DOCUMENT));
  if (allDocuments.length || contractDocuments.length || elsewhere) {
    const valid = (s: Row) => s.provider === PROVIDER && s.status === 'REAL' && cents(s.amount) === TOTAL;
    if (allDocuments.length === 1 && documented.length === 1 && contractDocuments.length === 1 && documented.every(valid)
      && contractDocuments.every(valid) && !elsewhere) plan.notes.push('NO_OP: declaración exacta ya incluida una sola vez en producto y contrato 5022.');
    else plan.pending.push('EXISTING_DECLARATION_CONFLICT_OR_INCOMPLETE: no añadir otro coste.');
    return plan;
  }
  const fixed = sources.filter(s => s.provider === PROVIDER);
  for (const s of fixed) cents(s.amount);
  const direct = fixed.filter(s => scoped(s) && cents(s.amount) === TOTAL);
  const fiberSources = FIBERS.map(line => fixed.filter(s => s.directLineId === line && cents(s.amount) === 3086
    && (s.directContract === undefined || s.directContract === null || s.directContract === '5022')
    && (s.directClient === undefined || s.directClient === null || s.directClient === '2509')));
  let selected: Row[] = [];
  if (direct.length === 1 && fiberSources.every(matches => matches.length === 0)) selected = direct;
  else if (direct.length === 0 && fiberSources.every(matches => matches.length === 1)) selected = fiberSources.map(matches => matches[0]);
  if (!selected.length) {
    plan.pending.push('EXACT_SOURCE_SCOPE_UNPROVEN: 61,72 EUR aceptados por declaración, pero no está identificada la parte concreta del pool existente. No sumar ni convertir todo el estimado a REAL.');
    for (const s of fixed) plan.notes.push(`Pool candidato (no cobertura acreditada): provider=${PROVIDER}; source=${String(s.source)}; amountCents=${cents(s.amount)}; status=${String(s.status)}; sourceId=${String(s.sourceId ?? 'ausente')}. Requiere vínculo exacto con 5022/fibras antes de partir o sustituir.`);
    return plan;
  }
  if (selected.some(s => !sourceKey(s) || !['REAL', 'ESTIMADO'].includes(s.status)
    || s.component != null || s.commonCost === true || s.operatorLineIdConflict === true
    || s.allocation !== undefined && !['REVENUE', 'DIRECT'].includes(s.allocation))) {
    plan.pending.push('EXACT_SOURCE_METADATA_INVALID'); return plan;
  }
  const keys = selected.map(s => s.source);
  if (new Set(keys).size !== keys.length
    || keys.some(key => products.reduce((sum, p) => sum + rows(p.sources).filter(s => s.source === key).length, 0) !== 1)) {
    plan.pending.push('SOURCE_KEY_COLLISION: no usar borrado por proveedor.'); return plan;
  }
  // A key may have old proportional shares, but never another provider/component.
  for (const k of index.values()) for (const s of rows(k.costSources)) {
    if (keys.includes(s.source) && (s.provider !== PROVIDER || s.component != null
      || s.operatorLineIdConflict === true || !['REAL', 'ESTIMADO'].includes(s.status))) {
      plan.pending.push('CONTRACT_SOURCE_COLLISION'); return plan;
    }
  }
  plan.pools.push({ key: DOCUMENT, provider: PROVIDER, amountCents: TOTAL, status: 'REAL', source: DOCUMENT,
    sourceMonth: MONTH,
    description: 'Declaración documentada de Víctor / Lorena: 5022 Mont Romies, fibras 973280500 y 973500477 (30,86 EUR cada una). Sin factura exacta encontrada.',
    allocations: allocateTelefonica5022Cents(TOTAL, [{ contractCode: '5022', income }]),
    replaceSourceKeys: [...keys].sort(compare) });
  plan.notes.push('Sustitución íntegra de fuentes con alcance exacto; no añadir al pool antiguo. Mantener otras fuentes, documentos originales y cualquier residual ESTIMADO sin cambios.');
  return plan;
}
