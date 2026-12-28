import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { readRentabilidadLineIncome, sumRentabilidadLineIncome } from '../lib/rentabilidad/line-income-read';
import { normalizeImportRow } from '../lib/rentabilidad/importers';
import { computeBilledLineIncome } from '../lib/rentabilidad/billed-line-income';
import { projectBilledIncomeReport, restoreBilledIncomeProjection, type BilledIncomeProjectionCensus } from '../lib/rentabilidad/billed-income-projection';

// Synthetic only. The REAL report's IO imports are blocked before evaluation;
// no Prisma client, DB, network, environment edits or real snapshot regeneration.
const local = createRequire(import.meta.url);
const blocked = new Proxy({}, { get: () => { throw Error('M8_IO_FORBIDDEN'); } });
const reportModule = { exports: {} as Record<string, any> };
const reportFile = new URL('../lib/rentabilidad/report.ts', import.meta.url).pathname;
const compiled = ts.transpileModule(readFileSync(reportFile, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
vm.compileFunction(compiled, ['module', 'exports', 'require'], { filename: reportFile })(reportModule, reportModule.exports, (name: string) => {
  if (name === '@prisma/client') return { Prisma: blocked };
  if (name === '@/lib/prisma') return { prisma: blocked };
  if (name === '@/lib/finanzas/invoice-economic-filter') return { facturaEconomicaSQL: blocked };
  if (name === './store') return Object.fromEntries(['readInputs', 'saveSnapshot', 'listSnapshots', 'appendRun', 'listRecentRuns', 'getRuleHistory', 'getExternalCostHistory', 'listResolvedExceptions'].map(key => [key, () => { throw Error('M8_IO_FORBIDDEN'); }]));
  if (name === './status') return { rentabilidadAutomationStatus: () => { throw Error('M8_IO_FORBIDDEN'); } };
  const pure = new Set(['./engine', './defaults', './devengo-servicios', './presentation', './imputaciones', './types', './consolidado-personal', './draxton-facturacion-suplemento', './bloques-public-costs', './red-componentes', './line-income-read']);
  assert(pure.has(name), `M8_UNEXPECTED_IMPORT:${name}`);
  return local(`../lib/rentabilidad/${name.slice(2)}.ts`);
});
const calculateReport = reportModule.exports.calculateReport as (input: any, month: string, mode?: string, extra?: any) => any;
const baseLine = (patch: Record<string, any> = {}) => ({ contractCode: 'SYNTHETIC-A', clientCode: 'SYNTHETIC-CLIENT-A', date: '2026-11-03', month: '2026-11', concept: 'Synthetic monthly service', periodicityMonths: 1, cantidad: '45', precio: '8.10', discountKind: 'NONE', ...patch });
function input(lines: Array<Record<string, any>> = [baseLine(), baseLine({ contractCode: 'SYNTHETIC-B', clientCode: 'SYNTHETIC-CLIENT-B', cantidad: '6' })]) {
  return { contracts: [
    { contractCode: 'SYNTHETIC-A', clientCode: 'SYNTHETIC-CLIENT-A', clientName: 'Synthetic A', product: 'Google Workspace', provider: 'Google Workspace', active: true, startDate: '2026-01-01' },
    { contractCode: 'SYNTHETIC-B', clientCode: 'SYNTHETIC-CLIENT-B', clientName: 'Synthetic B', product: 'Google Workspace', provider: 'Google Workspace', active: true, startDate: '2026-01-01' },
  ], lines, costs: [{ product: 'Google Workspace', provider: 'Google Workspace', month: '2026-11', amount: '102', status: 'REAL', source: 'SYNTHETIC-M8-COST', payer: 'IO', allocation: 'REVENUE' }], rules: [], references: [] };
}
const row = (report: any, code: string) => report.contracts.find((r: any) => r.contractCode === code);
const importedLine = (patch: Record<string, any> = {}) => ({ FECHA: '2026-11-03', CODIGOCONTRATO: 'SYNTHETIC-A', CONCEPTO: 'Synthetic service', CANTIDAD: '45', PRECIO: '8,10', TIPODESCUENTO: 'NONE', ...patch });

test('M8 read: quantities 45 and 6 multiply unit price once with exact cents', () => {
  for (const [quantity, exact, cents] of [['45', '364.5', '36450'], ['6', '48.6', '4860']]) {
    const result = readRentabilidadLineIncome({ cantidad: quantity, precio: '8.10', discountKind: 'NONE' });
    assert.equal(result.quantity, quantity); assert.equal(result.netDecimalExact, exact); assert.equal(result.netCents, cents);
    assert.equal(result.source, 'QUANTITY_PRICE');
  }
});
test('M8 discounts: signed whole-line amount, percentage and credits are not multiplied twice', () => {
  for (const [patch, expected] of [
    [{ discountKind: 'AMOUNT', discountAmount: '4.50' }, '360'],
    [{ discountKind: 'PERCENT', discountPercent: '10' }, '328.05'],
    [{ cantidad: '-45', discountKind: 'AMOUNT', discountAmount: '-4.50' }, '-360'],
  ] as const) assert.equal(readRentabilidadLineIncome({ cantidad: '45', precio: '8.10', ...patch }).netDecimalExact, expected);
});
test('M8 totals: accredited totals are already quantity-adjusted/discounted; zero is valid', () => {
  for (const key of ['importeBaseExacto', 'importeBaseDecimal', 'importeNeto', 'netAmount', 'baseAmount', 'amount', 'importeBase', 'importe', 'explicitNet']) {
    const result = readRentabilidadLineIncome({ [key]: '328.05', cantidad: '45', precio: '8.10', discountKind: 'PERCENT', discountPercent: '10' });
    assert.equal(result.netDecimalExact, '328.05'); assert.equal(result.netCents, '32805'); assert.equal(result.source, 'TOTAL');
  }
  assert.equal(readRentabilidadLineIncome({ importeBaseCentimos: '32805', cantidad: '45' }).netCents, '32805');
  assert.equal(readRentabilidadLineIncome({ amountBasis: 'TOTAL', precio: '328.05', cantidad: '45' }).netCents, '32805');
  assert.equal(readRentabilidadLineIncome({ baseAmount: '0', cantidad: null }).income, 0);
  assert.equal(readRentabilidadLineIncome({ baseAmount: '-4.50', cantidad: '45' }).income, -4.5);
});
test('M8 unknown: absent/invalid quantity, price or discount is not one unit or zero income', () => {
  for (const quantity of [null, undefined, '', 'invalid', false]) assert.equal(readRentabilidadLineIncome({ quantity, precio: '8.10', discountKind: 'NONE' }).income, null);
  for (const patch of [{ precio: null }, { precio: '' }, { discountKind: 'UNKNOWN' }, { discountKind: undefined }, { discountKind: 'AMOUNT' }, { discountKind: 'PERCENT', discountPercent: '101' }, { baseAmount: null }, { baseAmount: 'invalid' }]) {
    assert.equal(readRentabilidadLineIncome({ quantity: '45', precio: '8.10', discountKind: 'NONE', ...patch }).income, null);
  }
  assert.equal(readRentabilidadLineIncome({ precio: '8.10', discountKind: 'NONE' }).quantity, null);
  assert.equal(readRentabilidadLineIncome({ quantity: '0', precio: '8.10', discountKind: 'NONE' }).income, 0);
});
test('M8 decimals: fractional quantities and subcent nets round only after exact summation', () => {
  const fractional = readRentabilidadLineIncome({ quantity: '0.125', unitPrice: '8.10', discountKind: 'NONE' });
  assert.equal(fractional.netDecimalExact, '1.0125'); assert.equal(fractional.netCents, '101');
  const sum = sumRentabilidadLineIncome(['0.005', '0.005']);
  assert.deepEqual(sum, { netDecimalExact: '0.01', netCents: '1', income: 0.01 });
  assert.equal(sumRentabilidadLineIncome(['-0.005']).netCents, '-1');
  const wide = readRentabilidadLineIncome({ quantity: '1.0000000000000000000000000000000000000001', unitPrice: '0.0000000000000000000000000000000000000001', discountKind: 'NONE' });
  assert(wide.netDecimalExact !== null); assert.equal(sumRentabilidadLineIncome([wide.netDecimalExact]).netDecimalExact, wide.netDecimalExact);
  assert.equal(readRentabilidadLineIncome({ quantity: '45', unitPrice: '9007199254740991', discountKind: 'NONE' }).income, null);
});
test('M8 importer consumes quantity-aware price and retains source precision and discounts', () => {
  const imported = normalizeImportRow('lines', importedLine());
  assert.equal(imported.quantity, '45'); assert.equal(imported.unitPrice, '8.1'); assert.equal(imported.importeBaseExacto, '364.5'); assert.equal(imported.importeBaseCentimos, '36450');
  assert.equal(readRentabilidadLineIncome(imported).income, 364.5);
  const six = normalizeImportRow('lines', importedLine({ CANTIDAD: '6' })); assert.equal(six.importeBaseCentimos, '4860');
  const discounted = normalizeImportRow('lines', importedLine({ TIPODESCUENTO: 'PERCENT', DESCUENTOPORCENTAJE: '10' })); assert.equal(discounted.importeBaseExacto, '328.05');
  const total = normalizeImportRow('lines', importedLine({ IMPORTEBASE: '328,05', TIPODESCUENTO: 'PERCENT', DESCUENTOPORCENTAJE: '10' })); assert.equal(total.importeBaseExacto, '328.05');
});
test('M8 importador conserva el neto generado con más de 40 decimales sin ampliar límites de entrada ni redondear por línea', () => {
  const tiny = '0.0000000000000000000000000000000000000001';
  const imported = normalizeImportRow('lines', importedLine({ CANTIDAD: tiny, PRECIO: tiny }));
  const read = readRentabilidadLineIncome(imported);
  assert.equal(read.netDecimalExact, imported.importeBaseExacto);
  assert.equal(read.netCents, '0'); assert.equal(read.income, 0);
  const report = calculateReport(input([{ ...imported, contractCode: 'SYNTHETIC-A', month: '2026-11', date: '2026-11-03' }]), '2026-11');
  assert.equal(row(report, 'SYNTHETIC-A').income, 0);
  assert.notEqual(row(report, 'SYNTHETIC-A').incomePending, true);
  for (const patch of [{ incomeSource: 'TOTAL' }, { discountKind: 'UNKNOWN' }, { unitPrice: null },
    { importeBaseExacto: `${imported.importeBaseExacto}1` }, { importeBaseExacto: `0.${'0'.repeat(251)}1` }]) {
    assert.equal(readRentabilidadLineIncome({ ...imported, ...patch }).income, null);
  }
  assert.equal(readRentabilidadLineIncome({ quantity: `${tiny}1`, unitPrice: tiny, discountKind: 'NONE' }).income, null);
});
test('M8 neto generado de abonos y descuentos porcentuales conserva todos sus decimales en la relectura', () => {
  const tiny = '0.0000000000000000000000000000000000000001';
  for (const patch of [
    { CANTIDAD: `-${tiny}` },
    { TIPODESCUENTO: 'PERCENT', DESCUENTOPORCENTAJE: '10' },
    { CANTIDAD: `-${tiny}`, TIPODESCUENTO: 'PERCENT', DESCUENTOPORCENTAJE: tiny },
  ]) {
    const imported = normalizeImportRow('lines', importedLine({ CANTIDAD: tiny, PRECIO: tiny, ...patch }));
    const read = readRentabilidadLineIncome(imported);
    assert.equal(read.netDecimalExact, imported.importeBaseExacto);
    assert.equal(read.netCents, imported.importeBaseCentimos);
    assert.equal(read.income, 0);
  }
});
test('M8 legacy import totals keep provenance; empty quantity columns must not imply one unit', () => {
  const legacy: Record<string, any> = importedLine(); delete legacy.CANTIDAD; delete legacy.TIPODESCUENTO;
  assert.equal(normalizeImportRow('lines', legacy).importeBaseExacto, '8.1');
  assert.throws(() => normalizeImportRow('lines', importedLine({ CANTIDAD: '' })), /LINE_INCOME_UNKNOWN/);
  assert.throws(() => normalizeImportRow('lines', importedLine({ TIPODESCUENTO: '' })), /LINE_INCOME_UNKNOWN/);
});
test('M8 REAL calculation: 45/6 income drives customer allocation and margins, not unit price', () => {
  const source = input(), before = JSON.stringify(source), report = calculateReport(source, '2026-11');
  const a = row(report, 'SYNTHETIC-A'), b = row(report, 'SYNTHETIC-B');
  assert.equal(a.income, 364.5); assert.equal(b.income, 48.6);
  assert.equal(a.cost, 90); assert.equal(b.cost, 12); assert.equal(a.margin, 274.5); assert.equal(b.margin, 36.6);
  assert.equal(report.clients.find((c: any) => c.clientCode === 'SYNTHETIC-CLIENT-A').income, 364.5);
  assert.equal(report.clients.find((c: any) => c.clientCode === 'SYNTHETIC-CLIENT-B').income, 48.6);
  assert.equal(report.products.find((p: any) => p.product === 'Google Workspace').income, 413.1);
  assert.equal(JSON.stringify(source), before);
});
test('M8 REAL calculation keeps total income and uses discounted totals in allocation', () => {
  const report = calculateReport(input([baseLine({ importeBaseExacto: '328.05', discountKind: 'PERCENT', discountPercent: '10' }), baseLine({ contractCode: 'SYNTHETIC-B', clientCode: 'SYNTHETIC-CLIENT-B', cantidad: '6' })]), '2026-11');
  assert.equal(row(report, 'SYNTHETIC-A').income, 328.05);
  assert.equal(row(report, 'SYNTHETIC-B').income, 48.6);
  assert.equal(row(report, 'SYNTHETIC-A').cost + row(report, 'SYNTHETIC-B').cost, 102);
});
test('M8 REAL unknown quantity propagates null and leaves revenue-based cost unallocated', () => {
  const report = calculateReport(input([baseLine({ cantidad: null }), baseLine({ contractCode: 'SYNTHETIC-B', clientCode: 'SYNTHETIC-CLIENT-B', cantidad: '6' })]), '2026-11');
  const unknown = row(report, 'SYNTHETIC-A'), product = report.products.find((p: any) => p.product === 'Google Workspace');
  assert.equal(unknown.income, null); assert.equal(unknown.margin, null); assert.equal(unknown.incomePending, true);
  assert.equal(unknown.knownIncome, null);
  assert.equal(report.clients.find((c: any) => c.clientCode === 'SYNTHETIC-CLIENT-A').income, null);
  assert.equal(product.income, null); assert.equal(product.margin, null); assert.equal(product.unallocatedCost, 102);
  assert.equal(row(report, 'SYNTHETIC-B').income, 48.6); assert.equal(row(report, 'SYNTHETIC-B').costSources.length, 0);
});
test('M8 REAL subcent quantities sum before rounding at contract boundary', () => {
  const report = calculateReport(input([baseLine({ cantidad: '1', precio: '0.005' }), baseLine({ cantidad: '1', precio: '0.005' })]), '2026-11');
  assert.equal(row(report, 'SYNTHETIC-A').income, 0.01);
});
test('M8 port a main conserva Zoom en el mes de factura, sin extender ingreso desconocido a otros meses', () => {
  const source = input([baseLine({ month: '2026-10', date: '2026-10-03', periodicityMonths: 12, cantidad: null })]);
  source.contracts = source.contracts.slice(0, 1).map(contract => ({ ...contract, product: 'Zoom', provider: 'Zoom' }));
  const invoiceMonth = calculateReport(source, '2026-10');
  assert.equal(row(invoiceMonth, 'SYNTHETIC-A').product, 'Zoom');
  assert.equal(row(invoiceMonth, 'SYNTHETIC-A').income, null);
  assert.equal(row(invoiceMonth, 'SYNTHETIC-A').incomePending, true);
  const laterMonth = calculateReport(source, '2026-11');
  assert.equal(row(laterMonth, 'SYNTHETIC-A').income, 0, 'fuera del mes nativo no existe ingreso Zoom de esa línea');
  assert.notEqual(row(laterMonth, 'SYNTHETIC-A').incomePending, true);
});
test('M8 REAL decimal just below half cent must not round up after binary conversion', () => {
  const report = calculateReport(input([baseLine({ cantidad: '1', precio: '1.0049999999999999999999999999999999999999' })]), '2026-11');
  assert.equal(row(report, 'SYNTHETIC-A').income, 1);
  assert.equal(report.clients.find((c: any) => c.clientCode === 'SYNTHETIC-CLIENT-A').income, 1);
  assert.equal(report.products.find((p: any) => p.product === 'Google Workspace').income, 1);
  assert.equal(row(report, 'SYNTHETIC-A').margin, -101);
});
test('M8 billed projection preserves exact quantity evidence, customer deltas, margins and idempotency', () => {
  const metric = (income: number, cost: number) => ({ income, rawIncome: income, incomeRecurring: income, cost, rawCost: cost, margin: income - cost, marginPct: 0, pending: false, incomePending: false });
  const contracts = [
    { ...metric(8.1, 90), contractCode: 'SYNTHETIC-A', clientCode: '1', product: 'Synthetic product' },
    { ...metric(8.1, 12), contractCode: 'SYNTHETIC-B', clientCode: '2', product: 'Synthetic product' },
  ];
  const base = { period: '2026-11', mode: 'real', products: [{ ...metric(16.2, 102), product: 'Synthetic product' }], clients: contracts.map(c => ({ ...metric(8.1, c.cost), clientCode: c.clientCode, contracts: [c] })), contracts: structuredClone(contracts), controls: {} };
  const census: BilledIncomeProjectionCensus = { month: '2026-11', complete: true, sourceHash: 'a'.repeat(64), invoices: contracts.map((c, i) => ({ invoiceId: `SYNTHETIC-INVOICE-${i}`, clientCode: c.clientCode, baseNet: i ? '48.60' : '364.50', detailExhaustive: true, lines: [{ invoiceId: `SYNTHETIC-INVOICE-${i}`, lineId: 'LINE', contractCode: c.contractCode, quantity: i ? '6' : '45', unitPrice: '8.10', discountKind: 'NONE' }] })) };
  const result = projectBilledIncomeReport(base, census);
  assert.equal(result.clients[0].income, 364.5); assert.equal(result.clients[1].income, 48.6); assert.equal(result.products[0].income, 413.1);
  assert.equal(result.contracts[0].margin, 274.5); assert.equal(result.contracts[1].margin, 36.6);
  assert.equal((result.contracts[0] as any).billedIncome.quantity, '45'); assert.equal((result.contracts[1] as any).billedIncome.quantity, '6');
  assert.deepEqual(projectBilledIncomeReport(result, census), result); assert.deepEqual(restoreBilledIncomeProjection(result), base);
  assert.equal(computeBilledLineIncome({ invoiceId: 'SYNTHETIC', lineId: 'LINE', quantity: '45', unitPrice: '8.10', discountKind: 'UNKNOWN', explicitNet: '328.05', netAuthority: 'ISP_DOCUMENT_NET' }).netCents, '32805');
});
