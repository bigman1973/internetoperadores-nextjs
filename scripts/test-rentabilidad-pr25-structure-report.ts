import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildStructureReport, STRUCTURE_LABEL, STRUCTURE_REPORT_VERSION } from '../lib/rentabilidad/structure-report';
import { projectReconciliationReport } from '../lib/rentabilidad/reconciliation-report';
import type { ReconciliationLine, ReconciliationProvider, ReconciliationResponse } from '../lib/rentabilidad/reconciliation-types';

const hash = 'a'.repeat(64), month = '2026-11';
const providers: ReconciliationProvider[] = ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'];
function line(provider: ReconciliationProvider, key: string, amountCents: string | null, target?: any, patch: Partial<ReconciliationLine> = {}): ReconciliationLine {
  return { key, provider, month, amountCents, invoiceDate: `${month}-01`, invoice: { table: 'facturas_recibidas', id: key.split(':')[1] ?? key, number: key, detailOrigin: 'native', index: 0 }, description: 'Documento público sintético', reference: null, domain: null, state: 'REAL', nativeState: 'VALIDADA', reasons: [], sourceHash: hash, sourceVersion: 'v1', assignable: amountCents !== null, signature: null, assignment: target ? { lineKey: key, sourceHash: hash, sourceVersion: 'v1', amountCents: amountCents!, target, origin: 'manual', version: 1, hash } : null, ...patch };
}
function response(provider: ReconciliationProvider, lines: ReconciliationLine[]): ReconciliationResponse {
  return { schema: 'PR25_RECONCILIATION_V1', provider, month: null, year: '2026', months: [month], lines, contracts: [{ contractCode: 'C1', clientCode: 'C1', clientName: 'Cliente sintético', provider: null, product: 'Cloud 101', tariff: '', description: '', startDate: null, endDate: null, activeMonths: [month], sales: [] }], rules: [], alerts: [], history: [], googleCoverage: [], totals: { observedCents: '0', assignedCents: '0', residualCents: '0', unknownLines: 0 }, persistenceAvailable: false, notes: [] };
}
const metric = (cost = 100, knownCost = cost) => ({ income: 500, cost, knownCost, estimatedCost: cost - knownCost, margin: 500 - cost, marginPct: 80, personal: 10, afterPersonal: 490 - cost });
function fixture(): any {
  const source = { source: 'factura:DOC:linea:0', sourceId: 'DOC', provider: 'Cloud 101', amount: 100, status: 'REAL' };
  const p = { product: 'Cloud 101', income: 500, rawIncome: 500, cost: 100, rawCost: 100, knownCost: 100, estimatedCost: 0, rawEstimatedCost: 0, sources: [source] };
  const k = { contractCode: 'C1', product: 'Cloud 101', income: 500, rawIncome: 500, cost: 100, rawCost: 100, estimatedCost: 0, rawEstimatedCost: 0, personalCost: 10, costSources: [source] };
  const period = { month, blocks: [{ id: 'IO_TELECOM', ...metric() }, { id: 'DRAXTON_RECURRENTE', ...metric(20) }], total: metric() };
  return { mode: 'real', period: month, products: [p], clients: [{ clientCode: 'C1', income: 500, cost: 100, contracts: [k] }], monthly: [{ month, products: structuredClone([p]) }], businessBlocks: { selected: structuredClone(period), months: [structuredClone(period)], ytd: { ...structuredClone(period), closedThrough: month, excludedOpenMonths: ['2026-12'] } }, summary: { month: metric(), ytd: metric(), ioTelecom: metric() }, controls: {}, imputaciones: { unchanged: '1000' } };
}

test('all four providers classify pending, internal, no-sale and stale costs without proportional allocation', () => {
  const report = buildStructureReport([
    response('ZOOM', [line('ZOOM', 'zoom-internal', '1000', { kind: 'internal' }), line('ZOOM', 'zoom-pending', '2000')]),
    response('CLOUD_101', [line('CLOUD_101', 'cloud-no-sale', '3000', { kind: 'no_sale' })]),
    response('ACENS', [line('ACENS', 'acens-stale', '4000', { kind: 'internal' }, { assignment: { lineKey: 'acens-stale', sourceHash: 'b'.repeat(64), sourceVersion: 'v0', amountCents: '4000', target: { kind: 'internal' }, origin: 'manual', version: 1, hash } })]),
    response('GOOGLE_WORKSPACE', [line('GOOGLE_WORKSPACE', 'google-pending', '5000', undefined, { state: 'PENDIENTE' })]),
  ], '2026', { closedThrough: month });
  assert.equal(report.version, STRUCTURE_REPORT_VERSION); assert.equal(report.label, STRUCTURE_LABEL); assert.deepEqual(report.providers, providers);
  assert.equal(report.lines.length, 5); assert.equal(report.yearly.amountCents, '15000'); assert.equal(report.yearly.knownCents, '4000'); assert.equal(report.yearly.pendingCents, '11000');
  assert.equal(report.yearly.groupCostReconciliation.differenceCents, '0'); assert.equal(report.controls.noClientProductAllocation, true);
  assert(report.lines.every(row => row.label === STRUCTURE_LABEL && row.description && row.invoiceDate));
});

test('unknown amount remains a pending null line, never a known zero or omitted record', () => {
  const report = buildStructureReport([response('ACENS', [line('ACENS', 'unknown', null)])], '2026', { closedThrough: month });
  assert.equal(report.lines.length, 1); assert.equal(report.lines[0].amountCents, null); assert.equal(report.lines[0].state, 'PENDIENTE');
  assert.equal(report.yearly.unknownLines, 1); assert.equal(report.yearly.pendingLines, 1); assert.equal(report.yearly.pending, true); assert.equal(report.yearly.amountCents, '0');
});

test('yearly sums closed months only while December metadata remains visible', () => {
  const november = line('ACENS', 'nov', '1200'), december = line('ACENS', 'dec', '9000', undefined, { month: '2026-12' });
  const report = buildStructureReport([response('ACENS', [november, december])], '2026', { closedThrough: month });
  assert.equal(report.monthly['2026-12'].amountCents, '9000'); assert.equal(report.yearly.amountCents, '1200'); assert.equal(report.closedThrough, month);
  assert.equal(buildStructureReport([response('ACENS', [november])], '2026', { closedThrough: null }).yearly.amountCents, '0');
});

test('pending review amount cannot become REAL even with an assignment payload', () => {
  const l = line('CLOUD_101', 'factura:DOC:linea:0', '10000', { kind: 'internal' }, { state: 'PENDIENTE', nativeState: 'PENDING_REVIEW' });
  const report = buildStructureReport([response('CLOUD_101', [l])], '2026', { closedThrough: month });
  assert.equal(report.yearly.knownCents, '0'); assert.equal(report.yearly.pendingCents, '10000'); assert.equal(report.lines[0].state, 'PENDIENTE');
});

test('runtime projector removes Structure from IO but keeps TOTAL and original income/staff sealed', () => {
  const base = fixture(), before = JSON.stringify(base), next = projectReconciliationReport(base, [response('CLOUD_101', [line('CLOUD_101', 'factura:DOC:linea:0', '6000', { kind: 'contract', contractCode: 'C1' }), line('CLOUD_101', 'factura:DOC:linea:1', '4000')])]);
  assert.equal(JSON.stringify(base), before); assert.equal(next.products[0].cost, 60); assert.equal(next.clients[0].contracts[0].cost, 60); assert.equal(next.clients[0].contracts[0].estimatedCost, 0);
  assert.equal(next.businessBlocks.selected.blocks[0].cost, 60); assert.equal(next.businessBlocks.selected.total.cost, 100);
  assert.equal(next.controls.structure.monthly[month].amountCents, '4000'); assert.equal(next.controls.structure.yearly.groupCostReconciliation.differenceCents, '0');
  assert.deepEqual(next.imputaciones, base.imputaciones); assert.deepEqual(next.businessBlocks.selected.blocks[1], base.businessBlocks.selected.blocks[1]);
});

test('four mixed provider budgets include credits and unknown detail exactly once', () => {
  const names = ['Zoom', 'Cloud 101', 'Acens', 'Google Workspace'], costs = [10, 20, -5, 30], base = fixture();
  base.clients = []; base.products = names.map((product, index) => ({ product, income: 100, cost: costs[index], rawCost: costs[index], knownCost: costs[index], estimatedCost: 0, sources: [{ source: `factura:D${index}:linea:0`, sourceId: `D${index}`, provider: product, amount: costs[index], status: 'REAL' }] })); base.monthly[0].products = structuredClone(base.products);
  const responses = providers.map((provider, index) => response(provider, [line(provider, `factura:D${index}:linea:0`, index === 3 ? null : String(costs[index] * 100))]));
  const next = projectReconciliationReport(base, responses), row = next.controls.structure.monthly[month];
  assert(next.products.slice(0, 3).every((p: any) => p.cost === 0)); assert.equal(row.amountCents, '5500'); assert.equal(row.groupCostCents, '5500'); assert.equal(row.unknownLines, 1); assert.equal(row.pending, true);
  assert.equal(row.groupCostReconciliation.differenceCents, '0'); assert.equal(next.businessBlocks.selected.total.cost, 100);
});

test('Cloud 101 header fragment with fifteen OCR details preserves 1663.58 once', () => {
  const base = fixture(), p = base.products[0]; p.cost = p.rawCost = p.knownCost = 1663.58; p.sources[0].amount = 1663.58; base.clients = [];
  const details = Array.from({ length: 15 }, (_, i) => line('CLOUD_101', `factura:DOC:linea:${i}`, i === 14 ? '26358' : '10000', undefined, { state: 'PENDIENTE', nativeState: 'PENDING_REVIEW', assignable: false, invoice: { table: 'facturas_recibidas', id: 'DOC', number: 'SYNTHETIC-OCR', detailOrigin: 'ocr', index: i } }));
  const next = projectReconciliationReport(base, [response('CLOUD_101', details)]), row = next.controls.structure.monthly[month];
  assert.equal(row.groupCostCents, '166358'); assert.equal(row.amountCents, '166358'); assert.equal(row.knownCents, '0'); assert.equal(next.controls.structure.lines.length, 15);
  assert.equal(next.products[0].cost, 0); assert.equal(next.businessBlocks.selected.total.cost, base.businessBlocks.selected.total.cost); assert.equal(row.groupCostReconciliation.differenceCents, '0');
});

test('Google known estimate without invoice is native estimated Structure, not a new REAL invoice', () => {
  const base = fixture(), p = base.products[0]; Object.assign(p, { product: 'Google Workspace', cost: null, rawCost: null, knownCost: 0, estimatedCost: 0, rawEstimatedCost: 0, sources: [] }); base.clients = [];
  base.serviceDevengo = { products: [{ product: 'Google Workspace', knownLegacyCostFragments: [{ source: 'AUTO_LAST_KNOWN_EXTERNAL', sourceId: null, amount: 1009.4, status: 'ESTIMADO' }] }] };
  const next = projectReconciliationReport(base, [response('GOOGLE_WORKSPACE', [])]), row = next.controls.structure.monthly[month], detail = next.controls.structure.lines[0];
  assert.equal(row.amountCents, '100940'); assert.equal(row.estimatedCents, '100940'); assert.equal(row.knownCents, '0'); assert.equal(detail.invoiceNumber, null); assert.equal(detail.scope, 'native_budget');
  assert.equal(next.products[0].estimatedCost, 0); assert.equal(next.businessBlocks.selected.total.cost, base.businessBlocks.selected.total.cost);
});

test('fully unknown provider budget retains null cost and a pending structure row', () => {
  const base = fixture(); base.clients = []; Object.assign(base.products[0], { cost: null, rawCost: null, knownCost: 0, estimatedCost: null, rawEstimatedCost: null, sources: [] });
  const next = projectReconciliationReport(base, [response('CLOUD_101', [])]);
  assert.equal(next.products[0].cost, null); assert.equal(next.products[0].estimatedCost, null); assert.equal(next.controls.structure.monthly[month].unknownLines, 1); assert.equal(next.controls.structure.lines[0].amountCents, null);
});

test('same, changed ledger and changed source are idempotent after JSON transport and restore original base', () => {
  const base = fixture(), a = response('CLOUD_101', [line('CLOUD_101', 'factura:DOC:linea:0', '10000', { kind: 'internal' })]), first = projectReconciliationReport(base, [a]);
  assert.equal(projectReconciliationReport(first, [a]), first); assert.deepEqual(projectReconciliationReport(JSON.parse(JSON.stringify(first)), [a]), first);
  const b = response('CLOUD_101', [line('CLOUD_101', 'factura:DOC:linea:0', '10000', { kind: 'contract', contractCode: 'C1' })]);
  assert.deepEqual(projectReconciliationReport(first, [b]), projectReconciliationReport(base, [b]));
  b.lines[0].sourceHash = 'b'.repeat(64); assert.deepEqual(projectReconciliationReport(first, [b]), projectReconciliationReport(base, [b]));
  assert.deepEqual(projectReconciliationReport(first, []), base);
});

test('separate leftover native pool preserves explicit client allocation and does not double removed sources', () => {
  const base = fixture(); base.products[0].cost = base.products[0].rawCost = base.products[0].knownCost = 120;
  base.products[0].sources.push({ source: 'factura:OTHER:linea:0', sourceId: 'OTHER', provider: 'Cloud 101', amount: 20, status: 'REAL' });
  const next = projectReconciliationReport(base, [response('CLOUD_101', [line('CLOUD_101', 'factura:DOC:linea:0', '10000', { kind: 'contract', contractCode: 'C1' })])]);
  assert.equal(next.products[0].cost, 100); assert.equal(next.controls.structure.monthly[month].amountCents, '2000'); assert.equal(next.controls.structure.monthly[month].groupCostCents, '12000');
  assert.equal(next.businessBlocks.selected.total.cost, base.businessBlocks.selected.total.cost); assert.equal(next.controls.structure.monthly[month].groupCostReconciliation.differenceCents, '0');
});

const corpus = '/home/ubuntu/rentabilidad-20261124/privado/20261209-pr25-staging-public-report-before.json';
test('offline actual fixture empty assignment ledger preserves total and moves Cloud/Google native pools once', { skip: !fs.existsSync(corpus) }, () => {
  const base = JSON.parse(fs.readFileSync(corpus, 'utf8')), before = JSON.stringify(base), next = projectReconciliationReport(base, providers.map(provider => response(provider, []))), row = next.controls.structure.monthly[month];
  assert.equal(JSON.stringify(base), before); assert.equal(row.providers.CLOUD_101, '166358'); assert.equal(row.providers.GOOGLE_WORKSPACE, '100940'); assert.equal(row.groupCostReconciliation.differenceCents, '0');
  assert.equal(next.businessBlocks.selected.total.cost, base.businessBlocks.selected.total.cost); assert.equal(next.businessBlocks.ytd.total.cost, base.businessBlocks.ytd.total.cost);
  assert.deepEqual(next.imputaciones, base.imputaciones); assert.equal(next.snapshot.version, base.snapshot.version);
  assert.equal(next.businessBlocks.selected.blocks[0].cost, Math.round((base.businessBlocks.selected.blocks[0].cost - Number(row.amountCents) / 100) * 100) / 100);
  assert.equal(next.controls.structure.closedThrough, base.businessBlocks.ytd.closedThrough);
});

test('unknown detail with native budget keeps null evidence plus one pending residual, never drops known group budget', () => {
  const base = fixture(), next = projectReconciliationReport(base, [response('CLOUD_101', [line('CLOUD_101', 'factura:DOC:linea:0', null)])]), row = next.controls.structure.monthly[month];
  assert.equal(row.amountCents, '10000'); assert.equal(row.pendingCents, '10000'); assert.equal(row.unknownLines, 1); assert.equal(row.knownCents, '0');
  assert.equal(next.controls.structure.lines.filter((l: any) => l.amountCents === null).length, 1); assert.equal(next.controls.structure.lines.filter((l: any) => l.scope === 'native_budget').length, 1);
  assert.equal(row.groupCostReconciliation.differenceCents, '0'); assert.equal(next.businessBlocks.selected.total.cost, 100);
});

test('duplicate additive detail and over-budget client assignments still fail closed', () => {
  const l = line('CLOUD_101', 'factura:DOC:linea:0', '10000', { kind: 'contract', contractCode: 'C1' });
  assert.throws(() => projectReconciliationReport(fixture(), [response('CLOUD_101', [l, l])]), /RECONCILIATION_DUPLICATE_LINE/);
  assert.throws(() => projectReconciliationReport(fixture(), [response('CLOUD_101', [{ ...l, amountCents: '10001', assignment: { ...l.assignment!, amountCents: '10001' } }])]), /RECONCILIATION_POOL_BUDGET/);
});

test('projector closedThrough November excludes December IO delta and structure from annual summary', () => {
  const base = fixture(), december = structuredClone(base.products); base.monthly.push({ month: '2026-12', products: december });
  const nov = line('CLOUD_101', 'factura:DOC:linea:0', '10000'), dec = line('CLOUD_101', 'factura:DOC:linea:0', '10000', undefined, { key: 'factura:DEC:linea:0', invoiceDate: '2026-12-01', month: '2026-12', invoice: { table: 'facturas_recibidas', id: 'DEC', number: 'DEC', detailOrigin: 'native', index: 0 } });
  december[0].sources[0].source = dec.key; december[0].sources[0].sourceId = 'DEC';
  const next = projectReconciliationReport(base, [response('CLOUD_101', [nov, dec])]);
  assert.equal(next.controls.structure.monthly['2026-12'].amountCents, '10000'); assert.equal(next.controls.structure.yearly.amountCents, '10000');
  assert.equal(next.businessBlocks.ytd.blocks[0].cost, 0); assert.equal(next.businessBlocks.ytd.total.cost, 100);
});

test('non-real mode bypasses pure projection; null annual closure sums no months', () => {
  const base = fixture(); base.mode = 'estimado'; assert.equal(projectReconciliationReport(base, [response('CLOUD_101', [])]), base);
  base.mode = 'real'; base.businessBlocks.ytd.closedThrough = null;
  const next = projectReconciliationReport(base, [response('CLOUD_101', [line('CLOUD_101', 'factura:DOC:linea:0', '10000')])]);
  assert.equal(next.controls.structure.closedThrough, null); assert.equal(next.controls.structure.yearly.amountCents, '0');
  assert.equal(next.businessBlocks.ytd.blocks[0].cost, 100); assert.equal(next.businessBlocks.selected.blocks[0].cost, 0);
});
