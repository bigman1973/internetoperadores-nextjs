import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

// Componentes reales, datos ficticios. No se accede a HTTP, DB, credenciales ni sesiones.
const root = path.resolve(__dirname, '..');
const nativeRequire = createRequire(path.join(root, 'package.json'));
const directory = 'app/admin/rentabilidad/';
const empty = { __esModule: true, default: () => null };
function loadUi(react: typeof React | object = React, fetch?: Function) {
  const cache = new Map<string, any>();
  function load(file: string): any {
    const absolute = path.resolve(root, file);
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const source = readFileSync(absolute, 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports,
      require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsxRuntime;
        // PR18 lazy transport is unrelated; PR25's provider policy stays real.
        if (name === 'next/dynamic') return { __esModule: true, default: () => () => null };
        if (name === 'zod' && absolute === path.join(root, 'lib/rentabilidad/red-componentes.ts')) return nativeRequire(name);
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: 'synthetic-font' };
        // Unrelated tabs are not under test; the kit, charts, models, and our three components are real.
        if (['./Desglose', './PersonalLibro', './DraxtonGrupo'].includes(name)) return empty;
        if (name === './Editors') return { AlertAction: () => null, ExternalCostsEditor: () => null, RulesEditor: () => null };
        if (name === './Legacy') return { Comparison: () => null, SystemState: () => null };
        const candidate = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const extension = ['.ts', '.tsx'].find(ext => existsSync(candidate + ext));
          if (!extension) throw new Error(`Módulo real no encontrado: ${candidate}`);
          return load(candidate + extension);
        }
        throw new Error(`Import de runtime inesperado: ${name}`);
      },
      fetch: fetch ?? (() => { throw new Error('HTTP real prohibido'); }),
      URLSearchParams, AbortController, setTimeout, clearTimeout,
      window: { location: { hash: '', pathname: '/admin/rentabilidad', search: '' }, addEventListener() {}, removeEventListener() {}, history: { replaceState() {} } },
    }, { filename: absolute });
    return module.exports;
  }
  return { client: load(directory + 'RentabilidadClient.tsx'), rules: load(directory + 'ReglasImputacion.tsx'), scenario: load(directory + 'EscenarioPlantilla.tsx') };
}
const ui = loadUi();
const metric = (overrides: Record<string, unknown> = {}) => ({ income: 2000, cost: 1400, margin: 600, marginPct: 30, personalPool: 150, afterPersonal: 450, afterPersonalMarginPct: 22.5, state: 'ESTIMADO', sourceBasis: ['CURRENT_299', 'ESTIMATED_AREA5'], ...overrides });
const report = (fresh = true): any => ({ period: '2026-11', mode: 'real',
  summary: { month: { income: 1000, cost: 408, margin: 592, marginPct: 59.2, estimatedCost: 0, allocatedPersonalCents: '10000', afterPersonalCents: null, personalState: 'PENDIENTE' }, ytd: { income: 1000, cost: 408, margin: 592 }, ...(fresh ? {
    consolidated: metric(), consolidatedYtd: metric({ margin: 900 }),
    ioTelecom: metric({ income: 1000, cost: 300, margin: 700, marginPct: 70, personalPool: 0, afterPersonal: 700, afterPersonalMarginPct: 70, state: 'REAL', sourceBasis: ['CURRENT_299'] }),
    draxtonGroup: metric({ income: 1000, cost: 1100, margin: -100, marginPct: -10, personalPool: 0, afterPersonal: -100, afterPersonalMarginPct: -10, sourceBasis: ['GGCC', 'GUARDIA_REF'] }),
  } : {}) },
  ...(fresh ? { consolidated: { byMonth: { '2026-10': metric({ margin: 300, marginPct: 15 }), '2026-11': metric(), '2026-12': metric({ margin: 9999, marginPct: 99 }) } } } : {}),
  products: [{ product: 'Producto de contraste', income: 1000, cost: 408, margin: 592, marginPct: 59.2, estimatedCost: 0 }],
  monthly: [{ month: '2026-10', products: [{ product: 'Producto de contraste', income: 1000, cost: 600, estimatedCost: 0 }] }],
  clients: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [],
});
const renderReport = (data: any) => renderToStaticMarkup(React.createElement(ui.client.default, { initialReport: data }));
const header = (html: string) => html.slice(0, html.indexOf('</header>'));
const summaryTable = (html: string) => html.match(/<table aria-label="IO telecom, Draxton grupo y consolidado">[\s\S]*?<\/table>/)![0];

test('titular consolidado real-component: antes de personal, estado estimado, comparativa byMonth sin 59,2 falso', () => {
  const data = report(), before = JSON.stringify(data), html = renderReport(data), top = header(html);
  assert.match(top, /Rentabilidad · consolidado antes de personal/);
  assert.match(top, /Margen % consolidado/); assert.match(top, /30,0 %/);
  assert.match(top, /15 pts/); assert.match(top, /mes anterior 300,00 €/);
  assert.doesNotMatch(top, /59,2|99,0|Cerrado|Fiabilidad del dato/);
  assert.match(top, /Estimado/);
  assert.match(summaryTable(html), /IO telecom/); assert.match(summaryTable(html), /Draxton \(grupo\)/);
  assert.match(summaryTable(html), /Consolidado/); assert.match(summaryTable(html), /22,5 %/);
  assert.match(summaryTable(html), /150,00 €/); assert.match(summaryTable(html), /450,00 €/);
  // A legacy DTO without the new component proof must not claim the full commission is included.
  assert.match(html, /NO libro completo de ISP/); assert.match(html, /guardias de referencia/); assert.match(html, /comisión comercial se presenta según el informe/);
  assert.match(html, /Desglose anterior\/proveedor/);
  assert.ok(html.indexOf('Resumen consolidado para comité') < html.indexOf('Escenario de Rentabilidad con personal'));
  assert.doesNotMatch(html, /Coste mensual privado|Persona Ficticia|PRIVATE_SALARY_MARKER/);
  assert.equal(JSON.stringify(data), before, 'UI no muta el reporte');
});

test('fallback legacy intacto y modo contratado ignora los nuevos fields', () => {
  const legacy = renderReport(report(false));
  assert.match(header(legacy), /59,2 %/); assert.match(header(legacy), /Fiabilidad del dato/);
  assert.doesNotMatch(legacy, /Resumen consolidado para comité|Margen % consolidado|Desglose anterior\/proveedor/);
  const contaminated = report(); contaminated.mode = 'contratado';
  const clean = report(false); clean.mode = 'contratado';
  assert.equal(renderReport(contaminated), renderReport(clean), 'Contrato aditivo no cambia Contratado');
});

test('null y fields ausentes son pendiente; cero es un valor conocido', () => {
  const missing = report(); missing.summary.consolidated = metric({ income: null, cost: null, margin: null, marginPct: null, personalPool: null, afterPersonal: null, afterPersonalMarginPct: null, state: 'PENDIENTE', sourceBasis: [] });
  delete missing.summary.ioTelecom; delete missing.summary.draxtonGroup; delete missing.summary.consolidatedYtd; delete missing.consolidated;
  const html = renderReport(missing), table = summaryTable(html);
  assert.match(header(html), /Sobre costes conocidos · incompleto/); assert.match(header(html), /pendiente/);
  assert.doesNotMatch(header(html), /pts|mes anterior 400/);
  assert.doesNotMatch(table, />0(?:,00)? €|>—|>0,0 %/);
  assert.ok((table.match(/pendiente/gi) ?? []).length >= 21);
  const zero = report(); zero.summary.consolidated = metric({ income: 0, cost: 0, margin: 0, marginPct: null, personalPool: 0, afterPersonal: 0, afterPersonalMarginPct: null, state: 'REAL' });
  assert.match(summaryTable(renderReport(zero)), />0,00 €/);
  assert.match(summaryTable(renderReport(zero)), /pendiente/);
  assert.match(header(renderReport(zero)), /Real · fuentes del mes/);
});

test('costes positivos conocidos visibles sin acreditar margen completo ni atribuir IT ajeno a Draxton', () => {
  const data = report();
  data.summary.consolidated = metric({ cost: null, margin: null, marginPct: null, afterPersonal: null, afterPersonalMarginPct: null, knownCost: 500, provisionalMargin: 1500, provisionalMarginPct: 75, afterPersonalProvisional: 1350, afterPersonalProvisionalMarginPct: 67.5, state: 'PENDIENTE', gaps: ['COSTE_PENDIENTE:Starlink', 'SERVICIOS_IT_NON_DRAXTON:EXTERNAL_COST_SCOPE_UNKNOWN'] });
  const html = renderReport(data), top = header(html), table = summaryTable(html);
  assert.match(top, /Coste conocido consolidado/); assert.match(top, /500,00 €/);
  assert.match(top, /1\.?500,00 €/); assert.match(top, /75,0 %/); assert.match(top, /incompleto, no REAL/);
  assert.doesNotMatch(top, /30,0 %|59,2 %|pts/);
  assert.match(table, /1\.?350,00 €/); assert.match(table, /67,5 %/); assert.match(table, /incompleto/);
  assert.match(html, /Falta por cubrir/); assert.match(html, /Coste pendiente · Starlink/);
  assert.match(html, /servicios IT ajenos a Draxton/); assert.match(table, /IO telecom y otros/);
  assert.match(html, /no un margen REAL/); assert.doesNotMatch(html, /PRIVATE_SALARY_MARKER/);
  assert.equal(data.summary.consolidated.cost, null); assert.equal(data.summary.consolidated.afterPersonal, null);
});

test('no compara contra legacy cuando falta el mes anterior consolidado', () => {
  const data = report(); delete data.consolidated.byMonth['2026-10'];
  const html = header(renderReport(data));
  assert.match(html, /mes anterior pendiente/); assert.doesNotMatch(html, /pts|mes anterior 400/);
});

test('conversión euros-céntimos decimal exacta, con cero, negativos y null', () => {
  for (const [value, expected] of [[1.005, '101'], [1.015, '102'], [-1.005, '-101'], [150.29, '15029'], [0, '0'], [null, null], [undefined, null], [NaN, null], [Infinity, null], [1e-7, '0'], [Number.MAX_SAFE_INTEGER, null]] as const) assert.equal(ui.client.reportEurosToCents(value), expected);
});

function hookHarness(fetch?: Function, effectsEnabled = false) {
  const state: any[] = [], refs: any[] = [], dependencies: any[][] = [];
  let si = 0, ri = 0, ei = 0, effects: (() => void)[] = [];
  const react = { ...React,
    useState(initial: any) { const i = si++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial; return [state[i], (next: any) => { state[i] = typeof next === 'function' ? next(state[i]) : next; }]; },
    useRef(initial: any) { const i = ri++; return refs[i] ?? (refs[i] = { current: initial }); },
    useMemo(calculate: () => any) { return calculate(); },
    useEffect(effect: () => void, next: any[] = []) { const i = ei++, previous = dependencies[i]; if (effectsEnabled && (!previous || next.some((v, index) => !Object.is(v, previous[index])))) { dependencies[i] = next; effects.push(effect); } },
  };
  const modules = loadUi(react, fetch);
  return { modules, render(component: Function, props: any) { si = 0; ri = 0; ei = 0; effects = []; const tree = component(props); for (const effect of effects) effect(); return tree; } };
}
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}
function labelled(tree: unknown, label: string) { const node = nodes(tree).find(n => n.props['aria-label'] === label); assert.ok(node, label); return node!; }
function button(tree: unknown, text: string) { const node = nodes(tree).find(n => n.type === 'button' && n.props.children === text); assert.ok(node, text); return node!; }
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('escenario recibe nuevos importes redondeados y estado, conserva props legacy sin newfields', () => {
  const h = hookHarness(), data = report(); data.summary.consolidated.personalPool = 1.005; data.summary.consolidated.afterPersonal = 1.015;
  const tree = h.render(h.modules.client.default, { initialReport: data });
  const scenario = nodes(tree).find(n => n.type === h.modules.scenario.default)!;
  assert.ok(scenario); assert.equal(scenario.props.personalCents, '101'); assert.equal(scenario.props.afterPersonalCents, '102');
  assert.equal(scenario.props.income, 2000); assert.equal(scenario.props.contribution, 600); assert.equal(scenario.props.personalState, 'ESTIMADO'); assert.equal(scenario.props.basis, 'CONSOLIDATED');
  const html = renderToStaticMarkup(React.createElement(ui.scenario.default, { ...scenario.props, afterPersonalCents: '12345' }));
  assert.match(html, /ESTIMADO/); assert.match(html, /123 €/); assert.doesNotMatch(html, /599 €/);
  const old = hookHarness(), fallback = nodes(old.render(old.modules.client.default, { initialReport: report(false) })).find(n => n.type === old.modules.scenario.default)!;
  assert.equal(fallback.props.personalCents, '10000'); assert.equal(fallback.props.afterPersonalCents, null); assert.equal(fallback.props.basis, undefined);
});

test('Release sin plazas: escenario sólo visualiza agregados y no inicia HTTP ni recalcula', () => {
  const h=hookHarness(()=>{throw new Error('HTTP prohibido en escenario agregado');});
  const tree=h.render(h.modules.scenario.default,{month:'2026-11',income:1000,contribution:200,personalCents:'10000',afterPersonalCents:'10000',personalState:'REAL',basis:'CONSOLIDATED'});
  const html=renderToStaticMarkup(tree);assert.match(html,/100 €/);assert.doesNotMatch(html,/plantilla completa|Simular|Guardar/);
});

const person = (employeeId: string, costSource: string, costBasis: string | undefined, monthlyCostCents: string | null, estimated = false) => ({ employeeId, label: `Persona Ficticia ${employeeId}`, classification: 'CLIENTES', clientsPercentage: 100, percentageDraxton: 0, monthlyCostCents, costSource, costBasis, sourceMonth: costBasis === 'EXACT_MONTH_AREA5' ? '2026-11' : costBasis === 'ESTIMATED_AREA5' ? '2026-09' : null, estimated });
const privateData = { month: '2026-11', headVersion: 0, history: [], currentConfig: { effectiveFrom: '2026-11', revenueWeight: 50, contractsWeight: 50, scope: { telecomIO: true, internetDraxton: true }, people: [person('exact', 'AREA5', 'EXACT_MONTH_AREA5', '234567'), person('estimate', 'AREA5', 'ESTIMATED_AREA5', '198765', true), person('zero', 'AREA5', 'EXACT_MONTH_AREA5', '0'), person('pending', 'PENDING', undefined, null), person('manual', 'MANUAL', 'MANUAL', '125000', true)] } };

test('reglas reales: referencias exactas/estimadas privadas, safeDraft y Simular/Guardar token sin autocopias', async () => {
  const calls: any[] = []; let denied = false;
  const h = hookHarness(async (url: string, options: any) => {
    assert.ok(url.startsWith('/api/admin/rentabilidad/imputaciones'));
    if (options.method !== 'POST') return { ok: true, json: async () => structuredClone(privateData) };
    const command = JSON.parse(options.body); calls.push(command);
    if (denied) return { ok: false, status: 403, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => command.action === 'GUARDAR' ? { version: 1 } : { simulationToken: 'synthetic-token-only', simulation: { state: 'ESTIMADO', month: '2026-11', sourceBasis: 'CURRENT_299', totals: { incomeCents: '200000', contributionCents: '60000', poolCents: '15000', afterPersonalCents: '45000', afterMarginPct: 22.5 }, top10: [], notes: [] } } };
  }, true);
  const render = () => h.render(h.modules.rules.default, { month: '2026-11' });
  render(); await tick(); let tree = render(), html = renderToStaticMarkup(tree);
  assert.match(html, /REAL · coste empresa exacto del mes/); assert.match(html, /ESTIMADO · promedio disponible hasta el mes/);
  assert.match(html, /2026-09/); assert.match(html, /2345,67 €/); assert.match(html, /1987,65 €/);
  assert.match(html, /Área 5 mensual por defecto/); assert.doesNotMatch(html, /Vacío: nómina exacta|No se promedian/);
  for (const id of ['exact', 'estimate', 'zero', 'pending']) assert.equal(labelled(tree, `Coste mensual privado de Persona Ficticia ${id}`).props.value, '');
  assert.equal(labelled(tree, 'Coste mensual privado de Persona Ficticia manual').props.value, '1250.00');
  assert.equal(button(tree, 'Guardar versión simulada').props.disabled, true);
  button(tree, 'Simular sin guardar').props.onClick(); await tick(); tree = render();
  assert.equal(calls[0].action, 'SIMULAR'); assert.ok(!('simulationToken' in calls[0]));
  for (const p of calls[0].config.people) { assert.equal(p.monthlyCostCents, p.employeeId === 'manual' ? '125000' : null); assert.ok(!('percentageDraxton' in p)); assert.ok(!('costBasis' in p)); assert.ok(!('estimated' in p)); }
  assert.equal(button(tree, 'Guardar versión simulada').props.disabled, false);
  button(tree, 'Guardar versión simulada').props.onClick(); await tick(); tree = render();
  assert.equal(calls[1].action, 'GUARDAR'); assert.equal(calls[1].simulationToken, 'synthetic-token-only'); assert.equal(calls[1].confirmation, 'GUARDAR_IMPUTACIONES');
  assert.equal(button(tree, 'Guardar versión simulada').props.disabled, true);
  labelled(tree, 'Coste mensual privado de Persona Ficticia estimate').props.onChange({ target: { value: '0' } }); tree = render();
  button(tree, 'Simular sin guardar').props.onClick(); await tick(); tree = render();
  assert.equal(calls.at(-1).config.people.find((p: any) => p.employeeId === 'estimate').monthlyCostCents, '0');
  labelled(tree, 'Coste mensual privado de Persona Ficticia estimate').props.onChange({ target: { value: '' } }); tree = render();
  assert.equal(button(tree, 'Guardar versión simulada').props.disabled, true, 'Editar invalida token');
  button(tree, 'Simular sin guardar').props.onClick(); await tick(); tree = render();
  assert.equal(calls.at(-1).config.people.find((p: any) => p.employeeId === 'estimate').monthlyCostCents, null);
  assert.match(renderToStaticMarkup(tree), /ESTIMADO · promedio disponible hasta el mes/);
  denied = true; button(tree, 'Guardar versión simulada').props.onClick(); await tick(); tree = render();
  assert.doesNotMatch(renderToStaticMarkup(tree), /Persona Ficticia|2345,67|1987,65/);
});

test('referencia AREA5 sin metadatos nuevos no se etiqueta como nómina REAL', async () => {
  const legacy = structuredClone(privateData);
  legacy.currentConfig.people = [person('legacy', 'AREA5', undefined, '230000')];
  const h = hookHarness(async () => ({ ok: true, json: async () => legacy }), true);
  const render = () => h.render(h.modules.rules.default, { month: '2026-11' });
  render(); await tick(); const tree = render();
  assert.equal(labelled(tree, 'Coste mensual privado de Persona Ficticia legacy').props.value, '');
  const html = renderToStaticMarkup(tree);
  assert.match(html, /Estado de la fuente pendiente/);
  assert.doesNotMatch(html, /REAL · coste empresa exacto del mes/);
});

test('edición que afecta a Draxton: simulación privada mantiene la bolsa, margen pendiente y explicación visible', async () => {
  const h = hookHarness(async (_url: string, options: any) => options.method !== 'POST' ? { ok: true, json: async () => structuredClone(privateData) } : { ok: true, status: 200, json: async () => ({ simulationToken: 'synthetic-token-only', simulation: { state: 'PENDIENTE', month: '2026-11', sourceBasis: 'FUENTE_ACTUAL_299', totals: { incomeCents: '200000', contributionCents: null, poolCents: '15000', afterPersonalCents: null, afterMarginPct: null }, top10: [], notes: ['COSTE_DRAXTON_PENDIENTE_RECALCULO: la edición también cambia el personal asignado al grupo.'] } }) }, true);
  const render = () => h.render(h.modules.rules.default, { month: '2026-11' });
  render(); await tick(); let tree = render();
  button(tree, 'Simular sin guardar').props.onClick(); await tick(); tree = render();
  const html = renderToStaticMarkup(tree);
  assert.match(html, /PENDIENTE · fuente actual/); assert.match(html, /150,00 €/);
  assert.match(html, /Margen después de personal[\s\S]*?Pendiente/); assert.match(html, /también cambia el personal asignado/);
  assert.doesNotMatch(html, /22,5 %|450,00 €/);
});

const syntheticBillingSource = (): any => ({ month: '2026-11', documents: 12, source: 'Libro ISP · cabeceras verificadas', generalBookEnabled: false, detailStatus: 'PENDING', periodBasis: 'MONTHLY_QUOTAS_DECLARED_BY_VICTOR', notice: 'Cuotas mensuales de noviembre declaradas por Víctor 02/12; cabeceras ISP verificadas. Detalle de líneas y periodo de servicio ISP pendientes.', privateMarker: 'PRIVATE_BILLING_MARKER' });
const visible = (html: string) => html.replace(/<details\b[^>]*>[\s\S]*?<\/details>/g, '');

test('Resumen noviembre con doce cabeceras: facturación disponible no implica cierre ni cambia importes del informe', () => {
  const data = report(), baseline = report();
  data.summary.consolidated.billingPending = false; data.summary.draxtonGroup.billingPending = false;
  baseline.summary.consolidated.billingPending = false; baseline.summary.draxtonGroup.billingPending = false;
  data.draxtonBillingSource = syntheticBillingSource();
  const before = JSON.stringify(data), html = renderReport(data), normal = visible(html), top = header(normal);
  assert.equal(header(html), header(renderReport(baseline))); assert.equal(summaryTable(html), summaryTable(renderReport(baseline)));
  assert.match(top, /Estimado/); assert.match(top, /600,00 €/); assert.match(top, /mes anterior 300,00 €/);
  assert.doesNotMatch(normal, /Mes abierto|Carga parcial|falta facturación de Draxton|Cerrado|PRIVATE_BILLING_MARKER|MONTHLY_QUOTAS_DECLARED_BY_VICTOR|PENDING/);
  assert.ok(normal.includes(data.draxtonBillingSource.notice)); assert.match(normal, /12 facturas · Libro ISP · cabeceras verificadas/);
  assert.match(normal, /Asignación mensual de cabeceras por declaración, no líneas fiscales verificadas/);
  assert.match(normal, /Referencia desactivable/); assert.match(normal, /no activa el libro completo de ISP como fuente general ni acredita cierre fiscal/);
  assert.match(html, /<code>MONTHLY_QUOTAS_DECLARED_BY_VICTOR<\/code>/); assert.match(html, /<code>PENDING<\/code>/);
  assert.equal(JSON.stringify(data), before); assert.equal(data.draxtonBillingSource.generalBookEnabled, false);
});

test('Referencia de noviembre no se filtra a octubre, diciembre, contratado ni al fallback legacy', () => {
  for (const month of ['2026-10', '2026-12']) {
    const data = report(); data.period = month; data.draxtonBillingSource = syntheticBillingSource();
    const html = visible(renderReport(data));
    assert.doesNotMatch(html, /Fuente de facturación Draxton|Cuotas mensuales de noviembre declaradas|doce facturas|asignación mensual declarada de cabeceras Draxton de noviembre/);
  }
  const contracted = report(), clean = report(); contracted.mode = 'contratado'; clean.mode = 'contratado'; contracted.draxtonBillingSource = syntheticBillingSource();
  assert.equal(renderReport(contracted), renderReport(clean));
  const legacy = report(false); legacy.draxtonBillingSource = syntheticBillingSource();
  assert.doesNotMatch(visible(renderReport(legacy)), /Fuente de facturación Draxton|Cuotas mensuales de noviembre declaradas/);
});

test('Escenario de personal no convierte cabeceras declaradas en líneas fiscales ni recupera resultado null', () => {
  const props = { month: '2026-11', income: 2000, contribution: 600, personalCents: '15000', afterPersonalCents: null, personalState: 'ESTIMADO', basis: 'CONSOLIDATED' };
  const html = renderToStaticMarkup(React.createElement(ui.scenario.default, props));
  assert.match(html, /Consolidado · antes de personal<\/div><div class="v">600 €/);
  assert.match(html, /Después de personal<\/div><div class="v">Pendiente/);
  assert.match(html, /Una asignación mensual declarada de cabeceras no acredita líneas fiscales ni el periodo de servicio ISP/);
  assert.match(html, /referencias desactivables/); assert.match(html, /Este escenario no acredita cierre fiscal/);
  assert.doesNotMatch(html, /450 €/); assert.equal(props.afterPersonalCents, null);
});
