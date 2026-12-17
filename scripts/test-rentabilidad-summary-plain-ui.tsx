import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

// SYNTHETIC_FIXTURE_ONLY. Real owned TSX and compact table; no HTTP, DB or sessions.
const root = path.resolve(__dirname, '..'), app = 'app/admin/rentabilidad/';
const owned = ['FastSummaryClient.tsx', 'PublishedPeriodClient.tsx', 'loading.tsx', 'error.tsx'];
const allowed = new Set([...owned, 'CompactBusinessSummary.tsx', 'summary-format.ts'].map(file => app + file).concat('components/io-ui/kit.tsx'));
const loaded = new Map<string, any>(), notices: any[] = [];
function load(file: string): any {
  assert.ok(allowed.has(file), file);
  if (loaded.has(file)) return loaded.get(file).exports;
  const module = { exports: {} as any }; loaded.set(file, module);
  const result = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { fileName: file, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
  assert.equal(result.diagnostics?.length, 0);
  vm.runInNewContext(result.outputText, { module, exports: module.exports, URLSearchParams, AbortController,
    fetch() { assert.fail('OFFLINE_NO_HTTP'); },
    require(name: string) {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name.endsWith('.css')) return {};
      if (name === './fonts') return { ioFontClasses: '' };
      if (name === 'next/dynamic') return { __esModule: true, default: () => () => { assert.fail('NO_IMPLICIT_DETAIL'); } };
      if (name === './DerivedPublicationNotice') return { __esModule: true, default: (props: any) => { notices.push(props); return null; } };
      if (['./PeriodModeSelector', './StructureGroupPanel', './InvoiceMissingPanel'].includes(name)) return { __esModule: true, default: () => null };
      if (name === './CostReviewPanel') return { __esModule: true, default: () => null, CostReviewLink: () => null };
      if (name === '@/components/io-ui/kit') return load('components/io-ui/kit.tsx');
      const base = path.posix.join(path.posix.dirname(file), name);
      const target = [base, base + '.ts', base + '.tsx'].find(candidate => allowed.has(candidate));
      assert.ok(target, name); return load(target);
    },
  }, { filename: file, timeout: 3000 });
  return module.exports;
}
const Fast = load(app + 'FastSummaryClient.tsx'), Annual = load(app + 'PublishedPeriodClient.tsx').default;
const metric = (id: string, patch = {}) => ({ id, label: 'DETAIL_NONADDITIVE_PIN', income: 1200, cost: 400,
  knownCost: 300, estimatedCost: 100, margin: 800, marginPct: 66.67, personal: 50, afterPersonal: 750,
  afterPersonalMarginPct: 62.5, weightPct: 20, weightInBlockPct: null, marginIncome: 1200, excludedMarginIncome: 0,
  status: 'ESTIMADO', costStatus: 'ESTIMADO', costLabel: 'SUMMARY_INTERNAL_CODE', personalEstimated: true, provisional: true, ...patch });
function fixture() {
  const period = { blocks: ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA'].map(id => metric(id)),
    unclassified: metric('SIN_CLASIFICAR', { income: -25.5, cost: null, margin: null, marginPct: null }), total: metric('TOTAL', { cost: 0 }),
    reconciliation: { overlap: 'UNKNOWN', ledgerToAnalyticalDifference: null },
    periodState: { state: 'ABIERTO', reason: 'TECHNICAL_REASON_PIN', asOf: '2026-12-06' } };
  return { period: '2026-11', revision: 'INTERNAL_REVISION', snapshot: { id: 'INTERNAL_SNAPSHOT', version: 9876, sourceHash: 'PRIVATE_HASH' },
    preparedAt: 'INTERNAL_PREPARED_AT', selected: period, ytd: { ...period, closedThrough: '2026-11', excludedOpenMonths: ['2026-12'] },
    selectedMaterial: null, ytdMaterial: null } as any;
}
const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ');
const table = (html: string) => html.match(/<table[\s\S]*?<\/table>/)![0].replace(/(?:id|aria-controls)="[^"]*"/g, 'data-stable="id"');

test('mes y año: cuatro KPI, explicación y detalle plegado, sin códigos en el texto', () => {
  const summary = fixture(), before = JSON.stringify(summary);
  for (const Client of [Fast.default, Annual]) {
    const html = renderToStaticMarkup(<Client initialSummary={summary} />);
    assert.equal((html.match(/class="kpi"/g) ?? []).length, 4);
    assert.match(text(html), /Consulta los ingresos, costes y resultados/);
    assert.doesNotMatch(text(html), /INTERNAL_|PRIVATE_HASH|TECHNICAL_REASON|DETAIL|SUMMARY|NONADDITIVE|\bPIN\b|revisión|grafo|caché|null/);
    assert.match(html, /<details class="fold">/);
    assert.match(html, /Estimado: hay costes pendientes/);
    assert.match(html, /La falta de datos no significa cero/);
  }
  assert.match(renderToStaticMarkup(<Fast.default initialSummary={summary} />), /<details class="fold"><summary>Ver acumulado del año<\/summary>/);
  assert.equal(JSON.stringify(summary), before);
});

test('tabla conserva negativos, cero y ausencias; pendientes no cambian cifras ni guardas', () => {
  const summary = fixture(), before = JSON.stringify(summary);
  const status = Object.freeze({ pending: true, servedRevision: '12', currentRevision: '13', sourceHash: 'PIN' });
  for (const Client of [Fast.default, Annual]) {
    const baseline = renderToStaticMarkup(<Client initialSummary={summary} />);
    const pending = renderToStaticMarkup(<Client initialSummary={summary} publicationStatus={status} publicationReadOnly />);
    assert.equal(table(pending), table(baseline));
    assert.match(table(pending), /−26 €/);
    assert.match(table(pending), />0 €<\/td>/);
    assert.match(table(pending), />—<\/td>/);
    assert.strictEqual(notices.at(-1).publicationStatus, status);
    assert.equal(notices.at(-1).readOnly, true);
  }
  assert.equal(JSON.stringify(summary), before);
});

test('cuatro KPI usan cuadrícula adaptable y el kit mantiene Roboto y colores de marca', () => {
  assert.match(Fast.SUMMARY_PLAIN_UI_STYLES, /repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(Fast.SUMMARY_PLAIN_UI_STYLES, /max-width:760px/);
  assert.match(Fast.SUMMARY_PLAIN_UI_STYLES, /repeat\(2,minmax\(0,1fr\)\)/);
  const css = fs.readFileSync(path.join(root, 'components/io-ui/io-ui.css'), 'utf8');
  assert.match(css, /--accent:#FF5300/); assert.match(css, /--fg:#2D2A26/); assert.match(css, /--f-body:Roboto/);
});

test('carga y error tienen texto humano; reset sigue siendo la única acción de error', () => {
  const Loading = load(app + 'loading.tsx').default, ErrorState = load(app + 'error.tsx').default;
  const loading = renderToStaticMarkup(<Loading />);
  assert.match(loading, /role="status" aria-busy="true"/);
  assert.match(loading, /Cargando el resumen de ingresos, costes y resultados/);
  assert.doesNotMatch(text(loading), /proyección|guardada/);
  let resets = 0;
  const reset = () => { resets++; };
  const node = ErrorState({ reset });
  function nodes(value: any): any[] { return Array.isArray(value) ? value.flatMap(nodes) : React.isValidElement<any>(value) ? [value, ...nodes(value.props.children)] : []; }
  const buttons = nodes(node).filter(value => value.type === 'button');
  assert.equal(buttons.length, 1); assert.strictEqual(buttons[0].props.onClick, reset);
  buttons[0].props.onClick(); assert.equal(resets, 1);
  assert.doesNotMatch(text(renderToStaticMarkup(node)), /proyección|vigencia/);
});
