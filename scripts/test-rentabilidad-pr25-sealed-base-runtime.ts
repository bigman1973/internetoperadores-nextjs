import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { RentabilidadError, sourceHash } from '../lib/rentabilidad/types';
import { buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import type { DerivedPublicationStatus } from '../lib/rentabilidad/derived-publication-status';
import type { FastSummary } from '../lib/rentabilidad/fast-summary';
import { prepareFastSummary, validateFastSummary, FAST_SCOPE, FAST_SUMMARY_SCHEMA, GET_GRAPH } from '../lib/rentabilidad/fast-summary';
import { sealDetailReport, detailCacheScope, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION } from '../lib/rentabilidad/detail-cache';
import { FAST_HEAD_SQL, GET_DEPENDENCIES } from '../lib/rentabilidad/detail-cache-stage';
import { businessBlocksStageConfigured, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';

/**
 * Offline regression for PR25d. Run from the repo root:
 *   pnpm exec tsx --test scripts/test-rentabilidad-pr25-sealed-base-runtime.ts
 * Optional RENTABILIDAD_PR25_TEST_SOURCE_ROOT overrides existing source files
 * with a read-only baseline directory (e.g. git-show copies of page and _shared).
 *
 * Unlike the fast-summary identity doubles, this loads reconciliation-report.ts,
 * detail-cache-store.ts, fast-summary-store.ts and page.tsx themselves.
 * The new root consumes an explicitly published durable DTO; its closed double
 * is seeded with the REAL reconciliation readers, never with caller-shaped money.
 * report.ts is a throwing engine boundary: GET cannot import/reconstruct it.
 * Only the database, live ACL, native cost reader and provider/source census are
 * doubled. No real Prisma client, HTTP, environment, session or private corpus is
 * used. The annual-services double isolates this regression; it does NOT certify
 * the separate annual reader's fallback (which also requires a sealed base).
 *
 * Confirmed runtime cause: native revision 40 and derived revision 37 cannot be
 * combined. Root 2026 requires a whole durable publication (old coherent allowed
 * with separate pending status), never a RAM fast/detail fallback. Missing
 * publication must reject before reading a legacy report or
 * costs; preparing/publishing current derivatives is a separate explicit action.
 * Keep the reader's identity, revision and financial-base rejection checks.
 */
type Row = Record<string, any>;
type PublishedRuntimeFixture = { summary: FastSummary; report: Row; publicationStatus: DerivedPublicationStatus };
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
    published: new Map<string, PublishedRuntimeFixture>(), durableError: null as RentabilidadError | null,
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
        const normalized = sql.replace(/\s+/g, ' ').replace(/,\s+/g, ',').trim();
        assert.ok([
          "SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1",
          "SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro LIMIT 1",
        ].includes(normalized)); assert.deepEqual(args, []);
        calls.push('identity');
        return state.identity.map(r => ({ ...r, usuario: r.usr, readonly: r.ro, readOnly: r.ro }));
      }
      if (sql === "SELECT to_regclass('public.rentabilidad_pr25_panel_context') IS NOT NULL AS available LIMIT 1") { assert.deepEqual(args, []); return [{ available: state.context !== null }]; }
      if (sql === 'SELECT payload,source_hash AS hash FROM public.rentabilidad_pr25_panel_context WHERE year=$1 ORDER BY version DESC LIMIT 1') { assert.deepEqual(args, ['2026']); return [{ payload: state.context, hash: hash(state.context) }]; }
      if (sql.startsWith('SELECT count(t.oid)::int AS count FROM pg_trigger t')) {
        assert.match(sql, /t\.tgenabled='A'/); assert.match(sql, /LIMIT 1$/);
        if (sql.includes("t.tgname='rentabilidad_detail_immutable'")) {
          assert.match(sql, /t\.tgtype=58 AND NOT t\.tgisinternal AND t\.tgqual IS NULL AND t\.tgnargs=0/);
          assert.match(sql, /to_regprocedure\('public.rentabilidad_detail_append_only\(\)'\)/); assert.deepEqual(args, []); return [{ count: 1 }];
        }
        assert.match(sql, /t\.tgname='rentabilidad_fast_get_revision'/); assert.match(sql, /t\.tgtype=62/);
        assert.match(sql, /c\.relname=ANY\(\$1::text\[\]\) LIMIT 1$/); assert.deepEqual(copy(args), [GET_DEPENDENCIES]); return [{ count: GET_DEPENDENCIES.length }];
      }
      if (sql.includes('to_regclass')) {
        assert.ok([
          "SELECT to_regclass('public.rentabilidad_public_detail_reports') IS NOT NULL AS installed LIMIT 1",
          "SELECT to_regclass('public.rentabilidad_get_revisions') IS NOT NULL AND to_regprocedure('public.rentabilidad_get_revision_bump()') IS NOT NULL AS installed LIMIT 1",
          "SELECT to_regclass('public.rentabilidad_public_month_summaries') IS NOT NULL AND to_regclass('public.rentabilidad_get_revisions') IS NOT NULL AS installed LIMIT 1",
        ].includes(sql.replace(/\s+/g, ' ').trim())); assert.deepEqual(args, []);
        return [{ installed: state.cacheInstalled, available: state.cacheInstalled }];
      }
      if (sql.includes('unnest($1::text[])')) {
        assert.equal(args.length, 2); assert.equal(args[1], GET_GRAPH);
        assert.ok(args[0].length >= 1 && args[0].length <= 12); assert.ok(args[0].every((p: string) => periods.includes(p)));
        assert.match(sql, /FROM unnest\(\$1::text\[\]\) AS requested\(period\)/); assert.match(sql, /ORDER BY requested\.period LIMIT 12$/); assert.doesNotMatch(sql, /payload/);
        calls.push('heads'); return args[0].filter((p: string) => !state.missingSnapshots.has(p)).map(head);
      }
      if (sql === FAST_HEAD_SQL) {
        assert.equal(args.length, 2); assert.ok(periods.includes(args[0])); assert.equal(args[1], GET_GRAPH);
        calls.push('head'); const { period: _period, ...ownHead } = head(args[0]);
        return state.missingSnapshots.has(args[0]) ? [] : [ownHead];
      }
      if (sql.includes('FROM public.rentabilidad_public_detail_reports')) {
        assert.equal(args[0], 'STAGING'); assert.equal(args[1], detailCacheScope('STAGING'));
        assert.equal(args[2], state.headRevision);
        if (state.detailError) throw state.detailError;
        calls.push('detail-json');
        if (sql.includes('jsonb_to_recordset')) {
          assert.equal(args.length, 7); assert.match(sql, /^SELECT d\.period,d\.payload::text AS payload_text/);
          assert.match(sql, /d\.conversion_version=\$7 ORDER BY d\.period LIMIT 12$/);
          assert.deepEqual(copy(args.slice(4)), [BUSINESS_BLOCKS_ENGINE, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION]);
          const bound = JSON.parse(args[3]);
          for (const h of bound) { const { revision: _revision, ...expected } = head(h.period); assert.deepEqual(h, expected); }
          return bound.filter((h: Row) => !state.missingDetail.has(h.period)).map((h: Row) => {
            const row = rows.get(h.period)!;
            return { period: h.period, payload_text: JSON.stringify(row), hash: row.reportHash, pin: row.sourcePin };
          });
        }
        assert.equal(args.length, 11); assert.match(sql, /^SELECT payload,report_hash AS hash,source_pin AS pin/);
        assert.match(sql, /head_id=\$6::uuid AND head_version=\$7 AND head_hash=\$8 AND engine=\$9 AND schema_version=\$10 AND conversion_version=\$11 LIMIT 1$/);
        assert.ok(periods.includes(args[3])); const s = reports.get(args[3])!.snapshot;
        assert.deepEqual(copy(args.slice(4)), ['real', s.id, s.version, s.sourceHash, BUSINESS_BLOCKS_ENGINE, DETAIL_CACHE_SCHEMA, DETAIL_CACHE_CONVERSION]);
        const row = rows.get(args[3])!;
        return state.missingDetail.has(args[3]) ? [] : [{ payload: copy(row), hash: row.reportHash, pin: row.sourcePin }];
      }
      if (sql.includes('FROM rentabilidad_public_month_summaries')) {
        assert.match(sql, /^SELECT payload,projection_hash AS hash/); assert.match(sql, /snapshot_hash=\$6 AND engine=\$7 AND schema_version=\$8 LIMIT 1$/);
        assert.ok(periods.includes(args[2])); const s = reports.get(args[2])!.snapshot;
        assert.deepEqual(copy(args), [FAST_SCOPE, state.headRevision, args[2], s.id, s.version, s.sourceHash, BUSINESS_BLOCKS_ENGINE, FAST_SUMMARY_SCHEMA]);
        calls.push('fast-json'); const row = fast(reports.get(args[2])!);
        Object.assign(row.snapshot, state.fastSnapshotPatch);
        const { projectionHash: _old, ...body } = row; row.projectionHash = hash(body);
        return state.missingFast ? [] : [{ payload: row, hash: row.projectionHash }];
      }
      if (sql.includes('FROM rentabilidad_snapshots')) {
        calls.push('native-snapshot');
        assert.fail('GET_NATIVE_SNAPSHOT_FORBIDDEN');
      }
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
    [absolute('lib/rentabilidad/bloques'), { BUSINESS_BLOCKS_ENGINE }],
    [absolute('lib/rentabilidad/types'), { ...native('./lib/rentabilidad/types.ts'), RentabilidadError, sourceHash: hash }],
    [absolute('lib/rentabilidad/auth'), {
      async requireRentabilidadPage() { calls.push('page-acl'); if (!state.allowed) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', state.authStatus); return { userId: 3 }; },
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
    [absolute('lib/rentabilidad/runtime-presentation-store'), { runtimePresentationConfigured() { return state.stage; }, async readRuntimePresentation() { return null; } }],
    [absolute('lib/rentabilidad/durable-runtime-read'), {
      async readDurableRuntimePresentation(period: string, kind: 'summary' | 'report') {
        assert(state.allowed && state.stage); assert(periods.includes(period));
        assert(['summary', 'report'].includes(kind)); calls.push(`durable:${kind}`);
        if (state.durableError) throw state.durableError;
        const published = state.published.get(period);
        return published ? { payload: copy(published[kind]), publicationStatus: copy(published.publicationStatus) } : null;
      },
    }],
    [absolute('lib/rentabilidad/report'), {
      checkedMonth(period: string) { assert.match(period, /^20\d{2}-(0[1-9]|1[0-2])$/); return period; },
      getRentabilidadReport() { calls.push('engine'); assert.fail('GET_ENGINE_FORBIDDEN'); },
    }],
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
  const allowed = new Set(['app/admin/rentabilidad/page.tsx', 'app/api/admin/rentabilidad/_shared.ts',
    'app/admin/rentabilidad/published-period-query.ts', 'lib/rentabilidad/reconciliation-report.ts',
    'lib/rentabilidad/reconciliation.ts', 'lib/rentabilidad/reconciliation-types.ts',
    'lib/rentabilidad/reconciliation-destinations.ts', 'lib/rentabilidad/structure-report.ts',
    'lib/rentabilidad/annual-services-projection.ts', 'lib/rentabilidad/billed-income-projection.ts',
    // Reviewed pure invoice validation used by the real annual projection; no intake/store doubles.
    'lib/rentabilidad/invoice-helpers.ts', 'lib/rentabilidad/invoice-types.ts',
    'lib/rentabilidad/billed-line-income.ts', 'lib/rentabilidad/engine.ts',
    'lib/rentabilidad/devengo-servicios.ts', 'lib/rentabilidad/zoom-devengo.ts',
    'lib/rentabilidad/red-componentes.ts', 'lib/rentabilidad/detail-cache-store.ts',
    'lib/rentabilidad/detail-cache.ts', 'lib/rentabilidad/detail-cache-stage.ts',
    'lib/rentabilidad/detail-package-normalization.ts',
    'lib/rentabilidad/fast-summary.ts',
    'lib/rentabilidad/fast-summary-projection.ts', 'lib/rentabilidad/business-blocks-public-dto.ts',
    'lib/rentabilidad/presentation.ts', 'lib/rentabilidad/pr25-panel-context.ts',
    'lib/rentabilidad/fast-summary-store.ts']);
  const cache = new Map<string, any>();
  function load(file: string): any {
    const abs = path.resolve(root, file);
    assert(allowed.has(path.relative(root, abs)), `Unreviewed local module: ${file}`);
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
      console: { info(...args: unknown[]) { assert.equal(args[0], '[rentabilidad-runtime]'); }, log() { assert.fail('Runtime logs forbidden'); }, error() { assert.fail('Runtime logs forbidden'); }, warn() { assert.fail('Runtime logs forbidden'); } },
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
        if (name === 'react') return native(name);
        assert(['zod', 'node:crypto', 'crypto', 'react/jsx-runtime'].includes(name), `External import forbidden: ${name}`);
        return native(name);
      },
    }, { filename: abs, timeout: 10000 });
    if (path.relative(root, abs) === 'app/admin/rentabilidad/page.tsx') {
      const readPage = module.exports.default;
      module.exports.default = async (...args: any[]) => {
        const element = await readPage(...args);
        if (element?.type !== native('react').Suspense) return element;
        const child = element.props.children;
        assert.equal(typeof child?.type, 'function', 'Expected the real server Suspense child');
        return child.type(child.props);
      };
    }
    return module.exports;
  }
  const api = load('lib/rentabilidad/reconciliation-report.ts');
  async function seedPublished(period = '2026-11') {
    const report = await api.readReconciliationReport(copy(reports.get(period)!));
    const summary = await api.readReconciliationFastSummary(fast(reports.get(period)!));
    const publicationStatus: DerivedPublicationStatus = { servedRevision: revision, currentRevision: revision, sourceHash: 'e'.repeat(64), pending: false };
    const published: PublishedRuntimeFixture = { report: copy(report), summary: copy(summary), publicationStatus };
    state.published.set(period, published); calls.length = 0; statements.length = 0; imports.length = 0;
    return published;
  }
  return { api, seedPublished, load, state, reports, rows, calls, imports, statements,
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

test('REGRESSION: actual root fast MISS + detail MISS rejects missing durable publication BEFORE legacy snapshots/costs', async () => {
  const h = harness(); h.state.missingFast = true; h.state.missingDetail.add('2026-11');
  const Page = h.load('app/admin/rentabilidad/page.tsx').default;
  await assert.rejects(() => Page({ searchParams: Promise.resolve({ month: '2026-11' }) }), code('RUNTIME_PRESENTATION_MISSING', 503));
  assert.equal(h.calls[0], 'page-acl');
  for (const event of ['snapshots', 'native-snapshot', 'cost', 'ledger', 'red', 'annual']) assert(!h.calls.includes(event), `Early MISS must not reach ${event}`);
  assert(!h.calls.some(c => c.startsWith('provider:')));
});

test('REGRESSION: actual root fast MISS + current detail HIT is NOT a durable publication or a RAM fallback', async () => {
  const h = harness(); h.state.missingFast = true;
  const Page = h.load('app/admin/rentabilidad/page.tsx').default;
  // A native DETAIL HIT cannot certify that all 12 runtime DTOs were published.
  await assert.rejects(() => Page({ searchParams: Promise.resolve({ month: '2026-11' }) }), code('RUNTIME_PRESENTATION_MISSING', 503));
  assert.deepEqual(h.calls, ['page-acl', 'cost-review', 'durable:summary']);
  assert.deepEqual(h.statements, []); assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
});

test('REGRESSION: actual API shared view rejects detail MISS BEFORE legacy snapshots/costs', async () => {
  const h = harness(); h.state.missingDetail.add('2026-11');
  const shared = h.load('app/api/admin/rentabilidad/_shared.ts');
  let failure: unknown;
  try { await shared.viewReport('2026-11'); } catch (error) { failure = error; }
  assert(code('RUNTIME_PRESENTATION_MISSING', 503)(failure));
  const response = shared.failure(failure); assert.equal(response.status, 503);
  assert.equal(response.body.code, 'RUNTIME_PRESENTATION_MISSING');
  assert.match(response.headers['Cache-Control'], /private, no-store/);
  assert.equal(h.calls[0], 'acl');
  for (const event of ['snapshots', 'native-snapshot', 'cost', 'ledger', 'red', 'annual']) assert(!h.calls.includes(event), `Early API MISS must not reach ${event}`);
});

test('baseline: actual API shared durable HIT keeps real published reconciliation and safe metadata pipeline', async () => {
  const h = harness(), published = await h.seedPublished(), shared = h.load('app/api/admin/rentabilidad/_shared.ts');
  const before = copy(published);
  const result = await shared.viewReport('2026-11');
  assertProjected(result); assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
  assert.deepEqual(copy(result.publicationStatus), published.publicationStatus);
  assert.deepEqual(copy(result.products), published.report.products); assert.deepEqual(published, before);
  assert.deepEqual(h.calls, ['acl', 'durable:report', 'live']); assert.deepEqual(h.statements, []);
  assert(result.productCatalog); assert.equal(result.readOnly, true);
});

for (const status of [401, 403]) test(`ACL ${status} prevents source/cache reads on both reader entry points`, async () => {
  for (const entry of ['report', 'fast', 'page', 'shared']) {
    const h = harness(); h.state.allowed = false; h.state.authStatus = status;
    // The local ACL double models denial; no user/session is created or modified.
    await assert.rejects(() => {
      if (entry === 'page') return h.load('app/admin/rentabilidad/page.tsx').default({ searchParams: Promise.resolve({ month: '2026-11' }) });
      if (entry === 'shared') return h.load('app/api/admin/rentabilidad/_shared.ts').viewReport('2026-11');
      return entry === 'report' ? h.api.readReconciliationReport(h.input()) : h.api.readReconciliationFastSummary(h.summary());
    }, code('RENTABILIDAD_ACCESS_REQUIRED', status));
    assert.deepEqual(h.calls, [entry === 'page' ? 'page-acl' : 'acl']); assert.deepEqual(h.statements, []);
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
  await assert.rejects(() => Page({ searchParams: Promise.resolve({ month: '2026-11' }) }), code('RUNTIME_PRESENTATION_MISSING', 503));
  assert(!h.calls.includes('cost')); assert(!h.calls.includes('snapshots'));
});

test('actual root and shared API serve exact 12 published financial DTOs, status separate, no GET engine/ledger/SQL',async()=>{
 const h=harness();
 for(const period of periods)await h.seedPublished(period);
 h.state.headRevision='38';h.state.missingFast=true;h.state.cacheInstalled=false;
 for(const published of h.state.published.values())published.publicationStatus={...published.publicationStatus,currentRevision:'38',pending:true,phase:'CURRENT_NATIVE_BASE_PENDING'};
 const Page=h.load('app/admin/rentabilidad/page.tsx').default,shared=h.load('app/api/admin/rentabilidad/_shared.ts');
 const before=copy([...h.state.published.entries()]);
 h.calls.length=0;h.statements.length=0;h.imports.length=0;
 for(const period of periods){
  const published=h.state.published.get(period)!;
  const element=await Page({searchParams:Promise.resolve({month:period})});
  assert.deepEqual(copy(element.props.initialSummary),published.summary);
  assert.deepEqual(copy(element.props.publicationStatus),published.publicationStatus);
  assert.equal(element.props.initialSummary.revision,revision);validateFastSummary(copy(element.props.initialSummary));
  const result=await shared.viewReport(period);
  const {publicationStatus,productCatalog,syncStatus,runs,readOnly,...financial}=result;
  assert.deepEqual(copy(financial),published.report);assert.deepEqual(copy(publicationStatus),published.publicationStatus);
  assert.ok(productCatalog);assert.equal(readOnly,true);assert.deepEqual(copy(runs),[]);
  assert.equal(result.snapshot.id,snapshot(period).id);assert.equal(result.products[0].cost,0);
  assert.equal(result.products[0].income,published.report.products[0].income);
  assert.deepEqual(copy(result.products[0].sources),published.report.products[0].sources);
  assert.ok(!Object.hasOwn(element.props.initialSummary,'publicationStatus'));
 }
 assert.deepEqual(copy([...h.state.published.entries()]),before);
 assert.deepEqual(h.calls,periods.flatMap(()=>['page-acl','cost-review','durable:summary','acl','durable:report','live']));
 assert.deepEqual(h.statements,[]);
 for(const forbidden of ['engine','cost','ledger','red','annual','snapshots','native-snapshot'])assert.ok(!h.calls.includes(forbidden));
});

test('actual root and shared preserve durable corruption/source/revision errors, never retry old interfaces',async()=>{
 for(const failure of [new RentabilidadError('RUNTIME_PRESENTATION_HASH_MISMATCH',409),new RentabilidadError('RUNTIME_PRESENTATION_HEAD_MISMATCH',409),new RentabilidadError('PUBLISHED_PERIOD_REVISION_MISMATCH',503)]){
  const h=harness();h.state.durableError=failure;
  const Page=h.load('app/admin/rentabilidad/page.tsx').default,shared=h.load('app/api/admin/rentabilidad/_shared.ts');
  await assert.rejects(()=>Page({searchParams:Promise.resolve({month:'2026-11'})}),code(failure.code,failure.status));
  await assert.rejects(()=>shared.viewReport('2026-11'),code(failure.code,failure.status));
  const response=shared.failure(failure);assert.equal(response.status,failure.status);assert.equal(response.body.code,failure.code);
  assert.deepEqual(h.calls,['page-acl','cost-review','durable:summary','acl','durable:report']);assert.deepEqual(h.statements,[]);
 }
});
