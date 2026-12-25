import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import MarginAlertsPanel, { marginAlertCandidatesOf } from '../app/admin/rentabilidad/MarginAlertsPanel';
import * as alertsModel from '../lib/rentabilidad/m8-margin-alerts';
import * as selection from '../app/admin/rentabilidad/contract-selection';
import * as io from '../app/admin/rentabilidad/io-model';
import * as model from '../app/admin/rentabilidad/view-model';
import * as attribution from '../app/admin/rentabilidad/product-cost-attribution';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';

const contract = (code: string, product: string, income: number | null, cost: number | null, extra: Row = {}): Row => ({
  contractCode: code, product, income, rawIncome: income, cost, rawCost: cost, estimatedCost: 0, rawEstimatedCost: 0,
  hasCost: cost !== null, pendingCost: cost === null, costSources: [], ...extra,
});
const report = (clients: Row[] = [], extra: Row = {}): Report => ({ period: '2026-11', mode: 'real', products: [], monthly: [],
  clients, alerts: [], rules: [], comparison: [], externalCosts: [], runs: [], snapshots: [], notices: [], ...extra });
const fixture = () => report([
  { clientCode: 'i1', clientName: 'Ilermediación', income: 20, rawIncome: 20, cost: 33, rawCost: 33, estimatedCost: 0,
    contracts: [contract('datos101', 'Datos101', 20, 33)] },
  { clientCode: 's2', clientName: 'Santber', income: 100, rawIncome: 100, cost: 98, rawCost: 98, estimatedCost: 0,
    contracts: [contract('google', 'Google Workspace', 100, 98)] },
]);
const body = (html: string) => html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
const frozen = <T,>(value: T): T => { if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); } return value; };

// Real component, fake local hook dispatcher only; no browser/DB/auth/network.
function harness(data: Report) {
  const states: any[] = []; let index = 0;
  const react = { ...React,
    useState(initial: any) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
      return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useMemo(fn: () => any) { return fn(); },
  };
  const source = fs.readFileSync('app/admin/rentabilidad/MarginAlertsPanel.tsx', 'utf8');
  const compiled = ts.transpileModule(source, { fileName: 'MarginAlertsPanel.tsx', reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
  assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} as any };
  const dependencies: Record<string, any> = { react, 'react/jsx-runtime': jsx, '@/lib/rentabilidad/m8-margin-alerts': alertsModel,
    './contract-selection': selection, './io-model': io, './view-model': model, './product-cost-attribution': attribution };
  vm.runInNewContext(compiled.outputText, { module, exports: module.exports, console,
    fetch() { throw Error('M8_OFFLINE_NO_HTTP'); }, require(name: string) { assert.ok(name in dependencies, `Unexpected import ${name}`); return dependencies[name]; } });
  function render() { index = 0; return module.exports.default({ report: data }); }
  function nodes(tree: any): React.ReactElement<any>[] {
    if (Array.isArray(tree)) return tree.flatMap(nodes);
    if (!React.isValidElement<any>(tree)) return [];
    return [tree, ...nodes(tree.props.children)];
  }
  return { html: () => renderToStaticMarkup(render()),
    change(label: string, value: string) { const node = nodes(render()).find(n => n.props['aria-label'] === label); assert.ok(node, label); node.props.onChange({ target: { value } }); },
    click(label: string) { const node = nodes(render()).find(n => n.type === 'button' && n.props.children === label); assert.ok(node, label); assert.notEqual(node.props.disabled, true); node.props.onClick(); },
  };
}

test('M8 UI: cliente y servicio muestran -13€ y Google de las métricas existentes, no hardcode', () => {
  const data = frozen(fixture()), before = JSON.stringify(data);
  const html = renderToStaticMarkup(<MarginAlertsPanel report={data} />);
  for (const label of ['Ilermediación', 'Santber', 'Google Workspace', 'Datos101', 'Margen negativo', 'Margen inferior al 5 %', 'Ingreso', 'Coste', 'Margen €', 'Margen %', 'Solo consulta']) assert.ok(html.includes(label), label);
  assert.match(body(html), /-13,00/); assert.match(body(html), /33,00/); assert.match(body(html), /98,00/);
  assert.equal(body(html).match(/<tr>/g)?.length, 4);
  assert.match(html, /href="#clientes"/); assert.equal(JSON.stringify(data), before);
  const next = fixture(); next.clients[1].contracts[0] = contract('google', 'Google Workspace', 100, 80);
  next.clients[1].cost = 80; next.clients[1].rawCost = 80;
  assert.doesNotMatch(body(renderToStaticMarkup(<MarginAlertsPanel report={next} />)), /Santber/);
});

test('M8 UI: filtros interactivos combinados y limpiar sólo cambian estado local', () => {
  const h = harness(fixture());
  h.change('Ámbito de las alertas', 'servicio');
  assert.equal(body(h.html()).match(/<tr>/g)?.length, 2);
  h.change('Filtrar alertas por cliente', 'SANTBER'); h.change('Filtrar alertas por servicio', 'google');
  assert.equal(body(h.html()).match(/<tr>/g)?.length, 1); assert.doesNotMatch(body(h.html()), /Ilermediación/);
  h.change('Tipo de alerta de margen', 'MARGEN_NEGATIVO'); assert.match(body(h.html()), /Sin alertas que coincidan/);
  h.click('Limpiar filtros'); assert.equal(body(h.html()).match(/<tr>/g)?.length, 4);
});

test('M8 UI: unknown no se convierte en cero, en margen 100% ni en ausencia de alertas', () => {
  const data = report([{ clientCode: 'p', clientName: 'Pendiente', income: 100, cost: null,
    contracts: [contract('missing', 'Cloud', 100, null)] }]);
  const rows = alertsModel.buildMarginAlerts(marginAlertCandidatesOf(data));
  assert.equal(rows.length, 2);
  for (const row of rows) { assert.equal(row.cost, null); assert.equal(row.margin, null); assert.equal(row.marginPct, null); assert.deepEqual(row.types, ['VENTA_SIN_COSTE']); }
  const html = renderToStaticMarkup(<MarginAlertsPanel report={data} />);
  assert.doesNotMatch(body(html), />0,00|>100 %/); assert.match(body(html), /Pendiente/);
  const empty = renderToStaticMarkup(<MarginAlertsPanel report={report()} />);
  assert.match(empty, /no contiene detalle/); assert.match(empty, /No se interpreta como cero alertas/);
});

test('M8 UI: cero validado, sin matriz y exclusión Draxton conservan el criterio canónico', () => {
  const data = report([{ clientCode: 'r', clientName: 'Red', contracts: [
    contract('valid', 'Red propia', 100, 0, { redCostBasis: 'VALIDATED_ZERO' }),
    contract('unknown', 'Red propia', 100, 0, { redCostBasis: 'NO_MATRIX' }),
  ] }, { clientCode: 'g', clientName: 'Grupo', contracts: [contract('5125', 'Servicios IT', 100, 0)] }],
  { summary: { draxtonGroup: { cost: 120 } } });
  const rows = alertsModel.buildMarginAlerts(marginAlertCandidatesOf(data));
  assert.ok(!rows.some(r => r.contractCode === 'valid' || r.contractCode === '5125'));
  const missing = rows.find(r => r.contractCode === 'unknown')!; assert.equal(missing.cost, null); assert.equal(missing.margin, null);
});

test('M8 UI: coste real+estimado una sola vez y reparto proporcional no se presenta como real', () => {
  const data = report([{ clientCode: 'e', clientName: 'Estimado', contracts: [contract('e1', 'Google Workspace', 100, 80,
    { estimatedCost: 30, rawEstimatedCost: 30, pendingCost: true, costSources: [{ method: 'peso en ingreso del producto' }] })] }]);
  const row = alertsModel.buildMarginAlerts(marginAlertCandidatesOf(data)).find(r => r.contractCode === 'e1')!;
  assert.equal(row.cost, 110); assert.equal(row.margin, -10); assert.equal(row.estimated, true); assert.equal(row.partial, true);
  const html = renderToStaticMarkup(<MarginAlertsPanel report={data} />);
  assert.match(html, /coste repartido proporcionalmente, no real/); assert.match(html, /Estimado \/ no real/);
});

test('M8 UI: top-level sin duplicar contratos anidados; no inventar histórico de clientes', () => {
  const data = fixture(); data.contracts = [{ ...data.clients[0].contracts[0], clientCode: 'i1', clientName: 'Ilermediación' },
    contract('orphan', 'Cloud', 100, null, { clientCode: 'no-client', clientName: 'Otro cliente' })];
  data.monthly = [{ month: '2026-10', products: [], clients: [{ clientCode: 'past', clientName: 'No usar otro mes' }] }];
  const candidates = marginAlertCandidatesOf(data);
  assert.equal(candidates.filter(r => r.contractCode === 'datos101').length, 1);
  assert.ok(candidates.some(r => r.contractCode === 'orphan'));
  assert.ok(candidates.every(r => r.period === '2026-11')); assert.ok(!candidates.some(r => r.clientCode === 'past'));
});

test('M8 UI: Zoom usa su DTO explícito por factura; no hace casado, /12 ni calcula porcentaje ausente', () => {
  const allocation = { customer: 'Zoom sintético', sale: { id: 'sale', number: 'Z/1', month: '2026-11' }, purchases: [],
    originalMonths: [], destinationMonth: '2026-11', income: 1200, cost: null, margin: null, status: 'PENDIENTE', matchStatus: 'MISSING_PURCHASE', alerts: [] };
  const data = report([{ clientCode: 'z', clientName: 'Zoom legado', contracts: [contract('legacy', 'Zoom', 100, 70)] }],
    { products: [{ product: 'Zoom', customerInvoices: [allocation] }] });
  const rows = alertsModel.buildMarginAlerts(marginAlertCandidatesOf(data));
  assert.equal(rows.length, 1); assert.equal(rows[0].income, 1200); assert.equal(rows[0].cost, null); assert.equal(rows[0].marginPct, null);
  const emptyNative = { ...data, products: [{ product: 'Zoom', customerInvoices: [] }] };
  assert.equal(marginAlertCandidatesOf(emptyNative).length, 0);
});

test('M8 UI: pagina 25 filas, sin nuevas consultas ni cargar un censo entero en el DOM', () => {
  const data = report([], { contracts: Array.from({ length: 27 }, (_, i) => contract(String(i), 'Servicio', 100, 98)) });
  const h = harness(data); assert.equal(body(h.html()).match(/<tr>/g)?.length, 25);
  h.click('Siguiente'); assert.equal(body(h.html()).match(/<tr>/g)?.length, 2); assert.match(h.html(), /Página 2 de 2/);
  h.change('Filtrar alertas por servicio', '0'); assert.match(h.html(), /Contrato 0/);
});

test('M8 frontera: panel y módulo no introducen IO, acciones de escritura, almacenamiento ni nuevos endpoints', () => {
  for (const file of ['lib/rentabilidad/m8-margin-alerts.ts', 'app/admin/rentabilidad/MarginAlertsPanel.tsx']) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /\bfetch\s*\(|\b(POST|PUT|PATCH|DELETE)\b|use server|<form\b|action=|formAction=|localStorage|sessionStorage|process\.env|prisma|execute_sql|\/api\//, file);
    assert.doesNotMatch(source, /from ['"][^'"]*(?:store|reader|auth|isp|azure|users)[^'"]*['"]/, file);
  }
  const source = fs.readFileSync('app/admin/rentabilidad/RentabilidadClient.tsx', 'utf8');
  assert.match(source, /view === 'alertas' && <>\s*<MarginAlertsPanel/);
  const fast = fs.readFileSync('app/admin/rentabilidad/FastSummaryClient.tsx', 'utf8');
  assert.match(fast, /\['alertas', 'Alertas'\]/);
  assert.match(fast, /void open\(view\)/);
  assert.match(fast, /initialReport=\{legacy\} initialView=\{legacyView\}/);
  assert.match(fast, /const \[legacyView, setLegacyView\]/);
  assert.match(source, /const \[view, setView\] = useState<View>\(initialView\)/);
});
