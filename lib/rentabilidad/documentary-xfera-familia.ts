/** November-only proposal. No IO, report mutation, invoice recognition or financial execution. */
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
const MONTH = '2026-11';
const PRODUCT = 'Cablemóvil/Xfera';
const PROVIDER = 'Xfera, Yoigo y Xtra pagados por Vola';
const DECLARATION = 'declaracion:victor:2026-11:xfera-familia:CC260000006034';
const AUTHORIZED: ReadonlyArray<{
  code: string; cents: number; client?: string; label: 'a cuenta' | 'familia'; allowStructure?: boolean;
}> = [
  { code: '5497', cents: 3305, client: '2587', label: 'a cuenta' },
  { code: '5499', cents: 2727, client: '2587', label: 'a cuenta' },
  { code: '5881', cents: 1647, client: '2587', label: 'a cuenta' },
  { code: '5363', cents: 2478, client: '13', label: 'a cuenta' },
  { code: '5368', cents: 3305, label: 'familia', allowStructure: true },
  { code: '5407', cents: 2478, label: 'a cuenta', allowStructure: true },
];
const own = (row: Row, key: string) => Object.prototype.hasOwnProperty.call(row, key);
function fail(code: string): never { throw new Error(`DOCUMENTARY_XFERA_${code}`); }
function exactCode(row: Row): string {
  const aliases = [row.contractCode, row.codigoContratoIsp].filter(v => v !== undefined && v !== null);
  if (!aliases.length || aliases.some(v => typeof v !== 'string' || !/^\d+$/.test(v)) || new Set(aliases).size !== 1)
    fail('INVALID_CONTRACT_CODE');
  return aliases[0];
}
function compareCode(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

/** Exact decimal weight, including scientific notation; no pre-rounding to cents. */
function decimal(value: number): { units: bigint; scale: number } {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { units, scale };
}

/** For genuinely joint pools only. Fixed family declarations below are NOT proportional.
 * Weights are current rawContractedIncome (or contractedIncome if raw is absent),
 * never billed/forecast income. Nonpositive/unknown/pending weights are ineligible.
 * Signed credits use the same exact largest-remainder split and preserve their sign.
 */
export function allocateByCurrentIncome(amountCents: number, rows: readonly Row[]): Array<{ contractCode: string; amountCents: number }> {
  if (!Number.isSafeInteger(amountCents)) fail('INVALID_CENTS');
  const seen = new Set<string>();
  const eligible = rows.flatMap(row => {
    const code = exactCode(row);
    if (seen.has(code)) fail('DUPLICATE_CONTRACT');
    seen.add(code);
    const value = own(row, 'rawContractedIncome') ? row.rawContractedIncome : row.contractedIncome;
    if (value !== null && value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) fail('INVALID_CURRENT_INCOME');
    if (row.active !== true || row.contractedIncomePending === true || value === null || value === undefined || value <= 0) return [];
    return [{ code, ...decimal(value) }];
  }).sort((a, b) => compareCode(a.code, b.code));
  if (!eligible.length) fail('NO_POSITIVE_CURRENT_INCOME');
  const scale = Math.max(...eligible.map(row => row.scale));
  const weights = eligible.map(row => row.units * BigInt(10) ** BigInt(scale - row.scale));
  const denominator = weights.reduce((a, b) => a + b, BigInt(0));
  const absolute = BigInt(amountCents < 0 ? -amountCents : amountCents);
  const parts = eligible.map((row, i) => ({ code: row.code, cents: absolute * weights[i] / denominator, remainder: absolute * weights[i] % denominator }));
  let left = absolute - parts.reduce((sum, row) => sum + row.cents, BigInt(0));
  const ranked = [...parts].sort((a, b) => a.remainder === b.remainder ? compareCode(a.code, b.code) : a.remainder > b.remainder ? -1 : 1);
  for (const part of ranked) { if (left === BigInt(0)) break; part.cents += BigInt(1); left -= BigInt(1); }
  return parts.map(row => ({ contractCode: row.code, amountCents: Number(row.cents) * (amountCents < 0 ? -1 : 1) || 0 }));
}

/** Census uses exact codes only. Mirrored top-level/client rows must agree. */
function census(report: Row): Map<string, Row> {
  if (!Array.isArray(report.contracts) && !Array.isArray(report.clients)) fail('MONTHLY_CENSUS_REQUIRED');
  const result = new Map<string, Row>();
  const relevant = new Set(AUTHORIZED.map(row => row.code));
  const identity = (row: Row) => JSON.stringify([
    exactCode(row), row.clientCode, row.product, row.provider, row.active,
    row.operatorLineIdConflict === true, row.accountLabel ?? null,
  ]);
  const visit = (rows: Row[], nested: boolean, clientCode?: string) => {
    const local = new Set<string>();
    for (const row of rows) {
      // Irrelevant contracts are not documentary targets of this item.
      if (!relevant.has(row.contractCode) && !relevant.has(row.codigoContratoIsp)) continue;
      const code = exactCode(row);
      if (local.has(code)) fail('DUPLICATE_CONTRACT');
      local.add(code);
      if (typeof row.clientCode !== 'string' || !row.clientCode || clientCode !== undefined && row.clientCode !== clientCode)
        fail('CLIENT_IDENTITY_MISMATCH');
      if (result.has(code) && (!nested || identity(result.get(code)!) !== identity(row))) fail('CONTRADICTORY_CENSUS');
      result.set(code, row);
    }
  };
  if (report.contracts !== undefined) {
    if (!Array.isArray(report.contracts)) fail('INVALID_CENSUS');
    visit(report.contracts, false);
  }
  const nestedSeen = new Set<string>();
  for (const client of report.clients ?? []) {
    if (!Array.isArray(client.contracts)) fail('INVALID_CENSUS');
    for (const row of client.contracts) {
      if (!relevant.has(row.contractCode) && !relevant.has(row.codigoContratoIsp)) continue;
      const code = exactCode(row);
      if (nestedSeen.has(code)) fail('DUPLICATE_NESTED_CONTRACT');
      nestedSeen.add(code);
    }
    visit(client.contracts, true, client.clientCode);
  }
  return result;
}

/** A returned pool is a proposal, not permission to bypass pending partition.
 * The parent executor must resolve pending before any additive application.
 * source is the user's declaration identity, never an invented supplier invoice.
 */
export function buildPlan(report: Record<string, any>): DocumentaryPlan {
  const month = report.period ?? report.month;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) fail('INVALID_MONTH');
  if (report.period !== undefined && report.month !== undefined && report.period !== report.month) fail('CONTRADICTORY_MONTH');
  const plan: DocumentaryPlan = { id: 'xfera-familia', month, pools: [], notes: [], pending: [] };
  if (month !== MONTH) { plan.notes.push('Fuera de noviembre de 2026: sin propuesta ni arrastre histórico.'); return plan; }
  const index = census(report);
  const allocations: DocumentaryPlan['pools'][number]['allocations'] = [];
  for (const auth of [...AUTHORIZED].sort((a, b) => compareCode(a.code, b.code))) {
    const row = index.get(auth.code);
    if (!row) {
      if (auth.allowStructure) {
        allocations.push({ structureLabel: auth.label, amountCents: auth.cents });
        plan.notes.push(`Contrato ${auth.code} ausente del censo mensual: ${auth.cents}c a estructura «${auth.label}»; no crear contrato.`);
      } else plan.pending.push(`CENSUS_REQUIRED: contrato exacto ${auth.code}, cliente ${auth.client}; no crear contrato ni coste cero.`);
      continue;
    }
    if (row.product !== PRODUCT || row.provider !== 'Cablemóvil' || row.active !== true || row.operatorLineIdConflict === true ||
      auth.client !== undefined && row.clientCode !== auth.client || row.accountLabel !== undefined && row.accountLabel !== auth.label) {
      plan.pending.push(`CENSUS_IDENTITY_CONFLICT: contrato ${auth.code}; validar cliente/producto/proveedor/activo/etiqueta exactos.`);
      continue;
    }
    allocations.push({ contractCode: auth.code, amountCents: auth.cents });
  }
  plan.notes.push(
    'Declaración mensual documentada de Víctor autorizada para noviembre: 15940c. Referencia declarada CC260000006034, periodo septiembre de 2026.',
    '5881: 1647c recurrentes; excluir los 5000c del alta puntual. Importes directos autorizados: no repartirlos por ingreso ni inferir IVA/ISR.',
    'Mantener la declaración previa conjunta Cacatúa de 3948c para 2038,2815,3208,3862. No se añade, reparte ni convierte en nueva evidencia.',
    'ESTIMADO expresa origen declarativo, no factura nativa conciliada. No duplicar la factura histórica de septiembre como REAL en noviembre.',
  );
  const documents: Row[] = [
    ...(Array.isArray(report.invoiceEvidence) ? report.invoiceEvidence : []),
    ...(Array.isArray(report.nativeSourceData?.invoiceEvidence) ? report.nativeSourceData.invoiceEvidence : []),
  ];
  const exactDocuments = documents.filter(row => row.number === 'CC260000006034');
  if (!exactDocuments.length) plan.notes.push('CC260000006034 no encontrada como factura exacta en los documentos suministrados; el soporte es la declaración de Víctor.');
  else plan.notes.push('Número CC260000006034 presente en los documentos suministrados: apoyo histórico únicamente; sin traslado a noviembre ni acreditación de líneas individuales.');
  if (plan.pending.length) return plan;
  const products: Row[] = Array.isArray(report.products) ? report.products : [];
  const targets = products.filter(row => row.product === PRODUCT);
  if (targets.length !== 1) {
    plan.pending.push('XFERA_PRODUCT_REQUIRED: se requiere un único pool de producto Cablemóvil/Xfera del mes; sin sustitución automática.');
  }
  const sources: Row[] = targets.length === 1 && Array.isArray(targets[0].sources) ? targets[0].sources : [];
  if (sources.some(row => row.source === DECLARATION)) {
    plan.pending.push(`DECLARATION_ALREADY_PRESENT: ${DECLARATION}; validar aplicación previa, no sumar de nuevo.`);
    return plan;
  }
  const candidates = sources.filter(row => row.source === 'AUTO_LAST_KNOWN_EXTERNAL' && row.provider === PROVIDER && row.payer === 'Vola');
  if (candidates.length === 1 && candidates[0].status === 'ESTIMADO' && candidates[0].amount === 293) {
    plan.pending.push('PARTITION_REQUIRED: product=Cablemóvil/Xfera; source=AUTO_LAST_KNOWN_EXTERNAL; provider=Xfera, Yoigo y Xtra pagados por Vola; payer=Vola; status=ESTIMADO; amountCents=29300. Identificar fragmento exacto de 15940c y su residual; no borrar el pool mixto completo ni usar proveedor wildcard.');
  } else {
    plan.pending.push('EXACT_REPLACEMENT_REQUIRED: localizar el fragmento de noviembre de Xfera/familia dentro del pool Vola mixto. No sustituir por coincidencia de importe, proveedor o descripción.');
  }
  plan.notes.push('Conservar las dos fuentes IO REAL 40653c y 8088c, y estimacion:2026-11:xfera:referencia (IO,178800c). No cubren la declaración Vola por identidad.');
  plan.notes.push('Pool propuesto bloqueado para aplicación aditiva hasta resolver pending. replaceSourceKeys vacío es intencional; sin borrado global de proveedores.');
  plan.pools.push({
    key: DECLARATION,
    provider: PROVIDER,
    amountCents: AUTHORIZED.reduce((sum, row) => sum + row.cents, 0),
    status: 'ESTIMADO',
    source: DECLARATION,
    sourceMonth: '2026-09',
    description: 'Declaración documentada de Víctor: costes mensuales Xfera/familia de noviembre, con referencia declarada a CC260000006034 de septiembre; no factura nativa de noviembre.',
    allocations,
    replaceSourceKeys: [],
  });
  return plan;
}
