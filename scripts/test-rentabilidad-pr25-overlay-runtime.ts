import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { RentabilidadError, sourceHash } from '../lib/rentabilidad/types';
import { projectReconciliationReport, projectReconciliationFastSummary } from '../lib/rentabilidad/reconciliation-report';
import { applyReconciliationOverlay, reconciliationProvider } from '../lib/rentabilidad/reconciliation';
import { buildStructureReport, hasCurrentAssignment } from '../lib/rentabilidad/structure-report';
import { restoreAnnualServicesProjection } from '../lib/rentabilidad/annual-services-projection';
import * as destinations from '../lib/rentabilidad/reconciliation-destinations';
import * as billedIncome from '../lib/rentabilidad/billed-income-projection';
import * as dto from '../lib/rentabilidad/reconciliation-types';

const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
function harness() {
  const calls: string[] = [], imports: string[] = []; let allowed = true, stage = true, identity = true;
  let history: any[] = [], response: any = { lines: [], history: [], provider: 'CLOUD_101' };
  let sealed: any, reports: any[] = [];
  let context: any = null, responseContextHash: string | null = null;
  let inTransaction = false, readonly = false;
  const tx = {
    async $executeRawUnsafe(sql: string) { assert(inTransaction); assert(!readonly); assert.equal(sql, 'SET TRANSACTION READ ONLY'); calls.push('ro'); readonly = true; },
    async $queryRawUnsafe(sql: string, ...args: any[]) {
      assert(inTransaction && readonly); assert.match(sql, /^SELECT/); assert.match(sql, /LIMIT 1$/);
      assert.doesNotMatch(sql, /SELECT\s+\*|;|\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i);
      if (sql === "SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1") {
        assert.deepEqual(args, []); calls.push('identity'); return [{ db: identity ? 'io_staging_finanzas' : 'wrong', usr: 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read', replication: 'origin' }];
      }
      assert(allowed && stage && identity);
      if (sql === "SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro LIMIT 1") {
        assert.deepEqual(args, []); calls.push('context:identity'); return [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'on' }];
      }
      if (sql === "SELECT to_regclass('public.rentabilidad_pr25_panel_context') IS NOT NULL AS available LIMIT 1") {
        assert.deepEqual(args, []); calls.push('context:table'); return [{ available: context !== null }];
      }
      if (sql === 'SELECT payload,source_hash AS hash FROM public.rentabilidad_pr25_panel_context WHERE year=$1 ORDER BY version DESC LIMIT 1') {
        assert.deepEqual(args, ['2026']); calls.push('context:row'); return [{ payload: context, hash: sourceHash(context) }];
      }
      assert.fail(`Unexpected SQL: ${sql}`);
    },
  };
  const mocks: any = {
    './structure-report': { buildStructureReport: (r: any, year: any, options: any) => buildStructureReport(JSON.parse(JSON.stringify(r)), year, JSON.parse(JSON.stringify(options))), hasCurrentAssignment },
    './reconciliation': { applyReconciliationOverlay: (v: any) => applyReconciliationOverlay(JSON.parse(JSON.stringify(v))), reconciliationProvider },
    './reconciliation-destinations': destinations,
    './billed-income-projection': billedIncome,
    './annual-services-projection': { restoreAnnualServicesProjection },
    './reconciliation-types': { PROVIDERS: ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] },
    './types': { RentabilidadError, sourceHash: (v: any) => sourceHash(JSON.parse(JSON.stringify(v))) },
    './auth': { async requireRentabilidadAdmin() { calls.push('acl'); return allowed ? { userId: 3 } : { error: { status: 403 } }; } },
    './annual-services-store': {async readAnnualServicesRuntime(report:any,current:any){assert(allowed&&stage&&identity);assert(report.controls?.structure);assert.equal(typeof current.revision,'string');assert(report.monthly.every((m:any)=>!Object.hasOwn(m,'clients')));calls.push('annual');return report;}},
    './detail-cache-store': { detailCacheEnvironment() { calls.push('environment'); return stage ? 'STAGING' : 'PRODUCTION'; },
      readDetailCache() { calls.push('detail'); return sealed; }, readPublishedDetailReports() { calls.push('details'); return reports; } },
    './reconciliation-store': { assertReconciliationRuntime() { calls.push('runtime'); }, async readReconciliation(query: any, actor: number) { assert(inTransaction && readonly && allowed && stage && identity); calls.push('ledger'); assert.equal(actor, 3); assert.equal(typeof query, 'function'); return { available: false, history }; },
      async getReconciliation(q: any, actor: number) { assert(!inTransaction); assert(allowed && stage && identity); calls.push(`sources:${q.provider}`); assert.equal(q.year, '2026'); assert.equal(actor, 3); return { testContextHash: responseContextHash, ...(q.provider === response.provider ? response : { provider: q.provider, lines: [], history: history.filter(h => h.payload.provider === q.provider), contracts: [] }) }; } },
    '../prisma': { prisma: { async $transaction(fn: any, options: any) { calls.push('transaction'); assert.deepEqual(JSON.parse(JSON.stringify(options)), { isolationLevel: 'RepeatableRead', timeout: 30000, maxWait: 10000 }); assert(!inTransaction); inTransaction = true; readonly = false; try { return await fn(tx); } finally { inTransaction = false; } } } },
  };
  let panelModule: any;
  function loadPanelContext() {
    assert(allowed && stage && identity && inTransaction && readonly);
    if (panelModule) return panelModule;
    const module = { exports: {} as any }, source = fs.readFileSync(path.join(root, 'lib/rentabilidad/pr25-panel-context.ts'), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, Buffer, require(name: string) {
      if (name === 'zod') return native(name);
      if (name === './reconciliation-types') return dto;
      if (name === './types') return mocks[name];
      assert.fail(`Unmocked context import ${name}`);
    } });
    return panelModule = module.exports;
  }
  const module = { exports: {} as any }, source = fs.readFileSync(path.join(root, 'lib/rentabilidad/reconciliation-report.ts'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, structuredClone, Buffer, require(name: string) { imports.push(name); if (name === './pr25-panel-context') return loadPanelContext(); if (mocks[name]) return mocks[name]; assert.fail(`Unmocked import ${name}`); }, process: { env: {} }, console, fetch() { assert.fail('HTTP forbidden'); } });
  return { api: module.exports, calls, imports, set context(v: any) { context = v; }, set responseContextHash(v: string | null) { responseContextHash = v; }, set allowed(v: boolean) { allowed = v; }, set stage(v: boolean) { stage = v; }, set identity(v: boolean) { identity = v; }, set history(v: any[]) { history = v; response.history = v; }, set response(v: any) { response = v; }, set sealed(v: any) { sealed = v; }, set reports(v: any[]) { reports = v; } };
}
test('empty ledger still reads four providers per request and sealed base; metadata is projected read-only', async () => {
  const h = harness(), f = activeFixture(); h.sealed = { revision: '12', report: f.report }; h.reports = [f.report];
  const report = { ...f.report }, summary = { period: '2026-11', ytd: { closedThrough: '2026-11' } };
  const a = await h.api.readReconciliationReport(report); assert.equal(a.products[0].cost, 0); assert.equal(a.controls.structure.monthly['2026-11'].amountCents, '1000');
  const batch = await h.api.readReconciliationReports([report]); assert.equal(batch[0].products[0].cost, 0);
  // Summary path must also reach sealed lookup without an assignment. Projection shape is supplied below.
  const noBase = harness(); await assert.rejects(() => noBase.api.readReconciliationFastSummary(summary), /RECONCILIATION_SEALED_BASE_MISSING/);
  for (const provider of ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE']) assert.equal(h.calls.filter(c => c === `sources:${provider}`).length, 2);
  assert.equal(h.calls.filter(c => c === 'acl').length, 2); assert.equal(h.calls.filter(c => c === 'ro').length, 2);
  assert.equal(noBase.calls.filter(c => c.startsWith('sources:')).length, 4);
  assert.equal(h.calls.filter(c => c === 'context:table').length, 2);
  assert(!h.calls.includes('context:row'));
  assert(h.calls.indexOf('identity') < h.calls.indexOf('ledger'));
  assert(h.calls.indexOf('ledger') < h.calls.indexOf('context:identity'));
  assert(h.calls.indexOf('context:table') < h.calls.indexOf('sources:ZOOM'));
  const context = { schema: 'PR25_PANEL_CONTEXT_V1', year: '2026', authorizedAt: '2026-12-10T21:00:00Z', declaredBy: 'Víctor', executor: 'SYNTHETIC_TEST', sourceManifest: [], groups: [], lines: [], income: null };
  const declared = harness(); declared.context = context; declared.responseContextHash = sourceHash(context);
  declared.sealed = { revision: '12', report: f.report }; declared.reports = [f.report];
  const next = await declared.api.readReconciliationReport(report);
  assert.equal(next.products[0].cost, a.products[0].cost);
  assert.equal(next.controls.structure.monthly['2026-11'].amountCents, '1000');
  assert.notEqual(next.controls.reconciliation.fingerprint, a.controls.reconciliation.fingerprint);
  assert.equal(declared.calls.filter(c => c === 'context:row').length, 1);
  assert(declared.calls.indexOf('context:row') < declared.calls.indexOf('sources:ZOOM'));
});
test('alert-only ledger is not a source shortcut and still projects native budget to Structure', async () => {
  const h = harness(), f = activeFixture(); h.history = [{ kind: 'alert', payload: { provider: 'CLOUD_101' } }]; h.sealed = { revision: '12', report: f.report }; h.reports = [f.report];
  const next = await h.api.readReconciliationReport(f.report); assert.equal(next.products[0].cost, 0); assert.equal(next.controls.structure.monthly['2026-11'].amountCents, '1000'); assert.equal(h.calls.filter(c => c.startsWith('sources:')).length, 4);
});
test('SUPER_ADMIN gate/DB identity fail before ledger source reads; Production never imports Prisma branch', async () => {
  const h = harness(), r = { mode: 'real', period: '2026-11' }; h.allowed = false;
  await assert.rejects(() => h.api.readReconciliationReport(r), /RENTABILIDAD_ACCESS_REQUIRED/); assert.deepEqual(h.calls, ['acl']);
  const bad = harness(); bad.identity = false; await assert.rejects(() => bad.api.readReconciliationReport(r), /RENTABILIDAD_STAGING_REQUIRED/); assert.ok(!bad.calls.includes('ledger'));
  const production = harness(); production.stage = false; assert.equal(await production.api.readReconciliationReport(r), r); assert.deepEqual(production.calls, ['acl', 'environment']);
  for (const blocked of [h, bad, production]) {
    assert(!blocked.imports.includes('./pr25-panel-context')); assert(!blocked.calls.some(c => c.startsWith('context:')));
  }
  assert(!production.imports.includes('../prisma')); assert(!production.imports.includes('./reconciliation-store'));
});
test('no current assignments still requires sealed base and four source reads', async () => {
  const h = harness(); h.history = [{ kind: 'assignment', payload: { provider: 'CLOUD_101' } }];
  const r = { mode: 'real', period: '2026-11' }; await assert.rejects(() => h.api.readReconciliationReport(r), /RECONCILIATION_SEALED_BASE_MISSING/); assert.equal(h.calls.filter(c => c.startsWith('sources:')).length, 4); assert.ok(h.calls.includes('detail'));
});
test('runtime module has no source writes, refresh/rebuild, HTTP, schedules, sessions or env assignment', () => {
  const source = fs.readFileSync(path.join(root, 'lib/rentabilidad/reconciliation-report.ts'), 'utf8');
  assert.doesNotMatch(source, /\b(?:INSERT\s+INTO|UPDATE\s+public|DELETE\s+FROM|TRUNCATE|CREATE\s+TABLE|ALTER\s+TABLE|fetch|axios|setInterval|setTimeout|refreshFastSummaryYear|publishFastSummaryYear|rebuildRentabilidadReport)\s*\(/i);
  assert.doesNotMatch(source, /process\.env\.[A-Z_]+\s*=|getServerSession|new PrismaClient|ProductionFastSummary/);
  for (const file of ['app/admin/rentabilidad/page.tsx', 'app/api/admin/rentabilidad/_shared.ts']) assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /readReconciliationReport/);
  assert.match(fs.readFileSync(path.join(root, 'lib/rentabilidad/published-period-read.ts'), 'utf8'), /readReconciliationReport/);
  assert.match(fs.readFileSync(path.join(root, 'lib/rentabilidad/fast-summary-store.ts'), 'utf8'), /readReconciliationFastSummary/);
  assert.equal(typeof projectReconciliationReport, 'function'); assert.equal(typeof projectReconciliationFastSummary, 'function');
});

function activeFixture() {
  const hash = 'a'.repeat(64), month = '2026-11', source = { source: 'factura:SYNTHETIC:linea:0', sourceId: 'SYNTHETIC', amount: 10, status: 'REAL', provider: 'Cloud 101' };
  const k = { contractCode: 'SYNTHETIC-CONTRACT', clientCode: 'SYNTHETIC-CLIENT', product: 'Cloud 101', income: 20, rawIncome: 20, cost: 10, rawCost: 10, estimatedCost: 0, rawEstimatedCost: 0, costSources: [{ ...source, method: 'peso en ingreso del producto' }] };
  const report = { mode: 'real', period: month, products: [{ product: 'Cloud 101', cost: 10, rawCost: 10, knownCost: 10, estimatedCost: 0, sources: [source] }], clients: [{ clientCode: k.clientCode, income: 20, cost: 10, contracts: [k] }], monthly: [{ month, products: [] }], controls: {}, businessBlocks: { ytd: { closedThrough: month } } };
  const l = { key: source.source, provider: 'CLOUD_101', month, amountCents: '1000', state: 'REAL', assignable: true, sourceHash: hash, sourceVersion: 'SYNTHETIC', invoice: { id: 'SYNTHETIC', table: 'facturas_recibidas', detailOrigin: 'native', index: 0 }, assignment: { lineKey: source.source, sourceHash: hash, sourceVersion: 'SYNTHETIC', amountCents: '1000', target: { kind: 'contract', contractCode: k.contractCode }, origin: 'manual', version: 1, hash } };
  const history = [{ kind: 'assignment', payload: { provider: 'CLOUD_101' } }];
  return { report, history, response: { provider: 'CLOUD_101', lines: [l], contracts: [{ contractCode: k.contractCode, product: 'Cloud 101', activeMonths: [month] }], history } };
}
test('financial ledger overlays current sealed base, never arbitrary legacy snapshot; missing sealed base fails closed', async () => {
  const f = activeFixture(), h = harness(); h.history = f.history; h.response = f.response; h.sealed = { revision: '12', report: f.report }; h.reports = [f.report];
  const legacy = { mode: 'real', period: '2026-11', products: [{ product: 'Cloud 101', cost: 999999 }], runs: [{ state: 'live' }] };
  const projected = await h.api.readReconciliationReport(legacy);
  assert.equal(projected.products[0].cost, 10); assert.deepEqual(JSON.parse(JSON.stringify(projected.runs)), legacy.runs); assert.ok(projected.controls.reconciliation);
  assert.ok(h.calls.indexOf('acl') < h.calls.indexOf('ledger')); assert.ok(h.calls.indexOf('sources:ZOOM') < h.calls.indexOf('detail'));
  const missing = harness(); missing.history = f.history; missing.response = f.response;
  await assert.rejects(() => missing.api.readReconciliationReport(legacy), /RECONCILIATION_SEALED_BASE_MISSING/); assert.ok(!missing.calls.includes('details'));
});
test('source-history revision race fails closed before sealed base lookup', async () => {
  const f = activeFixture(), h = harness(); h.history = f.history; h.response = { ...f.response, history: [] };
  await assert.rejects(() => h.api.readReconciliationReport(f.report), /RECONCILIATION_REVISION_CHANGED/); assert.ok(!h.calls.includes('detail'));
  const context = { schema: 'PR25_PANEL_CONTEXT_V1', year: '2026', authorizedAt: '2026-12-10T21:00:00Z', declaredBy: 'Víctor', executor: 'SYNTHETIC_TEST', sourceManifest: [], groups: [], lines: [], income: null };
  for (const [ledgerContext, responseHash] of [[null, sourceHash(context)], [context, null], [context, 'b'.repeat(64)]] as const) {
    const changed = harness(); changed.context = ledgerContext; changed.responseContextHash = responseHash;
    await assert.rejects(() => changed.api.readReconciliationReport(f.report), (error: any) => error.code === 'RECONCILIATION_CONTEXT_REVISION_CHANGED' && error.status === 409);
    assert.equal(changed.calls.filter(c => c.startsWith('sources:')).length, 4);
    assert(!changed.calls.includes('detail')); assert(!changed.calls.includes('details')); assert(!changed.calls.includes('annual'));
  }
});

test('individual and batch reads seal the exact revision without mutating or amplifying monthly client censuses', async () => {
  const f = activeFixture(), h = harness(), before = JSON.stringify(f.report);
  h.sealed = { revision: 'synthetic-42', period: f.report.period, report: f.report }; h.reports = [f.report];
  const single = await h.api.readReconciliationReport(f.report);
  assert.deepEqual(JSON.parse(JSON.stringify(single.controls.reconciliationReadSeal)), { revision: 'synthetic-42', period: '2026-11', source: 'SEALED_DETAIL_REVISION' });
  assert.equal(single.products[0].cost, 0); assert.equal(Object.hasOwn(single.monthly[0], 'clients'), false);
  assert.equal(Object.hasOwn(single.monthly[0], 'contracts'), false); assert.equal(JSON.stringify(f.report), before);
  const batch = await h.api.readReconciliationReports([f.report], { revision: 'synthetic-43' });
  assert.equal(batch[0].controls.reconciliationReadSeal.revision, 'synthetic-43');
  assert.equal(batch[0].controls.reconciliationReadSeal.period, f.report.period);
  assert.equal(Object.hasOwn(batch[0].monthly[0], 'clients'), false);
  const legacyBatch = await h.api.readReconciliationReports([f.report]);
  assert.equal(Object.hasOwn(legacyBatch[0].controls, 'reconciliationReadSeal'), false);
  const withCensus:any = structuredClone(f.report); withCensus.monthly[0].clients = structuredClone(withCensus.clients); withCensus.monthly[0].contracts = structuredClone(withCensus.clients.flatMap((c:any)=>c.contracts));
  h.reports = [withCensus];
  const kept = await h.api.readReconciliationReports([withCensus], { revision: 'synthetic-44' });
  assert.equal(kept[0].monthly[0].clients.length, 1); assert.equal(kept[0].monthly[0].contracts.length, 1);
  assert.equal(kept[0].monthly[0].clients[0].clientCode, withCensus.clients[0].clientCode);
});

const currentCorpus = '/home/ubuntu/rentabilidad-20261124/privado/20261209-pr25-staging-public-report-before.json';
test('runtime empty ledger projects current v20 corpus and batch from sealed revision without writes', { skip: !fs.existsSync(currentCorpus) }, async () => {
  const report = JSON.parse(fs.readFileSync(currentCorpus, 'utf8')), before = JSON.stringify(report), h = harness();
  h.sealed = { revision: '37', report }; h.reports = [report];
  const next = await h.api.readReconciliationReport(report); assert.equal(JSON.stringify(report), before); assert.equal(next.snapshot.version, 20); assert.equal(next.controls.structure.monthly[report.period].providers.GOOGLE_WORKSPACE, '100940');
  assert.equal(next.businessBlocks.selected.total.cost, report.businessBlocks.selected.total.cost); assert.ok(next.businessBlocks.selected.blocks[0].cost < report.businessBlocks.selected.blocks[0].cost);
  const reports = await h.api.readReconciliationReports([report]); assert.equal(reports[0].controls.structure.monthly[report.period].providers.CLOUD_101, '166358');
  const summary = { period: report.period, revision: '37', selected: report.businessBlocks.selected, ytd: report.businessBlocks.ytd };
  const fast = await h.api.readReconciliationFastSummary(summary); assert.equal(fast.selected.total.cost, summary.selected.total.cost); assert.equal(fast.selected.blocks[0].cost, next.businessBlocks.selected.blocks[0].cost);
  assert.equal(h.calls.filter(c => c === 'acl').length, 3); assert.equal(h.calls.filter(c => c === 'ro').length, 3);
  for (const provider of ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE']) assert.equal(h.calls.filter(c => c === `sources:${provider}`).length, 3);
  assert.equal(h.calls.filter(c => c === 'annual').length, 1);
  assert.ok(h.calls.lastIndexOf('annual') > h.calls.lastIndexOf('sources:GOOGLE_WORKSPACE'));
  assert.ok(h.calls.lastIndexOf('annual') > h.calls.lastIndexOf('details'));
});
