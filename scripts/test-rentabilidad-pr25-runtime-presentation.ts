import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import { businessBlocksStageConfigured, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';
import * as Fast from '../lib/rentabilidad/fast-summary';
import * as Detail from '../lib/rentabilidad/detail-cache';
import * as Runtime from '../lib/rentabilidad/runtime-presentation';
import { GET_DEPENDENCIES } from '../lib/rentabilidad/detail-cache-stage';
import * as Types from '../lib/rentabilidad/types';

/** PR25e: real TS modules in a closed VM, SYNTH data only. No Prisma client,
 * sockets, HTTP, secrets, real corpus, migrations or publication on GET.
 * Run: node_modules/.bin/tsx --test scripts/test-rentabilidad-pr25-runtime-presentation.ts
 * The connection DOUBLE is localhost:9; the approved URL below is only inert
 * input for the real pure environment guard, never a connection target. */
type Row = Record<string, any>;
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const hash = Types.sourceHash;
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const approvedMetadata = 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas';
const doubleUrl = 'postgresql://io_staging_finanzas@127.0.0.1:9/io_staging_finanzas';
const envBase = { DATABASE_URL: doubleUrl, FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3',
  IO_PRODUCTION_READ_ONLY: '0', FINANCE_DEPLOYMENT_READ_ONLY: '0' };
const preparedAt = '2026-12-14T09:00:00.000Z';
function snapshot(period: string) {
  return { id: `00000000-0000-4000-8000-${String(periods.indexOf(period) + 1).padStart(12, '0')}`,
    version: 20, sourceHash: 'a'.repeat(64) };
}
function fixture(period: string) {
  const blocks = buildBusinessBlocks({ report: { period, mode: 'real', monthly: periods.map(month => ({ month, products: [] })) },
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [],
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
  const report = { period, mode: 'real', snapshot: snapshot(period), generatedAt: preparedAt, businessBlocks: blocks,
    products: [{ product: 'SYNTH', income: 0, cost: -12.34, margin: null, pending: true,
      sources: [{ sourceId: 'SYNTH-INVOICE', source: 'factura:SYNTH:linea:0', amount: -12.34, status: 'REAL',
        quantityEvidence: { quantity: 0, unitPrice: null, billed: '-1234', invoiceNumber: 'SYNTH-1' } }] }],
    monthly: [{ month: period, products: [{ product: 'SYNTH', income: 0, cost: -12.34, margin: null, sources: [{ sourceId: 'SYNTH-INVOICE' }] }] }],
    clients: [{ client: 'SYNTH', contracts: [{ id: 'SYNTH-C', income: 0, cost: null, sources: [{ sourceId: 'SYNTH-INVOICE', amount: -12.34 }] }] }],
    controls: { reconciliationBase: { inverse: 'SYNTH-INVERSE' }, billedIncomeProjectionBase: { inverse: 'SYNTH-INVERSE' },
      annualServicesProjectionBase: { inverse: 'SYNTH-INVERSE' }, amountCents: '-1234', pending: true,
      evidence: { invoiceNumber: 'SYNTH-1', quantity: 0, amount: -12.34, nullable: null, contentKey: 'SYNTH-OPAQUE', contractReferenceKeys: ['SYNTH-OPAQUE'] } } };
  return { report, summary: Fast.prepareFastSummary(blocks, snapshot(period), '37', preparedAt) };
}
const fixtures = new Map(periods.map(period => [period, fixture(period)]));
const transpiled = new Map<string, { source: string; code: string }>();
function harness() {
  const env: Row = { ...envBase }, calls: string[] = [], imports: string[] = [], statements: Array<{ sql: string; args: any[] }> = [];
  const state = { installed: true, runtimeTriggers: 2, sourceTriggers: 4, detailInstalled: true, detailTriggers: 1,
    revisionInstalled: true, revisionTriggers: GET_DEPENDENCIES.length, revisionRows: [{ revision: '37' }] as Row[],
    identityPatch: {} as Row, identityCount: 1, actorRows: [{ id: 3 }] as Row[],
    heads: periods.map(period => ({ period, id: snapshot(period).id, version: 20, hash: 'a'.repeat(64), detailHash: 'd'.repeat(64), summaryHash: 'e'.repeat(64) })),
    context: [{ version: 2, source_hash: 'c'.repeat(64) }] as Row[], events: [{ count: '0', hash: '0'.repeat(32) }] as Row[],
    annualInvoice: [{ hash: '1'.repeat(32) }] as Row[], annualCharge: [{ hash: '2'.repeat(32) }] as Row[],
    missing: false, duplicate: false, malformed: false, corrupt: false, payloadPatch: null as ((r: Row, kind: string) => Row) | null,
    conflict: false, writeMode: false, allowed: true, authStatus: 403, detailEnvironment: 'STAGING' as string | null,
    fastHit: true, detailHit: true };
  const rows = new Map<string, Runtime.RuntimePresentation>(), stored = new Map<string, Row>();
  let inTransaction = false, readOnly = false;
  function record(sql: string, args: any[]) { statements.push({ sql, args: copy(args) }); }
  const tx = {
    async $queryRawUnsafe(sql: string, ...args: any[]) {
      assert(inTransaction, 'Every SQL belongs to the explicit transaction');
      assertBusinessBlocksSelect(sql); record(sql, args);
      if (sql.includes('current_database()')) {
        calls.push('identity');
        return Array.from({ length: state.identityCount }, () => ({ db: 'io_staging_finanzas', usr: 'io_staging_finanzas',
          ro: readOnly ? 'on' : 'off', isolation: 'repeatable read', replication: 'origin', ...state.identityPatch }));
      }
      if (sql.includes('usuarios_admin')) {
        calls.push('actor'); assert.match(sql, /id=3 AND activo=true AND rol::text='SUPER_ADMIN'/); return copy(state.actorRows);
      }
      if (sql.includes('pg_advisory_xact_lock')) {
        assert(!readOnly); calls.push(`lock:${args[0]}`); return [{ locked: '' }];
      }
      if (sql.includes('FROM pg_trigger') || sql.includes('FROM pg_trigger t')) {
        if (sql.includes('rentabilidad_pr25_panel_context_no_mutation')) {
          calls.push('source-triggers');
          for (const check of [/tgenabled='A'/, /NOT tgisinternal/, /tgqual IS NULL/, /tgnargs=0/, /tgtype=31/, /tgtype=34/,
            /rentabilidad_pr25_panel_context_append_only/, /rentabilidad_reconciliation_append_only/,
            /rentabilidad_pr25_panel_context_no_truncate/, /rentabilidad_reconciliation_no_mutation/, /rentabilidad_reconciliation_no_truncate/]) assert.match(sql, check);
          return [{ count: state.sourceTriggers }];
        }
        if (sql.includes('rentabilidad_runtime_immutable')) {
          calls.push('runtime-triggers'); assert.match(sql, /tgenabled='A'/); assert.match(sql, /tgtype=31/); assert.match(sql, /tgtype=34/);
          assert.match(sql, /rentabilidad_runtime_no_truncate/); assert.match(sql, /NOT tgisinternal/);
          assert.match(sql, /tgqual IS NULL/); assert.match(sql, /tgnargs=0/); return [{ count: state.runtimeTriggers }];
        }
        if (sql.includes('rentabilidad_detail_immutable')) return [{ count: state.detailTriggers }];
        assert.deepEqual(copy(args[0]), GET_DEPENDENCIES); return [{ count: state.revisionTriggers }];
      }
      if (sql.includes('to_regclass')) {
        if (sql.includes('rentabilidad_runtime_presentations')) { calls.push('installed'); return [{ installed: state.installed }]; }
        if (sql.includes('rentabilidad_public_detail_reports')) return [{ installed: state.detailInstalled }];
        if (sql.includes('rentabilidad_get_revisions')) return [{ installed: state.revisionInstalled }];
      }
      if (sql.includes('FROM rentabilidad_get_revisions')) {
        calls.push('revision'); assert.deepEqual(copy(args), [Fast.GET_GRAPH]); return copy(state.revisionRows);
      }
      if (sql.includes('unnest($1::text[])')) {
        calls.push('heads'); assert.deepEqual(copy(args), [periods, state.revisionRows[0].revision, Fast.FAST_SCOPE,
          Detail.detailCacheScope('STAGING'), BUSINESS_BLOCKS_ENGINE, Detail.DETAIL_CACHE_SCHEMA, Detail.DETAIL_CACHE_CONVERSION]);
        for (const check of [/d\.environment='STAGING'/, /d\.mode='real'/, /d\.scope_hash=\$4/, /d\.engine=\$5/,
          /d\.schema_version=\$6/, /d\.conversion_version=\$7/, /d\.head_id=s\.id::uuid/, /ORDER BY m\.period LIMIT 12/]) assert.match(sql, check);
        assert.doesNotMatch(sql, /(?:d|s)\.payload|d\.report\b/); return copy(state.heads);
      }
      if (sql.includes('FROM rentabilidad_pr25_panel_context')) { calls.push('context'); assert.deepEqual(copy(args), ['2026']); return copy(state.context); }
      if (sql.includes('FROM rentabilidad_reconciliation_events')) { calls.push('events'); return copy(state.events); }
      if (sql.includes('FROM facturas_recibidas')) {
        calls.push('annual-invoice'); assert.match(sql, /WHERE id::text=\$1 AND num_factura=\$2 AND fecha::date=\$3::date LIMIT 2/);
        assert.deepEqual(copy(args), ['f1f5324b-5624-469c-8b44-bcc6567766a1', '231001', '2026-10-08']); return copy(state.annualInvoice);
      }
      if (sql.includes('FROM movimientos_bancarios')) {
        calls.push('annual-charge'); assert.match(sql, /WHERE id::text=\$1 AND fecha_valor::date=\$2::date LIMIT 2/);
        assert.deepEqual(copy(args), ['13c60ed8-4044-4dee-bc25-c1b96b541a7d', '2026-10-27']); return copy(state.annualCharge);
      }
      if (sql.includes('FROM public.rentabilidad_runtime_presentations')) {
        if (sql.startsWith('SELECT summary_hash,report_hash')) { calls.push('cas-verify'); return state.conflict ? [{ summary_hash: 'f'.repeat(64), report_hash: 'f'.repeat(64) }] : [stored.get(args[1])].filter(Boolean); }
        calls.push('runtime-json'); assert(readOnly); assert.match(sql, /^SELECT (summary|report)::text AS payload,\1_hash AS hash/);
        const kind = sql.startsWith('SELECT summary') ? 'summary' : 'report', row = rows.get(args[2]);
        if (!row || state.missing || row.sourceHash !== args[4]) return [];
        assert.deepEqual(copy(args), [Runtime.RUNTIME_PRESENTATION_SCOPE, Runtime.RUNTIME_PRESENTATION_SCHEMA, row.period,
          state.revisionRows[0].revision, args[4], state.heads.find(h => h.period === row.period)!.id,
          state.heads.find(h => h.period === row.period)!.version, state.heads.find(h => h.period === row.period)!.hash]);
        let payload: Row = copy(row[kind]); if (state.payloadPatch) payload = state.payloadPatch(payload, kind);
        const result = { payload: state.malformed ? '{invalid' : JSON.stringify(payload), hash: state.corrupt ? 'f'.repeat(64) : hash(payload) };
        return state.duplicate ? [result, result] : [result];
      }
      assert.fail(`Unreviewed SQL: ${sql}`);
    },
    async $executeRawUnsafe(sql: string, ...args: any[]) {
      assert(inTransaction); record(sql, args);
      if (sql === 'SET TRANSACTION READ ONLY') { assert(!readOnly); readOnly = true; calls.push('ro'); return 0; }
      assert(state.writeMode && !readOnly, 'GET cannot publish');
      assert.match(sql, /^INSERT INTO public\.rentabilidad_runtime_presentations/); assert.match(sql, /ON CONFLICT DO NOTHING/);
      assert.equal(calls.filter(c => c.startsWith('lock:')).length, 4); assert(calls.includes('annual-charge'));
      calls.push('insert'); stored.set(args[2], { summary_hash: args[9], report_hash: args[11] }); return 1;
    },
  };
  const prisma = { async $transaction(fn: (t: typeof tx) => Promise<any>, options: Row) {
    assert(!inTransaction); assert.equal(options.isolationLevel, 'RepeatableRead');
    assert.equal(options.timeout, state.writeMode ? 60_000 : 15_000); assert.equal(options.maxWait, state.writeMode ? 10_000 : 5_000);
    calls.push('transaction'); inTransaction = true; readOnly = false;
    try { return await fn(tx); } finally { inTransaction = false; }
  }, $queryRawUnsafe() { assert.fail('Outside transaction read forbidden'); }, $executeRawUnsafe() { assert.fail('Outside transaction write forbidden'); } };
  const cache = new Map<string, any>();
  const passthrough = (name: string) => async (report: Row) => { calls.push(name); return report; };
  const mocks = new Map<string, any>([
    ['lib/prisma', { prisma }], ['lib/rentabilidad/types', { ...Types, sourceHash: (value: unknown) => hash(copy(value)) }], ['lib/rentabilidad/fast-summary', { ...Fast, validateFastSummary: (value: unknown) => Fast.validateFastSummary(copy(value)) }],
    ['lib/rentabilidad/detail-cache', Detail], ['lib/rentabilidad/bloques', { BUSINESS_BLOCKS_ENGINE }],
    ['lib/rentabilidad/bloques-reader', { assertBusinessBlocksSelect,
      businessBlocksStageConfigured: (e: Row = env) => businessBlocksStageConfigured({ ...e, DATABASE_URL: e.DATABASE_URL === doubleUrl ? approvedMetadata : e.DATABASE_URL }) }],
    ['lib/rentabilidad/auth', { async requireRentabilidadPage() { calls.push('page-acl'); if (!state.allowed) throw new Types.RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED', state.authStatus); return { userId: 3 }; },
      async requireRentabilidadAdmin() { calls.push('api-acl'); return state.allowed ? { userId: 3 } : { error: { status: state.authStatus } }; } }],
    ['lib/rentabilidad/report', { checkedMonth: (p?: string) => p ?? '2026-11', async getRentabilidadReport(period: string) { calls.push('legacy'); return copy(fixtures.get(period)!.report); } }],
    ['lib/rentabilidad/fast-summary-store', { async readFastSummary(period: string) { calls.push('fast'); return state.fastHit ? copy(fixtures.get(period)!.summary) : null; } }],
    ['lib/rentabilidad/detail-cache-live', { async readDetailLivePresentation() { calls.push('live'); return { readOnly: true, runs: [] }; }, publicDetailLivePresentation: (r: Row) => r }],
    ['lib/rentabilidad/red-cost-presentation-reader', { readRedCostPresentation: passthrough('red') }],
    ['lib/rentabilidad/reconciliation-report', { readReconciliationReport: passthrough('reconciliation') }],
    ['lib/rentabilidad/annual-services-store', { readAnnualServicesRuntime: passthrough('annual') }],
    ['lib/rentabilidad/cost-review', { async getStagingCostReview() { calls.push('cost-review'); return null; } }],
    ['lib/rentabilidad/durable-runtime-read', { async readDurableRuntimePresentation(period: string, kind: string) {
      calls.push('durable'); assert.equal(period, '2026-11'); assert(['summary', 'report'].includes(kind));
      if (state.missing) return null;
      calls.push('actor');
      return { payload: copy(kind === 'summary' ? fixtures.get(period)!.summary : Runtime.compactRuntimeReport(fixtures.get(period)!.report)),
        publicationStatus: { servedRevision: '37', currentRevision: '37', sourceHash: 'a'.repeat(64), pending: false } };
    } }],
    ['lib/rentabilidad/status', { rentabilidadAutomationStatus: () => ({}) }],
    ...['RentabilidadClient', 'FastSummaryClient', 'PublishedPeriodClient'].map(name => [`app/admin/rentabilidad/${name}`, { __esModule: true, default: function OfflineClient() {} }] as [string, any]),
  ]);
  mocks.set('lib/rentabilidad/bloques-guards', mocks.get('lib/rentabilidad/bloques-reader'));
  function load(relative: string): any {
    const absolute = path.resolve(root, relative); if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const source = fs.readFileSync(absolute, 'utf8'), previous = transpiled.get(absolute);
    const code = previous?.source === source ? previous.code : ts.transpileModule(source, { fileName: absolute,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    transpiled.set(absolute, { source, code });
    vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, URLSearchParams, Date, process: { env },
      console: { info(label: string, payload: string) { assert.equal(label, '[rentabilidad-runtime]');
        const value = JSON.parse(payload); assert(['ssr-summary-hit', 'api-report-hit'].includes(value.phase));
        assert(Object.keys(value).every(k => ['phase', 'period', 'accessMs', 'elapsedMs', 'bytes'].includes(k))); calls.push('telemetry'); },
        log() { assert.fail('Unexpected log'); }, warn() { assert.fail('Unexpected log'); }, error() { assert.fail('Unexpected log'); } },
      fetch() { assert.fail('OFFLINE_HTTP_FORBIDDEN'); }, require(name: string) {
        imports.push(name);
        if (name === 'next/navigation') return { notFound() { throw Error('OFFLINE_NOT_FOUND'); } };
        if (name === 'next/server') return { NextResponse: { json: (body: Row, options: Row) => ({ body, ...options }) } };
        if (name === 'react') return native(name);
        if (['zod', 'react/jsx-runtime'].includes(name)) return native(name);
        const resolved = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(absolute), name)) : null;
        assert(resolved, `External import forbidden: ${name}`);
        if (mocks.has(resolved)) return mocks.get(resolved);
        assert(['lib/rentabilidad/runtime-presentation', 'lib/rentabilidad/runtime-presentation-store',
          'lib/rentabilidad/presentation', 'lib/rentabilidad/detail-cache-store', 'lib/rentabilidad/detail-cache-stage', 'app/admin/rentabilidad/published-period-query'].includes(resolved!), `Unreviewed import: ${name}`);
        return load(`${resolved}.ts`);
      },
    }, { filename: absolute, timeout: 10_000 });
    if (relative === 'app/admin/rentabilidad/page.tsx') {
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
  const store = load('lib/rentabilidad/runtime-presentation-store.ts');
  const realDetail = load('lib/rentabilidad/detail-cache-store.ts');
  mocks.set('lib/rentabilidad/detail-cache-store', { ...realDetail, detailCacheEnvironment: () => state.installed ? state.detailEnvironment : null,
    async readDetailCache(period: string) { calls.push('detail-fallback'); return state.detailHit ? { report: copy(fixtures.get(period)!.report) } : null; } });
  async function source() { inTransaction = true; try { return await store.readRuntimeSource((sql: string, args: any[] = []) => tx.$queryRawUnsafe(sql, ...args)); } finally { inTransaction = false; } }
  async function seed() { const current = await source(); for (const period of periods) { const f = fixtures.get(period)!; rows.set(period, Runtime.sealRuntimePresentation(f.report, f.summary, current)); } clear(); return current; }
  function clear() { calls.length = 0; imports.length = 0; statements.length = 0; }
  return { store, state, env, calls, imports, statements, rows, stored, load, source, seed, clear };
}
const errorCode = (code: string, status: number) => (e: any) => e.code === code && e.status === status;
function noFallback(h: ReturnType<typeof harness>) {
  for (const call of ['fast', 'detail-fallback', 'legacy', 'red', 'reconciliation', 'annual', 'insert']) assert(!h.calls.includes(call), `Unexpected ${call}`);
}

test('compact copies exact figures/nulls/signs and normalized invoice/quantity evidence, omits inverse patches only', () => {
  const input = copy(fixtures.get('2026-11')!.report), before = copy(input), output = Runtime.compactRuntimeReport(input);
  assert.deepEqual(input, before); assert.notStrictEqual(output, input);
  assert.deepEqual(output.products, input.products); assert.deepEqual(output.clients, input.clients);
  assert.equal(output.products[0].cost, -12.34); assert.equal(output.products[0].income, 0); assert.equal(output.products[0].margin, null);
  assert.equal(output.products[0].sources[0].quantityEvidence.unitPrice, null); assert.equal(output.products[0].sources[0].quantityEvidence.quantity, 0);
  assert.equal(output.controls.amountCents, '-1234'); assert.equal(output.controls.pending, true);
  assert.deepEqual(output.controls.evidence, { invoiceNumber: 'SYNTH-1', quantity: 0, amount: -12.34, nullable: null });
  assert.equal(output.monthly[0].products[0].cost, -12.34); assert.equal(output.monthly[0].products[0].margin, null);
  assert(!Object.hasOwn(output.monthly[0].products[0], 'sources'));
  assert.doesNotMatch(JSON.stringify(output), /SYNTH-INVERSE|SYNTH-OPAQUE|reconciliationBase|billedIncomeProjectionBase|annualServicesProjectionBase|contentKey|contractReferenceKeys/);
  Detail.assertPublicDetailReport(output);
});

test('compact runtime JSON is byte-identical to legacy strip then public projection; selected and contract sources remain visible', () => {
  // Independent pre-compaction oracle: keep the legacy key list and strip here,
  // not an import of the candidate compactRuntimeReport or its presentation step.
  const internal = new Set(['reconciliationBase', 'billedIncomeProjectionBase', 'annualServicesProjectionBase', 'classificationProjectionBase', 'documentaryProjectionBase', 'contentKey', 'contractReferenceKeys']);
  function legacyStrip(value: any): any {
    if (Array.isArray(value)) return value.map(legacyStrip);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !internal.has(key)).map(([key, item]) => [key, legacyStrip(item)]));
    return value;
  }
  const input: Row = structuredClone(fixtures.get('2026-11')!.report);
  input.contracts = input.clients.flatMap((client: Row) => client.contracts);
  input.controls.evidence.absent = undefined;
  input.controls.evidence.samples = [null, undefined, { amount: -12.34, pending: true, absent: undefined }];
  input.products[0].sources[0].quantityEvidence.absent = undefined;
  for (const key of internal) {
    input.controls.evidence[key] = { inverse: 'SYNTH-LEGACY-INTERNAL', nullable: null, absent: undefined };
    input.clients[0].contracts[0].sources[0][key] = 'SYNTH-LEGACY-INTERNAL';
    input.monthly[0].products[0].sources[0][key] = 'SYNTH-MATRIX-INTERNAL';
  }
  const before = structuredClone(input);
  const expected = Detail.projectPublicDetailReport(legacyStrip(input));
  const actual = Runtime.compactRuntimeReport(input);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected), 'Literal JSON, including field/array order, must match the legacy pipeline');
  assert.deepEqual(input, before, 'Compaction must not mutate the fixture or erase undefined inputs');
  assert(Object.hasOwn(input.controls.evidence, 'absent')); assert.equal(input.controls.evidence.absent, undefined);
  assert.equal(actual.controls.evidence.nullable, null);
  assert.deepEqual(actual.controls.evidence.samples, [null, null, { amount: -12.34, pending: true }]);
  assert(!Object.hasOwn(actual.controls.evidence, 'absent'));
  assert.deepEqual(actual.products[0].sources, copy(legacyStrip(input.products[0].sources)));
  assert.deepEqual(actual.clients[0].contracts[0].sources, copy(legacyStrip(input.clients[0].contracts[0].sources)));
  assert.equal(actual.products[0].sources[0].sourceId, 'SYNTH-INVOICE');
  assert.equal(actual.products[0].sources[0].amount, -12.34);
  assert.equal(actual.products[0].sources[0].quantityEvidence.unitPrice, null);
  assert.equal(actual.clients[0].contracts[0].sources[0].amount, -12.34);
  assert(!Object.hasOwn(actual, 'contracts')); assert.equal(actual.clients[0].contracts.length, 1);
  assert(!Object.hasOwn(actual.monthly[0].products[0], 'sources'));
  assert.doesNotMatch(JSON.stringify(actual), new RegExp([...internal].join('|')));
  Detail.assertPublicDetailReport(actual);
});

test('summary HIT uses exact actor3, RR/RO, hashes only and one summary JSON; no DETAIL JSON/graph/providers/publisher', async () => {
  const h = harness(); await h.seed(); const result = await h.store.readRuntimePresentation('2026-11', 'summary');
  assert.deepEqual(copy(result), fixtures.get('2026-11')!.summary); Fast.validateFastSummary(result);
  assert.deepEqual(h.calls.slice(0, 5), ['transaction', 'ro', 'identity', 'actor', 'installed']);
  assert.equal(h.calls.filter(c => c === 'runtime-json').length, 1); noFallback(h);
  for (const { sql } of h.statements) {
    if (sql !== 'SET TRANSACTION READ ONLY') assertBusinessBlocksSelect(sql);
    assert.doesNotMatch(sql, /(?:SELECT|,)\s*(?:d\.)?payload\b|SELECT\s+report::text|FROM\s+(?:public\.)?(?:facturas|facturas_emitidas|contratos_proveedor_draxton|sesiones|nominas)\b/i);
    assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|LOCK TABLE|CREATE|TRUNCATE)\b/i);
  }
  assert(!h.imports.some(i => /reconciliation-store|annual-services-store|red-componentes-store|production/.test(i)));
});

test('report HIT returns compact public report, distinct from full DETAIL and summary', async () => {
  const h = harness(); await h.seed(); const report = await h.store.readRuntimePresentation('2026-11', 'report');
  assert.deepEqual(copy(report), Runtime.compactRuntimeReport(fixtures.get('2026-11')!.report));
  assert.equal(h.calls.filter(c => c === 'runtime-json').length, 1); noFallback(h);
});

test('STAGING guard is exact; nonstage/disabled reader returns null before Prisma import', async () => {
  const valid = { ...envBase, DATABASE_URL: approvedMetadata }; assert(businessBlocksStageConfigured(valid));
  for (const patch of [{ FINANCE_STAGING_SANDBOX: '0' }, { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' },
    { IO_PRODUCTION_READ_ONLY: '1' }, { DATABASE_URL: 'postgresql://postgres@127.0.0.1:9/railway' }, { RENTABILIDAD_ENABLED: '0' }]) {
    const h = harness(); Object.assign(h.env, patch); assert.equal(await h.store.readRuntimePresentation('2026-11', 'summary'), null);
    assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []); assert.deepEqual(h.calls, []);
  }
});

test('invalid period/kind rejects before Prisma and source SQL', async () => {
  for (const [period, kind] of [['2025-11', 'summary'], ['2026-13', 'summary'], ['2026-01', 'payload'], ['', 'report']]) {
    const h = harness(); await assert.rejects(() => h.store.readRuntimePresentation(period, kind), errorCode('INVALID_MODE', 400));
    assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
  }
});

test('identity wrong DB/user/RW/isolation/replication and zero/multiple rows stops before actor/census', async () => {
  for (const patch of [{ db: 'railway' }, { usr: 'postgres' }, { ro: 'off' }, { isolation: 'read committed' }, { replication: 'replica' }]) {
    const h = harness(); h.state.identityPatch = patch;
    await assert.rejects(() => h.store.readRuntimePresentation('2026-11', 'summary'), errorCode('RENTABILIDAD_STAGING_REQUIRED', 404));
    assert.deepEqual(h.calls, ['transaction', 'ro', 'identity']);
  }
  for (const count of [0, 2]) {
    const h = harness(); h.state.identityCount = count;
    await assert.rejects(() => h.store.readRuntimePresentation('2026-11', 'summary'), errorCode('RENTABILIDAD_STAGING_REQUIRED', 404)); assert(!h.calls.includes('actor'));
  }
});

test('zero/multiple exact SUPER_ADMIN actor3 rows reject before table/source access', async () => {
  for (const actorRows of [[], [{ id: 3 }, { id: 3 }]]) {
    const h = harness(); h.state.actorRows = actorRows;
    await assert.rejects(() => h.store.readRuntimePresentation('2026-11', 'summary'), errorCode('RENTABILIDAD_SUPERADMIN_REQUIRED', 403)); assert(!h.calls.includes('installed'));
  }
});

test('absent table is the only null; installed MISS and duplicate rows are 503 without fallback', async () => {
  const absent = harness(); absent.state.installed = false;
  assert.equal(await absent.store.readRuntimePresentation('2026-11', 'summary'), null); assert(!absent.calls.includes('revision'));
  for (const kind of ['summary', 'report']) for (const patch of [{ missing: true }, { duplicate: true }]) {
    const h = harness(); await h.seed(); Object.assign(h.state, patch);
    await assert.rejects(() => h.store.readRuntimePresentation('2026-11', kind), errorCode('RUNTIME_PRESENTATION_MISSING', 503)); noFallback(h);
  }
});

test('installed proof requires BOTH ALWAYS 31/34 triggers and every native dependency trigger', async () => {
  for (const patch of [{ runtimeTriggers: 0 }, { runtimeTriggers: 1 }, { runtimeTriggers: 3 }, { detailInstalled: false },
    { detailTriggers: 0 }, { revisionInstalled: false }, { revisionTriggers: GET_DEPENDENCIES.length - 1 }, { sourceTriggers: 0 }, { sourceTriggers: 3 }, { sourceTriggers: 5 }]) {
    const h = harness(); Object.assign(h.state, patch);
    await assert.rejects(() => h.store.readRuntimePresentation('2026-11', 'summary'), errorCode('RUNTIME_PRESENTATION_MISSING', 503));
    assert(!h.calls.includes('revision')); assert(!h.calls.includes('runtime-json')); noFallback(h);
  }
});

const changes: Array<[string, (h: ReturnType<typeof harness>) => void]> = [
  ['revision', h => { h.state.revisionRows[0].revision = '38'; }],
  ['context version', h => { h.state.context[0].version++; }], ['context hash', h => { h.state.context[0].source_hash = 'f'.repeat(64); }],
  ['events count', h => { h.state.events[0].count = '1'; }], ['events digest', h => { h.state.events[0].hash = 'f'.repeat(32); }],
  ['annual invoice digest', h => { h.state.annualInvoice[0].hash = 'f'.repeat(32); }], ['annual bank evidence digest', h => { h.state.annualCharge[0].hash = 'f'.repeat(32); }],
  ['head id', h => { h.state.heads[0].id = '00000000-0000-4000-8000-000000009999'; }], ['head version', h => { h.state.heads[0].version++; }],
  ['head hash', h => { h.state.heads[0].hash = 'f'.repeat(64); }], ['native DETAIL hash', h => { h.state.heads[0].detailHash = 'f'.repeat(64); }],
  ['native SUMMARY hash', h => { h.state.heads[0].summaryHash = 'f'.repeat(64); }],
];
for (const [label, change] of changes) test(`current source invalidates stored November when ${label} changes, even another month`, async () => {
  const h = harness(), before = await h.seed(); change(h);
  assert.notEqual((await h.source()).sourceHash, before.sourceHash); h.clear();
  await assert.rejects(() => h.store.readRuntimePresentation('2026-11', 'summary'), errorCode('RUNTIME_PRESENTATION_MISSING', 503)); noFallback(h);
});

test('native coverage12 and revision are mandatory: missing/out-of-order/duplicate heads reject before JSON', async () => {
  for (const change of [(h: ReturnType<typeof harness>) => { h.state.heads.pop(); },
    (h: ReturnType<typeof harness>) => { h.state.heads.reverse(); }, (h: ReturnType<typeof harness>) => { h.state.heads[1] = h.state.heads[0]; },
    (h: ReturnType<typeof harness>) => { h.state.revisionRows = []; }]) {
    const h = harness(); change(h);
    await assert.rejects(() => h.store.readRuntimePresentation('2026-11', 'summary'), errorCode('RECONCILIATION_SEALED_BASE_MISSING', 503)); assert(!h.calls.includes('runtime-json')); noFallback(h);
  }
});

test('integrity and rehashed head mismatch are not converted to MISS/null', async () => {
  for (const kind of ['summary', 'report']) {
    const corrupt = harness(); await corrupt.seed(); corrupt.state.corrupt = true;
    await assert.rejects(() => corrupt.store.readRuntimePresentation('2026-11', kind), errorCode('RUNTIME_PRESENTATION_HASH_MISMATCH', 409)); noFallback(corrupt);
    for (const patch of [{ id: '00000000-0000-4000-8000-000000009999' }, { version: 21 }, { sourceHash: 'f'.repeat(64) }]) {
      const h = harness(); await h.seed(); h.state.payloadPatch = payload => {
        Object.assign(payload.snapshot, patch);
        if (kind === 'summary') { const { projectionHash: _, ...body } = payload; payload.projectionHash = hash(body); }
        return payload;
      };
      await assert.rejects(() => h.store.readRuntimePresentation('2026-11', kind), errorCode('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409)); noFallback(h);
    }
    const malformed = harness(); await malformed.seed(); malformed.state.malformed = true;
    await assert.rejects(() => malformed.store.readRuntimePresentation('2026-11', kind), e => e instanceof Error || Object.prototype.toString.call(e) === '[object Error]'); noFallback(malformed);
  }
});

test('real page/API routing runs live ACL before reader, runtime HIT bypasses native financial pipeline and GET publication', async () => {
  for (const entry of ['page', 'api']) {
    const h = harness(); await h.seed();
    const result = entry === 'page' ? await h.load('app/admin/rentabilidad/page.tsx').default({ searchParams: Promise.resolve({ month: '2026-11' }) })
      : await h.load('app/api/admin/rentabilidad/_shared.ts').viewReport('2026-11');
    assert.equal(h.calls[0], entry === 'page' ? 'page-acl' : 'api-acl'); assert(h.calls.indexOf('actor') > 0);
    if (entry === 'page') assert.deepEqual(copy(result.props.initialSummary), fixtures.get('2026-11')!.summary);
    else { assert.equal(result.products[0].cost, -12.34); assert.equal(result.readOnly, true); assert(h.calls.includes('live')); }
    noFallback(h); assert(!h.imports.includes('./production-bloques-reader'));
  }
});

test('real page/API installed MISS is 503 and never native fallback; absent table keeps historic path', async () => {
  for (const entry of ['page', 'api']) {
    const h = harness(); h.state.missing = true;
    const run = () => entry === 'page' ? h.load('app/admin/rentabilidad/page.tsx').default({ searchParams: Promise.resolve({ month: '2026-11' }) })
      : h.load('app/api/admin/rentabilidad/_shared.ts').viewReport('2026-11');
    await assert.rejects(run, errorCode('RUNTIME_PRESENTATION_MISSING', 503)); noFallback(h);
    if (entry === 'api') { const response = h.load('app/api/admin/rentabilidad/_shared.ts').failure(new Types.RentabilidadError('RUNTIME_PRESENTATION_MISSING', 503));
      assert.equal(response.status, 503); assert.equal(response.body.code, 'RUNTIME_PRESENTATION_MISSING'); assert.match(response.headers['Cache-Control'], /private, no-store/); }
    const absent = harness(); absent.state.installed = false;
    if (entry === 'page') await absent.load('app/admin/rentabilidad/page.tsx').default({ searchParams: Promise.resolve({ month: '2026-11' }) });
    else await absent.load('app/api/admin/rentabilidad/_shared.ts').viewReport('2026-11');
    assert(absent.calls.includes(entry === 'page' ? 'fast' : 'detail-fallback')); assert(!absent.calls.includes('insert'));
  }
});

test('denied/revoked ACL and non-STAGING/contratado routing never import runtime reader or touch Prisma', async () => {
  for (const entry of ['page', 'api']) for (const status of [401, 403]) {
    const h = harness(); h.state.allowed = false; h.state.authStatus = status;
    await assert.rejects(() => entry === 'page' ? h.load('app/admin/rentabilidad/page.tsx').default({ searchParams: Promise.resolve({ month: '2026-11' }) })
      : h.load('app/api/admin/rentabilidad/_shared.ts').viewReport('2026-11'), errorCode('RENTABILIDAD_ACCESS_REQUIRED', status));
    assert.deepEqual(h.calls, [entry === 'page' ? 'page-acl' : 'api-acl']); assert(!h.imports.includes('@/lib/rentabilidad/runtime-presentation-store')); assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
  }
  for (const entry of ['page', 'api']) for (const [environment, mode] of [['PRODUCTION', 'real'], [null, 'real'], ['STAGING', 'contratado']] as const) {
    const h = harness(); h.state.detailEnvironment = environment;
    if (entry === 'page') await h.load('app/admin/rentabilidad/page.tsx').default({ searchParams: Promise.resolve({ month: '2026-11', mode }) });
    else await h.load('app/api/admin/rentabilidad/_shared.ts').viewReport('2026-11', mode);
    assert(!h.imports.includes('@/lib/rentabilidad/runtime-presentation-store')); assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
  }
});

test('publisher explicit coverage12, RW/RR actor3, four exclusive barriers before source/CAS and immutable cache-only INSERT', async () => {
  const h = harness(); const current = await h.seed(); h.state.writeMode = true;
  const input = [...h.rows.values()], before = copy(input), result = await h.store.publishRuntimePresentations(input, 3);
  assert.deepEqual(copy(input), before); assert.equal(result.complete, true); assert.equal(result.sourceHash, current.sourceHash);
  assert.deepEqual(copy(result.periods), periods); assert.equal(h.stored.size, 12);
  assert.deepEqual(h.calls.slice(0, 7), ['transaction', 'identity', 'actor', 'lock:rentabilidad:fast-get-revision:v1',
    'lock:rentabilidad:reconciliation:v1', 'lock:rentabilidad:pr25:panel-context', 'lock:rentabilidad:writer:v1']);
  assert.equal(h.calls.filter(c => c === 'insert').length, 12); assert.equal(h.calls.filter(c => c === 'cas-verify').length, 12);
  for (const { sql } of h.statements) assert.doesNotMatch(sql, /\bUPDATE\b|\bDELETE\b|LOCK TABLE|\bTRUNCATE\b|INSERT INTO (?!public\.rentabilidad_runtime_presentations)/i);
});

test('publisher rejects partial/duplicate/reordered/mixed-source packages and non-owner/read-only before DB import', async () => {
  for (const change of [(rows: any[]) => rows.slice(0, 11), (rows: any[]) => [...rows.slice(0, 11), rows[0]],
    (rows: any[]) => rows.reverse(), (rows: any[]) => { rows[0].sourceHash = 'f'.repeat(64); const { hash: _, ...body } = rows[0]; rows[0].hash = hash(body); return rows; }]) {
    const h = harness(); await h.seed(); const rows = change(copy([...h.rows.values()]));
    await assert.rejects(() => h.store.publishRuntimePresentations(rows, 3), /RUNTIME_PRESENTATION_COVERAGE_REQUIRED/);
    assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
  }
  for (const [actor, patch] of [[2, {}], [3, { AREA4_OWNER_USER_ID: '2' }], [3, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }], [3, { IO_PRODUCTION_READ_ONLY: '1' }]] as const) {
    const h = harness(); await h.seed(); Object.assign(h.env, patch);
    await assert.rejects(() => h.store.publishRuntimePresentations([...h.rows.values()], actor), errorCode('RENTABILIDAD_READ_ONLY', 403)); assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
  }
});

for (const [label, change] of changes) test(`publisher source CAS rejects ${label} race before first INSERT`, async () => {
  const h = harness(); await h.seed(); h.state.writeMode = true; change(h);
  await assert.rejects(() => h.store.publishRuntimePresentations([...h.rows.values()], 3), /RUNTIME_PRESENTATION_SOURCE_CHANGED/);
  assert(!h.calls.includes('insert')); assert.equal(h.stored.size, 0);
});

test('publisher write identity and stored CAS conflict fail closed; no native provider mutation', async () => {
  const h = harness(); await h.seed(); h.state.writeMode = true; h.state.identityPatch = { ro: 'on' };
  await assert.rejects(() => h.store.publishRuntimePresentations([...h.rows.values()], 3), errorCode('RENTABILIDAD_STAGING_REQUIRED', 404)); assert(!h.calls.includes('insert'));
  const conflict = harness(); await conflict.seed(); conflict.state.writeMode = true; conflict.state.conflict = true;
  await assert.rejects(() => conflict.store.publishRuntimePresentations([...conflict.rows.values()], 3), /RUNTIME_PRESENTATION_CONFLICT/);
  assert.equal(conflict.calls.filter(c => c === 'insert').length, 1); assert.equal(conflict.calls.filter(c => c === 'cas-verify').length, 1);
  // The transaction double records attempted writes, not PostgreSQL rollback semantics.
  for (const { sql } of conflict.statements) assert.doesNotMatch(sql, /UPDATE|DELETE|LOCK TABLE|INSERT INTO (?!public\.rentabilidad_runtime_presentations)/i);
});

test('migration text is staging-only, append-only, exact actor3, ALWAYS row and truncate triggers; never executed', () => {
  const folder = fs.readdirSync(path.join(root, 'prisma/migrations')).find(name => name.includes('runtime_presentation_staging')); assert(folder);
  const sql = fs.readFileSync(path.join(root, 'prisma/migrations', folder, 'migration.sql'), 'utf8');
  assert.match(sql, /current_database\(\)<>'io_staging_finanzas'/); assert.match(sql, /current_user<>'io_staging_finanzas'/);
  assert.match(sql, /CHECK \(actor_id=3\)/); assert.match(sql, /TG_OP<>'INSERT'/);
  assert.match(sql, /BEFORE INSERT OR UPDATE OR DELETE/); assert.match(sql, /BEFORE TRUNCATE/);
  for (const trigger of ['rentabilidad_runtime_immutable', 'rentabilidad_runtime_no_truncate']) assert(sql.includes(`ENABLE ALWAYS TRIGGER ${trigger}`));
  assert.doesNotMatch(sql, /CREATE TRIGGER[^;]+ON public\.(?:facturas|movimientos_bancarios|contratos)/);
});

test('sealed package rejects rehashed report/summary snapshot mismatch, wrong scope and outer tampering', async () => {
  const h = harness(); await h.seed(); const valid = h.rows.get('2026-11')!;
  for (const patch of [{ id: '00000000-0000-4000-8000-000000009999' }, { version: 21 }, { sourceHash: 'f'.repeat(64) }]) {
    const row = copy(valid); Object.assign(row.report.snapshot, patch); const { hash: _, ...body } = row; row.hash = hash(body);
    assert.throws(() => Runtime.validateRuntimePresentation(row), /RUNTIME_PRESENTATION_HEAD_MISMATCH/);
  }
  const wrongSummary = copy(valid); wrongSummary.summary.snapshot.version++;
  const { projectionHash: _p, ...summaryBody } = wrongSummary.summary; wrongSummary.summary.projectionHash = hash(summaryBody);
  const { hash: _h, ...body } = wrongSummary; wrongSummary.hash = hash(body);
  assert.throws(() => Runtime.validateRuntimePresentation(wrongSummary), /RUNTIME_PRESENTATION_HEAD_MISMATCH/);
  assert.throws(() => Runtime.validateRuntimePresentation({ ...valid, scope: 'f'.repeat(64) }));
  assert.throws(() => Runtime.validateRuntimePresentation({ ...valid, sourceHash: 'f'.repeat(64) }), /RUNTIME_PRESENTATION_HASH_MISMATCH/);
});

// Real GET route, synthetic DTO and closed imports. Compression uses the real
// node:zlib codec; this is not a live server/browser or a financial projector.
function routeHarness(configured = true) {
  const imports: string[] = [], calls: string[] = [], telemetry: Row[] = [];
  const payload: Row = { ...Runtime.compactRuntimeReport(fixtures.get('2026-11')!.report),
    notices: ['SYNTH gzip exact DTO · ' + 'evidencia '.repeat(1000)] };
  const state = { allowed: true };
  class OfflineResponse {
    body: any; headers: Headers; status: number;
    constructor(body: any, options: Row = {}) { this.body = body; this.headers = new Headers(options.headers); this.status = options.status ?? 200; }
    static json(body: any, options: Row = {}) { return new OfflineResponse(body, options); }
  }
  const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' };
  const shared = {
    failure(e: any) { calls.push('failure'); return OfflineResponse.json({ code: e.code }, { status: e.status ?? 500, headers }); },
    parseQuery(req: Row) { return { month: req.nextUrl.searchParams.get('month') ?? undefined, mode: req.nextUrl.searchParams.get('mode') ?? 'real' }; },
    reply(body: any) { calls.push('reply'); return OfflineResponse.json(body, { headers }); },
    async viewReport() { calls.push('report'); return copy(payload); },
  };
  const mocks: Record<string, any> = {
    'next/server': { NextResponse: OfflineResponse }, 'zod': native('zod'),
    '@/lib/rentabilidad/types': Types,
    '@/lib/rentabilidad/isp-libro-personal-source': { PersonalSourceError: class PersonalSourceError extends Error {}, parsePersonalLibroQuery() { assert.fail('No personal branch'); } },
    '@/lib/rentabilidad/mayorista-store': { assertMayoristaRuntime() { assert.fail('No mayorista branch'); } },
    '@/lib/rentabilidad/mayorista': { assertMayoristaSession() { assert.fail('No mayorista branch'); }, parseMayoristaQuery() { assert.fail('No mayorista branch'); } },
    './_shared': shared,
    '@/lib/rentabilidad/auth': { async requireRentabilidadAdmin() { calls.push('acl'); return state.allowed ? { userId: 3 } : { error: { status: 403 } }; } },
    '@/lib/rentabilidad/runtime-presentation-store': { runtimePresentationConfigured() { calls.push('stage-guard'); return configured; }, publishRuntimePresentations() { assert.fail('GET cannot publish'); } },
  };
  const module = { exports: {} as any };
  const absolute = path.join(root, 'app/api/admin/rentabilidad/route.ts');
  const code = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { fileName: absolute,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, URLSearchParams,
    console: { info(label: string, body: string) { assert.equal(label, '[rentabilidad-runtime]'); telemetry.push(JSON.parse(body)); } },
    fetch() { assert.fail('HTTP forbidden'); }, process: { env: envBase }, require(name: string) {
      imports.push(name); if (name === 'node:zlib') return native(name);
      assert(Object.hasOwn(mocks, name), `Unexpected GET import: ${name}`); return mocks[name];
    },
  }, { filename: absolute, timeout: 10_000 });
  return { payload, imports, calls, telemetry, state,
    get: (encoding: string, mode = 'real') => module.exports.GET({ headers: new Headers({ 'accept-encoding': encoding }),
      nextUrl: { searchParams: new URLSearchParams({ month: '2026-11', mode }) } }) };
}

test('real GET gzip transport decompresses to exact DTO/nulls/sign/evidence, private no-store Vary; no publisher', async () => {
  const h = routeHarness(), response = await h.get('br, gzip;q=1.0');
  assert.equal(response.status, 200); assert.equal(response.headers.get('Content-Encoding'), 'gzip');
  assert.equal(response.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('Vary'), 'Accept-Encoding'); assert.match(response.headers.get('Cache-Control')!, /private, no-store/);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  const decoded = JSON.parse(native('node:zlib').gunzipSync(response.body).toString('utf8'));
  assert.deepEqual(decoded, h.payload); assert.equal(decoded.products[0].cost, -12.34); assert.equal(decoded.products[0].margin, null);
  assert.equal(decoded.products[0].sources[0].quantityEvidence.quantity, 0);
  assert(response.body.byteLength < Buffer.byteLength(JSON.stringify(decoded)));
  assert.deepEqual(h.calls, ['acl', 'report', 'stage-guard']); assert.deepEqual(h.telemetry, [{ phase: 'api-compressed', bytes: response.body.byteLength }]);
  assert(!h.imports.some(name => /prisma|publisher|reconciliation-store/.test(name)));
});

test('GET compression negotiation: gzip q0/no token, non-STAGING, contratado and denied ACL preserve ordinary response', async () => {
  for (const encoding of ['', 'br', 'gzip;q=0', 'gzip; q=0.000', 'br, gzip;q=0, deflate', 'xgzip', '*']) {
    const h = routeHarness(), response = await h.get(encoding);
    assert.equal(response.headers.get('Content-Encoding'), null, encoding); assert.deepEqual(response.body, h.payload);
    assert.deepEqual(h.calls, ['acl', 'report', 'reply']); assert(!h.imports.includes('node:zlib'));
    assert(!h.imports.includes('@/lib/rentabilidad/runtime-presentation-store'));
  }
  for (const encoding of ['gzip', 'GZIP', 'gzip;q=0.01', 'deflate, gzip; q=0.5']) {
    const h = routeHarness(), response = await h.get(encoding); assert.equal(response.headers.get('Content-Encoding'), 'gzip', encoding);
  }
  const outside = routeHarness(false), normal = await outside.get('gzip');
  assert.deepEqual(normal.body, outside.payload); assert.equal(normal.headers.get('Content-Encoding'), null); assert(!outside.imports.includes('node:zlib'));
  const contracted = routeHarness(), result = await contracted.get('gzip', 'contratado');
  assert.deepEqual(result.body, contracted.payload); assert.equal(result.headers.get('Content-Encoding'), null);
  assert(!contracted.imports.includes('@/lib/rentabilidad/runtime-presentation-store'));
  const denied = routeHarness(); denied.state.allowed = false; const response = await denied.get('gzip');
  assert.equal(response.status, 403); assert.deepEqual(denied.calls, ['acl']); assert(!denied.imports.includes('node:zlib'));
});
