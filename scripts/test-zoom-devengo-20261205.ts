import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { imputeInvoices } from '../lib/rentabilidad/engine';
import { INITIAL_COST_RULES, STAGING_SERVICE_COST_RULES } from '../lib/rentabilidad/defaults';
import { allocateServiceCents, devengarOperacionServicio, serviceAccrualInMonth, STAGING_SERVICES_DEVENGO_POLICY } from '../lib/rentabilidad/devengo-servicios';
import type { ServicePeriodEvidence } from '../lib/rentabilidad/devengo-servicios';
import { resolveZoomServicePeriod } from '../lib/rentabilidad/zoom-devengo';

const policy = STAGING_SERVICES_DEVENGO_POLICY;
const source = 'factura:SYNTH-ZOOM-20261205:linea:0';
const period = (fields: Partial<ServicePeriodEvidence> = {}): ServicePeriodEvidence => ({ start: '2026-11-29', end: '2027-11-29', endInclusive: false, validated: true, evidence: 'SYNTH-REVIEWED-WINDOW', cycleMonths: 12, ...fields });
const invoice = (fields: any = {}) => ({ id: 'SYNTH-ZOOM-20261205', provider: 'Westelco', date: '2026-11-30T12:00:00Z', base: '120.01', estado: 'CONTABILIZADA', lines: [{ descripcion: 'Zoom Annual', importeNeto: '120.01' }], ...fields });
const options = (fields: any = {}) => ({ approvedPolicy: policy, approvedPeriods: { [source]: period() }, validatedSourceKeys: [source], ...fields });

// SYNTH fixtures exercise the algorithm; they are never represented as actual invoices.
test('Zoom: fechas de cabecera se conservan aunque descripción no contenga fechas', () => {
  const result = imputeInvoices([invoice({ servicePeriod: '29/11/2026 a 29/11/2027' })], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
  assert.equal(result.serviceOperations?.[0].cost?.original.period?.start, '2026-11-29');
  assert.equal(result.serviceOperations?.[0].cost?.monthly, null);
  assert.equal(result.serviceOperations?.[0].cost?.original.period?.validated, false);
});
test('Zoom: fechas de línea y cabecera discrepantes no se ocultan por aprobación parcial', () => {
  const result = imputeInvoices([invoice({ servicePeriod: '01/10/2026 a 01/10/2027', lines: [{ descripcion: '29/11/2026 a 29/11/2027', importeNeto: '120.01' }] })], STAGING_SERVICE_COST_RULES, options());
  assert.equal(result.costs.length, 0); assert.equal(result.serviceOperations?.[0].cost?.state, 'CONFLICTO');
  assert.ok(result.serviceOperations?.[0].cost?.reasons.includes('ZOOM_PERIODOS_DISCREPANTES'));
});
test('Zoom: evidencia revisada no reemplaza silenciosamente fechas documentales distintas', () => {
  const result = resolveZoomServicePeriod({ sourceKey: source, lineDescription: '29/11/2026 a 29/11/2027', approvedPeriod: period({ start: '2026-10-29', end: '2027-10-29' }) });
  assert.ok(result.conflicts.includes('ZOOM_PERIODO_APROBADO_DISCREPANTE'));
});
test('Zoom: revisión explícita puede resolver fin inclusivo equivalente, no sumar un día', () => {
  const result = resolveZoomServicePeriod({ sourceKey: source, lineDescription: '29/11/2026 a 29/11/2027', approvedPeriod: period({ end: '2027-11-28', endInclusive: true }) });
  assert.deepEqual(result.conflicts, []); assert.equal(result.period?.endInclusive, true);
});
test('Zoom: mismo período repetido en línea/cabecera es una sola ventana', () => {
  const result = resolveZoomServicePeriod({ sourceKey: source, lineDescription: '29/11/2026 a 29/11/2027', invoicePeriod: '29/11/2026 a 29/11/2027', approvedPeriod: period() });
  assert.deepEqual(result.conflicts, []);
});
test('Zoom: Annual o factura no prueban período y fechas inválidas permanecen conflicto', () => {
  assert.equal(resolveZoomServicePeriod({ sourceKey: source, lineDescription: 'Annual 1 Year Prepay' }).period, null);
  assert.equal(resolveZoomServicePeriod({ sourceKey: source, lineDescription: '31/02/2026 a 28/02/2027' }).conflicts.length, 1);
  const r = imputeInvoices([invoice()], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
  assert.equal(r.costs.length, 0); assert.equal(r.serviceOperations?.[0].cost?.monthly, null);
});
test('Zoom: original anual en 12 ciclos exactos, intrames toca 13 meses naturales', () => {
  const r = imputeInvoices([invoice()], STAGING_SERVICE_COST_RULES, options());
  const leg = r.serviceOperations![0].cost!;
  assert.equal(leg.state, 'REAL'); assert.equal(leg.totalCents, '12001');
  assert.equal(new Set(leg.monthly!.map(r => r.cycle)).size, 12);
  assert.equal(new Set(leg.monthly!.map(r => r.month)).size, 13);
  assert.equal(leg.monthly!.reduce((s, r) => s + BigInt(r.amountCents), 0n), 12001n);
  const cycles = Array.from({ length: 12 }, (_, i) => leg.monthly!.filter(r => r.cycle === i + 1).reduce((s, r) => s + BigInt(r.amountCents), 0n).toString());
  assert.deepEqual(cycles, allocateServiceCents('12001', Array(12).fill(1)));
  assert.equal(serviceAccrualInMonth(leg, '2026-10'), '0');
  assert.ok(BigInt(serviceAccrualInMonth(leg, '2026-11')!) < 1001n);
  assert.ok(BigInt(serviceAccrualInMonth(leg, '2027-11')!) > 0n);
});
test('Zoom: precio unitario o coste ya devengado nunca se vuelve a dividir por 12', () => {
  for (const amountBasis of ['UNIT_PRICE', 'ALREADY_ACCRUED']) {
    const r = imputeInvoices([invoice({ amountBasis })], STAGING_SERVICE_COST_RULES, options());
    assert.equal(r.costs.length, 0); assert.equal(r.serviceOperations?.[0].cost?.monthly, null);
    assert.equal(r.serviceOperations?.[0].cost?.original.amountCents, '12001');
  }
});
test('Zoom: PENDIENTE_REVISION no se promueve a REAL aunque reciba período', () => {
  const r = imputeInvoices([invoice({ estado: 'PENDIENTE_REVISION' })], STAGING_SERVICE_COST_RULES, options());
  assert.equal(r.costs.length, 0); assert.equal(r.serviceOperations?.[0].cost?.state, 'PENDIENTE');
});
test('Zoom: nativo y OCR paralelos no duplican coste ni mutan fechas fiscales/tesorería', () => {
  const original = invoice({ transferDate: '2026-12-04', collectionDate: '2026-12-05', paymentDate: '2026-12-30', datosOcrRaw: { lineas: [{ descripcion: 'Otra fuente', importeNeto: '999.99' }] } });
  const before = JSON.stringify(original), r = imputeInvoices([original], STAGING_SERVICE_COST_RULES, options());
  assert.equal(JSON.stringify(original), before); assert.equal(r.serviceOperations?.length, 1);
  assert.equal(r.costs.reduce((s, r) => s + BigInt(r.amountCents), 0n), 12001n);
  assert.deepEqual(r.serviceOperations?.[0].cost?.original.financialDates, { invoice: original.date, transfer: original.transferDate, collection: original.collectionDate, payment: original.paymentDate });
});
test('Zoom: estimado y real son estados alternativos del único ledger, no sumandos', () => {
  const real = imputeInvoices([invoice()], STAGING_SERVICE_COST_RULES, options());
  const estimated = imputeInvoices([invoice({ status: 'ESTIMADO' })], STAGING_SERVICE_COST_RULES, options());
  assert.ok(real.costs.every(c => c.status === 'REAL')); assert.ok(estimated.costs.every(c => c.status === 'ESTIMADO'));
  assert.equal(real.costs.reduce((s, r) => s + BigInt(r.amountCents), 0n), estimated.costs.reduce((s, r) => s + BigInt(r.amountCents), 0n));
  assert.throws(() => imputeInvoices([invoice(), invoice()], STAGING_SERVICE_COST_RULES, options()), /DUPLICATE_SERVICE_OPERATION/);
});
test('Zoom: ingreso y coste independientes conservan sus períodos e importes', () => {
  const cost = imputeInvoices([invoice()], STAGING_SERVICE_COST_RULES, options()).serviceOperations![0].cost!.original;
  const result = devengarOperacionServicio({ operationKey: 'SYNTH-INCOME-COST', product: 'Zoom', income: { ...cost, sourceKey: 'SYNTH-INCOME', amountCents: '14990', period: period({ start: '2026-10-20', end: '2027-10-20' }) }, cost }, policy);
  assert.equal(result.income?.totalCents, '14990'); assert.equal(result.cost?.totalCents, '12001');
  assert.notDeepEqual(result.income?.period, result.cost?.period);
});
test('Zoom: legacy sin opt-in conserva salida previa; otras familias no usan resolvedor Zoom', () => {
  const fields = { servicePeriod: '29/11/2026 a 29/11/2027', lines: [{ descripcion: 'SYNTH cuota', importeNeto: '120.01' }] };
  for (const provider of ['Acens', 'Cloud 101', 'Google', 'Aire Networks', 'Wildix', 'Nominalia']) {
    const r = imputeInvoices([invoice({ ...fields, provider })], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.ok(r.serviceOperations?.every(o => !o.cost?.reasons.some(r => r.startsWith('ZOOM_'))) ?? true);
  }
  const legacyInvoice = invoice({ provider: 'West Telco' });
  assert.deepEqual(imputeInvoices([legacyInvoice], INITIAL_COST_RULES), imputeInvoices([legacyInvoice], INITIAL_COST_RULES, {}));
  assert.equal(imputeInvoices([legacyInvoice], INITIAL_COST_RULES).costs[0].amount, 120.01);
});

// Optional actual evidence, strictly offline. No DSN/env/database/network import.
const arg = process.argv.indexOf('--evidence');
const file = arg >= 0 ? resolve(process.argv[arg + 1]) : resolve(process.cwd(), '../privado/20261205-zoom-source-ro.json');
if (existsSync(file)) {
  const evidence = JSON.parse(readFileSync(file, 'utf8'));
  const invoices = evidence.invoices.map((r: any) => ({ ...r, lines: (r.nativeLines.length ? r.nativeLines : r.ocrLines).map((l: any) => ({ descripcion: l.description, importeNeto: l.netAmount })) }));
  test('REAL RO /741 y /739: bases completas una vez, ventanas anuales candidatas, jamás REAL', () => {
    const selected = invoices.filter((r: any) => ['2026/741', '2026/739'].includes(r.number));
    assert.equal(selected.length, 2);
    const r = imputeInvoices(selected, STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.equal(r.serviceOperations?.length, 5); assert.equal(r.costs.length, 0);
    assert.equal(r.serviceOperations?.reduce((s, o) => s + BigInt(o.cost!.original.amountCents!), 0n), 544458n);
    assert.ok(r.serviceOperations?.every(o => o.cost?.original.period?.cycleMonths === 12 && o.cost.monthly === null && o.cost.state === 'PENDIENTE'));
    assert.deepEqual(new Set(r.serviceOperations?.map(o => o.cost?.original.period?.start)), new Set(['2026-11-29', '2026-11-28']));
  });
  test('REAL RO /297 conserva 404.73 original; sin fechas no /12 ni segunda porción', () => {
    const r = imputeInvoices(invoices.filter((r: any) => r.number === '2026/297'), STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.equal(r.serviceOperations?.[0].cost?.original.amountCents, '40473');
    assert.equal(r.serviceOperations?.[0].cost?.original.period, null); assert.equal(r.costs.length, 0);
  });
  test('REAL RO once recibidas: 28554.58 original, ninguna validación inventada', () => {
    const r = imputeInvoices(invoices, STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.equal(r.serviceOperations?.reduce((s, o) => s + BigInt(o.cost!.original.amountCents!), 0n), 2855458n);
    assert.equal(r.costs.length, 0);
    assert.ok(r.serviceOperations?.every(o => o.cost?.state === 'PENDIENTE' && o.cost.monthly === null));
  });
} else if (arg >= 0) throw new Error('ZOOM_OFFLINE_EVIDENCE_REQUIRED');
else console.log('SKIP evidencia privada Zoom no instalada; ejecutar con --evidence <archivo RO>.');
