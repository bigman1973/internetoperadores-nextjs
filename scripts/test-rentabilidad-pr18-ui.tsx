import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import StructureGroupPanel from '../app/admin/rentabilidad/StructureGroupPanel';
import DocumentaryStructurePanel from '../app/admin/rentabilidad/DocumentaryStructurePanel';
import Pr18Details, { Pr18DraxtonTelecomDetails, Pr18ZoomDetails } from '../app/admin/rentabilidad/Pr18Details';
import { pr18DetailsEnabled, pr18DraxtonTelecomSubgroups, zoomCustomerInvoicesForMonth, monthProducts, productMonthMargin, rowTotals, totalsOf, type Pr18DraxtonTelecomSubgroup } from '../app/admin/rentabilidad/io-model';
import { array, numeric, type Report } from '../app/admin/rentabilidad/view-model';
import { allocateZoomInvoiceMonthCosts, type ZoomCustomerAllocation } from '../lib/rentabilidad/pr18-zoom';
import { getPr18DraxtonTelecomMonth } from '../lib/rentabilidad/pr18-draxton-telecom-data';
import { BilledIncomeCoverageNote } from '../app/admin/rentabilidad/BilledIncomeNote';

// Public financial DTOs + synthetic invoice fixtures ONLY. No environment,
// credentials, DB, users, sessions, private files, external URLs or HTTP.
let networkCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = (() => { networkCalls++; throw Error('PR18_UI_NETWORK_FORBIDDEN'); }) as typeof fetch;
process.on('exit', () => { globalThis.fetch = originalFetch; assert.equal(networkCalls, 0); });
const source = (path: string) => readFileSync(`${process.cwd()}/${path}`, 'utf8');
const money = (value: number | null | undefined, decimals = 0) => value == null || !Number.isFinite(value) ? '—' : `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('es-ES', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} €`;
const zoomRow = (patch: Partial<ZoomCustomerAllocation> = {}): ZoomCustomerAllocation => ({
  customer: 'SYNTH cliente & entidad', sale: { id: 'synth:sale', number: 'SYNTH-Z/1', month: '2026-04' },
  purchases: [{ sourceId: 'synth:p1', number: 'SYNTH-P/1', originalMonth: '2026-02', destinationMonth: '2026-04', cost: 100, status: 'REAL' },
    { sourceId: 'synth:p2', number: 'SYNTH-P/2', originalMonth: '2026-03', destinationMonth: '2026-04', cost: 50, status: 'REAL' }],
  originalMonths: ['2026-02', '2026-03'], destinationMonth: '2026-04', income: 180, cost: 150, margin: 30,
  status: 'REAL', matchStatus: 'MATCHED_EXPLICIT', alerts: [], ...patch,
});
const fixtureReport = (patch: Record<string, unknown> = {}): Report => ({
  period: '2026-04', mode: 'real', products: [{ product: 'Zoom', income: 180, cost: 150, customerInvoices: [zoomRow()] }], monthly: [],
  clients: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [],
  businessBlocks: { engine: '2026-12-06.business-blocks-v9-pr18-invoice-classification', source: { environment: 'STAGING' }, selected: { month: '2026-04', blocks: [] } }, ...patch,
});
const subgroups: Pr18DraxtonTelecomSubgroup[] = [
  { id: 'DRAXTON_TELECOM_RECURRENTE', label: 'Draxton telecom recurrente · contrato 5757', income: 3027.07, recurring: true, contractCode: '5757' },
  { id: 'DRAXTON_TELECOM_PUNTUAL', label: 'Draxton telecom puntual · Cuota de Alta', income: 137, recurring: false, contractCode: '5757' },
];
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function table(html: string, label: string): string {
  const start = html.indexOf(`<table aria-label="${label}">`);
  assert.notEqual(start, -1, label);
  return html.slice(start, html.indexOf('</table>', start) + '</table>'.length);
}

// Test the real Productos function without importing the application's unrelated
// client/network modules, CSS/fonts, editors, auth, DB or chart libraries.
const clientSource = source('app/admin/rentabilidad/RentabilidadClient.tsx');
const ast = ts.createSourceFile('RentabilidadClient.tsx', clientSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const productos = ast.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'Productos');
assert.ok(productos);
const extracted = ts.transpileModule(`${productos!.getText(ast)}\nmodule.exports = Productos;`, {
  fileName: 'Productos.tsx', compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS }, reportDiagnostics: true,
});
assert.equal(extracted.diagnostics?.length, 0);
const sandbox = { exports: {}, module: { exports: {} }, require: (name: string) => {
  assert.equal(name, 'react/jsx-runtime'); return jsxRuntime;
}, Fragment: React.Fragment, pr18DetailsEnabled, pr18DraxtonTelecomSubgroups, zoomCustomerInvoicesForMonth, array, numeric,
  rowTotals, totalsOf, monthProducts, productMonthMargin, Pr18Details, StructureGroupPanel, DocumentaryStructurePanel, BilledIncomeCoverageNote,
  shiftMonth: () => '2026-03', f100: (n: number | null) => n == null ? null : n / 100,
  MESES_LARGO: ['enero', 'febrero', 'marzo', 'abril'], eur: money,
  Chip: () => null, Spark: () => null, Dot: () => null,
  Lnk: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  mg: (income: number, cost: number) => income ? (income - cost) / income : null,
};
vm.runInNewContext(extracted.outputText, sandbox, { timeout: 2000 });
const Productos = sandbox.module.exports as React.ComponentType<any>;
const productHtml = (report: Report, mode = report.mode, openProd: string | null = 'Zoom') => renderToStaticMarkup(<Productos report={report} mode={mode} months={['2026-04']} mi={3} openProd={openProd} setOpenProd={() => {}} showClients={() => {}} abrir={() => {}} />);

test('version gate fail-closed: Production PR17 intacta; candidata PR18 lista sin publicar', () => {
  assert.equal(pr18DetailsEnabled(fixtureReport()), true);
  for (const report of [fixtureReport({ mode: 'contratado' }), fixtureReport({ businessBlocks: undefined }),
    fixtureReport({ businessBlocks: { source: { environment: 'PRODUCTION' } } }), fixtureReport({ businessBlocks: { source: { environment: 'staging' } } })]) {
    assert.equal(pr18DetailsEnabled(report), false);
    assert.doesNotMatch(productHtml(report), /Zoom por cliente|Draxton telecomunicaciones/);
  }
  assert.equal(pr18DetailsEnabled(fixtureReport(), 'contratado'), false);
  assert.equal(pr18DetailsEnabled(fixtureReport({ businessBlocks: { engine: '2026-12-06.business-blocks-v8-meeting-invoice-month', source: { environment: 'PRODUCTION' } } })), false);
  assert.equal(pr18DetailsEnabled(fixtureReport({ businessBlocks: { engine: '2026-12-06.business-blocks-v9-pr18-invoice-classification', source: { environment: 'PRODUCTION' } } })), true);
});

test('monthly fallback only for selected month; explicit current [] wins and rows are not duplicated', () => {
  const current = zoomRow(), other = zoomRow({ destinationMonth: '2026-05', customer: 'OTHER_MONTH_SENTINEL' });
  const report = fixtureReport({ products: [{ product: 'Zoom', customerInvoices: [current, other] }],
    monthly: [{ month: '2026-04', products: [{ product: 'Zoom', customerInvoices: [other] }] },
      { month: '2026-05', products: [{ product: 'Zoom', customerInvoices: [other] }] }] });
  assert.deepEqual(zoomCustomerInvoicesForMonth(report), [current]);
  assert.deepEqual(zoomCustomerInvoicesForMonth(report, '2026-05'), [other]);
  const fallback = fixtureReport({ products: [{ product: 'Zoom' }], monthly: [{ month: '2026-04', products: [{ product: 'Zoom', customerInvoices: [current] }] }] });
  assert.deepEqual(zoomCustomerInvoicesForMonth(fallback), [current]);
  fallback.products[0].customerInvoices = [];
  assert.deepEqual(zoomCustomerInvoicesForMonth(fallback), []);
  assert.deepEqual(zoomCustomerInvoicesForMonth(fixtureReport({ products: [] })), []);
});

test('Zoom renders one sale for multiple purchases, all months and full DTO amounts, no /12', () => {
  const rows = freeze([zoomRow()]), before = JSON.stringify(rows);
  const html = renderToStaticMarkup(<Pr18ZoomDetails period="2026-04" rows={rows} />);
  assert.equal((html.match(/SYNTH-Z\/1/g) ?? []).length, 1);
  for (const value of ['SYNTH-P/1', 'SYNTH-P/2', '2026-02', '2026-03', '2026-04', '180,00 €', '150,00 €', '30,00 €', 'REAL', 'vínculo explícito aprobado', 'sin mensualizar', 'no asignación a contratos']) assert.ok(html.includes(value), value);
  assert.equal(JSON.stringify(rows), before);
  assert.doesNotMatch(html, /12,50 €|15,00 €/);
  const estimated = renderToStaticMarkup(<Pr18ZoomDetails period="2026-04" rows={[zoomRow({ status: 'ESTIMADO', matchStatus: 'MATCHED_EXACT_CUSTOMER' })]} />);
  assert.match(estimated, /ESTIMADO/); assert.match(estimated, /cliente final exacto \/ alias aprobado/);
});

test('Sitges /297 and PSC Rooms /569 stay visible in origin months; /5 and /9 have — costs/margins', () => {
  const sales = [
    { id: 'synth:5', nativeId: 5, number: 'ZOOM26/5', date: '2026-04-01', clientName: 'SEMICONDUCTORES Y SISTEMAS, S.A', base: '431.71', series: 'ZOOM' },
    { id: 'synth:9', nativeId: 9, number: 'ZOOM26/9', date: '2026-10-19', clientName: 'INSTITUTO BME, SLU', base: '2655.97', series: 'ZOOM' },
  ].map(row => ({ ...row, issuedId: null, idCliente: null, total: null }));
  const purchases = [
    { id: 'synth:297', number: '2026/297', date: '2026-05-13', base: '404.73' },
    { id: 'synth:569', number: '2026/569', date: '2026-09-23', base: '278.27' },
  ].map(row => ({ ...row, provider: 'WEST TELCO', nature: 'FACTURA_RECIBIDA', state: 'CONTABILIZADA', quality: 'VALIDA' }));
  const allocated = allocateZoomInvoiceMonthCosts(purchases, '2026', sales);
  for (const [month, invoice, customer, cost] of [['2026-05', '2026/297', 'SITGES', '404,73 €'], ['2026-09', '2026/569', 'SOCIALISTES', '278,27 €']]) {
    const rows = allocated[month].customerAllocations;
    assert.equal(rows[0].destinationMonth, month); assert.equal(rows[0].sale, null);
    const html = renderToStaticMarkup(<Pr18ZoomDetails period={month} rows={rows} />);
    for (const text of [invoice, customer, cost, 'PENDIENTE', 'sin venta casada', 'permanece en su mes de origen']) assert.ok(html.includes(text), text);
    assert.match(html, /<td class="n">—<div class="small muted">pendiente<\/div><\/td>/);
  }
  for (const [month, invoice, customer] of [['2026-04', 'ZOOM26/5', 'SEMICONDUCTORES'], ['2026-10', 'ZOOM26/9', 'BME']]) {
    const html = renderToStaticMarkup(<Pr18ZoomDetails period={month} rows={allocated[month].customerAllocations} />);
    for (const text of [invoice, customer, 'Venta sin coste acreditado', 'coste y margen pendientes']) assert.ok(html.includes(text), text);
    assert.equal((html.match(/<td class="n">—<div class="small muted">pendiente<\/div><\/td>/g) ?? []).length, 2);
    assert.doesNotMatch(html, />0,00 €/);
  }
});

test('escaping and privacy: only projected fields rendered, no raw objects, unsafe HTML or other-month rows', () => {
  const injection = '<img src=x onerror="SYNTH"> & <script>SYNTH</script>';
  const row = zoomRow({ customer: injection, alerts: [injection, 'ZOOM_UNKNOWN_NEW_ALERT'],
    sale: { id: 's', number: injection, month: '2026-04' } });
  const rows = [Object.assign(row, { rawPayload: 'PRIVATE_EXTRA_SENTINEL', employees: 'PRIVATE_EXTRA_SENTINEL' }),
    zoomRow({ destinationMonth: '2026-05', customer: 'OTHER_MONTH_SENTINEL' })];
  const html = renderToStaticMarkup(<Pr18ZoomDetails period="2026-04" rows={rows} />);
  assert.match(html, /&lt;img src=x onerror=&quot;SYNTH&quot;&gt; &amp; &lt;script&gt;SYNTH&lt;\/script&gt;/);
  assert.match(html, /Zoom · UNKNOWN NEW ALERT/);
  assert.doesNotMatch(html, /<img|<script|PRIVATE_EXTRA_SENTINEL|OTHER_MONTH_SENTINEL|\[object Object\]/);
  assert.match(renderToStaticMarkup(<Pr18ZoomDetails period="2026-01" rows={rows} />), /Sin detalle Zoom/);
  assert.match(renderToStaticMarkup(<Pr18ZoomDetails period="2026-04" rows={[zoomRow({ income: 0, cost: 0, margin: 0 })]} />), /0,00 €/);
});

test('Draxton selected subgroups: native array/keyed blocks; no other month or unknown group', () => {
  const report = fixtureReport({ businessBlocks: { selected: { month: '2026-04', blocks: [{ id: 'DRAXTON_RECURRENTE', draxtonTelecomSubgroups: subgroups }] } } });
  assert.deepEqual(pr18DraxtonTelecomSubgroups(report), subgroups);
  assert.deepEqual(pr18DraxtonTelecomSubgroups(report, '2026-05'), []);
  report.businessBlocks.selected.blocks = { DRAXTON_RECURRENTE: { draxtonTelecomSubgroups: [...subgroups, { id: 'UNKNOWN', label: 'DO_NOT_RENDER' }] } };
  assert.deepEqual(pr18DraxtonTelecomSubgroups(report), subgroups);
  report.businessBlocks.months = [report.businessBlocks.selected]; delete report.businessBlocks.selected;
  assert.deepEqual(pr18DraxtonTelecomSubgroups(report), subgroups);
  assert.deepEqual(pr18DraxtonTelecomSubgroups(fixtureReport()), []);
});

test('telecom month matches selector exactly, GGCC contract is not billed, cost and TE+TM separate', () => {
  const data = getPr18DraxtonTelecomMonth('2026-04')!, before = JSON.stringify(data);
  const html = renderToStaticMarkup(<Pr18DraxtonTelecomDetails period="2026-04" subgroups={subgroups} />);
  const mainTable = table(html, 'Draxton telecomunicaciones 2026-04');
  assert.ok(mainTable.includes(money(data.quotaGGCC, 2)));
  assert.match(html, /Verificación documental PR18 al 06\/12\/2026/);
  assert.match(html, /no sustituye los datos vivos del módulo ni acredita cambios posteriores/);
  assert.equal(data.salesCoverage, 'EXPLICIT_GGCC_LINK');
  assert.ok(mainTable.includes(money(data.cuotaFacturadaDrax, 2)), 'preserve explicitly linked billed amount, not contract quota');
  for (const field of ['telefonicaModuleCost', 'telefonicaModuleObservedCost', 'telefonicaModuleEstimatedCost', 'telefonicaInvoicedIo'] as const) assert.ok(mainTable.includes(money(data[field], 2)), field);
  for (const text of ['3.027,07 €', '137,00 €', 'Subgrupos telecom dentro de Draxton recurrente', 'NO ADITIVO', 'no se suman', 'AC006 / AC021', 'permanecen en IO', 'Escenarios A/B descartados', '2.083,06 €', 'no acredita el día técnico de activación', 'no son Instalaciones ni un sexto bloque']) assert.ok(html.includes(text), text);
  assert.equal(JSON.stringify(data), before);
  assert.doesNotMatch(mainTable, /Total/);
  const july = getPr18DraxtonTelecomMonth('2026-07')!;
  assert.equal(july.salesCoverage, 'SIN_VINCULO_NO_CONCILIADO');
  assert.equal(july.cuotaFacturadaDrax, null);
  const julyHtml = renderToStaticMarkup(<Pr18DraxtonTelecomDetails period="2026-07" />);
  assert.match(table(julyHtml, 'Draxton telecomunicaciones 2026-07'), /<td class="n">—<div class="small muted">pendiente<\/div><\/td>/);
  const jan = renderToStaticMarkup(<Pr18DraxtonTelecomDetails period="2026-01" />);
  assert.match(table(jan, 'Draxton telecomunicaciones 2026-01'), /0,00 €/);
  const missing = renderToStaticMarkup(<Pr18DraxtonTelecomDetails period="2027-04" />);
  assert.match(missing, /Sin evidencia telecom/);
});

test('telecom credits remain IO in May and December is open/estimated, not false zero', () => {
  const may = renderToStaticMarkup(<Pr18DraxtonTelecomDetails period="2026-05" />);
  const docs = table(may, 'Documentos de soporte telecom');
  for (const number of ['AC-E6TG-100006', 'AC-E6TG-100021']) {
    const start = docs.indexOf(number), end = docs.indexOf('</tr>', start);
    assert.notEqual(start, -1); assert.match(docs.slice(start, end), /IO telecom/);
  }
  const december = renderToStaticMarkup(<Pr18DraxtonTelecomDetails period="2026-12" />);
  assert.match(december, /MES ABIERTO · no cierre/);
  assert.ok(table(december, 'Draxton telecomunicaciones 2026-12').includes(money(getPr18DraxtonTelecomMonth('2026-12')!.telefonicaModuleCost, 2)));
  assert.match(december, /sin documentos en la copia; no demuestra coste cero/);
  const mainTable = table(december, 'Draxton telecomunicaciones 2026-12');
  assert.equal((mainTable.match(/<td class="n">—<div class="small muted">pendiente<\/div><\/td>/g) ?? []).length, 2);
});

test('real Productos integration reads current/monthly DTO without requiring product expansion or nonzero totals', () => {
  const report = freeze(fixtureReport({ products: [{ product: 'Zoom', income: null, cost: null, margin: null, contracts: 4, pending: true, customerInvoices: [zoomRow({ income: null, cost: null, margin: null, status: 'PENDIENTE' })] }],
    clients: [{ clientCode: 's', clientName: 'CONTRACT_MUST_NOT_BE_RENDERED', contracts: [{ product: 'Zoom', income: 999, cost: 111 }] }],
    businessBlocks: { engine: '2026-12-06.business-blocks-v9-pr18-invoice-classification', source: { environment: 'STAGING' }, selected: { month: '2026-04', blocks: [{ id: 'DRAXTON_RECURRENTE', draxtonTelecomSubgroups: subgroups }] } } }));
  const before = JSON.stringify(report), html = productHtml(report);
  assert.match(html, /Zoom por cliente · 2026-04/); assert.match(html, /Draxton telecomunicaciones · 2026-04/);
  assert.match(html, /— por factura\/cliente/); assert.match(html, /SYNTH-Z\/1/);
  assert.doesNotMatch(html, /CONTRACT_MUST_NOT_BE_RENDERED/);
  assert.equal(JSON.stringify(report), before);
  assert.match(productHtml(report, 'real', null), /SYNTH-Z\/1/);
  const fallback = fixtureReport({ products: [{ product: 'Zoom' }], monthly: [{ month: '2026-04', products: [{ product: 'Zoom', customerInvoices: [zoomRow()] }] }] });
  assert.match(productHtml(fallback), /SYNTH-Z\/1/);
});

test('static architecture: lazy panel, pure SSR, type-only zoom import, no new operations', () => {
  const panel = source('app/admin/rentabilidad/Pr18Details.tsx');
  assert.match(clientSource, /dynamic\(\(\) => import\('\.\/Pr18Details'\)/);
  assert.doesNotMatch(clientSource, /from ['"][^'"]*pr18-draxton-telecom-data/);
  assert.match(panel, /getPr18DraxtonTelecomMonth\(period\)/);
  assert.match(panel, /import type \{ ZoomCustomerAllocation \}/);
  assert.doesNotMatch(panel, /'use client'|dangerouslySetInnerHTML|\bfetch\s*\(|\buseEffect\s*\(|\buseState\s*\(|process\.env|localStorage|sessionStorage|@prisma|next\/headers|node:fs/);
  assert.equal(networkCalls, 0);
});

test('focused TypeScript checking of pure component, selectors and this test (no build or output)', () => {
  const configFile = ts.readConfigFile(`${process.cwd()}/tsconfig.json`, ts.sys.readFile);
  assert.equal(configFile.error, undefined);
  const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, process.cwd());
  const program = ts.createProgram([
    `${process.cwd()}/app/admin/rentabilidad/Pr18Details.tsx`,
    `${process.cwd()}/app/admin/rentabilidad/io-model.ts`,
    `${process.cwd()}/scripts/test-rentabilidad-pr18-ui.tsx`,
  ], { ...config.options, target: ts.ScriptTarget.ES2022, noEmit: true, incremental: false });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => process.cwd(), getCanonicalFileName: name => name, getNewLine: () => '\n',
  }));
});
