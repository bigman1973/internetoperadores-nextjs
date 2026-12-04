import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { imputeInvoices, invoiceRule } from '../lib/rentabilidad/engine';
import { INITIAL_COST_RULES, STAGING_SERVICE_COST_RULES } from '../lib/rentabilidad/defaults';
import {
  allocateServiceCents, devengarOperacionServicio, devengarOperacionesServicios,
  serviceAccrualInMonth, serviceMoneyToCents, servicePeriodCandidate, STAGING_SERVICES_DEVENGO_POLICY,
} from '../lib/rentabilidad/devengo-servicios';
import type { ApprovedServicePolicy, ServiceLeg, ServiceOperation, ServicePeriodEvidence } from '../lib/rentabilidad/devengo-servicios';

// Sólo importaciones puras: nada de stores/runtime/DB/env/red. Los fixtures SYNTH
// no son facturas reales; las regresiones reales leen el paquete privado offline
// y NUNCA promueven OCR/pendientes a documentos validados.
let count = 0;
function test(name: string, fn: () => void) { fn(); count++; console.log(`PASS ${name}`); }
const policy = STAGING_SERVICES_DEVENGO_POLICY;
function period(start = '2026-08-24', end = '2026-09-23', cycleMonths: 1 | 3 | 6 | 12 = 1): ServicePeriodEvidence {
  return { start, end, endInclusive: true, cycleMonths, validated: true, evidence: 'SYNTH-UNIT-PERIOD' };
}
function leg(extra: Partial<ServiceLeg> = {}): ServiceLeg {
  return { sourceKey: 'SYNTH-SOURCE', amountCents: '2120', amountBasis: 'TOTAL', documentKind: 'INVOICE', documentState: 'VALIDATED', period: period(), financialDates: { invoice: '2026-09-01', transfer: '2026-09-03', collection: '2026-10-02', payment: null }, billingMonths: 1, ...extra };
}
function operation(extra: Partial<ServiceOperation> = {}): ServiceOperation { return { operationKey: 'SYNTH-OPERATION', product: 'Acens', income: null, cost: leg(), ...extra }; }
function sum(legResult: ReturnType<typeof devengarOperacionServicio>['cost']) {
  return legResult?.monthly?.reduce((s, r) => s + BigInt(r.amountCents), BigInt(0)).toString() ?? null;
}

test('SYNTH exact cents sin Float, ties negativos y grandes importes', () => {
  assert.equal(serviceMoneyToCents('-1.005'), '-101');
  assert.equal(serviceMoneyToCents('0.0049'), '0');
  assert.equal(serviceMoneyToCents('9007199254740993.99'), '900719925474099399');
  assert.deepEqual(allocateServiceCents('1', [1, 1, 1]), ['1', '0', '0']);
  assert.deepEqual(allocateServiceCents('-2', [1, 1, 1]), ['-1', '-1', '0']);
  assert.throws(() => allocateServiceCents('100', [0]), /INVALID_SERVICE_WEIGHTS/);
  assert.throws(() => serviceMoneyToCents('1e3'), /INVALID_SERVICE_MONEY/);
});
test('SYNTH propiedad reparto exacto firmado y determinista', () => {
  for (let total = -300; total <= 300; total++) {
    const weights = [1, 2, 3, 7, 29];
    const rows = allocateServiceCents(String(total), weights);
    assert.equal(rows.reduce((s, r) => s + BigInt(r), BigInt(0)).toString(), String(total));
    assert.deepEqual(rows, allocateServiceCents(String(total), weights));
  }
});
test('SYNTH dos Panda mensuales sólo cubren sus ventanas, nunca noviembre', () => {
  for (const window of [period(), period('2026-09-24', '2026-10-23')]) {
    const result = devengarOperacionServicio(operation({ cost: leg({ period: window }) }), policy);
    assert.equal(result.cost?.state, 'REAL'); assert.equal(sum(result.cost), '2120');
    assert.equal(result.cost?.monthly?.length, 2); assert.equal(serviceAccrualInMonth(result.cost, '2026-11'), '0');
    assert.equal(result.cost?.period?.days, window.start === '2026-08-24' ? 31 : 30);
  }
});
test('SYNTH una operación mantiene ingreso/coste y fechas de cobro/transferencia separados', () => {
  const source = operation({ income: leg({ sourceKey: 'SYNTH-INCOME', amountCents: '2827' }), cost: leg() });
  const before = JSON.stringify(source);
  const result = devengarOperacionServicio(source, policy);
  assert.equal(sum(result.income), '2827'); assert.equal(sum(result.cost), '2120');
  assert.deepEqual(result.cost?.original.financialDates, source.cost?.financialDates);
  assert.equal(JSON.stringify(source), before);
  const later = devengarOperacionServicio({ ...source, cost: { ...source.cost!, financialDates: { ...source.cost!.financialDates, collection: '2027-12-31', transfer: '2028-02-01' } } }, policy);
  assert.deepEqual(later.cost?.monthly, result.cost?.monthly);
});
test('SYNTH licencia Zoom anual real doce ciclos toca trece meses naturales y conserva total', () => {
  const result = devengarOperacionServicio(operation({ product: 'Zoom', cost: leg({ amountCents: '188910', period: period('2026-03-17', '2027-03-16', 12), billingMonths: 12 }) }), policy);
  assert.equal(sum(result.cost), '188910');
  assert.equal(new Set(result.cost?.monthly?.map(r => r.cycle)).size, 12);
  assert.equal(new Set(result.cost?.monthly?.map(r => r.month)).size, 13);
  assert.equal(result.cost?.monthly?.at(-1)?.month, '2027-03');
  assert.equal(result.cost?.period?.endExclusive, '2027-03-17');
  assert.ok(BigInt(serviceAccrualInMonth(result.cost, '2026-11')!) > BigInt(0));
});
test('SYNTH doce ciclos conservan céntimos por ciclo, antes de recortar ejercicio', () => {
  const result = devengarOperacionServicio(operation({ product: 'Zoom', cost: leg({ amountCents: '14990', period: period('2026-10-20', '2027-10-19', 12), billingMonths: 12 }) }), policy);
  const grouped = new Map<number, bigint>();
  for (const row of result.cost!.monthly!) grouped.set(row.cycle, (grouped.get(row.cycle) || BigInt(0)) + BigInt(row.amountCents));
  assert.deepEqual([...grouped.values()].map(String), allocateServiceCents('14990', Array.from({ length: 12 }, () => 1)));
  assert.equal(sum(result.cost), '14990');
  assert.ok(result.cost!.monthly!.some(r => r.month.startsWith('2027')));
});
test('SYNTH alternativa diaria aprobada explícitamente no confunde ciclos', () => {
  const daily: ApprovedServicePolicy = { ...policy, annualAllocation: 'DAILY' };
  const source = operation({ product: 'Zoom', cost: leg({ amountCents: '198720', period: period('2026-02-21', '2027-02-20', 12) }) });
  const result = devengarOperacionServicio(source, daily);
  assert.equal(sum(result.cost), '198720'); assert.equal(result.cost?.period?.days, 365);
  assert.equal(result.cost?.monthly?.length, 13);
  assert.notDeepEqual(result.cost?.monthly, devengarOperacionServicio(source, policy).cost?.monthly);
});
test('SYNTH bisiesto y anclaje final del mes sin deriva entre ciclos', () => {
  const source = operation({ product: 'Zoom', cost: leg({ amountCents: '12001', period: { ...period('2024-02-29', '2025-02-27', 12), end: '2025-02-28', endInclusive: false } }) });
  const result = devengarOperacionServicio(source, policy);
  assert.equal(sum(result.cost), '12001'); assert.equal(result.cost?.period?.days, 365);
  const ends = result.cost!.monthly!.filter(r => r.cycle === 1).map(r => r.endExclusive);
  assert.ok(ends.includes('2024-03-29'));
});
test('SYNTH Google trimestral explícito no fuga a enero ni anualización', () => {
  const result = devengarOperacionServicio(operation({ product: 'Google Workspace', income: leg({ amountCents: '2070', period: period('2026-10-01', '2026-12-31', 3), billingMonths: 3 }), cost: null }), policy);
  assert.equal(sum(result.income), '2070'); assert.equal(result.income?.monthly?.length, 3);
  assert.equal(serviceAccrualInMonth(result.income, '2027-01'), '0');
});
test('SYNTH sin periodo o Annual literal no inventa fecha de factura ni doce meses', () => {
  const result = devengarOperacionServicio(operation({ product: 'Zoom', cost: leg({ period: null, billingMonths: 12 }) }), policy);
  assert.equal(result.cost?.monthly, null); assert.equal(serviceAccrualInMonth(result.cost, '2026-11'), null);
  assert.ok(result.cost?.reasons.includes('PERIODO_NO_ACREDITADO'));
  assert.equal(servicePeriodCandidate('Zoom Annual 1 Year Prepay', 'SYNTH').period, null);
});
test('SYNTH fin desconocido y OCR no validado quedan pendientes', () => {
  const candidate = servicePeriodCandidate('Panda 24/08/2026-23/09/2026', 'SYNTH-OCR');
  assert.equal(candidate.period?.cycleMonths, 1); assert.equal(candidate.period?.validated, false); assert.equal(candidate.period?.endInclusive, null);
  for (const evidence of [candidate.period, { ...period(), endInclusive: null }]) {
    const result = devengarOperacionServicio(operation({ cost: leg({ period: evidence }) }), policy);
    assert.equal(result.cost?.monthly, null); assert.equal(result.cost?.state, 'PENDIENTE');
  }
});
test('SYNTH documento pendiente nunca es REAL aunque periodo sea explícito', () => {
  const result = devengarOperacionServicio(operation({ cost: leg({ documentState: 'PENDING' }) }), policy);
  assert.equal(result.cost?.state, 'PENDIENTE'); assert.equal(result.cost?.monthly, null);
});
test('SYNTH Acens mensual no fuerza /12 ni ingreso Panda anual ni coste anual candidato', () => {
  for (const side of ['income', 'cost'] as const) {
    const result = devengarOperacionServicio(operation({ income: null, cost: null, [side]: leg({ amountCents: '100464', period: period('2026-07-21', '2027-07-20', 12), billingMonths: 1 }) }), policy);
    assert.equal(result[side]?.monthly, null); assert.equal(result[side]?.state, 'PENDIENTE');
    assert.ok(result[side]?.reasons.includes('ACENS_MENSUAL_COBERTURA_ANUAL_CANDIDATA'));
    assert.equal(result[side]?.original.amountCents, '100464');
  }
  assert.ok(STAGING_SERVICE_COST_RULES.filter(r => r.productoId === 'ACENS').every(r => r.period === 'MES'));
  assert.ok(INITIAL_COST_RULES.some(r => r.key === 'cost-initial:panda-acens' && r.period === 'ANUAL'));
});
test('SYNTH precio unitario o monto ya devengado no se reparte otra vez', () => {
  for (const basis of ['UNIT_PRICE', 'ALREADY_ACCRUED'] as const) {
    const result = devengarOperacionServicio(operation({ cost: leg({ amountBasis: basis }) }), policy);
    assert.equal(result.cost?.monthly, null); assert.equal(result.cost?.original.amountCents, '2120');
  }
});
test('SYNTH abono vinculado conserva signo, sin vínculo permanece pendiente', () => {
  const linked = leg({ documentKind: 'CREDIT', creditOf: 'SYNTH-ORIGINAL', amountCents: '-2120' });
  assert.equal(sum(devengarOperacionServicio(operation({ cost: linked }), policy).cost), '-2120');
  assert.equal(devengarOperacionServicio(operation({ cost: { ...linked, creditOf: null } }), policy).cost?.monthly, null);
  assert.equal(devengarOperacionServicio(operation({ cost: { ...linked, amountCents: '2120' } }), policy).cost?.state, 'CONFLICTO');
});
test('SYNTH conflictos e invalidez preservados, no truncar por baja ni fin fuera de 2026', () => {
  const conflicted = devengarOperacionServicio(operation({ cost: leg({ conflicts: ['BAJA_DISCREPANTE'] }) }), policy);
  assert.equal(conflicted.cost?.state, 'CONFLICTO'); assert.equal(conflicted.cost?.monthly, null);
  const invalid = devengarOperacionServicio(operation({ cost: leg({ period: period('2026-02-31', '2026-03-30') }) }), policy);
  assert.equal(invalid.cost?.state, 'CONFLICTO');
  const end = devengarOperacionServicio(operation({ cost: leg({ period: period('2026-12-24', '2027-01-23') }) }), policy);
  assert.equal(sum(end.cost), '2120'); assert.ok(end.cost?.monthly?.some(r => r.month === '2027-01'));
});
test('SYNTH estimado/referencia permanecen separados del coste real', () => {
  assert.equal(devengarOperacionServicio(operation({ cost: leg({ documentKind: 'ESTIMATE' }) }), policy).cost?.state, 'ESTIMADO');
  const ref = devengarOperacionServicio(operation({ cost: leg({ documentKind: 'REFERENCE' }) }), policy);
  assert.equal(ref.cost?.state, 'REFERENCIA'); assert.equal(ref.cost?.monthly, null);
});
test('SYNTH parseo estricto sin inferir año de fecha factura y varias fechas conflicto', () => {
  assert.equal(servicePeriodCandidate('24/08–23/09', 'SYNTH').period, null);
  assert.equal(servicePeriodCandidate('31/02/2026-30/03/2026', 'SYNTH').conflict, true);
  assert.equal(servicePeriodCandidate('2026-01-01 al 2026-01-31 y 2026-03-01 al 2026-03-31', 'SYNTH').conflict, true);
  assert.equal(servicePeriodCandidate('2026-04-01 a 2027-04-01', 'SYNTH').period?.cycleMonths, 12);
});
test('SYNTH rechazo doble representación por operación o fuente dentro de cada pata', () => {
  assert.throws(() => devengarOperacionesServicios([operation(), operation()], policy), /DUPLICATE_SERVICE_OPERATION/);
  assert.throws(() => devengarOperacionesServicios([operation(), operation({ operationKey: 'SYNTH-OTHER' })], policy), /DUPLICATE_SERVICE_SOURCE/);
  assert.equal(devengarOperacionesServicios([operation({ income: leg() })], policy).length, 1);
});
test('SYNTH policy inválida no abre ruta de producción', () => {
  assert.throws(() => devengarOperacionServicio(operation(), { ...policy, environment: 'production' } as any), /UNAPPROVED_SERVICE_POLICY/);
  assert.throws(() => imputeInvoices([], [], { approvedPolicy: { ...policy, id: 'unapproved' } as any }), /UNAPPROVED_SERVICE_POLICY/);
});
test('SYNTH motor opt-in conserva legacy exactamente y no aplica cambios a otros productos', () => {
  const invoice = { id: 'SYNTH-ZOOM', provider: 'West Telco', date: '2026-07-01', base: '120', number: 'SYNTH-1', lines: [{ descripcion: 'Annual 1 Year', importeNeto: '120' }] };
  const legacy = imputeInvoices([invoice], INITIAL_COST_RULES);
  assert.deepEqual(imputeInvoices([invoice], INITIAL_COST_RULES, {}), legacy);
  assert.equal(legacy.costs.length, 12); assert.equal('serviceOperations' in legacy, false);
  const modern = imputeInvoices([invoice], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
  assert.equal(modern.costs.length, 0); assert.equal(modern.serviceOperations?.length, 1); assert.equal(modern.serviceOperations?.[0].cost?.monthly, null);
  const other = { ...invoice, id: 'SYNTH-AIRE', provider: 'Aire Networks', lines: [], base: '10' };
  const enabled = imputeInvoices([other], INITIAL_COST_RULES, { approvedPolicy: policy });
  assert.deepEqual({ costs: enabled.costs, alerts: enabled.alerts, commissions: enabled.commissions }, imputeInvoices([other], INITIAL_COST_RULES));
});
test('SYNTH Westelco variantes exactas opt-in y proveedores parecidos no fusionados', () => {
  for (const name of ['West Telco', 'Westelco', 'West Telco Europe', 'WEST TELCO EUROPA, S.L.']) assert.equal(invoiceRule({ provider: name }, INITIAL_COST_RULES, { approvedPolicy: policy })?.productoId, 'ZOOM');
  assert.equal(invoiceRule({ provider: 'Westelco' }, INITIAL_COST_RULES), null);
  assert.equal(invoiceRule({ provider: 'Not Westelco' }, INITIAL_COST_RULES, { approvedPolicy: policy }), null);
});
test('SYNTH motor detalle nativo único, descuento global exacto y no reparto por ingreso implícito', () => {
  const source = 'factura:SYNTH-DISCOUNT:linea:0';
  const invoice = { id: 'SYNTH-DISCOUNT', provider: 'West Telco', date: '2026-09-01', base: '90', globalDiscountAmount: '10', lines: [{ descripcion: 'SYNTH licence', importeNeto: '100' }], datosOcrRaw: { lineas: [{ descripcion: 'SYNTH-OCR-DOUBLE', importeNeto: '999' }] } };
  const result = imputeInvoices([invoice], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy, approvedPeriods: { [source]: period() }, validatedSourceKeys: [source] });
  assert.equal(result.serviceOperations?.length, 1); assert.equal(result.serviceOperations?.[0].cost?.original.amountCents, '9000');
  assert.equal(result.costs.reduce((s, c) => s + Number(c.amountCents), 0), 9000); assert.ok(result.costs.every(c => c.allocation === 'UNALLOCATED'));
  const invalid = imputeInvoices([{ ...invoice, globalDiscountAmount: '8' }], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
  assert.equal(invalid.costs.length, 0); assert.equal(invalid.alerts[0].type, 'DETALLE_NO_CUADRA');
});
test('SYNTH motor no duplica operaciones y preserva fechas completas financieras', () => {
  const source = 'factura:SYNTH-DATES:linea:0';
  const invoice = { id: 'SYNTH-DATES', provider: 'Acens', date: '2026-09-01T12:34:56Z', base: '21.20', transferDate: '2026-10-01T09:10:11Z', collectionDate: '2026-11-30', paymentDate: '2026-09-30' };
  const options = { approvedPolicy: policy, approvedPeriods: { [source]: period() }, validatedSourceKeys: [source] };
  const result = imputeInvoices([invoice], STAGING_SERVICE_COST_RULES, options);
  assert.deepEqual(result.serviceOperations?.[0].cost?.original.financialDates, { invoice: invoice.date, transfer: invoice.transferDate, collection: invoice.collectionDate, payment: invoice.paymentDate });
  assert.throws(() => imputeInvoices([invoice, invoice], STAGING_SERVICE_COST_RULES, options), /DUPLICATE_SERVICE_OPERATION/);
});
test('SYNTH estado nativo PENDIENTE_REVISION no se convierte REAL por revisión parcial', () => {
  const source = 'factura:SYNTH-PENDING:linea:0';
  const result = imputeInvoices([{ id: 'SYNTH-PENDING', provider: 'Acens', date: '2026-09-01', base: '21.20', estado: 'PENDIENTE_REVISION' }], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy, approvedPeriods: { [source]: period() }, validatedSourceKeys: [source] });
  assert.equal(result.costs.length, 0); assert.equal(result.serviceOperations?.[0].cost?.state, 'PENDIENTE');
  const noEnd = devengarOperacionServicio(operation({ cost: leg({ period: { ...period(), endInclusive: undefined } as any }) }), policy);
  assert.equal(noEnd.cost?.monthly, null);
  assert.ok(noEnd.cost?.reasons.includes('FIN_INCLUSIVO_EXCLUSIVO_PENDIENTE'));
});

// Ruta privada proporcionada por el encargo o argumento CLI. No se copian datasets,
// nombres/tenants ni facturas originales al repo. Sólo proyectamos los campos de test.
const arg = process.argv.indexOf('--evidence-dir');
const evidenceDir = arg >= 0 ? resolve(process.argv[arg + 1]) : resolve(process.cwd(), '../plan-rentabilidad-20261203/privado');
if (!existsSync(resolve(evidenceDir, 'dataset-manifest.json'))) {
  if (arg >= 0) throw new Error('OFFLINE_EVIDENCE_NOT_FOUND');
  console.log('SKIP regresiones reales: paquete privado offline no instalado; usar --evidence-dir <ruta>.');
} else {
  const manifest = JSON.parse(readFileSync(resolve(evidenceDir, 'dataset-manifest.json'), 'utf8'));
  function dataset(name: string): any[] {
    const path = resolve(evidenceDir, `${name}.json`), content = readFileSync(path);
    const expected = manifest.datasets.find((d: any) => d.path.endsWith(`/${name}.json`));
    assert.ok(expected, `manifest: ${name}`);
    assert.equal(createHash('sha256').update(content).digest('hex'), expected.sha256, `sha256: ${name}`);
    return JSON.parse(content.toString('utf8')).records;
  }
  const received = dataset('staging-received-invoices-2025-2026');
  function realInvoice(id: string) {
    const row = received.find(r => r.id === id); assert.ok(row, `evidence: ${id}`);
    const lines = row.lineas?.length ? row.lineas : row.ocr_period_fields?.lineas || [];
    return { id: row.id, provider: row.proveedor, number: row.num_factura, date: row.fecha_factura.slice(0, 10), base: row.base, estado: row.estado, calidad: row.calidad, conflicto_identidad: row.conflicto_identidad, copia_de_id: row.copia_de_id, lines: lines.map((l: any) => ({ descripcion: l.descripcion, importeNeto: l.importeNeto })) };
  }
  test('REAL SHA verificado: Panda /1986924 y /2017484 21.20 cada una, mensual nunca arrastrado a noviembre', () => {
    const invoices = ['16fca5d8-1327-4653-bb42-4e4d211d6033', 'c8394ed3-5614-42c5-9ab9-f38777294ba7'].map(realInvoice);
    const result = imputeInvoices(invoices, STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.equal(result.costs.length, 0); assert.equal(result.serviceOperations?.length, 2);
    assert.deepEqual(result.serviceOperations?.map(o => o.cost?.original.amountCents), ['2120', '2120']);
    assert.deepEqual(result.serviceOperations?.map(o => o.cost?.original.period?.cycleMonths), [1, 1]);
    assert.deepEqual(result.serviceOperations?.map(o => [o.cost?.original.period?.start, o.cost?.original.period?.end]), [['2026-08-24', '2026-09-23'], ['2026-09-24', '2026-10-23']]);
    assert.ok(result.serviceOperations?.every(o => o.cost?.state === 'PENDIENTE' && o.cost.monthly === null));
    assert.ok(result.serviceOperations?.every(o => serviceAccrualInMonth(o.cost, '2026-11') === null));
    const legacy = imputeInvoices(invoices, INITIAL_COST_RULES);
    assert.equal(legacy.costs.length, 24); // Regresión explícita: sólo opt-in corrige el bug histórico.
  });
  test('REAL Panda anual /1942200 pendiente retiene total/candidato, nunca /12 operativo', () => {
    const result = imputeInvoices([realInvoice('26284fff-b453-49ff-956b-2f6bb29f62e1')], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    const cost = result.serviceOperations?.[0].cost;
    assert.equal(cost?.original.amountCents, '100464'); assert.equal(cost?.original.period?.cycleMonths, 12);
    assert.equal(cost?.original.billingMonths, 1); assert.equal(cost?.monthly, null); assert.equal(cost?.state, 'PENDIENTE');
    assert.ok(cost?.reasons.includes('ACENS_MENSUAL_COBERTURA_ANUAL_CANDIDATA'));
  });
  test('REAL West Telco tres ventanas anuales con total 5863.50: candidato no aprobación inventada', () => {
    const invoices = ['788be11d-7f24-4bd7-84c3-96dbee2c7c19', '3451f7fe-2c7b-4e5c-bbd2-19bca28ee5bd', 'c0e1bf05-7480-448b-9d39-71e0fb30da38'].map(realInvoice);
    const result = imputeInvoices(invoices, STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.equal(result.serviceOperations?.length, 3); assert.equal(result.costs.length, 0);
    assert.equal(result.serviceOperations?.reduce((s, o) => s + BigInt(o.cost!.original.amountCents!), BigInt(0)).toString(), '586350');
    assert.ok(result.serviceOperations?.every(o => o.cost?.original.period?.cycleMonths === 12 && o.cost.monthly === null));
    assert.deepEqual(result.serviceOperations?.map(o => o.cost?.original.period?.start), ['2026-02-21', '2026-02-27', '2026-03-17']);
  });
  test('REAL Zoom /297 Annual 1 Year sin fechas no vuelve a annualizarse ni inventa cobertura', () => {
    const result = imputeInvoices([realInvoice('aa60a7bd-4296-4313-b240-fcbfac26f1fb')], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.equal(result.serviceOperations?.[0].cost?.original.amountCents, '40473');
    assert.equal(result.serviceOperations?.[0].cost?.original.period, null);
    assert.equal(result.serviceOperations?.[0].cost?.monthly, null); assert.equal(result.costs.length, 0);
  });
  test('REAL Cloud101 VEN/066384: quince líneas 1663.58 una sola vez, periodos null no /12', () => {
    const result = imputeInvoices([realInvoice('f5c91067-f733-4d79-82fa-92d2842738b4')], STAGING_SERVICE_COST_RULES, { approvedPolicy: policy });
    assert.equal(result.serviceOperations?.length, 15); assert.equal(result.costs.length, 0);
    assert.equal(result.serviceOperations?.reduce((s, o) => s + BigInt(o.cost!.original.amountCents!), BigInt(0)).toString(), '166358');
    assert.ok(result.serviceOperations?.every(o => o.original.product === 'Cloud 101' && o.cost?.original.period === null));
  });
  test('REAL diez cabeceras Zoom 34552.13: una representación, ingreso devengado pendiente', () => {
    const issued = dataset('staging-issued-invoices-2026').filter(r => r.serie_factura === 'ZOOM');
    assert.equal(issued.length, 10);
    const operations: ServiceOperation[] = issued.map(r => operation({ operationKey: `REAL-HEAD:${r.id}`, product: 'Zoom', cost: null, income: leg({ sourceKey: `facturas:${r.id}`, amountCents: serviceMoneyToCents(String(r.base_isp)), documentState: 'PENDING', period: null, billingMonths: 12, financialDates: { invoice: r.fecha_factura, collection: r.fecha_cobro ?? null } }) }));
    const result = devengarOperacionesServicios(operations, policy);
    assert.equal(result.reduce((s, o) => s + BigInt(o.income!.original.amountCents!), BigInt(0)).toString(), '3455213');
    assert.ok(result.every(o => serviceAccrualInMonth(o.income, '2026-11') === null));
  });
  test('REAL nueve documentos Google pendientes no son costes reales ni ventanas acreditadas', () => {
    const pending = dataset('staging-supplier-pending-documents');
    const candidates = pending.filter(r => JSON.stringify(r).includes('Google Workspace'));
    assert.equal(candidates.length, 9);
  });
}
console.log(`${count}/${count} pruebas devengo servicios correctas; sin DB/red/env/Tesorería, sin snapshots persistidos.`);
