import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildPublishedPeriodModel, resolvePublishedContractDetails, resolvePublishedCost, resolvePublishedProductSources } from '../app/admin/rentabilidad/published-period-model';
import type { FastSummary } from '../lib/rentabilidad/fast-summary';
import type { Report } from '../app/admin/rentabilidad/view-model';

// SYNTHETIC_FIXTURE_ONLY: real DTO + real TSX/FilterTable in a closed VM. No DB/env/browser/HTTP.
const root = path.resolve(__dirname, '..'), app = 'app/admin/rentabilidad/';
// Pure PR25 siblings are executed, not their server readers or financial engine.
const allowed = ['PublishedPeriodDetails.tsx', 'CompactBusinessSummary.tsx', 'summary-format.ts', 'CostReviewPanel.tsx',
  'StructureGroupPanel.tsx', 'AnnualServicesPanel.tsx', 'AnnualRegistryPanel.tsx',
  'DocumentaryStructurePanel.tsx', 'documentary-view.ts']
  .map(p => app + p).concat('components/io-ui/kit.tsx');
function harness() {
  const modules = new Map<string, any>(), states: any[] = []; let active = false, index = 0;
  const react = { ...React, useState(initial: any) {
    if (!active) return React.useState(initial);
    const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
    return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
  } };
  function load(file: string): any {
    assert.ok(allowed.includes(file), `UNEXPECTED_MODULE ${file}`);
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} }; modules.set(file, module);
    const output = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    vm.runInNewContext(output.outputText, { module, exports: module.exports, require(name: string) {
      if (name === 'react') return react;
      if (name === './published-period-model') return { resolvePublishedContractDetails, resolvePublishedProductSources };
      if (name === 'react/jsx-runtime') return jsx;
      if (/\.css$/.test(name)) return {};
      if (name === './fonts') return { ioFontClasses: '' };
      // PR25 Red child is verified by its own real SSR/unit suite, not this legacy harness.
      if (name === './RedProviderTable') return { __esModule: true, default: () => null };
      if (name === '@/components/io-ui/kit') return load('components/io-ui/kit.tsx');
      if (name === 'next/dynamic') return { __esModule: true, default: () => () => { throw Error('LEGACY_DETAIL_FORBIDDEN'); } };
      const base = path.posix.join(path.posix.dirname(file), name);
      const target = [base, base + '.ts', base + '.tsx'].find(p => allowed.includes(p));
      if (target) return load(target);
      throw Error(`UNEXPECTED_IMPORT ${name}`);
    } }, { filename: file, timeout: 3000 });
    return module.exports;
  }
  return { ui: load(app + 'PublishedPeriodDetails.tsx'), kit: load('components/io-ui/kit.tsx'),
    render(Component: any, props: any) { index = 0; active = true; try { return Component(props); } finally { active = false; } } };
}
function freeze<T>(x: T): T { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; }
function nodes(x: any): React.ReactElement<any>[] {
  if (Array.isArray(x)) return x.flatMap(nodes);
  return React.isValidElement<any>(x) ? [x, ...nodes(x.props.children)] : [];
}
function findTable(tree: any, kit: any, label: string): React.ReactElement<any> {
  const t = nodes(tree).find(n => n.type === kit.FilterTable && n.props.ariaLabel === label);
  assert.ok(t, label); return t;
}
// PR25 keeps the active view first inside a Fragment, followed by pure panels.
// Select it only for hook/table introspection; SSR tests keep the entire tree.
function activeDetail(panel: React.ReactElement<any>): React.ReactElement<any> {
  if (panel.type !== React.Fragment) return panel;
  const child = React.Children.toArray(panel.props.children)[0];
  assert.ok(React.isValidElement(child), 'Published details must retain its active view');
  assert.equal(typeof child.type, 'function');
  return child;
}
const metric = (id: string, income = 0, cost = 0) => ({ id, income, cost, knownCost: cost, estimatedCost: 0,
  margin: income - cost, marginIncome: income, excludedMarginIncome: 0, personal: 0, afterPersonal: income - cost,
  marginPct: income ? 100 * (income - cost) / income : null, status: 'REAL' });
function period(month: string, income: number, cost: number): any {
  return { month, blocks: ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA'].map(id => metric(id, id === 'IO_TELECOM' ? income : 0, id === 'IO_TELECOM' ? cost : 0)),
    total: metric('TOTAL', income, cost), unclassified: metric('SIN_CLASIFICAR'),
    reconciliation: { fiscalReconciled: false, overlap: 'UNKNOWN', ledgerToAnalyticalDifference: 0 } };
}
const financial = (income: number, real: number, estimated = 0) => ({ income, rawIncome: income, cost: real + estimated,
  knownCost: real, rawCost: real, estimatedCost: estimated, rawEstimatedCost: estimated, margin: income - real - estimated,
  marginIncome: income, financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', pending: false });
function fixture() {
  const a = period('2026-01', 320, 60), b = period('2026-02', 520, 100);
  const reports = [a, b].map((p, i) => {
    const invoice = `factura:public-${i}:linea:1`;
    const source = (amount: number, provider = 'Proveedor red', status = 'REAL', id = invoice, component = 'TEMPLUS') => ({
      source: id, sourceId: `invoice-${i}`, component, provider, amount, status,
      description: 'PRIVATE_DESCRIPTION', assignmentIds: ['PRIVATE_EMPLOYEE'], rawPayload: 'PRIVATE_RAW' });
    const red = { ...financial(i ? 300 : 100, i ? 35 : 15, -2), contractCode: 'K-RED', product: 'Red propia', clientCode: 'C1',
      tariff: i ? 'Fibra 1000' : 'Fibra 100', provider: 'Proveedor contrato', speedMbps: i ? 1000 : 100,
      contractedIncome: i ? 65.55 : 35.25, rawContractedIncome: i ? 65.55 : 35.25,
      costSources: [source(i ? 30 : 10), source(-2, 'Proveedor red', 'ESTIMADO', `estimacion:credit-${i}`, 'XOC'),
        source(5, 'Otro proveedor', 'REAL', `factura:other-${i}:linea:2`, 'RIPE')], clientCif: 'PRIVATE_CIF', operatorLineId: 'PRIVATE_LINE',
      ggccId: 'PRIVATE_GGCC', personalCost: 12345 };
    const cloud = { ...financial(200, 40), contractCode: 'K-CLOUD', product: 'Cloud 101', clientCode: 'C1', tariff: 'Cloud', speedMbps: null,
      contractedIncome: 200, costSources: [{ ...source(40, 'Proveedor cloud', 'REAL', `factura:cloud-${i}:linea:1`), method: 'peso en ingreso del producto' }] };
    const homonym = { ...financial(20, 5), contractCode: 'K-HOMONYM', product: 'Red propia', clientCode: 'C2', tariff: 'Homónimo',
      contractedIncomePending: true, contractedIncome: 999, speedMbps: 50, costSources: [source(5, 'Otro proveedor', 'REAL', `factura:homonym-${i}:linea:1`)] };
    const person = { source: 'GGCC:PRIVATE_GGCC:nomina:2026-01', amount: 55, status: 'REAL', method: 'personal asignado', sourceId: 'PRIVATE_STAFF' };
    red.costSources.push(person as any);
    return { period: p.month, mode: 'real', clients: [
      { ...financial(999999, 888888), clientCode: 'C1', clientName: 'Mismo nombre', contracts: [red, cloud] },
      { ...financial(777777, 666666), clientCode: 'C2', clientName: 'Mismo nombre', contracts: [homonym] }],
      products: [{ ...financial(i ? 320 : 120, i ? 30 : 10), product: 'Red propia', contracts: 2,
        sources: [source(i ? 50 : 25), source(-3, 'Proveedor red', 'ESTIMADO', `estimacion:credit-${i}`, 'XOC'), source(8, 'Otro proveedor', 'REAL', `factura:other-${i}:linea:2`, 'RIPE')] },
      { ...financial(200, 40), product: 'Cloud 101', contracts: 1, sources: [] }],
      businessBlocks: { period: p.month, engine: 'synthetic', selected: p, months: [a, b] }, comparison: [], monthly: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [] } as unknown as Report;
  });
  const ytd = { ...period('2026-02', 840, 160), closedThrough: '2026-02', excludedOpenMonths: ['2026-12'] };
  return { year: '2026', reports, summary: { period: '2026-12', engine: 'synthetic', ytd } as unknown as FastSummary };
}

test('PR22 anual: DTO allowlist mensual, Mb/cuota variables, entrada congelada y sin datos auxiliares', () => {
  const input = fixture(), before = JSON.stringify(input); freeze(input);
const model = buildPublishedPeriodModel(input), contract = model.clients[0].contracts[0];
  const details = resolvePublishedContractDetails(model, contract);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(details.map(d => [d.month, d.tariff, d.speedMbps, d.contractedIncome]), [
    ['2026-01', 'Fibra 100', 100, 35.25], ['2026-02', 'Fibra 1000', 1000, 65.55]]);
  assert.equal(contract.income, 400); assert.equal(contract.cost, 46); assert.equal(contract.margin, 354);
  assert.equal(resolvePublishedContractDetails(model, model.clients[1].contracts[0])[0].contractedIncome, null);
  assert.equal(model.products[0].category, 'INTERNET'); assert.equal(model.products[1].category, 'BACKUP Y CLOUD');
  assert.doesNotMatch(JSON.stringify(model), /PRIVATE_|description|clientCif|operatorLineId|ggccId|personalCost|assignmentIds|rawPayload|costSources/);
  assert.deepEqual(Object.keys(details[0]).sort(), ['components', 'contractedIncome', 'month', 'provider', 'speedMbps', 'tariff']);
  assert.deepEqual(Object.keys(details[0].components[0]).sort(), ['amount', 'component', 'provider', 'sourceId', 'status']);
  assert.equal(details[0].components[0].sourceId, 'factura:public-0:linea:1');
  assert.throws(() => buildPublishedPeriodModel({ ...input, reports: [...input.reports, { ...input.reports[0], period: '2026-12' }] }), /CLOSED_MONTH_CENSUS/);
});
test('PR25 anual: snapshot completo de diciembre acepta los doce meses cerrados sin mosaico ni mes excluido', () => {
  const seed = fixture(), periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  const reports = periods.map(period => {
    const report: any = structuredClone(seed.reports[0]);
    report.period = period; report.businessBlocks.period = period;
    report.businessBlocks.selected = { ...report.businessBlocks.selected, month: period };
    report.businessBlocks.months = [report.businessBlocks.selected];
    return report;
  });
  reports.at(-1).businessBlocks.months = reports.map((r: any) => r.businessBlocks.selected);
  const annual: any = structuredClone(reports[0].businessBlocks.selected);
  const scale = (value: any): any => {
    if (Array.isArray(value)) return value.map(scale);
    if (!value || typeof value !== 'object') return value;
    const out: any = {}; for (const [key, item] of Object.entries(value)) out[key] =
      ['income', 'cost', 'knownCost', 'estimatedCost', 'margin', 'personal', 'afterPersonal', 'marginIncome', 'excludedMarginIncome',
        'analyticalIncome', 'observedIncome'].includes(key) && typeof item === 'number' ? item * 12 : scale(item);
    return out;
  };
  const summary: any = { ...seed.summary, ytd: { ...scale(annual), closedThrough: '2026-12', excludedOpenMonths: [] } };
  const model = buildPublishedPeriodModel({ year: '2026', summary, reports });
  assert.deepEqual(model.months, periods); assert.equal(model.through, '2026-12'); assert.deepEqual(model.excludedOpenMonths, []);
});
test('PR22 v1 anual: ajuste DECT mensual visible, agregado publicado intacto y campos privados fuera',()=>{
  const input=fixture();
  for(const report of input.reports)(report as any).controls={productAdjustments:[{tariff:'TERMINAL IP DECT.',fromProduct:'Red propia',toProduct:'Comunicaciones unificadas',income:1.12,rawIncome:1.115,secret:'PRIVATE_SECRET'}]};
  const model=buildPublishedPeriodModel(input),plain=buildPublishedPeriodModel(fixture());
  assert.deepEqual(model.summary,plain.summary);assert.equal(model.productAdjustments?.length,2);
  assert.doesNotMatch(JSON.stringify(model),/PRIVATE_SECRET/);
  const h=harness(),html=renderToStaticMarkup(React.createElement(h.ui.default,{model,view:'productos'}));
  assert.match(html,/Ajustes entre productos · DECT a Comunicaciones unificadas/);
  assert.match(html,/facturación global y cinco bloques idénticos/);assert.match(html,/1,12 €/);
});

test('PR22 producto → cliente → contratos: sólo producto+código cliente+censo contrato, nunca homónimos', () => {
  const model = freeze(buildPublishedPeriodModel(fixture())), h = harness(), product = model.products[0];
  assert.deepEqual(Array.from(h.ui.productContracts(model, product, 'C1'), (k: any) => k.contractCode), ['K-RED']);
  assert.deepEqual(Array.from(h.ui.productContracts(model, product, 'C2'), (k: any) => k.contractCode), ['K-HOMONYM']);
  assert.equal(h.ui.productContracts(model, product, 'unknown').length, 0);
  const stale = { ...product, clients: [{ ...product.clients[0], contractCodes: ['K-HOMONYM', 'K-CLOUD'] }] };
  assert.equal(h.ui.productContracts(model, stale, 'C1').length, 0);
  const tree = h.render(h.ui.ProductDetail, { model, product }), clients = findTable(tree, h.kit, 'Clientes anuales Red propia');
  assert.equal(clients.props.rows.length, 2);
  const client = clients.props.rows.find((c: any) => c.clientCode === 'C1');
  assert.equal(client.income, 400); assert.equal(client.contracts.length, 1);
  const contractNode = clients.props.expand(client), contractTable = contractNode.type(contractNode.props);
  const contractHtml = renderToStaticMarkup(contractTable);
  assert.match(contractHtml, /K-RED/); assert.doesNotMatch(contractHtml, /K-CLOUD|K-HOMONYM/);
  const html = renderToStaticMarkup(contractTable.props.expand(contractTable.props.rows[0]));
  for (const value of ['Fibra 100', 'Fibra 1000', '35,25 €', '65,55 €', 'TEMPLUS', 'XOC', 'RIPE', 'ESTIMADO', 'ene 2026', 'feb 2026']) assert.ok(html.includes(value), value);
  assert.match(html, /no una tarifa ni una cuota anual/); assert.doesNotMatch(html, /PRIVATE_/);
});

test('PR22 proveedor: importe exacto de fuentes, margen oculto y saldo sin repartir por mes/estado/componente', () => {
  const model = freeze(buildPublishedPeriodModel(fixture())), h = harness(), product = model.products[0];
  let tree = h.render(h.ui.ProductDetail, { model, product });
  const select = nodes(tree).find(n => n.type === 'select')!;
  select.props.onChange({ target: { value: 'Proveedor red' } }); tree = h.render(h.ui.ProductDetail, { model, product });
  const clients = findTable(tree, h.kit, 'Clientes anuales Red propia');
  assert.equal(clients.props.rows.length, 1); assert.equal(clients.props.rows[0].clientCode, 'C1');
  assert.equal(clients.props.rows[0].cost, 36); assert.equal(clients.props.rows[0].costEstimated, -4);
  assert.equal(clients.props.rows[0].margin, null); assert.equal(clients.props.rows[0].marginPct, null);
  assert.notEqual(clients.props.rows[0].cost, model.clients[0].contracts[0].cost, 'no reutilizar coste íntegro con proveedor seleccionado');
  assert.equal(clients.props.rows[0].estimated, true);
  const contractNode = clients.props.expand(clients.props.rows[0]), contractTable = contractNode.type(contractNode.props);
  const html = renderToStaticMarkup(contractTable.props.expand(contractTable.props.rows[0]));
  assert.match(html, /Coste parcial seleccionado/); assert.doesNotMatch(html, /RIPE|Otro proveedor|364,00/);
  const all = model.clients.flatMap(c => c.contracts.filter(k => k.product === product.product));
  const residual = Array.from(h.ui.publishedUnallocated(model, product, all, 'Proveedor red')) as any[];
  assert.deepEqual(residual.map(r => [r.source.month, r.source.status, r.residual]), [
    ['2026-01', 'REAL', 15], ['2026-01', 'ESTIMADO', -1], ['2026-02', 'REAL', 20], ['2026-02', 'ESTIMADO', -1]]);
  const anonymousModel = structuredClone(model);
  anonymousModel.evidence.sources[product.componentSources[0][1]].sourceId = null;
  assert.equal(h.ui.publishedUnallocated(anonymousModel, product, all)[0].residual, null);
  assert.match(renderToStaticMarkup(tree), /no es el margen completo del contrato/);
});

test('PR22 clientes: filtros de categoría/producto actúan por contrato y subtotal nativo no usa total cliente', () => {
  const model = freeze(buildPublishedPeriodModel(fixture())), h = harness();
  const all = h.ui.selectedClients(model);
  assert.equal(all[0].income, 800); assert.notEqual(all[0].income, model.clients[0].income);
  const cloud = h.ui.selectedClients(model, 'BACKUP Y CLOUD', 'Cloud 101');
  assert.equal(cloud.length, 1); assert.equal(cloud[0].contracts.length, 1); assert.equal(cloud[0].income, 400);
  assert.equal(cloud[0].contracts[0].proportionalCost, true);
  assert.equal(h.ui.selectedClients(model, 'INTERNET', 'Cloud 101').length, 0);
  const panel = activeDetail(h.ui.default({ model, view: 'clientes' }));
  let tree = h.render(panel.type, panel.props), table = findTable(tree, h.kit, 'Clientes del año');
  const selects = nodes(table.props.filters).filter(n => n.type === 'select');
  selects[0].props.onChange({ target: { value: 'BACKUP Y CLOUD' } });
  tree = h.render(panel.type, panel.props); table = findTable(tree, h.kit, 'Clientes del año');
  assert.equal(table.props.rows.length, 1); assert.equal(table.props.rows[0].income, 400);
  const detail = table.props.expand(table.props.rows[0]);
  const contractNode = nodes(detail).find(n => typeof n.type === 'function' && n.props.contracts)!;
  assert.equal(contractNode.props.contracts.length, 1); assert.equal(contractNode.props.contracts[0].product, 'Cloud 101');
  const contractTable = (contractNode.type as React.FunctionComponent<any>)(contractNode.props) as React.ReactElement<any>;
  assert.match(renderToStaticMarkup(contractTable), /coste repartido proporcionalmente, no real/);
  const m = h.ui.publishedSelection([model.clients[0].contracts[0], model.clients[0].contracts[1]]);
  assert.equal(m.cost, 126); assert.equal(m.margin, 674); assert.equal(m.marginPct, 84.25);
  assert.equal(m.monthly.length, 2);
  const native = structuredClone(model.clients[0].contracts[0]);
  native.monthly[0][5] = 1.23; native.monthly[1][5] = -0.22;
  native.monthly[0][6] = 20; native.monthly[1][6] = 30;
  const canonical = h.ui.publishedSelection([native]);
  assert.equal(canonical.margin, 1.01, 'suma del margen mensual nativo, nunca ingreso menos coste');
  assert.equal(canonical.marginPct, 2.02, 'ratio sobre base mensual nativa sumada');
});

test('PR22 Draxton: bandera conservada, sin margen individual y null no transformado en cero', () => {
  const model = buildPublishedPeriodModel(fixture()), h = harness();
  model.clients[0].contracts[0].costInDraxtonGroup = true;
  model.clients[0].contracts[0].monthly[0][4] = null;
  const before = JSON.stringify(model); freeze(model);
  const selected = h.ui.selectedClients(model, 'INTERNET', 'Red propia');
  assert.equal(selected[0].contracts[0].costInDraxtonGroup, true);
  assert.equal(selected[0].margin, null); assert.equal(selected[0].marginPct, null);
  assert.equal(selected[0].cost, null); assert.equal(selected[0].pending, true);
  const product = h.render(h.ui.ProductDetail, { model, product: model.products[0] });
  const clients = findTable(product, h.kit, 'Clientes anuales Red propia');
  const node = clients.props.expand(clients.props.rows[0]), table = node.type(node.props);
  const html = renderToStaticMarkup(table) + renderToStaticMarkup(table.props.expand(table.props.rows[0]));
  assert.match(html, /coste en bloque Draxton \(grupo\)/);
  assert.equal(JSON.stringify(model), before);
});

test('PR22 arquitectura: sólo presentación publicada; sin operaciones, matriz, transporte ni raw payload', () => {
  const source = fs.readFileSync(path.join(root, app + 'PublishedPeriodDetails.tsx'), 'utf8');
  assert.doesNotMatch(source, /\bfetch\s*\(|process\.env|prisma|localStorage|dangerouslySetInnerHTML|red-componentes|buildReport/);
});

test('PR22 catálogo: mismo localizador comparte referencia, nunca importe, estado ni proveedor', () => {
  const input = fixture(), row = input.reports[0].clients[0].contracts[0];
  const source = row.costSources[0];
  row.costSources.push({ ...source, amount: 7.13 }, { ...source, status: 'ESTIMADO', amount: -0.01 },
    { ...source, provider: 'Proveedor distinto', amount: null }, { ...source, component: 'RIPE', amount: 0 });
  const original = buildPublishedPeriodModel(input), model = JSON.parse(JSON.stringify(original)); freeze(model);
  const contract = model.clients[0].contracts[0], assignments = contract.details[0][1];
  assert.equal(assignments[0][0], assignments[3][0], 'misma identidad, importe independiente');
  for (const i of [4, 5, 6]) assert.notEqual(assignments[0][0], assignments[i][0], 'estado/proveedor/componente forman identidad');
  const decoded = resolvePublishedContractDetails(model, contract)[0].components;
  assert.deepEqual(decoded.map(s => s.amount), [10, -2, 5, 7.13, -0.01, null, 0]);
  assert.equal(decoded[0].sourceId, decoded[4].sourceId);
  for (const bad of [-1, 0.5, NaN, Infinity, model.evidence.sources.length, Number.MAX_SAFE_INTEGER, '0', null]) {
    assert.throws(() => resolvePublishedCost(model, [bad as number, 1]), /EVIDENCE_INDEX_INVALID/);
    const broken = structuredClone(model.clients[0].contracts[0]); broken.details[0][0] = bad as number;
    assert.throws(() => resolvePublishedContractDetails(model, broken), /EVIDENCE_INDEX_INVALID/);
    const product = { ...model.products[0], componentSources: [[bad, 0, 1]] };
    assert.throws(() => resolvePublishedProductSources(model, product as any), /EVIDENCE_INDEX_INVALID/);
  }
  for (const bad of [NaN, Infinity, undefined, '1']) assert.throws(() => resolvePublishedCost(model, [0, bad as number]), /EVIDENCE_AMOUNT_INVALID/);
  const truncated = { ...contract, details: contract.details.slice(1) };
  assert.throws(() => resolvePublishedContractDetails(model, truncated), /EVIDENCE_MONTH_CENSUS_INVALID/);
  assert.equal(resolvePublishedCost(model, [0, null]).amount, null);
  const polluted = structuredClone(model);
  Object.assign(polluted.evidence.sources[0], { employee: 'PRIVATE_DECODE', sourceGraph: 'PRIVATE_DECODE' });
  Object.assign(polluted.evidence.terms[0], { config: 'PRIVATE_DECODE' });
  assert.doesNotMatch(JSON.stringify(resolvePublishedContractDetails(polluted, polluted.clients[0].contracts[0])), /PRIVATE_DECODE/);
});

const preparedPath = '/home/ubuntu/rentabilidad-20261124/privado/20261206-pr18-production-caches-prepare.json.prepared.json';
test('PR22 corpus preparado: saldo exacto por factura/mes/proveedor/estado/componente tras JSON', { skip: !fs.existsSync(preparedPath) }, () => {
  const prepared = JSON.parse(fs.readFileSync(preparedPath, 'utf8'));
  const reports: Report[] = prepared.detail.real.rows.map((r: any) => r.report).filter((r: Report) => r.period <= '2026-11');
  const model = freeze(JSON.parse(JSON.stringify(buildPublishedPeriodModel({ year: '2026', reports,
    summary: prepared.summary.rows.find((s: FastSummary) => s.period === '2026-12') }))));
  const h = harness();
  // Raw-source oracle, independent of the catalog, resolvers and UI balance helper.
  const project = (rows: any[], month: string) => (rows ?? []).filter(s => !/^GGCC:/i.test(String(s.source ?? ''))
    && !/personal|n[oó]mina/i.test(String(s.method ?? ''))).map(s => ({ month,
      component: ['TEMPLUS','XOC','COGENT','RIPE'].includes(s.component) ? s.component : null,
      provider: typeof s.provider === 'string' && s.provider.trim() ? s.provider : null,
      status: ['REAL','ESTIMADO','PENDIENTE','REFERENCIA'].includes(s.status) ? s.status : 'PENDIENTE',
      sourceId: typeof s.source === 'string' && /^(factura:|estimacion:|COSTES_XLSX_INITIAL|AUTO_LAST_KNOWN_EXTERNAL)/.test(s.source)
        ? s.source : typeof s.sourceId === 'string' && s.sourceId.trim() ? s.sourceId : null,
      amount: typeof s.amount === 'number' && Number.isFinite(s.amount) ? Math.sign(s.amount) * Math.round((Math.abs(s.amount) + Number.EPSILON) * 100) / 100 : null }));
  type Source = ReturnType<typeof project>[number];
  const provider = (s: Source) => s.provider || s.component || 'Proveedor sin identificar';
  const key = (s: Source) => s.sourceId === null ? null : JSON.stringify([s.month, provider(s), s.component, s.status, s.sourceId]);
  const scope = (s: Source) => JSON.stringify([s.month, provider(s)]);
  const total = (rows: Source[]) => rows.some(r => r.amount === null) ? null : rows.reduce((n, s) => n + Math.sign(s.amount!) * Math.round((Math.abs(s.amount!) + Number.EPSILON) * 100), 0) / 100;
  const allocated = new Map<string, Source[]>(), unknown = new Set<string>();
  for (const r of reports) for (const c of r.clients) for (const k of c.contracts) for (const s of project(k.costSources, r.period)) {
    const id = key(s); if (id === null) unknown.add(scope(s)); else allocated.set(id, [...(allocated.get(id) ?? []), s]);
  }
  let checked = 0;
  for (const product of model.products) {
    const groups = new Map<string, Source[]>();
    reports.flatMap(r => project(r.products.find(p => p.product === product.product)?.sources, r.period)).forEach((s, i) => {
      const id = key(s) ?? `anonymous-${i}`; groups.set(id, [...(groups.get(id) ?? []), s]);
    });
    const expected = [...groups].map(([id, sources]) => {
      const s = sources[0], identity = key(s), amount = total(sources), matches = allocated.get(identity!) ?? [];
      const assigned = identity === null || unknown.has(scope(s)) ? null : matches.length ? total(matches) : 0;
      return [id, amount, assigned, amount === null || assigned === null ? null : Math.round((amount - assigned) * 100) / 100];
    });
    const actual = Array.from(h.ui.publishedUnallocated(model, product, model.clients.flatMap((c: any) => c.contracts)),
      (r: any) => [r.key, r.total, r.allocated, r.residual]);
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)), product.product);
    checked += actual.length;
  }
  assert.ok(checked > 1000, `censo de saldos reales completo: ${checked}`);
  console.log(`PR22 saldos reales exactos comprobados: ${checked}`);
});

test('PR22 privacidad: sourceId alternativo no permite GGCC/config/nómina ni pierde el importe', () => {
  const input = fixture(), contract = input.reports[0].clients[0].contracts[0];
  for (const sourceId of ['GGCC:PRIVATE_CONFIG', 'config:PRIVATE_CONFIG', 'nomina:PRIVATE_STAFF', 'PRIVATE_ARBITRARY']) {
    contract.costSources.push({ sourceId, amount: -1.23, status: 'ESTIMADO', provider: 'Proveedor público' });
  }
  const model = buildPublishedPeriodModel(input), decoded = resolvePublishedContractDetails(model, model.clients[0].contracts[0]);
  assert.doesNotMatch(JSON.stringify(model), /PRIVATE_CONFIG|PRIVATE_STAFF|PRIVATE_ARBITRARY/);
  assert.deepEqual(decoded[0].components.slice(-4).map(s => [s.sourceId, s.amount]), Array.from({ length: 4 }, () => [null, -1.23]));
});
