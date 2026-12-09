import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as calc from '../lib/subida-precios/calc';
import * as classification from '../lib/rentabilidad/red-network-classification';
import * as selection from '../app/admin/rentabilidad/contract-selection';

// Execute the real client with isolated hooks and synthetic API responses. No DOM,
// browser, database, private fixtures, services, environment or additional packages.
type Element = { type: any; props: any; key?: any };
function harness() {
  const ds = {
    grupos: [{ nombre: 'Red propia', fijoCoste: true, sinPrecio: false, propuesta: 10 }, { nombre: 'Aire Networks', fijoCoste: false, sinPrecio: false, propuesta: 10 }],
    clientes: [{ id: 'mixed', nombre: 'Cliente mixto', cif: null, tipo: 'E' as const, tipoOrigen: 'NIF' as const }],
    contratos: [
      { clave: 'external', cliente: 0, grupo: 1, codigo: 'EXT', tarifa: 'Operador', periodicidad: 'M' as const, ingreso: 80, coste: 30, costeEstimado: 0, tieneRedpropia: false },
      { clave: 'radio', cliente: 0, grupo: 0, codigo: 'RAD', tarifa: 'PERDIU 1', periodicidad: 'M' as const, ingreso: 100, coste: 40, costeEstimado: 5, tieneRedpropia: true, redNetworkGroup: classification.RED_NETWORK_GROUPS[0], componentesRed: { TEMPLUS: { real: 35, estimado: 5 } } },
      { clave: 'dedicated', cliente: 0, grupo: 0, codigo: 'DED', tarifa: 'TRENCALOS 12', periodicidad: 'M' as const, ingreso: 150, coste: 60, costeEstimado: 0, tieneRedpropia: true, redNetworkGroup: classification.RED_NETWORK_GROUPS[1] },
    ],
    meta: { avisos: [], tendencias: [], desde: '2026-01', hasta: '2026-10', sinImporte: { contratos: 0, productos: {} }, excluidos: [], calidadCoste: { 'Red propia': { real: 95, estimado: 5 } }, reglasCoste: [], generadoAt: '2026-12-09T00:00:00Z' },
  };
  const saved: calc.Estado = { ...calc.estadoBase(ds), nombre: 'Escenario guardado', cost: { 'Red propia': 20, 'Aire Networks': 50 }, cli: { mixed: 15 }, con: { radio: 25, external: 40, dedicated: 35 }, churnE: 10, scope: { version: 1, category: calc.OWN_NETWORK_CATEGORY, networkGroup: classification.RED_NETWORK_GROUPS[0] } };
  const records = new Map<string, { slots: any[]; deps: any[][]; memo: any[] }>();
  let current: ReturnType<typeof getRecord>, cursor = 0, effects: Array<() => any> = [], tree: any;
  const requests: { url: string; init?: any }[] = [];
  const blobs: any[] = [];
  function getRecord(path: string) {
    if (!records.has(path)) records.set(path, { slots: [], deps: [], memo: [] });
    return records.get(path)!;
  }
  const same = (a: any[] | undefined, b: any[] | undefined) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const hooks = {
    Fragment: Symbol.for('fragment'),
    useState(value: any) {
      const rec = current, i = cursor++;
      if (!(i in rec.slots)) rec.slots[i] = typeof value === 'function' ? value() : value;
      return [rec.slots[i], (update: any) => { rec.slots[i] = typeof update === 'function' ? update(rec.slots[i]) : update; }];
    },
    useRef(value: any) {
      const rec = current, i = cursor++;
      if (!(i in rec.slots)) rec.slots[i] = { current: value };
      return rec.slots[i];
    },
    useMemo(fn: any, deps: any[]) {
      const i = cursor++;
      if (!same(current.deps[i], deps)) { current.memo[i] = fn(); current.deps[i] = deps; }
      return current.memo[i];
    },
    useCallback(fn: any, deps: any[]) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn: any, deps: any[]) {
      const i = cursor++;
      if (!same(current.deps[i], deps)) { current.deps[i] = deps; effects.push(fn); }
    },
  };
  const jsx = (type: any, props: any, key?: any): Element => ({ type, props: props ?? {}, key });
  const wrappers: any = {};
  for (const name of ['Fold', 'IoShell', 'Note', 'Pill', 'Toast', 'MarginChip']) wrappers[name] = (props: any) => jsx('div', props);
  wrappers.TopBar = (props: any) => jsx('div', { children: [props.controls, props.tabs, props.children] });
  wrappers.Kpis = (props: any) => jsx('kpis', props);
  wrappers.Tabs = (props: any) => jsx('tabs', props);
  for (const name of ['eur', 'num', 'pct']) wrappers[name] = (v: any) => v == null ? '—' : String(v);
  const module = { exports: {} as any };
  const code = ts.transpileModule(readFileSync('app/admin/subida-precios/SubidaClient.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require(name: string) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: hooks.Fragment };
      if (name === '@/lib/subida-precios/calc') return calc;
      if (name === '@/lib/rentabilidad/red-network-classification') return classification;
      if (name === '../rentabilidad/contract-selection') return selection;
      if (name === '@/components/io-ui/kit') return wrappers;
      if (name === './charts') return { Histo: () => null, ProdChart: () => null, Waterfall: () => null };
      throw Error('Forbidden import: ' + name);
    },
    fetch: async (url: string, init?: any) => {
      requests.push({ url, init });
      let body: any;
      if (url.includes('/dataset?')) body = ds;
      else if (url === '/api/admin/subida-precios/escenarios' && init?.method === 'POST') body = { id: 'new' };
      else if (url === '/api/admin/subida-precios/escenarios') body = { escenarios: [{ id: 'saved', nombre: saved.nombre, estadoAprobacion: 'BORRADOR', resumen: {}, desde: '2026-01', hasta: '2026-10', createdAt: '2026-12-09T00:00:00Z', autor: 'Synthetic' }] };
      else if (url.endsWith('/saved')) body = { estado: saved, desde: '2026-01', hasta: '2026-10' };
      else throw Error('Forbidden API: ' + url);
      return { ok: true, json: async () => JSON.parse(JSON.stringify(body)) };
    },
    setTimeout: () => 1, clearTimeout() {},
    Blob: class { constructor(parts: any[]) { blobs.push(parts); } },
    URL: { createObjectURL: () => 'blob:synthetic', revokeObjectURL() {} },
    document: { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } },
    confirm: () => { throw Error('No approval or deletion authorized'); },
  }, { timeout: 5000 });
  function expand(node: any, path: string): any {
    if (node == null || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((n, i) => expand(n, path + '/' + i));
    if (typeof node.type === 'function') {
      current = getRecord(path + '/' + node.type.name); cursor = 0;
      return expand(node.type(node.props), path + '/output');
    }
    return { ...node, props: { ...node.props, children: expand(node.props?.children, path + '/children') } };
  }
  function render() { tree = expand(jsx(module.exports.default, { puedeAprobar: false, rol: 'GERENTE', migracionLista: true }), 'root'); return tree; }
  async function flush() {
    for (let i = 0; i < 8; i++) { render(); const pending = effects; effects = []; pending.forEach(fn => fn()); await new Promise(resolve => setImmediate(resolve)); }
    render();
  }
  function all(predicate: (node: Element) => boolean): Element[] {
    const out: Element[] = [];
    function visit(node: any) {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== 'object') return;
      if (predicate(node)) out.push(node);
      visit(node.props?.children);
    }
    visit(tree); return out;
  }
  function text(node: any): string {
    if (Array.isArray(node)) return node.map(text).join('');
    if (node == null || typeof node === 'boolean') return '';
    return typeof node === 'object' ? text(node.props?.children) : String(node);
  }
  function one(predicate: (node: Element) => boolean) { const out = all(predicate); assert.equal(out.length, 1); return out[0]; }
  function change(label: string, value: string) { one(n => n.props?.['aria-label'] === label).props.onChange({ target: { value } }); render(); }
  async function click(label: string) { await one(n => n.type === 'button' && text(n) === label).props.onClick(); await flush(); }
  function view(value: string) { one(n => n.type === 'tabs').props.onChange(value); render(); }
  return { ds, saved, flush, render, change, click, view, one, all, text, requests, blobs, rootState: () => records.get('root/default')?.slots ?? [...records.values()][0].slots };
}

test('real client scope controls apply simulation, CSV and per-client totals; reset is non-destructive', async () => {
  const h = harness(); await h.flush();
  h.view('escenarios'); await h.click('Abrir');
  const before = JSON.stringify(h.saved);
  h.change('Categoría de producto', calc.OWN_NETWORK_CATEGORY);
  h.change('Grupo de Red propia', classification.RED_NETWORK_GROUPS[0]);
  h.view('clientes');
  await h.click('▸');
  const text = h.text(h.render());
  assert(text.includes('PERDIU 1')); assert(!text.includes('TRENCALOS 12')); assert(!text.includes('Nº EXT')); assert(text.includes('TEMPLUS: 40'));
  assert.equal((text.match(/Coste: 40/g) ?? []).length, 3); // Client, contract and scoped subtotal.
  const clientOwn = h.one(n => n.props?.['aria-label'] === 'Subida propia Cliente mixto');
  assert.equal(clientOwn.props.value, '15');
  const k = h.one(n => n.type === 'kpis').props.items;
  assert.equal(k[0].value, '112.5'); assert.equal(k[0].sub, 'hoy 100');
  await h.click('Descargar CSV');
  const csv = h.blobs.at(-1).join(''); assert(csv.includes('PERDIU 1')); assert(!csv.includes('TRENCALOS 12')); assert(!csv.includes('Operador'));
  h.change('Grupo de Red propia', classification.RED_NETWORK_GROUPS[1]);
  assert(h.text(h.render()).includes('TRENCALOS 12')); assert(!h.text(h.render()).includes('Nº RAD'));
  await h.click('Restablecer ámbito');
  assert(h.text(h.render()).includes('Nº EXT')); assert(h.text(h.render()).includes('Nº RAD')); assert(h.text(h.render()).includes('Nº DED'));
  const st = h.rootState()[4] as calc.Estado;
  assert.equal(st.scope, undefined); assert.deepEqual(JSON.parse(JSON.stringify(st.con)), h.saved.con); assert.deepEqual(JSON.parse(JSON.stringify(st.cli)), h.saved.cli);
  assert.equal(JSON.stringify(h.saved), before);
  const expected = calc.kpis(h.ds, calc.calcular(h.ds, calc.sinScope(h.saved)));
  assert.equal(h.one(n => n.type === 'kpis').props.items[0].value, String(expected.ingresoNuevo));
});

test('real client preserves loaded scope across views and posts it with all hidden overrides on save', async () => {
  const h = harness(); await h.flush(); h.view('escenarios'); await h.click('Abrir');
  assert.equal(h.one(n => n.props?.['aria-label'] === 'Categoría de producto').props.value, calc.OWN_NETWORK_CATEGORY);
  assert.equal(h.one(n => n.props?.['aria-label'] === 'Grupo de Red propia').props.value, classification.RED_NETWORK_GROUPS[0]);
  h.view('clientes'); h.change('Tipo', 'R');
  assert(h.text(h.render()).includes('Ningún cliente cumple el filtro.'));
  h.view('productos');
  assert.equal(h.one(n => n.type === 'kpis').props.items[0].value, '112.5');
  // Dialog ref is a harmless in-memory object; execute the actual save form.
  const slots = h.rootState(); slots[14].current = { showModal() {}, close() {} };
  await h.click('Guardar escenario');
  h.one(n => n.type === 'input' && n.props.id === 'sName').props.onChange({ target: { value: 'Guardado con ámbito' } }); h.render();
  h.one(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); await h.flush();
  const request = h.requests.find(r => r.init?.method === 'POST'); assert(request);
  const posted = JSON.parse(request.init.body);
  assert.deepEqual(posted.estado.scope, h.saved.scope); assert.deepEqual(posted.estado.con, h.saved.con); assert.deepEqual(posted.estado.cli, h.saved.cli);
  assert.equal(posted.resumen.ingresoHoy, 100); assert.equal(posted.resumen.ingresoNuevo, 112.5);
  assert(h.requests.every(r => !/aprobar|tipo-cliente/.test(r.url)));
});
