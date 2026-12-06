import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessBlocks, BUSINESS_INSTALLATION_SUBGROUP_LABELS, type BusinessBlocksInput, type BusinessInstallationSubgroup, type BusinessPeriod, type NativeSale } from '../lib/rentabilidad/bloques';
import { assertBusinessBlocksSelect, readBusinessBlocksSource } from '../lib/rentabilidad/bloques-reader';
import { reviewedDraxtonOneOff } from '../lib/rentabilidad/bloques-public-year';
import { assertRentabilidadSqlPrivacy } from './rentabilidad-sql-privacy-test-helper';

// Entirely offline/synthetic. No DB/API/env, connection, material overlay or private people data.
const sale = (id: number, patch: Partial<NativeSale> = {}): NativeSale => ({
  id: `factura:${id}`, nativeId: id, issuedId: `e${id}`, number: `INST26/${id}`, series: 'INST',
  date: '2026-11-05', clientName: 'Cliente sintético', idCliente: null, total: '121', base: '100', ...patch,
});
const monthly = (month: string) => ({ month, products: [
  { product: 'Red propia', income: 1000, cost: 400, estimatedCost: 0, incomeOneOff: 0 },
  { product: 'Draxton telecomunicaciones', income: 50, cost: 25, estimatedCost: 0, incomeOneOff: 0 },
], imputaciones: { totals: { poolCents: '1001' }, blockPools: { ioTelecomCents: '801', draxtonGroupCents: '200' } } });
const fixture = (patch: Partial<BusinessBlocksInput> = {}): BusinessBlocksInput => ({
  incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', report: { period: '2026-11', mode: 'real', monthly: [monthly('2026-11')] },
  sales: [sale(1, { number: 'CLL26/1', series: 'CLL', base: '1000' }), sale(2, { number: 'DRAX26/2', series: 'DRAX', base: '50' }),
    sale(3, { idCliente: 900, clientName: 'Nombre de emisión distinto' }), sale(4, { base: '200' })],
  purchases: [], links: [], draxtonIds: [], contractsByMonth: {},
  draxtonCompanies: [{ id: 'society-1', idCliente: 900, name: 'Sociedad acreditada sintética, S.L.' }],
  source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 4, bookDateMax: '2026-11-05', relationshipCount: 0 },
  ...patch,
});
const installations = (period: BusinessPeriod) => period.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!;
const subgroup = (period: BusinessPeriod, id: BusinessInstallationSubgroup['id']) => installations(period).installationSubgroups!.find(g => g.id === id)!;
const amounts = ['income', 'cost', 'knownCost', 'estimatedCost', 'margin', 'personal', 'afterPersonal', 'marginIncome', 'excludedMarginIncome'] as const;
const cents = (value: number | null) => value === null ? null : Math.round(value * 100);
const strictSum = (values: (number | null)[]) => values.some(v => v === null) ? null : values.reduce<number>((n, v) => n + cents(v)!, 0);
const monthlySum = (values: (number | null)[]) => values.some(v => v !== null) ? values.reduce<number>((n, v) => n + (cents(v) ?? 0), 0) : null;
const percent = (income: number, denominator: number) => Math.round(10000 * income / denominator) / 100 || 0;
function assertPartition(period: BusinessPeriod, accumulated = false) {
  const block = installations(period), groups = block.installationSubgroups!;
  assert.deepEqual(groups.map(g => g.id), ['INSTALACIONES_DRAXTON', 'INSTALACIONES_RESTO']);
  assert.deepEqual(groups.map(g => g.label), ['Instalaciones Draxton', 'Instalaciones resto de clientes']);
  for (const field of amounts) assert.equal(cents(block[field]), (accumulated ? monthlySum : strictSum)(groups.map(g => g[field])), `${period.month ?? 'YTD'} ${field}`);
  assert.deepEqual(groups.flatMap(g => g.documents).sort(), [...block.documents!].sort());
  assert.equal(new Set(groups.flatMap(g => g.documents)).size, block.documents!.length);
  for (const g of groups) {
    assert.equal(g.weightPct, !period.total.income || g.income === null ? null : percent(g.income, period.total.income));
    assert.equal(g.weightInBlockPct, !block.income || g.income === null ? null : percent(g.income, block.income));
    assert.equal(g.personal, 0);
  }
}
function numericProjection(result: ReturnType<typeof buildBusinessBlocks>) {
  return [...result.months, result.ytd].map(period => ({
    total: period.total, reconciliation: period.reconciliation,
    blocks: period.blocks.map(({ installationSubgroups, ...row }) => row), unclassified: period.unclassified, bridge: period.bridge,
  }));
}

test('DTO exacto, partición mensual/YTD firmada, sin segunda bolsa ni beneficio por coste pendiente', () => {
  const input = fixture(), before = JSON.stringify(input), result = buildBusinessBlocks(input);
  assert.deepEqual(BUSINESS_INSTALLATION_SUBGROUP_LABELS, { INSTALACIONES_DRAXTON: 'Instalaciones Draxton', INSTALACIONES_RESTO: 'Instalaciones resto de clientes' });
  assertPartition(result.selected); assertPartition(result.ytd, true);
  assert.equal(subgroup(result.selected, 'INSTALACIONES_DRAXTON').income, 100);
  assert.equal(subgroup(result.selected, 'INSTALACIONES_RESTO').income, 200);
  for (const g of installations(result.selected).installationSubgroups!) {
    assert.equal(g.cost, null); assert.equal(g.margin, null); assert.equal(g.afterPersonal, null);
    assert.equal(g.marginIncome, 0); assert.equal(g.excludedMarginIncome, g.income);
    assert.equal(g.status, 'PENDIENTE'); assert.equal(g.costStatus, 'PENDIENTE');
  }
  assert.equal(result.selected.total.personal, 10.01);
  assert.equal(result.selected.total.margin, 1000 - 400); // Draxton has no complete/estimated aggregate here.
  assert.equal(JSON.stringify(input), before);
  assert.equal(result.documents.find(d => d.id === 'factura:3')!.installationSubgroupId, 'INSTALACIONES_DRAXTON');
  assert.ok(result.selected.blocks.filter(b => b.id !== 'INSTALACIONES_PROYECTOS').every(b => !b.installationSubgroups));
});

test('cualquier sociedad del censo por ID ISP; aliases exactos normalizados, nunca contains/serie/contrato GGCC', () => {
  const input = fixture({ sales: [
    sale(1, { idCliente: 900, clientName: 'Emisión sin alias' }),
    sale(2, { clientName: '  SOCIEDAD   ACREDITADA SINTÉTICA, S.L.  ' }),
    sale(3, { clientName: 'DRAXTON POWERTRAIN & CHASSIS, S.L.' }),
    sale(4, { clientName: 'Distribuidor para Draxton' }),
    sale(5, { clientName: 'Sociedad acreditada sintética, S.L. auxiliar' }),
    sale(6, { clientName: 'DRAXTON POWERTRAIN & CHASSIS SL' }),
    sale(7, { series: 'DRAX', number: 'DRAX26/700', projectId: 'project-not-customer' }),
    sale(8, { idCliente: 901, clientName: 'Sociedad segunda', projectEvidence: true }),
  ], draxtonIds: ['902'], draxtonCompanies: [
    { id: 'society-1', idCliente: 900, name: 'Sociedad acreditada sintética, S.L.' },
    { id: 'society-2', idCliente: 901, name: 'Otro alias fiscal acreditado' },
  ] });
  const result = buildBusinessBlocks(input);
  for (const id of [1, 2, 3, 8]) assert.equal(result.documents.find(d => d.id === `factura:${id}`)!.installationSubgroupId, 'INSTALACIONES_DRAXTON');
  for (const id of [4, 5, 6, 7]) assert.equal(result.documents.find(d => d.id === `factura:${id}`)!.installationSubgroupId, 'INSTALACIONES_RESTO');
  assertPartition(result.selected);
});

test('cuotas DRAX no se mueven: sólo INST/proyectos/no recurrente; MAYORISTA precede y cuarentena no obtiene subgrupo', () => {
  const input = fixture({ sales: [
    sale(1, { series: 'DRAX', number: 'DRAX26/cuota', idCliente: 900 }),
    sale(2, { idCliente: 1969, clientName: 'DRAXTON POWERTRAIN & CHASSIS, S.L.', projectId: 'project' }),
    sale(3, { idCliente: 900, identityConflict: true }),
    sale(4, { idCliente: 900, projectMixed: true }),
    sale(5, { idCliente: 900, state: 'ANULADA' }),
    sale(6, { idCliente: 900, state: 'BORRADOR' }),
  ] });
  const result = buildBusinessBlocks(input);
  assert.ok(!result.documents.some(d => ['factura:1', 'factura:5', 'factura:6'].includes(d.id)));
  assert.equal(result.selected.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!.income, 100);
  assert.equal(result.documents.find(d => d.id === 'factura:2')!.block, 'MAYORISTA');
  assert.equal(result.documents.find(d => d.id === 'factura:2')!.cost, 92);
  assert.ok(result.documents.every(d => d.installationSubgroupId === undefined));
  assertPartition(result.selected);
});

test('DRAX26/71 conserva revisión exacta y detalle no recurrente; DRAX26/96 conserva Atxondo', () => {
  const reviewed = { isp_gestion_id: 53494, number: 'DRAX26/71', series: 'DRAX', date: '2026-08-15', base: '17600.00', total: '21296.00', client_name: 'DRAXTON POWERTRAIN & CHASSIS, S.L.' };
  const input = fixture({ report: { period: '2026-11', mode: 'real', monthly: ['2026-08', '2026-10', '2026-11'].map(monthly), references: [
    { key: 'draxton:billing:20261202:noviembre', enabled: true, schema: 'draxton-billing-supplement-20261202-v1', projects: [{ invoiceNumber: 'DRAX26/96', date: '2026-10-15', base: '4227.35' }] },
  ] }, sales: [
    sale(71, { number: reviewed.number, series: reviewed.series, date: reviewed.date, base: reviewed.base, total: reviewed.total, clientName: reviewed.client_name, oneOffEvidence: reviewedDraxtonOneOff(reviewed) }),
    sale(96, { number: 'DRAX26/96', series: 'DRAX', date: '2026-10-15', base: '4227.35' }),
    sale(97, { number: 'DRAX26/97', series: 'DRAX', date: '2026-10-15', base: '4227.35' }),
    sale(98, { number: 'DRAX26/cuota', series: 'DRAX', date: '2026-08-25', base: '300' }),
  ] });
  const result = buildBusinessBlocks(input), nonRecurring = result.documents.find(d => d.id === 'factura:71')!, atxondo = result.documents.find(d => d.id === 'factura:96')!;
  assert.equal(nonRecurring.installationSubgroupId, 'INSTALACIONES_DRAXTON');
  assert.equal(nonRecurring.subgroup, 'Draxton no recurrente · detalle pendiente');
  assert.ok(nonRecurring.notes.some(n => n.includes('No se acredita proyecto')));
  assert.equal(atxondo.installationSubgroupId, 'INSTALACIONES_DRAXTON'); assert.equal(atxondo.subgroup, 'Proyectos Draxton Atxondo');
  assert.ok(!result.documents.some(d => d.id === 'factura:97'));
  assert.equal(subgroup(result.ytd, 'INSTALACIONES_DRAXTON').income, 21827.35);
  assert.equal(result.months[0].blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!.income, 300);
  result.months.forEach(m => assertPartition(m)); assertPartition(result.ytd, true);
});

test('fragmentos documentales firmados son knownCost y no coste completo, estimación ni margen', () => {
  for (const sign of [1, -1]) {
    const input = fixture(); input.sales[2].base = String(sign * 100);
    input.purchases = [{ id: 'p', provider: 'Proveedor sintético', base: String(sign * 37.25), state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA' }];
    input.links = [{ id: 'l', purchaseId: 'p', issuedId: 'e3', percentage: 100 }];
    // Even an allocation with this flag cannot invent a NEW installation full-cost rule.
    input.sales[2].documentaryCostComplete = true;
    const result = buildBusinessBlocks(input), g = subgroup(result.selected, 'INSTALACIONES_DRAXTON');
    assert.equal(g.knownCost, sign * 37.25); assert.equal(g.cost, null); assert.equal(g.estimatedCost, null); assert.equal(g.margin, null);
    assert.equal(result.selected.total.margin, buildBusinessBlocks(fixture()).selected.total.margin);
    assert.equal(g.excludedMarginIncome, sign * 100); assertPartition(result.selected); assertPartition(result.ytd, true);
  }
});

test('costes inválidos y relación global sobre100 no aportan fragmentos al desglose', () => {
  const input = fixture(); input.purchases = [{ id: 'p', provider: 'Proveedor sintético', base: '20', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA' }];
  input.links = [{ id: 'l1', purchaseId: 'p', issuedId: 'e3', percentage: 60 }, { id: 'l2', purchaseId: 'p', issuedId: 'outside-year', percentage: 41 }];
  let result = buildBusinessBlocks(input);
  assert.equal(subgroup(result.selected, 'INSTALACIONES_DRAXTON').knownCost, 0);
  input.links = [{ id: 'l1', purchaseId: 'p', issuedId: 'e3', percentage: 100 }]; input.purchases[0].quality = 'REVISAR_LECTURA';
  result = buildBusinessBlocks(input); assert.equal(subgroup(result.selected, 'INSTALACIONES_DRAXTON').knownCost, 0);
});

test('dedup espejo nativo/emitida y números repetidos no duplican documentos ni ingreso', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 900 }), sale(2, { number: 'INST26/1', base: '-40' }),
    sale(3, { id: 'emitida:e1', nativeId: null, issuedId: 'e1', number: 'INST26/1', idCliente: 900 })] });
  const result = buildBusinessBlocks(input);
  assert.equal(result.documents.length, 2); assert.equal(installations(result.selected).income, 60); assertPartition(result.selected);
  assert.equal(subgroup(result.selected, 'INSTALACIONES_DRAXTON').income, 100);
  assert.equal(subgroup(result.selected, 'INSTALACIONES_RESTO').income, -40);
  assert.throws(() => buildBusinessBlocks(fixture({ sales: [sale(1), sale(1)] })), /DUPLICATE_SALE_ID/);
});

test('abonos y compensación neta cero no generan porcentajes infinitos o costes gratis', () => {
  const input = fixture({ sales: [sale(1, { base: '100', idCliente: 900 }), sale(2, { base: '-100' })] });
  const result = buildBusinessBlocks(input);
  assert.equal(installations(result.selected).income, 0);
  for (const g of installations(result.selected).installationSubgroups!) {
    assert.equal(g.weightPct, null); assert.equal(g.weightInBlockPct, null); assert.equal(g.cost, null); assert.equal(g.marginPct, null);
  }
  assertPartition(result.selected); assertPartition(result.ytd, true);
});

test('YTD con grupos alternantes no fabrica coste0 ni margen0 a partir de contrapartes vacías', () => {
  const input = fixture({ report: { period: '2026-11', mode: 'real', monthly: ['2026-01', '2026-08', '2026-11'].map(monthly) },
    sales: [sale(1, { date: '2026-01-05', idCliente: 900 }), sale(2, { date: '2026-08-05', base: '-40' }), sale(3, { date: '2026-11-05', idCliente: 900, base: '-10.01' })] });
  const result = buildBusinessBlocks(input);
  for (const m of result.months) { assertPartition(m); assert.ok(installations(m).installationSubgroups!.every(g => g.cost === null && g.margin === null)); }
  assertPartition(result.ytd, true);
  for (const field of amounts) for (const id of ['INSTALACIONES_DRAXTON', 'INSTALACIONES_RESTO'] as const) {
    assert.equal(cents(subgroup(result.ytd, id)[field]), monthlySum(result.months.map(m => subgroup(m, id)[field])), `YTD.${id}.${field}`);
  }
  assert.equal(subgroup(result.ytd, 'INSTALACIONES_DRAXTON').income, 89.99);
  assert.equal(subgroup(result.ytd, 'INSTALACIONES_RESTO').income, -40);
});

test('meses vacíos observados / confirmados y desconocidos se distinguen; subtotal YTD0 sigue PENDIENTE', () => {
  const input = fixture({ report: { period: '2026-11', mode: 'real', monthly: ['2026-01', '2026-08', '2026-11'].map(monthly) },
    sales: [sale(1, { number: 'CLL26/1', date: '2026-01-05', series: 'CLL' }), sale(2, { date: '2026-08-05', idCliente: 900 })] });
  const result = buildBusinessBlocks(input);
  assertPartition(result.months[0]); assertPartition(result.months[1]); assertPartition(result.months[2]); assertPartition(result.ytd, true);
  assert.equal(subgroup(result.months[0], 'INSTALACIONES_DRAXTON').cost, 0);
  assert.equal(subgroup(result.months[2], 'INSTALACIONES_DRAXTON').income, null);
  const ytd = subgroup(result.ytd, 'INSTALACIONES_DRAXTON');
  assert.equal(ytd.cost, 0); assert.equal(ytd.margin, 0); assert.equal(ytd.status, 'PENDIENTE'); assert.equal(ytd.costStatus, 'PENDIENTE');
  assert.match(ytd.costLabel!, /parcial; no coste completo/); assert.equal(ytd.excludedMarginIncome, 100);
  const confirmed = buildBusinessBlocks(fixture({ sales: [], bookCoverageByMonth: { '2026-11': { complete: true, count: 0 } } }));
  assertPartition(confirmed.selected); assertPartition(confirmed.ytd, true);
  assert.ok(installations(confirmed.selected).installationSubgroups!.every(g => g.income === 0 && g.cost === 0));
  const unknown = buildBusinessBlocks(fixture({ sales: [] })); assertPartition(unknown.selected); assertPartition(unknown.ytd, true);
  assert.ok(installations(unknown.ytd).installationSubgroups!.every(g => g.income === null && g.cost === null && g.margin === null));
});

test('enero/agosto/noviembre: cambiar identidad o selector no altera matriz ni totales económicos', () => {
  const input = fixture({ report: { period: '2026-11', mode: 'real', monthly: ['2026-01', '2026-08', '2026-11'].map(monthly) },
    sales: ['2026-01', '2026-08', '2026-11'].flatMap((month, i) => [sale(i * 10 + 1, { series: 'CLL', date: `${month}-05`, base: '1000' }), sale(i * 10 + 2, { date: `${month}-05`, idCliente: 900 })]) });
  const before = buildBusinessBlocks(input);
  const reclassified = buildBusinessBlocks({ ...input, draxtonCompanies: [] });
  assert.deepEqual(numericProjection(reclassified), numericProjection(before));
  assert.notEqual(reclassified.source.classificationHash, before.source.classificationHash);
  for (const period of ['2026-01', '2026-08', '2026-11']) {
    const selected = buildBusinessBlocks({ ...input, report: { ...input.report, period } });
    assert.deepEqual(selected.months, before.months); selected.months.forEach(m => assertPartition(m)); assertPartition(selected.ytd, true);
    assert.deepEqual(selected.selected.total, before.months.find(m => m.month === period)!.total);
  }
});

test('legado conserva DTO/cifras y no intenta inventar identidad para puntual analítico sin factura', () => {
  const input = fixture({ incomeBasis: undefined }); input.report.monthly[0].products[0].incomeOneOff = 12.34;
  const before = buildBusinessBlocks(input);
  const after = buildBusinessBlocks({ ...input, draxtonCompanies: [{ id: 'extra', idCliente: 900, name: 'Otro' }] });
  assert.deepEqual(after, before);
  assert.ok(!after.documents.some(d => d.installationSubgroupId));
  assert.ok([...after.months, after.ytd].every(m => !installations(m).installationSubgroups));
});

test('ingreso pendiente en un documento mantiene null del bloque en ambos subgrupos y no reaparece en YTD', () => {
  const input = fixture({ report: { period: '2026-11', mode: 'real', monthly: ['2026-08', '2026-11'].map(monthly) },
    sales: [sale(1, { date: '2026-08-05', idCliente: 900 }), sale(2, { date: '2026-08-05', base: null }),
      sale(3, { date: '2026-11-05', idCliente: 900, base: '10' }), sale(4, { date: '2026-11-05', base: '20' })] });
  const result = buildBusinessBlocks(input);
  assert.equal(installations(result.months[0]).income, null);
  assert.ok(installations(result.months[0]).installationSubgroups!.every(g => g.income === null));
  assert.equal(result.documents.find(d => d.id === 'factura:1')!.income, 100); // Detail preserved, not promoted to complete monthly income.
  result.months.forEach(m => assertPartition(m)); assertPartition(result.ytd, true);
  assert.equal(installations(result.ytd).income, 30);
  assert.equal(subgroup(result.ytd, 'INSTALACIONES_DRAXTON').income, 10);
  assert.equal(subgroup(result.ytd, 'INSTALACIONES_RESTO').income, 20);
});

test('lector pagina sociedades mínimas, convierte ID web a ISP y sólo acepta aliases exactos acreditados', async () => {
  const queries: string[] = [], societyOffsets: number[] = [];
  const result = await readBusinessBlocksSource(async (sql, args = []) => {
    queries.push(sql); assertBusinessBlocksSelect(sql);
    assertRentabilidadSqlPrivacy(sql);
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.startsWith('SELECT f.id AS native_id')) return [
      { native_id: 1, number: 'INST26/1', series: 'INST', date: '2026-11-05', client_name: 'Nombre diferente', id_cliente: 900, base: '100', total: '121' },
      { native_id: 2, number: 'INST26/2', series: 'INST', date: '2026-11-05', client_name: 'Alias nativo acreditado', id_cliente: null, base: '200', total: '242' },
      { native_id: 3, number: 'INST26/3', series: 'INST', date: '2026-11-05', client_name: 'Servicios para Draxton', id_cliente: 42, base: '-20', total: '-24.20' },
      { native_id: 4, number: 'INST26/4', series: 'INST', date: '2026-11-05', client_name: 'ID malformado no es 901', id_cliente: 901, base: '10', total: '12.10' },
    ];
    if (sql.includes('FROM empresas_grupo_draxton g')) {
      assert.match(sql, /LEFT JOIN clientes_web c ON c.id=g.cliente_web_id/);
      assert.match(sql, /c.isp_gestion_id AS isp_client_id/); assert.doesNotMatch(sql, /SELECT[^\n]*cliente_web_id AS isp_client_id/);
      const offset = Number(/OFFSET (\d+)$/.exec(sql)![1]); societyOffsets.push(offset); assert.deepEqual(args, []);
      return offset === 0 ? Array.from({ length: 500 }, (_, i) => ({ id: `g-${i}`, name: i === 1 ? 'Alias nativo acreditado' : `Sociedad ${i}`, isp_client_id: i === 0 ? '900' : i === 2 ? '901garbage' : null }))
        : [{ id: 'g-500', name: 'Sociedad histórica', isp_client_id: '999' }];
    }
    return [];
  }, fixture().report);
  assert.doesNotMatch(JSON.stringify(result), /datos_ocr_raw|original_filename|customer_hints/i);
  assert.deepEqual(societyOffsets, [0, 500]);
  for (const id of [1, 2]) assert.equal(result.documents.find(d => d.id === `factura:${id}`)!.installationSubgroupId, 'INSTALACIONES_DRAXTON');
  for (const id of [3, 4]) assert.equal(result.documents.find(d => d.id === `factura:${id}`)!.installationSubgroupId, 'INSTALACIONES_RESTO');
  assert.equal(subgroup(result.selected, 'INSTALACIONES_DRAXTON').income, 300);
  assert.equal(subgroup(result.selected, 'INSTALACIONES_RESTO').income, -10);
  assertPartition(result.selected); assertPartition(result.ytd, true);
  assert.ok(queries.every(sql => /^SELECT\b/.test(sql)));
});
