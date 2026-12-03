import { money, normalize, PRODUCT_LABELS } from './engine';
import { monthSchema, sourceHash } from './types';

/** Private staging engine: canonical income, complete external IT replacement, one personal deduction. */
export const CONSOLIDADO_PERSONAL_ENGINE = '2026-12-02.consolidado-personal-v5-commission-once';
export type ConsolidatedState = 'REAL' | 'ESTIMADO' | 'PENDIENTE';
export type DraxtonMonthlyExternalCost = {
  /** Payroll assignments + non-Internet suppliers + guards. Internet is already canonical. */
  externalCost: number | null;
  /** Evidenced external fragments only; never a fallback for the complete external cost. */
  knownExternalCost?: number | null;
  state: ConsolidatedState;
  basis: string[];
  sourceHash: string;
  commercialCommission?: { externalAmount:number|null; internetAmount:number|null; contractedAmount:number|null; contracts:number; state:'ESTIMADO'|'PENDIENTE' };
};
export type ConsolidatedMetric = {
  income: number | null;
  cost: number | null;
  margin: number | null;
  /** Percentage points, not a 0..1 ratio; negative margins remain negative. */
  marginPct: number | null;
  /** Sum of evidenced cost fragments, NOT a claim of complete cost coverage; may be a zero lower bound. */
  knownCost: number | null;
  /** Income less known costs only: an incomplete upper limit, never a confirmed margin. */
  provisionalMargin: number | null;
  provisionalMarginPct: number | null;
  afterPersonalProvisional: number | null;
  afterPersonalProvisionalMarginPct: number | null;
  /** Public canonical product/basis descriptors only; never customer, employee or document identifiers. */
  gaps: string[];
  personalPool: number | null;
  afterPersonal: number | null;
  afterPersonalMarginPct: number | null;
  state: ConsolidatedState;
  sourceBasis: string[];
  /** Missing billing is not a documented loss. Income/cost loaded remain visible separately. */
  billingPending: boolean;
  billingMessage: string | null;
  commercialCommission?: { amount:number|null; includedOnce:boolean; state:'ESTIMADO'|'PENDIENTE'; additionalCost:0 };
};
export type ConsolidatedOutput = {
  engine: string;
  period: string;
  month: ConsolidatedMetric;
  ytd: ConsolidatedMetric;
  annual: ConsolidatedMetric;
  byMonth: Record<string, ConsolidatedMetric>;
  ioTelecom: ConsolidatedMetric;
  draxtonGroup: ConsolidatedMetric;
  sourceHash: string;
  /** Whole-context hashes only; no employee, assignment, document or per-person keys. */
  sourcePrivate: { imputacionesHash: string; area5Hash: string; draxtonCostsHash: string; draxtonPersonalHash: string | null };
  notes: string[];
};

type Component = Pick<ConsolidatedMetric, 'income' | 'cost' | 'knownCost' | 'provisionalMargin' | 'provisionalMarginPct' | 'afterPersonalProvisional' | 'afterPersonalProvisionalMarginPct' | 'gaps' | 'state'> & { basis: string[]; commercialCommission?:ConsolidatedMetric['commercialCommission'] };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const sumKnown = (values: Array<number | null>): number | null => values.some(v => v === null) ? null : values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
// Missing fragments add nothing to this lower bound, but never make the complete cost zero.
const sumPartial = (values: Array<number | null>): number => values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
const isInternet = (p: any) => p?.product === 'Draxton telecomunicaciones';
const privateHash = (value: unknown): string => sourceHash(JSON.parse(JSON.stringify(value ?? null)));
const isIT = (p: any) => p?.product === 'Servicios IT';
const noSupplierCost = new Set(['Comisiones Aire', 'Comisiones Xfera', 'Hotspot', 'Servicios IO sin coste de proveedor']);
const publicProduct = (p: any): string => PRODUCT_LABELS.includes(p?.product) ? p.product : 'Otros';
const raw = (p: any, field: string): number | null => {
  const key = `raw${field[0].toUpperCase()}${field.slice(1)}`;
  // An explicit raw null is evidence of absence, not permission to use the displayed fallback.
  const value = Object.prototype.hasOwnProperty.call(p, key) ? p[key] : p?.[field];
  return finite(value) ? value : null;
};
const mergeState = (states: ConsolidatedState[]): ConsolidatedState => states.includes('PENDIENTE') ? 'PENDIENTE' : states.includes('ESTIMADO') ? 'ESTIMADO' : 'REAL';
const blocksProvisional = (gaps: string[]): boolean => gaps.includes('DRAXTON_EXTERNAL_COST_PENDING') || gaps.includes('SERVICIOS_IT_EXTERNAL_COST_SCOPE_UNKNOWN') || gaps.includes('SERVICIOS_IT_INCOME_RECONCILIATION_PENDING') || gaps.includes('DRAXTON_BILLING_MISSING') || gaps.includes('DRAXTON_COMMISSION_PENDING');

function component(income: number | null, cost: number | null, knownCost: number | null, state: ConsolidatedState, basis: string[], gaps: string[]): Component {
  const uniqueGaps = [...new Set(gaps)];
  const provisional = income === null || knownCost === null || blocksProvisional(uniqueGaps) ? null : money(income - knownCost);
  return {
    income, cost, knownCost, state, basis, gaps: uniqueGaps,
    provisionalMargin: provisional,
    provisionalMarginPct: provisional === null || !income ? null : money(100 * (income - knownCost!) / income),
    afterPersonalProvisional: null, afterPersonalProvisionalMarginPct: null,
  };
}

export function hasConsolidatedPersonalContext(extra: any): boolean {
  const contexts = extra?.imputacionesByMonth;
  return !!contexts && typeof contexts === 'object' && !Array.isArray(contexts) && Object.keys(contexts).length > 0;
}

function metric(c: Component, pool: number | null, poolState: ConsolidatedState = 'REAL', poolBasis: string[] = []): ConsolidatedMetric {
  const { income, cost, knownCost } = c;
  const margin = income === null || cost === null || c.state === 'PENDIENTE' ? null : money(income - cost);
  const after = margin === null || pool === null ? null : money(income! - cost! - pool);
  const afterProvisional = c.provisionalMargin === null || pool === null ? null : money(income! - knownCost! - pool);
  return {
    income: income === null ? null : money(income), cost: cost === null ? null : money(cost),
    margin, marginPct: margin === null || !income ? null : money(100 * (income - cost!) / income),
    knownCost: knownCost === null ? null : money(knownCost),
    provisionalMargin: c.provisionalMargin, provisionalMarginPct: c.provisionalMarginPct,
    afterPersonalProvisional: afterProvisional,
    afterPersonalProvisionalMarginPct: afterProvisional === null || !income ? null : money(100 * (income - knownCost! - pool!) / income),
    gaps: [...new Set([...c.gaps, ...(pool === null ? ['PERSONAL_POOL_PENDING'] : [])])],
    personalPool: pool === null ? null : money(pool), afterPersonal: after,
    afterPersonalMarginPct: after === null || !income ? null : money(100 * (income - cost! - pool!) / income),
    state: mergeState([c.state, pool === null ? 'PENDIENTE' : poolState]),
    sourceBasis: [...new Set([...c.basis, ...poolBasis, ...(c.gaps.length ? ['PROVISIONAL_MARGIN:KNOWN_COSTS_ONLY_INCOMPLETE_UPPER_LIMIT'] : [])])],
    billingPending: c.gaps.includes('DRAXTON_BILLING_MISSING'),
    billingMessage: c.gaps.includes('DRAXTON_BILLING_MISSING') ? 'Mes abierto: falta facturación de Draxton' : null,
    ...(c.commercialCommission ? {commercialCommission:c.commercialCommission} : {}),
  };
}

/** Product pending is documentary coverage, not always unknown amount: estimated gaps are usable provisionally. */
function canonical(products: any[], label: string, replaceITCost = false): Component {
  const gaps: string[] = [];
  const incomes = products.map(p => {
    const income = p.incomePending ? null : raw(p, 'income');
    if (income === null) gaps.push(`PRODUCT_INCOME_PENDING:${publicProduct(p)}`);
    return income;
  });
  const states: ConsolidatedState[] = [];
  const knownCosts: number[] = [];
  const costs = products.map(p => {
    // No legacy IT fragment is retained: this entire cost class is externally replaced.
    if (replaceITCost && isIT(p)) return 0;
    const actual = raw(p, 'cost');
    const estimated = Object.prototype.hasOwnProperty.call(p, 'rawEstimatedCost') || Object.prototype.hasOwnProperty.call(p, 'estimatedCost') ? raw(p, 'estimatedCost') : 0;
    const critical = actual === null || estimated === null || p.criticalUnknownCost === true || p.costKnown === false;
    // Uncovered supplier obligations with neither a complete estimate nor explicit known amount remain unknown.
    const uncovered = (p.pending || p.pendingCost || p.status === 'PENDIENTE') && !estimated && !noSupplierCost.has(p.product) && p.costKnown !== true;
    // Signed raw fragments, including credits, remain evidence. Unknown displayed zeros are not evidence.
    const documentedZero = !critical && !uncovered;
    for (const value of [actual, estimated]) if (value !== null && (value !== 0 || documentedZero)) knownCosts.push(value);
    if (critical || uncovered) { states.push('PENDIENTE'); gaps.push(`PRODUCT_COST_PENDING:${publicProduct(p)}`); return null; }
    states.push(estimated !== 0 || p.status === 'ESTIMADO' ? 'ESTIMADO' : 'REAL');
    return actual! + estimated!;
  });
  const income = sumKnown(incomes), cost = sumKnown(costs);
  return component(income, cost, sumPartial(knownCosts), income === null || cost === null ? 'PENDIENTE' : mergeState(states), [`REPORT_CANONICAL:${label}`, 'COST_CANONICAL:RAW_REAL_PLUS_ESTIMATED'], gaps);
}

function add(components: Component[], label: string): Component {
  const income = sumKnown(components.map(c => c.income)), cost = sumKnown(components.map(c => c.cost));
  return component(income, cost, sumPartial(components.map(c => c.knownCost)), income === null || cost === null ? 'PENDIENTE' : mergeState(components.map(c => c.state)), [`AGGREGATE:${label}`, ...components.flatMap(c => c.basis)], components.flatMap(c => c.gaps));
}

/** Identity evidence is read privately; only canonical class descriptors leave this module. */
function itIdentity(c: any, extra: any): 'DRAXTON' | 'OTHER' | 'UNKNOWN' {
  const linked = (extra.ggcc ?? []).find((g: any) => c.ggccId != null && String(g.id) === String(c.ggccId));
  const identity = normalize(`${c.clientName ?? ''} ${linked?.codigoContrato ?? ''} ${linked?.titulo ?? ''}`);
  if (/\bdraxton\b|\bdrx\b/.test(identity)) return 'DRAXTON';
  const client = normalize(c.clientName);
  return !!client && !/^(cliente sin identificar|sin identificar|desconocido|unknown)$/.test(client) ? 'OTHER' : 'UNKNOWN';
}

/** Shared private classification for documentary coverage; never returns identifiers in DTO. */
export function isDraxtonMonthlyContract(contract: any, extra: any): boolean {
  return isInternet(contract) || isIT(contract) && itIdentity(contract, extra) === 'DRAXTON';
}

function partitionIT(monthResult: any, report: any, extra: any): { draxton: Component; other: Component } {
  const products = (monthResult.products ?? []).filter(isIT);
  const itIncome = sumKnown(products.map((p: any) => p.incomePending ? null : raw(p, 'income')));
  const contracts = extra.consolidadoContractsByMonth?.[monthResult.month] ?? monthResult.contracts ?? (monthResult.month === report.period ? report.contracts : []) ?? [];
  const rows = contracts.filter(isIT).filter((c: any) => {
    const estimated = Object.prototype.hasOwnProperty.call(c, 'rawEstimatedCost') || Object.prototype.hasOwnProperty.call(c, 'estimatedCost') ? raw(c, 'estimatedCost') : 0;
    return c.incomePending || raw(c, 'income') !== 0 || raw(c, 'cost') !== 0 || estimated !== 0;
  });
  const draxtonRows = rows.filter((c: any) => itIdentity(c, extra) === 'DRAXTON');
  const otherRows = rows.filter((c: any) => itIdentity(c, extra) === 'OTHER');
  const unknownRows = rows.filter((c: any) => itIdentity(c, extra) === 'UNKNOWN');
  const d = canonical(draxtonRows, 'IT_DRAXTON_IDENTIFIED_MONTHLY_CONTRACTS', true);
  const o = canonical(otherRows.map((c: any) => {
    const estimated = Object.prototype.hasOwnProperty.call(c, 'rawEstimatedCost') || Object.prototype.hasOwnProperty.call(c, 'estimatedCost') ? raw(c, 'estimatedCost') : 0;
    const incomplete = c.hasCost === false || c.pending || c.pendingCost || c.status === 'PENDIENTE' || c.status === 'ESTIMADO' || estimated !== 0;
    return { ...c, ...(incomplete ? { costKnown: false } : {}) };
  }), 'IT_NON_DRAXTON_MONTHLY_CONTRACTS');
  const u = canonical(unknownRows, 'IT_UNIDENTIFIED_MONTHLY_CONTRACTS');
  const rowsIncome = sumKnown(rows.map((c: any) => c.incomePending ? null : raw(c, 'income')));
  const delta = itIncome === null || rowsIncome === null ? null : itIncome - rowsIncome;
  const scopeUnknown = itIncome === null || rowsIncome === null || unknownRows.length > 0 || delta === null || money(delta) !== 0;
  const othersIncome = itIncome === null || d.income === null ? null : itIncome - d.income;
  // The difference remains in IO, not falsely attributed to Draxton. Unknown scope has no complete cost claim.
  // Unidentified IT costs may already belong to the external Draxton replacement; do not sum them twice.
  const other = component(othersIncome, scopeUnknown ? null : o.cost, o.knownCost,
    scopeUnknown ? 'PENDIENTE' : o.state,
    [...o.basis, ...u.basis, 'SERVICIOS_IT_PARTITION:CANONICAL_INCOME_RECONCILED', 'SERVICIOS_IT_NON_DRAXTON:IO_AND_OTHERS'],
    [...o.gaps, ...u.gaps, ...(scopeUnknown ? ['SERVICIOS_IT_EXTERNAL_COST_SCOPE_UNKNOWN', 'SERVICIOS_IT_INCOME_RECONCILIATION_PENDING'] : [])]);
  // Unreconciled excess rows cannot establish a credible Draxton revenue figure.
  const excess = delta !== null && money(delta) < 0;
  return { draxton: excess ? component(null, d.cost, d.knownCost, 'PENDIENTE', d.basis, ['SERVICIOS_IT_INCOME_RECONCILIATION_PENDING']) : d, other };
}

function draxton(monthResult: any, extra: any, identifiedIT: Component): Component {
  const internet = canonical((monthResult.products ?? []).filter(isInternet), 'DRAXTON_INTERNET_CANONICAL');
  const canonicalGroup = add([identifiedIT, internet], 'DRAXTON_IDENTIFIED_IT_PLUS_INTERNET');
  const external: DraxtonMonthlyExternalCost | undefined = extra.draxtonCostsByMonth?.[monthResult.month];
  const known = !!external && finite(external.externalCost) && external.externalCost >= 0 && ['REAL', 'ESTIMADO'].includes(external.state);
  const commission=external?.commercialCommission;
  const canonicalCommission=(monthResult.products??[]).filter(isInternet).flatMap((p:any)=>p.sources??[]).filter((s:any)=>normalize(s.provider)==='empresa consultora');
  const sourceKeys=canonicalCommission.map((s:any)=>s.source);
  const commissionCovered=!commission || commission.state==='ESTIMADO' && finite(commission.externalAmount) && finite(commission.internetAmount) && commission.externalAmount>=0 && commission.internetAmount>=0 && known && commission.externalAmount<=external!.externalCost! && canonicalCommission.every((s:any)=>typeof s.source==='string'&&finite(s.amount)&&['REAL','ESTIMADO'].includes(s.status)) && new Set(sourceKeys).size===sourceKeys.length;
  // The external consultant subtotal is already included. Only absent Internet consultant cost is added.
  const commissionAddon=commissionCovered&&commission&&!canonicalCommission.length?commission.internetAmount!:0;
  const includedCommission=commissionCovered&&commission?money(commission.externalAmount!+(canonicalCommission.length?canonicalCommission.reduce((sum:number,s:any)=>sum+s.amount,0):commission.internetAmount!)):null;
  const cost = known && canonicalGroup.cost !== null && commissionCovered ? canonicalGroup.cost + external!.externalCost! + commissionAddon : null;
  const partialExternal = finite(external?.knownExternalCost) && external.knownExternalCost >= 0 ? external.knownExternalCost : null;
  const knownCost = sumPartial([canonicalGroup.knownCost, known ? external!.externalCost! : partialExternal,commissionAddon]);
  const billing = extra.draxtonBillingByMonth?.[monthResult.month] ?? monthResult.draxtonBilling;
  const missingBilling = billing?.expected === true && billing?.sourceLineCount === 0;
  const result=component(canonicalGroup.income, cost, knownCost,
    cost === null || missingBilling ? 'PENDIENTE' : mergeState([canonicalGroup.state, external!.state]),
    // External basis may contain private documentary locators. Hash it, never publish its strings.
    [...canonicalGroup.basis, 'SERVICIOS_IT_SCOPE:DRAXTON_IDENTIFIED_MONTHLY_CONTRACTS_ONLY',
      'COST_IT:DRAXTON_LEGACY_REPLACEMENT_BY_EXTERNAL_AGGREGATE', 'INTERNET_DRAXTON:CANONICAL_ONCE',
      known ? `DRAXTON_EXTERNAL:${external!.state}` : 'DRAXTON_EXTERNAL:PENDIENTE',...(commission?['COMMISSION_COMMERCIAL:INCLUDED_ONCE_ESTIMATED_CONTRACT_REFERENCE']:[])],
    [...canonicalGroup.gaps, ...(!known ? ['DRAXTON_EXTERNAL_COST_PENDING'] : []), ...(!commissionCovered?['DRAXTON_COMMISSION_PENDING']:[]), ...(missingBilling ? ['DRAXTON_BILLING_MISSING'] : [])]);
  if(commission)result.commercialCommission={amount:includedCommission,includedOnce:commissionCovered&&commission.contracts>0,state:commissionCovered?'ESTIMADO':'PENDIENTE',additionalCost:0};
  return result;
}

function personalPool(monthResult: any, context: any): { amount: number | null; state: ConsolidatedState; basis: string[] } {
  // The report projection is authoritative. A private projection must never override its aggregate.
  const value = monthResult.imputaciones?.totals?.poolCents;
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const amount = /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) / 100 : null;
  const estimated = monthResult.imputaciones?.state === 'ESTIMADO' || (context?.costs ?? []).some((c: any) => c.estimated === true || c.costBasis === 'ESTIMATED_AREA5' || c.costSource === 'MANUAL');
  const state: ConsolidatedState = amount === null ? 'PENDIENTE' : estimated ? 'ESTIMADO' : 'REAL';
  return { amount, state, basis: [`PERSONAL_POOL:REPORT_MONTHLY_AGGREGATE:${state}`, 'PERSONAL_POOL:DEDUCTED_ONCE'] };
}

function personalBlocks(monthResult: any, pool: number | null, billingPending: boolean): { io: number | null; draxton: number | null } {
  // Total pool may be known while its revenue-weighted allocation is not yet credible.
  if (pool === null || billingPending) return { io: null, draxton: null };
  if (pool === 0) return { io: 0, draxton: 0 };
  const blocks = monthResult.imputaciones?.blockPools;
  const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const io = text(blocks?.ioTelecomCents), draxton = text(blocks?.draxtonGroupCents);
  if (![io, draxton].every(v => /^-?\d+$/.test(v) && Number.isSafeInteger(Number(v)))) return { io: null, draxton: null };
  if (BigInt(io) + BigInt(draxton) !== BigInt(Math.round(pool * 100))) return { io: null, draxton: null };
  return { io: Number(io) / 100, draxton: Number(draxton) / 100 };
}

function combine(metrics: ConsolidatedMetric[], label: string): ConsolidatedMetric {
  return metric(component(sumKnown(metrics.map(m => m.income)), sumKnown(metrics.map(m => m.cost)), sumPartial(metrics.map(m => m.knownCost)), mergeState(metrics.map(m => m.state)), [`AGGREGATE:${label}`, ...metrics.flatMap(m => m.sourceBasis)], metrics.flatMap(m => m.gaps)), sumKnown(metrics.map(m => m.personalPool)), mergeState(metrics.map(m => m.state)));
}

/** No private staging context means no new public fields and no change to the legacy engine. */
export function buildConsolidatedPersonal(report: any, extra: any = {}): ConsolidatedOutput | undefined {
  if (!hasConsolidatedPersonalContext(extra) || report?.mode === 'contratado') return undefined;
  const period = String(report?.period ?? ''); monthSchema.parse(period);
  const contexts = extra.imputacionesByMonth;
  const monthly = (report.monthly ?? []).filter((m: any) => monthSchema.safeParse(m.month).success && m.month.slice(0, 4) === period.slice(0, 4)).slice().sort((a: any, b: any) => a.month.localeCompare(b.month));
  const rows = monthly.map((m: any) => {
    // Broad IO canonical class includes SaaS, own-network and Others, not merely telecom providers.
    const it = partitionIT(m, report, extra);
    const io = add([canonical((m.products ?? []).filter((p: any) => !isInternet(p) && !isIT(p)), 'IO_CANONICAL_EXCLUDING_SERVICIOS_IT_AND_DRAXTON_INTERNET'), it.other], 'IO_TELECOM_AND_OTHERS');
    const group = draxton(m, extra, it.draxton), pool = personalPool(m, contexts[m.month]);
    const combined = add([io, group], 'CONSOLIDATED');
    // Product income remains authoritative even when private contract attribution is unavailable or inconsistent.
    const canonicalIncome = sumKnown((m.products ?? []).map((p: any) => p.incomePending ? null : raw(p, 'income')));
    const total = component(canonicalIncome, combined.cost, combined.knownCost, canonicalIncome === null ? 'PENDIENTE' : combined.state, combined.basis, combined.gaps);
    const blocks = personalBlocks(m, pool.amount, group.gaps.includes('DRAXTON_BILLING_MISSING'));
    const blockBasis = [...pool.basis, 'PERSONAL_ALLOCATION:REPORT_CLIENTS_CONFIGURED_WEIGHTS'];
    return { month: m.month, consolidated: metric(total, pool.amount, pool.state, pool.basis), io: metric(io, blocks.io, pool.state, blockBasis), draxton: metric(group, blocks.draxton, pool.state, blockBasis) };
  });
  const selected = rows.find((r: any) => r.month === period);
  if (!selected) throw new Error('CONSOLIDADO_MONTH_UNAVAILABLE');
  const sourcePrivate = {
    imputacionesHash: privateHash(Object.fromEntries(Object.entries(contexts).map(([m, ctx]: [string, any]) => [m, ctx.fingerprint ?? privateHash({ config: ctx.config ?? null, costs: ctx.costs ?? [] })]))),
    area5Hash: privateHash(Object.fromEntries(Object.entries(contexts).map(([m, ctx]: [string, any]) => [m, ctx.costs ?? []]))),
    draxtonCostsHash: privateHash(extra.draxtonCostsByMonth ?? {}),
    draxtonPersonalHash: typeof contexts[period]?.draxtonPersonalFingerprint === 'string' && /^[a-f0-9]{64}$/.test(contexts[period].draxtonPersonalFingerprint) ? contexts[period].draxtonPersonalFingerprint : null,
  };
  return {
    engine: CONSOLIDADO_PERSONAL_ENGINE, period, month: selected.consolidated,
    ytd: combine(rows.filter((r: any) => r.month <= period).map((r: any) => r.consolidated), 'YTD'),
    annual: combine(rows.map((r: any) => r.consolidated), 'ANNUAL'),
    byMonth: Object.fromEntries(rows.map((r: any) => [r.month, r.consolidated])),
    ioTelecom: selected.io, draxtonGroup: selected.draxton,
    sourceHash: sourceHash({ engine: CONSOLIDADO_PERSONAL_ENGINE, private: sourcePrivate, rows }), sourcePrivate,
    notes: [
      'Ingreso consolidado exclusivamente canónico facturado/devengado; no se añade ingreso contractual ni previsión del módulo Draxton.',
      'IO telecom y otros: red propia, SaaS, Otros e IT no Draxton; cualquier ingreso IT sin reconciliar permanece en IO con brecha de alcance.',
      'Draxton grupo: ingreso de contratos IT mensuales identificados por cliente o vínculo GGCC Draxton, más Internet Draxton canónico.',
      'El agregado externo sustituye sólo el coste IT Draxton legado, incluso nómina enlazada; IT ajeno conserva costes contractuales canónicos e Internet se suma una vez.',
      'Estimaciones con importe permiten margen provisional ESTIMADO; una obligación crítica sin coste mantiene null/PENDIENTE.',
      'Margen sobre costes conocidos · incompleto: límite superior estimado, no margen confirmado; las brechas no se convierten en coste cero.',
      'Sin agregado externo IT conocido o con alcance IT ajeno incierto no se publica margen provisional consolidado, aunque haya otros costes conocidos.',
      'La bolsa mensual se reparte por las mismas imputaciones de clientes y pesos vigentes: Internet Draxton en Draxton grupo; resto en IO telecom. Los bloques suman la bolsa consolidada, que se resta una sola vez. Área 5 de referencia sigue siendo ESTIMADO.',
      'Un mes activo sin líneas de facturación Draxton permanece abierto: no publica pérdidas ni márgenes consolidados ni completa ingresos con cuota contratada. El reparto ponderado queda pendiente hasta cargar facturación.',
    ],
  };
}
