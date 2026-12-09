import assert from 'node:assert/strict';
import test from 'node:test';
import { projectReconciliationReport, projectReconciliationFastSummary } from '../lib/rentabilidad/reconciliation-report';
import { applyReconciliationOverlay } from '../lib/rentabilidad/reconciliation';
import type { ReconciliationLine, ReconciliationResponse } from '../lib/rentabilidad/reconciliation-types';
import { sourceHash } from '../lib/rentabilidad/types';

const hash = 'a'.repeat(64), month = '2026-11';
const clone = <T,>(v: T): T => structuredClone(v);
const freeze = <T,>(v: T): T => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
export function line(key = 'factura:SYNTHETIC:linea:0', cost = '6000', target: any = { kind: 'contract', contractCode: 'C1' }): ReconciliationLine {
  return { key, provider: 'CLOUD_101', amountCents: cost, invoiceDate: '2026-11-01', month, invoice: { table: 'facturas_recibidas', id: 'SYNTHETIC', number: 'SYNTHETIC', detailOrigin: 'native', index: Number(key.at(-1)) }, description: 'Fixture sintética', reference: null, domain: null,
    state: 'REAL', nativeState: 'CONTABILIZADA', reasons: [], sourceHash: hash, sourceVersion: 'v1', assignable: true, signature: null,
    assignment: target ? { lineKey: key, sourceHash: hash, sourceVersion: 'v1', amountCents: cost, target, origin: 'manual', version: 1, hash } : null };
}
export function response(lines: ReconciliationLine[]): ReconciliationResponse {
  return { schema: 'PR25_RECONCILIATION_V1', provider: lines[0]?.provider ?? 'CLOUD_101', month: null, year: '2026', months: [month], lines, history: [], alerts: [], rules: [], googleCoverage: [], totals: { observedCents: '10000', assignedCents: '6000', residualCents: '4000', unknownLines: 0 }, persistenceAvailable: true, notes: [],
    contracts: ['C1', 'C2', '4744'].map(contractCode => ({ contractCode, clientCode: contractCode, clientName: 'Cliente sintético', provider: 'IO', product: contractCode === '4744' ? 'Red propia' : 'Cloud 101', tariff: 'SYNTHETIC', description: 'SYNTHETIC', startDate: null, endDate: null, activeMonths: [month], sales: [{ month, amountCents: '10000' }] })) };
}
function metric(id: string) { return { id, income: 500, cost: 100, knownCost: 100, estimatedCost: 0, margin: 400, marginPct: 80, personal: 10, afterPersonal: 390, marginIncome: 500, excludedMarginIncome: 0, afterPersonalMarginPct: 78, status: 'REAL' }; }
export function fixture(): any {
  const source = { source: 'factura:SYNTHETIC:linea:0', sourceId: 'SYNTHETIC', provider: 'Cloud 101', amount: 100, status: 'REAL' };
  const contracts = ['C1', 'C2'].map((contractCode, i) => ({ contractCode, clientCode: contractCode, clientName: 'Cliente sintético', product: 'Cloud 101', income: 100, rawIncome: 100, incomeIT: 0, incomeOneOff: 0, personalCost: 7, cost: i ? 60 : 40, rawCost: i ? 60 : 40, estimatedCost: 0, rawEstimatedCost: 0, costSources: [{ ...source, amount: i ? 60 : 40, method: 'peso en ingreso del producto' }], pending: true }));
  contracts.push({ contractCode: '4744', clientCode: '4744', clientName: 'Cliente sintético', product: 'Red propia', income: 100, rawIncome: 100, incomeIT: 0, incomeOneOff: 0, personalCost: 7, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, costSources: [], pending: false });
  const protectedRow = { product: 'Dominios', income: 5, cost: 2, personal: 8, sources: [] };
  const p = { product: 'Cloud 101', income: 200, rawIncome: 200, incomeIT: 0, incomeOneOff: 0, cost: 100, rawCost: 100, knownCost: 100, estimatedCost: 0, rawEstimatedCost: 0, sources: [source], pending: true };
  const period = { month, blocks: [metric('IO_TELECOM'), metric('DRAXTON_RECURRENTE'), metric('INSTALACIONES_PROYECTOS'), metric('IT_EXTERNO'), metric('MAYORISTA')], total: metric('TOTAL'), unclassified: metric('SIN_CLASIFICAR') };
  return { period: month, mode: 'real', products: [p, { product: 'Red propia', income: 100, cost: 0, estimatedCost: 0, sources: [] }, protectedRow], clients: contracts.map(k => ({ clientCode: k.clientCode, clientName: k.clientName, income: 100, rawIncome: 100, cost: k.cost, rawCost: k.cost, estimatedCost: 0, rawEstimatedCost: 0, contracts: [k] })),
    monthly: [{ month, products: clone([p, { product: 'Red propia', income: 100, cost: 0, estimatedCost: 0, sources: [] }]), consolidated: metric('TOTAL') }],
    businessBlocks: { period: month, selected: clone(period), months: [clone(period)], ytd: { ...clone(period), closedThrough: month, excludedOpenMonths: ['2026-12'] } }, summary: { month: metric('TOTAL'), ytd: metric('TOTAL'), ioTelecom: metric('IO_TELECOM'), draxtonGroup: metric('DRAXTON_RECURRENTE') }, controls: { privateSynthetic: 'not a dataset' }, imputaciones: { personalCents: '1000' } };
}
const contract = (r: any, code: string) => r.clients.flatMap((c: any) => c.contracts).find((k: any) => k.contractCode === code);

test('empty source census restores identity; unassigned/stale source evidence moves budget to Structure without income/staff changes', () => {
  const r = freeze(fixture()); assert.equal(projectReconciliationReport(r, []), r);
  const cases = [line('factura:SYNTHETIC:linea:0', '10000', null), line(), line(), line()];
  cases[1].assignment!.stale = true; cases[2].assignment!.sourceHash = 'b'.repeat(64); cases[3].assignment!.sourceVersion = 'v0';
  for (const l of cases) {
    const next = projectReconciliationReport(r, [response([l])]);
    assert.equal(next.products[0].cost, 0); assert.equal(contract(next, 'C1').cost, 0); assert.equal(contract(next, 'C2').cost, 0);
    assert.equal(next.controls.structure.monthly[month].amountCents, '10000'); assert.equal(next.controls.structure.monthly[month].knownCents, '0');
    assert.equal(next.businessBlocks.selected.blocks[0].cost, 0); assert.equal(next.businessBlocks.selected.total.cost, 100);
    assert.deepEqual(next.imputaciones, r.imputaciones); assert.equal(contract(next, 'C1').income, 100);
  }
});
test('partial assignment replaces covered pool; residue stays Structure, never proportional or falsely REAL', () => {
  const r = freeze(fixture()), next = projectReconciliationReport(r, [response([line(), line('factura:SYNTHETIC:linea:1', '4000', null)])]);
  assert.equal(contract(next, 'C1').cost, 60); assert.equal(contract(next, 'C1').estimatedCost, 0);
  assert.equal(contract(next, 'C2').cost, 0); assert.equal(contract(next, 'C2').estimatedCost, 0);
  assert.equal(contract(next, 'C1').costSources.find((s: any) => s.reconciliation && s.status === 'REAL').amount, 60);
  assert.equal(next.products[0].cost, 60); assert.equal(next.controls.structure.monthly[month].amountCents, '4000'); assert.equal(next.products[0].reconciliation.proportional, false); assert.equal(next.summary.month.cost, r.summary.month.cost);
  assert.equal(contract(next, 'C1').income, contract(r, 'C1').income); assert.equal(contract(next, 'C1').personalCost, 7);
  assert.deepEqual(next.imputaciones, r.imputaciones); assert.deepEqual(next.products[2], r.products[2]);
  assert.deepEqual(next.summary.draxtonGroup, r.summary.draxtonGroup); assert.deepEqual(next.businessBlocks.selected.blocks[1], r.businessBlocks.selected.blocks[1]);
});
test('same or changed overlay reapplication is idempotent after JSON roundtrip', () => {
  const r = fixture(), a = response([line(), line('factura:SYNTHETIC:linea:1', '4000', null)]);
  const first = projectReconciliationReport(r, [a]); assert.equal(projectReconciliationReport(first, [a]), first);
  assert.deepEqual(projectReconciliationReport(JSON.parse(JSON.stringify(first)), [a]), first);
  const changed = response([line('factura:SYNTHETIC:linea:0', '6000', { kind: 'contract', contractCode: 'C2' }), line('factura:SYNTHETIC:linea:1', '4000', null)]);
  assert.deepEqual(projectReconciliationReport(first, [changed]), projectReconciliationReport(r, [changed]));
});
test('internal and no-sale costs remain explicit and total conserved', () => {
  for (const kind of ['internal', 'no_sale']) {
    const r = fixture(), next = projectReconciliationReport(r, [response([line('factura:SYNTHETIC:linea:0', '10000', { kind })])]);
    assert.equal(next.products[0].cost, 0); assert.equal(next.controls.structure.monthly[month].knownCents, '10000'); assert.equal(next.businessBlocks.selected.total.cost, 100); assert.equal(contract(next, 'C1').cost, 0); assert.equal(contract(next, 'C2').cost, 0);
    assert.equal(next.products[0].reconciliation.pools[0][kind === 'internal' ? 'internalCents' : 'noSaleCents'], '10000');
  }
});
test('Cloud cost assigned to Red4744 preserves product and moves cost once without changing company total', () => {
  const r = fixture(), next = projectReconciliationReport(r, [response([line('factura:SYNTHETIC:linea:0', '10000', { kind: 'contract', contractCode: '4744' })])]);
  assert.equal(contract(next, '4744').product, 'Red propia'); assert.equal(contract(next, '4744').cost, 100);
  assert.equal(next.products[0].cost, 0); assert.equal(next.products[1].cost, 100); assert.equal(next.summary.month.cost, 100);
});
test('missing native source pool/overbudget fail closed instead of adding over old totals', () => {
  const r = fixture(), unknown = line('factura:OTHER:linea:0', '10000'); unknown.invoice.id = 'OTHER';
  assert.throws(() => projectReconciliationReport(r, [response([unknown])]), /RECONCILIATION_SOURCE_POOL_UNPROVEN/);
  assert.throws(() => projectReconciliationReport(r, [response([line('factura:SYNTHETIC:linea:0', '10001')])]), /RECONCILIATION_POOL_BUDGET/);
});
test('negative credits preserve cents and signed Structure without proportional allocation', () => {
  const r = fixture(); r.products[0].cost = r.products[0].rawCost = r.products[0].knownCost = -100; r.products[0].sources[0].amount = -100;
  for (const c of r.clients.slice(0, 2)) { c.contracts[0].cost *= -1; c.contracts[0].rawCost *= -1; c.contracts[0].costSources[0].amount *= -1; }
  const next = projectReconciliationReport(r, [response([line('factura:SYNTHETIC:linea:0', '-6000'), line('factura:SYNTHETIC:linea:1', '-4000', null)])]);
  assert.equal(contract(next, 'C1').cost, -60); assert.equal(contract(next, 'C1').estimatedCost, 0); assert.equal(contract(next, 'C2').estimatedCost, 0);
  assert.equal(next.products[0].cost, -60); assert.equal(next.controls.structure.monthly[month].amountCents, '-4000');
});
test('confirmed manual Google substitutes same month estimate once, header not added', () => {
  const r = fixture(); r.products[0].product = 'Google Workspace'; r.products[0].cost = r.products[0].rawCost = r.products[0].knownCost = 0; r.products[0].estimatedCost = r.products[0].rawEstimatedCost = 100;
  r.products[0].sources = [{ source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'Google Workspace', amount: 100, status: 'ESTIMADO' }];
  for (const c of r.clients.slice(0, 2)) { c.contracts[0].product = 'Google Workspace'; c.contracts[0].cost = c.contracts[0].rawCost = 0; c.contracts[0].estimatedCost = c.contracts[0].costSources[0].amount; c.contracts[0].rawEstimatedCost = c.contracts[0].estimatedCost; c.contracts[0].costSources[0] = { ...r.products[0].sources[0], amount: c.contracts[0].estimatedCost, method: 'peso en ingreso del producto' }; }
  const l = line('manual:SYNTHETIC:linea:0', '8000'); l.provider = 'GOOGLE_WORKSPACE'; l.invoice = { ...l.invoice, table: 'manual_google' }; l.nativeState = 'PANEL_DOCUMENT_CONFIRMED';
  const resp = response([l]); resp.contracts.forEach(k => { if (k.contractCode !== '4744') k.product = 'Google Workspace'; });
  const next = projectReconciliationReport(r, [resp]);
  assert.equal(next.products[0].cost, 80); assert.equal(next.products[0].estimatedCost, 0); assert.equal(next.products[0].sources.length, 1);
  assert.equal(next.summary.month.cost, 80); assert.equal(next.summary.ytd.cost, 80);
});
test('cents helper conserves budget across empty weighting and rejects double detail', () => {
  const input: any = { pools: [{ key: 'SYNTHETIC', month, provider: 'CLOUD_101', amountCents: '10000', proportional: [] }], assignments: [{ poolKey: 'SYNTHETIC', lineKey: 'SYNTHETIC:0', amountCents: '6000', target: { kind: 'internal' }, state: 'REAL' }] };
  const result = applyReconciliationOverlay(input); assert.equal(result.totalCents, '10000'); assert.equal(result.pools[0].unallocatedCents, '4000');
  assert.throws(() => applyReconciliationOverlay({ ...input, assignments: [...input.assignments, ...input.assignments] }), /RECONCILIATION_DUPLICATE_LINE/);
});
test('fast summary preserves sealed identity if no financial change and adjusts only financial cost projection', () => {
  const base = fixture(), summary: any = { period: month, revision: '12', selected: clone(base.businessBlocks.selected), ytd: clone(base.businessBlocks.ytd), selectedMaterial: { untouched: true }, ytdMaterial: null, snapshot: { untouched: true }, projectionHash: hash };
  assert.equal(projectReconciliationFastSummary(summary, base, base), summary);
  const l = line(); const next = projectReconciliationReport(base, [response([l, line('factura:SYNTHETIC:linea:1', '4000', null)])]);
  const fast = projectReconciliationFastSummary(summary, base, next);
  assert.deepEqual(fast.snapshot, summary.snapshot); assert.deepEqual(fast.selectedMaterial, summary.selectedMaterial); assert.equal(fast.selected.total.income, summary.selected.total.income);
  const { projectionHash, ...body } = fast; assert.equal(projectionHash, sourceHash(body));
});

test('Zoom explicit native sale destination moves purchase whole once; annual cost delta is zero', () => {
  const r = fixture(); r.period = '2026-02';
  const oldSource = { sourceId: 'SYNTHETIC', amount: 100, status: 'REAL', provider: 'West Telco' };
  const zoom = (sources: any[], cost: number) => ({ product: 'Zoom', income: 100, rawIncome: 100, cost, rawCost: cost, knownCost: cost, estimatedCost: 0, rawEstimatedCost: 0, sources });
  r.products = [zoom([], 0)];
  const k = { contractCode: 'C1', clientCode: 'C1', product: 'Zoom', income: 100, rawIncome: 100, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, costSources: [] };
  r.clients = [{ clientCode: 'C1', contracts: [k], income: 100, rawIncome: 100, cost: 0 }];
  r.monthly = [{ month: '2026-01', products: [zoom([oldSource], 100)] }, { month: '2026-02', products: [zoom([], 0)] }];
  const jan = { month: '2026-01', blocks: [metric('IO_TELECOM')], total: metric('TOTAL') }, feb = { month: '2026-02', blocks: [metric('IO_TELECOM')], total: metric('TOTAL') };
  r.businessBlocks = { selected: clone(feb), months: [clone(jan), clone(feb)], ytd: { closedThrough: '2026-02', blocks: [metric('IO_TELECOM')], total: metric('TOTAL') } };
  const l = line('factura:SYNTHETIC:linea:0', '10000'); l.provider = 'ZOOM'; l.month = '2026-02'; l.originalMonth = '2026-01'; l.sale = { id: 'factura:SYNTHETIC-SALE', number: 'ZOOM26/SYNTHETIC', month: '2026-02', clientCode: 'C1' };
  const resp = response([l]); resp.contracts = [{ ...resp.contracts[0], product: 'Zoom', activeMonths: ['2026-02'] }];
  const next = projectReconciliationReport(r, [resp]);
  assert.equal(next.monthly[0].products[0].cost, 0); assert.equal(next.products[0].cost, 100); assert.equal(contract(next, 'C1').cost, 100);
  assert.equal(next.businessBlocks.months[0].total.cost, 0); assert.equal(next.businessBlocks.months[1].total.cost, 200); assert.equal(next.businessBlocks.ytd.total.cost, r.businessBlocks.ytd.total.cost);
  assert.deepEqual(next.products[0].income, r.products[0].income); assert.equal(projectReconciliationReport(next, [resp]), next);
});

function googleFixture(): any {
  const r = fixture(), p = r.products[0];
  Object.assign(p, { product: 'Google Workspace', cost: 0, rawCost: 0, knownCost: 0, estimatedCost: 100, rawEstimatedCost: 100,
    sources: [{ source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'Google Workspace', amount: 100, status: 'ESTIMADO' }] });
  for (const c of r.clients.slice(0, 2)) {
    const k = c.contracts[0], estimated = k.cost;
    Object.assign(k, { product: 'Google Workspace', cost: 0, rawCost: 0, estimatedCost: estimated, rawEstimatedCost: estimated,
      costSources: [{ ...p.sources[0], amount: estimated, method: 'peso en ingreso del producto' }] });
  }
  for (const metric of [r.summary.month, r.summary.ytd, r.summary.ioTelecom, r.businessBlocks.selected.total, r.businessBlocks.selected.blocks[0],
    r.businessBlocks.months[0].total, r.businessBlocks.months[0].blocks[0], r.businessBlocks.ytd.total, r.businessBlocks.ytd.blocks[0]]) {
    Object.assign(metric, { knownCost: 0, estimatedCost: 100 });
  }
  return r;
}
function manualGoogle(id: string, amounts: string[], assigned: boolean): ReconciliationLine[] {
  return amounts.map((amount, index) => {
    const l = line(`manual:${id}:linea:${index}`, amount, assigned ? { kind: 'contract', contractCode: 'C1' } : null);
    l.provider = 'GOOGLE_WORKSPACE'; l.invoice = { ...l.invoice, id, table: 'manual_google', index };
    l.nativeState = 'PANEL_DOCUMENT_CONFIRMED'; return l;
  });
}
function googleResponse(lines: ReconciliationLine[]): ReconciliationResponse {
  const resp = response(lines); resp.contracts.forEach(k => { if (k.contractCode !== '4744') k.product = 'Google Workspace'; }); return resp;
}
test('several manual Google documents replace one monthly estimate with their signed detail once, independent of order', () => {
  for (const assigned of [true, false]) {
    const r = freeze(googleFixture()), lines = [...manualGoogle('DOC-A', ['3000', '2000'], assigned), ...manualGoogle('DOC-B', ['4000'], assigned), ...manualGoogle('CREDIT', ['-1000'], assigned)];
    const resp = googleResponse(lines), next = projectReconciliationReport(r, [resp]), p = next.products[0];
    assert.equal(p.cost, assigned ? 80 : 0); assert.equal(p.estimatedCost, 0); assert.equal(p.sources.length, assigned ? 4 : 0); assert.equal(next.controls.structure.monthly[month]?.amountCents ?? '0', assigned ? '0' : '8000');
    assert.equal(new Set(p.sources.map((s: any) => s.source)).size, assigned ? 4 : 0);
    assert.equal(p.sources.reduce((s: number, row: any) => s + row.amount, 0), assigned ? 80 : 0);
    assert.equal(next.summary.month.cost, 80); assert.equal(next.summary.ytd.cost, 80);
    assert.equal(next.businessBlocks.selected.total.cost, 80); assert.equal(next.businessBlocks.ytd.total.cost, 80);
    assert.equal(contract(next, 'C1').cost, assigned ? 80 : 0); assert.equal(contract(next, 'C1').estimatedCost, 0);
    assert.equal(contract(next, 'C2').cost, 0); assert.equal(contract(next, 'C2').estimatedCost, 0);
    assert.equal(projectReconciliationReport(next, [resp]), next);
    const reverse = projectReconciliationReport(r, [googleResponse([...lines].reverse())]);
    for (const code of ['C1', 'C2']) for (const field of ['cost', 'estimatedCost', 'margin']) assert.equal(contract(reverse, code)[field], contract(next, code)[field]);
    assert.equal(reverse.products[0].cost, assigned ? 80 : 0); assert.equal(reverse.products[0].estimatedCost, 0);
    assert.deepEqual(projectReconciliationReport(JSON.parse(JSON.stringify(next)), [resp]), next);
    assert.deepEqual(projectReconciliationReport(next, []), r);
  }
});
test('manual Google document changes after JSON transport restore the estimate only once, without accumulating sources', () => {
  const r = googleFixture(), old = googleResponse(manualGoogle('DOC-A', ['8000'], true));
  const next = projectReconciliationReport(r, [old]);
  const changed = googleResponse([...manualGoogle('DOC-A', ['8000'], true), ...manualGoogle('DOC-B', ['2000'], true)]);
  const revised = projectReconciliationReport(JSON.parse(JSON.stringify(next)), [changed]);
  assert.deepEqual(revised, projectReconciliationReport(r, [changed])); assert.equal(revised.products[0].cost, 100);
  assert.equal(revised.products[0].estimatedCost, 0); assert.equal(revised.products[0].sources.length, 2);
});
function zoomDetailFixture(): any {
  const r = fixture();
  const purchase = { sourceId: 'SYNTHETIC', number: 'SYNTHETIC', originalMonth: month, destinationMonth: month, cost: 100, status: 'REAL' };
  const row = (id: string, income: number, purchases: any[]) => ({ customer: 'Cliente sintético', sale: { id, number: id, month }, purchases,
    originalMonths: purchases.length ? [month] : [], destinationMonth: month, income, cost: purchases.length ? 100 : null,
    margin: purchases.length ? income - 100 : null, status: purchases.length ? 'REAL' : 'PENDIENTE', matchStatus: purchases.length ? 'MATCHED_EXACT_CUSTOMER' : 'MISSING_PURCHASE', alerts: purchases.length ? [] : ['ZOOM_SALE_COST_PENDING'] });
  r.products[0].product = 'Zoom'; r.products[0].customerInvoices = [row('SALE-OLD', 120, [purchase]), row('SALE-TARGET', 200, [])];
  for (const c of r.clients.slice(0, 2)) c.contracts[0].product = 'Zoom';
  r.monthly[0].products = clone(r.products);
  return r;
}
test('Zoom detail moves one native purchase to its assigned sale and recalculates customer cost/margin without adding mirror sales', () => {
  const r = freeze(zoomDetailFixture()), l = line('factura:SYNTHETIC:linea:0', '10000'); l.provider = 'ZOOM';
  l.sale = { id: 'SALE-TARGET', number: 'SALE-TARGET', month, clientCode: 'C1' };
  const resp = response([l]); resp.contracts[0].product = 'Zoom';
  resp.nativeSales = [{ id: 'SALE-TARGET', number: 'SALE-TARGET', month, clientCode: 'C1', clientName: 'Cliente sintético', amountCents: '99999999' }];
  const mirror = line('factura:MIRROR:linea:0', '99999999'); mirror.provider = 'ZOOM'; mirror.invoice.id = 'MIRROR'; mirror.nonAdditive = true;
  resp.lines.push(mirror);
  const next = projectReconciliationReport(r, [resp]), p = next.products[0], rows = p.customerInvoices;
  assert.equal(rows.length, 2); assert.deepEqual(rows.map((a: any) => [a.sale.id, a.income]), [['SALE-OLD', 120], ['SALE-TARGET', 200]]);
  const old = rows[0], target = rows[1]; assert.equal(old.purchases.length, 0); assert.equal(old.cost, null); assert.equal(old.margin, null); assert.equal(old.status, 'PENDIENTE');
  assert.equal(target.purchases.length, 1); assert.equal(target.purchases[0].sourceId, 'SYNTHETIC'); assert.equal(target.purchases[0].cost, 100);
  assert.equal(target.cost, 100); assert.equal(target.margin, 100); assert.equal(target.status, 'REAL');
  assert.equal(rows.flatMap((a: any) => a.purchases).length, 1); assert.equal(p.cost, 100); assert.equal(p.income, r.products[0].income);
  assert.equal(p.sources.length, 1); assert.equal(next.summary.month.cost, r.summary.month.cost);
  assert.equal(contract(next, 'C1').cost, 100); assert.equal(contract(next, 'C1').income, contract(r, 'C1').income);
  assert.deepEqual(next.imputaciones, r.imputaciones); assert.deepEqual(next.products[2], r.products[2]);
  assert.deepEqual(next.businessBlocks.selected.blocks[1], r.businessBlocks.selected.blocks[1]);
  assert.deepEqual(next.monthly[0].products[0].customerInvoices, rows);
  assert.equal(projectReconciliationReport(next, [resp]), next); assert.deepEqual(projectReconciliationReport(next, []), r);
});

function nativeZoomResponse(lines: ReconciliationLine[], saleId = 'SALE-TARGET', saleMonth = month): ReconciliationResponse {
  const resp = response(lines); resp.contracts = [];
  resp.nativeSales = [{ id: saleId, number: saleId, month: saleMonth, clientCode: 'NATIVE-ONLY', clientName: 'Cliente sintético', amountCents: '99999999' }];
  return resp;
}
function nativeZoomLine(index: number, amount: string, saleId = 'SALE-TARGET', saleMonth = month): ReconciliationLine {
  const l = line(`factura:SYNTHETIC:linea:${index}`, amount, { kind: 'native_sale', saleId });
  l.provider = 'ZOOM'; l.month = saleMonth; l.sale = { id: saleId, number: saleId, month: saleMonth, clientCode: 'NATIVE-ONLY' }; return l;
}
test('Zoom native_sale needs no CRM/ISP contract or name match and updates only the sealed sale ID once', () => {
  const r = zoomDetailFixture(); r.clients = []; const resp = nativeZoomResponse([nativeZoomLine(0, '10000')]);
  const next = projectReconciliationReport(freeze(r), [resp]), p = next.products[0];
  assert.equal(next.clients.length, 0); assert.equal(p.customerInvoices.length, 2);
  assert.equal(p.customerInvoices[1].income, 200); assert.equal(p.customerInvoices[1].cost, 100); assert.equal(p.customerInvoices[1].margin, 100);
  assert.equal(p.customerInvoices[0].cost, null); assert.equal(p.margin, 100); assert.equal(p.marginIncome, 200); assert.equal(p.excludedMarginIncome, 120);
  assert.equal(p.customerInvoices.flatMap((a: any) => a.purchases).length, 1); assert.equal(p.cost, 100);
  assert.equal(p.reconciliation.realAssignedCents, '10000'); assert.equal(p.reconciliation.pools[0].nativeSaleCents, '10000');
  assert.equal(p.reconciliation.pools[0].internalCents, '0'); assert.equal(p.reconciliation.pools[0].noSaleCents, '0');
  assert.equal(p.reconciliation.pools[0].residualCents, '0'); assert.equal(next.summary.month.cost, r.summary.month.cost);
  assert.deepEqual(next.imputaciones, r.imputaciones); assert.equal(p.income, r.products[0].income);
  assert.equal(projectReconciliationReport(next, [resp]), next); assert.deepEqual(projectReconciliationReport(next, []), r);
});
test('Zoom native_sale rejects missing/mismatched native evidence and never appends or sums new sales', () => {
  for (const kind of ['missing', 'duplicate', 'wrong-month', 'wrong-client', 'missing-sealed-sale']) {
    const r = zoomDetailFixture(), resp = nativeZoomResponse([nativeZoomLine(0, '10000')]); r.clients = [];
    if (kind === 'missing') resp.nativeSales = [];
    if (kind === 'duplicate') resp.nativeSales!.push({ ...resp.nativeSales![0] });
    if (kind === 'wrong-month') resp.nativeSales![0].month = '2026-10';
    if (kind === 'wrong-client') resp.nativeSales![0].clientCode = 'OTHER';
    if (kind === 'missing-sealed-sale') r.products[0].customerInvoices.splice(1);
    assert.throws(() => projectReconciliationReport(r, [resp]), /RECONCILIATION_(NATIVE_SALE_NOT_VALID|ZOOM_DETAIL_SALE_UNPROVEN)/);
  }
  const nonZoom = line('factura:SYNTHETIC:linea:0', '10000', { kind: 'native_sale', saleId: 'SALE-TARGET' });
  assert.throws(() => projectReconciliationReport(fixture(), [response([nonZoom])]), /RECONCILIATION_NATIVE_SALE_NOT_VALID/);
});
test('Zoom native_sale moves a two-detail purchase whole once from original month to sale month and keeps annual cost/income', () => {
  const r = zoomDetailFixture(), original = '2026-10'; r.clients = [];
  const oldProduct = clone(r.products[0]); oldProduct.customerInvoices = [oldProduct.customerInvoices[0]];
  oldProduct.customerInvoices[0].destinationMonth = original; oldProduct.customerInvoices[0].sale.month = original;
  oldProduct.customerInvoices[0].originalMonths = [original];
  oldProduct.customerInvoices[0].purchases[0].originalMonth = original; oldProduct.customerInvoices[0].purchases[0].destinationMonth = original;
  const nextProduct = r.products[0]; nextProduct.cost = nextProduct.rawCost = nextProduct.knownCost = 0; nextProduct.sources = [];
  nextProduct.customerInvoices = [nextProduct.customerInvoices[1]];
  r.monthly = [{ month: original, products: [oldProduct] }, { month, products: clone(r.products) }];
  const period = clone(r.businessBlocks.months[0]); period.month = original; r.businessBlocks.months.unshift(period);
  const resp = nativeZoomResponse([nativeZoomLine(0, '6000'), nativeZoomLine(1, '4000')]);
  resp.lines.forEach(l => { l.originalMonth = original; });
  const next = projectReconciliationReport(freeze(r), [resp]), p = next.products[0], old = next.monthly[0].products[0];
  assert.equal(p.cost, 100); assert.equal(old.cost, 0); assert.equal(old.customerInvoices[0].cost, null);
  assert.equal(p.customerInvoices[0].cost, 100); assert.equal(p.customerInvoices[0].margin, 100);
  assert.equal(p.customerInvoices[0].purchases.length, 1); assert.equal(p.customerInvoices[0].purchases[0].originalMonth, original);
  assert.equal(p.customerInvoices[0].purchases[0].destinationMonth, month); assert.equal(old.customerInvoices[0].purchases.length, 0);
  assert.equal(p.sources.length, 2); assert.equal(p.sources.reduce((s: number, row: any) => s + row.amount, 0), 100);
  assert.equal(next.businessBlocks.ytd.total.cost, r.businessBlocks.ytd.total.cost);
  assert.equal(next.summary.ytd.income, r.summary.ytd.income); assert.deepEqual(next.imputaciones, r.imputaciones);
  assert.equal(projectReconciliationReport(next, [resp]), next); assert.deepEqual(projectReconciliationReport(next, []), r);
});

test('manual Google monthly total includes already reflected and new documents without duplicating known cost or sources', () => {
  const r = googleFixture(), lines = [...manualGoogle('DOC-A', ['5000'], true), ...manualGoogle('DOC-B', ['3000'], true)];
  const p = r.products[0]; Object.assign(p, { cost: 50, rawCost: 50, knownCost: 50 });
  p.sources.unshift({ source: lines[0].key, sourceId: 'DOC-A', amount: 50, status: 'REAL', provider: 'Google Workspace' });
  const k = contract(r, 'C1'); Object.assign(k, { cost: 50, rawCost: 50 }); k.costSources.unshift({ ...p.sources[0], amount: 50 });
  for (const metric of [r.summary.month, r.summary.ytd, r.businessBlocks.selected.total, r.businessBlocks.selected.blocks[0],
    r.businessBlocks.months[0].total, r.businessBlocks.months[0].blocks[0], r.businessBlocks.ytd.total, r.businessBlocks.ytd.blocks[0]]) {
    Object.assign(metric, { cost: 150, knownCost: 50, estimatedCost: 100, margin: 350 });
  }
  const next = projectReconciliationReport(freeze(r), [googleResponse(lines)]), np = next.products[0];
  assert.equal(np.cost, 80); assert.equal(np.knownCost, 80); assert.equal(np.estimatedCost, 0); assert.equal(np.sources.length, 2);
  assert.equal(next.summary.month.cost, 80); assert.equal(next.summary.month.knownCost, 80); assert.equal(next.summary.month.estimatedCost, 0);
  assert.equal(next.businessBlocks.ytd.total.cost, 80); assert.equal(next.businessBlocks.ytd.total.knownCost, 80);
  assert.equal(contract(next, 'C1').cost, 80); assert.equal(contract(next, 'C1').estimatedCost, 0); assert.equal(contract(next, 'C2').estimatedCost, 0);
  assert.deepEqual(projectReconciliationReport(next, []), r);
});
test('Zoom partial native-sale assignment fails closed rather than claim a full customer purchase budget', () => {
  const r = zoomDetailFixture(); r.clients = [];
  const residual = line('factura:SYNTHETIC:linea:1', '4000', null); residual.provider = 'ZOOM';
  const resp = nativeZoomResponse([nativeZoomLine(0, '6000'), residual]);
  assert.throws(() => projectReconciliationReport(r, [resp]), /RECONCILIATION_ZOOM_DETAIL_BUDGET/);
});

test('multi-document Google detail and fast-summary share exact sealed monthly/YTD deltas without staff/income changes', () => {
  const base = googleFixture(), resp = googleResponse([...manualGoogle('DOC-A', ['5000'], true), ...manualGoogle('DOC-B', ['3000'], true)]);
  const projected = projectReconciliationReport(freeze(base), [resp]);
  const summary: any = freeze({ period: month, revision: '37', selected: clone(base.businessBlocks.selected), ytd: clone(base.businessBlocks.ytd),
    selectedMaterial: { synthetic: true }, ytdMaterial: { synthetic: true }, snapshot: { version: 20 }, projectionHash: hash });
  const fast = projectReconciliationFastSummary(summary, base, projected);
  for (const [actual, detail] of [[fast.selected, projected.businessBlocks.selected], [fast.ytd, projected.businessBlocks.ytd]]) {
    assert.equal(actual.total.cost, 80); assert.equal(actual.total.knownCost, 80); assert.equal(actual.total.estimatedCost, 0);
    assert.equal(actual.total.margin, detail.total.margin); assert.equal(actual.total.income, detail.total.income); assert.equal(actual.total.personal, 10);
    assert.deepEqual(actual.blocks.find((b: any) => b.id === 'DRAXTON_RECURRENTE'), summary.selected.blocks[1]);
  }
  assert.deepEqual(fast.snapshot, summary.snapshot); assert.deepEqual(fast.selectedMaterial, summary.selectedMaterial);
  assert.deepEqual(fast.ytdMaterial, summary.ytdMaterial); const { projectionHash, ...body } = fast; assert.equal(projectionHash, sourceHash(body));
});

test('observed PR18 native_sale version zero preserves native income and assigned documentary cost', () => {
  const r = freeze(zoomDetailFixture()), l = nativeZoomLine(0, '10000');
  l.assignment!.version = 0; l.assignment!.origin = 'rule'; l.assignment!.ruleKey = 'PR18_ZOOM_POLICY';
  const resp = nativeZoomResponse([l]), next = projectReconciliationReport(r, [resp]); assert.equal(next.products[0].cost, 100); assert.equal(next.products[0].income, r.products[0].income); assert.equal(next.businessBlocks.selected.total.cost, r.businessBlocks.selected.total.cost); assert.equal(next.products[0].reconciliation.pools[0].structureCents, '0'); assert.equal(projectReconciliationReport(next, [resp]), next);
});

test('Zoom internal/no-sale decisions remove the purchase from native sale margins without inventing revenue', () => {
  for (const kind of ['internal', 'no_sale']) {
    const r = freeze(zoomDetailFixture()), l = line('factura:SYNTHETIC:linea:0', '10000', { kind }); l.provider = 'ZOOM';
    const next = projectReconciliationReport(r, [response([l])]), p = next.products[0];
    assert.equal(p.customerInvoices.length, 3); assert.equal(p.customerInvoices[0].cost, null); assert.equal(p.customerInvoices[0].margin, null);
    assert.equal(p.customerInvoices[2].sale, null); assert.equal(p.customerInvoices[2].income, null); assert.equal(p.customerInvoices[2].cost, 100);
    assert.equal(p.customerInvoices[2].margin, null); assert.equal(p.customerInvoices[2].purchases.length, 1);
    assert.equal(p.customerInvoices.flatMap((a: any) => a.purchases).length, 1); assert.equal(p.income, r.products[0].income);
    assert.equal(p.cost, 0); assert.equal(next.controls.structure.monthly[month].knownCents, '10000'); assert.equal(p.margin, null); assert.equal(next.summary.month.cost, r.summary.month.cost);
    assert.equal(p.reconciliation.pools[0][kind === 'internal' ? 'internalCents' : 'noSaleCents'], '10000');
    assert.equal(projectReconciliationReport(next, [response([l])]), next); assert.deepEqual(projectReconciliationReport(next, []), r);
  }
});
