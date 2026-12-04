import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PublicServiceDevengo, PublicServiceLeg, PublicServiceProduct } from '../lib/rentabilidad/report';

// SYNTHETIC_FIXTURE_ONLY. Componentes reales, DTO exclusivamente público.
// Sin DB, HTTP, credenciales, datos personales reales, escritura de Excel ni build.
const root = path.resolve(__dirname, '..');
const empty = { __esModule: true, default: () => null };
const PRODUCTS = ['Zoom', 'Acens', 'Cloud 101', 'Google Workspace'] as const;
function loadUi(react: typeof React | object = React) {
  const cache = new Map<string, any>();
  function load(file: string): any {
    const absolute = path.resolve(root, file);
    assert.ok(!absolute.includes('/lib/rentabilidad/report'), 'El DTO se importa sólo como tipo; no cargar backend');
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const code = ts.transpileModule(readFileSync(absolute, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports,
      require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: 'SYNTHETIC_FIXTURE_FONT' };
        if (['./Desglose', './PersonalLibro', './ReglasImputacion', './EscenarioPlantilla', './DraxtonGrupo'].includes(name)) return empty;
        if (name === './Editors') return { AlertAction: () => null, ExternalCostsEditor: () => null, RulesEditor: () => null };
        if (name === './Legacy') return { Comparison: () => null, SystemState: () => null };
        const candidate = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const target = ['.tsx', '.ts'].map(extension => candidate + extension).find(existsSync);
          assert.ok(target, `Import local ${name}`); return load(target!);
        }
        throw new Error(`Import runtime no autorizado: ${name}`);
      },
      fetch: () => { throw new Error('HTTP real prohibido en SYNTHETIC_FIXTURE_ONLY'); },
      URLSearchParams, AbortController, setTimeout, clearTimeout,
      window: { location: { hash: '', pathname: '/admin/rentabilidad', search: '' }, addEventListener() {}, removeEventListener() {}, history: { replaceState() {} } },
    }, { filename: absolute });
    return module.exports;
  }
  return { blocks: load('app/admin/rentabilidad/BloquesNegocio.tsx'), client: load('app/admin/rentabilidad/RentabilidadClient.tsx') };
}
const ui = loadUi();
function leg(overrides: Partial<PublicServiceLeg> = {}): PublicServiceLeg {
  return { sourceKey: 'facturas:SYNTHETIC_PUBLIC_DOC:linea:0', amountCents: '120000', amountInMonthCents: '10000', state: 'REAL', reasons: [], invoiceDate: '2025-12-18T23:30:00+01:00', transferDate: '2026-01-02T12:34:56.789+02:00', collectionDate: null, paymentDate: null, window: { start: '2025-12-19', end: '2026-12-18', endInclusive: true, cycleMonths: 12, validated: true }, ...overrides };
}
function product(name: typeof PRODUCTS[number], overrides: Partial<PublicServiceProduct> = {}): PublicServiceProduct {
  return { product: name, incomeState: 'PENDIENTE', costState: 'PENDIENTE', incomePending: true, costPending: true, observedIncome: 1200, observedCost: null, knownIncome: null, knownCost: null, knownLegacyIncome: 777, knownLegacyCost: 888, knownLegacyEstimatedCost: 999, knownLegacyExcludedAnalyticIncome: 444, knownLegacyCostFragments: [], observedIncomeInInvoiceMonth: 1200, notes: [], ...overrides };
}
function devengo(): PublicServiceDevengo {
  return { policyId: 'STAGING_SERVICES_20261204', products: PRODUCTS.map(name => product(name)), operations: PRODUCTS.map(name => ({ operationKey: `SYNTHETIC_OPERATION_${name}`, product: name, canonical: true, income: leg(), cost: null })) };
}
function report(withBlocks = true): any {
  return { period: '2026-11', mode: 'real', ...(withBlocks ? { businessBlocks: { period: '2026-11', selected: { month: '2026-11', blocks: [], total: { income: 513, cost: 204, knownCost: 204, estimatedCost: 0, margin: 309, marginPct: 60.23, personal: 60, afterPersonal: 249, status: 'REAL' } }, months: [], ytd: null, documents: [] } } : {}), summary: { month: { income: 1000, cost: 408, margin: 592, marginPct: 59.2 }, ytd: { margin: 592 } }, products: [{ product: 'SYNTHETIC_LEGACY_CONTRAST', income: 1000, cost: 408, estimatedCost: 0, margin: 592, marginPct: 59.2 }], monthly: [], clients: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [{ id: 'SYNTHETIC_SNAPSHOT_UNCHANGED' }] };
}
const renderPanel = (data: PublicServiceDevengo) => renderToStaticMarkup(React.createElement(ui.blocks.ServiceDevengoPanel, { report: data, period: '2026-11' }));
const renderReport = (data: any) => renderToStaticMarkup(React.createElement(ui.client.default, { initialReport: data }));
const header = (html: string) => html.slice(0, html.indexOf('</header>'));
function serviceRow(html: string, name: typeof PRODUCTS[number]): string {
  const match = html.match(new RegExp(`<tr[^>]*data-service-product="${name}"[^>]*>[\\s\\S]*?<\\/tr>`));
  assert.ok(match, name); return match![0];
}
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}
function harness() {
  const states: any[] = [], refs: any[] = []; let si = 0, ri = 0;
  const react = { ...React,
    useState(initial: any) { const index = si++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial; return [states[index], (value: any) => { states[index] = typeof value === 'function' ? value(states[index]) : value; }]; },
    useRef(initial: any) { const index = ri++; return refs[index] ?? (refs[index] = { current: initial }); },
    useMemo(calculate: Function) { return calculate(); }, useEffect() {},
  };
  const modules = loadUi(react);
  return { modules, render(component: Function, props: any) { si = 0; ri = 0; return component(props); } };
}

test('SYNTHETIC: export named dentro de BloquesNegocio y sólo tipos públicos sin runtime backend', () => {
  assert.equal(typeof ui.blocks.ServiceDevengoPanel, 'function');
  for (const file of ['BloquesNegocio.tsx', 'RentabilidadClient.tsx']) {
    const source = readFileSync(path.join(root, 'app/admin/rentabilidad', file), 'utf8');
    assert.match(source, /import type \{[^}]*PublicServiceDevengo[^}]*\} from '@\/lib\/rentabilidad\/report'/);
  }
});

test('SYNTHETIC: cuatro servicios exactos incluso sin datos, ausencia pendiente no cero', () => {
  const html = renderPanel({ policyId: 'STAGING_SERVICES_20261204', products: [], operations: [] });
  assert.equal((html.match(/data-service-product=/g) ?? []).length, 4);
  for (const name of PRODUCTS) { assert.match(serviceRow(html, name), /Pendiente/); assert.doesNotMatch(serviceRow(html, name), /0,00 €|100 %/); }
  assert.match(html, /Ubunet \/ Microsoft y Binefar continúan pendientes fuera/);
  assert.match(html, /Sin operaciones para esta selección; evidencia pendiente/);
});

test('SYNTHETIC: originales acumulados no se interpretan ingreso mensual ni de 2026; no suma ni margen', () => {
  const data = devengo(); data.products[0] = product('Zoom', { observedIncome: 2468.91, observedCost: 987.65, knownIncome: 17.43, knownCost: 8.21 });
  const before = JSON.stringify(data), html = renderPanel(data), row = serviceRow(html, 'Zoom');
  for (const amount of ['2468,91 €', '987,65 €', '17,43 €', '8,21 €']) assert.ok(row.includes(amount), amount);
  assert.match(row, /subtotal conocido · incompleto/);
  assert.match(html, /no es ingreso de 2026 ni ingreso del mes/);
  assert.match(html, /no se suma al devengo, a los bloques ni a ningún total/);
  assert.doesNotMatch(html, /777,00 €|888,00 €|999,00 €|444,00 €|Margen %|9,22 €/);
  assert.equal(JSON.stringify(data), before);
});

test('SYNTHETIC: conocido cero legítimo distinto de desconocido; estados de ingreso y coste independientes', () => {
  const data = devengo(); data.operations = []; data.products[0] = product('Zoom', { knownIncome: 0, knownCost: null, incomeState: 'REAL', incomePending: false });
  const row = serviceRow(renderPanel(data), 'Zoom');
  assert.equal((row.match(/>0,00 €</g) ?? []).length, 1);
  assert.match(row, /Real · según fuente, no cierre/); assert.match(row, /Pendiente · falta acreditar/);
  assert.match(row, /<td class="n">pendiente<\/td>/);
});

test('SYNTHETIC: resumen rechaza null, coerciones y euros fuera del adaptador seguro', () => {
  for (const value of [null, undefined, NaN, Infinity, -Infinity, '0', false, '', 1e20]) {
    const data: any = devengo(); data.operations = []; data.products[0] = product('Zoom', { observedIncome: null });
    data.products[0].knownIncome = value;
    const row = serviceRow(renderPanel(data), 'Zoom'); assert.doesNotMatch(row, /0,00 €|NaN|Infinity|100000000000/); assert.match(row, /pendiente/);
  }
  const data = devengo(); data.operations = []; data.products[0] = product('Zoom', { knownIncome: 1.005, knownCost: -1.005 });
  const row = serviceRow(renderPanel(data), 'Zoom'); assert.match(row, /1,01 €/); assert.match(row, /−1,01 €/);
});

test('SYNTHETIC: céntimos de operaciones exactos, incluso fuera del adaptador numérico, nunca null=0', () => {
  const money = ui.blocks.serviceMoneyCents;
  assert.equal(money('900719925474099199'), '9.007.199.254.740.991,99 €');
  assert.equal(money('-12345'), '−123,45 €'); assert.equal(money('0001'), '0,01 €'); assert.equal(money('0'), '0,00 €');
  for (const value of [null, undefined, 0, false, {}, '', '1.2', '1e3', '+1', ' 1', 'NaN']) assert.equal(money(value), 'pendiente');
  const data = devengo(); data.operations = [{ ...data.operations[0], income: leg({ amountCents: '900719925474099199', amountInMonthCents: null }) }];
  assert.match(renderPanel(data), /9\.007\.199\.254\.740\.991,99 €/);
});

test('SYNTHETIC: anual conserva fechas reales, ventana y cruce de ejercicio sin inventar ni transformar', () => {
  const data = devengo(), invoice = '2025-12-18T23:30:00+01:00', transfer = '2026-01-02T12:34:56.789+02:00', collection = ' 2026-01-03T01:02:03Z ', payment = '2026-01-04';
  data.operations = [{ ...data.operations[0], income: leg({ invoiceDate: invoice, transferDate: transfer, collectionDate: collection, paymentDate: payment }) }];
  const before = JSON.stringify(data), html = renderPanel(data);
  for (const date of [invoice, transfer, collection, payment, '2025-12-19', '2026-12-18']) assert.ok(html.includes(date), date);
  for (const label of ['Fecha de factura', 'Fecha de transferencia', 'Fecha de cobro', 'Fecha de pago']) assert.ok(html.includes(label), label);
  assert.match(html, /12 meses de servicio sólo con el periodo real acreditado/); assert.match(html, /coste Westelco requiere su propia evidencia/);
  assert.match(html, /no inventarlas|sin inventarlas/); assert.equal(JSON.stringify(data), before);
});

test('SYNTHETIC: ventana no validada es pendiente de acreditar y no habilita devengo aunque traiga cero', () => {
  const data = devengo(); data.operations = [{ ...data.operations[0], income: leg({ amountInMonthCents: '0', window: { start: '2026-02-17', end: '2027-02-16', validated: false, cycleMonths: 12, endInclusive: null } }) }];
  const html = renderPanel(data);
  assert.match(html, /2026-02-17 → 2027-02-16 · pendiente de acreditar/);
  assert.match(html, /Último día de ventana<\/dt><dd>pendiente de acreditar/);
  assert.match(html, /Devengado en el mes · no sumable desde este detalle<\/dt><dd>pendiente/);
  assert.doesNotMatch(html, /<dd>0,00 €/);
});

test('SYNTHETIC: conflicto legible y referencia/estimado nunca cerrados; motivos sólo traducidos allowlist', () => {
  const data = devengo(); data.products[0] = product('Zoom', { incomeState: 'CONFLICTO', costState: 'ESTIMADO' });
  data.operations = [{ ...data.operations[0], income: leg({ state: 'CONFLICTO', reasons: ['DETALLE_NO_CUADRA', 'PERIODO_NO_ACREDITADO', 'PRIVATE_FREE_REASON_DO_NOT_RENDER'], amountInMonthCents: '55555' }), cost: leg({ state: 'REFERENCIA', amountInMonthCents: '55555' }) }];
  const html = renderPanel(data);
  assert.match(html, /Conflicto · pendiente de resolver/); assert.match(html, /Estimado · incompleto, no real/); assert.match(html, /Referencia · no operativa/);
  assert.match(html, /Detalle e importe no conciliados/); assert.match(html, /Periodo pendiente de acreditar/);
  assert.doesNotMatch(html, /PRIVATE_FREE_REASON|DETALLE_NO_CUADRA|555,55 €|>Cerrado</);
});

test('SYNTHETIC: Acens mensual corrige Panda sin /12; Cloud/Google ventana documental independiente', () => {
  const data = devengo(); data.products[1] = product('Acens', { knownIncome: 120, knownCost: 48 });
  data.operations = [{ ...data.operations[1], income: leg({ amountCents: '12000', amountInMonthCents: '12000', invoiceDate: '2026-11-18', window: { start: '2026-11-01', end: '2026-11-30', validated: true, endInclusive: true, cycleMonths: 1 } }) }];
  const html = renderPanel(data), row = serviceRow(html, 'Acens');
  assert.match(row, /120,00 €/); assert.match(row, /48,00 €/); assert.doesNotMatch(row, /10,00 €|4,00 €/);
  assert.match(html, /Acens: facturación mensual; corrige el criterio anual anterior de Panda/);
  assert.match(html, /No se divide entre 12 ni se rellenan meses/);
  assert.match(html, /Cloud 101: ingreso y coste se devengan sólo en su propia ventana documental acreditada/);
  assert.match(html, /Google Workspace: ingreso y coste requieren su propia ventana documental acreditada/);
});

test('SYNTHETIC: allowlist sin leaks de nombres, nóminas, OCR, conceptos raw, dumps ni href inventado', () => {
  const data: any = devengo();
  data.employees = [{ name: 'PRIVATE_EMPLOYEE_NAME' }]; data.payroll = 'PRIVATE_PAYROLL'; data.ocr = 'PRIVATE_OCR';
  data.products[0].notes = ['PRIVATE_NOTE', 'PRIVATE_EMPLOYEE_NAME'];
  data.products[0].knownLegacyCostFragments = [{ source: 'PRIVATE_FRAGMENT', sourceId: 'PRIVATE_ID', amount: 6666, status: 'PRIVATE_STATUS' }];
  for (const operation of data.operations) {
    operation.operationKey = 'PRIVATE_OPERATION_KEY'; operation.excludedReason = 'PRIVATE_EXCLUSION'; operation.overlap = 'PRIVATE_OVERLAP';
    operation.concept = 'PRIVATE_RAW_CONCEPT'; operation.employeeName = 'PRIVATE_EMPLOYEE_NAME';
    operation.income.ocr = 'PRIVATE_OCR'; operation.income.notes = ['PRIVATE_LEG_NOTE'];
    operation.income.reasons = ['PRIVATE_REASON']; operation.income.sourceHref = '/invented/private-source';
  }
  data.operations.push({ product: 'Ubunet', canonical: true, income: leg({ sourceKey: 'PRIVATE_OUTSIDE_PRODUCT' }), cost: null });
  data.products.push({ product: 'Microsoft', knownIncome: 9999, notes: ['PRIVATE_OUTSIDE_NOTE'] });
  const before = JSON.stringify(data), html = renderPanel(data);
  assert.doesNotMatch(html, /PRIVATE_|employeeName|payroll|knownLegacyCostFragments|PRIVATE_RAW|<a\b|href=|6666,00 €|9999,00 €/);
  assert.match(html, /Referencia técnica de fuente<\/summary><dl><dt>sourceKey/);
  assert.match(html, /facturas:SYNTHETIC_PUBLIC_DOC:linea:0/);
  assert.doesNotMatch(html.slice(0, html.indexOf('<details')), /SYNTHETIC_PUBLIC_DOC|sourceKey/);
  assert.equal(JSON.stringify(data), before);
});

test('SYNTHETIC: filtro por producto funciona en el componente real y rechaza valores fuera de allowlist', () => {
  const data = devengo(), h = harness(), props = { report: data, period: '2026-11' };
  const render = () => h.render(h.modules.blocks.ServiceDevengoPanel, props);
  const operations = (tree: unknown) => nodes(tree).filter(node => node.props['data-service-operation']);
  const filter = (tree: unknown) => nodes(tree).find(node => node.props['aria-label'] === 'Filtrar operaciones de devengo por producto')!;
  let tree = render(); assert.equal(operations(tree).length, 4);
  filter(tree).props.onChange({ target: { value: 'Acens' } }); tree = render();
  assert.equal(operations(tree).length, 1); assert.equal(operations(tree)[0].props['data-service-operation'], 'Acens');
  filter(tree).props.onChange({ target: { value: 'Google Workspace' } }); tree = render();
  assert.equal(operations(tree).length, 1); assert.equal(operations(tree)[0].props['data-service-operation'], 'Google Workspace');
  filter(tree).props.onChange({ target: { value: 'Microsoft' } }); tree = render(); assert.equal(operations(tree).length, 4);
  data.operations = []; tree = render(); assert.match(renderToStaticMarkup(tree), /Sin operaciones/);
});

test('SYNTHETIC: patas ausentes/candidatas no generan ingreso cero ni devengo canónico adicional', () => {
  const data = devengo(); data.operations = [{ ...data.operations[0], canonical: false, income: leg({ amountInMonthCents: '99999', collectionDate: null, transferDate: null, paymentDate: null }), cost: null, overlap: 'UNKNOWN' }];
  const html = renderPanel(data);
  assert.match(html, /candidata excluida, no sumable/); assert.match(html, /Solapamiento pendiente de conciliar/);
  assert.doesNotMatch(html, /999,99 €|<dd>0,00 €/);
  for (const label of ['Fecha de transferencia', 'Fecha de cobro', 'Fecha de pago']) assert.ok(html.includes(`${label}</dt><dd>pendiente</dd>`));
});

test('SYNTHETIC: integración sólo resumen + real + bloques + devengo; no aparece en otras vistas', () => {
  const data = report(); data.serviceDevengo = devengo();
  assert.match(renderReport(data), /aria-label="Devengo de cuatro servicios"/);
  for (const absent of [null, [], undefined]) { const candidate = { ...data, serviceDevengo: absent }; assert.doesNotMatch(renderReport(candidate), /aria-label="Devengo de cuatro servicios"/); }
  assert.doesNotMatch(renderReport({ ...data, mode: 'contratado' }), /aria-label="Devengo de cuatro servicios"/);
  assert.doesNotMatch(renderReport({ ...data, businessBlocks: null }), /aria-label="Devengo de cuatro servicios"/);
  const h = harness(), props = { initialReport: data }; let tree = h.render(h.modules.client.default, props);
  const panel = nodes(tree).find(node => node.type === h.modules.blocks.ServiceDevengoPanel)!;
  assert.equal(panel.props.report, data.serviceDevengo); assert.equal(panel.props.period, data.period);
  for (const view of ['productos', 'clientes', 'meses', 'alertas', 'excel', 'imputaciones', 'draxton']) {
    tree = h.render(h.modules.client.default, props);
    const tabs = nodes(tree).find(node => node.props.tabs)?.props.tabs;
    const link = nodes(tabs).find(node => node.props.href === `#${view}`)!;
    link.props.onClick({ preventDefault() {} }); tree = h.render(h.modules.client.default, props);
    assert.ok(!nodes(tree).some(node => node.type === h.modules.blocks.ServiceDevengoPanel), view);
  }
});

test('SYNTHETIC: legacy/contratado idénticos y totales nuevos sin cambio ni suma de originales', () => {
  for (const contracted of [false, true]) {
    const data = report(false); if (contracted) data.mode = 'contratado';
    const baseline = renderReport(data); data.serviceDevengo = devengo(); const before = JSON.stringify(data);
    assert.equal(renderReport(data), baseline); assert.equal(JSON.stringify(data), before);
  }
  const contracted = { ...report(), mode: 'contratado' }, baseline = renderReport(contracted);
  assert.equal(renderReport({ ...contracted, serviceDevengo: devengo() }), baseline);
  const data = report(), baselineHeader = header(renderReport(data)); data.serviceDevengo = devengo();
  const before = JSON.stringify(data), html = renderReport(data);
  assert.equal(header(html), baselineHeader); assert.match(baselineHeader, /513,00 €|309,00 €|249,00 €/);
  assert.equal(JSON.stringify(data), before); assert.equal(data.snapshots[0].id, 'SYNTHETIC_SNAPSHOT_UNCHANGED');
  assert.match(html, /SYNTHETIC_LEGACY_CONTRAST/);
});
