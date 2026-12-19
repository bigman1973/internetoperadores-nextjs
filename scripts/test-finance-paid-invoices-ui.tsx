import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { Script, createContext } from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import type { PaidInvoicesReport } from '../lib/finanzas/paid-invoices-report';
import type { BankInvoicingResult } from '../lib/finanzas/bank-invoicing-core';

const component = fs.readFileSync('components/finanzas/PaidInvoicesReportClient.tsx', 'utf8');
const page = fs.readFileSync('app/admin/finanzas/facturas-emitidas/page.tsx', 'utf8');

// Se conservan las ocho comprobaciones de superficie; las siguientes ejecutan la UI real.
test('integra las dos vistas en la página canónica sin ruta nueva', () => {
  assert.match(page, /Todas las facturas/);
  assert.match(page, /Facturas cobradas/);
  assert.match(page, /PaidInvoicesReportClient/);
  assert.match(page, /vista !== 'todas'/);
});

test('no hace consulta inicial del informe y exige acción explícita', () => {
  assert.match(component, /Indica el periodo y pulsa «Consultar»/);
  assert.match(component, /onSubmit={submit}/);
  assert.match(component, /informe: 'cobradas'/);
});

test('transporta fechas inclusivas y cliente literal sin trim', () => {
  assert.match(component, /desde: nextFilters\.desde/);
  assert.match(component, /hasta: nextFilters\.hasta/);
  assert.match(component, /if \(nextFilters\.cliente !== ''\) params\.set\('cliente', nextFilters\.cliente\)/);
});

test('protege fetch contra no-ok, HTML/login, abortos y carreras antiguas', () => {
  assert.match(component, /AbortController/);
  assert.match(component, /if \(!res\.ok\)/);
  assert.match(component, /contentType\.includes\('json'\)/);
  assert.match(component, /id !== sequence\.current/);
});

test('invalida resultados y exportación al cambiar filtros', () => {
  assert.match(component, /setResponse\(null\); setApplied\(null\)/);
  assert.match(component, /disabled={loading \|\| exporting \|\| !validQuery}/);
  assert.match(component, /facturas-cobradas\.xlsx/);
  assert.doesNotMatch(component, /cliente.*download/);
});

test('mantiene paginación explícita de 50 y métricas globales', () => {
  assert.match(component, /limit: '50'/);
  assert.match(component, /totalPages/);
  assert.match(component, /summary\.invoicesTotal/);
  assert.match(component, /summary\.facturado/);
  assert.match(component, /summary\.cobroDocumentalConfirmado/);
  assert.match(component, /page \+ 1/);
  assert.doesNotMatch(component, /report\?\.|totalFacturado|totalCobrado|summary\??\.count/);
});

test('representa céntimos firmados y null como Sin dato', () => {
  assert.match(component, /Number\.isSafeInteger\(cents\)/);
  assert.match(component, /return 'Sin dato'/);
  assert.match(component, /Math\.floor\(abs \/ 100\)/);
});

test('exportación rechaza JSON o HTML y revoca object URL', () => {
  assert.match(component, /if \(type !== XLSX_MIME\)/);
  assert.match(component, /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/);
  assert.match(component, /queueMicrotask\(\(\) => URL\.revokeObjectURL\(url\)\)/);
});

// Offline: fuente intacta, JSX/SSR React reales y hooks deterministas, siguiendo el
// arnés de test-rentabilidad-invoice-annulment-panel.tsx. No navegador ni API/DB/red.
const compiled = ts.transpileModule(component, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2017 },
}).outputText;
const requireLocal = createRequire(import.meta.url);
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type ReportResponse = PaidInvoicesReport & {
  total: number; page: number; limit: number; totalPages: number;
  bankCoverage: BankInvoicingResult['bankCoverage']; calculationBasis: BankInvoicingResult['calculationBasis'];
};
const aggregate = (cents: number | null) => ({ cents, knownCents: cents, unknownInvoiceCount: cents === null ? 1 : 0 });
const row: PaidInvoicesReport['items'][number] = {
  invoiceId: 'invoice-a', numFactura: 'F-001', cliente: 'Cliente de prueba', fechaEmisionISO: '2026-11-24T23:00:00Z',
  targetCents: 12345, paidDocumentaryCents: 12345, remainingCents: 0, cashCents: null,
  attributableCashDifferenceCents: null, paymentSources: ['B4_REMESA'], paymentState: 'COBRADA_CALCULADA',
};
function report(extra: Partial<ReportResponse> = {}): ReportResponse {
  return {
    filters: { fechaEmisionDesdeISO: '2026-01-01', fechaEmisionHastaISO: '2026-12-17' },
    dateBasis: 'EMISION_NO_FECHA_COBRO', dateRangeInclusive: true,
    summaryScope: 'SOLO_COMPLETAMENTE_COBRADAS_FILTRADAS_SIN_PARCIALES_NI_REVISIONES',
    unallocatedCashDifferenceScope: 'NO_ATRIBUIBLE_A_ESTA_POBLACION',
    summary: {
      invoicesTotal: 101, cobradasCalculadas: 101, pendientesCobro: 0, revisiones: 0,
      facturado: aggregate(123456), cobroDocumentalConfirmado: aggregate(123456),
      pendienteNoConfirmado: aggregate(0), diferenciasCaja: { atribuible: aggregate(-250), sinAtribuir: aggregate(null) },
    },
    items: [row], excluded: { pending: 7, partiallyPaid: 2, review: 3 }, diagnostics: [],
    total: 101, page: 1, limit: 50, totalPages: 3,
    bankCoverage: { status: 'PARTIAL', asOf: null, activeAccountCount: 4, accountsWithKnownCutoff: 2 },
    calculationBasis: 'B4_ACTIVE_APLICADA_NO_REVERTIDA_JUSTIFICADO_DOCUMENTO__B6_EXPLICITA__RECIBO_REMESA_B7_V1',
    ...extra,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const jsonResponse = (body: unknown = report()) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const xlsxResponse = (mime = XLSX_MIME) => new Response(new Blob(['synthetic xlsx transport']), { headers: { 'content-type': mime } });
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
function harness() {
  const slots: any[] = [], cleanups: Array<() => void> = [], microtasks: Array<() => void> = [];
  const calls: Array<{ url: string; init: RequestInit; pending: ReturnType<typeof deferred<Response>> }> = [];
  const downloads: Array<{ href: string; download: string }> = [], created: string[] = [], revoked: string[] = [], events: string[] = [];
  let cursor = 0;
  let createLinkHook: (() => void) | null = null;
  let clickHook: (() => void) | null = null;
  let clickFailure: Error | null = null;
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
  const module = { exports: {} as { default: () => Element } };
  const context = createContext({
    module, exports: module.exports,
    require: (name: string) => name === 'react' ? hooks : requireLocal(name),
    AbortController, URLSearchParams, Intl, Date, Error, queueMicrotask: (fn: () => void) => microtasks.push(fn),
    fetch: (url: string, init: RequestInit) => {
      const pending = deferred<Response>(); calls.push({ url: String(url), init, pending }); return pending.promise;
    },
    URL: {
      createObjectURL: (_blob: Blob) => { const url = `blob:offline-${created.length}`; created.push(url); events.push('create'); return url; },
      revokeObjectURL: (url: string) => { revoked.push(url); events.push('revoke'); },
    },
    document: {
      createElement: (tag: string) => {
        assert.equal(tag, 'a'); createLinkHook?.();
        const link = { href: '', download: '', click: () => {
          events.push('click'); if (clickFailure) throw clickFailure;
          downloads.push({ href: link.href, download: link.download }); clickHook?.();
        } };
        return link;
      },
    },
  });
  new Script(compiled, { filename: 'PaidInvoicesReportClient.actual.cjs' }).runInContext(context);
  function render() { cursor = 0; return module.exports.default(); }
  function find(predicate: (node: Element) => boolean) {
    const node = children(render()).find(predicate); assert(node, 'Expected a matching actual UI element'); return node;
  }
  const button = (label: string) => find(node => node.type === 'button' && text(node) === label);
  const change = (label: string, value: string) => { find(node => node.type === 'input' && node.props['aria-label'] === label).props.onChange({ target: { value } }); render(); };
  const submit = () => find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }) as Promise<void> | undefined;
  const flushMicrotasks = () => { while (microtasks.length) microtasks.shift()!(); };
  render();
  return {
    render, find, button, change, submit, calls, downloads, created, revoked, events, microtasks,
    html: () => renderToStaticMarkup(render()), flushMicrotasks,
    onCreateLink: (fn: () => void) => { createLinkHook = fn; }, onClick: (fn: () => void) => { clickHook = fn; },
    failClick: (error: Error) => { clickFailure = error; },
    unmount: () => { cleanups.forEach(fn => fn()); flushMicrotasks(); },
  };
}
async function load(ui: ReturnType<typeof harness>, body: unknown = report()) {
  const pending = ui.submit(); assert(pending, 'La consulta explícita debe ejecutar el handler async');
  ui.calls[ui.calls.length - 1].pending.resolve(jsonResponse(body)); await pending;
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('ejecución real: sin fetch inicial y consulta explícita con cliente literal y fechas inclusivas', async () => {
  const ui = harness(); assert.equal(ui.calls.length, 0); assert.match(ui.html(), /Indica el periodo y pulsa/);
  assert.doesNotMatch(ui.html(), /Descargar Excel/);
  ui.change('Cliente exacto', '  Cliente literal  '); ui.change('Fecha desde', '2026-11-01'); ui.change('Fecha hasta', '2026-11-30');
  assert.equal(ui.calls.length, 0);
  const pending = ui.submit(); assert.equal(ui.calls.length, 1);
  const params = new URL(ui.calls[0].url, 'https://offline.invalid').searchParams;
  assert.equal(params.get('cliente'), '  Cliente literal  '); assert.equal(params.get('desde'), '2026-11-01'); assert.equal(params.get('hasta'), '2026-11-30');
  assert.equal(params.get('informe'), 'cobradas'); assert.equal(params.get('page'), '1'); assert.equal(params.get('limit'), '50'); assert.equal(params.get('formato'), 'json');
  assert.equal(ui.button('Consultando…').props.disabled, true);
  ui.calls[0].pending.resolve(jsonResponse()); await pending; assert.equal(ui.button('Descargar Excel').props.disabled, false); ui.unmount();
});

test('ejecución real: KPIs top-level globales con más facturas que la página y claves invoiceId', async () => {
  const ui = harness(); await load(ui, report({ items: [row, { ...row, invoiceId: 'invoice-b', numFactura: row.numFactura }] }));
  const html = ui.html(); assert.match(html, /Número de facturas<\/p><p[^>]*>101<\/p>/);
  assert.match(html, /Total facturado<\/p><p[^>]*>1234,56/); assert.match(html, /Cobro confirmado<\/p><p[^>]*>1234,56/);
  assert.match(html, /Diferencia de caja<\/p><p[^>]*>-2,50/); assert.match(html, /Página 1 de 3/);
  assert.match(html, /0 devueltas<\/strong>, 7 pendientes de cobro \(incluyen 2 parciales\) y 3 por revisar/);
  assert.match(html, /Faltan extractos de algunas cuentas bancarias/); assert.match(html, /Extractos actualizados: 2 de 4 cuentas/);
  const tbody = ui.find(node => node.type === 'tbody');
  assert.deepEqual(children(tbody.props.children).filter(node => node.type === 'tr').map(node => node.key), ['invoice-a', 'invoice-b']);
  assert.equal((html.match(/>F-001<\/td>/g) ?? []).length, 2); ui.unmount();
});

test('ejecución real: importes negativos y null permanecen firmados y Sin dato', async () => {
  const base = report(); const ui = harness();
  await load(ui, report({
    summary: { ...base.summary, facturado: aggregate(null), cobroDocumentalConfirmado: aggregate(-12345), diferenciasCaja: { atribuible: aggregate(null), sinAtribuir: aggregate(null) } },
    items: [{ ...row, cliente: null, numFactura: null, targetCents: -12345, paidDocumentaryCents: -12345 }],
  }));
  const html = ui.html(); assert.match(html, /Total facturado<\/p><p[^>]*>Sin dato/);
  assert.match(html, /Cobro confirmado<\/p><p[^>]*>-123,45/); assert.match(html, /Diferencia de caja<\/p><p[^>]*>Sin dato/);
  assert.equal((html.match(/>-123,45/g) ?? []).length, 3); assert.match(html, /<td[^>]*>Sin dato<\/td>/);
  assert(ui.button('Descargar Excel')); ui.unmount();
});

test('ejecución real: estado vacío explícito en tbody sin certificar facturas', async () => {
  const base = report(); const ui = harness();
  await load(ui, report({ total: 0, totalPages: 0, items: [], summary: { ...base.summary, invoicesTotal: 0, cobradasCalculadas: 0, facturado: aggregate(0), cobroDocumentalConfirmado: aggregate(0), diferenciasCaja: { atribuible: aggregate(0), sinAtribuir: aggregate(null) } } }));
  const html = ui.html(); assert.match(html, /<tbody[^>]*><tr><td colSpan="7"/i);
  assert.match(html, /No hay facturas cobradas en esta página del periodo consultado/);
  assert.doesNotMatch(html, /bg-green-100/); assert.match(html, /Número de facturas<\/p><p[^>]*>0<\/p>/); ui.unmount();
});

test('ejecución real: wrapper inventado, summary ausente, base de fecha o paginación inválidas se rechazan', async () => {
  const base = report();
  const { summary: _summary, ...withoutSummary } = base;
  const cases: unknown[] = [
    { ...withoutSummary, report: { summary: base.summary, items: base.items, excluded: base.excluded } },
    withoutSummary, { ...base, summary: { totalFacturado: aggregate(100), totalCobrado: aggregate(100), count: 1 } },
    { ...base, dateBasis: 'FECHA_COBRO' }, { ...base, summary: { ...base.summary, facturado: { cents: '123456' } } },
    { ...base, summary: { ...base.summary, diferenciasCaja: null } }, { ...base, page: 0 }, { ...base, page: 2 },
    { ...base, limit: 0 }, { ...base, limit: 25 }, { ...base, total: -1 }, { ...base, totalPages: 2 },
    { ...base, total: 100 }, { ...base, items: 'not rows' }, { ...base, items: Array.from({ length: 51 }, (_, i) => ({ ...row, invoiceId: String(i) })) },
  ];
  for (const body of cases) {
    const ui = harness(); await load(ui, body); assert.match(ui.html(), /role="alert"/); assert.match(ui.html(), /formato esperado/);
    assert.doesNotMatch(ui.html(), /Descargar Excel|bg-green-100/); ui.unmount();
  }
});

test('ejecución real: filas malformadas no obtienen certificado de cobro confirmado', async () => {
  for (const extra of [
    { invoiceId: '' }, { invoiceId: null }, { numFactura: 42 }, { cliente: {} }, { fechaEmisionISO: 'not a date' },
    { targetCents: null }, { paidDocumentaryCents: 12344 }, { targetCents: 0, paidDocumentaryCents: 0 },
    { cashCents: '0' }, { attributableCashDifferenceCents: undefined }, { paymentSources: [] },
    { paymentSources: ['inventada'] }, { paymentState: 'PENDIENTE_COBRO' }, { remainingCents: 1 },
  ]) {
    const ui = harness(); await load(ui, report({ items: [{ ...row, ...extra } as typeof row] }));
    assert.match(ui.html(), /formato esperado/); assert.doesNotMatch(ui.html(), /bg-green-100|Descargar Excel/); ui.unmount();
  }
  const ui = harness(); await load(ui, report({ items: [row, { ...row }] })); assert.match(ui.html(), /formato esperado/); ui.unmount();
});

test('ejecución real: no-ok y HTML/login no admiten informe ni Excel', async () => {
  for (const reply of [new Response('forbidden', { status: 403 }), new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }), new Response('bad', { status: 500 })]) {
    const ui = harness(); const pending = ui.submit(); ui.calls[0].pending.resolve(reply); await pending;
    assert.match(ui.html(), /role="alert"/); assert.doesNotMatch(ui.html(), /Descargar Excel/); assert.equal(ui.calls.length, 1); ui.unmount();
  }
});

test('ejecución real: periodo inválido no consulta y siguiente consulta explícita limpia el error', async () => {
  const ui = harness(); ui.change('Fecha desde', '2026-12-31'); ui.change('Fecha hasta', '2026-01-01'); await ui.submit();
  assert.equal(ui.calls.length, 0); assert.match(ui.html(), /periodo de emisión válido y ordenado/);
  ui.change('Fecha hasta', '2026-12-31'); assert.doesNotMatch(ui.html(), /role="alert"/); await load(ui); assert(ui.button('Descargar Excel')); ui.unmount();
});

test('ejecución real: consulta diferida → editar filtro → respuesta antigua no restaura resultado ni exportación', async () => {
  const ui = harness(); const old = ui.submit(); ui.change('Cliente exacto', 'nuevo');
  assert.equal(ui.calls[0].init.signal?.aborted, true); assert.equal(ui.button('Consultar').props.disabled, false);
  ui.calls[0].pending.resolve(jsonResponse()); await old;
  assert.doesNotMatch(ui.html(), /Número de facturas|Descargar Excel|role="alert"/);
  assert.equal(ui.calls.length, 1); ui.unmount();
});

test('ejecución real: json diferido y consulta vieja fallida no pisan la nueva consulta o su error', async () => {
  const ui = harness(); const body = deferred<unknown>(); const old = ui.submit();
  ui.calls[0].pending.resolve({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: () => body.promise } as Response); await tick();
  ui.change('Cliente exacto', 'nuevo'); const current = ui.submit(); ui.calls[1].pending.resolve(jsonResponse()); await current;
  body.resolve(report({ items: [{ ...row, numFactura: 'ANTIGUA' }] })); await old;
  assert.match(ui.html(), /F-001/); assert.doesNotMatch(ui.html(), /ANTIGUA|role="alert"/);
  const olderFailure = ui.submit(); ui.change('Cliente exacto', 'otro'); const newerFailure = ui.submit();
  ui.calls[3].pending.resolve(new Response('forbidden', { status: 403 })); await newerFailure;
  ui.calls[2].pending.reject(new Error('fallo antiguo')); await olderFailure;
  assert.match(ui.html(), /No tienes permiso/); assert.doesNotMatch(ui.html(), /fallo antiguo/); ui.unmount();
});

test('ejecución real: consulta/paginación invalida Excel viejo y usa summary global de página nueva', async () => {
  const ui = harness(); await load(ui); const oldDownload = ui.button('Descargar Excel').props.onClick;
  const pending = ui.button('Siguiente').props.onClick(); assert.equal(ui.calls.length, 2);
  assert.doesNotMatch(ui.html(), /Descargar Excel/); await oldDownload(); assert.equal(ui.calls.length, 2);
  const params = new URL(ui.calls[1].url, 'https://offline.invalid').searchParams; assert.equal(params.get('page'), '2');
  ui.calls[1].pending.resolve(jsonResponse(report({ page: 2, items: [{ ...row, invoiceId: 'page-2', numFactura: 'F-PAGINA-2' }] }))); await pending;
  assert.match(ui.html(), /Página 2 de 3/); assert.match(ui.html(), /F-PAGINA-2/); assert.match(ui.html(), /Número de facturas<\/p><p[^>]*>101/);
  await oldDownload(); assert.equal(ui.calls.length, 2); assert.equal(ui.button('Descargar Excel').props.disabled, false); ui.unmount();
});

test('ejecución real: Excel sólo del applied capturado, MIME exacto, click y revocación posterior sin fuga', async () => {
  const ui = harness(); ui.change('Cliente exacto', ' cliente exacto '); await load(ui);
  const handler = ui.button('Descargar Excel').props.onClick; const pending = handler(); await handler();
  assert.equal(ui.calls.length, 2); assert.equal(ui.button('Preparando…').props.disabled, true);
  const params = new URL(ui.calls[1].url, 'https://offline.invalid').searchParams;
  assert.equal(params.get('cliente'), ' cliente exacto '); assert.equal(params.get('formato'), 'xlsx'); assert.equal(params.get('page'), '1');
  assert.equal((ui.calls[1].init.headers as Record<string, string>).Accept, XLSX_MIME);
  ui.calls[1].pending.resolve(xlsxResponse()); await pending;
  assert.deepEqual(ui.downloads, [{ href: 'blob:offline-0', download: 'facturas-cobradas.xlsx' }]);
  assert.deepEqual(ui.events, ['create', 'click']); assert.equal(ui.revoked.length, 0); assert.equal(ui.microtasks.length, 1);
  ui.flushMicrotasks(); assert.deepEqual(ui.revoked, ui.created); assert.deepEqual(ui.events, ['create', 'click', 'revoke']);
  assert.equal(ui.button('Descargar Excel').props.disabled, false); assert.doesNotMatch(ui.html(), /role="alert"/); ui.unmount();
});

test('ejecución real: MIME text/plain, JSON, HTML y variantes no exactas rechazan sin blob ni click', async () => {
  for (const mime of ['text/plain', 'application/json', 'text/html', 'application/octet-stream', `${XLSX_MIME}; charset=utf-8`, XLSX_MIME.toUpperCase(), '']) {
    const ui = harness(); await load(ui); let blobCalls = 0; const pending = ui.button('Descargar Excel').props.onClick();
    ui.calls[1].pending.resolve({ ok: true, headers: new Headers({ 'content-type': mime }), blob: async () => { blobCalls++; return new Blob(); } } as Response); await pending;
    assert.match(ui.html(), /La respuesta no es un Excel válido/); assert.equal(blobCalls, 0);
    assert.equal(ui.downloads.length, 0); assert.equal(ui.created.length, 0); assert.equal(ui.button('Descargar Excel').props.disabled, false); ui.unmount();
  }
});

test('ejecución real: Excel diferido → editar filtro aborta ambas consultas y no descarga ni añade error', async () => {
  const ui = harness(); await load(ui); const pending = ui.button('Descargar Excel').props.onClick();
  ui.change('Cliente exacto', 'nuevo'); assert.equal(ui.calls[1].init.signal?.aborted, true);
  ui.calls[1].pending.resolve(xlsxResponse()); await pending;
  assert.equal(ui.downloads.length, 0); assert.equal(ui.created.length, 0); assert.doesNotMatch(ui.html(), /Descargar Excel|Preparando|role="alert"/); ui.unmount();
});

test('ejecución real: blob diferido → editar filtro impide creación de URL y click antiguos', async () => {
  const ui = harness(); await load(ui); const blob = deferred<Blob>(); const pending = ui.button('Descargar Excel').props.onClick();
  ui.calls[1].pending.resolve({ ok: true, headers: new Headers({ 'content-type': XLSX_MIME }), blob: () => blob.promise } as Response); await tick();
  ui.change('Fecha desde', '2026-02-01'); blob.resolve(new Blob(['old'])); await pending;
  assert.equal(ui.created.length, 0); assert.equal(ui.downloads.length, 0); assert.doesNotMatch(ui.html(), /role="alert"/); ui.unmount();
});

test('ejecución real: fallo de Excel viejo no introduce error ni resetea una exportación nueva', async () => {
  const ui = harness(); await load(ui); const old = ui.button('Descargar Excel').props.onClick();
  ui.change('Cliente exacto', 'nuevo'); await load(ui); const current = ui.button('Descargar Excel').props.onClick();
  assert.equal(ui.calls.length, 4); ui.calls[1].pending.reject(new Error('fallo Excel antiguo')); await old;
  assert.equal(ui.button('Preparando…').props.disabled, true); assert.doesNotMatch(ui.html(), /role="alert"|fallo Excel antiguo/);
  ui.calls[3].pending.resolve(xlsxResponse()); await current; assert.equal(ui.downloads.length, 1); ui.flushMicrotasks(); assert.deepEqual(ui.revoked, ui.created); ui.unmount();
});

test('ejecución real: éxito de Excel viejo tras nueva consulta no resetea el Excel nuevo', async () => {
  const ui = harness(); await load(ui); const old = ui.button('Descargar Excel').props.onClick();
  const query = ui.submit(); assert.equal(ui.calls[1].init.signal?.aborted, true); ui.calls[2].pending.resolve(jsonResponse()); await query;
  const current = ui.button('Descargar Excel').props.onClick(); ui.calls[1].pending.resolve(xlsxResponse()); await old;
  assert.equal(ui.button('Preparando…').props.disabled, true); assert.equal(ui.downloads.length, 0);
  ui.calls[3].pending.resolve(xlsxResponse()); await current; assert.equal(ui.downloads.length, 1); ui.flushMicrotasks(); assert.deepEqual(ui.revoked, ui.created); ui.unmount();
});

test('ejecución real: fallos actuales de Excel se muestran y no-ok no se descarga', async () => {
  for (const failure of [new Error('fallo actual'), new Response('fail', { status: 500 })]) {
    const ui = harness(); await load(ui); const pending = ui.button('Descargar Excel').props.onClick();
    if (failure instanceof Error) ui.calls[1].pending.reject(failure); else ui.calls[1].pending.resolve(failure);
    await pending; assert.match(ui.html(), /role="alert"/); assert.equal(ui.downloads.length, 0); assert.equal(ui.button('Descargar Excel').props.disabled, false); ui.unmount();
  }
});

test('ejecución real: cambio antes de click no dispara descarga y siempre revoca la URL creada', async () => {
  const ui = harness(); await load(ui); ui.onCreateLink(() => ui.change('Cliente exacto', 'nuevo'));
  const pending = ui.button('Descargar Excel').props.onClick(); ui.calls[1].pending.resolve(xlsxResponse()); await pending;
  assert.equal(ui.created.length, 1); assert.equal(ui.downloads.length, 0); ui.flushMicrotasks(); assert.deepEqual(ui.revoked, ui.created);
  assert.doesNotMatch(ui.html(), /role="alert"|Descargar Excel/); ui.unmount();
});

test('ejecución real: click que falla revoca URL y cambio durante click no añade error al reset', async () => {
  const failed = harness(); await load(failed); failed.failClick(new Error('click fallido'));
  const failure = failed.button('Descargar Excel').props.onClick(); failed.calls[1].pending.resolve(xlsxResponse()); await failure;
  assert.match(failed.html(), /click fallido/); failed.flushMicrotasks(); assert.deepEqual(failed.revoked, failed.created); failed.unmount();
  const changed = harness(); await load(changed); changed.onClick(() => changed.change('Cliente exacto', 'nuevo'));
  const pending = changed.button('Descargar Excel').props.onClick(); changed.calls[1].pending.resolve(xlsxResponse()); await pending;
  changed.flushMicrotasks(); assert.deepEqual(changed.revoked, changed.created); assert.doesNotMatch(changed.html(), /role="alert"|Preparando/); changed.unmount();
});

test('ejecución real: desmontaje aborta consulta/Excel y sus respuestas no actúan después', async () => {
  const querying = harness(); const query = querying.submit(); querying.unmount(); assert.equal(querying.calls[0].init.signal?.aborted, true);
  querying.calls[0].pending.resolve(jsonResponse()); await query; assert.doesNotMatch(querying.html(), /Descargar Excel|Número de facturas/);
  const exporting = harness(); await load(exporting); const pending = exporting.button('Descargar Excel').props.onClick(); exporting.unmount();
  assert.equal(exporting.calls[1].init.signal?.aborted, true); exporting.calls[1].pending.resolve(xlsxResponse()); await pending;
  assert.equal(exporting.downloads.length, 0); assert.equal(exporting.created.length, 0); assert.doesNotMatch(exporting.html(), /role="alert"/);
});

test('ejecución real: banco actualizado expresa el corte real sin códigos internos', async () => {
  const ui = harness(); await load(ui, report({ bankCoverage: { status: 'KNOWN', asOf: '2026-11-20', activeAccountCount: 5, accountsWithKnownCutoff: 5 } }));
  assert.match(ui.html(), /Banco actualizado hasta el 20\/11\/2026/)
  assert.doesNotMatch(ui.html(), /Cobertura bancaria:|KNOWN|PARTIAL|UNKNOWN/)
  ui.unmount()
})

test('ejecución real: remesa e ISP aparecen como fuentes y se distinguen devueltas y pendientes', async () => {
  const ui = harness(); await load(ui, report({
    items: [{ ...row, paymentSources: ['REMESA', 'ISP', 'RECOBRO'], paymentDateISO: '2026-11-02', contractReferences: ['PC25-00599'] }],
    excluded: { pending: 2, partiallyPaid: 1, review: 1, returned: 1 },
    monthly: [{ month: '2026-10', invoiceCount: 101, totalCents: 123456 }],
    returnedItems: [{ invoiceId: 'returned', numFactura: 'DEV-001', cliente: 'Draxton', fechaEmisionISO: '2026-10-01', targetCents: 500, reason: 'Recibo devuelto por el banco.' }],
    pendingItems: [{ invoiceId: 'pending', numFactura: 'PEND-001', cliente: 'Draxton', fechaEmisionISO: '2026-10-01', targetCents: 700, reason: 'No consta cobro completo.' }],
  }));
  const html = ui.html()
  assert.match(html, /Remesa bancaria · Cobrada en ISP/); assert.match(html, /Cobro: 02\/11\/2026/)
  assert.match(html, /Recobro bancario/)
  assert.match(html, /PC25-00599/); assert.match(html, /1 devueltas/); assert.match(html, /2 pendientes de cobro/)
  assert.match(html, /DEV-001/); assert.match(html, /PEND-001/); assert.match(html, /Recibo devuelto por el banco/)
  assert.match(html, /Facturas cobradas por mes de emisión/); assert.match(html, /2026-10/)
  assert.doesNotMatch(html, /B4_DIRECTO|B4_REMESA/)
  ui.unmount()
})

test('ejecución real: Todo Draxton consulta y exporta el grupo completo sin cliente literal', async () => {
  const ui = harness(); ui.change('Cliente exacto', 'DRAXTON')
  ui.find(node => node.type === 'input' && node.props['aria-label'] === 'Todo el grupo Draxton').props.onChange({ target: { checked: true } })
  assert.equal(ui.calls.length, 0)
  const pending = ui.submit(); assert(pending)
  const params = new URL(ui.calls[0].url, 'https://offline.invalid').searchParams
  assert.equal(params.get('grupo'), 'DRAXTON'); assert.equal(params.has('cliente'), false)
  ui.calls[0].pending.resolve(jsonResponse()); await pending
  const download = ui.button('Descargar Excel').props.onClick()
  const excel = new URL(ui.calls[1].url, 'https://offline.invalid').searchParams
  assert.equal(excel.get('grupo'), 'DRAXTON'); assert.equal(excel.has('cliente'), false)
  ui.calls[1].pending.resolve(xlsxResponse()); await download; ui.unmount()
})
