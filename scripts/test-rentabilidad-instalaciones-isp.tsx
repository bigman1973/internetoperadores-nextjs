import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Module from 'node:module';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { RentabilidadError } from '../lib/rentabilidad/types';
import { assertMayoristaRuntime } from '../lib/rentabilidad/mayorista-store';
import { assertMayoristaOwner } from '../lib/rentabilidad/mayorista';
import { projectIspMaterialLines } from '../lib/area1/isp-material-lines';
import { materialTargetIdentityMatches } from '../lib/area1/isp-material-probe';
import { createHash } from 'node:crypto';
import * as proposalModule from '../lib/rentabilidad/instalaciones-material-propuestas';

// SYNTHETIC_FIXTURE_ONLY: no .env/corpus, HTTP, DB, Prisma, users, sessions,
// builds, install, timers/polling or writes to application/source data.
const root = resolve(__dirname, '..');
const serverPath = 'lib/rentabilidad/instalaciones-material-isp.ts';
const panelPath = 'app/admin/rentabilidad/InstallationMaterialPanel.tsx';
const routePath = 'app/api/admin/rentabilidad/route.ts';
const source = (path: string) => readFileSync(resolve(root, path), 'utf8');
function load(path: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): any {
  const filename = resolve(root, path);
  const js = ts.transpileModule(source(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }, fileName: filename }).outputText;
  const module = new Module(filename) as any;
  module.filename = filename;
  module.require = (specifier: string) => {
    if (Object.prototype.hasOwnProperty.call(dependencies, specifier)) return dependencies[specifier];
    throw new Error(`UNREVIEWED_IMPORT ${specifier}`);
  };
  // Globals are supplied lexically, not installed on the real process/global.
  const names = Object.keys(globals), values = Object.values(globals);
  new Function('require', 'module', 'exports', ...names, js)(module.require, module, module.exports, ...values);
  return module.exports;
}
const manifest = (text: string) => [...text.matchAll(/\['(INST26\/\d+)',\s*(?:'2026-\d{2}',\s*\d,\s*)?'([a-f0-9]{64})'\]/g)].map(match => [match[1], match[2]]);
const targets = manifest(source(serverPath));
assert.equal(targets.length, 15);
// Synthetic dates/base only, NEVER the actual native dataset or source corpus.
const sales = () => targets.map(([number], index) => ({ saleId: `factura:${index + 100}`, nativeId: index + 100, number,
  series: 'INST', date: '2026-01-02', baseCents: 10001 + index, identityConflict: false,
  clientName: 'PRIVATE-CLIENT-SHOULD-NEVER-LEAK', idCliente: 999999, issuedId: null }));
const centsText = (cents: number) => `${BigInt(cents) / BigInt(100)}.${(BigInt(cents) % BigInt(100)).toString().padStart(2, '0')}`;
const rawRow = (index: number) => ({ factura: sales()[index].number, fecha: '2026-01-02', base_imponible: centsText(sales()[index].baseCents),
  base_imponible_operacion: centsText(sales()[index].baseCents), cliente: 'PRIVATE-CLIENT', password: 'PRIVATE-SECRET', email: 'PRIVATE-EMAIL',
  lineas_facturas: [{ codigo: 'SYNTHETIC-REF', descripcion: 'SYNTHETIC technical part', cantidad: '2', precio: '25.50', importe_remesar: '51.00',
    ignored: 'PRIVATE-LINE-EXTRA' }] });
const diagnostic = (index: number) => ({ operation: 'facturas_avanzadas', truncated: false, attempts: 1,
  returnedRecords: 1, receivedRecords: 1, records: [rawRow(index)] });
const stageEnv = { DATABASE_URL: 'postgresql://io_staging_finanzas@synthetic.invalid/io_staging_finanzas',
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', RENTABILIDAD_ENABLED: '1' };
function serverHarness(options: { env?: Record<string, string | undefined>; pilot?: any; read?: (index: number) => any; actorLive?: boolean } = {}) {
  let active = 0, maxActive = 0, txOpen = false, storeReads = 0, clientLoads = 0, identityChecks = 0;
  const calls: any[] = [], events: string[] = [];
  const pilot = options.pilot ?? { scope: { year: 2026, limit: 15, series: 'INST', noMayorista: true, readOnly: true }, pilot15: sales().map(sale => ({ sale })) };
  const client = { async readMaterialTarget(request: any) {
    assert.equal(txOpen, false, 'No transaction is open during HTTP');
    calls.push(request); active++; maxActive = Math.max(maxActive, active);
    await new Promise<void>(done => setImmediate(done));
    try { return options.read ? await options.read(request.objetivo - 1) : diagnostic(request.objetivo - 1); }
    finally { active--; }
  } };
  const result = load(serverPath, {
    'server-only': {}, './types': { RentabilidadError },
    './mayorista-store': { assertMayoristaRuntime: () => assertMayoristaRuntime(options.env ?? stageEnv) },
    './mayorista': { assertMayoristaOwner: (actor: number) => assertMayoristaOwner(actor, { AREA4_OWNER_USER_ID: '3' }) },
    '../area1/isp-material-lines': { projectIspMaterialLines },
    '../area1/isp-material-probe': { materialTargetIdentityMatches(row: any, number: string, digest: string) {
      // A synthetic pinned identity, not the real private native dates/base.
      // It still checks all three header fields and target-specific digest.
      identityChecks++;
      const index = targets.findIndex(target => target[0] === number);
      return index >= 0 && digest === targets[index][1] && row.factura === number
        && row.fecha === '2026-01-02' && row.base_imponible === centsText(sales()[index].baseCents);
    } },
    './instalaciones-material-store': { async getInstallationMaterialPilot(year: number, actor: number) {
      events.push('RO_BEGIN'); storeReads++; txOpen = true;
      assert.equal(year, 2026); assert.equal(actor, 3);
      try {
        if (options.actorLive === false) throw new RentabilidadError('MAYORISTA_OWNER_REQUIRED', 403);
        await new Promise<void>(done => setImmediate(done));
        return pilot;
      } finally { txOpen = false; events.push('RO_END'); }
    } },
    '../area1/isp-advanced-client': { createIspAdvancedClient(options: any) {
      assert.equal(txOpen, false); clientLoads++; events.push('CLIENT');
      assert.deepEqual(options, { maxRetries: 0 }); return client;
    } },
  });
  return { run: (actor = 3, year = 2026) => result.getInstallationMaterialIsp(year, actor), calls, events,
    active: () => active, maxActive: () => maxActive, storeReads: () => storeReads, clientLoads: () => clientLoads, identityChecks: () => identityChecks };
}

test('closed target manifest matches existing transport; synthetic identity comparator checks exact number/date/base', () => {
  assert.deepEqual(targets, manifest(source('lib/area1/isp-advanced-client.ts')));
  const row = { factura: 'INST26/999', fecha: '2026-01-02', base_imponible: '100.01' };
  const digest = createHash('sha256').update(JSON.stringify([row.factura, row.fecha, '100010000'])).digest('hex');
  assert.equal(materialTargetIdentityMatches(row, row.factura, digest), true);
  for (const patch of [{ factura: 'INST26/998' }, { fecha: '2026-01-03' }, { base_imponible: '100.02' }, { base_imponible_operacion: '100.02' }]) {
    assert.equal(materialTargetIdentityMatches({ ...row, ...patch }, row.factura, digest), false);
  }
});

test('Stage exact, configured owner SA3, native year and live active owner fail before client/network', async () => {
  for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' },
    { RENTABILIDAD_ENABLED: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }, { DATABASE_URL: 'postgresql://other@synthetic.invalid/io_staging_finanzas' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas@synthetic.invalid/production' }]) {
    const h = serverHarness({ env: { ...stageEnv, ...patch } });
    await assert.rejects(() => h.run(), (error: any) => error.status === 404);
    assert.equal(h.storeReads(), 0); assert.equal(h.clientLoads(), 0); assert.equal(h.calls.length, 0);
  }
  for (const actor of [4, 0, NaN]) {
    const h = serverHarness(); await assert.rejects(() => h.run(actor), (error: any) => error.status === 403);
    assert.equal(h.storeReads(), 0); assert.equal(h.calls.length, 0);
  }
  const year = serverHarness(); await assert.rejects(() => year.run(3, 2025)); assert.equal(year.storeReads(), 0);
  const inactive = serverHarness({ actorLive: false }); await assert.rejects(() => inactive.run(), (error: any) => error.status === 403);
  assert.equal(inactive.calls.length, 0); assert.equal(inactive.clientLoads(), 0);
});

test('native census must be exactly the closed 15 unique native identities before network', async () => {
  const base = () => ({ scope: { year: 2026, limit: 15, series: 'INST', noMayorista: true, readOnly: true }, pilot15: sales().map(sale => ({ sale })) });
  const mutations: ((pilot: any) => void)[] = [
    p => p.pilot15.pop(), p => p.pilot15.push({ sale: sales()[0] }), p => p.pilot15[1] = p.pilot15[0],
    p => p.pilot15[0].sale.number = 'INST26/999999', p => p.pilot15[0].sale.date = '2026-01-03',
    p => p.pilot15[0].sale.baseCents++, p => p.pilot15[0].sale.baseCents = null,
    p => p.pilot15[0].sale.identityConflict = true, p => p.pilot15[0].sale.saleId = 'factura:999',
    p => p.pilot15[0].sale.nativeId = null, p => p.scope.noMayorista = false, p => p.scope.limit = 16,
  ];
  for (const mutate of mutations) {
    const pilot = base(); mutate(pilot); const h = serverHarness({ pilot });
    await assert.rejects(() => h.run(), (error: any) => error.status === 409 && error.code === 'INSTALLATION_MATERIAL_ISP_CENSUS_CHANGED');
    assert.equal(h.calls.length, 0); assert.equal(h.clientLoads(), 0);
  }
});

test('15 explicit reads, exactly two concurrent, zero retry, RO transaction closed and DTO omits raw/PII/cost zero', async () => {
  const h = serverHarness(), dto = await h.run();
  assert.equal(h.calls.length, 15); assert.equal(h.maxActive(), 2); assert.equal(h.active(), 0);
  assert.deepEqual(h.events, ['RO_BEGIN', 'RO_END', 'CLIENT']);
  assert.equal(h.identityChecks(), 15);
  assert.deepEqual(h.calls, targets.map((_, index) => ({ objetivo: index + 1, variante: 'pagina-minima' })));
  assert.equal(dto.status, 'COMPLETE'); assert.equal(dto.costCents, null); assert.equal(dto.costStatus, 'PENDING');
  assert.deepEqual(dto.counters, { expected: 15, attempted: 15, succeeded: 15, failed: 0, lines: 15, pendingCost: 15 });
  for (const invoice of dto.invoices) {
    assert.equal(invoice.costStatus, 'PENDING'); assert.equal(invoice.costCents, null); assert.equal(invoice.lines[0].priceCostText, null);
    assert.equal(invoice.lines[0].priceCostBasis, 'UNKNOWN'); assert.equal(invoice.lines[0].source, 'ISP');
  }
  assert.doesNotMatch(JSON.stringify(dto), /PRIVATE|password|email|cliente|clientName|idCliente|raw|credentials|stack|factura:999/);
  assert.deepEqual(Object.keys(dto).sort(), ['schema', 'scope', 'status', 'costStatus', 'costCents', 'invoices', 'counters'].sort());
  assert.deepEqual(Object.keys(dto.invoices[0]).sort(), ['saleId', 'number', 'date', 'baseCents', 'status', 'detailState', 'lines', 'costStatus', 'costCents', 'errorCode'].sort());
});

test('partial failures stay visible and sanitized, 15 calls still made once, header mismatch quarantines all lines', async () => {
  const h = serverHarness({ read(index) {
    if (index === 0) throw Object.assign(new Error('PRIVATE-NETWORK-SECRET'), { code: 'PRIVATE-CODE', responseEvidence: { cliente: 'PRIVATE' } });
    if (index === 1) return { ...diagnostic(index), records: [{ ...rawRow(index), fecha: '2026-01-03' }] };
    if (index === 2) return { ...diagnostic(index), records: [{ ...rawRow(index), base_imponible: '100.99', base_imponible_operacion: '100.99' }] };
    if (index === 3) return { ...diagnostic(index), records: [{ ...rawRow(index), factura: 'INST26/999999' }] };
    if (index === 4) return { ...diagnostic(index), records: [{ ...rawRow(index), lineas_facturas: [{ cantidad: 'not-a-number' }] }] };
    if (index === 5) return { ...diagnostic(index), attempts: 2 };
    return diagnostic(index);
  } });
  const dto = await h.run(); assert.equal(dto.status, 'PARTIAL'); assert.equal(h.calls.length, 15); assert.equal(h.maxActive(), 2);
  assert.deepEqual(dto.invoices.slice(0, 6).map((row: any) => row.errorCode), ['ISP_READ_FAILED', 'ISP_IDENTITY_MISMATCH', 'ISP_IDENTITY_MISMATCH', 'ISP_IDENTITY_MISMATCH', 'ISP_LINES_INVALID', 'ISP_RESPONSE_INVALID']);
  assert.equal(dto.counters.failed, 6); assert.equal(dto.counters.succeeded, 9);
  assert.ok(dto.invoices.slice(0, 6).every((row: any) => row.lines.length === 0 && row.detailState === null && row.costCents === null));
  assert.doesNotMatch(JSON.stringify(dto), /PRIVATE|100\.99|999999|responseEvidence|stack/);
  const allFailed = serverHarness({ read() { throw new Error('PRIVATE'); } });
  const failed = await allFailed.run(); assert.equal(failed.status, 'FAILED'); assert.equal(failed.counters.failed, 15); assert.equal(allFailed.calls.length, 15);
});

test('missing/null/empty details differ from failure; no invented costs or inferred cost from precio/importe_remesar', async () => {
  const h = serverHarness({ read(index) {
    const row: any = rawRow(index);
    if (index === 0) delete row.lineas_facturas;
    if (index === 1) row.lineas_facturas = null;
    if (index === 2) row.lineas_facturas = [];
    return { ...diagnostic(index), records: [row] };
  } });
  const dto = await h.run(); assert.equal(dto.status, 'COMPLETE'); assert.equal(dto.counters.failed, 0);
  assert.deepEqual(dto.invoices.slice(0, 3).map((row: any) => row.detailState), ['ABSENT', 'NULL', 'EMPTY']);
  assert.ok(dto.invoices.every((row: any) => row.costCents === null));
});

class ResponseDouble {
  static json(body: any, init: any = {}) { return { body, status: init.status ?? 200, headers: init.headers }; }
}
function routeHarness() {
  let enabled = true, auth = true, owner = 3, impersonating = false, live = true, authCalls = 0, ispCalls = 0, reports = 0;
  const route = load(routePath, {
    'next/server': { NextResponse: ResponseDouble }, zod: require('zod'),
    '@/lib/rentabilidad/types': { RentabilidadError },
    '@/lib/rentabilidad/mayorista-store': { assertMayoristaRuntime() { if (!enabled) throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404); } },
    '@/lib/rentabilidad/mayorista': { assertMayoristaSession(value: any) {
      if (value.session.impersonation || value.userId !== 3) throw new RentabilidadError('MAYORISTA_NATIVE_SESSION_REQUIRED', 403);
    } },
    '@/lib/rentabilidad/isp-libro-personal-source': { PersonalSourceError: class extends Error {} },
    '@/lib/rentabilidad/auth': { async requireRentabilidadAdmin() {
      authCalls++;
      if (!auth || !live) return { error: ResponseDouble.json({ error: 'Denied' }, { status: auth ? 403 : 401 }) };
      return { userId: owner, session: { user: { userType: 'admin', id: String(owner) }, impersonation: impersonating ? {} : null } };
    } },
    '@/lib/rentabilidad/instalaciones-material-isp': { async getInstallationMaterialIsp(year: number, actor: number) {
      ispCalls++; assert.equal(year, 2026); assert.equal(actor, 3); return { closed: true };
    } },
    '@/lib/rentabilidad/instalaciones-material-store': { async getInstallationMaterialPilot() { return { old: true }; } },
    './_shared': { reply: (body: any, status = 200) => ResponseDouble.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } }),
      parseQuery: () => ({}), viewReport: async () => { reports++; return { report: true }; },
      failure(error: any) { return ResponseDouble.json({ code: error.code }, { status: error instanceof RentabilidadError ? error.status : 400 }); } },
  });
  // No actual Next server or HTTP: route is invoked directly with a URL.
  const get = (query = 'view=instalaciones-material-isp&year=2026') => route.GET({ nextUrl: new URL(`https://synthetic.invalid/api/admin/rentabilidad?${query}`) });
  return { get, set(value: any) { ({ enabled = enabled, auth = auth, owner = owner, impersonating = impersonating, live = live } = value); },
    authCalls: () => authCalls, ispCalls: () => ispCalls, reports: () => reports };
}

test('new GET view: Stage before auth; live ACL/no acting/SA3, strict year/duplicates/extras; other GETs never read ISP', async () => {
  const h = routeHarness(); h.set({ enabled: false }); assert.equal((await h.get()).status, 404); assert.equal(h.authCalls(), 0); assert.equal(h.ispCalls(), 0);
  h.set({ enabled: true, auth: false }); assert.equal((await h.get()).status, 401);
  h.set({ auth: true, live: false }); assert.equal((await h.get()).status, 403);
  h.set({ live: true, owner: 4 }); assert.equal((await h.get()).status, 403);
  h.set({ owner: 3, impersonating: true }); assert.equal((await h.get()).status, 403);
  h.set({ impersonating: false });
  for (const query of ['view=instalaciones-material-isp', 'view=instalaciones-material-isp&year=2025',
    'view=instalaciones-material-isp&year=2026&year=2026', 'view=instalaciones-material-isp&view=instalaciones-material-isp&year=2026',
    'view=instalaciones-material-isp&year=2026&saleId=factura:1', 'view=instalaciones-material-isp&year=2026&objetivo=16',
    'view=instalaciones-material-isp&year=2026&cliente=PRIVATE', 'view=instalaciones-material-isp&year=2026&limit=16']) {
    assert.equal((await h.get(query)).status, 400, query);
  }
  assert.equal(h.ispCalls(), 0);
  const result = await h.get(); assert.equal(result.status, 200); assert.equal(h.ispCalls(), 1); assert.match(result.headers['Cache-Control'], /no-store/);
  await h.get('view=instalaciones-material&year=2026'); await h.get('month=2026-11'); assert.equal(h.ispCalls(), 1); assert.equal(h.reports(), 1);
});

function loadUI(react: object = React, request: any = () => { throw new Error('REAL_HTTP_FORBIDDEN'); }) {
  return load(panelPath, { react, 'react/jsx-runtime': jsxRuntime, '@/lib/rentabilidad/instalaciones-material-propuestas': proposalModule }, { fetch: request });
}
const response = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body });
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: unknown }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}
const button = (tree: unknown) => nodes(tree).find(node => node.type === 'button' && node.props.children === 'Leer líneas de ISP (15)')!;
const tick = async () => { for (let index = 0; index < 6; index++) await new Promise<void>(done => setImmediate(done)); };

test('UI strict DTO blocks unknown keys/cost zero/counters/identity errors and labels source values without accounting inference', async () => {
  const ui = loadUI(), dto = await serverHarness().run();
  assert.equal(ui.readInstallationMaterialIsp(dto).costCents, null);
  const bad = [ { ...dto, raw: 'PRIVATE' }, { ...dto, costCents: 0 }, { ...dto, counters: { ...dto.counters, failed: 1 } },
    { ...dto, invoices: dto.invoices.slice(0, 14) }, { ...dto, invoices: [dto.invoices[0], ...dto.invoices.slice(0, 14)] },
    { ...dto, invoices: [{ ...dto.invoices[0], clientName: 'PRIVATE' }, ...dto.invoices.slice(1)] },
    { ...dto, invoices: [{ ...dto.invoices[0], costCents: 0 }, ...dto.invoices.slice(1)] },
    { ...dto, invoices: [{ ...dto.invoices[0], lines: [{ ...dto.invoices[0].lines[0], precio_costo: 'PRIVATE' }] }, ...dto.invoices.slice(1)] } ];
  for (const item of bad) assert.throws(() => ui.readInstallationMaterialIsp(item));
  const html = renderToStaticMarkup(React.createElement(ui.InstallationIspLines, { data: dto }));
  for (const expected of ['SYNTHETIC technical part', 'SYNTHETIC-REF', 'Cantidad 2', '25.50', '51.00', 'precio_costo pendiente',
    'valores literales de origen', 'valor literal de origen', 'no son BASE ni coste', 'Coste material pendiente', 'no aprueba vínculos']) assert.ok(html.includes(expected), expected);
  assert.doesNotMatch(html, /0,00 €|PRIVATE/);
});

test('UI helper makes one same-origin no-store GET and never retries even 403/409 or network failure', async () => {
  const ui = loadUI(), dto = await serverHarness().run();
  const calls: any[] = [];
  await ui.fetchInstallationMaterialIsp('2026', async (url: any, init: any) => { calls.push([url, init]); return response(dto); });
  assert.equal(calls.length, 1); assert.equal(calls[0][0], '/api/admin/rentabilidad?view=instalaciones-material-isp&year=2026');
  assert.equal(calls[0][1].method, 'GET'); assert.equal(calls[0][1].credentials, 'same-origin'); assert.equal(calls[0][1].cache, 'no-store');
  for (const status of [403, 409]) { let count = 0; await assert.rejects(() => ui.fetchInstallationMaterialIsp('2026', async () => { count++; return response({}, status); })); assert.equal(count, 1); }
  let failed = 0; await assert.rejects(() => ui.fetchInstallationMaterialIsp('2026', async () => { failed++; throw Error('PRIVATE'); })); assert.equal(failed, 1);
  let count = 0; await assert.rejects(() => ui.fetchInstallationMaterialIsp('2025', async () => { count++; })); assert.equal(count, 0);
});

test('panel mounts without ISP; one click one fetch with synchronous doubleclick guard; no automatic retry/poll', async () => {
  const dto = await serverHarness().run(), states: any[] = [], refs: any[] = [], effects: any[] = [];
  let si = 0, ri = 0, ei = 0, ispCalls = 0, release: (value: any) => void = () => {};
  const pending = new Promise(resolve => { release = resolve; });
  const react = { ...React,
    useState(initial: any) { const index = si++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], (next: any) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }]; },
    useRef(initial: any) { const index = ri++; return refs[index] ?? (refs[index] = { current: initial }); },
    useEffect(effect: any, deps: any[]) { const index = ei++; if (!effects[index]) effects[index] = { effect, deps }; },
  };
  const ui = loadUI(react, async (url: string) => {
    if (url.includes('view=instalaciones-material-isp')) { ispCalls++; return pending; }
    // Existing native pilot GET may run at mount. A failed native read must
    // never trigger the independent explicit ISP operation.
    return response({}, 403);
  });
  function render() { si = ri = ei = 0; return ui.default({ year: '2026', onClose() {} }); }
  let tree = render(); assert.ok(button(tree)); assert.equal(ispCalls, 0);
  for (const effect of effects) effect.cleanup = effect.effect();
  await tick(); tree = render(); assert.equal(ispCalls, 0);
  const click = button(tree).props.onClick; click(); click(); assert.equal(ispCalls, 1);
  assert.equal(button(render()).props.disabled, true);
  release(response(dto)); await tick(); tree = render(); assert.equal(ispCalls, 1);
  const rendered = nodes(tree).find(node => node.type === ui.InstallationIspLines); assert.ok(rendered);
  assert.equal(rendered!.props.data.costCents, null); assert.equal(button(tree).props.disabled, false);
  render(); await tick(); assert.equal(ispCalls, 1);
  for (const effect of effects) effect.cleanup?.();
});

test('no global source/report/SSR/summary integration or source cache, write, export, alternate endpoint added', () => {
  for (const path of ['lib/rentabilidad/instalaciones-material-store.ts', 'lib/rentabilidad/bloques-reader.ts',
    'lib/rentabilidad/fast-summary-store.ts', 'app/admin/rentabilidad/page.tsx']) {
    assert.doesNotMatch(source(path), /getInstallationMaterialIsp|instalaciones-material-isp/);
  }
  assert.doesNotMatch(source(serverPath), /setInterval|setTimeout|unstable_cache|fetch\(|readBookPage\(|readComparisonPage\(|\.read\(|\$transaction|\$executeRaw|INSERT\b|UPDATE\b/);
  const route = source(routePath); assert.doesNotMatch(route, /export async function POST/);
});
