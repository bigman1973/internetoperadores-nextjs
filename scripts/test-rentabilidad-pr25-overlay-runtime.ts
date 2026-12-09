import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { RentabilidadError, sourceHash } from '../lib/rentabilidad/types';
import { projectReconciliationReport, projectReconciliationFastSummary } from '../lib/rentabilidad/reconciliation-report';
import { applyReconciliationOverlay } from '../lib/rentabilidad/reconciliation';

const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
function harness() {
  const calls: string[] = []; let allowed = true, stage = true, identity = true;
  let history: any[] = [], response: any = { lines: [], history: [], provider: 'CLOUD_101' };
  let sealed: any, reports: any[] = [];
  const tx = {
    async $executeRawUnsafe(sql: string) { assert.equal(sql, 'SET TRANSACTION READ ONLY'); calls.push('ro'); },
    async $queryRawUnsafe(sql: string) { assert.match(sql, /^SELECT/); assert.match(sql, /LIMIT 1$/); calls.push('identity'); return [{ db: identity ? 'io_staging_finanzas' : 'wrong', usr: 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read', replication: 'origin' }]; },
  };
  const mocks: any = {
    './reconciliation': { applyReconciliationOverlay: (v: any) => applyReconciliationOverlay(JSON.parse(JSON.stringify(v))) },
    './reconciliation-types': { PROVIDERS: ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] },
    './types': { RentabilidadError, sourceHash: (v: any) => sourceHash(JSON.parse(JSON.stringify(v))) },
    './auth': { async requireRentabilidadAdmin() { calls.push('acl'); return allowed ? { userId: 3 } : { error: { status: 403 } }; } },
    './detail-cache-store': { detailCacheEnvironment() { calls.push('environment'); return stage ? 'STAGING' : 'PRODUCTION'; },
      readDetailCache() { calls.push('detail'); return sealed; }, readPublishedDetailReports() { calls.push('details'); return reports; } },
    './reconciliation-store': { assertReconciliationRuntime() { calls.push('runtime'); }, async readReconciliation(query: any, actor: number) { calls.push('ledger'); assert.equal(actor, 3); assert.equal(typeof query, 'function'); return { available: false, history }; },
      async getReconciliation(q: any, actor: number) { calls.push('sources'); assert.equal(q.year, '2026'); assert.equal(actor, 3); return response; } },
    '../prisma': { prisma: { async $transaction(fn: any, options: any) { calls.push('transaction'); assert.deepEqual(JSON.parse(JSON.stringify(options)), { isolationLevel: 'RepeatableRead', timeout: 30000, maxWait: 10000 }); return fn(tx); } } },
  };
  const module = { exports: {} as any }, source = fs.readFileSync(path.join(root, 'lib/rentabilidad/reconciliation-report.ts'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, structuredClone, Buffer, require(name: string) { if (mocks[name]) return mocks[name]; assert.fail(`Unmocked import ${name}`); }, process: { env: {} }, console, fetch() { assert.fail('HTTP forbidden'); } });
  return { api: module.exports, calls, set allowed(v: boolean) { allowed = v; }, set stage(v: boolean) { stage = v; }, set identity(v: boolean) { identity = v; }, set history(v: any[]) { history = v; response.history = v; }, set response(v: any) { response = v; }, set sealed(v: any) { sealed = v; }, set reports(v: any[]) { reports = v; } };
}
test('report and fast-summary empty ledger preserve exact same object including transport and live gates on every hit', async () => {
  const h = harness(), report = { mode: 'real', period: '2026-11', summary: { cost: null, income: -1.234567 } }, summary = { period: '2026-12', ytd: { cost: null } };
  assert.equal(await h.api.readReconciliationReport(report), report); assert.equal(await h.api.readReconciliationReport(report), report);
  assert.equal(await h.api.readReconciliationFastSummary(summary), summary);
  assert.equal(h.calls.filter(c => c === 'acl').length, 3); assert.equal(h.calls.filter(c => c === 'ro').length, 3);
  assert.equal(h.calls.filter(c => c === 'ledger').length, 3); assert.ok(!h.calls.includes('sources')); assert.ok(!h.calls.includes('detail')); assert.ok(!h.calls.includes('details'));
});
test('alert resolution is not financial and does not even read sources or sealed detail', async () => {
  const h = harness(); h.history = [{ kind: 'alert', payload: { provider: 'CLOUD_101' } }];
  const r = { mode: 'real', period: '2026-11' }; assert.equal(await h.api.readReconciliationReport(r), r); assert.ok(!h.calls.includes('sources'));
});
test('SUPER_ADMIN gate/DB identity fail before ledger source reads; Production never imports Prisma branch', async () => {
  const h = harness(), r = { mode: 'real', period: '2026-11' }; h.allowed = false;
  await assert.rejects(() => h.api.readReconciliationReport(r), /RENTABILIDAD_ACCESS_REQUIRED/); assert.deepEqual(h.calls, ['acl']);
  const bad = harness(); bad.identity = false; await assert.rejects(() => bad.api.readReconciliationReport(r), /RENTABILIDAD_STAGING_REQUIRED/); assert.ok(!bad.calls.includes('ledger'));
  const production = harness(); production.stage = false; assert.equal(await production.api.readReconciliationReport(r), r); assert.deepEqual(production.calls, ['acl', 'environment']);
});
test('stale/expired assignments no current financial lines preserve original without base cache reads', async () => {
  const h = harness(); h.history = [{ kind: 'assignment', payload: { provider: 'CLOUD_101' } }];
  const r = { mode: 'real', period: '2026-11' }; assert.equal(await h.api.readReconciliationReport(r), r); assert.ok(h.calls.includes('sources')); assert.ok(!h.calls.includes('detail'));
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
  assert.ok(h.calls.indexOf('acl') < h.calls.indexOf('ledger')); assert.ok(h.calls.indexOf('sources') < h.calls.indexOf('detail'));
  const missing = harness(); missing.history = f.history; missing.response = f.response;
  await assert.rejects(() => missing.api.readReconciliationReport(legacy), /RECONCILIATION_SEALED_BASE_MISSING/); assert.ok(!missing.calls.includes('details'));
});
test('source-history revision race fails closed before sealed base lookup', async () => {
  const f = activeFixture(), h = harness(); h.history = f.history; h.response = { ...f.response, history: [] };
  await assert.rejects(() => h.api.readReconciliationReport(f.report), /RECONCILIATION_REVISION_CHANGED/); assert.ok(!h.calls.includes('detail'));
});

const currentCorpus = '/home/ubuntu/rentabilidad-20261124/privado/20261209-pr25-staging-public-report-before.json';
test('runtime empty ledger preserves current v20 corpus and batch by identity without sealed/source reads', { skip: !fs.existsSync(currentCorpus) }, async () => {
  const report = JSON.parse(fs.readFileSync(currentCorpus, 'utf8')), before = JSON.stringify(report), h = harness();
  assert.equal(report.snapshot.version, 20);
  assert.equal(await h.api.readReconciliationReport(report), report); assert.equal(JSON.stringify(report), before);
  const reports = [report]; assert.equal(await h.api.readReconciliationReports(reports), reports);
  const summary = { period: report.period, revision: '37', selected: report.businessBlocks.selected, ytd: report.businessBlocks.ytd };
  assert.equal(await h.api.readReconciliationFastSummary(summary), summary);
  assert.equal(h.calls.filter(c => c === 'acl').length, 3); assert.equal(h.calls.filter(c => c === 'ro').length, 3);
  assert.ok(!h.calls.includes('sources')); assert.ok(!h.calls.includes('detail')); assert.ok(!h.calls.includes('details'));
});
