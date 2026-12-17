import { createHash } from 'node:crypto';

/** Pure STAGING cost projection. No readers, native mutations or provider modules. */
export const DOCUMENTARY_PROJECTION_SCHEMA = 'DOCUMENTARY_ATTRIBUTION_STAGING_V1' as const;
export interface DocumentaryAllocation {
  contractCode?: string; structureLabel?: string; amountCents: number;
  /** Explicit carrier-map policy: known supplier cost, recipient still unverified. */
  pendingLabel?: string; pendingProduct?: string;
}
export interface DocumentarySourceReservation { product: string; source: string; sourceId?: string; amountCents: number }
export interface DocumentaryContractSource { contractCode: string; source: string; provider: string; sourceId?: string }
export interface DocumentaryContractEstimate extends DocumentaryContractSource { product: string }
export interface DocumentaryResidualReplay extends DocumentarySourceReservation { allocations: DocumentaryAllocation[] }
export interface DocumentaryPool {
  key: string; provider: string; amountCents: number; status: 'REAL' | 'ESTIMADO'; source: string;
  sourceId?: string; invoiceNumber?: string; sourceMonth?: string; description: string;
  allocations: DocumentaryAllocation[]; replaceSourceKeys: string[];
  /** Compatibility field: only exact Xfera sources on these contracts, never provider-wide. */
  replaceProviderOnContractCodes?: string[];
  reserveFromSource?: DocumentarySourceReservation[];
  removeContractSources?: DocumentaryContractSource[];
  /** Explicit November 5022 declaration: cancel only this contract's exact EST shares. */
  replaceContractEstimates?: DocumentaryContractEstimate[];
  /** Explicit residual replay after exact old placements are withdrawn; no new product budget. */
  replayResidual?: DocumentaryResidualReplay[];
}
export interface DocumentaryPlan { id: string; month: string; pools: DocumentaryPool[]; notes: string[]; pending: string[] }
export interface DocumentaryProjectionOptions { enabled: true; environment: 'STAGING'; basis?: 'OWN_MONTH_AFTER_RECONCILIATION_AND_BILLED_BEFORE_ANNUAL' }
type Row = Record<string, any>;
type Path = Array<string | number>;
type Patch = { path: Path; present: boolean; value?: any; afterHash: string };
type Money = { real: bigint; estimated: bigint };
const ZERO = BigInt(0);
const own = (r: Row, k: string | number) => Object.prototype.hasOwnProperty.call(r, k);
const rows = (v: any): Row[] => Array.isArray(v) ? v : [];
const numeric = (v: any): v is number => typeof v === 'number' && Number.isFinite(v);
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
function fail(code: string): never { throw new Error(`DOCUMENTARY_${code}`); }
function stable(v: any): string {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}
const hash = (v: any) => createHash('sha256').update(stable(v)).digest('hex');
function integer(v: unknown): bigint { if (typeof v !== 'number' || !Number.isSafeInteger(v)) fail('UNSAFE_CENTS'); return BigInt(v); }
/** Decimal rounding, including negative credits, independent of binary epsilon. */
function cents(v: any): bigint {
  if (!numeric(v)) fail('INVALID_AMOUNT');
  const [mantissa, exponent = '0'] = String(v).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  const sign = units < ZERO ? -BigInt(1) : BigInt(1), abs = units < ZERO ? -units : units;
  const divisor = scale > 2 ? BigInt(10) ** BigInt(scale - 2) : BigInt(1);
  const result = sign * (scale <= 2 ? abs * BigInt(10) ** BigInt(2 - scale) : abs / divisor + (abs % divisor * BigInt(2) >= divisor ? BigInt(1) : ZERO));
  if (!Number.isSafeInteger(Number(result))) fail('UNSAFE_CENTS');
  return result;
}
function euro(v: bigint): number { if (!Number.isSafeInteger(Number(v))) fail('UNSAFE_CENTS'); return Number(v) / 100; }
const raw = (r: Row, field: string) => own(r, `raw${field[0].toUpperCase()}${field.slice(1)}`) ? r[`raw${field[0].toUpperCase()}${field.slice(1)}`] : r[field];
const amount = (r: Row, field: string) => numeric(raw(r, field)) ? cents(raw(r, field)) : ZERO;
const money = (r: Row): Money => ({ real: amount(r, 'cost'), estimated: amount(r, 'estimatedCost') });
const sum = (ss: Row[], status: string) => ss.filter(s => s.status === status).reduce((a, s) => a + cents(s.amount), ZERO);
const same = (a: Row, b: Row) => a.source === b.source && a.provider === b.provider && (a.sourceId ?? null) === (b.sourceId ?? null);
const identity = (s: Row) => stable([s.provider, s.source, s.sourceId ?? null]);
const protectedProduct = (p: any) => String(p).startsWith('Draxton') || p === 'Servicios IT';
const text = (s: any) => typeof s === 'string' && !!s.trim() && !s.includes('*');
function sourceValid(s: Row) { if (!text(s.source) || !text(s.provider) || !['REAL', 'ESTIMADO'].includes(s.status) || !numeric(s.amount)) fail('SOURCE_UNPROVEN'); cents(s.amount); }
function financialCensus(r: Row): Row {
  const fields = ['product', 'contractCode', 'clientCode', 'income', 'rawIncome', 'incomePending', 'cost', 'rawCost', 'knownCost', 'estimatedCost', 'rawEstimatedCost', 'personalCost', 'personal', 'personalPool', 'allocatedPersonalCents', 'margin', 'pendingCost'];
  const pick = (v: Row) => Object.fromEntries(fields.filter(k => own(v, k)).map(k => [k, v[k]]));
  return { month: r.period ?? r.month, mode: r.mode, products: rows(r.products).map(p => ({ ...pick(p), sources: p.sources ?? [] })),
    contracts: rows(r.contracts).map(k => ({ ...pick(k), costSources: k.costSources ?? [] })),
    clients: rows(r.clients).map(c => ({ ...pick(c), contracts: rows(c.contracts).map(k => ({ ...pick(k), costSources: k.costSources ?? [] })) })),
    summary: Object.fromEntries(Object.entries(r.summary ?? {}).map(([k, v]) => [k, v && typeof v === 'object' ? pick(v) : v])),
    consolidated: Object.fromEntries(Object.entries(r.consolidated ?? {}).filter(([k]) => k !== 'byMonth').map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) ? pick(v) : v])),
    blocks: [...rows(r.businessBlocks?.months), r.businessBlocks?.selected, r.businessBlocks?.ytd].filter(Boolean).map(b => ({ month: b.month ?? null, closedThrough: b.closedThrough ?? null, total: pick(b.total ?? {}), blocks: rows(b.blocks).map(pick) })),
    reconciliation: r.controls?.reconciliation ?? null, billedIncome: r.controls?.billedIncome ?? null };
}
function at(root: Row, path: Path): any { return path.reduce((v, k) => v?.[k], root); }
function applyPatch(root: Row, patch: Patch) {
  const parent = at(root, patch.path.slice(0, -1)), key = patch.path[patch.path.length - 1];
  if (!parent) fail('PROJECTION_DRIFT');
  if (patch.present) parent[key] = structuredClone(patch.value); else delete parent[key];
}
/** Restore this outer layer before restoring billed/reconciliation/classification. */
export function restoreDocumentaryProjection<T extends Row>(report: T): T {
  const base = report.documentaryProjectionBase;
  if (!base) return report;
  if (base.schema !== DOCUMENTARY_PROJECTION_SCHEMA || !Array.isArray(base.patches) || hash(base.patches) !== base.patchHash || hash(financialCensus(report)) !== base.projectedFingerprint) fail('PROJECTION_DRIFT');
  for (const p of base.patches) if (hash(at(report, p.path)) !== p.afterHash) fail('PROJECTION_DRIFT');
  const result: Row = structuredClone(report);
  for (const patch of [...base.patches].reverse()) applyPatch(result, patch);
  delete result.documentaryProjectionBase;
  if (hash(financialCensus(result)) !== base.sourceFingerprint) fail('PROJECTION_DRIFT');
  return result as T;
}
function percentages(row: Row, values: Row) {
  const income = own(row, 'marginIncome') ? row.marginIncome : raw(row, 'income');
  for (const [key, field] of [['marginPct', 'margin'], ['provisionalMarginPct', 'provisionalMargin'], ['afterPersonalMarginPct', 'afterPersonal'], ['afterPersonalProvisionalMarginPct', 'afterPersonalProvisional']]) {
    if (!own(row, key) || row[key] === null) continue;
    const n = own(values, field) ? values[field] : row[field];
    values[key] = numeric(income) && income !== 0 && numeric(n) ? Math.round(10000 * n / income) / 100 : null;
  }
}
function derived(row: Row, values: Row, delta: bigint, known: bigint) {
  for (const f of ['margin', 'afterPersonal']) if (numeric(row[f])) values[f] = euro(cents(row[f]) - delta);
  const provisional = row.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE' ? delta : known;
  for (const f of ['provisionalMargin', 'afterPersonalProvisional']) if (numeric(row[f])) values[f] = euro(cents(row[f]) - provisional);
  if (typeof row.afterPersonalCents === 'string' && /^-?\d+$/.test(row.afterPersonalCents)) values.afterPersonalCents = (BigInt(row.afterPersonalCents) - delta).toString();
}
function costFields(row: Row, value: Money, pending: boolean): Row {
  const income = !row.incomePending && numeric(raw(row, 'income')) ? cents(raw(row, 'income')) : null;
  const before = money(row), values: Row = { cost: euro(value.real), rawCost: euro(value.real), knownCost: euro(value.real), estimatedCost: euro(value.estimated), rawEstimatedCost: euro(value.estimated),
    pendingCost: pending, costPending: pending, pending: pending || income === null || !!row.incomePending || !!row.personalPending,
    hasCost: value.real !== ZERO || value.estimated !== ZERO,
    status: pending || income === null || row.incomePending || row.personalPending ? 'PENDIENTE' : value.estimated !== ZERO ? 'ESTIMADO' : 'REAL' };
  derived(row, values, value.real + value.estimated - before.real - before.estimated, value.real - (numeric(row.knownCost) ? cents(row.knownCost) : before.real));
  values.margin = income === null ? null : euro(income - value.real - value.estimated);
  if (numeric(row.costRecurring)) values.costRecurring = row.oneOffCost === null ? null : euro(value.real - (numeric(row.oneOffCost) ? cents(row.oneOffCost) : ZERO));
  if (numeric(row.marginRecurring)) values.marginRecurring = income === null || !numeric(values.costRecurring ?? row.costRecurring) ? null : euro(income - cents(values.costRecurring ?? row.costRecurring) - value.estimated);
  percentages(row, values);
  values.marginPct = income === null || income === ZERO || pending ? null : Math.round(10000 * values.margin / euro(income)) / 100;
  return values;
}

/** Own classified monthly report, AFTER reconciliation+billed, BEFORE annual and signed modes.
 * No opts is an identity no-op. Plans themselves are the caller's explicit declarations;
 * an unmatched replacement/reservation is NOT authority to add a new native budget. */
export function projectDocumentaryReport<T extends Row>(report: T, plans: readonly DocumentaryPlan[] = [], opts?: DocumentaryProjectionOptions): T {
  if (!opts || opts.enabled !== true) return report;
  if (opts.environment !== 'STAGING' || opts.basis && opts.basis !== 'OWN_MONTH_AFTER_RECONCILIATION_AND_BILLED_BEFORE_ANNUAL') fail('UNAUTHORISED_BASIS');
  if (report.mode !== undefined && report.mode !== 'real' || report.contractedBasis || report.controls?.runtimePresentation || report.controls?.annualServices || report.controls?.annualServicesFinancial || report.annualServicesProjectionBase) fail('OWN_MONTH_BEFORE_ANNUAL_REQUIRED');
  const month = report.period ?? report.month;
  if (!MONTH.test(month) || report.period && report.month && report.period !== report.month) fail('INVALID_MONTH');
  if (!Array.isArray(plans) || new Set(plans.map(p => p.id)).size !== plans.length) fail('DUPLICATE_PLAN');
  for (const plan of plans) if (!text(plan.id) || plan.month !== month || !Array.isArray(plan.pools) || !Array.isArray(plan.notes) || !Array.isArray(plan.pending)) fail('PLAN_MONTH_OR_SHAPE');
  const policyHash = hash(plans);
  if (report.documentaryProjectionBase) {
    restoreDocumentaryProjection(report);
    if (report.documentaryProjectionBase.policyHash !== policyHash) fail('POLICY_CHANGED_RESTORE_BASE');
    return report;
  }
  if (!plans.length) return report;
  if (!Array.isArray(report.products)) fail('OWN_PRODUCTS_REQUIRED');
  const result: Row = structuredClone(report), patches = new Map<string, Patch>();
  const set = (row: Row, path: Path, values: Row) => {
    for (const [key, value] of Object.entries(values)) {
      const full = [...path, key], id = stable(full);
      if (!patches.has(id)) patches.set(id, { path: full, present: own(row, key), ...(own(row, key) ? { value: structuredClone(row[key]) } : {}), afterHash: '' });
      row[key] = value;
    }
  };
  const products = rows(result.products), productPaths = new Map(products.map((p, i) => [p, ['products', i] as Path]));
  if (new Set(products.map(p => p.product)).size !== products.length) fail('DUPLICATE_PRODUCT');
  const contracts = new Map<string, { row: Row; path: Path; mirrors: Array<{ row: Row; path: Path }> }>();
  const addContract = (row: Row, path: Path, client?: string, mirror = false) => {
    if (!text(row.contractCode) || client !== undefined && row.clientCode !== undefined && row.clientCode !== client) fail('CONTRACT_IDENTITY');
    const old = contracts.get(row.contractCode);
    if (old) {
      if (!mirror || hash({ product: old.row.product, client: old.row.clientCode, cost: raw(old.row, 'cost'), estimated: raw(old.row, 'estimatedCost'), sources: old.row.costSources ?? [] }) !== hash({ product: row.product, client: row.clientCode, cost: raw(row, 'cost'), estimated: raw(row, 'estimatedCost'), sources: row.costSources ?? [] })) fail('DUPLICATE_OR_CONTRADICTORY_CONTRACT');
      old.mirrors.push({ row, path });
    } else contracts.set(row.contractCode, { row, path, mirrors: [] });
  };
  const clientCodes = new Set<string>();
  rows(result.clients).forEach((c, i) => {
    if (!text(c.clientCode) || clientCodes.has(c.clientCode)) fail('DUPLICATE_OR_INVALID_CLIENT');
    clientCodes.add(c.clientCode);
    rows(c.contracts).forEach((k, j) => addContract(k, ['clients', i, 'contracts', j], c.clientCode));
  });
  const topCodes = new Set<string>();
  rows(result.contracts).forEach((k, i) => { if (topCodes.has(k.contractCode)) fail('DUPLICATE_CONTRACT'); topCodes.add(k.contractCode); addContract(k, ['contracts', i], undefined, true); });
  const initialProduct = new Map(products.map(p => [p, money(p)]));
  const sourceEntries = products.flatMap(p => rows(p.sources).map(s => ({ p, s, id: `${p.product}:${identity(s)}` })));
  const taken = new Map<string, { cents: bigint; whole: boolean }>();
  const touchedContracts = new Set<string>(), structureLines: Row[] = [], pendingLines: Row[] = [], poolControls: Row[] = [];
  const poolKeys = new Set<string>(), outputIdentities = new Set<string>(), removedContractKeys = new Set<string>();
  const residualReplays = new Map<string, { entry: typeof sourceEntries[number]; replay: DocumentaryResidualReplay }>();
  const adjustProduct = (p: Row, real: bigint, estimate: bigint) => {
    if (protectedProduct(p.product)) fail('PROTECTED_DRAXTON');
    if (!numeric(raw(p, 'cost')) || !numeric(raw(p, 'estimatedCost'))) fail('PRODUCT_COST_BASIS_UNKNOWN');
    const b = money(p); set(p, productPaths.get(p)!, costFields(p, { real: b.real + real, estimated: b.estimated + estimate }, !!p.incomePending || !!p.personalPending || !!p.pendingProvider));
  };
  const consume = (entry: typeof sourceEntries[number], value: bigint, whole: boolean) => {
    sourceValid(entry.s);
    const native = cents(entry.s.amount), old = taken.get(entry.id);
    if (old?.whole || whole && old) fail('SOURCE_CONSUMED_TWICE');
    if (value !== ZERO && (native === ZERO || (value < ZERO) !== (native < ZERO))) fail('RESERVATION_SIGN');
    const total = (old?.cents ?? ZERO) + value;
    if (native === ZERO ? total !== ZERO : total !== ZERO && (total < ZERO) !== (native < ZERO) || (total < ZERO ? -total : total) > (native < ZERO ? -native : native)) fail('RESERVATION_EXCEEDS_SOURCE');
    taken.set(entry.id, { cents: total, whole });
    const current = rows(entry.p.sources), found = current.filter(s => same(s, entry.s));
    if (found.length !== 1) fail('SOURCE_IDENTITY_AMBIGUOUS');
    const residual = native - total;
    set(entry.p, productPaths.get(entry.p)!, { sources: current.flatMap(s => s !== found[0] ? [s] : residual === ZERO ? [] : [{ ...s, amount: euro(residual) }]) });
    adjustProduct(entry.p, entry.s.status === 'REAL' ? -value : ZERO, entry.s.status === 'ESTIMADO' ? -value : ZERO);
  };
  const findEntry = (ref: Row, product?: string) => {
    const matches = sourceEntries.filter(e => (!product || e.p.product === product) && e.s.source === ref.source && (!ref.provider || e.s.provider === ref.provider) && (ref.sourceId === undefined || e.s.sourceId === ref.sourceId));
    if (matches.length !== 1) fail('SOURCE_IDENTITY_UNPROVEN');
    return matches[0];
  };
  const removeContract = (code: string, ref: Row): Row => {
    const target = contracts.get(code); if (!target) fail('ABSENT_CONTRACT');
    if (protectedProduct(target.row.product)) fail('PROTECTED_DRAXTON');
    const matched = rows(target.row.costSources).filter(s => s.source === ref.source && s.provider === ref.provider && (ref.sourceId === undefined || s.sourceId === ref.sourceId));
    if (matched.length !== 1) fail('CONTRACT_SOURCE_UNPROVEN');
    const key = `${code}:${identity(matched[0])}`;
    if (removedContractKeys.has(key)) fail('CONTRACT_SOURCE_CONSUMED_TWICE');
    const s = matched[0]; sourceValid(s); removedContractKeys.add(key);
    const b = money(target.row), n = cents(s.amount);
    set(target.row, target.path, { ...costFields(target.row, { real: b.real - (s.status === 'REAL' ? n : ZERO), estimated: b.estimated - (s.status === 'ESTIMADO' ? n : ZERO) }, !!target.row.incomePending || !!target.row.personalPending || !!target.row.pendingProvider || !!target.row.providerCostPending), costSources: rows(target.row.costSources).filter(v => v !== s) });
    touchedContracts.add(code); return s;
  };
  for (const plan of plans) for (const pool of plan.pools) {
    if (!pool || !text(pool.key) || poolKeys.has(pool.key) || !text(pool.provider) || !text(pool.source) || !text(pool.description) || !['REAL', 'ESTIMADO'].includes(pool.status)) fail('POOL_IDENTITY');
    poolKeys.add(pool.key);
    const outputIdentity = identity(pool);
    if (outputIdentities.has(outputIdentity)) fail('DUPLICATE_DOCUMENTARY_IDENTITY');
    outputIdentities.add(outputIdentity);
    const value = integer(pool.amountCents);
    if (!Array.isArray(pool.allocations) || !Array.isArray(pool.replaceSourceKeys) || new Set(pool.replaceSourceKeys).size !== pool.replaceSourceKeys.length || pool.replaceSourceKeys.some(k => !text(k))) fail('POOL_SHAPE');
    const allocations = new Set<string>();
    let allocated = ZERO;
    for (const a of pool.allocations) {
      const n = integer(a.amountCents);
      if (Number(!!a.contractCode) + Number(!!a.structureLabel) + Number(!!a.pendingLabel) !== 1
        || a.contractCode && !text(a.contractCode) || a.structureLabel && !text(a.structureLabel)
        || a.pendingLabel && (!text(a.pendingLabel) || !text(a.pendingProduct))
        || !a.pendingLabel && a.pendingProduct !== undefined) fail('ALLOCATION_TARGET');
      if (a.pendingLabel && (month !== '2026-11' || !['telefonica-lineas', 'xfera-lineas'].includes(plan.id)
        || pool.status !== 'REAL' || !['Telefónica', 'Cablemóvil/Xfera'].includes(a.pendingProduct!)
        || !products.some(p => p.product === a.pendingProduct))) fail('PENDING_ALLOCATION_POLICY');
      const key = a.contractCode ? `contract:${a.contractCode}` : a.pendingLabel ? `pending:${a.pendingProduct}:${a.pendingLabel}` : `structure:${a.structureLabel}`;
      if (allocations.has(key)) fail('DUPLICATE_ALLOCATION'); allocations.add(key);
      if (n !== ZERO && (value === ZERO || (n < ZERO) !== (value < ZERO))) fail('ALLOCATION_SIGN');
      allocated += n;
      if (a.contractCode && !contracts.has(a.contractCode)) fail('ABSENT_CONTRACT');
    }
    if (allocated !== value) fail('ALLOCATION_SUM');
    const refs: Array<{ entry: typeof sourceEntries[number]; value: bigint; whole: boolean }> = [];
    for (const key of pool.replaceSourceKeys) {
      const matches = sourceEntries.filter(e => e.s.source === key && e.s.provider === pool.provider);
      if (matches.length !== 1) fail('SOURCE_IDENTITY_UNPROVEN');
      refs.push({ entry: matches[0], value: cents(matches[0].s.amount), whole: true });
    }
    for (const reservation of pool.reserveFromSource ?? []) {
      if (!text(reservation.product) || !text(reservation.source)) fail('RESERVATION_IDENTITY');
      const entry = findEntry({ ...reservation, provider: pool.provider }, reservation.product);
      if (entry.s.provider !== pool.provider) fail('RESERVATION_PROVIDER');
      refs.push({ entry, value: integer(reservation.amountCents), whole: false });
    }
    if (pool.reserveFromSource?.length && refs.reduce((s, r) => s + r.value, ZERO) !== value) fail('RESERVATION_BUDGET');
    const scopedRemovals: DocumentaryContractSource[] = [];
    if (pool.replaceContractEstimates !== undefined) {
      if (!Array.isArray(pool.replaceContractEstimates) || plan.id !== 'telefonica-5022' || month !== '2026-11'
        || pool.status !== 'REAL' || value !== BigInt(6172) || pool.provider !== 'Telefónica de España'
        || pool.allocations.length !== 1 || pool.allocations[0].contractCode !== '5022'
        || pool.replaceSourceKeys.length || pool.reserveFromSource?.length || pool.replayResidual?.length) fail('CONTRACT_ESTIMATE_POLICY');
      const target = contracts.get('5022');
      if (!target || target.row.clientCode !== '2509' || target.row.product !== 'Telefónica') fail('CONTRACT_ESTIMATE_TARGET');
      const seen = new Set<string>();
      for (const ref of pool.replaceContractEstimates) {
        if (ref.contractCode !== '5022' || !text(ref.product) || !text(ref.provider) || !text(ref.source)) fail('CONTRACT_ESTIMATE_IDENTITY');
        const matches = rows(target.row.costSources).filter(s => same(s, ref));
        if (matches.length !== 1 || matches[0].status !== 'ESTIMADO') fail('CONTRACT_ESTIMATE_SOURCE');
        const entry = findEntry(ref, ref.product), n = cents(matches[0].amount);
        if (entry.s.status !== 'ESTIMADO' || seen.has(entry.id)) fail('CONTRACT_ESTIMATE_SOURCE');
        seen.add(entry.id);
        refs.push({ entry, value: n, whole: false });
        scopedRemovals.push(ref);
      }
    }
    const existingDocument = sourceEntries.filter(e => e.s.source === pool.source && e.s.provider === pool.provider && (e.s.sourceId ?? null) === (pool.sourceId ?? null));
    if (existingDocument.some(e => !refs.some(r => r.entry.id === e.id && r.whole))) fail('DOCUMENT_ALREADY_PRESENT_REQUIRES_EXACT_REPLACEMENT');
    const oldBudget = refs.reduce((s, r) => s + r.value, ZERO);
    const removals: DocumentaryContractSource[] = [...(pool.removeContractSources ?? []), ...scopedRemovals];
    // Whole-source replacement withdraws exact old attribution everywhere, never a provider wildcard.
    for (const r of refs.filter(r => r.whole)) for (const [code, k] of contracts) for (const s of rows(k.row.costSources).filter(s => same(s, r.entry.s))) {
      if (!removals.some(v => v.contractCode === code && same(v, s))) removals.push({ contractCode: code, source: s.source, provider: s.provider, ...(s.sourceId ? { sourceId: s.sourceId } : {}) });
    }
    for (const code of pool.replaceProviderOnContractCodes ?? []) {
      const target = contracts.get(code); if (!target) fail('ABSENT_CONTRACT');
      const exact = rows(target.row.costSources).filter(s => /xfera/i.test(String(s.provider)) && refs.some(r => same(r.entry.s, s)));
      if (!exact.length) fail('EXACT_XFERA_SOURCE_REQUIRED');
      for (const s of exact) if (!removals.some(v => v.contractCode === code && same(v, s))) removals.push({ contractCode: code, source: s.source, provider: s.provider, ...(s.sourceId ? { sourceId: s.sourceId } : {}) });
    }
    const removalTotals = new Map<string, bigint>();
    for (const replay of pool.replayResidual ?? []) {
      const entry = findEntry({ ...replay, provider: pool.provider }, replay.product);
      if (residualReplays.has(entry.id) || !refs.some(r => r.entry.id === entry.id && !r.whole) || !Array.isArray(replay.allocations)) fail('RESIDUAL_REPLAY_IDENTITY');
      residualReplays.set(entry.id, { entry, replay });
    }
    for (const r of removals) {
      if (!text(r.contractCode) || !text(r.provider) || !text(r.source)) fail('CONTRACT_SOURCE_IDENTITY');
      const s = removeContract(r.contractCode, r), entry = findEntry(r);
      if (s.status !== entry.s.status) fail('CONTRACT_SOURCE_STATE');
      const funded = refs.filter(v => v.entry.id === entry.id);
      if (funded.length) removalTotals.set(entry.id, (removalTotals.get(entry.id) ?? ZERO) + cents(s.amount));
      else {
        // Freed Xfera attribution becomes explicit structure, consuming only that signed portion.
        if (!/xfera/i.test(r.provider)) fail('UNFUNDED_REMOVAL_ONLY_XFERA');
        consume(entry, cents(s.amount), false);
        structureLines.push({ key: `${pool.key}:released:${r.contractCode}:${hash(r).slice(0, 12)}`, provider: s.provider, month, sourceMonth: s.sourceMonth ?? month, amountCents: cents(s.amount).toString(), state: s.status, label: 'Estructura grupo LFGD', scope: 'released_native_attribution', source: s.source, sourceId: s.sourceId ?? null, description: 'Coste nativo liberado del contrato; sin nuevo gasto de grupo.', nativeBudgetUnchanged: true });
      }
    }
    for (const ref of refs) {
      const removed = removalTotals.get(ref.entry.id) ?? ZERO;
      if (!ref.whole && !residualReplays.has(ref.entry.id) && (removed < ZERO ? -removed : removed) > (ref.value < ZERO ? -ref.value : ref.value)) fail('REMOVAL_EXCEEDS_RESERVATION');
      consume(ref.entry, ref.value, ref.whole);
    }
    const source = (n: bigint) => ({ source: pool.source, provider: pool.provider, amount: euro(n), status: pool.status,
      ...(pool.sourceId ? { sourceId: pool.sourceId } : {}), ...(pool.invoiceNumber ? { invoiceNumber: pool.invoiceNumber } : {}),
      sourceMonth: pool.sourceMonth ?? month, description: pool.description, documentary: true, documentaryPoolKey: pool.key, documentaryPlanId: plan.id });
    const productAllocations = new Map<Row, bigint>();
    const pendingProductAllocations = new Map<Row, bigint>();
    for (const a of pool.allocations) {
      const n = integer(a.amountCents);
      if (a.structureLabel) { structureLines.push({ key: `${pool.key}:structure:${a.structureLabel}`, provider: pool.provider, month, sourceMonth: pool.sourceMonth ?? month, amountCents: n.toString(), state: pool.status, label: a.structureLabel, scope: 'documentary_allocation', source: pool.source, sourceId: pool.sourceId ?? null, invoiceNumber: pool.invoiceNumber ?? null, description: pool.description }); continue; }
      if (a.pendingLabel) {
        const product = products.find(p => p.product === a.pendingProduct)!;
        pendingLines.push({ key: `${pool.key}:pending:${a.pendingProduct}:${a.pendingLabel}`, provider: pool.provider,
          month, sourceMonth: pool.sourceMonth ?? month, amountCents: n.toString(), state: pool.status,
          product: a.pendingProduct, label: a.pendingLabel, scope: 'carrier_recipient_pending', source: pool.source,
          sourceId: pool.sourceId ?? null, invoiceNumber: pool.invoiceNumber ?? null, description: pool.description });
        productAllocations.set(product, (productAllocations.get(product) ?? ZERO) + n);
        pendingProductAllocations.set(product, (pendingProductAllocations.get(product) ?? ZERO) + n);
        continue;
      }
      const target = contracts.get(a.contractCode!)!;
      if (protectedProduct(target.row.product)) fail('PROTECTED_DRAXTON');
      const product = products.find(p => p.product === target.row.product); if (!product) fail('TARGET_PRODUCT_MISSING');
      const b = money(target.row);
      set(target.row, target.path, { ...costFields(target.row, { real: b.real + (pool.status === 'REAL' ? n : ZERO), estimated: b.estimated + (pool.status === 'ESTIMADO' ? n : ZERO) }, !!target.row.incomePending || !!target.row.personalPending || !!target.row.pendingProvider || !!target.row.providerCostPending),
        costSources: [...rows(target.row.costSources), source(n)],
        ...(own(target.row, 'pendingProvider') ? { pendingProvider: target.row.pendingProvider } : {}),
        ...(own(target.row, 'providerCostPending') ? { providerCostPending: target.row.providerCostPending } : {}),
        ...(target.row.classificationCostBasis ? { classificationCostBasis: { ...target.row.classificationCostBasis, status: 'DOCUMENTARY_ATTRIBUTED', documentaryPoolKey: pool.key } } : {}) });
      touchedContracts.add(a.contractCode!); productAllocations.set(product, (productAllocations.get(product) ?? ZERO) + n);
    }
    for (const [p, n] of productAllocations) {
      adjustProduct(p, pool.status === 'REAL' ? n : ZERO, pool.status === 'ESTIMADO' ? n : ZERO);
      const pendingAmount = pendingProductAllocations.get(p);
      set(p, productPaths.get(p)!, { sources: [...rows(p.sources), { ...source(n),
        ...(pendingAmount === undefined ? {} : { recipientPending: true, recipientPendingCents: pendingAmount.toString() }) }] });
    }
    poolControls.push({ key: pool.key, provider: pool.provider, source: pool.source, sourceId: pool.sourceId ?? null, sourceMonth: pool.sourceMonth ?? month, invoiceNumber: pool.invoiceNumber ?? null, state: pool.status, description: pool.description, nativeBudgetCents: oldBudget.toString(), declaredBudgetCents: value.toString(), financialChangeCents: (value - oldBudget).toString(),
      financialConservation: value === oldBudget, newDeclaration: refs.length === 0, clientAssignedCents: ([...productAllocations.values()].reduce((s, n) => s + n, ZERO) - [...pendingProductAllocations.values()].reduce((s, n) => s + n, ZERO)).toString(),
      ...(pendingProductAllocations.size ? { pendingRecipientCents: [...pendingProductAllocations.values()].reduce((s, n) => s + n, ZERO).toString() } : {}),
      structureCents: pool.allocations.filter(a => a.structureLabel).reduce((s, a) => s + integer(a.amountCents), ZERO).toString() });
  }
  for (const { entry, replay } of residualReplays.values()) {
    const spent = taken.get(entry.id), residual = cents(entry.s.amount) - (spent?.cents ?? ZERO);
    if (!spent || spent.whole || integer(replay.amountCents) !== residual) fail('RESIDUAL_REPLAY_BUDGET');
    if ([...contracts.values()].some(k => rows(k.row.costSources).some(s => same(s, entry.s)))) fail('RESIDUAL_OLD_ATTRIBUTION_NOT_WITHDRAWN');
    let total = ZERO; const seen = new Set<string>();
    for (const allocation of replay.allocations) {
      const n = integer(allocation.amountCents), code = allocation.contractCode;
      if (!code || allocation.structureLabel || seen.has(code) || !contracts.has(code)) fail('RESIDUAL_REPLAY_TARGET');
      if (n !== ZERO && (residual === ZERO || (n < ZERO) !== (residual < ZERO))) fail('RESIDUAL_REPLAY_SIGN');
      seen.add(code); total += n;
      const k = contracts.get(code)!;
      if (protectedProduct(k.row.product) || k.row.product !== entry.p.product) fail('RESIDUAL_REPLAY_PRODUCT');
      const b = money(k.row);
      set(k.row, k.path, { ...costFields(k.row, { real: b.real + (entry.s.status === 'REAL' ? n : ZERO), estimated: b.estimated + (entry.s.status === 'ESTIMADO' ? n : ZERO) }, !!k.row.pendingCost || !!k.row.pendingProvider), costSources: [...rows(k.row.costSources), { ...entry.s, amount: euro(n), documentaryResidualReplay: true }] });
      touchedContracts.add(code);
    }
    if (total !== residual) fail('RESIDUAL_REPLAY_SUM');
  }
  for (const entry of sourceEntries) {
    const spent = taken.get(entry.id); if (!spent) continue;
    // Exact whole-source replay may deliberately keep its native identity. Count the
    // current emitted product budget, not just unspent native cents, in that case.
    const residual = products.flatMap(p => rows(p.sources).filter(s => same(s, entry.s))).reduce((n, s) => n + cents(s.amount), ZERO);
    const oldAttribution = [...contracts.values()].flatMap(k => rows(k.row.costSources).filter(s => same(s, entry.s)));
    for (const s of oldAttribution) sourceValid(s);
    const remaining = oldAttribution.reduce((s, row) => s + cents(row.amount), ZERO);
    if (remaining !== ZERO && (residual === ZERO || (remaining < ZERO) !== (residual < ZERO) || (remaining < ZERO ? -remaining : remaining) > (residual < ZERO ? -residual : residual))) fail('NATIVE_ATTRIBUTION_EXCEEDS_RESIDUAL');
  }
  for (const code of touchedContracts) {
    const k = contracts.get(code)!;
    for (const mirror of k.mirrors) {
      const values = Object.fromEntries(Object.keys(k.row).filter(key => hash(k.row[key]) !== hash(mirror.row[key])).map(key => [key, structuredClone(k.row[key])]));
      set(mirror.row, mirror.path, values);
    }
  }
  rows(result.clients).forEach((client, i) => {
    const ks = rows(client.contracts); if (!ks.some(k => touchedContracts.has(k.contractCode))) return;
    const value = ks.reduce<Money>((s, k) => ({ real: s.real + amount(k, 'cost'), estimated: s.estimated + amount(k, 'estimatedCost') }), { real: ZERO, estimated: ZERO });
    const values = costFields(client, value, ks.some(k => k.pendingCost || k.costPending));
    if (ks.some(k => raw(k, 'cost') === null)) Object.assign(values, { cost: null, rawCost: null, margin: null, marginPct: null, pendingCost: true, costPending: true, pending: true });
    if (ks.some(k => raw(k, 'estimatedCost') === null)) Object.assign(values, { estimatedCost: null, rawEstimatedCost: null, margin: null, marginPct: null, pending: true });
    set(client, ['clients', i], values);
  });
  const productDeltas = products.flatMap(p => {
    const before = initialProduct.get(p)!, after = money(p), real = after.real - before.real, estimate = after.estimated - before.estimated;
    return real !== ZERO || estimate !== ZERO ? [{ product: p.product, costDeltaCents: (real + estimate).toString(), knownDeltaCents: real.toString(), estimatedDeltaCents: estimate.toString() }] : [];
  });
  const costDelta = productDeltas.reduce((s, d) => s + BigInt(d.costDeltaCents), ZERO), knownDelta = productDeltas.reduce((s, d) => s + BigInt(d.knownDeltaCents), ZERO);
  const structureDelta = structureLines.reduce((s, l) => s + BigInt(l.amountCents), ZERO), structureKnown = structureLines.filter(l => l.state === 'REAL').reduce((s, l) => s + BigInt(l.amountCents), ZERO);
  const groupDelta = costDelta + structureDelta, groupKnown = knownDelta + structureKnown;
  for (const line of structureLines) {
    line.invoiceNumber ??= null;
    line.sourceMonth ??= month;
  }
  const adjust = (row: Row | undefined, path: Path, cost: bigint, known: bigint) => {
    if (!row || cost === ZERO && known === ZERO) return;
    const values: Row = {};
    for (const f of ['cost', 'rawCost']) if (numeric(row[f])) values[f] = euro(cents(row[f]) + cost);
    if (numeric(row.knownCost)) values.knownCost = euro(cents(row.knownCost) + known);
    for (const f of ['estimatedCost', 'rawEstimatedCost']) if (numeric(row[f])) values[f] = euro(cents(row[f]) + cost - known);
    if (numeric(row.costRecurring)) values.costRecurring = euro(cents(row.costRecurring) + known);
    if (numeric(row.marginRecurring)) values.marginRecurring = euro(cents(row.marginRecurring) - cost);
    derived(row, values, cost, known); percentages(row, values); set(row, path, values);
  };
  const block = (r: Row | undefined, path: Path, included: boolean) => {
    if (!r || !included) return;
    const i = rows(r.blocks).findIndex(b => b.id === 'IO_TELECOM');
    if (i >= 0) adjust(r.blocks[i], [...path, 'blocks', i], costDelta, knownDelta);
    adjust(r.total, [...path, 'total'], groupDelta, groupKnown);
  };
  const through = result.businessBlocks?.ytd && own(result.businessBlocks.ytd, 'closedThrough') ? result.businessBlocks.ytd.closedThrough : month;
  const closed = !!through && month <= through && String(through).slice(0, 4) === month.slice(0, 4);
  rows(result.businessBlocks?.months).forEach((m, i) => block(m, ['businessBlocks', 'months', i], m.month === month));
  block(result.businessBlocks?.selected, ['businessBlocks', 'selected'], true); block(result.businessBlocks?.ytd, ['businessBlocks', 'ytd'], closed);
  for (const key of ['month', 'consolidated', 'ioTelecom', 'ytd', 'consolidatedYtd', 'consolidatedAnnual', 'december']) {
    if ((key.includes('Ytd') || key.includes('Annual') || key === 'ytd') && !closed || key === 'december' && !month.endsWith('-12')) continue;
    adjust(result.summary?.[key], ['summary', key], key === 'ioTelecom' ? costDelta : groupDelta, key === 'ioTelecom' ? knownDelta : groupKnown);
  }
  for (const key of ['month', 'ioTelecom', 'ytd', 'annual']) if (!['ytd', 'annual'].includes(key) || closed) adjust(result.consolidated?.[key], ['consolidated', key], key === 'ioTelecom' ? costDelta : groupDelta, key === 'ioTelecom' ? knownDelta : groupKnown);
  if (result.consolidated?.byMonth?.[month]) adjust(result.consolidated.byMonth[month], ['consolidated', 'byMonth', month], groupDelta, groupKnown);
  rows(result.monthly).forEach((m, i) => { if (m.month === month) { if (Array.isArray(m.products)) set(m, ['monthly', i], { products: structuredClone(products) }); adjust(m.consolidated, ['monthly', i, 'consolidated'], groupDelta, groupKnown); } });
  const delta = { productDeltas, costDeltaCents: costDelta.toString(), productCostDeltaCents: costDelta.toString(), knownDeltaCents: knownDelta.toString(), groupCostDeltaCents: groupDelta.toString(), groupKnownDeltaCents: groupKnown.toString(), structureDeltaCents: structureDelta.toString(), structureLines };
  const structure = { version: DOCUMENTARY_PROJECTION_SCHEMA, label: 'Estructura grupo LFGD', scope: 'documentary-providers', noClientProductAllocation: true, lines: structureLines,
    monthly: { [month]: { amountCents: structureDelta.toString(), knownCents: structureKnown.toString(), estimatedCents: (structureDelta - structureKnown).toString(), pending: plans.some(p => p.pending.length > 0) } },
    yearly: { amountCents: (closed ? structureDelta : ZERO).toString(), knownCents: (closed ? structureKnown : ZERO).toString(), estimatedCents: (closed ? structureDelta - structureKnown : ZERO).toString() }, closedThrough: through };
  if (!result.controls) set(result, [], { controls: {} });
  set(result.controls, ['controls'], { documentaryAttribution: { schema: DOCUMENTARY_PROJECTION_SCHEMA, version: DOCUMENTARY_PROJECTION_SCHEMA, policyHash, sourceFingerprint: hash(financialCensus(report)), readOnly: true, ownMonthOnly: true,
    plans: plans.map(p => ({ id: p.id, month: p.month, poolKeys: p.pools.map(v => v.key) })), groupCostDeltaCents: groupDelta.toString(), knownDeltaCents: knownDelta.toString(), groupKnownDeltaCents: groupKnown.toString(),
    byMonth: { [month]: delta }, productDeltas, groupCostDelta: euro(groupDelta), knownDelta: euro(knownDelta), pools: poolControls, notes: plans.flatMap(p => p.notes), pending: plans.flatMap(p => p.pending),
    ...(pendingLines.length ? { pendingLines, pendingRecipientCents: pendingLines.reduce((s, l) => s + BigInt(l.amountCents), ZERO).toString() } : {}) }, documentaryStructure: structure });
  const inverse = [...patches.values()]; for (const p of inverse) p.afterHash = hash(at(result, p.path));
  result.documentaryProjectionBase = { schema: DOCUMENTARY_PROJECTION_SCHEMA, policyHash, sourceFingerprint: hash(financialCensus(report)), projectedFingerprint: hash(financialCensus(result)), patches: inverse, patchHash: hash(inverse) };
  return result as T;
}

/** Batch convenience: each report is projected from its own source month, never December's census. */
export function projectDocumentaryReports<T extends Row>(reports: readonly T[], buildPlans: (report: T) => readonly DocumentaryPlan[], opts?: DocumentaryProjectionOptions): T[] {
  return reports.map(report => projectDocumentaryReport(report, buildPlans(report), opts));
}

/** Seal caller-owned cross-month mirrors in the same inverse layer, without duplicating full reports. */
export function sealDocumentaryRecomposition<T extends Row>(projected: T, recomposed: T): T {
  const original = restoreDocumentaryProjection(projected), base = projected.documentaryProjectionBase;
  if (!base || recomposed.period !== projected.period) fail('RECOMPOSITION_BASIS');
  const patches: Patch[] = [];
  const plain = (value: any) => value && typeof value === 'object'
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
  const dense = (value: any) => Array.isArray(value) && Object.keys(value).length === value.length
    && Object.keys(value).every(key => /^(0|[1-9]\d*)$/.test(key));
  const diff = (before: any, after: any, path: Path, present = true) => {
    if (before === after && (before === null || ['undefined', 'string', 'number', 'boolean'].includes(typeof before))) return;
    // JSON-compatible containers are visited once. Their leaves still use the
    // original serializer/hash, including -0, null and absent-field semantics.
    const compatible = plain(before) && plain(after)
      || dense(before) && dense(after) && before.length === after.length;
    if (compatible) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) diff(before[key], after[key], [...path, Array.isArray(before) ? Number(key) : key], own(before, key));
      return;
    }
    if (hash(before) === hash(after)) return;
    if (before && after && typeof before === 'object' && typeof after === 'object' && Array.isArray(before) === Array.isArray(after) && (!Array.isArray(before) || before.length === after.length)) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) diff(before[key], after[key], [...path, Array.isArray(before) ? Number(key) : key], own(before, key));
    } else patches.push({ path, present, ...(present ? { value: structuredClone(before) } : {}), afterHash: hash(after) });
  };
  for (const key of new Set([...Object.keys(original), ...Object.keys(recomposed)])) if (key !== 'documentaryProjectionBase') diff(original[key], recomposed[key], [key], own(original, key));
  const result: Row = { ...recomposed, documentaryProjectionBase: { ...base, sourceFingerprint: hash(financialCensus(original)), projectedFingerprint: hash(financialCensus(recomposed)), patches, patchHash: hash(patches) } };
  return result as T;
}
