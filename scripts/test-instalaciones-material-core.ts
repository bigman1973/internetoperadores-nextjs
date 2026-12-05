import assert from 'node:assert/strict';
import test from 'node:test';
import { RentabilidadError } from '../lib/rentabilidad/types';
import { buildInstallationMaterialPilot, parseMaterialLines, saleFingerprint, purchaseFingerprint, validateMaterialPlan,
  INSTALLATION_MATERIAL_SCHEMA, type InstallationSale, type MaterialPurchase, type MaterialAllocation,
  type InstallationDecision, type MaterialPlanInput, type InstallationMaterialPilotInput } from '../lib/rentabilidad/instalaciones-material-core';

// Pure synthetic tests: no DB/network/session. Owner ID config is not authentication.
process.env.AREA4_OWNER_USER_ID = '7';
const line = (patch: Record<string, unknown> = {}) => ({ descripcion: 'Switch industrial TP-Link', cantidad: '2', precio: '100', importe: '200', referencia: 'TL-SG2008P', ...patch });
const sale = (id = 's1', patch: Partial<InstallationSale> = {}): InstallationSale => ({ saleId: id, number: `INST26/${id}`, series: 'INST', date: '2026-11-15', clientName: 'Cliente sintético', idCliente: null,
  baseCents: 20000, nativeId: null, issuedId: id, identityConflict: false, rawLines: JSON.stringify([line()]), ...patch });
const purchase = (id = 'p1', patch: Partial<MaterialPurchase> = {}): MaterialPurchase => ({ id, number: `REC/${id}`, provider: 'Proveedor arbitrario', date: '2026-11-01', baseCents: 12000,
  rawLines: JSON.stringify([line({ precio: '60', importe: '120' })]), state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', copyOfId: null, identityConflict: false, externalDuplicate: false,
  materialLabel: null, reservedCents: 0, blockedReasons: [], ...patch });
const allocation = (s = sale(), p = purchase(), patch: Partial<MaterialAllocation> = {}): MaterialAllocation => ({ purchaseId: p.id,
  purchaseLineKey: parseMaterialLines(p.rawLines, p.baseCents).lines[0]?.key ?? null, saleLineKey: parseMaterialLines(s.rawLines, s.baseCents).lines[0]?.key ?? null,
  amountCents: p.baseCents!, quantity: '2', ...patch });
const decision = (s = sale(), p = purchase(), patch: Partial<InstallationDecision> = {}): InstallationDecision => ({ saleId: s.saleId, allocations: [allocation(s, p)], materialComplete: false,
  reason: 'Revisión documental sintética de Víctor', version: 1, hash: 'a'.repeat(64), actorId: 7, recordedAt: '2026-12-04T20:00:00Z',
  saleFingerprint: saleFingerprint(s), purchaseFingerprints: { [p.id]: purchaseFingerprint(p) }, ...patch });
function plan(s = sale(), p = purchase(), patch: Partial<MaterialPlanInput> = {}): MaterialPlanInput {
  return { sale: s, purchases: [p], allocations: [allocation(s, p)], materialComplete: false, reason: 'Revisión sintética', actorId: 7,
    decisions: [], allSales: [s], saleFingerprint: saleFingerprint(s), purchaseFingerprints: { [p.id]: purchaseFingerprint(p) }, ...patch };
}
function pilot(patch: Partial<InstallationMaterialPilotInput> = {}) { const s = sale(); return buildInstallationMaterialPilot({ sales: [s], purchases: [purchase()], decisions: [], allSales: [s], year: 2026, limit: 15, ...patch }); }
const error = (code: string) => (e: unknown) => e instanceof RentabilidadError && e.code === `INSTALLATION_MATERIAL_${code}`;
function notAuto(p: MaterialPurchase, s = sale()) { const row = pilot({ sales: [s], allSales: [s], purchases: [p] }).pilot15[0]; assert.equal(row.allocations.length, 0); assert.equal(row.costCents, null); return row; }
const header = (s = sale(), p = purchase(), amountCents = 6000) => allocation(s, p, { purchaseLineKey: null, saleLineKey: null, quantity: null, amountCents });

test('contrato: AUTO overlay, importe compra no igual venta, margen sólo tras material', () => {
  const r = pilot(), row = r.pilot15[0]; assert.equal(r.schema, INSTALLATION_MATERIAL_SCHEMA);
  assert.equal(row.knownCostCents, 12000); assert.equal(row.fullMaterialCostCents, 12000);
  assert.equal(row.marginAfterMaterialCents, 8000); assert.equal(row.marginAfterMaterialPct, 40);
  assert.equal(row.coveragePct, 100); assert.equal(row.materialComplete, true); assert.equal(row.status, 'AUTO_INEQUIVOCO');
  assert.equal(row.history, null); assert.match(row.label, /no decisión guardada/); assert.equal(r.scope.companyMargin, null);
  assert.equal('marginCents' in row, false); assert.equal('marginCents' in r.totals, false);
});

test('decimal exacto 0.1*0.3=3 céntimos y precio de tres decimales 100*0.616=61.60', () => {
  const p = parseMaterialLines([line({ cantidad: '0.1', precio: '0.3', importe: '0.03' })], 3);
  assert.equal(p.reconciled, true); assert.equal(p.lines[0].quantity, '0.1');
  const real = parseMaterialLines('[{"descripcion":"Cable","cantidad":100,"precioUnitario":0.616,"descuento":0,"iva":21,"importe":61.60,"importeNeto":61.60,"cliente":null}]', 6160);
  assert.equal(real.reconciled, true); assert.equal(real.lines[0].amountCents, 6160);
  assert.equal(real.lines[0].unitPriceCents, null, 'No redondear unitario antes de multiplicar');
});

test('descuento documentado reconcilia bruto/neto, importeNeto prevalece sin IVA', () => {
  const real = { descripcion: 'Cable', cantidad: '100', precioUnitario: '0.616', descuento: '10', iva: 21, importe: '61.60', importeNeto: '55.44', cliente: null };
  const p = parseMaterialLines([real], 5544); assert.equal(p.reconciled, true); assert.equal(p.lines[0].amountCents, 5544);
  assert.equal(parseMaterialLines([{ ...real, importeNeto: '74.536' }], 7454).status, 'UNKNOWN');
  assert.equal(parseMaterialLines([{ ...real, descuento: undefined }], 5544).status, 'UNKNOWN');
  assert.equal(parseMaterialLines([{ ...real, descuento: '101' }], 5544).status, 'UNKNOWN');
});

test('JSON preserva precisión: overflow, exponentes, coma, divisa o booleano son unknown', () => {
  for (const raw of ['[{"descripcion":"Switch","cantidad":1,"precio":90071992547409.93,"importe":90071992547409.93}]', '[{"descripcion":"Switch","cantidad":1,"precio":1e2,"importe":1e2}]']) assert.equal(parseMaterialLines(raw, 10000).status, 'UNKNOWN');
  for (const importe of ['1,20', '1.234,56', true, '€12', NaN, Infinity]) assert.equal(parseMaterialLines([line({ importe })], 20000).status, 'UNKNOWN');
});

test('aliases exactos y clave determinista índice+hash', () => {
  for (const l of [{ description: 'Switch', quantity: '2', unitPrice: '60', amount: '120', sku: 'TL-SG2008P' },
    { concepto: 'Switch', unidades: '2', precio_unitario: '60', base_imponible: '120', ref: 'TL-SG2008P' },
    { detalle: 'Switch', qty: '2', unit_price: '60', importeNeto: '120', codigoArticulo: 'TL-SG2008P' }]) {
    const p = parseMaterialLines(JSON.stringify([l, l]), 24000); assert.equal(p.reconciled, true); assert.equal(p.lines[0].amountCents, 12000);
    assert.notEqual(p.lines[0].key, p.lines[1].key); assert.match(p.lines[0].key, /^0:[a-f0-9]{24}$/);
    assert.equal(p.lines[0].key, parseMaterialLines(JSON.stringify([l]), 12000).lines[0].key);
  }
});

test('no precio como total sin cantidad, no cabecera ni Factura Ventas inventada', () => {
  assert.equal(parseMaterialLines([{ descripcion: 'Switch', precio: '200' }], 20000).lines[0].amountCents, null);
  for (const raw of ['Factura Ventas', { descripcion: 'Switch', cantidad: 2, precio: 100, base: 200 }, null, '', '[]', '{"base":200,"total":242}', '["Factura Ventas"]']) assert.equal(parseMaterialLines(raw, 20000).status, 'UNKNOWN');
  assert.equal(parseMaterialLines([line({ descripcion: 'Factura Ventas' })], 20000).lines.length, 0);
  assert.equal(parseMaterialLines({ lineas: [line()] }, 20000).reconciled, true);
  assert.equal(parseMaterialLines({ lines: [line()] }, 20000).reconciled, true);
  assert.equal(parseMaterialLines({ lineas: [line()], lines: [line()] }, 20000).status, 'UNKNOWN');
});

test('contradicciones de alias y cantidad/precio/neto hacen unknown, no IVA fallback', () => {
  for (const l of [line({ quantity: '3' }), line({ amount: '199' }), line({ description: 'Otro' }), line({ precioUnitario: '70' }), line({ ref: 'OTHER-9876' }), line({ importe: '242', base: '200' }), line({ cantidad: '0' }), line({ cantidad: '-1' }), line({ material: true, esMaterial: false })]) assert.equal(parseMaterialLines([l], 20000).status, 'UNKNOWN', JSON.stringify(l));
  assert.equal(parseMaterialLines([line()], 19999).status, 'UNKNOWN');
  assert.equal(parseMaterialLines([{ descripcion: 'Switch', total: '242', totalLinea: '242' }], 20000).lines[0].amountCents, null);
});

test('refs genéricas y cantidad no documentada bloquean AUTO', () => {
  for (const referencia of ['MATERIAL', 'ROUTER', 'VARIOS', '0000', 'REF-1', 'MATERIAL-001', 'MATERIAL GENERICO', 'SIN REFERENCIA', 'SWITCH-01']) {
    assert.equal(parseMaterialLines([line({ referencia })], 20000).lines[0].specificReference, false);
    notAuto(purchase('p1', { rawLines: JSON.stringify([line({ precio: 60, importe: 120, referencia })]) }), sale('s1', { rawLines: JSON.stringify([line({ referencia })]) }));
  }
  notAuto(purchase(), sale('s1', { rawLines: JSON.stringify([{ descripcion: 'Switch', importe: '200', referencia: 'TL-SG2008P' }]) }));
});

test('allSales obligatorio para AUTO y rivales fuera piloto/año/mayorista bloquean unicidad global', () => {
  assert.equal(pilot({ allSales: undefined }).pilot15[0].knownCostCents, 0);
  for (const rival of [sale('rival'), sale('rival', { date: '2027-01-10', series: 'CLL', number: 'CLL27/9' }), sale('rival', { idCliente: 1969 }), sale('rival', { identityConflict: true })]) {
    const row = pilot({ allSales: [sale(), rival] }).pilot15[0]; assert.equal(row.allocations.length, 0);
    assert.ok(row.candidates.some(c => c.missingEvidence.includes('VENTA_UNICA_GLOBAL_PARA_LINEA_NO_ACREDITADA')));
  }
  assert.equal(pilot({ purchases: [purchase(), purchase('rival')] }).pilot15[0].knownCostCents, 0);
});

test('sin whitelist Amazon: proveedor cualquiera, flag material o ref da candidatos', () => {
  for (const provider of ['Amazon', 'Ferretería Sintética', 'Proveedor nuevo']) assert.equal(pilot({ purchases: [purchase('p1', { provider })] }).pilot15[0].knownCostCents, 12000);
  const r = notAuto(purchase('p1', { materialLabel: true, rawLines: null })); assert.equal(r.candidates.length, 1);
  notAuto(purchase('p1', { materialLabel: false }));
});

test('servicios recurrentes no AUTO por nombre, referencia o etiqueta material', () => {
  const s = sale('s1', { rawLines: JSON.stringify([line({ descripcion: 'Microsoft suscripción mensual soporte' })]) });
  const p = purchase('p1', { materialLabel: true, rawLines: JSON.stringify([line({ descripcion: 'Microsoft suscripción mensual soporte', precio: 60, importe: 120 })]) });
  const row = notAuto(p, s); assert.equal(row.coveragePct, null); assert.equal(row.materialComplete, false);
});

test('compra futura no AUTO/manual; 0..60 principal, 61..120 manual y >120 no candidate', () => {
  const p = purchase('p1', { date: '2026-11-16' }); assert.ok(notAuto(p).candidates[0].missingEvidence.includes('COMPRA_FUTURA'));
  assert.throws(() => validateMaterialPlan(plan(sale(), p)), error('PURCHASE_FUTURE'));
  for (const date of ['2026-09-16', '2026-11-15']) assert.equal(pilot({ purchases: [purchase('p1', { date })] }).pilot15[0].materialComplete, true);
  for (const date of ['2026-09-15', '2026-07-18']) assert.equal(notAuto(purchase('p1', { date })).candidates[0].level, 'MEDIA');
  assert.equal(notAuto(purchase('p1', { date: '2026-07-17' })).candidates.length, 0);
});

test('OCR pending, copia, duplicados, conflictos y blockedReasons no son coste real', () => {
  for (const patch of [{ state: 'PENDIENTE_REVISION' }, { quality: 'REVISAR_LECTURA' }, { nature: 'PRESUPUESTO' }, { copyOfId: 'original' }, { identityConflict: true }, { externalDuplicate: true }, { blockedReasons: ['ASIGNADA_OTRO_BLOQUE'] }]) {
    const p = purchase('p1', patch); assert.ok(notAuto(p).candidates[0].blockedReasons.length);
    assert.throws(() => validateMaterialPlan(plan(sale(), p)), e => e instanceof RentabilidadError);
  }
  notAuto(purchase('p1', { rawLines: JSON.stringify([line({ precio: 60, importe: 119 })]) }));
});

test('reservas nativas + manual header parcial cap100; cantidades reservadas desconocidas bloquean', () => {
  const s = sale(), p = purchase('p1', { reservedCents: 6000 }); notAuto(p);
  assert.equal(validateMaterialPlan(plan(s, p, { allocations: [header(s, p)] })).purchaseUsage[0].usagePct, 100);
  assert.throws(() => validateMaterialPlan(plan(s, p, { allocations: [header(s, p, 6001)] })), error('PURCHASE_AMOUNT_EXCEEDED'));
  assert.throws(() => validateMaterialPlan(plan(s, p, { allocations: [allocation(s, p, { quantity: '1', amountCents: 6000 })] })), error('PURCHASE_QUANTITY_RESERVED_UNKNOWN'));
});

test('partials 50/50 misma línea entre ventas permitidos; nunca100+1 o exceso de unidades', () => {
  const s1 = sale(), s2 = sale('s2'), p = purchase();
  const a1 = allocation(s1, p, { quantity: '1', amountCents: 6000 }), a2 = allocation(s2, p, { quantity: '1', amountCents: 6000 });
  const d1 = decision(s1, p, { allocations: [a1] }), input = plan(s2, p, { allocations: [a2], decisions: [d1], allSales: [s1, s2] });
  assert.equal(validateMaterialPlan(input).purchaseUsage[0].usagePct, 100);
  assert.throws(() => validateMaterialPlan({ ...input, allocations: [{ ...a2, amountCents: 6001 }] }), error('PURCHASE_LINE_AMOUNT_EXCEEDED'));
  assert.throws(() => validateMaterialPlan({ ...input, allocations: [{ ...a2, quantity: '1.01' }] }), error('PURCHASE_LINE_QUANTITY_EXCEEDED'));
  const r = pilot({ sales: [s1, s2], allSales: [s1, s2], decisions: [d1, decision(s2, p, { allocations: [a2] })] });
  assert.deepEqual(r.pilot15.map(r => r.knownCostCents), [6000, 6000]); assert.deepEqual(r.pilot15.map(r => r.coveragePct), [50, 50]);
  assert.ok(r.pilot15.every(r => r.costCents === null && r.marginAfterMaterialCents === null && r.costStatus === 'PENDIENTE'));
});

test('cap línea elegida no factura entera; headerpartial siempre cap factura', () => {
  const s = sale(), p = purchase('p1', { baseCents: 24000, rawLines: JSON.stringify([line({ precio: 60, importe: 120 }), line({ precio: 60, importe: 120, referencia: 'OTHER-1234' })]) });
  assert.throws(() => validateMaterialPlan(plan(s, p, { allocations: [allocation(s, p, { amountCents: 12001, quantity: null })] })), error('PURCHASE_LINE_AMOUNT_EXCEEDED'));
  assert.equal(validateMaterialPlan(plan(s, p, { allocations: [header(s, p, 20000)] })).knownCostCents, 20000);
});

test('decisión fuera piloto/año reserva stock global aunque fuente ya no disponible', () => {
  const old = sale('old', { date: '2025-11-20' }), p = purchase(), d = decision(old, p, { allocations: [header(old, p)] });
  assert.equal(pilot({ decisions: [d] }).pilot15[0].knownCostCents, 0);
  assert.throws(() => validateMaterialPlan(plan(sale(), p, { decisions: [d] })), error('PURCHASE_AMOUNT_EXCEEDED'));
});

test('desmarcar plan vacío reemplaza AUTO; known0 no implica cost0 completo', () => {
  const s = sale(), p = purchase(), d = decision(s, p, { allocations: [], purchaseFingerprints: {} });
  const row = pilot({ decisions: [d] }).pilot15[0]; assert.equal(row.knownCostCents, 0); assert.equal(row.costCents, null);
  assert.equal(row.materialComplete, false); assert.equal(row.costStatus, 'PENDIENTE'); assert.equal(row.status, 'MANUAL');
  assert.equal(row.allocations.length, 0); assert.equal(row.history?.version, 1);
  assert.equal(validateMaterialPlan(plan(s, p, { allocations: [], purchaseFingerprints: {} })).knownCostCents, 0);
});

test('manualcost no presume cobertura aunque se asigne100% compra; manual reemplaza no suma AUTO', () => {
  const s = sale(), p = purchase();
  const row = pilot({ decisions: [decision(s, p, { allocations: [header(s, p, 12000)] })] }).pilot15[0];
  assert.equal(row.knownCostCents, 12000); assert.equal(row.coveragePct, null); assert.equal(row.costCents, null);
  const partial = pilot({ decisions: [decision(s, p, { allocations: [allocation(s, p, { amountCents: 3000, quantity: '0.5' })] })] }).pilot15[0];
  assert.equal(partial.knownCostCents, 3000); assert.equal(partial.allocations.length, 1); assert.equal(partial.coveragePct, 25);
});

test('materialComplete exige declaración Víctor, DECLARADO_MANUAL incluso sin detalle', () => {
  const s = sale('s1', { rawLines: 'Factura Ventas' }), p = purchase(), a = header(s, p, 4500);
  const row = pilot({ sales: [s], allSales: [s], decisions: [decision(s, p, { allocations: [a], materialComplete: true })] }).pilot15[0];
  assert.equal(row.costCents, 4500); assert.equal(row.marginAfterMaterialCents, 15500); assert.equal(row.coveragePct, 100); assert.equal(row.coverageBasis, 'DECLARADO_MANUAL');
  assert.throws(() => validateMaterialPlan(plan(s, p, { allocations: [a], materialComplete: true, actorId: 8 })), error('OWNER_DECLARATION_REQUIRED'));
  const zero = pilot({ decisions: [decision(sale(), p, { allocations: [], purchaseFingerprints: {}, materialComplete: true })] }).pilot15[0];
  // Sin material vinculado no se acredita coste cero ni margen del 100 %, incluso con una declaración antigua.
  assert.equal(zero.costCents, null); assert.equal(zero.materialComplete, false); assert.equal(zero.marginAfterMaterialCents, null);
});

test('hash stale venta/base/detalle y compra/reserva bloquean plan sin restaurar AUTO', () => {
  const s = sale(), p = purchase(), d = decision(s, p, { materialComplete: true });
  for (const patch of [{ baseCents: 21000 }, { number: 'INST26/changed' }, { rawLines: JSON.stringify([line({ referencia: 'CHANGED-123' })]) }]) {
    const changed = { ...s, ...patch }, row = pilot({ sales: [changed], allSales: [changed], decisions: [d] }).pilot15[0];
    assert.equal(row.history?.stale, true); assert.equal(row.knownCostCents, 0); assert.equal(row.costCents, null); assert.equal(row.allocations.length, 0);
  }
  for (const patch of [{ baseCents: 13000 }, { rawLines: JSON.stringify([line({ precio: 65, importe: 130 })]) }, { reservedCents: 1 }, { quality: 'REVISAR_LECTURA' }]) {
    const row = pilot({ purchases: [{ ...p, ...patch }], decisions: [d] }).pilot15[0]; assert.equal(row.history?.stale, true); assert.equal(row.costCents, null);
  }
  assert.throws(() => validateMaterialPlan(plan(s, p, { saleFingerprint: 'stale' })), error('SOURCE_FINGERPRINT_STALE'));
});

test('AUTOcomplete sólo todas líneas material cubiertas y detalle reconciliado; parcial ponderado por valor venta', () => {
  const s = sale('s1', { baseCents: 30000, rawLines: JSON.stringify([line(), line({ importe: '100', precio: '50', referencia: 'OTHER-1234' })]) });
  const row = pilot({ sales: [s], allSales: [s] }).pilot15[0]; assert.equal(row.knownCostCents, 12000);
  assert.equal(row.materialComplete, false); assert.equal(row.costCents, null); assert.equal(row.coveragePct, 66.67);
  assert.notEqual(row.coveragePct, 40); assert.equal(row.coverageBasis, 'CANTIDAD_PONDERADA_VALOR_LINEA');
  notAuto(purchase(), sale('s1', { baseCents: 20001 }));
});

test('piloto sólo top15 INST positivas2026 noMayorista, ranking base desc ID estable', () => {
  const sales = Array.from({ length: 17 }, (_, i) => sale(`s${String(i).padStart(2, '0')}`, { baseCents: 10000 + i }));
  const extra = [sale('may', { idCliente: 1969 }), sale('neg', { baseCents: -1 }), sale('zero', { baseCents: 0 }), sale('conflict', { identityConflict: true }), sale('old', { date: '2025-12-01' }), sale('project', { series: 'DRAX', number: 'DRAX26/96' }), sale('invalid', { date: '2026-02-30' }), sale('excluded')];
  const r = pilot({ sales: [...sales, ...extra], allSales: [...sales, ...extra], purchases: [], excludedSaleIds: ['excluded'] });
  assert.equal(r.pilot15.length, 15); assert.equal(r.totals.allInstCount, 17); assert.equal(r.totals.outsidePilotCount, 2);
  assert.equal(r.pilot15[0].sale.saleId, 's16'); assert.equal(r.pilot15[14].sale.saleId, 's02');
  assert.equal(r.totals.pilotRevenueCents, sales.slice(2).reduce((s, a) => s + a.baseCents, 0));
  assert.equal(r.totals.allInstRevenueCents, sales.reduce((s, a) => s + a.baseCents, 0));
  assert.equal(r.totals.marginAfterMaterialCents, null); assert.equal(r.totals.knownCostCents, 0); assert.equal(r.totals.pendingCount, 15);
  assert.deepEqual(pilot({ sales: [sale('z'), sale('a')], allSales: [sale('z'), sale('a')], purchases: [] }).pilot15.map(r => r.sale.saleId), ['a', 'z']);
});

test('selector mayorista safe por defecto: 1969/1851/1967 fuera sin censo resuelto', () => {
  const sales = [1969, 1851, 1967].map(idCliente => sale(`may-${idCliente}`, { idCliente }));
  for (const context of [{}, { excludedSaleIds: [] }, { excludedSaleIds: [], mayoristaExclusionsResolved: false }, { mayoristaExclusionsResolved: true }]) {
    const r = pilot({ sales, allSales: sales, purchases: [], ...context });
    assert.equal(r.pilot15.length, 0); assert.equal(r.totals.allInstCount, 0);
  }
});

test('censo mayorista resuelto: OFF admite selector y ON excluye otro cliente sin segunda selección', () => {
  const off = [1969, 1851, 1967].map(idCliente => sale(`off-${idCliente}`, { idCliente }));
  const on = sale('on-other-client', { idCliente: 100 });
  const auto = sale('auto-1969', { idCliente: 1969 });
  const conflict = sale('off-conflict', { idCliente: 1969, identityConflict: true });
  const sales = [...off, on, auto, conflict], before = JSON.stringify(sales);
  const r = pilot({ sales, allSales: sales, purchases: [], excludedSaleIds: [on.saleId, auto.saleId], mayoristaExclusionsResolved: true });
  assert.deepEqual(r.pilot15.map(row => row.sale.saleId), off.map(s => s.saleId).sort());
  assert.equal(r.totals.allInstCount, 3); assert.equal(r.totals.allInstRevenueCents, 60000);
  assert.deepEqual(r.scope.excludedSaleIds, [auto.saleId, on.saleId]);
  for (const s of off) {
    const row = r.pilot15.find(row => row.sale.saleId === s.saleId)!;
    assert.equal(row.sale.idCliente, s.idCliente); assert.equal(row.saleFingerprint, saleFingerprint(s));
    assert.equal(r.references.sales.find(ref => ref.saleId === s.saleId)?.fingerprint, saleFingerprint(s));
    assert.equal(row.costCents, null); assert.equal(row.marginAfterMaterialCents, null);
  }
  assert.equal(JSON.stringify(sales), before);
});

test('OFF no falsea huellas/identidad ni invalida material manual; cambios originales siguen stale', () => {
  const s = sale('off-1969', { idCliente: 1969, nativeId: 1969 }), p = purchase(), d = decision(s, p, { materialComplete: true });
  const context = { excludedSaleIds: [], mayoristaExclusionsResolved: true };
  const row = pilot({ sales: [s], allSales: [s], decisions: [d], ...context }).pilot15[0];
  assert.equal(row.sale.idCliente, 1969); assert.equal(row.sale.nativeId, 1969);
  assert.equal(row.saleFingerprint, d.saleFingerprint); assert.equal(row.history?.stale, false);
  assert.equal(row.status, 'MANUAL'); assert.equal(row.costCents, 12000); assert.equal(row.marginAfterMaterialCents, 8000);
  const changed = { ...s, idCliente: 100 };
  assert.notEqual(saleFingerprint(changed), d.saleFingerprint);
  const stale = pilot({ sales: [changed], allSales: [changed], decisions: [d], ...context }).pilot15[0];
  assert.equal(stale.history?.stale, true); assert.equal(stale.costCents, null); assert.equal(stale.marginAfterMaterialCents, null);
  assert.throws(() => pilot({ sales: [s], allSales: [changed], ...context }), error('GLOBAL_SALE_SOURCE_MISMATCH'));
  assert.throws(() => pilot({ sales: [s, sale('duplicate', { nativeId: 1969 })], allSales: [], ...context }), error('DUPLICATE_SALE_IDENTITY'));
});

test('snapshot sintético de dato real:15ventas sin detalle, AUTO0,0vinculado,coste/margen/cobertura null', () => {
  const sales = Array.from({ length: 15 }, (_, i) => sale(`s${i}`, { rawLines: null }));
  const r = pilot({ sales, allSales: sales }); assert.equal(r.pilot15.length, 15); assert.equal(r.totals.knownCostCents, 0);
  assert.equal(r.totals.coveragePct, null); assert.equal(r.totals.costCents, null); assert.equal(r.totals.marginAfterMaterialCents, null);
  assert.ok(r.pilot15.every(r => r.allocations.length === 0 && r.coveragePct === null && r.costStatus === 'PENDIENTE' && /0 vinculado/.test(r.label)));
  assert.ok(r.pilot15.every(r => r.candidates.length > 0 && r.candidates.every(c => c.level === 'BAJA' && c.saleLineKey === null)));
});

test('duplicados/centavos inválidos usan machinecodes RentabilidadError', () => {
  assert.throws(() => pilot({ sales: [sale(), sale()] }), error('DUPLICATE_SALE'));
  assert.throws(() => pilot({ purchases: [purchase(), purchase()] }), error('DUPLICATE_PURCHASE'));
  assert.throws(() => pilot({ decisions: [decision(), decision()] }), error('DUPLICATE_LATEST_DECISION'));
  assert.throws(() => pilot({ sales: [sale('s1'), sale('s2', { issuedId: 's1' })], allSales: [] }), error('DUPLICATE_SALE_IDENTITY'));
  assert.throws(() => pilot({ sales: [sale('s1', { baseCents: 1.1 })], allSales: undefined }), error('SALE_BASE_UNKNOWN'));
  for (const amountCents of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => validateMaterialPlan(plan(sale(), purchase(), { allocations: [allocation(sale(), purchase(), { amountCents })] })), error('AMOUNT_INVALID'));
});

test('margen tras material negativo redondea simétricamente', () => {
  const s = sale(), p = purchase('p1', { baseCents: 24001, rawLines: JSON.stringify([line({ precio: '120.005', importe: '240.01' })]) });
  const row = pilot({ purchases: [p], decisions: [decision(s, p, { materialComplete: true })] }).pilot15[0];
  assert.equal(row.marginAfterMaterialCents, -4001); assert.equal(row.marginAfterMaterialPct, -20.01);
});

test('planes malformed rechazan con RentabilidadError sin TypeError', () => {
  assert.throws(() => validateMaterialPlan(plan(sale(), purchase(), { allocations: [null as any] })), error('ALLOCATION_INVALID'));
  assert.throws(() => validateMaterialPlan(plan(sale(), purchase(), { reason: 7 as any })), error('REASON_REQUIRED'));
  assert.throws(() => pilot({ decisions: [decision(sale(), purchase(), { version: 0 })] }), error('DECISION_INVALID'));
  assert.throws(() => validateMaterialPlan(plan(sale(), purchase(), { purchaseFingerprints: null as any })), error('SOURCE_FINGERPRINT_STALE'));
});

test('grafo global sobreasignado impide AUTO incluso sobre otra compra independiente', () => {
  const old = sale('old'), p = purchase(), s = sale('auto', { rawLines: JSON.stringify([line({ referencia: 'UNIQUE-9876' })]) });
  const independent = purchase('independent', { rawLines: JSON.stringify([line({ precio: 60, importe: 120, referencia: 'UNIQUE-9876' })]) });
  const invalid = decision(old, p, { allocations: [allocation(old, p, { amountCents: 12001 })] });
  const row = pilot({ sales: [s], allSales: [s, old], purchases: [p, independent], decisions: [invalid] }).pilot15[0];
  assert.equal(row.allocations.length, 0); assert.ok(row.candidates.every(c => c.level !== 'AUTO_INEQUIVOCO')); assert.ok(row.warnings.length);
});

test('determinismo ante orden fuentes, inmutabilidad y referencias historial no AUTO', () => {
  const input: InstallationMaterialPilotInput = { sales: [sale('b'), sale('a')], allSales: [sale('b'), sale('a')], purchases: [purchase('b'), purchase('a')], decisions: [], year: 2026, limit: 15 };
  const before = JSON.stringify(input), a = buildInstallationMaterialPilot(input), b = buildInstallationMaterialPilot({ ...input, sales: [...input.sales].reverse(), allSales: [...input.allSales!].reverse(), purchases: [...input.purchases].reverse() });
  assert.deepEqual(a, b); assert.equal(JSON.stringify(input), before); assert.match(a.references.analyticalHash, /^[a-f0-9]{64}$/); assert.deepEqual(a.references.decisions, []);
});

test('sin compra vinculada nunca hay coste completo cero: vacío false desmarca, vacío true rechaza', () => {
  const s = sale(), p = purchase();
  assert.equal(validateMaterialPlan(plan(s, p, { allocations: [], materialComplete: false })).knownCostCents, 0);
  assert.throws(() => validateMaterialPlan(plan(s, p, { allocations: [], materialComplete: true })), (e: unknown) => {
    assert.ok(e instanceof RentabilidadError); assert.equal(e.status, 409);
    return error('COMPLETE_REQUIRES_LINKED_MATERIAL')(e);
  });
  const empty = decision(s, p, { allocations: [], materialComplete: false, purchaseFingerprints: {} });
  const result = pilot({ sales: [s], purchases: [p], allSales: [s], decisions: [empty] }), row = result.pilot15[0];
  assert.equal(row.knownCostCents, 0); assert.equal(row.costCents, null); assert.equal(row.marginAfterMaterialCents, null);
  assert.equal(row.fullMaterialCostCents, null); assert.equal(row.materialComplete, false);
  assert.equal(result.totals.fullMaterialCostCents, null); assert.equal(result.totals.marginAfterMaterialCents, null);
});
