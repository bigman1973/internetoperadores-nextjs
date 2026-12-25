import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import { assertBusinessBlocksSelect, businessBlocksStageConfigured } from '../lib/rentabilidad/bloques-reader';
import * as Fast from '../lib/rentabilidad/fast-summary';
import * as Detail from '../lib/rentabilidad/detail-cache';
import * as Types from '../lib/rentabilidad/types';
import { GET_DEPENDENCIES } from '../lib/rentabilidad/detail-cache-stage';
import { configuredArea4OwnerId } from '../lib/area4/policy';

/** SYNTH only. Real reader + source/installation modules in a closed VM. No
 * Prisma client, network, corpus, migration, user/session creation or writers.
 * Run: node_modules/.bin/tsx --test scripts/test-rentabilidad-durable-runtime-read.ts */
type Row = Record<string, any>;
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const hash = Types.sourceHash;
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const stageUrl = 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas';
const doubleUrl = 'postgresql://io_staging_finanzas@127.0.0.1:9/io_staging_finanzas';
const prodUrl = 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway';
const prodDoubleUrl = 'postgresql://postgres@127.0.0.1:9/railway';
const at = '2026-12-14T09:00:00.000Z';
const sourceSnapshot = (period: string) => ({ id: `00000000-0000-4000-8000-${String(periods.indexOf(period) + 1).padStart(12, '0')}`, version: 20, sourceHash: 'a'.repeat(64) });
function fixture(period: string, revision = '37') {
  const snapshot = sourceSnapshot(period);
  const blocks = buildBusinessBlocks({ report: { period, mode: 'real', monthly: periods.map(month => ({ month, products: [] })) },
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [],
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
  const report = { period, mode: 'real', snapshot, generatedAt: at, businessBlocks: blocks,
    products: [{ product: 'SYNTH', income: 0, cost: -12.34, margin: null, pending: true,
      sources: [{ sourceId: 'SYNTH-INVOICE', amount: -12.34, quantityEvidence: { quantity: 0, unitPrice: null, billed: '-1234' } }] }],
    monthly: [{ month: period, products: [{ product: 'SYNTH', income: 0, cost: -12.34, margin: null }] }],
    controls: { amountCents: '-1234', pending: true, nullable: null } };
  return copy({ report, summary: Fast.prepareFastSummary(blocks, snapshot, revision, at) });
}
const transpiled = new Map<string, string>();
function harness(production = false, productionSupported = false) {
  const env: Row = { DATABASE_URL: production ? prodDoubleUrl : doubleUrl, VERCEL_ENV: production ? 'production' : 'preview',
    VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: production ? '0' : '1',
    RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1', AREA4_OWNER_USER_ID: '3', IO_PRODUCTION_READ_ONLY: '0' };
  const statements: Array<{ sql: string; args: any[] }> = [], imports: string[] = [], calls: string[] = [];
  const state = { identityPatch: {} as Row, identityCount: 1, actorRows: [{ id: 3 }] as Row[],
    installed: true, immutable: 6, detailInstalled: true, detailTriggers: 1, revisionInstalled: true,
    revisionTriggers: GET_DEPENDENCIES.length, sourceTriggers: 4, revision: '37',
    heads: periods.map(period => ({ period, id: sourceSnapshot(period).id, version: 20, hash: 'a'.repeat(64), detailHash: 'd'.repeat(64), summaryHash: 'e'.repeat(64) })),
    context: [{ version: 2, source_hash: 'c'.repeat(64) }] as Row[], events: [{ count: '0', hash: '0'.repeat(32) }] as Row[],
    annualInvoice: [{ hash: '1'.repeat(32) }] as Row[], annualCharge: [{ hash: '2'.repeat(32) }] as Row[],
    payloadPatch: null as ((row: Row, kind: string) => Row) | null, corruptPayload: false, malformedPayload: false,
    duplicatePayload: false, missingPayload: false, candidateLimitPatch: null as number | null,
    prodSourceHash: 'b'.repeat(64), prodSourceCalls: 0, queryError: false };
  type Package = { revision: string; sourceHash: string; publicationId?: string; publicationVersion?: number; publicationHash?: string;
    completedAt: string; metadata: Row[]; payloads: Map<string, Row> };
  const packages: Package[] = [];
  const publication = { id: '00000000-0000-4000-8000-000000008888', version: 19, hash: '9'.repeat(64) };
  let inTransaction = false, readOnly = false;
  const q = async (sql: string, args: any[] = []): Promise<any[]> => {
    assert(inTransaction, 'Every SQL uses explicit RR tx'); assert(readOnly); assertBusinessBlocksSelect(sql);
    statements.push({ sql, args: copy(args) });
    if (sql.includes('current_database()')) { calls.push('identity'); return Array.from({ length: state.identityCount }, () => ({
      db: production ? 'railway' : 'io_staging_finanzas', usr: production ? 'postgres' : 'io_staging_finanzas',
      ro: 'on', isolation: 'repeatable read', replication: 'origin', ...state.identityPatch })); }
    if (sql.includes('usuarios_admin')) { calls.push('actor'); assert.match(sql, /id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1/); return copy(state.actorRows); }
    if (sql.includes('FROM pg_trigger')) {
      if (sql.includes('rentabilidad_runtime_immutable')) { calls.push('immutable');
        for (const check of [/tgenabled='A'/, /NOT tgisinternal/, /tgqual IS NULL/, /tgnargs=0/, /tgtype=31/, /tgtype=34/,
          /rentabilidad_runtime_append_only/, /rentabilidad_pr25_panel_context_append_only/, /rentabilidad_reconciliation_append_only/]) assert.match(sql, check);
        return [{ count: state.immutable }]; }
      if (sql.includes('rentabilidad_pr25_panel_context_no_mutation')) return [{ count: state.sourceTriggers }];
      if (sql.includes('rentabilidad_detail_immutable')) return [{ count: state.detailTriggers }];
      return [{ count: state.revisionTriggers }];
    }
    if (sql.includes('to_regclass')) {
      if (sql.includes('rentabilidad_runtime_presentations')) { calls.push('installed'); return [{ installed: state.installed }]; }
      if (sql.includes('rentabilidad_public_detail_reports')) return [{ installed: state.detailInstalled }];
      return [{ installed: state.revisionInstalled }];
    }
    if (sql.includes('CROSS JOIN LATERAL') && sql.includes('rentabilidad_production_fast_revisions')) return [{ revision: state.revision, ...publication }];
    if (sql.includes('rentabilidad_get_revisions') && !sql.includes(TABLE)) { calls.push('current-revision'); return [{ revision: state.revision }]; }
    if (sql.includes('rentabilidad_production_fast_revisions') && !sql.includes(TABLE)) { calls.push('current-revision'); return [{ revision: state.revision }]; }
    if (sql.includes('unnest($1::text[])')) { calls.push('current-heads'); if (state.queryError) throw Error('SYNTH_SQL_FAILURE'); return copy(state.heads); }
    if (sql.includes('FROM rentabilidad_pr25_panel_context')) return copy(state.context);
    if (sql.includes('FROM rentabilidad_reconciliation_events')) return copy(state.events);
    if (sql.includes('FROM facturas_recibidas')) return copy(state.annualInvoice);
    if (sql.includes('FROM movimientos_bancarios')) return copy(state.annualCharge);
    if (sql.includes('GROUP BY r.revision,source_hash')) {
      calls.push('packages'); assert.match(sql, /HAVING count\(\*\)=12 AND count\(DISTINCT period\)=12/);
      assert.match(sql, /ORDER BY r\.revision DESC,max\(prepared_at\) DESC,source_hash DESC/); assert.match(sql, /LIMIT 25 OFFSET \d+/);
      assert.equal(args[0], production ? PROD_SCOPE : Runtime.RUNTIME_PRESENTATION_SCOPE);
      assert.equal(args[1], production ? PROD_SCHEMA : Runtime.RUNTIME_PRESENTATION_SCHEMA);
      assert.deepEqual(copy(args[2]), periods); assert.equal(args[3], state.revision);
      const offset = Number(sql.match(/OFFSET (\d+)/)![1]);
      return packages.filter(p => p.payloads.size === 12 && BigInt(p.revision) <= BigInt(state.revision))
        .sort((a, b) => Number(BigInt(b.revision) - BigInt(a.revision)) || b.completedAt.localeCompare(a.completedAt) || b.sourceHash.localeCompare(a.sourceHash))
        .slice(offset, offset + 25).map(({ metadata: _, payloads: __, ...p }) => copy(p));
    }
    if (sql.includes('FROM public.rentabilidad_runtime_presentations r')) {
      calls.push('metadata');
      assert.match(sql, /v\.revision=r\.revision AND v\.graph=\$12/);
      assert.doesNotMatch(sql, /ORDER BY.*version DESC|CROSS JOIN LATERAL|SELECT .*d\.payload::text|SELECT .*r\.report::text|SELECT .*r\.summary::text/);
      if (production) {
        assert.match(sql, /p\.id=r\.publication_id AND p\.version=r\.publication_version AND p\.manifest_hash=r\.publication_hash/);
        assert.match(sql, /d\.head_id=r\.publication_id/); assert.match(sql, /f\.publication_id=r\.publication_id/);
        assert.deepEqual(copy(args.slice(12, 15)), [publication.id, publication.version, publication.hash]);
      } else { assert.match(sql, /s\.id=r\.snapshot_id::text/); assert.match(sql, /d\.head_id=r\.snapshot_id/); }
      assert.match(sql, /d\.source_pin AS "sourcePin"/); assert.match(sql, /ORDER BY r\.period LIMIT 13/);
      const allParams = [...sql.matchAll(/\$(\d+)/g)].map(m => Number(m[1]));
      assert.equal(Math.max(...allParams), args.length, 'SQL binds exactly every parameter');
      for (let i = 1; i <= args.length; i++) assert(allParams.includes(i), `No untyped placeholder gap $${i}`);
      const p = packages.find(p => p.revision === args[2] && p.sourceHash === args[3]);
      return copy(p?.metadata ?? []);
    }
    if (sql.startsWith('SELECT summary::text') || sql.startsWith('SELECT report::text')) {
      calls.push('dto'); assert.match(sql, /LIMIT 2$/); const kind = sql.startsWith('SELECT summary') ? 'summary' : 'report';
      const p = packages.find(p => p.revision === args[3] && p.sourceHash === args[4]);
      const row = p?.payloads.get(args[2]); if (!row || state.missingPayload) return [];
      let payload = copy(row[kind]); if (state.payloadPatch) payload = state.payloadPatch(payload, kind);
      const result = { payload: state.malformedPayload ? '{invalid' : JSON.stringify(payload),
        hash: state.corruptPayload ? 'f'.repeat(64) : hash(payload) };
      return state.duplicatePayload ? [result, result] : [result];
    }
    assert.fail(`Unreviewed SQL: ${sql}`);
  };
  const tx = { $queryRawUnsafe: (sql: string, ...args: any[]) => q(sql, args), $executeRawUnsafe: async (sql: string) => {
    assert(inTransaction); assert.equal(sql, 'SET TRANSACTION READ ONLY', 'NO WRITES on GET');
    assert(!readOnly); readOnly = true; calls.push('ro'); statements.push({ sql, args: [] }); return 0;
  } };
  const prisma = { $transaction: async (fn: (tx: any) => Promise<any>, options: Row) => {
    assert(!inTransaction); assert.equal(options.isolationLevel, 'RepeatableRead'); assert.equal(options.timeout, 30_000);
    assert.equal(options.maxWait, 5_000); calls.push('transaction'); inTransaction = true; readOnly = false;
    try { return await fn(tx); } finally { inTransaction = false; readOnly = false; }
  } };
  const cache = new Map<string, any>();
  const mocks = new Map<string, any>([
    ['lib/prisma', { prisma }],
    ['lib/area4/policy', { configuredArea4OwnerId }],
    ['lib/rentabilidad/types', { ...Types, sourceHash: (value: unknown) => hash(copy(value)) }],
    ['lib/rentabilidad/fast-summary', { ...Fast, validateFastSummary: (value: unknown) => Fast.validateFastSummary(copy(value)) }],
    ['lib/rentabilidad/detail-cache', Detail], ['lib/rentabilidad/bloques', { BUSINESS_BLOCKS_ENGINE }],
    ['lib/rentabilidad/bloques-reader', { assertBusinessBlocksSelect, businessBlocksStageConfigured: (e: Row = env) => businessBlocksStageConfigured({ ...e,
      DATABASE_URL: e.DATABASE_URL === doubleUrl ? stageUrl : e.DATABASE_URL }) }],
    ['lib/rentabilidad/detail-cache-production', { productionFastSummaryInstalled: async () => state.revisionInstalled && state.revisionTriggers === GET_DEPENDENCIES.length }],
    ['lib/rentabilidad/fast-summary-production', { fastSummaryProductionConfigured: (e: Row = env) => e.DATABASE_URL === prodDoubleUrl
      && e.VERCEL_ENV === 'production' && e.RENTABILIDAD_ENABLED === '1' && e.RENTABILIDAD_PRODUCTION_READ_ONLY === '1' && e.FINANCE_STAGING_SANDBOX !== '1',
      productionFastSummaryInstalled: async () => state.revisionInstalled && state.revisionTriggers === GET_DEPENDENCIES.length,
      FAST_PRODUCTION_HEAD_SQL: 'SELECT revision,id,version,hash FROM rentabilidad_production_fast_revisions CROSS JOIN LATERAL (SELECT id LIMIT 1) p LIMIT 1' }],
    ['lib/rentabilidad/production-runtime-adapter', { loadProductionRuntimeAdapter: async () => ({
      readProductionRuntimeSource: async () => { state.prodSourceCalls++; return { revision: state.revision, sourceHash: state.prodSourceHash }; },
    }) }],
  ]);
  mocks.set('lib/rentabilidad/bloques-guards', mocks.get('lib/rentabilidad/bloques-reader'));
  const allowed = new Set(['lib/rentabilidad/durable-runtime-read', 'lib/rentabilidad/derived-publication-status',
    'lib/rentabilidad/runtime-presentation', 'lib/rentabilidad/presentation', 'lib/rentabilidad/runtime-presentation-store', 'lib/rentabilidad/detail-cache-store', 'lib/rentabilidad/detail-cache-stage']);
  function load(relative: string): any {
    const absolute = path.resolve(root, relative); if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const source = fs.readFileSync(absolute, 'utf8');
    let code = transpiled.get(source); if (!code) { code = ts.transpileModule(source, { fileName: absolute,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText; transpiled.set(source, code); }
    vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, Date, process: { env },
      console: { log: () => assert.fail('Unexpected log'), warn: () => assert.fail('Unexpected log'), error: () => assert.fail('Unexpected log') },
      fetch: () => assert.fail('NETWORK_FORBIDDEN'), setTimeout: () => assert.fail('TIMER_FORBIDDEN'),
      require(name: string) { imports.push(name); if (name === 'zod') return native(name);
        const resolved = name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(absolute), name)) : null;
        assert(resolved, `External import forbidden: ${name}`); if (mocks.has(resolved)) return mocks.get(resolved);
        assert(allowed.has(resolved!), `Unreviewed import: ${name}`); return load(`${resolved}.ts`); },
    }, { filename: absolute, timeout: 10_000 }); return module.exports;
  }
  const Runtime = load('lib/rentabilidad/runtime-presentation.ts');
  if (productionSupported) {
    mocks.set('lib/rentabilidad/runtime-presentation', { ...Runtime, PRODUCTION_RUNTIME_PRESENTATION_SCHEMA: PROD_SCHEMA,
      PRODUCTION_RUNTIME_PRESENTATION_SCOPE: PROD_SCOPE, validateProductionRuntimePresentation: () => {} });
    mocks.set('lib/rentabilidad/fast-summary', { ...mocks.get('lib/rentabilidad/fast-summary'),
      FAST_PRODUCTION_PR25_SCHEMA: PROD_SUMMARY_SCHEMA, FAST_PRODUCTION_PR25_SCOPE: PROD_SUMMARY_SCOPE });
  }
  const realDetailStore = load('lib/rentabilidad/detail-cache-store.ts');
  mocks.set('lib/rentabilidad/detail-cache-store', { ...realDetailStore,
    detailCacheEnvironment: (e: Row = env) => realDetailStore.detailCacheEnvironment({ ...e,
      DATABASE_URL: e.DATABASE_URL === prodDoubleUrl ? prodUrl : e.DATABASE_URL }) });
  const reader = load('lib/rentabilidad/durable-runtime-read.ts');
  const store = load('lib/rentabilidad/runtime-presentation-store.ts');
  async function source() {
    inTransaction = true; readOnly = true;
    try { return await store.readRuntimeSource(q); } finally { inTransaction = false; readOnly = false; }
  }
  function clear() { calls.length = 0; statements.length = 0; imports.length = 0; }
  async function seed(revision = state.revision, sourceHash?: string, count = 12, completedAt = at) {
    const pin = sourceHash ?? (await source()).sourceHash;
    const p: Package = { revision, sourceHash: pin, completedAt, metadata: [], payloads: new Map(),
      ...(production ? { publicationId: publication.id, publicationVersion: publication.version, publicationHash: publication.hash } : {}) };
    for (const period of periods.slice(0, count)) {
      const dto = fixture(period, revision);
      if (production) {
        const { projectionHash: _, ...body } = dto.summary;
        const productionBody = { ...body, schema: PROD_SUMMARY_SCHEMA, scope: PROD_SUMMARY_SCOPE, graph: Fast.PRODUCTION_GET_GRAPH };
        dto.summary = { ...productionBody, projectionHash: hash(productionBody) } as any;
        (dto.report.controls as any).runtimePresentation = { schema: PROD_SCHEMA, environment: 'PRODUCTION', sourceHash: pin, revision, outputOnly: true };
      }
      p.payloads.set(period, dto);
      p.metadata.push({ period, revision, sourceHash: pin, id: sourceSnapshot(period).id, version: 20, hash: 'a'.repeat(64), actor: 3,
        runtimeSummaryHash: hash(dto.summary), runtimeReportHash: hash(dto.report), detailHash: 'd'.repeat(64), summaryHash: 'e'.repeat(64),
        sourcePin: 'c'.repeat(64), detailPayloadHash: 'd'.repeat(64), detailParityHash: 'd'.repeat(64), detailSourcePin: 'c'.repeat(64),
        detailSeal: 'b'.repeat(64), summaryProjectionHash: 'e'.repeat(64), nativeDetailValid: true, nativeSummaryValid: true, runtimeMetadataValid: true });
    }
    packages.push(p); clear(); return p;
  }
  async function metadata() {
    inTransaction = true; readOnly = true;
    try { return await reader.readDurableRuntimePackageMetadataFromTransaction(q, production ? 'PRODUCTION' : 'STAGING'); }
    finally { inTransaction = false; readOnly = false; }
  }
  return { state, env, reader, seed, packages, calls, statements, imports, clear, source, metadata, publication };
}
const TABLE = 'public.rentabilidad_runtime_presentations';
const PROD_SCHEMA = 'PR25_RUNTIME_PRESENTATION_PRODUCTION_V1';
const PROD_SCOPE = '9eba035e51ce8b85a6eeec409b2d1eeec58b1df775b1641168ac50c70ac37d66';
const PROD_SUMMARY_SCHEMA = 'io-production-fast-summary-pr25-v1';
const PROD_SUMMARY_SCOPE = 'e2e8e6aa7bbc00c61f52e1d988ea4a7b0196c08bd8eeb075103de94b1eb920b2';
const code = (expected: string, status: number) => (error: any) => error.code === expected && error.status === status;
function readOnly(h: ReturnType<typeof harness>) {
  for (const { sql } of h.statements) {
    if (sql !== 'SET TRANSACTION READ ONLY') assertBusinessBlocksSelect(sql);
    assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|TRUNCATE|COPY|CALL)\b/i);
  }
  assert(!h.imports.some(i => /reconciliation-store|annual-services-store|production-blocks-publication|red-componentes|auth|sessions/.test(i)));
}

test('current complete package: pending=false, exact financial DTO, 12 small metadata + ONE selected summary', async () => {
  const h = harness(), p = await h.seed(); const result = await h.reader.readDurableRuntimePresentation('2026-11', 'summary');
  assert.deepEqual(copy(result.payload), p.payloads.get('2026-11')!.summary);
  assert.deepEqual(copy(result.publicationStatus), { servedRevision: '37', currentRevision: '37', pending: false, sourceHash: p.sourceHash });
  assert.deepEqual(h.calls.slice(0, 5), ['transaction', 'ro', 'identity', 'actor', 'installed']);
  assert.equal(h.calls.filter(c => c === 'metadata').length, 1); assert.equal(h.calls.filter(c => c === 'dto').length, 1);
  assert(!h.statements.some(({ sql }) => sql.startsWith('SELECT report::text'))); readOnly(h);
});

test('X->Y with missing current native12 serves old exact report pending (not 503, no rebuild)', async () => {
  const h = harness(), p = await h.seed(); h.state.revision = '38'; h.state.heads = [];
  const result = await h.reader.readDurableRuntimePresentation('2026-11', 'report');
  assert.deepEqual(copy(result.payload), p.payloads.get('2026-11')!.report);
  assert.equal(result.payload.products[0].cost, -12.34); assert.equal(result.payload.products[0].margin, null);
  assert.equal(result.payload.controls.amountCents, '-1234'); assert.equal(result.payload.controls.nullable, null);
  assert.deepEqual(copy(result.publicationStatus), { servedRevision: '37', currentRevision: '38', pending: true,
    sourceHash: p.sourceHash, phase: 'CURRENT_NATIVE_BASE_PENDING' });
  assert.equal(h.calls.filter(c => c === 'dto').length, 1); readOnly(h);
});

test('complete Y is one newly served package, original Y revision and pending=false', async () => {
  const h = harness(); await h.seed(); h.state.revision = '38'; const p = await h.seed();
  const result = await h.reader.readDurableRuntimePresentation('2026-11', 'summary');
  assert.equal(result.payload.revision, '38'); assert.equal(result.publicationStatus.pending, false);
  assert.equal(result.publicationStatus.sourceHash, p.sourceHash); readOnly(h);
});

for (const [label, mutate] of [
  ['events', (h: ReturnType<typeof harness>) => { h.state.events[0].hash = 'f'.repeat(32); h.state.events[0].count = '1'; }],
  ['context', (h: ReturnType<typeof harness>) => { h.state.context[0].source_hash = 'f'.repeat(64); h.state.context[0].version++; }],
  ['annual invoice', (h: ReturnType<typeof harness>) => { h.state.annualInvoice[0].hash = 'f'.repeat(32); }],
  ['bank evidence', (h: ReturnType<typeof harness>) => { h.state.annualCharge[0].hash = 'f'.repeat(32); }],
] as const) test(`same revision ${label} changed: old pin pending, never pretend current`, async () => {
  const h = harness(), p = await h.seed(); mutate(h);
  const result = await h.reader.readDurableRuntimePresentation('2026-11', 'summary');
  assert.equal(result.payload.revision, '37'); assert.equal(result.publicationStatus.currentRevision, '37');
  assert.equal(result.publicationStatus.pending, true); assert.equal(result.publicationStatus.sourceHash, p.sourceHash);
  assert.equal(result.publicationStatus.phase, 'DERIVED_PUBLICATION_PENDING'); readOnly(h);
});

test('same revision complete republish after events becomes current without changing native revision', async () => {
  const h = harness(); await h.seed(); h.state.events[0].hash = 'f'.repeat(32); h.state.events[0].count = '1';
  const p = await h.seed('37', undefined, 12, '2026-12-14T10:00:00.000Z');
  const result = await h.reader.readDurableRuntimePresentation('2026-11', 'summary');
  assert.equal(result.publicationStatus.pending, false); assert.equal(result.publicationStatus.sourceHash, p.sourceHash); readOnly(h);
});

test('partial Y and missing-native complete Y ignored as WHOLE, never 11+1 mosaic', async () => {
  for (const completeRuntime of [false, true]) {
    const h = harness(), old = await h.seed(); h.state.revision = '38'; h.state.heads = [];
    const newer = await h.seed('38', 'f'.repeat(64), completeRuntime ? 12 : 11);
    if (completeRuntime) newer.metadata.pop();
    const result = await h.reader.readDurableRuntimeYear('2026');
    assert.equal(result.summary.revision, '37'); assert.equal(result.reports.length, 12);
    assert.deepEqual(copy(result.reports), periods.map(period => old.payloads.get(period)!.report));
    assert.equal(result.publicationStatus.pending, true); assert.equal(result.publicationStatus.sourceHash, old.sourceHash);
    assert.equal(h.calls.filter(c => c === 'packages').length, 1);
    assert.equal(h.calls.filter(c => c === 'dto').length, 13); readOnly(h);
  }
});

for (const [label, mutate] of [
  ['mixed revision', (p: Row) => { p.metadata[5].revision = '38'; }],
  ['mixed source', (p: Row) => { p.metadata[5].sourceHash = 'f'.repeat(64); }],
  ['mixed native source pin', (p: Row) => { p.metadata[5].sourcePin = 'f'.repeat(64); }],
  ['native hash mismatch', (p: Row) => { p.metadata[5].detailPayloadHash = 'f'.repeat(64); }],
  ['native summary mismatch', (p: Row) => { p.metadata[5].summaryProjectionHash = 'f'.repeat(64); }],
  ['malformed runtime hash', (p: Row) => { p.metadata[5].runtimeReportHash = 'bad'; }],
  ['native detail snapshot mismatch', (p: Row) => { p.metadata[5].nativeDetailValid = false; }],
  ['native summary snapshot mismatch', (p: Row) => { p.metadata[5].nativeSummaryValid = null; }],
  ['runtime snapshot mismatch', (p: Row) => { p.metadata[5].runtimeMetadataValid = false; }],
  ['wrong actor', (p: Row) => { p.metadata[5].actor = 2; }],
] as const) test(`complete corrupt package rejects ${label} before selected DTO, not silently older success`, async () => {
  const h = harness(), p = await h.seed(); mutate(p);
  await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'report'), code('RUNTIME_PRESENTATION_HASH_MISMATCH', 409));
  assert(!h.calls.includes('dto')); readOnly(h);
});

test('duplicate/reordered native metadata fails whole annual coverage before JSON', async () => {
  for (const change of [(p: Row) => { p.metadata[1] = p.metadata[0]; }, (p: Row) => { p.metadata.reverse(); }, (p: Row) => { p.metadata.push(p.metadata[0]); }]) {
    const h = harness(), p = await h.seed(); change(p);
    await assert.rejects(() => h.reader.readDurableRuntimeYear('2026'), code('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409)); assert(!h.calls.includes('dto'));
  }
});

test('metadata export does not read ANY DTO and returns original historical publication/heads for authorized caller tx', async () => {
  const h = harness(), p = await h.seed(); h.state.revision = '38'; h.state.heads = [];
  const result = await h.metadata(); assert.equal(result.revision, '37'); assert.equal(result.servedRevision, '37');
  assert.equal(result.currentRevision, '38'); assert.equal(result.sourceHash, p.sourceHash); assert.equal(result.heads.length, 12);
  assert.equal(result.publicationStatus.pending, true); assert(!h.calls.includes('dto')); readOnly(h);
});

test('Production metadata uses ORIGINAL revision/publication join; unsupported PR25 source stays pending, copied module is NOT imported', async () => {
  const h = harness(true), p = await h.seed('29', 'b'.repeat(64)); h.state.revision = '30'; h.state.heads = [];
  const result = await h.metadata(); assert.equal(result.servedRevision, '29'); assert.equal(result.currentRevision, '30');
  assert.equal(result.sourceHash, p.sourceHash); assert.deepEqual(copy(result.publication), h.publication);
  assert.equal(result.publicationStatus.pending, true); assert.equal(h.state.prodSourceCalls, 0);
  assert(!h.imports.includes('./runtime-presentation-production')); readOnly(h);
});

test('Production real-supported source only called after preflight12; pendingfalse and event source change pendingtrue', async () => {
  const h = harness(true, true); h.state.revision = '29'; await h.seed('29', 'b'.repeat(64));
  const first = await h.metadata(); assert.equal(first.publicationStatus.pending, false); assert.equal(h.state.prodSourceCalls, 1);
  h.state.prodSourceHash = 'f'.repeat(64); const second = await h.metadata();
  assert.equal(second.publicationStatus.pending, true); assert.equal(second.currentSourceHash, 'f'.repeat(64));
  h.state.heads = []; const third = await h.metadata(); assert.equal(third.publicationStatus.pending, true);
  assert.equal(h.state.prodSourceCalls, 2); readOnly(h);
});

test('Production exact report uses original pin even when checkout lacks Production PR25 summary types', async () => {
  const h = harness(true); h.state.revision = '29'; const p = await h.seed('29', 'b'.repeat(64));
  const dto = p.payloads.get('2026-11')!;
  dto.report.controls.runtimePresentation = { schema: PROD_SCHEMA, environment: 'PRODUCTION', sourceHash: p.sourceHash, revision: '29', outputOnly: true };
  p.metadata[10].runtimeReportHash = hash(dto.report);
  const result = await h.reader.readDurableRuntimePresentation('2026-11', 'report');
  assert.deepEqual(copy(result.payload), dto.report); assert.equal(result.publicationStatus.pending, true); readOnly(h);
});

test('Production year without exported PR25 types validates exact persisted summary plus twelve reports, no module copied import', async () => {
  const h = harness(true); h.state.revision = '29'; const p = await h.seed('29', 'b'.repeat(64));
  const result = await h.reader.readDurableRuntimeYear('2026');
  assert.deepEqual(copy(result.summary), p.payloads.get('2026-12')!.summary);
  assert.deepEqual(copy(result.reports), periods.map(period => p.payloads.get(period)!.report));
  assert.equal(result.summary.schema, PROD_SUMMARY_SCHEMA); assert.equal(result.summary.scope, PROD_SUMMARY_SCOPE);
  assert.equal(result.publicationStatus.pending, true); assert.equal(h.calls.filter(c => c === 'packages').length, 1);
  assert.equal(h.calls.filter(c => c === 'dto').length, 13); assert(!h.imports.includes('./runtime-presentation-production')); readOnly(h);
});

for (const kind of ['summary', 'report']) test(`${kind} chosen DTO canonical hash, malformed JSON, rehashed snapshot, duplicate and missing reject`, async () => {
  for (const patch of [{ corruptPayload: true }, { malformedPayload: true }]) {
    const h = harness(); await h.seed(); Object.assign(h.state, patch);
    await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', kind), code('RUNTIME_PRESENTATION_HASH_MISMATCH', 409)); readOnly(h);
  }
  for (const patch of [{ duplicatePayload: true }, { missingPayload: true }]) {
    const h = harness(); await h.seed(); Object.assign(h.state, patch);
    await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', kind), code('RUNTIME_PRESENTATION_MISSING', 503)); readOnly(h);
  }
  const h = harness(), p = await h.seed(); const dto = p.payloads.get('2026-11')!;
  dto[kind].snapshot.version++;
  if (kind === 'summary') { const { projectionHash: _, ...body } = dto.summary; dto.summary.projectionHash = hash(body); }
  p.metadata[10][kind === 'summary' ? 'runtimeSummaryHash' : 'runtimeReportHash'] = hash(dto[kind]);
  await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', kind), code('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409)); readOnly(h);
});

test('identity negative db/user/RW/isolation/replication and zero/multiple rows stops BEFORE actor/data', async () => {
  for (const identityPatch of [{ db: 'railway' }, { usr: 'postgres' }, { ro: 'off' }, { isolation: 'read committed' }, { replication: 'replica' }]) {
    const h = harness(); h.state.identityPatch = identityPatch;
    await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'summary'), code('RENTABILIDAD_STAGING_REQUIRED', 404));
    assert.deepEqual(h.calls, ['transaction', 'ro', 'identity']); readOnly(h);
  }
  for (const identityCount of [0, 2]) {
    const h = harness(); h.state.identityCount = identityCount;
    await assert.rejects(() => h.metadata(), code('RENTABILIDAD_STAGING_REQUIRED', 404)); assert(!h.calls.includes('actor'));
  }
});

test('active exact actor3 and owner configuration required before table/source reads, no sessions/user mutation', async () => {
  for (const actorRows of [[], [{ id: 2 }], [{ id: 3 }, { id: 3 }]]) {
    const h = harness(); h.state.actorRows = actorRows;
    await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'report'), code('RENTABILIDAD_SUPERADMIN_REQUIRED', 403));
    assert(!h.calls.includes('installed')); readOnly(h);
  }
  const h = harness(); h.env.AREA4_OWNER_USER_ID = '2';
  await assert.rejects(() => h.metadata(), code('RENTABILIDAD_SUPERADMIN_REQUIRED', 403)); assert(!h.calls.includes('actor'));
});

for (const kind of ['summary', 'report'] as const) test(`staging web canonical singleton owner serves exact ${kind} without explicit owner env`, async () => {
  const h = harness(), p = await h.seed(); delete h.env.AREA4_OWNER_USER_ID;
  h.env.IMPERSONATION_ALLOWED_ACTOR_IDS = '3';
  const result = await h.reader.readDurableRuntimePresentation('2026-11', kind);
  assert.deepEqual(copy(result.payload), p.payloads.get('2026-11')![kind]);
  assert.equal(result.publicationStatus.pending, false); readOnly(h);
});

test('staging reconciliation metadata uses the same canonical owner as the web proxy', async () => {
  const h = harness(); await h.seed(); delete h.env.AREA4_OWNER_USER_ID;
  h.env.IMPERSONATION_ALLOWED_ACTOR_IDS = ' 3 ';
  const result = await h.metadata(); assert.equal(result.servedRevision, '37');
  assert.equal(result.publicationStatus.pending, false); readOnly(h);
});

test('canonical owner stays fail closed for missing/ambiguous/wrong fallback and explicit wrong owner', async () => {
  for (const patch of [{}, { IMPERSONATION_ALLOWED_ACTOR_IDS: '2' }, { IMPERSONATION_ALLOWED_ACTOR_IDS: '3,2' },
    { IMPERSONATION_ALLOWED_ACTOR_IDS: '3,3' }, { IMPERSONATION_ALLOWED_ACTOR_IDS: 'invalid' },
    { AREA4_OWNER_USER_ID: '2', IMPERSONATION_ALLOWED_ACTOR_IDS: '3' }]) {
    const h = harness(); delete h.env.AREA4_OWNER_USER_ID; Object.assign(h.env, patch);
    await assert.rejects(() => h.metadata(), code('RENTABILIDAD_SUPERADMIN_REQUIRED', 403));
    assert(!h.calls.includes('actor')); assert(!h.calls.includes('installed')); readOnly(h);
  }
});

test('Production retains its exact explicit owner requirement; staging fallback does not authorize it', async () => {
  const h = harness(true); delete h.env.AREA4_OWNER_USER_ID; h.env.IMPERSONATION_ALLOWED_ACTOR_IDS = '3';
  await assert.rejects(() => h.metadata(), code('RENTABILIDAD_SUPERADMIN_REQUIRED', 403));
  assert(!h.calls.includes('actor')); readOnly(h);
});

test('guard disabled/nonstage/nonexact connection returns null BEFORE Prisma import; invalid input no SQL', async () => {
  for (const patch of [{ RENTABILIDAD_ENABLED: '0' }, { VERCEL_ENV: 'production' }, { FINANCE_STAGING_SANDBOX: '0' },
    { VERCEL_GIT_COMMIT_REF: 'main' }, { DATABASE_URL: 'postgresql://postgres@127.0.0.1:9/railway' }, { IO_PRODUCTION_READ_ONLY: '1' }]) {
    const h = harness(); Object.assign(h.env, patch); assert.equal(await h.reader.readDurableRuntimePresentation('2026-11', 'summary'), null);
    assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
  }
  for (const input of [['2025-11', 'summary'], ['2026-13', 'report'], ['2026-11', 'payload']]) {
    const h = harness(); await assert.rejects(() => h.reader.readDurableRuntimePresentation(...input), code('INVALID_MODE', 400));
    assert(!h.imports.includes('../prisma')); assert.deepEqual(h.statements, []);
  }
  const h = harness(); await assert.rejects(() => h.reader.readDurableRuntimeYear('2025'), code('INVALID_MODE', 400)); assert.deepEqual(h.statements, []);
});

test('absent runtime returns null; installed no complete package is 503, not legacy rebuild', async () => {
  const absent = harness(); absent.state.installed = false;
  assert.equal(await absent.reader.readDurableRuntimePresentation('2026-11', 'summary'), null); assert(!absent.calls.includes('current-revision'));
  const h = harness(); await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'report'), code('RUNTIME_PRESENTATION_MISSING', 503));
  assert(!h.calls.includes('dto')); readOnly(h);
});

test('bad append-only/installation/dependency proofs fail closed, not pending old publication', async () => {
  for (const patch of [{ immutable: 5 }, { immutable: 7 }, { detailInstalled: false }, { detailTriggers: 0 },
    { revisionInstalled: false }, { revisionTriggers: GET_DEPENDENCIES.length - 1 }, { sourceTriggers: 3 }]) {
    const h = harness(); await h.seed(); Object.assign(h.state, patch);
    await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'summary'), code('RUNTIME_PRESENTATION_MISSING', 503));
    assert(!h.calls.includes('dto')); readOnly(h);
  }
  const h = harness(); await h.seed(); h.state.queryError = true;
  await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'summary'), /SYNTH_SQL_FAILURE/); assert(!h.calls.includes('dto'));
});

test('current native head duplicate/order/hash corruption is NOT suppressed as ordinary missing-current pending', async () => {
  for (const mutate of [(h: ReturnType<typeof harness>) => { h.state.heads[1] = h.state.heads[0]; },
    (h: ReturnType<typeof harness>) => { h.state.heads.reverse(); },
    (h: ReturnType<typeof harness>) => { h.state.heads[0].detailHash = 'invalid'; }]) {
    const h = harness(); await h.seed(); mutate(h);
    await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'summary'), code('RUNTIME_PRESENTATION_HEAD_MISMATCH', 409));
    assert(!h.calls.includes('packages')); assert(!h.calls.includes('dto')); readOnly(h);
  }
});

test('candidate pagination is package-based and complete scan never caps to latest25', async () => {
  const h = harness(), old = await h.seed(); h.state.revision = '80'; h.state.heads = [];
  for (let i = 38; i < 68; i++) { const p = await h.seed(String(i), hash({ synth: i })); p.metadata.pop(); }
  const result = await h.reader.readDurableRuntimePresentation('2026-11', 'summary');
  assert.equal(result.publicationStatus.sourceHash, old.sourceHash); assert.equal(h.calls.filter(c => c === 'packages').length, 2);
  assert(h.statements.some(({ sql }) => /LIMIT 25 OFFSET 25/.test(sql))); readOnly(h);
});
