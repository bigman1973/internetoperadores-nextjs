import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import Panel, { invoiceAmountLabel, invoiceBasisLabel, invoiceDestinationPathLabel, invoiceErrorLabel, invoiceMissingMessage, invoiceStatusLabel } from '../app/admin/rentabilidad/InvoiceMissingPanel';
import type { InvoiceMatrixResponse, InvoiceMatrixRow } from '../lib/rentabilidad/invoice-types';

// Offline UI regressions. The original suites run directly with their updated labels.
const source = fs.readFileSync(new URL('../app/admin/rentabilidad/InvoiceMissingPanel.tsx', import.meta.url), 'utf8');
const row: InvoiceMatrixRow = { providerKey: 'GOOGLE_WORKSPACE', providerLabel: 'Google Workspace', serviceMonth: '2026-11', status: 'ESTIMADO', version: 0, estimatedAmountCents: '107447', estimateBasis: 'ULTIMA_CUOTA_CONOCIDA_SERVICIO_ANTERIOR', missing: true, notice: '', invoices: [] };
const data: InvoiceMatrixResponse = { ok: true, schema: 'rentabilidad-invoice-intake-v1', year: 2026, canUpload: true, canManagePermissions: false, rows: [row] };
function text(element: React.ReactNode): string {
  if (Array.isArray(element)) return element.map(text).join('');
  if (React.isValidElement(element)) return element.type === 'style' ? '' : text((element.props as { children?: React.ReactNode }).children);
  return typeof element === 'string' || typeof element === 'number' ? String(element) : '';
}
type Element = React.ReactElement<Record<string, any>>;
function children(element: React.ReactNode): Element[] {
  if (Array.isArray(element)) return element.flatMap(children);
  if (!React.isValidElement(element)) return [];
  return [element as Element, ...children((element.props as { children?: React.ReactNode }).children)];
}
function harness() {
  const slots: any[] = [], cleanups: Array<() => void> = [];
  let cursor = 0;
  const hooks = { ...React,
    useState(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (next: any) => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useRef(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useEffect(effect: () => (() => void)) { const i = cursor++; if (!(i in slots)) { slots[i] = true; const cleanup = effect(); if (cleanup) cleanups.push(cleanup); } },
  };
  const result = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
  const requireLocal = createRequire(import.meta.url), panelModule = { exports: {} as { default: typeof Panel } };
  new Function('require', 'module', 'exports', result.outputText)((name: string) => name === 'react' ? hooks : requireLocal(name), panelModule, panelModule.exports);
  const render = () => { cursor = 0; return panelModule.exports.default({ initialData: data }) as Element; };
  const find = (predicate: (node: Element) => boolean) => { const node = children(render()).find(predicate); assert(node); return node; };
  const button = (label: string) => find(node => node.type === 'button' && text(node) === label);
  render();
  return { render, find, button, html: () => renderToStaticMarkup(render()), unmount: () => cleanups.forEach(fn => fn()) };
}
async function withFetch(run: (calls: Array<{ url: string; init?: RequestInit }>, reply: (handler: (url: string, init?: RequestInit) => Promise<any>) => void) => Promise<void>) {
  const original = globalThis.fetch, calls: Array<{ url: string; init?: RequestInit }> = [];
  let handler: (url: string, init?: RequestInit) => Promise<any> = async () => { throw Error('NO_REAL_NETWORK'); };
  globalThis.fetch = (async (url: string, init?: RequestInit) => { calls.push({ url: String(url), init }); return handler(String(url), init); }) as typeof fetch;
  try { await run(calls, fn => { handler = fn; }); } finally { globalThis.fetch = original; }
}
const destination = { ok: true, stagingOnly: true, site: { name: 'Sitio de pruebas', webUrl: 'https://example.sharepoint.com/sites/finanzas' }, library: { name: 'Documentos', webUrl: 'https://example.sharepoint.com/sites/finanzas/Documentos' }, folderPath: 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/{proveedor}/{año_servicio}/{mes_servicio}', folderExists: false, fileNamePattern: '{fecha_emisión_YYYY-MM-DD}_{número_sanitizado}_{SHA256_PDF_64}.pdf' };

test('plain labels cover every status, known/zero/missing amount and estimate basis without backend codes', () => {
  assert.deepEqual(['NO_APLICA', 'ESTIMADO', 'PENDIENTE_PUBLICACION', 'REAL'].map(status => invoiceStatusLabel(status as InvoiceMatrixRow['status'])), ['No corresponde', 'Importe orientativo', 'Pendiente de actualizar', 'Verificado']);
  assert.equal(invoiceAmountLabel('107447'), '1074,47 €'); assert.equal(invoiceAmountLabel('0'), '0,00 €');
  for (const value of [null, '', 'invalid', '-1', '1.25']) assert.equal(invoiceAmountLabel(value), 'Importe no disponible');
  assert.equal(invoiceBasisLabel(row.estimateBasis), 'Última cuota conocida'); assert.equal(invoiceBasisLabel('CONTRACT_RULE'), 'Importe previsto según el contrato'); assert.equal(invoiceBasisLabel(null), '');
  assert.match(invoiceBasisLabel('DECLARACION_USUARIO_6650_EUR_ANUAL_DESDE_AGOSTO; reparto anual centimos'), /6\.650,00 €/);
  for (const message of ['INVOICE_PDF_DUPLICATE', 'INVOICE_NUMBER_DUPLICATE', 'INVOICE_NATIVE_DUPLICATE_REVIEW']) assert.match(invoiceErrorLabel(message), /duplicada.*Revisa/);
  assert.match(invoiceErrorLabel('INVOICE_VERSION_CONFLICT'), /Los datos han cambiado/);
  for (const message of ['INVOICE_GRAPH_UNCERTAIN', 'UUID Graph REAL', 'ULTIMA_CUOTA_CONOCIDA', 'metadatos pendientes']) assert.doesNotMatch(invoiceErrorLabel(message), /UUID|Graph|REAL|ULTIMA_CUOTA|metadatos/);
  assert.equal(invoiceErrorLabel('Respuesta perdida'), 'Respuesta perdida');
});
test('actual UI starts with instructions, four period KPIs, one table and folded details; all known amounts stay visible', () => {
  const fixtures = [row, { ...row, serviceMonth: '2026-10', status: 'REAL' as const, estimatedAmountCents: '0', missing: false, invoices: [{ id: 'private', number: 'F-1', date: '2026-10-04', imputable: true, receiptId: 'private-receipt', receiptState: 'ACTIVA' as const }] }, { ...row, serviceMonth: '2026-09', status: 'PENDIENTE_PUBLICACION' as const, missing: false }, { ...row, serviceMonth: '2026-08', missing: false }];
  const before = JSON.stringify(fixtures), html = renderToStaticMarkup(React.createElement(Panel, { initialData: { ...data, rows: fixtures } }));
  assert.equal((html.match(/<dd>1<\/dd>/g) ?? []).length, 4);
  assert.equal((html.match(/<table\b/g) ?? []).length, 1);
  assert.match(html, /0,00 €/); assert.match(html, /F-1/); assert.doesNotMatch(html, /private-receipt|<details[^>]*\bopen\b/);
  assert.equal(JSON.stringify(fixtures), before);
});
test('SSR text has no codes, receipt identifiers or technical naming patterns, and known non-pending cells are visible', () => {
  const fixtures = [row, { ...row, status: 'REAL' as const, serviceMonth: '2026-10', missing: false, estimatedAmountCents: '0' }, { ...row, serviceMonth: '2026-12', estimatedAmountCents: null }];
  const html = renderToStaticMarkup(React.createElement(Panel, { initialData: { ...data, rows: fixtures } }));
  const visible = html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '');
  assert.match(visible, /Comprueba qué facturas faltan y adjunta/); assert.match(visible, /1074,47 €/); assert.match(visible, /0,00 €/); assert.match(visible, /Importe no disponible/);
  assert.doesNotMatch(visible, /ESTIMADO|PENDIENTE_PUBLICACION|NO_APLICA|\bREAL\b|ULTIMA_CUOTA|DETAIL|SUMMARY|UUID|SHA256|JSON|staging|_anuladas|SUPER_ADMIN/);
  assert.equal((html.match(/<table\b/g) ?? []).length, 1); assert.equal((html.match(/<dt>/g) ?? []).length, 4);
  assert.match(html, /#FF5300/); assert.match(html, /#2D2A26/); assert.match(html, /Roboto/); assert.match(html, /@media\(max-width:700px\)/); assert.match(html, /min-height:44px/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/); assert.match(html, /Dic · abierto/);
});
test('pending notices retain differences between missing, incomplete, incorporation and annulment', () => {
  assert.match(invoiceMissingMessage(row), /Falta factura/);
  assert.match(invoiceMissingMessage({ ...row, missing: false }), /Comprueba el importe y el mes/);
  assert.match(invoiceMissingMessage({ ...row, missing: false, notice: 'Factura recibida, integración documental pendiente' }), /incorporados al informe/);
  assert.match(invoiceMissingMessage({ ...row, missing: false, status: 'PENDIENTE_PUBLICACION' }), /Actualiza el informe/);
  assert.match(invoiceMissingMessage({ ...row, missing: false, invoices: [{ id: 'pending', number: 'F', date: '', imputable: false, receiptState: 'ANULACION_PENDIENTE' }] }), /Reintenta la misma anulación/);
});
test('destination is explicit only: opening details and initial rendering cause no fetch; one GET never blocks upload', async () => {
  await withFetch(async (calls, reply) => {
    const ui = harness(); assert.equal(calls.length, 0);
    const details = ui.find(node => node.type === 'details' && text(node).includes('Dónde se guardan las facturas'));
    assert.equal(details.props.onToggle, undefined); assert.equal(calls.length, 0);
    let resolve!: (value: unknown) => void; reply(async () => new Promise(done => { resolve = done; }));
    const start = ui.button('Comprobar carpeta').props.onClick;
    start(); start(); assert.equal(calls.length, 1); assert.equal(ui.button('Adjuntar factura').props.disabled, false);
    const request = calls[0]; assert.equal(request.url, '/api/admin/rentabilidad/invoices/destination'); assert.equal(request.init?.method, 'GET'); assert.equal(request.init?.cache, 'no-store'); assert.equal(request.init?.credentials, 'same-origin'); assert.equal(request.init?.body, undefined); assert(request.init?.signal instanceof AbortSignal);
    resolve({ ok: true, json: async () => destination }); await new Promise(done => setImmediate(done));
    const visible = text(ui.render()); assert.match(visible, /Sitio de pruebas/); assert.match(visible, /Biblioteca: Documentos/); assert.match(visible, /La carpeta se creará al adjuntar la primera factura/);
    assert.match(visible, /Ruta: Espacio de pruebas sin contabilizar \/ Facturas \/ proveedor \/ año del servicio \/ mes del servicio/);
    assert.doesNotMatch(visible, /STAGING_|SHA256|YYYY|número_sanitizado|\{proveedor\}/);
    assert.equal(calls.length, 1);
  });
});
test('destination errors and invalid links show one short action, never raw codes or unsafe anchors', async () => {
  for (const invalid of [null, { ...destination, ok: false }, { ...destination, stagingOnly: false }, { ...destination, site: { ...destination.site, webUrl: 'javascript:alert(1)' } }, { ...destination, site: { ...destination.site, webUrl: 'https://example.sharepoint.com/x?token=secret' } }, { ...destination, library: { ...destination.library, webUrl: 'https://other.sharepoint.com/x' } }, { ...destination, folderPath: 'PRODUCTION/Facturas' }]) {
    await withFetch(async (calls, reply) => {
      const ui = harness(); reply(async () => { if (invalid === null) throw Error('INVOICE_GRAPH_SECRET'); return { ok: true, json: async () => invalid }; });
      ui.button('Comprobar carpeta').props.onClick(); await new Promise(done => setImmediate(done));
      assert.equal(calls.length, 1); assert.match(text(ui.render()), /No se pudo comprobar la carpeta\. Reintenta\./); assert.doesNotMatch(ui.html(), /INVOICE_GRAPH_SECRET|href="javascript:|token=secret/);
      assert.equal(ui.button('Adjuntar factura').props.disabled, false);
    });
  }
});
test('destination existing folder is informational; unmount aborts request and does not load the matrix', async () => {
  await withFetch(async (calls, reply) => {
    const ui = harness(); reply(async () => ({ ok: true, json: async () => ({ ...destination, folderExists: true }) }));
    ui.button('Comprobar carpeta').props.onClick(); await new Promise(done => setImmediate(done));
    assert.match(text(ui.render()), /Carpeta disponible para adjuntar facturas/); assert.equal(calls.length, 1);
  });
  await withFetch(async (calls, reply) => {
    const ui = harness(); reply(async (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(Error('Aborted')), { once: true })));
    ui.button('Comprobar carpeta').props.onClick(); ui.unmount(); await new Promise(done => setImmediate(done));
    assert.equal(calls.length, 1); assert.equal(calls[0].init?.signal?.aborted, true);
  });
  assert.equal(invoiceDestinationPathLabel(destination.folderPath), 'Espacio de pruebas sin contabilizar / Facturas / proveedor / año del servicio / mes del servicio');
});
