import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import * as reconciliation from '../lib/rentabilidad/reconciliation-types';
import { buildPublishedPeriodModel } from '../app/admin/rentabilidad/published-period-model';
import * as summaryFormat from '../app/admin/rentabilidad/summary-format';

// SYNTHETIC_OFFLINE_ONLY. The actual notice, page, clients, _shared reader and
// annual reader execute inside closed VMs. No database, session, real HTTP or env.
const root = path.resolve(__dirname, '..');
const app = 'app/admin/rentabilidad/';
const status = { servedRevision: '12', currentRevision: '13', pending: true, sourceHash: 'a'.repeat(64), phase: 'QUEUED' };
const source = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const compile = (file: string) => ts.transpileModule(source(file), { fileName: file, reportDiagnostics: true,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
const tick = () => new Promise(resolve => setImmediate(resolve));
const ok = (data: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => data });
function frozen<T>(x: T): T { if (x && typeof x === 'object') { Object.values(x).forEach(frozen); Object.freeze(x); } return x; }
function nodes(x: any): React.ReactElement<any>[] {
  if (Array.isArray(x)) return x.flatMap(nodes);
  return React.isValidElement<any>(x) ? [x, ...nodes(x.props.children)] : [];
}
function text(x: any): string { return Array.isArray(x) ? x.map(text).join('') : React.isValidElement<any>(x) ? text(x.props.children) : x == null ? '' : String(x); }
function button(tree: any, label: string) { const found = nodes(tree).find(n => n.type === 'button' && text(n) === label); assert.ok(found, label); return found; }
function labelled(tree: any, label: string) { const found = nodes(tree).find(n => n.props['aria-label'] === label); assert.ok(found, label); return found; }
function browser(file: string, props: any, handler?: (url: string, init: RequestInit) => Promise<any>) {
  const states: any[] = [], refs: any[] = [], effects: Array<() => any> = [], cache = new Map<string, any>();
  const requests: Array<{ url: string; init: RequestInit }> = [];
  let index = 0, refIndex = 0, active = false, effectSeen = false, reloads = 0;
  const react = { ...React,
    useState(initial: any) { if (!active) return React.useState(initial); const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(initial: any) { if (!active) return React.useRef(initial); const i = refIndex++; return refs[i] ?? (refs[i] = { current: initial }); },
    useMemo(fn: () => any, deps: any[]) { return active ? fn() : React.useMemo(fn, deps); },
    useEffect(fn: () => any, deps: any[]) { if (!active) return React.useEffect(fn, deps); if (!effectSeen) effects.push(fn); },
  };
  function load(name: string): any {
    if (cache.has(name)) return cache.get(name);
    assert.ok([app + 'DerivedPublicationNotice.tsx', app + 'FastSummaryClient.tsx', app + 'PublishedPeriodClient.tsx', app + 'ReconciliationPanel.tsx', 'components/io-ui/kit.tsx'].includes(name), name);
    const module = { exports: {} as any }; cache.set(name, module.exports);
    const compiled = compile(name); assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
    vm.runInNewContext(compiled.outputText, { module, exports: module.exports, URLSearchParams, AbortController, TextEncoder, Uint8Array, crypto: webcrypto,
      setTimeout() { throw Error('OFFLINE_TIMER_FORBIDDEN'); }, setInterval() { throw Error('OFFLINE_POLLING_FORBIDDEN'); }, clearTimeout() {}, console,
      window: { location: { hash: '', pathname: '/admin/rentabilidad', search: '', reload() { reloads++; } }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {} },
      fetch(url: string, init: RequestInit) { requests.push({ url, init }); if (!handler) throw Error('REAL_NETWORK_FORBIDDEN'); return handler(url, init); },
      require(importName: string) {
        if (importName === 'react') return react;
        if (importName === 'react/jsx-runtime') return jsx;
        if (importName === 'next/dynamic') return { __esModule: true, default: () => () => null };
        if (importName === '@/lib/rentabilidad/reconciliation-types') return reconciliation;
        if (importName === '@/components/io-ui/kit') return load('components/io-ui/kit.tsx');
        if (importName === './DerivedPublicationNotice') return load(app + 'DerivedPublicationNotice.tsx');
        if (importName === './summary-format') return summaryFormat;
        if (importName === './fonts') return { ioFontClasses: '' };
        if (importName.endsWith('.css')) return {};
        // These separately covered visual-only siblings are outside this contract.
        if (['./CompactBusinessSummary', './StructureGroupPanel', './PeriodModeSelector', './CostReviewPanel'].includes(importName)) return { __esModule: true, default: () => null, CostReviewLink: () => null, COMPACT_SUMMARY_COLUMNS: [] };
        if (importName === './FastSummaryClient') return load(app + 'FastSummaryClient.tsx');
        throw Error(`FORBIDDEN_BROWSER_IMPORT:${importName}`);
      },
    }, { filename: name });
    cache.set(name, module.exports); return module.exports;
  }
  const ui = load(app + file);
  function render() { index = 0; refIndex = 0; active = true; try { return ui.default(props); } finally { active = false; effectSeen = true; } }
  return { requests, render, html: () => renderToStaticMarkup(render()), reloads: () => reloads,
    async effects() { render(); for (const effect of effects.splice(0)) effect(); await tick(); },
  };
}
class OfflineError extends Error { constructor(public code: string, public status = 400) { super(code); } }
const forbiddenServerImports: string[] = [];
test.afterEach(() => assert.deepEqual(forbiddenServerImports.splice(0), [], 'Ningún import prohibido puede quedar oculto por un MISS saneado'));
function server(file: string, mocks: Record<string, unknown>) {
  const module = { exports: {} as any };
  const compiled = compile(file); assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  vm.runInNewContext(compiled.outputText, { module, exports: module.exports, URLSearchParams, URL, Buffer, console: { info() {} },
    process: { env: {} }, require(name: string) {
      if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
      forbiddenServerImports.push(`${file}:${name}`); throw Error(`FORBIDDEN_SERVER_IMPORT:${name}`);
    },
  }, { filename: file });
  return module.exports;
}
function annualFixture(year = '2026', closed = 11) {
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const metric = (id: string) => ({ id, income: 0, cost: 0, knownCost: 0, estimatedCost: 0, margin: 0, marginIncome: 0,
    excludedMarginIncome: 0, personal: 0, afterPersonal: 0, marginPct: null, afterPersonalMarginPct: null, status: 'REAL' });
  const period = (month: string) => ({ month, blocks: ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA'].map(metric),
    total: metric('TOTAL'), unclassified: metric('SIN_CLASIFICAR'), reconciliation: { overlap: 'UNKNOWN', fiscalReconciled: false, ledgerToAnalyticalDifference: 0 },
    periodState: { state: month <= months[closed - 1] ? 'CERRADO' : 'ABIERTO', reason: 'Synthetic' } });
  const periods = months.map(period);
  const reports = months.map((month, i) => ({ period: month, mode: 'real', clients: [], products: [],
    businessBlocks: { period: month, engine: 'synthetic', selected: periods[i], months: periods }, controls: {}, alerts: [], runs: [] }));
  const summary = { period: `${year}-12`, engine: 'synthetic', revision: '12', projectionHash: 'synthetic', preparedAt: '2026-12-01',
    snapshot: { id: 'synthetic', version: 1, sourceHash: 'b'.repeat(64) },
    selected: periods[11], selectedMaterial: null, ytdMaterial: null,
    ytd: { ...periods[closed - 1], closedThrough: months[closed - 1], excludedOpenMonths: months.slice(closed), periodState: { state: closed === 12 ? 'CERRADO' : 'ACUMULADO_CERRADO' } } };
  return { summary, reports, publicationStatus: { ...status } };
}
function annualHarness() {
  const calls: string[] = [], state = { allowed: true, environment: 'STAGING', fixture: annualFixture(), missing: false, legacyMissing: false };
  const read = server('lib/rentabilidad/published-period-read.ts', {
    '@prisma/client': { Prisma: { sql() { throw Error('PRIVATE_SQL_FORBIDDEN_IN_DURABLE_BRANCH'); } } },
    './types': { RentabilidadError: OfflineError },
    './auth': { async requireRentabilidadAdmin() { calls.push('acl'); return state.allowed ? { userId: 3 } : { error: { status: 403 } }; } },
    './detail-cache-store': { detailCacheEnvironment() { calls.push('environment'); return state.environment; }, async readPublishedDetailReports(months: string[], revision: string) {
      calls.push('legacy-details'); assert.equal(state.fixture.summary.period.slice(0, 4), '2027'); assert.equal(revision, state.fixture.summary.revision);
      assert.deepEqual(Array.from(months), state.fixture.reports.slice(0, 11).map(r => r.period)); return state.fixture.reports.filter(r => months.includes(r.period));
    } },
    './durable-runtime-read': { async readDurableRuntimePresentation(period: string, kind: 'summary' | 'report') {
      calls.push(`summary:${period}:${kind}`); assert.equal(period, '2026-12'); assert.equal(kind, 'summary');
      return state.missing ? null : { payload: state.fixture.summary, publicationStatus: state.fixture.publicationStatus };
    }, async readDurableRuntimeYear(year: string) { calls.push(`year:${year}`); assert.equal(year, '2026'); assert.equal(state.fixture.reports.length, 12); return state.missing ? null : state.fixture; } },
    './runtime-presentation-production': { productionRuntimePresentationConfigured() { calls.push('production-config'); return false; },
      readProductionRuntimePresentation() { throw Error('PRODUCTION_RUNTIME_FALLBACK_FORBIDDEN'); }, readProductionRuntimeSource() { throw Error('PRIVATE_SOURCE_FORBIDDEN'); } },
    './runtime-presentation-store': { async readRuntimePresentation(period: string, kind: 'summary' | 'report') {
      calls.push('legacy-runtime-summary'); assert.equal(state.environment, 'STAGING'); assert.equal(period, '2027-12'); assert.equal(kind, 'summary'); return null;
    } },
    './fast-summary-store': { async readFastSummary(period: string) { calls.push('legacy-summary'); assert.equal(state.environment, 'STAGING'); assert.equal(period, '2027-12'); return state.legacyMissing ? null : state.fixture.summary; } },
    './fast-summary-production': { async readProductionFastSummary() { calls.push('production-summary'); throw Error('NATIVE_SUMMARY_FALLBACK_FORBIDDEN'); } },
    './reconciliation-report': { async readReconciliationReports(reports: typeof state.fixture.reports, pin: { revision: string }) { calls.push('legacy-reconciliation'); assert.equal(pin.revision, state.fixture.summary.revision); return reports; } },
    './annual-services-store': { async readAnnualServicesReports(reports: typeof state.fixture.reports, pin: { revision: string }) { calls.push('legacy-annual'); assert.equal(pin.revision, state.fixture.summary.revision); return reports; } },
    '../../app/admin/rentabilidad/published-period-model': { buildPublishedPeriodModel(input: Parameters<typeof buildPublishedPeriodModel>[0]) { calls.push('model'); return buildPublishedPeriodModel(input); } },
  });
  return { calls, state, read };
}
function reconciliationFixture(pending = true) {
  return reconciliation.PROVIDERS.map(provider => ({ schema: reconciliation.RECONCILIATION_SCHEMA, provider, year: '2026', month: null,
    months: [], contracts: [], lines: [], history: [], rules: [], googleCoverage: [], persistenceAvailable: true, notes: [],
    publicationStatus: { ...status, pending }, totals: { observedCents: '0', assignedCents: '0', residualCents: '0', unknownLines: 0 },
    alerts: provider === 'ZOOM' ? [{ key: 'negative', provider, month: '2026-11', clientCode: 'SYNTHETIC-C', type: 'CLIENT_NEGATIVE_MARGIN', amountCents: '-2345', message: 'Margen REAL negativo', state: 'open', reason: null, version: 0, hash: null }] : [],
  }));
}

test('aviso exacto, metadata inmutable y pending=false/ausente oculto sin HTTP', () => {
  const input = frozen({ ...status }), h = browser('DerivedPublicationNotice.tsx', { publicationStatus: input });
  assert.match(h.html(), /pendiente de actualizar \(revisión 12 → 13\)/);
  assert.equal(h.requests.length, 0); assert.equal(JSON.stringify(input), JSON.stringify(status));
  for (const publicationStatus of [undefined, null, { ...status, pending: false }]) assert.equal(browser('DerivedPublicationNotice.tsx', { publicationStatus }).html(), '');
});
test('POST explícito same-origin/no-store sin rebuild ni polling; doble clic produce una sola solicitud', async () => {
  let finish!: (data: any) => void;
  const h = browser('DerivedPublicationNotice.tsx', { publicationStatus: status }, () => new Promise(resolve => { finish = resolve; }));
  const click = button(h.render(), 'Actualizar publicación').props.onClick; click(); click();
  assert.equal(h.requests.length, 1); const request = h.requests[0];
  assert.equal(request.url, '/api/admin/rentabilidad/derived-publication'); assert.equal(request.init.method, 'POST');
  assert.equal(request.init.credentials, 'same-origin'); assert.equal(request.init.cache, 'no-store'); assert.deepEqual(JSON.parse(String(request.init.body)), { action: 'request' });
  assert.equal(request.init.headers['Content-Type'], 'application/json'); assert.equal(button(h.render(), 'Solicitando actualización…').props.disabled, true);
  finish({ ok: true, json: async () => ({ pending: true, revision: '13', phase: 'QUEUED' }) }); await tick();
  assert.equal(button(h.render(), 'Actualización solicitada').props.disabled, true); assert.match(h.html(), /último paquete coherente/);
  assert.equal(h.reloads(), 0); assert.equal(h.requests.length, 1);
});
test('solo lectura y ACL 403 no solicitan login ni retry automático; la lectura permanece', async () => {
  const readonly = browser('DerivedPublicationNotice.tsx', { publicationStatus: status, readOnly: true });
  const b = button(readonly.render(), 'Actualizar publicación'); assert.equal(b.props.disabled, true); b.props.onClick(); await tick(); assert.equal(readonly.requests.length, 0);
  const denied = browser('DerivedPublicationNotice.tsx', { publicationStatus: status }, async () => ({ ok: false, status: 403 }));
  button(denied.render(), 'Actualizar publicación').props.onClick(); await tick(); assert.match(denied.html(), /No tienes permiso/);
  assert.equal(denied.requests.length, 1); assert.equal(denied.reloads(), 0); assert.doesNotMatch(denied.html(), /login|Actuar como/);
});
test('clientes mensual y anual renderizan el componente real, sin GET implícito y sin tocar resumen sellado', async () => {
  for (const file of ['FastSummaryClient.tsx', 'PublishedPeriodClient.tsx']) {
    const summary = frozen(annualFixture().summary), before = JSON.stringify(summary);
    const h = browser(file, { initialSummary: summary, publicationStatus: status }); assert.match(h.html(), /pendiente de actualizar \(revisión 12 → 13\)/);
    await h.effects(); assert.equal(h.requests.length, 0); assert.equal(JSON.stringify(summary), before);
  }
});
test('conciliación pending bloquea guardar incluso invocando submit; alerta negativa e historial siguen legibles', async () => {
  const data = frozen(reconciliationFixture()), before = JSON.stringify(data);
  const h = browser('ReconciliationPanel.tsx', { canWrite: true, initialData: data });
  assert.match(h.html(), /pendiente de actualizar \(revisión 12 → 13\)/); assert.match(h.html(), /Nuevas decisiones y asignaciones bloqueadas/);
  assert.match(h.html(), /−23,45 €/); assert.match(h.html(), /CLIENT_NEGATIVE_MARGIN/); assert.match(h.html(), /Historial versionado/);
  labelled(h.render(), 'Revisar alerta negative').props.onClick();
  const form = labelled(h.render(), 'Decisión de conciliación'); assert.equal(form.props.children[0].props.disabled, true);
  form.props.onSubmit({ preventDefault() {} }); await tick(); assert.equal(h.requests.length, 0);
  await h.effects(); assert.equal(h.requests.length, 0); assert.equal(JSON.stringify(data), before);
});
test('conciliación conserva recarga GET explícita y rechaza mezcla de paquetes entre proveedores', async () => {
  const data = reconciliationFixture(); const h = browser('ReconciliationPanel.tsx', { canWrite: true, initialData: data }, url => {
    const provider = new URL(`http://offline.invalid${url}`).searchParams.get('provider'); const d = structuredClone(data.find(v => v.provider === provider));
    if (provider === 'ACENS') d.publicationStatus.sourceHash = 'c'.repeat(64); return ok(d);
  });
  button(h.render(), 'Recargar lectura').props.onClick(); await tick(); await tick();
  assert.equal(h.requests.length, 4); assert.ok(h.requests.every(r => r.init.method === 'GET'));
  assert.match(h.html(), /único paquete coherente/); assert.match(h.html(), /−23,45 €/);
});
test('SSR anual lee un solo summary de diciembre con estado separado y ACL primero', async () => {
  for (const environment of ['STAGING', 'PRODUCTION']) {
    const h = annualHarness(); h.state.environment = environment; const before = JSON.stringify(h.state.fixture);
    const result = await h.read.readPublishedPeriodSummaryWithStatus('2026');
    assert.equal(result.summary, h.state.fixture.summary); assert.equal(result.publicationStatus, h.state.fixture.publicationStatus);
    assert.equal(result.summary.publicationStatus, undefined);
    assert.deepEqual(h.calls, ['acl', 'environment', 'summary:2026-12:summary']); assert.equal(JSON.stringify(h.state.fixture), before);
    h.calls.length = 0; assert.equal(await h.read.readPublishedPeriodSummary('2026'), result.summary); assert.ok(!h.calls.includes('year:2026'));
    assert.deepEqual(h.calls, ['acl', 'environment', 'summary:2026-12:summary']);
  }
});
test('API anual lee una foto de 12 informes coherentes, filtra los 11 cerrados y ejecuta modelo puro sin proyectores/rebuild', async () => {
  for (const environment of ['STAGING', 'PRODUCTION']) {
    const h = annualHarness(); h.state.environment = environment; frozen(h.state.fixture); const before = JSON.stringify(h.state.fixture);
    const result = await h.read.readPublishedPeriod('2026');
    assert.equal(h.state.fixture.reports.length, 12); assert.equal(result.model.months.length, 11); assert.equal(result.model.through, '2026-11');
    assert.equal(result.summary, h.state.fixture.summary); assert.equal(result.publicationStatus, h.state.fixture.publicationStatus);
    assert.equal(result.summary.publicationStatus, undefined);
    assert.deepEqual(h.calls, ['acl', 'environment', 'year:2026', 'model']); assert.equal(JSON.stringify(h.state.fixture), before);
  }
});
test('anual ACL actual y MISS fallan cerrado sin fallback ni reconstrucción', async () => {
  for (const environment of ['STAGING', 'PRODUCTION']) {
  for (const method of ['readPublishedPeriodSummaryWithStatus', 'readPublishedPeriod']) {
    const h = annualHarness(); h.state.environment = environment; h.state.allowed = false;
    await assert.rejects(() => h.read[method]('2026'), (e: any) => e.code === 'RENTABILIDAD_ACCESS_REQUIRED' && e.status === 403);
    assert.deepEqual(h.calls, ['acl']);
    h.state.allowed = true; h.calls.length = 0; h.state.missing = true;
    await assert.rejects(() => h.read[method]('2026'), (e: any) => e.code === 'PUBLISHED_PERIOD_SUMMARY_MISS' && e.status === 503);
    assert.ok(!h.calls.some(call => call.startsWith('legacy') || call === 'model'));
    assert.deepEqual(h.calls, ['acl', 'environment', method === 'readPublishedPeriod' ? 'year:2026' : 'summary:2026-12:summary']);
  }
  }
});
test('otros años conservan lectores anteriores y sus proyectores sin metadata fabricada', async () => {
  const h = annualHarness(); h.state.fixture = annualFixture('2027');
  const result = await h.read.readPublishedPeriod('2027'); assert.equal(result.publicationStatus, undefined);
  assert.deepEqual(h.calls, ['acl', 'environment', 'production-config', 'acl', 'environment', 'production-config', 'legacy-runtime-summary', 'legacy-summary', 'legacy-details', 'environment', 'legacy-reconciliation', 'legacy-annual', 'model']);
  assert.ok(!h.calls.some(call => call.startsWith('summary:') || call.startsWith('year:') || call === 'production-summary'));
  assert.equal(result.model.months.length, 11); assert.equal(result.model.through, '2027-11');
});
function reportHarness() {
  const calls: string[] = [], state = { allowed: true, missing: false, environment: 'STAGING', readOnly: false, liveReadOnly: false };
  const payload = frozen({ period: '2026-11', mode: 'real', summary: { marker: 'FINANCIAL_SEALED', margin: -23.45 }, runs: [] });
  const service = server('app/api/admin/rentabilidad/_shared.ts', {
    'next/server': { NextResponse: { json: (data: any, init: any) => ({ data, ...init }) } }, zod: { z: require('zod').z },
    '@/lib/rentabilidad/types': { RentabilidadError: OfflineError, monthSchema: require('zod').z.string(), INITIAL_PRODUCTS: [] },
    '@/lib/rentabilidad/report': { checkedMonth: (m: string) => m, getRentabilidadReport() { throw Error('ENGINE_FORBIDDEN'); } },
    '@/lib/rentabilidad/status': { rentabilidadAutomationStatus: () => ({}) },
    '@/lib/rentabilidad/detail-cache': { projectPublicDetailReport() { throw Error('PROJECTOR_FORBIDDEN'); } },
    '@/lib/rentabilidad/detail-cache-store': { detailCacheEnvironment: () => state.environment, readDetailCache() { throw Error('CACHE_FALLBACK_FORBIDDEN'); } },
    '@/lib/rentabilidad/detail-cache-live': { async readDetailLivePresentation() { calls.push('live'); return { readOnly: state.liveReadOnly }; }, publicDetailLivePresentation: (v: { readOnly: boolean }) => v },
    '@/lib/rentabilidad/runtime-presentation-production': { productionRuntimePresentationConfigured() { throw Error('LEGACY_CONFIG_FORBIDDEN'); }, readProductionRuntimePresentation() { throw Error('PRODUCTION_RUNTIME_FALLBACK_FORBIDDEN'); } },
    '@/lib/rentabilidad/red-cost-presentation-reader': { readRedCostPresentation() { throw Error('RED_FORBIDDEN'); } },
    '@/lib/rentabilidad/reconciliation-report': { readReconciliationReport() { throw Error('RECONCILIATION_PROJECTOR_FORBIDDEN'); } },
    '@/lib/rentabilidad/annual-services-store': { readAnnualServicesRuntime() { throw Error('ANNUAL_PROJECTOR_FORBIDDEN'); } },
    '@/lib/rentabilidad/auth': { async requireRentabilidadAdmin() { calls.push('acl'); return state.allowed ? { userId: 3, readOnly: state.readOnly } : { error: { status: 403 } }; } },
    '@/lib/rentabilidad/durable-runtime-read': { async readDurableRuntimePresentation(period: string, kind: 'summary' | 'report') {
      calls.push(`${period}:${kind}`); assert.equal(period, '2026-11'); assert.equal(kind, 'report'); return state.missing ? null : { payload, publicationStatus: status };
    } },
  });
  return { calls, state, service, payload };
}
test('report API nuevo selector STAGING/PRODUCTION conserva financial summary y metadata fuera, no reproyecta', async () => {
  for (const environment of ['STAGING', 'PRODUCTION']) {
    const h = reportHarness(); h.state.environment = environment; const before = JSON.stringify(h.payload);
    const result = await h.service.viewReport('2026-11', 'real');
    assert.equal(result.summary, h.payload.summary); assert.equal(result.summary.publicationStatus, undefined); assert.equal(result.publicationStatus, status);
    assert.equal(result.summary.margin, -23.45); assert.deepEqual(h.calls, ['acl', '2026-11:report', 'live']);
    assert.equal(result.readOnly, environment === 'PRODUCTION'); assert.equal(JSON.stringify(h.payload), before);
    for (const flag of ['readOnly', 'liveReadOnly']) {
      h.calls.length = 0; h.state[flag] = true;
      assert.equal((await h.service.viewReport('2026-11', 'real')).readOnly, true);
      assert.deepEqual(h.calls, ['acl', '2026-11:report', 'live']); h.state[flag] = false;
    }
  }
});
test('report API ACL negativo y paquete ausente jamás leen fallback ni motor', async () => {
  for (const environment of ['STAGING', 'PRODUCTION']) {
  const denied = reportHarness(); denied.state.allowed = false;
  denied.state.environment = environment;
  await assert.rejects(() => denied.service.viewReport('2026-11', 'real'), (e: any) => e.code === 'RENTABILIDAD_ACCESS_REQUIRED'); assert.deepEqual(denied.calls, ['acl']);
  const missing = reportHarness(); missing.state.missing = true;
  missing.state.environment = environment;
  await assert.rejects(() => missing.service.viewReport('2026-11', 'real'), (e: any) => e.code === 'RUNTIME_PRESENTATION_MISSING'); assert.deepEqual(missing.calls, ['acl', '2026-11:report']);
  }
});
test('contratos fuente GET/SSR: ACL existente, selectors y metadata separados; nunca queue/rebuild o copy Production', () => {
  const page = source(app + 'page.tsx'), route = source('app/api/admin/rentabilidad/route.ts'), shared = source('app/api/admin/rentabilidad/_shared.ts'), annual = source('lib/rentabilidad/published-period-read.ts');
  assert.ok(page.indexOf('await requireRentabilidadPage()') < page.indexOf('readPublishedPeriodSummaryWithStatus(year)'));
  assert.match(page, /readDurableRuntimePresentation\(period, 'summary'\)/); assert.match(page, /initialSummary=\{presentation.payload\} publicationStatus=\{presentation.publicationStatus\}/);
  assert.ok(route.indexOf('await requireRentabilidadAdmin()') < route.indexOf('readPublishedPeriod(year)'));
  assert.match(shared, /decorateReport\(\{ \.\.\.presentation.payload, \.\.\.live, readOnly: environment === 'PRODUCTION' \|\| auth.readOnly \|\| live.readOnly === true \}, presentation.publicationStatus\)/);
  assert.match(shared, /readDurableRuntimePresentation\(period, 'report'\)/);
  assert.match(annual, /readDurableRuntimePresentation\(`\$\{year\}-12`, 'summary'\)/); assert.match(annual, /readDurableRuntimeYear\(year\)/);
  for (const file of [page, shared, annual]) assert.doesNotMatch(file, /\b(?:requestDerivedPublication|publishRuntimePresentations|rebuild\w*|prepare\w*|setInterval)\s*\(/);
  // No second summary selection in the durable 2026 branch. Other years keep
  // their original live ACL/revision-race compatibility read, covered above.
  const annualTree = ts.createSourceFile('published-period-read.ts', annual, ts.ScriptTarget.ES2017, true);
  const annualFunction = annualTree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'readPublishedPeriod');
  assert.ok(annualFunction && ts.isFunctionDeclaration(annualFunction) && annualFunction.body);
  const durableBranch = annualFunction.body.statements.find(node => ts.isIfStatement(node) && node.expression.getText(annualTree) === "year === '2026'");
  assert.ok(durableBranch); assert.doesNotMatch(durableBranch.getText(annualTree), /readPublishedPeriodSummary\(year\);/);
  const notice = source(app + 'DerivedPublicationNotice.tsx'); assert.doesNotMatch(notice, /\/recalculate|\/reconciliation|setInterval|setTimeout|useEffect|router\.refresh/);
  assert.match(source(app + 'RentabilidadClient.tsx'), /publicationStatus=\{report.publicationStatus/);
  const endpoint = source('app/api/admin/rentabilidad/derived-publication/route.ts');
  assert.match(endpoint, /action: z\.literal\('request'\)/); assert.match(endpoint, /command\.parse\(await readJson\(req\)\)/);
  assert.match(endpoint, /await requireRentabilidadAdmin\(\)/); assert.match(endpoint, /auth\.userId !== 3/);
  const auth = source('lib/rentabilidad/auth.ts'); assert.match(auth, /session\.impersonation/); assert.match(auth, /admin\.rol !== 'SUPER_ADMIN'/);
  assert.match(auth, /process\.env\.AREA4_OWNER_USER_ID !== '3' \|\| userId !== 3/);
  assert.match(auth, /requireArea4Capability\(prisma, 'admin.rentabilidad', 'lectura', '\/admin\/rentabilidad'\)/);
  assert.match(auth, /access\.principal\.id !== userId/); assert.match(auth, /!access\.principal\.activo/);
});

test('SSR página real usa summary durable mensual/anual con metadata aparte, ACL primero y ningún motor', async () => {
  for (const environment of ['STAGING', 'PRODUCTION']) {
  for (const annual of [false, true]) {
    const calls: string[] = [], fixture = annualFixture(), props = annual ? { period: '2026' } : { month: '2026-11', mode: 'real' };
    let allowed = true;
    const page = server(app + 'page.tsx', {
      'react/jsx-runtime': jsx,
      '@/lib/rentabilidad/auth': { async requireRentabilidadPage() { calls.push('acl'); if (!allowed) throw Error('DENIED'); return { userId: 3 }; } },
      '@/lib/rentabilidad/report': { checkedMonth: (month: string) => month, getRentabilidadReport() { throw Error('ENGINE_FORBIDDEN'); } },
      '@/lib/rentabilidad/types': { RentabilidadError: OfflineError, INITIAL_PRODUCTS: [] },
      '@/lib/rentabilidad/status': { rentabilidadAutomationStatus() { throw Error('LEGACY_FORBIDDEN'); } },
      './RentabilidadClient': { default: () => null }, './FastSummaryClient': { default: () => null }, './PublishedPeriodClient': { default: () => null },
      '@/lib/rentabilidad/fast-summary-store': { readFastSummary() { throw Error('FALLBACK_FORBIDDEN'); } },
      '@/lib/rentabilidad/fast-summary-production': { readProductionFastSummary() { throw Error('NATIVE_SUMMARY_FALLBACK_FORBIDDEN'); } },
      '@/lib/rentabilidad/runtime-presentation-production': { productionRuntimePresentationConfigured() { throw Error('LEGACY_CONFIG_FORBIDDEN'); }, readProductionRuntimePresentation() { throw Error('PRODUCTION_RUNTIME_FALLBACK_FORBIDDEN'); } },
      '@/lib/rentabilidad/cost-review': { async getStagingCostReview() { calls.push('costReview'); return null; } },
      'next/navigation': { notFound() { throw Error('NOT_FOUND'); } },
      './published-period-query': { parsePublishedPeriodQuery: (query: URLSearchParams) => query.get('period') },
      '@/lib/rentabilidad/detail-cache-store': { detailCacheEnvironment: () => environment, readDetailCache() { throw Error('FALLBACK_FORBIDDEN'); } },
      '@/lib/rentabilidad/detail-cache-live': {}, '@/lib/rentabilidad/red-cost-presentation-reader': {},
      '@/lib/rentabilidad/reconciliation-report': {}, '@/lib/rentabilidad/annual-services-store': {},
      '@/lib/rentabilidad/durable-runtime-read': { async readDurableRuntimePresentation(period: string, kind: string) { calls.push(`durable:${period}:${kind}`); return { payload: fixture.summary, publicationStatus: status }; } },
      '@/lib/rentabilidad/published-period-read': { async readPublishedPeriodSummaryWithStatus(year: string) { calls.push(`annual:${year}`); return { summary: fixture.summary, publicationStatus: status }; } },
    });
    const result = await page.default({ searchParams: Promise.resolve(props) });
    assert.equal(result.props.initialSummary, fixture.summary); assert.equal(result.props.publicationStatus, status);
    assert.equal(result.props.publicationReadOnly, false);
    if (!annual) assert.equal(result.props.readOnly, environment === 'PRODUCTION');
    assert.deepEqual(calls, annual ? ['acl', 'annual:2026'] : ['acl', 'durable:2026-11:summary']);
    assert.ok(!calls.includes('costReview'));
    allowed = false; calls.length = 0;
    await assert.rejects(() => page.default({ searchParams: Promise.resolve(props) }), /DENIED/); assert.deepEqual(calls, ['acl']);
  }
  }
});

test('modelo anual acepta diciembre cerrado cuando el paquete 12 es coherente', async () => {
  for (const environment of ['STAGING', 'PRODUCTION']) {
  const h = annualHarness(); h.state.fixture = annualFixture('2026', 12);
  h.state.environment = environment;
  assert.equal((await h.read.readPublishedPeriodSummaryWithStatus('2026')).summary.ytd.closedThrough, '2026-12');
  const result = await h.read.readPublishedPeriod('2026');
  assert.equal(result.model.months.length, 12);
  assert.equal(result.model.through, '2026-12');
  assert.deepEqual(result.model.excludedOpenMonths, []);
  assert.deepEqual(h.calls, ['acl', 'environment', 'summary:2026-12:summary', 'acl', 'environment', 'year:2026', 'model']);
  }
});
