import { applyReconciliationOverlay, reconciliationProvider } from './reconciliation';
import { assertReconciliationSharedTarget, reconciliationLogicalDestinations, splitReconciliationTarget } from './reconciliation-destinations';
import { buildStructureReport, hasCurrentAssignment, type StructureBudgetPool } from './structure-report';
import { PROVIDERS, type ReconciliationLine, type ReconciliationResponse, type ReconciliationProvider } from './reconciliation-types';
import { restoreAnnualServicesProjection } from './annual-services-projection';
import { projectBilledIncomeReport, restoreBilledIncomeProjection } from './billed-income-projection';
import { RentabilidadError, sourceHash } from './types';
import type { FastSummary } from './fast-summary';

/** Post-read only. Never changes a snapshot, a native source, income or staff weights. */
export const RECONCILIATION_REPORT_VERSION = 'PR25_LFGD_STRUCTURE_V5_SOURCE_ISOLATION';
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
const active = hasCurrentAssignment;
const manual = (l: ReconciliationLine) => !l.nonAdditive && l.provider === 'GOOGLE_WORKSPACE' && (l.invoice.table === 'manual_google' || l.invoice.table === 'test_context') && l.state === 'REAL' && (l.nativeState === 'PANEL_DOCUMENT_CONFIRMED' || l.nativeState === 'VICTOR_STAGING_TEST_DOCUMENT' && l.testContext?.schema === 'PR25_PANEL_CONTEXT_V1' && l.testContext.declaredBy === 'Víctor' && /^20\d{2}-\d{2}-\d{2}T/.test(l.testContext.authorizedAt) && Array.isArray(l.testContext.sourceLineKeys)) && l.assignable && l.amountCents !== null;

/** Presentation replaces member rows with one logical row; NEVER add both. */
function logicalGrouping(clients: Row[], responses: ReconciliationResponse[]) {
  const groups = new Map<string, { key: string; name: string; clientCodes: string[] }>(), members = new Map<string,string>();
  for (const group of responses.flatMap(r=>r.groups??[])) {
    const sorted = {...group,clientCodes:[...group.clientCodes].sort()};
    if (new Set(sorted.clientCodes).size!==sorted.clientCodes.length || !sorted.clientCodes.length) throw new RentabilidadError('RECONCILIATION_DUPLICATE_CLIENT',409);
    const old=groups.get(group.key);
    if(old&&sourceHash(old)!==sourceHash(sorted))throw new RentabilidadError('RECONCILIATION_GROUP_CONFLICT',409);
    for(const code of sorted.clientCodes){if(members.has(code)&&members.get(code)!==group.key)throw new RentabilidadError('RECONCILIATION_DUPLICATE_CLIENT',409);members.set(code,group.key);}
    groups.set(group.key,sorted);
  }
  return { nonAdditive:true, noSumWithMembers:true, groups:[...groups.values()].map(group=>{
    const own=clients.filter(c=>group.clientCodes.includes(c.clientCode));
    const complete=(field:string)=>own.length===group.clientCodes.length&&own.every(c=>numeric(raw(c,field)));
    const income=complete('income')?euro(own.reduce((sum,c)=>sum+cents(raw(c,'income')),ZERO)):null;
    const cost=complete('cost')?euro(own.reduce((sum,c)=>sum+cents(raw(c,'cost')),ZERO)):null;
    const estimatedCost=complete('estimatedCost')?euro(own.reduce((sum,c)=>sum+cents(raw(c,'estimatedCost')),ZERO)):null;
    const knownCost=euro(own.reduce((sum,c)=>sum+(numeric(c.knownCost)?cents(c.knownCost):amount(c,'cost')),ZERO));
    return {...group,logicalKey:`group:${group.key}`,income,cost,knownCost,estimatedCost,margin:income===null||cost===null||estimatedCost===null?null:income-cost-estimatedCost,
      missingClientCodes:group.clientCodes.filter(code=>!own.some(c=>c.clientCode===code)),memberClientCodes:own.map(c=>c.clientCode),nonAdditive:true};
  }), ungroupedClientCodes:clients.filter(c=>!members.has(c.clientCode)).map(c=>c.clientCode) };
}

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
  const b = value.reconciliationBase, r: Row = {};
  // Snapshot all enumerable values before descending, including symbol getters.
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'reconciliationBase' || !Object.prototype.propertyIsEnumerable.call(value, key)) continue;
    const child = value[key];
    if (typeof key !== 'string') continue;
    if (key in Object.prototype) Object.defineProperty(r, key, { value: child, enumerable: true, configurable: true, writable: true });
    else r[key] = child;
  }
  for (const key of Object.keys(r)) r[key] = restore(r[key]);
  if (b) { Object.assign(r, b.values); for (const key of b.absent) delete r[key]; }
  return r;
}
const raw = (row: Row, field: string) => {
  const key = `raw${field[0].toUpperCase()}${field.slice(1)}`;
  return Object.hasOwn(row, key) ? row[key] : row[field];
};
function percentages(row: Row, changes: Row) {
  const denominator = Object.hasOwn(row, 'marginIncome') ? row.marginIncome : raw(row, 'income');
  for (const [key, margin] of [['marginPct', 'margin'], ['provisionalMarginPct', 'provisionalMargin'], ['afterPersonalMarginPct', 'afterPersonal'], ['afterPersonalProvisionalMarginPct', 'afterPersonalProvisional']] as const) {
    if (!Object.hasOwn(row, key) || row[key] === null) continue;
    const value = Object.hasOwn(changes, margin) ? changes[margin] : row[margin];
    const afterCents = Object.hasOwn(changes, 'afterPersonalCents') ? changes.afterPersonalCents : row.afterPersonalCents;
    const numerator = margin === 'afterPersonal' && !Object.hasOwn(row, margin) && typeof afterCents === 'string' && /^-?\d+$/.test(afterCents) ? euro(BigInt(afterCents)) : value;
    changes[key] = numeric(denominator) && denominator !== 0 && numeric(numerator) ? Math.round(10000 * numerator / denominator) / 100 : null;
  }
}
/** Analytic cost is REAL; ledger cost is TOTAL. Only native-ledger DTOs use
 * total cost for their provisional mirrors; other provisional fields use known cost. */
function derived(row: Row, changes: Row, total: bigint, known: bigint) {
  const provisional = row.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE' ? total : known;
  for (const key of ['margin', 'afterPersonal']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) - total);
  for (const key of ['provisionalMargin', 'afterPersonalProvisional']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) - provisional);
  if (typeof row.afterPersonalCents === 'string' && /^-?\d+$/.test(row.afterPersonalCents)) changes.afterPersonalCents = (BigInt(row.afterPersonalCents) - total).toString();
}
function costFields(row: Row, real: bigint, estimated: bigint, pending: boolean): Row {
  const income = numeric(raw(row, 'income')) ? cents(raw(row, 'income')) : null;
  const margin = income === null || row.margin === null ? null : euro(income - real - estimated);
  const changes: Row = { cost: euro(real), rawCost: euro(real), knownCost: euro(real), estimatedCost: euro(estimated), rawEstimatedCost: euro(estimated),
    margin, marginPct: income === null || income === ZERO || pending ? null : Math.round(10000 * margin! / euro(income)) / 100,
    pending: !!row.incomePending || pending, pendingCost: pending, costPending: pending, hasCost: real !== ZERO || estimated !== ZERO,
    status: row.incomePending || pending ? 'PENDIENTE' : estimated !== ZERO ? 'ESTIMADO' : 'REAL' };
  derived(row, changes, real + estimated - amount(row, 'cost') - amount(row, 'estimatedCost'), real - (numeric(row.knownCost) ? cents(row.knownCost) : amount(row, 'cost')));
  changes.margin = margin;
  if (numeric(row.costRecurring)) {
    // Zoom invoice purchases are one-off, not a recurring supplier budget.
    changes.costRecurring = row.product === 'Zoom' ? 0 : row.oneOffCost === null ? null : euro(real - (numeric(row.oneOffCost) ? cents(row.oneOffCost) : ZERO));
  }
  if (row.product === 'Zoom' && numeric(row.oneOffCost)) changes.oneOffCost = euro(real + estimated);
  const recurring = Object.hasOwn(changes, 'costRecurring') ? changes.costRecurring : row.costRecurring;
  if (numeric(row.marginRecurring)) changes.marginRecurring = income === null || !numeric(recurring) ? null : euro(income - cents(recurring) - estimated);
  percentages(row, changes);
  if (pending || row.incomePending || income === null || margin === null || row.marginPct === null) changes.marginPct = null;
  return changes;
}
function adjustMetric(row: Row | undefined, cost: bigint, known: bigint) {
  if (!row || cost === ZERO && known === ZERO) return;
  const changes: Row = {};
  for (const key of ['cost', 'rawCost']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) + cost);
  for (const key of ['knownCost']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) + known);
  for (const key of ['estimatedCost', 'rawEstimatedCost']) if (numeric(row[key])) changes[key] = euro(cents(row[key]) + cost - known);
  if (numeric(row.costRecurring)) changes.costRecurring = euro(cents(row.costRecurring) + known);
  if (numeric(row.marginRecurring)) changes.marginRecurring = euro(cents(row.marginRecurring) - cost);
  derived(row, changes, cost, known);
  percentages(row, changes);
  set(row, changes);
}
const identified = (value: any) => value !== undefined && value !== null && value !== '';
const sourceProviderMatches = (source: Row, provider: ReconciliationProvider) => source.provider === provider || source.provider === product[provider] || reconciliationProvider(source.provider) === provider;
const compatibleSourceDetails = (source: Row, reference: Row) => ['component', 'sourceId', 'payer'].every(key => !identified(source[key]) || !identified(reference[key]) || source[key] === reference[key]);
const documentarySourceId = (source: Row, id: string) => source.sourceId === id && (!identified(source.source) || source.source === `factura:${id}` || source.source === `factura:${id}:cabecera`
  || typeof source.source === 'string' && source.source.startsWith(`factura:${id}:linea:`) && /^\d+$/.test(source.source.slice(`factura:${id}:linea:`.length)));
/** Absence is allowed only against an invocation-local, sealed Zoom reference.
 * A generic key, another supplier or a different signed budget is never covered. */
function provenZoomIdentity(source: Row, reference: Row, proven: WeakSet<Row>): boolean {
  return proven.has(reference) && !identified(reference.provider) && (!identified(source.provider) || sourceProviderMatches(source, 'ZOOM'))
    && identified(reference.sourceId) && documentarySourceId(source, reference.sourceId) && compatibleSourceDetails(source, reference)
    && numeric(source.amount) && numeric(reference.amount) && cents(source.amount) === cents(reference.amount) && source.status === reference.status;
}
/** Generic estimate keys are not identities: retain the exact supplier from the
 * sealed source rows, plus every available documentary discriminator. */
function sameSourceIdentity(source: Row, reference: Row, proven: WeakSet<Row>): boolean {
  return provenZoomIdentity(source, reference, proven) || identified(source.provider) && source.provider === reference.provider && compatibleSourceDetails(source, reference)
    && (identified(source.source) && source.source === reference.source || !identified(source.source) && !identified(reference.source) && identified(source.sourceId) && source.sourceId === reference.sourceId);
}
function sourceDocumentMatches(source: Row, line: ReconciliationLine): boolean {
  if (identified(source.sourceId) && source.sourceId !== line.invoice.id) return false;
  return source.source === line.key || source.source === `factura:${line.invoice.id}:cabecera` || source.source === `factura:${line.invoice.id}:linea:0`
    || source.source === `factura:${line.invoice.id}` || source.sourceId === line.invoice.id && !source.source;
}
function sourceMatches(source: Row, line: ReconciliationLine, references?: Row[], proven?: WeakSet<Row>): boolean {
  if (!sourceDocumentMatches(source, line)) return false;
  // Native supplier aliases use only the existing provider normalizer. A
  // documentary fallback cannot override a conflicting component/sourceId.
  return references?.length ? references.some(reference => sourceDocumentMatches(reference, line) && compatibleSourceDetails(source, reference)
    && (line.provider === 'ZOOM' && proven && provenZoomIdentity(source, reference, proven) || identified(source.provider) && source.provider === reference.provider || sourceProviderMatches(source, line.provider) && sourceProviderMatches(reference, line.provider))) : sourceProviderMatches(source, line.provider);
}
/** A sealed Zoom purchase ID can prove legacy source-row supplier labels even
 * when they differ from the product display. It is not a provider wildcard. */
function sourceMatchesProduct(source: Row, line: ReconciliationLine, p: Row, proven: WeakSet<Row>): boolean {
  return line.provider === 'ZOOM' && proven.has(source) && sourceDocumentMatches(source, line) || sourceMatches(source, line) || line.provider === 'ZOOM' && sourceProviderMatches(source, 'CLOUD_101') && sourceDocumentMatches(source, line)
    && list(p.customerInvoices).some(row => list(row.purchases).some(purchase => purchase.sourceId === line.invoice.id && source.sourceId === purchase.sourceId
      && (!identified(purchase.provider) || purchase.provider === source.provider)))
    && sourcesFor(p, undefined).filter(reference => sourceDocumentMatches(reference, line)).every(reference => reference.provider === source.provider && compatibleSourceDetails(source, reference));
}
function sourcesFor(p: Row, service: Row | undefined): Row[] {
  if (list(p.sources).length) return list(p.sources);
  const fragments = list(service?.knownLegacyCostFragments);
  if (fragments.length) return fragments.map(s => ({ ...s, provider: p.product }));
  return list(p.customerInvoices).flatMap(a => list(a.purchases).map(s => ({ sourceId: s.sourceId, amount: s.cost, status: s.status, provider: 'West Telco', destinationMonth: s.destinationMonth })));
}
/** Documentary Zoom detail is a projection of purchases, not a second revenue
 * census. Preserve every sealed sale/income; never append nativeSales as income. */
function projectZoomCustomerInvoices(report: Row, lines: ReconciliationLine[]) {
  const views = list(report.monthly).filter(m => m.month !== report.period).map(m => ({ month: m.month, products: list(m.products) }));
  views.push({ month: report.period, products: list(report.products) });
  const zoom = views.flatMap(v => v.products.filter(p => p.product === 'Zoom' && Array.isArray(p.customerInvoices)).map(p => ({ ...v, p, rows: structuredClone(list(p.customerInvoices)), changed: false })));
  const invoices = new Map<string, ReconciliationLine[]>();
  for (const l of lines.filter(l => l.provider === 'ZOOM' && !l.nonAdditive)) invoices.set(l.invoice.id, [...(invoices.get(l.invoice.id) ?? []), l]);
  const changedRows = new Set<Row>();
  for (const [id, own] of invoices) {
    const placements = own.map(l => {
      const target = active(l) ? l.assignment!.target as Row : { kind: 'unassigned' };
      return target.kind === 'native_sale' ? String(target.saleId) : target.kind === 'contract' ? l.sale?.id ?? null : null;
    });
    if (own.some(active) && own.some(l => !active(l))) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_BUDGET', 409);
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
      if (own.some(l => active(l) && l.assignment!.target.kind !== 'internal' && l.assignment!.target.kind !== 'no_sale')) continue;
      const views = zoom.filter(v => v.month === month);
      if (views.length !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_SALE_UNPROVEN', 409);
      const v = views[0], row: Row = { customer: null, sale: null, purchases: [], originalMonths: [], destinationMonth: month,
        income: null, cost: null, margin: null, status: 'PENDIENTE', matchStatus: 'UNMATCHED_PURCHASE', alerts: [] };
      v.rows.push(row); destination = { v, row };
    }
    if (!destination) continue;
    const detailComplete = own.every(l => l.amountCents !== null);
    const total = own.reduce((s, l) => s + BigInt(l.amountCents ?? '0'), ZERO);
    if (!numeric(old.purchase.cost) || detailComplete && cents(old.purchase.cost) !== total) throw new RentabilidadError('RECONCILIATION_ZOOM_DETAIL_BUDGET', 409);
    old.row.purchases = list(old.row.purchases).filter(p => p !== old.purchase);
    destination.row.purchases = [...list(destination.row.purchases), { ...old.purchase, destinationMonth: month, cost: detailComplete ? euro(total) : old.purchase.cost, status: own.every(active) ? 'REAL' : 'PENDIENTE' }];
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

/** Read-only allocation of the four native provider budgets, including an empty assignment ledger. */
export function projectReconciliationReport<T extends Row>(report: T, responses: ReconciliationResponse[]): T {
  if (report.mode !== 'real') return report;
  // Every additive line participates, including unknown pending amounts. Only a
  // validated contract/native-sale assignment may enter a client or product.
  const lines = responses.flatMap(r => r.lines).filter(l => !l.nonAdditive);
  if (new Set(lines.map(l=>l.key)).size!==lines.length) throw new RentabilidadError('RECONCILIATION_DUPLICATE_LINE',409);
  if (!responses.length) return report.controls?.reconciliation ? restore(restoreBilledIncomeProjection(restoreAnnualServicesProjection(report))) : report;
  const fingerprint = sourceHash({ providers: responses.map(r => r.provider).sort(), contexts: responses.map(r => ({ provider: r.provider, hash: r.testContextHash ?? null, groups: r.groups ?? [] })).sort((a,b)=>a.provider.localeCompare(b.provider)), lines: lines.map(l => ({ key: l.key, month: l.month, amountCents: l.amountCents, state: l.state, sourceHash: l.sourceHash, sourceVersion: l.sourceVersion, assignment: l.assignment, manual: manual(l) })).sort((a, b) => a.key.localeCompare(b.key)), closedThrough: report.businessBlocks?.ytd && Object.hasOwn(report.businessBlocks.ytd, 'closedThrough') ? report.businessBlocks.ytd.closedThrough : report.period });
  if (report.controls?.reconciliation?.version === RECONCILIATION_REPORT_VERSION && report.controls.reconciliation.fingerprint === fingerprint) return report;
  // Outer annual services, then billed income, then inner cost reconciliation.
  // Their inverse patches may contain each other; never restore in reverse order.
  const result: Row = restore(restoreBilledIncomeProjection(restoreAnnualServicesProjection(report)));
  const monthly = list(result.monthly);
  const months = [...new Set([...monthly.map(m => m.month), result.period])].sort();
  const provenZoomReferences = new WeakSet<Row>();
  // Exclude the selected-month mirror: it is the same sealed base, not a second
  // source identity. Never write proof markers onto financial rows or inputs.
  const zoomViews = [...monthly.filter(m => m.month !== result.period).map(m => list(m.products)), list(result.products)]
    .flatMap(ps => ps.filter(p => p.product === 'Zoom').map(p => ({ p, sources: sourcesFor(p, undefined) })));
  for (const id of new Set(lines.filter(l => l.provider === 'ZOOM').map(l => l.invoice.id))) {
    const own = lines.filter(l => l.provider === 'ZOOM' && l.invoice.id === id);
    const purchases = zoomViews.flatMap(v => list(v.p.customerInvoices).flatMap(row => list(row.purchases).filter(p => p.sourceId === id).map(purchase => ({ v, purchase }))));
    const sources = zoomViews.flatMap(v => v.sources.filter(s => s.sourceId === id || own.some(l => sourceDocumentMatches(s, l))).map(source => ({ v, source })));
    if (purchases.length !== 1 || sources.length !== 1 || purchases[0].v !== sources[0].v || own.some(l => l.amountCents === null)) continue;
    const { source } = sources[0], { purchase } = purchases[0];
    if (identified(source.provider) || identified(purchase.provider) && !sourceProviderMatches(purchase, 'ZOOM') || !documentarySourceId(source, id)
      || !compatibleSourceDetails(source, purchase) || !numeric(source.amount) || !numeric(purchase.cost) || source.status !== purchase.status
      || !['REAL', 'ESTIMADO'].includes(source.status) || cents(source.amount) !== cents(purchase.cost)
      || cents(source.amount) !== own.reduce((sum, l) => sum + BigInt(l.amountCents!), ZERO)) continue;
    provenZoomReferences.add(source);
  }
  const deltas = new Map<string, { cost: bigint; known: bigint; groupCost: bigint; groupKnown: bigint }>();
  const structurePools: StructureBudgetPool[] = [];
  let changed = false;
  const addDelta = (month: string, cost: bigint, known: bigint, groupCost = cost, groupKnown = known) => {
    const old = deltas.get(month) ?? { cost: ZERO, known: ZERO, groupCost: ZERO, groupKnown: ZERO };
    deltas.set(month, { cost: old.cost + cost, known: old.known + known, groupCost: old.groupCost + groupCost, groupKnown: old.groupKnown + groupKnown });
  };
  // Purchase placement is found in the sealed source itself, NOT guessed from date proximity.
  const zoomPlacements = new Map<string, ReconciliationLine[]>();
  const movedZoomSources = new Set<string>();
  const movedZoomReferences = new Map<string, Row[]>();
  for (const l of lines.filter(l => l.provider === 'ZOOM' && active(l))) zoomPlacements.set(l.invoice.id, [...(zoomPlacements.get(l.invoice.id) ?? []), l]);
  for (const assigned of zoomPlacements.values()) {
    const l = assigned[0];
    if (new Set(assigned.map(l => l.month)).size !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_PLACEMENT_AMBIGUOUS', 409);
    const candidates = monthly.flatMap(m => list(m.products).filter(p => p.product === 'Zoom').map(p => ({ month: m.month, p, sources: sourcesFor(p, undefined) })))
      .filter(m => m.sources.some(s => assigned.some(l => sourceMatchesProduct(s, l, m.p, provenZoomReferences))));
    const old = candidates.find(m => m.month !== l.month);
    if (!old) continue;
    if (candidates.length !== 1) throw new RentabilidadError('RECONCILIATION_ZOOM_PLACEMENT_AMBIGUOUS', 409);
    const source = old.sources.find(s => assigned.some(l => sourceMatchesProduct(s, l, old.p, provenZoomReferences)))!;
    const value = assigned.reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
    if (!numeric(source.amount) || cents(source.amount) !== value) throw new RentabilidadError('RECONCILIATION_ZOOM_PLACEMENT_BUDGET', 409);
    const destination = l.month === result.period ? list(result.products).find(p => p.product === 'Zoom') : list(monthly.find(m => m.month === l.month)?.products).find(p => p.product === 'Zoom');
    if (!destination) throw new RentabilidadError('RECONCILIATION_PRODUCT_MISSING', 409);
    const wasReal = source.status === 'REAL', known = wasReal ? value : ZERO;
    const movedSource = { ...source, source: l.key, sourceId: l.invoice.id, amount: euro(value), status: 'REAL' };
    if (provenZoomReferences.has(source)) provenZoomReferences.add(movedSource);
    set(old.p, { ...costFields(old.p, amount(old.p, 'cost') - known, amount(old.p, 'estimatedCost') - (wasReal ? ZERO : value), true), sources: old.sources.filter(s => s !== source) });
    set(destination, { ...costFields(destination, amount(destination, 'cost') + value, amount(destination, 'estimatedCost'), true), sources: [...list(destination.sources), movedSource] });
    if (old.month === result.period) {
      const selected = list(result.products).find(p => p.product === 'Zoom');
      if (selected) set(selected, { ...costFields(selected, amount(selected, 'cost') - known, amount(selected, 'estimatedCost') - (wasReal ? ZERO : value), true), sources: old.sources.filter(s => s !== source) });
    }
    movedZoomSources.add(`${old.month}:${l.invoice.id}`);
    movedZoomReferences.set(l.invoice.id, [source]);
    addDelta(old.month, -value, -known); addDelta(l.month, value, known);
  }
  for (const month of months) {
    const selected = month === result.period, m = monthly.find(m => m.month === month);
    const ps = selected ? list(result.products) : list(m?.products);
    const contracts = selected ? list(result.clients).flatMap(c => list(c.contracts)) : list(m?.clients).flatMap(c => list(c.contracts));
    const services = list((selected ? result.serviceDevengo : m?.serviceDevengo)?.products);
    const own = lines.filter(l => l.month === month);
    const pools = new Map<string, ReconciliationLine[]>();
    // Confirmed Google documents consume the same-month native estimate once.
    // Group their signed detail before projecting clients and structure.
    for (const l of own) { const k = l.invoice.table === 'manual_google' || manual(l) ? `${l.provider}:manual:${month}` : `${l.provider}:${l.invoice.id}`; pools.set(k, [...(pools.get(k) ?? []), l]); }
    let monthCost = ZERO, monthKnown = ZERO, groupCost = ZERO, groupKnown = ZERO;
    const consumed = new Map<string, Set<string>>();
    const nativeSources = new Map(ps.map(p => [p.product, sourcesFor(p, services.find(s => s.product === p.product)).filter(s => p.product !== 'Zoom' || !movedZoomSources.has(`${month}:${s.sourceId}`))]));
    const nativeMetrics = new Map(ps.map(p => [p.product, { real: amount(p, 'cost'), estimate: amount(p, 'estimatedCost'), known: numeric(p.knownCost) ? cents(p.knownCost) : ZERO, unknown: !numeric(p.rawCost ?? p.cost) && (!numeric(p.rawEstimatedCost ?? p.estimatedCost) || amount(p, 'estimatedCost') === ZERO) }]));
    const knownRemaining = new Map(ps.map(p => [p.product, numeric(p.knownCost) ? cents(p.knownCost) : ZERO]));
    const takeKnown = (name: string, value: bigint) => {
      const remaining = knownRemaining.get(name) ?? ZERO;
      const taken = value > ZERO && remaining > ZERO ? value < remaining ? value : remaining : value < ZERO && remaining < ZERO ? value > remaining ? value : remaining : ZERO;
      knownRemaining.set(name, remaining - taken); return taken;
    };
    for (const [key, assigned] of pools) {
      const first = assigned[0], p = ps.find(p => p.product === product[first.provider]);
      if (!p) { if (assigned.some(active)) throw new RentabilidadError('RECONCILIATION_PRODUCT_MISSING', 409); continue; }
      const isManual = manual(first);
      const all = responses.flatMap(r => r.lines).filter(l => !l.nonAdditive && l.provider === first.provider && l.month === month
        && (isManual ? manual(l) : l.invoice.table === first.invoice.table && l.invoice.id === first.invoice.id));
      if (new Set(all.map(l => l.key)).size !== all.length) throw new RentabilidadError('RECONCILIATION_DUPLICATE_LINE', 409);
      const sourceRows = sourcesFor(p, services.find(s => s.product === p.product));
      // Zoom customer purchases are sealed documentary evidence too. Preserve
      // their exact source-row supplier label; never infer it from product text.
      const matched = sourceRows.filter(s => all.some(l => sourceMatchesProduct(s, l, p, provenZoomReferences) || l.provider === 'ZOOM' && movedZoomReferences.has(l.invoice.id) && sourceMatches(s, l, movedZoomReferences.get(l.invoice.id), provenZoomReferences)));
      if (matched.some(s => !numeric(s.amount))) throw new RentabilidadError('RECONCILIATION_SOURCE_POOL_UNPROVEN', 409);
      const total = isManual || !matched.length ? all.reduce((s, l) => s + BigInt(l.amountCents ?? '0'), ZERO) : matched.reduce((s, r) => s + cents(r.amount), ZERO);
      if (!matched.length && !isManual && assigned.some(active)) throw new RentabilidadError('RECONCILIATION_SOURCE_POOL_UNPROVEN', 409);
      const estimateRows = isManual ? sourceRows.filter(s => sourceProviderMatches(s, first.provider) && s.status !== 'REAL' && !matched.includes(s)) : [];
      const replacedSources = [...matched, ...estimateRows];
      const oldSources = (k: Row) => list(k.costSources).filter(s => replacedSources.some(reference => sameSourceIdentity(s, reference, provenZoomReferences)) || all.some(l => sourceMatches(s, l, matched, provenZoomReferences)));
      const effective = assigned.filter(active);
      const clientEffective = effective.filter(l => l.assignment!.target.kind === 'contract' || l.assignment!.target.kind === 'native_sale' || l.assignment!.target.kind === 'shared');
      for (const l of effective) if (l.assignment!.target.kind === 'contract') {
        const target = contracts.find(k => k.contractCode === (l.assignment!.target as any).contractCode);
        const candidate = responses.flatMap(r => r.contracts).find(k => k.contractCode === (l.assignment!.target as any).contractCode && k.activeMonths.includes(month));
        if ((!target && selected) || !candidate || protectedProduct(target?.product ?? candidate.product)) throw new RentabilidadError('RECONCILIATION_TARGET_NOT_VALID', 409);
      }
      for (const l of effective) if (l.assignment!.target.kind === 'shared') {
        if (l.provider === 'ZOOM' || l.sale) throw new RentabilidadError('RECONCILIATION_SHARED_NATIVE_SALE_UNSUPPORTED',409);
        const target = l.assignment!.target;
        const candidates = responses.filter(r=>r.provider===l.provider).flatMap(r=>r.contracts);
        assertReconciliationSharedTarget(target,candidates,month);
        for (const recipient of target.recipients) {
          const row = contracts.find(k=>k.contractCode===recipient.contractCode), candidate = candidates.find(k=>k.contractCode===recipient.contractCode)!;
          if ((!row && selected) || row && row.clientCode && row.clientCode!==candidate.clientCode || protectedProduct(row?.product??candidate.product)) throw new RentabilidadError('RECONCILIATION_TARGET_NOT_VALID',409);
        }
      }
      for (const l of effective) if (l.assignment!.target.kind === 'native_sale') {
        const saleId = l.assignment!.target.saleId;
        const sales = responses.filter(r => r.provider === 'ZOOM').flatMap(r => r.nativeSales ?? []).filter(s => s.id === saleId && s.month === month);
        if (l.provider !== 'ZOOM' || sales.length !== 1 || l.sale?.id !== saleId || l.sale.month !== month
          || !l.sale.clientCode || l.sale.clientCode !== sales[0].clientCode) throw new RentabilidadError('RECONCILIATION_NATIVE_SALE_NOT_VALID', 409);
      }
      // Signed Google credits cannot share a positive budget in the cents helper.
      // Split signed budgets, never allocate residue through client weights.
      const signKey = (value: string) => `${key}:${BigInt(value) < ZERO ? 'credit' : 'debit'}`;
      const signedTotals = new Map<string, bigint>();
      if (isManual) for (const l of all) signedTotals.set(signKey(l.amountCents!), (signedTotals.get(signKey(l.amountCents!)) ?? ZERO) + BigInt(l.amountCents!));
      const overlay = applyReconciliationOverlay({ pools: isManual
        ? [...signedTotals].map(([key, value]) => ({ key, month, provider: first.provider, amountCents: value.toString(), proportional: [] }))
        : [{ key, month, provider: first.provider, amountCents: total.toString(), proportional: [] }],
        // The reusable cents helper has no native-sales dimension. Reserve that
        // covered amount without fabricating a contract, then label it separately.
        assignments: effective.map(l => ({ poolKey: isManual ? signKey(l.amountCents!) : key, lineKey: l.key, amountCents: l.amountCents!, target: l.assignment!.target.kind === 'native_sale' ? { kind: 'internal' as const } : l.assignment!.target, state: l.state })) });
      const nativeSaleCents = effective.filter(l => l.assignment!.target.kind === 'native_sale').reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
      const projectedPools = overlay.pools.map(pool => ({ ...pool, internalCents: (BigInt(pool.internalCents) - nativeSaleCents).toString(), nativeSaleCents: nativeSaleCents.toString(), structureCents: (BigInt(pool.internalCents) + BigInt(pool.noSaleCents) + BigInt(pool.unallocatedCents) - nativeSaleCents).toString() }));
      // Confirmed manual Google document substitutes the same-period Google estimate once, not header + details.
      const removedEstimate = isManual ? estimateRows.reduce((s, r) => s + cents(r.amount), ZERO) || amount(p, 'estimatedCost') : ZERO;
      const oldReal = matched.filter(s => s.status === 'REAL').reduce((s, r) => s + cents(r.amount), ZERO);
      const oldEstimate = matched.filter(s => s.status !== 'REAL').reduce((s, r) => s + cents(r.amount), ZERO) + removedEstimate;
      // Expand attribution ONLY after the source budget above consumed each original line once.
      const attributions = clientEffective.flatMap(l => {
        const target=l.assignment!.target;
        return target.kind==='shared' ? splitReconciliationTarget(target,l.amountCents!).map(share=>({line:l,contractCode:share.contractCode,amountCents:share.amountCents,share}))
          : target.kind==='contract' ? [{line:l,contractCode:target.contractCode,amountCents:l.amountCents!,share:undefined}] : [];
      });
      const targetProductOf=(a:typeof attributions[number])=>contracts.find(k=>k.contractCode===a.contractCode)?.product ?? responses.filter(r=>r.provider===a.line.provider).flatMap(r=>r.contracts).find(k=>k.contractCode===a.contractCode)?.product;
      const transferred=attributions.filter(a=>targetProductOf(a)!==p.product).reduce((sum,a)=>sum+BigInt(a.amountCents),ZERO);
      const sourceFor=(l:ReconciliationLine,value:bigint,shares:Row[]=[])=>({source:l.key,sourceId:l.invoice.id,provider:p.product,amount:euro(value),status:l.state,method:'conciliación PR25 · documento una vez',reconciliation:true,
        ...(shares.length?{shares,provenance:shares.map(s=>({logicalKey:s.logicalKey,clientCodes:s.clientCodes,contractCode:s.contractCode,provenanceContractCodes:s.provenanceContractCodes}))}:{}),...(l.testContext?{testContext:l.testContext}:{})});
      const sourcesForProduct=(name:string)=>clientEffective.flatMap(l=>{
        if(l.assignment!.target.kind==='native_sale')return name===p.product?[sourceFor(l,BigInt(l.amountCents!))]:[];
        const own=attributions.filter(a=>a.line===l&&targetProductOf(a)===name);
        return own.length?[sourceFor(l,own.reduce((sum,a)=>sum+BigInt(a.amountCents),ZERO),own.flatMap(a=>a.share?[a.share]:[]))]:[];
      });
      const baseReal = numeric(p.rawCost ?? p.cost) ? amount(p, 'cost') : sourceRows.filter(s => s.status === 'REAL' && numeric(s.amount)).reduce((s, r) => s + cents(r.amount), ZERO);
      const baseEstimate = numeric(p.rawEstimatedCost ?? p.estimatedCost) && !(amount(p, 'estimatedCost') === ZERO && !numeric(p.cost)) ? amount(p, 'estimatedCost') : sourceRows.filter(s => s.status !== 'REAL' && numeric(s.amount)).reduce((s, r) => s + cents(r.amount), ZERO);
      const clientTotal = clientEffective.reduce((s, l) => s + BigInt(l.amountCents!), ZERO);
      set(p, { ...costFields(p, baseReal - oldReal + clientTotal - transferred, baseEstimate - oldEstimate, true),
        ...(all.some(l => l.amountCents === null) && !matched.length && !clientEffective.length ? { cost: null, rawCost: null, estimatedCost: null, rawEstimatedCost: null, margin: null, marginPct: null } : {}),
        sources: [...sourceRows.filter(s => !matched.includes(s) && !estimateRows.includes(s)), ...sourcesForProduct(p.product)],
        reconciliation: { version: RECONCILIATION_REPORT_VERSION, provider: first.provider, pools: [...list(p.reconciliation?.pools), ...projectedPools], realAssignedCents: (overlay.contracts.reduce((s, r) => s + BigInt(r.realCents), ZERO) + nativeSaleCents).toString(), proportional: false, noClientProductAllocation: true } });
      for (const targetProduct of new Set(attributions.map(targetProductOf))) {
        if (targetProduct === p.product) continue;
        const tp = ps.find(p => p.product === targetProduct); if (!tp) throw new RentabilidadError('RECONCILIATION_PRODUCT_MISSING', 409);
        const ownTargets = attributions.filter(a=>targetProductOf(a)===targetProduct);
        set(tp, { ...costFields(tp, amount(tp, 'cost') + ownTargets.reduce((s, a) => s + BigInt(a.amountCents), ZERO), amount(tp, 'estimatedCost'), !!tp.pending),
          sources: [...list(tp.sources), ...sourcesForProduct(targetProduct)] });
      }
      for (const k of contracts) {
        const old = oldSources(k), next = overlay.contracts.find(r => r.contractCode === k.contractCode);
        if (!old.length && !next) continue;
        const real = amount(k, 'cost') - old.filter(s => s.status === 'REAL').reduce((s, r) => s + cents(r.amount), ZERO) + BigInt(next?.realCents ?? '0');
        const estimated = amount(k, 'estimatedCost') - old.filter(s => s.status !== 'REAL').reduce((s, r) => s + cents(r.amount), ZERO) + BigInt(next?.proportionalResidualCents ?? '0');
        const pending = estimated !== ZERO || !!k.incomePending || !!k.personalPending || !!k.pendingProvider;
        const newSources = attributions.filter(a=>a.contractCode===k.contractCode).map(a=>({...sourceFor(a.line,BigInt(a.amountCents),a.share?[a.share]:[]),status:'REAL',method:'directo documental único · principal',...(a.share?{logicalKey:a.share.logicalKey,clientCodes:a.share.clientCodes,provenanceContractCodes:a.share.provenanceContractCodes}:{} )}));
        set(k, { ...costFields(k, real, estimated, pending), costSources: [...list(k.costSources).filter(s => !old.includes(s)), ...newSources], reconciliation: { version: RECONCILIATION_REPORT_VERSION, realCents: next?.realCents ?? '0', proportionalResidualCents: next?.proportionalResidualCents ?? '0', costCents: next?.costCents ?? '0' } });
      }
      monthCost += clientTotal - oldReal - oldEstimate;
      groupCost += isManual ? total - oldReal - oldEstimate : ZERO;
      structurePools.push({ key, month, provider: first.provider, lineKeys: all.map(l => l.key), nativeCents: (oldReal + oldEstimate).toString(), groupCents: total.toString(), clientAssignedCents: clientTotal.toString(), state: 'PENDIENTE' });
      const taken = consumed.get(p.product) ?? new Set<string>();
      for (const s of [...matched, ...estimateRows]) taken.add(JSON.stringify(s));
      consumed.set(p.product, taken);
      // The sealed native block may still classify documentary legacy fragments as estimates.
      const knownBase = takeKnown(p.product, oldReal);
      monthKnown += clientTotal - knownBase;
      groupKnown += isManual ? total - knownBase : ZERO;
      changed = true;
    }
    // No invoice/assignment is required to remove an unmatched native provider budget from IO.
    for (const provider of [...new Set(responses.map(r => r.provider))]) {
      const p = ps.find(p => p.product === product[provider]); if (!p) continue;
      const sourceRows = nativeSources.get(p.product) ?? [];
      const taken = consumed.get(p.product) ?? new Set<string>();
      const remaining = sourceRows.filter(s => sourceProviderMatches(s, provider) && !taken.has(JSON.stringify(s)) && !s.reconciliation);
      if (!remaining.length && consumed.has(p.product)) continue;
      const real = remaining.filter(s => s.status === 'REAL' && numeric(s.amount)).reduce((sum, s) => sum + cents(s.amount), ZERO);
      const estimate = remaining.filter(s => s.status !== 'REAL' && numeric(s.amount)).reduce((sum, s) => sum + cents(s.amount), ZERO);
      const metrics = nativeMetrics.get(p.product)!;
      const native = remaining.length ? real + estimate : metrics.real + metrics.estimate;
      const known = takeKnown(p.product, remaining.length ? real : metrics.known);
      const unknown = !remaining.length && !consumed.has(p.product) && metrics.unknown;
      structurePools.push({ key: `${provider}:native:${month}`, provider, month, lineKeys: [], nativeCents: native.toString(), groupCents: native.toString(), clientAssignedCents: '0',
        unknown, state: estimate !== ZERO || !remaining.length && amount(p, 'estimatedCost') !== ZERO ? 'ESTIMADO' : 'PENDIENTE', description: 'Presupuesto nativo sin cliente asignado; no es una factura nueva.' });
      if (native !== ZERO || remaining.length || unknown) {
        monthCost -= native; monthKnown -= known;
        set(p, { ...costFields(p, list(p.sources).filter(s => s.reconciliation && s.status === 'REAL').reduce((sum, s) => sum + cents(s.amount), ZERO), ZERO, true), ...(unknown ? { cost: null, rawCost: null, knownCost: 0, estimatedCost: null, rawEstimatedCost: null, margin: null, marginPct: null, hasCost: false } : {}), sources: list(p.sources).filter(s => s.reconciliation), reconciliation: { ...p.reconciliation, version: RECONCILIATION_REPORT_VERSION, provider, proportional: false, noClientProductAllocation: true } });
        for (const k of contracts) {
          const old = list(k.costSources).filter(s => !s.reconciliation && remaining.some(reference => sameSourceIdentity(s, reference, provenZoomReferences)));
          if (!old.length) continue;
          set(k, { ...costFields(k, amount(k, 'cost') - old.filter(s => s.status === 'REAL').reduce((sum, s) => sum + cents(s.amount), ZERO), amount(k, 'estimatedCost') - old.filter(s => s.status !== 'REAL').reduce((sum, s) => sum + cents(s.amount), ZERO), !!k.incomePending || !!k.personalPending), costSources: list(k.costSources).filter(s => !old.includes(s)), reconciliation: { version: RECONCILIATION_REPORT_VERSION, realCents: '0', proportionalResidualCents: '0', costCents: '0' } });
        }
      }
      changed = true;
    }
    if (!pools.size && !structurePools.some(p => p.month === month)) continue;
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
    addDelta(month, monthCost, monthKnown, groupCost, groupKnown);
  }
  if (!changed && !lines.length) return report;
  projectZoomCustomerInvoices(result, lines);
  for (const period of list(result.businessBlocks?.months)) {
    const d = deltas.get(period.month); if (!d) continue;
    adjustMetric(list(period.blocks).find(b => b.id === 'IO_TELECOM'), d.cost, d.known);
    adjustMetric(period.total, d.groupCost, d.groupKnown);
  }
  const selectedDelta = deltas.get(result.period) ?? { cost: ZERO, known: ZERO, groupCost: ZERO, groupKnown: ZERO };
  const through = result.businessBlocks?.ytd && Object.hasOwn(result.businessBlocks.ytd, 'closedThrough') ? result.businessBlocks.ytd.closedThrough : result.period;
  const ytdDelta = [...deltas].filter(([month]) => through && month.startsWith(`${String(result.period).slice(0, 4)}-`) && month <= through).reduce((s, [, d]) => ({ cost: s.cost + d.cost, known: s.known + d.known, groupCost: s.groupCost + d.groupCost, groupKnown: s.groupKnown + d.groupKnown }), { cost: ZERO, known: ZERO, groupCost: ZERO, groupKnown: ZERO });
  for (const [period, d] of [[result.businessBlocks?.selected, selectedDelta], [result.businessBlocks?.ytd, ytdDelta]] as const) {
    adjustMetric(list(period?.blocks).find(b => b.id === 'IO_TELECOM'), d.cost, d.known); adjustMetric(period?.total, d.groupCost, d.groupKnown);
  }
  for (const [key, d] of [['month', selectedDelta], ['consolidated', selectedDelta], ['ioTelecom', selectedDelta], ['ytd', ytdDelta], ['consolidatedYtd', ytdDelta], ['consolidatedAnnual', ytdDelta]] as const) adjustMetric(result.summary?.[key], key === 'ioTelecom' ? d.cost : d.groupCost, key === 'ioTelecom' ? d.known : d.groupKnown);
  const december = deltas.get(`${String(result.period).slice(0, 4)}-12`);
  if (december) adjustMetric(result.summary?.december, december.groupCost, december.groupKnown);
  for (const m of monthly) { const d = deltas.get(m.month); if (d) adjustMetric(m.consolidated, d.groupCost, d.groupKnown); }
  for (const [key, d] of [['month', selectedDelta], ['ioTelecom', selectedDelta], ['ytd', ytdDelta], ['annual', ytdDelta]] as const) adjustMetric(result.consolidated?.[key], key === 'ioTelecom' ? d.cost : d.groupCost, key === 'ioTelecom' ? d.known : d.groupKnown);
  for (const [month, r] of Object.entries(result.consolidated?.byMonth ?? {})) { const d = deltas.get(month); if (d) adjustMetric(r as Row, d.groupCost, d.groupKnown); }
  result.controls ??= {};
  if(responses.some(r=>r.groups?.length))set(result.controls,{grouping:logicalGrouping(list(result.clients),responses)});
  set(result.controls, { reconciliation: { version: RECONCILIATION_REPORT_VERSION, fingerprint, sourceHash: sourceHash(responses.map(r => r.history)), readOnly: true, logicalDestinations: reconciliationLogicalDestinations(lines.map(l=>({...l,allocationStatus:active(l)&&['contract','shared','native_sale'].includes(l.assignment!.target.kind)?'CLIENT_ASSIGNED':'STRUCTURE_PENDING'}))), logicalDestinationsNonAdditive: true }, structure: buildStructureReport(responses, String(result.period).slice(0, 4), { closedThrough: through, pools: structurePools }) });
  return result as T;
}

/** Same existing admin gate on every hook, even an empty ledger/cache HIT. */
async function runtimeLedger(year: string) {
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
    const query = (sql: string, args: unknown[] = []) => tx.$queryRawUnsafe<Row[]>(sql, ...args);
    const { readPr25PanelContext } = await import('./pr25-panel-context');
    const reconciliation = await readReconciliation(query, auth.userId);
    const context = await readPr25PanelContext(query, year);
    return { ...reconciliation, context };
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000, maxWait: 10_000 });
  return { ...ledger, actorId: auth.userId };
}
async function runtimeResponses(year: string, ledger: NonNullable<Awaited<ReturnType<typeof runtimeLedger>>>) {
  const { getReconciliation } = await import('./reconciliation-store');
  const providers = PROVIDERS;
  const responses = await Promise.all(providers.map(provider => getReconciliation({ provider, year }, ledger.actorId)));
  if (responses.some((response, index) => response.provider !== providers[index])) throw new RentabilidadError('RECONCILIATION_REVISION_CHANGED', 409);
  for (const r of responses) if (sourceHash(r.history) !== sourceHash(ledger.history.filter(h => h.payload.provider === r.provider))) throw new RentabilidadError('RECONCILIATION_REVISION_CHANGED', 409);
  const contextHash = ledger.context ? sourceHash(ledger.context) : null;
  if (responses.some(r => (r.testContextHash ?? null) !== contextHash)) throw new RentabilidadError('RECONCILIATION_CONTEXT_REVISION_CHANGED', 409);
  return responses;
}
export async function readReconciliationReport<T extends Row>(report: T): Promise<T> {
  const ledger = await runtimeLedger(String(report.period).slice(0,4));
  if (!ledger || report.mode !== 'real') return report;
  const responses = await runtimeResponses(String(report.period).slice(0, 4), ledger);
  const { readDetailCache, readPublishedDetailReports } = await import('./detail-cache-store');
  const sealed = await readDetailCache(String(report.period), 'real');
  if (!sealed) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
  const through = sealed.report.businessBlocks?.ytd && Object.hasOwn(sealed.report.businessBlocks.ytd, 'closedThrough') ? sealed.report.businessBlocks.ytd.closedThrough : report.period;
  const year = String(report.period).slice(0, 4);
  const months = Array.from({ length: through ? Number(String(through).slice(5)) : 0 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const reports = await readPublishedDetailReports(months, sealed.revision);
  // Selected report is also taken from the current sealed revision: a stale legacy
  // snapshot cannot acquire a new assignment simply because its amount is equal.
  const live = Object.fromEntries(['runs', 'syncStatus', 'ruleHistory', 'externalCostHistory', 'resolvedExceptions', 'readOnly'].filter(k => Object.hasOwn(report, k)).map(k => [k, report[k]]));
  const base = { ...sealed.report, ...live };
  const projected = compactMonthlyContext(projectReconciliationReport(monthlyBases(base, reports), responses), base);
  const income = projectBilledIncomeReport(projected, ledger.context?.income ?? null);
  return sealRead(income, sealed.revision, sealed.period ?? report.period) as T;
}

function sealRead(report: Row, revision: string, period: string): Row {
  return { ...report, controls: { ...report.controls, reconciliationReadSeal: { revision, period, source: 'SEALED_DETAIL_REVISION' } } };
}
/** Own-month clients are calculation context, not a second public annual census.
 * Retain original fields and inverse patches; only discard added census fields. */
function compactMonthlyContext(projected: Row, base: Row): Row {
  return { ...projected, monthly: list(projected.monthly).map(m => {
    const original = list(base.monthly).find(own => own.month === m.month);
    const next = { ...m };
    for (const key of ['clients', 'contracts']) if (!Object.hasOwn(original ?? {}, key)) delete next[key];
    return next;
  }) };
}
function monthlyBases(base: Row, reports: Row[]): Row {
  return { ...base, monthly: list(base.monthly).map(m => {
    const own = reports.find(r => r.period === m.month);
    return own ? { ...m, products: structuredClone(own.products), clients: structuredClone(own.clients), serviceDevengo: structuredClone(own.serviceDevengo) } : m;
  }) };
}
/** Caller supplies only the same-revision sealed closed-month batch. One live gate
 * and one history/source census; each annual matrix uses its actual monthly rows. */
export async function readReconciliationReports<T extends Row>(reports: T[], current?: { revision: string }): Promise<T[]> {
  const ledger = await runtimeLedger(String(reports[0]?.period ?? '').slice(0,4));
  if (!ledger || !reports.length || reports.every(report => report.mode !== 'real')) return reports;
  const responses = await runtimeResponses(String(reports[0].period).slice(0, 4), ledger);
  return reports.map(report => {
    const projected = compactMonthlyContext(projectReconciliationReport(monthlyBases(report, reports), responses), report);
    const income = projectBilledIncomeReport(projected, ledger.context?.income ?? null);
    return (current ? sealRead(income, current.revision, report.period) : income) as T;
  });
}
/** No refresh/rebuild. Use the same revision-checked sealed annual base as the published detail. */
export async function readReconciliationFastSummary(summary: FastSummary): Promise<FastSummary> {
  const ledger = await runtimeLedger(summary.period.slice(0,4));
  if (!ledger) return summary;
  const responses = await runtimeResponses(summary.period.slice(0, 4), ledger);
  const year = summary.period.slice(0, 4), through = Object.hasOwn(summary.ytd, 'closedThrough') ? summary.ytd.closedThrough : summary.period;
  const months = Array.from({ length: through ? Number(through.slice(5)) : 0 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const { readPublishedDetailReports } = await import('./detail-cache-store');
  const reports = await readPublishedDetailReports(months, summary.revision);
  const base = reports.at(-1);
  if (!base) throw new RentabilidadError('RECONCILIATION_SEALED_BASE_MISSING', 503);
  const composed = monthlyBases(base, reports);
  const reconciled = compactMonthlyContext(projectReconciliationReport(composed, responses), base);
  const { readAnnualServicesRuntime } = await import('./annual-services-store');
  const projected = await readAnnualServicesRuntime(reconciled, { revision: summary.revision });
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
  if (projected.controls?.structure) next.structure = projected.controls.structure;
  const { projectionHash: _, ...body } = next;
  return { ...next, projectionHash: sourceHash(body) };
}
