import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as XLSX from 'xlsx';
import type { BusinessBlocksReport, BusinessBlockMetric, BusinessBlockDocument } from '../app/admin/rentabilidad/BloquesNegocio';

// SYNTHETIC_FIXTURE_ONLY: componentes reales y XLSX en memoria. Sin HTTP, DB,
// empleados reales, credenciales, escritura de libros, navegador ni capturas simuladas.
const root = path.resolve(__dirname, '..');
const nativeRequire = createRequire(path.join(root, 'package.json'));
const empty = { __esModule: true, default: () => null };
function loadUi(react: typeof React | object = React) {
  const cache = new Map<string, any>();
  function load(file: string): any {
    const absolute = path.resolve(root, file);
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const code = ts.transpileModule(readFileSync(absolute, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports,
      require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name === 'xlsx') return nativeRequire(name);
        if (name === 'next/dynamic') return { __esModule: true, default: () => () => null };
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: 'SYNTHETIC_FIXTURE_FONT' };
        // PR25 child has its own real SSR/unit suite; keep this legacy blocks harness closed.
        if (name === './RedProviderTable') return empty;
        if (['./Desglose', './PersonalLibro', './ReglasImputacion', './EscenarioPlantilla', './DraxtonGrupo'].includes(name)) return empty;
        if (name === './Editors') return { AlertAction: () => null, ExternalCostsEditor: () => null, RulesEditor: () => null };
        if (name === './Legacy') return { Comparison: () => null, SystemState: () => null };
        const candidate = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const target = ['.tsx', '.ts'].map(extension => candidate + extension).find(existsSync);
          assert.ok(target, `Import local ${name}`); return load(target!);
        }
        throw new Error(`Import inesperado: ${name}`);
      },
      fetch: () => { throw new Error('HTTP real prohibido en SYNTHETIC_FIXTURE_ONLY'); },
      URLSearchParams, AbortController, setTimeout, clearTimeout,
      window: { location: { hash: '', pathname: '/admin/rentabilidad', search: '' }, addEventListener() {}, removeEventListener() {}, history: { replaceState() {} } },
    }, { filename: absolute });
    return module.exports;
  }
  return { blocks: load('app/admin/rentabilidad/BloquesNegocio.tsx'), client: load('app/admin/rentabilidad/RentabilidadClient.tsx'), kit: load('components/io-ui/kit.tsx') };
}
const ui = loadUi();
const metric = (overrides: Partial<BusinessBlockMetric> = {}): BusinessBlockMetric => ({ income: 1000, cost: 400, knownCost: 400, estimatedCost: 0, margin: 600, marginPct: 60, personal: 100, afterPersonal: 500, weightPct: 20, status: 'REAL', notes: ['SYNTHETIC_FIXTURE_ONLY: agregado público'], ...overrides });
const document = (overrides: Partial<BusinessBlockDocument> = {}): BusinessBlockDocument => ({ id: 'SYNTHETIC_DOC_1', number: 'SYNTHETIC_INV_1', date: '2026-11-03', clientName: 'Cliente SYNTHETIC_FIXTURE_ONLY', block: 'IO telecom', subgroup: null, income: 100, cost: 40, margin: 60, status: 'REAL', sourceHref: '/admin/finanzas/facturas/SYNTHETIC_DOC_1?source=blocks&fixture=synthetic', notes: ['SYNTHETIC_FIXTURE_ONLY'], ...overrides });
function blocks(): BusinessBlocksReport {
  const rows = ui.blocks.BUSINESS_BLOCKS.map((item: { id: string; label: string }) => metric({ id: item.id, label: item.label }));
  const selected = { month: '2026-11', blocks: rows, unclassified: metric({ income: 13, weightPct: null }), total: metric({ income: 5013, cost: 2004, margin: 3009, marginPct: 60, personal: 600, afterPersonal: 2409, weightPct: 100 }) };
  const previous = { ...selected, month: '2026-10', total: metric({ margin: 987 }) };
  return { engine: 'SYNTHETIC_FIXTURE_ONLY_ENGINE', period: '2026-11', selected, months: [previous, selected, { ...selected, month: '2026-12', total: metric({ margin: 99999 }) }], ytd: { ...selected, total: metric({ margin: 4321 }) }, documents: [document(), document({ id: 'SYNTHETIC_PROJECT', number: 'SYNTHETIC_PROJECT_INV', block: 'Instalaciones y proyectos', subgroup: 'Proyectos Draxton Atxondo', income: 222, cost: null, margin: 222, status: 'PENDIENTE', sourceHref: '/admin/clientes/ggcc/draxton/proyectos?fixture=SYNTHETIC_PROJECT#atxondo' }), document({ id: 'SYNTHETIC_PENDING_SOURCE', number: 'SYNTHETIC_PENDING_INV', block: 'IT fuera de Draxton', sourceHref: null, cost: null, margin: null }), document({ id: 'SYNTHETIC_PREVIOUS', number: 'SYNTHETIC_PREVIOUS_INV', date: '2026-10-01', block: 'Draxton recurrente' })], notes: ['SYNTHETIC_FIXTURE_ONLY: no es libro completo ni cierre fiscal'], source: { label: 'Fuente pública SYNTHETIC_FIXTURE_ONLY', coverageFrom: '2026-01-01', coverageTo: '2026-11-05', invoiceCount: 4, purchaseSalesLinks: 0, componentCount: 0 } };
}
function report(withBlocks = true): any {
  return { period: '2026-11', mode: 'real', ...(withBlocks ? { businessBlocks: blocks() } : {}), summary: { month: { income: 1000, cost: 408, margin: 592, marginPct: 59.2 }, ytd: { margin: 592 }, consolidated: { income: 88000, cost: 40000, knownCost: 40000, margin: 48000, marginPct: 54.5, personalPool: 100, afterPersonal: 47900, state: 'REAL' }, consolidatedYtd: { margin: 88000 } }, products: [{ product: 'SYNTHETIC_PRODUCT_CONTRAST', income: 1000, cost: 408, margin: 592, marginPct: 59.2, estimatedCost: 0 }], monthly: [], clients: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [{ id: 'SYNTHETIC_OLD_SNAPSHOT', month: '2026-10' }] };
}
const renderBlocks = (data: BusinessBlocksReport, period = '2026-11') => renderToStaticMarkup(React.createElement(ui.blocks.default, { report: data, period }));
const renderReport = (data: any) => renderToStaticMarkup(React.createElement(ui.client.default, { initialReport: data }));
const header = (html: string) => html.slice(0, html.indexOf('</header>'));
const table = (html: string, label: string) => { const match = html.match(new RegExp(`<table aria-label="${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">[\\s\\S]*?<\\/table>`)); assert.ok(match, label); return match![0]; };
// PR19: misma evidencia y cifras; los campos técnicos pasan a una fila oculta de detalle.
const row = (html: string, id: string) => { const match = html.match(new RegExp(`<tr[^>]*data-business-block="${id}"[^>]*>[\\s\\S]*?<\\/tr>`)); assert.ok(match, id); const detail = html.match(new RegExp(`<tr[^>]*data-summary-detail="${id}"[^>]*>[\\s\\S]*?<\\/tr>`)); return match![0] + (detail?.[0] ?? ''); };
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}
function harness() {
  const states: any[] = [], refs: any[] = []; let si = 0, ri = 0;
  const react = { ...React,
    useState(initial: any) { const index = si++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial; return [states[index], (value: any) => { states[index] = typeof value === 'function' ? value(states[index]) : value; }]; },
    useRef(initial: any) { const index = ri++; return refs[index] ?? (refs[index] = { current: initial }); },
    useMemo(calculate: Function) { return calculate(); }, useEffect() {},
  };
  const modules = loadUi(react);
  return { modules, render(component: Function, props: any) { si = 0; ri = 0; return component(props); } };
}
const control = (tree: unknown, label: string) => { const found = nodes(tree).find(node => node.props['aria-label'] === label); assert.ok(found, label); return found!; };

test('SYNTHETIC: exactamente cinco negocios y residual separado; kit y métricas mes/YTD', () => {
  const data = blocks(), before = JSON.stringify(data), html = renderBlocks(data), selected = table(html, 'Cinco bloques · mes 2026-11');
  assert.equal((selected.match(/data-business-block=/g) ?? []).length, 5);
  for (const item of ui.blocks.BUSINESS_BLOCKS) { assert.match(selected, new RegExp(item.label)); assert.ok(row(selected, item.id)); }
  assert.doesNotMatch(selected, /Sin clasificar/);
  assert.match(table(html, 'Cinco bloques · mes 2026-11 · residual y total'), /Sin clasificar/);
  assert.match(html, /residual separado, no un sexto negocio/);
  for (const field of ['Peso %', 'Coste conocido', 'Estimado · no real', 'Margen', 'Margen %', 'Personal agregado', 'Después de personal']) assert.ok(selected.includes(field), field);
  assert.match(html, /Incluye Internet Draxton/); assert.match(html, /Proyectos Draxton Atxondo/);
  assert.match(html, /IPS Norte, Arrow y V-Valley/); assert.match(html, /cobertura de ventas pendiente de acreditar/);
  assert.match(row(selected, 'mayorista'), /Un cero observado no acredita ausencia de negocio/);
  assert.match(table(html, 'Cinco bloques · acumulado 2026-11 · residual y total'), /4\.321,00 €/);
  assert.match(html, /class="panel"/); assert.match(html, /class="tablewrap"/); assert.doesNotMatch(html, /<img|<style/);
  assert.equal(JSON.stringify(data), before);
});

test('SYNTHETIC: costes ausentes, strings y NaN no generan cero, ingreso puro ni 100 %', () => {
  const data = blocks(); data.selected!.blocks![2] = metric({ id: 'instalaciones_proyectos', cost: null, knownCost: null, estimatedCost: null, margin: 1000, marginPct: 100, personal: null, afterPersonal: 1000, status: 'PENDIENTE' });
  const pending = row(table(renderBlocks(data), 'Cinco bloques · mes 2026-11'), 'instalaciones_proyectos');
  assert.ok((pending.match(/pendiente/gi) ?? []).length >= 7);
  assert.doesNotMatch(pending, />0(?:,00)? €|>100,0 %|>1000,00 €[\s\S]*>1000,00 €/);
  for (const value of [undefined, null, NaN, Infinity, '0', false]) assert.equal(ui.blocks.businessMetricValue({ cost: value, margin: 999, marginPct: 100 }, 'margin'), null);
  const missing = table(renderBlocks({}), 'Cinco bloques · mes 2026-11');
  assert.doesNotMatch(missing, />0(?:,00)? €|>0,0 %/); assert.match(missing, /pendiente/);
  assert.equal(ui.blocks.businessMetricText(metric({ income: 0, cost: 0, knownCost: 0, estimatedCost: 0, margin: 0, personal: 0, afterPersonal: 0, marginPct: null }), 'cost'), '0,00 €');
  assert.equal(ui.blocks.businessMetricText(metric({ margin: -20, marginPct: -2, afterPersonal: -120 }), 'margin'), '−20,00 €');
});

test('SYNTHETIC: estimaciones separadas y marcadas incompletas, sin recomputar margen del DTO', () => {
  const data = blocks(); data.selected!.blocks![0] = metric({ id: 'io_telecom', cost: 450, knownCost: 400, estimatedCost: 50, margin: 123.45, marginPct: 12.345, afterPersonal: 23.45, status: 'ESTIMADO' });
  const selected = row(table(renderBlocks(data), 'Cinco bloques · mes 2026-11'), 'io_telecom');
  for (const value of ['450,00 €', '400,00 €', '50,00 €', '123,45 €', '12,3 %', '23,45 €']) assert.ok(selected.includes(value), value);
  assert.match(selected, /Estimado · incompleto/); assert.doesNotMatch(selected, /550,00 €|55,0 %|Real · fuentes/);
});

test('SYNTHETIC: selección respeta mes, no recupera otro total ni llena futuro/ausencias con cero', () => {
  const data = blocks(); const evolution = ui.blocks.businessEvolution(data, '2026-11');
  assert.equal(evolution.length, 12); assert.equal(evolution[0].entry, null); assert.equal(evolution[11].entry, null); assert.equal(evolution[11].future, true);
  assert.equal(ui.blocks.selectedBusinessPeriod(data, '2026-10'), data.months![0]);
  assert.equal(ui.blocks.selectedBusinessPeriod({ ...data, months: [] }, '2026-10'), null);
  assert.match(renderBlocks({ ...data, months: [] }, '2026-10'), /Sin datos para el mes seleccionado/);
  const html = table(renderBlocks(data), 'Evolución mensual 2026 por bloque');
  assert.equal((html.match(/<th class="n">/g) ?? []).length, 12);
  assert.match(html, /data-month="2026-12"[^>]*><\/td>/); assert.match(html, /data-month="2026-01"[^>]*><\/td>/);
  assert.doesNotMatch(html, /99\.999|99999/);
});

test('SYNTHETIC: href exacto y cobertura, rechaza externos y variantes de evasión', () => {
  const safe = document().sourceHref!; assert.equal(ui.blocks.safeBusinessSourceHref(safe), safe);
  for (const unsafe of ['https://example.invalid/x', '//example.invalid/x', 'javascript:alert(1)', '/\\example.invalid', '/%5cexample.invalid', '/%2fexample.invalid', '/%252fexample.invalid', '/a/../b', '/a/%2e%2e/b', '/a\n', ' /admin/a', '/a%00', '/bad%escape', null, {}]) {
    assert.equal(ui.blocks.safeBusinessSourceHref(unsafe), null, String(unsafe));
  }
  const html = renderBlocks(blocks());
  assert.ok(html.includes(`href="${safe.replace(/&/g, '&amp;')}"`));
  assert.match(html, /href="\/admin\/clientes\/ggcc\/draxton\/proyectos\?fixture=SYNTHETIC_PROJECT#atxondo"/);
  assert.match(html, /3 documents|3 documentos/); assert.match(html, /2 con enlace de fuente seguro/); assert.match(html, /1 sin enlace verificable/); assert.match(html, /2 con coste pendiente/);
  assert.match(html, /2026-01-01/); assert.match(html, /2026-11-05/); assert.match(html, /Vínculos compras–ventas/);
  assert.doesNotMatch(table(html, 'Documentos fuente de los cinco bloques'), /SYNTHETIC_PREVIOUS_INV/);
});

test('SYNTHETIC: filtro negocio/cliente/factura/subgrupo y acumulado, sin inferir MAYORISTA por cliente', () => {
  const data = blocks(); data.documents!.push(document({ id: 'SYNTHETIC_NAME_ONLY', number: 'SYNTHETIC_ARROW_NAME', clientName: 'Arrow SYNTHETIC_FIXTURE_ONLY', block: 'Sin clasificar' }));
  const project = ui.blocks.filteredBusinessDocuments(data, '2026-11', { block: 'instalaciones_proyectos', subgroup: 'Proyectos Draxton Atxondo', invoice: 'project_inv', client: 'fixture' });
  assert.equal(project.length, 1); assert.equal(project[0], data.documents![1]);
  assert.equal(ui.blocks.filteredBusinessDocuments(data, '2026-11', { block: 'mayorista' }).length, 0);
  assert.equal(ui.blocks.filteredBusinessDocuments(data, '2026-11', { block: 'unclassified' }).length, 1);
  assert.equal(ui.blocks.filteredBusinessDocuments(data, '2026-11', { scope: 'ytd' }).length, 5);
  assert.equal(ui.blocks.filteredBusinessDocuments(data, '2026-10').length, 1);
  assert.equal(ui.blocks.filteredBusinessDocuments(data, '2026-11', { invoice: 'notfound' }).length, 0);
  const h = harness(), props = { report: data, period: '2026-11' }; let tree = h.render(h.modules.blocks.default, props);
  control(tree, 'Filtrar bloque de negocio').props.onChange({ target: { value: 'instalaciones_proyectos' } }); tree = h.render(h.modules.blocks.default, props);
  const docsTable = nodes(tree).find(node => node.type === h.modules.kit.FilterTable)!; assert.equal(docsTable.props.rows.length, 1);
  control(tree, 'Filtrar factura en documentos').props.onChange({ target: { value: 'notfound' } }); tree = h.render(h.modules.blocks.default, props);
  assert.equal(nodes(tree).find(node => node.type === h.modules.kit.FilterTable)!.props.rows.length, 0);
});

test('SYNTHETIC: puentes de dos fuentes no suman documento observado al total y exponen aviso azul', () => {
  const data = blocks(); data.source!.reconciliationPending = true; data.selected!.total = metric({ income: null, weightPct: null, cost: null, margin: null, marginPct: null, afterPersonal: null, status: 'PENDIENTE' });
  data.documents![1].reconciliationPending = true; data.selected!.blocks![2] = metric({ id: 'instalaciones_proyectos', income: 222, reconciliationPending: true, margin: 222, marginPct: 100, status: 'OBSERVED' });
  const before = JSON.stringify(data), html = renderBlocks(data);
  assert.match(html, /aria-label="Dos fuentes y conciliación pendiente"/); assert.match(html, /border-left-color:#2563eb/);
  assert.match(html, /299\/devengo/); assert.match(html, /su solapamiento no está acreditado/); assert.match(html, /no se suman otra vez al total/);
  const observed = row(table(html, 'Cinco bloques · mes 2026-11'), 'instalaciones_proyectos'); assert.match(observed, /222,00 €/); assert.match(observed, /Observado · conciliación pendiente/); assert.doesNotMatch(observed, /100,0 %/);
  assert.equal(JSON.stringify(data), before);
});

test('SYNTHETIC: forma pública nativa con IT_EXTERNO, OBSERVADO_NO_CONSOLIDABLE y puente visible mes/YTD', () => {
  const data = blocks(); data.selected!.blocks![3] = metric({ id: 'IT_EXTERNO', label: null, income: 157.25, cost: null, margin: null, afterPersonal: null, status: 'PENDIENTE' });
  data.selected!.blocks![2] = metric({ id: 'INSTALACIONES_PROYECTOS', income: 750, analyticalIncome: 200, observedIncome: 750, cost: null, margin: null, afterPersonal: null, status: 'OBSERVADO_NO_CONSOLIDABLE' });
  data.source = { bookCount: 4, bookDateMax: '2026-11-05', relationshipCount: 0, invalidRelationshipCount: 0, overlap299: 'UNKNOWN', fiscalReconciled: false, individualEmployeeCostsIncluded: false };
  data.selected!.reconciliation = { baseIncome: 5013, analyticalPartitionIncome: 5013, analyticalDifference: 0, observedLedgerIncome: 750, excludedLedgerIncome: 750, fiscalReconciled: false, overlap: 'UNKNOWN' };
  data.ytd!.reconciliation = { ...data.selected!.reconciliation, observedLedgerIncome: 1750, excludedLedgerIncome: 1750 };
  const before = JSON.stringify(data), html = renderBlocks(data), native = table(html, 'Cinco bloques · mes 2026-11');
  assert.match(row(native, 'it_fuera_draxton'), /157,25 €/); assert.match(row(native, 'instalaciones_proyectos'), /750,00 €/); assert.match(row(native, 'instalaciones_proyectos'), /observado · partición provisional; cobertura pendiente/);
  assert.match(html, /Dos fuentes · conciliación pendiente/); assert.match(html, /Libro cubierto hasta/); assert.match(html, /2026-11-05/);
  const bridge = table(html, 'Puente 299 y libro observado'); assert.match(bridge, /5013,00 €/); assert.match(bridge, /750,00 €/); assert.match(bridge, /1750,00 €/);
  assert.match(html, /diferencia cero de partición no acredita conciliación fiscal/);
  const workbook = ui.blocks.businessBlocksWorkbookData(data, '2026-11'); assert.equal(workbook[0].rows.find((row: any) => row[0] === '2026-11' && row[1] === 'Instalaciones y proyectos')[13], 200);
  assert.ok(workbook[3].rows.some((row: any) => row[0] === 'Mes · Base 299/devengo · ya calculada' && row[1] === 5013));
  assert.equal(JSON.stringify(data), before);
});

test('SYNTHETIC: compras públicas enlazadas conservan href exacto y margen observado sigue pendiente', () => {
  const data: any = blocks(); data.documents[0] = document({ status: 'OBSERVADO_NO_CONSOLIDABLE', cost: 40, margin: 60, knownCost: 40, purchaseDocuments: [{ id: 'SYNTHETIC_PURCHASE', number: 'SYNTHETIC_PURCHASE_INV', sourceHref: '/admin/finanzas/facturas/SYNTHETIC_PURCHASE?fixture=synthetic&origin=blocks', status: 'VALIDADA' }] });
  data.documents[0].purchaseDocuments[0].privateEmployee = 'SYNTHETIC_PRIVATE_PURCHASE';
  const html = renderBlocks(data), documents = table(html, 'Documentos fuente de los cinco bloques');
  assert.ok(documents.includes('href="/admin/finanzas/facturas/SYNTHETIC_PURCHASE?fixture=synthetic&amp;origin=blocks"'));
  assert.match(documents, /Compra SYNTHETIC_PURCHASE_INV/); assert.match(documents, /no acredita coste completo/); assert.match(documents, /Observado · conciliación pendiente/);
  assert.doesNotMatch(documents, /SYNTHETIC_PRIVATE_PURCHASE/);
  const sheets = ui.blocks.businessBlocksWorkbookData(data, '2026-11'); assert.equal(sheets[2].rows[1][8], 'pendiente'); assert.equal(sheets[2].rows[1][12], 40);
  assert.ok(sheets[2].rows[1][13].includes('/admin/finanzas/facturas/SYNTHETIC_PURCHASE?fixture=synthetic&origin=blocks')); assert.doesNotMatch(JSON.stringify(sheets), /SYNTHETIC_PRIVATE_PURCHASE/);
});

test('SYNTHETIC: resumen y KPIs usan exclusivamente mismos totales nuevos, no comité doble ni headline anterior', () => {
  const data = report(), before = JSON.stringify(data), html = renderReport(data), top = header(html);
  assert.match(top, /Rentabilidad · cinco bloques de negocio/); assert.match(top, /5\.013 €/); assert.match(top, /3\.009 €/); assert.match(top, /2\.409 €/); assert.match(top, /4\.321 €/);
  assert.doesNotMatch(top, /88\.000|88000|48\.000|48000|59,2|54,5|Ingreso consolidado|Margen % consolidado/);
  assert.match(html, /Resumen de cinco bloques de negocio/); assert.doesNotMatch(html, /Resumen consolidado para comité/);
  assert.match(html, /Por producto · contraste anterior/); assert.match(html, /Resumen anterior por producto \/ proveedor · sólo contraste/); assert.match(html, /SYNTHETIC_PRODUCT_CONTRAST/);
  assert.equal(JSON.stringify(data), before); assert.equal(data.snapshots[0].id, 'SYNTHETIC_OLD_SNAPSHOT');
  data.businessBlocks.selected.total.cost = null; data.businessBlocks.selected.total.marginPct = 100;
  assert.doesNotMatch(header(renderReport(data)), /100,0 %|3\.009 €/);
  const h = harness(), tree = h.render(h.modules.client.default, { initialReport: data });
  const child = nodes(tree).find(node => node.type === h.modules.blocks.default)!; assert.equal(child.props.report, data.businessBlocks); assert.equal(child.props.period, data.period); assert.ok(!('employees' in child.props));
});

test('SYNTHETIC: sin contrato conserva comité/fallback y snapshot; contratado presente no mezcla titular viejo', () => {
  const data = report(false), html = renderReport(data);
  assert.match(html, /Resumen consolidado para comité/); assert.doesNotMatch(html, /Resumen de cinco bloques de negocio/); assert.match(header(html), /Ingreso consolidado/);
  delete data.summary.consolidated; assert.match(header(renderReport(data)), /Fiabilidad del dato/); assert.match(header(renderReport(data)), /59,2 %/);
  const contracted = report(); contracted.mode = 'contratado'; assert.match(header(renderReport(contracted)), /cinco bloques/); assert.doesNotMatch(header(renderReport(contracted)), /59,2 %/);
});

test('SYNTHETIC: exportación de columnas públicas cerradas, filtros y guardas fórmula; sin valores privados', () => {
  const data: any = blocks(); data.employeeId = 'SYNTHETIC_PRIVATE_EMPLOYEE'; data.payroll = [{ cost: 'SYNTHETIC_PRIVATE_PAYROLL' }]; data.source.privateSalary = 'SYNTHETIC_PRIVATE_SOURCE'; data.source.people = [{ name: 'SYNTHETIC_PRIVATE_NAME' }]; data.selected.blocks[0].salaryCents = 'SYNTHETIC_PRIVATE_SALARY'; data.documents[0].employeeCost = 'SYNTHETIC_PRIVATE_DOC';
  data.notes.push('=HYPERLINK("https://example.invalid")'); data.source.label = '\t@SUM(1)';
  data.documents[0].number = '=2+2'; data.documents[0].clientName = '  +DDE'; data.documents[0].notes = ['-CMD', '\t@SUM(A1)'];
  const before = JSON.stringify(data), specifications = ui.blocks.businessBlocksWorkbookData(data, '2026-11');
  assert.deepEqual(Array.from(specifications.map((sheet: any) => sheet.name)), ['Mensual', 'Acumulado', 'Documentos', 'Fuente y cobertura']);
  const serialized = JSON.stringify(specifications); assert.doesNotMatch(serialized, /SYNTHETIC_PRIVATE|employeeId|employeeCost|salaryCents|privateSalary|payroll|people/);
  const documentRows = specifications[2].rows;
  assert.equal(documentRows[1][1], "'=2+2"); assert.equal(documentRows[1][3], "'  +DDE"); assert.equal(documentRows[2][7], 'pendiente'); assert.equal(documentRows[2][8], 'pendiente');
  assert.ok(specifications[3].rows.some((row: any) => row[1] === "'\t@SUM(1)"));
  assert.ok(specifications[3].rows.some((row: any) => String(row[1]).startsWith("'=HYPERLINK")));
  const future = specifications[0].rows.find((row: any) => row[0] === '2026-12'); assert.ok(future.slice(2).every((value: any) => value === ''));
  const ytd = specifications[1].rows; assert.equal(ytd[ytd.length - 1][7], 4321); assert.equal(ytd[ytd.length - 1][8], 0.6);
  const onlyProjects = ui.blocks.businessBlocksWorkbookData(data, '2026-11', { block: 'instalaciones_proyectos' }); assert.equal(onlyProjects[2].rows.length, 2); assert.equal(onlyProjects[0].rows.length, specifications[0].rows.length);
  assert.equal(JSON.stringify(data), before);
});

test('SYNTHETIC: libro XLSX real en memoria, cuatro hojas, porcentajes correctos, sin fórmulas ni datos privados', async () => {
  const data: any = blocks(); data.documents[0].number = '=SUM(A1)'; data.source.privateMarker = 'SYNTHETIC_PRIVATE_MARKER';
  const book = await ui.blocks.createBusinessBlocksWorkbook(data, '2026-11');
  const buffer = XLSX.write(book, { bookType: 'xlsx', type: 'buffer' });
  const reopened = XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellNF: true });
  assert.deepEqual(reopened.SheetNames, ['Mensual', 'Acumulado', 'Documentos', 'Fuente y cobertura']);
  assert.equal(reopened.Sheets.Documentos.B2.v, "'=SUM(A1)"); assert.equal(reopened.Sheets.Documentos.H3.v, 'pendiente');
  assert.equal(reopened.Sheets.Acumulado.I2.z, '0.00%'); assert.equal(reopened.Sheets.Acumulado.I2.v, 0.6);
  for (const name of reopened.SheetNames) for (const [address, cell] of Object.entries(reopened.Sheets[name])) {
    if (address.startsWith('!')) continue;
    assert.ok(!('f' in cell), `${name}!${address} no debe contener fórmulas`); assert.doesNotMatch(String(cell.v), /SYNTHETIC_PRIVATE_MARKER/);
  }
});

test('SYNTHETIC: MAYORISTA observado permite 8% estimado y manual, nunca pesos/después de personal ni otros bloques', () => {
  const observed = metric({ id: 'MAYORISTA', income: 1000, cost: 920, margin: 80, marginPct: 8, personal: 25, afterPersonal: 55, weightPct: 12, status: 'OBSERVADO_NO_CONSOLIDABLE', reconciliationPending: true, costStatus: 'ESTIMADO', costLabel: 'ESTIMADO (92% BASE)' });
  for (const costStatus of ['ESTIMADO', 'MANUAL', 'DOCUMENTAL']) {
    const item = { ...observed, costStatus };
    assert.equal(ui.blocks.businessMetricValue(item, 'margin'), 80); assert.equal(ui.blocks.businessMetricValue(item, 'marginPct'), 8);
    assert.equal(ui.blocks.businessMetricValue(item, 'afterPersonal'), null); assert.equal(ui.blocks.businessMetricValue(item, 'weightPct'), null);
    assert.equal(ui.blocks.businessMetricStatus(item), 'Observado · conciliación pendiente');
  }
  for (const id of ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'IT_EXTERNO', 'INSTALACIONES_PROYECTOS', 'TOTAL', 'SIN_CLASIFICAR', 'UNKNOWN']) for (const field of ['margin', 'marginPct', 'afterPersonal', 'weightPct']) assert.equal(ui.blocks.businessMetricValue({ ...observed, id, label: 'MAYORISTA' }, field), null, `${id} ${field}`);
  for (const costStatus of [null, undefined, '', 'PENDIENTE', 'REAL', {}, 0]) assert.equal(ui.blocks.businessMetricValue({ ...observed, costStatus }, 'margin'), null);
  for (const cost of [null, undefined, NaN, '920', Infinity]) assert.equal(ui.blocks.businessMetricValue({ ...observed, cost }, 'margin'), null);
  for (const margin of [null, undefined, NaN, '80', Infinity]) assert.equal(ui.blocks.businessMetricValue({ ...observed, margin }, 'marginPct'), null);
  const data = blocks(); data.selected!.blocks![4] = observed;
  data.selected!.total = { ...observed, id: 'TOTAL', label: 'Total' }; data.ytd!.total = { ...data.selected!.total };
  const html = renderBlocks(data), mayorista = row(table(html, 'Cinco bloques · mes 2026-11'), 'mayorista');
  assert.match(mayorista, /80,00 €|8,0 %/); assert.match(mayorista, /ESTIMADO/); assert.match(mayorista, /conciliación pendiente/);
  assert.doesNotMatch(mayorista, /55,00 €|12,0 %/); assert.match(html, /Dos fuentes · conciliación pendiente/);
  const total = table(html, 'Cinco bloques · mes 2026-11 · residual y total'); assert.doesNotMatch(total, /80,00 €|8,0 %|55,00 €|12,0 %/);
  data.selected!.blocks![4] = { ...observed, costStatus: 'MANUAL', costLabel: 'MANUAL (Víctor)' };
  assert.match(row(table(renderBlocks(data), 'Cinco bloques · mes 2026-11'), 'mayorista'), /MANUAL \(Víctor\)/);
});

test('SYNTHETIC: documentos MAYORISTA coste completo tienen margen; Excel añade etiqueta sin desplazar ninguna columna', async () => {
  const data: any = blocks();
  data.documents = [document({ id: 'factura:123', number: 'SYNTHETIC_MAYORISTA_123', block: 'MAYORISTA', income: 100, cost: 92, knownCost: 0, margin: 8, status: 'OBSERVADO_NO_CONSOLIDABLE', costStatus: 'ESTIMADO', costLabel: 'ESTIMADO (92% BASE)' }), document({ block: 'INSTALACIONES_PROYECTOS', cost: 92, margin: 8, status: 'OBSERVADO_NO_CONSOLIDABLE', costStatus: 'DOCUMENTAL' })];
  const before = JSON.stringify(data); data.selected.blocks[4] = metric({ id: 'MAYORISTA', cost: 920, margin: 80, marginPct: 8, costStatus: 'MANUAL', costLabel: 'MANUAL (Víctor)', status: 'OBSERVADO_NO_CONSOLIDABLE' });
  assert.equal(ui.blocks.documentMargin(data.documents[0]), 8); assert.equal(ui.blocks.documentMargin(data.documents[1]), null);
  for (const costStatus of ['PENDIENTE', undefined, 'REAL']) assert.equal(ui.blocks.documentMargin({ ...data.documents[0], costStatus }), null);
  assert.equal(ui.blocks.documentMargin({ ...data.documents[0], cost: null }), null);
  const html = table(renderBlocks(data), 'Documentos fuente de los cinco bloques'); assert.match(html, /8,00 €/); assert.match(html, /ESTIMADO/); assert.match(html, /Observado · conciliación pendiente/); assert.match(html, /Revisar factura/);
  const sheets = ui.blocks.businessBlocksWorkbookData(data, '2026-11');
  assert.equal(sheets[0].rows[0][13], 'Base analítica · partición provisional'); assert.equal(sheets[0].rows[0][14], 'Libro observado · evidencia de reemplazo'); assert.equal(sheets[0].rows[0][15], 'Estado / etiqueta de coste');
  assert.equal(sheets[2].rows[0][12], 'Coste conocido · incompleto'); assert.equal(sheets[2].rows[0][13], 'Compras: documentos y enlaces'); assert.equal(sheets[2].rows[0][14], 'Estado / etiqueta de coste');
  assert.equal(sheets[2].rows[1][8], 8); assert.match(sheets[2].rows[1][14], /ESTIMADO/); assert.equal(sheets[2].rows[2][8], 'pendiente');
  const mayorista = sheets[0].rows.find((row: any) => row[0] === '2026-11' && row[1] === 'MAYORISTA'); assert.equal(mayorista[7], 80); assert.equal(mayorista[8], 0.08); assert.match(mayorista[15], /MANUAL \(Víctor\)/);
  data.documents[0].costLabel = { salary: 'SYNTHETIC_PRIVATE_COST_LABEL' }; data.documents[0].manualCost = { evidence: 'SYNTHETIC_PRIVATE_MANUAL_OBJECT' }; data.source.mayorista = { employeeId: 'SYNTHETIC_PRIVATE_SOURCE' };
  assert.doesNotMatch(JSON.stringify(ui.blocks.businessBlocksWorkbookData(data, '2026-11')), /SYNTHETIC_PRIVATE|salary|employeeId|manualCost/);
  data.documents[0].costLabel = '=HYPERLINK("https://example.invalid")';
  const book = await ui.blocks.createBusinessBlocksWorkbook(data, '2026-11'); const buffer = XLSX.write(book, { bookType: 'xlsx', type: 'buffer' }); const reopened = XLSX.read(buffer, { type: 'buffer', cellFormula: true });
  assert.equal(reopened.Sheets.Documentos.I2.v, 8); assert.match(reopened.Sheets.Documentos.O2.v, /ESTIMADO/);
  for (const sheet of Object.values(reopened.Sheets)) for (const [address, cell] of Object.entries(sheet)) if (!address.startsWith('!')) assert.ok(!('f' in cell));
  assert.ok(before.includes('SYNTHETIC_MAYORISTA_123'));
});

test('SYNTHETIC: panel abre catálogo anual y revisión nativa, sin fetch ni POST desde el padre UI', () => {
  const h = harness(), data = blocks(); data.documents![0] = document({ id: 'factura:123' });
  const props = { report: data, period: '2026-11' }; let tree = h.render(h.modules.blocks.default, props);
  const open = nodes(tree).find(node => node.type === 'button' && node.props.children === 'Revisar Mayoristas · Víctor')!; assert.ok(open); open.props.onClick(); tree = h.render(h.modules.blocks.default, props);
  const editor = nodes(tree).find(node => typeof node.type === 'function' && (node.type as Function).name === 'MayoristaEditor')!;
  assert.equal(editor.props.year, '2026'); assert.equal(editor.props.initialSaleId, undefined);
  editor.props.onClose(); tree = h.render(h.modules.blocks.default, props);
  const documentTable = nodes(tree).find(node => node.type === h.modules.kit.FilterTable)!;
  const col = documentTable.props.cols.find((column: any) => column.key === 'reviewMayorista'); col.render(data.documents![0]).props.onClick();
  tree = h.render(h.modules.blocks.default, props); const invoiceEditor = nodes(tree).find(node => typeof node.type === 'function' && (node.type as Function).name === 'MayoristaEditor')!;
  assert.equal(invoiceEditor.props.initialSaleId, 'factura:123'); invoiceEditor.props.onSaved(); tree = h.render(h.modules.blocks.default, props);
  assert.ok(nodes(tree).some(node => node.type === 'button' && node.props.children === 'Recargar bloques'));
});

test('SYNTHETIC: subconjunto pendiente explícito en puente y Excel, nunca reserva descontada de IO', () => {
  const data = blocks();
  data.source!.overlap299 = 'UNKNOWN';
  data.selected!.reconciliation = { displayedBlocksIncome: 5113, unresolvedSubsetIncome: 100, unresolvedSubsetCost: 92, unrepresentedOneOffIncome: 0,
    provisionalPartitionIncome: 5013, overlapReserveIncome: 0, fiscalReconciled: false, overlap: 'UNKNOWN', totalBasis: 'KNOWN_ANALYTICAL_WITH_UNRESOLVED_SUBSET' };
  const html = renderBlocks(data);
  assert.match(html, /La falta de FK no prueba inclusión, separación ni periodo/);
  assert.match(html, /no se descuenta ninguna reserva de IO/);
  assert.match(html, /fuente STAGING, no lectura Production/);
  const bridge = table(html, 'Puente 299 y libro observado');
  assert.match(bridge, /Subconjunto pendiente/); assert.match(bridge, /100,00 €/); assert.match(bridge, /92,00 €/);
  const metadata = ui.blocks.businessBlocksWorkbookData(data, '2026-11')[3].rows;
  assert.ok(metadata.some((r: any) => String(r[0]).includes('Subconjunto pendiente') && r[1] === 100));
  assert.ok(metadata.some((r: any) => String(r[0]).includes('Reserva descontada de IO') && r[1] === 0));
});


test('SYNTHETIC: consolidado publicable muestra libro único y margen provisional aunque siga sin cierre fiscal', () => {
  const data=blocks();
  data.selected!.reconciliation={totalBasis:'INVOICE_LEDGER_PROVISIONAL',ledgerBasisIncome:5013,displayedBlocksIncome:5013,additiveIncomeDifference:0,analyticalReferenceIncome:4900,ledgerToAnalyticalDifference:113};
  data.ytd!.reconciliation={...data.selected!.reconciliation};
  data.selected!.total=metric({id:'TOTAL',provisional:true,reconciliationPending:true,costStatus:'ESTIMADO',costLabel:'ESTIMADO/provisional',afterPersonalMarginPct:48});
  const html=renderBlocks(data);
  assert.match(html,/Consolidado provisional de libro único/);assert.match(html,/libro único de emisiones/);assert.match(html,/Base única de emisiones y contraste/);
  assert.doesNotMatch(html,/Total prudente provisional|subconjunto pendiente explícito|ajuste de subconjunto pendiente/);
  assert.equal(ui.blocks.businessMetricValue(data.selected!.total,'margin'),600);
  assert.equal(ui.blocks.businessMetricValue(data.selected!.total,'afterPersonal'),500);
  assert.equal(ui.blocks.businessMetricText(data.selected!.total,'afterPersonalMarginPct'),'48,0 %');
  const meta=ui.blocks.businessBlocksWorkbookData(data,'2026-11')[3].rows;
  assert.ok(meta.some((r:any)=>String(r[0]).includes('universo único de ingreso')&&r[1]===5013));
  assert.ok(meta.some((r:any)=>String(r[0]).includes('Diferencia de suma')&&r[1]===0));
  assert.ok(!meta.some((r:any)=>String(r[0]).includes('Subconjunto pendiente')));
});

test('SYNTHETIC: porcentaje después de personal no se fabrica con coste o bolsa ausentes',()=>{
  for(const missing of [{cost:null},{personal:null},{margin:null}]){
    const m=metric({provisional:true,afterPersonalMarginPct:70,...missing});
    assert.equal(ui.blocks.businessMetricValue(m,'afterPersonalMarginPct'),null);
  }
});
