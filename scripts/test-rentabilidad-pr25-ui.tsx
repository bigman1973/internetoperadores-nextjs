import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { webcrypto, createHash } from 'node:crypto';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReconciliationResponse, ReconciliationLine } from '../lib/rentabilidad/reconciliation-types';
import * as reconciliationTypes from '../lib/rentabilidad/reconciliation-types';
const { reconciliationMutationSchema } = reconciliationTypes;

// This harness loads ONLY browser UI, kit and zod. All HTTP is explicit in-memory mock.
// No auth/session, Prisma, SQL, source readers, deployment or real network is permitted.
const ssrSiblings = new WeakSet<Function>();
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
const providers = ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] as const;
const H = 'a'.repeat(64), H2 = 'b'.repeat(64);
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
function fixture(): ReconciliationResponse[] {
  const contracts = [{ contractCode: '4744', clientCode: 'SYNTHETIC-C', clientName: 'SYNTHETIC CLIENT', provider: 'Datos101', product: 'Red propia', tariff: 'SYNTHETIC RED', description: '', startDate: '2026-01-01', endDate: null, activeMonths: months, sales: [{ month: '2026-11', amountCents: '2500' }] }, { contractCode: 'Z-1', clientCode: 'SYNTHETIC-Z', clientName: 'SYNTHETIC ZOOM', provider: 'Zoom', product: 'Zoom', tariff: 'ZOOM SYNTHETIC', description: '', startDate: null, endDate: null, activeMonths: months, sales: [{ month: '2026-11', amountCents: '1800' }, { month: '2026-10', amountCents: '1100' }] }];
  return providers.map(provider => ({ schema: 'PR25_RECONCILIATION_V1', provider, month: null, year: '2026', months, contracts, rules: [],
    nativeSales: provider === 'ZOOM' ? [{ id: 'SYNTHETIC-NATIVE', number: 'NATIVE-1', month: '2026-11', clientCode: 'SYNTHETIC-C', clientName: 'SYNTHETIC CLIENT', amountCents: '1800' }] : undefined,
    lines: [{ key: `${provider}-line`, provider, amountCents: '1001', month: '2026-11', invoiceDate: '2026-11-04', invoice: { table: 'facturas_recibidas', id: 'SYNTHETIC-ID', number: `SYNTHETIC-${provider}`, detailOrigin: 'native', index: 0 }, description: `SYNTHETIC ${provider} base exacta`, reference: `ref-${provider.toLowerCase()}`, domain: null, state: 'REAL', nativeState: 'VALIDADA', reasons: [], sourceHash: H, sourceVersion: 'v1', assignable: true, signature: { provider, reference: `ref-${provider.toLowerCase()}`, domain: null }, assignment: null }],
    alerts: [{ key: `${provider}-alert`, type: 'PRICE_BELOW_COST', provider, month: '2026-11', contractCode: '4744', amountCents: '-999', message: `SYNTHETIC ${provider} venta inferior a coste`, state: 'open', reason: null, version: 0, hash: null }],
    history: [{ id: `${provider}-history`, kind: 'assignment', key: `${provider}-line`, version: 1, hash: H, actorId: 3, createdAt: '2026-12-09T17:00:00.000Z', reason: 'SYNTHETIC decisión anterior', payload: { personalCost: 'DO_NOT_RENDER_PRIVATE_PAYLOAD', requestId: 'private' } }],
    googleCoverage: provider === 'GOOGLE_WORKSPACE' ? months.map(month => ({ month, invoiceIds: month === '2026-11' ? ['SYNTHETIC-ID'] : [], state: month === '2026-11' ? 'observed' : 'missing', explanation: 'SYNTHETIC cobertura no acreditada' })) : [],
    totals: { observedCents: '1001', assignedCents: '0', residualCents: '1001', unknownLines: 0 }, persistenceAvailable: true, notes: [],
  }));
}
function nodes(tree: any): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<any>(tree)) return [];
  if (typeof tree.type === 'function' && !ssrSiblings.has(tree.type)) return nodes((tree.type as any)(tree.props));
  return [tree, ...nodes(tree.props.children)];
}
function labelled(tree: any, label: string) { const node = nodes(tree).find(n => n.props['aria-label'] === label); assert.ok(node, label); return node; }
function text(tree: any): string { if (Array.isArray(tree)) return tree.map(text).join(''); if (React.isValidElement<any>(tree)) return text(tree.props.children); return tree == null ? '' : String(tree); }
function button(tree: any, label: string) { const node = nodes(tree).find(n => n.type === 'button' && text(n) === label); assert.ok(node, label); return node; }
function frozen<T>(value: T): T { if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); } return value; }
const tick = () => new Promise(resolve => setImmediate(resolve));
type Request = { url: string; init: RequestInit };
function harness(props: { canWrite: boolean; initialData?: ReconciliationResponse[]; initialMonth?: string }, handler?: (r: Request) => Promise<any>) {
  const cache = new Map<string, any>(), states: any[] = [], refs: any[] = [], effects: Array<() => any> = [], requests: Request[] = [];
  let index = 0, refIndex = 0, effectIndex = 0; const effectSeen = new Set<number>(), cleanup: Array<() => void> = [];
  const react = { ...React,
    useState(initial: any) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(initial: any) { const i = refIndex++; return refs[i] ?? (refs[i] = { current: initial }); },
    useMemo(fn: () => any) { return fn(); },
    useEffect(fn: () => any) { const i = effectIndex++; if (!effectSeen.has(i)) { effectSeen.add(i); effects.push(fn); } },
  };
  function load(file: string): any {
    const absolute = path.resolve(root, file); if (cache.has(absolute)) return cache.get(absolute).exports;
    assert.ok(['app/admin/rentabilidad/ReconciliationPanel.tsx', 'app/admin/rentabilidad/DerivedPublicationNotice.tsx',
      'app/admin/rentabilidad/InvoiceMissingPanel.tsx', 'components/io-ui/kit.tsx'].includes(path.relative(root, absolute)), `Forbidden UI dependency: ${absolute}`);
    const module = { exports: {} as any }; cache.set(absolute, module);
    const result = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { fileName: absolute, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    assert.equal(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, absolute);
    vm.runInNewContext(result.outputText, { module, exports: module.exports, URLSearchParams, AbortController, TextEncoder, Uint8Array, crypto: webcrypto, setTimeout, clearTimeout, console,
      fetch: async (url: string, init: RequestInit) => { const request = { url, init }; requests.push(request); if (!handler) throw Error('PR25_OFFLINE_NO_REAL_NETWORK'); return handler(request); },
      require(name: string) {
        if (name === 'react') return file === 'app/admin/rentabilidad/InvoiceMissingPanel.tsx' ? React : react;
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'zod') return native(name);
        if (name === '@/lib/rentabilidad/reconciliation-types') return reconciliationTypes;
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: '' };
        if (name === './DerivedPublicationNotice') return load('app/admin/rentabilidad/DerivedPublicationNotice.tsx');
        if (name === './InvoiceMissingPanel') return load('app/admin/rentabilidad/InvoiceMissingPanel.tsx');
        if (name === '@/lib/rentabilidad/derived-publication-status') return {};
        if (name === '@/components/io-ui/kit') return load('components/io-ui/kit.tsx');
        throw Error(`PR25_FORBIDDEN_IMPORT:${name}`);
      },
    }, { filename: absolute });
    // The real child is owned by React SSR, never the parent's synthetic hooks.
    if (file === 'app/admin/rentabilidad/InvoiceMissingPanel.tsx') ssrSiblings.add(module.exports.default);
    return module.exports;
  }
  const ui = load('app/admin/rentabilidad/ReconciliationPanel.tsx');
  const render = () => { index = 0; refIndex = 0; effectIndex = 0; return ui.default(props); };
  const result = { ui, requests, render, html: () => renderToStaticMarkup(render()),
    click(label: string) { const node = button(render(), label); assert.notEqual(node.props.disabled, true, label); return node.props.onClick?.(); },
    clickLabel(label: string) { const node = labelled(render(), label); assert.notEqual(node.props.disabled, true, label); return node.props.onClick?.(); },
    change(label: string, value: string) { const node = labelled(render(), label); return node.props.onChange({ target: { value } }); },
    checked(label: string, checked: boolean) { return labelled(render(), label).props.onChange({ target: { checked } }); },
    submit(label: string) { return labelled(render(), label).props.onSubmit({ preventDefault() {} }); },
    async effects() { render(); for (const fn of effects.splice(0)) { const returned = fn(); if (typeof returned === 'function') cleanup.push(returned); } await tick(); },
    unmount() { cleanup.forEach(fn => fn()); },
  };
  return result;
}
function ok(data: unknown) { return Promise.resolve({ ok: true, status: 200, json: async () => data }); }
function table(html: string, label: string) { const start = html.indexOf(`aria-label="${label}"`); assert.ok(start >= 0, label); return html.slice(start, html.indexOf('</table>', start)); }
function post(h: ReturnType<typeof harness>) { const request = h.requests.find(r => r.init.method === 'POST'); assert.ok(request); return JSON.parse(String(request.init.body)); }
function defaultHandler(data: ReconciliationResponse[], r: Request) { return r.init.method === 'POST' ? ok({ ok: true, idempotent: false, key: 'SYNTHETIC', version: 2, hash: H2, requiresRecalculation: true }) : ok(data.find(d => r.url.includes(`provider=${d.provider}`))); }
function edit(h: ReturnType<typeof harness>, kind: 'contract' | 'internal' | 'no_sale' = 'contract') { h.clickLabel('Revisar línea ZOOM-line'); h.change('Destino de asignación', kind); if (kind === 'contract') { h.change('Contrato cliente', '4744'); h.change('Venta Zoom nativa', 'SYNTHETIC-NATIVE'); } h.change('Motivo de decisión', 'SYNTHETIC decisión manual'); }

test('PR25 SSR offline: cuatro proveedores, 7 columnas, 12 meses, importes exactos y payload privado ausente', async () => {
  const data = frozen(fixture()), before = JSON.stringify(data), h = harness({ canWrite: false, initialData: data });
  const html = h.html(); await h.effects(); assert.equal(h.requests.length, 0);
  for (const label of ['Conciliación de proveedores', 'Zoom / WestTelco', 'Datos101 / Cloud101', 'Acens', 'Google Workspace', 'Red propia', 'id="alertas"', '40,04 €']) assert.ok(html.includes(label), label);
  for (const label of ['Líneas de conciliación de proveedores', 'Alertas económicas y resolución administrativa', 'Zoom ventas y compras doce meses', 'Historial versionado de conciliación']) assert.equal((table(html, label).match(/<th scope="col"/g) ?? []).length, 7, label);
  assert.equal((table(html, 'Zoom ventas y compras doce meses').match(/<tr>/g) ?? []).length, 13);
  assert.doesNotMatch(html, /DO_NOT_RENDER_PRIVATE_PAYLOAD|personalCost|Carga de factura Google/); assert.equal(JSON.stringify(data), before);
});

test('PR25 filtros proveedor, mes, estado y búsqueda son locales, sin HTTP ni mutación DTO', () => {
  const data = fixture(), before = JSON.stringify(data), h = harness({ canWrite: true, initialData: data });
  h.change('Proveedor', 'ACENS'); assert.doesNotMatch(table(h.html(), 'Líneas de conciliación de proveedores'), /SYNTHETIC-ZOOM/);
  h.change('Mes', '2026-10'); assert.match(table(h.html(), 'Líneas de conciliación de proveedores'), /No hay líneas/);
  h.change('Mes', 'ALL'); h.change('Buscar líneas y alertas', 'inexistente'); assert.match(table(h.html(), 'Líneas de conciliación de proveedores'), /No hay líneas/);
  h.change('Buscar líneas y alertas', ''); h.change('Estado de línea', 'ASSIGNED'); assert.match(table(h.html(), 'Líneas de conciliación de proveedores'), /No hay líneas/);
  assert.equal(h.requests.length, 0); assert.equal(JSON.stringify(data), before);
});

test('PR25 roles: solo lectura y persistencia ausente bloquean escrituras aunque se invoque submit', () => {
  for (const writable of [false, true]) {
    const data = fixture(); if (writable) data[0].persistenceAvailable = false;
    const h = harness({ canWrite: writable, initialData: data }); edit(h); h.submit('Decisión de conciliación');
    assert.equal(labelled(h.render(), 'Decisión de conciliación').props.children[0].props.disabled, true);
    assert.equal(h.requests.length, 0);
  }
});

test('PR25 motivo requerido y contrato 4744 permitido aunque sea Red propia; actor/time no salen del browser', async () => {
  const data = fixture(), h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r));
  h.clickLabel('Revisar línea ZOOM-line'); h.change('Destino de asignación', 'contract'); h.change('Contrato cliente', '4744'); h.change('Venta Zoom nativa', 'SYNTHETIC-NATIVE');
  assert.ok(nodes(labelled(h.render(), 'Contrato cliente')).some(n => n.type === 'option' && n.props.value === '4744'));
  h.submit('Decisión de conciliación'); assert.equal(h.requests.length, 0); assert.match(h.html(), /motivo/);
  h.change('Motivo de decisión', 'SYNTHETIC decisión válida'); h.submit('Decisión de conciliación'); await tick(); await tick();
  const body = post(h); assert.equal(body.target.contractCode, '4744'); assert.equal(body.sourceHash, H); assert.equal(body.expectedVersion, 0); assert.equal(body.expectedHash, null);
  for (const key of ['actorId', 'createdAt', 'amount', 'amountCents', 'invoiceDate']) assert.equal(key in body, false);
  assert.equal(reconciliationMutationSchema.safeParse(body).success, true); assert.equal(h.requests.filter(r => r.init.method === 'GET').length, 4); assert.match(h.html(), /guardada y lectura actualizada/);
  assert.match(h.html(), /Vuelve a cargar Rentabilidad para ver la decisión aplicada; no se reescriben las cachés ni las facturas\./);
});

test('PR25 destinos uso interno y sin venta envían contrato discriminado sin mutar factura', async () => {
  for (const kind of ['internal', 'no_sale'] as const) {
    const data = frozen(fixture()), before = JSON.stringify(data), h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r)); edit(h, kind); h.submit('Decisión de conciliación'); await tick();
    assert.deepEqual(post(h).target, { kind }); assert.equal(JSON.stringify(data), before);
  }
});

test('PR25 editar asignación usa versión/hash manual; override de regla empieza cabeza manual cero', async () => {
  for (const origin of ['manual', 'rule'] as const) {
    const data = fixture(); const line = data[0].lines[0]; line.assignment = { lineKey: line.key, sourceHash: H, sourceVersion: 'v1', amountCents: '1001', target: { kind: 'internal' }, origin, version: 7, hash: H2, stale: false };
    const h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r)); edit(h); h.submit('Decisión de conciliación'); await tick();
    assert.equal(post(h).expectedVersion, origin === 'manual' ? 7 : 0); assert.equal(post(h).expectedHash, origin === 'manual' ? H2 : null);
  }
});

test('PR25 repetición envía firma exacta, clave canónica y vigencia/version; ambigüedad no autoasigna', async () => {
  const data = fixture(), h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r)); edit(h, 'internal');
  h.change('Vigencia desde', '2026-12'); h.change('Vigencia hasta', '2027-02'); await h.click('Guardar regla de repetición'); await tick();
  const body = post(h); const signature = data[0].lines[0].signature!;
  const canonical = JSON.stringify({ domain: signature.domain, provider: signature.provider, reference: signature.reference });
  assert.equal(body.key, `rule:${createHash('sha256').update(canonical).digest('hex')}`); assert.equal(body.action, 'rule'); assert.equal(body.effectiveFrom, '2026-12'); assert.equal(body.effectiveTo, '2027-02'); assert.equal(body.expectedVersion, 0); assert.equal(reconciliationMutationSchema.safeParse(body).success, true);
  const noSig = fixture(); noSig[0].lines[0].signature = null; const blocked = harness({ canWrite: true, initialData: noSig }); edit(blocked); assert.equal(button(blocked.render(), 'Guardar regla de repetición').props.disabled, true);
});

test('PR25 alertas resolve/reopen requieren motivo y conservan estado económico incluso resueltas', async () => {
  for (const state of ['open', 'resolved'] as const) {
    const data = fixture(); data[0].alerts[0] = { ...data[0].alerts[0], state, reason: state === 'resolved' ? 'SYNTHETIC administrativo, no económico' : null, version: state === 'resolved' ? 2 : 0, hash: state === 'resolved' ? H2 : null };
    const h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r)); h.clickLabel('Revisar alerta ZOOM-alert'); h.change('Motivo de decisión', 'SYNTHETIC revisión económica'); h.submit('Decisión de conciliación'); await tick();
    assert.equal(post(h).action, state === 'open' ? 'resolve' : 'reopen'); assert.equal(post(h).alertKey, 'ZOOM-alert'); assert.match(h.html(), /venta inferior a coste/); assert.match(h.html(), /−9,99 €/); assert.match(h.html(), /problema económico/);
  }
});

test('PR25 busy lock evita doble POST, y guardado no recargado no se reintenta ni permite nueva escritura', async () => {
  const data = fixture(); let complete!: (value: any) => void;
  const h = harness({ canWrite: true, initialData: data }, r => r.init.method === 'POST' ? new Promise(resolve => { complete = resolve; }) : Promise.resolve({ ok: false, status: 503 }));
  edit(h); const submit = labelled(h.render(), 'Decisión de conciliación').props.onSubmit; submit({ preventDefault() {} }); submit({ preventDefault() {} });
  assert.equal(h.requests.length, 1); assert.equal(button(h.render(), 'Recargar lectura').props.disabled, true);
  complete({ ok: true, status: 200, json: async () => ({ ok: true, idempotent: false, key: 'SYNTHETIC', version: 2, hash: H2, requiresRecalculation: true }) }); await tick(); await tick();
  assert.match(h.html(), /Guardado no recargado/); assert.equal(h.requests.filter(r => r.init.method === 'POST').length, 1);
  edit(h); h.submit('Decisión de conciliación'); assert.equal(h.requests.filter(r => r.init.method === 'POST').length, 1);
});

test('PR25 conflicto 409 no tiene recarga ni retry automáticos', async () => {
  const data = fixture(), h = harness({ canWrite: true, initialData: data }, async () => ({ ok: false, status: 409 })); edit(h); h.submit('Decisión de conciliación'); await tick();
  assert.match(h.html(), /Conflicto de versión/); assert.equal(h.requests.length, 1); assert.equal(h.requests[0].init.method, 'POST');
});

test('PR25 lecturas privadas: no-store/same-origin, abort y secuencia descartan respuesta antigua', async () => {
  const batches: Array<Array<(value: any) => void>> = [[], []]; let calls = 0;
  const h = harness({ canWrite: false }, r => new Promise(resolve => { batches[Math.floor(calls++ / 4)].push(resolve); }));
  await h.effects(); assert.equal(h.requests.length, 4); const click = button(h.render(), 'Recargar lectura').props.onClick; click(); assert.equal(h.requests.length, 8);
  assert.equal(h.requests[0].init.signal?.aborted, true);
  const recent = fixture(); recent[0].lines[0].description = 'SYNTHETIC NEWER RESPONSE';
  batches[1].forEach((resolve, i) => resolve({ ok: true, status: 200, json: async () => recent[i] })); await tick();
  batches[0].forEach((resolve, i) => resolve({ ok: true, status: 200, json: async () => fixture()[i] })); await tick();
  assert.match(h.html(), /SYNTHETIC NEWER RESPONSE/);
  for (const request of h.requests) { assert.equal(request.init.cache, 'no-store'); assert.equal(request.init.credentials, 'same-origin'); assert.ok(request.init.signal); assert.match(request.url, /^\/api\/admin\/rentabilidad\/reconciliation\?provider=.+&year=2026$/); }
});

test('PR25 unmount cancela lecturas y escritura sin recarga posterior', async () => {
  let complete!: (value: any) => void; const data = fixture(), h = harness({ canWrite: true, initialData: data }, () => new Promise(resolve => { complete = resolve; })); await h.effects(); edit(h); h.submit('Decisión de conciliación'); h.unmount();
  assert.equal(h.requests[0].init.signal?.aborted, true); complete({ ok: true, status: 200, json: async () => ({ ok: true, version: 2, hash: H2 }) }); await tick(); assert.equal(h.requests.length, 1);
});

test('PR25 import JSON/CSV exacto con comillas y sin guardar, rechazo importes redondeados o campos extra', () => {
  const h = harness({ canWrite: true, initialData: fixture() }), ui = h.ui;
  const imported = ui.parseGoogleUpload('description;amount;reference;domain\r\n"SYNTHETIC; línea";10.01;ref;example.com\r\n"Abono ""exacto""";-0.01;;\r\n', 'invoice.csv');
  assert.equal(imported.lines[0].description, 'SYNTHETIC; línea'); assert.equal(imported.lines[1].amount, '-0.01'); assert.equal(ui.decimalCents('-0.01').toString(), '-1'); assert.equal(ui.centsLabel('900719925474099101'), '9.007.199.254.740.991,01 €');
  assert.throws(() => ui.parseGoogleUpload('{"lines":[{"description":"x","amount":10.01}]}', 'invoice.json'));
  assert.throws(() => ui.parseGoogleUpload('{"lines":[{"description":"x","amount":"10.001"}]}', 'invoice.json'));
  assert.throws(() => ui.parseGoogleUpload('{"lines":[],"actorId":3}', 'invoice.json'));
  assert.throws(() => ui.validateGoogleDraft({ amount: '10.00', lines: [{ amount: '10.01' }] })); assert.equal(h.requests.length, 0);
});

function fillGoogle(h: ReturnType<typeof harness>) {
  for (const [label, value] of [['Número factura', 'SYNTHETIC-GOOGLE-1'], ['Fecha factura', '2026-11-03'], ['Base factura sin IVA', '10.01'], ['Referencia documental', 'SYNTHETIC documento verificado'], ['Descripción Google línea 1', 'SYNTHETIC licencia'], ['Base sin IVA Google línea 1', '10.01'], ['Motivo de carga Google', 'SYNTHETIC factura contrastada']]) h.change(label, value);
}
test('PR25 Google requiere revisión y confirmación exacta; cambio invalida preview; solo guarda al submit explícito', async () => {
  const data = fixture(), h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r)); fillGoogle(h);
  h.submit('Carga de factura Google'); assert.equal(h.requests.length, 0); h.click('Revisar contenido antes de guardar'); assert.equal(h.requests.length, 0);
  assert.match(h.html(), /Contenido que se guardará/); assert.equal(button(h.render(), 'Guardar factura Google confirmada').props.disabled, true);
  h.checked('Confirmo contenido factura Google', true); h.change('Referencia documental', 'SYNTHETIC otro documento'); assert.doesNotMatch(h.html(), /Contenido que se guardará/);
  h.click('Revisar contenido antes de guardar'); h.checked('Confirmo contenido factura Google', true); h.submit('Carga de factura Google'); await tick();
  const body = post(h); assert.equal(body.action, 'manual_google'); assert.equal(body.amount, '10.01'); assert.equal(body.confirmed, true); assert.equal(body.lines[0].amount, '10.01'); assert.equal(reconciliationMutationSchema.safeParse(body).success, true);
});

test('PR25 Zoom nunca divide compra anual; sin factura no acredita cero, null no se formatea como cero', () => {
  const data = fixture(); data[0].lines[0].amountCents = '120000'; data[0].lines[0].assignment = { lineKey: 'ZOOM-line', sourceHash: H, sourceVersion: 'v1', amountCents: '120000', target: { kind: 'contract', contractCode: 'Z-1' }, origin: 'manual', version: 1, hash: H };
  data[1].lines[0].amountCents = null;
  const h = harness({ canWrite: false, initialData: data }); const html = h.html();
  assert.match(table(html, 'Zoom ventas y compras doce meses'), /1200,00 €/); assert.doesNotMatch(table(html, 'Zoom ventas y compras doce meses'), />100,00 €/); assert.match(html, /coste pendiente/); assert.match(table(html, 'Líneas de conciliación de proveedores'), />Pendiente<\/td>/);
});

test('PR25 CSS scoped sin min-width de escritorio, overflow oculto ni truncamiento y cliente sin node crypto', () => {
  const css = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/reconciliation.css'), 'utf8'), component = fs.readFileSync(path.join(root, 'app/admin/rentabilidad/ReconciliationPanel.tsx'), 'utf8');
  assert.match(css, /table-layout:fixed;width:100%;min-width:0/); assert.doesNotMatch(css, /overflow(?:-x)?:\s*(?:hidden|auto)|text-overflow|white-space:nowrap|min-width:\s*\d{2,}px/);
  assert.match(css, /:focus-visible/); assert.doesNotMatch(component, /from ['"](?:node:|@\/lib\/rentabilidad\/(?:store|auth|reconciliation)['"])/); assert.match(component, /import type .*reconciliation-types/); assert.doesNotMatch(component, /dangerouslySetInnerHTML|JSON\.stringify\(h\.payload/);
});

test('PR25 página usa requireRentabilidadPage, staging estricto y query 2026 antes de render, sin leer backend', async () => {
  const absolute = path.join(root, 'app/admin/rentabilidad/conciliacion/page.tsx');
  const source = fs.readFileSync(absolute, 'utf8'); assert.doesNotMatch(source, /getServerSession|prisma|fetch\(|getReconciliation/);
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  // Compile the exact pure guard declarations, not the auth/session/Prisma graph.
  // No handwritten permission double can accidentally grant owner or RO access.
  const declaration = (file: string, name: string) => {
    const ast = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
    const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    assert.ok(fn && ts.isFunctionDeclaration(fn), name); return fn.getText(ast);
  };
  const pureSource = [declaration('lib/area4/policy.ts', 'configuredArea4OwnerId'), declaration('lib/area4/policy.ts', 'isArea4Owner'), declaration('lib/rentabilidad/auth.ts', 'reconciliationWriteAccess')].join('\n');
  const guardOutput = ts.transpileModule(pureSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const guards = (env: Record<string, string | undefined>) => {
    const module = { exports: {} as any };
    vm.runInNewContext(guardOutput, { module, exports: module.exports, process: { env }, require(name: string) { throw Error(`FORBIDDEN_PURE_AUTH_IMPORT:${name}`); } });
    return module.exports;
  };
  const owner = { userId: 3, principal: { id: 3, activo: true, rol: 'SUPER_ADMIN' }, session: {} };
  const pure = guards({ AREA4_OWNER_USER_ID: '3' });
  assert.equal(pure.reconciliationWriteAccess(owner).canWrite, true);
  for (const auth of [
    { ...owner, session: { impersonation: { targetUserId: 9 } } },
    { ...owner, userId: 9 }, { ...owner, principal: { ...owner.principal, id: 9 } },
    { ...owner, principal: { ...owner.principal, activo: false } },
    { ...owner, principal: { ...owner.principal, rol: 'ADMIN' } },
  ]) { const access = pure.reconciliationWriteAccess(auth); assert.equal(access.canWrite, false); assert.equal(typeof access.reason, 'string'); }
  for (const env of [{}, { AREA4_OWNER_USER_ID: '9' }, { AREA4_OWNER_USER_ID: '3', FINANCE_DEPLOYMENT_READ_ONLY: '1' }]) assert.equal(guards(env).reconciliationWriteAccess(owner).canWrite, false);
  for (const [role, userId, environment, allowed] of [['SUPER_ADMIN', 3, 'preview', true], ['SUPER_ADMIN', 9, 'preview', true], ['ADMIN', 3, 'preview', false], ['SUPER_ADMIN', 3, 'production', false]] as const) {
    let authCalls = 0; const module = { exports: {} as any };
    const env = { VERCEL_ENV: environment, VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3' };
    const Panel = () => null;
    vm.runInNewContext(output, { module, exports: module.exports, process: { env }, require(name: string) {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === '@/lib/rentabilidad/auth') return { reconciliationWriteAccess: guards(env).reconciliationWriteAccess, requireRentabilidadPage: async () => { authCalls++; if (role !== 'SUPER_ADMIN') throw Error('MOCK_ROLE_DENIED'); return { userId, principal: { id: userId, activo: true, rol: role }, session: {} }; } };
      if (name === 'next/navigation') return { notFound() { throw Error('MOCK_NOT_FOUND'); } };
      if (name === '../ReconciliationPanel') return { default: Panel };
      throw Error(`FORBIDDEN_PAGE_IMPORT:${name}`);
    } });
    if (allowed) {
      const element = await module.exports.default({ searchParams: Promise.resolve({ month: '2026-11' }) });
      assert.equal(element.type, React.Fragment);
      const panel = React.Children.toArray(element.props.children).find((node): node is React.ReactElement<any> => React.isValidElement(node) && node.type === Panel); assert.ok(panel, 'Actual panel remains inside the permission Fragment');
      assert.equal(panel.props.canWrite, userId === 3); assert.equal(panel.props.initialMonth, '2026-11');
      const html = renderToStaticMarkup(element);
      if (userId !== 3) assert.match(html, /Permiso de escritura de conciliación/); else assert.doesNotMatch(html, /Permiso de escritura de conciliación/);
      await assert.rejects(() => module.exports.default({ searchParams: Promise.resolve({ year: '2027' }) }));
    }
    else await assert.rejects(() => module.exports.default({ searchParams: Promise.resolve({}) }));
    assert.ok(authCalls >= 1);
  }
});


test('PR25 Zoom contrato exige venta nativa del mismo cliente y no inventa mes; selector admite todos contratos', async () => {
  const data = fixture(), h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r));
  h.clickLabel('Revisar línea ZOOM-line'); h.change('Destino de asignación', 'contract'); h.change('Contrato cliente', '4744'); h.change('Motivo de decisión', 'SYNTHETIC casado revisado'); h.submit('Decisión de conciliación'); assert.equal(h.requests.length, 0); assert.match(h.html(), /requiere una venta nativa/);
  h.change('Venta Zoom nativa', 'SYNTHETIC-NATIVE'); h.change('Contrato cliente', 'Z-1'); h.submit('Decisión de conciliación'); assert.equal(h.requests.length, 0);
  assert.equal(button(h.render(), 'Guardar asignación').props.disabled, true); assert.match(h.html(), /requiere una venta nativa del mismo cliente que el contrato/);
  h.change('Contrato cliente', '4744'); h.submit('Decisión de conciliación'); await tick(); assert.equal(post(h).saleId, 'SYNTHETIC-NATIVE'); assert.equal(post(h).month, '2026-11'); assert.equal('amountCents' in post(h), false);
});

test('PR25 Zoom native_sale sin contrato es destino inicial, valida venta y motivo y POST conserva fuente/cabeza cero', async () => {
  const data = fixture(); data.forEach(d => { d.contracts = []; });
  const line = data[0].lines[0]; line.month = '2026-02'; line.originalMonth = '2026-02'; line.amountCents = '120000';
  const before = JSON.stringify(data), h = harness({ canWrite: true, initialData: frozen(data) }, r => defaultHandler(data, r));
  await h.effects(); assert.equal(h.requests.length, 0);
  h.clickLabel('Revisar línea ZOOM-line'); assert.equal(labelled(h.render(), 'Destino de asignación').props.value, 'native_sale');
  assert.equal(nodes(h.render()).some(n => n.props['aria-label'] === 'Contrato cliente'), false);
  h.change('Motivo de decisión', 'SYNTHETIC venta sin contrato'); h.submit('Decisión de conciliación'); assert.equal(h.requests.length, 0);
  assert.equal(button(h.render(), 'Guardar asignación').props.disabled, true); assert.match(h.html(), /requiere una venta nativa/);
  h.change('Venta Zoom nativa', 'SYNTHETIC-INEXISTENTE'); h.submit('Decisión de conciliación'); assert.equal(h.requests.length, 0);
  h.change('Venta Zoom nativa', 'SYNTHETIC-NATIVE'); h.change('Motivo de decisión', ''); h.submit('Decisión de conciliación'); assert.equal(h.requests.length, 0);
  assert.equal(button(h.render(), 'Guardar asignación').props.disabled, true);
  h.change('Motivo de decisión', 'SYNTHETIC venta sin contrato'); assert.equal(button(h.render(), 'Guardar asignación').props.disabled, false);
  h.submit('Decisión de conciliación'); await tick(); await tick();
  const body = post(h); assert.deepEqual(body.target, { kind: 'native_sale', saleId: 'SYNTHETIC-NATIVE' }); assert.equal(body.saleId, body.target.saleId);
  assert.equal(body.action, 'assign'); assert.equal(body.provider, 'ZOOM'); assert.equal(body.expectedVersion, 0); assert.equal(body.expectedHash, null);
  assert.equal(body.lineKey, line.key); assert.equal(body.sourceHash, H); assert.equal(body.sourceVersion, 'v1'); assert.equal(body.month, '2026-02');
  for (const key of ['contractCode', 'amount', 'amountCents', 'invoiceDate', 'actorId', 'createdAt']) assert.equal(key in body, false);
  assert.equal(reconciliationMutationSchema.safeParse(body).success, true); assert.equal(h.requests.filter(r => r.init.method === 'POST').length, 1);
  assert.equal(h.requests.filter(r => r.init.method === 'GET').length, 4); assert.equal(JSON.stringify(data), before);
  h.clickLabel('Revisar línea ACENS-line'); assert.equal(labelled(h.render(), 'Destino de asignación').props.value, 'contract');
  assert.equal(nodes(labelled(h.render(), 'Destino de asignación')).some(n => n.type === 'option' && n.props.value === 'native_sale'), false);
});

test('PR25 Zoom catálogo nativeSales sin contrato cuenta venta una vez y nunca usa espejos contractuales', async () => {
  for (const withMirrors of [false, true]) {
    const data = fixture(); data.forEach(d => { d.contracts = []; });
    if (withMirrors) data[0].contracts = fixture()[0].contracts.map(c => ({ ...c, sales: [{ month: '2026-11', amountCents: '9999900' }] }));
    const before = JSON.stringify(data), h = harness({ canWrite: false, initialData: frozen(data) });
    const zoom = table(h.html(), 'Zoom ventas y compras doce meses');
    assert.match(zoom, /<th scope="row">nov 2026<\/th><td>0,00 €<\/td><td>18,00 €<\/td><td>0,00 €<\/td><td>10,01 €<\/td>/);
    assert.match(zoom, /<th scope="row">oct 2026<\/th><td>0,00 €<\/td><td>0,00 €<\/td><td>Pendiente<\/td>/);
    assert.equal((zoom.match(/>18,00 €<\/td>/g) ?? []).length, 1); assert.doesNotMatch(zoom, /99\.999,00 €|>11,00 €<\/td>/);
    await h.effects(); assert.equal(h.requests.length, 0); assert.equal(JSON.stringify(data), before);
  }
});

test('PR25 Zoom muestra mes original y colocación servidor; ventas nativas se cuentan una vez sin espejo contractual', () => {
  const data = fixture(), line = data[0].lines[0]; line.originalMonth = '2026-02'; line.placement = 'PR18'; line.sale = { id: 'SYNTHETIC-NATIVE', number: 'NATIVE-1', month: '2026-11', clientCode: 'SYNTHETIC-C' };
  line.assignment = { lineKey: line.key, sourceHash: H, sourceVersion: 'v1', amountCents: '1001', target: { kind: 'contract', contractCode: '4744' }, origin: 'rule', ruleKey: 'PR18_ZOOM_POLICY', version: 0, hash: null };
  const h = harness({ canWrite: false, initialData: data }), html = h.html();
  assert.match(html, /factura original feb 2026/); assert.match(html, /colocación PR18/); assert.match(html, /Casado PR18/);
  const zoom = table(html, 'Zoom ventas y compras doce meses'); assert.match(zoom, /<th scope="row">nov 2026<\/th><td>18,00 €<\/td><td>0,00 €<\/td>/); assert.doesNotMatch(zoom, />43,00 €/); assert.match(zoom, /<th scope="row">feb 2026<\/th>.*?Pendiente/);
});

test('PR25 CLIENT_NEGATIVE_MARGIN tiene nombre cliente, importe económico y resolución administrativa visible', () => {
  const data = fixture(); data[0].alerts.push({ key: 'negative-client', type: 'CLIENT_NEGATIVE_MARGIN', clientCode: 'SYNTHETIC-C', provider: 'ZOOM', month: '2026-11', amountCents: '-2345', message: 'SYNTHETIC margen REAL negativo en última foto', state: 'resolved', reason: 'SYNTHETIC revisión administrativa no corrige coste', version: 2, hash: H2 });
  const h = harness({ canWrite: false, initialData: data }), alerts = table(h.html(), 'Alertas económicas y resolución administrativa');
  assert.match(alerts, /SYNTHETIC CLIENT/); assert.match(alerts, /−23,45 €/); assert.match(alerts, /CLIENT_NEGATIVE_MARGIN/); assert.match(alerts, /problema económico conservado/); assert.match(alerts, />Reabrir<\/button>/);
});

test('PR25 edición regla toma cabeza version/hash y muestra historial de firma sin payload personal', async () => {
  const data = fixture(), signature = data[0].lines[0].signature!, key = `rule:${createHash('sha256').update(JSON.stringify({ domain: null, provider: 'ZOOM', reference: signature.reference })).digest('hex')}`;
  data[0].rules = [{ key, signature, target: { kind: 'internal' }, effectiveFrom: '2026-12', effectiveTo: null, active: true, version: 8, hash: H2 }];
  data[0].history.push({ id: 'SYNTHETIC-RULE-HISTORY', kind: 'rule', key, version: 8, hash: H2, actorId: 3, createdAt: '2026-12-09T18:00:00.000Z', reason: 'SYNTHETIC regla auditada', payload: { signature, personalCost: 'DO_NOT_RENDER_PRIVATE_PAYLOAD' } });
  const h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r)); edit(h, 'internal'); assert.match(h.html(), /SYNTHETIC regla auditada/); assert.doesNotMatch(h.html(), /DO_NOT_RENDER_PRIVATE_PAYLOAD/);
  await h.click('Actualizar regla de repetición'); await tick(); assert.equal(post(h).expectedVersion, 8); assert.equal(post(h).expectedHash, H2); assert.equal(post(h).key, key);
});

test('PR25 Google import archivo es local y UTF-8 superior a 64 KiB se bloquea antes de POST', async () => {
  const data = fixture(), h = harness({ canWrite: true, initialData: data }, r => defaultHandler(data, r)); fillGoogle(h);
  const upload = labelled(h.render(), 'Importar factura Google JSON o CSV'); const target = { files: [{ name: 'invoice.csv', size: 71, text: async () => 'description;amount;reference;domain\nSYNTHETIC IMPORTADA;10.01;;\n' }], value: 'invoice.csv' }; upload.props.onChange({ target }); await tick(); assert.equal(h.requests.length, 0); assert.equal(target.value, ''); assert.match(h.html(), /SYNTHETIC IMPORTADA/);
  for (let i = 0; i < 39; i++) h.click('Añadir línea Google');
  for (let i = 1; i <= 40; i++) { h.change(`Descripción Google línea ${i}`, 'S'.repeat(2000)); h.change(`Base sin IVA Google línea ${i}`, i === 1 ? '10.01' : '0.00'); }
  h.click('Revisar contenido antes de guardar'); h.checked('Confirmo contenido factura Google', true); h.submit('Carga de factura Google'); await tick(); assert.equal(h.requests.length, 0); assert.match(h.html(), /supera los 64 KiB/);
});
