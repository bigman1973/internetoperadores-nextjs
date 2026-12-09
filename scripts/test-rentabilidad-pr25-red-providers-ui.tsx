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
import { annualModel, contract, freeze, report } from './test-rentabilidad-pr25-red-providers-fixtures';
import type { RedProviderInput } from '../app/admin/rentabilidad/red-provider-table';

// Execute only local UI modules. No browser/authentication, HTTP, DB or screenshots.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
function harness(props: RedProviderInput) {
  const cache = new Map<string, any>(), states: any[] = []; let stateIndex = 0;
  const react = { ...React, useId: () => 'offline-red-provider', useMemo: (fn: () => unknown) => fn(),
    useState(initial: unknown) { const i = stateIndex++; if (!(i in states)) states[i] = initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; } };
  function load(file: string): any {
    const absolute = path.resolve(root, file); if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const result = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { fileName: absolute, reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    assert.equal(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, absolute);
    vm.runInNewContext(result.outputText, { module, exports: module.exports, console, require(name: string) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return jsx;
      if (name.endsWith('.css')) return {};
      if (name === './fonts') return { ioFontClasses: '' };
      if (name === 'next/dynamic') return { __esModule: true, default: () => () => null };
      if (/prisma|database|server-only|next-auth/.test(name)) throw Error('PR25_FORBIDDEN_MODULE');
      const candidate = name.startsWith('@/') ? path.join(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
      if (candidate) { const target = [candidate, candidate + '.ts', candidate + '.tsx'].find(f => fs.existsSync(f) && fs.statSync(f).isFile()); assert.ok(target, name); return load(target); }
      return native(name);
    }, fetch: () => { throw Error('PR25_OFFLINE_NO_HTTP'); } }, { filename: absolute });
    return module.exports;
  }
  const component = load('app/admin/rentabilidad/RedProviderTable.tsx').default;
  const render = () => { stateIndex = 0; return component(props); };
  return { html: () => renderToStaticMarkup(render()), click(label: string) { const node = nodes(render()).find(n => n.props['aria-label'] === label); assert.ok(node, label); node.props.onClick({ stopPropagation() {} }); },
    clickRow(label: string) { const node = nodes(render()).find(n => n.props['aria-label'] === label); assert.ok(node); const tr = nodes(render()).find(n => n.type === 'tr' && nodes(n.props.children).some(c => c.props['aria-label'] === label)); assert.ok(tr); tr.props.onClick(); } };
}
function nodes(tree: any): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<any>(tree)) return [];
  if (typeof tree.type === 'function') return nodes((tree.type as any)(tree.props));
  return [tree, ...nodes(tree.props.children)];
}
test('PR25 UI cinco filas, aviso no aditivo claro, sin subtotal ni total inventado', () => {
  const h = harness({ report: freeze(report()) }), html = h.html();
  for (const label of ['Templus', 'XOC', 'Cogent', 'RIPE', 'DE-CIX', 'No sumar filas.', 'Coste total Red propia contratos', 'Coste sólo componente proveedor', 'Margen €', 'Margen %', 'Sin datos / no aplicable']) assert.ok(html.includes(label), label);
  assert.equal((html.match(/aria-label="Ver contratos que usan /g) ?? []).length, 5);
  assert.doesNotMatch(html, /<tfoot|Subtotal|99\.999|<table[^>]*aria-label="Contratos que usan/);
});
test('PR25 UI click botón y fila expanden/cierran; contratos orden margen ascendente y cero ingreso —', () => {
  const h = harness({ report: freeze(report()) }); h.click('Ver contratos que usan XOC');
  let html = h.html(); assert.match(html, /aria-label="Ver contratos que usan XOC" aria-expanded="true"/);
  assert.match(html, /aria-label="Contratos que usan XOC"/); assert.ok(html.indexOf('>low<') < html.indexOf('>high<')); assert.ok(html.indexOf('>high<') < html.indexOf('>no-income<'));
  assert.match(html, /Sin ingreso en el período/); assert.match(html, /aria-sort="ascending"/);
  h.clickRow('Ver contratos que usan XOC'); html = h.html(); assert.doesNotMatch(html, /aria-label="Contratos que usan XOC"/);
  h.click('Ver contratos que usan DE-CIX'); assert.match(h.html(), /Sin evidencia pública de contratos que usan DE-CIX/);
});
test('PR25 UI anual cuota/tarifa por mes y métricas mensuales sumadas, no cuota anual ni agregado contaminado', () => {
  const h = harness({ model: freeze(annualModel()) }); h.click('Ver contratos que usan XOC'); const html = h.html();
  for (const text of ['Año 2026', 'Tarifa enero', 'Tarifa febrero', '2026-01', '2026-02', '300,00', '220,00', '50,00']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /99\.999|99999/);
});
test('PR25 UI no expone personal ni detalles de fuente; React escapa texto público', () => {
  const dto = report([contract('safe', 100, 40, { tariff: '<img src=x onerror="evil()">', clientCif: 'PRIVATE_CIF', personalCost: 42,
    personalName: 'PRIVATE_PERSON', description: 'PRIVATE_DESCRIPTION', costSources: [{ component: 'XOC', provider: 'XOC', amount: 40, status: 'REAL', source: 'factura:PRIVATE_ID', description: 'PRIVATE_SOURCE_DESCRIPTION', personal: 'PRIVATE_STAFF' }] })]);
  dto.personalLibro = [{ name: 'PRIVATE_PERSON', salary: 9999 }];
  const h = harness({ report: dto }); h.click('Ver contratos que usan XOC'); const html = h.html();
  assert.doesNotMatch(html, /PRIVATE_|<img|personalCost|personalLibro|salary/); assert.match(html, /&lt;img/);
});
