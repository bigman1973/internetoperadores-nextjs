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
function harness(puedeAprobar = false) {
  const ds = {
    grupos: [{ nombre: 'Red propia', fijoCoste: true, sinPrecio: false, propuesta: 10 }, { nombre: 'Aire Networks', fijoCoste: false, sinPrecio: false, propuesta: 10 }],
    clientes: [{ id: 'mixed', nombre: 'Cliente mixto', cif: null, tipo: 'E' as const, tipoOrigen: 'NIF' as const }],
    contratos: [
      { clave: 'external', cliente: 0, grupo: 1, codigo: 'EXT', tarifa: 'Operador', periodicidad: 'M' as const, ingreso: 80, coste: 30, costeEstimado: 0, tieneRedpropia: false },
      { clave: 'radio', cliente: 0, grupo: 0, codigo: 'RAD', tarifa: 'PERDIU 1', periodicidad: 'M' as const, ingreso: 100, coste: 40, costeEstimado: 5, tieneRedpropia: true, redNetworkGroup: classification.RED_NETWORK_GROUPS[0], componentesRed: { TEMPLUS: { real: 35, estimado: 5 } } },
      { clave: 'dedicated', cliente: 0, grupo: 0, codigo: 'DED', tarifa: 'TRENCALOS 12', periodicidad: 'M' as const, ingreso: 150, coste: 60, costeEstimado: 0, tieneRedpropia: true, redNetworkGroup: classification.RED_NETWORK_GROUPS[1] },
    ],
    meta: { avisos: [], tendencias: [], desde: '2026-01', hasta: '2026-10', redCensus: { cutoff: '2026-10-31', active: 3, pending: 0, noIncome: 0 }, sinImporte: { contratos: 0, productos: {} }, excluidos: [], calidadCoste: { 'Red propia': { real: 95, estimado: 5 } }, reglasCoste: [], generadoAt: '2026-12-09T00:00:00Z' },
  };
  const saved: calc.Estado = { ...calc.estadoBase(ds), nombre: 'Escenario guardado', cost: { 'Red propia': 20, 'Aire Networks': 50 }, cli: { mixed: 15 }, con: { radio: 25, external: 40, dedicated: 35 }, churnE: 10, scope: { version: 1, category: calc.OWN_NETWORK_CATEGORY, networkGroup: classification.RED_NETWORK_GROUPS[0] } };
  const records = new Map<string, { slots: any[]; deps: any[][]; memo: any[] }>();
  let current: ReturnType<typeof getRecord>, cursor = 0, effects: Array<() => any> = [], tree: any;
  const requests: { url: string; init?: any }[] = [];
  const pending: { url: string; init?: any; resolve: (value: any) => void; reject: (error: any) => void }[] = [];
  let datasetFetches = 0, deferDatasets = false;
  let savedError = '';
  let mountedEffect: (() => any) | undefined, mountedCleanup: (() => any) | undefined;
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
      if (url.includes('/dataset?')) {
        datasetFetches++;
        if (deferDatasets) return await new Promise((resolve, reject) => pending.push({ url, init, resolve, reject }));
        const query = new URLSearchParams(url.split('?')[1]);
        body = dataset(query.get('desde')!, query.get('hasta')!);
      }
      else if (url === '/api/admin/subida-precios/escenarios' && init?.method === 'POST') body = { id: 'new' };
      else if (url === '/api/admin/subida-precios/escenarios') body = { escenarios: [{ id: 'saved', nombre: saved.nombre, estadoAprobacion: 'BORRADOR', resumen: {}, desde: '2026-01', hasta: '2026-10', createdAt: '2026-12-09T00:00:00Z', autor: 'Synthetic' }] };
      else if (url.endsWith('/saved')) {
        if (savedError) return { ok: false, status: 503, json: async () => ({ error: savedError }) };
        body = { estado: saved, desde: '2026-01', hasta: '2026-10' };
      }
      else throw Error('Forbidden API: ' + url);
      return { ok: true, json: async () => JSON.parse(JSON.stringify(body)) };
    },
    AbortController, URLSearchParams,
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
  function render() { tree = expand(jsx(module.exports.default, { puedeAprobar, rol: 'GERENTE', migracionLista: true }), 'root'); return tree; }
  async function flush() {
    for (let i = 0; i < 8; i++) { render(); const pending = effects; effects = []; pending.forEach(fn => { if (!mountedEffect) { mountedEffect = fn; mountedCleanup = fn(); } else fn(); }); await new Promise(resolve => setImmediate(resolve)); }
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
  function dataset(desde = '2026-01', hasta = '2026-10') {
    const [year, month] = hasta.split('-').map(Number);
    return { ...ds, meta: { ...ds.meta, desde, hasta, redCensus: { ...ds.meta.redCensus, cutoff: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10), pending: hasta >= '2026-11' ? 7 : 0 } } };
  }
  function respond(index: number, body = dataset(), status = 200) { pending[index].resolve({ ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(body)) }); }
  return { ds, saved, flush, render, change, click, view, one, all, text, requests, blobs, pending, dataset, respond, exports: module.exports,
    defer() { deferDatasets = true; }, replayMount() { mountedCleanup?.(); mountedCleanup = mountedEffect?.(); },
    failSaved(error: string) { savedError = error; },
    datasetFetches: () => datasetFetches, rootState: () => records.get('root/default')?.slots ?? [...records.values()][0].slots };
}

const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const button = (h: ReturnType<typeof harness>, label: string) => h.one(n => n.type === 'button' && h.text(n) === label);
function assertBlocked(h: ReturnType<typeof harness>) {
  assert.equal(button(h, 'Guardar escenario').props.disabled, true);
  assert.equal(button(h, 'Descargar CSV').props.disabled, true);
}

test('pure period helpers reject invalid ranges and inconsistent metadata without normalizing data', () => {
  const h = harness(), { periodoValido, mismoPeriodo, periodoDeRespuesta } = h.exports;
  assert.equal(periodoValido({ desde: '2026-01', hasta: '2026-11' }), true);
  assert.equal(periodoValido({ desde: '2026-11', hasta: '2026-11' }), true);
  for (const p of [{ desde: '2026-12', hasta: '2026-11' }, { desde: '2026-00', hasta: '2026-10' }, { desde: '2026-01', hasta: '2026-13' }, { desde: '', hasta: '2026-11' }]) assert.equal(periodoValido(p), false);
  assert.equal(mismoPeriodo({ desde: '2026-01', hasta: '2026-11' }, { desde: '2026-01', hasta: '2026-10' }), false);
  const p = { desde: '2026-01', hasta: '2026-11' }, meta = h.dataset(p.desde, p.hasta).meta;
  assert.deepEqual(plain(periodoDeRespuesta(meta, p)), p);
  assert.throws(() => periodoDeRespuesta(h.dataset().meta, p), /periodo del dataset/);
  for (const cutoff of ['2026-10-31', '2026-11-29']) assert.throws(() => periodoDeRespuesta({ ...meta, redCensus: { ...meta.redCensus, cutoff } }, p), /corte del censo/);
  assert.deepEqual(plain(periodoDeRespuesta(h.dataset('2028-02', '2028-02').meta, { desde: '2028-02', hasta: '2028-02' })), { desde: '2028-02', hasta: '2028-02' });
});

test('both real period selects autoload both endpoints and preserve state, scope and hidden overrides', async () => {
  const h = harness(); await h.flush(); h.view('escenarios'); await h.click('Abrir');
  const before = JSON.stringify(h.rootState()[4]); h.defer();
  h.change('Costes hasta', '2026-11');
  assert.equal(h.pending.length, 1);
  assert.equal(h.pending[0].url, '/api/admin/subida-precios/dataset?desde=2026-01&hasta=2026-11');
  assertBlocked(h);
  let text = h.text(h.render());
  assert(text.includes('Periodo aplicado (datos en pantalla): ene 2026 a oct 2026.'));
  assert(text.includes('Cargando ene 2026 a nov 2026'));
  assert(text.includes('censo al 2026-10-31')); assert(!text.includes('censo al 2026-11-30'));
  // Execute actual disabled handlers too: persistence and export have defensive guards.
  await button(h, 'Descargar CSV').props.onClick();
  h.one(n => n.type === 'input' && n.props.id === 'sName').props.onChange({ target: { value: 'Nombre sintético' } }); h.render();
  h.one(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); await h.flush();
  assert.equal(h.blobs.length, 0); assert(!h.requests.some(r => r.init?.method === 'POST'));
  h.respond(0, h.dataset('2026-01', '2026-11')); await h.flush();
  assert.equal(JSON.stringify(h.rootState()[4]), before);
  text = h.text(h.render()); assert(text.includes('Periodo aplicado (datos en pantalla): ene 2026 a nov 2026.'));
  assert(text.includes('censo al 2026-11-30')); assert(text.includes('7 por verificar en ISP'));
  assert.equal(button(h, 'Descargar CSV').props.disabled, false);
  h.change('Costes desde', '2026-02');
  assert.equal(h.pending[1].url, '/api/admin/subida-precios/dataset?desde=2026-02&hasta=2026-11');
  h.respond(1, h.dataset('2026-02', '2026-11')); await h.flush();
  assert.equal(JSON.stringify(h.rootState()[4]), before);
  h.one(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); await h.flush();
  const posted = JSON.parse(h.requests.find(r => r.init?.method === 'POST')!.init.body);
  assert.deepEqual(posted.periodo, { desde: '2026-02', hasta: '2026-11' });
  assert.deepEqual(posted.estado.scope, h.saved.scope); assert.deepEqual(posted.estado.con, h.saved.con);
});

test('invalid selection makes no request, cancels pending request and remains blocked until valid', async () => {
  const h = harness(); await h.flush(); h.defer();
  h.change('Costes hasta', '2026-11'); h.change('Costes desde', '2026-12');
  assert.equal(h.pending.length, 1); assert.equal(h.pending[0].init.signal.aborted, true);
  assertBlocked(h); assert.equal(button(h, 'Aplicar periodo').props.disabled, true);
  assert(h.text(h.render()).includes('Selección inválida'));
  h.respond(0, h.dataset('2026-01', '2026-11')); await h.flush();
  assert.equal(h.one(n => n.props?.['aria-label'] === 'Costes desde').props.value, '2026-12');
  assert(h.text(h.render()).includes('censo al 2026-10-31'));
  h.change('Costes hasta', '2026-12'); assert.equal(h.pending.length, 2);
  assert.equal(h.pending[1].url, '/api/admin/subida-precios/dataset?desde=2026-12&hasta=2026-12');
  h.respond(1, h.dataset('2026-12', '2026-12')); await h.flush();
  assert.equal(button(h, 'Descargar CSV').props.disabled, false);
});

test('late response cannot finish a newer load or regress the applied period and selected endpoints', async () => {
  const h = harness(); await h.flush(); h.defer();
  h.change('Costes hasta', '2026-11'); h.change('Costes desde', '2026-02');
  assert.equal(h.pending[0].init.signal.aborted, true);
  h.respond(0, h.dataset('2026-01', '2026-11')); await h.flush();
  assertBlocked(h); assert(h.text(h.render()).includes('Cargando feb 2026 a nov 2026'));
  h.respond(1, h.dataset('2026-02', '2026-11')); await h.flush();
  h.change('Costes hasta', '2026-12'); h.change('Costes desde', '2026-03');
  h.respond(3, h.dataset('2026-03', '2026-12')); await h.flush();
  h.respond(2, h.dataset('2026-02', '2026-12')); await h.flush();
  assert.equal(h.one(n => n.props?.['aria-label'] === 'Costes desde').props.value, '2026-03');
  assert(h.text(h.render()).includes('Periodo aplicado (datos en pantalla): mar 2026 a dic 2026.'));
});

test('stale HTTP and abort errors are ignored but current failures stay visible with retry', async () => {
  const h = harness(); await h.flush(); h.defer();
  h.change('Costes hasta', '2026-11'); h.change('Costes desde', '2026-02');
  h.respond(1, { error: 'Fallo actual legítimo' } as any, 503); await h.flush();
  h.pending[0].reject(Object.assign(new Error('Abortado antiguo'), { name: 'AbortError' })); await h.flush();
  assert(h.text(h.render()).includes('Fallo actual legítimo')); assert(!h.text(h.render()).includes('Abortado antiguo'));
  assert(h.text(h.render()).includes('no aplicada')); assertBlocked(h);
  void button(h, 'Aplicar periodo').props.onClick(); await h.flush(); assert.equal(h.pending[2].url, '/api/admin/subida-precios/dataset?desde=2026-02&hasta=2026-11');
  h.respond(2, h.dataset('2026-02', '2026-11')); await h.flush();
  assert(!h.text(h.render()).includes('Fallo actual legítimo'));
  h.change('Costes hasta', '2026-12'); h.change('Costes desde', '2026-03');
  h.respond(4, h.dataset('2026-03', '2026-12')); await h.flush();
  h.respond(3, { error: 'HTTP antiguo' } as any, 500); await h.flush();
  assert(!h.text(h.render()).includes('HTTP antiguo')); assert.equal(button(h, 'Descargar CSV').props.disabled, false);
});

test('a current AbortError without a newer request is not silently hidden', async () => {
  const h = harness(); await h.flush(); h.defer(); h.change('Costes hasta', '2026-11');
  h.pending[0].reject(Object.assign(new Error('Abort actual inesperado'), { name: 'AbortError' })); await h.flush();
  assert(h.text(h.render()).includes('Abort actual inesperado')); assertBlocked(h);
});

test('inconsistent API range or census cutoff raises an error without patching old data', async () => {
  const h = harness(); await h.flush(); h.defer(); h.change('Costes hasta', '2026-11');
  h.respond(0, h.dataset()); await h.flush();
  assert(h.text(h.render()).includes('periodo del dataset no coincide')); assertBlocked(h);
  assert(h.text(h.render()).includes('censo al 2026-10-31'));
  assert.equal(h.one(n => n.props?.['aria-label'] === 'Costes hasta').props.value, '2026-11');
  void button(h, 'Aplicar periodo').props.onClick(); await h.flush(); const bad = h.dataset('2026-01', '2026-11'); bad.meta.redCensus.cutoff = '2026-10-31';
  h.respond(1, bad); await h.flush();
  assert(h.text(h.render()).includes('corte del censo no coincide')); assert(h.text(h.render()).includes('0 por verificar en ISP'));
  assert(!h.text(h.render()).includes('7 por verificar en ISP')); assertBlocked(h);
});

test('initial mount replay and late initial HTTP response cannot beat a newer period load', async () => {
  const h = harness(); h.defer(); await h.flush(); assert.equal(h.pending.length, 1);
  h.replayMount(); await h.flush(); assert.equal(h.pending.length, 2); assert.equal(h.pending[0].init.signal.aborted, true);
  h.respond(1, h.dataset()); await h.flush(); h.change('Costes hasta', '2026-11');
  h.respond(2, h.dataset('2026-01', '2026-11')); await h.flush();
  h.respond(0, h.dataset()); await h.flush();
  assert(h.text(h.render()).includes('censo al 2026-11-30'));
  assert.equal(h.one(n => n.props?.['aria-label'] === 'Costes hasta').props.value, '2026-11');
});

test('opening a saved scenario shares the period transition without prematurely relabelling data', async () => {
  const h = harness(); await h.flush(); h.change('Costes hasta', '2026-11'); await h.flush();
  h.defer(); h.view('escenarios'); await h.click('Abrir');
  assert.equal(h.pending[0].url, '/api/admin/subida-precios/dataset?desde=2026-01&hasta=2026-10');
  assert.equal(h.one(n => n.props?.['aria-label'] === 'Costes hasta').props.value, '2026-10');
  assert(h.text(h.render()).includes('Periodo aplicado (datos en pantalla): ene 2026 a nov 2026.'));
  assert(h.text(h.render()).includes('Cargando ene 2026 a oct 2026')); assertBlocked(h);
  h.respond(0, h.dataset()); await h.flush();
  assert.deepEqual(plain(h.rootState()[4]), h.saved);
  assert(h.text(h.render()).includes('censo al 2026-10-31'));
  assert.equal(button(h, 'Descargar CSV').props.disabled, false);
});

test('unallocated supplier balance shows original cost but stays outside scope count and CSV', async () => {
  const h = harness(); h.ds.contratos.push({ ...h.ds.contratos[1], clave: 'sc:red-propia:sin-repartir', codigo: '', tarifa: 'Saldo proveedor', ingreso: 0, coste: 73.25, sinContrato: true } as any);
  await h.flush(); h.view('escenarios'); await h.click('Abrir');
  const text = h.text(h.render()); assert(text.includes('1 de 4 contratos'));
  assert(text.includes('Saldo proveedor sin contrato de Red propia: 73.25 de coste mensual original'));
  assert(text.includes('Fuera del ámbito, de la simulación y del CSV'));
  await h.click('Descargar CSV'); assert(!h.blobs.at(-1).join('').includes('Saldo proveedor'));
  assert.equal(h.ds.contratos.at(-1)!.coste, 73.25);
});

test('a successful period load does not erase an unrelated scenario HTTP error', async () => {
  const h = harness(); await h.flush(); h.failSaved('Error legítimo al abrir escenario');
  h.view('escenarios'); await h.click('Abrir');
  assert(h.text(h.render()).includes('Error legítimo al abrir escenario'));
  h.view('resumen'); h.change('Costes hasta', '2026-11'); await h.flush();
  assert(h.text(h.render()).includes('Error legítimo al abrir escenario'));
  assert(h.text(h.render()).includes('censo al 2026-11-30'));
});

test('persistent client/scenario actions are disabled and guard their handlers during period loading', async () => {
  const h = harness(true); await h.flush(); h.defer(); h.change('Costes hasta', '2026-11');
  h.view('clientes');
  const type = h.one(n => n.props?.['aria-label'] === 'Tipo de Cliente mixto');
  assert.equal(type.props.disabled, true); await type.props.onChange({ target: { value: 'R' } });
  h.view('escenarios');
  assert.equal(button(h, 'Aprobar').props.disabled, true); await button(h, 'Aprobar').props.onClick();
  assert.equal(button(h, 'Borrar').props.disabled, true); await button(h, 'Borrar').props.onClick();
  assert(!h.requests.some(r => /aprobar|tipo-cliente/.test(r.url) || r.init?.method === 'DELETE'));
  h.respond(0, h.dataset('2026-01', '2026-11')); await h.flush();
  assert.equal(button(h, 'Aprobar').props.disabled, false);
});
