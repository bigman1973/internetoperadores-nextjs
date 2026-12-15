import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { loadVM, root, principal, JobDouble } from './test-rentabilidad-derived-publication-jobs';
import { buildBusinessBlocks } from '../lib/rentabilidad/bloques';
import { prepareFastSummary } from '../lib/rentabilidad/fast-summary';
import { sealRuntimePresentation } from '../lib/rentabilidad/runtime-presentation';
import { sourceHash } from '../lib/rentabilidad/types';
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const h = { id: '00000000-0000-4000-8000-000000000001', version: 1, sourceHash: 'a'.repeat(64) };
function fixture(period: string) {
  const blocks = buildBusinessBlocks({ report: { period, mode: 'real', monthly: periods.map(month => ({ month, products: [] })) },
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [],
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
  const report = { period, mode: 'real', snapshot: h, generatedAt: '2026-12-15T07:00:00.000Z', products: [], clients: [], monthly: [], businessBlocks: blocks };
  return { report, summary: prepareFastSummary(blocks, h, '40', '2026-12-15T07:00:00.000Z') };
}
const fixtures = periods.map(fixture);
test('worker executes exactly one phase and durable checkpoint resumes all twelve after interruption', async () => {
  const d = new JobDouble(), jobs = d.module(); d.enqueue('40'); let inserted = 0, interrupted = true, preparedCalls = 0;
  const detail = { environment: 'STAGING', revision: '40', sourcePin: 'b'.repeat(64), rows: periods.map(period => ({ period, reportHash: 'c'.repeat(64) })) };
  const worker = loadVM('lib/rentabilidad/derived-publication-worker.ts', {
    './derived-publication-jobs': jobs,
    './detail-cache-store': { prepareDetailCacheYear: async () => { preparedCalls++; return detail; },
      publishDetailCacheYear: async (_p: any, _actor: any, guard: any) => d.transaction(async tx => {
        await guard(tx); if (interrupted) { interrupted = false; throw Error('PROCESS_INTERRUPTED'); } inserted += 12;
      }) },
  });
  const first = await worker.runDerivedPublicationWorker(principal); assert.equal(first.status, 'ERROR'); assert.equal(inserted, 0);
  assert.equal(d.jobs[0].phase, 'ERROR'); assert.deepEqual(d.jobs[0].checkpoint, {});
  d.now = 31;
  const second = await worker.runDerivedPublicationWorker(principal); assert.equal(second.phase, 'SUMMARY'); assert.equal(second.status, 'PENDING');
  assert.equal(inserted, 12); assert.equal(preparedCalls, 2); assert.equal(d.jobs[0].checkpoint.detail.hashes.length, 12);
  assert.equal(d.jobs[0].attempts, 0);
});
test('source-changed preparation supersedes/requeues current, never labels completed', async () => {
  const d = new JobDouble(), jobs = d.module(); d.enqueue('40'); let inserted = 0;
  const worker = loadVM('lib/rentabilidad/derived-publication-worker.ts', {
    './derived-publication-jobs': jobs, './detail-cache-store': {
      prepareDetailCacheYear: async () => { d.revision = '41'; d.enqueue('41'); return { revision: '41', environment: 'STAGING' }; },
      publishDetailCacheYear: async () => { inserted++; },
    },
  });
  const status = await worker.runDerivedPublicationWorker(principal);
  assert.equal(status.status, 'SUPERSEDED'); assert.equal(inserted, 0); assert.equal(d.jobs[0].superseded, true);
  assert.equal(d.jobs[1].phase, 'DETAIL');
});
test('actual summary publisher calls lease guard inside native TX after head CAS, before any INSERT', async () => {
  const statements: string[] = []; let changed = false, fenced = true, inserts = 0;
  const tx = { $queryRawUnsafe: async (sql: string, ..._args: any[]) => {
    statements.push(sql);
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'off', isolation: 'read committed', replication: 'origin' }];
    if (sql.includes('usuarios_admin')) return [{ id: 3 }]; if (sql.includes('pg_advisory')) return [{ locked: '' }];
    if (sql.includes('FROM rentabilidad_get_revisions')) return [{ revision: changed ? '41' : '40', id: h.id, version: h.version, hash: h.sourceHash }];
    throw Error('UNEXPECTED_SQL');
  }, $executeRawUnsafe: async () => { inserts++; return 1; } };
  const store = loadVM('lib/rentabilidad/fast-summary-store.ts', { '../prisma': { prisma: { $transaction: (fn: any) => fn(tx) } },
    './bloques-reader': { businessBlocksStageConfigured: () => true } });
  const guard = async (actualTx: any) => { assert.equal(actualTx, tx); assert.equal(inserts, 0);
    assert.ok(statements.some(s => s.includes('pg_advisory'))); if (fenced) throw Error('DERIVED_FENCED'); };
  await assert.rejects(() => store.publishFastSummaryYear(fixtures.map(f => f.summary), 3, guard), /DERIVED_FENCED/); assert.equal(inserts, 0);
  changed = true; fenced = false; await assert.rejects(() => store.publishFastSummaryYear(fixtures.map(f => f.summary), 3, guard), /FAST_SUMMARY_SOURCE_CHANGED/);
  assert.equal(inserts, 0);
});
test('actual runtime publisher first-INSERT callback rejects expired worker and negative native CAS', async () => {
  let changed = false, inserts = 0;
  const source = { revision: '40', sourceHash: '', heads: periods.map(period => ({ period, id: h.id, version: h.version,
    hash: h.sourceHash, detailHash: 'b'.repeat(64), summaryHash: 'c'.repeat(64) })) };
  const tx = { $queryRawUnsafe: async (sql: string, ..._args: any[]) => {
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'off', isolation: 'repeatable read', replication: 'origin' }];
    if (sql.includes('usuarios_admin')) return [{ id: 3 }]; if (sql.includes('pg_advisory')) return [{ locked: '' }];
    if (sql.includes('immutableSources') || sql.includes('count(*)::int AS count FROM pg_trigger')) return [{ count: 4 }];
    if (sql.includes('SELECT r.revision')) return [{ revision: changed ? '41' : '40' }];
    if (sql.includes('unnest($1')) return source.heads;
    if (sql.includes('SELECT version,source_hash')) return [];
    if (sql.includes('rentabilidad_reconciliation_events LIMIT')) return [{ count: '0', hash: 'd'.repeat(32) }];
    if (sql.includes('facturas_recibidas') || sql.includes('movimientos_bancarios')) return [{ hash: 'e'.repeat(32) }];
    throw Error('UNEXPECTED_SQL');
  }, $executeRawUnsafe: async () => { inserts++; return 1; } };
  const store = loadVM('lib/rentabilidad/runtime-presentation-store.ts', { '../prisma': { prisma: { $transaction: (fn: any) => fn(tx) } },
    './bloques-reader': { businessBlocksStageConfigured: () => true }, './detail-cache-store': { detailCacheInstalled: async () => true } });
  const current = await store.readRuntimeSource((sql: string, a: any[] = []) => tx.$queryRawUnsafe(sql, ...a));
  const rows = fixtures.map(f => sealRuntimePresentation(f.report, f.summary, current));
  await assert.rejects(() => store.publishRuntimePresentations(rows, 3, async (actual: any) => {
    assert.equal(actual, tx); assert.equal(inserts, 0); throw Error('DERIVED_FENCED');
  }), /DERIVED_FENCED/);
  changed = true; await assert.rejects(() => store.publishRuntimePresentations(rows, 3, async () => {}), /RUNTIME_PRESENTATION_SOURCE_CHANGED/);
  assert.equal(inserts, 0);
});
test('pure stage runtime uses exact closedThrough delta and compacts report without financial drift', () => {
  let closing: string | undefined;
  const summaries = fixtures.map(f => ({ ...f.summary, ytd: { ...f.summary.ytd, closedThrough: '2026-10' } }));
  const producer = loadVM('lib/rentabilidad/runtime-presentation-stage-producer.ts', {
    './derived-publication-jobs': {}, './detail-cache-store': {}, './annual-services-store': {}, './reconciliation-report': {
      projectReconciliationReport: (r: any) => r,
      projectReconciliationFastSummary: (s: any, base: any, next: any) => { assert.equal(base.period, '2026-10'); assert.equal(next.period, '2026-10'); closing = base.period; return s; },
    }, './billed-income-projection': { projectBilledIncomeReport: (r: any) => r },
    './runtime-presentation': { sealRuntimePresentation: (r: any, s: any) => ({ report: r, summary: s }) },
  });
  const source = { revision: '40', heads: [], sourceHash: 'f'.repeat(64) };
  const rows = producer.projectStageRuntimePresentations(fixtures.map(f => f.report), { context: null, annual: null, red: [], responses: [], summaries }, source);
  assert.equal(rows.length, 12); assert.equal(closing, '2026-10');
  assert.equal(sourceHash(JSON.parse(JSON.stringify(rows[10].report.businessBlocks))), sourceHash(JSON.parse(JSON.stringify(fixtures[10].report.businessBlocks))));
});
test('worker import boundary and existing cron bearer/Stage gates; no new scheduler/source replay', () => {
  const worker = fs.readFileSync(path.join(root, 'lib/rentabilidad/derived-publication-worker.ts'), 'utf8');
  assert.doesNotMatch(worker.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, ''), /after\(|fetch\(|providers\/|ispgestion|microsoft-graph|createP2|setInterval|DAILY_UTC/);
  assert.doesNotMatch(worker, /PREPARATION_BUDGET_MS|runtime-presentation-production/);
  assert.match(worker, /BUDGET_MS = 215_000/); assert.match(worker, /loadProductionRuntimeAdapter\(\)/);
  assert.match(worker, /DETAIL: \{ STAGING: 60_000 \+ 15_000, PRODUCTION: 120_000 \+ 15_000 \}/);
  const detailPublisher = fs.readFileSync(path.join(root, 'lib/rentabilidad/detail-cache-store.ts'), 'utf8');
  assert.match(detailPublisher, /timeout:p\.environment==='STAGING'\?60_000:120_000,maxWait:15_000/);
  assert.match(worker, /SUMMARY: \{ STAGING: 30_000 \+ 15_000, PRODUCTION: 90_000 \+ 15_000 \}/);
  assert.match(worker, /RUNTIME: 60_000 \+ 15_000/);
  assert.match(worker, /timeout: 60_000, maxWait: 15_000/);
  assert.match(worker, /PRODUCTION_RUNTIME_FENCES/); assert.match(worker, /publishProductionRuntimePresentationsFromTransaction\(tx/);
  const assembly = fs.readFileSync(path.join(root, 'lib/finanzas/sync-jobs/assembly.ts'), 'utf8');
  const cron = assembly.slice(assembly.indexOf('export function financeSyncWorkerCronRoute'));
  assert.ok(cron.indexOf('validCronBearer') < cron.indexOf('runDerivedPublicationWorker'));
  assert.ok(cron.indexOf("detailCacheEnvironment() === 'STAGING'") < cron.indexOf('productionBackgroundConfigured()'));
  assert.match(cron, /configuredSystemActorId\(process.env\)/);
});

class WorkerClock {
  now = 0; timers = new Map<number, { fn: () => void; delay: number }>(); sequence = 0;
  globals() {
    const clock = this;
    return { Date: class extends Date { static now() { return clock.now; } },
      setTimeout: (fn: () => void, delay: number) => { const id = ++clock.sequence; clock.timers.set(id, { fn, delay }); return id; },
      clearTimeout: (id: number) => clock.timers.delete(id) };
  }
  expire() { for (const { fn } of [...this.timers.values()]) fn(); }
}
function budgetHarness(phase: 'DETAIL' | 'SUMMARY' | 'RUNTIME', environment: 'STAGING' | 'PRODUCTION', elapsed: number) {
  const clock = new WorkerClock(), calls: string[] = [], errors: string[] = [];
  let inserts = 0, guardDelay = 0, nativeChanged = false;
  let prepareBarrier: Promise<void> | undefined, guardBarrier: Promise<void> | undefined;
  const detailPin = 'b'.repeat(64);
  const stored = fixtures.map((f, i) => ({ period: periods[i], id: h.id, version: h.version, hash: h.sourceHash,
    reportHash: sourceHash(JSON.parse(JSON.stringify(f.report))), pin: detailPin }));
  const lease = { id: h.id, environment, graph: environment === 'STAGING' ? 'stage-business-blocks-material-get-v1'
    : 'production-business-blocks-publication-pin18-v1', revision: '40', generation: '1', phase, token: 'token',
    checkpoint: { detail: { sourcePin: detailPin, fastSourcePin: 'fast', hashes: stored.map(r => ({ hash: r.reportHash })) } } };
  const rows = periods.map(period => ({ period, revision: '40', sourceHash: 'f'.repeat(64), hash: 'd'.repeat(64) }));
  // Extra properties stand for the richer native DTO. The worker must pass this
  // very object to the bridge publisher, not truncate to its minimum interface.
  const prepared = { source: { revision: '40', sourceHash: 'f'.repeat(64), publication: { id: h.id }, heads: [] },
    rows, schema: 'PR25_PRODUCTION_RUNTIME_PREPARED_V1', seal: 'exact-native-seal' };
  const tx = { $executeRawUnsafe: async (sql: string) => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); return 0; },
    $queryRawUnsafe: async (sql: string, ...args: any[]) => {
      if (sql.includes('pg_advisory_xact_lock')) { calls.push(`lock:${args[0]}`); return [{ locked: '' }]; }
      assert.match(sql, /FROM public.rentabilidad_public_detail_reports/); return stored;
    } };
  const jobs = {
    claimDerivedPublication: async (p: any) => { assert.equal(p, principal); calls.push('claim'); return lease; },
    derivedDatabase: async () => ({ $transaction: async (fn: any, options: any) => {
      calls.push('tx');
      if (environment === 'PRODUCTION' && phase === 'RUNTIME') {
        assert.equal(options.timeout, 60_000); assert.equal(options.maxWait, 15_000); assert.equal(options.isolationLevel, 'ReadCommitted');
      }
      return fn(tx);
    } }),
    assertDerivedTransaction: async (actual: any, p: any, ro: boolean) => { assert.equal(actual, tx); assert.equal(p, principal); assert.equal(ro, true); },
    guardDerivedPublication: async (actual: any, p: any, claimed: any, next: string) => {
      assert.equal(actual, tx); assert.equal(p, principal); assert.equal(claimed, lease);
      assert.equal(next, phase === 'DETAIL' ? 'SUMMARY' : phase === 'SUMMARY' ? 'RUNTIME' : 'COMPLETED');
      calls.push('fence'); if (guardBarrier) await guardBarrier; clock.now += guardDelay;
    },
    sanitizedDerivedError: (e: any) => e.message === 'DERIVED_BUDGET_EXCEEDED' ? e.message
      : e.message.endsWith('_SOURCE_CHANGED') ? 'DERIVED_SOURCE_CHANGED' : 'DERIVED_FAILED',
    failDerivedPublication: async (_p: any, claimed: any, e: any) => { assert.equal(claimed, lease); errors.push(e.message); calls.push('fail'); },
  };
  const prepare = async () => { calls.push('prepare'); if (prepareBarrier) await prepareBarrier; clock.now = elapsed; };
  const publish = async (_rows: any, _p: any, guard: any) => { calls.push('publisher'); await guard(tx); calls.push('insert'); inserts += 12; };
  const adapter = {
    PRODUCTION_RUNTIME_FENCES: ['native-revision', 'native-events', 'native-writer'],
    prepareProductionRuntimePresentations: async (p: any) => { assert.equal(p, principal); await prepare(); return prepared; },
    readProductionRuntimeSource: async (q: any) => { assert.equal(typeof q, 'function'); calls.push('native-source');
      return nativeChanged ? { ...prepared.source, sourceHash: 'a'.repeat(64) } : prepared.source; },
    publishProductionRuntimePresentationsFromTransaction: async (actual: any, raw: any, p: any) => {
      assert.equal(actual, tx); assert.equal(raw, prepared); assert.equal(p, principal); assert.equal(raw.seal, 'exact-native-seal');
      assert.deepEqual(calls.filter(c => c.startsWith('lock:')), adapter.PRODUCTION_RUNTIME_FENCES.map(l => `lock:${l}`));
      assert.ok(calls.indexOf('native-source') < calls.indexOf('fence')); calls.push('insert'); inserts += 12;
    },
    untouchedNativeExport: 'preserved',
  };
  const worker = loadVM('lib/rentabilidad/derived-publication-worker.ts', {
    './derived-publication-jobs': jobs,
    './detail-cache-store': { readPublishedDetailReports: async () => { await prepare(); return fixtures.map(f => f.report); },
      prepareDetailCacheYear: async () => { await prepare(); return { environment, revision: '40', sourcePin: detailPin,
        pins: { fastSourcePin: 'fast' }, rows: stored }; }, publishDetailCacheYear: publish },
    './fast-summary-store': { publishFastSummaryYear: publish },
    './fast-summary-production': { prepareProductionFastSummaryYear: async () => { await prepare(); return { revision: '40', sourcePin: 'fast', rows: fixtures.map(f => f.summary) }; },
      publishProductionFastSummaryYear: publish },
    './runtime-presentation-stage-producer': { prepareStageRuntimePresentations: async () => { await prepare(); return rows; } },
    './runtime-presentation-store': { publishRuntimePresentations: publish },
    './production-runtime-adapter': { loadProductionRuntimeAdapter: async () => { calls.push('bridge'); return adapter; } },
  }, undefined, clock.globals());
  return { clock, calls, errors, run: () => worker.runDerivedPublicationWorker(principal), inserts: () => inserts,
    guardDelay: (ms: number) => { guardDelay = ms; }, nativeChanged: () => { nativeChanged = true; },
    holdPreparation: (barrier: Promise<void>) => { prepareBarrier = barrier; },
    holdFence: (barrier: Promise<void>) => { guardBarrier = barrier; } };
}

test('one phase per invocation preserves native publish bound; Runtime 95.7/125/130 seconds all fit', async () => {
  for (const [phase, environment, ms] of [
    ['DETAIL', 'STAGING', 74_000], ['DETAIL', 'STAGING', 134_000], ['DETAIL', 'PRODUCTION', 74_000],
    ['SUMMARY', 'STAGING', 164_000], ['SUMMARY', 'PRODUCTION', 104_000],
    ['RUNTIME', 'STAGING', 95_700], ['RUNTIME', 'STAGING', 125_000], ['RUNTIME', 'STAGING', 130_000], ['RUNTIME', 'PRODUCTION', 130_000],
  ] as const) {
    const h = budgetHarness(phase, environment, ms), result = await h.run();
    assert.equal(result.status, phase === 'RUNTIME' ? 'COMPLETED' : 'PENDING'); assert.equal(h.inserts(), 12);
    assert.equal(h.calls.filter(c => c === 'prepare').length, 1); assert.equal(h.calls.filter(c => c === 'fence').length, 1);
    assert.equal(h.clock.timers.size, 0); assert.deepEqual(h.errors, []);
  }
});

test('phase-specific preparation limits never enter a publisher too late', async () => {
  for (const [phase, environment, reserve] of [
    ['DETAIL', 'STAGING', 60_000 + 15_000], ['DETAIL', 'PRODUCTION', 120_000 + 15_000],
    ['SUMMARY', 'STAGING', 30_000 + 15_000],
    ['SUMMARY', 'PRODUCTION', 90_000 + 15_000], ['RUNTIME', 'STAGING', 60_000 + 15_000], ['RUNTIME', 'PRODUCTION', 60_000 + 15_000],
  ] as const) {
    const h = budgetHarness(phase, environment, 215_000 - reserve - 5_000), result = await h.run();
    assert.equal(result.status, 'ERROR'); assert.equal(result.error, 'DERIVED_BUDGET_EXCEEDED'); assert.equal(h.inserts(), 0);
    assert.ok(!h.calls.includes('publisher')); assert.ok(!h.calls.includes('fence')); assert.equal(h.clock.timers.size, 0);
  }
});

test('preparation losing the 215s race cannot publish when its old Promise finally resolves', async () => {
  let release!: () => void; const barrier = new Promise<void>(resolve => { release = resolve; });
  const h = budgetHarness('RUNTIME', 'STAGING', 100_000); h.holdPreparation(barrier);
  const pending = h.run(); await new Promise(resolve => setImmediate(resolve));
  assert.equal([...h.clock.timers.values()][0].delay, 215_000); h.clock.expire();
  const result = await pending; assert.equal(result.error, 'DERIVED_BUDGET_EXCEEDED'); assert.equal(h.inserts(), 0);
  release(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.inserts(), 0); assert.ok(!h.calls.includes('publisher')); assert.equal(h.errors.length, 1);
});

test('expired budget after awaiting durable fence rejects before first INSERT, including the timed-out Promise', async () => {
  const late = budgetHarness('RUNTIME', 'STAGING', 130_000); late.guardDelay(80_000);
  assert.equal((await late.run()).error, 'DERIVED_BUDGET_EXCEEDED'); assert.equal(late.inserts(), 0);
  let release!: () => void; const barrier = new Promise<void>(resolve => { release = resolve; });
  const h = budgetHarness('RUNTIME', 'STAGING', 130_000); h.holdFence(barrier);
  const pending = h.run(); await new Promise(resolve => setImmediate(resolve)); assert.ok(h.calls.includes('fence'));
  h.clock.expire(); assert.equal((await pending).error, 'DERIVED_BUDGET_EXCEEDED');
  release(); await new Promise(resolve => setImmediate(resolve)); assert.equal(h.inserts(), 0); assert.equal(h.errors.length, 1);
});

test('Production bridge preserves exact prepared native object and lock/source order; negative native source is fenced', async () => {
  const h = budgetHarness('RUNTIME', 'PRODUCTION', 125_000);
  assert.equal((await h.run()).status, 'COMPLETED'); assert.equal(h.inserts(), 12); assert.ok(h.calls.includes('bridge'));
  const changed = budgetHarness('RUNTIME', 'PRODUCTION', 125_000); changed.nativeChanged();
  assert.equal((await changed.run()).status, 'SUPERSEDED'); assert.equal(changed.inserts(), 0); assert.ok(!changed.calls.includes('fence'));
});

test('Staging bridge fails closed regardless of leftover Production file and durable reader imports only bridge', async () => {
  const adapter = loadVM('lib/rentabilidad/production-runtime-adapter.ts', {});
  await assert.rejects(() => adapter.loadProductionRuntimeAdapter(), /^Error: DERIVED_PRODUCTION_NOT_CONFIGURED$/);
  const reader = fs.readFileSync(path.join(root, 'lib/rentabilidad/durable-runtime-read.ts'), 'utf8');
  assert.match(reader, /await loadProductionRuntimeAdapter\(\)/);
  assert.doesNotMatch(reader, /import\(['"]\.\/runtime-presentation-production['"]\)/);
  const bridge = fs.readFileSync(path.join(root, 'lib/rentabilidad/production-runtime-adapter.ts'), 'utf8').replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, '');
  assert.doesNotMatch(bridge, /runtime-presentation-production|company-groups-pr25|PRODUCTION_RUNTIME_PRESENTATION_SCHEMA|import\(/);
});

test('durable current and candidate SQL sort native bigint (9->40, 18->29, 9->19), with exact bridge mocks', async () => {
  for (const environment of ['STAGING', 'PRODUCTION'] as const) for (const ledger of [['9', '40'], ['18', '29'], ['9', '19']]) {
    const production = environment === 'PRODUCTION', revision = ledger[1], sha = 'a'.repeat(64), calls: string[] = [];
    const runtime = await import('../lib/rentabilidad/runtime-presentation');
    const fast = await import('../lib/rentabilidad/fast-summary');
    const publication = { id: h.id, version: 1, hash: sha };
    const source = { revision, sourceHash: sha };
    const schema = production ? 'PR25_RUNTIME_PRESENTATION_PRODUCTION_V1' : runtime.RUNTIME_PRESENTATION_SCHEMA;
    const scope = production ? '9eba035e51ce8b85a6eeec409b2d1eeec58b1df775b1641168ac50c70ac37d66' : runtime.RUNTIME_PRESENTATION_SCOPE;
    const graph = production ? fast.PRODUCTION_GET_GRAPH : fast.GET_GRAPH;
    const nativeRows = periods.map(period => ({ period, revision, sourceHash: sha, actor: 3, id: h.id, version: 1, hash: sha,
      detailHash: sha, summaryHash: sha, runtimeSummaryHash: sha, runtimeReportHash: sha, sourcePin: sha,
      detailPayloadHash: sha, detailParityHash: sha, detailSourcePin: sha, detailSeal: sha, summaryProjectionHash: sha,
      nativeDetailValid: true, nativeSummaryValid: true, runtimeMetadataValid: true }));
    const query = async (sql: string, args: any[] = []) => {
      calls.push(sql);
      if (sql.includes('current_database()')) return [{ db: production ? 'railway' : 'io_staging_finanzas',
        usr: production ? 'postgres' : 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read', replication: 'origin' }];
      if (sql.includes('usuarios_admin')) return [{ id: 3 }];
      if (sql.includes('to_regclass') && !sql.includes('pg_trigger')) return [{ installed: true }];
      if (sql.includes('pg_trigger')) return [{ count: 6 }];
      if (sql.startsWith('SELECT v.revision::text')) {
        assert.equal(sql, `SELECT v.revision::text AS revision FROM public.${production ? 'rentabilidad_production_fast_revisions' : 'rentabilidad_get_revisions'} v\n    WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1`);
        assert.deepEqual(Array.from(args), [graph]);
        return [{ revision: [...ledger].sort((a, b) => BigInt(a) > BigInt(b) ? -1 : 1)[0] }];
      }
      if (sql === 'SELECT native_production_head LIMIT 1') return [{ revision, ...publication }];
      if (sql.startsWith('SELECT m.period FROM unnest')) { assert.ok(production); return periods.map(period => ({ period })); }
      if (sql.startsWith('SELECT r.revision::text')) {
        const pc = production ? ',publication_id AS "publicationId",publication_version AS "publicationVersion",publication_hash AS "publicationHash"' : '';
        const gp = production ? ',publication_id,publication_version,publication_hash' : '';
        assert.equal(sql, `SELECT r.revision::text AS revision,source_hash AS "sourceHash"${pc},max(prepared_at)::text AS "completedAt"\n      FROM public.rentabilidad_runtime_presentations r WHERE scope_hash=$1 AND schema_version=$2 AND period=ANY($3::text[]) AND r.revision<=$4::bigint\n      GROUP BY r.revision,source_hash${gp}\n      HAVING count(*)=12 AND count(DISTINCT period)=12\n      ORDER BY r.revision DESC,max(prepared_at) DESC,source_hash DESC${gp} LIMIT 25 OFFSET 0`);
        assert.equal(args[0], scope); assert.equal(args[1], schema); assert.equal(args[3], revision);
        return [...ledger].sort((a, b) => BigInt(a) > BigInt(b) ? -1 : 1).map(revision => ({ revision, sourceHash: sha,
          ...(production ? { publicationId: publication.id, publicationVersion: 1, publicationHash: sha } : {}) }));
      }
      if (sql.startsWith('SELECT r.period,r.revision::text')) {
        assert.equal(args[2], revision); return nativeRows;
      }
      throw Error(`UNEXPECTED_DURABLE_SQL:${sql}`);
    };
    const reader = loadVM('lib/rentabilidad/durable-runtime-read.ts', {
      './detail-cache-store': { detailCacheEnvironment: () => environment, detailCacheInstalled: async () => true },
      './runtime-presentation-store': { runtimePresentationConfigured: () => true, readRuntimeSource: async () => source },
      './fast-summary-production': { fastSummaryProductionConfigured: () => true, productionFastSummaryInstalled: async () => true,
        FAST_PRODUCTION_HEAD_SQL: 'SELECT native_production_head LIMIT 1' },
      './runtime-presentation': { ...runtime, PRODUCTION_RUNTIME_PRESENTATION_SCHEMA: schema,
        PRODUCTION_RUNTIME_PRESENTATION_SCOPE: scope, validateProductionRuntimePresentation: () => {} },
      './fast-summary': { ...fast, FAST_PRODUCTION_PR25_SCHEMA: 'io-production-fast-summary-pr25-v1',
        FAST_PRODUCTION_PR25_SCOPE: 'e2e8e6aa7bbc00c61f52e1d988ea4a7b0196c08bd8eeb075103de94b1eb920b2' },
      './production-runtime-adapter': { loadProductionRuntimeAdapter: async () => ({
        readProductionRuntimeSource: async (q: any) => { assert.equal(typeof q, 'function'); return source; },
      }) },
    });
    const metadata = await reader.readDurableRuntimePackageMetadataFromTransaction(query, environment);
    assert.equal(metadata.currentRevision, revision); assert.equal(metadata.servedRevision, revision);
    assert.equal(metadata.heads.length, 12); assert.equal(metadata.publicationStatus.pending, false);
    assert.equal(calls.filter(sql => sql.startsWith('SELECT r.period,')).length, 1);
  }
});
