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
import { contractMbps, contractPresentation, redCostBasis, selectionPresentation, selectionTotals } from '../app/admin/rentabilidad/contract-selection';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';

// Synthetic DTOs and real UI only. No DB, HTTP, browser, credentials or deployment.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
function harness(component: 'ProductContracts' | 'Clientes', props: Row, seed: unknown[] = []) {
  const cache = new Map<string, any>(), states = seed.slice(), refs: any[] = []; let index = 0, refIndex = 0, idIndex = 0;
  const react = { ...React,
    useState(initial: any) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(initial: any) { const i = refIndex++; return refs[i] ?? (refs[i] = { current: initial }); },
    useId() { return `pr23-synthetic-${idIndex++}`; },
    useMemo(fn: () => any) { return fn(); },
    useEffect() {}, // Direct offline render has SSR effect semantics, never transport.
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
        if (name === 'xlsx') return native(name);
        if (name === 'zod' && absolute === path.join(root, 'lib/rentabilidad/red-componentes.ts')) return native(name);
        throw Error(`PR23_UI_UNEXPECTED_IMPORT: ${name}`);
      },
    }, { filename: absolute });
    return module.exports;
  }
  const rent = load('app/admin/rentabilidad/RentabilidadClient.tsx'), helpers = load('app/admin/rentabilidad/ContractTable.tsx');
  const render = () => { index = 0; refIndex = 0; idIndex = 0; return rent[component](props); };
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

const cells = (row: string) => row.match(/<td\b[^>]*>[\s\S]*?<\/td>/g)!;
function reviewFixture(contracts: Row[], extraClient: Row = {}): Report {
  const r = fixture(); r.clients = [{ clientCode: 'review', clientName: 'SYNTHETIC REVIEW', contracts, ...extraClient }]; return r;
}
function expandedReview(r: Report, component: 'product' | 'client') {
  const h = component === 'product' ? productHarness(r) : clientHarness(r, { prod: 'Red propia', n: 0 });
  h.click('Ver contratos de SYNTHETIC REVIEW · review');
  return { h, rows: bodyRows(table(h.html(), component === 'product' ? 'Clientes y contratos · Red propia' : 'Clientes y contratos · ámbito visible')) };
}

test('PR23 revisión 5749: ingreso visible cero, coste 22,97 canónico y porcentaje neutro sin residuo raw', () => {
  const k = contract('5749', 0, 9.02, { rawIncome: -0.004, estimatedCost: 13.95, redCostBasis: 'ALLOCATED', redAccess: true, pendingCost: true });
  const t = contractPresentation(k, 'real');
  assert.equal(t.cost, 22.97); assert.equal(t.margin, rowTotals(k, 'real').margin); assert.equal(t.marginPct, null); assert.equal(t.noIncome, true);
  assert.notEqual(rowTotals(k, 'real').marginPct, null, 'guardia local, no cambiar el modelo global');
  for (const component of ['product', 'client'] as const) {
    const r = reviewFixture([k]); const before = JSON.stringify(r); frozen(r);
    const { rows } = expandedReview(r, component), row = rows.find(row => row.includes('Nº 5749'))!;
    assert.match(cells(row)[3], /0,00 €.*sin ingreso en el mes/); assert.match(cells(row)[4], /22,97 €/);
    assert.match(cells(row)[6], /class="m na">—/); assert.doesNotMatch(cells(row)[6], /\d.*%/);
    assert.match(cells(rows[0])[6], /class="m na">—/); assert.equal(JSON.stringify(r), before);
  }
});

test('PR23 revisión VALIDATED_ZERO vence pending legacy: coste 0 y margen 100 con base raw', () => {
  const k = contract('zero-approved', 100, 0, { rawIncome: 100.004, pendingCost: true, redCostBasis: 'VALIDATED_ZERO', redAccess: false, costSources: [] });
  const t = contractPresentation(k, 'real'); assert.equal(t.cost, 0); assert.equal(t.margin, 100); assert.equal(t.marginPct, 100); assert.equal(t.displayedCost, 0);
  assert.equal(selectionPresentation([k], 'real').marginPct, 100); assert.equal(rowTotals(k, 'real').margin, null);
  assert.equal(contractPresentation({ ...k, income: 0, rawIncome: -0.004 }, 'real').marginPct, null);
  for (const component of ['product', 'client'] as const) {
    const { rows } = expandedReview(reviewFixture([k]), component), row = rows.find(row => row.includes('Nº zero-approved'))!;
    assert.match(cells(row)[4], /0,00 €/); assert.match(cells(row)[5], /100,00 €/); assert.match(cells(row)[6], /class="m good">100,0 %/);
    assert.doesNotMatch(row, /coste pendiente|sin matriz/);
  }
});

test('PR23 revisión mixto: margen suma sólo ALLOCATED, ingreso total incluye NO_MATRIX y coste de cuadre conserva valor', () => {
  const known = contract('known-review', 100, 40, { rawIncome: 100.004, redCostBasis: 'ALLOCATED', redAccess: true });
  const missing = contract('dynamic-new-tariff', 900, 7, { tariff: 'Nueva tarifa futura', redCostBasis: 'NO_MATRIX', redAccess: false });
  const r = reviewFixture([known, missing]); const before = JSON.stringify(r); frozen(r);
  const t = selectionPresentation(r.clients[0].contracts, 'real');
  assert.equal(t.income, 1000); assert.equal(t.cost, 47); assert.equal(t.margin, 60); assert.equal(t.marginPct, 60); assert.equal(t.marginBasis, 100.004);
  assert.equal(t.missingMatrix, 1); assert.equal(t.knownContracts, 1); assert.equal(selectionTotals(r.clients[0].contracts, 'real').margin, 953);
  for (const component of ['product', 'client'] as const) {
    const { rows } = expandedReview(r, component), parent = rows[0], row = rows.find(row => row.includes('Nº dynamic-new-tariff'))!;
    assert.match(cells(parent)[3], /1\.000 €/); assert.match(cells(parent)[4], /47 €/); assert.match(cells(parent)[5], /60 €.*parcial: 1 contratos sin matriz/); assert.match(cells(parent)[6], /60,0 %/);
    assert.match(cells(row)[4], /class="contract-no-matrix">sin matriz/); assert.doesNotMatch(cells(row)[4], /7,00 €|0,00 €/);
    assert.match(cells(row)[5], /—/); assert.match(cells(row)[6], /class="m na">—/); assert.match(cells(row)[2], /—/);
  }
  assert.equal(JSON.stringify(r), before);
});

test('PR23 revisión todos sin matriz: margen parcial 0 €, porcentaje — y nunca 100 %', () => {
  const contracts = [contract('missing-a', 100, 0, { redCostBasis: 'NO_MATRIX', redAccess: false }), contract('missing-b', 500, 0, { redCostBasis: 'NO_MATRIX', redAccess: false })];
  const t = selectionPresentation(contracts, 'real'); assert.equal(t.income, 600); assert.equal(t.cost, 0); assert.equal(t.margin, 0); assert.equal(t.marginPct, null); assert.equal(t.marginBasis, 0);
  for (const component of ['product', 'client'] as const) {
    const { rows } = expandedReview(reviewFixture(contracts), component);
    assert.match(cells(rows[0])[4], /sin matriz/); assert.match(cells(rows[0])[5], /0 €.*parcial: 2 contratos sin matriz/); assert.match(cells(rows[0])[6], /class="m na">—/);
    assert.match(rows.at(-1)!, /0,00 €.*parcial: 2 contratos sin matriz/); assert.doesNotMatch(rows.join(''), /100,0 %/);
  }
});

test('PR23 revisión pendiente explícito y legacy sin fragmentos no producen falsos cero ni 100', () => {
  const pending = contract('pending-review', 100, 0, { redCostBasis: 'PENDING', costSources: [] });
  const legacy = { ...pending, redCostBasis: undefined };
  assert.equal(redCostBasis(legacy, 'real'), 'PENDING'); assert.equal(contractPresentation(legacy, 'real').displayedCost, null); assert.equal(contractPresentation(legacy, 'real').marginPct, null);
  const fragment = contract('finite-component', 100, 0); assert.equal(redCostBasis(fragment, 'real'), 'ALLOCATED');
  assert.equal(redCostBasis({ ...fragment, pendingCost: true }, 'real'), 'PENDING');
  const native = { ...pending, redCostBasis: undefined, financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', pendingCost: true, margin: 100, marginPct: 100 };
  assert.equal(contractPresentation(native, 'real').displayedCost, 0, 'no ocultar el cero nativo anual');
  for (const component of ['product', 'client'] as const) {
    const { rows } = expandedReview(reviewFixture([pending]), component), row = rows.find(row => row.includes('Nº pending-review'))!;
    assert.match(cells(row)[4], /—.*coste pendiente/); assert.match(cells(row)[5], /—/); assert.match(cells(row)[6], /class="m na">—/);
    assert.doesNotMatch(rows.join(''), /100,0 %/);
  }
});

test('PR23 revisión Mb sólo acceso: metadata futura, hotspot/PBX/servidor/pool y modo contratado', () => {
  assert.equal(contractMbps(contract('future', 10, 2, { redAccess: true, tariff: 'Tarifa futura' })), 300);
  for (const tariff of ['APHOTSPOT', 'WIFI4EU', 'MANTENIMIENTO/SERVIDORDATA', 'SERVVARIOS', 'PBX', 'POOL IP']) {
    const k = contract('service', 10, 2, { tariff }); assert.equal(contractMbps(k), null); assert.equal(contractMbps({ ...k, redAccess: false }), null);
    const r = reviewFixture([k]); r.mode = 'contratado'; const { rows } = expandedReview(r, 'product'); assert.match(cells(rows.find(row => row.includes('Nº service'))!)[2], /—/);
  }
  assert.equal(contractMbps(contract('legacy-access', 10, 2)), 300);
  assert.equal(contractMbps(contract('cloud', 10, 2, { product: 'Google Workspace', tariff: 'PBX', redAccess: false })), 300, 'scope Red propia');
});

test('PR23 revisión ordenación usa métricas visibles: sin matriz, pendientes e ingreso cero al final en ambas direcciones', () => {
  const h = productHarness(), missing = contract('missing-sort', 900, 9, { redCostBasis: 'NO_MATRIX' }), pending = contract('pending-sort', 100, 0, { redCostBasis: 'PENDING' });
  const residual = contract('zero-income-sort', 0, 23, { rawIncome: -0.004, redCostBasis: 'ALLOCATED' }), known = contract('known-sort', 100, 40, { redCostBasis: 'ALLOCATED' });
  for (const dir of ['asc', 'desc'] as const) {
    assert.equal(h.helpers.sortedContracts([missing, known, pending], 'real', { k: 'c', dir }, (k: Row) => k)[0].contractCode, 'known-sort');
    assert.equal(h.helpers.sortedContracts([missing, residual, pending, known], 'real', { k: 'mp', dir }, (k: Row) => k)[0].contractCode, 'known-sort');
    assert.equal(h.helpers.sortedContracts([missing, known], 'real', { k: 'm', dir }, (k: Row) => k)[1].contractCode, 'missing-sort');
  }
});

test('PR23 revisión proveedor sigue sin margen pese metadata ALLOCATED y cero validado', () => {
  const r = reviewFixture([contract('selected-review', 100, 40, { redCostBasis: 'ALLOCATED', costSources: [source('XOC', 5, 'XOC'), source('Cogent', 35, 'COGENT')] })]);
  const h = productHarness(r); h.change('Proveedor de coste · Red propia', 'XOC'); h.click('Ver contratos de SYNTHETIC REVIEW · review');
  const rows = bodyRows(table(h.html(), 'Clientes y contratos · Red propia'));
  for (const row of rows) { assert.match(cells(row).at(-2)!, /—/); assert.match(cells(row).at(-1)!, /class="m na">—/); }
  assert.match(rows.join(''), /5,00 €/); assert.doesNotMatch(rows.join(''), /60,0 %/);
});

test('PR23 revisión cliente sin filtro aplica Red parcial pero conserva ingreso/coste completo y otros productos', () => {
  const r = reviewFixture([contract('red-known', 100, 40, { redCostBasis: 'ALLOCATED' }), contract('red-missing', 900, 7, { redCostBasis: 'NO_MATRIX' }), contract('other-known', 200, 80, { product: 'Google Workspace' })], { income: 1234, rawIncome: 1234, cost: 127, rawCost: 127 });
  const h = clientHarness(r), rows = bodyRows(table(h.html(), 'Clientes y contratos · ámbito visible'));
  assert.match(cells(rows[0])[3], /1\.234 €/); assert.match(cells(rows[0])[4], /127 €/); assert.match(cells(rows[0])[5], /180 €.*parcial: 1 contratos sin matriz/); assert.match(cells(rows[0])[6], /60,0 %/);
  const other = contract('legacy-other', 0, 10, { product: 'Google Workspace', rawIncome: -0.004, redCostBasis: 'NO_MATRIX' });
  assert.deepEqual(contractPresentation(other, 'real').marginPct, rowTotals(other, 'real').marginPct); assert.equal(redCostBasis(other, 'real'), null);
});

test('PR23 revisión subtotal anual suma margen y base nativos sin recomputar raw, incluso céntimos distintos', () => {
  const contracts = [contract('annual-a', 0.02, 0.01, { financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', rawIncome: 0.014, rawCost: 0.004, margin: 0.01, marginPct: 50 }),
    contract('annual-b', 0.02, 0.01, { financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', rawIncome: 0.014, rawCost: 0.004, margin: 0.01, marginPct: 50 })];
  const t = selectionPresentation(contracts, 'real'); assert.equal(t.income, 0.04); assert.equal(t.cost, 0.02); assert.equal(t.margin, 0.02); assert.equal(t.marginPct, 50); assert.equal(t.marginBasis, 0.04);
});

test('PR23 matrix v4 WIFI4EU: nota pública gris, cero validado y margen 100 sin reglas de tarifa en UI', () => {
  const k = contract('wifi-note', 100, 0, { tariff: 'WIFI4EU', rawIncome: 100.004, pendingCost: true, costSources: [], redCostBasis: 'VALIDATED_ZERO', redAccess: false, redCostNote: 'solo coste de personal' });
  const withoutNote = { ...k, redCostNote: undefined }, r = reviewFixture([k]), before = JSON.stringify(r); frozen(r);
  assert.equal(contractPresentation(k, 'real').redCostNote, 'solo coste de personal');
  assert.equal(contractPresentation(k, 'real').marginPct, 100);
  assert.deepEqual(rowTotals(k, 'real'), rowTotals(withoutNote, 'real'));
  assert.deepEqual(selectionTotals([k], 'real'), selectionTotals([withoutNote], 'real'));
  assert.deepEqual(selectionPresentation([k], 'real'), selectionPresentation([withoutNote], 'real'));
  for (const component of ['product', 'client'] as const) {
    const { rows } = expandedReview(r, component), row = rows.find(row => row.includes('Nº wifi-note'))!;
    assert.match(cells(row)[4], /class="contract-money">0,00 €<\/span><span class="contract-red-cost-note">solo coste de personal<\/span>/);
    assert.match(cells(row)[5], /100,00 €/); assert.match(cells(row)[6], /class="m good">100,0 %/);
    assert.match(cells(rows[0])[5], /100 €/); assert.match(cells(rows[0])[6], /100,0 %/); assert.match(cells(row)[2], /—/);
    assert.doesNotMatch(row, /coste pendiente|sin matriz|Provisional/);
  }
  const unaccredited = { ...k, redCostBasis: undefined, redCostNote: undefined };
  assert.equal(contractPresentation(unaccredited, 'real').costBasis, 'PENDING');
  assert.equal(contractPresentation(unaccredited, 'real').redCostNote, null);
  assert.equal(JSON.stringify(r), before);
});

test('PR23 matrix v4 mantenimiento servidor/data: pendiente revisar con sin matriz y margen cliente conocido parcial', () => {
  const contracts = [contract('note-known', 100, 40, { redCostBasis: 'ALLOCATED', redAccess: true }),
    ...['MANTENIMIENTO SERVIDOR', 'MANTENIMIENTO DATA'].map((tariff, i) => contract(`maint-note-${i}`, 450, 7, { tariff, redCostBasis: 'NO_MATRIX', redAccess: false, redCostNote: 'pendiente revisar' }))];
  const r = reviewFixture(contracts, { income: 1234, rawIncome: 1234, cost: 54, rawCost: 54 }), before = JSON.stringify(r); frozen(r);
  const withoutNotes = contracts.map(k => ({ ...k, redCostNote: undefined }));
  assert.deepEqual(selectionTotals(contracts, 'real'), selectionTotals(withoutNotes, 'real'));
  assert.deepEqual(selectionPresentation(contracts, 'real'), selectionPresentation(withoutNotes, 'real'));
  for (const component of ['product', 'client'] as const) {
    const { rows } = expandedReview(r, component);
    assert.match(cells(rows[0])[5], /60 €.*parcial: 2 contratos sin matriz/); assert.match(cells(rows[0])[6], /60,0 %/);
    for (const i of [0, 1]) {
      const row = rows.find(row => row.includes(`Nº maint-note-${i}`))!;
      assert.match(cells(row)[4], /class="contract-no-matrix">sin matriz<\/span><span class="contract-red-cost-note">pendiente revisar<\/span>/);
      assert.doesNotMatch(cells(row)[4], /7,00 €|0,00 €/); assert.match(cells(row)[2], /—/);
      assert.match(cells(row)[5], /—/); assert.match(cells(row)[6], /class="m na">—/);
    }
  }
  const h = clientHarness(r); h.click('Ver contratos de SYNTHETIC REVIEW · review');
  const parent = bodyRows(table(h.html(), 'Clientes y contratos · ámbito visible'))[0];
  assert.match(cells(parent)[3], /1\.234 €/); assert.match(cells(parent)[4], /54 €/);
  assert.match(cells(parent)[5], /60 €.*parcial: 2 contratos sin matriz/); assert.match(cells(parent)[6], /60,0 %/);
  assert.equal(JSON.stringify(r), before);
});

test('PR23 redCostNote opcional: sólo texto React sanitizado, sin HTML, inferencias ni efectos en margen', () => {
  const k = contract('escaped-note', 100, 40, { redCostBasis: 'ALLOCATED', redCostNote: ' \u0000\tpendiente\n revisar\u202e <img src=x onerror="bad()"> & <b>texto</b>\u2066 ' });
  const clean = 'pendiente revisar <img src=x onerror="bad()"> & <b>texto</b>';
  assert.equal(contractPresentation(k, 'real').redCostNote, clean);
  for (const note of [undefined, null, 0, true, {}, [], ' \u0000\n\u202e ']) assert.equal(contractPresentation({ ...k, redCostNote: note }, 'real').redCostNote, null);
  assert.equal(contractPresentation(k, 'contratado').redCostNote, null);
  assert.equal(contractPresentation({ ...k, product: 'Google Workspace' }, 'real').redCostNote, null);
  for (const component of ['product', 'client'] as const) {
    const { rows } = expandedReview(reviewFixture([k]), component), row = rows.find(row => row.includes('Nº escaped-note'))!;
    assert.match(cells(row)[4], /class="contract-red-cost-note">pendiente revisar &lt;img src=x onerror=&quot;bad\(\)&quot;&gt; &amp; &lt;b&gt;texto&lt;\/b&gt;<\/span>/);
    assert.doesNotMatch(cells(row)[4], /<img|<b>|\u0000|\u202e|\u2066/);
    assert.match(cells(row)[5], /60,00 €/); assert.match(cells(row)[6], /60,0 %/);
    const absent = expandedReview(reviewFixture([{ ...k, redCostNote: undefined }]), component).rows;
    assert.doesNotMatch(absent.join(''), /contract-red-cost-note/);
  }
  const css = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/contract-table.css'), 'utf8');
  assert.match(css, /\.io-ui \.contract-table \.contract-red-cost-note\{display:block;font-size:10px;line-height:1\.25;color:var\(--muted\);font-weight:400;white-space:normal;overflow-wrap:anywhere\}/);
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

test('PR23 revisión: subtotal de clientes separados comparte margen y base parcial conocida', () => {
  const r = fixture(); r.clients = [
    {clientCode:'known',clientName:'SYNTHETIC KNOWN',contracts:[contract('known-separate',100,40,{redCostBasis:'ALLOCATED'})]},
    {clientCode:'pending',clientName:'SYNTHETIC PENDING',contracts:[contract('pending-separate',200,0,{redCostBasis:'PENDING',pendingCost:true,costSources:[]})]},
  ];
  const before = JSON.stringify(r); frozen(r);
  const client = clientHarness(r,{prod:'Red propia',n:0});
  const subtotal = bodyRows(table(client.html(),'Clientes y contratos · ámbito visible')).at(-1)!;
  assert.match(cells(subtotal)[3],/60,00 €/);assert.match(cells(subtotal)[4],/60,0 %/);assert.match(subtotal,/parcial/);
  const product = bodyRows(table(productHarness(r).html(),'Clientes y contratos · Red propia')).at(-1)!;
  assert.match(product,/60,00 €/);assert.match(product,/60,0 %/);assert.equal(JSON.stringify(r),before);
});


test('PR23 censo: siete pendientes visibles en tablas de producto y cliente; aviso cero superpuesto sin gate', () => {
  const codes = ['310', '311', '5816', '5841', '5843', '5905', '5907'];
  const contracts = codes.map((code, i) => contract(code, i ? 10 : 0, 2, { redCensusPending: true,
    redCensusNoIncome: i === 0, redCensusDecision: 'PR23-v4-censo-20261209-1118', redCostBasis: 'ALLOCATED' }));
  for (const component of ['product', 'client'] as const) {
    const r = reviewFixture(contracts), original = JSON.stringify(r), { rows } = expandedReview(r, component);
    for (const code of codes) assert.match(rows.find(row => row.includes(`Nº ${code}`))!, /por verificar en ISP/);
    assert.match(rows.find(row => row.includes('Nº 310'))!, /sin ingreso en el mes/);
    assert.equal(rows.filter(row => row.includes('por verificar en ISP')).length, 7);
    assert.equal(JSON.stringify(r), original);
  }
});
