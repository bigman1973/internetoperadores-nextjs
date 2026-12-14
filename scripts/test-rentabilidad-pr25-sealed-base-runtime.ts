import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { RentabilidadError, sourceHash } from '../lib/rentabilidad/types';
import { buildBusinessBlocks } from '../lib/rentabilidad/bloques';
import { prepareFastSummary, validateFastSummary } from '../lib/rentabilidad/fast-summary';
import { sealDetailReport } from '../lib/rentabilidad/detail-cache';
import { businessBlocksStageConfigured, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';

/**
 * Offline regression for PR25d. Run from the repo root:
 *   pnpm exec tsx --test scripts/test-rentabilidad-pr25-sealed-base-runtime.ts
 * Optional RENTABILIDAD_PR25_TEST_SOURCE_ROOT overrides existing source files
 * with a read-only baseline directory (e.g. git-show copies of page and _shared).
 *
 * Unlike the fast-summary identity doubles, this loads reconciliation-report.ts,
 * detail-cache-store.ts, fast-summary-store.ts, report.ts and page.tsx themselves.
 * Only the database, live ACL, native cost reader and provider/source census are
 * doubled. No real Prisma client, HTTP, environment, session or private corpus is
 * used. The annual-services double isolates this regression; it does NOT certify
 * the separate annual reader's fallback (which also requires a sealed base).
 *
 * Confirmed runtime cause: native revision 40 and derived revision 37 cannot be
 * combined. Page/API must reject a DETAIL MISS before reading a legacy report or
 * costs; preparing/publishing current derivatives is a separate explicit action.
 * Keep the reader's identity, revision and financial-base rejection checks.
 * HEAD 8515a89 is expected to fail the page/API early-MISS and page-HIT regressions.
 */
type Row = Record<string, any>;
const root = path.resolve(__dirname, '..');
const native = createRequire(path.join(root, 'package.json'));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const hash = (value: unknown) => sourceHash(copy(value));
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const revision = '37';
const preparedAt = '2026-12-14T09:00:00.000Z';
const environment = Object.freeze({
  DATABASE_URL: 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3', IO_PRODUCTION_READ_ONLY: '0',
});
function snapshot(period: string): Row {
  return { id: `00000000-0000-4000-8000-${String(periods.indexOf(period) + 1).padStart(12, '0')}`,
    month: period, kind: 'PROYECCION', version: 20, sourceHash: 'a'.repeat(64), createdAt: preparedAt };
}
function product(period: string): Row {
  const cost = periods.indexOf(period) + 1;
  return { product: 'Cloud 101', income: 100, rawIncome: 100, cost, rawCost: cost,
    knownCost: cost, estimatedCost: 0, rawEstimatedCost: 0, margin: 100 - cost,
    sources: [{ source: `factura:SYNTHETIC-${period}:linea:0`, sourceId: `SYNTHETIC-${period}`,
      amount: cost, status: 'REAL', provider: 'Cloud 101' }] };
}
function fixture(period = '2026-11'): Row {
  const monthly = periods.map(month => ({ month, products: [product(month)] }));
  const b = buildBusinessBlocks({ report: { period, mode: 'real', monthly },
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [], purchases: [], links: [],
    contractsByMonth: {}, draxtonIds: [], source: { environment: 'STAGING', database: 'io_staging_finanzas',
      readOnly: true, bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
  // Synthetic public financial metrics with distinct own-month costs. No business
  // arithmetic is replaced in the tested reconciliation projection.
  const metrics = (m: Row, cost: number) => {
    for (const metric of [...m.blocks, m.total]) {
      const own = ['IO_TELECOM', 'TOTAL'].includes(metric.id);
      Object.assign(metric, { income: own ? 100 : 0, cost: own ? cost : 0, knownCost: own ? cost : 0,
        estimatedCost: 0, personal: 0, margin: own ? 100 - cost : 0,
        afterPersonal: own ? 100 - cost : 0, marginIncome: own ? 100 : 0 });
    }
  };
  b.months.forEach(m => metrics(m, periods.indexOf(m.month!) + 1));
  metrics(b.selected, periods.indexOf(period) + 1);
  metrics(b.ytd, periods.slice(0, 11).reduce((sum, _, i) => sum + i + 1, 0));
  return { period, mode: 'real', generatedAt: preparedAt, snapshot: snapshot(period),
    products: [product(period)], clients: [], monthly, controls: {}, businessBlocks: b };
}
function fast(report: Row) {
  const s = report.snapshot;
  return prepareFastSummary(report.businessBlocks, { id: s.id, version: s.version, sourceHash: s.sourceHash }, revision, preparedAt);
}
function sealed(report: Row) {
  const s = report.snapshot;
  return sealDetailReport(report, { environment: 'STAGING', mode: 'real', period: report.period,
    head: { revision, id: s.id, version: s.version, hash: s.sourceHash },
    sourcePin: 'b'.repeat(64), preparedAt });
}

const fixtureReports = new Map(periods.map(period => [period, fixture(period)]));
const fixtureRows = new Map(periods.map(period => [period, sealed(fixtureReports.get(period)!)]));
const transpiled = new Map<string, { source: string; code: string }>();

function harness() {
  const reports = new Map([...fixtureReports].map(([period, report]) => [period, copy(report)]));
  const rows = new Map([...fixtureRows].map(([period, row]) => [period, copy(row)]));
  const calls: string[] = [], imports: string[] = [], statements: { sql: string; args: unknown[] }[] = [];
  const state = {
    cacheInstalled: true, missingDetail: new Set<string>(), missingSnapshots: new Set<string>(),
    missingFast: false, headRevision: revision, allowed: true, authStatus: 403, stage: true,
    fastSnapshotPatch: {} as Row,
    identity: [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'on',
      isolation: 'repeatable read', replication: 'origin' }] as Row[],
    history: [] as Row[], responseHistory: null as Row[] | null,
    context: null as Row | null, contextHash: null as string | null,
    detailError: null as Error | null, costError: null as Error | null,
  };
  let inTransaction = false, readonly = false;
  const snapshots = (period?: string) => [...reports.values()]
    .filter(r => (!period || r.period === period) && !state.missingSnapshots.has(r.period))
    .map(r => ({ ...copy(r.snapshot), payload: copy(r) }));
  const head = (period: string) => {
    const s = reports.get(period)!.snapshot;
    return { period, revision: state.headRevision, id: s.id, version: s.version, hash: s.sourceHash };
  };
  const tx = {
    async $executeRawUnsafe(sql: string, ...args: unknown[]) {
      assert(inTransaction && !readonly); assert.equal(sql, 'SET TRANSACTION READ ONLY');
      assert.deepEqual(args, []); readonly = true; calls.push('ro'); return 0;
    },
    async $executeRaw() { assert.fail('DML forbidden'); },
    async $queryRawUnsafe(sql: string, ...args: any[]) {
      assert(inTransaction && readonly); assertBusinessBlocksSelect(sql);
      statements.push({ sql, args: copy(args) });
      if (sql.includes('current_database()')) {
        calls.push('identity');
        return state.identity.map(r => ({ ...r, usuario: r.usr, readonly: r.ro, readOnly: r.ro }));
      }
      if (sql.includes("to_regclass('public.rentabilidad_pr25_panel_context')")) return [{ available: state.context !== null }];
      if (sql.includes('FROM public.rentabilidad_pr25_panel_context')) return [{ payload: state.context, hash: hash(state.context) }];
      if (sql.includes('count(t.oid)')) return [{ count: sql.includes('rentabilidad_detail_immutable') ? 1 : 19 }];
      if (sql.includes('to_regclass')) return [{ installed: state.cacheInstalled, available: state.cacheInstalled }];
      if (sql.includes('unnest($1::text[])')) {
        calls.push('heads'); return args[0].filter((p: string) => !state.missingSnapshots.has(p)).map(head);
      }
      if (sql.includes('CROSS JOIN LATERAL') && sql.includes('FROM rentabilidad_get_revisions')) {
        calls.push('head'); const { period: _period, ...ownHead } = head(args[0]);
        return state.missingSnapshots.has(args[0]) ? [] : [ownHead];
      }
      if (sql.includes('FROM public.rentabilidad_public_detail_reports')) {
        if (state.detailError) throw state.detailError;
        calls.push('detail-json');
        if (sql.includes('jsonb_to_recordset')) {
          const bound = JSON.parse(args[3]);
          return bound.filter((h: Row) => !state.missingDetail.has(h.period)).map((h: Row) => {
            const row = rows.get(h.period)!;
            return { period: h.period, payload_text: JSON.stringify(row), hash: row.reportHash, pin: row.sourcePin };
          });
        }
        const row = rows.get(args[3])!;
        return state.missingDetail.has(args[3]) ? [] : [{ payload: copy(row), hash: row.reportHash, pin: row.sourcePin }];
      }
      if (sql.includes('FROM rentabilidad_public_month_summaries')) {
        calls.push('fast-json'); const row = fast(reports.get(args[2])!);
        Object.assign(row.snapshot, state.fastSnapshotPatch);
        const { projectionHash: _old, ...body } = row; row.projectionHash = hash(body);
        return state.missingFast ? [] : [{ payload: row, hash: row.projectionHash }];
      }
      if (sql.includes('FROM rentabilidad_snapshots')) {
        calls.push('native-snapshot');
        const period = args.find(a => typeof a === 'string' && periods.includes(a));
        const id = args.find(a => typeof a === 'string' && a.startsWith('00000000-'));
        return snapshots(period).filter(s => !id || s.id === id);
      }
      if (sql.includes('FROM rentabilidad_get_revisions')) return [{ revision: state.headRevision }];
      assert.fail('Unreviewed SQL in offline sealed-base regression');
    },
  };
  const prisma = {
    async $transaction(fn: (client: typeof tx) => Promise<any>, options: Row) {
      assert(!inTransaction); assert.equal(options.isolationLevel, 'RepeatableRead');
      calls.push('transaction'); inTransaction = true; readonly = false;
      try { return await fn(tx); } finally { inTransaction = false; }
    },
    $executeRawUnsafe() { assert.fail('Outside-transaction write forbidden'); },
    $queryRawUnsafe() { assert.fail('Outside-transaction query forbidden'); },
  };
  const absolute = (name: string) => path.join(root, name);
  const mocks = new Map<string, any>([
    [absolute('lib/prisma'), { prisma }],
    [absolute('lib/rentabilidad/types'), { ...native('./lib/rentabilidad/types.ts'), RentabilidadError, sourceHash: hash }],
    [absolute('lib/rentabilidad/auth'), {
      async requireRentabilidadPage() { calls.push('page-acl'); if (!state.allowed) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', 403); },
      async requireRentabilidadAdmin() { calls.push('acl'); return state.allowed ? { userId: 3 } : { error: { status: state.authStatus } }; },
    }],
    [absolute('lib/rentabilidad/reconciliation-store'), {
      assertReconciliationRuntime() { calls.push('runtime'); assert(state.stage); },
      async readReconciliation(_query: unknown, actor: number) {
        assert(inTransaction && readonly && state.allowed); assert.equal(actor, 3); calls.push('ledger');
        return { available: false, history: copy(state.history) };
      },
      async getReconciliation(q: Row, actor: number) {
        assert(!inTransaction && state.allowed); assert.equal(actor, 3); assert.equal(q.year, '2026');
        calls.push(`provider:${q.provider}`);
        return { provider: q.provider, lines: [], contracts: [],
          history: copy((state.responseHistory ?? state.history).filter(h => h.payload.provider === q.provider)),
          testContextHash: state.contextHash };
      },
    }],
    [absolute('lib/rentabilidad/bloques-reader'), {
      businessBlocksStageConfigured: (env: Row = environment) => state.stage && businessBlocksStageConfigured(env),
      assertBusinessBlocksSelect,
      async readBusinessBlocksSource(_query: unknown, report: Row) {
        calls.push('cost'); if (state.costError) throw state.costError;
        return copy(reports.get(report.period)!.businessBlocks);
      },
      async readBusinessBlocksMaterialOverlay(_query: unknown, blocks: Row) { return blocks; },
    }],
    [absolute('lib/rentabilidad/production-bloques-reader'), {
      async readRentabilidadBusinessBlocks(report: Row, capture?: (r: Row) => void) {
        calls.push('cost'); if (state.costError) throw state.costError;
        capture?.(report); return copy(reports.get(report.period)!.businessBlocks);
      },
    }],
    [absolute('lib/rentabilidad/store'), {
      async listSnapshots(period?: string) { calls.push('snapshots'); return snapshots(period); },
      async listRecentRuns() { return []; }, async getRuleHistory() { return []; },
      async getExternalCostHistory() { return []; }, async listResolvedExceptions() { return []; },
      saveSnapshot() { assert.fail('Snapshot write forbidden'); }, appendRun() { assert.fail('Run write forbidden'); },
      readInputs() { assert.fail('Rebuild forbidden'); },
    }],
    // Table-absent path only: the dedicated PR25e suite executes the real reader.
    // Existing sealed-base assertions still exercise the previous complete path.
    [absolute('lib/rentabilidad/runtime-presentation-store'), { async readRuntimePresentation() { return null; } }],
    [absolute('lib/rentabilidad/cost-review'), { async getStagingCostReview() { calls.push('cost-review'); return null; } }],
    [absolute('lib/rentabilidad/status'), { rentabilidadAutomationStatus() { return {}; } }],
    [absolute('lib/rentabilidad/detail-cache-live'), {
      async readDetailLivePresentation() { calls.push('live'); return { runs: [], readOnly: true }; },
      publicDetailLivePresentation(value: Row) { return value; },
    }],
    [absolute('lib/rentabilidad/red-cost-presentation-reader'), {
      async readRedCostPresentation(report: Row) { calls.push('red'); return report; },
    }],
    [absolute('lib/rentabilidad/annual-services-store'), {
      async readAnnualServicesRuntime(report: Row) { calls.push('annual'); return report; },
    }],
    ...['RentabilidadClient', 'FastSummaryClient', 'PublishedPeriodClient'].map(name =>
      [absolute(`app/admin/rentabilidad/${name}`), { __esModule: true, default: function OfflineClient() { return null; } }] as [string, any]),
  ]);
  const cache = new Map<string, any>();
  function load(file: string): any {
    const abs = path.resolve(root, file);
    if (cache.has(abs)) return cache.get(abs).exports;
    const module = { exports: {} as any }; cache.set(abs, module);
    const overrideRoot = process.env.RENTABILIDAD_PR25_TEST_SOURCE_ROOT;
    const override = overrideRoot ? path.join(overrideRoot, path.relative(root, abs)) : null;
    const source = fs.readFileSync(override && fs.existsSync(override) ? override : abs, 'utf8'), old = transpiled.get(abs);
    const code = old?.source === source ? old.code : ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    transpiled.set(abs, { source, code });
    vm.runInNewContext(code, {
      module, exports: module.exports, Buffer, URL, URLSearchParams, structuredClone, Date,
      process: { env: environment },
      console: { log() { assert.fail('Runtime logs forbidden'); }, error() { assert.fail('Runtime logs forbidden'); }, warn() { assert.fail('Runtime logs forbidden'); } },
      fetch() { assert.fail('HTTP forbidden'); },
      require(name: string) {
        imports.push(name);
        if (name === 'next/navigation') return { notFound() { throw Error('OFFLINE_NOT_FOUND'); } };
        if (name === 'next/server') return { NextResponse: { json(body: Row, options: Row) { return { body, ...options }; } } };
        const resolved = name.startsWith('@/') ? absolute(name.slice(2))
          : name.startsWith('.') ? path.resolve(path.dirname(abs), name) : null;
        if (resolved) {
          if (mocks.has(resolved)) return mocks.get(resolved);
          const target = [resolved, `${resolved}.ts`, `${resolved}.tsx`].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
          assert(target, `Unresolved offline module: ${name}`); return load(target!);
        }
        assert(['zod', '@prisma/client', 'node:crypto', 'crypto', 'react/jsx-runtime'].includes(name), `External import forbidden: ${name}`);
        return native(name);
      },
    }, { filename: abs, timeout: 10000 });
    return module.exports;
  }
  return { api: load('lib/rentabilidad/reconciliation-report.ts'), load, state, reports, rows, calls, imports, statements,
    input: () => copy(reports.get('2026-11')!), summary: () => fast(reports.get('2026-11')!) };
}
function code(expected: string, status?: number) {
  return (error: any) => error.code === expected && (status === undefined || error.status === status);
}
function assertProjected(report: Row) {
  assert.equal(report.products[0].cost, 0, 'Unassigned native budget must leave client/product once');
  assert.equal(report.controls.structure.monthly['2026-11'].providers.CLOUD_101, '1100');
  assert.equal(report.controls.structure.monthly['2026-11'].groupCostReconciliation.differenceCents, '0');
  assert.equal(report.snapshot.id, snapshot('2026-11').id);
  assert.equal(report.snapshot.version, 20);
  assert(report.monthly.every((m: Row) => !Object.hasOwn(m, 'clients') && !Object.hasOwn(m, 'contracts')));
}
function assertReadOnly(h: ReturnType<typeof harness>) {
  assert(h.calls.indexOf('acl') < h.calls.indexOf('ledger'));
  assert(h.calls.indexOf('identity') < h.calls.indexOf('ledger'));
  for (const provider of ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE']) assert(h.calls.includes(`provider:${provider}`));
  for (const { sql } of h.statements) {
    assertBusinessBlocksSelect(sql);
    assert.doesNotMatch(sql, /\b(?:nominas|empleados|sesiones|scheduler)\b/i);
  }
}

test('baseline: real detail HIT, same-revision own-month bases, no caller mutation', async () => {
  const h = harness(), input = h.input(), before = copy(input);
  const result = await h.api.readReconciliationReport(input);
  assertProjected(result); assert.deepEqual(input, before); assertReadOnly(h);
  assert.equal(result.controls.reconciliationReadSeal.revision, revision);
  assert(!h.calls.includes('cost'), 'Detail HIT must not recalculate native costs');
});

test('real reader: missing derived detail table rejects even with a plausible native caller', async () => {
  const h = harness(); h.state.cacheInstalled = false;
  const input = h.input(), before = copy(input);
  await assert.rejects(() => h.api.readReconciliationReport(input), code('RECONCILIATION_SEALED_BASE_MISSING', 503));
  assert.deepEqual(input, before); assertReadOnly(h);
  assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
});

test('real reader: detail row MISS at current head rejects arbitrary equal-shaped caller money', async () => {
  const h = harness(); h.state.missingDetail.add('2026-11');
  const input = h.input(); input.products[0].cost = input.products[0].rawCost = 999999;
  await assert.rejects(() => h.api.readReconciliationReport(input), code('RECONCILIATION_SEALED_BASE_MISSING', 503));
  assertReadOnly(h); assert(!h.calls.includes('cost'));
});

test('baseline: fast reader HIT calls real reconciliation, validates transport after overlay', async () => {
  const h = harness();
  const result = await h.load('lib/rentabilidad/fast-summary-store.ts').readFastSummary('2026-11');
  validateFastSummary(copy(result));
  assert(result.structure); assertReadOnly(h);
  assert.equal(result.selected.total.cost, h.summary().selected.total.cost);
  assert.equal(result.selected.blocks.find((b: Row) => b.id === 'IO_TELECOM').cost, 0);
});

test('real fast reader: valid fast-summary HIT plus detail row MISS still rejects incompatible derived coverage', async () => {
  const h = harness(); h.state.missingDetail.add('2026-11');
  await assert.rejects(() => h.load('lib/rentabilidad/fast-summary-store.ts').readFastSummary('2026-11'), code('PUBLISHED_PERIOD_DETAIL_MISS', 503));
  assertReadOnly(h); assert(!h.calls.includes('cost'));
});

test('REGRESSION: actual page fast MISS + detail MISS rejects BEFORE legacy snapshots and native costs', async () => {
  const h = harness(); h.state.missingFast = true; h.state.missingDetail.add('2026-11');
  const Page = h.load('app/admin/rentabilidad/page.tsx').default;
  await assert.rejects(() => Page({ searchParams: Promise.resolve({ month: '2026-11' }) }), code('RECONCILIATION_SEALED_BASE_MISSING', 503));
  assert.equal(h.calls[0], 'page-acl');
  for (const event of ['snapshots', 'native-snapshot', 'cost', 'ledger', 'red', 'annual']) assert(!h.calls.includes(event), `Early MISS must not reach ${event}`);
  assert(!h.calls.some(c => c.startsWith('provider:')));
});

test('REGRESSION: actual page fast MISS + current detail HIT skips legacy reader and keeps metadata pipeline', async () => {
  const h = harness(); h.state.missingFast = true;
  const Page = h.load('app/admin/rentabilidad/page.tsx').default;
  const element = await Page({ searchParams: Promise.resolve({ month: '2026-11' }) });
  assert.equal(h.calls[0], 'page-acl'); assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
  assertProjected(element.props.initialReport); assertReadOnly(h);
  assert(h.calls.indexOf('red') > h.calls.indexOf('provider:GOOGLE_WORKSPACE'));
  assert(h.calls.indexOf('annual') > h.calls.indexOf('red'));
});

test('REGRESSION: actual API shared view rejects detail MISS BEFORE legacy snapshots/costs', async () => {
  const h = harness(); h.state.missingDetail.add('2026-11');
  const shared = h.load('app/api/admin/rentabilidad/_shared.ts');
  let failure: unknown;
  try { await shared.viewReport('2026-11'); } catch (error) { failure = error; }
  assert(code('RECONCILIATION_SEALED_BASE_MISSING', 503)(failure));
  const response = shared.failure(failure); assert.equal(response.status, 503);
  assert.equal(response.body.code, 'RECONCILIATION_SEALED_BASE_MISSING');
  assert.match(response.headers['Cache-Control'], /private, no-store/);
  assert.equal(h.calls[0], 'acl');
  for (const event of ['snapshots', 'native-snapshot', 'cost', 'ledger', 'red', 'annual']) assert(!h.calls.includes(event), `Early API MISS must not reach ${event}`);
});

test('baseline: actual API shared detail HIT invokes real reconciliation and safe metadata pipeline', async () => {
  const h = harness(), shared = h.load('app/api/admin/rentabilidad/_shared.ts');
  const result = await shared.viewReport('2026-11');
  assertProjected(result); assertReadOnly(h); assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
  assert(result.productCatalog); assert.equal(result.readOnly, true);
});

for (const status of [401, 403]) test(`ACL ${status} prevents source/cache reads on both reader entry points`, async () => {
  for (const entry of ['report', 'fast']) {
    const h = harness(); h.state.allowed = false; h.state.authStatus = status;
    // The local ACL double models denial; no user/session is created or modified.
    await assert.rejects(() => entry === 'report' ? h.api.readReconciliationReport(h.input())
      : h.api.readReconciliationFastSummary(h.summary()), code('RENTABILIDAD_ACCESS_REQUIRED', status));
    assert.deepEqual(h.calls, ['acl']); assert.deepEqual(h.statements, []);
  }
});

test('identity rejects wrong DB/user, RW, isolation, replication and zero/multiple identity rows before census', async () => {
  const invalid = [{ db: 'railway' }, { usr: 'postgres' }, { ro: 'off' },
    { isolation: 'read committed' }, { replication: 'replica' }];
  for (const patch of invalid) {
    const h = harness(); h.state.cacheInstalled = false;
    h.state.identity = [{ ...h.state.identity[0], ...patch }];
    await assert.rejects(() => h.api.readReconciliationReport(h.input()), code('RENTABILIDAD_STAGING_REQUIRED', 404));
    assert(!h.calls.includes('ledger')); assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
  }
  for (const count of [0, 2]) {
    const h = harness(); h.state.identity = Array.from({ length: count }, () => h.state.identity[0]);
    await assert.rejects(() => h.api.readReconciliationFastSummary(h.summary()), code('RENTABILIDAD_STAGING_REQUIRED', 404));
    assert(!h.calls.includes('ledger'));
  }
});

test('non-STAGING branch preserves identity without Prisma/source imports', async () => {
  const h = harness(); h.state.stage = false; const input = h.input();
  assert.strictEqual(await h.api.readReconciliationReport(input), input);
  assert.deepEqual(h.calls, ['acl']); assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
});

test('ledger/source history race and context race still fail before base/cost fallback', async () => {
  const h = harness(); h.state.cacheInstalled = false;
  h.state.history = [{ kind: 'alert', payload: { provider: 'CLOUD_101' } }]; h.state.responseHistory = [];
  await assert.rejects(() => h.api.readReconciliationReport(h.input()), code('RECONCILIATION_REVISION_CHANGED', 409));
  assert(!h.calls.includes('snapshots')); assert(!h.calls.includes('cost'));
  const context = harness(); context.state.contextHash = 'c'.repeat(64);
  await assert.rejects(() => context.api.readReconciliationFastSummary(context.summary()), code('RECONCILIATION_CONTEXT_REVISION_CHANGED', 409));
  assert(!context.calls.includes('detail-json')); assert(!context.calls.includes('cost'));
});

test('same-revision sealed financial base mismatch remains rejected, not silently returned', async () => {
  const h = harness(), summary = h.summary(); summary.selected.total.cost = 777;
  await assert.rejects(() => h.api.readReconciliationFastSummary(summary), code('RECONCILIATION_SEALED_BASE_MISMATCH', 409));
});

test('real fast store: equal money cannot bless a different stored snapshot identity', async () => {
  for (const patch of [{ id: '00000000-0000-4000-8000-000000009999' }, { version: 21 }, { sourceHash: 'f'.repeat(64) }]) {
    const h = harness(); h.state.fastSnapshotPatch = patch;
    // Rehash to distinguish identity failure from generic transport corruption.
    await assert.rejects(() => h.load('lib/rentabilidad/fast-summary-store.ts').readFastSummary('2026-11'), /FAST_SUMMARY_HEAD_MISMATCH/);
    assert(!h.calls.includes('ledger')); assert(!h.calls.includes('cost'));
  }
});

test('current revision changed during sealed annual lookup remains rejected', async () => {
  const h = harness(); h.state.headRevision = '38';
  await assert.rejects(() => h.api.readReconciliationFastSummary(h.summary()), code('PUBLISHED_PERIOD_REVISION_MISMATCH', 503));
  assert(!h.calls.includes('cost'));
});

test('actual detail corruption is not downgraded to a cache MISS or caller fallback', async () => {
  const h = harness(); h.rows.get('2026-11')!.reportHash = 'f'.repeat(64);
  await assert.rejects(() => h.api.readReconciliationReport(h.input()));
  assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
});

test('neither native snapshot nor detail base: reject even a plausible caller report', async () => {
  const h = harness(); h.state.cacheInstalled = false; h.state.missingSnapshots.add('2026-11');
  await assert.rejects(() => h.api.readReconciliationReport(h.input()));
});

test('REGRESSION: page DETAIL MISS does not invoke a failing native cost reader', async () => {
  const h = harness(); h.state.missingFast = true; h.state.missingDetail.add('2026-11');
  const failure = Error('SYNTHETIC_COST_READER_FAILURE');
  h.state.costError = failure;
  const Page = h.load('app/admin/rentabilidad/page.tsx').default;
  await assert.rejects(() => Page({ searchParams: Promise.resolve({ month: '2026-11' }) }), code('RECONCILIATION_SEALED_BASE_MISSING', 503));
  assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
});
