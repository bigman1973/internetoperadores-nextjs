import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FastSummary } from '../lib/rentabilidad/fast-summary';
import { PUBLISHED_PERIOD_VERSION, resolvePublishedContractDetails, resolvePublishedProductSources } from '../app/admin/rentabilidad/published-period-model';
import type { PublishedPeriodModel } from '../app/admin/rentabilidad/published-period-model';

// SYNTHETIC_FIXTURE_ONLY. Real TSX -> transpileModule -> closed VM -> React SSR.
// No private corpus, HTTP, DB, credentials, users, sessions, engine or browser.
// CSS/font side effects, next/dynamic transport and the new PR25 Red child are replaced.
// The Red child has its own real SSR/unit coverage. The kit,
// FilterTable, annual client/details, selector and compact summary are REAL.
// PR25 Structure/AnnualServices panels are also real pure TSX, never their readers.
const root = path.resolve(__dirname, '..');
const app = 'app/admin/rentabilidad/';
const files = [
  'PublishedPeriodClient.tsx', 'PublishedPeriodDetails.tsx', 'PeriodModeSelector.tsx',
  'published-period-query.ts', 'FastSummaryClient.tsx', 'CompactBusinessSummary.tsx',
  'summary-format.ts', 'CostReviewPanel.tsx', 'StructureGroupPanel.tsx', 'AnnualServicesPanel.tsx',
  'AnnualRegistryPanel.tsx', 'DocumentaryStructurePanel.tsx', 'documentary-view.ts',
  'DerivedPublicationNotice.tsx', 'InvoiceMissingPanel.tsx',
].map(file => app + file).concat('components/io-ui/kit.tsx');
let networkCalls = 0;
const originalFetch = globalThis.fetch;
const offlineFetch = (() => { networkCalls++; throw Error('PR21_UI_OFFLINE_NO_HTTP'); }) as typeof fetch;
globalThis.fetch = offlineFetch;
process.on('exit', () => { globalThis.fetch = originalFetch; assert.equal(networkCalls, 0); });

export function loadPublishedPeriodUi(react: object = React, { realPublicationNotice = false }: { realPublicationNotice?: boolean } = {}) {
  const modules = new Map<string, { exports: any }>();
  const loaded: string[] = [], assignments: string[] = [], history: string[] = [];
  const browser = {
    location: { hash: '#productos', pathname: '/admin/rentabilidad', search: '?month=2026-12&mode=real', assign: (href: string) => assignments.push(href) },
    history: { replaceState: (_state: unknown, _title: string, href: string) => history.push(href) },
    addEventListener() {}, removeEventListener() {},
  };
  function load(relative: string): any {
    const normalized = path.relative(root, path.resolve(root, relative));
    assert.ok(files.includes(normalized), `PR21_UI_UNEXPECTED_MODULE: ${normalized}`);
    if (modules.has(normalized)) return modules.get(normalized)!.exports;
    const module = { exports: {} as any }; modules.set(normalized, module); loaded.push(normalized);
    const source = fs.readFileSync(path.join(root, normalized), 'utf8');
    const output = ts.transpileModule(source, { fileName: normalized, reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    assert.equal(output.diagnostics?.length, 0);
    vm.runInNewContext(output.outputText, { module, exports: module.exports, URLSearchParams, AbortController,
      window: browser, fetch: offlineFetch,
      require(name: string) {
        if (name === 'react') return normalized === app + 'InvoiceMissingPanel.tsx' ? React : react;
        // Real pure decoders only; do not widen the closed VM's module graph.
        if (name === './published-period-model') return { resolvePublishedContractDetails, resolvePublishedProductSources };
        if (name === 'react/jsx-runtime') return jsx;
        if (name === './io-ui.css' || name === './compact-summary.css') return {};
        if (name === './RedProviderTable') return { __esModule: true, default: () => null };
        // Legacy annual fixtures omit publicationStatus. Do not invent a notice
        // or load its request path; its real component is covered separately.
        if (name === './DerivedPublicationNotice' && !realPublicationNotice) return { __esModule: true, default: ({ publicationStatus }: { publicationStatus?: unknown }) => {
          assert.equal(publicationStatus, undefined, 'PR21_UI_NOTICE_REQUIRES_ABSENT_STATUS');
          return null;
        } };
        if (normalized === 'components/io-ui/kit.tsx' && name === './fonts') return { ioFontClasses: '' };
        if (name === 'next/dynamic') return { __esModule: true, default: () => normalized === app + 'PublishedPeriodClient.tsx'
          ? (props: object) => React.createElement(load(app + 'PublishedPeriodDetails.tsx').default, props)
          : () => { throw Error('PR21_UI_LEGACY_DETAIL_FORBIDDEN'); } };
        if (name === '@/components/io-ui/kit') return load('components/io-ui/kit.tsx');
        if (name.startsWith('./')) {
          const base = path.posix.join(path.posix.dirname(normalized), name);
          const target = [base, base + '.ts', base + '.tsx'].find(file => files.includes(file));
          if (target) return load(target);
        }
        throw Error(`PR21_UI_UNEXPECTED_IMPORT: ${name}`);
      },
    }, { filename: normalized, timeout: 3000 });
    return module.exports;
  }
  return { load, loaded, browser, assignments, history };
}
const ui = loadPublishedPeriodUi();
const Client = ui.load(app + 'PublishedPeriodClient.tsx').default;
const Details = ui.load(app + 'PublishedPeriodDetails.tsx').default;
const Selector = ui.load(app + 'PeriodModeSelector.tsx').default;
const kit = ui.load('components/io-ui/kit.tsx');
const compact = ui.load(app + 'CompactBusinessSummary.tsx');
const months = Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const PERSONAL_SCOPE_LITERAL = 'Personal imputado: David (91 %) y Esteve. Técnicos de Draxton incluidos en el coste de Draxton. Estructura (Lorena y dirección) no incluida.';
const PROPORTIONAL_LITERAL = 'coste repartido proporcionalmente, no real';
const metric = (id: string, patch: object = {}) => ({ id, label: id, income: 1500, cost: 600, knownCost: 550, estimatedCost: 50,
  margin: 900, marginPct: 60, personal: 300, afterPersonal: 600, afterPersonalMarginPct: 40,
  marginIncome: 1500, excludedMarginIncome: 0, weightPct: 20, weightInBlockPct: null,
  status: 'ESTIMADO', personalEstimated: true, provisional: true, costCoverageComplete: false, ...patch });
const analytical = (patch: object = {}) => ({ income: 100, costReal: 30, costEstimated: 10, cost: 40,
  margin: 60, marginIncome: 100, marginPct: 60, pending: false, estimated: true, ...patch });
const amounts = (month: string): [string, number, number, number, number, number, number, boolean] => [month, 100, 30, 10, 40, 60, 100, false];
function fixture(monthCount: 11 | 12 = 11): { summary: FastSummary; model: PublishedPeriodModel } {
  const months = Array.from({ length: monthCount }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  const through = months.at(-1)!, excludedOpenMonths = monthCount === 12 ? [] : ['2026-12'];
  const monthly = months.map((month, index) => ({ month,
    blocks: [metric('IO_TELECOM', { afterPersonal: month === '2026-06' ? 7499 : 600 + index }),
      metric('DRAXTON_RECURRENTE', { income: 1300 + index, cost: 700 + index }),
      metric('INSTALACIONES_PROYECTOS', { installationSubgroups: [metric('INSTALACIONES_DRAXTON', { income: 100 + index }), metric('INSTALACIONES_RESTO')] }),
      metric('IT_EXTERNO'), metric('MAYORISTA')], total: metric('TOTAL'), unclassified: metric('SIN_CLASIFICAR'),
  }));
  const recurring = metric('DRAXTON_RECURRENTE', { income: monthly.reduce((sum, row) => sum + row.blocks[1].income, 0), cost: monthly.reduce((sum, row) => sum + row.blocks[1].cost, 0) });
  const projects = metric('INSTALACIONES_DRAXTON', { income: monthly.reduce((sum, _row, i) => sum + 100 + i, 0) });
  const blocks = [metric('IO_TELECOM'), recurring,
    metric('INSTALACIONES_PROYECTOS', { installationSubgroups: [projects, metric('INSTALACIONES_RESTO')] }),
    metric('IT_EXTERNO'), metric('MAYORISTA')];
  const ytd = { closedThrough: through, excludedOpenMonths, blocks, unclassified: metric('SIN_CLASIFICAR', { income: -123.45 }),
    total: metric('TOTAL', { income: 1234567, cost: 741258, margin: 493309, marginPct: 39.96, afterPersonal: 382198, afterPersonalMarginPct: 30.96 }),
    reconciliation: { fiscalReconciled: false, overlap: 'UNKNOWN', ledgerToAnalyticalDifference: null } };
  const selected = { ...ytd, month: '2026-12', closedThrough: undefined, blocks: blocks.map(row => metric(row.id, { income: 912345678 })),
    total: metric('TOTAL', { income: 912345678, cost: 823456789, margin: -734567890, afterPersonal: -645678901 }),
    unclassified: metric('SIN_CLASIFICAR', { income: 55667788 }),
    periodState: { state: 'ABIERTO', reason: 'SELECTED_DECEMBER_ONLY_SENTINEL', asOf: '2026-12-06' } };
  const summary = { period: '2026-12', selected, ytd, selectedMaterial: null, ytdMaterial: null,
    engine: 'synthetic-published-only', revision: '21', snapshot: { id: 'synthetic-publication', version: 21, sourceHash: 'synthetic' }, preparedAt: '2026-12-06T00:00:00.000Z' } as unknown as FastSummary;
  const attributionMonth = { product: 'Cloud 101', providerCost: 248.75, providerReal: 200, providerEstimated: 48.75,
    directCost: 0, residual: null, unattributedBalance: 248.75, proportional: true, direct: [], pendingReason: 'SYNTHETIC atribución sin acreditar' };
  const contract = { ...analytical(), contractCode: 'SYNTH-K1', product: 'Cloud 101', monthly: months.map(amounts), details: months.map(() => [0, []]), accountMonths: null, licenseMonths: null, proportionalCost: true, costInDraxtonGroup: false };
  const clients = [{ ...analytical(), clientCode: 'SYNTH-C1', clientName: 'SYNTHETIC cliente uno', contractCount: 1, monthly: months.map(amounts), contracts: [contract] },
    { ...analytical({ cost: null, margin: null, marginPct: null, pending: true }), clientCode: 'SYNTH-C2', clientName: 'SYNTHETIC cliente dos', contractCount: 1,
      monthly: [amounts('2026-11')], contracts: [{ ...contract, contractCode: 'SYNTH-K2', proportionalCost: false, costInDraxtonGroup: true, cost: null, margin: null, marginPct: null, pending: true }] }];
  const products = [{ ...analytical(), product: 'Cloud 101', contractCount: 2, clientCount: 2, monthly: months.map(amounts),
    clients: clients.map(client => ({ ...analytical(), clientCode: client.clientCode, clientName: client.clientName, contractCodes: client.contracts.map(row => row.contractCode) })),
    category: 'BACKUP Y CLOUD', componentSources: [], attribution: { ...attributionMonth, label: PROPORTIONAL_LITERAL, months: [{ ...attributionMonth, month: '2026-11' }] } }];
  const zoom = months.map((month, index) => ({ customer: `SYNTHETIC Zoom ${month}`, sale: { id: `synth-sale-${index}`, number: `SYNTH-Z/${index + 1}`, month },
    purchases: [{ sourceId: `synth-purchase-${index}`, number: `SYNTH-P/${index + 1}`, originalMonth: '2026-01', destinationMonth: month, cost: 1200 + index, status: 'REAL' }],
    originalMonths: ['2026-01'], destinationMonth: month, income: 2400 + index, cost: 1200 + index, margin: 1200, status: 'REAL', matchStatus: 'MATCHED_EXACT_CUSTOMER', alerts: [] }));
  const model = { version: PUBLISHED_PERIOD_VERSION, evidence: { sources: [], terms: [{ tariff: null, provider: null, speedMbps: null, contractedIncome: null }] }, year: '2026', from: months[0], through, months, excludedOpenMonths,
    summary: ytd, monthly, products, clients, zoom, draxton: { recurring, projects,
      monthly: monthly.map((row, i) => ({ month: row.month, recurring: row.blocks[1], projects: metric('INSTALACIONES_DRAXTON', { income: 100 + i }) })) } } as unknown as PublishedPeriodModel;
  return { summary, model };
}
function freeze<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
function elements(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...elements(tree.props.children)];
}
function table(html: string, label: string) {
  const start = html.indexOf(`<table aria-label="${label}">`);
  assert.notEqual(start, -1, label);
  return html.slice(start, html.indexOf('</table>', start) + '</table>'.length);
}
const bodyRows = (html: string) => [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].map(match => match[0]);
const blockRow = (html: string, id: string) => { const row = html.match(new RegExp(`<tr[^>]*data-business-block="${id}"[^>]*>[\\s\\S]*?<\\/tr>`)); assert.ok(row, id); return row[0]; };
const annual = (data = fixture(), view = 'resumen') => renderToStaticMarkup(<Client initialSummary={data.summary} initialModel={data.model} initialView={view} />);
const detail = (model: PublishedPeriodModel, view: string) => renderToStaticMarkup(<Details model={model} view={view} />);
// PR25 wraps the active view and the pure sibling panels in a Fragment. Inspect
// the first real view component; full SSR above still renders every sibling.
function activeDetail(panel: React.ReactElement<any>): React.ReactElement<any> {
  if (panel.type !== React.Fragment) return panel;
  const child = React.Children.toArray(panel.props.children)[0];
  assert.ok(React.isValidElement(child), 'Published details must retain its active view');
  assert.equal(typeof child.type, 'function');
  return child;
}
function viewTable(model: PublishedPeriodModel, view: string, label: string) {
  if (view === 'clientes') {
    const harness = hooksHarness(), DetailsWithHooks = harness.load(app + 'PublishedPeriodDetails.tsx').default;
    const panel = activeDetail(DetailsWithHooks({ model, view }));
    const tree = harness.render(panel.type, panel.props);
    const RealTable = harness.load('components/io-ui/kit.tsx').FilterTable;
    const node = elements(tree).find(node => node.type === RealTable && node.props.ariaLabel === label);
    assert.ok(node, label); return node;
  }
  const panel = activeDetail(Details({ model, view }));
  const tree = (panel.type as React.FunctionComponent<any>)(panel.props);
  const node = elements(tree).find(node => node.type === kit.FilterTable && node.props.ariaLabel === label);
  assert.ok(node, label); return node;
}
function hooksHarness() {
  let active = false, index = 0; const states: any[] = [];
  const react = { ...React,
    useState(initial: any) {
      if (!active) return React.useState(initial);
      const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
      return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(initial: any) { if (!active) return React.useRef(initial); const i = index++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
    useMemo(compute: any, deps: any) { return active ? compute() : React.useMemo(compute, deps); },
    useEffect(effect: any, deps: any) { if (!active) React.useEffect(effect, deps); },
  };
  const isolated = loadPublishedPeriodUi(react);
  return { ...isolated, render(Component: any, props: object) { index = 0; active = true; try { return Component(props); } finally { active = false; } } };
}

test('PR21 01 selector REAL: Año usa URL period=2026, conserva sólo hash anual y elimina month/mode', () => {
  const tree = Selector({ month: '2026-12' });
  const select = elements(tree).find(node => node.type === 'select')!;
  assert.equal(select.props['aria-label'], 'Tipo de período de rentabilidad');
  for (const hash of ['#resumen', '#productos', '#clientes', '#draxton', '#reglas', '#excel']) {
    ui.browser.location.hash = hash; select.props.onChange({ target: { value: 'year' } });
    const href = ui.assignments.at(-1)!;
    assert.equal(href, `/admin/rentabilidad?period=2026${['#reglas', '#excel'].includes(hash) ? '' : hash}`);
    assert.doesNotMatch(href, /month|mode|contratado|recalcul/);
  }
  ui.browser.location.hash = '#productos';
  select.props.onChange({ target: { value: 'month' } });
  assert.equal(ui.assignments.at(-1), '/admin/rentabilidad?month=2026-12&mode=real#productos');
});

test('PR21 02 selector anual seleccionado y regreso al mes publicado, no al diciembre abierto', () => {
  const html = annual();
  assert.match(html, /<option value="year" selected="">Año 2026 \(acumulado\)<\/option>/);
  assert.match(html, /aria-label="Volver a un mes publicado"[^>]*value="2026-11"/);
  assert.match(html, /Rentabilidad · Año 2026 \(acumulado\)/);
});

test('PR21 03 cuatro cards proceden de YTD, jamás selected diciembre', () => {
  const data = fixture(), html = annual(data);
  assert.equal((html.match(/class="kpi"/g) ?? []).length, 4);
  const cards = html.slice(html.indexOf('class="kpis"'), html.indexOf('<main'));
  for (const field of ['income', 'cost', 'margin', 'afterPersonal'] as const) assert.ok(cards.includes(ui.load(app + 'summary-format.ts').summaryValue(data.summary.ytd.total[field])));
  assert.match(html, /11 meses/);
  for (const value of Object.values(data.summary.selected.total).filter(value => typeof value === 'number' && Math.abs(value) > 10000000)) assert.ok(!html.includes(kit.eur(value)), 'selected December must not leak into annual UI');
  assert.doesNotMatch(html, /SELECTED_DECEMBER_ONLY_SENTINEL/);
});

test('PR21 04 aviso diciembre ABIERTO fuera del acumulado, provisional y sin cierre fiscal', () => {
  const html = annual();
  assert.match(html, /dic 2026: mes abierto, fuera del acumulado/);
  assert.match(html, /Provisional · incluye estimaciones/);
  assert.match(html, /No es cierre fiscal/);
  assert.match(html, /Se suman los meses publicados sin cambiar sus cifras/);
});

test('PR21 05 comparativa mensual oculta y navegación anual de sólo consulta', () => {
  const html = annual();
  assert.doesNotMatch(html, /<h2>Mes seleccionado|Comparativa mensual|Acciones \/ Excel \/ Recalcular|href="#reglas"|href="#excel"|href="#alertas"|mode=contratado/);
  assert.match(html, /Sin comparativa con el año anterior: no hay datos publicados de 2025/);
  assert.match(html, /Acumulado publicado · solo consulta/);
  assert.equal((html.match(/<nav class="tabs"/g) ?? []).length, 1);
  for (const view of ['resumen', 'productos', 'clientes', 'draxton']) assert.ok(html.includes(`href="#${view}"`));
});

test('PR21 06 resumen REAL tiene siete columnas, cinco bloques + residual + total y nota PERSONAL literal', () => {
  const html = annual(), content = table(html, 'Acumulado enero–2026-11');
  const head = content.match(/<thead>[\s\S]*?<\/thead>/)![0];
  assert.equal((head.match(/<th\b/g) ?? []).length, 7);
  for (const label of ['Bloque', 'Facturación', 'Coste', 'Margen', 'Margen %', 'Después de personal', 'Después de personal %']) assert.ok(head.includes(label), label);
  assert.equal((content.match(/data-business-block=/g) ?? []).length, 6);
  for (const id of ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA', 'SIN_CLASIFICAR']) assert.equal((blockRow(content, id).match(/<(?:th|td)\b/g) ?? []).length, 7);
  const total = content.match(/<tr[^>]*class="[^"]*compact-summary-total[^"]*"[^>]*>[\s\S]*?<\/tr>/g) ?? [];
  assert.equal(total.length, 1);
  assert.equal((total[0].match(/<(?:th|td)\b/g) ?? []).length, 7);
  assert.match(total[0], /Total · incluye sin clasificar/);
  assert.equal(compact.PERSONAL_SCOPE_NOTE, PERSONAL_SCOPE_LITERAL);
  assert.ok(html.indexOf(PERSONAL_SCOPE_LITERAL) > html.indexOf('</table>'));
});

test('PR21 07 desglose público conserva los once meses y junio IO después de personal 7.499,00 sin recalcular', () => {
  const data = fixture(), content = table(annual(data), 'Meses incluidos en el acumulado');
  assert.equal(bodyRows(content).length, 12);
  for (const month of months) assert.ok(content.includes(`month=${month}&amp;mode=real`));
  const june = bodyRows(content).find(row => row.includes('month=2026-06'))!;
  assert.match(june, /7\.499,00 €/);
  assert.doesNotMatch(content, /month=2026-12|dic 2026/);
});

test('PR21 08 productos: expand es callback REAL y despliega todos los clientes del DTO', () => {
  const data = fixture(), node = viewTable(data.model, 'productos', 'Productos del año');
  assert.equal(typeof node.props.expand, 'function');
  assert.equal(node.type, kit.FilterTable);
  const html = renderToStaticMarkup(node.props.expand(data.model.products[0]));
  assert.match(html, /data-annual-product="Cloud 101"/);
  for (const client of data.model.products[0].clients) {
    assert.ok(html.includes(client.clientName)); assert.ok(html.includes(client.clientCode));
    for (const code of client.contractCodes) assert.ok(html.includes(code));
  }
  assert.match(html, /Clientes anuales Cloud 101/);
  assert.match(html, /Meses de Cloud 101/);
});

test('PR21 09 FilterTable REAL: plegado por defecto, click abre clientes y segundo click cierra', () => {
  const data = fixture(), node = viewTable(data.model, 'productos', 'Productos del año');
  const harness = hooksHarness(), Table = harness.load('components/io-ui/kit.tsx').FilterTable;
  let tree = harness.render(Table, node.props);
  assert.doesNotMatch(renderToStaticMarkup(tree), /SYNTHETIC cliente uno|data-annual-product/);
  const control = () => elements(tree).find(element => element.type === 'button' && element.props['aria-label'] === 'Ver detalle')!;
  assert.equal(control().props['aria-expanded'], false);
  control().props.onClick({ stopPropagation() {} }); tree = harness.render(Table, node.props);
  assert.equal(control().props['aria-expanded'], true);
  assert.match(renderToStaticMarkup(tree), /SYNTHETIC cliente uno/);
  assert.match(renderToStaticMarkup(tree), /SYNTHETIC cliente dos/);
  control().props.onClick({ stopPropagation() {} }); tree = harness.render(Table, node.props);
  assert.equal(control().props['aria-expanded'], false);
  assert.doesNotMatch(renderToStaticMarkup(tree), /data-annual-product/);
});

test('PR21 10 clientes/contratos únicos: expand anidado, evidencia mensual y etiquetas PR20', () => {
  const data = fixture(), node = viewTable(data.model, 'clientes', 'Clientes del año');
  assert.equal(typeof node.props.expand, 'function');
  const html = renderToStaticMarkup(node.props.expand(data.model.clients[0]));
  assert.match(detail(data.model, 'clientes'), /Contratos únicos/);
  assert.match(html, /Contratos anuales SYNTH-C1/);
  assert.match(html, /SYNTH-K1/);
  assert.match(html, /coste repartido proporcionalmente, no real/);
  const nested = elements(node.props.expand(data.model.clients[0])).find(element => typeof element.type === 'function' && element.props.contracts)!;
  assert.ok(nested, 'Componente real de contratos seleccionados');
  const contractTable = (nested.type as React.FunctionComponent<any>)(nested.props) as React.ReactElement<any>;
  assert.equal(contractTable.type, node.type, 'FilterTable real del mismo arnés, no mock');
  assert.deepEqual(contractTable.props.rows.map((row: any) => row.contractCode), ['SYNTH-K1']);
  assert.equal(typeof contractTable.props.expand, 'function');
  const monthly = renderToStaticMarkup(contractTable.props.expand(data.model.clients[0].contracts[0]));
  for (const month of months) assert.ok(monthly.includes(kit.monthLabel(month)));
});

test('PR21 11 Zoom muestra todos los meses de venta y coste íntegro en destino, nunca mensualiza', () => {
  const data = fixture(), content = table(detail(data.model, 'productos'), 'Zoom anual por cliente y mes de venta');
  assert.equal(bodyRows(content).length, 12);
  for (const row of data.model.zoom) {
    assert.equal(content.split(row.sale!.number + '<').length - 1, 1);
    assert.ok(content.includes(`Mes de venta: ${kit.monthLabel(row.sale!.month)}`));
    assert.ok(content.includes(`${row.purchases[0].originalMonth} → ${row.destinationMonth}`));
    assert.ok(content.includes(kit.eur(row.cost, 2)));
  }
  assert.match(detail(data.model, 'productos'), /sin mensualizar/);
  assert.match(detail(data.model, 'productos'), /No aditivo al producto ni a los bloques/);
  const january = bodyRows(content)[1]; assert.match(january, /1200,00 €|1\.200,00 €/); assert.doesNotMatch(january, />100,00 €/);
});

test('PR21 12 Zoom sin compra/venta conserva pendiente y mes origen, null no se convierte en cero', () => {
  const data = fixture();
  data.model.zoom = [
    { ...data.model.zoom[0], cost: null, margin: null, purchases: [], matchStatus: 'MISSING_PURCHASE' },
    { ...data.model.zoom[1], sale: null, income: null, margin: null, destinationMonth: '2026-02', matchStatus: 'UNMATCHED_PURCHASE' },
  ];
  const content = table(detail(data.model, 'productos'), 'Zoom anual por cliente y mes de venta');
  assert.match(content, /Sin compra acreditada · pendiente, no cero/);
  assert.match(content, /Venta sin coste acreditado/);
  assert.match(content, /Compra sin venta casada/);
  assert.match(content, /Mes conservado: feb 2026/);
  assert.match(content, />—<\/td>/);
  assert.doesNotMatch(content, />0,00 €<\/td>/);
});

test('PR21 13 PR20 proporcional literal, residual null pendiente y saldo conocido explicativo no aditivo', () => {
  const data = fixture(), node = viewTable(data.model, 'productos', 'Productos del año');
  const html = renderToStaticMarkup(node.props.expand(data.model.products[0]));
  assert.ok(html.includes(PROPORTIONAL_LITERAL));
  assert.match(html, /no de consumo ni factura individual acreditados/);
  const residual = table(html, 'Coste sin cliente Cloud 101');
  assert.match(residual, /pendiente \/ no acreditado/);
  assert.match(residual, /248,75 €/);
  assert.match(residual, /No demuestra que no se haya facturado al cliente ni es otro coste a sumar/);
  assert.doesNotMatch(residual, />0,00 €/);
  assert.match(html, /Atribución pendiente; no coste cero/);
});

test('PR21 14 atribución conserva céntimos, estimado no real, abonos negativos y cero sólo acreditado', () => {
  const data = fixture(), product = data.model.products[0];
  product.attribution!.residual = -5.25; product.attribution!.unattributedBalance = -5.25;
  const node = viewTable(data.model, 'productos', 'Productos del año');
  let html = renderToStaticMarkup(node.props.expand(product));
  assert.match(table(html, 'Coste sin cliente Cloud 101'), /−5,25 €/);
  assert.match(html, /estimado, no real: 48,75 €/);
  product.attribution!.residual = 0;
  html = renderToStaticMarkup(node.props.expand(product));
  assert.match(table(html, 'Coste sin cliente Cloud 101'), />0,00 €<\/td>/);
});

test('PR21 15 Draxton grupo: recurrente/proyectos publicados, sin multiplicar cuota ni proyección viva', () => {
  const data = fixture(), html = detail(data.model, 'draxton'), content = table(html, 'Draxton acumulado publicado');
  assert.equal(bodyRows(content).length, 3);
  for (const metric of [data.model.draxton.recurring, data.model.draxton.projects!]) assert.ok(content.includes(kit.eur(metric.income, 2)));
  assert.match(content, /Draxton recurrente/); assert.match(content, /Instalaciones Draxton · proyectos/);
  assert.match(html, /no se multiplica la cuota ni se usa una proyección viva de GGCC/);
  assert.match(html, /comisión de Josep Verdura ya está incluida una vez/);
  assert.ok(html.includes(PERSONAL_SCOPE_LITERAL));
  assert.equal(bodyRows(table(html, 'Draxton mensual dentro del año')).length, 12);
  const clients = detail(data.model, 'clientes');
  assert.match(clients, /href="#draxton"[^>]*>coste en bloque Draxton \(grupo\)/);
  assert.match(clients, /no se divide por sociedades por suposición/);
  assert.equal(networkCalls, 0);
});

test('PR21 16 privacidad, escaping y DTO congelado: jamás renderizar campos arbitrarios ni PII auxiliar', () => {
  const data = fixture(), injection = '<script>SYNTHETIC</script> & <img src=x onerror="synthetic">';
  data.model.clients[0].clientName = injection; data.model.products[0].clients[0].clientName = injection;
  data.model.zoom[0].customer = injection;
  for (const object of [data.summary, data.model, data.model.products[0], data.model.clients[0], data.model.zoom[0], data.model.draxton.recurring]) {
    Object.assign(object, { employees: 'PRIVATE_EXTRA_SENTINEL', personalCost: 'PRIVATE_EXTRA_SENTINEL', rawPayload: 'PRIVATE_EXTRA_SENTINEL', credential: 'PRIVATE_EXTRA_SENTINEL' });
  }
  const before = JSON.stringify(data); freeze(data);
  const node = viewTable(data.model, 'productos', 'Productos del año');
  const html = annual(data) + detail(data.model, 'productos') + detail(data.model, 'clientes') + detail(data.model, 'draxton') + renderToStaticMarkup(node.props.expand(data.model.products[0]));
  assert.equal(JSON.stringify(data), before);
  assert.match(html, /&lt;script&gt;SYNTHETIC&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script|<img|PRIVATE_EXTRA_SENTINEL|\[object Object\]|assignmentIds|scheduler\.env|production-backup\.env/);
});

test('PR21 17 arquitectura offline: resumen sin carga diferida, tabs con modelo no HTTP y VM fail-closed', () => {
  const harness = hooksHarness(), Annual = harness.load(app + 'PublishedPeriodClient.tsx').default;
  const data = fixture(), props = { initialSummary: data.summary, initialModel: data.model };
  let tree = harness.render(Annual, props);
  assert.match(renderToStaticMarkup(tree), /Acumulado enero–2026-11/);
  for (const view of ['productos', 'clientes', 'draxton', 'resumen']) {
    const nav = elements(tree).find(node => typeof node.type === 'function' && node.props.tabs)?.props.tabs;
    const link = elements(nav).find(node => node.type === 'a' && node.props.href === `#${view}`)!;
    assert.ok(link, view); link.props.onClick({ preventDefault() {} });
    tree = harness.render(Annual, props); renderToStaticMarkup(tree);
    assert.equal(harness.history.at(-1), `/admin/rentabilidad?period=2026#${view}`);
  }
  assert.throws(() => harness.load('lib/rentabilidad/report.ts'), /PR21_UI_UNEXPECTED_MODULE/);
  assert.doesNotMatch(harness.loaded.join('\n'), /lib\/rentabilidad\/|RentabilidadClient\.tsx|published-period-read/);
  const detailsSource = fs.readFileSync(path.join(root, app + 'PublishedPeriodDetails.tsx'), 'utf8');
  const selectorSource = fs.readFileSync(path.join(root, app + 'PeriodModeSelector.tsx'), 'utf8');
  assert.doesNotMatch(detailsSource + selectorSource, /\bfetch\s*\(|process\.env|prisma|next\/headers|localStorage|sessionStorage|document\.cookie|dangerouslySetInnerHTML/);
  assert.equal(networkCalls, 0);
});

test('PR21 18 año completo válido: doce meses publicados, diciembre incluido y DTO intacto sin recalcular', () => {
  const data = fixture(12), before = JSON.stringify(data); freeze(data);
  const html = annual(data), monthly = table(html, 'Meses incluidos en el acumulado');
  assert.equal(data.model.months.length, 12);
  assert.equal(data.summary.ytd.closedThrough, '2026-12');
  assert.deepEqual(data.model.excludedOpenMonths, []);
  assert.equal((html.match(/class="kpi"/g) ?? []).length, 4);
  assert.match(html, /12 meses/);
  assert.match(html, /aria-label="Volver a un mes publicado"[^>]*value="2026-12"/);
  assert.equal(bodyRows(monthly).length, 13);
  for (const month of data.model.months) {
    assert.equal(monthly.split(`month=${month}&amp;mode=real`).length - 1, 1);
  }
  assert.match(bodyRows(monthly).find(row => row.includes('month=2026-06'))!, /7\.499,00 €/);
  assert.match(bodyRows(monthly).find(row => row.includes('month=2026-12'))!, /611,00 €/);
  assert.doesNotMatch(html, /mes abierto, fuera del acumulado|SELECTED_DECEMBER_ONLY_SENTINEL|Estado de publicación derivada|Actualizar publicación/);
  assert.match(html, /Se suman los meses publicados sin cambiar sus cifras/);
  assert.match(html, /No es cierre fiscal/);
  const content = table(html, 'Acumulado enero–2026-12');
  assert.equal((content.match(/data-business-block=/g) ?? []).length, 6);
  for (const field of ['income', 'cost', 'margin', 'afterPersonal'] as const) {
    assert.ok(html.includes(ui.load(app + 'summary-format.ts').summaryValue(data.summary.ytd.total[field])));
  }
  assert.equal(bodyRows(table(detail(data.model, 'productos'), 'Zoom anual por cliente y mes de venta')).length, 13);
  assert.equal(bodyRows(table(detail(data.model, 'draxton'), 'Draxton mensual dentro del año')).length, 13);
  assert.equal(JSON.stringify(data), before);
  assert.equal(networkCalls, 0);
});

test('PR21 19 estado pendiente separado: Notice real ausente es null y revisiones no recalculan importes ni habilitan escritura', () => {
  const isolated = loadPublishedPeriodUi(React, { realPublicationNotice: true });
  const Notice = isolated.load(app + 'DerivedPublicationNotice.tsx').default;
  assert.equal(renderToStaticMarkup(<Notice />), '');
  assert.equal(renderToStaticMarkup(<Notice publicationStatus={null} />), '');
  const status = { servedRevision: 'SYNTH-21', currentRevision: 'SYNTH-22', sourceHash: 'SYNTH-PUBLISHED-PIN', pending: true };
  assert.equal(renderToStaticMarkup(<Notice publicationStatus={{ ...status, pending: false }} />), '');
  const data = fixture(12), before = JSON.stringify(data), statusBefore = JSON.stringify(status); freeze(data); freeze(status);
  const Annual = isolated.load(app + 'PublishedPeriodClient.tsx').default;
  const props = { initialSummary: data.summary, initialModel: data.model };
  const without = renderToStaticMarkup(<Annual {...props} />);
  const pending = renderToStaticMarkup(<Annual {...props} publicationStatus={status} publicationReadOnly />);
  assert.doesNotMatch(without, /Estado de publicación derivada|Actualizar publicación|pendiente de actualizar/);
  assert.match(pending, /aria-label="Estado de publicación derivada"/);
  assert.match(pending, /pendiente de actualizar \(revisión SYNTH-21 → SYNTH-22\)/);
  assert.match(pending, /<button[^>]*disabled=""[^>]*>Actualizar publicación<\/button>/);
  assert.match(pending, /Solo lectura: no se pueden solicitar actualizaciones/);
  const stableIds = (html: string) => html.replace(/(?:id|aria-controls)="[^"]*"/g, 'data-tree-id="stable"');
  for (const label of ['Acumulado enero–2026-12', 'Meses incluidos en el acumulado']) {
    assert.equal(stableIds(table(pending, label)), stableIds(table(without, label)), label);
  }
  const cards = (html: string) => html.slice(html.indexOf('class="kpis"'), html.indexOf('<main'));
  assert.equal(cards(pending), cards(without));
  assert.equal(JSON.stringify(data), before);
  assert.equal(JSON.stringify(status), statusBefore);
  assert.doesNotMatch(isolated.loaded.join('\n'), /lib\/rentabilidad\/|RentabilidadClient\.tsx|published-period-read/);
  assert.equal(networkCalls, 0);
});
