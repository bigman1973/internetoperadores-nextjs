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
    replaceContractEstimates?: Array<{
      contractCode: string; source: string; provider: string; sourceId?: string; product: string;
    }>;
  }>;
  notes: string[];
  pending: string[];
};

type Row = Record<string, any>;
const ID = 'telefonica-5022';
const MONTH = '2026-11';
const PROVIDER = 'Telefónica de España';
const DOCUMENT = 'declaracion:Victor:20261216:telefonica-5022:2026-11';
const TOTAL = 6172;
const POLICY = 'Víctor 2026-12-16 17:30: sustituir toda estimación exclusivamente de 5022 por 6172 céntimos REAL; conservar otros contratos y todas las fuentes REAL. Total Telefónica global aparcado, no autorizado.';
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
  const mirrors = ['clientCode', 'product', 'active', 'incomePending', 'income', 'rawIncome', 'contractedIncome', 'rawContractedIncome',
    'cost', 'rawCost', 'estimatedCost', 'rawEstimatedCost'];
  const visit = (values: Row[], parent?: string) => {
    const seen = new Set<string>();
    for (const row of values) {
      const code = row.contractCode;
      if (typeof code !== 'string' || !/^[0-9]+$/.test(code) || seen.has(code)) fail('INVALID_CENSUS');
      seen.add(code);
      if (typeof row.clientCode !== 'string' || !row.clientCode || parent !== undefined && row.clientCode !== parent
        || row.codigoContratoIsp !== undefined && row.codigoContratoIsp !== code) fail('CONTRACT_IDENTITY');
      const old = index.get(code);
      if (old && (mirrors.some(key => old[key] !== row[key])
        || JSON.stringify(old.costSources) !== JSON.stringify(row.costSources))) fail('CONFLICTING_CENSUS');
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
function exactSum(total: unknown, amounts: unknown[]): boolean {
  const values = [decimal(total), ...amounts.map(decimal)];
  const scale = Math.max(...values.map(v => v.scale));
  const units = values.map(v => v.units * BigInt(10) ** BigInt(scale - v.scale));
  return units[0] === units.slice(1).reduce((sum, value) => sum + value, ZERO);
}
function total(contract: Row, raw: string, displayed: string): unknown {
  return own(contract, raw) ? contract[raw] : contract[displayed];
}
function concrete(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && !/[\r\n*]/.test(value);
}
function sameIdentity(a: Row, b: Row): boolean {
  return a.source === b.source && a.provider === b.provider && (a.sourceId ?? undefined) === (b.sourceId ?? undefined);
}
function sourceMetadataValid(source: Row): boolean {
  return concrete(source.source) && concrete(source.provider)
    && (source.sourceId == null || concrete(source.sourceId))
    && (source.source === 'AUTO_LAST_KNOWN_EXTERNAL'
      || source.source.startsWith(`estimacion:${MONTH}:`)
      || source.source.startsWith('factura:') && (source.sourceMonth === MONTH
        || typeof source.sourceDate === 'string' && source.sourceDate.startsWith(`${MONTH}-`)))
    && source.status === 'ESTIMADO' && source.commonCost !== true && source.operatorLineIdConflict !== true
    && (source.directContract == null || source.directContract === '5022')
    && (source.directClient == null || source.directClient === '2509');
}
function shareWithinBudget(share: number, budget: number): boolean {
  const a = decimal(share), b = decimal(budget), scale = Math.max(a.scale, b.scale);
  const x = a.units * BigInt(10) ** BigInt(scale - a.scale), y = b.units * BigInt(10) ** BigInt(scale - b.scale);
  return x === ZERO || (y > ZERO ? x > ZERO && x <= y : y < ZERO && x < ZERO && x >= y);
}

/**
 * Política opt-in local, autorizada por Víctor el 16/12/2026 a las 17:30 y
 * predeterminada sólo en este módulo/mes/contrato. REAL acredita la declaración,
 * no una factura encontrada. No consume fuentes globales ni elimina fuentes REAL.
 * El ejecutor debe consumir únicamente la cuota ESTIMADO exacta de 5022 (incluida
 * su fracción con signo) y conservar metadatos, residuales y todos los demás contratos.
 * El caller nunca debe aplicar un plan con pending.
 */
export function buildPlan(report: Record<string, any>): DocumentaryPlan {
  const month = typeof report?.period === 'string' ? report.period : '';
  const plan: DocumentaryPlan = { id: ID, month, pools: [], notes: [
    'Declaración documentada de Víctor: hoja Lorena RELACIÓN TOTAL_CONVERGENTES+LINEAS/CONSUMOS2026; 5022, cliente 2509; fibras 973280500 y 973500477, 30,86 EUR cada una; total mensual 61,72 EUR.',
    'No se ha encontrado factura exacta. La declaración no aporta invoice ID ni número de factura; no inferir IVA, ISR ni otro coste. El plan no modifica report ni ejecuta financieros.',
    POLICY,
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
  const productSources = products.flatMap(product => rows(product.sources).map(source => ({ product, source })));
  const contractSources = rows(contract.costSources);
  const realTotal = total(contract, 'rawCost', 'cost'), estimatedTotal = total(contract, 'rawEstimatedCost', 'estimatedCost');
  const allDocuments = productSources.filter(s => s.source.source === DOCUMENT);
  const contractDocuments = contractSources.filter(s => s.source === DOCUMENT);
  const elsewhere = [...index.values()].some(k => k.contractCode !== '5022'
    && rows(k.costSources).some(s => s.source === DOCUMENT));
  if (allDocuments.length || contractDocuments.length || elsewhere) {
    const valid = (s: Row) => s.provider === PROVIDER && s.status === 'REAL' && cents(s.amount) === TOTAL;
    if (allDocuments.length === 1 && allDocuments[0].product === ownProducts[0]
      && contractDocuments.length === 1 && contractSources.length === 1
      && valid(allDocuments[0].source) && valid(contractDocuments[0])
      && sameIdentity(allDocuments[0].source, contractDocuments[0])
      && exactSum(realTotal, [TOTAL / 100]) && exactSum(estimatedTotal, []) && !elsewhere) {
      if ((!own(contract, 'cost') || exactSum(contract.cost, [TOTAL / 100]))
        && (!own(contract, 'estimatedCost') || exactSum(contract.estimatedCost, [])))
        plan.notes.push('NO_OP: declaración exacta ya incluida una sola vez y como único coste de 5022.');
      else plan.pending.push('EXISTING_DECLARATION_CONFLICT_OR_INCOMPLETE: totales visibles incompatibles.');
    } else plan.pending.push('EXISTING_DECLARATION_CONFLICT_OR_INCOMPLETE: no añadir otro coste.');
    return plan;
  }
  if (!own(contract, 'rawCost') && !own(contract, 'cost')
    || !own(contract, 'rawEstimatedCost') && !own(contract, 'estimatedCost')) {
    plan.pending.push('CONTRACT_COST_TOTALS_UNPROVEN'); return plan;
  }
  if (decimal(realTotal).units !== ZERO || own(contract, 'cost') && decimal(contract.cost).units !== ZERO
    || contractSources.some(s => s.status === 'REAL' && decimal(s.amount).units !== ZERO)) {
    plan.pending.push('UNEXPECTED_REAL_COST_5022: sólo se autoriza sustituir ESTIMADO; no borrar ni duplicar costes REAL existentes.'); return plan;
  }
  if (contractSources.some(s => !['REAL', 'ESTIMADO'].includes(s.status))) {
    plan.pending.push('CONTRACT_SOURCE_STATUS_UNPROVEN'); return plan;
  }
  const estimates = contractSources.filter(s => s.status === 'ESTIMADO');
  if (!exactSum(estimatedTotal, estimates.map(s => s.amount))) {
    plan.pending.push('CONTRACT_ESTIMATED_TOTAL_MISMATCH: falta cobertura exacta de todas las estimaciones de 5022.'); return plan;
  }
  const replacements: NonNullable<DocumentaryPlan['pools'][number]['replaceContractEstimates']> = [];
  const seen = new Set<string>();
  for (const share of estimates) {
    if (!sourceMetadataValid(share)) { plan.pending.push('EXACT_SOURCE_METADATA_INVALID'); return plan; }
    const identity = JSON.stringify([share.source, share.provider, share.sourceId ?? null]);
    if (seen.has(identity)) { plan.pending.push('DUPLICATE_CONTRACT_ESTIMATE_IDENTITY'); return plan; }
    seen.add(identity);
    const matches = productSources.filter(s => sameIdentity(s.source, share));
    if (matches.length !== 1) {
      plan.pending.push(matches.length ? 'EXACT_PRODUCT_SOURCE_DUPLICATE' : 'EXACT_PRODUCT_SOURCE_ABSENT'); return plan;
    }
    const { product, source: budget } = matches[0];
    if (!concrete(product.product) || products.filter(p => p.product === product.product).length !== 1
      || !sourceMetadataValid(budget) || (share.component ?? null) !== (budget.component ?? null)) {
      plan.pending.push('EXACT_PRODUCT_SOURCE_METADATA_CONFLICT'); return plan;
    }
    const budgetCents = cents(budget.amount);
    if (!shareWithinBudget(share.amount, budget.amount)) { plan.pending.push('EXACT_ESTIMATE_SHARE_OUTSIDE_SIGNED_BUDGET'); return plan; }
    replacements.push({ contractCode: '5022', source: share.source, provider: share.provider,
      ...(share.sourceId == null ? {} : { sourceId: share.sourceId }), product: product.product });
    plan.notes.push(`Cuota ESTIMADO exacta: contrato=5022; product=${product.product}; provider=${share.provider}; source=${share.source}; sourceId=${String(share.sourceId ?? 'ausente')}; shareEUR=${share.amount}; budgetCents=${budgetCents}. Retirar sólo esa fracción con signo; preservar metadatos, residual, fuentes REAL y cuotas de otros contratos.`);
  }
  replacements.sort((a, b) => compare(JSON.stringify([a.product, a.provider, a.source, a.sourceId ?? null]),
    JSON.stringify([b.product, b.provider, b.source, b.sourceId ?? null])));
  plan.pools.push({ key: DOCUMENT, provider: PROVIDER, amountCents: TOTAL, status: 'REAL', source: DOCUMENT,
    sourceMonth: MONTH,
    description: 'Declaración documentada de Víctor / Lorena: 5022 Mont Romies, fibras 973280500 y 973500477 (30,86 EUR cada una). Sin factura exacta encontrada. Política 16/12/2026 17:30: sólo sustituye estimaciones de 5022.',
    allocations: allocateTelefonica5022Cents(TOTAL, [{ contractCode: '5022', income }]),
    replaceSourceKeys: [], replaceContractEstimates: replacements });
  plan.notes.push(`Nuevo presupuesto REAL exclusivo 5022: 6172 céntimos. Estimación anterior exacta EUR=${String(estimatedTotal)}; no retirar fuentes completas ni aplicar el total Telefónica global.`);
  return plan;
}
