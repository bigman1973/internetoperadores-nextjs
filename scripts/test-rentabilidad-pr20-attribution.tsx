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
import { productCostAttribution, hasProportionalCost, serviceDomains, contractCostInDraxtonGroup, clientCostInDraxtonGroup, PROPORTIONAL_COST_LABEL } from '../app/admin/rentabilidad/product-cost-attribution';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';

// Pure synthetic evidence and native SSR components. No HTTP/DB/env/session access.
// The exported loader is also suitable for authorised LOCAL offline real-DTO captures.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
export function loadAttributionUi(openClientCodes: string[] = []) {
  const cache = new Map<string, any>();
  const react = { ...React, useState(initial: any) {
    return React.useState(Object.prototype.toString.call(initial) === '[object Set]' ? new Set(openClientCodes) : initial);
  } };
  function load(file: string): any {
    const absolute = path.resolve(root, file);
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const text = fs.readFileSync(absolute, 'utf8') + (absolute.endsWith('/RentabilidadClient.tsx') ? '\nexports.Productos=Productos; exports.Clientes=Clientes;' : '');
    const code = ts.transpileModule(text, { fileName: absolute, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
      window: { location: { hash: '', pathname: '/admin/rentabilidad', search: '' }, addEventListener() {}, removeEventListener() {}, history: { replaceState() {} } },
      fetch: () => { throw Error('OFFLINE_NO_HTTP'); }, require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'next/dynamic') return { __esModule: true, default: () => () => null };
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: '' };
        const candidate = name.startsWith('@/') ? path.join(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const target = [candidate, candidate + '.ts', candidate + '.tsx'].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
          assert.ok(target, name); return load(target);
        }
        return native(name);
      },
    }, { filename: absolute });
    return module.exports;
  }
  return { client: load('app/admin/rentabilidad/RentabilidadClient.tsx'), detail: load('app/admin/rentabilidad/ProductCostAttribution.tsx'), kit: load('components/io-ui/kit.tsx') };
}
const ui = loadAttributionUi(['c1', 'c2']);
const source = (amount = 80, description = 'Google Workspace dominio alpha.example, 8 licencias', source = 'factura:synthetic-1:linea:0') => ({ source, amount, description, status: 'REAL', provider: 'Google', periodBasis: 'INVOICE_MONTH' });
const contract = (code = 'k1', description = 'Workspace alpha.example', cost = 80) => ({ contractCode: code, product: 'Google Workspace', description, tariff: 'BUZON GOOGLE', cost, rawCost: cost, estimatedCost: 0, income: 100, rawIncome: 100, costSources: [] });
const client = (code = 'c1', contracts: Row[] = [contract()]) => ({ clientCode: code, clientName: `Synthetic ${code}`, contracts, income: 100, cost: 80, estimatedCost: 0 });
function report(sources: Row[] = [source()], clients: Row[] = [client()]): Report {
  return { period: '2026-11', mode: 'real', products: [{ product: 'Google Workspace', cost: sources.reduce((s, r) => s + r.amount, 0), estimatedCost: 0, income: 100, contracts: clients.flatMap(c => c.contracts).length, pending: false, sources }], clients,
    monthly: [], summary: { month: { income: 100, cost: 80, estimatedCost: 0 }, ytd: {} }, comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], snapshots: [], notices: [] };
}
const attribution = (r: Report, name = 'Google Workspace') => productCostAttribution(r, name)!;
const details = (r: Report, name = 'Google Workspace') => renderToStaticMarkup(<table><tbody><ui.detail.default attribution={attribution(r, name)} /></tbody></table>);
const products = (r: Report, name = 'Google Workspace') => renderToStaticMarkup(<ui.client.Productos report={r} mode={r.mode} months={['2026-11']} mi={10} openProd={name} setOpenProd={() => {}} showClients={() => {}} abrir={() => {}} />);
const clients = (r: Report) => renderToStaticMarkup(<ui.client.Clientes report={r} mode={r.mode} preset={{ n: 0 }} abrir={() => {}} />);
function freeze<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }

test('proporcional: el mismo % se etiqueta literalmente y no certifica residual cero', () => {
  const r = report(); r.products[0].product = 'Cloud 101';
  r.clients[0].contracts[0].product = 'Cloud 101';
  r.clients[0].contracts[0].costSources = [{ ...source(), method: 'peso en ingreso del producto' }];
  const a = attribution(r, 'Cloud 101');
  assert.equal(a.proportional, true); assert.equal(a.directCost, 0); assert.equal(a.residual, null); assert.equal(a.unattributedBalance, 80);
  for (const html of [products(r, 'Cloud 101'), clients(r)]) assert.ok(html.includes(PROPORTIONAL_COST_LABEL));
  const html = details(r, 'Cloud 101'); assert.match(html, /Coste sin cliente que lo facture/); assert.match(html, /pendiente \/ no acreditado/); assert.match(html, /No demuestra/);
});

test('Google: dominio exacto, no ingresos ni número licencias, coste directo conciliado', () => {
  const r = report(); r.clients[0].contracts[0].income = 1; r.clients[0].contracts[0].cost = 999;
  const a = attribution(r); assert.equal(a.directCost, 80); assert.equal(a.residual, 0); assert.equal(a.direct[0].contractCode, 'k1');
  assert.match(details(r), /Dominio exacto: alpha.example/); assert.match(products(r), /Costes directos documentados Google Workspace/);
  assert.equal(r.clients[0].contracts[0].cost, 999); // explanatory, no second allocation
});

test('Google: dos contratos con igual dominio son ambiguos incluso del mismo cliente', () => {
  const r = report([source()], [client('c1', [contract('k1'), contract('k2')])]);
  assert.equal(attribution(r).directCost, 0); assert.equal(attribution(r).residual, null);
  r.clients[0].contracts = [contract('k1', 'Workspace alpha.example y beta.example')]; r.products[0].contracts = 1;
  assert.equal(attribution(r).direct.length, 0); assert.equal(attribution(r).residual, null);
});

test('Google: campos explícitos de servicio válidos; direcciones, correos y conflictos no casan', () => {
  for (const field of ['domain', 'dominio', 'site', 'directSite', 'operatorLineId']) {
    const r = report([source(80, 'Google 8 licencias')], [client('c1', [{ ...contract('k1', 'Workspace'), [field]: 'ALPHA.EXAMPLE.' }])]);
    r.products[0].sources[0].domain = 'alpha.example';
    assert.equal(attribution(r).directCost, 80, field);
    r.clients[0].contracts[0][field] = 'usuario@alpha.example';
    assert.equal(attribution(r).directCost, 0, field);
  }
  const r = report(); r.clients[0].contracts[0].domain = 'other.example';
  assert.equal(attribution(r).directCost, 0); assert.equal(attribution(r).residual, null);
});

test('Google: licencias coincidentes, nombre de cliente y email nunca bastan identidad', () => {
  for (const description of ['8 licencias', 'BUZON GOOGLE 8', 'usuario@alpha.example']) {
    const r = report([source()], [client('c1', [contract('k1', description)])]); r.clients[0].clientName = 'alpha.example';
    assert.equal(attribution(r).directCost, 0); assert.equal(attribution(r).residual, null);
  }
  assert.deepEqual(serviceDomains('Email soporte@alpha.example 8 licencias'), []);
  assert.equal(attribution(report([source(80, 'Google 8 licencias')])).directCost, 0);
});

test('Google: no fuzzy/sufijos, censo completo permite saldo documental no casado', () => {
  const r = report([source(80, 'Workspace alpha.example'), source(20, 'Workspace unknown.example', 'factura:synthetic-2:linea:0')]);
  const a = attribution(r); assert.equal(a.directCost, 80); assert.equal(a.residual, 20); assert.equal(a.providerCost, 100);
  r.clients[0].contracts[0].description = 'sub.alpha.example';
  assert.equal(attribution(r).directCost, 0); assert.equal(attribution(r).residual, 100);
  r.clients.push(client('c2', [contract('k2', 'sin dominio')])); r.products[0].contracts = 2;
  assert.equal(attribution(r).residual, null);
});

test('fuentes nulas, no reconciliadas, duplicadas y censos parciales no producen realidad falsa', () => {
  for (const change of [(r: Report) => { r.products[0].cost = null; }, (r: Report) => { r.products[0].cost = 81; },
    (r: Report) => { r.products[0].sources.push(source()); r.products[0].cost = 160; },
    (r: Report) => { r.products[0].sources[0].amount = null; }]) {
    const r = report(); change(r); assert.equal(attribution(r).directCost, 0); assert.equal(attribution(r).residual, null);
  }
  const r = report(); r.products[0].contracts = 5; assert.equal(attribution(r).residual, null);
  r.products[0].cost = null; assert.equal(attribution(r).providerCost, null); assert.equal(attribution(r).unattributedBalance, null);
});

test('estimados y referencias no son directos, Google actual nunca residual cero', () => {
  const r = report([{ source: 'AUTO_LAST_KNOWN_EXTERNAL', status: 'ESTIMADO', amount: 1009.4, payer: 'Vola' }]);
  r.products[0].cost = 0; r.products[0].estimatedCost = 1009.4; r.products[0].pending = true;
  const a = attribution(r); assert.equal(a.providerCost, 1009.4); assert.equal(a.directCost, 0); assert.equal(a.residual, null); assert.equal(a.unattributedBalance, 1009.4);
  assert.match(details(r), /estimado, no real/); assert.match(details(r), /Faltan líneas de factura Google/);
});

test('abonos negativos mantienen signo, conciliación y residual sin clamp a cero', () => {
  const r = report([source(80), source(-10, 'Workspace alpha.example abono', 'factura:credit:linea:0'), source(-5, 'Workspace unknown.example abono', 'factura:credit:linea:1')]);
  const a = attribution(r); assert.equal(a.providerCost, 65); assert.equal(a.directCost, 70); assert.equal(a.residual, -5); assert.equal(a.unattributedBalance, -5);
  assert.equal(attribution(report([source(-0.005)])).directCost, -0.01);
});

test('directo documental ya existente no se confunde con proporcional', () => {
  const r = report(); r.products[0].product = 'Acens'; r.clients[0].contracts[0].product = 'Acens';
  r.clients[0].contracts[0].costSources = [{ ...source(), method: 'directo documental único' }];
  const a = attribution(r, 'Acens'); assert.equal(a.directCost, 80); assert.equal(a.residual, 0); assert.equal(a.proportional, false);
  r.clients[0].contracts[0].costSources[0].method = 'peso en ingreso del producto'; assert.equal(attribution(r, 'Acens').residual, null);
});

function groupReport(): Report {
  const r = report([], [client('c1', [{ ...contract('5348', 'Synthetic IT', 0), product: 'Servicios IT', ggccId: '8d5e4790-cf71-4047-a286-9b0d6e6e8cef', clientCode: '6004' }]),
    client('c2', [{ ...contract('5759', 'Synthetic Internet', 0), product: 'Draxton telecomunicaciones', clientCode: '006003' }])]);
  for (const c of r.clients) { c.cost = 0; c.income = 500; c.clientName = c.clientCode === 'c1' ? 'Draxton Powertrain synthetic' : 'EuropeAsia synthetic'; }
  r.summary.draxtonGroup = { cost: 12345.67 }; r.comparison = [{ contractId: '8d5e4790-cf71-4047-a286-9b0d6e6e8cef', contractCode: 'PC25-00599' }, { contractId: 'a3764dad-2b78-4444-aed7-375e8fe1fc73', contractCode: 'DRX-TELCO 2026' }];
  return r;
}

test('Draxton Powertrain y EuropeAsia: identidad documental, grupo enlazado y sin cero engañoso', () => {
  const r = groupReport(); for (const c of r.clients) assert.equal(clientCostInDraxtonGroup(r, c), true);
  const html = clients(r); assert.equal((html.match(/coste en bloque Draxton \(grupo\)/g) ?? []).length, 4);
  assert.match(html, /href="#draxton"/); assert.doesNotMatch(html, />0,00|12.345,67/); assert.match(html, /sin reparto individual acreditado/);
  r.clients[0].clientName = 'Unrelated name'; assert.equal(clientCostInDraxtonGroup(r, r.clients[0]), true);
  r.clients[0].contracts[0].ggccId = 'other'; assert.equal(clientCostInDraxtonGroup(r, r.clients[0]), false);
  r.clients[1].contracts[0].clientCode = 'wrong'; assert.equal(clientCostInDraxtonGroup(r, r.clients[1]), false);
});

test('Draxton: no fuzzy por nombres, sin coste en grupo no inventar y modo contratado intacto', () => {
  const r = groupReport(); const k = r.clients[0].contracts[0];
  assert.equal(contractCostInDraxtonGroup(r, { ...k, contractCode: '999', clientName: 'Draxton' }), false);
  assert.equal(contractCostInDraxtonGroup(r, k, 'contratado'), false);
  r.summary.draxtonGroup.cost = null; assert.equal(contractCostInDraxtonGroup(r, k), false);
  assert.equal(productCostAttribution(report(), 'Google Workspace', 'contratado'), null);
});

test('DTO congelado, totales intactos, privacidad individual, readOnly y PR19 preservados', () => {
  for (const r of [report(), groupReport()]) {
    r.readOnly = true; r.employees = 'PRIVATE_SENTINEL'; r.clients[0].contracts[0].personalCost = 'PRIVATE_SENTINEL';
    const before = JSON.stringify(r); freeze(r); attribution(r); const html = clients(r) + products(r); assert.equal(JSON.stringify(r), before);
    assert.doesNotMatch(html, /PRIVATE_SENTINEL|assignmentIds|scheduler\.env|production-backup\.env/);
  }
  const sourceText = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/RentabilidadClient.tsx'), 'utf8');
  assert.match(sourceText, /<UnmatchedSalesCosts report=\{report\} \/>/);
  const adapter = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/product-cost-attribution.ts'), 'utf8');
  assert.doesNotMatch(adapter, /fetch\(|prisma|process\.env|\.push\(.*report\./);
});
