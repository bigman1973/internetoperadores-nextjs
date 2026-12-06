import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessBlocks, type BusinessBlocksInput, type BusinessAnalyticalLine, type NativeSale } from '../lib/rentabilidad/bloques';

// OFFLINE synthetic fixtures only: no API/DB/env/private staff/dependency changes.
const product = (product: string, income: number, cost: number | null, extra: any = {}) => ({ product, income, cost, estimatedCost: 0, incomeOneOff: 0, ...extra });
const sale = (id: number, extra: Partial<NativeSale> = {}): NativeSale => ({ id: `factura:${id}`, nativeId: id, issuedId: `e${id}`, number: `${extra.series ?? 'INST'}26/${id}`, series: 'INST', date: '2026-11-05', clientName: 'SYNTHETIC', idCliente: null, total: '121', base: '100', ...extra });
function fixture(extra: Partial<BusinessBlocksInput> = {}): BusinessBlocksInput {
  return {
    report: { period: '2026-11', mode: 'real', monthly: [{ month: '2026-11', products: [product('Red propia', 1000, 400), product('Draxton telecomunicaciones', 50, 25), product('Servicios IT', 60, null)], imputaciones: { totals: { poolCents: '1001' }, blockPools: { ioTelecomCents: '801', draxtonGroupCents: '200' } } }] },
    sales: [], purchases: [], links: [], draxtonIds: ['d1'], contractsByMonth: { '2026-11': [{ product: 'Servicios IT', contractCode: 'd1', ggccId: 'd1', income: 40 }, { product: 'Servicios IT', contractCode: '2585', income: 20, rawCost: null, pendingCost: true }] },
    draxtonMetricsByMonth: { '2026-11': { income: 90, cost: 70 } },
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 0, bookDateMax: '2026-11-30', relationshipCount: 0 }, ...extra,
  };
}
const b = (r: ReturnType<typeof buildBusinessBlocks>, id: string) => r.selected.blocks.find(b => b.id === id)!;
const cents = (v: number | null | undefined) => Math.round((v ?? 0) * 100);
function assertAdditive(r: ReturnType<typeof buildBusinessBlocks>) {
  for (const period of [...r.months, r.ytd]) {
    const rows = [...period.blocks, period.unclassified];
    assert.ok(period.bridge);
    assert.equal(cents(period.total.income), rows.reduce((n, b) => n + cents(b.income), 0) + cents(period.bridge.income));
    // This is an AVAILABLE cost subtotal, not a declaration that null costs equal zero.
    assert.equal(cents(period.total.cost), rows.reduce((n, b) => n + cents(b.cost ?? b.knownCost), 0) + cents(period.bridge.cost));
    assert.equal(period.bridge.personal, 0);
    assert.equal(period.bridge.marginPct, null);
    assert.equal(period.reconciliation.additiveIncomeDifference, 0);
    assert.equal(period.reconciliation.overlapReserveIncome, 0);
  }
}
function fullLines(input: BusinessBlocksInput, lineExtra: Partial<BusinessAnalyticalLine> = {}) {
  const lines: BusinessAnalyticalLine[] = [
    { lineId: 'l1', saleId: 'factura:9001', invoiceSeries: 'CLL26', product: 'Red propia', income: 1000, oneOff: false, ...lineExtra },
    { lineId: 'l2', saleId: 'factura:9002', invoiceSeries: 'CLL26', product: 'Draxton telecomunicaciones', income: 50, oneOff: false },
    { lineId: 'l3', saleId: 'factura:9003', invoiceSeries: 'CLL26', product: 'Servicios IT', income: 60, oneOff: false },
  ];
  input.analyticalLinesByMonth = { '2026-11': lines };
  input.analyticalCoverageByMonth = { '2026-11': { complete: true, lineCount: 3, identifiedLineCount: lines.filter(l => !!l.saleId).length, seriesLineCount: 3, income: 1110, periodBasis: 'INVOICE_DATE' } };
}

test('cinco negocios + residual + puente técnico suman mensual y YTD sin reservar IO ni inventar material', () => {
  for (const base of ['100', '-100']) {
    const input = fixture({ sales: [sale(1, { idCliente: 1969, base }), sale(2, { base: '25' })] });
    const before = JSON.stringify(input), r = buildBusinessBlocks(input);
    assert.equal(r.selected.blocks.length, 5); assert.equal(b(r, 'IO_TELECOM').income, 1000);
    assert.equal(b(r, 'MAYORISTA').cost, Number(base) * .92);
    assert.equal(b(r, 'INSTALACIONES_PROYECTOS').cost, null); assert.equal(b(r, 'INSTALACIONES_PROYECTOS').margin, null);
    assert.equal(r.selected.total.income, 1110); assert.equal(r.selected.total.cost, 470);
    assert.equal(r.selected.bridge!.income, -Number(base) - 25); assert.equal(r.selected.bridge!.cost, -Number(base) * .92);
    assert.equal(r.selected.total.afterPersonal, 629.99); assert.equal(r.selected.total.personal, 10.01);
    assert.equal(JSON.stringify(input), before); assertAdditive(r);
  }
});

test('FK completa sustituye ingreso una sola vez; puente cero y coste 92% entra al subtotal', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1, { idCliente: 1969 })], analyticalSalesByMonth: { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 100, oneOff: false }] } }));
  assert.equal(b(r, 'IO_TELECOM').income, 900); assert.equal(b(r, 'MAYORISTA').income, 100);
  assert.equal(r.selected.total.income, 1110); assert.equal(r.selected.total.cost, 562);
  assert.equal(r.selected.bridge!.income, 0); assert.equal(r.selected.bridge!.cost, 0); assertAdditive(r);
});

test('censo íntegro por identidad en fecha factura permite libro adicional, no por nombre/importe', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })] }); fullLines(input);
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'IO_TELECOM').income, 1000); assert.equal(r.selected.total.income, 1210);
  assert.equal(r.selected.total.cost, 562); assert.equal(r.selected.reconciliation.additionalLedgerIncome, 100);
  assert.equal(r.selected.reconciliation.analyticalCoverage!.verified, true); assertAdditive(r);
});

test('series completas disjuntas permiten adicional sólo con cobertura/base/periodo equivalentes', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })] }); fullLines(input);
  input.analyticalLinesByMonth!['2026-11'].forEach(l => l.saleId = null);
  input.analyticalCoverageByMonth!['2026-11'].identifiedLineCount = 0;
  assert.equal(buildBusinessBlocks(input).selected.total.income, 1210);
  for (const change of [{ complete: false }, { lineCount: 4 }, { income: 1111 }, { seriesLineCount: 2 }, { periodBasis: 'SERVICE_MONTH' as const }]) {
    const r = buildBusinessBlocks({ ...input, analyticalCoverageByMonth: { '2026-11': { ...input.analyticalCoverageByMonth!['2026-11'], ...change } } });
    assert.equal(r.selected.total.income, 1110); assert.equal(b(r, 'IO_TELECOM').income, 1000); assertAdditive(r);
  }
});

test('serie INST26 e INST son intersección posible; misma serie/importe no identifica factura', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })] }); fullLines(input);
  input.analyticalLinesByMonth!['2026-11'].forEach(l => { l.saleId = null; l.invoiceSeries = 'INST26'; });
  input.analyticalCoverageByMonth!['2026-11'].identifiedLineCount = 0;
  const r = buildBusinessBlocks(input); assert.equal(r.selected.total.income, 1110);
  assert.equal(r.selected.reconciliation.additionalLedgerIncome, 0); assertAdditive(r);
});

test('cero por ausencia sólo con censo de libro confirmado y recuento exacto; noviembre incompleto no cero', () => {
  for (const coverage of [{ complete: false, count: 0 }, { complete: true, count: 1 }]) {
    const r = buildBusinessBlocks(fixture({ bookCoverageByMonth: { '2026-11': coverage } }));
    assert.equal(b(r, 'MAYORISTA').income, null); assert.equal(b(r, 'INSTALACIONES_PROYECTOS').income, null);
  }
  const r = buildBusinessBlocks(fixture({ bookCoverageByMonth: { '2026-11': { complete: true, count: 0 } } }));
  for (const period of [r.selected, r.ytd]) for (const id of ['MAYORISTA', 'INSTALACIONES_PROYECTOS']) {
    const block = period.blocks.find(b => b.id === id)!;
    assert.equal(block.income, 0); assert.equal(block.cost, 0); assert.equal(block.margin, 0);
    assert.equal(block.incomeCoverageComplete, true);
  }
  assertAdditive(r);
});

test('coste mensual de módulo Draxton sustituye agregado previo y comisión, Internet y bolsa una vez', () => {
  const input = fixture({ draxtonMonthlyCostsByMonth: { '2026-11': { cost: 45, knownCost: 30, complete: true, includesInternetDraxton: false, includesCommercialCommission: true, includesSharedPersonalPool: false } } });
  const before = JSON.stringify(input), r = buildBusinessBlocks(input);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').cost, 70); assert.equal(b(r, 'DRAXTON_RECURRENTE').knownCost, 30);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').margin, 20); assert.equal(r.selected.total.personal, 10.01);
  input.draxtonMonthlyCostsByMonth!['2026-11'] = { ...input.draxtonMonthlyCostsByMonth!['2026-11'], cost: 70, includesInternetDraxton: true };
  assert.equal(b(buildBusinessBlocks(input), 'DRAXTON_RECURRENTE').cost, 70);
  assert.equal(b(r, 'IO_TELECOM').cost, 400); assertAdditive(r);
  assert.notEqual(JSON.stringify(input), before);
});

test('referencia no cero del mismo mes soporta estimación razonable; no se arrastra diciembre a noviembre', () => {
  const input = fixture(); input.report.monthly[0].products[0] = product('Microsoft / Ubunet', 1000, 0, { pendingCost: true });
  input.comparisonProductsByMonth = { '2026-11': [product('Microsoft / Ubunet', 1000, 12)] };
  const r = buildBusinessBlocks(input); assert.equal(b(r, 'IO_TELECOM').cost, 12); assert.equal(b(r, 'IO_TELECOM').status, 'ESTIMADO');
  assert.equal(b(r, 'IO_TELECOM').knownCost, 0); assert.equal(b(r, 'IO_TELECOM').costCoverageComplete, false);
  input.comparisonProductsByMonth = { '2026-12': [product('Microsoft / Ubunet', 1000, 12)] };
  const missing = buildBusinessBlocks(input); assert.equal(b(missing, 'IO_TELECOM').cost, null); assert.equal(b(missing, 'IO_TELECOM').margin, null);
  assertAdditive(r); assertAdditive(missing);
});

test('serie AF/F26/HTSP reclasificada Mayorista reemplaza su producto íntegro antes de mover la factura', () => {
  for (const [series, name] of [['F2600001', 'Comisiones Xfera'], ['AF/', 'Comisiones Aire'], ['HTSP', 'Hotspot']]) {
    const input = fixture({ sales: [sale(1, { idCliente: 1969, series })] });
    input.report.monthly[0].products.push(product(name, 100, 0));
    const r = buildBusinessBlocks(input);
    assert.equal(b(r, 'IO_TELECOM').income, 1000); assert.equal(b(r, 'MAYORISTA').income, 100);
    assert.equal(r.selected.total.income, 1210); assert.equal(r.selected.total.cost, 562);
    assert.equal(r.selected.reconciliation.unresolvedSubsetIncome, 0); assertAdditive(r);
  }
});

test('identidades de línea duplicadas, entrada doble y FK excesiva no fabrican intersección', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })] }); fullLines(input);
  input.analyticalLinesByMonth!['2026-11'][1].lineId = 'l1';
  assert.throws(() => buildBusinessBlocks(input), /ANALYTICAL_LINE_INVALID/);
  fullLines(input); input.analyticalSalesByMonth = { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 100, oneOff: false }] };
  assert.throws(() => buildBusinessBlocks(input), /DUPLICATE_ANALYTICAL_SOURCE/);
  delete input.analyticalLinesByMonth;
  input.analyticalSalesByMonth!['2026-11'][0].income = 101;
  assert.throws(() => buildBusinessBlocks(input), /ANALYTICAL_INTERSECTION_INVALID/);
});

test('YTD mantiene mensualidades y diciembre sin usar costes individuales ni otra bolsa', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 }), sale(2, { date: '2026-12-01', base: '20' })] });
  const nov = input.report.monthly[0];
  input.report.period = '2026-12'; input.report.monthly.push({ ...nov, month: '2026-12', products: nov.products.map((p: any) => ({ ...p })) });
  input.contractsByMonth['2026-12'] = input.contractsByMonth['2026-11']; input.draxtonMetricsByMonth!['2026-12'] = { income: 90, cost: 80 };
  input.report.privatePayroll = { employeeId: 'PRIVATE-STAFF', monthlyCost: 999 };
  const r = buildBusinessBlocks(input); assert.equal(r.ytd.total.personal, 20.02);
  assert.equal(r.ytd.total.income, 2220); assert.equal(r.ytd.total.cost, 950);
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE-STAFF|employeeId|monthlyCost/); assertAdditive(r);
});


test('PUBLICABLE: el libro único incluye MAYORISTA ingreso/coste 92% una vez, sin neutralización en puente', () => {
  const input = fixture({ incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [sale(1, { idCliente: 1969 }), sale(2, { base: '25' }), sale(3, { series: 'DRAX', base: '90' }), sale(4, { series: 'CLL', base: '1000' })] });
  const before = JSON.stringify(input), r = buildBusinessBlocks(input);
  assert.equal(r.selected.total.income, 1215); assert.equal(b(r, 'MAYORISTA').income, 100);
  assert.equal(b(r, 'MAYORISTA').cost, 92); assert.equal(b(r, 'IO_TELECOM').income, 980);
  // INST 25 + IT 20 retain income/weight, but pending costs do not create profit.
  assert.equal(r.selected.total.marginIncome, 1170); assert.equal(r.selected.total.excludedMarginIncome, 45);
  assert.equal(r.selected.total.cost, 562); assert.equal(r.selected.total.margin, 608);
  assert.equal(r.selected.total.afterPersonal, 597.99); assert.equal(r.selected.total.personal, 10.01);
  assert.equal(r.selected.bridge!.income, 0); assert.equal(r.selected.bridge!.cost, 0);
  assert.equal(r.selected.reconciliation.totalBasis, 'INVOICE_LEDGER_PROVISIONAL');
  assert.equal(r.selected.reconciliation.unresolvedSubsetCost, 0);
  assert.equal(b(r, 'INSTALACIONES_PROYECTOS').cost, null); assert.equal(b(r, 'IT_EXTERNO').cost, null);
  assert.equal(JSON.stringify(input), before); assertAdditive(r);
});

test('PUBLICABLE: referencia noviembre particiona libro, no añade 299 ni rellena factura excluida', () => {
  const input = fixture({ incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [sale(1, { base: '1123.07' }), sale(2, { series: 'DRAX', base: '31525.53' }), sale(3, { series: 'CLL', base: '29410.55' })], bookCoverageByMonth: { '2026-11': { complete: false, count: 3 } } });
  input.report.monthly[0].products = [product('Red propia', 28814.14, 17970.16), product('Draxton telecomunicaciones', 50, 25), product('Servicios IT', 31901.01, null)];
  input.contractsByMonth['2026-11'] = [{ product: 'Servicios IT', contractCode: 'd1', ggccId: 'd1', income: 31475.53 }, { product: 'Servicios IT', contractCode: '2585', income: 425.48, cost: null, pendingCost: true }];
  input.draxtonMetricsByMonth!['2026-11'] = { income: 31525.53, cost: 22587.82 };
  const r = buildBusinessBlocks(input);
  assert.equal(r.selected.total.income, 62059.15); assert.equal(b(r, 'IO_TELECOM').income, 28985.07);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').income, 31525.53); assert.equal(b(r, 'INSTALACIONES_PROYECTOS').income, 1123.07);
  assert.equal(b(r, 'MAYORISTA').income, 0); assert.equal(b(r, 'MAYORISTA').cost, 0);
  assert.equal(b(r, 'MAYORISTA').incomeCoverageComplete, false); assert.equal(b(r, 'MAYORISTA').provisional, true);
  assert.match(b(r, 'MAYORISTA').notes.join(' '), /0 observado\/provisional/); assert.equal(r.selected.total.cost, 40557.98);
  assert.equal(r.selected.total.status, 'ESTIMADO'); assert.equal(r.selected.total.incomeCoverageComplete, false);
  assert.match(r.selected.total.notes.join(' '), /no confirmado completo/); assertAdditive(r);
});

test('PUBLICABLE: serie, no suma de importe parecido, identifica Draxton y abonos conservan signo', () => {
  const input = fixture({ incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [sale(1, { idCliente: 1969, base: '-100' }), sale(2, { series: 'DRAX', base: '80' }), sale(3, { series: 'CLL', base: '1000' })] });
  const r = buildBusinessBlocks(input);
  assert.equal(r.selected.total.income, 980); assert.equal(b(r, 'DRAXTON_RECURRENTE').income, 80);
  assert.equal(b(r, 'MAYORISTA').cost, -92); assert.equal(r.selected.total.cost, 378);
  assert.equal(b(r, 'IO_TELECOM').income, 980); assert.equal(r.selected.bridge!.cost, 0); assertAdditive(r);
});

test('PUBLICABLE: compra ya incluida en IO se sustituye por coste único Mayorista sin requerir intersección 299', () => {
  const input = fixture({ incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [sale(1, { idCliente: 1969 }), sale(2, { series: 'CLL', base: '1000' })],
    purchases: [{ id: 'p1', provider: 'Arrow', base: '90', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA' }],
    links: [{ id: 'l1', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] });
  input.report.monthly[0].products[0] = product('Red propia', 1000, 400, { sources: [{ sourceId: 'p1', status: 'REAL', amount: 400 }] });
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'IO_TELECOM').cost, 310); assert.equal(b(r, 'MAYORISTA').cost, 92);
  assert.equal(r.selected.total.cost, 472); assert.equal(r.selected.total.knownCost! + r.selected.total.estimatedCost!, 472);
  assert.equal(r.selected.bridge!.cost, 0); assertAdditive(r);
});

test('PUBLICABLE: YTD suma meses de libro único y costes elegidos sin reintroducir devengo/puntual', () => {
  const input = fixture({ incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [sale(1, { idCliente: 1969 }), sale(2, { series: 'CLL', base: '1000' }), sale(3, { date: '2026-12-01', idCliente: 1969, base: '50' }), sale(4, { date: '2026-12-01', series: 'CLL', base: '900' })] });
  const nov = input.report.monthly[0];
  input.report.period = '2026-12'; input.report.monthly.push({ ...nov, month: '2026-12', products: nov.products.map((p: any) => ({ ...p, incomeOneOff: p.product === 'Red propia' ? 30 : 0 })) });
  input.contractsByMonth['2026-12'] = input.contractsByMonth['2026-11']; input.draxtonMetricsByMonth!['2026-12'] = { income: 90, cost: 80 };
  const r = buildBusinessBlocks(input);
  assert.equal(r.ytd.total.income, 1100); assert.equal(r.ytd.total.cost, r.months[0].total.cost); assert.equal(r.ytd.total.personal, 10.01);
  assert.equal(r.ytd.reconciliation.totalBasis, 'INVOICE_LEDGER_PROVISIONAL'); assert.equal(r.ytd.bridge!.income, 0);
  assert.equal(r.ytd.blocks.find(b => b.id === 'MAYORISTA')!.cost, 92); assertAdditive(r);
});


test('PUBLICABLE: sin universo mensual observado y sin censo íntegro no hay cero de ingresos inventado', () => {
  const r = buildBusinessBlocks(fixture({ incomeBasis: 'INVOICE_LEDGER_PROVISIONAL' }));
  assert.equal(r.selected.total.income, null); assert.equal(r.ytd.total.income, null);
  assert.equal(r.selected.total.margin, null); assert.equal(b(r, 'IO_TELECOM').income, null);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').income, null);
  assert.equal(r.selected.reconciliation.ledgerBasisIncome, null);
  assert.equal(r.selected.total.personal, 10.01);
});

test('PUBLICABLE: reparto IO/Draxton desconocido no inventa personal pendiente a Mayorista ni INST', () => {
  const input = fixture({ incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [sale(1, { idCliente: 1969 }), sale(2), sale(3, { series: 'CLL', base: '1000' })] });
  input.report.monthly[0].imputaciones.blockPools = null;
  const r = buildBusinessBlocks(input), wholesale = b(r, 'MAYORISTA');
  assert.equal(wholesale.personal, 0); assert.equal(wholesale.margin, 8); assert.equal(wholesale.afterPersonal, 8);
  assert.equal(r.ytd.blocks.find(x => x.id === 'MAYORISTA')!.afterPersonal, 8);
  assert.equal(b(r, 'INSTALACIONES_PROYECTOS').personal, 0); assert.equal(b(r, 'INSTALACIONES_PROYECTOS').margin, null);
  assert.equal(b(r, 'IO_TELECOM').personal, null); assert.equal(b(r, 'DRAXTON_RECURRENTE').personal, null);
  assert.equal(r.selected.total.personal, 10.01); assert.equal(r.selected.total.afterPersonal, r.selected.total.margin! - 10.01);
  assertAdditive(r);
});
