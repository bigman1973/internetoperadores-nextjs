import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_COST_RULES } from '../lib/rentabilidad/defaults';
import { invoiceRule } from '../lib/rentabilidad/engine';
import {
  PR18_DRAXTON_TELECOM_DATA as data,
  PR18_DRAXTON_TELECOM_MONTHS as months,
  getPr18DraxtonTelecomMonth as month,
  type Pr18DraxtonTelecomDocument,
} from '../lib/rentabilidad/pr18-draxton-telecom-data';

// Exact signed fixed point for sums of source header bases (up to four decimals).
// Round only the final sum to cents, never every header before adding.
function units(value: number): bigint {
  const text = String(value);
  assert.match(text, /^-?\d+(?:\.\d{1,4})?$/);
  const negative = text.startsWith('-');
  const [integer, fraction = ''] = text.replace(/^-/, '').split('.');
  const result = BigInt(integer) * BigInt(10000) + BigInt(fraction.padEnd(4, '0'));
  return negative ? -result : result;
}
function sum(values: readonly number[]): number {
  const exact = values.reduce((s, n) => s + units(n), BigInt(0));
  const cents = (exact < BigInt(0) ? -BigInt(1) : BigInt(1)) * (((exact < BigInt(0) ? -exact : exact) + BigInt(50)) / BigInt(100));
  return Number(cents) / 100;
}
const emitted = (row: (typeof months)[number]) => row.documents.filter(d => d.role === 'INVOICE_MONTH');
const suppliers = (docs: readonly Pr18DraxtonTelecomDocument[]) => docs.filter(d => d.kind !== 'DRAXTON_SALE');
const subtotalOrNull = (docs: readonly Pr18DraxtonTelecomDocument[]) => docs.length ? sum(docs.map(d => d.base)) : null;

test('Doce meses ordenados; diciembre abierto y ausencia no convertida en cero', () => {
  assert.deepEqual(months.map(m => m.mes), Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`));
  assert.ok(months.slice(0, 11).every(m => m.periodState === 'PROVISIONAL'));
  assert.equal(month('2026-12')?.periodState, 'OPEN');
  assert.equal(month('2026-11')?.telefonicaInvoicedIo, null);
  assert.equal(month('2026-12')?.cuotaFacturadaDrax, null);
  assert.equal(month('2026-11')?.creditIo, null);
  assert.equal(month('2025-12'), null);
});

test('GGCC: siete cuotas = 6.429,04; vigencia desde abril, sin reabrir contratos de referencia', () => {
  assert.equal(data.contract.id, 'a3764dad-2b78-4444-aed7-375e8fe1fc73');
  assert.equal(data.contract.start, '2026-04-01');
  assert.equal(data.contract.finish, '2028-02-20');
  assert.equal(sum(data.contract.sites.map(s => s.monthlyQuota)), 6429.04);
  assert.deepEqual(data.contract.sites.map(s => s.contractCode), ['5757', '5759', '5760', '5761', '5762', '5763', '5764']);
  assert.ok(data.contract.sites.every(s => s.lineIdentity === null && s.referenceEnd === '2026-10-31'));
  assert.ok(months.every(m => m.quotaGGCC === (m.mes < '2026-04' ? 0 : 6429.04)));
  assert.equal(sum(months.slice(0, 11).map(m => m.quotaGGCC)), 51432.32);
});

test('Cada coste módulo conserva observado + estimado, y suma exactamente sus fuentes sin documentos nuevos', () => {
  for (const m of months) {
    assert.equal(m.telefonicaModuleCost, sum([m.telefonicaModuleObservedCost, m.telefonicaModuleEstimatedCost]), m.mes);
    assert.equal(m.telefonicaModuleCost, sum(m.moduleComponents.map(c => c.amount)), m.mes);
    assert.equal(m.telefonicaModuleObservedCost, sum(m.moduleComponents.filter(c => c.state === 'REAL').map(c => c.amount)), m.mes);
    assert.equal(m.telefonicaModuleEstimatedCost, sum(m.moduleComponents.filter(c => c.state === 'ESTIMADO').map(c => c.amount)), m.mes);
    assert.equal(new Set(m.moduleComponents.map(c => c.sourceKey)).size, m.moduleComponents.length);
    for (const component of m.moduleComponents) {
      const document = m.documents.find(d => d.id === component.documentId);
      assert.ok(document, `${m.mes}: ${component.documentId}`);
      assert.equal(document.destination, 'DRAXTON_TELECOM');
      assert.equal(document.kind, 'SUPPLIER_INVOICE');
      assert.ok(component.lineIndex >= 0);
    }
  }
});

test('Facturas por emisión: solo role INVOICE_MONTH, cabecera una vez y créditos ya dentro', () => {
  let invoiceCount = 0;
  for (const m of months) {
    assert.equal(new Set(m.documents.map(d => `${d.kind}:${d.id}`)).size, m.documents.length);
    const docs = suppliers(emitted(m));
    invoiceCount += docs.length;
    assert.ok(docs.every(d => d.fecha.startsWith(m.mes)));
    assert.equal(m.telefonicaInvoicedIo, subtotalOrNull(docs));
    const io = docs.filter(d => d.destination === 'IO_TELECOM');
    const draxton = docs.filter(d => d.destination === 'DRAXTON_TELECOM');
    assert.equal(m.telefonicaIoProductInvoiced, subtotalOrNull(io));
    assert.equal(m.telefonicaDraxtonInvoicedIo, subtotalOrNull(draxton));
    assert.equal(m.creditIo, io.length ? sum(io.filter(d => d.base < 0).map(d => d.base)) : null);
    if (docs.length) assert.equal(m.telefonicaInvoicedIo, sum([m.telefonicaIoProductInvoiced ?? 0, m.telefonicaDraxtonInvoicedIo ?? 0]));
    else assert.equal(m.invoiceCoverage, 'NO_DOCUMENTS_IN_COPY');
  }
  assert.equal(invoiceCount, 293);
  assert.equal(month('2026-01')?.telefonicaInvoicedIo, 4686.21);
  assert.equal(month('2026-05')?.telefonicaIoProductInvoiced, 437.65);
  assert.equal(month('2026-06')?.telefonicaInvoicedIo, 6938.19);
  assert.equal(month('2026-06')?.telefonicaDraxtonInvoicedIo, 3767.27);
});

test('Reglas actuales verificadas con invoiceRule puro para todas las cabeceras; no mapping global por proveedor', () => {
  for (const m of months) for (const d of suppliers(emitted(m))) {
    const rule = invoiceRule({ number: d.numero, provider: d.proveedor }, INITIAL_COST_RULES);
    assert.ok(rule, d.numero);
    assert.equal(rule.productoId, d.destination === 'DRAXTON_TELECOM' ? 'DRAXTON_TELECO' : 'TELEFONICA', d.numero);
    assert.ok(!String(d.proveedor).toLowerCase().includes('soluciones'));
  }
  const ordinary = invoiceRule({ number: 'TA-UNLINKED', provider: 'Telefónica de España' }, INITIAL_COST_RULES);
  assert.equal(ordinary?.productoId, 'TELEFONICA');
});

test('AC006 y AC021: negativos correctos, ambos IO; nada se traslada a Draxton y A/B descartados', () => {
  const may = month('2026-05')!;
  const credits = emitted(may).filter(d => d.numero === 'AC-E6TG-100006' || d.numero === 'AC-E6TG-100021');
  assert.equal(credits.length, 2);
  assert.deepEqual(credits.map(d => d.id).sort(), ['851eb588-5a28-4ef7-bd13-7ce9fd1d8602', 'ef169b7b-fd92-4099-b417-9bffb506dc9d'].sort());
  assert.ok(credits.every(d => d.base === -1658.89 && d.destination === 'IO_TELECOM' && d.kind === 'SUPPLIER_CREDIT'));
  assert.equal(sum(credits.map(d => d.base)), -3317.78);
  assert.equal(may.creditIo, -3317.78);
  assert.equal(data.invariants.creditDestination, 'IO_TELECOM');
  assert.equal(data.invariants.scenariosDiscarded, true);
  assert.equal(data.invariants.adjustmentToIo, 0);
  assert.equal(data.invariants.adjustmentToDraxton, 0);
  assert.ok(months.every(m => m.moduleComponents.every(c => !credits.some(d => d.id === c.documentId))));
});

test('No adición: conservar coste actual frente a factura, contrato y abono como comparativos independientes', () => {
  assert.equal(data.invariants.additiveCost, false);
  assert.equal(month('2026-05')?.telefonicaModuleCost, 2713.08);
  assert.equal(month('2026-06')?.telefonicaModuleCost, 2713.08);
  assert.equal(month('2026-10')?.telefonicaModuleCost, 4796.14);
  assert.equal(month('2026-11')?.telefonicaModuleCost, 4796.14);
  assert.equal(month('2026-06')?.supplierContractedMonthlyReference, 5198.2);
  const june = month('2026-06')!;
  assert.notEqual(june.telefonicaModuleCost, sum([2713.08, june.telefonicaInvoicedIo!]));
  assert.notEqual(june.telefonicaModuleCost, sum([2713.08, june.supplierContractedMonthlyReference!]));
  assert.notEqual(month('2026-05')?.telefonicaModuleCost, sum([2713.08, -3317.78]));
});

test('Cambio Barcelona exacto: julio parcial, agosto completo, diferencia 2.083,06 ya incorporada', () => {
  const bcn = (m: string) => month(m)!.moduleComponents.filter(c => c.label === 'C.M ACC. DI-FUS 1 GBPS');
  assert.equal(bcn('2026-06').length, 0);
  assert.equal(sum(bcn('2026-07').map(c => c.amount)), 1110.97);
  assert.equal(bcn('2026-07')[0].documentId, '43da218e-591e-489b-b56d-e9536d3fd574');
  assert.equal(bcn('2026-07')[0].lineIndex, 1);
  assert.equal(bcn('2026-08')[0].documentId, 'fba0e8c9-f35c-4539-b054-a3d42595a5b6');
  assert.equal(bcn('2026-08')[0].lineIndex, 4);
  assert.equal(bcn('2026-08')[0].amount, 2083.06);
  assert.equal(bcn('2026-11')[0].state, 'ESTIMADO');
  assert.equal(sum([month('2026-10')!.telefonicaModuleCost, -month('2026-06')!.telefonicaModuleCost]), 2083.06);
});

test('Desfase factura/devengo: VA junio apoya abril–mayo; estimación no es factura nueva', () => {
  const april = month('2026-04')!;
  const june = month('2026-06')!;
  const va = april.documents.find(d => d.numero === 'VAF6TF000078')!;
  assert.equal(va.role, 'MODULE_SOURCE_REFERENCE');
  assert.equal(va.fecha, '2026-06-19');
  assert.equal(va.base, 2108.38);
  assert.equal(sum(april.moduleComponents.filter(c => c.documentId === va.id).map(c => c.amount)), 1054.19);
  assert.equal(june.documents.find(d => d.numero === 'VAH6TF000015')?.role, 'MODULE_SOURCE_REFERENCE');
  assert.equal(month('2026-05')?.telefonicaModuleEstimatedCost, 1658.89);
  assert.equal(month('2026-10')?.telefonicaModuleEstimatedCost, 1054.19);
  assert.ok(month('2026-11')!.moduleComponents.every(c => c.state === 'ESTIMADO'));
  assert.ok(month('2026-12')!.documents.every(d => d.role === 'MODULE_SOURCE_REFERENCE'));
});

test('Ventas acreditadas solo con 21 vínculos: abril cuota + altas, no espejos ni 299 duplicados', () => {
  assert.equal(months.reduce((s, m) => s + m.draxtonExplicitInvoiceLinkCount, 0), 21);
  for (const m of months) {
    const docs = emitted(m).filter(d => d.kind === 'DRAXTON_SALE');
    assert.equal(m.cuotaFacturadaDrax, subtotalOrNull(docs));
    assert.equal(m.draxtonExplicitInvoiceLinkCount, docs.length);
    if (docs.length) assert.deepEqual(docs.map(d => d.serviceIndex).sort(), [0, 1, 2, 3, 4, 5, 6]);
    else assert.equal(m.salesCoverage, 'SIN_VINCULO_NO_CONCILIADO');
  }
  assert.equal(month('2026-04')?.cuotaFacturadaDrax, 7526.04);
  assert.equal(sum([month('2026-04')!.cuotaFacturadaDrax!, -6429.04]), 1097);
  assert.equal(data.contract.oneOffSetupReference, sum([137, 137, 137, 137, 183, 183, 183]));
  assert.equal(month('2026-04')?.documents.find(d => d.id === '8057')?.base, 3164.07);
  assert.ok(months.every(m => !m.documents.some(d => d.kind === 'DRAXTON_SALE' && d.id === '6247')));
  assert.equal(sum(months.flatMap(m => m.cuotaFacturadaDrax === null ? [] : [m.cuotaFacturadaDrax])), 20384.12);
});

test('Julio–noviembre sin vínculo explícito no se fabrica venta por tener cuota o referencia de módulo', () => {
  for (const m of months.filter(m => m.mes >= '2026-07')) {
    assert.equal(m.cuotaFacturadaDrax, null);
    assert.equal(m.draxtonExplicitInvoiceLinkCount, 0);
    assert.match(m.coverageNote, /sin vínculo|sin facturas/i);
    if (m.mes <= '2026-10') assert.equal(m.draxtonAnalyticalBilled, 6429.04);
  }
  assert.equal(month('2026-11')?.draxtonAnalyticalBilled, null);
  assert.equal(month('2026-11')?.draxtonModuleIncomeReference, 6429.04);
});

test('Sumas enero–noviembre y diciembre separado, sin certificarlas como cierre completo', () => {
  assert.equal(sum(months.slice(0, 11).map(m => m.telefonicaModuleObservedCost)), 29988.76);
  assert.equal(sum(months.slice(0, 11).map(m => m.telefonicaModuleEstimatedCost)), 7509.22);
  assert.equal(sum(months.slice(0, 11).map(m => m.telefonicaModuleCost)), 37497.98);
  assert.equal(sum(months.map(m => m.telefonicaModuleCost)), 42294.12);
  assert.equal(sum(months.flatMap(m => m.telefonicaDraxtonInvoicedIo === null ? [] : [m.telefonicaDraxtonInvoicedIo])), 34844.35);
  assert.equal(sum(months.slice(0, 11).map(m => m.draxtonModuleIncomeReference)), 52529.32);
});

test('Trazabilidad PR17: hashes suministrados intactos y todos los meses identificados', () => {
  assert.equal(month('2026-05')?.sourceReportHash, 'f9bce03d80bb2fcbbd570d420f6a4be69d0508ac7dc63bf9636351987c7b7f19');
  assert.equal(month('2026-06')?.sourceReportHash, '5d27b5b988216731cb5cb2caeb5c13d4f47828d2f99381ccf10006469b0f6f12');
  assert.ok(months.every(m => /^[a-f0-9]{64}$/.test(m.sourceReportHash)));
  assert.equal(data.sourceFiles.length, 3);
  assert.ok(data.sourceFiles.every(s => /^[a-f0-9]{64}$/.test(s.sha256)));
});

test('DTO público sin NIF, teléfonos, OCR, personas, credenciales ni rutas privadas', () => {
  const text = JSON.stringify(data);
  const forbiddenKeys = /^(?:cif|nif|dni|iban|email|telefono|phone|datos_ocr_raw|rawFields|ocr|employeeId|empleadoId|personalCost|salary|password|token)$/i;
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) for (const item of value) walk(item);
    else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
      assert.ok(!forbiddenKeys.test(key), key);
      walk(child);
    }
  };
  walk(data);
  assert.ok(!/\b[A-Z]\d{8}\b/.test(text), 'No CIF/NIF en valores públicos');
  assert.ok(!text.includes('/home/ubuntu/'));
  assert.ok(!text.includes('onmicrosoft.com'));
  assert.ok(!text.includes('97369822200000'));
  assert.ok(!text.includes('97878860400000'));
});
