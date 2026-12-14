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
import { clientPresentation, contractPresentation, selectionPresentation, selectionTotals, sumNullable, sumKnownAmounts } from '../app/admin/rentabilidad/contract-selection';
import { reconciliationDisplayClients } from '../app/admin/rentabilidad/ReconciliationDetails';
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
      fetch: () => { throw Error('PR25E_OFFLINE_NO_HTTP'); }, require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'next/dynamic') return { __esModule: true, default: () => () => null };
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: '' };
        // PR25 Red child has dedicated real SSR/unit coverage; this manual
        // dispatcher still exercises the actual ProductContracts/Clientes tables.
        if (name === './RedProviderTable') return { __esModule: true, default: () => null };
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

const cents = (n: number) => Math.round(n * 100) / 100;
const k = (code: string, income: number | null, cost: number | null, extra: Row = {}): Row => ({
  contractCode: code, product: 'Acens', income, rawIncome: income, cost, rawCost: cost,
  estimatedCost: 0, rawEstimatedCost: 0, costSources: [], ...extra,
});
const report = (clients: Row[], extra: Row = {}): Report => ({ period: '2026-11', mode: 'real',
  clients, products: [], monthly: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], snapshots: [], notices: [], ...extra });
const clientUI = (r: Report, preset: Row = { n: 0 }) => harness('Clientes', { report: r, mode: r.mode, preset, abrir() {} });
const productUI = (r: Report, product = 'Acens') => harness('ProductContracts', { report: r, product: { product, sources: [] }, mode: r.mode });
const cells = (row: string) => row.match(/<td\b[^>]*>[\s\S]*?<\/td>/g)!;
const visibleRows = (h: ReturnType<typeof harness>, label = 'Clientes y contratos · ámbito visible') => bodyRows(table(h.html(), label));
const frozen = <T,>(value: T): T => { if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); } return value; };

// Exact audit targets reproduced by SYNTHETIC known fragments only. No private corpus/DB.
const targets = [
  { name: 'Castillo', real: 1244.4, estimated: 360.93, income: 3391.58, cost: 1605.33, margin: 1042.72, eligibleIncome: 1500 },
  { name: 'Picber', real: 200.13, estimated: 311.5, income: 1288.38, cost: 511.63, margin: 444.42, eligibleIncome: 700 },
  { name: 'Lodeal', real: 36.64, estimated: 21.97, income: 143.83, cost: 58.61, margin: 74.14, eligibleIncome: 100 },
];
function auditFixture(): Report {
  return report(targets.map(t => {
    const eligibleCost = cents(t.eligibleIncome - t.margin), eligibleEstimate = Math.min(t.estimated, eligibleCost);
    const eligibleReal = cents(eligibleCost - eligibleEstimate);
    const contracts = [k(`SYNTH-${t.name}-eligible`, t.eligibleIncome, eligibleReal, { estimatedCost: eligibleEstimate, rawEstimatedCost: eligibleEstimate }),
      k(`SYNTH-${t.name}-unknown`, null, null, { knownIncome: cents(t.income - t.eligibleIncome),
        knownCost: cents(t.real - eligibleReal), estimatedCost: cents(t.estimated - eligibleEstimate), rawEstimatedCost: cents(t.estimated - eligibleEstimate), incomePending: true, costPending: true, pendingCost: true })];
    return { clientCode: `SYNTH-${t.name}`, clientName: `SYNTHETIC ${t.name}`, income: null, rawIncome: null,
      knownIncome: t.income, cost: null, rawCost: null, knownCost: t.real, estimatedCost: t.estimated, rawEstimatedCost: t.estimated, incomePending: true, costPending: true, contracts };
  }));
}

test('PR25e exact monthly known targets and eligible margin, never income minus known cost', () => {
  const r = auditFixture(), before = JSON.stringify(r); frozen(r);
  for (const [i, target] of targets.entries()) {
    const t = clientPresentation(r.clients[i], 'real'), s = selectionPresentation(r.clients[i].contracts, 'real');
    for (const value of [t, s]) {
      assert.equal(value.income, target.income); assert.equal(value.costReal, target.real); assert.equal(value.costEst, target.estimated); assert.equal(value.cost, target.cost); assert.equal(value.margin, target.margin);
      assert.equal(value.marginBasis, target.eligibleIncome); assert.equal(value.knownContracts, 1);
      assert.equal(value.pendingCosts, 1); assert.equal(value.incomePending, 1);
      assert.notEqual(value.margin, cents(target.income - target.cost));
    }
  }
  for (const [h, label] of [[clientUI(r), 'Clientes y contratos · ámbito visible'],
    [clientUI(r, { prod: 'Acens', n: 0 }), 'Clientes y contratos · ámbito visible'], [productUI(r), 'Clientes y contratos · Acens']] as const) {
    const rows = visibleRows(h, label);
    for (const target of targets) {
      const parent = rows.find(row => row.includes(`Ver contratos de SYNTHETIC ${target.name}`))!;
      assert.ok(parent); assert.ok(cells(parent)[3].includes(h.helpers.clientMoney(target.income)));
      assert.ok(cells(parent)[4].includes(h.helpers.clientMoney(target.cost)));
      assert.ok(cells(parent)[5].includes(h.helpers.clientMoney(target.margin))); assert.match(parent, /coste pendiente.*ingreso pendiente/);
    }
    const subtotal = rows.at(-1)!;
    for (const [i, field] of ['income', 'cost', 'margin'].entries()) assert.ok(cells(subtotal)[i + 1].replace(/\./g, '').includes(
      h.helpers.contractMoney(cents(targets.reduce((n, t) => n + t[field as 'income' | 'cost' | 'margin'], 0))).replace(/\./g, '')));
  }
  assert.equal(JSON.stringify(r), before);
});

test('PR25e child unknown income/cost remains null, aggregate known fragments never accredit it', () => {
  const r = auditFixture(), h = clientUI(r); h.click('Ver contratos de SYNTHETIC Castillo · SYNTH-Castillo');
  const child = visibleRows(h).find(row => row.includes('Nº SYNTH-Castillo-unknown'))!;
  for (const cell of cells(child).slice(3)) assert.match(cell, /—/);
  const t = contractPresentation(r.clients[0].contracts[1], 'real');
  assert.equal(t.income, null); assert.equal(t.cost, null); assert.equal(t.costReal, null); assert.equal(t.margin, null);
  assert.equal(rowTotals(r.clients[0].contracts[1], 'real').cost, null);
});

test('PR25e full client prefers aggregate income, then known aggregate, then current contracts', () => {
  const contracts = [k('SYNTH-current', 100, 20), k('SYNTH-fallback', null, null, { knownIncome: 50, knownCost: 7, incomePending: true, costPending: true })];
  const c = { clientCode: 'SYNTH-aggregate', clientName: 'SYNTHETIC aggregate', income: 200, knownIncome: 190, rawCost: 30, knownCost: 999, estimatedCost: 5, contracts };
  assert.equal(clientPresentation(c, 'real').income, 200); assert.equal(clientPresentation(c, 'real').cost, 35);
  assert.equal(clientPresentation({ ...c, income: null }, 'real').income, 190);
  assert.equal(clientPresentation({ ...c, income: null, knownIncome: null }, 'real').income, 150);
  const h = clientUI(report([c]));
  assert.match(cells(visibleRows(h)[0])[3], /200 €/); assert.match(cells(visibleRows(h).at(-1)!)[1], /200,00 €/);
  h.change('Producto', 'Acens');
  assert.match(cells(visibleRows(h)[0])[3], /150 €/); assert.match(cells(visibleRows(h).at(-1)!)[1], /150,00 €/);
});

test('PR25e real fragments and estimates once, zeros/credits retained and unknown real never fabricated', () => {
  const contracts = [k('SYNTH-zero', 0, 0), k('SYNTH-credit', -10, -4, { estimatedCost: -2, rawEstimatedCost: -2 }),
    k('SYNTH-est', 100, null, { rawCost: 30, costReal: 999, knownCost: 999, estimatedCost: 100, rawEstimatedCost: 5 }),
    k('SYNTH-known-only', null, null, { knownIncome: 20, knownCost: 7, estimatedCost: 2, rawEstimatedCost: 2, incomePending: true, costPending: true })];
  const before = JSON.stringify(contracts); frozen(contracts);
  const t = selectionPresentation(contracts, 'real');
  assert.equal(t.income, 110); assert.equal(t.costReal, 33); assert.equal(t.costEst, 5); assert.equal(t.cost, 38); assert.equal(t.margin, 61);
  assert.equal(t.marginBasis, 90); assert.equal(t.estimated, true); assert.equal(t.pendingCosts, 1);
  const estOnly = selectionPresentation([k('SYNTH-est-only', 10, null, { rawEstimatedCost: 2, estimatedCost: 2, costPending: true })], 'real');
  assert.equal(estOnly.costReal, null); assert.equal(estOnly.cost, 2); assert.equal(estOnly.margin, null);
  const unknown = selectionPresentation([k('SYNTH-all-unknown', null, null, { rawEstimatedCost: null, estimatedCost: null })], 'real');
  assert.equal(unknown.income, null); assert.equal(unknown.cost, null); assert.equal(unknown.costReal, null);
  assert.equal(sumNullable([1, null]), null); assert.equal(sumKnownAmounts([1, null]), 1);
  assert.equal(selectionTotals(contracts, 'real').cost, null); assert.equal(JSON.stringify(contracts), before);
});

function principalFixture(): Report {
  const contracts = [k('SYNTH-main', 100, 40, { product: 'Red propia', redCostBasis: 'ALLOCATED',
    costSources: [{ provider: 'SYNTH-provider', amount: 40, status: 'REAL', reconciliation: true,
      shares: [{ contractCode: 'SYNTH-main', provenanceContractCodes: ['SYNTH-child'] }] }] }),
    k('SYNTH-child', 50, 0, { product: 'Red propia', pending: true, pendingCost: true, redCostBasis: 'PENDING' }),
    k('SYNTH-unrelated', 20, 0, { product: 'Red propia', pending: true, redCostBasis: 'PENDING' }),
    k('SYNTH-cloud-known', 30, 5), k('SYNTH-cloud-unknown', null, null, { knownIncome: 7, knownCost: 3, incomePending: true, costPending: true })];
  return report([{ clientCode: 'SYNTH-A', clientName: 'SYNTHETIC A', contracts: contracts.slice(0, 1) },
    { clientCode: 'SYNTH-B', clientName: 'SYNTHETIC B', contracts: contracts.slice(1) }], {
      controls: { grouping: { groups: [{ key: 'SYNTH-G', name: 'SYNTHETIC group', clientCodes: ['SYNTH-A', 'SYNTH-B'], income: -999, cost: -999, knownIncome: -999, knownCost: -999 }] } } });
}

test('PR25e explicit principal provenance accreditation stays non-additive; child pending unchanged', () => {
  const r = principalFixture(), contracts = r.clients.flatMap(c => c.contracts), before = JSON.stringify(r); frozen(r);
  const t = selectionPresentation(contracts, 'real');
  assert.equal(t.income, 207); assert.equal(t.cost, 48); assert.equal(t.margin, 135); assert.equal(t.marginBasis, 180);
  assert.equal(t.pendingCosts, 3); assert.equal(t.incomePending, 1);
  assert.equal(contractPresentation(contracts[1], 'real').margin, null);
  assert.equal(contractPresentation(contracts[1], 'real').costBasis, 'PENDING');
  const grouped = reconciliationDisplayClients(r, r.clients, 'real'); assert.equal(grouped.length, 1);
  assert.equal(grouped[0].knownIncome, 207); assert.equal(grouped[0].knownCost, 48); assert.equal(grouped[0].margin, 135);
  assert.equal(grouped[0].contracts.length, 5); assert.equal(JSON.stringify(r), before);
});

test('PR25e group/category/product/current scope contains no duplicate members or second cost', () => {
  const r = principalFixture(), h = clientUI(r), before = JSON.stringify(r); frozen(r);
  let rows = visibleRows(h); assert.equal(rows.length, 2); assert.match(rows[0], /SYNTHETIC A \(SYNTH-A\).*SYNTHETIC B \(SYNTH-B\)/);
  assert.match(cells(rows[0])[3], /207 €/); assert.match(cells(rows[0])[4], /48 €/); assert.match(cells(rows[0])[5], /135 €/);
  h.change('Categoría de producto', 'HOSTING'); rows = visibleRows(h);
  assert.match(rows[0], />2<\/button> contratos/); assert.match(cells(rows[0])[3], /37 €/); assert.match(cells(rows[0])[4], /8 €/); assert.match(cells(rows[0])[5], /25 €/);
  h.change('Categoría de producto', ''); h.change('Producto', 'Red propia'); rows = visibleRows(h);
  assert.match(rows[0], />3<\/button> contratos/); assert.match(cells(rows[0])[3], /170 €/); assert.match(cells(rows[0])[4], /40 €/); assert.match(cells(rows[0])[5], /110 €/);
  h.click('Ver contratos de SYNTHETIC group · reconciliation-group:SYNTH-G');
  const redRows = visibleRows(h); assert.equal(redRows.filter(row => row.includes('Nº SYNTH-child')).length, 1);
  assert.doesNotMatch(redRows.join(''), /Nº SYNTH-cloud/);
  const p = productUI(r, 'Red propia'), productRows = visibleRows(p, 'Clientes y contratos · Red propia');
  assert.match(cells(productRows[0])[5], /110 €/); assert.match(cells(productRows.at(-1)!)[3], /110,00 €/);
  assert.equal(JSON.stringify(r), before);
  for (const groups of [[{ key: 'SYNTH-invalid', name: 'SYNTHETIC invalid', clientCodes: ['SYNTH-A', 'SYNTH-A'] }],
    [{ key: 'SYNTH-one', name: 'SYNTH one', clientCodes: ['SYNTH-A', 'SYNTH-B'] }, { key: 'SYNTH-two', name: 'SYNTH two', clientCodes: ['SYNTH-A'] }]]) {
    assert.equal(reconciliationDisplayClients({ ...r, controls: { grouping: { groups } } }, r.clients, 'real').length, 2);
  }
});

test('PR25e partial pending notice across non-Red products and NO_MATRIX separately', () => {
  const contracts = [k('SYNTH-good', 100, 40), k('SYNTH-pending-cloud', 30, null, { costPending: true }),
    k('SYNTH-matrix', 20, 7, { product: 'Red propia', redCostBasis: 'NO_MATRIX' })];
  const t = selectionPresentation(contracts, 'real');
  assert.equal(t.income, 150); assert.equal(t.cost, 47); assert.equal(t.margin, 60); assert.equal(t.marginBasis, 100);
  assert.equal(t.pendingCosts, 1); assert.equal(t.missingMatrix, 1);
  const h = clientUI(report([{ clientCode: 'SYNTH-pending', clientName: 'SYNTHETIC pending', contracts }]));
  const parent = visibleRows(h)[0]; assert.match(parent, /parcial: 1 contratos sin matriz.*parcial: 1 contratos con coste pendiente/);
  assert.match(cells(parent)[6], /60,0 %/);
  const matrix = clientUI(report([{ clientCode: 'SYNTH-matrix', clientName: 'SYNTHETIC matrix', contracts: [contracts[2]] }]));
  assert.match(cells(visibleRows(matrix)[0])[4], /7 €/);
});

test('PR25e subtotal covers every filtered client, not only 40-row page; search and sort unchanged', () => {
  const r = report(Array.from({ length: 45 }, (_, i) => ({ clientCode: `SYNTH-page-${i}`, clientName: `SYNTHETIC page ${i}`,
    income: 12, rawIncome: 12, cost: 2, rawCost: 2, contracts: [k(`SYNTH-contract-${i}`, 10, 2)] })));
  const before = JSON.stringify(r); frozen(r); const h = clientUI(r);
  let rows = visibleRows(h); assert.equal(rows.length, 41); assert.match(rows.at(-1)!, /45 clientes · 45 contratos/);
  assert.match(cells(rows.at(-1)!)[1], /540,00 €/); assert.match(cells(rows.at(-1)!)[2], /90,00 €/); assert.match(cells(rows.at(-1)!)[3], /360,00 €/);
  const next = nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Siguiente'); assert.ok(next); next.props.onClick();
  rows = visibleRows(h); assert.equal(rows.length, 6); assert.match(cells(rows.at(-1)!)[1], /540,00 €/);
  h.change('Producto', 'Acens'); rows = visibleRows(h); assert.match(cells(rows.at(-1)!)[1], /450,00 €/);
  h.change('Buscar cliente o contrato', 'SYNTHETIC page 44'); rows = visibleRows(h); assert.equal(rows.length, 2); assert.match(cells(rows.at(-1)!)[1], /10,00 €/);
  h.click('Ordenar clientes y contratos por Margen %'); assert.match(cells(visibleRows(h)[0])[6], /80,0 %/);
  assert.equal(JSON.stringify(r), before);
});

test('PR25e legacy signed/native annual and shared block totals not changed', () => {
  const native = k('SYNTH-native', 0.02, 0.01, { product: 'Red propia', financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', rawIncome: 0.014, rawCost: 0.004, margin: 0.01, marginPct: 50 });
  assert.equal(selectionPresentation([native, native], 'real').margin, 0.02);
  assert.equal(selectionPresentation([native, native], 'real').marginBasis, 0.04);
  assert.equal(selectionPresentation([native, native], 'real').marginPct, 50);
  const signed = k('SYNTH-signed', 95, 30, { margin: 65, marginPct: 68.42 });
  assert.equal(selectionPresentation([signed], 'contratado').margin, 65);
  assert.equal(selectionPresentation([signed, { ...signed, pendingCost: true }], 'contratado').margin, null);
  const r = auditFixture(); r.businessBlocks = { immutable: { income: 123456, cost: 56789 } }; r.summary = { month: { immutable: true } };
  const blocks = r.businessBlocks, summary = r.summary, before = JSON.stringify(r); frozen(r);
  clientUI(r).html(); productUI(r).html(); reconciliationDisplayClients(r, r.clients, 'real');
  assert.equal(r.businessBlocks, blocks); assert.equal(r.summary, summary); assert.equal(JSON.stringify(r), before);
});

// Pending quality flags do not invalidate canonical margins with known real/estimated cost.
test('PR25e legacy costPending warning does not suppress accredited non-Red margin/base', () => {
  const rows = [k('SYNTH-legacy-pending', 100, 30, { pendingCost: true, costPending: true, pending: true, estimatedCost: 5, rawEstimatedCost: 5 }),
    k('SYNTH-unknown-real', 50, null, { costPending: true, knownCost: 10 })];
  const t = selectionPresentation(rows, 'real');
  assert.equal(t.income, 150); assert.equal(t.cost, 45); assert.equal(t.margin, 65); assert.equal(t.marginBasis, 100);
  assert.equal(t.pendingCosts, 2); assert.equal(t.knownContracts, 1); assert.equal(t.marginPct, 65);
});

test('PR25e monthly subtotal excludes only Draxton-block clients from partial margin, not known amounts', () => {
  const r = report([
    { clientCode: 'SYNTH-D', clientName: 'SYNTHETIC block client', income: 1000, cost: 20, rawCost: 20,
      contracts: [k('5125', 1000, 20, { product: 'Servicios IT' })] },
    { clientCode: 'SYNTH-A', clientName: 'SYNTHETIC Acens pending', contracts: [k('SYNTH-good', 100, 40),
      k('SYNTH-pending', null, null, { knownIncome: 50, knownCost: 7, incomePending: true, costPending: true })] },
  ], { summary: { draxtonGroup: { cost: 100 } } });
  const before = JSON.stringify(r); frozen(r); const h = clientUI(r), rows = visibleRows(h);
  const draxton = rows.find(row => row.includes('Ver contratos de SYNTHETIC block client'))!;
  assert.match(cells(draxton)[5], /—.*sin reparto individual acreditado/); assert.match(cells(draxton)[6], /class="m na">—/);
  const subtotal = cells(rows.at(-1)!);
  assert.match(subtotal[1], /1150,00 €/); assert.match(subtotal[2], /67,00 €/); assert.match(subtotal[3], /60,00 €/);
  assert.match(subtotal[3], /coste pendiente.*ingreso pendiente.*1 clientes con coste en bloque Draxton excluidos del margen/);
  assert.match(subtotal[4], /60,0 %/); assert.equal(JSON.stringify(r), before);
});

test('PR25e exact documentary reconciliation supersedes only stale Red PENDING presentation', () => {
  const direct = k('SYNTH-4744', 943.4, 712.07, { product: 'Red propia', redCostBasis: 'PENDING',
    pendingCost: false, costPending: false, pendingProvider: false,
    costSources: [{ reconciliation: true, status: 'REAL', amount: 712.07, provider: 'Cloud 101' }] });
  const before = JSON.stringify(direct); frozen(direct);
  const shown = contractPresentation(direct, 'real');
  assert.equal(shown.costBasis, 'ALLOCATED'); assert.equal(shown.margin, 231.33);
  assert.equal(selectionPresentation([direct], 'real').margin, 231.33);
  for (const patch of [{ costSources: [] }, { costSources: [{ reconciliation: true, status: 'REAL', amount: 700 }] },
    { costPending: true }, { pendingCost: true }, { pendingProvider: true },
    { estimatedCost: 1, rawEstimatedCost: 1 }, { costSources: [{ reconciliation: true, status: 'ESTIMADO', amount: 712.07 }] },
    { financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE' }]) {
    assert.equal(contractPresentation({ ...direct, ...patch }, 'real').costBasis, 'PENDING');
  }
  assert.equal(contractPresentation({ ...direct, redCostBasis: 'NO_MATRIX' }, 'real').costBasis, 'NO_MATRIX');
  assert.equal(contractPresentation({ ...direct, cost: 0, rawCost: 0, costSources: [] }, 'real').costBasis, 'PENDING');
  assert.equal(JSON.stringify(direct), before);
});
