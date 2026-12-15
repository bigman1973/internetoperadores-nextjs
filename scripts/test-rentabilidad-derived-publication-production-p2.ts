import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import ts from 'typescript';

/** SYNTHETIC_FIXTURE_ONLY. Assembly, Bearer, runtime, principal, write guards and
 * durable turn/claim execute as real TS in closed VMs. Every import is exact;
 * Prisma/providers/sessions are inert fixtures, never loaded. No DB/network,
 * credentials, timers, environment mutation outside the VM or native loader.
 * Run only: pnpm exec tsx --test scripts/test-rentabilidad-derived-publication-production-p2.ts
 */
const root = path.resolve(__dirname, '..');
const ASSEMBLY = 'lib/finanzas/sync-jobs/assembly.ts';
const RUNTIME = 'lib/finanzas/sync-jobs/runtime.ts';
const GUARDS = 'lib/finanzas/sync-jobs/api-guards.ts';
const DETAIL = 'lib/rentabilidad/detail-cache.ts';
const STORE = 'lib/rentabilidad/detail-cache-store.ts';
const JOBS = 'lib/rentabilidad/derived-publication-jobs.ts';
const STAGE = 'lib/rentabilidad/bloques-reader.ts';
const WORKER = 'lib/rentabilidad/derived-publication-worker.ts';
const allowedFiles = new Set([ASSEMBLY, RUNTIME, GUARDS, DETAIL, STORE, JOBS, STAGE]);
const secret = 'synthetic-cron-only';
const fixedLog = ['[finance-sync]', 'DERIVED_OPPORTUNITY_UNAVAILABLE'];
const nativeOptions = { budgetMs: 220_000, itemLimit: 80, ispItemLimit: 500, inventoryPageLimit: 16 };
const nativeResult = { appliedItems: 0, syntheticNativeP2: true };
const leaseId = '00000000-0000-4000-8000-000000000003';
const principal = { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false };
type Environment = Record<string, string | undefined>;
type Exports = Record<string, unknown>;
type Status = 'IDLE' | 'PENDING' | 'COMPLETED' | 'ERROR' | 'SUPERSEDED';
type Fixture = {
  env?: Environment; actorId?: number; active?: boolean; role?: string;
  deniedArea?: string; installed?: boolean; ownerActive?: boolean;
  identity?: Record<string, unknown>; turnError?: boolean; workerError?: boolean;
  cronTurn?: boolean; status?: Status; optionalImportError?: string;
  disableAfterAssembly?: boolean; appliedItems?: number; nativeError?: boolean;
};
function source(file: string): string { return readFileSync(path.join(root, file), 'utf8'); }
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function json(value: unknown): unknown { return JSON.parse(JSON.stringify(value)); }
function callable(exports: Exports, name: string): (...args: unknown[]) => unknown {
  const fn = exports[name];
  assert.ok(typeof fn === 'function', `Export callable required: ${name}`);
  return (...args: unknown[]): unknown => Reflect.apply(fn, undefined, args);
}

function harness(input: Fixture = {}) {
  const env: Environment = {
    VERCEL_ENV: 'production', FINANCE_BACKGROUND_SYNC_ENABLED: '1',
    FINANCE_ONEDRIVE_SYNC_ENABLED: '1', FINANCE_ISP_SYNC_ENABLED: '1',
    FINANCE_SYNC_SYSTEM_ACTOR_ID: String(input.actorId ?? 3), CRON_SECRET: secret,
    RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1',
    FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', AREA4_OWNER_USER_ID: '3',
    // Exact real Production environment proof, with no password and no connection.
    DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway',
    ...input.env,
  };
  const events: string[] = [], imports: string[] = [], unexpected: string[] = [];
  const logs: unknown[][] = [], principals: unknown[] = [], nativeCalls: unknown[] = [];
  const actorLookups: unknown[] = [], permissions: string[] = [], leaseSql: string[] = [];
  let turnUpdates = 0, workerCalls = 0, claimCalls = 0, refreshCalls = 0;
  let cronTurn = input.cronTurn ?? true;
  const state = { actorActive: input.active ?? true, actorRole: input.role ?? 'SUPER_ADMIN',
    installed: input.installed ?? true, ownerActive: input.ownerActive ?? true };
  const cache = new Map<string, Exports>();
  const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();
  const tx = {
    async $queryRawUnsafe(sql: string, ...args: unknown[]): Promise<Record<string, unknown>[]> {
      const query = normalize(sql);
      events.push('synthetic-queue-query');
      if (query.startsWith('SELECT current_database() AS db,current_user AS usr,')) {
        assert.match(query, /current_setting\('port'\)::int AS port LIMIT 1$/);
        return [{ db: 'railway', usr: 'postgres', ro: 'off', isolation: 'read committed',
          replication: 'origin', port: 5432, ...input.identity }];
      }
      if (query === "SELECT id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE") {
        return state.ownerActive ? [{ id: 3 }] : [];
      }
      if (query === "SELECT to_regclass('rentabilidad_derived.publication_jobs') IS NOT NULL AND to_regprocedure('rentabilidad_derived.enqueue(bigint,boolean)') IS NOT NULL AS installed LIMIT 1") {
        return [{ installed: state.installed }];
      }
      if (query === 'SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1') {
        assert.deepEqual(json(args), ['rentabilidad:derived-jobs:PRODUCTION']);
        return [{ locked: '' }];
      }
      if (query === 'SELECT v.revision::text AS revision FROM public.rentabilidad_production_fast_revisions v WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1') {
        assert.deepEqual(json(args), ['synthetic-production-graph']); return [{ revision: '40' }];
      }
      if (query.startsWith('UPDATE rentabilidad_derived.publication_jobs SET cron_turn=NOT cron_turn ')) {
        assert.match(query, /NOT superseded AND phase<>'COMPLETED' AND attempts<4 AND retry_at<=clock_timestamp\(\) AND \(lease_token IS NULL OR lease_expires_at<=clock_timestamp\(\)\) RETURNING NOT cron_turn AS run$/);
        assert.deepEqual(json(args), ['PRODUCTION', 'synthetic-production-graph', '40']);
        if (input.turnError) throw Error('synthetic-queue-error password=PRIVATE_SOURCE');
        turnUpdates++; events.push('durable-turn'); cronTurn = !cronTurn;
        return [{ run: !cronTurn }];
      }
      if (query.startsWith('UPDATE rentabilidad_derived.publication_jobs SET lease_token=$4::uuid,')) {
        claimCalls++; leaseSql.push(query); events.push('durable-claim');
        assert.match(query, /lease_expires_at=clock_timestamp\(\)\+interval '245 seconds'/);
        assert.match(query, /FOR UPDATE SKIP LOCKED/);
        assert.deepEqual(json(args), ['PRODUCTION', 'synthetic-production-graph', '40', leaseId]);
        return input.status === 'IDLE' ? [] : [{ id: leaseId, environment: 'PRODUCTION',
          graph: 'synthetic-production-graph', revision: '40', generation: '1', phase: 'DETAIL', checkpoint: {} }];
      }
      unexpected.push(`SQL:${query}`); throw Error('UNEXPECTED_SYNTHETIC_SQL');
    },
    async $executeRawUnsafe(sql: string, ...args: unknown[]): Promise<number> {
      assert.match(normalize(sql), /^UPDATE rentabilidad_derived\.publication_jobs SET superseded=true,lease_token=NULL,lease_expires_at=NULL, updated_at=clock_timestamp\(\) WHERE environment=\$1 AND graph=\$2 AND revision<\$3::bigint AND NOT superseded$/);
      assert.deepEqual(json(args), ['PRODUCTION', 'synthetic-production-graph', '40']);
      return 0;
    },
  };
  const client = {
    usuarioAdmin: {
      async findUnique(query: unknown) {
        assert.ok(record(query) && record(query.where) && typeof query.where.id === 'number');
        actorLookups.push(query.where.id); events.push('p2-live-actor');
        return { id: query.where.id, activo: state.actorActive, rol: state.actorRole };
      },
    },
    async $transaction<T>(callback: (fixtureTx: typeof tx) => Promise<T>): Promise<T> {
      events.push('synthetic-queue-transaction'); return callback(tx);
    },
    async $queryRaw() { events.push('staging-proof'); return []; },
  };
  const forbidden = () => { unexpected.push('DB_NETWORK_SESSION_PROVIDER'); throw Error('OFFLINE_FORBIDDEN'); };
  class ServiceError extends Error {}
  class Repository {
    constructor(_client: unknown, options: unknown) {
      assert.ok(record(options)); assert.equal(options.dailyActorId, Number(env.FINANCE_SYNC_SYSTEM_ACTOR_ID));
      events.push('p2-repository');
    }
  }
  class Service {
    constructor(_options: unknown) {
      events.push('p2-runtime');
      if (input.disableAfterAssembly) env.FINANCE_ISP_SYNC_ENABLED = '0';
    }
    async runBudgetedWorker(options: unknown) {
      nativeCalls.push(json(options)); events.push('p2-worker');
      if (input.nativeError) throw Error('synthetic-native-error');
      return { ...nativeResult, appliedItems: input.appliedItems ?? 0 };
    }
  }
  function load(file: string): Exports {
    assert.ok(allowedFiles.has(file), 'Only exact owned guards/modules may execute');
    const cached = cache.get(file); if (cached) return cached;
    const module: { exports: Exports } = { exports: {} }; cache.set(file, module.exports);
    let text = source(file);
    if (file === STAGE) {
      // AST extraction of the untouched pure guard avoids operational imports;
      // it never replaces, rewrites or stubs the guard implementation.
      const ast = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
      const declaration = ast.statements.find(item => ts.isFunctionDeclaration(item)
        && item.name?.text === 'businessBlocksStageConfigured');
      assert.ok(declaration && ts.isFunctionDeclaration(declaration));
      text = declaration.getText(ast);
    }
    const compiled = ts.transpileModule(text, { fileName: file, reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
    assert.deepEqual(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error), []);
    function requireExact(name: string): unknown {
      imports.push(`${file}:${name}`);
      const mocks = dependencies(file);
      if (!Object.prototype.hasOwnProperty.call(mocks, name)) {
        unexpected.push(`${file}:${name}`); throw Error('OFFLINE_UNMOCKED_IMPORT');
      }
      if (file === ASSEMBLY && name === input.optionalImportError) throw Error('synthetic-import-error secret=PRIVATE_SOURCE');
      const entry = mocks[name];
      return typeof entry === 'function' ? entry() : entry;
    }
    vm.runInNewContext(compiled.outputText, { module, exports: module.exports, require: requireExact,
      Buffer, URL, Error, process: { env },
      console: { warn: (...args: unknown[]) => logs.push(args), log: forbidden, error: forbidden },
      fetch: forbidden, setTimeout: forbidden, setInterval: forbidden,
    }, { filename: path.join(root, file), timeout: 2_000 });
    return module.exports;
  }
  function dependencies(file: string): Exports {
    if (file === GUARDS) return { 'node:crypto': { timingSafeEqual } };
    if (file === STAGE) return {};
    if (file === DETAIL) return { zod: { z }, './bloques': {}, './presentation': {}, './types': {} };
    if (file === STORE) return { './bloques': {}, './bloques-reader': () => load(STAGE),
      './detail-cache-stage': { GET_DEPENDENCIES: [] }, './fast-summary': {}, './types': {},
      './detail-cache': () => load(DETAIL) };
    if (file === JOBS) return { 'node:crypto': { randomUUID: () => leaseId },
      './detail-cache': () => load(DETAIL), './detail-cache-store': () => load(STORE),
      './fast-summary': { GET_GRAPH: 'synthetic-stage-graph', PRODUCTION_GET_GRAPH: 'synthetic-production-graph' },
      '../prisma': { prisma: client } };
    if (file === RUNTIME) return { './staging-provider': {}, './staging-isp-readonly': {},
      './service': { FinanceSyncService: Service } };
    assert.equal(file, ASSEMBLY);
    return {
      '@prisma/client': {}, 'next-auth': { getServerSession: forbidden },
      'next/server': { NextResponse: { json(body: unknown, options: unknown) {
        assert.ok(record(options) && typeof options.status === 'number');
        return { body: json(body), status: options.status, headers: json(options.headers) };
      } } },
      '@/lib/auth': {}, '@/lib/api-admin-area-read': {}, '@/lib/prisma': { prisma: client },
      '@/lib/permisos': { async verificarPermisoServer(actorId: number, area: string, role: string, passedClient: unknown) {
        assert.equal(actorId, Number(env.FINANCE_SYNC_SYSTEM_ACTOR_ID));
        assert.equal(role, state.actorRole); assert.equal(passedClient, client);
        permissions.push(area); events.push(`p2-permission:${area}`);
        return { escritura: input.deniedArea !== area };
      } },
      '@/lib/finanzas/microsoft-graph': {}, '@/lib/ispgestion/service': {},
      './api-guards': () => load(GUARDS), './prisma-repository': { PrismaFinanceSyncRepository: Repository },
      './service': { FinanceSyncService: Service, SyncServiceError: ServiceError,
        FINANCE_SYNC_PERMISSION: { ONEDRIVE: 'synthetic-onedrive-area', ISP: 'synthetic-isp-area' } },
      './runtime': () => load(RUNTIME), './providers/onedrive/provider': {}, './providers/onedrive/prisma-domain': {},
      './providers/onedrive/types': {}, './providers/isp/isp-issued-invoice-provider': {}, './isp-sync-delta': {},
      './isp-sync-scope': {}, '@/lib/finanzas/ocr-facturas': {}, '@/lib/finanzas/invoice-quality': {},
      '@/lib/finanzas/conciliar-refresh': { scheduleConciliarProjectionRefresh(value: unknown) {
        assert.equal(value, null); refreshCalls++; events.push('p2-refresh');
      } },
      '@/lib/rentabilidad/detail-cache-store': () => load(STORE),
      '@/lib/rentabilidad/detail-cache': () => load(DETAIL),
      '@/lib/rentabilidad/derived-publication-jobs': () => load(JOBS),
      '@/lib/rentabilidad/derived-publication-worker': { async runDerivedPublicationWorker(value: unknown) {
        events.push('durable-worker'); workerCalls++; principals.push(json(value));
        const schema = load(DETAIL).detailPrincipalSchema;
        assert.ok(record(schema)); const parse = schema.parse; assert.ok(typeof parse === 'function');
        assert.deepEqual(json(parse.call(schema, value)), principal);
        if (input.workerError) throw Error('synthetic-worker-error sql=PRIVATE_SOURCE');
        const lease: unknown = await callable(load(JOBS), 'claimDerivedPublication')(value);
        if (input.status === 'IDLE') { assert.equal(lease, null); return { status: 'IDLE', pending: false }; }
        assert.ok(record(lease)); assert.equal(lease.environment, 'PRODUCTION');
        const status = input.status ?? 'PENDING';
        return { status, pending: status !== 'COMPLETED', revision: '40', phase: 'SUMMARY' };
      } },
    };
  }
  const assembly = load(ASSEMBLY);
  async function request(authorization: string | null = `Bearer ${secret}`) {
    const handler: unknown = callable(assembly, 'financeSyncWorkerCronRoute')();
    assert.ok(typeof handler === 'function');
    const response: unknown = await handler({ headers: { get(name: string) {
      assert.equal(name, 'authorization'); return authorization;
    } } });
    assert.ok(record(response) && record(response.body));
    assert.deepEqual(response.headers, { 'cache-control': 'private, no-store' });
    assert.deepEqual(unexpected, [], 'No hidden fallback import, network, session, timer or SQL');
    return response;
  }
  return { request, load, env, events, imports, logs, principals, nativeCalls, actorLookups, permissions,
    leaseSql, counters: () => ({ turnUpdates, workerCalls, claimCalls, refreshCalls }) };
}
function noDurable(h: ReturnType<typeof harness>) {
  assert.equal(h.counters().turnUpdates, 0); assert.equal(h.counters().workerCalls, 0);
  assert.equal(h.counters().claimCalls, 0);
}
function nativeOnly(h: ReturnType<typeof harness>, response: Record<string, unknown>) {
  assert.equal(response.status, 200); assert.deepEqual(response.body, nativeResult);
  assert.deepEqual(h.nativeCalls, [nativeOptions]); assert.equal(h.counters().refreshCalls, 0);
}

test('owner 3 elegible: resultado no-IDLE consume sólo un turno durable, con gates P2 previos', async () => {
  for (const status of ['PENDING', 'COMPLETED', 'ERROR', 'SUPERSEDED']) {
    assert.ok(status === 'PENDING' || status === 'COMPLETED' || status === 'ERROR' || status === 'SUPERSEDED');
    const h = harness({ status }); const response = await h.request();
    assert.equal(response.status, 200); assert.ok(record(response.body));
    assert.ok(record(response.body.derivedPublication)); assert.equal(response.body.derivedPublication.status, status);
    assert.deepEqual(h.nativeCalls, []); assert.deepEqual(h.principals, [principal]);
    assert.deepEqual(h.actorLookups, [3]);
    assert.deepEqual(h.permissions, ['synthetic-onedrive-area', 'synthetic-isp-area']);
    assert.deepEqual(h.counters(), { turnUpdates: 1, workerCalls: 1, claimCalls: 1, refreshCalls: 0 });
    assert.ok(h.events.indexOf('p2-runtime') < h.events.indexOf('durable-turn'));
    assert.ok(h.events.indexOf('p2-permission:synthetic-isp-area') < h.events.indexOf('durable-turn'));
    assert.deepEqual(h.logs, []);
  }
});

test('SUPER_ADMIN P2 válido distinto de 3 conserva P2 sin importar, turno ni claim durable', async () => {
  const h = harness({ actorId: 18 }); nativeOnly(h, await h.request()); noDurable(h);
  assert.deepEqual(h.actorLookups, [18]); assert.deepEqual(h.logs, []);
  assert.ok(h.imports.every(item => !item.includes('lib/rentabilidad/')));
});

test('alternancia real cron_turn: P2, durable, P2, durable; sin doble worker', async () => {
  const h = harness({ cronTurn: false });
  for (let index = 0; index < 4; index++) {
    const response = await h.request(); assert.equal(response.status, 200); assert.ok(record(response.body));
    assert.equal('derivedPublication' in response.body, index % 2 === 1);
  }
  assert.deepEqual(h.nativeCalls, [nativeOptions, nativeOptions]);
  assert.deepEqual(h.counters(), { turnUpdates: 4, workerCalls: 2, claimCalls: 2, refreshCalls: 0 });
  assert.deepEqual(h.logs, []);
});

test('IDLE tras turno/claim durable cae en el worker P2 original', async () => {
  const h = harness({ status: 'IDLE' }); nativeOnly(h, await h.request());
  assert.deepEqual(h.counters(), { turnUpdates: 1, workerCalls: 1, claimCalls: 1, refreshCalls: 0 });
  assert.deepEqual(h.logs, []);
});

for (const [name, input] of Object.entries({
  'migración ausente': { installed: false },
  'owner 3 revocado en transacción': { ownerActive: false },
  'transacción read-only': { identity: { ro: 'on' } },
  'origen de replicación incorrecto': { identity: { replication: 'replica' } },
  'identidad DB incorrecta': { identity: { db: 'otra' } },
  'puerto incorrecto': { identity: { port: 34880 } },
  'error de turno': { turnError: true },
  'error del worker durable': { workerError: true },
})) {
  test(`${name}: añadido falla cerrado, log fijo saneado y P2 continúa`, async () => {
    const h = harness(input); nativeOnly(h, await h.request());
    assert.deepEqual(h.logs, [fixedLog]); assert.equal(h.counters().claimCalls, 0);
    assert.equal(h.counters().workerCalls, name === 'error del worker durable' ? 1 : 0);
    assert.equal(h.counters().turnUpdates, name === 'error del worker durable' ? 1 : 0);
    assert.ok(!JSON.stringify(h.logs).includes('PRIVATE_SOURCE'));
  });
}

for (const flag of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) {
  test(`guard real ${flag}=1 no reclama durable y conserva P2`, async () => {
    const h = harness({ env: { [flag]: '1' } }); nativeOnly(h, await h.request()); noDurable(h);
    assert.deepEqual(h.logs, [fixedLog]);
  });
}
for (const env of [{ AREA4_OWNER_USER_ID: '18' }, { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' }]) {
  test(`guard real owner/external ${JSON.stringify(env)} conserva P2 sin relajar protección`, async () => {
    const h = harness({ env }); nativeOnly(h, await h.request()); noDurable(h); assert.deepEqual(h.logs, [fixedLog]);
  });
}
for (const module of ['detail-cache-store', 'detail-cache', 'derived-publication-jobs', 'derived-publication-worker']) {
  test(`import opcional ${module} indisponible no bloquea P2`, async () => {
    const h = harness({ optionalImportError: `@/lib/rentabilidad/${module}` }); nativeOnly(h, await h.request());
    assert.deepEqual(h.logs, [fixedLog]); assert.equal(h.counters().claimCalls, 0);
  });
}
for (const env of [{ RENTABILIDAD_ENABLED: '0' }, { RENTABILIDAD_PRODUCTION_READ_ONLY: '0' },
  { DATABASE_URL: 'postgresql://postgres@localhost:5432/railway' }]) {
  test(`entorno durable no Production ${JSON.stringify(env)} conserva sólo P2`, async () => {
    const h = harness({ env }); nativeOnly(h, await h.request()); noDurable(h); assert.deepEqual(h.logs, []);
  });
}

test('Bearer real inválido/ausente, comparación estricta y secreto ausente preceden todos los gates', async () => {
  for (const authorization of [null, '', `bearer ${secret}`, `Bearer ${secret}x`, `Bearer ${secret.slice(1)}`, `Bearer ${'x'.repeat(secret.length)}`]) {
    const h = harness(); const response = await h.request(authorization);
    assert.equal(response.status, 401); assert.deepEqual(response.body, { error: 'UNAUTHORIZED' });
    assert.deepEqual(h.events, []); assert.deepEqual(h.nativeCalls, []); noDurable(h); assert.deepEqual(h.logs, []);
  }
  const h = harness({ env: { CRON_SECRET: undefined } }); const response = await h.request();
  assert.equal(response.status, 401); assert.deepEqual(h.events, []); noDurable(h);
});

for (const env of [{ VERCEL_ENV: 'preview' }, { FINANCE_BACKGROUND_SYNC_ENABLED: '0' },
  { FINANCE_ONEDRIVE_SYNC_ENABLED: '0' }, { FINANCE_ISP_SYNC_ENABLED: '0' }, { FINANCE_STAGING_SANDBOX: '1' }]) {
  test(`gates P2 originales ${JSON.stringify(env)} nunca se omiten por añadido`, async () => {
    const h = harness({ env }); const response = await h.request();
    assert.equal(response.status, 503); assert.deepEqual(response.body, { error: 'SYNC_DISABLED' });
    assert.deepEqual(h.actorLookups, []); assert.deepEqual(h.nativeCalls, []); noDurable(h);
    assert.ok(h.imports.every(item => !item.includes('lib/rentabilidad/'))); assert.deepEqual(h.logs, []);
  });
}
for (const input of [{ active: false }, { role: 'ADMIN' }, { deniedArea: 'synthetic-onedrive-area' },
  { deniedArea: 'synthetic-isp-area' }]) {
  test(`systemActor live original ${JSON.stringify(input)} sigue fail-closed`, async () => {
    const h = harness(input); const response = await h.request();
    assert.equal(response.status, 503); assert.deepEqual(response.body, { error: 'SYNC_WORKER_FAILED' });
    assert.deepEqual(h.nativeCalls, []); noDurable(h); assert.deepEqual(h.logs, []);
    assert.ok(h.imports.every(item => !item.includes('lib/rentabilidad/')));
  });
}

test('parser systemActor P2 original no acepta configuración ausente/coerciones/insegura', async () => {
  for (const value of [undefined, '', '0', '+3', '3.0', '0x3', '1e1', '9007199254740992']) {
    const h = harness({ env: { FINANCE_SYNC_SYSTEM_ACTOR_ID: value } }); const response = await h.request();
    assert.equal(response.status, 503); assert.deepEqual(response.body, { error: 'SYNC_WORKER_FAILED' });
    assert.deepEqual(h.actorLookups, []); assert.deepEqual(h.nativeCalls, []); noDurable(h);
  }
});

test('segundo gate del runtime P2 tampoco se omite antes del añadido', async () => {
  const h = harness({ disableAfterAssembly: true }); const response = await h.request();
  assert.equal(response.status, 503); assert.deepEqual(response.body, { error: 'SYNC_DISABLED' });
  assert.deepEqual(h.actorLookups, [3]); assert.deepEqual(h.nativeCalls, []); noDurable(h);
  assert.ok(h.imports.every(item => !item.includes('lib/rentabilidad/')));
});

test('fallback P2 conserva respuesta, presupuesto, finally de proyección y errores originales', async () => {
  const h = harness({ actorId: 18, appliedItems: 1 }); const response = await h.request();
  assert.equal(response.status, 200); assert.deepEqual(response.body, { ...nativeResult, appliedItems: 1 });
  assert.deepEqual(h.nativeCalls, [nativeOptions]); assert.equal(h.counters().refreshCalls, 1); noDurable(h);
  const failed = harness({ installed: false, nativeError: true }); const failure = await failed.request();
  assert.equal(failure.status, 503); assert.deepEqual(failure.body, { error: 'SYNC_WORKER_FAILED' });
  assert.deepEqual(failed.nativeCalls, [nativeOptions]); assert.deepEqual(failed.logs, [fixedLog]);
});

test('principal real exacto owner3: actor sustituto, impersonación y campos extra siguen rechazados', () => {
  const h = harness(); const schema = h.load(DETAIL).detailPrincipalSchema;
  assert.ok(record(schema)); const parse = schema.parse; assert.ok(typeof parse === 'function');
  assert.deepEqual(json(parse.call(schema, principal)), principal);
  for (const invalid of [{ ...principal, actorId: 18 }, { ...principal, principalId: 18 },
    { ...principal, isImpersonating: true }, { ...principal, bypass: true }]) {
    assert.throws(() => parse.call(schema, invalid));
  }
});

test('contratos originales: worker 215s, lease 245s; añadido no crea timer/cron/flag/cast evasivo', () => {
  assert.match(source(WORKER), /const BUDGET_MS = 215_000;/);
  assert.match(source(JOBS), /export const DERIVED_LEASE_SECONDS = 245;/);
  const assembly = source(ASSEMBLY);
  const route = assembly.slice(assembly.indexOf('export function financeSyncWorkerCronRoute()'),
    assembly.indexOf('/** GET /api/cron/finance-sync-daily'));
  assert.match(route, /runBudgetedWorker\(\{ budgetMs: 220_000, itemLimit: 80, ispItemLimit: 500, inventoryPageLimit: 16 \}\)/);
  assert.doesNotMatch(route, /setTimeout|setInterval|fetch\(|enqueueDaily|requestDerivedPublication/);
  assert.match(route, /if \(systemActorId === 3\)/);
  const ast = ts.createSourceFile(ASSEMBLY, route, ts.ScriptTarget.ES2022, true);
  const testAst = ts.createSourceFile('offline-test.ts', source('scripts/test-rentabilidad-derived-publication-production-p2.ts'), ts.ScriptTarget.ES2022, true);
  for (const tree of [ast, testAst]) {
    const visit = (node: ts.Node): void => {
      assert.notEqual(node.kind, ts.SyntaxKind.AnyKeyword, 'No explicit any');
      assert.ok(!ts.isAsExpression(node) && !ts.isTypeAssertionExpression(node), 'No evasive cast');
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
});
