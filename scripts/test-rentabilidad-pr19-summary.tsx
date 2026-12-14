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
import { summaryMoney } from '../app/admin/rentabilidad/summary-format';
import type { FastSummary } from '../lib/rentabilidad/fast-summary';
import type { BusinessBlocksReport } from '../app/admin/rentabilidad/BloquesNegocio';

// Componentes reales + DTO sintético. Sin HTTP, DB, credenciales, sesiones ni navegador.
// Exportable para el renderer local del principal: pasar un FastSummary autorizado real,
// añadir components/io-ui/io-ui.css + app/admin/rentabilidad/compact-summary.css
// y renderizar la página local sin autenticación.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
export function loadSummaryUi(react: object = React, request: typeof fetch = (() => { throw Error('OFFLINE_NO_HTTP'); }) as typeof fetch) {
  const cache = new Map<string, any>();
  const effects: Array<() => void> = [];
  const loaded: string[] = [];
  const browser = { location: { hash: '', pathname: '/admin/rentabilidad', search: '' }, history: { replaceState() {} } };
  function load(file: string): any {
    const absolute = path.resolve(root, file);
    if (cache.has(absolute)) return cache.get(absolute).exports;
    loaded.push(path.relative(root, absolute));
    const module = { exports: {} as any }; cache.set(absolute, module);
    const code = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
      window: browser, fetch: request,
      require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'next/dynamic') return { __esModule: true, default: () => () => null }; // nunca ejecuta el import legacy
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: '' };
        const candidate = name.startsWith('@/') ? path.join(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const target = [candidate, candidate + '.ts', candidate + '.tsx'].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
          assert.ok(target, name); return load(target);
        }
        if (name === 'xlsx') return native(name);
        if (name === 'zod' && absolute === path.join(root, 'lib/rentabilidad/red-componentes.ts')) return native(name);
        throw Error(`PR19_UI_UNEXPECTED_IMPORT: ${name}`);
      },
    }, { filename: absolute });
    return module.exports;
  }
  return { load, loaded, browser, effects };
}
const ui = loadSummaryUi();
const { default: CompactBusinessSummary, COMPACT_SUMMARY_COLUMNS, PERSONAL_SCOPE_NOTE } = ui.load('app/admin/rentabilidad/CompactBusinessSummary.tsx');
const fast = ui.load('app/admin/rentabilidad/FastSummaryClient.tsx');
const legacy = ui.load('app/admin/rentabilidad/BloquesNegocio.tsx');
const kit = ui.load('components/io-ui/kit.tsx');
const money = (v: number | null) => summaryMoney(v);
const metric = (id: string, patch: object = {}) => ({ id, income: 1234.56, cost: 345.67, knownCost: 210.12, estimatedCost: 135.55,
  margin: 777.88, marginPct: 31.7, personal: 123.45, afterPersonal: 654.43, weightPct: 18.2,
  weightInBlockPct: null, marginIncome: 1020.04, excludedMarginIncome: 214.52, afterPersonalMarginPct: 24.6,
  status: 'ESTIMADO', costStatus: 'ESTIMADO', personalEstimated: true, provisional: true, costCoverageComplete: false, ...patch });
function fixture(): FastSummary {
  const blocks = [metric('IO_TELECOM'), metric('DRAXTON_RECURRENTE'), metric('INSTALACIONES_PROYECTOS', { cost: null, margin: null, marginPct: null, afterPersonal: null,
    installationSubgroups: [metric('INSTALACIONES_DRAXTON', { income: 900.11, weightInBlockPct: 70.5 }), metric('INSTALACIONES_RESTO', { income: 334.45, weightInBlockPct: 29.5 })] }),
    metric('IT_EXTERNO', { cost: null, margin: null, marginPct: null, afterPersonal: null }), metric('MAYORISTA')];
  const selected = { month: '2026-11', blocks, unclassified: metric('SIN_CLASIFICAR', { income: -12.34 }), total: metric('TOTAL', { income: 11111.11, cost: 2222.22, margin: 3333.33, marginPct: 44.4, afterPersonal: 5555.55 }),
    reconciliation: { totalBasis: 'INVOICE_LEDGER_PROVISIONAL', fiscalReconciled: false, overlap: 'UNKNOWN', ledgerToAnalyticalDifference: -19.87 } };
  return { period: '2026-11', selected, ytd: { ...selected, month: '2026-11', closedThrough: '2026-11', total: metric('TOTAL', { income: 987654.32, cost: 87654.32, margin: 76543.21, marginPct: 17.3, afterPersonal: 65432.10 }) },
    selectedMaterial: null, ytdMaterial: null, snapshot: { id: 'synthetic-only', version: 2, sourceHash: 'synthetic' }, preparedAt: '2026-12-06T21:00:00.000Z' } as unknown as FastSummary;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
// Visibilidad semántica: hidden y contenido de details cerrados. No regex de details
// anidados que podría dejar texto técnico fuera por truncar el primer cierre.
function visible(html: string) {
  const stack: Array<{ tag: string; hidden: boolean }> = [];
  let result = '';
  for (const token of html.match(/<[^>]+>|[^<]+/g) ?? []) {
    const end = token.match(/^<\/([\w-]+)/);
    if (end) { const node = stack.pop(); assert.equal(node?.tag, end[1]); if (!node.hidden) result += token; continue; }
    const start = token.match(/^<([\w-]+)/);
    if (start) {
      const parent = stack.at(-1), tag = start[1];
      const hidden = !!parent?.hidden || /\shidden(?:=|\s|>)/.test(token) || (parent?.tag === 'details' && tag !== 'summary' && !parent.hidden);
      // En este harness ningún details está abierto al primer render.
      if (!hidden) result += token;
      if (!['input', 'br', 'hr', 'img', 'meta', 'link', 'wbr', 'source', 'area', 'embed', 'col', 'param', 'track'].includes(tag)) stack.push({ tag, hidden });
    } else if (!stack.at(-1)?.hidden) result += token;
  }
  return result;
}
const table = (html: string, label: string) => { const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const result = html.match(new RegExp(`<table aria-label="${escaped}">[\\s\\S]*?<\\/table>`)); assert.ok(result, label); return result[0]; };
const headers = (html: string) => [...html.match(/<thead>[\s\S]*?<\/thead>/)![0].matchAll(/<th\b[^>]*>([^<]*)<\/th>/g)].map(match => match[1]);
const headings = ['Bloque', 'Facturación', 'Coste', 'Margen', 'Margen %', 'Después de personal', 'Después de personal %'];
const blockRow = (html: string, id: string) => { const result = html.match(new RegExp(`<tr[^>]*data-business-block="${id}"[^>]*>[\\s\\S]*?<\\/tr>`)); assert.ok(result, id); return result[0]; };
function elements(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...elements(tree.props.children)];
}

test('componente de presentación: siete columnas exactas y nota personal PR19 exacta bajo TOTAL', () => {
  assert.deepEqual(Array.from(COMPACT_SUMMARY_COLUMNS, ([, label]) => label), headings.slice(1));
  const row = metric('TOTAL');
  const html = renderToStaticMarkup(<CompactBusinessSummary label="Puro" rows={[{ id: 'TOTAL', label: 'TOTAL', metric: row, total: true }]} value={(metric, field) => /Pct$/.test(field) ? kit.pct(metric?.[field]) : money(metric?.[field] ?? null)} />);
  assert.deepEqual(headers(html), headings); assert.ok(html.includes(PERSONAL_SCOPE_NOTE));
  assert.ok(html.indexOf(PERSONAL_SCOPE_NOTE) > html.indexOf('</table>'));
  const source = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/CompactBusinessSummary.tsx'), 'utf8');
  const pure = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^import ['"]\.\/compact-summary\.css['"];?$/gm, '').replace(/^import[^\n]*from ['"]\.\/summary-format['"];?$/gm, '');
  assert.doesNotMatch(pure, /from ['"](?:@\/|\.\/)|fetch\(|\.css['"]|fonts|Number\(|parseFloat\(/);
});

test('fast SSR real: pestañas estilizadas, KPIs arriba y sin legacy ni HTTP al cargar Resumen', () => {
  const data = freeze(fixture()), before = JSON.stringify(data);
  const isolated = loadSummaryUi(); const Client = isolated.load('app/admin/rentabilidad/FastSummaryClient.tsx').default;
  const html = renderToStaticMarkup(React.createElement(Client, { initialSummary: data })), normal = visible(html);
  const nav = html.match(/<nav class="tabs"[\s\S]*?<\/nav>/)![0];
  assert.match(nav, /<a href="#resumen" aria-current="page"/); assert.match(nav, /<a href="#alertas"/);
  assert.doesNotMatch(nav, /<button|<b>/); assert.equal((html.match(/class="kpi"/g) ?? []).length, 7);
  assert.ok(html.indexOf('class="kpis"') < html.indexOf('<main'));
  assert.match(normal, /Provisional · incluye estimaciones/);
  assert.doesNotMatch(normal, /Foto|Publicación v|preparada|grafo|Partición provisional|Coste conocido|Estimado · no real|Peso %|Estado del periodo|Material:|Instalaciones Draxton|Instalaciones resto de clientes/);
  assert.doesNotMatch(isolated.loaded.join('\n'), /RentabilidadClient|lib\/rentabilidad\//);
  assert.equal(JSON.stringify(data), before);
});

test('fast mes + YTD: 7 celdas visibles, DTO sin fórmulas y euro redondeado, subgrupos plegados y null pendiente', () => {
  const data = freeze(fixture()); const html = renderToStaticMarkup(React.createElement(fast.FastSummaryTables, { summary: data }));
  for (const [label, period] of [['Mes seleccionado', data.selected], ['Acumulado enero–2026-11', data.ytd]] as const) {
    const content = table(html, label), normal = visible(content);
    assert.deepEqual(headers(content), headings);
    const rows = [...normal.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].slice(1);
    assert.equal(rows.length, 7); // cinco bloques, residual y total; no subgrupos ni puente
    for (const row of rows) assert.equal((row[1].match(/<(?:td|th)\b/g) ?? []).length, 7);
    for (const metric of [...period.blocks, period.unclassified]) {
      const row = blockRow(normal, metric.id);
      for (const key of ['income', 'cost', 'margin', 'afterPersonal'] as const) assert.ok(row.includes(money(metric[key])), `${label} ${metric.id} ${key}`);
      assert.ok(row.includes(metric.marginPct === null ? 'pendiente' : kit.pct(metric.marginPct)));
      assert.ok(row.includes(metric.afterPersonalMarginPct === null ? 'pendiente' : kit.pct(metric.afterPersonalMarginPct)));
    }
    for (const key of ['income', 'cost', 'margin', 'afterPersonal'] as const) assert.ok(normal.includes(money(period.total[key])));
    assert.match(content, /hidden=""[^>]*data-installation-subgroup="INSTALACIONES_DRAXTON"/);
    assert.doesNotMatch(normal, /Instalaciones Draxton|Peso %|Estado|coste pendiente|parcial/);
    assert.doesNotMatch(content, /min-width|white-space:nowrap|width:[0-9]{4}/);
  }
  assert.equal((visible(html).match(/Personal imputado: David/g) ?? []).length, 2);
  assert.match(html, /900 €/); assert.match(html, /210,12 €/); assert.match(html, /70,5 %/);
  assert.doesNotMatch(html, /Material: detalle diferido|Materiales INST|piloto|Revisar Mayoristas/);
});

test('Ver detalle abre el bloque, revela subgrupos como filas normales y conserva siete columnas', () => {
  const states: any[] = []; let index = 0;
  const mockReact = { ...React, useId: () => 'synthetic', useState(initial: any) { const i = index++; if (!(i in states)) states[i] = initial; return [states[i], (value: any) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; } };
  const Component = loadSummaryUi(mockReact).load('app/admin/rentabilidad/CompactBusinessSummary.tsx').default;
  const props = { label: 'Interacción', rows: [{ id: 'INST', label: 'Instalaciones', metric: metric('INST'), detail: <p>Peso y estado técnicos</p>, subgroups: [{ id: 'SUB', label: 'Subgrupo', metric: metric('SUB') }] }], value: (m: any, f: string) => String(m[f]) };
  function render() { index = 0; return Component(props); }
  let tree = render(), button = elements(tree).find(element => element.type === 'button')!;
  assert.equal(button.props['aria-expanded'], false);
  assert.doesNotMatch(visible(renderToStaticMarkup(tree)), /Peso y estado técnicos|Subgrupo/);
  button.props.onClick(); tree = render(); button = elements(tree).find(element => element.type === 'button')!;
  assert.equal(button.props['aria-expanded'], true);
  const html = renderToStaticMarkup(tree);
  assert.match(html, /data-installation-subgroup="SUB"/); assert.match(html, /colSpan="7"/);
  assert.doesNotMatch(html, /hidden=""/); assert.deepEqual(headers(html), headings);
  button.props.onClick(); assert.match(renderToStaticMarkup(render()), /hidden=""/);
});

test('legacy Resumen compacto conserva helpers y Excel público de tres hojas; fuentes y evolución plegados, sin documentos ni pilotos', () => {
  const data = fixture();
  const report = freeze({ period: data.period, selected: data.selected, months: [data.selected], ytd: data.ytd } as unknown as BusinessBlocksReport);
  const before = JSON.stringify(report), sheetsBefore = JSON.stringify(legacy.businessBlocksWorkbookData(report, data.period));
  const html = renderToStaticMarkup(React.createElement(legacy.default, { report, period: data.period })), normal = visible(html);
  for (const label of ['Cinco bloques · mes 2026-11', 'Cinco bloques · mes 2026-11 · residual y total', 'Cinco bloques · acumulado 2026-11', 'Cinco bloques · acumulado 2026-11 · residual y total']) assert.deepEqual(headers(table(html, label)), headings);
  assert.match(normal, /Provisional · incluye estimaciones/);
  assert.doesNotMatch(normal, /Coste conocido|Peso %|Personal agregado|Fuente y cobertura|Evolución 2026|Materiales INST · piloto|Instalaciones Draxton|92%|idCliente|libro único de emisiones/);
  assert.match(html, /Fuente y cobertura/); assert.match(html, /Evolución mensual 2026/);
  assert.doesNotMatch(html, /Documentos fuente de los cinco bloques|Materiales INST|Revisar Mayoristas|Filtrar documentos|Filtrar factura|Filtrar cliente/);
  assert.deepEqual(Array.from(legacy.businessBlocksWorkbookData(report, data.period), (sheet: { name: string }) => sheet.name), ['Mensual', 'Acumulado', 'Fuente y cobertura']);
  assert.equal((normal.match(/Personal imputado: David/g) ?? []).length, 2);
  assert.equal(JSON.stringify(report), before); assert.equal(JSON.stringify(legacy.businessBlocksWorkbookData(report, data.period)), sheetsBefore);
  assert.equal(legacy.businessMetricText(data.selected.blocks[0], 'margin'), '777,88 €');
});

test('diciembre ABIERTO visible, no se sustituye YTD cerrado ni null por cero', () => {
  const data = fixture(); data.period = '2026-12'; data.selected.month = '2026-12';
  data.selected.periodState = { state: 'ABIERTO', asOf: '2026-12-06', reasonCode: 'DRAXTON_EMISSIONS_PENDING', reason: 'Diciembre está en curso; facturación Draxton pendiente.', evidence: 'synthetic' };
  data.selected.total = { ...data.selected.total, margin: null, marginPct: null, afterPersonal: null };
  for (const html of [renderToStaticMarkup(React.createElement(fast.default, { initialSummary: data })), renderToStaticMarkup(React.createElement(legacy.default, { report: { selected: data.selected, ytd: data.ytd }, period: data.period }))]) {
    const normal = visible(html); assert.match(normal, /Mes ABIERTO/); assert.match(normal, /Diciembre está en curso/);
    assert.match(normal, /pendientes, no pérdida cerrada/); assert.match(normal, /pendiente/); assert.match(normal, /nov 2026|2026-11/);
    assert.ok(normal.includes(money(data.ytd.total.margin)));
  }
});

test('fetch de legacy sólo tras click explícito (también teclado nativo del enlace), no por render ni hash Resumen', async () => {
  const states: any[] = [], refs: any[] = [], effects: Array<() => void> = []; let index = 0, refIndex = 0, calls = 0;
  const mockReact = { ...React,
    useState(initial: any) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (value: any) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
    useRef(initial: any) { const i = refIndex++; return refs[i] ?? (refs[i] = { current: initial }); },
    useEffect(effect: () => void) { effects.push(effect); },
  };
  const loaded = loadSummaryUi(mockReact, (async (url: string, options: any) => { calls++; assert.equal(url, '/api/admin/rentabilidad?month=2026-11&mode=real'); assert.equal(options.cache, 'no-store'); return { ok: true, json: async () => ({ period: '2026-11' }) }; }) as typeof fetch);
  const Component = loaded.load('app/admin/rentabilidad/FastSummaryClient.tsx').default;
  const tree = Component({ initialSummary: fixture() });
  loaded.browser.location.hash = '#resumen'; effects.forEach(effect => effect()); assert.equal(calls, 0);
  const topBar = elements(tree).find(element => element.props.tabs)!;
  const link = elements(topBar.props.tabs).find(element => element.type === 'a' && element.props.href === '#alertas')!;
  let prevented = false; link.props.onClick({ preventDefault() { prevented = true; } });
  await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(prevented, true); assert.equal(calls, 1);
});
