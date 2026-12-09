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
import { categoryOptions, costSources, NO_CATEGORY, productCategory, productClients, selectionTotals, simulatorContractIndices, simulatorSelectionTotals, sourceTotal, unallocatedSources, visibleContracts } from '../app/admin/rentabilidad/contract-selection';
import { rowTotals } from '../app/admin/rentabilidad/io-model';
import { calcular, estadoBase, porcentajeContrato, type Dataset } from '../lib/subida-precios/calc';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';

// Offline, synthetic DTOs only. No DB, env, HTTP, browser or session.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
function ui(states: unknown[] = []) {
  const cache = new Map<string, any>(); let stateIndex = 0;
  const react = { ...React, useState(initial: unknown) { const i = stateIndex++; return React.useState(i < states.length ? states[i] : initial); } };
  function load(file: string): any {
    const absolute = path.resolve(root, file); if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const expose = absolute.endsWith('/RentabilidadClient.tsx') ? '\nexports.Productos=Productos; exports.Clientes=Clientes; exports.ProductContracts=ProductContracts; exports.ContractSources=ContractSources;'
      : absolute.endsWith('/SubidaClient.tsx') ? '\nexports.Clientes=Clientes;' : '';
    const text = fs.readFileSync(absolute, 'utf8') + expose;
    const compiled = ts.transpileModule(text, { fileName: absolute, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    vm.runInNewContext(compiled.outputText, { module, exports: module.exports, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
      fetch: () => { throw Error('OFFLINE_NO_HTTP'); }, require(name: string) {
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
  return { rent: load('app/admin/rentabilidad/RentabilidadClient.tsx'), subida: load('app/admin/subida-precios/SubidaClient.tsx') };
}
const noop = () => {};
const source = (provider = 'Cogent', amount: number | null = 40, extra: Row = {}) => ({ source: 'factura:cogent:linea:0', provider, amount, status: 'REAL', ...extra });
const contract = (contractCode = 'red-1', product = 'Red propia', extra: Row = {}): Row => ({ contractCode, product, tariff: 'TARIFA EXPLÍCITA', provider: 'Operador contrato distinto', speedMbps: 300,
  income: 100, rawIncome: 100, cost: 40, rawCost: 40, estimatedCost: 0, contractedIncome: 95, costSources: [source()], ...extra });
function report(): Report {
  const contracts = [contract(), contract('cloud-hidden', 'Google Workspace', { income: 900, rawIncome: 900, cost: 300, rawCost: 300, costSources: [source('Google', 300, { source: 'google-1' })] })];
  return { period: '2026-11', mode: 'real', products: [{ product: 'Red propia', income: 100, cost: 50, estimatedCost: 0, contracts: 1, sources: [source('Cogent', 50)] }],
    clients: [{ clientCode: 'c1', clientName: 'Homónimo', income: 1000, rawIncome: 1000, cost: 340, rawCost: 340, estimatedCost: 0, contracts }], monthly: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], snapshots: [], notices: [] };
}
function frozen<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); } return value; }

test('selección única por producto/categoría sin fuzzy, DECT ni cambios canónicos', () => {
  const r = frozen(report()), before = JSON.stringify(r);
  assert.deepEqual(visibleContracts(r.clients[0].contracts, { product: 'Red propia' }).map(x => x.index), [0]);
  assert.deepEqual(visibleContracts(r.clients[0].contracts, { category: 'INTERNET' }).map(x => x.index), [0]);
  assert.equal(productCategory('DECT Fibra Cogent'), NO_CATEGORY);
  assert.equal(productCategory('Red propia', [{ nombre: 'Red propia', categoria: 'HOSTING' }]), 'HOSTING');
  assert.equal(productCategory('Desconocido', [{ nombre: 'Desconocido', categoria: 'Categoría inventada' }]), NO_CATEGORY);
  const dect = contract('dect', 'Servicios IO sin coste de proveedor', { tariff: 'DECT RED PROPIA' });
  assert.equal(visibleContracts([dect], { category: 'INTERNET' }).length, 0);
  assert.deepEqual(categoryOptions(['Red propia', 'Adamo', 'Zoom']), ['COMUNICACIONES UNIFICADAS', 'INTERNET', 'Red propia']);
  assert.equal(JSON.stringify(r), before);
});

test('subtotales usan rowTotals: nulos, estimados negativos, abonos y base raw', () => {
  const a = contract('a', 'Red propia', { income: 99.99, rawIncome: 100.004, cost: 40, rawCost: 40.004, estimatedCost: 5 });
  const b = contract('b', 'Red propia', { income: -10, rawIncome: -10, cost: -4, rawCost: -4 });
  const totals = selectionTotals([a, b], 'real');
  assert.equal(totals.income, 89.99); assert.equal(totals.cost, 41); assert.equal(totals.margin, 49);
  assert.equal(selectionTotals([a, contract('null', 'Red propia', { cost: null, rawCost: null })], 'real').cost, null);
  assert.equal(selectionTotals([contract('pending', 'Red propia', { cost: 0, rawCost: 0, pendingCost: true })], 'real').margin, null);
  assert.equal(selectionTotals([contract('negative', 'Red propia', { estimatedCost: -2 })], 'real').estimated, true);
  const signed = contract('signed', 'Red propia', { income: 95, cost: 30, margin: 65, marginPct: 68.42, status: 'CONTRATADO' });
  assert.deepEqual(selectionTotals([signed], 'contratado'), { ...rowTotals(signed, 'contratado'), quality: null });
  assert.equal(selectionTotals([signed, { ...signed, pendingCost: true }], 'contratado').margin, null);
});

test('proveedor de coste no es proveedor de contrato; componente opcional y legacy coexisten', () => {
  const r = report(); r.clients[0].contracts[0].costSources.push(source('XOC', 10, { source: 'xoc', component: 'XOC', status: 'ESTIMADO' }));
  r.clients.push({ ...r.clients[0], clientCode: 'c2', contracts: [contract('red-2')] });
  const before = JSON.stringify(r); frozen(r);
  const selected = productClients(r, 'Red propia', 'real', 'Cogent');
  assert.deepEqual(selected.map(c => c.code), ['c1', 'c2']);
  assert.ok(selected.every(c => c.contracts.length === 1));
  assert.equal(productClients(r, 'Red propia', 'real', 'Operador contrato distinto').length, 0);
  assert.equal(costSources(r.clients[0].contracts[0], 'XOC')[0].component, 'XOC');
  assert.equal(sourceTotal(selected[0].sources), 40);
  assert.equal(productClients(r, 'Red propia', 'contratado', 'inexistente').length, 2);
  assert.equal(JSON.stringify(r), before);
});

test('sin repartir = fuentes menos asignado, nulos y abonos sin clamp ni doble imputación', () => {
  const product = { sources: [source('Cogent', 100), source('XOC', 20, { source: 'xoc', status: 'ESTIMADO', component: 'XOC' }), source('RIPE', -12, { source: 'abono', component: 'RIPE' }), source('Templus', null, { source: 'null' })] };
  const contracts = [contract('a', 'Red propia', { costSources: [source('Cogent', 70, { component: 'COGENT' }), source('RIPE', -5, { source: 'abono', component: 'RIPE' })] })];
  const before = JSON.stringify([product, contracts]); frozen(product); frozen(contracts);
  assert.deepEqual(unallocatedSources(product, contracts).map(x => x.residual), [30, 20, -7, null]);
  assert.equal(unallocatedSources(product, contracts, 'Cogent')[0].allocated, 70);
  assert.equal(unallocatedSources({ sources: [source('P', 10, { source: undefined })] }, [])[0].residual, null);
  assert.equal(unallocatedSources({ sources: [source('P', 10)] }, [contract('a', 'Red propia', { costSources: [source('P', null)] })])[0].residual, null);
  assert.equal(JSON.stringify([product, contracts]), before);
});

test('SSR producto conserva homónimos, >15 clientes y expansión sólo de producto', () => {
  const r = report(); r.clients = Array.from({ length: 18 }, (_, i) => ({ ...r.clients[0], clientCode: `c${i}`, contracts: [contract(`red-${i}`), contract(`cloud-hidden-${i}`, 'Zoom')] }));
  const { rent } = ui(['', new Set(['c0', 'c17'])]); frozen(r);
  const html = renderToStaticMarkup(<rent.ProductContracts report={r} product={r.products[0]} mode="real" />);
  assert.match(html, /Código c0/); assert.match(html, /Código c17/); assert.match(html, /red-17/); assert.doesNotMatch(html, /cloud-hidden/);
  assert.match(html, /18 clientes/); assert.match(html, /300/); assert.match(html, /Cuota mensual/); assert.match(html, /Costes sin repartir/);
});

test('SSR proveedor seleccionado muestra coste parcial y no margen completo; firmado sin componentes', () => {
  const r = report(); r.clients[0].contracts[0].costSources[0].component = 'COGENT';
  const partialUi = ui(['Cogent', new Set(['c1'])]).rent;
  const partial = renderToStaticMarkup(<partialUi.ProductContracts report={r} product={r.products[0]} mode="real" />);
  assert.match(partial, /Coste parcial seleccionado/); assert.match(partial, /Margen oculto/); assert.match(partial, /COGENT/); assert.doesNotMatch(partial, /cloud-hidden/);
  const signedUi = ui(['', new Set(['c1'])]).rent;
  const signed = renderToStaticMarkup(<signedUi.ProductContracts report={r} product={r.products[0]} mode="contratado" />);
  assert.doesNotMatch(signed, /COGENT|Proveedor de coste|Coste por componente|Costes sin repartir/);
});

test('SSR clientes filtra expansión, subtotales y desactiva desglose global bajo filtro', () => {
  const r = report(), before = JSON.stringify(r); frozen(r);
  const { rent } = ui(['', '', 'Red propia', '', '', 0, { k: 'i', dir: 'desc' }, new Set(['c1'])]);
  const html = renderToStaticMarkup(<rent.Clientes report={r} mode="real" preset={{ prod: 'Red propia', n: 0 }} abrir={noop} />);
  assert.match(html, /red-1/); assert.doesNotMatch(html, /cloud-hidden/); assert.match(html, /Subtotal ámbito visible/); assert.match(html, /1 contratos/);
  assert.doesNotMatch(html, /Ver las líneas de factura que suman este ingreso|Ver de qué facturas de proveedor sale este coste/);
  assert.equal(JSON.stringify(r), before);
});

test('SSR categoría sola y fuentes de componentes conservan nulos/estimados/legacy', () => {
  const r = report();
  const categoryUi = ui(['', '', '', '', 'INTERNET', 0, { k: 'i', dir: 'desc' }, new Set(['c1'])]).rent;
  const html = renderToStaticMarkup(<categoryUi.Clientes report={r} mode="real" preset={{ n: 0 }} abrir={noop} />);
  assert.match(html, /red-1/); assert.doesNotMatch(html, /cloud-hidden/);
  const k = contract(); k.costSources = [
    source('Templus', 20, { component: 'TEMPLUS', method: 'red componentes TEMPLUS' }),
    source('XOC', 10, { component: 'XOC', status: 'ESTIMADO' }),
    source('Cogent', null, { component: 'COGENT', status: 'PENDIENTE' }),
    source('RIPE', -5, { component: 'RIPE' }), source('DE-CIX legacy', 2),
  ];
  const sourcesUi = ui().rent;
  const sourcesHtml = renderToStaticMarkup(<sourcesUi.ContractSources contract={frozen(k)} />);
  for (const label of ['TEMPLUS', 'XOC', 'COGENT', 'RIPE', 'ESTIMADO', 'PENDIENTE', 'DE-CIX legacy', 'reparto analítico del componente']) assert.ok(sourcesHtml.includes(label), label);
});

function dataset(): Dataset {
  return { grupos: [{ nombre: 'Zoom', categoria: 'COMUNICACIONES UNIFICADAS', fijoCoste: false, sinPrecio: false, propuesta: 10 }, { nombre: 'Red propia', categoria: 'INTERNET', fijoCoste: true, sinPrecio: false, propuesta: 5 }],
    clientes: [{ id: 'client-1', nombre: 'Homónimo', cif: null, tipo: 'E', tipoOrigen: 'CRM' }, { id: 'client-2', nombre: 'Homónimo', cif: null, tipo: 'E', tipoOrigen: 'CRM' }],
    contratos: [
      { clave: 'hidden-override', cliente: 0, grupo: 0, codigo: 'hidden-code', tarifa: 'Zoom', periodicidad: 'A', ingreso: 1000, coste: 300, costeEstimado: 0 },
      { clave: 'visible-override', cliente: 0, grupo: 1, codigo: 'visible-code', tarifa: 'DECT stays product', periodicidad: 'M', ingreso: 100, coste: 40, costeEstimado: 10 },
      { clave: 'second-visible', cliente: 1, grupo: 1, codigo: 'visible-second', tarifa: 'Radio', periodicidad: 'T', ingreso: 200, coste: 80, costeEstimado: 0 },
    ] };
}

test('simulador conserva índices y overrides del dataset completo, reglas y riesgo de bajas', () => {
  const ds = dataset(), st = estadoBase(ds); st.cli['client-1'] = 7; st.con['hidden-override'] = 20; st.con['visible-override'] = 11; st.churnE = 10;
  const res = calcular(ds, st), before = JSON.stringify([ds, st, res]); frozen(ds); frozen(st); frozen(res);
  const indices = simulatorContractIndices(ds, [0, 1], { product: 'Red propia', category: 'INTERNET' });
  assert.deepEqual(indices, [1]); assert.equal(res.con[indices[0]].p, 11);
  const t = simulatorSelectionTotals(ds, res, indices);
  assert.equal(t.i0, 100); assert.equal(t.c0, 40); assert.equal(t.i1, res.con[1].iE); assert.equal(t.c1, res.con[1].cE); assert.equal(t.dI, 11);
  assert.deepEqual(simulatorSelectionTotals(ds, res, [0, 1]), res.cli[0]);
  assert.equal(porcentajeContrato(st, ds.grupos[1], ds.clientes[0], ds.contratos[1]).origen, 'CONTRATO');
  assert.equal(res.con[0].p, 20); assert.equal(JSON.stringify([ds, st, res]), before);
});

test('SSR simulador aplica el ámbito guardable antes de ks.map y conserva ajustes excluidos', () => {
  const ds = dataset(), st = estadoBase(ds), porCli = new Map([[0, [0, 1]], [1, [2]]]);
  st.scope = { version: 1, product: 'Red propia', category: 'INTERNET' };
  st.con['hidden-override'] = 20;
  const res = calcular(ds, st);
  const before = JSON.stringify([ds, st, res]); frozen(ds); frozen(st); frozen(res);
  const { subida } = ui(['', '', '', { k: 'i0', dir: 'desc' }, 0, new Set([0, 1])]);
  const html = renderToStaticMarkup(<subida.Clientes ds={{ ...ds, meta: {} }} st={st} res={res} porCli={porCli} q="" setQ={noop} setDs={noop} set={noop} onMsg={noop} onError={noop} />);
  assert.match(html, /visible-code/); assert.match(html, /visible-second/); assert.doesNotMatch(html, /hidden-code|Subida contrato hidden-code/);
  assert.match(html, /Subida contrato visible-code/); assert.match(html, /Subtotal ámbito visible/); assert.match(html, /2 contratos/);
  assert.match(html, /solo a los contratos del ámbito de simulación/); assert.match(html, /client-1/); assert.match(html, /client-2/);
  assert.equal(res.con[0].p, 0); assert.equal(res.con[0].dI, 0); assert.equal(st.con['hidden-override'], 20);
  assert.equal(JSON.stringify([ds, st, res]), before);
});

test('SSR simulador categoría sola conserva subtotal y contratos de producto distinto ocultos', () => {
  const ds = dataset(), st = estadoBase(ds), porCli = new Map([[0, [0, 1]], [1, [2]]]);
  st.scope = { version: 1, category: 'INTERNET' };
  const res = calcular(ds, st);
  const { subida } = ui(['', '', '', { k: 'i0', dir: 'desc' }, 0, new Set([0, 1])]);
  const html = renderToStaticMarkup(<subida.Clientes ds={{ ...ds, meta: {} }} st={st} res={res} porCli={porCli} q="" setQ={noop} setDs={noop} set={noop} onMsg={noop} onError={noop} />);
  assert.match(html, /visible-code/); assert.match(html, /visible-second/); assert.doesNotMatch(html, /hidden-code/); assert.match(html, /2 contratos/);
});

test('TSX de los cuatro archivos compila y mantiene alcance de APIs/cálculos', () => {
  for (const file of ['app/admin/rentabilidad/RentabilidadClient.tsx', 'app/admin/rentabilidad/contract-selection.ts', 'app/admin/subida-precios/SubidaClient.tsx', 'scripts/test-rentabilidad-pr22-contract-selection.tsx']) {
    const result = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { fileName: file, reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } });
    assert.equal(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, file);
  }
  const subida = fs.readFileSync(path.join(root, 'app/admin/subida-precios/SubidaClient.tsx'), 'utf8');
  assert.match(subida, /calcular\(ds, st\)/); assert.match(subida, /res\.con\[ki\]/); assert.match(subida, /st\.con\[kk\.clave\]/);
  assert.doesNotMatch(subida, /calcular\([^,]*filter/);
});
