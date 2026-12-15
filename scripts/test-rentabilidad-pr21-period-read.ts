import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { RentabilidadError, sourceHash } from '../lib/rentabilidad/types';
import { FAST_HEAD_SQL, GET_DEPENDENCIES } from '../lib/rentabilidad/detail-cache-stage';
import type { DerivedPublicationStatus } from '../lib/rentabilidad/derived-publication-status';

// Synthetic inputs only: no dotenv, live Prisma, external HTTP, physical cache,
// users, financial engines or environment mutation. All local loads are closed.
const root = path.resolve(__dirname, '..');
const native = createRequire(path.join(root, 'package.json'));
const plain = (v: any) => JSON.parse(JSON.stringify(v));
const ENGINE = '2026-12-06.pr21-synthetic';
const env = { RENTABILIDAD_ENABLED: '1', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview',
  DATABASE_URL: 'postgresql://io_staging_finanzas@staging.invalid/io_staging_finanzas' };
const head = { revision: '12', id: '00000000-0000-4000-8000-000000000001', version: 2, hash: 'a'.repeat(64) };
const months = (count = 11, year = '2026') => Array.from({ length: count }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
const readFile = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const typedError = (code: string, status = 503) => (e: unknown) => e instanceof RentabilidadError && e.code === code && e.status === status;
// Read the accepted SQL as text only; never import the Production graph/engine.
const PRODUCTION_HEAD_SQL = readFile('lib/rentabilidad/detail-cache-production.ts')
  .match(/export const FAST_PRODUCTION_HEAD_SQL=`([^`]+)`;/)![1];
const productionEnv = { RENTABILIDAD_ENABLED: '1', VERCEL_ENV: 'production', RENTABILIDAD_PRODUCTION_READ_ONLY: '1',
  DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway' };
const isBatchHead = (sql: string) => sql.includes('FROM unnest($1::text[]) AS requested(period)');
const isBatchPayload = (sql: string) => sql.startsWith('SELECT d.period,d.payload::text AS payload_text');
const forbiddenLoads: string[] = [];
test.afterEach(() => { assert.deepEqual(forbiddenLoads.splice(0), [], 'No forbidden import may be hidden by a sanitized MISS'); });
const commonMocks = () => ({
  './types': { RentabilidadError, sourceHash: (v: any) => sourceHash(plain(v)) },
  './bloques': { BUSINESS_BLOCKS_ENGINE: ENGINE },
  './bloques-reader': { businessBlocksStageConfigured: (e: any) => e.RENTABILIDAD_ENABLED === '1' && e.FINANCE_STAGING_SANDBOX === '1' && e.VERCEL_ENV === 'preview' },
  './detail-cache-stage': { GET_DEPENDENCIES, FAST_HEAD_SQL },
  './fast-summary': { GET_GRAPH: 'stage-test', PRODUCTION_GET_GRAPH: 'production-test' },
});
function loader(mocks: Record<string, any>, environment: Record<string, string> = env) {
  const allowed = new Set(['lib/rentabilidad/detail-cache-store.ts', 'lib/rentabilidad/detail-cache.ts',
    'lib/rentabilidad/presentation.ts', 'lib/rentabilidad/published-period-read.ts']);
  const cache = new Map<string, any>();
  const imports: string[] = [];
  function load(file: string): any {
    const relative = path.relative(root, path.resolve(root, file));
    if (!allowed.has(relative)) forbiddenLoads.push(relative);
    assert.ok(allowed.has(relative), `Unmocked/forbidden local import ${relative}`);
    if (cache.has(relative)) return cache.get(relative).exports;
    const module = { exports: {} as any }; cache.set(relative, module);
    const code = ts.transpileModule(readFile(relative), { fileName: relative,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, console, process: { env: environment },
      fetch() { throw Error('HTTP_FORBIDDEN'); },
      require(name: string) {
        imports.push(name);
        if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
        if (name.startsWith('.')) return load(path.relative(root, path.resolve(root, path.dirname(relative), name)) + '.ts');
        if (name !== 'zod') forbiddenLoads.push(name);
        assert.equal(name, 'zod', `Unmocked/forbidden dependency ${name}`);
        return native(name);
      } }, { filename: relative });
    return module.exports;
  }
  return { load, imports };
}
function report(period: string) {
  return { period, mode: 'real', generatedAt: '2026-12-06T14:00:00.000Z',
    summary: { month: { income: -12.34, cost: null, margin: null }, ytd: { income: 1.234567 } },
    products: [{ product: 'Zoom', income: -12.34, cost: null }], monthly: [], clients: [], comparison: [], alerts: [],
    rules: [], externalCosts: [], notices: ['Pending is not zero'], snapshots: [] };
}
function storeHarness(environment: 'STAGING' | 'PRODUCTION' = 'STAGING') {
  const statements: { sql: string; args: any[] }[] = [];
  const rows = new Map<string, any>();
  const heads = new Map<string, any>();
  let transactions = 0, installed = true, identityValid = true, mutateInput: (() => void) | undefined;
  let productionHead: any = plain(head), productionInstalled = 0, matrixReads=0, projectedPeriods:string[]=[];
  let transformHeads = (rows: any[]) => rows, transformPayloads = (rows: any[]) => rows;
  const tx = {
    async $executeRawUnsafe(sql: string) { statements.push({ sql, args: [] }); assert.equal(sql, 'SET TRANSACTION READ ONLY'); return 0; },
    async $queryRawUnsafe(sql: string, ...args: any[]) {
      statements.push({ sql, args });
      assert.match(sql.trim(), /^SELECT\b/i); assert.match(sql, /\bLIMIT\s+\d+\s*$/i);
      assert.doesNotMatch(sql, /SELECT\s+\*|row_to_json|\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|COPY|FOR\s+UPDATE|pg_advisory)\b/i);
      if (sql.includes('current_database()')) return [{ db: identityValid ? environment === 'PRODUCTION' ? 'railway' : 'io_staging_finanzas' : 'wrong',
        usr: environment === 'PRODUCTION' ? 'postgres' : 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read', replication: 'origin' }];
      if (sql.includes('count(t.oid)')) return [{ count: sql.includes('rentabilidad_detail_immutable') ? 1 : GET_DEPENDENCIES.length }];
      if (sql.includes('to_regclass')) return [{ installed }];
      if (isBatchHead(sql)) {
        assert.equal(environment, 'STAGING'); assert.equal(args.length, 2); assert.equal(args[1], 'stage-test');
        assert.ok(Array.isArray(args[0]) && args[0].length >= 1 && args[0].length <= 12);
        assert.match(sql, /SELECT requested\.period,r\.revision::text AS revision,s\.id,s\.version,s\.source_hash AS hash/);
        assert.match(sql, /SELECT revision FROM rentabilidad_get_revisions WHERE graph=\$2 ORDER BY revision DESC LIMIT 1/);
        assert.match(sql, /SELECT id,version,source_hash FROM rentabilidad_snapshots WHERE month=requested\.period\s+ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1/);
        assert.match(sql, /ORDER BY requested\.period LIMIT 12$/); assert.doesNotMatch(sql, /payload/);
        return transformHeads(args[0].flatMap((period: string) => heads.has(period) ? [{ period, ...plain(heads.get(period)) }] : []));
      }
      if (sql === PRODUCTION_HEAD_SQL) {
        assert.equal(environment, 'PRODUCTION'); assert.deepEqual(plain(args), ['production-test']);
        return productionHead ? [plain(productionHead)] : [];
      }
      if (isBatchPayload(sql)) {
        assert.equal(args.length, 7); assert.equal(args[0], environment); assert.equal(args[1], validators.detailCacheScope(environment));
        assert.match(args[2], /^[1-9]\d*$/); assert.equal(args[4], ENGINE);
        assert.equal(args[5], validators.DETAIL_CACHE_SCHEMA); assert.equal(args[6], validators.DETAIL_CACHE_CONVERSION);
        assert.match(sql, /FROM public\.rentabilidad_public_detail_reports d JOIN jsonb_to_recordset\(\$4::jsonb\) AS h\(period text,id uuid,version int,hash text\)/);
        assert.match(sql, /ON d\.period=h\.period AND d\.head_id=h\.id AND d\.head_version=h\.version AND d\.head_hash=h\.hash/);
        assert.match(sql, /WHERE d\.environment=\$1 AND d\.scope_hash=\$2 AND d\.revision=\$3::bigint AND d\.mode='real'/);
        assert.match(sql, /AND d\.engine=\$5 AND d\.schema_version=\$6 AND d\.conversion_version=\$7 ORDER BY d\.period LIMIT 12$/);
        const bound = JSON.parse(args[3]); assert.ok(bound.length >= 1 && bound.length <= 12);
        assert.equal(new Set(bound.map((h: any) => h.period)).size, bound.length);
        for (const h of bound) {
          assert.deepEqual(Object.keys(h).sort(), ['hash', 'id', 'period', 'version']);
          const expected = environment === 'PRODUCTION' ? productionHead : heads.get(h.period);
          assert.deepEqual({ id: h.id, version: h.version, hash: h.hash }, { id: expected.id, version: expected.version, hash: expected.hash });
        }
        return transformPayloads(bound.flatMap(({ period }: any) => {
          const r = rows.get(period);
          return r ? [{ period, payload_text: JSON.stringify(r.payload), hash: r.hash, pin: r.pin }] : [];
        }).sort((a: any, b: any) => a.period.localeCompare(b.period)));
      }
      throw Error(`UNEXPECTED_SQL ${sql}`);
    },
  };
  const mocks = { ...commonMocks(), './red-componentes-production':{readProductionRedComponentesVersions:async()=>{matrixReads++;return [{version:1,hash:'d'.repeat(64)}];}},
    './red-componentes-production-projection':{projectProductionRedComponentesFromTransaction:async(received:any,report:any,context:any,versions:any[])=>{
      assert.equal(received,tx);assert.equal(versions.length,1);assert.equal(context.mode,'real');assert.equal(context.head.revision,'12');
      projectedPeriods.push(context.period);return {report};
    }}, './detail-cache-production': { FAST_PRODUCTION_HEAD_SQL: PRODUCTION_HEAD_SQL,
    async productionFastSummaryInstalled(received: any) { assert.equal(received, tx); productionInstalled++; return installed; } },
    '../prisma': { prisma: { async $transaction(fn: any, options: any) {
    transactions++; assert.equal(options.isolationLevel, 'RepeatableRead'); assert.equal(options.timeout, 30_000);
    assert.equal(options.maxWait, 10_000);
    mutateInput?.(); return fn(tx);
  } } } };
  const isolated = loader(mocks, environment === 'PRODUCTION' ? productionEnv : env), store = isolated.load('lib/rentabilidad/detail-cache-store.ts');
  const validators = isolated.load('lib/rentabilidad/detail-cache.ts');
  function put(period: string, pin = 'b'.repeat(64)) {
    const selectedHead = heads.get(period) ?? head;
    const payload = validators.sealDetailReport(report(period), { environment, mode: 'real', period,
      head: selectedHead, sourcePin: pin, preparedAt: '2026-12-06T14:00:00.000Z' });
    rows.set(period, { payload, hash: payload.reportHash, pin }); heads.set(period, plain(selectedHead)); return payload;
  }
  for (const period of months(12)) put(period);
  return { store, rows, heads, statements, put, imports: isolated.imports,
    get matrixReads(){return matrixReads;},get projectedPeriods(){return projectedPeriods;},get productionInstalled() { return productionInstalled; }, set productionHead(v: any) { productionHead = v; },
    set transformHeads(v: (rows: any[]) => any[]) { transformHeads = v; },
    set transformPayloads(v: (rows: any[]) => any[]) { transformPayloads = v; },
    get transactions() { return transactions; }, set installed(v: boolean) { installed = v; },
    set identityValid(v: boolean) { identityValid = v; }, set mutateInput(v: () => void) { mutateInput = v; } };
}
function summaryFixture(year = '2026') {
  return { period: `${year}-12`, revision: '12', selected: { month: `${year}-12`, periodState: { state: 'ABIERTO' } },
    ytd: { closedThrough: `${year}-11`, excludedOpenMonths: [`${year}-12`], periodState: { state: 'ACUMULADO_CERRADO' } } };
}
type SyntheticReport = ReturnType<typeof report>;
type SyntheticModelInput = { year: string; summary: unknown; reports: SyntheticReport[] };
type PinQuery = { strings: string[]; values: unknown[] };
function periodHarness(year = '2026') {
  let allowed = true, deniedStatus = 403, data: unknown = summaryFixture(year);
  let environment: 'STAGING' | 'PRODUCTION' | null = 'PRODUCTION';
  let error: unknown, detailError: unknown, builderError: unknown, productionEnabled = true;
  let runtimeEnabled = false, runtimeError: unknown, runtimeSummary = (value: unknown, _read: number) => value;
  let runtimeReport = (period: string): unknown => report(period), runtimeSummaryReads = 0, pins = 0;
  let runtimePin = (_read: number) => 'a'.repeat(64);
  let publicationStatus: DerivedPublicationStatus = { servedRevision: '12', currentRevision: '12', sourceHash: 'a'.repeat(64), pending: false };
  let durableReports = months(12).map(report);
  const calls: string[] = [], detailArgs: [string[], string][] = [], built: SyntheticModelInput[] = [], packageArgs: string[] = [];
  const forbidden = () => { forbiddenLoads.push('UNEXPECTED_RUNTIME_BRANCH'); throw Error('UNEXPECTED_RUNTIME_BRANCH'); };
  const assertLegacy = () => { if (year === '2026') forbidden(); };
  const pinSql = 'SELECT source_hash FROM synthetic_runtime_source WHERE year=$1 LIMIT 1';
  const isolated = loader({
    ...commonMocks(),
    '@prisma/client': { Prisma: { sql(strings: TemplateStringsArray, ...values: unknown[]) {
      assertLegacy(); assert.equal(runtimeEnabled, true); assert.deepEqual(plain(strings), [pinSql.split('$1')[0], pinSql.split('$1')[1]]);
      assert.deepEqual(plain(values), [year]); return { strings: plain(strings), values: plain(values) };
    } } },
    './auth': { async requireRentabilidadAdmin() { calls.push('acl'); return allowed ? { userId: 3, session: { user: { id: '3' } } } : { error: { status: deniedStatus } }; } },
    './detail-cache-store': { detailCacheEnvironment() { calls.push('environment'); return environment; },
      async readPublishedDetailReports(periods: string[], revision: string) {
        assertLegacy(); assert.equal(runtimeEnabled, false);
        calls.push('details'); detailArgs.push([plain(periods), revision]); if (detailError) throw detailError;
        return periods.map(report);
      } },
    // Only the two released exports, exact 2026 arguments and live permission.
    // No SQL/Prisma graph is loaded; malformed-package cases are typed failures
    // returned by this boundary, not validation fabricated inside the consumer.
    './durable-runtime-read': {
      async readDurableRuntimePresentation(period: string, kind: string) {
        assert.equal(year, '2026'); assert.equal(allowed, true); assert.ok(environment);
        assert.equal(period, '2026-12'); assert.equal(kind, 'summary');
        calls.push(`durable-${kind}:${period}`);
        if (error) throw error;
        return productionEnabled && data !== null ? { payload: data, publicationStatus } : null;
      },
      async readDurableRuntimeYear(requestedYear: string) {
        assert.equal(year, '2026'); assert.equal(allowed, true); assert.ok(environment);
        assert.equal(requestedYear, '2026'); calls.push(`durable-year:${requestedYear}`); packageArgs.push(requestedYear);
        if (error) throw error;
        if (detailError) throw detailError;
        return productionEnabled && data !== null ? { summary: data, reports: durableReports, publicationStatus } : null;
      },
    },
    './runtime-presentation-production': {
      productionRuntimePresentationConfigured() { assertLegacy(); return runtimeEnabled; },
      async readProductionRuntimePresentation(period: string, kind: string) {
        assertLegacy(); assert.equal(runtimeEnabled, true); assert.equal(environment, 'PRODUCTION');
        assert.ok(['summary', 'report'].includes(kind)); calls.push(`runtime-${kind}:${period}`);
        if (runtimeError) throw runtimeError;
        if (kind === 'summary') { assert.equal(period, `${year}-12`); return runtimeSummary(data, ++runtimeSummaryReads); }
        assert.ok(months(12, year).includes(period)); return runtimeReport(period);
      },
      async readProductionRuntimeSource(q: (sql: string, args: string[]) => Promise<{ sourceHash: string }[]>) {
        assertLegacy(); assert.equal(runtimeEnabled, true); const rows = await q(pinSql, [year]);
        assert.equal(rows.length, 1); return { sourceHash: rows[0].sourceHash };
      },
    },
    './private-read': {
      assertPrivateSelect(sql: string) { assertLegacy(); assert.equal(sql, pinSql); },
      async withPrivateRentabilidadRead(actorId: number, callback: (tx: { $queryRaw(query: PinQuery): Promise<{ sourceHash: string }[]> }) => Promise<string>) {
        assertLegacy(); assert.equal(runtimeEnabled, true); assert.equal(allowed, true); assert.equal(actorId, 3);
        calls.push(`pin:${++pins}`);
        return callback({ async $queryRaw(query: PinQuery) {
          assert.deepEqual(plain(query), { strings: [pinSql.split('$1')[0], pinSql.split('$1')[1]], values: [year] });
          return [{ sourceHash: runtimePin(pins) }];
        } });
      },
    },
    './runtime-presentation-store': { async readRuntimePresentation(period: string, kind: string) {
      assertLegacy(); assert.equal(runtimeEnabled, false); assert.equal(environment, 'STAGING');
      assert.equal(period, `${year}-12`); assert.equal(kind, 'summary'); return null;
    } },
    './reconciliation-report': { readReconciliationReports: forbidden },
    './annual-services-store': { readAnnualServicesReports: forbidden },
    './fast-summary-store': { async readFastSummary(period: string) {
      assertLegacy(); assert.equal(environment, 'STAGING'); assert.equal(period, `${year}-12`);
      calls.push(`stage:${period}`); if (error) throw error; return data;
    } },
    './fast-summary-production': { async readProductionFastSummary(period: string) {
      assertLegacy(); assert.equal(runtimeEnabled, false); assert.equal(environment, 'PRODUCTION'); assert.equal(period, `${year}-12`);
      calls.push(`production:${period}`); if (error) throw error; return productionEnabled ? data : null;
    } },
    '../../app/admin/rentabilidad/published-period-model': { buildPublishedPeriodModel(input: SyntheticModelInput) {
      assert.deepEqual(Object.keys(input).sort(), ['reports', 'summary', 'year']);
      calls.push('builder'); built.push(input); if (builderError) throw builderError; return { year: input.year, syntheticOnly: true };
    } },
  }, productionEnv);
  const reader = isolated.load('lib/rentabilidad/published-period-read.ts');
  return { reader, calls, detailArgs, built, packageArgs, imports: isolated.imports,
    set allowed(v: boolean) { allowed = v; }, set deniedStatus(v: number) { deniedStatus = v; },
    set data(v: unknown) { data = v; }, set environment(v: typeof environment) { environment = v; },
    set error(v: unknown) { error = v; }, set detailError(v: unknown) { detailError = v; },
    set builderError(v: unknown) { builderError = v; },
    set publicationStatus(v: DerivedPublicationStatus) { publicationStatus = v; }, set durableReports(v: SyntheticReport[]) { durableReports = v; },
    set productionEnabled(v: boolean) { productionEnabled = v; },
    set runtimeEnabled(v: boolean) { runtimeEnabled = v; }, set runtimeError(v: unknown) { runtimeError = v; },
    set runtimeSummary(v: typeof runtimeSummary) { runtimeSummary = v; }, set runtimeReport(v: typeof runtimeReport) { runtimeReport = v; },
    set runtimePin(v: typeof runtimePin) { runtimePin = v; }, get pins() { return pins; } };
}

test('detail HIT: one RR/RO transaction, exact closed months/revision, sealed public real rows, detached reports', async () => {
  const h = storeHarness(); const result = await h.store.readPublishedDetailReports(months(), '12');
  assert.equal(h.transactions, 1); assert.deepEqual(plain(result.map((r: any) => r.period)), months());
  assert.equal(h.statements.filter(s => isBatchPayload(s.sql)).length, 1);
  assert.equal(h.statements.filter(s => isBatchHead(s.sql)).length, 1);
  assert.equal(h.statements.filter(s => s.sql === FAST_HEAD_SQL).length, 0);
  assert.deepEqual(plain(h.statements.find(s => isBatchHead(s.sql))!.args), [months(), 'stage-test']);
  assert.deepEqual(JSON.parse(h.statements.find(s => isBatchPayload(s.sql))!.args[3]), months().map(period => ({
    period, id: head.id, version: head.version, hash: head.hash,
  })));
  assert.equal(h.statements[0].sql, 'SET TRANSACTION READ ONLY');
  assert.equal(result[0].summary.month.income, -12.34); assert.equal(result[0].summary.month.cost, null);
  result[0].summary.month.income = 999;
  assert.equal((await h.store.readPublishedDetailReports(['2026-01'], '12'))[0].summary.month.income, -12.34);
  assert.ok(!h.imports.some(s => /production|report$|auth|prisma$/.test(s) && s !== '../prisma'));
});

test('detail input: at most twelve contiguous unique same-year months, valid revision, no transaction on bad input', async () => {
  const h = storeHarness();
  for (const p of [[], months(13), ['2026-01', '2026-03'], ['2026-02', '2026-01'], ['2026-01', '2026-01'],
    ['2026-12', '2027-01'], ['2026-00'], ['2026-13'], ['2026-01\n'], [null], new Array(2), null]) {
    await assert.rejects(() => h.store.readPublishedDetailReports(p, '12'), typedError('PUBLISHED_PERIOD_DETAIL_INPUT_INVALID', 400));
  }
  for (const revision of ['', '0', '012', '12\n', 12, null]) await assert.rejects(() => h.store.readPublishedDetailReports(['2026-01'], revision), typedError('PUBLISHED_PERIOD_DETAIL_INPUT_INVALID', 400));
  assert.equal(h.transactions, 0);
  assert.equal((await h.store.readPublishedDetailReports(months(12), '12')).length, 12);
  assert.equal((await h.store.readPublishedDetailReports(['2026-02', '2026-03'], '12')).length, 2);
});

test('detail snapshots mutable caller array before asynchronous connection', async () => {
  const h = storeHarness(), input = ['2026-01', '2026-02'];
  h.mutateInput = () => { input[1] = '2026-12'; };
  assert.deepEqual(plain((await h.store.readPublishedDetailReports(input, '12')).map((r: any) => r.period)), ['2026-01', '2026-02']);
});

test('detail batch binds each exact head once and restores requested order, independent of returned row order', async () => {
  const h = storeHarness();
  h.heads.set('2026-02', { ...head, id: '00000000-0000-4000-8000-000000000002', version: 8, hash: 'd'.repeat(64) });
  h.put('2026-02'); h.transformHeads = rows => rows.reverse(); h.transformPayloads = rows => rows.reverse();
  const result = await h.store.readPublishedDetailReports(months(3), '12');
  assert.deepEqual(plain(result.map((r: any) => r.period)), months(3));
  const bound = JSON.parse(h.statements.find(s => isBatchPayload(s.sql))!.args[3]);
  assert.deepEqual(bound[1], { period: '2026-02', id: h.heads.get('2026-02').id, version: 8, hash: 'd'.repeat(64) });
  assert.equal(h.statements.filter(s => isBatchHead(s.sql) || isBatchPayload(s.sql)).length, 2);
});

test('detail batch requires the exact head period set and validates every head before any payload SELECT', async () => {
  for (const kind of ['missing', 'duplicate', 'foreign', 'extra', 'uuid', 'version', 'hash', 'revision', 'private']) {
    const h = storeHarness();
    h.transformHeads = rows => {
      if (kind === 'missing') return rows.slice(1);
      if (kind === 'duplicate') return [rows[0], rows[0], rows[2]];
      if (kind === 'foreign') rows[1].period = '2026-12';
      if (kind === 'extra') return [...rows, { ...rows[0], period: '2026-12' }];
      if (kind === 'uuid') rows[1].id = 'not-a-uuid';
      if (kind === 'version') rows[1].version = 0;
      if (kind === 'hash') rows[1].hash = 'invalid';
      if (kind === 'revision') rows[1].revision = '012';
      if (kind === 'private') rows[1].privateData = 'PRIVATE';
      return rows;
    };
    await assert.rejects(() => h.store.readPublishedDetailReports(months(3), '12'), typedError('PUBLISHED_PERIOD_DETAIL_MISS'));
    assert.equal(h.statements.filter(s => isBatchHead(s.sql)).length, 1);
    assert.equal(h.statements.filter(s => isBatchPayload(s.sql)).length, 0);
  }
});

test('detail batch rejects missing/duplicate/foreign payload periods, invalid JSON and non-text transport atomically', async () => {
  for (const kind of ['missing', 'duplicate', 'foreign', 'extra', 'json', 'object', 'null', 'reassigned']) {
    const h = storeHarness();
    h.transformPayloads = rows => {
      if (kind === 'missing') return rows.slice(1);
      if (kind === 'duplicate') return [rows[0], rows[0], rows[2]];
      if (kind === 'foreign') rows[1].period = '2026-12';
      if (kind === 'extra') return [...rows, rows[0]];
      if (kind === 'json') rows[1].payload_text = '{PRIVATE_INVALID_JSON';
      if (kind === 'object') rows[1].payload_text = JSON.parse(rows[1].payload_text);
      if (kind === 'null') rows[1].payload_text = null;
      if (kind === 'reassigned') [rows[0].payload_text, rows[1].payload_text] = [rows[1].payload_text, rows[0].payload_text];
      return rows;
    };
    await assert.rejects(() => h.store.readPublishedDetailReports(months(3), '12'), typedError('PUBLISHED_PERIOD_DETAIL_MISS'));
    assert.equal(h.transactions, 1);
    assert.equal(h.statements.filter(s => isBatchPayload(s.sql)).length, 1);
  }
});

test('Production detail HIT reads its global head once with graph only and clones it for one bounded payload batch', async () => {
  const h = storeHarness('PRODUCTION');
  const result = await h.store.readPublishedDetailReports(months(), '12');
  assert.deepEqual(plain(result.map((r: any) => r.period)), months());
  assert.equal(h.transactions, 1); assert.equal(h.productionInstalled, 1);
  assert.equal(h.statements.filter(s => s.sql === PRODUCTION_HEAD_SQL).length, 1);
  assert.equal(h.statements.filter(s => isBatchPayload(s.sql)).length, 1);
  assert.equal(h.statements.filter(s => isBatchHead(s.sql) || s.sql === FAST_HEAD_SQL).length, 0);
  assert.deepEqual(plain(h.statements.find(s => s.sql === PRODUCTION_HEAD_SQL)!.args), ['production-test']);
  assert.equal(h.statements[0].sql, 'SET TRANSACTION READ ONLY');
  assert.ok(!h.imports.some(s => /report$|production-publication-read|bloques-reader$/.test(s) && s !== './bloques-reader'));
});

test('Production detail fails closed on absent/invalid/global racing head before payload, and rejects non-2026', async () => {
  for (const kind of ['missing', 'invalid', 'race', 'identity', 'installation']) {
    const h = storeHarness('PRODUCTION');
    if (kind === 'missing') h.productionHead = null;
    if (kind === 'invalid') h.productionHead = { ...head, hash: 'PRIVATE_INVALID_HEAD' };
    if (kind === 'race') h.productionHead = { ...head, revision: '13' };
    if (kind === 'identity') h.identityValid = false;
    if (kind === 'installation') h.installed = false;
    await assert.rejects(() => h.store.readPublishedDetailReports(months(3), '12'),
      typedError(kind === 'race' ? 'PUBLISHED_PERIOD_REVISION_MISMATCH' : 'PUBLISHED_PERIOD_DETAIL_MISS'));
    assert.equal(h.statements.filter(s => isBatchPayload(s.sql)).length, 0);
    assert.ok(h.statements.filter(s => s.sql === PRODUCTION_HEAD_SQL).length <= 1);
  }
  const h = storeHarness('PRODUCTION');
  await assert.rejects(() => h.store.readPublishedDetailReports(['2027-01'], '12'), typedError('PUBLISHED_PERIOD_DETAIL_MISS'));
  assert.equal(h.transactions, 0);
});

test('detail missing installation/head/one month is clear all-or-nothing MISS without fallback', async () => {
  for (const kind of ['installation', 'head', 'row', 'identity']) {
    const h = storeHarness();
    if (kind === 'installation') h.installed = false;
    if (kind === 'head') h.heads.delete('2026-02');
    if (kind === 'row') h.rows.delete('2026-02');
    if (kind === 'identity') h.identityValid = false;
    await assert.rejects(() => h.store.readPublishedDetailReports(months(3), '12'), typedError('PUBLISHED_PERIOD_DETAIL_MISS'));
    assert.equal(h.transactions, 1);
  }
});

test('detail revision race before or during requested months fails closed and never reads stale payload', async () => {
  for (const period of ['2026-01', '2026-02']) {
    const h = storeHarness(); h.heads.set(period, { ...head, revision: '13' });
    await assert.rejects(() => h.store.readPublishedDetailReports(months(3), '12'), typedError('PUBLISHED_PERIOD_REVISION_MISMATCH'));
    assert.equal(h.statements.filter(s => isBatchPayload(s.sql)).length, 0);
    assert.equal(h.statements.filter(s => isBatchHead(s.sql)).length, 1);
  }
});

test('detail rejects coherent-but-different source pins, column pins/hashes, seals, modes and private data', async () => {
  for (const change of ['sourcePin', 'columnPin', 'columnHash', 'seal', 'private', 'mode', 'head', 'period', 'scope']) {
    const h = storeHarness(); if (change === 'sourcePin') h.put('2026-02', 'c'.repeat(64));
    const row = h.rows.get('2026-02');
    if (change === 'columnPin') row.pin = 'c'.repeat(64);
    if (change === 'columnHash') row.hash = 'c'.repeat(64);
    if (change === 'seal') row.payload.seal = 'c'.repeat(64);
    if (change === 'private') row.payload.report.references = [{ employeeId: 'PRIVATE', salary: 9999 }];
    if (change === 'mode') row.payload.mode = 'contratado';
    if (change === 'head') row.payload.head.hash = 'c'.repeat(64);
    if (change === 'period') row.payload.report.period = '2026-03';
    if (change === 'scope') row.payload.scope = 'c'.repeat(64);
    await assert.rejects(() => h.store.readPublishedDetailReports(months(3), '12'), typedError('PUBLISHED_PERIOD_DETAIL_MISS'));
  }
});

test('published summary reads December carrier only, authenticates every HIT and preserves auth error status', async () => {
  const h = periodHarness();
  await h.reader.readPublishedPeriodSummary('2026'); await h.reader.readPublishedPeriodSummary('2026');
  assert.deepEqual(h.calls, ['acl', 'environment', 'durable-summary:2026-12', 'acl', 'environment', 'durable-summary:2026-12']);
  for (const status of [401, 403, 404]) {
    h.allowed = false; h.deniedStatus = status;
    await assert.rejects(() => h.reader.readPublishedPeriodSummary('2026'), typedError('RENTABILIDAD_ACCESS_REQUIRED', status));
  }
  assert.equal(h.calls.filter(x => x.startsWith('durable-summary:')).length, 2);
  assert.ok(!h.imports.includes('./fast-summary-store'));
  assert.ok(!h.imports.includes('./fast-summary-production')); assert.ok(h.imports.includes('./durable-runtime-read'));
  assert.ok(!h.imports.includes('./runtime-presentation-store')); assert.equal(h.pins, 0);
});

test('explicit STAGING 2026 summary is durable without fallback; other years retain accepted legacy adapter without Production reads', async () => {
  const durable = periodHarness(); durable.environment = 'STAGING';
  assert.deepEqual(plain(await durable.reader.readPublishedPeriodSummary('2026')), summaryFixture());
  durable.data = null;
  await assert.rejects(() => durable.reader.readPublishedPeriodSummary('2026'), typedError('PUBLISHED_PERIOD_SUMMARY_MISS'));
  assert.deepEqual(durable.calls, ['acl', 'environment', 'durable-summary:2026-12', 'acl', 'environment', 'durable-summary:2026-12']);
  for (const name of ['./runtime-presentation-store', './fast-summary-store', './runtime-presentation-production', './fast-summary-production']) {
    assert.ok(!durable.imports.includes(name));
  }
  const h = periodHarness('2025'); h.environment = 'STAGING';
  assert.deepEqual(plain(await h.reader.readPublishedPeriodSummary('2025')), summaryFixture('2025'));
  assert.deepEqual(h.calls, ['acl', 'environment', 'stage:2025-12']);
  assert.ok(h.imports.includes('./runtime-presentation-store')); assert.ok(h.imports.includes('./fast-summary-store'));
  assert.ok(!h.imports.includes('./fast-summary-production')); assert.equal(h.pins, 0);
  h.data = null;
  await assert.rejects(() => h.reader.readPublishedPeriodSummary('2025'), typedError('PUBLISHED_PERIOD_SUMMARY_MISS'));
  assert.deepEqual(h.calls, ['acl', 'environment', 'stage:2025-12', 'acl', 'environment', 'stage:2025-12']);
  assert.deepEqual(h.detailArgs, []); assert.deepEqual(h.built, []);
});

test('published year validator accepts only four-character 20xx; invalid input never reaches cache', async () => {
  const h = periodHarness();
  for (const year of ['1999', '2100', '2026-12', ' 2026', '2026\n', '20260', '', null, 2026]) {
    await assert.rejects(() => h.reader.readPublishedPeriodSummary(year), typedError('PUBLISHED_PERIOD_YEAR_INVALID', 400));
  }
  assert.deepEqual(h.calls, []);
});

test('published summary MISS, disabled environment, invalid seal reader errors never fall back', async () => {
  for (const kind of ['missing', 'environment', 'corrupt']) {
    const h = periodHarness(); if (kind === 'missing') h.data = null;
    if (kind === 'environment') h.environment = null;
    if (kind === 'corrupt') h.error = Error('RAW_PRIVATE_DATABASE_ERROR');
    await assert.rejects(() => h.reader.readPublishedPeriodSummary('2026'), typedError('PUBLISHED_PERIOD_SUMMARY_MISS'));
    assert.ok(!h.calls.includes('builder')); assert.ok(!h.calls.includes('details'));
  }
});

test('published summary rejects wrong year/revision/open YTD and holes, duplicates or closed-prefix exclusions', async () => {
  const patches = [
    { period: '2025-12' }, { revision: '0' }, { revision: '13\n' },
    { ytd: { closedThrough: '2025-11' } }, { ytd: { closedThrough: '2026-00' } }, { ytd: { closedThrough: undefined } },
    { ytd: { closedThrough: '2026-11\n' } }, { ytd: { periodState: { state: 'ABIERTO' } } },
    { ytd: { excludedOpenMonths: ['2026-02', '2026-12'] } }, { ytd: { excludedOpenMonths: [] } },
    { ytd: { excludedOpenMonths: ['2026-12', '2026-12'] } }, { ytd: { excludedOpenMonths: ['2025-12'] } },
    { ytd: { excludedOpenMonths: '2026-12' } }, { selected: { month: '2026-11' } },
    { selected: { periodState: { state: 'ACUMULADO_CERRADO' } } },
  ];
  for (const patch of patches) {
    const h = periodHarness(), f = summaryFixture();
    h.data = { ...f, ...patch, ytd: { ...f.ytd, ...patch.ytd }, selected: { ...f.selected, ...patch.selected } };
    await assert.rejects(() => h.reader.readPublishedPeriodSummary('2026'), typedError('PUBLISHED_PERIOD_SUMMARY_MISS'));
  }
});

test('fully closed December includes twelve months, partial closed October excludes November/December', async () => {
  const h = periodHarness(), f = summaryFixture();
  h.data = { ...f, ytd: { closedThrough: '2026-12', excludedOpenMonths: [], periodState: { state: 'CERRADO' } }, selected: { month: '2026-12', periodState: { state: 'CERRADO' } } };
  await h.reader.readPublishedPeriod('2026'); assert.deepEqual(plain(h.built[0].reports.map(r => r.period)), months(12));
  h.data = { ...f, ytd: { ...f.ytd, closedThrough: '2026-10', excludedOpenMonths: ['2026-11', '2026-12'] } };
  await h.reader.readPublishedPeriod('2026'); assert.deepEqual(plain(h.built[1].reports.map(r => r.period)), months(10));
  assert.deepEqual(h.packageArgs, ['2026', '2026']); assert.deepEqual(h.detailArgs, []); assert.equal(h.pins, 0);
});

test('published period delegates typed public reports to pure builder only after fresh ACL and one durable package; status stays separate', async () => {
  const h = periodHarness();
  const status: DerivedPublicationStatus = { servedRevision: '12', currentRevision: '13', sourceHash: 'a'.repeat(64), pending: true, phase: 'DERIVED_PUBLICATION_PENDING' };
  h.publicationStatus = status;
  const result = await h.reader.readPublishedPeriod('2026');
  assert.deepEqual(h.calls, ['acl', 'environment', 'durable-year:2026', 'builder']);
  assert.deepEqual(h.packageArgs, ['2026']); assert.deepEqual(h.detailArgs, []);
  assert.equal(h.built[0].summary, result.summary); assert.equal(h.built[0].year, '2026');
  assert.deepEqual(plain(h.built[0].reports.map(r => r.period)), months());
  assert.equal(result.publicationStatus, status); assert.deepEqual(plain(result.summary), summaryFixture());
  assert.deepEqual(Object.keys(h.built[0]).sort(), ['reports', 'summary', 'year']); assert.equal(h.pins, 0);
  h.allowed = false;
  await assert.rejects(() => h.reader.readPublishedPeriod('2026'), typedError('RENTABILIDAD_ACCESS_REQUIRED', 403));
  assert.equal(h.built.length, 1); assert.equal(h.packageArgs.length, 1); assert.equal(h.detailArgs.length, 0);
});

test('published period revision race or detail MISS never invokes builder or retries/reconstructs', async () => {
  for (const code of ['PUBLISHED_PERIOD_DETAIL_MISS', 'PUBLISHED_PERIOD_REVISION_MISMATCH']) {
    const h = periodHarness(); h.detailError = new RentabilidadError(code, 503);
    await assert.rejects(() => h.reader.readPublishedPeriod('2026'), typedError(code));
    assert.deepEqual(h.calls, ['acl', 'environment', 'durable-year:2026']);
    assert.deepEqual(h.packageArgs, ['2026']); assert.deepEqual(h.built, []); assert.deepEqual(h.detailArgs, []);
    assert.equal(h.pins, 0);
  }
});

test('Production 2026 branch uses ONLY durable reader under existing environment and ACL gates (all mocked)', async () => {
  const h = periodHarness(); h.environment = 'PRODUCTION';
  await h.reader.readPublishedPeriodSummary('2026');
  assert.deepEqual(h.calls, ['acl', 'environment', 'durable-summary:2026-12']);
  assert.ok(!h.imports.includes('./fast-summary-store'));
  assert.ok(!h.imports.includes('./fast-summary-production')); assert.ok(!h.imports.includes('./runtime-presentation-production'));
  h.productionEnabled = false;
  await assert.rejects(() => h.reader.readPublishedPeriodSummary('2026'), typedError('PUBLISHED_PERIOD_SUMMARY_MISS'));
  h.allowed = false;
  await assert.rejects(() => h.reader.readPublishedPeriodSummary('2026'), typedError('RENTABILIDAD_ACCESS_REQUIRED', 403));
  assert.equal(h.calls.filter(c => c.startsWith('durable-summary:')).length, 2);
});

test('builder incoherence becomes sanitized MISS 503 and never exposes raw reports or retries', async () => {
  const h = periodHarness(); h.builderError = Error('PUBLISHED_PERIOD_YTD_SUM_MISMATCH_PRIVATE_PAYLOAD');
  await assert.rejects(() => h.reader.readPublishedPeriod('2026'), typedError('PUBLISHED_PERIOD_MODEL_MISS'));
  assert.deepEqual(h.calls, ['acl', 'environment', 'durable-year:2026', 'builder']);
  assert.equal(h.built.length, 1); assert.deepEqual(h.packageArgs, ['2026']); assert.deepEqual(h.detailArgs, []);
});

test('configured Production summary uses durable December only and fresh ACL; MISS/corrupt runtime never falls back', async () => {
  const h = periodHarness(); h.runtimeEnabled = true;
  const status: DerivedPublicationStatus = { servedRevision: '12', currentRevision: '13', sourceHash: 'a'.repeat(64), pending: true };
  h.publicationStatus = status;
  const first = await h.reader.readPublishedPeriodSummary('2026');
  assert.deepEqual(plain(first), summaryFixture());
  const withStatus = await h.reader.readPublishedPeriodSummaryWithStatus('2026');
  assert.equal(withStatus.publicationStatus, status); assert.deepEqual(plain(withStatus.summary), summaryFixture());
  assert.deepEqual(h.calls, ['acl', 'environment', 'durable-summary:2026-12', 'acl', 'environment', 'durable-summary:2026-12']);
  h.allowed = false;
  await assert.rejects(() => h.reader.readPublishedPeriodSummary('2026'), typedError('RENTABILIDAD_ACCESS_REQUIRED', 403));
  assert.equal(h.calls.filter(c => c.startsWith('durable-')).length, 2); assert.equal(h.pins, 0);
  assert.ok(!h.imports.includes('./fast-summary-production')); assert.ok(!h.imports.includes('./fast-summary-store'));
  for (const kind of ['missing', 'corrupt', 'wrong-period', 'typed-error']) {
    const bad = periodHarness(); bad.runtimeEnabled = true;
    if (kind === 'missing') bad.data = null;
    if (kind === 'corrupt') bad.error = Error('RAW_PRIVATE_RUNTIME_ERROR');
    if (kind === 'wrong-period') bad.data = { ...summaryFixture(), period: '2026-11' };
    if (kind === 'typed-error') bad.error = new RentabilidadError('RUNTIME_PRESENTATION_HASH_MISMATCH', 409);
    await assert.rejects(() => bad.reader.readPublishedPeriodSummary('2026'),
      typedError(kind === 'typed-error' ? 'RUNTIME_PRESENTATION_HASH_MISMATCH' : 'PUBLISHED_PERIOD_SUMMARY_MISS', kind === 'typed-error' ? 409 : 503));
    assert.deepEqual(bad.calls, ['acl', 'environment', 'durable-summary:2026-12']);
    assert.deepEqual(bad.detailArgs, []); assert.deepEqual(bad.built, []);
    assert.ok(!bad.imports.includes('./fast-summary-production')); assert.ok(!bad.imports.includes('./fast-summary-store'));
    assert.ok(!bad.imports.includes('./runtime-presentation-production')); assert.ok(!bad.imports.includes('./runtime-presentation-store'));
  }
});

test('configured Production annual durable runtime uses one twelve-month package and exact closed REAL months; legacy years keep two private pins', async () => {
  for (const last of [10, 11, 12]) {
    const h = periodHarness(); h.runtimeEnabled = true;
    h.data = { ...summaryFixture(), selected: { month: '2026-12', periodState: { state: last === 12 ? 'CERRADO' : 'ABIERTO' } },
      ytd: { closedThrough: `2026-${last}`, excludedOpenMonths: months(12).slice(last), periodState: { state: last === 12 ? 'CERRADO' : 'ACUMULADO_CERRADO' } } };
    const result = await h.reader.readPublishedPeriod('2026');
    assert.deepEqual(h.calls, ['acl', 'environment', 'durable-year:2026', 'builder']);
    assert.deepEqual(h.packageArgs, ['2026']); assert.equal(h.pins, 0); assert.equal(h.built.length, 1); assert.deepEqual(h.detailArgs, []);
    assert.equal(result.summary, h.built[0].summary); assert.equal(h.built[0].year, '2026');
    assert.deepEqual(plain(h.built[0].reports), months(last).map(report));
    assert.ok(!h.imports.includes('./fast-summary-production')); assert.ok(!h.imports.includes('./fast-summary-store'));
    assert.ok(!h.imports.includes('./reconciliation-report')); assert.ok(!h.imports.includes('./annual-services-store'));
    assert.ok(!h.imports.includes('./runtime-presentation-production')); assert.ok(!h.imports.includes('./private-read'));
    const legacy = periodHarness('2025'); legacy.runtimeEnabled = true;
    legacy.data = { ...summaryFixture('2025'), selected: { month: '2025-12', periodState: { state: last === 12 ? 'CERRADO' : 'ABIERTO' } },
      ytd: { closedThrough: `2025-${last}`, excludedOpenMonths: months(12, '2025').slice(last), periodState: { state: last === 12 ? 'CERRADO' : 'ACUMULADO_CERRADO' } } };
    await legacy.reader.readPublishedPeriod('2025');
    assert.deepEqual(legacy.calls, ['acl', 'environment', 'pin:1', 'acl', 'environment', 'runtime-summary:2025-12',
      ...months(last, '2025').map(period => `runtime-report:${period}`), 'runtime-summary:2025-12', 'pin:2', 'builder']);
    assert.equal(legacy.pins, 2); assert.deepEqual(legacy.detailArgs, []); assert.deepEqual(legacy.packageArgs, []);
    assert.deepEqual(plain(legacy.built[0].reports), months(last, '2025').map(report));
    assert.ok(!legacy.imports.includes('./durable-runtime-read'));
  }
});

test('configured annual durable boundary propagates source/context and invalid-package errors; legacy reports and pins still reject before builder without retries/fallback', async () => {
  for (const code of ['RUNTIME_PRESENTATION_HEAD_MISMATCH', 'RUNTIME_PRESENTATION_HASH_MISMATCH', 'RUNTIME_PRESENTATION_MISSING']) {
    const durable = periodHarness(); durable.error = new RentabilidadError(code, code === 'RUNTIME_PRESENTATION_MISSING' ? 503 : 409);
    await assert.rejects(() => durable.reader.readPublishedPeriod('2026'), typedError(code, code === 'RUNTIME_PRESENTATION_MISSING' ? 503 : 409));
    assert.deepEqual(durable.calls, ['acl', 'environment', 'durable-year:2026']); assert.deepEqual(durable.packageArgs, ['2026']);
    assert.deepEqual(durable.built, []); assert.deepEqual(durable.detailArgs, []); assert.equal(durable.pins, 0);
    assert.ok(!durable.imports.includes('./runtime-presentation-production')); assert.ok(!durable.imports.includes('./fast-summary-store'));
  }
  for (const kind of ['pin', 'summary', 'missing', 'wrong-period', 'wrong-mode']) {
    const h = periodHarness('2025'); h.runtimeEnabled = true;
    if (kind === 'pin') h.runtimePin = read => (read === 1 ? 'a' : 'b').repeat(64);
    if (kind === 'summary') h.runtimeSummary = (value, read) => read === 1 ? value : { ...summaryFixture('2025'), revision: '13' };
    if (['missing', 'wrong-period', 'wrong-mode'].includes(kind)) h.runtimeReport = period => period !== '2025-02' ? report(period)
      : kind === 'missing' ? null : { ...report(period), ...(kind === 'wrong-period' ? { period: '2025-12' } : { mode: 'contratado' }) };
    await assert.rejects(() => h.reader.readPublishedPeriod('2025'),
      typedError(kind === 'pin' || kind === 'summary' ? 'PUBLISHED_PERIOD_MODEL_MISS' : 'RUNTIME_PRESENTATION_MISSING'));
    assert.deepEqual(h.built, []); assert.deepEqual(h.detailArgs, []);
    assert.deepEqual(h.calls.filter(c => c.startsWith('runtime-report:')), months(11, '2025').map(period => `runtime-report:${period}`));
    assert.equal(h.pins, kind === 'pin' || kind === 'summary' ? 2 : 1);
    assert.equal(h.calls.filter(c => c === 'runtime-summary:2025-12').length, kind === 'pin' || kind === 'summary' ? 2 : 1);
    assert.ok(!h.imports.includes('./fast-summary-production')); assert.ok(!h.imports.includes('./fast-summary-store'));
    assert.ok(!h.imports.includes('./durable-runtime-read'));
  }
});

test('annual Production durable runtime cannot read after denied or revoked ACL; legacy years recheck revocation after first private pin', async () => {
  const denied = periodHarness(); denied.runtimeEnabled = true; denied.allowed = false;
  await assert.rejects(() => denied.reader.readPublishedPeriod('2026'), typedError('RENTABILIDAD_ACCESS_REQUIRED', 403));
  assert.deepEqual(denied.calls, ['acl']); assert.equal(denied.pins, 0); assert.deepEqual(denied.built, []);
  assert.ok(!denied.imports.includes('./runtime-presentation-production')); assert.ok(!denied.imports.includes('./private-read'));
  assert.ok(!denied.imports.includes('./durable-runtime-read'));
  const durable = periodHarness(); await durable.reader.readPublishedPeriod('2026'); durable.allowed = false;
  await assert.rejects(() => durable.reader.readPublishedPeriod('2026'), typedError('RENTABILIDAD_ACCESS_REQUIRED', 403));
  assert.deepEqual(durable.calls, ['acl', 'environment', 'durable-year:2026', 'builder', 'acl']);
  assert.deepEqual(durable.packageArgs, ['2026']); assert.equal(durable.built.length, 1); assert.equal(durable.pins, 0);
  const revoked = periodHarness('2025'); revoked.runtimeEnabled = true;
  revoked.runtimePin = () => { revoked.allowed = false; return 'a'.repeat(64); };
  await assert.rejects(() => revoked.reader.readPublishedPeriod('2025'), typedError('RENTABILIDAD_ACCESS_REQUIRED', 403));
  assert.deepEqual(revoked.calls, ['acl', 'environment', 'pin:1', 'acl']); assert.equal(revoked.pins, 1);
  assert.deepEqual(revoked.detailArgs, []); assert.deepEqual(revoked.built, []);
});

test('existing live gate still rejects impersonation/inactive/non-superadmin; reader never adds privileged roles', () => {
  const auth = readFile('lib/rentabilidad/auth.ts');
  assert.match(auth, /session\.impersonation/); assert.match(auth, /!admin\?\.activo/);
  assert.match(auth, /admin\.rol !== 'SUPER_ADMIN'/); assert.match(auth, /findUnique/);
  const compatibility = functionSource('lib/rentabilidad/published-period-read.ts', 'readPublishedPeriodSummary');
  assert.match(compatibility, /return \(await readPublishedPeriodSummaryWithStatus\(year\)\)\.summary/);
  for (const name of ['readPublishedPeriodSummaryWithStatus', 'readPublishedPeriod']) {
    const reader = functionSource('lib/rentabilidad/published-period-read.ts', name);
    const acl = reader.indexOf('await requireRentabilidadAdmin()'), denied = reader.indexOf("'error' in auth");
    const environment = reader.indexOf('detailCacheEnvironment()'), durable = reader.indexOf("import('./durable-runtime-read')");
    assert.ok(acl >= 0 && denied > acl && environment > denied && durable > environment, `${name}: live ACL before environment and durable import`);
    assert.doesNotMatch(reader, /auth\.userId\s*[!=]==?\s*3|impersonation\s*=|roles\s*:/);
  }
});

function functionSource(file: string, name: string) {
  const source = readFile(file), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.ok(fn, `${name} missing`); return fn.getText(ast);
}
test('static boundary: new readers never call engine/raw graph/writers/HTTP and every SQL is bounded/select-only', () => {
  const detail = functionSource('lib/rentabilidad/detail-cache-store.ts', 'readPublishedDetailReports');
  const period = readFile('lib/rentabilidad/published-period-read.ts');
  for (const source of [detail, period]) {
    assert.doesNotMatch(source, /\b(?:prepare\w*|recalc\w*|rebuild\w*|publishDetailCacheYear|getRentabilidadReport|readInputs|sourcePins|readProductionFastSourcePin|readBusinessBlocksSource|fetch|axios|setTimeout|setInterval)\s*\(/);
    assert.doesNotMatch(source, /row_to_json|SELECT\s+\*|\b(?:INSERT\s+INTO|DELETE\s+FROM|UPDATE\s+public|TRUNCATE|CREATE\s+TABLE|ALTER\s+TABLE)\b|https?:\/\/|new\s+PrismaClient|globalThis|process\.env\.[A-Z_]+\s*=/i);
  }
  assert.match(detail, /isolationLevel:'RepeatableRead'/); assert.match(detail, /SET TRANSACTION READ ONLY/);
  assert.match(detail, /await identity\(tx,environment,true\)/); assert.match(detail, /await detailCacheInstalled\(tx,environment\)/);
  assert.match(detail, /await head\(tx,environment,requested\[0\]\)/); assert.match(detail, /h\.revision!==expectedRevision/);
  assert.match(detail, /detailHeadSchema\.parse\(rawHead\)/); assert.match(detail, /heads\.has\(period\)/);
  assert.match(detail, /reports\.has\(period\)/); assert.match(detail, /JSON\.parse\(stored\.payload_text\)/);
  assert.match(detail, /FROM unnest\(\$1::text\[\]\)/); assert.match(detail, /ORDER BY revision DESC LIMIT 1/);
  assert.match(detail, /ORDER BY requested\.period LIMIT 12/); assert.match(detail, /ORDER BY d\.period LIMIT 12/);
  assert.match(detail, /validateDetailCacheRow/); assert.match(detail, /assertDetailCacheContext/);
  assert.match(detail, /sourcePin!==row\.sourcePin/); assert.match(detail, /d\.conversion_version=\$7 ORDER BY d\.period LIMIT 12/);
  assert.equal((detail.match(/tx\.\$queryRawUnsafe(?:<any\[\]>)?\(/g) ?? []).length, 3);
  assert.match(detail,/readProductionRedComponentesVersions/);assert.match(detail,/projectProductionRedComponentesFromTransaction/);
  assert.match(period,/import\('\.\/fast-summary-production'\)/);
  assert.match(period, /import type \{ PublishedPeriodModel \}/); assert.match(period, /await requireRentabilidadAdmin\(\)/);
  assert.match(period, /auth\.error\.status/); assert.match(period, /readPublishedDetailReports\(closedMonths\(year, summary\), summary\.revision\)/);
  assert.doesNotMatch(period, /\.ytd\.months|readDetailCache\(|getServerSession|role[s]?\s*:/);
  for (const source of [FAST_HEAD_SQL, PRODUCTION_HEAD_SQL]) { assert.match(source, /^SELECT/); assert.match(source, /LIMIT 1$/); assert.doesNotMatch(source, /payload|SELECT\s+\*/); }
});

 test('Production annual overlay uses one history read and every exact validated closed REAL base in same RR/RO',async()=>{
   const h=storeHarness('PRODUCTION');await h.store.readPublishedDetailReports(months(),'12');
   assert.equal(h.matrixReads,1);assert.deepEqual(h.projectedPeriods,months());assert.equal(h.transactions,1);
 });
