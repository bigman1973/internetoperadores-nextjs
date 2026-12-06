import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import UnmatchedSalesCosts from '../app/admin/rentabilidad/UnmatchedSalesCosts';
import { matchingAlertsOf } from '../app/admin/rentabilidad/matching-alerts';
import { array, type Report } from '../app/admin/rentabilidad/view-model';
import { allocateZoomInvoiceMonthCosts, type ZoomPurchaseRow } from '../lib/rentabilidad/pr18-zoom';
import type { NativeSale } from '../lib/rentabilidad/bloques';

// Synthetic minimal invoices, no env files, DB, sessions, users, ISP or HTTP.
const sale = (id: number, number: string, date: string, clientName: string, base: string): NativeSale => ({
  id: `synthetic:${id}`, nativeId: id, issuedId: null, number, date, clientName, base,
  series: 'ZOOM', state: 'COBRADA', idCliente: null, total: null,
});
const sales = [sale(9, 'ZOOM26/9', '2026-10-19', 'INSTITUTO BME, SLU', '2655.97'),
  sale(5, 'ZOOM26/5', '2026-04-01', 'SEMICONDUCTORES Y SISTEMAS, S.A', '431.71')];
const purchase = (id: string, number: string, date: string, base: string, customer: string): ZoomPurchaseRow => ({
  id, number, date, base, provider: 'WEST TELCO', nature: 'FACTURA_RECIBIDA', state: 'CONTABILIZADA', quality: 'VALIDA', customer_hints: [customer],
});
const purchases = [purchase('synthetic:297', '2026/297', '2026-05-13', '404.73', 'SITGES'),
  purchase('synthetic:569', '2026/569', '2026-09-23', '278.27', 'PSC')];
const reportOf = (ps = purchases, ss = sales, period = '2026-11'): Report => {
  const costs = allocateZoomInvoiceMonthCosts(ps, period.slice(0, 4), ss);
  return { period, mode: 'real', products: [{ product: 'Zoom', customerInvoices: costs[period].customerAllocations }],
    monthly: Object.entries(costs).map(([month, cost]) => ({ month, products: [{ product: 'Zoom', customerInvoices: cost.customerAllocations }] })),
    clients: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [],
    businessBlocks: { engine: '2026-12-06.business-blocks-v9-pr18-invoice-classification', source: { environment: 'STAGING' },
      ytd: { closedThrough: '2026-11', blocks: [{ id: 'IT_EXTERNO', income: 8740.51, cost: null, margin: null, excludedMarginIncome: 8740.51 }] } } };
};
const render = (report: Report, initialOpen = false) => renderToStaticMarkup(<UnmatchedSalesCosts report={report} initialOpen={initialOpen} />);
const find = (r: Report, document: string) => matchingAlertsOf(r)!.rows.find(row => row.document === document);

function freeze<T>(v: T): T {
  if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); }
  return v;
}

test('cinco pendientes exactos desde el mismo matcher PR18; no dependen de report.alerts del mes', () => {
  const report = reportOf(), rows = matchingAlertsOf(report)!.rows;
  assert.equal(report.alerts.length, 0); assert.equal(rows.length, 5);
  assert.deepEqual(rows.map(r => r.amount).sort((a, b) => a! - b!), [278.27, 404.73, 431.71, 2655.97, 8740.51]);
  assert.equal(find(report, 'ZOOM26/9')!.month, '2026-10');
  assert.match(find(report, 'ZOOM26/9')!.suggestion, /22\/12\/2026.*octubre.*sin mensualizar/);
  assert.equal(find(report, 'ZOOM26/5')!.month, '2026-04');
  assert.equal(find(report, 'West Telco 2026/297')!.month, '2026-05');
  assert.equal(find(report, 'West Telco 2026/569')!.month, '2026-09');
  assert.match(find(report, 'West Telco 2026/569')!.suggestion, /Rooms.*16\/09\/2026.*sin factura de venta/);
  assert.equal(find(report, 'Acumulado cerrado')!.amountBasis, 'Ingreso excluido del margen');
  assert.equal(find(report, 'Acumulado cerrado')!.month, '2026-01 – 2026-11');
});

test('BME: compra futura sintética diciembre casa en octubre y desaparece sin ocultar Semiconductores', () => {
  const future = purchase('synthetic:BME', '2026/990', '2026-12-22', '123.45', 'BME');
  const report = reportOf([...purchases, future]);
  assert.equal(find(report, 'ZOOM26/9'), undefined); assert.ok(find(report, 'ZOOM26/5'));
  const october = report.monthly.find(m => m.month === '2026-10')!.products[0].customerInvoices[0];
  assert.equal(october.cost, 123.45); assert.equal(october.purchases[0].destinationMonth, '2026-10');
  assert.equal(october.purchases[0].originalMonth, '2026-12');
});

test('futuras ventas/compras de cliente exacto aparecen y se retiran sin lista de clientes fija', () => {
  const futureSale = sale(50, 'ZOOM26/50', '2026-11-02', 'NUEVO CLIENTE EXACTO SL', '500');
  const futurePurchase = purchase('synthetic:future', '2026/995', '2026-12-01', '200', 'NUEVO CLIENTE EXACTO SL');
  assert.ok(find(reportOf(purchases, [...sales, futureSale]), 'ZOOM26/50'));
  assert.ok(find(reportOf([...purchases, futurePurchase]), 'West Telco 2026/995'));
  const resolved = reportOf([...purchases, futurePurchase], [...sales, futureSale]);
  assert.equal(find(resolved, 'ZOOM26/50'), undefined); assert.equal(find(resolved, 'West Telco 2026/995'), undefined);
});

test('Sitges se resuelve cuando llega una venta única inequívoca del cliente final', () => {
  const next = sale(51, 'ZOOM26/51', '2026-05-20', 'AJUNTAMENT DE SITGES', '500');
  const resolved = reportOf(purchases, [...sales, next]);
  assert.equal(find(resolved, 'West Telco 2026/297'), undefined);
  assert.equal(find(resolved, 'ZOOM26/51'), undefined);
});

test('PSC Rooms no consume renovación antigua; resuelve solo con otra venta única no comprometida', () => {
  const renewal = sale(4, 'ZOOM26/4', '2026-03-03', 'PARTIT DELS SOCIALISTES DE CATALUNYA', '5964.32');
  const renewalPurchase = purchase('4b1a39ba-d248-4237-b5b2-5d6b36f2662f', '2026/324', '2026-05-29', '5324.26', 'PSC');
  const ps = [...purchases, renewalPurchase];
  assert.ok(find(reportOf(ps, [...sales, renewal]), 'West Telco 2026/569'));
  const rooms = sale(52, 'ZOOM26/52', '2026-09-24', 'PARTIT DELS SOCIALISTES DE CATALUNYA', '350');
  const resolved = reportOf(ps, [...sales, renewal, rooms]);
  assert.equal(find(resolved, 'West Telco 2026/569'), undefined); assert.equal(find(resolved, 'ZOOM26/52'), undefined);
  const old = resolved.monthly.find(m => m.month === '2026-03')!.products[0].customerInvoices.find((a: any) => a.sale?.number === 'ZOOM26/4');
  assert.equal(old.cost, 5324.26); assert.equal(old.purchases.length, 1);
  const ambiguous = reportOf(ps, [...sales, renewal, rooms, sale(53, 'ZOOM26/53', '2026-10-24', rooms.clientName, '400')]);
  assert.ok(find(ambiguous, 'West Telco 2026/569'));
});

test('reserva PSC independiente de compra ausente/inválida y orden; ventas no nativas/conflictivas no resuelven', () => {
  const old = sale(4, 'ZOOM26/4', '2026-03-03', 'PARTIT DELS SOCIALISTES DE CATALUNYA', '5964.32');
  const oldPurchase = purchase('4b1a39ba-d248-4237-b5b2-5d6b36f2662f', '2026/324', '2026-05-29', '5324.26', 'PSC');
  for (const ps of [purchases, [...purchases, { ...oldPurchase, identity_conflict: true }]]) {
    assert.ok(find(reportOf(ps, [...sales, old]), 'West Telco 2026/569'));
  }
  const rooms = sale(52, 'ZOOM26/52', '2026-09-24', old.clientName, '350');
  for (const patch of [{ state: 'ANULADA' }, { identityConflict: true }, { nativeId: null }]) {
    assert.ok(find(reportOf(purchases, [...sales, old, { ...rooms, ...patch }]), 'West Telco 2026/569'));
  }
  const ps = [...purchases, oldPurchase], ss = [...sales, old, rooms];
  const projected = (p: ZoomPurchaseRow[], s: NativeSale[]) => Object.values(allocateZoomInvoiceMonthCosts(p, '2026', s)).flatMap(m => m.customerAllocations)
    .map(a => ({ sale: a.sale?.number ?? null, purchases: a.purchases.map(p => p.number).sort(), cost: a.cost })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assert.deepEqual(projected(ps, ss), projected([...ps].reverse(), [...ss].reverse()));
});

test('ambigüedad, ausencia de cliente e invalidez no se dan por resueltas ni se inventa coste', () => {
  const unknown = purchase('synthetic:unknown', '2026/996', '2026-11-01', '23', 'CLIENTE NO IDENTIFICADO');
  const duplicateBme = sale(54, 'ZOOM26/54', '2026-11-01', 'BME', '450');
  const bme = purchase('synthetic:amb', '2026/997', '2026-12-01', '80', 'BME');
  const r = reportOf([...purchases, unknown, bme], [...sales, duplicateBme]);
  assert.ok(find(r, 'West Telco 2026/996')); assert.ok(find(r, 'West Telco 2026/997')); assert.ok(find(r, 'ZOOM26/9'));
  const invalid = reportOf([...purchases, { ...bme, identity_conflict: true }]);
  assert.equal(find(invalid, 'West Telco 2026/997')!.amount, null);
});

test('casado ESTIMADO por revisión contable no vuelve a figurar como sin casar', () => {
  const future = { ...purchase('synthetic:BME', '2026/990', '2026-12-22', '123.45', 'BME'), state: 'PENDIENTE_REVISION' };
  const report = reportOf([...purchases, future]);
  assert.equal(find(report, 'ZOOM26/9'), undefined); assert.equal(find(report, 'West Telco 2026/990'), undefined);
});

test('IT lee solo el ingreso excluido nativo; 0 resuelto desaparece, null queda desconocido', () => {
  const report = reportOf(), it = report.businessBlocks.ytd.blocks[0];
  it.income = 99999; it.excludedMarginIncome = 100.01;
  assert.equal(find(report, 'Acumulado cerrado')!.amount, 100.01);
  it.excludedMarginIncome = 0; assert.equal(find(report, 'Acumulado cerrado'), undefined);
  it.excludedMarginIncome = null; assert.equal(find(report, 'Acumulado cerrado')!.amount, null);
  assert.doesNotMatch(render(report), />0,00/);
  report.businessBlocks.ytd.blocks = { IT_EXTERNO: it };
  it.excludedMarginIncome = 42; assert.equal(find(report, 'Acumulado cerrado')!.amount, 42);
});

test('diciembre abierto conserva IT enero–noviembre sin convertir diciembre en pérdida', () => {
  const report = reportOf(purchases, sales, '2026-12');
  report.businessBlocks.ytd.excludedOpenMonths = ['2026-12'];
  report.businessBlocks.selected = { month: '2026-12', periodState: { state: 'ABIERTO' }, blocks: [] };
  assert.equal(find(report, 'Acumulado cerrado')!.amount, 8740.51);
  assert.equal(find(report, 'Acumulado cerrado')!.month, '2026-01 – 2026-11');
});

test('DTO actual vacío prevalece al fallback mensual; claves únicas y sin mutación financiera', () => {
  const report = reportOf(purchases, sales, '2026-10');
  report.products[0].customerInvoices = [];
  const before = JSON.stringify(report); freeze(report);
  assert.equal(find(report, 'ZOOM26/9'), undefined);
  const rows = matchingAlertsOf(report)!.rows; assert.equal(new Set(rows.map(r => r.key)).size, rows.length);
  render(report); assert.equal(JSON.stringify(report), before);
});

test('tarjeta real accesible con Ver alertas, cinco filas e importes base sin falsa suma', () => {
  const html = render(reportOf());
  for (const text of ['Ventas y costes sin casar', 'Ver alertas', 'ZOOM26/9', 'ZOOM26/5', '2026/297', '2026/569', '2.655,97', '431,71', '404,73', '278,27', '8.740,51', 'Acción sugerida', 'Fuera del margen', 'no se suman entre sí']) assert.ok(html.includes(text), text);
  assert.match(html, /<summary class="alert"/); assert.match(html, /<span class="n">5<\/span>/);
  assert.match(render(reportOf(), true), /<details open=""/);
  assert.doesNotMatch(html, /<button|<form|name="password"|<a[^>]+href=/);
});

test('escaping y privacidad: solo campos DTO allowlist, nunca OCR, rutas ni costes individuales', () => {
  const report = reportOf(), a = report.monthly.find(m => m.month === '2026-04')!.products[0].customerInvoices[0];
  a.customer = '<img src=x onerror="SYNTH"> & <script>SYNTH</script>';
  a.rawPayload = 'PRIVATE_SENTINEL'; a.employees = 'PRIVATE_SENTINEL'; report.businessBlocks.ytd.blocks[0].employees = 'PRIVATE_SENTINEL';
  const html = render(report);
  assert.match(html, /&lt;img src=x onerror=&quot;SYNTH&quot;&gt;/);
  assert.doesNotMatch(html, /<img|<script|PRIVATE_SENTINEL|\[object Object\]/);
});

test('modo contratado y motores anteriores permanecen intactos; Production PR18 sirve la misma tarjeta', () => {
  const r = reportOf(); r.mode = 'contratado'; assert.equal(render(r), '');
  r.mode = 'real'; r.businessBlocks.engine = 'v8'; assert.equal(render(r), '');
  r.businessBlocks.engine = '2026-12-06.business-blocks-v9-pr18-invoice-classification';
  r.businessBlocks.source.environment = 'PRODUCTION'; assert.match(render(r), /Ventas y costes sin casar/);
});

test('lista vacía y falta de IT no muestran pendientes residuales ni importes de referencia', () => {
  const r = reportOf([], []); delete r.businessBlocks.ytd;
  assert.equal(matchingAlertsOf(r)!.rows.length, 0);
  assert.match(render(r), /Sin ventas ni costes pendientes/);
});

test('integración: la función real Alertas monta la tarjeta aunque no existan alertas mensuales', () => {
  const source = readFileSync('app/admin/rentabilidad/RentabilidadClient.tsx', 'utf8');
  const ast = ts.createSourceFile('client.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = ast.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === 'Alertas'); assert.ok(fn);
  const compiled = ts.transpileModule(`${fn.getText(ast)}\nmodule.exports=Alertas;`, { fileName: 'Alertas.tsx', compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } });
  const sandbox = { exports: {}, module: { exports: {} }, require: (name: string) => { assert.equal(name, 'react/jsx-runtime'); return jsxRuntime; },
    useState: React.useState, useEffect: React.useEffect, Fragment: React.Fragment, array, UnmatchedSalesCosts };
  vm.runInNewContext(compiled.outputText, sandbox, { timeout: 2000 });
  const Alertas = sandbox.module.exports as React.ComponentType<any>;
  const html = renderToStaticMarkup(<Alertas report={reportOf()} groups={[]} focusType={null} />);
  assert.match(html, /Ventas y costes sin casar/); assert.match(html, /ZOOM26\/9/);
});

test('arquitectura: selector puro sin nuevo matcher, endpoints, escrituras, DB ni secretos', () => {
  const source = readFileSync('app/admin/rentabilidad/matching-alerts.ts', 'utf8') + readFileSync('app/admin/rentabilidad/UnmatchedSalesCosts.tsx', 'utf8');
  assert.doesNotMatch(source, /\bfetch\s*\(|process\.env|@prisma|node:fs|dangerouslySetInnerHTML|allocateZoomInvoiceMonthCosts\s*\(/);
  assert.doesNotMatch(source, /2655\.97|431\.71|404\.73|278\.27|8740\.51/);
});

test('TypeScript enfocado: tarjeta, selector y regresiones sin salidas de build', () => {
  const configFile = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
  const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, process.cwd());
  const program = ts.createProgram(['app/admin/rentabilidad/UnmatchedSalesCosts.tsx', 'app/admin/rentabilidad/matching-alerts.ts', 'scripts/test-rentabilidad-pr19-alerts.tsx'], { ...config.options, target: ts.ScriptTarget.ES2022, noEmit: true, incremental: false });
  const errors = ts.getPreEmitDiagnostics(program);
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, { getCurrentDirectory: () => process.cwd(), getCanonicalFileName: n => n, getNewLine: () => '\n' }));
});
