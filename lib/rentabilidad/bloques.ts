/** Read-only analytical view. This engine never replaces or persists the legacy report. */
export const BUSINESS_BLOCKS_ENGINE = '2026-12-04.business-blocks-v1-native-evidence-bridge';
export const BUSINESS_BLOCK_LABELS = {
  IO_TELECOM: 'IO telecom',
  DRAXTON_RECURRENTE: 'Draxton recurrente',
  INSTALACIONES_PROYECTOS: 'Instalaciones y proyectos',
  IT_EXTERNO: 'IT fuera de Draxton',
  MAYORISTA: 'MAYORISTA',
} as const;
export type BusinessBlockId = keyof typeof BUSINESS_BLOCK_LABELS;
export type Classification = BusinessBlockId | 'SIN_CLASIFICAR';
export type BlockStatus = 'REAL' | 'ESTIMADO' | 'PENDIENTE' | 'OBSERVADO_NO_CONSOLIDABLE';
export type BusinessMetric = {
  id: Classification | 'TOTAL'; label: string; income: number | null; cost: number | null;
  knownCost: number | null; estimatedCost: number | null; margin: number | null;
  marginPct: number | null; personal: number | null; afterPersonal: number | null;
  weightPct: number | null; status: BlockStatus; notes: string[]; documents?: string[];
  /** Mutually exclusive analytical basis, not added to observed invoice-date ledger. */
  analyticalIncome?: number | null; observedIncome?: number | null;
};
export type BusinessDocument = {
  id: string; number: string; date: string; clientName: string; block: Classification;
  subgroup: string | null; income: number | null; cost: number | null; knownCost: number;
  margin: number | null; status: BlockStatus; sourceHref: string; notes: string[];
  purchaseDocuments: { id: string; number: string | null; sourceHref: string; status: string }[];
};
export type BusinessPeriod = {
  month?: string; blocks: BusinessMetric[]; unclassified: BusinessMetric; total: BusinessMetric;
  reconciliation: { baseIncome: number | null; analyticalPartitionIncome: number | null;
    knownBaseIncome: number; incomeIncompleteCount: number;
    analyticalDifference: number | null; observedLedgerIncome: number; excludedLedgerIncome: number;
    fiscalReconciled: false; overlap: 'UNKNOWN' | 'VERIFIED_DISJOINT' };
};
export type BusinessBlocks = {
  engine: string; period: string; generatedAt?: string; months: BusinessPeriod[];
  ytd: BusinessPeriod; selected: BusinessPeriod; documents: BusinessDocument[]; notes: string[];
  source: { environment: 'STAGING'; database: 'io_staging_finanzas'; readOnly: true;
    bookCount: number; bookDateMax: string | null; relationshipCount: number;
    invalidRelationshipCount: number; sourceHash?: string; snapshots?: { month: string; id: string; version: number }[];
    fiscalReconciled: false; overlap299: 'UNKNOWN'; individualEmployeeCostsIncluded: false };
};
export type NativeSale = {
  id: string; nativeId: number | null; issuedId: string | null; number: string; series: string;
  date: string; clientName: string; base: string | number | null; state?: string | null;
  projectId?: string | null; projectEvidence?: boolean; projectMixed?: boolean;
  hasSupplierReference?: boolean; identityConflict?: boolean;
};
export type NativePurchase = {
  id: string; provider: string; number?: string | null; base: string | number | null;
  state: string; quality: string; nature: string; copyOfId?: string | null;
  identityConflict?: boolean; externalDuplicate?: boolean;
};
export type NativeLink = { id: string; purchaseId: string; issuedId: string; percentage: string | number };
export type BusinessBlocksInput = {
  report: any; sales: NativeSale[]; purchases: NativePurchase[]; links: NativeLink[];
  /** Correct month's stored selected contracts, never a November contract applied to January. */
  contractsByMonth: Record<string, any[]>;
  draxtonIds: string[]; draxtonMetricsByMonth?: Record<string, any>;
  source: Omit<BusinessBlocks['source'], 'invalidRelationshipCount' | 'fiscalReconciled' | 'overlap299' | 'individualEmployeeCostsIncluded'>;
};
const monthPattern = /^20\d{2}-(0[1-9]|1[0-2])$/;
const own = (o: any, k: string) => Object.prototype.hasOwnProperty.call(o ?? {}, k);
const numeric = (v: unknown): number | null => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v)) ? Number(v) : null;
const raw = (o: any, k: string) => numeric(own(o, `raw${k[0].toUpperCase()}${k.slice(1)}`) ? o[`raw${k[0].toUpperCase()}${k.slice(1)}`] : o?.[k]);
const money = (v: number) => Math.round((v + Math.sign(v) * Number.EPSILON) * 100) / 100;
const sum = (v: (number | null)[]) => v.some(x => x === null) ? null : money(v.reduce<number>((s, x) => s + x!, 0));
const partial = (v: (number | null)[]) => money(v.reduce<number>((s, x) => s + (x ?? 0), 0));
const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
/** Exact declared supplier aliases ONLY, applied to the linked purchase supplier, never the sales customer. */
const wholesalers = new Set([
  'ips norte', 'ingenieria, productividad y sistemas norte, s.l.', 'ingenieria, productividad y sistemas norte, sl',
  'arrow', 'arrow ecs s.a.u.', 'arrow ecs, s.a.u.',
  'v-valley', 'v-valley advanced solutions españa, s.a.u.', 'v-valley advanced solutions espana, s.a.u.',
].map(norm));
export const isWholesalePurchaseSupplier = (provider: string) => wholesalers.has(norm(provider));
export function isValidatedBusinessPurchase(p: NativePurchase): boolean {
  return ['VALIDADA', 'CONTABILIZADA'].includes(p.state) && p.quality === 'VALIDA' && p.nature === 'FACTURA_RECIBIDA'
    && !p.copyOfId && !p.identityConflict && !p.externalDuplicate && numeric(p.base) !== null;
}
const decimal = (v: unknown): { n: bigint; scale: bigint } | null => {
  if (!/^-?\d+(\.\d+)?$/.test(String(v))) return null;
  const [a, b = ''] = String(v).split('.'); if (b.length > 12) return null;
  return { n: BigInt(`${a}${b}`), scale: BigInt(10) ** BigInt(b.length) };
};
const roundRatio = (n: bigint, d: bigint) => n < BigInt(0) ? -roundRatio(-n, d) : (n + d / BigInt(2)) / d;
const cents = (v: unknown): bigint | null => { const x = decimal(v); return x ? roundRatio(x.n * BigInt(100), x.scale) : null; };

/** Validate the entire purchase allocation graph, including sales outside the displayed year. */
export function validateBusinessLinks(links: NativeLink[], purchases: NativePurchase[]) {
  const grouped = new Map<string, NativeLink[]>();
  for (const l of links) grouped.set(l.purchaseId, [...(grouped.get(l.purchaseId) ?? []), l]);
  const known = new Map(purchases.map(p => [p.id, p]));
  const valid: NativeLink[] = [], invalid: NativeLink[] = [], costs = new Map<string, number>();
  const globalIds = new Map<string, number>(); links.forEach(l => globalIds.set(l.id, (globalIds.get(l.id) ?? 0) + 1));
  for (const [purchaseId, rows] of grouped) {
    const keys = new Set<string>(); let total = BigInt(0); const scale = BigInt(10) ** BigInt(12);
    const invalidGroup = !known.has(purchaseId) || rows.some(l => {
      const p = decimal(l.percentage), key = `${l.purchaseId}\u0000${l.issuedId}`;
      const bad = !l.issuedId || !l.id || globalIds.get(l.id) !== 1 || keys.has(key) || !p || p.n <= BigInt(0) || p.n > p.scale * BigInt(100);
      keys.add(key); if (p) total += p.n * (scale / p.scale); return bad;
    }) || total > scale * BigInt(100);
    if (invalidGroup) { invalid.push(...rows); continue; }
    valid.push(...rows);
    const base = cents(known.get(purchaseId)!.base);
    if (base === null) continue;
    // Signed cents: stable largest-remainder allocation; do not multiply a purchase across sales.
    const negative = base < BigInt(0), abs = negative ? -base : base, denominator = scale * BigInt(100);
    const pieces = rows.map(l => { const p = decimal(l.percentage)!; const n = abs * p.n * (scale / p.scale); return { l, value: n / denominator, remainder: n % denominator }; });
    const target = roundRatio(abs * total, denominator);
    let residual = target - pieces.reduce((s, p) => s + p.value, BigInt(0));
    for (const p of pieces.slice().sort((a, b) => a.remainder === b.remainder ? a.l.id.localeCompare(b.l.id) : a.remainder > b.remainder ? -1 : 1)) {
      if (residual <= BigInt(0)) break; p.value++; residual--;
    }
    for (const p of pieces) costs.set(p.l.id, Number(negative ? -p.value : p.value) / 100);
  }
  return { valid, invalid, costs };
}
function empty(id: BusinessMetric['id'], label: string): BusinessMetric {
  return { id, label, income: 0, cost: null, knownCost: 0, estimatedCost: 0, margin: null, marginPct: null,
    personal: null, afterPersonal: null, weightPct: null, status: 'PENDIENTE', notes: [] };
}
function finalize(m: BusinessMetric, complete: boolean, state: BlockStatus = 'REAL') {
  m.status = complete ? state : 'PENDIENTE';
  if (complete && m.income !== null && m.cost !== null) {
    m.margin = money(m.income - m.cost);
    m.marginPct = m.income ? money(100 * m.margin / m.income) : null;
    m.afterPersonal = m.personal === null ? null : money(m.margin - m.personal);
  }
}
function canonicalCost(products: any[], purchases: Map<string, NativePurchase>) {
  let complete = true; const known: number[] = [], estimated: number[] = [];
  for (const p of products) {
    const c = raw(p, 'cost'), e = own(p, 'estimatedCost') || own(p, 'rawEstimatedCost') ? raw(p, 'estimatedCost') : 0;
    const sources = p.sources ?? [];
    const declaredReal = sources.filter((s: any) => s.status === 'REAL');
    // Receipt status is authoritative: the legacy REAL label does not validate OCR.
    const validated = declaredReal.filter((s: any) => s.sourceId && isValidatedBusinessPurchase(purchases.get(String(s.sourceId)) ?? {} as NativePurchase));
    const actualFragments = partial(validated.map((s: any) => numeric(s.amount)));
    const documentary = declaredReal.length > 0 && validated.length === declaredReal.length && c !== null && money(c) === actualFragments;
    const safe = !p.pending && !p.pendingCost && p.status !== 'PENDIENTE' && documentary && c !== null && e !== null;
    complete &&= safe;
    // Preserve nonzero observed fragments separately; never declare an undocumented zero as a full cost.
    known.push(actualFragments);
    if (e !== null) estimated.push(e);
  }
  const k = partial(known), e = partial(estimated);
  return { known: k, estimated: e, cost: complete ? money(k + e) : null, complete };
}
function allocatePersonal(period: BusinessPeriod, monthly: any) {
  const pool = centsValue(monthly.imputaciones?.totals?.poolCents);
  const io = centsValue(monthly.imputaciones?.blockPools?.ioTelecomCents);
  const draxton = centsValue(monthly.imputaciones?.blockPools?.draxtonGroupCents);
  const rows = [...period.blocks, period.unclassified];
  if (pool !== null && io !== null && draxton !== null && io + draxton === pool) {
    rows.forEach(r => r.personal = 0);
    period.blocks.find(b => b.id === 'IO_TELECOM')!.personal = io / 100;
    period.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!.personal = draxton / 100;
    period.total.personal = pool / 100;
  } else {
    rows.forEach(r => r.personal = null); period.total.personal = pool === null ? null : pool / 100;
    period.total.notes.push('Bolsa agregada conservada; reparto no conciliado, no se inventan horas ni una segunda bolsa.');
  }
  rows.forEach(r => { r.afterPersonal = r.margin === null || r.personal === null ? null : money(r.margin - r.personal); });
}
const centsValue = (v: unknown): number | null => /^-?\d+$/.test(String(v)) && Number.isSafeInteger(Number(v)) ? Number(v) : null;

export function buildBusinessBlocks(input: BusinessBlocksInput): BusinessBlocks {
  const { report } = input; const period = String(report?.period ?? '');
  if (!monthPattern.test(period) || report?.mode === 'contratado') throw Error('BUSINESS_BLOCKS_REPORT_INVALID');
  const purchases = new Map(input.purchases.map(p => [p.id, p]));
  const graph = validateBusinessLinks(input.links, input.purchases);
  const invalidSales = new Set(graph.invalid.map(l => l.issuedId));
  const projects = (report.references ?? []).filter((r: any) => r.key === 'draxton:billing:20261202:noviembre' && r.enabled === true && r.schema === 'draxton-billing-supplement-20261202-v1').flatMap((r: any) => r.projects ?? []);
  const documents: BusinessDocument[] = []; const identities = new Set<string>();
  for (const sale of input.sales) {
    if (identities.has(sale.id)) throw Error('BUSINESS_BLOCKS_DUPLICATE_SALE_ID'); identities.add(sale.id);
    if (['ANULADA', 'BORRADOR'].includes(sale.state ?? '')) continue;
    const links = graph.valid.filter(l => l.issuedId === sale.issuedId);
    const qualified = links.filter(l => { const p = purchases.get(l.purchaseId)!; return isWholesalePurchaseSupplier(p.provider) && isValidatedBusinessPurchase(p); });
    const pendingWholesale = links.some(l => isWholesalePurchaseSupplier(purchases.get(l.purchaseId)!.provider) && !isValidatedBusinessPurchase(purchases.get(l.purchaseId)!));
    const declaredAtxondo = projects.some((p: any) => p.invoiceNumber === sale.number && p.date === sale.date && cents(p.base) === cents(sale.base));
    const project = sale.projectEvidence || !!sale.projectId || declaredAtxondo;
    const inst = /^INST(?:\d{2})?$/.test(sale.series) || /^INST\d{2}\//.test(sale.number);
    if (!inst && !project && !qualified.length && !pendingWholesale && !sale.hasSupplierReference && !invalidSales.has(sale.issuedId ?? '')) continue;
    let block: Classification = qualified.length ? 'MAYORISTA' : project || inst ? 'INSTALACIONES_PROYECTOS' : 'SIN_CLASIFICAR';
    const notes = ['Libro nativo por fecha de factura; no sumado a LISTADO299 sin prueba de no solapamiento.'];
    if (sale.identityConflict || invalidSales.has(sale.issuedId ?? '') || sale.projectMixed || pendingWholesale || sale.hasSupplierReference && !qualified.length && !project) {
      block = 'SIN_CLASIFICAR'; notes.push('Pendiente clasificación: relación inválida, compra pendiente o referencia declarativa sin compra verificada; no se infiere MAYORISTA.');
    }
    if (inst && block === 'INSTALACIONES_PROYECTOS' && !project) notes.push('Resto INST en instalaciones como ámbito observado; sin detalle nativo no se acredita naturaleza completa ni se descarta una compra mayorista aún no vinculada.');
    if (qualified.length && block === 'MAYORISTA') notes.push('MAYORISTA acreditado exclusivamente por VinculacionFactura a compra validada IPS Norte, Arrow o V-Valley; cualquier serie.');
    if (declaredAtxondo) notes.push('DRAX26/96 · Proyectos Draxton Atxondo: declaración versionada; ya fuera de recurrentes. No se añade DRAX26/70 ni ofertas/OCR como coste.');
    if (sale.projectId && !declaredAtxondo) notes.push('Documento con vínculo nativo a proyecto: sólo ledger observado, sin consolidar ni inferir nuevos hitos o duplicar el ingreso del proyecto almacenado. DRAX26/70, si aparece, no se añade al segundo50 declarado de DRAX26/96.');
    const knownCost = partial(links.filter(l => isValidatedBusinessPurchase(purchases.get(l.purchaseId)!)).map(l => graph.costs.get(l.id) ?? null));
    documents.push({ id: sale.id, number: sale.number, date: sale.date, clientName: sale.clientName, block,
      subgroup: declaredAtxondo ? 'Proyectos Draxton Atxondo' : project ? 'Proyectos' : null,
      income: numeric(sale.base), cost: null, knownCost, margin: null, status: 'OBSERVADO_NO_CONSOLIDABLE',
      sourceHref: sale.nativeId !== null ? `/admin/finanzas/analitica-costes?facturaIspId=${sale.nativeId}` : `/admin/finanzas/analitica-costes?ventaId=${encodeURIComponent(sale.issuedId ?? sale.id)}`,
      notes: [...notes, 'Coste completo y periodo de servicio/hito pendientes; margen definitivo desconocido.'],
      purchaseDocuments: links.map(l => { const p = purchases.get(l.purchaseId)!; return { id: p.id, number: p.number ?? null, sourceHref: `/admin/finanzas/facturas/${encodeURIComponent(p.id)}`, status: p.state }; }),
    });
  }
  documents.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const months: BusinessPeriod[] = (report.monthly ?? []).filter((m: any) => monthPattern.test(m.month) && m.month.slice(0, 4) === period.slice(0, 4)).slice().sort((a: any, b: any) => a.month.localeCompare(b.month)).map((monthly: any) => {
    const blocks = (Object.keys(BUSINESS_BLOCK_LABELS) as BusinessBlockId[]).map(id => empty(id, BUSINESS_BLOCK_LABELS[id]));
    const by = (id: BusinessBlockId) => blocks.find(b => b.id === id)!;
    const unclassified = empty('SIN_CLASIFICAR', 'Sin clasificar · residual visible');
    const total = empty('TOTAL', 'Total económico · conciliación pendiente');
    const products = monthly.products ?? [], ioProducts = products.filter((p: any) => !['Servicios IT', 'Draxton telecomunicaciones'].includes(p.product));
    const io = by('IO_TELECOM'), draxton = by('DRAXTON_RECURRENTE'), it = by('IT_EXTERNO'), inst = by('INSTALACIONES_PROYECTOS');
    const oneOff = sum(ioProducts.map((p: any) => numeric(p.incomeOneOff) ?? 0));
    const ioIncome = sum(ioProducts.map((p: any) => raw(p, 'income')));
    io.income = ioIncome === null || oneOff === null ? null : money(ioIncome - oneOff);
    io.analyticalIncome = io.income;
    const costs = canonicalCost(ioProducts, purchases); io.knownCost = costs.known; io.estimatedCost = costs.estimated;
    io.cost = oneOff === 0 ? costs.cost : null;
    io.notes.push('Partición de productos canónicos del informe, sin Servicios IT ni Internet Draxton; puntual separado. Costes pendientes de recibida/OCR no son reales. Ubunet/Microsoft sin vínculo suficiente permanecen pendientes.');
    const pendingReceiptCost = sum(ioProducts.map((p: any) => raw(p, 'cost')));
    if (pendingReceiptCost !== null && money(pendingReceiptCost - costs.known) !== 0) io.notes.push(`Fragmentos de coste del informe sin validación documental completa: ${money(pendingReceiptCost - costs.known)} €; visibles como pendiente, no coste real ni margen cerrado. Estimaciones conservadas aparte.`);
    finalize(io, costs.complete && oneOff === 0, costs.estimated !== 0 ? 'ESTIMADO' : 'REAL');
    const itProducts = products.filter((p: any) => p.product === 'Servicios IT');
    const rows = (input.contractsByMonth[monthly.month] ?? []).filter(c => c.product === 'Servicios IT');
    const draxtonRows = rows.filter(c => c.ggccId && input.draxtonIds.includes(String(c.ggccId)));
    // Contract 2585 is explicit reviewed Binefar evidence; historic unidentified IT stays residual.
    const outside = rows.filter(c => String(c.contractCode) === '2585' && !draxtonRows.includes(c));
    const dIncome = sum(draxtonRows.map(c => raw(c, 'income'))), oIncome = sum(outside.map(c => raw(c, 'income')));
    const allIT = sum(itProducts.map((p: any) => raw(p, 'income')));
    const claimed = dIncome === null || oIncome === null ? null : money(dIncome + oIncome);
    const rowsIncome = sum(rows.map(c => raw(c, 'income')));
    const uniqueContracts = new Set(rows.map(c => String(c.contractCode))).size === rows.length;
    // Signed historic adjustments can make the residual negative; retain it when the same month's full rows reconcile.
    const validPartition = uniqueContracts && allIT !== null && claimed !== null && (rowsIncome === allIT || (allIT >= 0 ? claimed >= 0 && claimed <= allIT + 0.005 : claimed === allIT));
    const internet = sum(products.filter((p: any) => p.product === 'Draxton telecomunicaciones').map((p: any) => raw(p, 'income')));
    draxton.income = validPartition && internet !== null && dIncome !== null ? money(internet + dIncome) : internet;
    it.income = validPartition && outside.length > 0 ? oIncome : null;
    unclassified.analyticalIncome = allIT === null ? null : money(allIT - (validPartition ? claimed! : 0));
    unclassified.income = unclassified.analyticalIncome;
    if (unclassified.income !== 0) unclassified.notes.push('Residuo de Servicios IT sin identidad contractual Draxton/IT externo reconciliada; no se clasifica por producto completo ni por nombre.');
    it.analyticalIncome = it.income; it.notes.push('Binefar contrato 2585: ingreso conservado, coste completo y horas no acreditados. Siempre PENDIENTE; no recibe otra bolsa de personal.');
    draxton.analyticalIncome = draxton.income;
    const dMetric = input.draxtonMetricsByMonth?.[monthly.month];
    if (dMetric && numeric(dMetric.income) === draxton.income) {
      // Reuse the pre-existing external replacement once; never add the legacy IT cost again.
      const internetCost = canonicalCost(products.filter((p: any) => p.product === 'Draxton telecomunicaciones'), purchases);
      draxton.knownCost = internetCost.known;
      const aggregate = numeric(dMetric.knownCost);
      draxton.estimatedCost = aggregate === null ? null : money(aggregate - internetCost.known);
      // External aggregate is a preserved estimate, not newly validated payroll or supplier evidence.
      draxton.cost = dMetric.state === 'PENDIENTE' || !internetCost.complete ? null : numeric(dMetric.cost);
      finalize(draxton, draxton.cost !== null && dMetric.state !== 'PENDIENTE', dMetric.state === 'ESTIMADO' ? 'ESTIMADO' : 'REAL');
    }
    draxton.notes.push('Contratos nativos GGCC Draxton identificados del mismo mes + Internet una vez. Agregado externo conservado del informe: sustitución IT legado, comisión incluida una vez; no nuevo coste ni bolsa.');
    if (!dMetric) draxton.notes.push('Sin agregado Draxton del mismo mes: no se reconstruye coste con nóminas ni se aplica el mes seleccionado a otro mes.');
    inst.analyticalIncome = oneOff;
    const docs = documents.filter(d => d.date.slice(0, 7) === monthly.month);
    for (const id of ['INSTALACIONES_PROYECTOS', 'MAYORISTA'] as BusinessBlockId[]) {
      const b = by(id), ds = docs.filter(d => d.block === id);
      b.observedIncome = sum(ds.map(d => d.income)); b.income = b.observedIncome;
      b.knownCost = partial(ds.map(d => d.knownCost)); b.documents = ds.map(d => d.id); b.status = 'OBSERVADO_NO_CONSOLIDABLE';
      if (!ds.length && (!input.source.bookDateMax || monthly.month > input.source.bookDateMax.slice(0, 7))) b.income = null;
      b.notes.push('Importe observado por fecha de factura, NO ingreso adicional consolidado. Intersección con LISTADO299 desconocida; coste/margen completos pendientes.');
      if (id === 'MAYORISTA' && !ds.length) b.notes.push('Ninguna venta vinculada a compra mayorista verificada en esta lectura; no significa ausencia de negocio económico MAYORISTA.');
    }
    inst.notes.push(`Ingreso puntual ya en base analítica: ${oneOff === null ? 'desconocido' : oneOff} €. Se conserva aparte; no se suma al ledger observado.`);
    const pendingDocs = docs.filter(d => d.block === 'SIN_CLASIFICAR');
    unclassified.observedIncome = sum(pendingDocs.map(d => d.income)); unclassified.documents = pendingDocs.map(d => d.id);
    unclassified.knownCost = partial(pendingDocs.map(d => d.knownCost));
    const baseIncome = sum(products.map((p: any) => raw(p, 'income')));
    const partition = sum([io.analyticalIncome ?? null, draxton.analyticalIncome ?? null, it.analyticalIncome ?? null, oneOff, unclassified.analyticalIncome ?? null]);
    const knownBaseIncome = partial(products.map((p: any) => raw(p, 'income') ?? numeric(p.knownIncome)));
    const incomeIncompleteCount = products.filter((p: any) => raw(p, 'income') === null).length;
    if (incomeIncompleteCount) io.notes.push('Ingreso incompleto por períodos de servicio no acreditados; el subtotal conocido se conserva en el puente, no sustituye el total pendiente.');
    total.income = null; total.cost = null; total.knownCost = null; total.estimatedCost = null;
    total.notes.push('No existe conciliación fiscal ni prueba de no solapamiento del ledger con LISTADO299. Total económico y pesos null; base conservada sólo en el puente, sin segunda suma.');
    const result: BusinessPeriod = { month: monthly.month, blocks, unclassified, total, reconciliation: {
      baseIncome, knownBaseIncome, incomeIncompleteCount, analyticalPartitionIncome: partition, analyticalDifference: baseIncome === null || partition === null ? null : money(baseIncome - partition),
      observedLedgerIncome: partial(docs.map(d => d.income)), excludedLedgerIncome: partial(docs.map(d => d.income)), fiscalReconciled: false, overlap: 'UNKNOWN',
    } };
    allocatePersonal(result, monthly); return result;
  });
  const selected = months.find(m => m.month === period); if (!selected) throw Error('BUSINESS_BLOCKS_MONTH_UNAVAILABLE');
  const ytdMonths = months.filter(m => m.month! <= period);
  const merge = (rows: BusinessMetric[]): BusinessMetric => {
    const metric: BusinessMetric = { ...empty(rows[0].id, rows[0].label), income: sum(rows.map(r => r.income)), cost: sum(rows.map(r => r.cost)), knownCost: sum(rows.map(r => r.knownCost)), estimatedCost: sum(rows.map(r => r.estimatedCost)), personal: sum(rows.map(r => r.personal)),
      analyticalIncome: sum(rows.map(r => r.analyticalIncome ?? null)), observedIncome: sum(rows.map(r => r.observedIncome ?? null)),
      notes: [...new Set(rows.flatMap(r => r.notes))], documents: rows.flatMap(r => r.documents ?? []) };
    finalize(metric, rows.every(r => r.status === 'REAL' || r.status === 'ESTIMADO') && metric.cost !== null, rows.some(r => r.status === 'ESTIMADO') ? 'ESTIMADO' : 'REAL');
    if (rows.some(r => r.status === 'OBSERVADO_NO_CONSOLIDABLE')) metric.status = 'OBSERVADO_NO_CONSOLIDABLE';
    return metric;
  };
  const ytd: BusinessPeriod = { blocks: selected.blocks.map((b, i) => merge(ytdMonths.map(m => m.blocks[i]))), unclassified: merge(ytdMonths.map(m => m.unclassified)), total: merge(ytdMonths.map(m => m.total)), reconciliation: {
    baseIncome: sum(ytdMonths.map(m => m.reconciliation.baseIncome)), analyticalPartitionIncome: sum(ytdMonths.map(m => m.reconciliation.analyticalPartitionIncome)), analyticalDifference: sum(ytdMonths.map(m => m.reconciliation.analyticalDifference)),
    knownBaseIncome: partial(ytdMonths.map(m => m.reconciliation.knownBaseIncome)), incomeIncompleteCount: ytdMonths.reduce((n, m) => n + m.reconciliation.incomeIncompleteCount, 0),
    observedLedgerIncome: partial(ytdMonths.map(m => m.reconciliation.observedLedgerIncome)), excludedLedgerIncome: partial(ytdMonths.map(m => m.reconciliation.excludedLedgerIncome)), fiscalReconciled: false, overlap: 'UNKNOWN',
  } };
  return { engine: BUSINESS_BLOCKS_ENGINE, period, generatedAt: report.generatedAt, months, ytd, selected, documents,
    notes: ['Cinco bloques de negocio excluyentes y residual visible Sin clasificar; vista analítica de lectura, no una reconciliación fiscal.',
      `Libro STAGING: ${input.source.bookCount} facturas, hasta ${input.source.bookDateMax ?? 'fecha desconocida'}; meses posteriores no cerrados. La ausencia de libro no es ingreso económico cero.`,
      'Líneas/contratos/facturas nativos y base ya calculada conservada; no se añade el libro completo, referencias, proyectos ofertados ni snapshots como operaciones nuevas.',
      'Pesos sobre total económico pendientes: no se publican porcentajes con bases mezcladas ni pesos que superen 100 %. La bolsa agregada vigente se conserva al céntimo, sin costes individuales.'],
    source: { ...input.source, invalidRelationshipCount: graph.invalid.length, fiscalReconciled: false, overlap299: 'UNKNOWN', individualEmployeeCostsIncluded: false },
  };
}
