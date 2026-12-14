import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { NextRequest, NextResponse } from 'next/server';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { RentabilidadError } from '../lib/rentabilidad/types';
import { selectionPresentation, clientPresentation } from '../app/admin/rentabilidad/contract-selection';
import { reconciliationDisplayClients } from '../app/admin/rentabilidad/ReconciliationDetails';
import { construirFacturado } from '../lib/rentabilidad/desglose';
import { area4RegisteredSurface } from '../lib/area4/section-registry';

// SYNTHETIC_ONLY: actual owned TS/TSX handlers run in closed VMs; no dotenv,
// live Prisma/auth/session, provider calls, private corpus or financial rebuild.
const root = path.resolve(__dirname, '..');
const source = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
function load(file: string, mocks: Record<string, any>, globals: Record<string, any> = {}) {
  const module = { exports: {} as any };
  const output = ts.transpileModule(source(file), { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } });
  vm.runInNewContext(output.outputText, { module, exports: module.exports, Buffer, URL,
    URLSearchParams, AbortController, TextEncoder, console, process: { env: {} },
    require(name: string) {
      if (name in mocks) return mocks[name];
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'next/server') return { NextRequest, NextResponse };
      if (name === 'zod') return { z };
      throw Error(`UNEXPECTED_MODULE:${file}:${name}`);
    }, ...globals }, { filename: file, timeout: 3000 });
  return module.exports;
}
const forbidden = () => { throw Error('LEGACY_OR_SOURCE_IO_FORBIDDEN'); };
const types = { RentabilidadError, INITIAL_PRODUCTS: [], monthSchema: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/) };
const req = (query = '', options: RequestInit = {}) => new NextRequest(`https://production.example/api/admin/rentabilidad${query}`, options);
const goodAuth = async () => ({ userId: 3, readOnly: true, session: { user: { id: '3', userType: 'admin' } } });
function shared(runtime: any, auth = goodAuth) {
  return load('app/api/admin/rentabilidad/_shared.ts', {
    '@/lib/rentabilidad/auth': { requireRentabilidadAdmin: auth },
    '@/lib/rentabilidad/types': types,
    '@/lib/rentabilidad/report': { checkedMonth: (v: string) => v ?? '2026-11', getRentabilidadReport: forbidden },
    '@/lib/rentabilidad/status': { rentabilidadAutomationStatus: () => ({ enabled: false }) },
    '@/lib/rentabilidad/detail-cache': { projectPublicDetailReport: forbidden },
    '@/lib/rentabilidad/detail-cache-store': { readDetailCache: forbidden, detailCacheEnvironment: () => 'PRODUCTION' },
    '@/lib/rentabilidad/detail-cache-live': { readDetailLivePresentation: async () => ({ runs: ['live'] }), publicDetailLivePresentation: (v: any) => v },
    '@/lib/rentabilidad/red-cost-presentation-reader': { readRedCostPresentation: forbidden },
    '@/lib/rentabilidad/runtime-presentation-production': runtime,
  });
}
const report = { period: '2026-11', mode: 'real', clients: [], products: [], controls: { income: null }, negative: -2 };

test('Production API REAL HIT calls final report runtime and live metadata, not legacy/rebuild; ACL on every HIT', async () => {
  let acl = 0, hits = 0;
  const api = shared({ productionRuntimePresentationConfigured: () => true,
    readProductionRuntimePresentation: async (period: string, kind: string) => { assert.equal(period, '2026-11'); assert.equal(kind, 'report'); hits++; return report; } },
    async () => { acl++; return goodAuth(); });
  const result = await api.viewReport('2026-11', 'real');
  assert.equal(result.negative, -2); assert.equal(result.controls.income, null);
  assert.equal(result.readOnly, true); assert.deepEqual(Array.from(result.runs), ['live']);
  await api.viewReport('2026-11', 'real'); assert.equal(acl, 2); assert.equal(hits, 2);
});

test('Production runtime MISS and denied live ACL never fall back to DETAIL or rebuild', async () => {
  const api = shared({ productionRuntimePresentationConfigured: () => true, readProductionRuntimePresentation: async () => null });
  await assert.rejects(api.viewReport('2026-11'), (e: any) => e.code === 'RUNTIME_PRESENTATION_MISSING' && e.status === 503);
  const denied = shared({ productionRuntimePresentationConfigured: () => true, readProductionRuntimePresentation: forbidden },
    async () => ({ error: NextResponse.json({}, { status: 403 }) }) as any);
  await assert.rejects(denied.viewReport('2026-11'), (e: any) => e.code === 'RENTABILIDAD_ACCESS_REQUIRED');
});

test('Production route gzip is exact same JSON; q=0 stays plain and cache is private', async () => {
  let acl = 0;
  const api = load('app/api/admin/rentabilidad/route.ts', {
    '@/lib/rentabilidad/auth': { requireRentabilidadAdmin: async () => { acl++; return goodAuth(); } },
    '@/lib/rentabilidad/types': types,
    './_shared': { parseQuery: () => ({ month: '2026-11', mode: 'real' }), viewReport: async () => report,
      reply: (v: any) => NextResponse.json(v, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }), failure: forbidden },
    '@/lib/rentabilidad/runtime-presentation-production': { productionRuntimePresentationConfigured: () => true },
    '@/lib/rentabilidad/runtime-presentation-store': { runtimePresentationConfigured: () => false },
    'node:zlib': require('node:zlib'),
  });
  const compressed = await api.GET(req('', { headers: { 'accept-encoding': 'br, gzip;q=1' } }));
  assert.equal(compressed.headers.get('content-encoding'), 'gzip');
  assert.equal(compressed.headers.get('vary'), 'Accept-Encoding');
  assert.match(compressed.headers.get('cache-control'), /^private/);
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString()), report);
  for (const header of ['gzip;q=0', 'gzip;q=0.000', 'br', 'gzip;q=bad']) {
    const plain = await api.GET(req('', { headers: { 'accept-encoding': header } }));
    assert.equal(plain.headers.get('content-encoding'), null); assert.deepEqual(await plain.json(), report);
  }
  assert.equal(acl, 5);
});

test('Actual Production SSR REAL summary HIT/MISS does not invoke native summary, DETAIL or financial graph', async () => {
  let hits = 0;
  const summary = { period: '2026-11' };
  const mocks: Record<string, any> = {
    '@/lib/rentabilidad/auth': { requireRentabilidadPage: goodAuth },
    '@/lib/rentabilidad/report': { checkedMonth: (v: string) => v, getRentabilidadReport: forbidden },
    '@/lib/rentabilidad/types': types,
    '@/lib/rentabilidad/status': { rentabilidadAutomationStatus: forbidden },
    './RentabilidadClient': { default: () => null, __esModule: true },
    './FastSummaryClient': { default: 'FAST_SUMMARY', __esModule: true },
    './PublishedPeriodClient': { default: 'ANNUAL', __esModule: true },
    './published-period-query': { parsePublishedPeriodQuery: forbidden },
    'next/navigation': { notFound: forbidden },
    '@/lib/rentabilidad/fast-summary-production': { readProductionFastSummary: forbidden },
    '@/lib/rentabilidad/detail-cache-store': { detailCacheEnvironment: () => 'PRODUCTION', readDetailCache: forbidden },
    '@/lib/rentabilidad/runtime-presentation-production': { productionRuntimePresentationConfigured: () => true,
      readProductionRuntimePresentation: async (_period: string, kind: string) => { assert.equal(kind, 'summary'); hits++; return summary; } },
  };
  const page = load('app/admin/rentabilidad/page.tsx', mocks).default;
  const rendered = await page({ searchParams: Promise.resolve({ month: '2026-11' }) });
  assert.equal(rendered.type, 'FAST_SUMMARY'); assert.equal(rendered.props.initialSummary, summary); assert.equal(rendered.props.readOnly, true); assert.equal(hits, 1);
  mocks['@/lib/rentabilidad/runtime-presentation-production'].readProductionRuntimePresentation = async () => null;
  await assert.rejects(load('app/admin/rentabilidad/page.tsx', mocks).default({ searchParams: Promise.resolve({ month: '2026-11' }) }), (e: any) => e.code === 'RUNTIME_PRESENTATION_MISSING');
});

function authHarness(env: Record<string, string> = {}, patch: { id?: number; acting?: boolean; role?: string; active?: boolean; denied?: string } = {}) {
  const capabilities: string[] = []; let sessions = 0;
  const api = load('lib/rentabilidad/auth.ts', {
    'next-auth': { getServerSession: async () => { sessions++; return { user: { userType: 'admin', id: String(patch.id ?? 3) }, ...(patch.acting ? { impersonation: {} } : {}) }; } },
    'next/navigation': { redirect: forbidden }, '@/lib/auth': { authOptions: {} },
    '@/lib/prisma': { prisma: { usuarioAdmin: { findUnique: async () => ({ rol: patch.role ?? 'SUPER_ADMIN', activo: patch.active !== false }) } } },
    './store': { assertRentabilidadReadConfiguration: () => 'production-read-only', assertRentabilidadReadIdentity: async () => 'production-read-only', assertRentabilidadConfiguration: forbidden },
    '@/lib/area4/live-admin': { requireArea4Capability: async (_db: any, area: string, capability: string, surface: string) => {
      assert.equal(area, 'admin.rentabilidad'); assert.equal(surface, '/api/admin/rentabilidad/reconciliation'); capabilities.push(capability);
      return patch.denied === capability ? { ok: false, response: NextResponse.json({}, { status: 403 }) } : { ok: true, principal: { id: 3, rol: 'SUPER_ADMIN', activo: true }, session: {} };
    } },
  }, { process: { env: { RENTABILIDAD_ENABLED: '1', ...env } } });
  return { api, capabilities, sessions: () => sessions };
}

test('PR25 auth requires live V/E/C, real active SUPER_ADMIN actor 3, both read-only flags; legacy write guard preserved', async () => {
  const h = authHarness(); assert.ok(!('error' in await h.api.requireRentabilidadReconciliationAdmin({ write: true })));
  assert.deepEqual(h.capabilities, ['lectura', 'escritura', 'confirmar']);
  assert.ok('error' in await h.api.requireRentabilidadAdmin({ write: true }));
  for (const flag of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) {
    const ro = authHarness({ [flag]: '1' }); assert.ok('error' in await ro.api.requireRentabilidadReconciliationAdmin({ write: true })); assert.equal(ro.sessions(), 0);
  }
  for (const patch of [{ id: 4 }, { acting: true }, { role: 'GERENTE' }, { active: false }, { denied: 'escritura' }, { denied: 'confirmar' }]) {
    assert.ok('error' in await authHarness({}, patch).api.requireRentabilidadReconciliationAdmin({ write: true }));
  }
});

test('Actual JSON reader enforces same origin, JSON and streamed 64 KiB; reconciliation handler denies before body/store', async () => {
  const helper = shared({ productionRuntimePresentationConfigured: () => true });
  const valid = req('', { method: 'POST', headers: { origin: 'https://production.example', 'content-type': 'application/json' }, body: '{"action":"refresh"}' });
  assert.equal((await helper.readJson(valid)).action, 'refresh');
  for (const [headers, body, code] of [
    [{ origin: 'https://other.example', 'content-type': 'application/json' }, '{}', 'ORIGIN_NOT_ALLOWED'],
    [{ origin: 'https://production.example', 'content-type': 'text/plain' }, '{}', 'JSON_REQUIRED'],
    [{ origin: 'https://production.example', 'content-type': 'application/json' }, 'x'.repeat(65537), 'REQUEST_TOO_LARGE'],
  ] as const) await assert.rejects(helper.readJson(req('', { method: 'POST', headers, body })), (e: any) => e.code === code);
  let bodyRead = 0, mutation = 0;
  const handler = load('app/api/admin/rentabilidad/reconciliation/route.ts', {
    '@/lib/rentabilidad/auth': { requireRentabilidadReconciliationAdmin: async () => ({ error: NextResponse.json({}, { status: 403 }) }) },
    '@/lib/rentabilidad/types': types, '@/lib/rentabilidad/reconciliation-types': { reconciliationQuerySchema: z.object({}) },
    '@/lib/rentabilidad/reconciliation-store': { assertReconciliationRuntime: forbidden, getReconciliation: forbidden, mutateReconciliation: () => { mutation++; } },
    '../_shared': { failure: (e: any) => NextResponse.json({ code: e.code }, { status: e.status ?? 500 }), reply: forbidden, readJson: () => { bodyRead++; } },
  });
  assert.equal((await handler.POST(req('', { method: 'POST', body: '{}' }))).status, 403); assert.equal(bodyRead, 0); assert.equal(mutation, 0);
  assert.equal((await handler.GET(req('', { headers: { 'x-io-actor-id': '3' } }))).status, 403);
});

test('Registry enables only PR25 page and V/E/C command contract; neighboring pilot writers are unchanged', () => {
  const api = area4RegisteredSurface('/api/admin/rentabilidad/reconciliation', 'api')!;
  assert.deepEqual(api.surface.request?.requiredActions?.POST, ['V', 'E', 'C']);
  assert.deepEqual(api.surface.request?.requiredActions?.GET, ['V']); assert.equal(api.surface.request?.commandBodyLimit, 65536);
  assert.equal(api.surface.availability?.stagingOnly, undefined);
  assert.equal(area4RegisteredSurface('/admin/rentabilidad/conciliacion', 'page')?.section.areaCode, 'admin.rentabilidad');
  const proxy = source('proxy.js'); assert.equal(proxy.split("path === '/api/admin/rentabilidad/reconciliation' && request.method === 'POST'").length, 2);
  assert.match(source('lib/rentabilidad/auth.ts'), /if \(options.write\) \{\s*try \{ assertRentabilidadConfiguration\(\)/);
  assert.ok(fs.existsSync(path.join(root, 'app/admin/rentabilidad/InstallationNativeBase.tsx')));
  const ui = source('app/admin/rentabilidad/ReconciliationPanel.tsx');
  assert.match(ui, /Decisión guardada; presentación pendiente/); assert.match(ui, /action: 'refresh', year: '2026'/); assert.match(ui, /result\.presentation\.complete/);
  assert.doesNotMatch(ui, /Vuelve a cargar Rentabilidad para ver la decisión aplicada/);
  assert.doesNotMatch(source('app/admin/rentabilidad/FastSummaryClient.tsx'), /CostReview/);
});

test('Known client/subtotal margin remains canonical partial, group capacity has no fixture and billed desglose replaces native lines once', () => {
  const contracts = [
    { contractCode: 'A', income: 100, cost: 20, estimatedCost: 0, margin: 80 },
    { contractCode: 'B', income: 200, cost: null, margin: null, costPending: true },
  ];
  const selected = selectionPresentation(contracts, 'real'); assert.equal(selected.income, 300); assert.equal(selected.cost, 20); assert.equal(selected.margin, 80);
  assert.notEqual(selected.margin, selected.income! - selected.cost!);
  assert.equal(clientPresentation({ income: 350, contracts }, 'real').income, 350);
  const clients = [{ clientCode: '1', clientName: 'A', contracts: [contracts[0]] }, { clientCode: '2', clientName: 'B', contracts: [contracts[1]] }];
  assert.equal(reconciliationDisplayClients({} as any, clients, 'real'), clients);
  const groups = reconciliationDisplayClients({ reconciliationGroups: [{ groupKey: 'g', groupName: 'Grupo', clientCodes: ['1', '2'] }] } as any, clients, 'real');
  assert.equal(groups.length, 1); assert.equal(groups[0].reconciliationMembers.length, 2); assert.equal(groups[0].margin, 80);
  const billed = { contractCode: 'A', clientName: 'A', product: 'Servicio', income: 364.5, billedIncome: { netCents: '36450', lines: [{ status: 'SEGURO', netCents: '36450', normalized: { quantity: '1', description: 'Ingreso completo', invoiceDate: '2026-11-01' } }] } };
  const result = construirFacturado({ clients: [{ clientCode: '1', income: 364.5, contracts: [billed] }] }, 'cliente', '1', '2026-11', { lineas: [{ contrato: 'A', mes: '2026-11', fecha: '2026-11-01', base: 100 }], emitidas: [], recibidas: [], series: [], versiones: [] } as any);
  assert.equal(result.sumaDetalle, 364.5); assert.equal(result.filas.length, 1); assert.equal(result.cuadra, true);
});

function descendants(tree: any): any[] { return !tree || typeof tree !== 'object' ? [] : [tree, ...React.Children.toArray(tree.props?.children).flatMap(descendants)]; }
test('Actual fast UI shares one request, latest tab wins and summary cancels pending navigation without blocking tabs', async () => {
  const state: any[] = [], refs: any[] = []; let cursor = 0, refCursor = 0, fetches = 0;
  let finish!: (v: any) => void; const data = new Promise(resolve => { finish = resolve; });
  const hooks = { ...React, useEffect: () => {}, useState: (initial: any) => { const index = cursor++; if (!(index in state)) state[index] = initial; return [state[index], (value: any) => { state[index] = value; }]; }, useRef: (initial: any) => { const index = refCursor++; return refs[index] ??= { current: initial }; } };
  const component = load('app/admin/rentabilidad/FastSummaryClient.tsx', {
    react: hooks, 'next/dynamic': { __esModule: true, default: () => 'LEGACY' },
    '@/components/io-ui/kit': { IoShell: 'shell', TopBar: 'top', Kpis: 'kpis', Note: 'note', monthLabel: (v: string) => v },
    './CompactBusinessSummary': { __esModule: true, default: 'compact', COMPACT_SUMMARY_COLUMNS: [] },
    './summary-format': { summaryValue: (v: any) => v ?? '—', summaryPercentTone: () => 'na', summaryMetricClass: () => '', summaryZeroMetric: () => false },
    './PeriodModeSelector': { __esModule: true, default: 'selector' }, './StructureGroupPanel': { __esModule: true, default: 'structure' },
  }, { window: { location: { pathname: '/admin/rentabilidad', search: '', hash: '' }, history: { replaceState() {} } },
    fetch: async () => { fetches++; return { ok: true, json: async () => data }; } }).default;
  const summary = { period: '2026-11', selected: { total: {} }, ytd: { total: {} }, snapshot: { version: 1 } };
  const render = () => { cursor = 0; refCursor = 0; return component({ initialSummary: summary, readOnly: true }); };
  const click = (tree: any, view: string) => { const top = descendants(tree).find(n => n.type === 'top'); const link = descendants(top.props.tabs).find(n => n.props?.href === `#${view}`); assert.ok(link); assert.equal(link.props['aria-disabled'], undefined); link.props.onClick({ preventDefault() {} }); };
  let tree = render(); click(tree, 'productos'); tree = render(); click(tree, 'clientes'); assert.equal(fetches, 1);
  tree = render(); click(tree, 'resumen'); finish(report); await new Promise(resolve => setTimeout(resolve, 0));
  tree = render(); assert.notEqual(tree.type, 'LEGACY'); click(tree, 'clientes'); tree = render();
  assert.equal(tree.type, 'LEGACY'); assert.equal(tree.props.initialView, 'clientes'); assert.equal(tree.props.initialReport.readOnly, true); assert.equal(fetches, 1);
});

function annualHarness(last = 11, changePin = false) {
  const calls: Array<[string, string]> = []; let pins = 0, builds = 0;
  const through = `2026-${String(last).padStart(2, '0')}`;
  const summary = { period: '2026-12', revision: '12', selected: { month: '2026-12', periodState: { state: last === 12 ? 'CERRADO' : 'ABIERTO' } },
    ytd: { closedThrough: through, excludedOpenMonths: Array.from({ length: 12 - last }, (_, i) => `2026-${String(last + i + 1).padStart(2, '0')}`), periodState: { state: last === 12 ? 'CERRADO' : 'ACUMULADO_CERRADO' } } };
  const api = load('lib/rentabilidad/published-period-read.ts', {
    '@prisma/client': require('@prisma/client'), './types': types, './auth': { requireRentabilidadAdmin: goodAuth },
    './detail-cache-store': { detailCacheEnvironment: () => 'PRODUCTION', readPublishedDetailReports: forbidden },
    './runtime-presentation-production': { productionRuntimePresentationConfigured: () => true,
      readProductionRuntimeSource: async () => ({ sourceHash: changePin && ++pins > 1 ? 'b'.repeat(64) : 'a'.repeat(64) }),
      readProductionRuntimePresentation: async (period: string, kind: string) => {
        calls.push([period, kind]); return kind === 'summary' ? summary : { period, mode: 'real' };
      } },
    './private-read': { assertPrivateSelect: forbidden, withPrivateRentabilidadRead: async (actor: number, callback: any) => { assert.equal(actor, 3); return callback({}); } },
    '../../app/admin/rentabilidad/published-period-model': { buildPublishedPeriodModel: (input: any) => { builds++; return { months: input.reports.map((r: any) => r.period) }; } },
  });
  return { api, calls, builds: () => builds };
}

test('Annual Production uses December summary transport and only same runtime closed months; changed event/context pin fails before builder', async () => {
  for (const last of [10, 11, 12]) {
    const h = annualHarness(last); const result = await h.api.readPublishedPeriod('2026');
    assert.equal(result.model.months.length, last);
    assert.ok(h.calls.filter((c: any) => c[1] === 'summary').every((c: any) => c[0] === '2026-12'));
    assert.deepEqual(h.calls.filter((c: any) => c[1] === 'report').map((c: any) => c[0]), Array.from({ length: last }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`));
    assert.equal(h.builds(), 1);
  }
  const race = annualHarness(11, true);
  await assert.rejects(race.api.readPublishedPeriod('2026'), (e: any) => e.code === 'PUBLISHED_PERIOD_MODEL_MISS');
  assert.equal(race.builds(), 0);
});
