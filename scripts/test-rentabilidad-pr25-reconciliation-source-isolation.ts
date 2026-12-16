import assert from 'node:assert/strict';
import test from 'node:test';
import { projectReconciliationReport } from '../lib/rentabilidad/reconciliation-report';
import type { ReconciliationLine, ReconciliationProvider, ReconciliationResponse } from '../lib/rentabilidad/reconciliation-types';

// Synthetic source identity regressions only: no runtime reader, DB, HTTP or corpus.
type Row = Record<string, any>;
const month = '2026-11', hash = 'a'.repeat(64), generic = 'AUTO_LAST_KNOWN_EXTERNAL';
const clone = <T,>(value: T): T => structuredClone(value);
const freeze = <T,>(value: T): T => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const source = (provider: string, amount: number, patch: Row = {}): Row => ({ source: generic, provider, amount, status: 'ESTIMADO', ...patch });
const product = (name: string, sources: Row[]): Row => {
  const real = sources.filter(s => s.status === 'REAL').reduce((n, s) => n + s.amount, 0);
  const estimate = sources.filter(s => s.status !== 'REAL').reduce((n, s) => n + s.amount, 0);
  return { product: name, income: 500, rawIncome: 500, cost: real, rawCost: real, knownCost: real, estimatedCost: estimate, rawEstimatedCost: estimate, sources: clone(sources) };
};
const contract = (code: string, name: string, sources: Row[]): Row => ({ ...product(name, sources), contractCode: code, clientCode: code, costSources: clone(sources), pending: sources.some(s => s.status !== 'REAL') });
function fixture(providerProduct: string, providerSources: Row[], others: Row[]): Row {
  const own = contract('OWN', providerProduct, providerSources);
  const other = contract('RED', 'Red propia', others);
  const red = { ...product('Red propia', others), redComponentes: { sourceParts: others.map(s => ({ ...s, unallocated: 0 })) } };
  return { period: month, mode: 'real', products: [product(providerProduct, providerSources), red], clients: [own, other].map(k => ({ clientCode: k.clientCode, income: 500, cost: k.cost, estimatedCost: k.estimatedCost, contracts: [k] })), monthly: [], controls: {}, imputaciones: { personalCents: '1000' } };
}
function line(provider: ReconciliationProvider, id: string, amount: string, assigned = true, index = 0): ReconciliationLine {
  const manual = provider === 'GOOGLE_WORKSPACE', key = `${manual ? 'manual' : 'factura'}:${id}:linea:${index}`;
  return { key, provider, amountCents: amount, month, invoiceDate: `${month}-01`, invoice: { table: manual ? 'manual_google' : 'facturas_recibidas', id, number: id, detailOrigin: 'native', index }, description: 'Fuente sintética aislada', reference: null, domain: null, state: 'REAL', nativeState: manual ? 'PANEL_DOCUMENT_CONFIRMED' : 'CONTABILIZADA', reasons: [], sourceHash: hash, sourceVersion: 'v1', assignable: true, signature: null, assignment: assigned ? { lineKey: key, sourceHash: hash, sourceVersion: 'v1', amountCents: amount, target: { kind: 'contract', contractCode: 'OWN' }, origin: 'manual', version: 1, hash } : null };
}
function response(lines: ReconciliationLine[], name: string): ReconciliationResponse {
  return { schema: 'PR25_RECONCILIATION_V1', provider: lines[0]?.provider ?? 'CLOUD_101', month: null, year: '2026', months: [month], lines, history: [], alerts: [], rules: [], googleCoverage: [], persistenceAvailable: true, notes: [], totals: { observedCents: lines.reduce((n, l) => n + BigInt(l.amountCents!), BigInt(0)).toString(), assignedCents: '0', residualCents: '0', unknownLines: 0 }, contracts: [{ contractCode: 'OWN', clientCode: 'OWN', clientName: 'Sintético', provider: name, product: name, tariff: 'SYNTHETIC', description: 'SYNTHETIC', startDate: null, endDate: null, activeMonths: [month], sales: [] }] };
}
const getContract = (report: Row, code: string): Row => report.clients.flatMap((c: Row) => c.contracts).find((k: Row) => k.contractCode === code);
function assertOthersUnchanged(base: Row, next: Row) {
  assert.deepEqual(getContract(next, 'RED'), getContract(base, 'RED'), 'Proveedor/componente ajeno no consumido');
  assert.deepEqual(next.products[1], base.products[1], 'Producto y redComponentes intactos');
  assert.deepEqual(next.imputaciones, base.imputaciones);
}
function assertReplay(base: Row, next: Row, responses: ReconciliationResponse[]) {
  assert.equal(projectReconciliationReport(next, responses), next);
  const serialized = JSON.parse(JSON.stringify(next));
  assert.deepEqual(projectReconciliationReport(serialized, responses), next);
  assert.deepEqual(projectReconciliationReport(serialized, []), base, 'Inverse patches restablecen exactamente la base');
  const changed = clone(responses); changed[0].lines.forEach(l => { l.assignment = null; });
  assert.deepEqual(projectReconciliationReport(serialized, changed), projectReconciliationReport(base, changed), 'Cambio de overlay no acumula importes ni fuentes');
}

test('manual Google conserva los 36,38 nativos Templus de Red propia y sus componentes', () => {
  const base = freeze(fixture('Google Workspace', [source('Google Workspace', 100)], [source('Templus (housing)', 36.38, { component: 'TEMPLUS' })]));
  const before = JSON.stringify(base), responses = [response([line('GOOGLE_WORKSPACE', 'GOOGLE', '8000', false)], 'Google Workspace')];
  const next = projectReconciliationReport(base, responses);
  assert.equal(getContract(next, 'RED').estimatedCost, 36.38);
  assertOthersUnchanged(base, next); assert.equal(next.products[0].estimatedCost, 0);
  assert.equal(getContract(next, 'OWN').estimatedCost, 0); assert.equal(JSON.stringify(base), before);
  assertReplay(base, next, responses);
});

for (const [name, amounts] of [['positivo', ['9000', '-1000']], ['cero', ['1000', '-1000']], ['negativo', ['1000', '-3000']]] as const) {
  for (const assigned of [true, false]) test(`Google firmado ${name}, assigned=${assigned}: genérico de seis proveedores no colisiona`, () => {
    const others = [source('Templus (housing)', 36.38, { component: 'TEMPLUS' }), source('RIPE', 1.01, { component: 'RIPE' }), source('XOC', 2.02, { component: 'XOC' }), source('Adamo', 3.03, { component: 'ADAMO' }), source('Xfera', 4.04, { component: 'XFERA' }), source('Other Google resell', 5.05, { component: 'OTHER' })];
    const base = freeze(fixture('Google Workspace', [source('Google Workspace', 100)], others));
    const lines = amounts.map((amount, index) => line('GOOGLE_WORKSPACE', `SIGNED-${index}`, amount, assigned));
    const responses = [response(lines, 'Google Workspace')], next = projectReconciliationReport(base, responses), total = Number(amounts.reduce((n, a) => n + BigInt(a), BigInt(0))) / 100;
    assertOthersUnchanged(base, next);
    assert.equal(next.products[0].estimatedCost, 0); assert.equal(next.products[0].cost, assigned ? total : 0);
    assert.equal(getContract(next, 'OWN').estimatedCost, 0); assert.equal(getContract(next, 'OWN').cost, assigned ? total : 0);
    assert.equal(next.products[0].sources.length, assigned ? 2 : 0);
    assert.equal(next.controls.structure.monthly[month]?.amountCents ?? '0', assigned ? '0' : String(Math.round(total * 100)));
    const reverse = projectReconciliationReport(base, [response([...lines].reverse(), 'Google Workspace')]);
    assertOthersUnchanged(base, reverse); assert.equal(getContract(reverse, 'OWN').cost, getContract(next, 'OWN').cost);
    assertReplay(base, next, responses);
  });
}

for (const nativeProvider of ['Cloud 101', 'Cloud101', 'DATOS101, S.L.', 'CLOUD_101']) test(`nativo positivo legítimo ${nativeProvider} reemplaza una vez sin exigir provider=p.product`, () => {
  const l = line('CLOUD_101', 'NATIVE', '8000');
  const native = source(nativeProvider, 100, { source: l.key, sourceId: 'NATIVE', status: 'REAL' });
  const other = source('Templus (housing)', 36.38, { source: l.key, sourceId: 'NATIVE', component: 'TEMPLUS' });
  const base = freeze(fixture('Cloud 101', [native], [other])), responses = [response([l, line('CLOUD_101', 'NATIVE', '2000', false, 1)], 'Cloud 101')];
  const next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').cost, 80);
  assert.equal(getContract(next, 'OWN').costSources.length, 1); assert.equal(next.products[0].cost, 80);
  assert.equal(next.controls.structure.monthly[month].amountCents, '2000'); assertReplay(base, next, responses);
});

for (const shape of ['key', 'header', 'invoice', 'sourceId'] as const) test(`documental ${shape}: misma factura de otro proveedor no se consume`, () => {
  const l = line('CLOUD_101', 'SHARED-ID', '10000');
  const documentary = shape === 'key' ? { source: l.key } : shape === 'header' ? { source: 'factura:SHARED-ID:cabecera' } : shape === 'invoice' ? { source: 'factura:SHARED-ID' } : { source: undefined };
  const native = source('Cloud101', 100, { ...documentary, sourceId: 'SHARED-ID', status: 'REAL' });
  const other = source('Adamo', 7.07, { ...documentary, sourceId: 'SHARED-ID', status: 'REAL' });
  if (shape === 'sourceId') { delete native.source; delete other.source; }
  const base = freeze(fixture('Cloud 101', [native], [other])), responses = [response([l], 'Cloud 101')], next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').cost, 100); assert.equal(getContract(next, 'OWN').costSources.length, 1);
  assertReplay(base, next, responses);
});

for (const discriminator of ['component', 'sourceId'] as const) test(`misma fuente/proveedor con ${discriminator} distinto no cae por fallback documental`, () => {
  const l = line('CLOUD_101', 'DOCUMENT', '10000');
  const native = source('Cloud101', 100, { source: l.key, sourceId: 'DOCUMENT', component: 'NATIVE', status: 'REAL' });
  const other = { ...native, amount: 7.07, [discriminator]: 'OTHER' };
  const base = freeze(fixture('Cloud 101', [native], [other])), responses = [response([l], 'Cloud 101')], next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').cost, 100); assert.equal(getContract(next, 'OWN').costSources.length, 1); assertReplay(base, next, responses);
});

test('manual Google sólo retira estimateRows de su proveedor, no una fuente ajena dentro del mismo producto', () => {
  const google = source('Google Workspace', 100), other = source('Templus (housing)', 36.38, { component: 'TEMPLUS' });
  const base = freeze(fixture('Google Workspace', [google, other], [other])), responses = [response([line('GOOGLE_WORKSPACE', 'GOOGLE', '8000')], 'Google Workspace')];
  const next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').estimatedCost, 36.38);
  assert.deepEqual(getContract(next, 'OWN').costSources.filter((s: Row) => !s.reconciliation), [other]);
  assertReplay(base, next, responses);
});

test('pool documental no mezcla otro proveedor que comparte factura/sourceId en sourceRows', () => {
  const l = line('CLOUD_101', 'DOCUMENT', '10000');
  const native = source('Cloud101', 100, { source: l.key, sourceId: 'DOCUMENT', status: 'REAL' });
  const other = source('Templus (housing)', 36.38, { source: l.key, sourceId: 'DOCUMENT', component: 'TEMPLUS', status: 'REAL' });
  const base = freeze(fixture('Cloud 101', [native, other], [other])), next = projectReconciliationReport(base, [response([l], 'Cloud 101')]);
  assert.equal(next.products[0].reconciliation.pools[0].residualCents, '0', 'Presupuesto documental exacto, no 36,38 extra');
  assert.equal(getContract(next, 'OWN').costSources.filter((s: Row) => s.reconciliation).length, 1);
});

for (const discriminator of ['component', 'sourceId'] as const) test(`presupuesto nativo sin documento: ${discriminator} ajeno no se consume`, () => {
  const native = source('Cloud 101', 100, { sourceId: 'NATIVE', component: 'NATIVE' });
  const other = { ...native, amount: 7.07, [discriminator]: 'OTHER' };
  const base = freeze(fixture('Cloud 101', [native], [other])), responses = [response([], 'Cloud 101')], next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').estimatedCost, 0); assertReplay(base, next, responses);
});

for (const discriminator of ['component', 'sourceId', 'payer'] as const) test(`identidad documental nativa con ${discriminator} distinto conserva la fuente`, () => {
  const l = line('CLOUD_101', 'PAYER-DOCUMENT', '10000');
  const native = source('Cloud101', 100, { source: l.key, sourceId: l.invoice.id, component: 'NATIVE', payer: 'IO', status: 'REAL' });
  const other = { ...native, amount: 7.07, [discriminator]: 'OTHER' };
  const base = freeze(fixture('Cloud 101', [native], [other])), responses = [response([l], 'Cloud 101')], next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assertReplay(base, next, responses);
});

test('Google documental válido asignado a Red propia no exige el producto del contrato como identidad de fuente', () => {
  const google = source('Google Workspace', 100), templ = source('Templus (housing)', 36.38, { component: 'TEMPLUS' });
  const base = fixture('Google Workspace', [google], [templ]);
  getContract(base, 'RED').costSources.push({ ...google, amount: 10 });
  Object.assign(getContract(base, 'RED'), { estimatedCost: 46.38, rawEstimatedCost: 46.38 });
  const l = line('GOOGLE_WORKSPACE', 'RED-GOOGLE', '8000'); l.assignment!.target = { kind: 'contract', contractCode: 'RED' };
  const resp = response([l], 'Google Workspace'); resp.contracts.push({ ...resp.contracts[0], contractCode: 'RED', clientCode: 'RED', product: 'Red propia' });
  const next = projectReconciliationReport(freeze(base), [resp]), red = getContract(next, 'RED');
  assert.equal(red.cost, 80); assert.equal(red.estimatedCost, 36.38);
  assert.deepEqual(red.costSources.filter((s: Row) => !s.reconciliation), [templ]);
  assert.deepEqual(next.products[1].redComponentes, base.products[1].redComponentes);
  assert.equal(next.products[0].cost, 0); assert.equal(next.products[1].cost, 80); assertReplay(base, next, [resp]);
});

test('estimate Google negativo se sustituye una sola vez por detalles con abono', () => {
  const other = source('Templus (housing)', 36.38, { component: 'TEMPLUS' });
  const base = freeze(fixture('Google Workspace', [source('Google Workspace', -100)], [other]));
  const responses = [response([line('GOOGLE_WORKSPACE', 'DEBIT', '1000'), line('GOOGLE_WORKSPACE', 'CREDIT', '-3000')], 'Google Workspace')], next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').cost, -20); assert.equal(getContract(next, 'OWN').estimatedCost, 0);
  assert.equal(next.products[0].cost, -20); assert.equal(next.products[0].estimatedCost, 0); assertReplay(base, next, responses);
});

for (const provider of [undefined, null, 'Cloud101 similar libre']) test(`proveedor ${String(provider)} nunca es comodín de documento`, () => {
  const l = line('CLOUD_101', 'EXACT', '10000');
  // The unknown display is deliberately not a recognized native alias.
  const actualProvider = provider === 'Cloud101 similar libre' ? 'Other Cloud101' : provider;
  const native = source('Cloud101', 100, { source: l.key, sourceId: l.invoice.id, status: 'REAL' });
  const other = { ...native, provider: actualProvider, amount: 7.07 };
  if (actualProvider === undefined) delete other.provider;
  const base = freeze(fixture('Cloud 101', [native], [other])), responses = [response([l], 'Cloud 101')], next = projectReconciliationReport(base, responses);
  assertOthersUnchanged(base, next); assertReplay(base, next, responses);
});

test('alias nativo distinto en costSources conserva reemplazo documental exacto', () => {
  const l = line('CLOUD_101', 'ALIAS', '10000'), native = source('Cloud 101', 100, { source: l.key, sourceId: l.invoice.id, status: 'REAL' });
  const base = fixture('Cloud 101', [native], [source('Adamo', 7.07)]); getContract(base, 'OWN').costSources[0].provider = 'DATOS101, S.L.';
  const responses = [response([l], 'Cloud 101')], next = projectReconciliationReport(freeze(base), responses);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').cost, 100); assert.equal(getContract(next, 'OWN').costSources.length, 1); assertReplay(base, next, responses);
});

test('overlay V4 serializado se restaura y recalcula con la nueva versión de aislamiento', () => {
  const base = freeze(fixture('Google Workspace', [source('Google Workspace', 100)], [source('Templus (housing)', 36.38, { component: 'TEMPLUS' })]));
  const responses = [response([line('GOOGLE_WORKSPACE', 'GOOGLE', '8000')], 'Google Workspace')], expected = projectReconciliationReport(base, responses), serialized = JSON.parse(JSON.stringify(expected));
  serialized.controls.reconciliation.version = 'PR25_LFGD_STRUCTURE_V4';
  getContract(serialized, 'RED').reconciliationBase = { values: { estimatedCost: 36.38, rawEstimatedCost: 36.38, costSources: clone(getContract(base, 'RED').costSources) }, absent: [] };
  Object.assign(getContract(serialized, 'RED'), { estimatedCost: 0, rawEstimatedCost: 0, costSources: [] });
  assert.deepEqual(projectReconciliationReport(serialized, responses), expected);
  assertReplay(base, expected, responses);
});

test('compra Zoom no convierte una etiqueta nativa ambigua en comodín para otro proveedor', () => {
  const l = line('ZOOM', 'ZOOM-DOCUMENT', '10000');
  const legacy = source('Cloud 101', 100, { source: l.key, sourceId: l.invoice.id, status: 'REAL' });
  const other = { ...legacy, provider: 'Templus (housing)', amount: 36.38, component: 'TEMPLUS' };
  const base = fixture('Zoom', [legacy, other], [other]);
  base.products[0].customerInvoices = [{ purchases: [{ sourceId: l.invoice.id, cost: 100, status: 'REAL' }] }];
  assert.throws(() => projectReconciliationReport(freeze(base), [response([l], 'Zoom')]), /RECONCILIATION_SOURCE_POOL_UNPROVEN/);
});

const nativeZoomId = '3451f7fe-2c7b-4e5c-bbd2-19bca28ee5bd';
const nativeZoomMonth = '2026-02', nativeZoomCost = 1987.20;
function nativeZoomFixture(moved = false, amountCents = '198720', target: 'native_sale' | 'contract' = 'native_sale') {
  const destinationMonth = moved ? '2026-03' : nativeZoomMonth;
  const value = Number(amountCents) / 100;
  const minimal = { amount: value, status: 'REAL', sourceId: nativeZoomId };
  const base = fixture('Zoom', [minimal], [source('Templus (housing)', 36.38, { component: 'TEMPLUS' })]);
  base.period = destinationMonth;
  const sale = { id: 'factura:716', number: 'ZOOM26/1', month: destinationMonth, clientCode: 'OWN' };
  const purchase = { cost: value, number: '2026/131', status: 'REAL', sourceId: nativeZoomId, originalMonth: nativeZoomMonth, destinationMonth: nativeZoomMonth };
  const row = { customer: 'Sintético nativo', sale: { ...sale, month: nativeZoomMonth }, purchases: [purchase], income: 4615.2, cost: value, margin: 4615.2 - value, status: 'REAL', matchStatus: 'MATCHED_EXPLICIT', alerts: [], originalMonths: [nativeZoomMonth], destinationMonth: nativeZoomMonth };
  base.products[0].customerInvoices = [row];
  const metric = (cost: number) => ({ income: 4615.2, cost, knownCost: cost, estimatedCost: 0, margin: 4615.2 - cost, personal: 10 });
  base.businessBlocks = { selected: { blocks: [{ id: 'IO_TELECOM', ...metric(moved ? 0 : value) }], total: metric(moved ? 0 : value) }, ytd: { closedThrough: destinationMonth, blocks: [{ id: 'IO_TELECOM', ...metric(value) }], total: metric(value) }, months: [] };
  base.summary = { month: metric(moved ? 0 : value), ytd: metric(value) };
  if (moved) {
    const old = clone(base.products[0]);
    Object.assign(base.products[0], product('Zoom', []), { customerInvoices: [{ ...clone(row), sale, purchases: [], cost: null, margin: null, status: 'PENDIENTE', originalMonths: [], destinationMonth }] });
    Object.assign(getContract(base, 'OWN'), { cost: 0, rawCost: 0, knownCost: 0, costSources: [] });
    Object.assign(base.clients[0], { cost: 0 });
    base.monthly = [{ month: nativeZoomMonth, products: [old], clients: [] }, { month: destinationMonth, products: clone(base.products) }];
    base.businessBlocks.months = [{ month: nativeZoomMonth, blocks: [{ id: 'IO_TELECOM', ...metric(value) }], total: metric(value) }, { month: destinationMonth, blocks: [{ id: 'IO_TELECOM', ...metric(0) }], total: metric(0) }];
  }
  const l = line('ZOOM', nativeZoomId, amountCents);
  Object.assign(l, { month: destinationMonth, originalMonth: nativeZoomMonth, sale });
  Object.assign(l.assignment!, { target: target === 'native_sale' ? { kind: 'native_sale', saleId: sale.id } : { kind: 'contract', contractCode: 'OWN' }, origin: 'rule', ruleKey: 'PR18_ZOOM_POLICY', version: 0 });
  const resp = response([l], 'Zoom');
  resp.months = moved ? [nativeZoomMonth, destinationMonth] : [destinationMonth];
  resp.contracts[0].activeMonths = [destinationMonth];
  resp.nativeSales = [{ ...sale, clientName: 'Sintético nativo', amountCents: '461520' }];
  const sourceProduct = moved ? base.monthly[0].products[0] : base.products[0];
  return { base, resp, sourceProduct, purchase: sourceProduct.customerInvoices[0].purchases[0], minimal: sourceProduct.sources[0] };
}
function assertNativeReplay(base: Row, next: Row, resp: ReconciliationResponse) {
  assert.equal(projectReconciliationReport(next, [resp]), next);
  assert.deepEqual(projectReconciliationReport(JSON.parse(JSON.stringify(next)), [resp]), next);
  assert.deepEqual(projectReconciliationReport(next, []), base);
}

for (const moved of [false, true]) for (const target of ['native_sale', 'contract'] as const) test(`Zoom mínimo nativo sin proveedor, moved=${moved}, target=${target}: ID/importe/estado sellados una vez`, () => {
  const { base, resp, minimal } = nativeZoomFixture(moved, '198720', target);
  assert.deepEqual(Object.keys(minimal).sort(), ['amount', 'sourceId', 'status']);
  const before = JSON.stringify({ base, resp });
  const next = projectReconciliationReport(freeze(base), [freeze(resp)]), p = next.products[0];
  assert.equal(p.cost, nativeZoomCost); assert.equal(p.sources.length, 1);
  assert.equal(p.sources[0].amount, nativeZoomCost); assert.equal(p.reconciliation.pools[0].residualCents, '0');
  assert.equal(p.customerInvoices[0].purchases.length, 1); assert.equal(p.customerInvoices[0].cost, nativeZoomCost);
  assert.equal(p.customerInvoices[0].purchases[0].destinationMonth, base.period);
  assert.equal(getContract(next, 'OWN').cost, target === 'contract' ? nativeZoomCost : 0, 'Ni contrato ni producto duplican el presupuesto');
  assert.equal(next.businessBlocks.ytd.total.cost, base.businessBlocks.ytd.total.cost);
  assert.equal(next.summary.ytd.cost, base.summary.ytd.cost); assertOthersUnchanged(base, next);
  if (moved) { assert.equal(next.monthly[0].products[0].cost, 0); assert.equal(next.monthly[0].products[0].sources.length, 0); assert.equal(next.monthly[0].products[0].customerInvoices[0].purchases.length, 0); }
  assert.equal(JSON.stringify({ base, resp }), before); assertNativeReplay(base, next, resp);
});

for (const moved of [false, true]) test(`Zoom mínimo conserva crédito firmado negativo y presupuesto una vez, moved=${moved}`, () => {
  const { base, resp } = nativeZoomFixture(moved, '-198720', 'contract');
  const next = projectReconciliationReport(freeze(base), [resp]);
  assert.equal(next.products[0].cost, -nativeZoomCost); assert.equal(getContract(next, 'OWN').cost, -nativeZoomCost);
  assert.equal(next.products[0].sources.length, 1); assert.equal(next.products[0].customerInvoices[0].cost, -nativeZoomCost);
  assert.equal(next.businessBlocks.ytd.total.cost, base.businessBlocks.ytd.total.cost); assertOthersUnchanged(base, next);
  assertNativeReplay(base, next, resp);
});

for (const moved of [false, true]) for (const kind of ['missing-purchase', 'duplicate-purchase', 'purchase-amount', 'source-amount', 'purchase-state', 'source-state', 'purchase-component', 'purchase-payer', 'purchase-sourceId', 'source-sourceId', 'generic-key', 'source-provider', 'purchase-provider', 'duplicate-source', 'conflicting-component-source'] as const) test(`Zoom sin proveedor rechaza ${kind}, moved=${moved}: ninguna ausencia genérica obtiene prueba`, () => {
  const { base, resp, sourceProduct: p, purchase, minimal } = nativeZoomFixture(moved);
  if (kind === 'missing-purchase') p.customerInvoices[0].purchases = [];
  if (kind === 'duplicate-purchase') p.customerInvoices[0].purchases.push(clone(purchase));
  if (kind === 'purchase-amount') purchase.cost += 0.01;
  if (kind === 'source-amount') minimal.amount += 0.01;
  if (kind === 'purchase-state') purchase.status = 'ESTIMADO';
  if (kind === 'source-state') minimal.status = 'ESTIMADO';
  if (kind === 'purchase-component') { minimal.component = 'NATIVE'; purchase.component = 'OTHER'; }
  if (kind === 'purchase-payer') { minimal.payer = 'IO'; purchase.payer = 'OTHER'; }
  if (kind === 'purchase-sourceId') purchase.sourceId = 'OTHER';
  if (kind === 'source-sourceId') { minimal.sourceId = 'OTHER'; minimal.source = resp.lines[0].key; }
  if (kind === 'generic-key') minimal.source = generic;
  if (kind === 'source-provider') minimal.provider = 'Templus (housing)';
  if (kind === 'purchase-provider') purchase.provider = 'Templus (housing)';
  if (kind === 'duplicate-source') p.sources.push(clone(minimal));
  if (kind === 'conflicting-component-source') p.sources.push({ ...minimal, component: 'OTHER' });
  const before = JSON.stringify({ base, resp });
  assert.throws(() => projectReconciliationReport(freeze(base), [freeze(resp)]), /RECONCILIATION_(SOURCE_POOL_UNPROVEN|ZOOM_PLACEMENT_AMBIGUOUS|ZOOM_DETAIL_SOURCE_UNPROVEN)/);
  assert.equal(JSON.stringify({ base, resp }), before);
});

for (const kind of ['component', 'sourceId', 'amount', 'status', 'provider', 'generic'] as const) test(`Zoom probado no consume costSources ${kind} contradictorio sin proveedor`, () => {
  const { base, resp, minimal } = nativeZoomFixture(false, '198720', 'contract');
  const other = { ...minimal, component: 'NATIVE' }; minimal.component = 'NATIVE';
  if (kind === 'component') other.component = 'OTHER';
  if (kind === 'sourceId') other.sourceId = 'OTHER';
  if (kind === 'amount') other.amount = 7.07;
  if (kind === 'status') other.status = 'ESTIMADO';
  if (kind === 'provider') Object.assign(other, { provider: 'Templus (housing)' });
  if (kind === 'generic') Object.assign(other, { source: generic });
  getContract(base, 'RED').costSources = [other];
  const next = projectReconciliationReport(freeze(base), [resp]);
  assertOthersUnchanged(base, next); assert.equal(getContract(next, 'OWN').cost, nativeZoomCost);
  assert.equal(next.products[0].cost, nativeZoomCost); assertNativeReplay(base, next, resp);
});

test('Zoom documental sin proveedor acepta alias de contrato reconocido sólo contra referencia probada', () => {
  const { base, resp } = nativeZoomFixture(false, '198720', 'contract');
  getContract(base, 'OWN').costSources[0].provider = 'ZOOM';
  const next = projectReconciliationReport(freeze(base), [resp]);
  assert.equal(getContract(next, 'OWN').cost, nativeZoomCost); assert.equal(getContract(next, 'OWN').costSources.length, 1);
  assertOthersUnchanged(base, next); assertNativeReplay(base, next, resp);
});

for (const provider of [null, ''] as const) test(`Zoom prueba documental exacta distingue ausencia ${JSON.stringify(provider)} de contradicción`, () => {
  const { base, resp, minimal } = nativeZoomFixture(false, '198720', 'contract');
  minimal.provider = provider; getContract(base, 'OWN').costSources[0].provider = provider;
  const next = projectReconciliationReport(freeze(base), [resp]);
  assert.equal(next.products[0].cost, nativeZoomCost); assert.equal(getContract(next, 'OWN').cost, nativeZoomCost);
  assertOthersUnchanged(base, next); assertNativeReplay(base, next, resp);
});

for (const kind of ['line', 'header', 'invoice'] as const) test(`Zoom mínimo con source documental ${kind} conserva aliases sellados sin clave genérica`, () => {
  const { base, resp, minimal } = nativeZoomFixture(false, '198720', 'contract');
  minimal.source = kind === 'line' ? resp.lines[0].key : `factura:${nativeZoomId}${kind === 'header' ? ':cabecera' : ''}`;
  getContract(base, 'OWN').costSources[0].source = minimal.source;
  const next = projectReconciliationReport(freeze(base), [resp]);
  assert.equal(next.products[0].cost, nativeZoomCost); assert.equal(getContract(next, 'OWN').cost, nativeZoomCost);
  assertNativeReplay(base, next, resp);
});

test('Zoom prueba de una invocación no autoriza otra base con compra ausente', () => {
  const first = nativeZoomFixture(), next = projectReconciliationReport(freeze(first.base), [first.resp]);
  assert.equal(next.products[0].cost, nativeZoomCost);
  const second = nativeZoomFixture(); second.sourceProduct.customerInvoices[0].purchases = [];
  assert.throws(() => projectReconciliationReport(freeze(second.base), [second.resp]), /RECONCILIATION_SOURCE_POOL_UNPROVEN/);
});

test('Zoom duplicidad de identidad entre meses impide prueba aunque sólo una compra esté sellada', () => {
  const { base, resp, minimal } = nativeZoomFixture();
  base.monthly = [{ month: '2026-01', products: [product('Zoom', [minimal])] }];
  assert.throws(() => projectReconciliationReport(freeze(base), [resp]), /RECONCILIATION_SOURCE_POOL_UNPROVEN/);
});
