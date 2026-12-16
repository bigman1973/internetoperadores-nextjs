/** Documentary proposal only. No IO, executor, ledger mutation, tax or monthly accrual. */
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
type Pool = DocumentaryPlan['pools'][number];
const ID = 'nominalia-domains';
const PROVIDER = 'NOMINALIA INTERNET, S.L.';
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const DECLARATION = 'DECLARACION_DOCUMENTADA_VICTOR:20261216:nominalia-domains';
const CENSUS: Record<string, string> = {
  '2376': '44', '2556': '10100', '3927': '10', '4343': '24', '4817': '10107',
  '4924': '24', '4925': '25', '5111': '2506', '5141': '44', '5275': '8',
  '5313': '22', '5781': '115', '5830': 'VALL COMPANYS',
};
const PURCHASES = [
  { month: '2026-03', date: '2026-03-18', invoice: '7226025039', id: '7f5e3601-6ee0-4e74-abfb-38cd4d4bb740', cents: 290, nativeCents: 290, domains: 'traspas.es + traspas.cat + traspas.com (pack total, no multiplicar por tres)' },
  { month: '2026-05', date: '2026-05-06', invoice: '7226039577', id: '46a5f203-4899-4bb3-8b9d-77913847ae1b', cents: 1245, nativeCents: 3895, domains: 'excomcloud.es' },
  { month: '2026-05', date: '2026-05-25', invoice: '7226045659', id: '7e291c56-18ab-4949-94cd-a47a6db74c10', cents: 2920, nativeCents: 8630, domains: 'internetoperadores.es + internetoperadores.com (total conjunto)' },
  { month: '2026-07', date: '2026-07-22', invoice: '7226060214', id: 'd2f32d73-e212-4e9e-8eb9-d0f7a1f7530b', cents: 9045, nativeCents: 9045, domains: 'vola.global' },
];
const RENEWALS = [
  { id: '8004e3ab-a8c6-4eb5-8eab-cc4f3f51c985', invoice: '7226072129', date: '2026-09-11', domain: 'ilercosta.com' },
  { id: '13fbecac-93ff-42cf-8656-39e7f46c0ba0', invoice: '7226073777', date: '2026-09-16', domain: 'ilermediacion.com' },
];
function fail(code: string): never { throw Error(`DOCUMENTARY_NOMINALIA_${code}`); }
function list(value: unknown, name: string): Row[] {
  if (!Array.isArray(value) || value.some(r => !r || typeof r !== 'object' || Array.isArray(r))) fail(`INVALID_${name}`);
  return value as Row[];
}
/** Exact cents, not silently rounded quantities or unknown/negative purchase evidence. */
function cents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('INVALID_AMOUNT');
  const result = Math.round(value * 100);
  if (!Number.isSafeInteger(result) || Math.abs(value * 100 - result) > 0.0000001) fail('NON_CENT_AMOUNT');
  return result === 0 ? 0 : result;
}
function contracts(report: Row): Map<string, Row> {
  const indexes: Map<string, Row>[] = [];
  function read(rows: Row[], index: Map<string, Row>, clientCode?: string): void {
    for (const row of rows) {
      if (row.product !== 'Dominios') continue;
      const code = row.contractCode;
      if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(CENSUS, code)) fail('UNKNOWN_DOMAIN_CENSUS');
      if (row.codigoContratoIsp !== undefined && row.codigoContratoIsp !== code) fail('CONTRACT_ALIAS_MISMATCH');
      if (index.has(code)) fail('DUPLICATE_DOMAIN_CONTRACT');
      if (row.clientCode !== CENSUS[code] || clientCode !== undefined && clientCode !== row.clientCode) fail('CLIENT_MISMATCH');
      if (row.provider !== 'Nominalia' && row.provider !== PROVIDER) fail('CONTRACT_PROVIDER_MISMATCH');
      index.set(code, row);
    }
  }
  if (report.contracts !== undefined) {
    const index = new Map<string, Row>(); read(list(report.contracts, 'CONTRACTS'), index); indexes.push(index);
  }
  if (report.clients !== undefined) {
    const index = new Map<string, Row>();
    for (const client of list(report.clients, 'CLIENTS')) read(list(client.contracts ?? [], 'CLIENT_CONTRACTS'), index, client.clientCode);
    indexes.push(index);
  }
  if (indexes.length === 2) {
    const a = indexes[0], b = indexes[1];
    if (a.size !== b.size) fail('CONTRADICTORY_CONTRACT_LISTS');
    for (const [code, row] of a) {
      const other = b.get(code);
      if (!other || ['clientCode', 'provider', 'product', 'rawIncome', 'income'].some(k => row[k] !== other[k]) ||
        JSON.stringify(row.costSources ?? []) !== JSON.stringify(other.costSources ?? [])) fail('CONTRADICTORY_CONTRACT_LISTS');
    }
  }
  return indexes[0] ?? new Map<string, Row>();
}
function domainSources(report: Row): Row[] {
  const products = list(report.products ?? [], 'PRODUCTS').filter(p => p.product === 'Dominios');
  if (products.length > 1) fail('DUPLICATE_DOMAIN_PRODUCT');
  return products.length ? list(products[0].sources ?? [], 'SOURCES') : [];
}
function exactSource(sources: Row[], key: string, id: string, amount: number, status: string, date: string): Row | undefined {
  const matches = sources.filter(s => s.source === key);
  if (matches.length > 1) fail('DUPLICATE_SOURCE');
  const row = matches[0];
  if (row && (row.sourceId !== id || row.provider !== PROVIDER || row.status !== status ||
    row.sourceDate !== date || cents(row.amount) !== amount)) fail('SOURCE_IDENTITY_OR_AMOUNT_MISMATCH');
  return row;
}
function alreadyPresent(sources: Row[], pool: Pool, plan: DocumentaryPlan): boolean {
  const matches = sources.filter(s => s.source === pool.source);
  if (!matches.length) return false;
  if (matches.length !== 1 || cents(matches[0].amount) !== pool.amountCents || matches[0].status !== pool.status || matches[0].provider !== pool.provider) fail('PRIOR_PLAN_DRIFT');
  plan.notes.push(`ALREADY_PRESENT: ${pool.key}; no sumar de nuevo. El parent valida también las asignaciones de su recibo.`);
  return true;
}
/** Documentary presence only; never fabricates source keys or promotes estimates to REAL. */
function exactDocument(report: Row, invoice: string, date: string, amount: number, id?: string): boolean {
  const documents: Row[] = [
    ...list(report.invoiceEvidence ?? [], 'INVOICE_EVIDENCE'),
    ...list(report.nativeSourceData?.invoiceEvidence ?? [], 'NATIVE_INVOICE_EVIDENCE'),
    ...list(report.nativeSourceData?.purchaseDescriptors ?? [], 'PURCHASE_DESCRIPTORS'),
  ];
  const matches = documents.filter(d => d.number === invoice || id !== undefined && d.id === id);
  for (const d of matches) {
    if (d.number !== invoice || id !== undefined && d.id !== id || d.date !== date ||
      !['Nominalia', PROVIDER].includes(d.provider) || cents(d.base) !== amount ||
      d.identityConflict || d.externalDuplicate || d.copyOfId) fail('DOCUMENT_IDENTITY_OR_AMOUNT_MISMATCH');
  }
  return matches.length > 0;
}

/** One own-month report per call. pending blocks additive execution of the WHOLE plan.
 * A negative ESTIMADO pool is a signed analytic reversal, NOT a replacement/zero invoice:
 * replaceSourceKeys=[] intentionally; apply once additively, or leave pending if unsupported.
 * Structure purchases are direct. Reversals invert observed cents exactly, never redistribute
 * by income (which would leave residuals, especially on zero-income legacy allocations).
 * No proportional allocation is required here: do not introduce revenue weights or accrual.
 */
export function buildPlan(report: Record<string, any>): DocumentaryPlan {
  const month = report.period ?? report.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month.length !== 7) fail('INVALID_MONTH');
  if (report.period !== undefined && report.month !== undefined && report.period !== report.month) fail('CONTRADICTORY_MONTH');
  const plan: DocumentaryPlan = { id: ID, month, pools: [], notes: [
    'Plan puro; no modifica report, ledger, gastos duplicados, facturas, ingresos, contratos ni fechas. Sin IVA/ISR inferido.',
    'Compras anuales una sola vez en mes de factura 2026, sin mensualizar. Números y dominios proceden de declaración documentada de Víctor cuando no existe documento exacto adjunto.',
    '5111 / cliente 2506 EXCATRANS BENET, SL no se mueve: joelbenet.com se trata como compra de estructura a cuenta Joel, no como traslado del contrato ISP.',
    'Toda aplicación corresponde al parent: consumo único de fuentes exactas, idempotencia y conciliación; ningún wildcard por proveedor.',
  ], pending: [] };
  if (!['2026-03', '2026-05', '2026-07', '2026-11'].includes(month)) {
    if (month === '2026-09') plan.notes.push('Conservar una sola vez las compras de septiembre 7226072129/7226073777, 3895c cada una; servicio declarado octubre 2026–octubre 2027 no cambia el mes de compra.');
    else plan.notes.push('Fuera de los meses de compra/corrección expresamente tratados; no activar renovaciones, arrastres ni 2027 automáticamente.');
    return plan;
  }
  const sources = domainSources(report), indexed = contracts(report);
  for (const purchase of PURCHASES.filter(p => p.month === month)) {
    const nativeKey = `factura:${purchase.id}:linea:0`;
    const native = exactSource(sources, nativeKey, purchase.id, purchase.nativeCents, 'REAL', purchase.date);
    const documentFound = exactDocument(report, purchase.invoice, purchase.date, purchase.nativeCents, purchase.id);
    plan.notes.push(documentFound
      ? `Documento exacto adjunto: ${purchase.invoice}, id=${purchase.id}; no acredita por sí solo la partición de dominios ni cambia el estado financiero.`
      : `Factura exacta ${purchase.invoice} no encontrada entre los documentos suministrados: referencia y dominios son declaración documentada de Víctor; la fuente del motor se conserva por identidad propia.`);
    const pool: Pool = {
      key: `documentary:${ID}:${month}:${purchase.invoice}`, provider: PROVIDER, amountCents: purchase.cents,
      status: native && purchase.nativeCents === purchase.cents ? 'REAL' : 'ESTIMADO',
      source: `${DECLARATION}:${purchase.invoice}`, invoiceNumber: purchase.invoice, sourceMonth: month,
      description: `${purchase.domains}: estructura grupo. Declaración documentada de Víctor; referencia declarada ${purchase.invoice} del ${purchase.date}.`,
      allocations: [{ structureLabel: 'estructura grupo', amountCents: purchase.cents }], replaceSourceKeys: [],
    };
    if (alreadyPresent(sources, pool, plan)) continue;
    if (!native) {
      plan.pending.push(`EXACT_SOURCE_REQUIRED: ${purchase.invoice}; candidato ${nativeKey}, fecha=${purchase.date}, importe nativo esperado=${purchase.nativeCents}c. No factura exacta encontrada en este report; no añadir compra duplicada.`);
    } else if (purchase.nativeCents !== purchase.cents) {
      plan.pending.push(`PARTITION_REQUIRED: ${nativeKey}; sourceId=${purchase.id}; REAL ${purchase.nativeCents}c; ${purchase.invoice}, ${purchase.domains}=${purchase.cents}c declarado; residual=${purchase.nativeCents - purchase.cents}c sin atribución documental. Falta línea exacta/partición; no consumir pool entero ni inventar fuente del fragmento.`);
    } else {
      pool.sourceId = purchase.id;
      pool.replaceSourceKeys = [nativeKey];
      pool.description += ' Se conserva REAL observado de la fuente completa, no se certifica por ello el número ni el dominio en una factura adjunta.';
      plan.notes.push(`Consumir ${nativeKey} exactamente una vez; importe completo coincidente, sin alterar el total de compras del mes.`);
    }
    plan.pools.push(pool);
  }
  if (month !== '2026-11') return plan;
  plan.notes.push('Septiembre: 7226072129 y 7226073777 pagadas según Víctor; 3895c cada una, servicio octubre 2026–octubre 2027. Conservar compra septiembre; cancelar únicamente sus dos arrastres EST de noviembre, no REAL nuevos.');
  for (const renewal of RENEWALS) {
    const key = `estimacion:2026-11:factura:${renewal.id}:linea:0`;
    const pool: Pool = {
      key: `documentary:${ID}:2026-11:cancel-est:${renewal.invoice}`, provider: PROVIDER,
      amountCents: -3895, status: 'ESTIMADO', source: `${DECLARATION}:cancel-est:${renewal.invoice}`,
      invoiceNumber: renewal.invoice, sourceMonth: '2026-09',
      description: `Reversión analítica firmada de EST noviembre ${renewal.domain}: -3895c; NO factura negativa, NO nueva compra, NO borrar ledger. Original exacto: ${key}.`,
      allocations: [], replaceSourceKeys: [],
    };
    if (alreadyPresent(sources, pool, plan)) continue;
    const native = exactSource(sources, key, renewal.id, 3895, 'ESTIMADO', renewal.date);
    if (!native) {
      plan.notes.push(`NOOP_EST_ABSENT: ${key}; no crear reversión si el arrastre no existe.`);
      continue;
    }
    let sum = 0;
    for (const [code, row] of [...indexed].sort(([a], [b]) => compare(a, b))) {
      const matches = list(row.costSources ?? [], 'COST_SOURCES').filter(s => s.source === key);
      if (matches.length > 1) fail('DUPLICATE_CONTRACT_SOURCE');
      if (!matches.length) continue;
      const source = matches[0], amount = cents(source.amount);
      if (source.sourceId !== renewal.id || source.status !== 'ESTIMADO' || source.provider !== PROVIDER || amount < 0) fail('CONTRACT_SOURCE_MISMATCH');
      sum += amount;
      if (amount > 0) pool.allocations.push({ contractCode: code, amountCents: -amount });
    }
    if (sum !== 3895) {
      plan.pending.push(`EXACT_EST_ALLOCATIONS_REQUIRED: ${key}; asignaciones observadas=${sum}c, pool=3895c; falta censo íntegro/asignaciones exactas. No repartir por ingreso ni fabricar costes cero.`);
      continue;
    }
    plan.pools.push(pool);
    plan.notes.push(`SIGNED_REVERSAL: ${pool.key}; sumar -3895c una vez; NO eliminar además ${key} (doble descuento). Si el executor sólo admite reemplazos positivos, bloquear y cancelar esa fuente exacta una vez, sin aplicar este pool.`);
  }
  const joelDocumentFound = exactDocument(report, '7226095655', '2026-11-30', 1675);
  const joel: Pool = {
    key: `documentary:${ID}:2026-11:7226095655`, provider: PROVIDER, amountCents: 1675, status: 'ESTIMADO',
    source: `${DECLARATION}:7226095655`, invoiceNumber: '7226095655', sourceMonth: '2026-11',
    description: `joelbenet.com: 16,75 EUR, 30/11/2026, referencia declarada 7226095655. Declaración documentada de Víctor; ${joelDocumentFound ? 'documento exacto adjunto, pendiente identificar consumo financiero único' : 'factura exacta no encontrada entre documentos suministrados'}. Compra estructura a cuenta Joel; conservar contrato 5111 en EXCATRANS.`,
    allocations: [{ structureLabel: 'estructura a cuenta Joel', amountCents: 1675 }], replaceSourceKeys: [],
  };
  if (!alreadyPresent(sources, joel, plan)) {
    const row = indexed.get('5111');
    if (!row || row.clientCode !== '2506' || row.description !== 'JOELBENET.COM') plan.pending.push('JOEL_CENSUS_REQUIRED: contrato exacto 5111 / cliente 2506 / JOELBENET.COM. No hacer fuzzy match ni mover otro contrato.');
    const nativeJoel = sources.filter(s => s.invoiceNumber === '7226095655' || s.sourceId === '7226095655');
    if (nativeJoel.length || joelDocumentFound) plan.pending.push('JOEL_NATIVE_MATCH_REVIEW: 7226095655 presente; identificar su fuente exacta para consumo único antes de añadir la declaración.');
    plan.pools.push(joel);
  }
  return plan;
}
