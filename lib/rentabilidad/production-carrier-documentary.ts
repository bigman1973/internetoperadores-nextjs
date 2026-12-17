import { buildPlan as xferaLineas } from './documentary-xfera-lineas';
import { buildPlan as telefonicaLineas } from './documentary-telefonica-lineas';
import { projectDocumentaryReport, restoreDocumentaryProjection, sealDocumentaryRecomposition } from './documentary-projection';
import { PRODUCTION_CARRIER_POLICY_VERSION, productionCarrierPolicyDigest } from './production-carrier-policy';
type Row = Record<string, any>;
const cents = (value: number): number => { const n = Math.round(value * 100); if (!Number.isSafeInteger(n)) throw Error('PRODUCTION_CARRIER_UNSAFE_CENTS'); return n; };
const monthOf = (r: Row): string => r.period ?? r.month;
const array = (v: any): Row[] => Array.isArray(v) ? v : [];
const contracts = (r: Row): Row[] => array(r.contracts).length ? r.contracts : array(r.clients).flatMap(c => array(c.contracts));
export function buildProductionCarrierPlans(r: Row) {
  if (monthOf(r) !== '2026-11') return [];
  const plans = [xferaLineas(r, undefined, { carrierContractMap: true }), telefonicaLineas(r, undefined, { carrierContractMap: true })];
  if (plans.some(p => p.blockingPending.length)) throw Error('PRODUCTION_CARRIER_SOURCE_PENDING:' + plans.flatMap(p => p.blockingPending).join(';'));
  return plans;
}
type Delta = { product: number; productKnown: number; group: number; groupKnown: number };
const zero = (): Delta => ({ product: 0, productKnown: 0, group: 0, groupKnown: 0 });
const plus = (a: Delta, b: Delta): Delta => ({ product: a.product + b.product, productKnown: a.productKnown + b.productKnown, group: a.group + b.group, groupKnown: a.groupKnown + b.groupKnown });
function adjust(row: Row | undefined, cost: number, known: number, productMoney = false): void {
  if (!row || !cost && !known) return;
  // Product/service DTOs store REAL separately; native block/ledger cost is TOTAL.
  for (const field of ['cost', 'rawCost']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) + (productMoney ? known : cost)) / 100;
  if (typeof row.knownCost === 'number') row.knownCost = (cents(row.knownCost) + known) / 100;
  for (const field of ['estimatedCost', 'rawEstimatedCost']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) + cost - known) / 100;
  for (const field of ['margin', 'afterPersonal', 'marginRecurring', 'forecastMargin']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) - cost) / 100;
  if (typeof row.costRecurring === 'number') row.costRecurring = (cents(row.costRecurring) + known) / 100;
  const provisional = row.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE' ? cost : known;
  for (const field of ['provisionalMargin', 'afterPersonalProvisional']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) - provisional) / 100;
  if (typeof row.afterPersonalCents === 'string' && /^-?\d+$/.test(row.afterPersonalCents)) row.afterPersonalCents = (BigInt(row.afterPersonalCents) - BigInt(cost)).toString();
  const income = row.marginIncome ?? row.rawIncome ?? row.income;
  for (const [pct, value] of [['marginPct', 'margin'], ['afterPersonalMarginPct', 'afterPersonal'], ['provisionalMarginPct', 'provisionalMargin'], ['afterPersonalProvisionalMarginPct', 'afterPersonalProvisional']]) if (typeof row[pct] === 'number') row[pct] = typeof income === 'number' && income !== 0 && typeof row[value] === 'number' ? Math.round(10000 * row[value] / income) / 100 : null;
}
function blockDelta(block: Row | undefined, d: Delta): void {
  if (!block) return;
  adjust(array(block.blocks).find(b => b.id === 'IO_TELECOM'), d.product, d.productKnown);
  adjust(block.total, d.group, d.groupKnown);
}
function ownDelta(r: Row): Delta {
  const d = r.controls?.documentaryAttribution?.byMonth?.[monthOf(r)];
  return d ? { product: Number(d.productCostDeltaCents), productKnown: Number(d.knownDeltaCents), group: Number(d.groupCostDeltaCents), groupKnown: Number(d.groupKnownDeltaCents) } : zero();
}
function serviceMirror(r: Row): any {
  const view = structuredClone(r.serviceDevengo);
  for (const p of array(view?.products)) {
    const d = array(r.controls?.documentaryAttribution?.productDeltas).find(d => d.product === p.product);
    if (d) adjust(p, Number(d.costDeltaCents), Number(d.knownDeltaCents), true);
  }
  return view;
}
/** No IO. Full-year mirrors use delta[mirror.month], never the selected-month delta.
 * Annual/YTD totals receive the sum of applicable OWN-month deltas over the original
 * classified+billed baseline. Documentary structure is not added a second time. */
export function projectProductionCarrierDocumentaryReports(reports: readonly Record<string, any>[]): Record<string, any>[] {
  if (reports.length !== 12 || new Set(reports.map(monthOf)).size !== 12 || reports.some(r => !/^2026-(0[1-9]|1[0-2])$/.test(monthOf(r)))) throw Error('PRODUCTION_CARRIER_DOCUMENTARY_TWELVE_OWN_MONTHS_REQUIRED');
  const originals = reports.map(restoreDocumentaryProjection).sort((a, b) => monthOf(a).localeCompare(monthOf(b)));
  const plans = originals.map(r => buildProductionCarrierPlans(r));
  const own = originals.map((r, i) => {
    if (monthOf(r) === '2026-11') return projectDocumentaryReport(r, plans[i], { enabled: true, environment: 'PRODUCTION', basis: 'OWN_MONTH_AFTER_RECONCILIATION_AND_BILLED_BEFORE_ANNUAL' });
    return { ...r, controls: { ...r.controls, documentaryAttribution: { productDeltas: [], byMonth: { [monthOf(r)]: { productDeltas: [], productCostDeltaCents: '0', groupCostDeltaCents: '0', knownDeltaCents: '0', groupKnownDeltaCents: '0', structureDeltaCents: '0', structureLines: [] } } }, documentaryStructure: { lines: [], monthly: { [monthOf(r)]: { amountCents: '0', knownCents: '0', estimatedCents: '0', pending: false } } } } };
  });
  const byMonth = new Map(own.map(r => [monthOf(r), r]));
  const deltas = new Map(own.map(r => [monthOf(r), ownDelta(r)]));
  const annualStructureLines = own.flatMap(r => r.controls.documentaryStructure.lines);
  const results = own.map((projected, index) => {
    const original = originals[index], r = structuredClone(projected), month = monthOf(r);
    const through = original.businessBlocks?.ytd && Object.prototype.hasOwnProperty.call(original.businessBlocks.ytd, 'closedThrough') ? original.businessBlocks.ytd.closedThrough : month;
    const closed = (m: string) => typeof through === 'string' && m <= through;
    const ytd = [...deltas].filter(([m]) => closed(m)).reduce((a, [, d]) => plus(a, d), zero());
    for (const mirror of array(r.monthly)) {
      const ownReport = byMonth.get(mirror.month)!;
      if (!ownReport) throw Error('PRODUCTION_CARRIER_DOCUMENTARY_MIRROR_MONTH_REQUIRED');
      if (Array.isArray(mirror.products)) mirror.products = structuredClone(ownReport.products);
      if (Array.isArray(mirror.clients)) mirror.clients = structuredClone(ownReport.clients);
      if (Array.isArray(mirror.contracts)) mirror.contracts = structuredClone(ownReport.contracts ?? contracts(ownReport));
      if (mirror.serviceDevengo !== undefined) mirror.serviceDevengo = serviceMirror(ownReport);
      const baseline = array(original.monthly).find(m => m.month === mirror.month);
      if (baseline?.consolidated) { mirror.consolidated = structuredClone(baseline.consolidated); const d = deltas.get(mirror.month)!; adjust(mirror.consolidated, d.group, d.groupKnown); }
    }
    if (r.serviceDevengo !== undefined) {
      // Preserve native service-period operations: documentary costs are invoice-month,
      // not an invented monthly service accrual. The optional cost mirrors use own delta.
      r.serviceDevengo = serviceMirror(projected);
    }
    if (r.businessBlocks) {
      r.businessBlocks.months = structuredClone(original.businessBlocks.months);
      for (const b of array(r.businessBlocks.months)) blockDelta(b, deltas.get(b.month) ?? zero());
      r.businessBlocks.selected = structuredClone(original.businessBlocks.selected);
      blockDelta(r.businessBlocks.selected, deltas.get(month)!);
      r.businessBlocks.ytd = structuredClone(original.businessBlocks.ytd);
      blockDelta(r.businessBlocks.ytd, ytd);
    }
    for (const key of ['ytd', 'consolidatedYtd', 'consolidatedAnnual']) if (original.summary?.[key]) { r.summary[key] = structuredClone(original.summary[key]); adjust(r.summary[key], ytd.group, ytd.groupKnown); }
    if (original.summary?.december) { r.summary.december = structuredClone(original.summary.december); const d = deltas.get('2026-12')!; adjust(r.summary.december, d.group, d.groupKnown); }
    for (const key of ['ytd', 'annual']) if (original.consolidated?.[key]) { r.consolidated[key] = structuredClone(original.consolidated[key]); adjust(r.consolidated[key], ytd.group, ytd.groupKnown); }
    for (const [m, baseline] of Object.entries(original.consolidated?.byMonth ?? {}) as Array<[string, Row]>) { r.consolidated.byMonth[m] = structuredClone(baseline); const d = deltas.get(m) ?? zero(); adjust(r.consolidated.byMonth[m], d.group, d.groupKnown); }
    const allStructureMonths = Object.fromEntries(own.map(other => [monthOf(other), structuredClone(other.controls.documentaryStructure.monthly[monthOf(other)])]));
    const structure = r.controls.documentaryStructure;
    structure.lines = structuredClone(annualStructureLines);
    structure.monthly = allStructureMonths;
    structure.closedThrough = through;
    const closedLines = annualStructureLines.filter(l => closed(l.month));
    const amount = closedLines.reduce((n, l) => n + BigInt(l.amountCents), BigInt(0));
    const known = closedLines.filter(l => l.state === 'REAL').reduce((n, l) => n + BigInt(l.amountCents), BigInt(0));
    structure.yearly = { amountCents: amount.toString(), knownCents: known.toString(), estimatedCents: (amount - known).toString() };
    const blocked = plans.some(ps => ps.some(p => p.blockingPending.length));
    const carrierPlans = plans.flat().filter(p => p.id === 'xfera-lineas' || p.id === 'telefonica-lineas');
    const pendingLines = own.flatMap(other => array(other.controls?.documentaryAttribution?.pendingLines));
    const recipientPending = pendingLines.length > 0;
    {
      r.controls.documentaryAttribution.pendingLines = structuredClone(pendingLines);
      r.controls.documentaryAttribution.pendingRecipientCents = pendingLines.filter(l => l.month === month).reduce((s, l) => s + BigInt(l.amountCents), BigInt(0)).toString();
      r.controls.documentaryAttribution.pendingRecipientYearlyCents = pendingLines.filter(l => closed(l.month)).reduce((s, l) => s + BigInt(l.amountCents), BigInt(0)).toString();
    }
    r.controls.productionCarrierAttribution = { version: PRODUCTION_CARRIER_POLICY_VERSION, environment: 'PRODUCTION', readOnly: true, ownMonthBeforeAnnual: true, financialCostComplete: !blocked, recipientAssignmentComplete: !recipientPending, policyDigest: productionCarrierPolicyDigest(), plans: carrierPlans.map(p => ({ id: p.id, month: p.month })), pendingLines: structuredClone(pendingLines), nativeDocumentsChanged: false, sourceAssignmentsChanged: false };
    r.controls.documentaryAttribution.byMonth = Object.fromEntries(own.map(other => [monthOf(other), structuredClone(other.controls.documentaryAttribution.byMonth[monthOf(other)])]));
    return sealDocumentaryRecomposition(projected.documentaryProjectionBase ? projected : original, r);
  });
  const indexed = new Map(results.map(r => [monthOf(r), r]));
  return reports.map(r => indexed.get(monthOf(r))!);
}
