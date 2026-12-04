import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

// SYNTHETIC_FIXTURE_ONLY. SSR y hooks/harness con fetch inyectado EN MEMORIA.
// Sin HTTP real, DB, sesiones, navegador, capturas o guardado de ejemplos.
const file = path.resolve(__dirname, '../app/admin/rentabilidad/MayoristaEditor.tsx');
const source = readFileSync(file, 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const saleId = 'factura:123', hash = 'a'.repeat(64);
const invoice = (extra: Record<string, unknown> = {}) => ({ saleId, number: 'SYNTHETIC_INV_123', series: 'OTRA26', date: '2026-11-03', baseCents: 10000, idCliente: 1969, clientName: 'SYNTHETIC_FIXTURE_ONLY', nativeId: 123, issuedId: null, identityConflict: false, editable: true, quarantineReason: null, automaticMayorista: true, ...extra });
const override = (extra: Record<string, unknown> = {}) => ({ saleId, mode: 'ON', manualCost: { supplier: 'ARROW', amountCents: 0, date: '2026-11-02', evidence: 'SYNTHETIC_FIXTURE_ONLY evidencia' }, reason: 'SYNTHETIC_FIXTURE_ONLY motivo', version: 1, hash, recordedAt: '2026-11-03T10:00:00Z', actorId: 999, actorLabel: 'Víctor', ...extra });
const detail = (extra: Record<string, unknown> = {}) => ({ invoice: invoice(), current: null, history: [], hasMore: false, ...extra });
const form = (extra: Record<string, unknown> = {}) => ({ mode: 'AUTO', manual: false, supplier: '', amount: '', date: '', evidence: '', reason: 'SYNTHETIC_FIXTURE_ONLY revisión', ...extra });
const manualForm = (extra: Record<string, unknown> = {}) => form({ mode: 'ON', manual: true, supplier: 'ARROW', amount: '92,00', date: '2026-11-02', evidence: 'SYNTHETIC_FIXTURE_ONLY evidencia', ...extra });
const response = (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return data; } });
function load(react: object = React, fetch: any = () => { throw new Error('HTTP real PROHIBIDO'); }, reload: () => void = () => {}) {
  const module = { exports: {} as any };
  vm.runInNewContext(code, { module, exports: module.exports, require(name: string) { if (name === 'react') return react; if (name === 'react/jsx-runtime') return jsxRuntime; throw new Error(`Import runtime inesperado: ${name}`); }, fetch, URLSearchParams, AbortController, window: { location: { reload } } }, { filename: file });
  return module.exports;
}
const ui = load();
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}
const byLabel = (tree: unknown, label: string) => { const element = nodes(tree).find(node => node.props['aria-label'] === label); assert.ok(element, label); return element!; };
const button = (tree: unknown, label: string) => { const element = nodes(tree).find(node => node.type === 'button' && node.props.children === label); assert.ok(element, label); return element!; };
const text = (tree: unknown): string => (Array.isArray(tree) ? tree.map(text).join(' ') : React.isValidElement<{ children?: unknown }>(tree) ? text(tree.props.children) : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '').replace(/\s+/g, ' ');
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
function harness(options: { data?: any; catalog?: any[]; getStatus?: number; saveStatus?: number; invalidCatalog?: boolean; initialSaleId?: string; } = {}) {
  const states: any[] = [], refs: any[] = [], effects: { deps?: any[]; cleanup?: () => void }[] = [], pending: (() => void)[] = [], calls: { url: string; init: any }[] = [];
  let si = 0, ri = 0, ei = 0, saved = 0, reloads = 0, closes = 0;
  let data = options.data ?? detail(), getStatus = options.getStatus ?? 200, saveStatus = options.saveStatus ?? 200;
  const react = { ...React,
    useState(initial: any) { const index = si++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial; return [states[index], (next: any) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }]; },
    useRef(initial: any) { const index = ri++; return refs[index] ?? (refs[index] = { current: initial }); },
    useEffect(effect: () => (() => void) | undefined, deps?: any[]) { const index = ei++, old = effects[index]; if (!old || !deps || deps.some((dep, i) => dep !== old.deps?.[i])) { effects[index] = { deps }; pending.push(() => { old?.cleanup?.(); effects[index].cleanup = effect(); }); } },
  };
  const modules = load(react, async (url: string, init: any) => {
    calls.push({ url, init });
    if (init.method === 'POST') return response({ ok: true, privateMarker: 'SYNTHETIC_PRIVATE_POST' }, saveStatus);
    const params = new URL(url, 'https://synthetic.invalid').searchParams;
    if (params.has('saleId')) return response(data, getStatus);
    return response(options.invalidCatalog ? { invoices: {}, hasMore: false, page: 0 } : { invoices: options.catalog ?? [invoice()], hasMore: Number(params.get('page')) === 0, page: Number(params.get('page')) });
  }, () => { reloads++; });
  const props = { year: '2026', initialSaleId: options.initialSaleId, onSaved() { saved++; }, onClose() { closes++; } };
  function render() { si = 0; ri = 0; ei = 0; const tree = modules.default(props); for (const effect of pending.splice(0)) effect(); return tree; }
  return { modules, calls, render, setData(next: any) { data = next; }, setGetStatus(status: number) { getStatus = status; }, setSaveStatus(status: number) { saveStatus = status; }, saved: () => saved, reloads: () => reloads, closes: () => closes, unmount() { for (const effect of effects) effect.cleanup?.(); } };
}
async function loaded(options: Parameters<typeof harness>[0] = {}) { const h = harness({ ...options, initialSaleId: saleId }); h.render(); await tick(); return h; }
function edit(h: ReturnType<typeof harness>, label: string, value: string | boolean) { const tree = h.render(); byLabel(tree, label).props.onChange({ target: typeof value === 'boolean' ? { checked: value } : { value } }); }
function review(h: ReturnType<typeof harness>) { byLabel(h.render(), 'Preparar revisión MAYORISTA').props.onSubmit({ preventDefault() {} }); return h.render(); }

test('SYNTHETIC: SSR accesible, catálogo anual general, sin HTTP/escritura ni campo actor libre', () => {
  const html = renderToStaticMarkup(React.createElement(ui.default, { year: '2026', onClose() {} }));
  for (const expected of ['Revisar Mayoristas · Víctor', 'catálogo anual', 'cualquier factura, no sólo INST', 'ESTIMADO', '92% BASE', 'margen 8%', 'idCliente 1969, 1851 y 1967', 'servidor', 'AUTO', 'ON', 'OFF']) assert.ok(html.toLocaleLowerCase('es').includes(expected.toLocaleLowerCase('es')), expected);
  assert.match(html, /tabindex="-1"/); assert.doesNotMatch(html, /<img|<style|next\/navigation|name="actor|name="recorded/);
  assert.doesNotMatch(source, /parseFloat\s*\(|Number\([^)]*amount[^)]*\)\s*\*\s*100|router\.refresh|prompt\(|localStorage/);
});

test('SYNTHETIC: IDs nativos estrictos, sin resolución por nombres', () => {
  for (const id of ['factura:1', 'factura:2147483647', 'emitida:12345678-1234-1234-abcd-123456789abc']) assert.equal(ui.isMayoristaSaleId(id), true, id);
  for (const id of ['factura:0', 'factura:01', 'factura:2147483648', 'factura:1.0', '123', 'factura:123 ', 'emitida:abc', 'Arrow', null, {}, 123]) assert.equal(ui.isMayoristaSaleId(id), false, String(id));
});

test('SYNTHETIC: decimal exacto a cents; desconocido no cero, sin redondear ni exponenciales', () => {
  for (const [amount, cents] of [['1.01', 101], ['0.29', 29], ['92,00', 9200], ['0', 0], ['-0,01', -1], ['90071992547409.91', Number.MAX_SAFE_INTEGER], ['-90071992547409.91', -Number.MAX_SAFE_INTEGER]]) assert.equal(ui.mayoristaDecimalCents(amount), cents);
  for (const value of ['', ' ', ' 1.00', '1.00 ', '1,000.00', '1.000,00', '1.234', '1e3', '.25', '+2', '2.', 'NaN', 'Infinity', '90071992547409.92', null, undefined, 0, false]) assert.equal(ui.mayoristaDecimalCents(value), null, String(value));
  for (const value of [null, undefined, NaN, Infinity, '0', false]) assert.equal(ui.mayoristaMoney(value), 'pendiente');
  assert.equal(ui.mayoristaMoney(0), '0,00 €'); assert.equal(ui.mayoristaMoney(-1), '-0,01 €');
});

test('SYNTHETIC: validación fecha, proveedor, signo, motivo, evidencia, modo y hash antes de preparar', () => {
  const data = ui.readMayoristaDetail(detail(), saleId), today = '2026-11-20';
  for (const date of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-11-00', '2026-11-32', '2026-11-21', '2026-1-1', '2026-11-02T00:00:00Z']) assert.throws(() => ui.prepareMayoristaSave(data, manualForm({ date }), today), /fecha/);
  assert.equal(ui.isMayoristaDate('2024-02-29'), true);
  for (const supplier of ['Otra', 'Arrow', '__proto__', '', null]) assert.throws(() => ui.prepareMayoristaSave(data, manualForm({ supplier }), today), /IPS Norte/);
  for (const amount of ['1.001', 'NaN', '1e2', '', '-1.00']) assert.throws(() => ui.prepareMayoristaSave(data, manualForm({ amount }), today));
  for (const extra of [{ reason: '' }, { reason: 'x'.repeat(2001) }, { evidence: ' ' }, { evidence: 'x'.repeat(4001) }, { mode: 'BAD' }, { mode: 'OFF' }]) assert.throws(() => ui.prepareMayoristaSave(data, manualForm(extra), today));
  assert.throws(() => ui.prepareMayoristaSave({ ...data, invoice: { ...data.invoice, baseCents: null } }, form(), today), /BASE pendiente/);
  assert.throws(() => ui.prepareMayoristaSave({ ...data, invoice: { ...data.invoice, editable: false } }, form(), today));
  assert.throws(() => ui.prepareMayoristaSave({ ...data, current: override({ hash: 'BAD' }) }, form(), today), /hash/);
  const credit = { ...data, invoice: { ...data.invoice, baseCents: -10000 } }; assert.equal(ui.prepareMayoristaSave(credit, manualForm({ amount: '-92.00' }), today).manualCost.amountCents, -9200);
});

test('SYNTHETIC: allowlist scalar, cero manual preservado y null explícito restaura estimación sin borrar historial', () => {
  const raw = detail({ current: override({ salary: 'SYNTHETIC_PRIVATE_CURRENT' }), history: [override({ employeeId: 'SYNTHETIC_PRIVATE_HISTORY' })], employees: ['SYNTHETIC_PRIVATE_EMPLOYEES'], invoice: invoice({ payroll: { value: 'SYNTHETIC_PRIVATE_INVOICE' } }) });
  const data = ui.readMayoristaDetail(raw, saleId), hydrated = ui.mayoristaFormFromDetail(data);
  assert.equal(hydrated.manual, true); assert.equal(hydrated.amount, '0.00');
  const zero = ui.prepareMayoristaSave(data, { ...hydrated, reason: 'SYNTHETIC_FIXTURE_ONLY nuevo', actorId: 7, actorLabel: 'Intruso', recordedAt: '2020-01-01', employeeId: 'SYNTHETIC_PRIVATE' }, '2026-11-20');
  assert.equal(zero.manualCost.amountCents, 0); assert.equal(zero.expectedVersion, 1); assert.equal(zero.expectedHash, hash);
  assert.deepEqual(Object.keys(zero).sort(), ['action', 'saleId', 'mode', 'manualCost', 'reason', 'expectedVersion', 'expectedHash'].sort());
  assert.deepEqual(Object.keys(zero.manualCost).sort(), ['supplier', 'amountCents', 'date', 'evidence'].sort());
  const reset = ui.prepareMayoristaSave(data, { ...hydrated, manual: false, supplier: 'invalid', amount: 'bad', date: 'bad', reason: 'SYNTHETIC_FIXTURE_ONLY restaura' });
  assert.equal(reset.manualCost, null); assert.equal(data.history.length, 1); assert.doesNotMatch(JSON.stringify(data) + JSON.stringify(zero), /SYNTHETIC_PRIVATE|salary|employeeId|payroll|recordedAt.*2020/);
  const newHead = ui.prepareMayoristaSave(ui.readMayoristaDetail(detail(), saleId), form()); assert.equal(newHead.expectedVersion, 0); assert.equal(newHead.expectedHash, null);
});

test('SYNTHETIC: lectura descarta objetos privados y rechaza factura cruzada/hash inválido', () => {
  for (const raw of [detail({ invoice: invoice({ saleId: 'factura:124' }) }), detail({ current: override({ hash: 'bad' }) }), detail({ current: override({ version: 0 }) }), detail({ current: override({ manualCost: { supplier: 'OTHER', amountCents: 10, date: '2026-11-01', evidence: 'x' } }) }), detail({ current: undefined }), detail({ history: {} }), detail({ invoice: invoice({ baseCents: '10000' }) })]) assert.throws(() => ui.readMayoristaDetail(raw, saleId));
});

test('SYNTHETIC: abrir y seleccionar sólo GET; catálogo incluye serie no INST y paginación base cero', async () => {
  const h = harness(); h.render(); await tick(); let tree = h.render();
  assert.equal(h.calls.length, 1); assert.match(h.calls[0].url, /view=mayorista&year=2026&q=&page=0/); assert.equal(h.calls[0].init.method, 'GET');
  assert.match(text(tree), /OTRA26/); button(tree, 'Revisar factura').props.onClick(); await tick(); tree = h.render();
  assert.equal(h.calls.length, 2); assert.match(h.calls[1].url, /saleId=factura%3A123/); assert.ok(h.calls.every(call => call.init.method === 'GET')); assert.equal(h.saved(), 0);
  assert.equal(byLabel(tree, 'Modo MAYORISTA').props.value, 'AUTO');
  edit(h, 'Modo MAYORISTA', 'ON'); assert.equal(h.calls.length, 2);
  button(h.render(), 'Siguiente').props.onClick(); await tick(); assert.match(h.calls[2].url, /page=1/); assert.equal(button(h.render(), 'Siguiente').props.disabled, true);
  edit(h, 'Buscar factura en catálogo anual', 'SYNTHETIC 123'); byLabel(h.render(), 'Buscar catálogo anual de facturas').props.onSubmit({ preventDefault() {} }); await tick(); assert.match(h.calls[3].url, /q=SYNTHETIC\+123&page=0/);
});

test('SYNTHETIC: GET 403 y catálogo inválido muestran error claro sin permitir POST', async () => {
  const h = await loaded({ getStatus: 403 }); const tree = h.render(); assert.match(text(tree), /Permiso denegado \(403\).*Sólo el owner activo, Víctor/); assert.ok(!nodes(tree).some(node => node.props['aria-label'] === 'Preparar revisión MAYORISTA')); assert.ok(h.calls.every(call => call.init.method === 'GET'));
  const malformed = harness({ invalidCatalog: true }); malformed.render(); await tick(); assert.match(text(malformed.render()), /Catálogo no verificable/); assert.equal(malformed.calls.length, 1);
});

test('SYNTHETIC: resumen explícito precede único POST, guardado pide Recargar bloques y no falsea refresh local', async () => {
  const h = await loaded(); edit(h, 'Modo MAYORISTA', 'ON'); edit(h, 'Motivo de la revisión MAYORISTA', 'SYNTHETIC_FIXTURE_ONLY decisión');
  let tree = review(h); const summary = byLabel(tree, 'Confirmar revisión MAYORISTA');
  for (const value of ['SYNTHETIC_INV_123', saleId, '100,00 €', 'ON', 'ESTIMADO', '92% BASE', 'margen 8%', 'Conciliación global pendiente']) assert.ok(text(summary).includes(value), value);
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 0);
  const confirm = button(tree, 'Confirmar y guardar nueva versión'); confirm.props.onClick(); confirm.props.onClick(); await tick(); tree = h.render();
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1); assert.equal(h.saved(), 1); assert.equal(h.reloads(), 0);
  const post = h.calls.find(call => call.init.method === 'POST')!; const payload = JSON.parse(post.init.body);
  assert.equal(post.url, '/api/admin/rentabilidad/rules'); assert.equal(payload.action, 'MAYORISTA_GUARDAR'); assert.equal(payload.manualCost, null); assert.equal(payload.expectedVersion, 0); assert.equal(payload.expectedHash, null);
  assert.doesNotMatch(post.init.body, /actor|recordedAt|employee|payroll|salary/);
  assert.match(text(tree), /todavía no se ha recargado/); button(tree, 'Recargar bloques').props.onClick(); assert.equal(h.reloads(), 1);
});

test('SYNTHETIC: MANUAL cero tiene resumen de BASE, fecha y proveedor; cambios invalidan confirmación', async () => {
  const h = await loaded({ data: detail({ current: override(), history: [override()] }) }); let tree = h.render();
  assert.equal(byLabel(tree, 'Usar coste manual real').props.checked, true); assert.equal(byLabel(tree, 'Importe BASE del coste manual').props.value, '0.00');
  tree = review(h); const summary = text(byLabel(tree, 'Confirmar revisión MAYORISTA'));
  for (const value of ['MANUAL (Víctor)', '0,00 € BASE sin IVA', 'Arrow', '2026-11-02', 'Versión esperada 1']) assert.ok(summary.includes(value), value);
  edit(h, 'Importe BASE del coste manual', '1.001'); tree = h.render(); assert.ok(!nodes(tree).some(node => node.props['aria-label'] === 'Confirmar revisión MAYORISTA')); tree = review(h); assert.match(text(tree), /Importe BASE inválido/); assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 0);
  edit(h, 'Usar coste manual real', false); tree = review(h); assert.match(text(byLabel(tree, 'Confirmar revisión MAYORISTA')), /ESTIMADO/);
  button(tree, 'Confirmar y guardar nueva versión').props.onClick(); await tick(); const payload = JSON.parse(h.calls.find(call => call.init.method === 'POST')!.init.body); assert.equal(payload.manualCost, null); assert.equal(payload.expectedHash, hash); assert.equal(payload.expectedVersion, 1);
});

test('SYNTHETIC: fecha/proveedor inválidos no confirman y cuarentena o BASE ausente no se edita', async () => {
  const h = await loaded(); edit(h, 'Usar coste manual real', true); edit(h, 'Motivo de la revisión MAYORISTA', 'SYNTHETIC motivo');
  edit(h, 'Importe BASE del coste manual', '92'); edit(h, 'Evidencia del coste real', 'SYNTHETIC evidencia'); edit(h, 'Fecha del coste real', '2026-02-30'); let tree = review(h); assert.match(text(tree), /Selecciona IPS Norte/);
  edit(h, 'Proveedor del coste real', 'ARROW'); tree = review(h); assert.match(text(tree), /fecha real válida/); assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 0);
  for (const extra of [{ baseCents: null }, { editable: false, quarantineReason: 'SYNTHETIC_QUARANTINE' }, { identityConflict: true }]) {
    const blocked = await loaded({ data: detail({ invoice: invoice(extra) }) }); tree = review(blocked); assert.match(text(tree), /cuarentena o BASE pendiente/); assert.ok(!nodes(tree).some(node => node.props['aria-label'] === 'Confirmar revisión MAYORISTA')); assert.ok(blocked.calls.every(call => call.init.method === 'GET'));
  }
});

test('SYNTHETIC: 409 no reintenta ni conserva confirmación; exige GET nuevo y revisión otra vez', async () => {
  const h = await loaded({ saveStatus: 409, data: detail({ current: override({ manualCost: null }), history: [override()] }) });
  let tree = review(h); button(tree, 'Confirmar y guardar nueva versión').props.onClick(); await tick(); tree = h.render();
  assert.match(text(tree), /Conflicto.*409.*Recarga.*no se reintentará/); assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1); assert.equal(h.saved(), 0);
  assert.ok(!nodes(tree).some(node => node.props['aria-label'] === 'Confirmar revisión MAYORISTA'));
  tree = review(h); assert.ok(!nodes(tree).some(node => node.props['aria-label'] === 'Confirmar revisión MAYORISTA')); await tick(); assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1);
  h.setData(detail({ current: override({ version: 2, hash: 'b'.repeat(64), manualCost: null }), history: [override()] })); h.setSaveStatus(200);
  button(tree, 'Recargar factura e historial').props.onClick(); await tick(); tree = h.render(); assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1);
  tree = review(h); assert.match(text(byLabel(tree, 'Confirmar revisión MAYORISTA')), /Versión esperada 2/); button(tree, 'Confirmar y guardar nueva versión').props.onClick(); await tick();
  const posts = h.calls.filter(call => call.init.method === 'POST'); assert.equal(posts.length, 2); assert.equal(JSON.parse(posts[1].init.body).expectedHash, 'b'.repeat(64)); assert.equal(h.saved(), 1);
});

test('SYNTHETIC: POST 403 no reintenta y actor/fecha/historial libres nunca se envían', async () => {
  const h = await loaded({ saveStatus: 403, data: detail({ current: override({ manualCost: null }), history: [override({ privateSalary: 'SYNTHETIC_PRIVATE_SALARY' })], employees: ['SYNTHETIC_PRIVATE_EMPLOYEE'] }) });
  const tree = review(h); button(tree, 'Confirmar y guardar nueva versión').props.onClick(); await tick(); assert.match(text(h.render()), /Permiso denegado \(403\)/); assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1); assert.equal(h.saved(), 0); assert.doesNotMatch(text(h.render()), /SYNTHETIC_PRIVATE/);
});
