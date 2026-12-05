import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessBlocks, validateBusinessLinks, BUSINESS_BLOCKS_ENGINE, isWholesalePurchaseSupplier, type BusinessBlocksInput, type NativeSale, type NativePurchase } from '../lib/rentabilidad/bloques';

const product = (product: string, income: number, patch: any = {}) => ({ product, income, cost: 0, estimatedCost: 0, incomeOneOff: 0, status: 'REAL', pending: false, ...patch });
const sale = (id: number, patch: Partial<NativeSale> = {}): NativeSale => ({ id: `factura:${id}`, nativeId: id, issuedId: `e${id}`, number: `INST26/${id}`, series: 'INST', date: '2026-11-05', clientName: 'Cliente sintético', idCliente: null, total: '121.00', base: '100.00', ...patch });
const purchase = (patch: Partial<NativePurchase> = {}): NativePurchase => ({ id: 'p1', provider: 'V-Valley Advanced Solutions España, S.A.U.', number: 'PURCHASE-SYNTH', base: '90.00', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', ...patch });
function fixture(patch: Partial<BusinessBlocksInput> = {}): BusinessBlocksInput {
  const monthly = ['2026-10', '2026-11', '2026-12'].map(month => ({ month, products: [product('Aire Networks', 100), product('Draxton telecomunicaciones', 50), product('Servicios IT', 60)], imputaciones: { totals: { poolCents: '1001' }, blockPools: { ioTelecomCents: '801', draxtonGroupCents: '200' } } }));
  return { report: { period: '2026-11', mode: 'real', generatedAt: '2026-12-04T08:00:00Z', monthly, references: [] },
    sales: [sale(1)], purchases: [], links: [], draxtonIds: ['ggcc1'],
    contractsByMonth: Object.fromEntries(monthly.map(m => [m.month, [{ product: 'Servicios IT', contractCode: '5348', ggccId: 'ggcc1', income: 40 }, { product: 'Servicios IT', contractCode: '2585', ggccId: null, income: 20 }]])),
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 3973, bookDateMax: '2026-11-05', relationshipCount: 0 }, ...patch };
}
const block = (r: ReturnType<typeof buildBusinessBlocks>, id: string) => r.selected.blocks.find(b => b.id === id)!;

test('cinco bloques, residual visible, base conservada y ninguna segunda suma del ledger', () => {
  const input = fixture(), before = JSON.stringify(input); const r = buildBusinessBlocks(input);
  assert.equal(r.engine, BUSINESS_BLOCKS_ENGINE); assert.equal(r.selected.blocks.length, 5);
  assert.equal(block(r, 'IO_TELECOM').income, 100); assert.equal(block(r, 'DRAXTON_RECURRENTE').income, 90);
  assert.equal(block(r, 'IT_EXTERNO').income, 20); assert.equal(block(r, 'INSTALACIONES_PROYECTOS').income, 100);
  assert.equal(r.selected.reconciliation.baseIncome, 210); assert.equal(r.selected.reconciliation.analyticalPartitionIncome, 210);
  assert.equal(r.selected.reconciliation.analyticalDifference, 0); assert.equal(r.selected.reconciliation.excludedLedgerIncome, 100);
  assert.equal(r.selected.total.income, 210); assert.equal(r.selected.total.provisional, true); assert.equal(r.source.fiscalReconciled, false);
  assert.equal(r.selected.total.weightPct, 100); assert.equal(JSON.stringify(input), before);
});

test('MAYORISTA usa selector exacto cliente cualquier serie; una compra no acredita coste completo', () => {
  const input = fixture({ sales: [sale(1, { clientName: 'ARROW ECS S.A.U.' }), sale(2, { idCliente: 1851, series: 'CLL', number: 'CLL26/2' })], purchases: [purchase()], links: [{ id: 'l1', purchaseId: 'p1', issuedId: 'e2', percentage: '100' }] });
  const r = buildBusinessBlocks(input);
  assert.equal(r.documents[0].block, 'INSTALACIONES_PROYECTOS'); assert.equal(r.documents[1].block, 'MAYORISTA');
  assert.equal(r.documents[1].knownCost, 90); assert.equal(r.documents[1].cost, 92); assert.equal(r.documents[1].margin, 8);
  assert.equal(r.documents[1].costStatus, 'ESTIMADO');
  assert.equal(r.documents[1].sourceHref, '/admin/finanzas/analitica-costes?facturaIspId=2');
  assert.equal(r.documents[1].purchaseDocuments[0].sourceHref, '/admin/finanzas/facturas/p1');
  assert.equal(isWholesalePurchaseSupplier('V-Valley parecido S.L.'), false);
  assert.equal(isWholesalePurchaseSupplier('ARROW ECS S.A.U.'), true);
});

test('referencias declarativas y recibidas OCR pendientes no prueban MAYORISTA ni coste real', () => {
  for (const p of [purchase({ state: 'PENDIENTE_REVISION' }), purchase({ quality: 'REVISAR_LECTURA' }), purchase({ copyOfId: 'copy' }), purchase({ identityConflict: true }), purchase({ externalDuplicate: true })]) {
    const r = buildBusinessBlocks(fixture({ purchases: [p], links: [{ id: 'l', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] }));
    assert.equal(r.documents[0].block, 'INSTALACIONES_PROYECTOS'); assert.equal(r.documents[0].knownCost, 0); assert.equal(block(r, 'MAYORISTA').income, null);
    assert.equal(r.documents[0].cost, null);
  }
  const r = buildBusinessBlocks(fixture({ sales: [sale(1, { hasSupplierReference: true })] })); assert.equal(r.documents[0].block, 'SIN_CLASIFICAR');
});

test('vínculos globales fuera del año, duplicados y sobre100 bloquean toda la compra', () => {
  for (const links of [
    [{ id: 'a', purchaseId: 'p1', issuedId: 'e1', percentage: '60' }, { id: 'b', purchaseId: 'p1', issuedId: 'outsideyear', percentage: '40.000000000001' }],
    [{ id: 'a', purchaseId: 'p1', issuedId: 'e1', percentage: 50 }, { id: 'b', purchaseId: 'p1', issuedId: 'e1', percentage: 50 }],
    [{ id: 'a', purchaseId: 'p1', issuedId: 'e1', percentage: -1 }],
    [{ id: 'a', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }, { id: 'a', purchaseId: 'p2', issuedId: 'e2', percentage: 100 }],
  ]) { const g = validateBusinessLinks(links, [purchase(), purchase({ id: 'p2' })]); assert.equal(g.valid.length, 0); assert.equal(g.invalid.length, links.length); }
});

test('reparto decimal con signo y resto céntimos conserva la porción de compra una vez', () => {
  const links = [{ id: 'b', purchaseId: 'p1', issuedId: 'e1', percentage: '50' }, { id: 'a', purchaseId: 'p1', issuedId: 'e2', percentage: '50' }];
  for (const base of ['0.01', '-0.01']) { const g = validateBusinessLinks(links, [purchase({ base })]); assert.equal(g.valid.length, 2); assert.equal([...g.costs.values()].reduce((s, c) => s + c, 0), Number(base)); assert.equal(g.costs.get('a'), Number(base)); }
  const g = validateBusinessLinks([{ id: 'a', purchaseId: 'p1', issuedId: 'e1', percentage: '99.999999999999' }], [purchase()]); assert.equal(g.valid.length, 1);
});

test('rectificativa y documentos con mismo número/importe mantienen identidades independientes', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1, { number: 'INST26/1', base: '985.27' }), sale(2, { number: 'INST26/5', base: '4170.00' }), sale(3, { number: 'INST26/1', base: '-4170.00' }), sale(4, { number: 'INST26/137', base: '254.44' }), sale(5, { number: 'INST26/138', base: '254.44' })] }));
  assert.equal(r.documents.length, 5); assert.equal(block(r, 'INSTALACIONES_PROYECTOS').income, 1494.15);
  assert.throws(() => buildBusinessBlocks(fixture({ sales: [sale(1), sale(1)] })), /DUPLICATE/);
});

test('Atxondo se presenta una vez fuera de recurrentes, no agrega el primer50 ni ofertas', () => {
  const input = fixture({ sales: [sale(96, { number: 'DRAX26/96', series: 'DRAX', date: '2026-10-15', base: '4227.35' }), sale(70, { number: 'DRAX26/70', series: 'DRAX', date: '2026-07-25', base: '4227.35' })] });
  input.report.references = [{ key: 'draxton:billing:20261202:noviembre', enabled: true, schema: 'draxton-billing-supplement-20261202-v1', projects: [{ invoiceNumber: 'DRAX26/96', date: '2026-10-15', base: '4227.35' }] }];
  const r = buildBusinessBlocks(input); assert.equal(r.documents.length, 1); assert.equal(r.documents[0].subgroup, 'Proyectos Draxton Atxondo');
  assert.equal(r.months[0].blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.income, 4227.35);
  assert.equal(r.months[0].reconciliation.baseIncome, 210); assert.equal(r.documents[0].cost, null);
});

test('Binefar siempre pendiente, residual histórico con abono no se adivina Draxton', () => {
  const input = fixture(); input.report.monthly[0].products[2].income = 59;
  input.contractsByMonth['2026-10'].push({ product: 'Servicios IT', contractCode: 'unknown', ggccId: null, income: -1 });
  const r = buildBusinessBlocks(input); assert.equal(r.months[0].unclassified.income, -1); assert.equal(r.months[0].reconciliation.analyticalDifference, 0);
  assert.equal(block(r, 'IT_EXTERNO').status, 'PENDIENTE'); assert.equal(block(r, 'IT_EXTERNO').cost, null); assert.equal(block(r, 'IT_EXTERNO').margin, null);
  assert.equal(r.months[2].blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.income, null);
});

test('bolsa agregada mensual y YTD exacta; no costes individuales ni reparto inventado', () => {
  const input = fixture(); input.report.employeeId = 'PRIVATE-EMPLOYEE'; input.report.payroll = { hourlyCost: 99 };
  const r = buildBusinessBlocks(input);
  assert.equal(r.selected.total.personal, 10.01); assert.equal(r.selected.blocks.reduce((s, b) => s + b.personal!, 0) + r.selected.unclassified.personal!, 10.01);
  assert.equal(r.ytd.total.personal, 20.02); assert.equal(block(r, 'IT_EXTERNO').personal, 0);
  const json = JSON.stringify(r); assert.ok(!json.includes('PRIVATE-EMPLOYEE')); assert.ok(!json.includes('hourlyCost'));
  input.report.monthly[1].imputaciones.blockPools.ioTelecomCents = '802'; const pending = buildBusinessBlocks(input);
  assert.equal(pending.selected.total.personal, 10.01); assert.ok(pending.selected.blocks.every(b => b.personal === null));
});

test('recibida pendiente Ubunet/Microsoft no se convierte en real aunque motor diga REAL', () => {
  const input = fixture({ purchases: [purchase({ provider: 'Microsoft', state: 'PENDIENTE_REVISION' })] });
  input.report.monthly[1].products[0] = product('Otros', 100, { cost: 25, sources: [{ status: 'REAL', sourceId: 'p1', amount: 25 }] });
  const r = buildBusinessBlocks(input); assert.equal(block(r, 'IO_TELECOM').cost, 25); assert.equal(block(r, 'IO_TELECOM').margin, 75); assert.equal(block(r, 'IO_TELECOM').knownCost, 0); assert.equal(block(r, 'IO_TELECOM').estimatedCost, 25); assert.equal(block(r, 'IO_TELECOM').status, 'ESTIMADO');
});

test('devengo desconocido no es cero y conserva el subtotal conocido sin cerrar el puente', () => {
  const input = fixture();
  input.report.monthly[1].products.push(product('Zoom', 0, { rawIncome: null, pending: true }));
  const r = buildBusinessBlocks(input);
  assert.equal(block(r, 'IO_TELECOM').income, 100); assert.equal(block(r, 'IO_TELECOM').incomeCoverageComplete, false);
  assert.equal(r.selected.reconciliation.baseIncome, null);
  assert.equal(r.selected.reconciliation.analyticalDifference, 0);
  assert.equal(r.selected.reconciliation.knownBaseIncome, 210);
  assert.equal(r.selected.reconciliation.incomeIncompleteCount, 1);
  assert.equal(r.ytd.reconciliation.knownBaseIncome, 420);
  assert.equal(r.ytd.reconciliation.incomeIncompleteCount, 1);
  assert.equal(r.selected.total.income, 210); assert.equal(r.selected.total.provisional, true);
});

test('subtotal incompleto conserva knownIncome explícito, nunca el valor mostrado ni legacy', () => {
  const input = fixture();
  input.report.monthly[1].products.push(product('Zoom', 999, { rawIncome: null, knownIncome: 12.34, knownLegacyIncome: 800, pending: true }));
  const r = buildBusinessBlocks(input);
  assert.equal(r.selected.reconciliation.knownBaseIncome, 222.34);
  assert.equal(r.selected.reconciliation.baseIncome, null);
  assert.equal(r.ytd.reconciliation.knownBaseIncome, 432.34);
});

test('IT externo ausente o inconsistente permanece pendiente, nunca cero supuesto', () => {
  for (const missing of [false, true]) {
    const input = fixture();
    if (missing) input.contractsByMonth['2026-11'] = [];
    else input.report.monthly[1].products[2].rawIncome = null;
    const r = buildBusinessBlocks(input);
    assert.equal(block(r, 'IT_EXTERNO').income, null);
    assert.equal(block(r, 'IT_EXTERNO').margin, null);
  }
});
