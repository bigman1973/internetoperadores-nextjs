import { applyReconciliationOverlay } from './reconciliation';
import { PROVIDERS, type ReconciliationLine, type ReconciliationResponse, type ReconciliationProvider } from './reconciliation-types';
import { RentabilidadError, sourceHash } from './types';
import type { FastSummary } from './fast-summary';

/** Post-read only. Never changes a snapshot, a native source, income or staff weights. */
export const RECONCILIATION_REPORT_VERSION = 'PR25_REPORT_V1';
type Row = Record<string, any>;
const list = (v: any): Row[] => Array.isArray(v) ? v : [];
const product: Record<ReconciliationProvider, string> = { ZOOM: 'Zoom', CLOUD_101: 'Cloud 101', ACENS: 'Acens', GOOGLE_WORKSPACE: 'Google Workspace' };
const ZERO = BigInt(0);
const cents = (n: any): bigint => {
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) throw new RentabilidadError('RECONCILIATION_REPORT_AMOUNT', 409);
  return BigInt(Math.round(Math.abs(n) * 100 + Number.EPSILON * Math.max(1, Math.abs(n) * 100))) * (n < 0 ? -BigInt(1) : BigInt(1));
};
const euro = (n: bigint) => { if (!Number.isSafeInteger(Number(n))) throw new RentabilidadError('RECONCILIATION_REPORT_PRECISION', 409); return Number(n) / 100; };
const numeric = (n: any) => typeof n === 'number' && Number.isFinite(n);
const amount = (r: Row, field: string) => numeric(r[`raw${field[0].toUpperCase()}${field.slice(1)}`]) ? cents(r[`raw${field[0].toUpperCase()}${field.slice(1)}`]) : numeric(r[field]) ? cents(r[field]) : ZERO;
const protectedProduct = (p: any) => p === 'Dominios' || String(p).startsWith('Draxton') || p === 'Servicios IT';
const active = (l: ReconciliationLine) => !l.nonAdditive && l.assignable && l.state === 'REAL' && l.amountCents !== null && !!l.assignment && !l.assignment.stale
  && l.assignment.version > 0 && l.assignment.ruleKey !== 'PR18_ZOOM_POLICY'
  && l.assignment.lineKey === l.key && l.assignment.sourceHash === l.sourceHash && l.assignment.sourceVersion === l.sourceVersion && l.assignment.amountCents === l.amountCents;
const manual = (l: ReconciliationLine) => !l.nonAdditive && l.invoice.table === 'manual_google' && l.state === 'REAL' && l.nativeState === 'PANEL_DOCUMENT_CONFIRMED' && l.assignable && l.amountCents !== null;

/** Inverse field patches make a serialized overlay reversible, not a second financial base. */
function set(row: Row, values: Row) {
  row.reconciliationBase ??= { values: {}, absent: [] };
  const b = row.reconciliationBase;
  for (const [k, v] of Object.entries(values)) {
    if (!Object.hasOwn(b.values, k) && !b.absent.includes(k)) {
      if (Object.hasOwn(row, k)) b.values[k] = structuredClone(row[k]); else b.absent.push(k);
    }
    row[k] = v;
  }
}
function restore(value: any): any {
  if (Array.isArray(value)) return value.map(restore);
  if (!value || typeof value !== 'object') return value;
  const { reconciliationBase: b, ...rest } = value;
  const r: Row = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, restore(v)]));
  if (b) { Object.assign(r, b.values); for (const key of b.absent) delete r[key]; }
  return r;
}
function costFields(row: Row, real: bigint, estimated: bigint, pending: boolean): Row {
  const income = numeric(row.rawIncome ?? row.income) ? cents(row.rawIncome ?? row.income) : null;
  const margin = income === null ? null : euro(income - real - estimated);
  return { cost: euro(real), rawCost: euro(real), knownCost: euro(real), estimatedCost: euro(estimated), rawEstimatedCost: euro(estimated),
    margin, marginPct: income === null || income === ZERO || pending ? null : Math.round(10000 * margin! / euro(income)) / 100,
    pending: !!row.incomePending || pending, pendingCost: pending, costPending: pending, hasCost: real !== ZERO || estimated !== ZERO,
    status: row.incomePending || pending ? 'PENDIENTE' : estimated !== ZERO ? 'ESTIMADO' : 'REAL' };
}
function adjustMetric(row: Row | undefined, cost: bigint, known: bigint) {
  if (!row || cost === ZERO && known === ZERO) return;
  const changes: Row = {};
  for (const key of ['cost', 'rawCost']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) + cost);
  for (const key of ['knownCost']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) + known);
  for (const key of ['estimatedCost', 'rawEstimatedCost']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) + cost - known);
  for (const key of ['margin', 'provisionalMargin', 'afterPersonal', 'afterPersonalProvisional']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) - cost);
  for (const key of ['afterPersonalCents']) if (typeof row[key] === 'string' && /^-?\d+$/.test(row[key])) changes[key] = (BigInt(row[key]) - cost).toString();
  const denominator = row.marginIncome ?? row.income;
  if (numeric(denominator) && denominator !== 0) {
    for (const [key, margin] of [['marginPct', 'margin'], ['provisionalMarginPct', 'provisionalMargin'], ['afterPersonalMarginPct', 'afterPersonal'], ['afterPersonalProvisionalMarginPct', 'afterPersonalProvisional']] as const)
      if (numeric(row[key]) && numeric(changes[margin] ?? row[margin])) changes[key] = Math.round(10000 * (changes[margin] ?? row[margin]) / denominator) / 100;
  }
  set(row, changes);
}
function sourceMatches(source: Row, line: ReconciliationLine): boolean {
  return source.source === line.key || source.source === `factura:${line.invoice.id}:cabecera` || source.source === `factura:${line.invoice.id}:linea:0` && line.invoice.detailOrigin === 'header'
    || source.source === `factura:${line.invoice.id}` || source.sourceId === line.invoice.id && !source.source;
}
function sourcesFor(p: Row, service: Row | undefined): Row[] {
  if (list(p.sources).length) return list(p.sources);
  const fragments = list(service?.knownLegacyCostFragments);
  if (fragments.length) return fragments.map(s => ({ ...s, provider: p.product }));
  return list(p.customerInvoices).flatMap(a => list(a.purchases).map(s => ({ sourceId: s.sourceId, amount: s.cost, status: s.status, provider: 'West Telco', destinationMonth: s.destinationMonth })));
}
function proportion(total: bigint, weights: Array<{ contractCode: string; amountCents: string }>) {
  if (!weights.length || weights.reduce((s, w) => s + BigInt(w.amountCents), ZERO) === total) return weights;
  // Reuse the cents helper for the residue; partial original allocation cannot claim full coverage.
  const absolute = weights.map(w => ({ ...w, weight: BigInt(w.amountCents) < ZERO ? -BigInt(w.amountCents) : BigInt(w.amountCents) }));
  const sum = absolute.reduce((s, w) => s + w.weight, ZERO); if (!sum) return [];
  const sign = total < ZERO ? -BigInt(1) : BigInt(1), n = total * sign;
  const rows = absolute.map(w => ({ contractCode: w.contractCode, n: n * w.weight / sum, rest: n * w.weight % sum }));
  let left = n - rows.reduce((s, r) => s + r.n, ZERO);
  for (const r of [...rows].sort((a, b) => a.rest === b.rest ? a.contractCode.localeCompare(b.contractCode) : a.rest > b.rest ? -1 : 1)) if (left-- > ZERO) r.n++;
  return rows.map(r => ({ contractCode: r.contractCode, amountCents: (r.n * sign).toString() }));
}

/** Documentary Zoom detail is a projection of purchases, not a second revenue
 * census. Preserve every sealed sale/income; never append nativeSales as income. */
function projectZoomCustomerInvoices(report: Row, lines: ReconciliationLine[]) {
  const views = list(report.monthly).filter(m => m.month !== report.period).map(m => ({ month: m.month, products: list(m.products) }));
  views.push({ month: report.period, products: list(report.products) });
  const zoom = views.flatMap(v => v.products.filter(p => p.product === 'Zoom' && Array.isArray(p.customerInvoices)).map(p => ({ ...v, p, rows: structuredClone(list(p.customerInvoices)), changed: false })));
  const invoices = new Map<string, ReconciliationLine[]>();
  for (const l of lines.filter(l => l.provider === 'ZOOM' && active(l))) invoices.set(l.invoice.id, [...(invoices.get(l.invoice.id) ?? []), l]);
  const changedRows = new Set<Row>();
  for (const [id, own] of invoices) {
    const placements = own.map(l => {
      const target = l.assignment!.target as Row;
      return target.kind === 'native_sale' ? String(target.saleId) : target.kind === 'contract' ? l.sale?.id ?? null : null;
    });
    if (new Set(placements).size !== 1 || new Set(own.map(l => l.month)).size !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_AMBIGUOUS', 409);
    const saleId = placements[0], month = own[0].month;
    const matches = zoom.flatMap(v => v.rows.flatMap(row => list(row.purchases).filter(p => p.sourceId === id).map(purchase => ({ v, row, purchase }))));
    if (!matches.length && !zoom.length) continue;
    if (matches.length !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_SOURCE_UNPROVEN', 409);
    const old = matches[0];
    const candidates = saleId ? zoom.filter(v => v.month === month).flatMap(v => v.rows.filter(row => row.sale?.id === saleId && row.sale.month === month).map(row => ({ v, row }))) : [];
    if (saleId && candidates.length !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_SALE_UNPROVEN', 409);
    let destination = candidates[0];
    if (!saleId) {
      if (own.some(l => l.assignment!.target.kind !== 'internal' && l.assignment!.target.kind !== 'no_sale')) continue;
      const views = zoom.filter(v => v.month === month);
      if (views.length !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_SALE_UNPROVEN', 409);
      const v = views[0], row: Row = { customer: null, sale: null, purchases: [], originalMonths: [], destinationMonth: month,
        income: null, cost: null, margin: null, status: 'PENDIENTE', matchStatus: 'UNMATCHED_PURCHASE', alerts: [] };
      v.rows.push(row); destination = { v, row };
    }
    if (!destination) continue;
    const total = own.reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
    if (!numeric(old.purchase.cost) || cents(old.purchase.cost) !== total) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_BUDGET', 409);
    old.row.purchases = list(old.row.purchases).filter(p => p !== old.purchase);
    destination.row.purchases = [...list(destination.row.purchases), { ...old.purchase, destinationMonth: month, cost: euro(total), status: 'REAL' }];
    old.v.changed = destination.v.changed = true;
    changedRows.add(old.row); changedRows.add(destination.row);
  }
  for (const v of zoom.filter(v => v.changed)) {
    for (const row of v.rows.filter(row => changedRows.has(row))) {
      const purchases = list(row.purchases), complete = purchases.length > 0 && purchases.every(p => numeric(p.cost));
      const cost = complete ? purchases.reduce((s, p) => s + cents(p.cost), ZERO) : null;
      row.cost = cost === null ? null : euro(cost);
      row.margin = cost === null || !numeric(row.income) ? null : euro(cents(row.income) - cost);
      row.originalMonths = [...new Set(purchases.map(p => p.originalMonth))].sort();
      row.status = !row.sale || cost === null || !numeric(row.income) ? 'PENDIENTE' : purchases.every(p => p.status === 'REAL') ? 'REAL' : 'ESTIMADO';
      row.matchStatus = !row.sale ? 'UNMATCHED_PURCHASE' : cost === null ? 'MISSING_PURCHASE' : 'MATCHED_EXPLICIT';
      row.alerts = list(row.alerts).filter((code: any) => code !== 'ZOOM_SALE_COST_PENDING');
      if (cost === null) row.alerts.push('ZOOM_SALE_COST_PENDING');
    }
    const covered = v.rows.filter(row => row.sale && numeric(row.income) && numeric(row.cost) && numeric(row.margin));
    const margin = covered.length ? euro(covered.reduce((s, row) => s + cents(row.margin), ZERO)) : null;
    const marginIncome = covered.length ? euro(covered.reduce((s, row) => s + cents(row.income), ZERO)) : null;
    const marginPct = margin === null || !marginIncome ? null : Math.round(10000 * margin / marginIncome) / 100;
    const costPending = v.rows.some(row => !numeric(row.cost)), allocationPending = v.rows.some(row => !row.sale || !numeric(row.income) || !numeric(row.cost));
    set(v.p, { customerInvoices: v.rows, margin, marginPct, provisionalMargin: margin, provisionalMarginPct: marginPct, marginIncome,
      excludedMarginIncome: euro(v.rows.filter(row => row.sale && !covered.includes(row) && numeric(row.income)).reduce((s, row) => s + cents(row.income), ZERO)),
      pending: !!v.p.incomePending || allocationPending || costPending, pendingCost: costPending, costPending, allocationPending,
      status: v.p.incomePending || allocationPending || costPending ? 'PENDIENTE' : v.rows.every(row => row.status === 'REAL') ? 'REAL' : 'ESTIMADO' });
  }
  const selected = list(report.monthly).find(m => m.month === report.period);
  if (selected && zoom.some(v => v.month === report.period && v.changed)) set(selected, { products: structuredClone(report.products) });
}

/** Empty/alert-only/stale ledgers return the original object, with no metadata or rounding. */
export function projectReconciliationReport<T extends Row>(report: T, responses: ReconciliationResponse[]): T {
  if (report.mode !== 'real') return report;
  const lines = responses.flatMap(r => r.lines).filter(l => active(l) || manual(l));
  if (!lines.length) return report.controls?.reconciliation?.version === RECONCILIATION_REPORT_VERSION ? restore(report) : report;
  const fingerprint = sourceHash(lines.map(l => ({ key: l.key, month: l.month, sourceHash: l.sourceHash, assignment: l.assignment, manual: manual(l) })).sort((a, b) => a.key.localeCompare(b.key)));
  if (report.controls?.reconciliation?.fingerprint === fingerprint) return report;
  const result: Row = restore(structuredClone(report));
  const monthly = list(result.monthly);
  const months = [...new Set([...monthly.map(m => m.month), result.period])].sort();
  const deltas = new Map<string, { cost: bigint; known: bigint }>();
  let changed = false;
  const addDelta = (month: string, cost: bigint, known: bigint) => {
    const old = deltas.get(month) ?? { cost: ZERO, known: ZERO };
    deltas.set(month, { cost: old.cost + cost, known: old.known + known });
  };
  // Purchase placement is found in the sealed source itself, NOT guessed from date proximity.
  const zoomPlacements = new Map<string, ReconciliationLine[]>();
  for (const l of lines.filter(l => l.provider === 'ZOOM' && active(l))) zoomPlacements.set(l.invoice.id, [...(zoomPlacements.get(l.invoice.id) ?? []), l]);
  for (const assigned of zoomPlacements.values()) {
    const l = assigned[0];
    if (new Set(assigned.map(l => l.month)).size !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_PLACEMENT_AMBIGUOUS', 409);
    const candidates = monthly.flatMap(m => list(m.products).filter(p => p.product === 'Zoom').map(p => ({ month: m.month, p, sources: sourcesFor(p, undefined) })))
      .filter(m => m.sources.some(s => assigned.some(l => sourceMatches(s, l))));
    const old = candidates.find(m => m.month !== l.month);
    if (!old) continue;
    if (candidates.length !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_PLACEMENT_AMBIGUOUS', 409);
    const source = old.sources.find(s => assigned.some(l => sourceMatches(s, l)))!;
    const value = assigned.reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
    if (!numeric(source.amount) || cents(source.amount) !== value) throw new RentabilidadError('RECONCILIATION_ZOOM_PLACEMENT_BUDGET', 409);
    const destination = l.month === result.period ? list(result.products).find(p => p.product === 'Zoom') : list(monthly.find(m => m.month === l.month)?.products).find(p => p.product === 'Zoom');
    if (!destination) throw new RentabilidadError('RECONCILIATION_PRODUCT_MISSING', 409);
    const wasReal = source.status === 'REAL', known = wasReal ? value : ZERO;
    set(old.p, { ...costFields(old.p, amount(old.p, 'cost') - known, amount(old.p, 'estimatedCost') - (wasReal ? ZERO : value), true), sources: old.sources.filter(s => s !== source) });
    set(destination, { ...costFields(destination, amount(destination, 'cost') + value, amount(destination, 'estimatedCost'), true), sources: [...list(destination.sources), { ...source, source: l.key, sourceId: l.invoice.id, amount: euro(value), status: 'REAL' }] });
    if (old.month === result.period) {
      const selected = list(result.products).find(p => p.product === 'Zoom');
      if (selected) set(selected, { ...costFields(selected, amount(selected, 'cost') - known, amount(selected, 'estimatedCost') - (wasReal ? ZERO : value), true), sources: old.sources.filter(s => s !== source) });
    }
    addDelta(old.month, -value, -known); addDelta(l.month, value, known);
  }
  for (const month of months) {
    const selected = month === result.period, m = monthly.find(m => m.month === month);
    const ps = selected ? list(result.products) : list(m?.products);
    const contracts = selected ? list(result.clients).flatMap(c => list(c.contracts)) : list(m?.clients).flatMap(c => list(c.contracts));
    const services = list((selected ? result.serviceDevengo : m?.serviceDevengo)?.products);
    const own = lines.filter(l => l.month === month);
    const pools = new Map<string, ReconciliationLine[]>();
    // All confirmed Google documents share the one same-month estimate and its
    // original contract weights. Per-invoice iteration would consume those weights
    // on the first document and misplace the following residuals.
    for (const l of own) { const k = l.invoice.table === 'manual_google' ? `${l.provider}:manual:${month}` : `${l.provider}:${l.invoice.id}`; pools.set(k, [...(pools.get(k) ?? []), l]); }
    let monthCost = ZERO, monthKnown = ZERO;
    for (const [key, assigned] of pools) {
      const first = assigned[0], p = ps.find(p => p.product === product[first.provider]);
      if (!p) throw new RentabilidadError('RECONCILIATION_PRODUCT_MISSING', 409);
      const isManual = first.invoice.table === 'manual_google';
      const all = responses.flatMap(r => r.lines).filter(l => !l.nonAdditive && l.provider === first.provider && l.month === month
        && (isManual ? manual(l) : l.invoice.table === first.invoice.table && l.invoice.id === first.invoice.id));
      if (new Set(all.map(l => l.key)).size !== all.length) throw new RentabilidadError('RECONCILIATION_DUPLICATE_LINE', 409);
      const sourceRows = sourcesFor(p, services.find(s => s.product === p.product));
      const matched = sourceRows.filter(s => all.some(l => sourceMatches(s, l)));
      if (matched.some(s => !numeric(s.amount))) throw new RentabilidadError('RECONCILIATION_SOURCE_POOL_UNPROVEN', 409);
      const total = !isManual && matched.length ? matched.reduce((s, r) => s + cents(r.amount), ZERO) : all.reduce((s, l) => s + BigInt(l.amountCents ?? '0'), ZERO);
      if (!matched.length && !isManual && (amount(p, 'cost') !== ZERO || amount(p, 'estimatedCost') !== ZERO)) throw new RentabilidadError('RECONCILIATION_SOURCE_POOL_UNPROVEN', 409);
      const identities = new Set(matched.map(s => s.source).filter(Boolean));
      const estimateRows = isManual ? sourceRows.filter(s => s.status !== 'REAL' && !matched.includes(s)) : [];
      const estimateIdentities = new Set(estimateRows.map(s => s.source).filter(Boolean));
      const oldSources = (k: Row) => list(k.costSources).filter(s => identities.has(s.source) || isManual && estimateIdentities.has(s.source) || all.some(l => sourceMatches(s, l)));
      const weights = contracts.map(k => ({ contractCode: String(k.contractCode), amountCents: oldSources(k).reduce((s, r) => s + cents(r.amount), ZERO).toString() })).filter(w => w.amountCents !== '0');
      const effective = assigned.filter(active);
      for (const l of effective) if (l.assignment!.target.kind === 'contract') {
        const target = contracts.find(k => k.contractCode === (l.assignment!.target as any).contractCode);
        const candidate = responses.flatMap(r => r.contracts).find(k => k.contractCode === (l.assignment!.target as any).contractCode && k.activeMonths.includes(month));
        if ((!target && selected) || !candidate || protectedProduct(target?.product ?? candidate.product)) throw new RentabilidadError('RECONCILIATION_TARGET_NOT_VALID', 409);
      }
      for (const l of effective) if (l.assignment!.target.kind === 'native_sale') {
        const saleId = l.assignment!.target.saleId;
        const sales = responses.filter(r => r.provider === 'ZOOM').flatMap(r => r.nativeSales ?? []).filter(s => s.id === saleId && s.month === month);
        if (l.provider !== 'ZOOM' || sales.length !== 1 || l.sale?.id !== saleId || l.sale.month !== month
          || !l.sale.clientCode || l.sale.clientCode !== sales[0].clientCode) throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_NOT_VALID', 409);
      }
      // Signed Google credits cannot share a positive budget in the cents helper.
      // Both sign pools use the ORIGINAL monthly weights, then are netted once.
      const signKey = (value: string) => `${key}:${BigInt(value) < ZERO ? 'credit' : 'debit'}`;
      const signedTotals = new Map<string, bigint>();
      if (isManual) for (const l of all) signedTotals.set(signKey(l.amountCents!), (signedTotals.get(signKey(l.amountCents!)) ?? ZERO) + BigInt(l.amountCents!));
      const overlay = applyReconciliationOverlay({ pools: isManual
        ? [...signedTotals].map(([key, value]) => ({ key, month, provider: first.provider, amountCents: value.toString(), proportional: proportion(value, weights) }))
        : [{ key, month, provider: first.provider, amountCents: total.toString(), proportional: proportion(total, weights) }],
        // The reusable cents helper has no native-sales dimension. Reserve that
        // covered amount without fabricating a contract, then label it separately.
        assignments: effective.map(l => ({ poolKey: isManual ? signKey(l.amountCents!) : key, lineKey: l.key, amountCents: l.amountCents!, target: l.assignment!.target.kind === 'native_sale' ? { kind: 'internal' as const } : l.assignment!.target, state: l.state })) });
      const nativeSaleCents = effective.filter(l => l.assignment!.target.kind === 'native_sale').reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
      const projectedPools = overlay.pools.map(pool => ({ ...pool, internalCents: (BigInt(pool.internalCents) - nativeSaleCents).toString(), nativeSaleCents: nativeSaleCents.toString() }));
      // Confirmed manual Google document substitutes the same-period Google estimate once, not header + details.
      const removedEstimate = isManual ? estimateRows.reduce((s, r) => s + cents(r.amount), ZERO) || amount(p, 'estimatedCost') : ZERO;
      const oldReal = matched.filter(s => s.status === 'REAL').reduce((s, r) => s + cents(r.amount), ZERO);
      const oldEstimate = matched.filter(s => s.status !== 'REAL').reduce((s, r) => s + cents(r.amount), ZERO) + removedEstimate;
      const transferred = effective.filter(l => l.assignment!.target.kind === 'contract').filter(l => {
        const code = (l.assignment!.target as any).contractCode;
        return (contracts.find(k => k.contractCode === code)?.product ?? responses.flatMap(r => r.contracts).find(k => k.contractCode === code)?.product) !== p.product;
      }).reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
      const actualSources = all.filter(l => l.amountCents !== null).map(l => ({ source: l.key, sourceId: l.invoice.id, provider: p.product, amount: euro(BigInt(l.amountCents!)), status: l.state, method: 'conciliación PR25 · documento una vez', reconciliation: true }));
      const baseReal = numeric(p.rawCost ?? p.cost) ? amount(p, 'cost') : sourceRows.filter(s => s.status === 'REAL' && numeric(s.amount)).reduce((s, r) => s + cents(r.amount), ZERO);
      const baseEstimate = numeric(p.rawEstimatedCost ?? p.estimatedCost) && !(amount(p, 'estimatedCost') === ZERO && !numeric(p.cost)) ? amount(p, 'estimatedCost') : sourceRows.filter(s => s.status !== 'REAL' && numeric(s.amount)).reduce((s, r) => s + cents(r.amount), ZERO);
      const nativeKnownBefore = numeric(p.knownCost) ? cents(p.knownCost) : oldReal;
      const transferredKeys = new Set(effective.filter(l => l.assignment!.target.kind === 'contract' && (contracts.find(k => k.contractCode === (l.assignment!.target as any).contractCode)?.product ?? responses.flatMap(r => r.contracts).find(k => k.contractCode === (l.assignment!.target as any).contractCode)?.product) !== p.product).map(l => l.key));
      set(p, { ...costFields(p, baseReal - oldReal + total - transferred, baseEstimate - oldEstimate, true),
        sources: [...sourceRows.filter(s => !matched.includes(s) && !estimateRows.includes(s)), ...actualSources.filter(s => !transferredKeys.has(s.source))],
        reconciliation: { version: RECONCILIATION_REPORT_VERSION, provider: first.provider, pools: [...list(p.reconciliation?.pools), ...projectedPools], realAssignedCents: (overlay.contracts.reduce((s, r) => s + BigInt(r.realCents), ZERO) + nativeSaleCents).toString(), proportional: overlay.pools.some(p => p.residualCents !== '0') } });
      for (const targetProduct of new Set(effective.filter(l => l.assignment!.target.kind === 'contract').map(l => contracts.find(k => k.contractCode === (l.assignment!.target as any).contractCode)?.product ?? responses.flatMap(r => r.contracts).find(k => k.contractCode === (l.assignment!.target as any).contractCode)?.product))) {
        if (targetProduct === p.product) continue;
        const tp = ps.find(p => p.product === targetProduct); if (!tp) throw new RentabilidadError('RECONCILIATION_PRODUCT_MISSING', 409);
        const ownTargets = effective.filter(l => l.assignment!.target.kind === 'contract' && (contracts.find(k => k.contractCode === (l.assignment!.target as any).contractCode)?.product ?? responses.flatMap(r => r.contracts).find(k => k.contractCode === (l.assignment!.target as any).contractCode)?.product) === targetProduct);
        set(tp, { ...costFields(tp, amount(tp, 'cost') + ownTargets.reduce((s, l) => s + BigInt(l.amountCents!), ZERO), amount(tp, 'estimatedCost'), !!tp.pending),
          sources: [...list(tp.sources), ...actualSources.filter(s => ownTargets.some(l => l.key === s.source))] });
      }
      for (const k of contracts) {
        const old = oldSources(k), next = overlay.contracts.find(r => r.contractCode === k.contractCode);
        if (!old.length && !next) continue;
        const real = amount(k, 'cost') - old.filter(s => s.status === 'REAL').reduce((s, r) => s + cents(r.amount), ZERO) + BigInt(next?.realCents ?? '0');
        const estimated = amount(k, 'estimatedCost') - old.filter(s => s.status !== 'REAL').reduce((s, r) => s + cents(r.amount), ZERO) + BigInt(next?.proportionalResidualCents ?? '0');
        const pending = estimated !== ZERO || !!k.incomePending || !!k.personalPending || !!k.pendingProvider;
        const newSources = effective.filter(l => l.assignment!.target.kind === 'contract' && (l.assignment!.target as any).contractCode === k.contractCode).map(l => ({ source: l.key, sourceId: l.invoice.id, amount: euro(BigInt(l.amountCents!)), status: 'REAL', provider: p.product, method: 'directo documental único', reconciliation: true }));
        if (next && next.proportionalResidualCents !== '0') newSources.push({ source: `factura:PR25-residual:${key}`, sourceId: first.invoice.id, amount: euro(BigInt(next.proportionalResidualCents)), status: 'ESTIMADO', provider: p.product, method: 'peso en ingreso del producto', reconciliation: true });
        set(k, { ...costFields(k, real, estimated, pending), costSources: [...list(k.costSources).filter(s => !old.includes(s)), ...newSources], reconciliation: { version: RECONCILIATION_REPORT_VERSION, realCents: next?.realCents ?? '0', proportionalResidualCents: next?.proportionalResidualCents ?? '0', costCents: next?.costCents ?? '0' } });
      }
      monthCost += total - oldReal - oldEstimate;
      // The sealed native block may still classify documentary legacy fragments as estimates.
      const covered = effective.reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
      const knownBase = nativeKnownBefore > ZERO && oldReal > ZERO ? (nativeKnownBefore < oldReal ? nativeKnownBefore : oldReal) : ZERO;
      const knownCredit = nativeKnownBefore < ZERO && oldReal < ZERO ? (nativeKnownBefore > oldReal ? nativeKnownBefore : oldReal) : ZERO;
      monthKnown += isManual ? total - knownBase - knownCredit : covered - (knownBase > ZERO ? (covered < knownBase ? covered : knownBase) : knownCredit < ZERO ? (covered > knownCredit ? covered : knownCredit) : ZERO);
      changed = true;
    }
    if (!pools.size) continue;
    if (selected) {
      for (const client of list(result.clients)) {
        const ks = list(client.contracts); if (!ks.some(k => k.reconciliation)) continue;
        const fields = costFields(client, ks.reduce((s, k) => s + amount(k, 'cost'), ZERO), ks.reduce((s, k) => s + amount(k, 'estimatedCost'), ZERO), ks.some(k => k.pendingCost || k.costPending));
        if (ks.some(k => k.cost === null || k.rawCost === null)) Object.assign(fields, { cost: null, rawCost: null, margin: null, marginPct: null, costPending: true, pendingCost: true, pending: true });
        if (ks.some(k => k.estimatedCost === null || k.rawEstimatedCost === null)) Object.assign(fields, { estimatedCost: null, rawEstimatedCost: null, margin: null, marginPct: null, pending: true });
        set(client, fields);
      }
      if (Array.isArray(result.contracts)) set(result, { contracts: result.contracts.map((k: Row) => contracts.find(c => c.contractCode === k.contractCode) ?? k) });
      if (m) set(m, { products: structuredClone(ps) });
    }
    addDelta(month, monthCost, monthKnown);
  }
  if (!changed) return report;
  projectZoomCustomerInvoices(result, lines);
  for (const period of list(result.businessBlocks?.months)) {
    const d = deltas.get(period.month); if (!d) continue;
    adjustMetric(list(period.blocks).find(b => b.id === 'IO_TELECOM'), d.cost, d.known);
    adjustMetric(period.total, d.cost, d.known);
  }
  const selectedDelta = deltas.get(result.period) ?? { cost: ZERO, known: ZERO };
  const through = result.businessBlocks?.ytd?.closedThrough ?? result.period;
  const ytdDelta = [...deltas].filter(([month]) => month <= through).reduce((s, [, d]) => ({ cost: s.cost + d.cost, known: s.known + d.known }), { cost: ZERO, known: ZERO });
  for (const [period, d] of [[result.businessBlocks?.selected, selectedDelta], [result.businessBlocks?.ytd, ytdDelta]] as const) {
    adjustMetric(list(period?.blocks).find(b => b.id === 'IO_TELECOM'), d.cost, d.known); adjustMetric(period?.total, d.cost, d.known);
  }
  for (const [key, d] of [['month', selectedDelta], ['consolidated', selectedDelta], ['ioTelecom', selectedDelta], ['ytd', ytdDelta], ['consolidatedYtd', ytdDelta], ['consolidatedAnnual', ytdDelta]] as const) adjustMetric(result.summary?.[key], d.cost, d.known);
  for (const m of monthly) { const d = deltas.get(m.month); if (d) adjustMetric(m.consolidated, d.cost, d.known); }
  for (const [key, d] of [['month', selectedDelta], ['ioTelecom', selectedDelta], ['ytd', ytdDelta], ['annual', ytdDelta]] as const) adjustMetric(result.consolidated?.[key], d.cost, d.known);
  for (const [month, r] of Object.entries(result.consolidated?.byMonth ?? {})) { const d = deltas.get(month); if (d) adjustMetric(r as Row, d.cost, d.known); }
  result.controls ??= {};
  set(result.controls, { reconciliation: { version: RECONCILIATION_REPORT_VERSION, fingerprint, sourceHash: sourceHash(responses.map(r => r.history)), readOnly: true } });
  return result as T;
}

/** Same existing admin gate on every hook, even an empty ledger/cache HIT. */
async function runtimeLedger() {
  const { requireRentabilidadAdmin } = await import('./auth');
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', auth.error.status);
  const { detailCacheEnvironment } = await import('./detail-cache-store');
  if (detailCacheEnvironment() !== 'STAGING') return null;
  const { assertReconciliationRuntime, readReconciliation } = await import('./reconciliation-store');
  assertReconciliationRuntime();
  const { prisma } = await import('../prisma');
  const ledger = await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const identity = await tx.$queryRawUnsafe<Row[]>("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
    if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usr !== 'io_staging_finanzas' || identity[0].ro !== 'on' || identity[0].isolation !== 'repeatable read' || identity[0].replication !== 'origin') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
    return readReconciliation((sql, args = []) => tx.$queryRawUnsafe(sql, ...args), auth.userId);
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000, maxWait: 10_000 });
  return { ...ledger, actorId: auth.userId };
}
async function runtimeResponses(year: string, ledger: NonNullable<Awaited<ReturnType<typeof runtimeLedger>>>) {
  const { getReconciliation } = await import('./reconciliation-store');
  const providers = PROVIDERS.filter(provider => ledger.history.some(h => h.kind !== 'alert' && h.payload.provider === provider));
  const responses = await Promise.all(providers.map(provider => getReconciliation({ provider, year }, ledger.actorId)));
  for (const r of responses) if (sourceHash(r.history) !== sourceHash(ledger.history.filter(h => h.payload.provider === r.provider))) throw new RentabilidadError('RECONCILIATION_REVISION_CHANGED', 409);
  return responses;
}
export async function readReconciliationReport<T extends Row>(report: T): Promise<T> {
  const ledger = await runtimeLedger();
  if (!ledger || report.mode !== 'real' || !ledger.history.some(h => h.kind !== 'alert')) return report;
  const responses = await runtimeResponses(String(report.period).slice(0, 4), ledger);
  if (!responses.some(r => r.lines.some(l => active(l) || manual(l)))) return report;
  const { readDetailCache, readPublishedDetailReports } = await import('./detail-cache-store');
  const sealed = await readDetailCache(String(report.period), 'real');
  if (!sealed) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
  const through = sealed.report.businessBlocks?.ytd?.closedThrough ?? report.period;
  const year = String(report.period).slice(0, 4);
  const months = Array.from({ length: Number(String(through).slice(5)) }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const reports = await readPublishedDetailReports(months, sealed.revision);
  // Selected report is also taken from the current sealed revision: a stale legacy
  // snapshot cannot acquire a new assignment simply because its amount is equal.
  const live = Object.fromEntries(['runs', 'syncStatus', 'ruleHistory', 'externalCostHistory', 'resolvedExceptions', 'readOnly'].filter(k => Object.hasOwn(report, k)).map(k => [k, report[k]]));
  const base = { ...sealed.report, ...live };
  return projectReconciliationReport(monthlyBases(base, reports), responses) as T;
}

function monthlyBases(base: Row, reports: Row[]): Row {
  return { ...base, monthly: list(base.monthly).map(m => {
    const own = reports.find(r => r.period === m.month);
    return own ? { ...m, products: structuredClone(own.products), clients: structuredClone(own.clients), serviceDevengo: structuredClone(own.serviceDevengo) } : m;
  }) };
}
/** Caller supplies only the same-revision sealed closed-month batch. One live gate
 * and one history/source census; each annual matrix uses its actual monthly rows. */
export async function readReconciliationReports<T extends Row>(reports: T[]): Promise<T[]> {
  const ledger = await runtimeLedger();
  if (!ledger || !reports.length || !ledger.history.some(h => h.kind !== 'alert')) return reports;
  const responses = await runtimeResponses(String(reports[0].period).slice(0, 4), ledger);
  if (!responses.some(r => r.lines.some(l => active(l) || manual(l)))) return reports;
  return reports.map(report => projectReconciliationReport(monthlyBases(report, reports), responses) as T);
}
/** No refresh/rebuild. Use the same revision-checked sealed annual base as the published detail. */
export async function readReconciliationFastSummary(summary: FastSummary): Promise<FastSummary> {
  const ledger = await runtimeLedger();
  if (!ledger || !ledger.history.some(h => h.kind !== 'alert')) return summary;
  const responses = await runtimeResponses(summary.period.slice(0, 4), ledger);
  if (!responses.some(r => r.lines.some(l => active(l) || manual(l)))) return summary;
  const year = summary.period.slice(0, 4), through = summary.ytd.closedThrough ?? summary.period;
  const months = Array.from({ length: Number(through.slice(5)) }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const { readPublishedDetailReports } = await import('./detail-cache-store');
  const reports = await readPublishedDetailReports(months, summary.revision);
  const base = reports.at(-1);
  if (!base) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
  const composed = monthlyBases(base, reports);
  const projected = projectReconciliationReport(composed, responses);
  if (projected === composed) return summary;
  return projectReconciliationFastSummary(summary, base, projected);
}
export function projectReconciliationFastSummary(summary: FastSummary, base: Row, projected: Row): FastSummary {
  if (base === projected) return summary;
  const selectedBase = list(base.businessBlocks?.months).find(m => m.month === summary.period), selectedNext = list(projected.businessBlocks?.months).find(m => m.month === summary.period);
  if (!selectedBase || !selectedNext || !base.businessBlocks?.ytd || !projected.businessBlocks?.ytd) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
  const next = structuredClone(summary);
  for (const [target, before, after] of [[next.selected, selectedBase, selectedNext], [next.ytd, base.businessBlocks.ytd, projected.businessBlocks.ytd]]) {
    for (const id of ['IO_TELECOM', 'TOTAL']) {
      const a = id === 'TOTAL' ? before.total : list(before.blocks).find(b => b.id === id), b = id === 'TOTAL' ? after.total : list(after.blocks).find(b => b.id === id);
      const t = id === 'TOTAL' ? target.total : list(target.blocks).find(b => b.id === id);
      if (!a || !b || !t || ['income', 'cost', 'knownCost', 'estimatedCost', 'personal'].some(k => a[k] !== t[k])) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISMATCH', 409);
      for (const key of ['cost', 'knownCost', 'estimatedCost', 'margin', 'marginPct', 'afterPersonal', 'afterPersonalMarginPct']) if (Object.hasOwn(b, key)) t[key] = b[key];
    }
  }
  const { projectionHash: _, ...body } = next;
  return { ...next, projectionHash: sourceHash(body) };
}
