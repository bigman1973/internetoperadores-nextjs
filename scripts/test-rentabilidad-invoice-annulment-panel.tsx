import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import Panel from '../app/admin/rentabilidad/InvoiceMissingPanel';
import type { InvoiceMatrixResponse, InvoiceMatrixRow } from '../lib/rentabilidad/invoice-types';

// Offline only: exercise the actual component, not a parallel protocol implementation.
// Hook scheduling is deterministic; JSX elements and server rendering are real React.
// No browser, database, external network, credentials, users or sessions are used.
const source = fs.readFileSync(new URL('../app/admin/rentabilidad/InvoiceMissingPanel.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const requireLocal = createRequire(import.meta.url);
const invoice = { id: 'invoice-new', number: '231328', date: '2026-11-24', imputable: true, receiptId: 'receipt/new', receiptState: 'ACTIVA' as const, authenticatedWebUrl: 'https://example.invalid/authenticated.pdf' };
const row: InvoiceMatrixRow = { providerKey: 'DACAST', providerLabel: 'Dacast', serviceMonth: '2026-11', status: 'PENDIENTE_PUBLICACION', version: 2, estimatedAmountCents: '107447', estimateBasis: null, missing: false, notice: 'Derivados pendientes', invoices: [invoice] };
const data: InvoiceMatrixResponse = { ok: true, schema: 'rentabilidad-invoice-intake-v1', year: 2026, canUpload: true, canManagePermissions: true, rows: [row] };
type Element = React.ReactElement<Record<string, any>>;
function children(element: React.ReactNode): Element[] {
  if (Array.isArray(element)) return element.flatMap(children);
  if (!React.isValidElement(element)) return [];
  const node = element as Element;
  return [node, ...children(node.props.children)];
}
function text(element: React.ReactNode): string {
  if (Array.isArray(element)) return element.map(text).join('');
  if (React.isValidElement(element)) return text((element as Element).props.children);
  return typeof element === 'string' || typeof element === 'number' ? String(element) : '';
}
function harness(initialData = data) {
  const slots: any[] = [], cleanups: Array<() => void> = [];
  let cursor = 0, tree: Element;
  const hooks = {
    ...React,
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (next: any) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    useRef(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect(effect: () => (() => void), deps: any[]) {
      const index = cursor++;
      if (!(index in slots)) { slots[index] = deps; const cleanup = effect(); if (cleanup) cleanups.push(cleanup); }
    },
  };
  const module = { exports: {} as { default: typeof Panel } };
  new Function('require', 'module', 'exports', compiled)((name: string) => name === 'react' ? hooks : requireLocal(name), module, module.exports);
  function render() { cursor = 0; tree = module.exports.default({ initialData }) as Element; return tree; }
  function find(predicate: (node: Element) => boolean) { render(); const node = children(tree).find(predicate); assert(node, 'Expected a matching actual UI element'); return node; }
  function button(label: string) { return find(node => node.type === 'button' && text(node) === label); }
  function form(label: string) { return find(node => node.type === 'form' && node.props['aria-label'] === label); }
  function open() { button('Anular recepción').props.onClick(); render(); }
  function reason(value: string) { find(node => node.type === 'textarea' && node.props.name === 'annulmentReason').props.onChange({ target: { value } }); render(); }
  function confirm(value = true) { find(node => node.type === 'input' && node.props.type === 'checkbox' && 'required' in node.props).props.onChange({ target: { checked: value } }); render(); }
  const event = { preventDefault() {} };
  render();
  return { render, find, button, form, open, reason, confirm, event, html: () => renderToStaticMarkup(render()), unmount: () => cleanups.forEach(fn => fn()) };
}
async function withFetch(run: (calls: Array<{ url: string; init?: RequestInit }>, reply: (handler: (url: string, init?: RequestInit) => Promise<any>) => void) => Promise<void>) {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let handler: (url: string, init?: RequestInit) => Promise<any> = async () => { throw new Error('Unexpected offline fetch'); };
  globalThis.fetch = (async (url: string, init?: RequestInit) => { calls.push({ url: String(url), init }); return handler(String(url), init); }) as typeof fetch;
  try { await run(calls, fn => { handler = fn; }); } finally { globalThis.fetch = original; }
}
function success(init?: RequestInit, extra = {}) {
  const body = JSON.parse(String(init?.body));
  return { ok: true, status: 200, json: async () => ({ ok: true, status: 'ANULADA', receiptId: invoice.receiptId, requestId: body.requestId, authenticatedWebUrl: 'https://example.invalid/_anuladas/document.pdf', pendingPublication: true, ...extra }) };
}

test('real SSR shows receipts and authenticated PDF, including native non-imputable 231001', () => {
  const html = renderToStaticMarkup(<Panel initialData={{ ...data, rows: [{ ...row, invoices: [invoice, { id: 'native', number: '231001', date: '2026-10-01', imputable: false }] }] }} />);
  assert.match(html, /Documentos y recepciones/); assert.match(html, /receipt\/new/); assert.match(html, /Ver PDF autenticado/); assert.match(html, /231001/); assert.match(html, /no imputable/); assert.match(html, /nativo\/legado sin recepción: no anulable/);
  assert.equal((html.match(/>Anular recepción<\/button>/g) ?? []).length, 1);
});
test('canUpload gates annulment independently from permission management; inactive and legacy receipts cannot be annulled', () => {
  for (const canManagePermissions of [false, true]) {
    assert.doesNotMatch(renderToStaticMarkup(<Panel initialData={{ ...data, canUpload: false, canManagePermissions }} />), />Anular recepción<\/button>/);
    assert.match(renderToStaticMarkup(<Panel initialData={{ ...data, canUpload: true, canManagePermissions }} />), />Anular recepción<\/button>/);
  }
  const html = renderToStaticMarkup(<Panel compact initialData={{ ...data, rows: [{ ...row, invoices: [
    { ...invoice, id: 'pending', receiptState: 'ANULACION_PENDIENTE' },
    { ...invoice, id: 'annulled', receiptState: 'ANULADA', annulmentReason: 'Duplicada', annulmentActorId: 3, annulmentAt: '2026-12-17' },
    { id: 'legacy', number: '231001', date: '2026-10-01', imputable: false },
  ] }] }} />);
  assert.doesNotMatch(html, />Anular recepción<\/button>/); assert.match(html, /Anulación pendiente de revisión/); assert.match(html, /Actor 3/); assert.match(html, /Duplicada/); assert.match(html, /_anuladas/); assert.match(html, /derivados pendientes/);
});
test('real annulment form explains no deletion, prior-state restoration and pending derivatives; validation rejects short, long or unconfirmed reason', async () => {
  await withFetch(async calls => {
    const ui = harness(); ui.open();
    assert.match(ui.html(), /He comprobado que esta recepción debe anularse; el PDF se conservará en _anuladas\./);
    assert.match(ui.html(), /231001 puede seguir no imputable/); assert.match(ui.html(), /no certifica REAL/);
    for (const [value, confirmed] of [['ab', true], ['a'.repeat(1001), true], ['Motivo correcto', false]] as const) {
      ui.reason(value); ui.confirm(confirmed); await ui.form('Anular recepción').props.onSubmit(ui.event);
      assert.equal(calls.length, 0); assert.match(ui.html(), /3 a 1000 caracteres/);
    }
  });
});
test('real form sends exact JSON UUID protocol, validates acknowledgement and reloads matrix once', async () => {
  await withFetch(async (calls, reply) => {
    reply(async (url, init) => init?.method === 'POST' ? success(init, { restoredInvoiceId: '231001' }) : { ok: true, json: async () => ({ ...data, rows: [{ ...row, invoices: [{ ...invoice, receiptState: 'ANULADA' }] }] }) });
    const ui = harness(); ui.open(); ui.reason('  Documento duplicado  '); ui.confirm();
    await ui.form('Anular recepción').props.onSubmit(ui.event);
    assert.equal(calls.length, 2); const post = calls[0];
    assert.equal(post.url, '/api/admin/rentabilidad/invoices/receipt%2Fnew/annul');
    assert.equal(post.init?.credentials, 'same-origin'); assert.equal(post.init?.cache, 'no-store');
    assert.deepEqual(post.init?.headers, { 'Content-Type': 'application/json' }); assert(post.init?.signal instanceof AbortSignal);
    const body = JSON.parse(String(post.init?.body)); assert.deepEqual(Object.keys(body).sort(), ['reason', 'requestId']);
    assert.match(body.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i); assert.equal(body.reason, 'Documento duplicado');
    assert.equal(calls[1].url, '/api/admin/rentabilidad/invoices?year=2026');
    assert.match(ui.html(), /Recepción ANULADA, sin borrado/); assert.match(ui.html(), /restaurado la factura sustituida 231001 a su estado anterior, no necesariamente imputable/); assert.match(ui.html(), /Ver PDF conservado en _anuladas/);
    assert.doesNotMatch(ui.html(), /aria-label="Anular recepción"/);
  });
});
test('confirmed annulment remains locally ANULADA and cannot be repeated if subsequent matrix reload fails', async () => {
  await withFetch(async (calls, reply) => {
    reply(async (_url, init) => { if (init?.method === 'POST') return success(init); throw new Error('Cobertura temporalmente no disponible'); });
    const ui = harness(); ui.open(); ui.reason('Duplicado'); ui.confirm();
    await ui.form('Anular recepción').props.onSubmit(ui.event);
    assert.equal(calls.length, 2); assert.match(ui.html(), /Recepción ANULADA, sin borrado/);
    assert.match(ui.html(), /Cobertura temporalmente no disponible/); assert.doesNotMatch(ui.html(), />Anular recepción<\/button>/);
    assert.doesNotMatch(ui.html(), /Reintentar la misma anulación/);
    assert.match(ui.html(), /no imputable/);
    assert.match(ui.html(), /https:\/\/example\.invalid\/_anuladas\/document\.pdf/);
    assert.doesNotMatch(ui.html(), /https:\/\/example\.invalid\/authenticated\.pdf/);
    assert.match(ui.html(), /cobertura pendiente de refrescar y derivados pendientes de publicación/);
  });
});
test('an open unsubmitted annulment cannot coexist with uploading another PDF and can be cancelled before reservation', () => {
  const ui = harness(); ui.open(); ui.button('Adjuntar factura').props.onClick();
  assert.match(ui.html(), /Hay una anulación abierta/); assert.doesNotMatch(ui.html(), /aria-label="Adjuntar factura"/);
  assert.equal(ui.button('Cancelar').props.disabled, false); ui.button('Cancelar').props.onClick();
  assert.doesNotMatch(ui.html(), /aria-label="Anular recepción"/);
  ui.button('Adjuntar factura').props.onClick(); assert.match(ui.html(), /aria-label="Adjuntar factura"/);
});
test('ambiguous transport and recoverable response retain exact UUID/reason and block cancellation, upload, grants and alternate actions', async () => {
  await withFetch(async (calls, reply) => {
    let attempt = 0;
    reply(async (_url, init) => {
      attempt++;
      if (attempt === 1) throw new Error('Respuesta perdida');
      if (attempt === 2) return { ok: false, status: 503, json: async () => ({ ok: false, recoverable: true, receiptId: invoice.receiptId, error: 'Mover PDF pendiente' }) };
      if (init?.method === 'POST') return success(init);
      return { ok: true, json: async () => data };
    });
    const ui = harness(); ui.open(); ui.reason('Duplicado confirmado'); ui.confirm();
    await ui.form('Anular recepción').props.onSubmit(ui.event);
    const original = calls[0].init?.body;
    assert.match(ui.html(), /recuperable o pendiente de revisión/); assert.match(ui.html(), /Reintentar la misma anulación/);
    assert.equal(ui.button('Cancelar').props.disabled, true); ui.button('Cancelar').props.onClick(); assert(ui.form('Anular recepción'));
    assert.equal(ui.find(node => node.type === 'textarea' && node.props.name === 'annulmentReason').props.readOnly, true);
    assert.doesNotMatch(ui.html(), />Anular recepción<\/button>/);
    ui.button('Adjuntar factura').props.onClick(); assert.doesNotMatch(ui.html(), /aria-label="Adjuntar factura"/);
    const permissionForm = ui.find(node => node.type === 'form' && !node.props['aria-label']);
    await permissionForm.props.onSubmit(ui.event); assert.equal(calls.length, 1);
    ui.reason('Otro motivo'); await ui.form('Anular recepción').props.onSubmit(ui.event); assert.equal(calls.length, 1);
    ui.reason('Duplicado confirmado'); await ui.form('Anular recepción').props.onSubmit(ui.event); assert.equal(calls[1].init?.body, original);
    await ui.form('Anular recepción').props.onSubmit(ui.event); assert.equal(calls[2].init?.body, original); assert.equal(calls.length, 4);
  });
});
test('incompatible success never marks ANULADA or discards the retry key', async () => {
  for (const override of [{ receiptId: 'other' }, { requestId: 'other' }, { status: 'ACTIVA' }, { pendingPublication: false }, { authenticatedWebUrl: 'javascript:alert(1)' }, { ok: false }]) {
    await withFetch(async (calls, reply) => {
      reply(async (_url, init) => success(init, override));
      const ui = harness(); ui.open(); ui.reason('Duplicado'); ui.confirm();
      await ui.form('Anular recepción').props.onSubmit(ui.event);
      assert.equal(calls.length, 1); assert.match(ui.html(), /recuperable o pendiente de revisión/); assert.doesNotMatch(ui.html(), /Recepción ANULADA, sin borrado/);
      await ui.form('Anular recepción').props.onSubmit(ui.event); assert.equal(calls[1].init?.body, calls[0].init?.body);
    });
  }
});
test('synchronous shared lock suppresses duplicate submissions; unmount aborts without matrix reload', async () => {
  await withFetch(async (calls, reply) => {
    reply(async (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })));
    const ui = harness(); ui.open(); ui.reason('Duplicado'); ui.confirm();
    const submit = ui.form('Anular recepción').props.onSubmit;
    const pending = submit(ui.event); await submit(ui.event); assert.equal(calls.length, 1);
    assert.match(ui.html(), /Anulando recepción/); assert.equal(ui.button('Cancelar').props.disabled, true); assert.doesNotMatch(ui.html(), />Anular recepción<\/button>/);
    ui.unmount(); await pending; assert.equal(calls[0].init?.signal?.aborted, true); assert.equal(calls.length, 1);
  });
});
test('source retains upload hashing/CAS, permission-version safeguards and unmount operation abort', () => {
  for (const expected of ["crypto.subtle.digest('SHA-256'", "form.set('expectedVersion', String(selected.version))", "form.delete('confirmed')", "allowed: grantAllowed, reason: grantReason, expectedVersion", 'operationController.current?.abort()', "retry.current?.operation === 'annulment'", "receiptState !== 'ACTIVA'"]) assert(source.includes(expected), expected);
  assert.doesNotMatch(source, /method:\s*'DELETE'/); assert.doesNotMatch(source, /\/users|\/sessions/);
});
