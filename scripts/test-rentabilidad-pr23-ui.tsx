import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { rowTotals } from '../app/admin/rentabilidad/io-model';
import { selectionTotals } from '../app/admin/rentabilidad/contract-selection';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';

// Synthetic DTOs and real UI only. No DB, HTTP, browser, credentials or deployment.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
function harness(component: 'ProductContracts' | 'Clientes', props: Row, seed: unknown[] = []) {
  const cache = new Map<string, any>(), states = seed.slice(); let index = 0;
  const react = { ...React,
    useState(initial: any) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useMemo(fn: () => any) { return fn(); },
  };
  function load(file: string): any {
    const absolute = path.resolve(root, file); if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const expose = absolute.endsWith('/RentabilidadClient.tsx') ? '\nexports.ProductContracts=ProductContracts; exports.Clientes=Clientes;' : '';
    const result = ts.transpileModule(fs.readFileSync(absolute, 'utf8') + expose, { fileName: absolute, reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    assert.equal(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, absolute);
    vm.runInNewContext(result.outputText, { module, exports: module.exports, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
      fetch: () => { throw Error('PR23_OFFLINE_NO_HTTP'); }, require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'next/dynamic') return { __esModule: true, default: () => () => null };
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: '' };
        const candidate = name.startsWith('@/') ? path.join(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) { const target = [candidate, candidate + '.ts', candidate + '.tsx'].find(f => fs.existsSync(f) && fs.statSync(f).isFile()); assert.ok(target, name); return load(target); }
        return native(name);
      },
    }, { filename: absolute });
    return module.exports;
  }
  const rent = load('app/admin/rentabilidad/RentabilidadClient.tsx'), helpers = load('app/admin/rentabilidad/ContractTable.tsx');
  const render = () => { index = 0; return rent[component](props); };
  return { render, html: () => renderToStaticMarkup(render()), helpers,
    click(label: string) { const node = labelled(render(), label); assert.notEqual(node.props.disabled, true, label); node.props.onClick(); },
    change(label: string, value: string) { labelled(render(), label).props.onChange({ target: { value } }); },
  };
}
function nodes(tree: any): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<any>(tree)) return [];
  if (typeof tree.type === 'function') return nodes((tree.type as any)(tree.props));
  return [tree, ...nodes(tree.props.children)];
}
function labelled(tree: any, label: string) { const node = nodes(tree).find(n => n.props['aria-label'] === label); assert.ok(node, label); return node; }
function table(html: string, label: string) { const start = html.indexOf(`<table class="contract-table" aria-label="${label}"`); assert.notEqual(start, -1, label); return html.slice(start, html.indexOf('</table>', start) + 8); }
function bodyRows(html: string): string[] { return (html.match(/<tbody>([\s\S]*)<\/tbody>/)?.[1].match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? []); }
const source = (provider: string, amount: number | null, component?: string): Row => ({ provider, amount, component, source: `SYNTHETIC_${provider}_source`, description: `Documento sintético ${provider}`, status: provider === 'XOC' ? 'ESTIMADO' : 'REAL', method: `red componentes ${component}` });
function contract(code: string, income: number, cost: number | null, extra: Row = {}): Row {
  return { contractCode: code, product: 'Red propia', tariff: `Tarifa ${code}`, provider: 'Proveedor de contrato distinto', speedMbps: 300,
    income, rawIncome: income, cost, rawCost: cost, estimatedCost: 0, contractedIncome: 90.99,
    margin: -99999, marginPct: -99, forecastMargin: 99999, costSources: [source('Cogent', cost, 'COGENT')], ...extra };
}
function fixture(): Report {
  const contracts = [contract('low', 200.02, 160.016), contract('high', 100.01, 20.002), contract('hidden-cloud', 900, 300, { product: 'Google Workspace' })];
  return { period: '2026-11', mode: 'real', products: [{ product: 'Red propia', income: 300.03, rawIncome: 300.03, cost: 180.02, rawCost: 180.018, sources: [source('Cogent', 180.018, 'COGENT')] }],
    clients: [{ clientCode: 'a', clientName: 'SYNTHETIC A', income: 1200.03, rawIncome: 1200.03, cost: 480.02, rawCost: 480.018, contracts },
      { clientCode: 'b', clientName: 'SYNTHETIC B', income: 100.01, rawIncome: 100.01, cost: 10, rawCost: 10, contracts: [contract('best', 100.01, 10)] }],
    monthly: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], snapshots: [], notices: [] };
}
const productHarness = (r = fixture(), seed: unknown[] = []) => harness('ProductContracts', { report: r, product: r.products[0], mode: r.mode }, seed);
const clientHarness = (r = fixture(), preset: Row = { n: 0 }, seed: unknown[] = []) => harness('Clientes', { report: r, mode: r.mode, preset, abrir() {} }, seed);
function frozen<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); } return value; }

 test('PR23 siete columnas compartidas, cliente entero con miles, contratos con céntimos y fuentes tras info', () => {
  const r = fixture(); r.clients[0].contracts[0] = contract('AUTO_SYNTHETIC_0001', 1200.03, 400.02, { costSources: [source('Templus', 200, 'TEMPLUS'), source('XOC', 100, 'XOC'), source('Cogent', 90, 'COGENT'), source('RIPE', 10.02, 'RIPE')] });
  const before = JSON.stringify(r); frozen(r);
  const h = productHarness(r); h.click('Ver contratos de SYNTHETIC A · a');
  const html = table(h.html(), 'Clientes y contratos · Red propia');
  assert.equal((html.match(/<th\b/g) ?? []).length, 7);
  for (const label of ['Cliente / contrato', 'Tarifa', 'Mb', 'Ingreso', 'Coste', 'Margen €', 'Margen %']) assert.ok(html.includes(label), label);
  assert.match(html, /class="contract-money">1\.300 €/); assert.match(html, /1\.200,03 €/);
  assert.doesNotMatch(html, />Nº AUTO/); assert.match(html, /<details class="contract-info"><summary aria-label="Información del contrato AUTO_SYNTHETIC_0001"/);
  assert.match(html, /Código: <code>AUTO_SYNTHETIC_0001<\/code>/);
  for (const c of ['T · Templus', 'X · XOC', 'C · Cogent', 'R · RIPE', 'SYNTHETIC_Cogent_source', 'ESTIMADO', 'reparto analítico del componente']) assert.ok(html.includes(c), c);
  assert.equal(JSON.stringify(r), before);
});

test('PR23 colores exactos sobre puntos originales, incluido 0 y 25', () => {
  const { helpers } = productHarness();
  for (const [v, cls] of [[-0.001, 'bad'], [0, 'low'], [15, 'low'], [20, 'low'], [25, 'low'], [25.001, 'good'], [null, 'na'], [NaN, 'na']] as const) assert.equal(helpers.contractPercentTone(v), cls);
  assert.equal(helpers.clientMoney(9999.99), '10.000 €'); assert.equal(helpers.clientMoney(null), '—');
  assert.match(renderToStaticMarkup(<helpers.ContractPercent value={25} />), /class="m low">25,0 %/);
});

test('PR23 clientes y contratos comparten colores reales y subtotales no mutados', () => {
  const r = fixture(); r.clients = [[-10, 'bad'], [0, 'low'], [25, 'low'], [30, 'good']].map(([pct, tone], index) => ({ clientCode: String(index), clientName: `SYNTHETIC ${tone} ${index}`, contracts: [contract(`tone-${index}`, 100, 100 - Number(pct))] }));
  const before = JSON.stringify(r); frozen(r);
  const h = productHarness(r);
  r.clients.forEach(c => h.click(`Ver contratos de ${c.clientName} · ${c.clientCode}`));
  const rows = bodyRows(table(h.html(), 'Clientes y contratos · Red propia'));
  for (const [index, tone] of ['bad', 'low', 'low', 'good'].entries()) {
    assert.match(rows.find(row => row.includes(`Ver contratos de SYNTHETIC ${tone} ${index}`))!, new RegExp(`class="m ${tone}"`));
    assert.match(rows.find(row => row.includes(`Nº tone-${index}`))!, new RegExp(`class="m ${tone}"`));
  }
  const subtotal = selectionTotals(r.clients.flatMap(c => c.contracts), 'real');
  assert.equal(subtotal.income, 400); assert.equal(subtotal.cost, 355); assert.equal(subtotal.margin, 45);
  assert.equal(JSON.stringify(r), before);
});

test('PR23 orden Margen % y € accesible afecta clientes y contratos sin DTO.margin ni forecast', () => {
  const h = productHarness(); h.click('Ver contratos de SYNTHETIC A · a');
  h.click('Ordenar clientes y contratos por Margen %');
  let html = table(h.html(), 'Clientes y contratos · Red propia');
  assert.match(html, /aria-sort="descending"[^>]*><button[^>]*aria-label="Ordenar clientes y contratos por Margen %"/);
  assert.ok(html.indexOf('SYNTHETIC B') < html.indexOf('SYNTHETIC A')); assert.ok(html.indexOf('Nº high') < html.indexOf('Nº low'));
  h.click('Ordenar clientes y contratos por Margen %'); html = table(h.html(), 'Clientes y contratos · Red propia');
  assert.ok(html.indexOf('SYNTHETIC A') < html.indexOf('SYNTHETIC B')); assert.ok(html.indexOf('Nº low') < html.indexOf('Nº high'));
  h.click('Ordenar clientes y contratos por Margen €'); html = table(h.html(), 'Clientes y contratos · Red propia');
  assert.ok(html.indexOf('Nº high') < html.indexOf('Nº low')); assert.doesNotMatch(html, /99\.999/);
  const missing = [contract('unknown', 1, null), contract('known', 100, 80)];
  for (const dir of ['asc', 'desc']) assert.equal(h.helpers.sortedContracts(missing, 'real', { k: 'mp', dir }, (k: Row) => k)[1].contractCode, 'unknown');
});

test('PR23 proveedor conserva coste parcial y nunca muestra margen € o % completo', () => {
  const r = fixture(); r.clients[0].contracts[1].costSources.push(source('XOC', 5, 'XOC'));
  const h = productHarness(r); h.change('Proveedor de coste · Red propia', 'XOC'); h.click('Ver contratos de SYNTHETIC A · a');
  const html = table(h.html(), 'Clientes y contratos · Red propia'), rows = bodyRows(html);
  assert.match(html, /Coste parcial seleccionado/); assert.match(html, /Margen pendiente · coste parcial/);
  assert.match(html, /class="contract-money">5,00 €/); assert.doesNotMatch(html, /Nº low|SYNTHETIC B|Nº hidden-cloud/);
  for (const row of rows) { const cells = row.match(/<td\b[^>]*>[\s\S]*?<\/td>/g)!; assert.doesNotMatch(cells.at(-1)!, /\d[,.]\d %/); assert.match(cells.at(-2)!, /—/); }
  assert.equal(labelled(h.render(), 'Ordenar clientes y contratos por Margen %').props.disabled, true);
});

test('PR23 Por cliente filtros categoría/producto usan sólo expansión visible, orden y no desglose global', () => {
  const r = fixture(), h = clientHarness(r);
  h.change('Categoría de producto', 'Red propia');
  const productSelect = labelled(h.render(), 'Producto'); assert.ok(nodes(productSelect).some(n => n.type === 'option' && n.props.children === 'Red propia'));
  h.change('Producto', 'Red propia'); h.click('Ver contratos de SYNTHETIC A · a');
  h.click('Ordenar clientes y contratos por Margen %');
  const html = table(h.html(), 'Clientes y contratos · ámbito visible');
  assert.equal((html.match(/<th\b/g) ?? []).length, 7); assert.match(html, /Nº high/); assert.doesNotMatch(html, /hidden-cloud|Google Workspace/);
  assert.ok(html.indexOf('Nº high') < html.indexOf('Nº low'));
  assert.doesNotMatch(html, /Ver las líneas de factura que suman este ingreso|Ver de qué facturas de proveedor sale este coste/);
  assert.match(html, /Subtotal ámbito visible · 2 clientes · 3 contratos/);
  h.change('Margen', 'low'); assert.doesNotMatch(table(h.html(), 'Clientes y contratos · ámbito visible'), /SYNTHETIC B/);
});

test('PR23 nulos no son cero y provisionales incluyen estimados sin cambiar bases raw', () => {
  const r = fixture(); r.clients = [{ clientCode: 'p', clientName: 'SYNTHETIC P', contracts: [contract('pending', 100, 0, { pendingCost: true }), contract('null', 100, null), contract('estimated', 100.004, 40.004, { income: 100, estimatedCost: 5, status: 'ESTIMADO' })] }];
  const h = productHarness(r); h.click('Ver contratos de SYNTHETIC P · p');
  const rows = bodyRows(table(h.html(), 'Clientes y contratos · Red propia'));
  for (const code of ['pending', 'null']) { const row = rows.find(row => row.includes(`Nº ${code}`))!; const cells = row.match(/<td\b[^>]*>[\s\S]*?<\/td>/g)!; for (const cell of cells.slice(4)) assert.match(cell, /—/); }
  assert.match(rows.find(row => row.includes('Nº estimated'))!, /55,00 €/); assert.match(rows.find(row => row.includes('Nº estimated'))!, /Provisional/);
  assert.equal(rowTotals(r.clients[0].contracts[2], 'real').marginPct, 55);
  assert.equal(selectionTotals(r.clients[0].contracts, 'real').margin, null);
});

test('PR23 modo contratado no fuentes y detalle con céntimos, nulos conservados', () => {
  const r = fixture(); r.mode = 'contratado'; r.clients[0].contracts = [contract('signed', 95.01, 30.02, { margin: 64.99, marginPct: 68.4 }), contract('pending-signed', 95, 0, { pendingCost: true })];
  const h = productHarness(r); h.click('Ver contratos de SYNTHETIC A · a');
  const html = table(h.html(), 'Clientes y contratos · Red propia');
  assert.match(html, /64,99 €/); assert.match(html, /68,4 %/); assert.doesNotMatch(html, /COGENT|Componentes de coste|SYNTHETIC_Cogent_source|Proveedor de coste/);
  assert.match(bodyRows(html).find(r => r.includes('Nº pending-signed'))!, /class="m na">—/);
});

test('PR23 año conserva céntimos canónicos sumados por mes sin recalcular margen anual raw', () => {
  const r = fixture(); r.period = '2026-12'; r.clients[0].contracts = [contract('annual-native', 0.02, 0.01, { financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', rawIncome: 0.014, rawCost: 0.004, margin: 0.01, marginPct: 50 })];
  const before = JSON.stringify(r); frozen(r);
  const h = productHarness(r); h.click('Ver contratos de SYNTHETIC A · a');
  const row = bodyRows(table(h.html(), 'Clientes y contratos · Red propia')).find(row => row.includes('Nº annual-native'))!;
  assert.match(row, /0,02 €/); assert.match(row, /0,01 €/); assert.match(row, /50,0 %/);
  assert.equal(selectionTotals(r.clients[0].contracts, 'real').margin, 0.01); assert.equal(JSON.stringify(r), before);
});

test('PR23 CSS scoped de siete columnas sin mínimos de escritorio ni campos ocultos', () => {
  const css = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/contract-table.css'), 'utf8');
  assert.match(css, /\.io-ui table\.contract-table\{table-layout:fixed;width:100%;min-width:0\}/);
  assert.match(css, /@media \(max-width:760px\)\{\.io-ui table\.contract-table\{min-width:680px\}/);
  assert.doesNotMatch(css.replace('.io-ui .contract-info summary::-webkit-details-marker{display:none}', ''), /display:none|overflow-x:hidden|text-overflow:ellipsis/);
  assert.equal(28 + 22 + 6 + 3 * 11 + 11, 100); assert.equal(26 + 21 + 6 + 3 * 12 + 11, 100);
  const component = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/ContractTable.tsx'), 'utf8');
  assert.doesNotMatch(component, /forecastMargin|fetch\(|process\.env|prisma|rawIncome\s*[-+*/]/);
});
