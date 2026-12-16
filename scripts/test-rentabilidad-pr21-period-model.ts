import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import type { FastSummary } from '../lib/rentabilidad/fast-summary';
import type { Report } from '../app/admin/rentabilidad/view-model';
import { buildPublishedPeriodModel, resolvePublishedContractDetails, resolvePublishedProductSources, type PublishedPeriodModel } from '../app/admin/rentabilidad/published-period-model';

const cents = (ns: number[]) => ns.reduce((s, n) => s + Math.round(n * 100), 0);
const clone = <T,>(x: T): T => structuredClone(x);
function freeze(x: any) { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } return x; }
const ids = ['IO_TELECOM','DRAXTON_RECURRENTE','INSTALACIONES_PROYECTOS','IT_EXTERNO','MAYORISTA'];
function metric(id: string, income = 0, cost = 0, margin = 0): any {
  return { id, income, cost, knownCost: cost, estimatedCost: 0, margin, marginIncome: income,
    excludedMarginIncome: 0, personal: 0, afterPersonal: margin, marginPct: income ? 100 * margin / income : null,
    weightPct: 0, status: 'REAL', personalEstimated: false, costCoverageComplete: true };
}
function period(month: string, income: number, cost: number): any {
  return { month, blocks: ids.map(id => metric(id, id === 'IO_TELECOM' ? income : 0, id === 'IO_TELECOM' ? cost : 0, id === 'IO_TELECOM' ? income - cost : 0)),
    total: metric('TOTAL',income,cost,income-cost), unclassified: metric('SIN_CLASIFICAR'),
    reconciliation: { fiscalReconciled: false, overlap: 'UNKNOWN', ledgerToAnalyticalDifference: 0 } };
}
function fixture() {
  const a = period('2026-01',100,20), b = period('2026-02',300,240);
  const annual = { ...period('2026-02',400,260), closedThrough: '2026-02', excludedOpenMonths: ['2026-12'] };
  const row = (income: number, cost: number) => ({ income, rawIncome: income, cost, rawCost: cost,
    estimatedCost: 0, rawEstimatedCost: 0, margin: income-cost, pending: false });
  const reports = [a,b].map((p, i) => {
    const income = i ? 300 : 100, cost = i ? 240 : 20;
    const contract = { ...row(income,cost), contractCode: 'K1', product: 'Acens', clientCode: 'C1',
      personalCost: 12345, ggccId: 'PRIVATE-CONFIG-ID', clientCif: 'PRIVATE-CIF', description: 'PRIVATE-DESCRIPTION',
      costSources: [{ method: 'peso en ingreso del producto', amount: cost }] };
    return { period: p.month, mode: 'real', products: [{ ...row(income,cost), product: 'Acens', contracts: 1, sources: [] }],
      clients: [{ ...row(income,cost), clientCode: 'C1', clientName: 'Cliente sintético', contracts: [contract] }],
      businessBlocks: { period: p.month, engine: 'fixture', selected: p, months: [a,b] },
      monthly: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [],
      personal: [{ name: 'PRIVATE-PERSON', amount: 98765 }], config: 'PRIVATE-CONFIG' } as unknown as Report;
  });
  const summary = { period: '2026-12', engine: 'fixture', selected: period('2026-12',999999,0), ytd: annual } as unknown as FastSummary;
  return { year: '2026', summary, reports };
}

test('únicos no contratos-mes; céntimos y ratio desde sumas, entrada congelada', () => {
  const input = fixture(), before = JSON.stringify(input); freeze(input);
  const model = buildPublishedPeriodModel(input);
  assert.equal(JSON.stringify(input), before);
  assert.equal(model.summary.total.income,400);
  assert.equal(model.products[0].income,400);
  assert.equal(model.products[0].margin,140);
  assert.equal(model.products[0].marginPct,35,'no promedio 80 % / 20 %');
  assert.equal(model.products[0].contractCount,1);
  assert.equal(model.products[0].clientCount,1);
  assert.deepEqual(model.products[0].clients[0].contractCodes,['K1']);
  assert.equal(model.clients[0].contractCount,1);
  assert.equal(model.clients[0].contracts[0].monthly.length,2);
  assert.equal(model.products[0].attribution?.label,'coste repartido proporcionalmente, no real');
  assert.equal(model.products[0].attribution?.residual,null);
  assert.equal(model.products[0].attribution?.months.length,2);
  assert.doesNotMatch(JSON.stringify(model),/PRIVATE-|personalCost|ggccId|clientCif|costSources|comparison|rawCost|description/);
});

test('cuentas-mes/licencias-mes documentadas se suman sin inferir desde contratos; salida independiente', () => {
  const input = fixture();
  input.reports[0].clients[0].contracts[0].licenses = 8;
  input.reports[1].clients[0].contracts[0].licenses = 9;
  const model = buildPublishedPeriodModel(input);
  assert.equal(model.clients[0].contracts[0].licenseMonths,17);
  assert.equal(model.clients[0].contracts[0].accountMonths,null);
  assert.equal(model.clients[0].contractCount,1);
  model.summary.blocks[0].income = 777;
  model.monthly[0].total.margin = 888;
  assert.equal(input.summary.ytd.blocks[0].income,400);
  assert.equal(input.reports[0].businessBlocks.selected.total.margin,80);
});

test('signos y null pendientes propagados; nunca acredita ratio con coste pendiente', () => {
  const input = fixture();
  const p = input.reports[0].products[0];
  Object.assign(p,{ income: -0.01, rawIncome: -0.01, cost: 0, rawCost: 0 });
  assert.equal(buildPublishedPeriodModel(input).products[0].income,299.99);
  p.rawCost = null; p.cost = null; p.pending = true;
  const result = buildPublishedPeriodModel(input).products[0];
  assert.equal(result.cost,null); assert.equal(result.margin,null); assert.equal(result.marginPct,null); assert.equal(result.pending,true);
  const zero = fixture(); Object.assign(zero.reports[0].products[0], { income: -300, rawIncome: -300 });
  assert.equal(buildPublishedPeriodModel(zero).products[0].marginPct,null,'denominador anual cero');
});

test('cobertura provisional no oculta el ratio del margen mensual publicado y conocido', () => {
  const input = fixture();
  input.reports[0].products[0].pending = true;
  const product = buildPublishedPeriodModel(input).products[0];
  assert.equal(product.pending, true);
  assert.equal(product.income, 400);
  assert.equal(product.margin, 140);
  assert.equal(product.marginPct, 35);
});

test('cierres ausentes/duplicados, diciembre abierto y otros años fallan cerrado', () => {
  const x = fixture();
  assert.throws(() => buildPublishedPeriodModel({...x,reports:x.reports.slice(0,1)}),/CLOSED_MONTH_CENSUS/);
  assert.throws(() => buildPublishedPeriodModel({...x,reports:[x.reports[0],x.reports[0]]}),/CLOSED_MONTH_CENSUS/);
  assert.throws(() => buildPublishedPeriodModel({...x,year:'2025'}),/YEAR_INVALID/);
  const y = fixture(); y.reports[1].period = '2026-12';
  assert.throws(() => buildPublishedPeriodModel(y),/CLOSED_MONTH_CENSUS/);
  const z = fixture(); z.summary.ytd.closedThrough = undefined;
  assert.throws(() => buildPublishedPeriodModel(z),/CLOSED_THROUGH_REQUIRED/);
});

test('identidades exactas y censos ambiguos fallan cerrado sin casar por nombre o importes', () => {
  for (const mutate of [
    (x: ReturnType<typeof fixture>) => { x.reports[0].clients.push(clone(x.reports[0].clients[0])); },
    (x: ReturnType<typeof fixture>) => { x.reports[1].clients[0].clientName = 'Otro nombre'; },
    (x: ReturnType<typeof fixture>) => { x.reports[1].clients[0].contracts[0].clientCode = 'C2'; },
    (x: ReturnType<typeof fixture>) => { x.reports[0].products[0].contracts = 2; },
  ]) { const input = fixture(); mutate(input); assert.throws(() => buildPublishedPeriodModel(input),/PUBLISHED_PERIOD_(CLIENT|CONTRACT|PRODUCT)/); }
});

test('verifica selected contra su mes publicado y suma de cada bloque contra FastSummary YTD', () => {
  const x = fixture(); x.reports[0].businessBlocks.selected = clone(x.reports[0].businessBlocks.selected);
  x.reports[0].businessBlocks.selected.total.margin += 0.01;
  assert.throws(() => buildPublishedPeriodModel(x),/MONTH_TOTAL_MISMATCH_margin/);
  const y = fixture(); y.summary.ytd.blocks[0].afterPersonal! += 0.01;
  assert.throws(() => buildPublishedPeriodModel(y),/YTD_SUM_MISMATCH_afterPersonal/);
  const z = fixture(); z.reports[1].businessBlocks.months[0] = clone(z.reports[1].businessBlocks.months[0]);
  z.reports[1].businessBlocks.months[0].total.cost += 0.01;
  assert.throws(() => buildPublishedPeriodModel(z),/MONTH_TOTAL_MISMATCH_cost/);
});

// Independent public projection oracle for the pre-compaction DTO. Compare EACH
// source, sign, null, status and locator, not only aggregate amounts.
const text = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v : null;
const publicMoney = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v)
  ? Math.sign(v) * Math.round((Math.abs(v) + Number.EPSILON) * 100) / 100 : null;
function expectedSources(value: any) {
  return (Array.isArray(value) ? value : []).filter(s => !/^GGCC:/i.test(String(s.source ?? ''))
    && !/personal|n[oó]mina/i.test(String(s.method ?? ''))).map(s => ({
      component: ['TEMPLUS','XOC','COGENT','RIPE'].includes(s.component) ? s.component : null,
      provider: text(s.provider), amount: publicMoney(s.amount),
      status: ['REAL','ESTIMADO','PENDIENTE','REFERENCIA'].includes(s.status) ? s.status : 'PENDIENTE',
      sourceId: text(s.source) && /^(factura:|estimacion:|COSTES_XLSX_INITIAL|AUTO_LAST_KNOWN_EXTERNAL)/.test(s.source) ? s.source : text(s.sourceId),
    }));
}
function expectedDetail(row: any, month: string) {
  return { month, tariff: text(row.tariff), provider: text(row.provider),
    speedMbps: typeof row.speedMbps === 'number' && Number.isFinite(row.speedMbps) ? row.speedMbps : null,
    contractedIncome: row.contractedIncomePending === true ? null : publicMoney(row.rawContractedIncome ?? row.contractedIncome),
    components: expectedSources(row.costSources) };
}

const corpusPath = process.argv.find(a => a.startsWith('--corpus='))?.slice('--corpus='.length)
  ?? '/home/ubuntu/rentabilidad-20261124/privado/20261206-pr18-native-public-reports.json';
const summaryPath = '/home/ubuntu/rentabilidad-20261124/privado/20261206-pr18-production-caches-prepare.json.prepared.json';
const corpusAvailable = existsSync(corpusPath);
let corpusModel: PublishedPeriodModel;
test('corpus público PR18 offline: 69239.28 / 319702.57 / 225238.97; DTO compacto e inmutable', {skip: !corpusAvailable}, () => {
  const { reports } = JSON.parse(readFileSync(corpusPath,'utf8')) as {reports: Report[]};
  const dec = reports.find(r => r.period === '2026-12')!;
  const prepared = existsSync(summaryPath) ? JSON.parse(readFileSync(summaryPath,'utf8')) : null;
  const summary: FastSummary = prepared?.summary.rows.find((s: FastSummary) => s.period === '2026-12')
    ?? { period: '2026-12', engine: dec.businessBlocks.engine, ytd: dec.businessBlocks.ytd, selected: dec.businessBlocks.selected };
  const closed = (prepared?.detail.real.rows.map((r: { report: Report }) => r.report) ?? reports).filter((r: Report) => r.period <= '2026-11');
  const before = JSON.stringify(closed); freeze(closed); freeze(summary);
  corpusModel = buildPublishedPeriodModel({year:'2026',summary,reports:closed});
  assert.equal(JSON.stringify(closed),before);
  assert.equal(corpusModel.through,'2026-11'); assert.equal(corpusModel.months.length,11);
  assert.deepEqual(corpusModel.excludedOpenMonths,['2026-12']);
  assert.equal(corpusModel.summary.blocks.find(b => b.id === 'IO_TELECOM')?.afterPersonal,69239.28);
  assert.equal(corpusModel.summary.total.margin,319702.57);
  assert.equal(corpusModel.summary.total.afterPersonal,225238.97);
  assert.equal(corpusModel.monthly.find(m => m.month === '2026-06')?.blocks.find(b => b.id === 'IO_TELECOM')?.afterPersonal,7499);
  assert.equal(corpusModel.clients.length,349);
  assert.equal(corpusModel.clients.reduce((s,c) => s+c.contractCount,0),1553);
  // PR22 keeps every public source assignment and the unchanged PR21 financial core.
  // Hard budget for actual uncompressed JSON, not merely gzip or a stripped model.
  const json = JSON.stringify(corpusModel);
  const { evidence, ...withoutEvidence } = corpusModel;
  const core = { ...withoutEvidence,
    clients: corpusModel.clients.map(c => ({ ...c, contracts: c.contracts.map(({ details, ...k }) => k) })),
    products: corpusModel.products.map(({ componentSources, category, ...p }) => p) };
  assert.ok(Buffer.byteLength(JSON.stringify(core)) < 3_000_000,'núcleo financiero PR21 compacto <3MB');
  assert.ok(Buffer.byteLength(json) <= 4_000_000,'transporte público completo PR22 <=4MB');
  assert.ok(gzipSync(json).length < 2_000_000,'detalle público comprimido <2MB');
  const transported: PublishedPeriodModel = JSON.parse(json);
  let detailCount = 0, assignedCount = 0, poolCount = 0;
  for (const client of transported.clients) for (const contract of client.contracts) {
    const details = resolvePublishedContractDetails(transported, contract);
    assert.deepEqual(details.map(d => d.month), contract.monthly.map(m => m[0]), 'mismo censo exacto de meses');
    for (const detail of details) {
      detailCount++; assignedCount += detail.components.length;
      const original = closed.find((r: Report) => r.period === detail.month)!.clients.find((c: any) => c.clientCode === client.clientCode)!.contracts.find((k: any) => k.contractCode === contract.contractCode)!;
      assert.deepEqual(detail, JSON.parse(JSON.stringify(expectedDetail(original, detail.month))), 'metadata y cada assignment exactos tras JSON, no agregado de componente');
      assert.deepEqual(Object.keys(detail).sort(), ['components','contractedIncome','month','provider','speedMbps','tariff']);
      for (const source of detail.components) {
        assert.deepEqual(Object.keys(source).sort(), ['amount','component','provider','sourceId','status']);
        assert.doesNotMatch(source.sourceId ?? '', /^GGCC:/i);
      }
    }
  }
  for (const p of transported.products) {
    const sources = resolvePublishedProductSources(transported, p); poolCount += sources.length;
    assert.deepEqual(sources, JSON.parse(JSON.stringify(closed.flatMap((r: Report) => expectedSources(r.products.find((x: any) => x.product === p.product)?.sources).map(s => ({ month: r.period, ...s }))))), 'pool por fuente/mes/estado/proveedor/componente intacto');
    assert.equal(p.contractCount,new Set(p.clients.flatMap(c => c.contractCodes)).size);
    assert.equal(p.clientCount,new Set(p.clients.map(c => c.clientCode)).size);
    if (p.income !== null) assert.equal(Math.round(p.income*100),cents(closed.flatMap(r => r.products.filter(x => x.product === p.product).map(x => x.income))));
  }
  assert.equal(detailCount, 14275); assert.equal(assignedCount, 86164); assert.equal(poolCount, 1593);
  console.log(`PR22 corpus: JSON=${Buffer.byteLength(json)} bytes; gzip=${gzipSync(json).length}; detalles=${detailCount}; asignaciones=${assignedCount}; pool=${poolCount}; catálogo=${transported.evidence.sources.length}/${transported.evidence.terms.length}`);
  assert.doesNotMatch(JSON.stringify(corpusModel),/ggccId|clientCif|personalCost|datos_ocr_raw|original_filename|operatorLineId|privateStaff|rules|snapshots/);
});

test('corpus Zoom anual nativo: 10 ventas, 11 compras, meses PR18, pendientes y sin duplicar', {skip: !corpusAvailable}, () => {
  assert.ok(corpusModel);
  const rows = corpusModel.zoom;
  assert.equal(rows.filter(r => r.sale).length,10);
  const purchases = rows.flatMap(r => r.purchases);
  assert.equal(purchases.length,11);
  assert.equal(new Set(purchases.map(p => p.sourceId)).size,11);
  assert.equal(cents(purchases.map(p => p.cost!)),2855458);
  const bme = rows.find(r => r.sale?.number === 'ZOOM26/9')!;
  assert.equal(bme.cost,null); assert.equal(bme.margin,null); assert.equal(bme.destinationMonth,'2026-10');
  assert.equal(rows.find(r => r.sale?.number === 'ZOOM26/8')?.purchases[0].originalMonth,'2026-11');
  assert.equal(rows.find(r => r.sale?.number === 'ZOOM26/8')?.destinationMonth,'2026-09');
  const april = corpusModel.draxton.monthly.find(r => r.month === '2026-04')!;
  assert.deepEqual(april.recurring.draxtonTelecomSubgroups?.map(s => s.income),[3027.07,137]);
  assert.equal(corpusModel.draxton.recurring.income,corpusModel.summary.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')?.income);
});

test('clasificación trazada: un contrato en dos productos conserva sus meses y cuenta una vez por cliente', () => {
  const input = fixture(), next = input.reports[1];
  next.clients[0].contracts[0].product = 'Telefónica';
  next.clients[0].contracts[0].classificationAdjustment = { schema: 'CLASSIFICATION_PROJECTION_STAGING_V1', sourceProduct: 'Acens', targetProduct: 'Telefónica' };
  next.products[0].product = 'Telefónica';
  const before = JSON.stringify(input), model = buildPublishedPeriodModel(input);
  assert.equal(model.clients[0].contractCount, 1);
  assert.equal(model.clients[0].contracts.length, 2);
  assert.equal(model.products.find(p => p.product === 'Acens')?.income, 100);
  assert.equal(model.products.find(p => p.product === 'Telefónica')?.income, 300);
  assert.equal(model.summary.total.income, 400);
  assert.deepEqual(model.clients[0].contracts.map(k => k.monthly.map(m => m[0])), [['2026-01'], ['2026-02']]);
  assert.equal(JSON.stringify(input), before);
});

test('clasificación anual: cambio de producto sin traza o con procedencia incorrecta sigue rechazado', () => {
  for (const trace of [undefined, { schema: 'CLASSIFICATION_PROJECTION_STAGING_V1', sourceProduct: 'Otro producto', targetProduct: 'Telefónica' }, { schema: 'Otra versión', sourceProduct: 'Acens', targetProduct: 'Telefónica' }]) {
    const input = fixture();
    input.reports[1].clients[0].contracts[0].product = 'Telefónica';
    input.reports[1].clients[0].contracts[0].classificationAdjustment = trace;
    input.reports[1].products[0].product = 'Telefónica';
    assert.throws(() => buildPublishedPeriodModel(input), /CONTRACT_IDENTITY_AMBIGUOUS/);
  }
});
