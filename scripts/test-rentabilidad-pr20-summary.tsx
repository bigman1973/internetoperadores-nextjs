import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { summaryMoney, summaryPercent, summaryValue, summaryPercentTone, summaryMetricClass, summaryZeroMetric } from '../app/admin/rentabilidad/summary-format';
import type { CompactSummaryRow } from '../app/admin/rentabilidad/CompactBusinessSummary';

// SYNTHETIC_FIXTURE_ONLY. React SSR real + harness de hooks para handlers del componente.
// Sin HTTP, DB, sesiones, usuarios, credenciales, motores, screenshots ni datos reales.
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/CompactBusinessSummary.tsx'), 'utf8');
function load(react: object = React) {
  const module = { exports: {} as any };
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, require(name: string) {
    if (name === 'react') return react;
    if (name === 'react/jsx-runtime') return jsx;
    if (name === './compact-summary.css') return {};
    throw Error(`Import inesperado: ${name}`);
  }, fetch() { throw Error('OFFLINE_NO_HTTP'); } });
  return module.exports;
}
const { default: Summary, COMPACT_SUMMARY_COLUMNS, PERSONAL_SCOPE_NOTE } = load();
type Metric = Record<string, number | null>;
const metric = (patch: Partial<Metric> = {}): Metric => ({ income: 4000, cost: 6055, margin: -2055, marginPct: -51.375, afterPersonal: -6055, afterPersonalMarginPct: -151.375, ...patch }) as Metric;
const value = (m: Metric | null | undefined, field: string) => summaryValue(m?.[field], field);
const baseProps = { label: 'SYNTHETIC PR20', value, classForValue: summaryMetricClass, zero: summaryZeroMetric };
const render = (rows: CompactSummaryRow<Metric>[], extra: object = {}) => renderToStaticMarkup(<Summary {...baseProps} rows={rows} {...extra} />);
const rowHtml = (html: string, attr: string, id: string) => {
  const result = html.match(new RegExp(`<tr[^>]*${attr}="${id}"[^>]*>[\\s\\S]*?<\\/tr>`));
  assert.ok(result, `${attr}=${id}`); return result[0];
};
function elements(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...elements(tree.props.children)];
}
function harness() {
  let index = 0;
  const states: any[] = [];
  const react = { ...React, useId: () => 'synthetic', useState(initial: any) {
    const i = index++;
    if (!(i in states)) states[i] = initial;
    return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
  } };
  const Component = load(react).default;
  return { render(props: object) { index = 0; return Component(props); } };
}
const button = (tree: unknown, label: string) => {
  const result = elements(tree).find(node => node.type === 'button' && node.props['aria-label'] === `Ver detalle de ${label}`);
  assert.ok(result, label); return result;
};

test('SYNTHETIC formato exacto: 4.000, 999,6 → 1.000, −6.055 y céntimos sólo en detalle', () => {
  for (const [amount, expected] of [[4000, '4.000 €'], [999.6, '1.000 €'], [-6055, '−6.055 €'], [10000, '10.000 €'], [1234567.8, '1.234.568 €'], [0, '0 €'], [-0, '0 €'], [-0.01, '0 €']] as const) assert.equal(summaryMoney(amount), expected);
  assert.equal(summaryMoney(4000, 2), '4.000,00 €');
  assert.equal(summaryMoney(999.6, 2), '999,60 €');
  assert.equal(summaryMoney(-6055.27, 2), '−6.055,27 €');
  assert.equal(summaryMoney(999.999, 2), '1.000,00 €');
  assert.equal(summaryValue(4000, 'income'), '4.000 €');
  assert.equal(summaryValue(4000.25, 'income', 2), '4.000,25 €');
  assert.equal(summaryPercent(25.01), '25,0 %');
  for (const invalid of [null, undefined, NaN, Infinity, -Infinity, '0', false, {}]) {
    assert.equal(summaryMoney(invalid), 'pendiente');
    assert.equal(summaryPercent(invalid), 'pendiente');
  }
});

test('SYNTHETIC ambos porcentajes: rojo <0, ámbar 0..15 inclusive, neutral (15,25], verde >25', () => {
  for (const [number, tone] of [[-0.01, 'bad'], [0, 'low'], [-0, 'low'], [15, 'low'], [15.01, 'neutral'], [25, 'neutral'], [25.01, 'good']] as const) {
    assert.equal(summaryPercentTone(number), tone);
    for (const field of ['marginPct', 'afterPersonalMarginPct']) assert.equal(summaryMetricClass({ [field]: number }, field), `summary-pct--${tone}`);
  }
  for (const invalid of [null, undefined, NaN, Infinity, '0']) assert.equal(summaryPercentTone(invalid), 'neutral');
  assert.equal(summaryMetricClass(null, 'marginPct'), 'summary-pct--neutral');
  assert.equal(summaryMetricClass({ weightPct: -10 }, 'weightPct'), undefined);
  assert.equal(summaryMetricClass({ income: -10 }, 'income'), undefined);
  const html = render([{ id: 'TONES', label: 'Tonos', metric: metric({ marginPct: 15, afterPersonalMarginPct: 25.01 }) }]);
  assert.match(html, /class="n summary-pct--low"[^>]*data-summary-field="marginPct">15,0 %/);
  assert.match(html, /class="n summary-pct--good"[^>]*data-summary-field="afterPersonalMarginPct">25,0 %/);
});

test('SYNTHETIC cero: requiere cuatro cifras conocidas; null y neto cero con actividad no se atenúan', () => {
  const zero = metric({ income: 0, cost: 0, margin: 0, afterPersonal: 0 });
  assert.equal(summaryZeroMetric(zero), true);
  assert.equal(summaryZeroMetric(metric({ income: 100, cost: 100, margin: 0, afterPersonal: 0 })), false);
  for (const field of ['income', 'cost', 'margin', 'afterPersonal']) for (const absent of [null, undefined, NaN, Infinity, '0']) assert.equal(summaryZeroMetric({ ...zero, [field]: absent }), false, `${field} ${absent}`);
  for (const absent of [null, undefined, {}, '0']) assert.equal(summaryZeroMetric(absent), false);
  const html = render([{ id: 'ZERO', label: 'Cero conocido', metric: zero }, { id: 'NULL', label: 'Desconocido', metric: { ...zero, cost: null } as Metric }, { id: 'ACTIVE', label: 'Actividad', metric: metric({ income: 100, cost: 100, margin: 0, afterPersonal: 0 }) }]);
  assert.match(rowHtml(html, 'data-business-block', 'ZERO'), /compact-summary-zero/);
  assert.doesNotMatch(rowHtml(html, 'data-business-block', 'NULL'), /compact-summary-zero/);
  assert.match(rowHtml(html, 'data-business-block', 'NULL'), />pendiente<\/td>/);
  assert.doesNotMatch(rowHtml(html, 'data-business-block', 'ACTIVE'), /compact-summary-zero/);
});

test('SYNTHETIC siete columnas, formato entero, TOTAL y nota EXACTA PR19 sin mutar DTO', () => {
  const m = Object.freeze(metric());
  const rows = Object.freeze([{ id: 'MAYORISTA', label: 'MAYORISTA', metric: m }, { id: 'TOTAL', label: 'TOTAL', total: true, metric: m }]);
  const before = JSON.stringify(rows);
  const html = render(rows as unknown as CompactSummaryRow<Metric>[]);
  const thead = html.match(/<thead>[\s\S]*?<\/thead>/)![0];
  assert.equal((thead.match(/<th\b/g) ?? []).length, 7);
  assert.equal(COMPACT_SUMMARY_COLUMNS.length, 6);
  assert.match(thead, /Después de personal %/);
  const main = rowHtml(html, 'data-business-block', 'MAYORISTA');
  assert.equal((main.match(/<(?:th|td)\b/g) ?? []).length, 7);
  assert.match(main, /4\.000 €/); assert.match(main, /−6\.055 €/);
  assert.doesNotMatch(main, /,\d{2} €/);
  assert.match(html, /compact-summary-total/);
  assert.equal(PERSONAL_SCOPE_NOTE, 'Personal imputado: David (91 %) y Esteve. Técnicos de Draxton incluidos en el coste de Draxton. Estructura (Lorena y dirección) no incluida.');
  assert.ok(html.indexOf(PERSONAL_SCOPE_NOTE) > html.indexOf('</table>'));
  assert.equal(JSON.stringify(rows), before);
  assert.doesNotMatch(render([{ id: 'TOTAL', label: 'TOTAL' }], { personalNote: false }), /data-personal-scope/);
});

test('SYNTHETIC control discreto accesible conserva aria-label, referencias únicas y detalle oculto SSR', () => {
  const rows = [{ id: 'B', label: 'Bloque', metric: metric(), detail: <p>SYNTHETIC_DETAIL 4.000,25 €</p> }];
  const html = render(rows);
  assert.match(html, /aria-label="Ver detalle de Bloque"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /<svg[^>]*aria-hidden="true"[^>]*focusable="false"/);
  assert.doesNotMatch(html, />Ver detalle<\/button>/);
  const controlId = html.match(/aria-controls="([^"]+)"/)![1];
  assert.ok(html.includes(`id="${controlId}"`));
  assert.match(rowHtml(html, 'data-summary-detail', 'B'), /hidden=""[\s\S]*colSpan="7"/);
  const h = harness(); let tree = h.render({ ...baseProps, rows });
  button(tree, 'Bloque').props.onClick(); tree = h.render({ ...baseProps, rows });
  assert.equal(button(tree, 'Bloque').props['aria-expanded'], true);
  assert.doesNotMatch(rowHtml(renderToStaticMarkup(tree), 'data-summary-detail', 'B'), /hidden=""/);
  button(tree, 'Bloque').props.onClick(); tree = h.render({ ...baseProps, rows });
  assert.match(rowHtml(renderToStaticMarkup(tree), 'data-summary-detail', 'B'), /hidden=""/);
});

test('SYNTHETIC Mayorista e Instalaciones despliegan subfilas independientes incluso sin detail', () => {
  const rows: CompactSummaryRow<Metric>[] = [
    { id: 'INSTALACIONES_PROYECTOS', label: 'Instalaciones', metric: metric(), subgroups: [{ id: 'INSTALACIONES_DRAXTON', label: 'Instalaciones Draxton', metric: metric() }] },
    { id: 'MAYORISTA', label: 'MAYORISTA', metric: metric(), subgroups: [
      { id: 'MAYORISTA_CONOCIDO', label: 'Coste documentado / manual', metric: metric({ income: null, cost: 4000, margin: null, afterPersonal: null, marginPct: null, afterPersonalMarginPct: null }) },
      { id: 'MAYORISTA_ESTIMADO', label: 'Coste estimado (92 %)', metric: metric() },
    ] },
  ];
  const h = harness(), props = { ...baseProps, rows }; let tree = h.render(props);
  let html = renderToStaticMarkup(tree);
  assert.match(rowHtml(html, 'data-installation-subgroup', 'INSTALACIONES_DRAXTON'), /hidden=""/);
  assert.match(rowHtml(html, 'data-summary-subgroup', 'MAYORISTA_CONOCIDO'), /hidden=""/);
  assert.doesNotMatch(rowHtml(html, 'data-business-block', 'MAYORISTA'), /hidden=""/);
  button(tree, 'Instalaciones').props.onClick(); tree = h.render(props); html = renderToStaticMarkup(tree);
  assert.doesNotMatch(rowHtml(html, 'data-installation-subgroup', 'INSTALACIONES_DRAXTON'), /hidden=""/);
  assert.match(rowHtml(html, 'data-summary-subgroup', 'MAYORISTA_CONOCIDO'), /hidden=""/);
  button(tree, 'MAYORISTA').props.onClick(); tree = h.render(props); html = renderToStaticMarkup(tree);
  for (const id of ['MAYORISTA_CONOCIDO', 'MAYORISTA_ESTIMADO']) {
    const row = rowHtml(html, 'data-summary-subgroup', id);
    assert.doesNotMatch(row, /hidden=""|data-installation-subgroup/);
    assert.match(row, /data-summary-parent="MAYORISTA"/);
    assert.equal((row.match(/<(?:th|td)\b/g) ?? []).length, 7);
  }
  const refs = button(tree, 'MAYORISTA').props['aria-controls'].split(' ');
  assert.equal(refs.length, 2);
  refs.forEach((id: string) => assert.ok(elements(tree).some(node => node.props.id === id)));
  button(tree, 'Instalaciones').props.onClick(); tree = h.render(props); html = renderToStaticMarkup(tree);
  assert.match(rowHtml(html, 'data-installation-subgroup', 'INSTALACIONES_DRAXTON'), /hidden=""/);
  assert.doesNotMatch(rowHtml(html, 'data-summary-subgroup', 'MAYORISTA_CONOCIDO'), /hidden=""/);
  assert.doesNotMatch(rowHtml(html, 'data-business-block', 'MAYORISTA'), /hidden=""/);
});

test('SYNTHETIC nietos no aparecen si se cierra un ancestro y IDs repetidos entre bloques no acoplan expansión', () => {
  const subgroup = (name: string) => ({ id: 'SAME', label: name, metric: metric(), detail: <p>{name} técnico</p>, subgroups: [{ id: 'LEAF', label: `${name} hoja`, metric: metric() }] });
  const rows = [{ id: 'INST', label: 'INST', subgroups: [subgroup('Inst hijo')] }, { id: 'MAYORISTA', label: 'Mayorista', subgroups: [subgroup('Mayorista hijo')] }];
  const h = harness(), props = { ...baseProps, rows }; let tree = h.render(props);
  button(tree, 'INST').props.onClick(); tree = h.render(props);
  button(tree, 'Inst hijo').props.onClick(); tree = h.render(props);
  assert.equal(button(tree, 'Inst hijo').props['aria-expanded'], true);
  assert.equal(button(tree, 'Mayorista hijo').props['aria-expanded'], false);
  button(tree, 'INST').props.onClick(); tree = h.render(props);
  for (const row of elements(tree).filter(node => node.type === 'tr' && node.props['data-summary-subgroup'])) assert.equal(row.props.hidden, true);
});

test('SYNTHETIC callbacks opcionales no exigen shape ni cambian helpers legacy; onSelect sigue disponible', () => {
  let selected = 0;
  const rows = [{ id: 'OPAQUE', label: 'Legacy opaco', metric: 'opaque', onSelect: () => selected++, detail: <p>Detalle</p> }];
  const h = harness(); const tree = h.render({ label: 'Legacy', rows, value: (m: string, field: string) => `${m}:${field}` });
  const select = elements(tree).find(node => node.type === 'button' && node.props.title === 'Filtrar documentos de Legacy opaco')!;
  select.props.onClick(); assert.equal(selected, 1);
  const html = renderToStaticMarkup(tree);
  assert.match(html, /opaque:afterPersonalMarginPct/);
  assert.doesNotMatch(html, /summary-pct--|compact-summary-zero/);
});

test('SYNTHETIC CSS acotado: columnas fijas, zebra, TOTAL, colores compartidos y ningún acceso a datos', () => {
  const css = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/compact-summary.css'), 'utf8');
  assert.match(css, /table-layout:\s*fixed/);
  assert.match(css, /compact-summary-col-money/); assert.match(css, /compact-summary-col-percent/);
  assert.match(css, /compact-summary-stripe/); assert.match(css, /color-mix/);
  assert.match(css, /compact-summary-total[\s\S]*border-top:\s*2px[\s\S]*font-weight:\s*700/);
  assert.match(css, /tbody th[^}]*position:\s*static/);
  for (const tone of ['bad', 'low', 'good', 'neutral']) assert.ok(css.includes(`.summary-pct--${tone}`));
  const zeroRules = css.match(/[^{}]*compact-summary-zero[^{}]*\{[^}]*\}/g) ?? [];
  assert.equal(zeroRules.length, 1);
  for (const selector of zeroRules[0].split('{')[0].split(',').filter(value => value.includes('> td'))) {
    for (const tone of ['bad', 'low', 'good']) assert.ok(selector.includes(`:not(.summary-pct--${tone})`), selector);
  }
  const helpers = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/summary-format.ts'), 'utf8');
  assert.doesNotMatch(source + helpers + css, /\bfetch\s*\(|from ['"]@\/lib\/|localStorage|document\.cookie|sessionStorage|@font-face|url\(/);
});
