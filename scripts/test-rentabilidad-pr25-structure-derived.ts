import test from 'node:test';
import assert from 'node:assert/strict';
import { projectReconciliationReport, RECONCILIATION_REPORT_VERSION } from '../lib/rentabilidad/reconciliation-report';
import { buildAnnualServices, type AnnualServiceSource } from '../lib/rentabilidad/annual-services';
import { projectAnnualServicesReport, DACAST_LEGACY_INVOICE_ID } from '../lib/rentabilidad/annual-services-projection';
import type { ReconciliationLine, ReconciliationProvider, ReconciliationResponse } from '../lib/rentabilidad/reconciliation-types';

type Row = Record<string, any>;
const hash = 'a'.repeat(64), month = '2026-11';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const freeze = <T>(v: T): T => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
function metric(cost = 100, known = cost): Row {
  return { income: 1000, rawIncome: 1000, cost, rawCost: cost, knownCost: known, estimatedCost: cost - known, rawEstimatedCost: cost - known,
    margin: 1000 - cost, marginPct: (1000 - cost) / 10, provisionalMargin: 1000 - known, provisionalMarginPct: (1000 - known) / 10,
    personal: 10, personalPool: 10, allocatedPersonalCents: '1000', afterPersonal: 990 - cost, afterPersonalCents: String(Math.round((990 - cost) * 100)), afterPersonalMarginPct: (990 - cost) / 10,
    afterPersonalProvisional: 990 - known, afterPersonalProvisionalMarginPct: (990 - known) / 10 };
}
function response(provider: ReconciliationProvider, lines: ReconciliationLine[] = []): ReconciliationResponse {
  return { schema: 'PR25_RECONCILIATION_V1', provider, month: null, year: '2026', months: [month, '2026-12'], lines, contracts: [], history: [], rules: [], alerts: [], googleCoverage: [],
    totals: { observedCents: '0', assignedCents: '0', residualCents: '0', unknownLines: 0 }, persistenceAvailable: false, notes: [] };
}
function google(amount = '8000', ownMonth = month): ReconciliationLine {
  const key = `manual:SYNTHETIC-${ownMonth}:linea:0`;
  return { key, provider: 'GOOGLE_WORKSPACE', month: ownMonth, invoiceDate: `${ownMonth}-01`, amountCents: amount,
    invoice: { id: `SYNTHETIC-${ownMonth}`, table: 'manual_google', number: 'SYNTHETIC', detailOrigin: 'native', index: 0 }, description: 'Documento sintético', reference: null, domain: null,
    state: 'REAL', nativeState: 'PANEL_DOCUMENT_CONFIRMED', reasons: [], sourceHash: hash, sourceVersion: 'v1', assignable: true, signature: null,
    assignment: { lineKey: key, sourceHash: hash, sourceVersion: 'v1', amountCents: amount, target: { kind: 'internal' }, origin: 'manual', version: 1, hash } };
}
function googleProduct(): Row {
  return { product: 'Google Workspace', income: 1000, rawIncome: 1000, cost: 0, rawCost: 0, knownCost: 0, estimatedCost: 100, rawEstimatedCost: 100,
    sources: [{ source: 'SYNTHETIC-ESTIMATE', provider: 'Google Workspace', amount: 100, status: 'ESTIMADO' }] };
}
function fixture(product = googleProduct(), cost = 100, known = 0): Row {
  const period = { month, blocks: [{ id: 'IO_TELECOM', ...metric(cost, known) }], total: metric(cost, known) };
  return { mode: 'real', period: month, controls: {}, clients: [], products: [product], monthly: [{ month, products: [clone(product)], consolidated: metric(cost, known) }],
    businessBlocks: { selected: clone(period), months: [clone(period)], ytd: { ...clone(period), closedThrough: month } },
    summary: { month: metric(cost, known), consolidated: metric(cost, known), ioTelecom: metric(cost, known), ytd: metric(cost, known), consolidatedYtd: metric(cost, known), consolidatedAnnual: metric(cost, known) },
    consolidated: { month: metric(cost, known), ioTelecom: metric(cost, known), ytd: metric(cost, known), annual: metric(cost, known), byMonth: { [month]: metric(cost, known) } }, imputaciones: { untouched: '1000' } };
}
const annualSource: AnnualServiceSource = {
  sourceHash: hash, selectedMonth: month, asOfDate: '2026-12-09', nativeCustomerId: 681,
  nativeInvoice: { id: DACAST_LEGACY_INVOICE_ID, number: '231001', date: '2026-10-08', amount: 1980 },
  declaredInvoice: { number: '231328', date: '2026-10-26', amount: 1980, currency: 'USD', periodStart: '2026-10-26', periodEnd: '2027-10-26' },
  bankCharge: null,
  costConfirmation: { amount: 1834.58, serviceAmount: 1781.15, commissionAmount: 53.43, currency: 'EUR', month: '2026-10', confirmedBy: 'VICTOR', confirmedAt: '2026-12-09T23:22:20+01:00' },
  lines: [{ contractCode: '4922', invoiceNumber: 'CLL26/1740', month: '2026-10', amount: 2000, currency: 'EUR', role: 'LICENSE', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' }], headerCandidates: [],
};
function withAnnual(): Row {
  const r = fixture(googleProduct(), 1165, 900), sources = [0, 1, 2, 3].map(i => ({ source: `factura:${DACAST_LEGACY_INVOICE_ID}:linea:${i}`, sourceId: DACAST_LEGACY_INVOICE_ID, amount: i ? 0 : 165, status: 'ESTIMADO', provider: 'Dacast' }));
  const analytic = { income: 166.67, rawIncome: 166.67, incomeRecurring: 166.67, incomeOneOff: 0, incomeIT: 0, cost: 0, rawCost: 0, estimatedCost: 165, rawEstimatedCost: 165, knownCost: 0, margin: 1.67, marginPct: null };
  const license = { ...analytic, contractCode: '4922', clientCode: '1', clientCif: 'P2507000D', product: 'Dacast', costSources: clone(sources) };
  const support = { contractCode: '4923', clientCode: '1', clientCif: 'P2507000D', product: 'Red propia', income: 100, costSources: [], cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0 };
  r.clients = [{ ...analytic, clientCode: '1', contracts: [license, support] }];
  r.products.push({ ...analytic, product: 'Dacast', sources, costRecurring: 0, oneOffCost: 0, marginRecurring: 1.67 });
  r.monthly[0].products = clone(r.products); r.businessBlocks.ytd.closedThrough = null;
  return r;
}
const dto = buildAnnualServices(annualSource);
const annual = (r: Row) => projectAnnualServicesReport(r, dto, { environment: 'STAGING', sourceHash: hash });

test('annual outer inverses unwind before changed Google reconciliation after JSON: 980 becomes 990, not 980', () => {
  const base = freeze(withAnnual()), old = response('GOOGLE_WORKSPACE', [google('8000')]), changed = response('GOOGLE_WORKSPACE', [google('9000')]);
  const both = annual(projectReconciliationReport(base, [old]));
  assert.equal(both.summary.month.cost, 980); assert(both.controls.annualServicesFinancial);
  const transported = freeze(clone(both)), revised = projectReconciliationReport(transported, [changed]);
  assert.equal(Object.hasOwn(revised.controls, 'annualServicesFinancial'), false);
  assert.equal(revised.summary.month.cost, 1155);
  const final = annual(revised), fresh = annual(projectReconciliationReport(base, [changed]));
  assert.equal(final.summary.month.cost, 990); assert.equal(final.businessBlocks.selected.total.cost, 990);
  assert.deepEqual(final, fresh); assert.equal(transported.summary.month.cost, 980);
  assert.deepEqual(projectReconciliationReport(clone(both), []), base);
  assert.equal(projectReconciliationReport(both, [old]), both);
});

test('old-version fingerprints cannot preserve obsolete derived fields in a serialized overlay', () => {
  const base = fixture(), responses = [response('GOOGLE_WORKSPACE', [google()])], old = clone(projectReconciliationReport(base, responses));
  old.controls.reconciliation.version = 'PR25_LFGD_STRUCTURE_V2'; old.summary.month.cost = -123;
  const next = projectReconciliationReport(old, responses);
  assert.equal(next.summary.month.cost, 80); assert.equal(next.controls.reconciliation.version, RECONCILIATION_REPORT_VERSION);
});

test('December receives its group delta independently of selected November and closed YTD, in all mirrors', () => {
  const base = fixture(), dec = '2026-12';
  base.monthly.push({ month: dec, products: [googleProduct()], consolidated: metric(100, 0) });
  base.businessBlocks.months.push({ month: dec, blocks: [{ id: 'IO_TELECOM', ...metric(100, 0) }], total: metric(100, 0) });
  base.summary.december = metric(100, 0); base.consolidated.byMonth[dec] = metric(100, 0);
  const next = projectReconciliationReport(freeze(base), [response('GOOGLE_WORKSPACE', [google('8000', dec)])]);
  for (const row of [next.summary.december, next.monthly[1].consolidated, next.consolidated.byMonth[dec], next.businessBlocks.months[1].total]) {
    assert.equal(row.cost, 80); assert.equal(row.knownCost, 80); assert.equal(row.estimatedCost, 0); assert.equal(row.margin, 920);
    assert.equal(row.afterPersonalCents, '91000'); assert.equal(row.afterPersonalMarginPct, 91);
  }
  assert.equal(next.summary.month.cost, 100); assert.equal(next.summary.ytd.cost, 100); assert.equal(next.businessBlocks.ytd.total.cost, 100);
  assert.equal(next.businessBlocks.months[1].blocks[0].cost, 0); // internal cost stays in group, not IO.
  assert.deepEqual(projectReconciliationReport(clone(next), []), base);
});

test('Cloud October 1628.16 removed from product updates recurring cost/margin but keeps one-off cost and income', () => {
  const product = { product: 'Cloud 101', ...metric(1628.16), income: 2000, rawIncome: 2000, oneOffCost: 0, costRecurring: 1628.16, marginRecurring: 371.84,
    sources: [{ source: 'factura:SYN-CLOUD:linea:0', sourceId: 'SYN-CLOUD', provider: 'Cloud 101', amount: 1628.16, status: 'REAL' }] };
  const base = fixture(product, 1628.16, 1628.16); base.period = '2026-10'; base.monthly[0].month = '2026-10';
  const next = projectReconciliationReport(freeze(base), [response('CLOUD_101')]), p = next.products[0];
  assert.equal(p.cost, 0); assert.equal(p.costRecurring, 0); assert.equal(p.marginRecurring, 2000); assert.equal(p.oneOffCost, 0); assert.equal(p.income, 2000);
  assert.equal(next.monthly[0].products[0].costRecurring, 0); assert.equal(next.summary.month.cost, base.summary.month.cost);
});

function clientFixture(estimate = false): Row {
  const source = { source: 'factura:SYN-CLOUD:linea:0', sourceId: 'SYN-CLOUD', provider: 'Cloud 101', amount: 40, status: estimate ? 'ESTIMADO' : 'REAL' };
  const product = { product: 'Cloud 101', income: 100, rawIncome: 100, cost: estimate ? 0 : 40, rawCost: estimate ? 0 : 40, knownCost: estimate ? 0 : 40, estimatedCost: estimate ? 40 : 0, rawEstimatedCost: estimate ? 40 : 0, sources: [source] };
  const client = { ...product, margin: 60, marginPct: 60, afterPersonalCents: '5000', afterPersonalMarginPct: 50, allocatedPersonalCents: '1000', personalState: 'CALCULADO', personalCost: 10,
    afterPersonal: 50, provisionalMargin: estimate ? 100 : 60, provisionalMarginPct: estimate ? 100 : 60, afterPersonalProvisional: estimate ? 90 : 50, afterPersonalProvisionalMarginPct: estimate ? 90 : 50 };
  return { ...fixture(product, 40, estimate ? 0 : 40), clients: [{ ...clone(client), clientCode: 'SYN-C', contracts: [{ ...clone(client), contractCode: 'SYN-K', clientCode: 'SYN-C', costSources: [clone(source)] }] }] };
}
test('client 40 to zero updates afterPersonalCents 5000 to 9000, all derivatives and immutable personal allocation', () => {
  for (const estimate of [false, true]) {
    const base = freeze(clientFixture(estimate)), next = projectReconciliationReport(base, [response('CLOUD_101')]);
    for (const row of [next.clients[0], next.clients[0].contracts[0]]) {
      assert.equal(row.cost, 0); assert.equal(row.estimatedCost, 0); assert.equal(row.margin, 100); assert.equal(row.marginPct, 100);
      assert.equal(row.afterPersonalCents, '9000'); assert.equal(row.afterPersonal, 90); assert.equal(row.afterPersonalMarginPct, 90);
      assert.equal(row.provisionalMargin, 100); assert.equal(row.provisionalMarginPct, 100); assert.equal(row.afterPersonalProvisional, 90); assert.equal(row.afterPersonalProvisionalMarginPct, 90);
      assert.equal(row.allocatedPersonalCents, '1000'); assert.equal(row.personalCost, 10); assert.equal(row.personalState, 'CALCULADO');
    }
    assert.deepEqual(next.imputaciones, base.imputaciones); assert.deepEqual(projectReconciliationReport(clone(next), []), base);
  }
});

test('client cent-only after-personal percentage uses cents when the euro mirror is absent', () => {
  const base = clientFixture(); delete base.clients[0].afterPersonal;
  const next = projectReconciliationReport(base, [response('CLOUD_101')]);
  assert.equal(next.clients[0].afterPersonalCents, '9000'); assert.equal(next.clients[0].afterPersonalMarginPct, 90);
  assert.equal(Object.hasOwn(next.clients[0], 'afterPersonal'), false);
});

test('unknown raw income, explicit null derived fields and personal amounts never become known zeros', () => {
  const base = clientFixture(), fields = ['margin', 'marginPct', 'costRecurring', 'marginRecurring', 'afterPersonal', 'afterPersonalCents', 'afterPersonalMarginPct', 'provisionalMargin', 'provisionalMarginPct', 'afterPersonalProvisional', 'afterPersonalProvisionalMarginPct'];
  for (const row of [base.products[0], base.clients[0], base.clients[0].contracts[0]]) {
    row.rawIncome = null; row.incomePending = true; row.allocatedPersonalCents = null; row.personalCost = null;
    for (const field of fields) row[field] = null;
  }
  const next = projectReconciliationReport(freeze(base), [response('CLOUD_101')]);
  for (const row of [next.products[0], next.clients[0], next.clients[0].contracts[0]]) {
    for (const field of fields) assert.equal(row[field], null, field);
    assert.equal(row.allocatedPersonalCents, null); assert.equal(row.personalCost, null); assert.equal(row.rawIncome, null); assert.equal(row.income, 100);
  }
});

test('cost-only analytic refresh respects explicit raw-income null instead of falling back to displayed income', () => {
  const base = clientFixture(); base.clients[0].rawIncome = base.clients[0].contracts[0].rawIncome = null;
  const next = projectReconciliationReport(base, [response('CLOUD_101')]);
  assert.equal(next.clients[0].margin, null); assert.equal(next.clients[0].contracts[0].margin, null); assert.equal(next.clients[0].marginPct, null);
});

test('estimated versus REAL global deltas honor native-ledger provisional DTO semantics and covered-income denominator', () => {
  for (const native of [false, true]) {
    const base = fixture(), row = base.summary.month;
    Object.assign(row, { marginIncome: 500, margin: 400, marginPct: 80, afterPersonal: 390, afterPersonalCents: '39000', afterPersonalMarginPct: 78,
      provisionalMargin: native ? 400 : 500, provisionalMarginPct: native ? 80 : 100, afterPersonalProvisional: native ? 390 : 490, afterPersonalProvisionalMarginPct: native ? 78 : 98 });
    if (native) row.financialProjection = 'NATIVE_INVOICE_LEDGER_ONCE';
    const next = projectReconciliationReport(freeze(base), [response('GOOGLE_WORKSPACE', [google('8000')])]).summary.month;
    assert.equal(next.cost, 80); assert.equal(next.knownCost, 80); assert.equal(next.estimatedCost, 0);
    assert.equal(next.margin, 420); assert.equal(next.marginPct, 84); assert.equal(next.afterPersonal, 410); assert.equal(next.afterPersonalCents, '41000'); assert.equal(next.afterPersonalMarginPct, 82);
    assert.equal(next.provisionalMargin, 420); assert.equal(next.provisionalMarginPct, 84); assert.equal(next.afterPersonalProvisional, 410); assert.equal(next.afterPersonalProvisionalMarginPct, 82);
    assert.equal(next.personal, 10); assert.equal(next.allocatedPersonalCents, '1000');
  }
});

test('zero and explicitly unknown covered-income denominators do not produce stale or infinite percentages', () => {
  for (const denominator of [0, null]) {
    const base = fixture(); base.summary.month.marginIncome = denominator;
    const next = projectReconciliationReport(base, [response('GOOGLE_WORKSPACE', [google()])]).summary.month;
    for (const field of ['marginPct', 'provisionalMarginPct', 'afterPersonalMarginPct', 'afterPersonalProvisionalMarginPct']) assert.equal(next[field], null, field);
  }
});
