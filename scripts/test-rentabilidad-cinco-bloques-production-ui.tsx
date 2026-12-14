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
import type { BusinessBlocksReport, BusinessBlockMetric } from '../app/admin/rentabilidad/BloquesNegocio';

// SYNTHETIC_FIXTURE_ONLY: componentes reales y XLSX en memoria. Sin HTTP, DB,
// empleados reales, credenciales, escritura de libros, navegador ni capturas simuladas.
const root = path.resolve(__dirname, '..');
const nativeRequire = createRequire(path.join(root, 'package.json'));
const empty = { __esModule: true, default: () => null };
function loadUi(react: typeof React | object = React, options: { fetch?: (...args: any[]) => any; exports?: any[] } = {}) {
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
        // PR25's real provider table uses this browser-safe policy and real zod.
        if (name === 'zod' && absolute === path.join(root, 'lib/rentabilidad/red-componentes.ts')) return nativeRequire(name);
        // Keep the PR18 panel lazy; its real rendering has its own pure SSR suite.
        if (name === 'next/dynamic') return { __esModule: true, default: () => empty.default };
        if (/MayoristaEditor|InstallationMaterialPanel|ServiceDevengo|PersonalLibro/.test(name)) throw new Error(`Import prohibido: ${name}`);
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: 'SYNTHETIC_FIXTURE_FONT' };
        if (['./Desglose', './ReglasImputacion', './EscenarioPlantilla', './DraxtonGrupo'].includes(name)) return empty;
        if (name === './Editors') return { AlertAction: () => null, ExternalCostsEditor: () => null, RulesEditor: () => null };
        if (name === './Legacy') return { Comparison: () => null, SystemState: () => null };
        if (options.exports && name === './export-table') return { exportTable: async (...args: any[]) => { options.exports!.push(['legacy', ...args]); } };
        const candidate = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const target = ['.tsx', '.ts'].map(extension => candidate + extension).find(existsSync);
          assert.ok(target, `Import local ${name}`);
          const loaded = load(target!);
          if (options.exports && name === './BloquesNegocio') return { ...loaded, exportBusinessBlocks: async (...args: any[]) => { options.exports!.push(['blocks', ...args]); } };
          return loaded;
        }
        throw new Error(`Import inesperado: ${name}`);
      },
      fetch: options.fetch ?? (() => { throw new Error('HTTP real prohibido en SYNTHETIC_FIXTURE_ONLY'); }),
      URLSearchParams, AbortController, setTimeout, clearTimeout,
      window: { location: { hash: '', pathname: '/admin/rentabilidad', search: '' }, addEventListener() {}, removeEventListener() {}, history: { replaceState() {} } },
    }, { filename: absolute });
    return module.exports;
  }
  return { blocks: load('app/admin/rentabilidad/BloquesNegocio.tsx'), client: load('app/admin/rentabilidad/RentabilidadClient.tsx'), kit: load('components/io-ui/kit.tsx') };
}

const ui = loadUi();
const metric = (overrides: Partial<BusinessBlockMetric> = {}): BusinessBlockMetric => ({ income: 1000, cost: 400, knownCost: 400, estimatedCost: 0, margin: 600, marginPct: 60, personal: 100, afterPersonal: 500, weightPct: 20, status: 'REAL', notes: ['SYNTHETIC_FIXTURE_ONLY: agregado público'], ...overrides });
function blocks(): BusinessBlocksReport {
  const rows = ui.blocks.BUSINESS_BLOCKS.map((item: { id: string; label: string }) => metric({ id: item.id, label: item.label }));
  rows[2].installationSubgroups = [
    metric({ id: 'INSTALACIONES_DRAXTON', income: 750, weightPct: 15, weightInBlockPct: 75 }),
    metric({ id: 'INSTALACIONES_RESTO', income: 250, weightPct: 5, weightInBlockPct: 25 }),
  ];
  const selected = { month: '2026-11', blocks: rows, unclassified: metric({ income: 13, weightPct: null }), total: metric({ income: 5013, cost: 2004, margin: 3009, marginPct: 60, personal: 600, afterPersonal: 2409, weightPct: 100 }) };
  const previous = { ...selected, month: '2026-10', total: metric({ margin: 987 }) };
  return { engine: 'SYNTHETIC_FIXTURE_ONLY_ENGINE', period: '2026-11', selected, months: [previous, selected, { ...selected, month: '2026-12', total: metric({ margin: 99999 }) }], ytd: { ...selected, total: metric({ margin: 4321 }) }, notes: ['SYNTHETIC_FIXTURE_ONLY: no es libro completo ni cierre fiscal'], source: { label: 'Fuente pública SYNTHETIC_FIXTURE_ONLY', coverageFrom: '2026-01-01', coverageTo: '2026-11-05', invoiceCount: 4 } };
}
function report(withBlocks = true): any {
  return { period: '2026-11', mode: 'real', readOnly: true, ...(withBlocks ? { businessBlocks: blocks() } : {}), summary: { month: { income: 1000, cost: 408, margin: 592, marginPct: 59.2 }, ytd: { margin: 592 }, consolidated: { income: 88000, cost: 40000, knownCost: 40000, margin: 48000, marginPct: 54.5, personalPool: 100, afterPersonal: 47900, state: 'REAL' }, consolidatedYtd: { margin: 88000 } }, products: [{ product: 'SYNTHETIC_PRODUCT_CONTRAST', income: 1000, cost: 408, margin: 592, marginPct: 59.2, estimatedCost: 0 }], monthly: [], clients: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [{ id: 'SYNTHETIC_OLD_SNAPSHOT', month: '2026-10' }] };
}
const renderBlocks = (data: BusinessBlocksReport, period = '2026-11') => renderToStaticMarkup(React.createElement(ui.blocks.default, { report: data, period }));
const renderReport = (data: any) => renderToStaticMarkup(React.createElement(ui.client.default, { initialReport: data }));
const header = (html: string) => html.slice(0, html.indexOf('</header>'));
const table = (html: string, label: string) => { const match = html.match(new RegExp(`<table aria-label="${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">[\\s\\S]*?<\\/table>`)); assert.ok(match, label); return match![0]; };
const row = (html: string, id: string) => {
  const match = html.match(new RegExp(`<tr[^>]*data-business-block="${id}"[^>]*>[\\s\\S]*?<\\/tr>`)); assert.ok(match, id);
  const detail = html.match(new RegExp(`<tr[^>]*data-summary-detail="${id}"[^>]*>[\\s\\S]*?<\\/tr>`));
  assert.ok(detail?.[0].includes('hidden=""'), `Detalle ${id} plegado`);
  assert.equal((match[0].match(/<(?:td|th)\b/g) ?? []).length, 7, 'Siete columnas visibles PR20');
  return match[0] + detail[0];
};
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode; controls?: React.ReactNode; tabs?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children), ...nodes(tree.props.controls), ...nodes(tree.props.tabs)];
}
function harness(options: Parameters<typeof loadUi>[1] = {}) {
  const states: any[] = [], refs: any[] = []; let si = 0, ri = 0;
  const react = { ...React,
    useState(initial: any) { const index = si++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial; return [states[index], (value: any) => { states[index] = typeof value === 'function' ? value(states[index]) : value; }]; },
    useRef(initial: any) { const index = ri++; return refs[index] ?? (refs[index] = { current: initial }); },
    useMemo(calculate: Function) { return calculate(); }, useEffect() {},
  };
  const modules = loadUi(react, options);
  return { modules, render(component: Function, props: any) { si = 0; ri = 0; return component(props); } };
}
const control = (tree: unknown, label: string) => { const found = nodes(tree).find(node => node.props['aria-label'] === label); assert.ok(found, label); return found!; };
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const choice = (tree: unknown, value: string) => control(tree, 'Acciones').props.onChange({ target: { value } });

// Adaptadas del contrato UI Stage. Prueban sólo agregados, sin cargar motor/lector.
test('PRODUCTION UI: cinco bloques exactos, dos subgrupos cerrados y residual no aditivo', () => {
  const data = blocks(), before = JSON.stringify(data), html = renderBlocks(data);
  for (const scope of ['mes', 'acumulado']) {
    const selected = table(html, `Cinco bloques · ${scope} 2026-11`);
    assert.equal((selected.match(/data-business-block=/g) ?? []).length, 5);
    assert.equal((selected.match(/data-installation-subgroup=/g) ?? []).length, 2);
    for (const item of ui.blocks.BUSINESS_BLOCKS) assert.ok(row(selected, item.id));
    assert.doesNotMatch(selected, /Sin clasificar/);
    assert.match(table(html, `Cinco bloques · ${scope} 2026-11 · residual y total`), /Sin clasificar/);
  }
  assert.match(html, /residual separado, no un sexto negocio/);
  assert.match(html, /no se suman otra vez al consolidado/);
  assert.match(html, /Incluye Internet Draxton/);
  assert.doesNotMatch(html, /<img|Materiales INST|Revisar Mayoristas|Filtrar factura|Filtrar cliente|Clientes, facturas y proyectos/);
  assert.equal(JSON.stringify(data), before);
});

test('PRODUCTION UI: margen, coste y pesos del DTO no se reconstruyen; null protege margen', () => {
  const data = blocks();
  data.selected!.blocks![0] = metric({ id: 'IO_TELECOM', cost: 450, knownCost: 400, estimatedCost: 50, margin: 123.45, marginPct: 12.345, afterPersonal: 23.45, status: 'ESTIMADO' });
  const selected = row(table(renderBlocks(data), 'Cinco bloques · mes 2026-11'), 'io_telecom');
  for (const value of ['450,00 €', '400,00 €', '50,00 €', '123,45 €', '12,3 %', '23,45 €']) assert.ok(selected.includes(value), value);
  assert.doesNotMatch(selected, /550,00 €|55,0 %|Real · fuentes/);
  for (const cost of [null, undefined, NaN, Infinity, '0', false]) for (const field of ['margin', 'marginPct', 'afterPersonal', 'afterPersonalMarginPct']) assert.equal(ui.blocks.businessMetricValue({ cost, margin: 999, marginPct: 100, personal: 0, afterPersonal: 999, afterPersonalMarginPct: 100 }, field), null);
  assert.equal(ui.blocks.businessMetricText(metric({ margin: -20 }), 'margin'), '−20,00 €');
  assert.equal(ui.blocks.businessMetricText(metric({ income: 0, cost: 0, margin: 0 }), 'cost'), '0,00 €');
});

test('PRODUCTION UI: doce meses 2026, mes exacto y futuro/ausencias en blanco', () => {
  const data = blocks(), evolution = ui.blocks.businessEvolution(data, '2026-11');
  assert.equal(evolution.length, 12);
  assert.equal(evolution[0].month, '2026-01'); assert.equal(evolution[11].month, '2026-12');
  assert.equal(evolution[0].entry, null); assert.equal(evolution[11].entry, null); assert.equal(evolution[11].future, true);
  assert.equal(ui.blocks.selectedBusinessPeriod(data, '2026-10'), data.months![0]);
  assert.equal(ui.blocks.selectedBusinessPeriod({ ...data, months: [] }, '2026-10'), null);
  assert.match(renderBlocks({ ...data, months: [] }, '2026-10'), /Sin datos para el mes seleccionado/);
  const html = table(renderBlocks(data), 'Evolución mensual 2026 por bloque');
  assert.equal((html.match(/<th class="n">/g) ?? []).length, 12);
  assert.match(html, /data-month="2026-12"[^>]*><\/td>/); assert.match(html, /data-month="2026-01"[^>]*><\/td>/);
  assert.doesNotMatch(html, /99\.999|99999/);
});

test('PRODUCTION UI: cabecera y resumen sólo usan el total cinco bloques; legado no duplica titular', () => {
  const data = report(), before = JSON.stringify(data), html = renderReport(data), top = header(html);
  for (const expected of ['Rentabilidad · cinco bloques de negocio', '5.013 €', '3.009 €', '2.409 €', '4.321 €']) assert.ok(top.includes(expected), expected);
  assert.doesNotMatch(top, /88\.000|88000|48\.000|48000|59,2|54,5|Ingreso consolidado|Margen % consolidado/);
  assert.match(html, /Resumen de cinco bloques de negocio/);
  assert.doesNotMatch(html, /Resumen consolidado para comité|Últimos 12 meses|SYNTHETIC_PRODUCT_CONTRAST/);
  assert.equal(JSON.stringify(data), before);
  data.businessBlocks.selected.total.cost = null; data.businessBlocks.selected.total.marginPct = 100;
  assert.doesNotMatch(header(renderReport(data)), /100,0 %|3\.009 €/);
});

test('PRODUCTION UI: sin bloques mantiene comité/main; Contratado ignora bloques de emisión', () => {
  const data = report(false), html = renderReport(data);
  assert.match(html, /Resumen consolidado para comité/); assert.match(header(html), /Ingreso consolidado/);
  assert.match(html, /SYNTHETIC_PRODUCT_CONTRAST/); assert.doesNotMatch(html, /Resumen de cinco bloques de negocio/);
  delete data.summary.consolidated;
  assert.match(header(renderReport(data)), /Fiabilidad del dato/); assert.match(header(renderReport(data)), /59,2 %/);
  const contracted = report(); contracted.mode = 'contratado';
  assert.doesNotMatch(renderReport(contracted), /Resumen de cinco bloques de negocio|Rentabilidad · cinco bloques/);
  assert.match(header(renderReport(contracted)), /Según contrato/);
  const emptyReport = report(false); emptyReport.summary = null;
  assert.match(renderReport(emptyReport), /Aún no hay una proyección preparada para este mes. En producción no se recalcula./);
  assert.match(renderReport(emptyReport), /Modo solo lectura en producción/);
});

test('PRODUCTION UI: tres hojas públicas, fórmulas neutralizadas y cero lecturas documentales/privadas', async () => {
  const data: any = blocks();
  Object.defineProperty(data, 'documents', { get() { throw new Error('DOCUMENT_READ_FORBIDDEN'); } });
  Object.defineProperty(data.source, 'privateObject', { get() { throw new Error('PRIVATE_READ_FORBIDDEN'); } });
  data.payroll = 'SYNTHETIC_PRIVATE_PAYROLL'; data.selected.total.salary = 'SYNTHETIC_PRIVATE_TOTAL';
  data.source.label = '\t@SUM(1)'; data.notes.push('=SUM(A1)');
  const sheets = ui.blocks.businessBlocksWorkbookData(data, '2026-11');
  assert.deepEqual(Array.from(sheets.map((sheet: any) => sheet.name)), ['Mensual', 'Acumulado', 'Fuente y cobertura']);
  assert.doesNotMatch(JSON.stringify(sheets), /SYNTHETIC_PRIVATE|salary|payroll/);
  assert.ok(sheets[2].rows.some((entry: any) => entry[1] === "'\t@SUM(1)"));
  assert.ok(sheets[2].rows.some((entry: any) => entry[1] === "'=SUM(A1)"));
  const future = sheets[0].rows.find((entry: any) => entry[0] === '2026-12');
  assert.ok(future.slice(2).every((value: any) => value === ''));
  const html = renderBlocks(data); assert.doesNotMatch(html, /SYNTHETIC_PRIVATE/);
  const book = await ui.blocks.createBusinessBlocksWorkbook(data, '2026-11');
  const reopened = XLSX.read(XLSX.write(book, { bookType: 'xlsx', type: 'buffer' }), { type: 'buffer', cellFormula: true, cellNF: true });
  assert.deepEqual(reopened.SheetNames, ['Mensual', 'Acumulado', 'Fuente y cobertura']);
  assert.equal(reopened.Sheets.Acumulado.I2.z, '0.00%');
  assert.equal(reopened.Sheets.Acumulado.I2.v, 0.6);
  assert.equal(reopened.Sheets.Acumulado.V5.z, '0.00%');
  assert.equal(reopened.Sheets.Acumulado.V5.v, 0.75);
  for (const sheet of Object.values(reopened.Sheets)) for (const [address, cell] of Object.entries(sheet)) if (!address.startsWith('!')) { assert.ok(!('f' in cell), address); assert.doesNotMatch(String(cell.v), /SYNTHETIC_PRIVATE/); }
});

test('PRODUCTION UI: menú RO no contiene recálculo/cierre/sync y guards bloquean acciones forzadas', async () => {
  const requests: any[] = [], h = harness({ fetch: (...args: any[]) => { requests.push(args); throw new Error('NETWORK_FORBIDDEN'); } }), props = { initialReport: report() };
  let tree = h.render(h.modules.client.default, props);
  for (const value of ['recalc', 'cierre', 'sync']) {
    assert.ok(!nodes(control(tree, 'Acciones')).some(node => node.type === 'option' && node.props.value === value));
    choice(tree, value); await settle(); tree = h.render(h.modules.client.default, props);
  }
  assert.equal(requests.length, 0);
  assert.ok(JSON.stringify(tree).includes('Modo solo lectura en producción'));
  choice(tree, 'imputaciones'); tree = h.render(h.modules.client.default, props);
  assert.ok(nodes(tree).some(node => node.props.month === '2026-11' && node.props.readOnly === true));
  const alertLink = nodes(tree).find(node => node.props['data-v'] === 'alertas')!;
  alertLink.props.onClick({ preventDefault() {} }); tree = h.render(h.modules.client.default, props);
  const alerts = nodes(tree).find(node => typeof node.props.mutate === 'function')!;
  assert.ok(alerts); assert.equal(alerts.props.readOnly, true);
  assert.equal(await alerts.props.mutate('rules', {}, 'NOT_ALLOWED'), false);
  assert.equal(requests.length, 0);
});

test('PRODUCTION UI: readOnly sticky sobre GET cuando backend omite bandera', async () => {
  const next = report(); delete next.readOnly; next.period = '2026-10';
  const calls: any[] = [], h = harness({ fetch: async (...args: any[]) => { calls.push(args); return { ok: true, json: async () => next }; } }), props = { initialReport: report() };
  let tree = h.render(h.modules.client.default, props);
  control(tree, 'Mes anterior').props.onClick(); await settle(); tree = h.render(h.modules.client.default, props);
  assert.equal(calls.length, 1); assert.equal(calls[0][1].method, 'GET'); assert.equal(calls[0][1].cache, 'no-store');
  assert.equal(calls[0][1].credentials, 'same-origin');
  choice(tree, 'recalc'); choice(tree, 'cierre'); choice(tree, 'sync'); await settle();
  assert.equal(calls.length, 1, 'Nunca POST tras GET sin readOnly');
  tree = h.render(h.modules.client.default, props);
  choice(tree, 'imputaciones'); tree = h.render(h.modules.client.default, props);
  assert.ok(nodes(tree).some(node => node.props.month === '2026-10' && node.props.readOnly === true));
});

test('PRODUCTION UI: readOnly recibido permanece sticky frente a siguiente GET false', async () => {
  const initial = report(); initial.readOnly = false;
  const first = { ...report(), period: '2026-10', readOnly: true }, second = { ...report(), period: '2026-09', readOnly: false };
  const calls: any[] = [], replies = [first, second];
  const h = harness({ fetch: async (...args: any[]) => { calls.push(args); return { ok: true, json: async () => replies.shift() }; } }), props = { initialReport: initial };
  let tree = h.render(h.modules.client.default, props);
  for (let index = 0; index < 2; index++) { control(tree, 'Mes anterior').props.onClick(); await settle(); tree = h.render(h.modules.client.default, props); }
  choice(tree, 'recalc'); choice(tree, 'sync'); await settle();
  assert.equal(calls.length, 2); assert.ok(calls.every(call => call[1].method === 'GET'));
  tree = h.render(h.modules.client.default, props);
  assert.ok(!nodes(control(tree, 'Acciones')).some(node => node.props.value === 'recalc'));
});

test('PRODUCTION UI: exportXlsx resumen usa sólo bloques; otras vistas y Contratado usan legado', async () => {
  for (const variant of ['blocks', 'legacy', 'contratado', 'productos']) {
    const captured: any[] = [], h = harness({ exports: captured }), data = report(variant !== 'legacy');
    if (variant === 'contratado') data.mode = 'contratado';
    const props = { initialReport: data }; let tree = h.render(h.modules.client.default, props);
    if (variant === 'productos') { nodes(tree).find(node => node.props['data-v'] === 'productos')!.props.onClick({ preventDefault() {} }); tree = h.render(h.modules.client.default, props); }
    choice(tree, 'excel'); await settle();
    assert.equal(captured.length, 1, variant);
    assert.equal(captured[0][0], variant === 'blocks' ? 'blocks' : 'legacy', variant);
    if (variant === 'blocks') { assert.equal(captured[0][1], data.businessBlocks); assert.equal(captured[0][2], data.period); }
  }
});

test('PRODUCTION UI: vistas legacy siguen montándose sin cambiar contratos de render', () => {
  const h = harness(), props = { initialReport: report() }; let tree = h.render(h.modules.client.default, props);
  for (const name of ['productos', 'clientes', 'meses', 'alertas', 'excel']) {
    const link = nodes(tree).find(node => node.props['data-v'] === name)!;
    assert.ok(link, name); link.props.onClick({ preventDefault() {} }); tree = h.render(h.modules.client.default, props);
    assert.ok(nodes(tree).some(node => typeof node.type === 'function' && (node.type as Function).name.toLowerCase() === name), name);
    assert.ok(!nodes(tree).some(node => node.type === h.modules.blocks.default), `${name} sin bloques duplicados`);
  }
});

test('PRODUCTION UI: módulo agregado no incorpora escrituras ni granular, y main conserva todas sus guardas', () => {
  const source = readFileSync(path.join(root, 'app/admin/rentabilidad/BloquesNegocio.tsx'), 'utf8');
  assert.doesNotMatch(source, /MayoristaEditor|InstallationMaterialPanel|ServiceDevengo|PublicServiceDevengo|PersonalLibro|report\.documents|sourceHref|filteredBusinessDocuments|fetch\(|method:\s*['"]POST/);
  assert.doesNotMatch(source, /from ['"]@\/lib\//);
  const client = readFileSync(path.join(root, 'app/admin/rentabilidad/RentabilidadClient.tsx'), 'utf8');
  assert.match(client, /const readOnly = initialReport\.readOnly === true \|\| report\.readOnly === true/);
  assert.match(client, /if \(body && readOnly\) throw new Error\(readOnlyMessage\)/);
  assert.match(client, /readOnly: initialReport\.readOnly === true \|\| current\.readOnly === true \|\| data\.readOnly === true/);
  assert.equal((client.match(/if \(readOnly\) \{ setError\(readOnlyMessage\); return(?: false)?;/g) ?? []).length, 3);
  assert.match(client, /<ReglasImputacion key=\{period\} month=\{period\} readOnly=\{readOnly\}/);
  assert.doesNotMatch(client, /ServiceDevengoPanel|PublicServiceDevengo|PersonalLibro/);
});
