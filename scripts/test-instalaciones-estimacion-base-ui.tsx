import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
const code = ts.transpileModule(readFileSync('app/admin/rentabilidad/InstallationNativeBase.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function loader(react: any, fetch: any) {
  const module = { exports: {} as any };
  vm.runInNewContext(code, { module, exports: module.exports, require: (name: string) => { if (name === 'react') return react; if (name === 'react/jsx-runtime') return jsx; throw Error('UNEXPECTED_CLIENT_IMPORT ' + name); }, fetch, URLSearchParams, Date });
  return module.exports.default;
}
const coverage = { coveredBaseCents: 4000, evidence: 'Todos los costes de la parte de venta revisados', scope: 'ALL_COSTS_OF_SALE_SLICE' };
const data = { month: '2026-11', candidates: [{ saleId: 'factura:1', number: 'INST26/1', income: 100, costCents: 1500, baseCents: 10000, eligible: true, current: null }, { saleId: 'factura:2', number: 'INST26/2', income: 200, costCents: null, baseCents: 20000, eligible: false, current: null }], history: [], hasMoreHistory: false };
const response = (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
function nodes(value: any): any[] { return Array.isArray(value) ? value.flatMap(nodes) : React.isValidElement(value) ? [value, ...nodes((value.props as any).children)] : []; }
function text(value: any): string { return Array.isArray(value) ? value.map(text).join(' ') : React.isValidElement(value) ? text((value.props as any).children) : typeof value === 'string' || typeof value === 'number' ? String(value) : ''; }
function button(tree: any, content: string) { const found = nodes(tree).find(n => n.type === 'button' && text(n.props.children) === content); assert.ok(found, content); return found; }
function input(tree: any, label: string) { const found = nodes(tree).find(n => n.props['aria-label'] === label); assert.ok(found, label); return found; }
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
function harness(request: any) {
  const state: any[] = [], effects: any[] = [], refs: any[] = []; let si = 0, ei = 0, ri = 0, month = '2026-11', saved = 0;
  const hooks = {
    useState(initial: any) { const i = si++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial; return [state[i], (value: any) => { state[i] = typeof value === 'function' ? value(state[i]) : value; }]; },
    useRef(initial: any) { const i = ri++; return refs[i] ?? (refs[i] = { current: initial }); },
    useEffect(effect: any, deps: any[]) { const i = ei++, prior = effects[i]; if (!prior || deps.some((value, j) => value !== prior.deps[j])) { prior?.cleanup?.(); effects[i] = { deps, run: effect }; } },
  };
  const Client = loader(hooks, request);
  return { render() { si = ei = ri = 0; const tree = Client({ month, onSaved: () => saved++ }); for (const effect of effects) if (effect.run) { const fn = effect.run; effect.run = null; effect.cleanup = fn(); } return tree; }, month(value: string) { month = value; }, saved: () => saved };
}
async function loaded(h: any) { h.render(); await tick(); let tree = h.render(); input(tree, 'Venta BASE nativa').props.onChange({ target: { value: 'factura:1' } }); tree = h.render(); return tree; }
function fill(h: any) { for (const [label, value] of [['BASE venta cubierta nativa', '40,00'], ['Evidencia BASE nativa', coverage.evidence], ['Motivo BASE nativa', 'Todos los costes de esta parte revisados']]) input(h.render(), label).props.onChange({ target: { value } }); return h.render(); }
const simulate = 'Simular cobertura BASE', save = 'Guardar cobertura BASE simulada';

test('BASE actual SSR never fetches or writes and explains native-only/evidence/withdrawal scope', () => {
  const Client = loader(React, () => { throw Error('NO_HTTP_SSR'); });
  const html = renderToStaticMarkup(<Client month="2026-11" />);
  for (const phrase of ['compras ya vinculados nativamente', 'no importa líneas ISP', 'matcher', 'pendiente']) assert.ok(html.includes(phrase), phrase);
  assert.ok(!html.includes(save));
});

test('BASE hooks load/select/edit never save; explicit simulate then exact token+CAS save, refresh history', async () => {
  const calls: any[] = []; let stored = false;
  const h = harness(async (url: string, init: any = {}) => {
    assert.match(url, /^\/api\/admin\/rentabilidad\/instalaciones-base/); assert.equal(init.credentials, 'same-origin'); assert.equal(init.cache, 'no-store');
    if (!init.method) return response(stored ? { ...data, candidates: [{ ...data.candidates[0], current: { version: 1, hash: 'b'.repeat(64), coverage, actorId: 3, createdAt: '2026-12-06T00:58:00Z', reason: 'Synthetic owner decision' } }], history: [{ saleId: 'factura:1', version: 1, actorId: 3, createdAt: '2026-12-06T00:58:00Z', coverage, reason: 'Synthetic owner decision' }] } : data);
    const body = JSON.parse(init.body); calls.push(body);
    if (body.action === 'SIMULAR') return response({ simulationToken: 'a'.repeat(64), simulation: { cost: 70.2, margin: 29.8, costLabel: 'MANUAL + ESTIMADO' } });
    stored = true; return response({ saved: true, version: 1 });
  });
  await loaded(h); let tree = fill(h); assert.equal(calls.length, 0); assert.equal(button(tree, save).props.disabled, true);
  button(tree, save).props.onClick(); await tick(); assert.equal(calls.length, 0);
  button(tree, simulate).props.onClick(); await tick(); tree = h.render(); assert.equal(button(tree, save).props.disabled, false); assert.equal(calls.length, 1); assert.equal(calls[0].coverage.coveredBaseCents, 4000);
  button(tree, save).props.onClick(); await tick(); tree = h.render(); assert.equal(calls.length, 2); assert.equal(h.saved(), 1);
  assert.deepEqual(calls[1], { action: 'GUARDAR', month: '2026-11', saleId: 'factura:1', coverage, reason: 'Todos los costes de esta parte revisados', expectedVersion: 0, expectedHash: null, simulationToken: 'a'.repeat(64), confirmation: 'GUARDAR_BASE_INSTALACIONES' });
  assert.match(text(tree), /Versión BASE 1 guardada/); assert.match(text(tree), /v\s*1.*usuario\s+3/); assert.equal(button(tree, save).props.disabled, true);
});

test('BASE hooks coverage/evidence/reason/selected sale changes invalidate token and never trigger automatic POST', async () => {
  const calls: any[] = [];
  const h = harness(async (_url: string, init: any = {}) => { if (!init.method) return response(data); calls.push(JSON.parse(init.body)); return response({ simulationToken: 'a'.repeat(64), simulation: { cost: 70.2, margin: 29.8 } }); });
  await loaded(h); fill(h);
  for (const [label, value] of [['BASE venta cubierta nativa', '30'], ['Evidencia BASE nativa', 'Nueva evidencia de todos los costes revisados'], ['Motivo BASE nativa', 'Nuevo motivo para la cobertura revisada'], ['Venta BASE nativa', 'factura:2']]) {
    let tree = h.render(); button(tree, simulate).props.onClick(); await tick(); tree = h.render(); assert.equal(button(tree, save).props.disabled, false);
    const count = calls.length; input(tree, label).props.onChange({ target: { value } }); tree = h.render(); assert.equal(button(tree, save).props.disabled, true); assert.equal(calls.length, count);
  }
  assert.equal(input(h.render(), 'BASE venta cubierta nativa').props.disabled, true);
  assert.ok(calls.every(c => c.action === 'SIMULAR'));
});

test('BASE hooks clearing covered BASE previews withdrawal only; historical records stay visible', async () => {
  const current = { version: 2, hash: 'b'.repeat(64), coverage, actorId: 3, reason: 'Previous coverage', createdAt: '2026-12-06T00:58:00Z' };
  const calls: any[] = [];
  const h = harness(async (_url: string, init: any = {}) => { if (!init.method) return response({ ...data, candidates: [{ ...data.candidates[0], current }], history: [{ ...current, saleId: 'factura:1' }] }); const body = JSON.parse(init.body); calls.push(body); return response({ simulationToken: 'a'.repeat(64), simulation: { cost: null, margin: null, costLabel: 'PENDIENTE' } }); });
  let tree = await loaded(h); assert.equal(input(tree, 'BASE venta cubierta nativa').props.value, '40');
  input(tree, 'BASE venta cubierta nativa').props.onChange({ target: { value: '' } }); tree = h.render(); input(tree, 'Motivo BASE nativa').props.onChange({ target: { value: 'Retirada conservando versiones anteriores' } }); tree = h.render(); button(tree, simulate).props.onClick(); await tick(); tree = h.render();
  assert.equal(calls.length, 1); assert.equal(calls[0].coverage, null); assert.equal(calls[0].expectedVersion, 2); assert.equal(calls[0].expectedHash, current.hash); assert.match(text(tree), /Historial BASE.*v\s*2.*Previous coverage/); assert.match(text(tree), /PENDIENTE/);
});

test('BASE hooks 409 invalidates preview, 403 removes private candidate; neither auto-retries nor saves', async () => {
  for (const status of [409, 403]) {
    const calls: any[] = [];
    const h = harness(async (_url: string, init: any = {}) => { if (!init.method) return response(data); const body = JSON.parse(init.body); calls.push(body); return body.action === 'SIMULAR' ? response({ simulationToken: 'a'.repeat(64), simulation: {} }) : response({}, status); });
    await loaded(h); fill(h); button(h.render(), simulate).props.onClick(); await tick(); button(h.render(), save).props.onClick(); await tick(); const tree = h.render();
    assert.equal(calls.length, 2); assert.equal(h.saved(), 0); assert.match(text(tree), status === 409 ? /No se reintenta|no se reintenta/ : /No se confirmó/);
    if (status === 403) assert.ok(!nodes(tree).some(n => n.props['aria-label'] === 'BASE venta cubierta nativa')); else assert.equal(button(tree, save).props.disabled, true);
  }
});

test('BASE hooks delayed simulation cannot arm a save after month change', async () => {
  let resolve: any; const calls: any[] = [];
  const h = harness(async (_url: string, init: any = {}) => { if (!init.method) return response(data); calls.push(JSON.parse(init.body)); return new Promise(r => { resolve = r; }); });
  await loaded(h); fill(h); button(h.render(), simulate).props.onClick(); h.month('2026-12'); h.render(); await tick(); h.render();
  resolve(response({ simulationToken: 'a'.repeat(64), simulation: {} })); await tick(); const tree = h.render();
  assert.equal(calls.length, 1); assert.equal(calls[0].action, 'SIMULAR'); assert.ok(!nodes(tree).some(n => n.type === 'button' && text(n.props.children) === save && !n.props.disabled));
});

test('BASE regression: changing month during pending simulation releases busy controls in the new month', async () => {
  let resolve: any;
  const h = harness(async (_url: string, init: any = {}) => !init.method ? response(data) : new Promise(r => { resolve = r; }));
  await loaded(h); fill(h); button(h.render(), simulate).props.onClick(); h.render();
  h.month('2026-12'); h.render(); await tick(); let tree = h.render();
  resolve(response({ simulationToken: 'a'.repeat(64), simulation: {} })); await tick(); tree = h.render();
  assert.equal(input(tree, 'Venta BASE nativa').props.disabled, false, 'New month must not inherit busy=true from the discarded request');
});

test('BASE regression: delayed post-save refresh from old month cannot replace the new month candidates', async () => {
  let resolveOld: any, oldGets = 0;
  const december = { ...data, month: '2026-12', candidates: [data.candidates[1]] };
  const h = harness(async (url: string, init: any = {}) => {
    if (!init.method) {
      if (url.includes('2026-12')) return response(december);
      oldGets++;
      return oldGets === 1 ? response(data) : new Promise(r => { resolveOld = r; });
    }
    const body = JSON.parse(init.body);
    return body.action === 'SIMULAR' ? response({ simulationToken: 'a'.repeat(64), simulation: {} }) : response({ saved: true, version: 1 });
  });
  await loaded(h); fill(h); button(h.render(), simulate).props.onClick(); await tick(); button(h.render(), save).props.onClick(); await tick(); assert.ok(resolveOld);
  h.month('2026-12'); h.render(); await tick(); h.render();
  resolveOld(response(data)); await tick(); const tree = h.render();
  const options = nodes(tree).filter(n => n.type === 'option').map(n => text(n.props.children));
  assert.ok(!options.some(value => value.includes('INST26/1')), 'Late November refresh must not overwrite December data');
  assert.ok(options.some(value => value.includes('INST26/2')));
});
