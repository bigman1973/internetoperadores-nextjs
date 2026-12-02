import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

// Componentes reales y DTO ficticios. Nunca HTTP, DB, navegador, salarios o sesiones reales.
const root = path.resolve(__dirname, '..');
const empty = { __esModule: true, default: () => null };
function loadUi(react: typeof React | object = React, fetch?: Function) {
  const cache = new Map<string, any>();
  function load(file: string): any {
    const absolute = path.resolve(root, file);
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const code = ts.transpileModule(readFileSync(absolute, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports,
      require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: 'synthetic-font' };
        if (['./Desglose', './PersonalLibro', './ReglasImputacion', './EscenarioPlantilla', '@/app/admin/clientes/ggcc/draxton/PlazasPendientes'].includes(name)) return empty;
        if (name === './Editors') return { AlertAction: () => null, ExternalCostsEditor: () => null, RulesEditor: () => null };
        if (name === './Legacy') return { Comparison: () => null, SystemState: () => null };
        const candidate = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const target = ['.tsx', '.ts'].map(extension => candidate + extension).find(existsSync);
          assert.ok(target, `Import local ${name}`); return load(target!);
        }
        throw new Error(`Import inesperado: ${name}`);
      },
      fetch: fetch ?? (() => { throw new Error('HTTP real prohibido'); }),
      URLSearchParams, AbortController, setTimeout, clearTimeout,
      window: { location: { hash: '#draxton', pathname: '/admin/rentabilidad', search: '' }, addEventListener() {}, removeEventListener() {}, history: { replaceState() {} } },
    }, { filename: absolute });
    return module.exports;
  }
  return { client: load('app/admin/rentabilidad/RentabilidadClient.tsx'), draxton: load('app/admin/rentabilidad/DraxtonGrupo.tsx'), presentation: load('app/admin/rentabilidad/committee-presentation.ts') };
}
const ui = loadUi();
const metric = (overrides: Record<string, unknown> = {}): any => ({ income: 2000, cost: 1400, knownCost: 1400, margin: 600, marginPct: 30, personalPool: 150, afterPersonal: 450, afterPersonalMarginPct: 22.5, state: 'ESTIMADO', sourceBasis: ['AGGREGATE:CONSOLIDATED', 'REPORT_CANONICAL:DRAXTON_INTERNET_CANONICAL', 'INTERNET_DRAXTON:CANONICAL_ONCE', 'PERSONAL_POOL:DEDUCTED_ONCE'], gaps: [], ...overrides });
const report = (): any => ({ period: '2026-11', mode: 'real', summary: { month: { income: 1000, cost: 408, margin: 592, marginPct: 59.2, estimatedCost: 0 }, ytd: { income: 1000, cost: 408, margin: 592 }, consolidated: metric(), consolidatedYtd: metric({ margin: 900 }), ioTelecom: metric({ personalPool: 120, afterPersonal: 480 }), draxtonGroup: metric({ personalPool: 30, afterPersonal: 570 }) }, consolidated: { byMonth: { '2026-10': metric({ margin: 300, marginPct: 15 }) } }, products: [], monthly: [], clients: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [] });
const renderReport = (data: any) => renderToStaticMarkup(React.createElement(ui.client.default, { initialReport: data }));
const visible = (html: string) => html.replace(/<details\b[^>]*>[\s\S]*?<\/details>/g, '');
const header = (html: string) => html.slice(0, html.indexOf('</header>'));
const table = (html: string) => html.match(/<table aria-label="IO telecom, Draxton grupo y consolidado">[\s\S]*?<\/table>/)![0];
const row = (html: string, label: string) => html.match(new RegExp(`<tr[^>]*><td>${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<\\/td>[\\s\\S]*?<\\/tr>`))![0];

function hooks(fetch?: Function) {
  const states: any[] = [], refs: any[] = [], deps: any[][] = [], cleanups: any[] = [];
  let si = 0, ri = 0, ei = 0, effects: (() => void)[] = [];
  const react = { ...React,
    useState(initial: any) { const i = si++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(initial: any) { const i = ri++; return refs[i] ?? (refs[i] = { current: initial }); },
    useMemo(fn: Function) { return fn(); },
    useEffect(effect: Function, next: any[] = []) { const i = ei++; if (!deps[i] || next.some((v, n) => !Object.is(v, deps[i][n]))) { deps[i] = next; effects.push(() => { cleanups[i]?.(); cleanups[i] = effect(); }); } },
  };
  const modules = loadUi(react, fetch);
  return { modules, render(component: Function, props: any) { si = 0; ri = 0; ei = 0; effects = []; const tree = component(props); effects.forEach(effect => effect()); return tree; } };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const declaration = { companyProvider: 'EmpresaConsultora', declaredIdentity: 'JosepVerdura', declaredAt: '2026-12-02', actor: 'Víctor', relation: 'DECLARED_BY_VICTOR' };
const commission = (): any => ({ month: '2026-11', declaration: { ...declaration }, aggregates: { commissionContratada: 60, actual: null, coverage: 'PENDING', additionalCost: 0 }, rows: Array.from({ length: 6 }, (_, i) => ({ contractCode: `SYNTH-${i + 1}`, companyProvider: 'Empresa Consultora', providerIdentity: 'unknown', commissionContratada: 10, actual: null, coverage: 'MISSING_LINK', additionalCost: 0 })), availability: { josepIdentityRelation: 'unknown' }, privateSalaryMarker: 'PRIVATE_SALARY_MARKER', personalByContract: [{ name: 'Persona Ficticia No Mostrar', cost: 'PRIVATE_COST_MARKER' }] });
const plan = () => ({ month: '2026-11', group: { current: { incomeCents: 200000, costCents: 220000, marginCents: -20000, marginPct: -10, sourceBasis: 'MODULO_CONTRATOS_AGREGADO;NO_FACTURACION_REAL' }, fullStaff: { incomeCents: 200000, costCents: 250000, marginCents: -50000, marginPct: -25, sourceBasis: 'ESTIMADO_PLANTILLA_COMPLETA' } }, rentabilidadForecast: { extraCostCents: 30000 } });
const billingSource = (overrides: Record<string, unknown> = {}): any => ({ month: '2026-11', documents: 12, source: 'Libro ISP · cabeceras verificadas', generalBookEnabled: false, detailStatus: 'PENDING', periodBasis: 'MONTHLY_QUOTAS_DECLARED_BY_VICTOR', notice: 'Cuotas mensuales de noviembre declaradas por Víctor 02/12; cabeceras ISP verificadas. Detalle de líneas y periodo de servicio ISP pendientes.', privateSalaryMarker: 'PRIVATE_BILLING_SALARY', ...overrides });
// DTO sintético: reproduce los importes del encargo, sin consultar facturas ni incorporar costes personales reales.
const projects = (overrides: Record<string, unknown> = {}): any => ({ month: '2026-10', income: 4227.35, cost: null, margin: null, marginPct: null, state: 'PENDIENTE', excludedFromRecurring: true, rows: [{ invoiceNumber: 'DRAX26/96', date: '2026-10-15', title: 'Wifi Atxondo · fixture sintético', base: 4227.35, vat: 887.74, total: 5115.09, cost: null, costState: 'PENDIENTE', classificationEvidence: 'DECLARED_BY_VICTOR:PROJECT_WIFI_ATXONDO:PCA26-07854:STAGING_FK_DRAX26/70_NOT_DRAX26/96:RECONCILIATION_PENDING', lineEvidenceStatus: 'PENDING' }], privateSalaryMarker: 'PRIVATE_PROJECT_SALARY', personnel: [{ name: 'Persona Privada Proyecto', cost: 'PRIVATE_PROJECT_COST' }], ...overrides });
async function draxtonFixture(data = commission(), props: any = {}) {
  const calls: string[] = [], before = JSON.stringify(data), h = hooks(async (url: string) => { calls.push(url); return { ok: true, status: 200, json: async () => url.includes('draxton-comision') ? data : plan() }; });
  const render = () => h.render(h.modules.draxton.default, { month: '2026-11', ...props });
  render(); await tick(); const tree = render();
  assert.equal(JSON.stringify(data), before, 'UI no muta DTO ni gastos');
  assert.equal(calls.length, 2); assert.ok(calls.every(url => new RegExp(`^/api/admin/rentabilidad/(plazas|draxton-comision)\\?month=${props.month ?? '2026-11'}$`).test(url)));
  return { html: renderToStaticMarkup(tree), h, render };
}
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}

test('Resumen: fuentes y brechas técnicas ocultas por defecto pero conservadas completas', () => {
  const data = report(); data.summary.consolidated = metric({ state: 'PENDIENTE', cost: null, gaps: ['PRODUCT_COST_PENDING:Otros', 'PRODUCT_COST_PENDING:Starlink', 'UNRECOGNIZED_INTERNAL_CODE:OPAQUE'] });
  const before = JSON.stringify(data), html = renderReport(data), normal = visible(html);
  assert.match(header(normal), /Pendiente: faltan costes de Otros y Starlink/);
  assert.match(normal, /Coste pendiente · Otros/); assert.match(normal, /Coste pendiente · Starlink/);
  assert.doesNotMatch(normal, /AGGREGATE:|REPORT_CANONICAL:|PRODUCT_COST_PENDING:|UNRECOGNIZED_INTERNAL_CODE|OPAQUE|PERSONAL_POOL:/);
  for (const code of [...data.summary.consolidated.sourceBasis, ...data.summary.consolidated.gaps]) assert.ok(html.includes(code), code);
  assert.match(html, /<details[^>]*><summary>Detalle técnico<\/summary>/);
  assert.equal(JSON.stringify(data), before);
});

test('Resumen: estado Estimado, importes firmados y reparto de bolsa por bloque del DTO', () => {
  const data = report(); data.summary.draxtonGroup = metric({ margin: -100, afterPersonal: -130, personalPool: 30 });
  const html = visible(renderReport(data));
  assert.match(header(html), />Estimado</); assert.match(row(table(html), 'IO telecom y otros'), /120,00 €/);
  assert.match(row(table(html), 'Draxton (grupo)'), /30,00 €/); assert.match(row(table(html), 'Draxton (grupo)'), /−130,00 €/);
  assert.match(row(table(html), 'Consolidado'), /150,00 €/);
});

test('Resumen: flag mes abierto bloquea incluso márgenes viejos, conserva ingreso y costes cargados', () => {
  const data = report(), opened = metric({ income: 321, knownCost: 500, margin: -179, marginPct: -55, provisionalMargin: -179, provisionalMarginPct: -55, afterPersonal: -329, afterPersonalProvisional: -329, afterPersonalMarginPct: -102, afterPersonalProvisionalMarginPct: -102, state: 'PENDIENTE', billingPending: true, billingMessage: 'Mes abierto: falta facturación de Draxton' });
  data.summary.consolidated = opened; data.summary.draxtonGroup = { ...opened, personalPool: 30 };
  const html = visible(renderReport(data)), top = header(html);
  assert.match(top, /consolidado · mes abierto/); assert.match(top, /Mes abierto: falta facturación de Draxton/);
  assert.match(top, /321,00 €/); assert.match(top, /500,00 €/); assert.match(top, /Carga parcial/);
  assert.doesNotMatch(top, /−179|−329|55,0|102,0|mes anterior 300|pts|900,00/);
  for (const label of ['Draxton (grupo)', 'Consolidado']) { const r = row(table(html), label); assert.match(r, /pendiente · mes abierto/); assert.match(r, /Carga parcial/); assert.doesNotMatch(r, /−179|−329|55,0|102,0/); }
  assert.match(html, /no se interpretan como pérdidas/);
});

test('Resumen: cero ingreso no activa mes abierto; negativo conserva su signo si no hay flag', () => {
  const data = report(); data.summary.consolidated = metric({ income: 0, margin: -200, marginPct: null, afterPersonal: -350 });
  const html = visible(renderReport(data));
  assert.doesNotMatch(header(html), /Mes abierto|Carga parcial/); assert.match(header(html), /−200,00 €/);
  assert.match(row(table(html), 'Consolidado'), /−350,00 €/);
});

test('Resumen: mes previo abierto no sirve de comparación ni recupera margen viejo', () => {
  const data = report(); data.consolidated.byMonth['2026-10'].billingPending = true;
  const top = header(visible(renderReport(data)));
  assert.match(top, /mes anterior pendiente/); assert.doesNotMatch(top, /mes anterior 300|15 pts/);
});

test('Ambas pantallas: Internet Draxton pertenece al grupo y al reparto, sin afirmar telecom IO', async () => {
  const summary = visible(renderReport(report()));
  const { html } = await draxtonFixture(commission(), { consolidated: metric(), groupMetric: metric({ personalPool: 30 }) });
  const normal = visible(html), scope = ui.presentation.DRAXTON_SCOPE_TEXT;
  assert.ok(summary.includes(scope)); assert.ok(normal.includes(scope));
  assert.doesNotMatch(normal, /continúa en telecomunicaciones|sigue en telecom|Internet.*pertenece.*IO/);
  assert.match(normal, /Proyección del módulo de externalización/); assert.match(normal, /Estado del consolidado/); assert.match(normal, /Estimado/); assert.match(normal, /Bolsa de personal: 30,00 €/);
});

test('Draxton: mismo estado humano y códigos de consolidado conservados sólo en detalle', async () => {
  const consolidated = metric({ state: 'PENDIENTE', gaps: ['PRODUCT_COST_PENDING:Otros', 'PRODUCT_COST_PENDING:Starlink', 'SERVICIOS_IT_EXTERNAL_COST_SCOPE_UNKNOWN'] });
  const { html } = await draxtonFixture(commission(), { consolidated });
  assert.match(visible(html), /Pendiente: faltan costes de Otros y Starlink/);
  assert.doesNotMatch(visible(html), /AGGREGATE:|REPORT_CANONICAL:|SCOPE_UNKNOWN|MISSING_LINK|MODULO_CONTRATOS_AGREGADO/);
  for (const code of [...consolidated.sourceBasis, ...consolidated.gaps]) assert.ok(html.includes(code));
});

test('Comisión: seis identidades exactas declaradas, seis coberturas sin factura; cero adicional intacto', async () => {
  const data = commission(), { html } = await draxtonFixture(data), normal = visible(html);
  assert.equal(normal.split('Josep Verdura (declarada por Víctor 02/12)').length - 1, 6);
  const commissionTable = normal.match(/<table aria-label="Comisión comercial por contrato">[\s\S]*?<\/table>/)![0];
  assert.equal(commissionTable.split('Sin factura vinculada').length - 1, 6);
  assert.doesNotMatch(normal, /VERIFIED|Fiscal verificada|MISSING_LINK|DECLARED_BY_VICTOR|PRIVATE_SALARY_MARKER|PRIVATE_COST_MARKER|Persona Ficticia No Mostrar/);
  assert.equal(html.split('<code>MISSING_LINK</code>').length - 1, 6); assert.match(html, /<code>DECLARED_BY_VICTOR<\/code>/);
  assert.match(normal, /Coste añadido: 0 €/); assert.ok(data.rows.every((r: any) => r.actual === null && r.additionalCost === 0));
});

test('Comisión: declaración ausente o incoherente no divulga identidad ni convierte VERIFIED en declaración', async () => {
  for (const declared of [null, { ...declaration, relation: 'VERIFIED' }, { ...declaration, declaredAt: '2026-12-03' }]) {
    const data = commission(); data.declaration = declared; data.rows.forEach((r: any) => { r.providerIdentity = 'VERIFIED'; });
    const normal = visible((await draxtonFixture(data)).html);
    assert.doesNotMatch(normal, /Josep Verdura|Fiscal verificada|VERIFIED/); assert.match(normal, /Identidad pendiente de acreditar/);
    assert.equal(data.rows[0].providerIdentity, 'VERIFIED', 'No altera verificación original');
  }
});

test('Comisión: sólo EXACTLY_ONCE con importe documentado muestra factura vinculada, no importe supuesto', async () => {
  const data = commission(); data.rows[0] = { ...data.rows[0], coverage: 'EXACTLY_ONCE', actual: 10 };
  for (let i = 1; i < data.rows.length; i++) data.rows[i] = { ...data.rows[i], coverage: ['EXACTLY_ONCE', 'DUPLICATE', 'AMBIGUOUS_LINK', 'PENDING_DOCUMENT', 'NOT_INCLUDED'][i - 1], actual: i === 1 ? null : 99 };
  const normal = visible((await draxtonFixture(data)).html);
  assert.equal(normal.split('Factura vinculada · incluida una vez').length - 1, 1);
  assert.doesNotMatch(normal, /99 €/); assert.match(normal, /Josep Verdura \(declarada por Víctor 02\/12\)/);
});

test('Draxton: mes abierto bloquea margen negativo de proyección en ambos escenarios, no sus costes', async () => {
  const { html, render, h } = await draxtonFixture(commission(), { consolidated: metric({ billingPending: true }), groupMetric: metric({ billingPending: true }) });
  assert.match(visible(html), /Mes abierto: falta facturación de Draxton/); assert.doesNotMatch(visible(html), /−200 €|−10 %/);
  assert.match(visible(html), /2200 €/);
  const button = nodes(render()).find(n => n.type === 'button' && n.props.children === 'Margen con plantilla completa')!;
  button.props.onClick(); const full = visible(renderToStaticMarkup(render()));
  assert.match(full, /2500 €/); assert.doesNotMatch(full, /−500 €|−25 %/);
  assert.ok(h);
});

test('RentabilidadClient pasa el agregado canónico a Draxton sin transformar bolsa ni identidad', () => {
  const h = hooks(), data = report(); data.draxtonProjects = projects({ month: '2026-11' }); data.draxtonBillingSource = billingSource(); h.render(h.modules.client.default, { initialReport: data });
  const tree = h.render(h.modules.client.default, { initialReport: data });
  const child = nodes(tree).find(n => n.type === h.modules.draxton.default)!;
  assert.ok(child); assert.equal(child.props.consolidated, data.summary.consolidated); assert.equal(child.props.groupMetric, data.summary.draxtonGroup);
  assert.equal(child.props.projects, data.draxtonProjects, 'Pasa exactamente el DTO, sin sumarlo ni transformarlo');
  assert.equal(child.props.billingSource, data.draxtonBillingSource, 'Pasa exactamente la fuente, sin inventar líneas ni modificar el flag');
});

test('Denegación conserva la guarda existente y no muestra datos de comisión ni referencias privadas', async () => {
  for (const status of [401, 403, 404]) {
    const h = hooks(async () => ({ ok: false, status })), render = () => h.render(h.modules.draxton.default, { month: '2026-11', consolidated: metric(), groupMetric: metric({ commercialCommission: { amount: 5450, includedOnce: true, state: 'ESTIMADO', additionalCost: 0 } }), projects: projects({ month: '2026-11' }), billingSource: billingSource() });
    render(); await tick(); const html = renderToStaticMarkup(render());
    assert.match(html, /sólo está disponible para superadmin en staging/); assert.doesNotMatch(html, /Josep Verdura|Comisión comercial|Estado del consolidado|PRIVATE_|Proyectos|5450|DRAX26\/96|cabeceras|Cuotas mensuales/);
  }
});

const monthlyKpis = (html: string) => html.slice(html.indexOf('aria-label="Métricas mensuales Draxton"'), html.indexOf('aria-label="Estado del consolidado en Draxton"'));
const projectKpis = (html: string) => html.slice(html.indexOf('aria-label="Métricas de proyectos Draxton"'), html.indexOf('<table aria-label="Proyectos de Draxton">'));

test('Noviembre con facturación presente por DTO: flag false conserva facturado, margen y comparación, sin inferir mes abierto ni cierre fiscal', async () => {
  const data = report(), closed = metric({ income: 12345.67, cost: 9000, margin: 3345.67, billingPending: false });
  data.summary.consolidated = closed; data.summary.draxtonGroup = closed;
  const summary = visible(renderReport(data));
  assert.match(header(summary), /Noviembre 2026/); assert.match(header(summary), /12\.345,67 €/); assert.match(header(summary), /3345,67 €/);
  assert.match(header(summary), /mes anterior 300,00 €/); assert.doesNotMatch(summary, /Mes abierto|Carga parcial|falta facturación de Draxton/);
  const { html } = await draxtonFixture(commission(), { consolidated: closed, groupMetric: closed });
  const normal = visible(html), canonical = monthlyKpis(normal);
  assert.match(canonical, /Facturado Draxton/); assert.match(canonical, /12\.345,67 €/); assert.match(canonical, /9000,00 €/);
  assert.match(canonical, /Margen después de comisión comercial/); assert.match(canonical, /3345,67 €/);
  assert.doesNotMatch(normal, /Mes abierto|Carga parcial/);
  assert.match(normal, /Ingreso contractual/); assert.match(normal, /2000 €/); assert.match(normal, /No es la proyección contractual/);
});

test('Comisión contratada incluida: muestra nota literal del DTO, sin volver a restarla del margen canónico', async () => {
  const group = metric({ billingPending: false, commercialCommission: { amount: 5450, includedOnce: true, state: 'ESTIMADO', additionalCost: 0 } });
  const before = JSON.stringify(group), { html, render } = await draxtonFixture(commission(), { consolidated: metric(), groupMetric: group });
  const normal = visible(html), canonical = monthlyKpis(normal);
  assert.ok(normal.includes('El coste de Draxton ya incluye 5450,00 € de comisión comercial contratada, descontada una sola vez. Coste adicional: 0 €. Referencia estimada; sin factura vinculada.'));
  assert.match(canonical, /Coste Draxton<\/div><div class="v">1400,00 €/);
  assert.match(canonical, /Margen después de comisión comercial<\/div><div class="v">600,00 €/);
  assert.equal(JSON.stringify(group), before);
  const button = nodes(render()).find(n => n.type === 'button' && n.props.children === 'Margen con plantilla completa')!;
  button.props.onClick(); const full = visible(renderToStaticMarkup(render()));
  assert.match(monthlyKpis(full), /Margen después de comisión comercial<\/div><div class="v">600,00 €/);
  assert.match(full, /2500 €/); assert.match(full, /−500 €/);
});

test('Sin DTO de comisión no inventa 5450 ni coste adicional cero; importe null queda pendiente', () => {
  for (const commercialCommission of [undefined, { amount: null, includedOnce: true, state: 'PENDIENTE', additionalCost: 0 }, { amount: 77, includedOnce: false, state: 'PENDIENTE', additionalCost: 0 }]) {
    const html = visible(renderToStaticMarkup(React.createElement(ui.draxton.default, { month: '2026-11', groupMetric: metric({ commercialCommission }) })));
    assert.doesNotMatch(html, /5450|Coste adicional: 0|Coste añadido: 0|El coste de Draxton ya incluye/);
    assert.match(html, /Margen después de comisión comercial/);
    if (commercialCommission?.amount === null) assert.match(html, /Comisión comercial contratada: Pendiente/);
    if (commercialCommission?.includedOnce === false) assert.match(html, /Inclusión en el coste pendiente de acreditar/);
  }
  const data = report(); assert.doesNotMatch(visible(renderReport(data)), /subtotal incluido una sola vez|coste.*incluye 5450/i);
});

test('Margen mensual usa sólo fallback provisional cuando no hay flag de facturación pendiente', async () => {
  for (const billingPending of [false, true]) {
    const group = metric({ margin: null, marginPct: null, provisionalMargin: 456.78, provisionalMarginPct: 23.4, billingPending });
    const { html } = await draxtonFixture(commission(), { consolidated: metric({ billingPending }), groupMetric: group });
    const canonical = monthlyKpis(visible(html));
    if (billingPending) { assert.match(canonical, /Pendiente · mes abierto/); assert.doesNotMatch(canonical, /456,78|23,4/); }
    else { assert.match(canonical, /456,78 €/); assert.match(canonical, /23,4 %/); assert.match(canonical, /Provisional · sobre costes conocidos/); }
  }
});

test('Proyecto octubre: base, IVA y total aparte; coste y margen null pendientes, no cero ni ingreso puro', async () => {
  const dto = projects(), before = JSON.stringify(dto), { html } = await draxtonFixture(commission(), { month: '2026-10', consolidated: metric(), groupMetric: metric(), projects: dto });
  const normal = visible(html), kpis = projectKpis(normal), projectTable = normal.match(/<table aria-label="Proyectos de Draxton">[\s\S]*?<\/table>/)![0];
  assert.match(normal, /<h2>Proyectos<\/h2>/); assert.match(normal, /no entran en margen recurrente ni bolsa/); assert.match(normal, /No se integran en cuotas ni en el objetivo/);
  assert.match(kpis, /Ingreso de proyectos · base sin IVA<\/div><div class="v">4227,35 €/);
  assert.match(kpis, /Coste de proyectos<\/div><div class="v">Pendiente/);
  assert.match(kpis, /Margen de proyectos después de coste<\/div><div class="v">Pendiente/);
  assert.match(kpis, /Margen % de proyectos<\/div><div class="v">Pendiente/);
  assert.doesNotMatch(kpis, /<div class="v">0(?:,00)? €|<div class="v">0 %/);
  assert.match(projectTable, /Base sin IVA/); assert.match(projectTable, />IVA</); assert.match(projectTable, /Total factura/);
  assert.match(projectTable, /4227,35 €/); assert.match(projectTable, /887,74 €/); assert.match(projectTable, /5115,09 €/);
  assert.match(normal, /Clasificación de proyecto declarada por Víctor/); assert.match(normal, /Líneas de factura pendientes de verificar; la clasificación no acredita su contenido/);
  assert.match(projectTable, /Wifi Atxondo · fixture sintético<div class="small muted">Factura DRAX26\/96<\/div><\/td>/);
  assert.match(normal, /Vínculo al pedido pendiente de conciliación/);
  assert.doesNotMatch(normal, /DECLARED_BY_VICTOR|PROJECT_WIFI_ATXONDO|PENDING|SYNTH-|PRIVATE_|Persona Privada Proyecto|DRAX26\/70|PCA26-07854|proyecto confirmado.*ISP|pedido confirmado|Líneas de factura verificadas/i);
  assert.match(html, /<code>DRAX26\/96<\/code>/); assert.ok(html.includes(`<code>${dto.rows[0].classificationEvidence}</code>`)); assert.match(html, /<code>PENDING<\/code>/);
  assert.doesNotMatch(html, /PRIVATE_PROJECT_SALARY|PRIVATE_PROJECT_COST|Persona Privada Proyecto/);
  assert.equal(JSON.stringify(dto), before);
});

test('Proyecto con coste acreditado: presenta coste y margen coherentes del DTO sin recalcular ni incorporar al recurrente', async () => {
  const dto = projects({ cost: 1200, margin: 3027.35, marginPct: 71.61342212024081, state: 'REAL' });
  dto.rows[0] = { ...dto.rows[0], cost: 1200, costState: 'REAL', lineEvidenceStatus: 'VERIFIED', costSource: 'PROJECT_EQUIPMENT_INVOICE:SYNTHETIC_COST_SOURCE' };
  const before = JSON.stringify(dto), { html } = await draxtonFixture(commission(), { month: '2026-10', consolidated: metric(), groupMetric: metric(), projects: dto });
  const normal = visible(html), kpis = projectKpis(normal);
  assert.match(kpis, /Coste de proyectos<\/div><div class="v">1200,00 €/);
  assert.match(kpis, /Margen de proyectos después de coste<\/div><div class="v">3027,35 €/);
  assert.match(kpis, /Margen % de proyectos<\/div><div class="v">71,6 %/);
  assert.match(normal, /Coste real documentado/); assert.match(normal, /Líneas de factura verificadas/);
  assert.doesNotMatch(normal, /Líneas de factura pendientes|Vínculo al pedido pendiente|PROJECT_EQUIPMENT_INVOICE|VERIFIED|SYNTHETIC_COST_SOURCE/);
  assert.match(html, /<code>PROJECT_EQUIPMENT_INVOICE:SYNTHETIC_COST_SOURCE<\/code>/);
  assert.match(monthlyKpis(normal), /Margen después de comisión comercial<\/div><div class="v">600,00 €/);
  assert.equal(JSON.stringify(dto), before);
  // El contrato del servidor gobierna el margen: la UI no lo reconstruye de base, IVA o coste.
  const supplied = { ...dto, margin: 123.45, marginPct: 9.8 };
  const provided = projectKpis(visible(renderToStaticMarkup(React.createElement(ui.draxton.default, { month: '2026-10', projects: supplied }))));
  assert.match(provided, /123,45 €/); assert.match(provided, /9,8 %/); assert.doesNotMatch(provided, /3027,35/);
});

test('Resumen con proyecto positivo mantiene tabla y titulares recurrentes idénticos; sólo nota de exclusión', () => {
  const data = report(), baseline = visible(renderReport(data));
  data.draxtonProjects = projects({ month: '2026-11', cost: 1200, margin: 3027.35, marginPct: 71.6, state: 'REAL' });
  const before = JSON.stringify(data), html = visible(renderReport(data));
  assert.equal(table(html), table(baseline)); assert.equal(header(html), header(baseline));
  assert.match(html, /Proyectos de Draxton se muestran aparte y no entran en margen recurrente ni bolsa/);
  assert.doesNotMatch(html, /4227,35|3027,35|DRAX26\/96/); assert.equal(JSON.stringify(data), before);
});

test('Props: contratado no recibe proyectos facturados; proyectos de otro mes no se muestran', () => {
  const data = report(); data.mode = 'contratado'; data.draxtonProjects = projects({ month: '2026-11' }); data.draxtonBillingSource = billingSource();
  const h = hooks(); h.render(h.modules.client.default, { initialReport: data });
  const tree = h.render(h.modules.client.default, { initialReport: data });
  const child = nodes(tree).find(n => n.type === h.modules.draxton.default)!;
  assert.equal(child.props.projects, null); assert.equal(child.props.groupMetric, null); assert.equal(child.props.billingSource, null);
  const html = renderToStaticMarkup(React.createElement(ui.draxton.default, { month: '2026-11', projects: projects() }));
  assert.doesNotMatch(html, /<h2>Proyectos<\/h2>|DRAX26\/96|4227,35/);
});

test('Concurrencia: respuesta antigua abortada no pisa comisión ni proyección del nuevo mes', async () => {
  const waiting: { url: string; signal: AbortSignal; resolve: (value: any) => void }[] = [];
  const h = hooks((url: string, options: { signal: AbortSignal }) => new Promise(resolve => waiting.push({ url, signal: options.signal, resolve })));
  let month = '2026-10';
  const render = () => h.render(h.modules.draxton.default, { month, groupMetric: metric(), projects: projects({ month }) });
  render(); month = '2026-11'; render();
  assert.equal(waiting.length, 4); assert.ok(waiting.slice(0, 2).every(call => call.signal.aborted));
  const complete = (call: typeof waiting[number], old: boolean) => {
    const data = commission(); data.aggregates.commissionContratada = old ? 777 : 88;
    call.resolve({ ok: true, status: 200, json: async () => call.url.includes('draxton-comision') ? data : plan() });
  };
  waiting.slice(2).forEach(call => complete(call, false)); await tick();
  assert.match(visible(renderToStaticMarkup(render())), /Contratada: <b>88,00 €/);
  waiting.slice(0, 2).forEach(call => complete(call, true)); await tick();
  const html = visible(renderToStaticMarkup(render()));
  assert.match(html, /Contratada: <b>88,00 €/); assert.doesNotMatch(html, /777,00 €/);
});

test('Cabeceras de noviembre: aviso legible idéntico junto a métricas de Resumen y Draxton, sin transformar cifras', async () => {
  const data = report(), source = billingSource(), group = metric({ billingPending: false, commercialCommission: { amount: 5450, includedOnce: true, state: 'ESTIMADO', additionalCost: 0 } });
  data.draxtonBillingSource = source; data.summary.consolidated.billingPending = false; data.summary.draxtonGroup = group;
  const before = JSON.stringify(data), baseline = report(); baseline.summary.consolidated.billingPending = false; baseline.summary.draxtonGroup = group;
  const summaryHtml = renderReport(data), summary = visible(summaryHtml);
  const { html } = await draxtonFixture(commission(), { consolidated: data.summary.consolidated, groupMetric: group, billingSource: source });
  const normal = visible(html), notice = ui.presentation.draxtonBillingNotice(data.period, source);
  for (const screen of [summary, normal]) {
    assert.ok(screen.includes(notice)); assert.match(screen, /12 facturas · Libro ISP · cabeceras verificadas/);
    assert.ok(screen.includes(source.notice)); assert.match(screen, /Asignación mensual de cabeceras por declaración, no líneas fiscales verificadas/);
    assert.match(screen, /Referencia desactivable/); assert.match(screen, /no activa el libro completo de ISP como fuente general ni acredita cierre fiscal/);
    assert.doesNotMatch(screen, /MONTHLY_QUOTAS_DECLARED_BY_VICTOR|PENDING|PRIVATE_BILLING_SALARY|Mes abierto|Carga parcial|falta facturación de Draxton/);
  }
  for (const screen of [summaryHtml, html]) { assert.match(screen, /<code>MONTHLY_QUOTAS_DECLARED_BY_VICTOR<\/code>/); assert.match(screen, /<code>PENDING<\/code>/); }
  assert.ok(summary.indexOf('Fuente de facturación Draxton') > summary.indexOf('</table>'));
  assert.ok(normal.indexOf('Fuente de facturación Draxton') > normal.indexOf('Métricas mensuales Draxton'));
  assert.equal(table(summary), table(visible(renderReport(baseline)))); assert.equal(header(summary), header(visible(renderReport(baseline))));
  assert.match(monthlyKpis(normal), /Margen después de comisión comercial<\/div><div class="v">600,00 €/);
  assert.ok(normal.includes('El coste de Draxton ya incluye 5450,00 € de comisión comercial contratada, descontada una sola vez. Coste adicional: 0 €. Referencia estimada; sin factura vinculada.'));
  assert.equal(JSON.stringify(data), before); assert.equal(source.generalBookEnabled, false); assert.equal(source.detailStatus, 'PENDING');
});

test('Aviso de cabeceras sólo noviembre y DTO coherente: ausente, otro mes o referencia desactivada no inventan evidencia', async () => {
  const variants = [undefined, null, billingSource({ month: '2026-10' }), billingSource({ documents: 0 }), billingSource({ documents: NaN }), billingSource({ generalBookEnabled: true }), billingSource({ detailStatus: 'VERIFIED' }), billingSource({ periodBasis: 'ISSUE_DATE_ONLY' }), billingSource({ notice: '' })];
  for (const source of variants) {
    const data = report(); data.draxtonBillingSource = source;
    assert.doesNotMatch(visible(renderReport(data)), /Fuente de facturación Draxton|Cuotas mensuales|doce facturas|asignación mensual declarada de cabeceras Draxton de noviembre/);
    const html = renderToStaticMarkup(React.createElement(ui.draxton.default, { month: '2026-11', groupMetric: metric(), billingSource: source }));
    assert.doesNotMatch(visible(html), /Fuente de facturación Draxton|Cuotas mensuales/);
  }
  for (const month of ['2026-10', '2026-12']) {
    const data = report(); data.period = month; data.draxtonBillingSource = billingSource({ month });
    assert.doesNotMatch(visible(renderReport(data)), /Fuente de facturación Draxton|Cuotas mensuales|doce facturas|asignación mensual declarada de cabeceras Draxton de noviembre/);
    const { html } = await draxtonFixture(commission(), { month, groupMetric: metric(), billingSource: data.draxtonBillingSource });
    assert.doesNotMatch(visible(html), /Fuente de facturación Draxton|Cuotas mensuales/);
  }
});

test('Cabeceras no suplantan flags: si el informe sigue pendiente no recuperan márgenes ni acreditan cierre', async () => {
  const data = report(), source = billingSource(), opened = metric({ billingPending: true, margin: -777, marginPct: -88, afterPersonal: -999 });
  data.draxtonBillingSource = source; data.summary.consolidated = opened; data.summary.draxtonGroup = opened;
  const summary = visible(renderReport(data)), { html } = await draxtonFixture(commission(), { consolidated: opened, groupMetric: opened, billingSource: source });
  for (const screen of [summary, visible(html)]) {
    assert.match(screen, /Mes abierto: falta facturación de Draxton/); assert.match(screen, /Cuotas mensuales de noviembre declaradas/);
    assert.doesNotMatch(screen, /−777|−999|−88|Cerrado/);
  }
  assert.equal(opened.billingPending, true);
});
