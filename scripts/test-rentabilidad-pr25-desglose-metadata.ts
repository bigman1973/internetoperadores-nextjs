import assert from 'node:assert/strict';
import test from 'node:test';
import { construirDesglose, codigosContratos, idsFacturasRecibidas, type DatosDesglose, type DesgloseResultado } from '../lib/rentabilidad/desglose';
import { computeBilledLineIncome } from '../lib/rentabilidad/billed-line-income';

type Row = Record<string, any>;
const MONTH = '2026-11';
const PRODUCT = 'Producto sintético';
const clone = <T>(value: T): T => structuredClone(value);
const metadataKeys = ['shares', 'provenance', 'logicalKey', 'clientCodes', 'provenanceContractCodes', 'testContext', 'reconciliation', 'costSources', 'billedIncome'];
const withoutMetadata = (result: DesgloseResultado): DesgloseResultado => ({ ...result, filas: result.filas.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !metadataKeys.includes(key)))) });
const views = ['facturado', 'coste', 'contratos'] as const;
function fixture(): Row {
  const invoice = { source: 'factura:SYNTH-I:linea:0', sourceId: 'SYNTH-I', amount: 6.01, status: 'REAL', provider: 'Proveedor sintético', description: 'Documento sintético', method: 'directo documental único · principal' };
  const extra = { source: 'estimacion:SYNTH-EXTRA', amount: 5, status: 'ESTIMADO', provider: 'Otro proveedor sintético', description: 'Referencia sintética' };
  return { period: MONTH, mode: 'real', products: [{ product: PRODUCT, income: 60, rawCost: 6.01, rawEstimatedCost: 5, contracts: 3, sources: [invoice, extra] }], clients: [
    { clientCode: 'SYNTH-A', clientName: 'Cliente sintético A', income: 40, rawCost: 6.01, rawEstimatedCost: 5, contracts: [
      { contractCode: 'SYNTH-MAIN', clientName: 'Cliente sintético A', product: PRODUCT, tariff: 'Tarifa sintética', income: 30, costSources: [clone(invoice), { ...extra, amount: 2 }] },
      { contractCode: 'SYNTH-OTHER', clientName: 'Cliente sintético A', product: PRODUCT, income: 10, costSources: [{ ...extra, amount: 3 }] },
    ] },
    { clientCode: 'SYNTH-B', clientName: 'Cliente sintético B', income: 20, rawCost: 0, rawEstimatedCost: 0, contracts: [{ contractCode: 'SYNTH-REF', clientName: 'Cliente sintético B', product: PRODUCT, income: 20, costSources: [] }] },
  ] };
}
function data(): DatosDesglose {
  return { lineas: [
    { contrato: 'SYNTH-MAIN', fecha: '2026-11-02', mes: MONTH, base: 30, concepto: 'Línea sintética', tarifa: 'Tarifa sintética', cif: 'SYNTH-TAX-A', periodMonths: 1 },
    { contrato: 'SYNTH-OTHER', fecha: '2026-11-02', mes: MONTH, base: 10, concepto: 'Otra línea sintética', tarifa: '', cif: 'SYNTH-TAX-A', periodMonths: 1 },
    { contrato: 'SYNTH-REF', fecha: '2026-11-03', mes: MONTH, base: 20, concepto: 'Referencia sintética', tarifa: '', cif: 'SYNTH-TAX-B', periodMonths: 1 },
  ], emitidas: [{ cif: 'SYNTH-TAX-A', fecha: '2026-11-02', numero: 'SYNTH-SALE/1', base: 40 }], recibidas: [{ id: 'SYNTH-I', proveedor: 'Proveedor sintético', numero: 'SYNTH-PURCHASE/1', fecha: '2026-11-01', base: 6.01, concepto: null }], series: [], versiones: [{ codigo: 'SYNTH-MAIN', payload: { price: '30', periodicity: 'MENSUAL', fechaAlta: '2026-01-01', estado: 'Activo' } }] };
}
const share = (patch: Row = {}): Row => ({ logicalKey: 'group:SYNTH-GROUP', clientCodes: ['SYNTH-A', 'SYNTH-B'], contractCode: 'SYNTH-MAIN', provenanceContractCodes: ['SYNTH-REF'], groupKey: 'SYNTH-GROUP', groupName: 'Grupo sintético', amountCents: '601', residualCents: '1', ...patch });
const context = (): Row => ({ schema: 'PR25_PANEL_CONTEXT_V1', declaredBy: 'Víctor', authorizedAt: '2026-11-01T10:00:00.000Z', sourceLineKeys: ['SYNTH-LINE'] });
const main = (f: Row): Row => f.clients[0].contracts[0];
function sourceMetadata(): Row {
  const destination = share();
  return { shares: [destination], provenance: [{ logicalKey: destination.logicalKey, clientCodes: destination.clientCodes, contractCode: destination.contractCode, provenanceContractCodes: destination.provenanceContractCodes }], logicalKey: destination.logicalKey, clientCodes: destination.clientCodes, provenanceContractCodes: destination.provenanceContractCodes, testContext: context() };
}
function income(quantity?: string, lines?: Row[]): Row {
  return { ...(quantity === undefined ? {} : { quantity }), lines: lines ?? [computeBilledLineIncome({ invoiceId: 'SYNTH-SALE', lineId: 'SYNTH-LINE', quantity: '3', unitPrice: '12', discountKind: 'AMOUNT', discountAmount: '6', contractCode: 'SYNTH-MAIN', invoiceDate: '2026-11-02' })], originalIncomeCents: '1200', netCents: '3000', deltaCents: '1800', sourceHash: 'a'.repeat(64) };
}
function unchanged(before: Row, after: Row): void {
  for (const [type, key] of [['cliente', 'SYNTH-A'], ['cliente', 'SYNTH-B'], ['producto', PRODUCT]] as const) {
    for (const view of views) assert.deepEqual(withoutMetadata(construirDesglose(after, type, key, view, MONTH, data())), construirDesglose(before, type, key, view, MONTH, data()), `${type}/${key}/${view}: cifras, filas, cobertura y notas originales`);
  }
}
function frozen<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); } return value; }

test('sin metadata: formato legacy exacto, cifras, identificadores de factura y localizadores Excel intactos', () => {
  const f = fixture(), d = data();
  const billed = construirDesglose(f, 'cliente', 'SYNTH-A', 'facturado', MONTH, d);
  assert.deepEqual(billed.filas[0], { fecha: '2026-11-02', factura: 'SYNTH-SALE/1', facturaExacta: true, facturaNota: null, concepto: 'Línea sintética', contrato: 'SYNTH-MAIN', cliente: 'Cliente sintético A', tarifa: 'Tarifa sintética', producto: PRODUCT, periodicidad: 'Mensual', importeFactura: 30, importe: 30 });
  assert.deepEqual([billed.cifraTabla, billed.sumaDetalle, billed.diferencia, billed.cuadra], [40, 40, 0, true]);
  const cost = construirDesglose(f, 'producto', PRODUCT, 'coste', MONTH, d);
  assert.deepEqual([cost.cifraTabla, cost.sumaDetalle, cost.diferencia, cost.cuadra], [11.01, 11.01, 0, true]);
  assert.equal(cost.filas.find(row => row.estado === 'REAL')?.factura, 'SYNTH-PURCHASE/1');
  const contracts = construirDesglose(f, 'producto', PRODUCT, 'contratos', MONTH, d);
  assert.deepEqual([contracts.cifraTabla, contracts.sumaDetalle, contracts.diferencia, contracts.cuadra], [3, 3, 0, true]);
  for (const view of views) for (const row of construirDesglose(f, 'cliente', 'SYNTH-A', view, MONTH, d).filas) for (const key of metadataKeys) assert.ok(!Object.hasOwn(row, key), key);
  assert.deepEqual(codigosContratos(f, 'producto', PRODUCT), ['SYNTH-MAIN', 'SYNTH-OTHER', 'SYNTH-REF']);
  assert.deepEqual(idsFacturasRecibidas(f, 'producto', PRODUCT), ['SYNTH-I']);
});

test('costSources y sources preservan shares/procedencia/contexto: coste al principal una vez', () => {
  const before = fixture(), f = clone(before), metadata = sourceMetadata();
  Object.assign(main(f).costSources[0], clone(metadata)); Object.assign(f.products[0].sources[0], clone(metadata));
  unchanged(before, f);
  for (const [type, key] of [['cliente', 'SYNTH-A'], ['producto', PRODUCT]] as const) {
    const r = construirDesglose(f, type, key, 'coste', MONTH, data()), row = r.filas.find(row => row.estado === 'REAL')!;
    for (const key of Object.keys(metadata)) assert.deepEqual(row[key], metadata[key]);
    assert.equal(row.importe, 6.01); assert.equal(r.filas.length, type === 'cliente' ? 3 : 2);
  }
  const provenance = construirDesglose(f, 'cliente', 'SYNTH-B', 'coste', MONTH, data());
  assert.equal(provenance.filas.length, 0); assert.equal(provenance.sumaDetalle, 0);
  assert.deepEqual(idsFacturasRecibidas(f, 'cliente', 'SYNTH-A'), idsFacturasRecibidas(before, 'cliente', 'SYNTH-A'));
});

test('contratos trasladan destinos explícitos o fallback costSources, sin añadir coste ni contratos de procedencia', () => {
  const before = fixture(), f = clone(before);
  Object.assign(main(f).costSources[0], sourceMetadata());
  const ref = f.clients[1].contracts[0];
  ref.reconciliation = { version: 'PR25_LFGD_STRUCTURE_V4', destinations: [share({ recipientKey: 'group:SYNTH-GROUP', role: 'provenance', adjustmentCents: '1', lineKeys: ['SYNTH-LINE'], nonAdditive: true })], costCents: '999999' };
  unchanged(before, f);
  const rows = construirDesglose(f, 'producto', PRODUCT, 'contratos', MONTH, data()).filas;
  const principal = rows.find(row => row.contrato === 'SYNTH-MAIN')!, provenance = rows.find(row => row.contrato === 'SYNTH-REF')!;
  assert.deepEqual(principal.costSources, [sourceMetadata()]);
  assert.deepEqual(provenance.reconciliation, { destinations: ref.reconciliation.destinations });
  assert.equal(rows.length, 3); assert.equal(provenance.facturadoMes, 20);
  assert.ok(principal.costSources.every((source: Row) => !Object.hasOwn(source, 'amount')));
});

test('fuentes extra agrupadas conservan referencias de ambos contratos, sin duplicar fuente ni importe', () => {
  const before = fixture(); before.products[0].sources.pop();
  const f = clone(before), first = share({ logicalKey: 'client:SYNTH-A', clientCodes: ['SYNTH-A'], amountCents: '200', residualCents: '0' }), second = share({ logicalKey: 'client:SYNTH-A', clientCodes: ['SYNTH-A'], contractCode: 'SYNTH-OTHER', provenanceContractCodes: [], amountCents: '300', residualCents: '0' });
  main(f).costSources[1].shares = [first]; f.clients[0].contracts[1].costSources[0].shares = [second];
  unchanged(before, f);
  const r = construirDesglose(f, 'producto', PRODUCT, 'coste', MONTH, data()), extra = r.filas.find(row => row.estado === 'ESTIMADO')!;
  assert.deepEqual(extra.shares, [first, second]); assert.equal(extra.importe, 5); assert.equal(r.filas.length, 2); assert.equal(r.sumaDetalle, 11.01);
  const onlySecond = clone(before); Object.assign(onlySecond.clients[0].contracts[1].costSources[0], sourceMetadata());
  unchanged(before, onlySecond);
  const late = construirDesglose(onlySecond, 'producto', PRODUCT, 'coste', MONTH, data()).filas.find(row => row.estado === 'ESTIMADO')!;
  for (const key of Object.keys(sourceMetadata())) assert.deepEqual(late[key], sourceMetadata()[key]);
});

test('billedIncome normalizado se preserva en facturado y contratos, quantity opcional y ceros/créditos exactos sin recalcular', () => {
  const before = fixture();
  for (const evidence of [income('3'), income(undefined, []), { ...income('0'), originalIncomeCents: '0', netCents: '0', deltaCents: '0' }, { ...income('-3'), netCents: '-3000', deltaCents: '-4200' }]) {
    const f = clone(before); main(f).billedIncome = evidence; unchanged(before, f);
    for (const view of ['facturado', 'contratos'] as const) {
      const r = construirDesglose(f, 'producto', PRODUCT, view, MONTH, data()), row = r.filas.find(row => row.contrato === 'SYNTH-MAIN')!;
      assert.deepEqual(row.billedIncome, evidence);
      if (!Object.hasOwn(evidence, 'quantity')) assert.ok(!Object.hasOwn(row.billedIncome, 'quantity'));
      assert.ok(r.filas.filter(other => other.contrato !== 'SYNTH-MAIN').every(other => !Object.hasOwn(other, 'billedIncome')));
    }
  }
});

test('lista cerrada de metadata, ausencia/malformados, pureza y aislamiento: no propaga raw, personal ni campos desconocidos', () => {
  const before = fixture(), f = clone(before), metadata = sourceMetadata(), privateData = { personalDetails: [{ name: 'INDIVIDUAL_PRIVATE', amount: 999 }], rawAmount: 999, unexpected: { value: 'UNKNOWN_PRIVATE' } };
  Object.assign(main(f), clone(privateData));
  Object.assign(metadata.shares[0], clone(privateData)); Object.assign(metadata.provenance[0], clone(privateData)); Object.assign(metadata.testContext, clone(privateData));
  Object.assign(main(f).costSources[0], clone(metadata), clone(privateData)); Object.assign(f.products[0].sources[0], clone(metadata), clone(privateData));
  main(f).billedIncome = { ...income('3'), ...clone(privateData) };
  Object.assign(main(f).billedIncome.lines[0], clone(privateData)); Object.assign(main(f).billedIncome.lines[0].normalized, clone(privateData));
  main(f).reconciliation = { destinations: [share(privateData)], ...clone(privateData) };
  unchanged(before, f);
  const original = clone(f), d = frozen(data()); frozen(f);
  for (const view of views) {
    const result = construirDesglose(f, 'producto', PRODUCT, view, MONTH, d), serialized = JSON.stringify(result);
    assert.ok(!/INDIVIDUAL_PRIVATE|UNKNOWN_PRIVATE|personalDetails|rawAmount|unexpected/.test(serialized));
  }
  assert.deepEqual(f, original);
  const result = construirDesglose(f, 'cliente', 'SYNTH-A', 'contratos', MONTH, d), copied = result.filas.find(row => row.contrato === 'SYNTH-MAIN')!;
  copied.costSources[0].shares[0].clientCodes.push('OUTPUT-ONLY'); copied.billedIncome.lines[0].normalized.quantity = 'OUTPUT-ONLY';
  assert.deepEqual(f, original, 'las estructuras anidadas de salida no mutan el payload');
  const malformed = fixture(); main(malformed).billedIncome = { lines: null }; main(malformed).costSources[0].shares = null; main(malformed).reconciliation = { destinations: null };
  unchanged(before, malformed);
});
