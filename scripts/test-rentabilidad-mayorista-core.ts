import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessBlocks, type BusinessBlocksInput, type NativeSale, type NativePurchase } from '../lib/rentabilidad/bloques';
import { isWholesalerClient, calculateMonthlyInvoicing } from '../lib/finanzas/monthly-invoicing-core';
import { mayoristaBaseCents, mayoristaInvoiceFingerprint, type MayoristaOverride } from '../lib/rentabilidad/mayorista';

const sale = (id: number, patch: Partial<NativeSale> = {}): NativeSale => ({ id: `factura:${id}`, nativeId: id, issuedId: `e${id}`,
  number: `INST26/${id}`, series: 'INST', date: '2026-11-05', clientName: 'Nombre no usado', idCliente: 1969,
  base: '100.00', total: '121.00', ...patch });
const purchase = (patch: Partial<NativePurchase> = {}): NativePurchase => ({ id: 'p1', provider: 'Arrow ECS S.A.U.',
  number: 'P-1', base: '90.00', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', ...patch });
const override = (saleId = 'factura:1', patch: Partial<MayoristaOverride> = {}): MayoristaOverride => ({ saleId, mode: 'AUTO',
  manualCost: null, reason: 'Revisión sintética de Víctor', version: 3, hash: 'a'.repeat(64), recordedAt: '2026-12-04T10:00:00Z',
  actorId: 1, actorLabel: 'Víctor', ...patch });
const manual = { supplier: 'IPS_NORTE' as const, amountCents: 8500, date: '2026-11-06', evidence: 'Factura recibida confirmada P-1' };
const fingerprint = (invoice: NativeSale) => mayoristaInvoiceFingerprint({
  saleId: invoice.id, number: invoice.number, series: invoice.series, date: invoice.date,
  baseCents: mayoristaBaseCents(String(invoice.base)), idCliente: invoice.idCliente, nativeId: invoice.nativeId, issuedId: invoice.issuedId,
  clientName: invoice.clientName, identityConflict: !!invoice.identityConflict, editable: !invoice.identityConflict,
  quarantineReason: null, automaticMayorista: isWholesalerClient(invoice.idCliente),
});
const manualOverride = (invoice = sale(1), patch: Partial<MayoristaOverride> = {}) => override(invoice.id, {
  manualCost: manual, invoiceFingerprint: fingerprint(invoice), ...patch,
});
function fixture(patch: Partial<BusinessBlocksInput> = {}): BusinessBlocksInput {
  const months = ['2026-01', '2026-10', '2026-11', '2026-12'];
  return { report: { period: '2026-11', mode: 'real', generatedAt: '2026-12-04T10:00:00Z', monthly: months.map(month => ({ month,
    products: [{ product: 'Aire Networks', income: 100, cost: 0, estimatedCost: 0, incomeOneOff: 0, pending: true },
      { product: 'Servicios IT', income: 60, cost: null, incomeOneOff: 0, pending: true }],
    imputaciones: { totals: { poolCents: '1001' }, blockPools: { ioTelecomCents: '801', draxtonGroupCents: '200' } },
  })) }, sales: [sale(1)], purchases: [], links: [], draxtonIds: ['ggcc1'],
  contractsByMonth: Object.fromEntries(months.map(month => [month, [{ product: 'Servicios IT', contractCode: '5348', ggccId: 'ggcc1', income: 40 }, { product: 'Servicios IT', contractCode: '2585', ggccId: null, income: 20 }]])),
  source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 3973, bookDateMax: '2026-11-05', relationshipCount: 0, sourceHash: 'historic-photo-hash' }, ...patch };
}
const block = (r: ReturnType<typeof buildBusinessBlocks>, id = 'MAYORISTA') => r.selected.blocks.find(b => b.id === id)!;

test('selector exacto de Facturación: tres IDs, cualquier serie; no nombre ni ID parecido', () => {
  for (const id of [1969, 1851, 1967]) assert.equal(isWholesalerClient(id), true);
  for (const id of [null, 1968, 18510, 0, NaN, Infinity, '1969' as any]) assert.equal(isWholesalerClient(id), false);
  const r = buildBusinessBlocks(fixture({ sales: [sale(1, { series: 'CLL', number: 'CLL26/1' }),
    sale(2, { idCliente: 1851, series: 'DRAX', number: 'DRAX26/2' }), sale(3, { idCliente: 1967, series: '', number: 'OTHER/3' }),
    sale(4, { idCliente: null, clientName: 'V-Valley Advanced Solutions España, S.A.U.' }), sale(5, { idCliente: 1968, clientName: 'Arrow' })] }));
  assert.deepEqual(r.documents.map(d => d.block), ['MAYORISTA', 'MAYORISTA', 'MAYORISTA', 'INSTALACIONES_PROYECTOS', 'INSTALACIONES_PROYECTOS']);
  assert.equal(block(r).income, 300); assert.equal(block(r).cost, 276); assert.equal(block(r).margin, 24); assert.equal(block(r).marginPct, 8);
  assert.equal(block(r).status, 'ESTIMADO'); assert.equal(block(r).costStatus, 'ESTIMADO');
  assert.equal(block(r).costLabel, 'ESTIMADO (margen 8 %)'); assert.equal(r.documents[0].total, 121);
  assert.equal(r.documents[0].cost, 92, 'No se usa el total con IVA de 121');
});

test('Facturación conserva total con IVA y los tres buckets exactos al reutilizar helper', () => {
  const r = calculateMonthlyInvoicing([
    { id: 1, fechaISO: '2026-11-05', totalText: '121.00', serieFactura: 'CLL', idCliente: 1969 },
    { id: 2, fechaISO: '2026-11-05', totalText: '-24.20', serieFactura: 'DRAX', idCliente: 1851 },
    { id: 3, fechaISO: '2026-11-05', totalText: '60.50', serieFactura: 'INST', idCliente: 1967 },
    { id: 4, fechaISO: '2026-11-05', totalText: '12.10', serieFactura: 'INST', idCliente: null },
  ], [], { mes: '2026-11' });
  assert.deepEqual(r.resumenMensual[0], { mes: '2026-11', totalFacturadoCents: 16940, numFacturas: 4,
    vvalleyFacturadoCents: 12100, vvalleyNumFacturas: 1, arrowFacturadoCents: -2420, arrowNumFacturas: 1,
    ipsNorteFacturadoCents: 6050, ipsNorteNumFacturas: 1, mayoristasTotalCents: 15730, mayoristasPorcentajeCentimas: 9286,
    totalRemesadoCents: 0, numRemesas: 0 });
});

test('ON/OFF explícitos > AUTO y OFF vuelve a INST/proyecto o Sin clasificar, no telecom', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1), sale(2, { idCliente: null, series: 'CLL', number: 'CLL26/2' }),
    sale(3, { series: 'CLL', number: 'CLL26/3' }), sale(4, { series: 'DRAX', number: 'DRAX26/4', projectId: 'p' }), sale(5)],
    overrides: [override('factura:1', { mode: 'OFF' }), override('factura:2', { mode: 'ON' }), override('factura:3', { mode: 'OFF' }),
      override('factura:4', { mode: 'OFF' }), override('factura:5')] }));
  assert.deepEqual(r.documents.map(d => d.block), ['INSTALACIONES_PROYECTOS', 'MAYORISTA', 'SIN_CLASIFICAR', 'INSTALACIONES_PROYECTOS', 'MAYORISTA']);
  assert.equal(r.documents[0].cost, null); assert.equal(r.documents[0].margin, null);
  assert.equal(r.documents[1].overrideVersion, 3); assert.equal(r.documents[1].overrideHash, 'a'.repeat(64));
  assert.equal(r.selected.reconciliation.observedLedgerIncome, 500);
});

test('compra ausente/pendiente/vínculo inválido no bloquea selector ni ON', () => {
  const variants: Partial<BusinessBlocksInput>[] = [ {}, { purchases: [purchase({ state: 'PENDIENTE_REVISION' })], links: [{ id: 'l', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] },
    { purchases: [purchase()], links: [{ id: 'l', purchaseId: 'p1', issuedId: 'e1', percentage: 101 }] } ];
  for (const variant of variants) {
    const r = buildBusinessBlocks(fixture(variant));
    assert.equal(r.documents[0].block, 'MAYORISTA'); assert.equal(r.documents[0].cost, 92); assert.equal(r.documents[0].costStatus, 'ESTIMADO');
    assert.equal(r.documents[0].knownCost, 0);
  }
  const on = buildBusinessBlocks(fixture({ sales: [sale(1, { idCliente: null, series: 'CLL', number: 'CLL26/1', projectMixed: true, hasSupplierReference: true })], overrides: [override('factura:1', { mode: 'ON' })] }));
  assert.equal(on.documents[0].block, 'MAYORISTA');
});

test('coste manual confirmado sustituye toda estimación y no suma compra documental', () => {
  const input = fixture({ sales: [sale(1, { documentaryCostComplete: true })], overrides: [manualOverride()], purchases: [purchase()], links: [{ id: 'l', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] });
  const r = buildBusinessBlocks(input), d = r.documents[0];
  assert.equal(d.cost, 85); assert.equal(d.knownCost, 85); assert.equal(d.margin, 15); assert.equal(d.costStatus, 'MANUAL'); assert.equal(d.costLabel, 'MANUAL (Víctor)');
  assert.equal(block(r).estimatedCost, 0); assert.equal(block(r).cost, 85); assert.equal(block(r).margin, 15);
  assert.equal(r.selected.total.income, 160); assert.equal(r.selected.total.cost, null); assert.equal(r.selected.total.margin, null);
  assert.equal(r.selected.total.provisional, true); assert.equal(r.selected.reconciliation.unresolvedSubsetCost, 85);
  for (const supplier of ['IPS_NORTE', 'ARROW', 'V_VALLEY'] as const) {
    input.overrides = [manualOverride(sale(1), { manualCost: { ...manual, supplier, amountCents: 0 } })];
    const zero = buildBusinessBlocks(input); assert.equal(zero.documents[0].cost, 0); assert.equal(zero.documents[0].costStatus, 'MANUAL');
  }
});

test('manual inválido en proveedor/fecha/evidencia/céntimos/signo no se convierte en real', () => {
  for (const bad of [ { supplier: 'OTHER' }, { date: '2026-02-30' }, { date: '2026-12-05' }, { date: '2026-13-01' },
    { evidence: ' ' }, { amountCents: 85.5 }, { amountCents: Number.MAX_SAFE_INTEGER + 1 }, { amountCents: -8500 } ]) {
    const r = buildBusinessBlocks(fixture({ overrides: [manualOverride(sale(1), { manualCost: { ...manual, ...bad } as any })] }));
    assert.equal(r.documents[0].costStatus, 'ESTIMADO'); assert.equal(r.documents[0].cost, 92);
  }
});

test('manual exige fingerprint concordante de todos los campos de la factura, también abonos', () => {
  const note = 'Coste manual pendiente de reconfirmar: ha cambiado la factura de origen.';
  for (const invoice of [sale(1), sale(1, { base: '-100.00' }), sale(1, {
    base: '120.50', date: '2026-11-08', idCliente: 1851, nativeId: 9, issuedId: 'updated', number: 'CLL26/9', series: 'CLL',
  })]) {
    const amountCents = String(invoice.base).startsWith('-') ? -8500 : 8500;
    const r = buildBusinessBlocks(fixture({ sales: [invoice], overrides: [manualOverride(invoice, { manualCost: { ...manual, amountCents } })] }));
    assert.equal(r.documents[0].costStatus, 'MANUAL'); assert.equal(r.documents[0].cost, amountCents / 100);
    assert.equal(r.documents[0].notes.includes(note), false);
  }
});

test('base/fecha/cliente/identificadores cambiados y fingerprint ausente reconfirman manual sin bloquear fallback', () => {
  const note = 'Coste manual pendiente de reconfirmar: ha cambiado la factura de origen.';
  const cases: { invoice: NativeSale; saved: MayoristaOverride }[] = [
    ...[{ base: '120.00' }, { date: '2026-11-08' }, { idCliente: 1851 }, { nativeId: 9 }, { issuedId: 'updated' },
      { number: 'INST26/9' }, { series: 'CLL' }].map(patch => ({ invoice: sale(1, patch), saved: manualOverride() })),
    { invoice: sale(1), saved: manualOverride(sale(1), { invoiceFingerprint: undefined }) },
    { invoice: sale(1), saved: manualOverride(sale(1), { invoiceFingerprint: '' }) },
    { invoice: sale(1), saved: manualOverride(sale(1), { invoiceFingerprint: 'c'.repeat(64) }) },
    { invoice: sale(1, { base: '-120.00' }), saved: manualOverride(sale(1, { base: '-100.00' }), { manualCost: { ...manual, amountCents: -8500 } }) },
    { invoice: sale(1, { idCliente: null }), saved: manualOverride(sale(1), { mode: 'ON' }) },
  ];
  for (const { invoice, saved } of cases) for (const complete of [false, true]) {
    const negative = String(invoice.base).startsWith('-');
    const input = fixture({ sales: [{ ...invoice, documentaryCostComplete: complete }], overrides: [saved],
      purchases: [purchase({ base: negative ? '-90.00' : '90.00' })],
      links: [{ id: 'l', purchaseId: 'p1', issuedId: invoice.issuedId!, percentage: 100 }] });
    const before = JSON.stringify(input), r = buildBusinessBlocks(input), d = r.documents[0];
    const estimated = buildBusinessBlocks({ ...input, overrides: [override(invoice.id, { mode: saved.mode })] }).documents[0].cost;
    assert.equal(d.block, 'MAYORISTA'); assert.equal(d.overrideMode, saved.mode);
    assert.equal(d.costStatus, complete ? 'DOCUMENTAL' : 'ESTIMADO');
    assert.equal(d.cost, complete ? negative ? -90 : 90 : estimated);
    assert.equal(d.knownCost, negative ? -90 : 90, 'Fragmento documental conservado, nunca manual antiguo');
    assert.ok(d.notes.includes(note)); assert.equal(d.overrideVersion, saved.version); assert.equal(d.overrideHash, saved.hash);
    assert.deepEqual(r.source.overrideVersions, [{ saleId: saved.saleId, version: saved.version, hash: saved.hash }]);
    assert.equal(r.source.sourceHash, 'historic-photo-hash'); assert.equal(JSON.stringify(input), before);
    assert.equal(r.selected.total.cost, null); assert.equal(r.ytd.total.cost, null);
    for (const period of [r.selected, r.ytd]) {
      const m = period.blocks.find(b => b.id === 'MAYORISTA')!;
      assert.equal(m.afterPersonal, m.margin); assert.equal(m.provisional, true);
      assert.equal(period.reconciliation.overlapReserveIncome, 0);
    }
  }
});

test('ON/OFF sin manual no exigen fingerprint ni borran versión/hash o reclasificación', () => {
  for (const mode of ['ON', 'OFF'] as const) for (const invoiceFingerprint of [undefined, 'obsolete']) {
    const r = buildBusinessBlocks(fixture({ sales: [sale(1, { idCliente: null })], overrides: [override('factura:1', { mode, invoiceFingerprint })] }));
    const d = r.documents[0];
    assert.equal(d.block, mode === 'ON' ? 'MAYORISTA' : 'INSTALACIONES_PROYECTOS');
    assert.equal(d.cost, mode === 'ON' ? 92 : null); assert.equal(d.overrideMode, mode);
    assert.equal(d.overrideVersion, 3); assert.equal(d.overrideHash, 'a'.repeat(64));
    assert.equal(d.notes.some(n => n.startsWith('Coste manual pendiente de reconfirmar:')), false);
    assert.deepEqual(r.source.overrideVersions, [{ saleId: 'factura:1', version: 3, hash: 'a'.repeat(64) }]);
  }
});

test('coste documental sólo completo y validado; parcial no sustituye ni incrementa 92%', () => {
  const links = [{ id: 'l', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }];
  const partial = buildBusinessBlocks(fixture({ purchases: [purchase()], links }));
  assert.equal(partial.documents[0].cost, 92); assert.equal(partial.documents[0].knownCost, 90); assert.equal(partial.documents[0].costStatus, 'ESTIMADO');
  const complete = buildBusinessBlocks(fixture({ sales: [sale(1, { documentaryCostComplete: true })], purchases: [purchase()], links }));
  assert.equal(complete.documents[0].cost, 90); assert.equal(complete.documents[0].margin, 10); assert.equal(complete.documents[0].costStatus, 'DOCUMENTAL');
  assert.equal(block(complete).estimatedCost, 0);
  for (const p of [purchase({ copyOfId: 'copy' }), purchase({ quality: 'REVISAR_LECTURA' }), purchase({ identityConflict: true }), purchase({ externalDuplicate: true }), purchase({ state: 'PENDIENTE_REVISION' })]) {
    const r = buildBusinessBlocks(fixture({ sales: [sale(1, { documentaryCostComplete: true })], purchases: [p], links }));
    assert.equal(r.documents[0].costStatus, 'ESTIMADO'); assert.equal(r.documents[0].cost, 92);
  }
});

test('una compra repartida no se multiplica entre ventas ni con estimación', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1, { documentaryCostComplete: true }), sale(2, { documentaryCostComplete: true })],
    purchases: [purchase({ base: '0.01' })], links: [{ id: 'a', purchaseId: 'p1', issuedId: 'e1', percentage: 50 }, { id: 'b', purchaseId: 'p1', issuedId: 'e2', percentage: 50 }] }));
  assert.equal(block(r).cost, 0.01); assert.equal(block(r).knownCost, 0.01); assert.equal(block(r).estimatedCost, 0);
  assert.deepEqual(r.documents.map(d => d.cost), [0.01, 0]);
});

test('abonos, mitades .005 y .125: HALF_UP firmado por documento, no por neto mensual', () => {
  const values = ['0.005', '-0.005', '1.005', '-1.005', '0.125', '-0.125', '985.27', '4170', '-4170', '254.44'];
  const r = buildBusinessBlocks(fixture({ sales: values.map((base, i) => sale(i + 1, { base })) }));
  const byId = new Map(r.documents.map(d => [d.id, d]));
  assert.deepEqual(values.map((_, i) => byId.get(`factura:${i + 1}`)!.income), [0.01, -0.01, 1.01, -1.01, 0.13, -0.13, 985.27, 4170, -4170, 254.44]);
  assert.deepEqual(values.map((_, i) => byId.get(`factura:${i + 1}`)!.cost), [0, 0, 0.92, -0.92, 0.12, -0.12, 906.45, 3836.4, -3836.4, 234.08]);
  const credit = sale(1, { base: '-100.00' });
  const negative = buildBusinessBlocks(fixture({ sales: [credit], overrides: [manualOverride(credit, { manualCost: { ...manual, amountCents: -8500 } })] }));
  assert.equal(negative.documents[0].cost, -85); assert.equal(negative.documents[0].margin, -15); assert.equal(negative.documents[0].marginPct, 15);
});

test('base inválida/no segura es pendiente y no toma total con IVA como sustituto', () => {
  for (const base of [null, 'bad', '9007199254740992.00']) {
    const r = buildBusinessBlocks(fixture({ sales: [sale(1, { base })] }));
    assert.equal(r.documents[0].income, null); assert.equal(r.documents[0].cost, null); assert.equal(r.documents[0].margin, null);
    assert.equal(r.documents[0].costStatus, 'PENDIENTE'); assert.equal(block(r).costStatus, 'PENDIENTE');
  }
});

test('identidad conflictiva en cuarentena incluso ON; espejo FK único sin duplicación', () => {
  const on = manualOverride(sale(1), { mode: 'ON' });
  const quarantined = buildBusinessBlocks(fixture({ sales: [sale(1, { identityConflict: true })], overrides: [on] }));
  assert.equal(quarantined.documents[0].block, 'SIN_CLASIFICAR'); assert.equal(quarantined.documents[0].cost, null);
  const mirror = sale(1, { id: 'emitida:mirror', nativeId: null, idCliente: null });
  for (const sales of [[sale(1), mirror], [mirror, sale(1)]]) {
    const r = buildBusinessBlocks(fixture({ sales })); assert.equal(r.documents.length, 1); assert.equal(r.documents[0].id, 'factura:1'); assert.equal(block(r).income, 100);
  }
  const conflict = buildBusinessBlocks(fixture({ sales: [sale(1), { ...mirror, base: '101.00' }] }));
  assert.equal(conflict.documents.length, 1); assert.equal(conflict.documents[0].block, 'SIN_CLASIFICAR');
  assert.throws(() => buildBusinessBlocks(fixture({ sales: [sale(1), sale(1)] })), /DUPLICATE_SALE_ID/);
});

test('reclasificación conserva suma observada/partición exclusiva, sin cambios en otros bloques, devengo ni personal', () => {
  const input = fixture({ sales: [sale(1), sale(2, { idCliente: null, base: '-20.00' })] });
  const before = JSON.stringify(input), a = buildBusinessBlocks(input);
  const b = buildBusinessBlocks({ ...input, overrides: [override('factura:1', { mode: 'OFF' })] });
  const sumLedgerBlocks = (r: typeof a) => (block(r).income ?? 0) + (block(r, 'INSTALACIONES_PROYECTOS').income ?? 0);
  assert.equal(sumLedgerBlocks(a), 80); assert.equal(sumLedgerBlocks(b), 80);
  assert.equal(a.selected.reconciliation.observedLedgerIncome, b.selected.reconciliation.observedLedgerIncome);
  assert.deepEqual({ ...a.selected.reconciliation, unresolvedSubsetCost: 0 }, { ...b.selected.reconciliation, unresolvedSubsetCost: 0 });
  assert.equal(a.selected.reconciliation.unresolvedSubsetCost, 92); assert.equal(b.selected.reconciliation.unresolvedSubsetCost, 0);
  for (const id of ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'IT_EXTERNO']) assert.deepEqual(block(a, id), block(b, id));
  assert.equal(a.selected.total.personal, 10.01); assert.equal(b.selected.total.personal, 10.01);
  assert.equal(block(a, 'INSTALACIONES_PROYECTOS').cost, null); assert.equal(block(a, 'INSTALACIONES_PROYECTOS').margin, null);
  assert.equal(block(a, 'INSTALACIONES_PROYECTOS').costStatus, 'PENDIENTE');
  assert.equal(a.selected.total.income, 160); assert.equal(a.selected.total.provisional, true);
  assert.equal(a.source.overlap299, 'UNKNOWN'); assert.equal(a.selected.reconciliation.overlap, 'UNKNOWN');
  assert.equal(a.source.fiscalReconciled, false); assert.equal(JSON.stringify(input), before);
  assert.equal(a.documents.length, b.documents.length);
});

test('meses anteriores/futuros sin documentos quedan null; YTD suma sólo libro observado limitado', () => {
  const r = buildBusinessBlocks(fixture());
  for (const m of r.months.filter(m => m.month !== '2026-11')) for (const id of ['MAYORISTA', 'INSTALACIONES_PROYECTOS']) {
    const b = m.blocks.find(b => b.id === id)!; assert.equal(b.income, null); assert.equal(b.observedIncome, null); assert.equal(b.cost, null); assert.equal(b.margin, null);
  }
  const ytd = r.ytd.blocks.find(b => b.id === 'MAYORISTA')!;
  assert.equal(ytd.income, 100); assert.equal(ytd.cost, 92); assert.equal(ytd.margin, 8); assert.equal(ytd.marginPct, 8);
  assert.equal(ytd.status, 'ESTIMADO'); assert.equal(ytd.costStatus, 'ESTIMADO'); assert.equal(r.ytd.total.income, 480);
});

test('trazabilidad determinista: política/version/hash derivados actuales separados de foto histórica', () => {
  const input = fixture({ sales: [sale(2), sale(1)], overrides: [override()] });
  const r = buildBusinessBlocks(input), reordered = buildBusinessBlocks({ ...input, sales: input.sales.slice().reverse() });
  assert.equal(r.source.policy, 'MAYORISTA_FACTURACION_20261204'); assert.equal(r.source.sourceHash, 'historic-photo-hash');
  assert.match(r.source.classificationHash!, /^[a-f0-9]{64}$/); assert.equal(r.source.classificationHash, reordered.source.classificationHash);
  assert.deepEqual(r.source.overrideVersions, [{ saleId: 'factura:1', version: 3, hash: 'a'.repeat(64) }]);
  const changed = buildBusinessBlocks({ ...input, overrides: [override('factura:1', { mode: 'OFF', version: 4, hash: 'b'.repeat(64) })] });
  assert.notEqual(changed.source.classificationHash, r.source.classificationHash);
  assert.ok(r.notes.some(n => n.includes('no cambia la foto histórica')));
  assert.ok(!JSON.stringify(r.source).includes('actorId'));
});


test('costes mixtos mensual/YTD conservan sustitución por factura y etiquetas sin doble suma', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1), sale(2)], overrides: [manualOverride()] }));
  const ytd = r.ytd.blocks.find(b => b.id === 'MAYORISTA')!;
  for (const b of [block(r), ytd]) {
    assert.equal(b.income, 200); assert.equal(b.cost, 177); assert.equal(b.knownCost, 85);
    assert.equal(b.estimatedCost, 92); assert.equal(b.margin, 23); assert.equal(b.marginPct, 11.5);
    assert.equal(b.costStatus, 'ESTIMADO'); assert.ok(b.costLabel!.includes('MIXTO'));
    assert.ok(b.costLabel!.includes('MANUAL (Víctor)')); assert.ok(b.costLabel!.includes('ESTIMADO (margen 8 %)'));
  }
});

test('compra ordinaria fuera de INST/proyecto no añade nuevos documentos observados', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1, { idCliente: null, series: 'CLL', number: 'CLL26/1' })],
    purchases: [purchase({ provider: 'Proveedor ordinario no mayorista' })], links: [{ id: 'l', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] }));
  assert.equal(r.documents.length, 0); assert.equal(r.selected.reconciliation.observedLedgerIncome, 0);
});

test('coste Mayorista calculable sigue provisional; total mantiene base sin presumir libro adicional', () => {
  for (const overrides of [[], [manualOverride()]]) {
    const r = buildBusinessBlocks(fixture({ overrides }));
    for (const period of [r.selected, r.ytd]) {
      const m = period.blocks.find(b => b.id === 'MAYORISTA')!;
      assert.notEqual(m.margin, null);
      assert.equal(m.afterPersonal, m.margin); assert.equal(m.provisional, true);
      assert.equal(period.total.income, period.month ? 160 : 480);
      assert.equal(period.total.cost, null); assert.equal(period.total.margin, null);
      assert.equal(period.reconciliation.unresolvedSubsetIncome, 100);
    }
  }
});
