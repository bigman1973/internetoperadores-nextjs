import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessBlocks, type BusinessBlocksInput, type BusinessMetric, type BusinessPeriod, type NativeSale } from '../lib/rentabilidad/bloques';

// Offline, synthetic aggregates only: no DB/API/env, persistence, private staff or credentials.
const product = (product: string, income: number, cost: number | null, extra: any = {}) => ({ product, income, cost, estimatedCost: 0, incomeOneOff: 0, ...extra });
const sale = (id: number, patch: Partial<NativeSale> = {}): NativeSale => ({
  id: `factura:${id}`, nativeId: id, issuedId: `e${id}`, number: `SYNTH/${id}`, series: 'CLL',
  date: '2026-11-05', clientName: 'SYNTHETIC', idCliente: null, total: '121', base: '100', ...patch,
});
const monthly = (month: string) => ({ month,
  products: [product('Red propia', 1000, 400), product('Draxton telecomunicaciones', 50, 25), product('Servicios IT', 60, null)],
  imputaciones: { totals: { poolCents: '1001' }, blockPools: { ioTelecomCents: '801', draxtonGroupCents: '200' } },
});
const fixture = (patch: Partial<BusinessBlocksInput> = {}): BusinessBlocksInput => ({
  incomeBasis: 'INVOICE_LEDGER_PROVISIONAL',
  report: { period: '2026-11', mode: 'real', monthly: [monthly('2026-11')] },
  sales: [sale(1, { base: '1000' }), sale(2, { series: 'DRAX', base: '90' }),
    sale(3, { series: 'INST', base: '100' }), sale(4, { idCliente: 1969, base: '100' })],
  purchases: [], links: [], draxtonIds: ['d1'],
  contractsByMonth: { '2026-11': [{ product: 'Servicios IT', contractCode: 'd1', ggccId: 'd1', income: 40 },
    { product: 'Servicios IT', contractCode: '2585', income: 20, cost: null, pendingCost: true }] },
  draxtonMetricsByMonth: { '2026-11': { income: 90, cost: 70 } },
  source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 4, bookDateMax: '2026-11-05', relationshipCount: 0 },
  ...patch,
});
const block = (period: BusinessPeriod, id: string) => period.blocks.find(b => b.id === id)!;
const cents = (value: number | null) => value === null ? null : Math.round(value * 100);
const sumCents = (values: (number | null)[]) => values.some(v => v !== null)
  ? values.reduce<number>((n, v) => n + (cents(v) ?? 0), 0) : null;
const pct = (margin: number, income: number) => Math.round(10000 * margin / income) / 100;
const summedFields = ['income', 'cost', 'margin', 'personal', 'afterPersonal', 'marginIncome', 'excludedMarginIncome'] as const;
function assertMonthlySum(result: ReturnType<typeof buildBusinessBlocks>) {
  const months = result.months.filter(m => m.month! <= result.period && m.periodState?.state !== 'ABIERTO');
  const assertRow = (ytd: BusinessMetric, rows: BusinessMetric[]) => {
    for (const field of summedFields) assert.equal(cents(ytd[field]), sumCents(rows.map(r => r[field])), `${ytd.id}.${field} must sum monthly results`);
    assert.equal(cents(ytd.knownCost), sumCents(rows.map(r => r.knownCost)));
    assert.equal(cents(ytd.estimatedCost), sumCents(rows.map(r => r.estimatedCost)));
  };
  assertRow(result.ytd.total, months.map(m => m.total));
  assertRow(result.ytd.unclassified, months.map(m => m.unclassified));
  result.ytd.blocks.forEach((b, i) => assertRow(b, months.map(m => m.blocks[i])));
}
function assertPrudent(period: BusinessPeriod) {
  if (period.periodState?.state === 'ABIERTO') { assert.equal(period.total.margin,null); assert.equal(period.total.afterPersonal,null); return; }
  const rows = [...period.blocks, period.unclassified];
  const included = rows.filter(b => b.income !== null && b.cost !== null && b.margin !== null);
  const excluded = rows.filter(b => !included.includes(b));
  assert.equal(cents(period.total.margin), sumCents(included.map(b => b.margin)) ?? 0);
  assert.equal(cents(period.total.cost), sumCents(included.map(b => b.cost)) ?? 0);
  assert.equal(cents(period.total.marginIncome), sumCents(included.map(b => b.income)) ?? 0);
  assert.equal(cents(period.total.excludedMarginIncome), sumCents(excluded.map(b => b.income)) ?? 0);
  assert.equal(cents(period.total.income), sumCents(rows.map(b => b.income)));
  assert.equal(cents(period.total.income), cents(period.total.marginIncome)! + cents(period.total.excludedMarginIncome)!);
  assert.equal(period.total.afterPersonal, (cents(period.total.margin)! - cents(period.total.personal)!) / 100);
}

test('PUBLIC PRUDENTE: ingreso pendiente positivo y abono conservan ingreso/pesos pero no son beneficio', () => {
  for (const signed of ['100', '-100']) {
    const input = fixture(); input.sales[2].base = signed;
    const before = JSON.stringify(input), result = buildBusinessBlocks(input), period = result.selected;
    const inst = block(period, 'INSTALACIONES_PROYECTOS'), it = block(period, 'IT_EXTERNO');
    assert.equal(period.total.income, input.sales.reduce((n, s) => n + Number(s.base), 0));
    assert.equal(inst.income, Number(signed)); assert.equal(inst.cost, null); assert.equal(inst.margin, null);
    assert.equal(inst.weightPct, pct(Number(signed), period.total.income!));
    assert.equal(inst.marginIncome, 0); assert.equal(inst.excludedMarginIncome, Number(signed));
    assert.equal(it.marginIncome, 0); assert.equal(it.excludedMarginIncome, 20);
    assert.equal(period.total.excludedMarginIncome, Number(signed) + 20);
    assert.equal(period.total.margin, (980 - 400) + (90 - 70) + (100 - 92));
    assert.equal(period.total.cost, 400 + 70 + 92);
    assert.equal(period.total.marginIncome, 980 + 90 + 100);
    assert.equal(period.total.marginPct, pct(period.total.margin!, period.total.marginIncome!));
    assert.notEqual(period.total.marginPct, pct(period.total.margin!, period.total.income!));
    assert.equal(period.total.afterPersonalMarginPct, pct(period.total.afterPersonal!, period.total.marginIncome!));
    assert.deepEqual(period.total.excludedMarginBlocks?.map(b => b.id), ['INSTALACIONES_PROYECTOS', 'IT_EXTERNO']);
    assert.match(period.total.notes.join(' '), /Base del porcentaje: marginIncome, NO el ingreso total/);
    assert.equal(period.bridge!.margin, 0); assert.equal(JSON.stringify(input), before);
    assertPrudent(period); assertMonthlySum(result);
  }
});

test('PUBLIC PRUDENTE: un bloque parcialmente costeado sigue excluido, sin deducir su fragmento del margen incluido', () => {
  for (const sign of [1, -1]) {
    const input = fixture(); input.sales[2].base = String(sign * 100);
    input.purchases = [{ id: 'p1', provider: 'Proveedor sintético', base: String(sign * 37.25), state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA' }];
    input.links = [{ id: 'l1', purchaseId: 'p1', issuedId: 'e3', percentage: 100 }];
    const result = buildBusinessBlocks(input), inst = block(result.selected, 'INSTALACIONES_PROYECTOS');
    assert.equal(inst.knownCost, sign * 37.25); assert.equal(inst.cost, null); assert.equal(inst.margin, null);
    assert.equal(result.documents.find(d => d.id === 'factura:3')!.knownCost, sign * 37.25);
    assert.equal(result.selected.total.cost, 400 + 70 + 92);
    assert.equal(result.selected.total.knownCost, 0);
    assert.equal(result.selected.total.margin, (980 - 400) + (90 - 70) + (100 - 92));
    assertPrudent(result.selected); assertMonthlySum(result);
  }
});

test('PUBLIC PRUDENTE: completar coste pendiente reincorpora exactamente ingreso, coste y margen del bloque', () => {
  const input = fixture(), pending = buildBusinessBlocks(input);
  input.contractsByMonth['2026-11'][1] = { ...input.contractsByMonth['2026-11'][1], cost: 5, pendingCost: false };
  const complete = buildBusinessBlocks(input), it = block(complete.selected, 'IT_EXTERNO');
  assert.equal(complete.selected.total.income, pending.selected.total.income);
  assert.equal(it.income, 20); assert.equal(it.cost, 5); assert.equal(it.margin, 20 - 5);
  assert.equal(it.marginIncome, 20); assert.equal(it.excludedMarginIncome, 0);
  assert.equal(complete.selected.total.marginIncome, pending.selected.total.marginIncome! + 20);
  assert.equal(complete.selected.total.excludedMarginIncome, pending.selected.total.excludedMarginIncome! - 20);
  assert.equal(complete.selected.total.cost, pending.selected.total.cost! + 5);
  assert.equal(complete.selected.total.margin, pending.selected.total.margin! + 20 - 5);
  assert.equal(complete.selected.total.afterPersonal, pending.selected.total.afterPersonal! + 20 - 5);
  assert.deepEqual(complete.selected.total.excludedMarginBlocks?.map(b => b.id), ['INSTALACIONES_PROYECTOS']);
  assertPrudent(complete.selected); assertMonthlySum(complete);
});

test('PUBLIC PRUDENTE: coste IO numérico de referencia razonable permanece incluido aunque cobertura sea provisional', () => {
  const input = fixture();
  input.report.monthly[0].products.push(product('Coste aún sin detalle', 0, null, { pendingCost: true }));
  const result = buildBusinessBlocks(input), io = block(result.selected, 'IO_TELECOM');
  assert.equal(io.cost, 400); assert.equal(io.costCoverageComplete, false);
  assert.equal(io.status, 'ESTIMADO'); assert.equal(io.marginIncome, io.income);
  assert.equal(result.selected.total.marginIncome, 980 + 90 + 100);
  assertPrudent(result.selected);
});

test('PUBLIC PRUDENTE: YTD suma meses firmados y bases mensuales aunque un bloque pase de pendiente a completo', () => {
  const input = fixture(), firstMonth = input.report.monthly[0];
  input.report.period = '2026-12'; input.report.monthly.push(monthly('2026-12'));
  input.sales.push(...[sale(11, { date: '2026-12-05', base: '-1000' }), sale(12, { date: '2026-12-05', series: 'DRAX', base: '-90' }),
    sale(13, { date: '2026-12-05', series: 'INST', base: '-40' }), sale(14, { date: '2026-12-05', idCliente: 1969, base: '-100' })]);
  input.contractsByMonth['2026-12'] = input.contractsByMonth['2026-11'].map((c: any) => ({ ...c, ...(c.contractCode === '2585' ? { cost: 5, pendingCost: false } : {}) }));
  input.draxtonMetricsByMonth!['2026-12'] = { income: 90, cost: 70 };
  assert.equal(firstMonth.month, '2026-11');
  const result = buildBusinessBlocks(input);
  for (const period of result.months) assertPrudent(period);
  assertMonthlySum(result);
  const expectedMargin = result.months.filter(m => m.periodState?.state !== 'ABIERTO').reduce((n, m) => n + cents(m.total.margin)!, 0) / 100;
  assert.equal(result.ytd.total.margin, expectedMargin);
  assert.notEqual(result.ytd.total.margin, result.ytd.total.income! - result.ytd.total.cost!);
  assert.equal(result.ytd.total.marginPct, pct(result.ytd.total.margin!, result.ytd.total.marginIncome!));
  assert.equal(result.ytd.total.afterPersonalMarginPct, pct(result.ytd.total.afterPersonal!, result.ytd.total.marginIncome!));
  assert.equal(result.ytd.total.margin!, result.months[0].total.margin!); // Signed refunds/losses need not grow YTD.
  assert.equal(result.ytd.total.excludedMarginBlocks?.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.income, 100);
  assert.equal(result.ytd.total.excludedMarginBlocks?.find(b => b.id === 'IT_EXTERNO')!.income, 20);
});

test('PUBLIC PRUDENTE: sin universo mensual no inventa ingresos ni márgenes y YTD conserva meses observados', () => {
  const input = fixture(); input.report.period = '2026-12'; input.report.monthly.push(monthly('2026-12'));
  const result = buildBusinessBlocks(input), missing = result.selected;
  for (const field of ['income', 'cost', 'margin', 'afterPersonal', 'marginIncome', 'excludedMarginIncome'] as const) {
    assert.equal(missing.total[field], null, field);
    assert.equal(result.ytd.total[field], result.months[0].total[field], `YTD.${field}`);
  }
  assert.equal(missing.total.personal, 10.01);
  assert.equal(result.ytd.total.personal, 10.01);
  assertMonthlySum(result);
  const allMissing = buildBusinessBlocks(fixture({ sales: [] }));
  assert.equal(allMissing.ytd.total.income, null); assert.equal(allMissing.ytd.total.margin, null);
  assert.equal(allMissing.ytd.total.marginIncome, null); assert.equal(allMissing.ytd.total.excludedMarginIncome, null);
});

test('PUBLIC PRUDENTE: bolsa pública estimada se aplica en los doce meses de 2026 una vez, sin hardcodear su importe', () => {
  const input = fixture(), months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  input.report.period = '2026-12'; input.report.monthly = months.map(monthly);
  input.sales = months.flatMap((month, i) => [sale(i * 10 + 1, { date: `${month}-05`, base: '1000' }), sale(i * 10 + 2, { date: `${month}-05`, series: 'DRAX', base: '90' })]);
  input.contractsByMonth = Object.fromEntries(months.map(month => [month, fixture().contractsByMonth['2026-11']]));
  input.draxtonMetricsByMonth = Object.fromEntries(months.map(month => [month, { income: 90, cost: 70 }]));
  input.publicPersonalByMonth = Object.fromEntries(months.map(month => [month, {
    poolCents: '12345', ioTelecomCents: '6172', draxtonGroupCents: '6173', estimated: true as const, basis: 'SYNTHETIC public aggregate / 12 months',
  }]));
  const before = JSON.stringify(input), result = buildBusinessBlocks(input);
  for (const period of result.months) {
    assert.equal(period.total.personal, 123.45); assert.equal(period.total.personalEstimated, true);
    assert.equal(block(period, 'IO_TELECOM').personal, 61.72); assert.equal(block(period, 'DRAXTON_RECURRENTE').personal, 61.73);
    assert.equal(block(period, 'IO_TELECOM').personalEstimated, true); assert.equal(block(period, 'DRAXTON_RECURRENTE').personalEstimated, true);
    for (const id of ['INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA']) assert.equal(block(period, id).personal, 0);
    assert.equal(period.unclassified.personal, 0); assert.equal(period.bridge!.personal, 0);
    assert.match(period.total.notes.join(' '), /SYNTHETIC public aggregate \/ 12 months/);
    assertPrudent(period);
  }
  assert.equal(result.ytd.total.personal, 11 * 123.45); assert.equal(result.ytd.total.personalEstimated, true);
  assert.equal(result.ytd.blocks.find(b => b.id === 'IO_TELECOM')!.personalEstimated, true);
  assert.equal(result.ytd.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!.personalEstimated, true);
  assertMonthlySum(result); assert.equal(JSON.stringify(input), before);
});

test('PUBLIC PRUDENTE: sin override se conserva bolsa fuente; fuera de ámbito personal cero incluso si reparto está pendiente', () => {
  const input = fixture(); input.report.monthly[0].imputaciones.blockPools = null;
  const result = buildBusinessBlocks(input);
  assert.equal(result.selected.total.personal, 10.01); assert.notEqual(result.selected.total.personalEstimated, true);
  assert.equal(block(result.selected, 'IO_TELECOM').personal, null); assert.equal(block(result.selected, 'DRAXTON_RECURRENTE').personal, null);
  for (const id of ['INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA']) assert.equal(block(result.selected, id).personal, 0);
  assert.equal(result.selected.unclassified.personal, 0);
  assert.equal(result.selected.total.afterPersonal, (cents(result.selected.total.margin)! - 1001) / 100);
});

test('PUBLIC PRUDENTE: no hay porcentaje cuando la base incluida neta es cero, sin esconder abonos excluidos', () => {
  const input = fixture(); input.sales[0].base = '-170';
  const result = buildBusinessBlocks(input);
  assert.equal(result.selected.total.marginIncome, 0);
  assert.equal(result.selected.total.income, 100 + 20);
  assert.equal(result.selected.total.marginPct, null); assert.equal(result.ytd.total.marginPct, null);
  assert.equal(result.selected.total.afterPersonalMarginPct, null); assert.equal(result.ytd.total.afterPersonalMarginPct, null);
  assertPrudent(result.selected); assertMonthlySum(result);
});

test('PUBLIC PRUDENTE: evidencia puntual genérica conserva subgrupo/nota, no entra en DRAX recurrente ni duplica el libro', () => {
  const input = fixture();
  const evidence = { subgroup: 'No recurrente sintético · detalle pendiente', note: 'Clasificación PROVISIONAL por revisión sintética; detalle y periodo no acreditados.' };
  input.sales.push(sale(99, { series: 'DRAX', base: '123.45', oneOffEvidence: evidence }));
  const result = buildBusinessBlocks(input), doc = result.documents.find(d => d.id === 'factura:99')!;
  assert.equal(doc.block, 'INSTALACIONES_PROYECTOS'); assert.equal(doc.subgroup, evidence.subgroup);
  assert.ok(doc.notes.includes(evidence.note)); assert.equal(doc.cost, null); assert.equal(doc.margin, null);
  assert.equal(block(result.selected, 'DRAXTON_RECURRENTE').income, 90);
  assert.equal(block(result.selected, 'INSTALACIONES_PROYECTOS').income, (10000 + 12345) / 100);
  assert.equal(result.selected.total.income, input.sales.reduce((n, s) => n + Number(s.base), 0));
  assert.equal(result.selected.total.excludedMarginIncome, (10000 + 12345 + 2000) / 100);
  assert.equal(result.selected.total.margin, buildBusinessBlocks(fixture()).selected.total.margin);
  assertPrudent(result.selected); assertMonthlySum(result);
});

test('LEGADO: nuevos overrides públicos y evidencia no recurrente no alteran resultados fuera del modo libro', () => {
  const input = fixture({ incomeBasis: undefined }), before = buildBusinessBlocks(input);
  input.publicPersonalByMonth = { '2026-11': { poolCents: '12345', ioTelecomCents: '6172', draxtonGroupCents: '6173', estimated: true, basis: 'SYNTHETIC' } };
  input.sales[1].oneOffEvidence = { subgroup: 'SYNTHETIC', note: 'SYNTHETIC' };
  const after = buildBusinessBlocks(input);
  assert.deepEqual(after, before);
  assert.equal(after.selected.total.personal, 10.01); assert.equal(after.selected.total.marginIncome, null);
});
