import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';

// SYNTHETIC_FIXTURE_ONLY: these arbitrary amounts are test fixtures, not financial results.
// Real TSX and real io-ui -> closed VM -> ReactDOMServer. No browser, HTTP, DB,
// credentials, environment access, auth/session creation or production fixtures.
// Only CSS/fonts and the event harness's React hooks are replaced.
const root = path.resolve(__dirname, '..');
const clientFile = 'app/admin/finanzas/analitica-costes/red-propia/RedPropiaClient.tsx';
const kitFile = 'components/io-ui/kit.tsx';
const endpoint = '/api/admin/rentabilidad/red-componentes';
const source = fs.readFileSync(path.join(root, clientFile), 'utf8');
const response = (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return body; } });
function load(react: any = React, fetch: any = () => { throw Error('PR22_UI_REAL_HTTP_FORBIDDEN'); }) {
  const modules = new Map<string, { exports: any }>();
  function module(relative: string): any {
    assert.ok([clientFile, kitFile].includes(relative), `PR22_UI_UNEXPECTED_MODULE: ${relative}`);
    if (modules.has(relative)) return modules.get(relative)!.exports;
    const target = { exports: {} as any }; modules.set(relative, target);
    const output = ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), {
      fileName: relative, reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    assert.equal(output.diagnostics?.length, 0);
    vm.runInNewContext(output.outputText, { module: target, exports: target.exports, fetch, URLSearchParams,
      require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsx;
        if (relative === kitFile && name === './io-ui.css') return {};
        if (relative === kitFile && name === './fonts') return { ioFontClasses: '' };
        if (name === '@/components/io-ui/kit') return module(kitFile);
        throw Error(`PR22_UI_UNEXPECTED_IMPORT: ${name}`);
      },
    }, { filename: relative, timeout: 3000 });
    return target.exports;
  }
  return module(clientFile);
}
function fixture(overrides: any = {}) {
  return { month: '2026-11', readOnly: false, headVersion: 3,
    currentConfig: { schema: 'RED_COMPONENTES_PR22_V1', effectiveFrom: '2026-10', rows: [
      { tariff: 'SYNTHETIC Cloud 101', group: 'SYNTHETIC grupo', category: 'SYNTHETIC categoría', inOwnNetwork: true, review: true,
        templus: true, xoc: false, cogent: true, ripe: true, mb: 111, ips: 2, templusWeight: 1.25, xocCircuits: null },
      { tariff: 'SYNTHETIC CAD', group: 'SYNTHETIC CAD', category: 'SYNTHETIC CAD', inOwnNetwork: false, review: false,
        templus: false, xoc: false, cogent: false, ripe: false, mb: null, ips: 0, templusWeight: null, xocCircuits: 0 },
    ] },
    history: [{ version: 3, effectiveFrom: '2026-10', actorId: 'SYNTHETIC_ACTOR', createdAt: '2026-10-03T10:15:00.000Z', changes: ['SYNTHETIC Mb', 'SYNTHETIC Grupo'] }], ...overrides };
}
function simulation() {
  return {
    tariffs: [
      { tariff: 'SYNTHETIC Cloud 101', contracts: 7, incomeCents: '10001', costCents: '18005', marginCents: '-8004',
        beforeCostCents: '18006', deltaCostCents: '-1', components: { TEMPLUS: '10000', XOC: '7000', COGENT: '1000', RIPE: '5' } },
      { tariff: 'SYNTHETIC CAD', contracts: null, incomeCents: null, costCents: null, marginCents: null,
        components: { TEMPLUS: null, XOC: null, COGENT: null, RIPE: null } },
    ],
    components: [
      { component: 'TEMPLUS', costCents: '10001', allocatedCents: '10000', unallocatedCents: '1', realCents: '0', estimatedCents: '10001' },
      { component: 'XOC', costCents: '7000', allocatedCents: '7000', unallocatedCents: '0', realCents: '0', estimatedCents: '7000' },
      { component: 'COGENT', costCents: '1000', allocatedCents: '1000', unallocatedCents: '0', realCents: '1000', estimatedCents: '0' },
      { component: 'RIPE', costCents: '5', allocatedCents: '5', unallocatedCents: '0', realCents: '0', estimatedCents: '5' },
    ],
    totals: { incomeCents: '10001', costCents: '18006', allocatedCents: '18005', unallocatedCents: '1', marginCents: '-8005' },
    notes: ['SYNTHETIC_FIXTURE_ONLY fuente estimada', 'SYNTHETIC conciliación'], sourceHash: 'SYNTHETIC_SOURCE_HASH',
  };
}
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}
function labelled(tree: unknown, label: string) {
  const element = nodes(tree).find(node => node.props['aria-label'] === label);
  assert.ok(element, label); return element;
}
function htmlTable(html: string, label: string) {
  const start = html.indexOf(`<table aria-label="${label}"`); assert.notEqual(start, -1, label);
  return html.slice(start, html.indexOf('</table>', start) + 8);
}
const ui = load();
const ssr = (data = fixture()) => renderToStaticMarkup(React.createElement(ui.default, { initialData: data }));
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
function harness(data = fixture(), request?: (url: string, init: any) => any) {
  let index = 0, refIndex = 0, effectIndex = 0;
  const states: any[] = [], refs: any[] = [], effects: { deps?: any[]; cleanup?: () => void }[] = [], pending: (() => void)[] = [];
  const calls: { url: string; init: any; payload?: any }[] = [];
  const react = { ...React,
    useState(initial: any) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(initial: any) { const i = refIndex++; return refs[i] ?? (refs[i] = { current: initial }); },
    useEffect(effect: any, deps?: any[]) {
      const i = effectIndex++, old = effects[i];
      if (!old || !deps || deps.some((dep, j) => dep !== old.deps?.[j])) {
        effects[i] = { deps }; pending.push(() => { old?.cleanup?.(); effects[i].cleanup = effect(); });
      }
    },
  };
  const client = load(react, async (url: string, init: any) => {
    calls.push({ url, init, payload: init.body ? JSON.parse(init.body) : undefined });
    if (request) return request(url, init);
    if (init.method === 'GET') return response({ ...data, month: new URL(url, 'https://synthetic.invalid').searchParams.get('month') });
    const body = JSON.parse(init.body);
    return response(body.action === 'SIMULAR' ? { simulationToken: 'SYNTHETIC_TOKEN', simulation: simulation() }
      : { saved: true, version: 4, simulation: simulation(), pendingRecalculation: true });
  });
  return { calls, client,
    render() { index = 0; refIndex = 0; effectIndex = 0; const tree = client.default({ initialData: data }); for (const effect of pending.splice(0)) effect(); return tree; },
    unmount() { for (const effect of effects) effect.cleanup?.(); },
  };
}
function edit(h: ReturnType<typeof harness>, label: string, value: string | boolean) {
  const element = labelled(h.render(), label);
  element.props.onChange({ target: typeof value === 'boolean' ? { checked: value } : { value } });
}
function click(h: ReturnType<typeof harness>, label: string) {
  const element = labelled(h.render(), label); assert.equal(element.props.disabled, false, `${label} must be enabled`);
  element.props.onClick();
}
async function simulate(h: ReturnType<typeof harness>) { click(h, 'Simular sin guardar'); await tick(); }

// SSR assertions always use the actual client and the actual kit; only unrelated font/CSS transport is replaced.
test('PR22 SYNTHETIC SSR: título, matriz completa, controles accesibles y sin HTTP al montar', () => {
  const html = ssr(), table = htmlTable(html, 'Matriz de costes de red propia');
  assert.match(html, /<h1[^>]*>Red propia · costes por componente<\/h1>/);
  assert.match(html, /class="io-ui/); assert.match(html, /SOLO STAGING/);
  assert.equal((table.match(/<th\b/g) ?? []).length, 13);
  assert.equal((table.match(/type="checkbox"/g) ?? []).length, 12);
  for (const text of ['Grupo', 'Categoría', '¿Va en red propia?', 'T · Templus', 'X · XOC', 'C · Cogent', 'R · RIPE', 'Mb', 'IPs', 'Peso Templus', 'Circuitos XOC', 'REVISAR']) assert.ok(table.includes(text), text);
  assert.match(html, /aria-label="Mes de consulta"[^>]*value="2026-11"/);
  assert.match(html, /aria-label="Vigente desde el mes"[^>]*value="2026-10"/);
  assert.match(html, /La facturación no cambia/); assert.match(html, /REVISAR no cambia Cloud 101 sin validación explícita/);
  assert.match(html, /aria-label="Guardar versión" disabled=""/);
});

test('PR22 SYNTHETIC SSR: null explícito pendiente y cero validado se conserva', () => {
  const data = fixture(); data.currentConfig.rows[0].mb = null;
  data.currentConfig.rows[0].ips = 0; data.currentConfig.rows[0].templus = null as any;
  const html = ssr(data), table = htmlTable(html, 'Matriz de costes de red propia');
  assert.match(table, /aria-label="Mb de SYNTHETIC Cloud 101"[^>]*value=""/);
  assert.match(table, /aria-label="IPs de SYNTHETIC Cloud 101"[^>]*value="0"/);
  assert.match(table, /aria-label="Templus de SYNTHETIC Cloud 101"\/><span class="small">Pendiente/);
  assert.match(table, />Sí<\/span>/); assert.match(table, />No<\/span>/);
  data.currentConfig.rows[0].mb = 'unvalidated' as any;
  assert.match(htmlTable(ssr(data), 'Matriz de costes de red propia'), /aria-label="Mb de SYNTHETIC Cloud 101"[^>]*value=""/);
});

test('PR22 SYNTHETIC SSR: sólo lectura y permiso ausente bloquean toda edición y POST', async () => {
  for (const data of [fixture({ readOnly: true }), fixture({ readOnly: undefined })]) {
    const h = harness(data), tree = h.render(), html = renderToStaticMarkup(tree);
    assert.match(html, /Sólo lectura/);
    for (const element of nodes(tree).filter(node => node.type === 'input' && node.props['aria-label'] !== 'Mes de consulta')) assert.equal(element.props.disabled, true);
    assert.equal(labelled(tree, 'Simular sin guardar').props.disabled, true);
    labelled(tree, 'Simular sin guardar').props.onClick();
    labelled(tree, 'Grupo de SYNTHETIC Cloud 101').props.onChange({ target: { value: 'ATTEMPT' } });
    await tick(); assert.equal(h.calls.length, 0);
    assert.equal(labelled(h.render(), 'Grupo de SYNTHETIC Cloud 101').props.value, 'SYNTHETIC grupo');
  }
});

test('PR22 SYNTHETIC SSR: simulación inicial sólo vista previa, sin token de guardado reutilizable', () => {
  const h = harness(fixture({ simulation: simulation(), simulationToken: 'UNTRUSTED_SSR_TOKEN' })), tree = h.render();
  assert.match(renderToStaticMarkup(tree), /Sólo vista previa · vuelve a simular para guardar/);
  assert.equal(labelled(tree, 'Guardar versión').props.disabled, true);
  labelled(tree, 'Guardar versión').props.onClick();
  assert.equal(nodes(h.render()).some(node => node.props['aria-label'] === 'Confirmar y guardar nueva versión'), false);
  assert.equal(h.calls.length, 0);
});

test('PR22 SYNTHETIC SSR: céntimos exactos, negativos, real separado de estimado y sin repartir', () => {
  const html = ssr(fixture({ simulation: simulation() }));
  const tariff = htmlTable(html, 'Vista previa de costes por tarifa'), components = htmlTable(html, 'Costes por componente y conciliación');
  for (const value of ['100,01 €', '180,05 €', '−80,04 €', '−0,01 €', '0,05 €']) assert.ok(tariff.includes(value), value);
  assert.match(tariff, /SYNTHETIC CAD[\s\S]*Pendiente/);
  assert.match(components, /REAL · FACTURAS/); assert.match(components, /ESTIMADO/);
  assert.match(components, />0,01 €<\/td>/); assert.match(components, />Cuadra<\/td>/);
  assert.match(html, /SYNTHETIC_SOURCE_HASH/); assert.match(html, /SYNTHETIC_FIXTURE_ONLY fuente estimada/);
  for (const value of [null, undefined, '', 'unknown', '0.5', Infinity, NaN, {}, false, 1.5]) assert.equal(ui.redComponentMoney(value), 'Pendiente');
  assert.equal(ui.redComponentMoney('-1'), '−0,01 €');
  assert.equal(ui.redComponentMoney(0), '0,00 €');
  assert.equal(ui.redComponentMoney('123456789012345678901'), '1.234.567.890.123.456.789,01 €');
});

test('PR22 SYNTHETIC SSR: controles señalan descuadres y conciliación pendiente sin convertir null a cero', () => {
  const preview = simulation(); preview.components[0].unallocatedCents = '7'; preview.components[1].realCents = null as any;
  preview.totals.unallocatedCents = null as any;
  const html = ssr(fixture({ simulation: preview })), table = htmlTable(html, 'Costes por componente y conciliación');
  assert.match(table, /Descuadre: −0,06 €/); assert.match(table, /Pendiente de conciliación/);
  assert.match(html, /Coste = repartido \+ sin repartir: <strong>Pendiente de conciliación/);
});

test('PR22 SYNTHETIC SSR: historial autor, Madrid, vigencia y campos; vacíos seguros', () => {
  const table = htmlTable(ssr(), 'Historial de versiones de red propia');
  for (const value of ['v3', '2026-10', 'Usuario SYNTHETIC_ACTOR', '3/10/2026', '12:15', 'SYNTHETIC Mb · SYNTHETIC Grupo']) assert.ok(table.includes(value), value);
  const html = ssr(fixture({ history: [], currentConfig: null }));
  assert.match(html, /Configuración no disponible/); assert.match(html, /Sin versiones guardadas/);
  assert.doesNotMatch(html, /<table aria-label="Matriz de costes/);
});

test('PR22 SYNTHETIC SSR: tablas móviles contienen el ancho dentro de overflow horizontal enfocable', () => {
  const html = ssr(fixture({ simulation: simulation() }));
  assert.match(html, /class="tablewrap" role="region" aria-label="Matriz editable con desplazamiento horizontal" tabindex="0" style="max-width:100%;overflow-x:auto"/);
  assert.match(html, /aria-label="Matriz de costes de red propia" style="min-width:1450px"/);
  assert.equal((html.match(/role="region" aria-label="[^"]*desplazamiento horizontal" tabindex="0"/g) ?? []).length, 4);
  const css = fs.readFileSync(path.join(root, 'components/io-ui/io-ui.css'), 'utf8');
  assert.match(css, /\.io-ui \.tablewrap\{overflow-x:auto/);
});

test('PR22 SYNTHETIC: SIMULAR sin escritura implícita y GUARDAR exacto sólo tras confirmación expresa', async () => {
  const h = harness(); h.render(); assert.equal(h.calls.length, 0);
  await simulate(h);
  assert.deepEqual(h.calls[0].payload, { action: 'SIMULAR', month: '2026-11', config: fixture().currentConfig });
  assert.equal(h.calls[0].url, endpoint); assert.equal(h.calls[0].init.credentials, 'same-origin');
  assert.equal(h.calls[0].init.cache, 'no-store');
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, false);
  click(h, 'Guardar versión'); assert.equal(h.calls.length, 1);
  assert.match(renderToStaticMarkup(h.render()), /Se guardará una nueva versión vigente desde 2026-10/);
  click(h, 'Confirmar y guardar nueva versión'); await tick();
  assert.deepEqual(h.calls[1].payload, { action: 'GUARDAR', month: '2026-11', config: fixture().currentConfig, simulationToken: 'SYNTHETIC_TOKEN', confirmation: 'GUARDAR_RED_COMPONENTES' });
  assert.equal(h.calls[2].init.method, 'GET');
  assert.equal(h.calls.filter(call => call.payload?.action === 'GUARDAR').length, 1);
  assert.match(renderToStaticMarkup(h.render()), /Regla guardada; recalcule los meses afectados para actualizar las proyecciones publicadas/);
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
  assert.equal(h.calls.some(call => /recalcul|auth|session/.test(call.url)), false);
});

test('PR22 SYNTHETIC: mensaje API y estado de cachés reflejan éxito o pendiente sin asumir recálculo', async () => {
  for (const pending of [false, true]) {
    const cacheMessage = pending ? 'SYNTHETIC regla guardada; cachés rápidas pendientes.' : 'SYNTHETIC regla guardada y proyecciones preparadas.';
    const h = harness(fixture(), (_url, init) => {
      if (init.method === 'GET') return response(fixture({ headVersion: 4, history: [
        { version: 4, effectiveFrom: '2026-10', actorId: 'SYNTHETIC_NEW_ACTOR', createdAt: '2026-11-05T10:00:00Z', changes: ['SYNTHETIC_NEW_CHANGE'] },
      ], simulation: simulation() }));
      return response(JSON.parse(init.body).action === 'SIMULAR' ? { simulationToken: 'SYNTHETIC_TOKEN', simulation: simulation() }
        : { saved: true, version: 4, simulation: simulation(), pendingRecalculation: pending, cacheMessage });
    });
    await simulate(h); click(h, 'Guardar versión'); click(h, 'Confirmar y guardar nueva versión'); await tick();
    const html = renderToStaticMarkup(h.render());
    assert.ok(html.includes(cacheMessage));
    assert.match(html, pending ? /Versión guardada · cachés pendientes/ : /Versión guardada · proyecciones actualizadas/);
    assert.doesNotMatch(html, /Regla guardada; recalcule los meses afectados/);
    assert.match(html, /Versión actual: v4/); assert.match(html, /SYNTHETIC_NEW_ACTOR/); assert.match(html, /SYNTHETIC_NEW_CHANGE/);
    assert.equal(h.calls.filter(call => call.init.method === 'GET').length, 1);
    assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
  }
});

test('PR22 SYNTHETIC: cualquier campo invalida token incluso volver al valor anterior', async () => {
  const changes: [string, string | boolean][] = [
    ['Grupo de SYNTHETIC Cloud 101', 'SYNTHETIC otro'], ['Categoría de SYNTHETIC Cloud 101', 'SYNTHETIC otra'],
    ['Red propia de SYNTHETIC Cloud 101', false], ['Templus de SYNTHETIC Cloud 101', false], ['XOC de SYNTHETIC Cloud 101', true],
    ['Cogent de SYNTHETIC Cloud 101', false], ['RIPE de SYNTHETIC Cloud 101', false], ['REVISAR de SYNTHETIC Cloud 101', false],
    ['Mb de SYNTHETIC Cloud 101', '222'], ['IPs de SYNTHETIC Cloud 101', '4'], ['Peso Templus de SYNTHETIC Cloud 101', '2.5'],
    ['Circuitos XOC de SYNTHETIC Cloud 101', '2'], ['Vigente desde el mes', '2027-01'],
  ];
  for (const [label, value] of changes) {
    const h = harness(); await simulate(h); click(h, 'Guardar versión'); edit(h, label, value);
    const tree = h.render(); assert.equal(labelled(tree, 'Guardar versión').props.disabled, true, label);
    assert.doesNotMatch(renderToStaticMarkup(tree), /Confirmar y guardar nueva versión|SYNTHETIC_SOURCE_HASH/);
    assert.equal(h.calls.length, 1, label);
  }
  const h = harness(); await simulate(h); edit(h, 'Mb de SYNTHETIC Cloud 101', '222'); edit(h, 'Mb de SYNTHETIC Cloud 101', '111');
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
});

test('PR22 SYNTHETIC: callback de confirmación obsoleto no reutiliza token tras editar', async () => {
  const h = harness(); await simulate(h); click(h, 'Guardar versión');
  const oldConfirm = labelled(h.render(), 'Confirmar y guardar nueva versión');
  edit(h, 'Grupo de SYNTHETIC Cloud 101', 'SYNTHETIC_EDITED'); oldConfirm.props.onClick(); await tick();
  assert.equal(h.calls.length, 1); assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
});

test('PR22 SYNTHETIC: cambiar mes GET autenticado, descarta borrador y token; sin POST automático', async () => {
  const h = harness(); await simulate(h); edit(h, 'Mes de consulta', '2026-12'); await tick();
  assert.equal(h.calls.length, 2); assert.equal(h.calls[1].url, `${endpoint}?month=2026-12`);
  assert.equal(h.calls[1].init.method, 'GET'); assert.equal(h.calls[1].init.cache, 'no-store'); assert.equal(h.calls[1].init.credentials, 'same-origin');
  assert.equal(labelled(h.render(), 'Mes de consulta').props.value, '2026-12');
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
  await simulate(h); assert.equal(h.calls[2].payload.month, '2026-12');
});

test('PR22 SYNTHETIC: vacío numérico envía null, cero envía 0 y validación bloquea negativos/fracciones enteras', async () => {
  const h = harness(); edit(h, 'Mb de SYNTHETIC Cloud 101', ''); edit(h, 'IPs de SYNTHETIC Cloud 101', '0');
  await simulate(h); const row = h.calls[0].payload.config.rows[0]; assert.equal(row.mb, null); assert.equal(row.ips, 0);
  for (const [label, value] of [['Mb de SYNTHETIC Cloud 101', '-1'], ['IPs de SYNTHETIC Cloud 101', '1.5'], ['Circuitos XOC de SYNTHETIC Cloud 101', '1.25'], ['Peso Templus de SYNTHETIC Cloud 101', '-2']]) {
    const invalid = harness(); edit(invalid, label, value);
    const tree = invalid.render(); assert.equal(labelled(tree, 'Simular sin guardar').props.disabled, true);
    labelled(tree, 'Simular sin guardar').props.onClick(); await tick(); assert.equal(invalid.calls.length, 0);
  }
});

test('PR22 SYNTHETIC: busy bloquea controles, dobles clics y ediciones durante la petición', async () => {
  let release!: (value: any) => void;
  const h = harness(fixture(), () => new Promise(resolve => { release = resolve; }));
  const tree = h.render(), simulateButton = labelled(tree, 'Simular sin guardar');
  simulateButton.props.onClick(); simulateButton.props.onClick();
  labelled(tree, 'Grupo de SYNTHETIC Cloud 101').props.onChange({ target: { value: 'BLOCKED' } });
  const busy = h.render(); assert.match(renderToStaticMarkup(busy), /Simulando…/);
  for (const element of nodes(busy).filter(node => ['input', 'button'].includes(node.type as string))) assert.equal(element.props.disabled, true, element.props['aria-label']);
  assert.equal(h.calls.length, 1);
  release(response({ simulationToken: 'SYNTHETIC_TOKEN', simulation: simulation() })); await tick();
  assert.equal(labelled(h.render(), 'Grupo de SYNTHETIC Cloud 101').props.value, 'SYNTHETIC grupo');
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, false);
});

test('PR22 SYNTHETIC: doble confirmación consume token una sola vez', async () => {
  let release!: (value: any) => void;
  const h = harness(fixture(), (_url, init) => {
    if (init.method === 'GET') return response(fixture({ headVersion: 4 }));
    if (JSON.parse(init.body).action === 'SIMULAR') return response({ simulationToken: 'SYNTHETIC_TOKEN', simulation: simulation() });
    return new Promise(resolve => { release = resolve; });
  });
  await simulate(h); click(h, 'Guardar versión');
  const confirm = labelled(h.render(), 'Confirmar y guardar nueva versión'); confirm.props.onClick(); confirm.props.onClick();
  assert.equal(h.calls.filter(call => call.payload?.action === 'GUARDAR').length, 1);
  assert.match(renderToStaticMarkup(h.render()), /Guardando…/);
  release(response({ saved: true, version: 4, simulation: simulation(), pendingRecalculation: true })); await tick();
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
});

test('PR22 SYNTHETIC: conflicto 409 consume token, muestra error y exige nueva simulación', async () => {
  const h = harness(fixture(), (_url, init) => response(JSON.parse(init.body).action === 'SIMULAR'
    ? { simulationToken: 'SYNTHETIC_TOKEN', simulation: simulation() } : { error: 'PRIVATE_SERVER_DETAIL' }, JSON.parse(init.body).action === 'SIMULAR' ? 200 : 409));
  await simulate(h); click(h, 'Guardar versión'); click(h, 'Confirmar y guardar nueva versión'); await tick();
  const html = renderToStaticMarkup(h.render());
  assert.match(html, /Los datos o la configuración han cambiado/); assert.doesNotMatch(html, /PRIVATE_SERVER_DETAIL|Regla guardada/);
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true); assert.equal(h.calls.length, 2);
});

test('PR22 SYNTHETIC: 401/403 fail-closed sin crear sesiones ni conservar edición privada', async () => {
  for (const status of [401, 403]) {
    const h = harness(fixture(), () => response({ error: 'PRIVATE_DETAIL' }, status));
    await simulate(h); const html = renderToStaticMarkup(h.render());
    assert.match(html, /Sólo lectura/); assert.match(html, /Acceso no disponible/);
    assert.doesNotMatch(html, /SYNTHETIC_ACTOR|PRIVATE_DETAIL|<table aria-label="Matriz de costes/);
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, endpoint);
  }
});

test('PR22 SYNTHETIC: error de simulación, token ausente y respuesta malformada jamás habilitan Guardar', async () => {
  for (const result of [response({}, 500), response({ simulation: simulation() }), response({ simulationToken: 'SYNTHETIC_TOKEN', simulation: {} })]) {
    const h = harness(fixture(), () => result); await simulate(h);
    assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
    assert.match(renderToStaticMarkup(h.render()), /role="alert"/); assert.equal(h.calls.length, 1);
  }
});

test('PR22 SYNTHETIC: GET no coincidente no monta matriz de otro mes ni guarda', async () => {
  const h = harness(fixture(), () => response(fixture({ month: '2026-09' })));
  edit(h, 'Mes de consulta', '2026-12'); await tick();
  const html = renderToStaticMarkup(h.render());
  assert.match(html, /no corresponde al mes seleccionado/); assert.doesNotMatch(html, /<table aria-label="Matriz de costes/);
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].init.method, 'GET');
});

test('PR22 SYNTHETIC: respuesta tardía tras desmontar no restaura token ni vista previa', async () => {
  let release!: (value: any) => void;
  const h = harness(fixture(), () => new Promise(resolve => { release = resolve; }));
  click(h, 'Simular sin guardar'); h.unmount(); release(response({ simulationToken: 'SYNTHETIC_LATE_TOKEN', simulation: simulation() })); await tick();
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
  assert.doesNotMatch(renderToStaticMarkup(h.render()), /SYNTHETIC_SOURCE_HASH/);
});

test('PR22 SYNTHETIC: escaping, DTO congelado y lista cerrada del payload sin campos arbitrarios', async () => {
  const data = fixture({ simulation: simulation(), secret: 'PRIVATE_EXTRA_SENTINEL' });
  const injection = '<script>SYNTHETIC</script> & <img src=x onerror="synthetic">';
  data.currentConfig.rows[0].tariff = injection; data.currentConfig.rows[0].secret = 'PRIVATE_EXTRA_SENTINEL';
  data.currentConfig.actorId = 'PRIVATE_EXTRA_SENTINEL'; data.history[0].changes = [injection];
  function freeze(value: any) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } }
  const before = JSON.stringify(data); freeze(data);
  const html = ssr(data); assert.equal(JSON.stringify(data), before);
  assert.match(html, /&lt;script&gt;SYNTHETIC&lt;\/script&gt;/); assert.doesNotMatch(html, /<script|<img|PRIVATE_EXTRA_SENTINEL|\[object Object\]/);
  const h = harness(data); await simulate(h);
  assert.deepEqual(Object.keys(h.calls[0].payload).sort(), ['action', 'config', 'month']);
  assert.deepEqual(Object.keys(h.calls[0].payload.config).sort(), ['effectiveFrom', 'rows', 'schema']);
  assert.equal(Object.keys(h.calls[0].payload.config.rows[0]).length, 13);
  assert.doesNotMatch(JSON.stringify(h.calls[0].payload), /PRIVATE_EXTRA_SENTINEL/);
  assert.equal(JSON.stringify(data), before);
});

test('PR22 SYNTHETIC: perímetro sin auth alternativa, entorno, sesiones, DB, imports server ni importes fijos', () => {
  assert.doesNotMatch(source, /process\.env|prisma|next\/headers|next-auth|localStorage|sessionStorage|document\.cookie|dangerouslySetInnerHTML|window\.|router\.refresh|signIn\s*\(|createSession|1254[.,]60|737[.,]78|150[.,]15|\b845\b/);
  assert.doesNotMatch(source, /fetch\([^\n]*(?:auth|recalcul)/);
  assert.match(source, /export default function RedPropiaClient\(\{ initialData \}: \{ initialData: any \}\)/);
});

test('PR22: fuente no observada permanece Pendiente y las tarifas canónicas se muestran legibles', () => {
  const preview = simulation(); (preview.components[0] as any).observed = false;
  const data = fixture({ simulation: preview }); data.currentConfig.rows[0].tariff = 'INTERCONEXIONDEOPERADORXOC';
  const html = ssr(data), table = htmlTable(html, 'Costes por componente y conciliación');
  assert.match(table, /Templus · centro de datos[\s\S]*Pendiente: sin fuente de coste/);
  assert.match(html, />INTERCONEXIÓN DE OPERADOR XOC<\/strong>/);
  assert.match(html, /Xarxa Oberta/); assert.match(html, /circuitos físicos observados/);
});
test('PR22: añadir tarifa es explícito, sin componentes ni consumos inventados, e invalida la simulación', async () => {
  const h = harness(); await simulate(h);
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, false);
  edit(h, 'Nombre de nueva tarifa', 'POOL IP /29'); click(h, 'Añadir tarifa');
  assert.equal(labelled(h.render(), 'Guardar versión').props.disabled, true);
  await simulate(h);
  const rows = h.calls.at(-1)!.payload.config.rows, added = rows.find((row: any) => row.tariff === 'POOL IP /29');
  assert.ok(added); assert.equal(added.review, true);
  for (const key of ['templus','xoc','cogent','ripe']) assert.equal(added[key], false);
  for (const key of ['mb','ips','templusWeight','xocCircuits']) assert.equal(added[key], null);
  edit(h, 'Nombre de nueva tarifa', 'POOLIP29');
  assert.equal(labelled(h.render(), 'Añadir tarifa').props.disabled, true);
  const readonly = harness(fixture({readOnly:true})); edit(readonly, 'Nombre de nueva tarifa', 'NEW');
  assert.equal(labelled(readonly.render(), 'Añadir tarifa').props.disabled, true);
});
test('PR22 v1: valores validados se renderizan como números y los componentes no usados no son pendientes',()=>{
  const html=ssr(fixture({headVersion:1,currentConfig:defaultRedComponentesConfig('2026-01')}));
  for(const [tariff,mb] of [['PERDIU1',1],['PERDIU2',2],['PERDIU6',6],['VOLIBRI10',10],['VOLIBRICOMUNITATS',10],['TRENCALOS12',12],['TRENCALOS24',24],['TRENCALOS30',30],['TRENCALOS80',80],['PINGUIDEDICADA4',4]])
    assert.match(html,new RegExp(`aria-label="Mb de ${tariff}"[^>]*value="${mb}"`));
  for(const tariff of ['SERVIDORVIRTUAL','SERVIDORRDS','SERVIDORAPPBBDD'])assert.match(html,new RegExp(`aria-label="Peso Templus de ${tariff}"[^>]*value="5"`));
  assert.match(html,/aria-label="IPs de POOLIP24"[^>]*value="256"/);
  assert.match(html,/aria-label="Peso Templus de IPFIJA"[^>]*value="0.2"/);
  assert.match(html,/No aplica: la tarifa no usa ese componente/);
  assert.match(html,/placeholder="No aplica" aria-label="Mb de PBX"[^>]*disabled/);
  assert.match(html,/placeholder="Pendiente" aria-label="IPs de INTERCONEXIONDEOPERADORXOC"/);
});
test('PR22 v1: historial identifica al titular y diferencia ejecución asistida de sesión autenticada',()=>{
  const html=ssr(fixture({history:[{version:1,effectiveFrom:'2026-01',actorId:3,actorName:'Víctor de prueba',execution:{method:'ASSISTED_USER_INSTRUCTION'},createdAt:'2026-12-08T17:05:51Z',changes:['effectiveFrom']}]}));
  assert.match(html,/Víctor de prueba/);assert.match(html,/Ejecución asistida por Manus por instrucción del titular/);assert.match(html,/sin sesión creada/);
});
test('PR22 Production: sourceStageVersion no se confunde con secuencia Production y no cambia la matriz',()=>{
  const data=fixture({environment:'PRODUCTION',sourceStageVersion:3,headVersion:1}),before=JSON.stringify(data),html=ssr(data);
  assert.match(html,/v3 promovida · revisión Production 1/);assert.doesNotMatch(html,/SOLO STAGING/);
  assert.equal(JSON.stringify(data),before);assert.match(html,/aria-label="Mb de SYNTHETIC Cloud 101"[^>]*value="111"/);
});
