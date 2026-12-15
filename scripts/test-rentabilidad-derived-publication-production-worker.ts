import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import ts from 'typescript';

/** Ejecutar con node:test/tsx sólo cuando el coordinador lo autorice.
 * No importa el harness Stage (registraría sus tests), Prisma, sesiones ni red.
 * Se transpilan el worker candidato y las guardas reales; sus dependencias
 * operativas se sustituyen por contratos puros, explícitos y fail-closed.
 */
const root = path.resolve(__dirname, '..');
const WORKER = 'lib/rentabilidad/derived-publication-worker.ts';
const JOBS = 'lib/rentabilidad/derived-publication-jobs.ts';
const ADAPTER = 'lib/rentabilidad/production-runtime-adapter.ts';
type Phase = 'DETAIL' | 'SUMMARY' | 'RUNTIME';
const phases: Phase[] = ['DETAIL', 'SUMMARY', 'RUNTIME'];
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const principal = Object.freeze({ actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false });
const graph = 'production-business-blocks-publication-pin18-v1';
const id = '00000000-0000-4000-8000-000000000001';
const fastPin = 'b'.repeat(64);
const detailPin = 'c'.repeat(64);
const BUDGET = 215_000;
const MARGIN = 5_000;
const reserves: Record<Phase, number> = { DETAIL: 120_000 + 15_000, SUMMARY: 90_000 + 15_000, RUNTIME: 60_000 + 15_000 };
const nativeLocks = [
  'rentabilidad:production-fast-summary:revision:v1', 'rentabilidad:reconciliation:v1',
  'rentabilidad:pr25:panel-context', 'rentabilidad:red-componentes:production:v1', 'rentabilidad:writer:v1',
];
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
// Canonicalización de fixtures JSON, no cálculo financiero ni modificación de hashes.
function sourceHash(value: any): string {
  const encode = (item: any): string => {
    if (item === null || typeof item === 'boolean' || typeof item === 'string') return JSON.stringify(item);
    if (typeof item === 'number' && Number.isFinite(item)) return JSON.stringify(item);
    if (Array.isArray(item)) return `[${item.map(encode).join(',')}]`;
    if (item && typeof item === 'object') return `{${Object.keys(item).sort().map(key => `${JSON.stringify(key)}:${encode(item[key])}`).join(',')}}`;
    throw Error('INVALID_JSON');
  };
  return createHash('sha256').update(encode(value)).digest('hex');
}
const detailHashes = periods.map(period => ({ period, hash: sourceHash({ period, report: 'offline-production' }) }));
const summaryHashes = periods.map(period => ({ period, hash: sourceHash({ period, summary: 'offline-production' }) }));
const runtimeHashes = periods.map(period => ({ period, hash: sourceHash({ period, runtime: 'offline-production' }) }));
const detailCheckpoint = () => ({ detail: { sourcePin: detailPin, fastSourcePin: fastPin, hashes: plain(detailHashes) } });
const summaryCheckpoint = () => ({ ...detailCheckpoint(), summary: { sourcePin: fastPin, hashes: plain(summaryHashes) } });
const nextPhase = (phase: Phase) => phase === 'DETAIL' ? 'SUMMARY' : phase === 'SUMMARY' ? 'RUNTIME' : 'COMPLETED';
const initialCheckpoint = (phase: Phase) => phase === 'DETAIL' ? {} : phase === 'SUMMARY' ? detailCheckpoint() : summaryCheckpoint();

class Clock {
  now = 0;
  sequence = 0;
  timers = new Map<number, { fn: () => void; delay: number }>();
  globals() {
    const clock = this;
    return {
      Date: class extends Date { static now() { return clock.now; } },
      setTimeout: (fn: () => void, delay: number) => {
        const key = ++clock.sequence; clock.timers.set(key, { fn, delay }); return key;
      },
      clearTimeout: (key: number) => { clock.timers.delete(key); },
    };
  }
  expire() { for (const { fn } of [...this.timers.values()]) fn(); }
}
function loadReal(file: string, mocks: Record<string, any>, clock: Clock, onImport?: (name: string) => void): any {
  assert.ok([WORKER, JOBS, ADAPTER].includes(file), 'Sólo se transpilan los módulos explícitamente vigilados');
  const abs = path.join(root, file);
  const output = ts.transpileModule(fs.readFileSync(abs, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  }, fileName: abs }).outputText;
  const module = { exports: {} as any };
  vm.runInNewContext(output, {
    module, exports: module.exports,
    require(name: string) {
      onImport?.(name);
      if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
      assert.fail(`DEPENDENCIA_NO_AUTORIZADA:${name}; prohibido importar DB/red/sesiones/Stage`);
    },
    Buffer, URL, Error, console, structuredClone, process: { env: Object.freeze({}) }, ...clock.globals(),
  }, { filename: abs });
  return module.exports;
}
const drain = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
function checkPrincipal(p: any) {
  if (!p || p.actorId !== 3 || p.principalId !== 3 || p.isImpersonating !== false
    || typeof p.globalReadOnly !== 'boolean'
    || Object.keys(p).sort().join(',') !== Object.keys(principal).sort().join(',')) throw Error('PRINCIPAL_INVALID');
  return p;
}

function harness(phase: Phase = 'DETAIL') {
  const clock = new Clock();
  const calls: string[] = [];
  const transactions: any[] = [];
  const failures: any[] = [];
  const configuration: { environment: 'PRODUCTION' | 'STAGING' | null } = { environment: 'PRODUCTION' };
  const effects = { configurations: 0, claims: 0, databaseImports: 0, supersessions: 0 };
  const state: any = {
    revision: '40', active: true, installed: true, sequence: 0,
    identity: { db: 'railway', usr: 'postgres', ro: 'off', isolation: 'read committed', replication: 'origin', port: 5432 },
    jobs: [], committed: [],
  };
  const enqueue = (jobs: any[], revision: string) => {
    for (const old of jobs) if (BigInt(old.revision) < BigInt(revision)) {
      old.superseded = true; old.token = null; old.expiry = 0;
    }
    let job = jobs.find(j => j.revision === revision);
    if (!job) {
      job = { id, environment: 'PRODUCTION', graph, revision, generation: '1', desired: '1',
        phase: 'DETAIL', resume: 'DETAIL', attempts: 0, retry: 0, checkpoint: {}, token: null, expiry: 0, superseded: false };
      jobs.push(job);
    }
    return job;
  };
  const initial = enqueue(state.jobs, '40');
  initial.phase = phase; initial.resume = phase; initial.checkpoint = initialCheckpoint(phase);
  const raw: any = {
    detail: { environment: 'PRODUCTION', revision: '40', sourcePin: detailPin,
      pins: { historicalSourcePin: 'd'.repeat(64), installationsSourceHash: 'e'.repeat(64), fastSourcePin: fastPin },
      rows: detailHashes.map(r => ({ period: r.period, reportHash: r.hash })), seal: 'exact-detail-native-seal' },
    summary: { revision: '40', sourcePin: fastPin, historicalSourcePin: 'd'.repeat(64),
      installationsSourceHash: 'e'.repeat(64), head: { id, version: 1, manifestHash: 'a'.repeat(64) },
      rows: summaryHashes.map(r => ({ period: r.period, projectionHash: r.hash })), seal: 'exact-summary-native-seal' },
    runtime: { schema: 'PR25_PRODUCTION_RUNTIME_PREPARED_V1', seal: 'exact-runtime-native-seal',
      source: { revision: '40', sourceHash: 'f'.repeat(64), publication: { id, version: 1, hash: 'a'.repeat(64) },
        heads: periods.map(period => ({ period, id, version: 1, hash: 'a'.repeat(64), detailHash: detailHashes[periods.indexOf(period)].hash,
          summaryHash: summaryHashes[periods.indexOf(period)].hash })) },
      rows: runtimeHashes.map(r => ({ period: r.period, hash: r.hash, nativeMetadata: { kept: true } })) },
  };
  const control: any = {
    elapsed: 0, claimDelay: 0, databaseDelay: 0, fenceDelay: 0, interruptAt: 0,
    beforePreparation: undefined, beforeNative: undefined, afterFence: undefined,
    preparationBarrier: undefined, fenceBarrier: undefined, nativeError: undefined,
    currentSource: undefined,
  };
  const job = () => state.jobs.find((j: any) => j.revision === '40');
  const matches = (j: any, a: any[]) => j && j.id === a[0] && j.environment === a[1] && j.graph === a[2]
    && j.revision === a[3] && j.generation === a[4] && j.desired === a[4] && j.token === a[5] && !j.superseded;
  const database = {
    $transaction: async (fn: any, options?: any) => {
      const local = { jobs: structuredClone(state.jobs), committed: structuredClone(state.committed) };
      const tx: any = { key: transactions.length + 1, options, local, inserted: 0, checkpointed: false };
      transactions.push(tx);
      tx.$queryRawUnsafe = async (sql: string, ...a: any[]) => {
        assert.match(sql, /\bLIMIT\b/i, 'Toda consulta del doble conserva LIMIT explícito');
        if (sql.includes('current_database()')) return [{ ...state.identity }];
        if (sql.includes('usuarios_admin')) return state.active ? [{ id: 3 }] : [];
        if (sql.includes('to_regclass')) return [{ installed: state.installed }];
        if (sql.includes('pg_advisory_xact_lock')) {
          calls.push(`lock:${a[0]}`); return [{ locked: '' }];
        }
        if (sql.startsWith('SELECT native_production_source')) {
          assert.deepEqual(a, ['40']); calls.push('native-source-query'); return [{ revision: state.revision }];
        }
        if (sql.includes('FROM public.rentabilidad_production_fast_revisions')) {
          assert.equal(sql, 'SELECT v.revision::text AS revision FROM public.rentabilidad_production_fast_revisions v WHERE v.graph=$1 ORDER BY v.revision DESC LIMIT 1');
          assert.deepEqual(a, [graph]); return [{ revision: state.revision }];
        }
        if (sql.includes('rentabilidad_derived.enqueue')) return [{ id: enqueue(local.jobs, a[0]).id }];
        if (sql.startsWith('UPDATE') && sql.includes('RETURNING id')) {
          assert.match(sql, /interval '245 seconds'/);
          clock.now += control.claimDelay;
          const j = local.jobs.find((j: any) => j.environment === a[0] && j.graph === a[1] && j.revision === a[2]
            && !j.superseded && j.phase !== 'COMPLETED' && j.attempts < 4 && j.retry <= clock.now
            && (!j.token || j.expiry <= clock.now));
          if (!j) return [];
          j.token = a[3]; j.expiry = clock.now + 245_000; j.generation = j.desired; j.attempts++;
          if (j.phase === 'ERROR') j.phase = j.resume;
          calls.push('claim');
          return [{ id: j.id, environment: j.environment, graph: j.graph, revision: j.revision,
            generation: j.generation, phase: j.phase, checkpoint: plain(j.checkpoint) }];
        }
        if (sql.startsWith('SELECT id FROM rentabilidad_derived')) {
          assert.match(sql, /lease_expires_at>clock_timestamp\(\)[\s\S]*LIMIT 1 FOR UPDATE/);
          const j = local.jobs.find((j: any) => matches(j, a) && j.expiry > clock.now && j.phase === a[6]);
          return j ? [{ id: j.id }] : [];
        }
        assert.fail(`SQL_NO_SIMULADO:${sql}`);
      };
      tx.$executeRawUnsafe = async (sql: string, ...a: any[]) => {
        if (sql.includes('SET superseded=true')) {
          effects.supersessions++;
          for (const j of local.jobs) if (j.environment === a[0] && j.graph === a[1] && BigInt(j.revision) < BigInt(a[2]) && !j.superseded) {
            j.superseded = true; j.token = null; j.expiry = 0;
          }
          return 1;
        }
        if (sql.includes('SET phase=$2')) {
          const j = local.jobs.find((j: any) => j.id === a[0]);
          assert.ok(j); assert.equal(tx.inserted, 0, 'Checkpoint antes del primer INSERT');
          Object.assign(j, { phase: a[1], resume: a[2], checkpoint: JSON.parse(a[3]), attempts: 0,
            retry: clock.now, token: null, expiry: 0, error: null });
          tx.checkpointed = true; calls.push(`checkpoint:${tx.key}`); return 1;
        }
        if (sql.includes("SET phase='ERROR'")) {
          assert.match(sql, /generation=\$5::bigint AND desired_generation=\$5::bigint AND lease_token=\$6::uuid AND NOT superseded/);
          const j = local.jobs.find((j: any) => matches(j, a));
          if (!j) return 0;
          Object.assign(j, { phase: 'ERROR', resume: a[6], superseded: a[7] !== j.revision || a[8] === 'DERIVED_SOURCE_CHANGED',
            error: a[8], token: null, expiry: 0, retry: clock.now + 30_000 * j.attempts });
          return 1;
        }
        if (sql.includes('SET superseded=false')) {
          const j = local.jobs.find((j: any) => j.environment === a[0] && j.graph === a[1] && j.revision === a[2] && j.superseded);
          if (!j) return 0;
          Object.assign(j, { superseded: false, desired: String(BigInt(j.desired) + BigInt(1)), phase: a[3], resume: a[3], error: null });
          return 1;
        }
        assert.fail(`ESCRITURA_NO_SIMULADA:${sql}`);
      };
      try {
        const result = await fn(tx);
        state.jobs = local.jobs; state.committed = local.committed; tx.committed = true;
        calls.push(`commit:${tx.key}`); return result;
      } catch (error) { tx.rolledBack = true; calls.push(`rollback:${tx.key}`); throw error; }
    },
  };
  const jobs = loadReal(JOBS, {
    'node:crypto': { randomUUID: () => `00000000-0000-4000-8000-${String(++state.sequence).padStart(12, '0')}` },
    './detail-cache': { detailPrincipalSchema: { parse: checkPrincipal } },
    './detail-cache-store': { detailCacheEnvironment: () => configuration.environment, assertDetailCacheWrite: (environment: any, p: any) => {
      assert.equal(environment, configuration.environment); checkPrincipal(p); if (p.globalReadOnly) throw Error('DETAIL_CACHE_WRITE_FORBIDDEN');
    } },
    './fast-summary': { GET_GRAPH: 'STAGE_GRAPH_FORBIDDEN', PRODUCTION_GET_GRAPH: graph },
    '../prisma': { prisma: database },
  }, clock, name => { if (name === '../prisma') effects.databaseImports++; });
  const checkpointFor = (p: Phase) => p === 'DETAIL' ? detailCheckpoint() : p === 'SUMMARY' ? summaryCheckpoint()
    : { ...summaryCheckpoint(), runtime: { sourceHash: raw.runtime.source.sourceHash, hashes: plain(runtimeHashes) } };
  const prepare = async (p: Phase, actual: any) => {
    assert.equal(actual, principal); calls.push(`prepare:${p}`);
    await control.beforePreparation?.(p);
    if (control.preparationBarrier) await control.preparationBarrier;
    clock.now += control.elapsed;
    return p === 'DETAIL' ? raw.detail : p === 'SUMMARY' ? raw.summary : raw.runtime;
  };
  const insertAll = async (tx: any, p: Phase) => {
    assert.ok(tx.checkpointed, 'La guarda real debe actualizar el checkpoint en esta TX antes de insertar');
    const stagedJob = tx.local.jobs.find((j: any) => j.revision === '40');
    assert.equal(stagedJob.phase, nextPhase(p));
    assert.deepEqual(stagedJob.checkpoint, checkpointFor(p));
    assert.deepEqual(job().checkpoint, initialCheckpoint(p), 'Checkpoint todavía no visible fuera de la TX nativa');
    for (const period of periods) {
      tx.inserted++; calls.push(`insert:${tx.key}:${p}:${period}`);
      tx.local.committed.push({ phase: p, period });
      if (control.interruptAt && tx.inserted === control.interruptAt) throw Error('INSERT_INTERRUPTED');
    }
  };
  const publish = (p: 'DETAIL' | 'SUMMARY') => async (...args: any[]) => {
    assert.equal(args.length, 3, 'Publicador anual Production, sin chunk/offset Stage');
    const [prepared, actual, beforeInsert] = args;
    assert.equal(prepared, p === 'DETAIL' ? raw.detail : raw.summary); assert.equal(actual, principal);
    assert.equal(typeof beforeInsert, 'function'); calls.push(`publisher:${p}`);
    return database.$transaction(async (tx: any) => {
      await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', nativeLocks[0]);
      calls.push(`native-cas:${p}`);
      await control.beforeNative?.(tx, p);
      if (control.nativeError) throw control.nativeError;
      calls.push(`callback:${tx.key}`);
      await beforeInsert(tx);
      await control.afterFence?.(tx, p);
      await insertAll(tx, p);
      return { published: true, periods: plain(periods) };
    }, { isolationLevel: 'ReadCommitted', timeout: p === 'DETAIL' ? 120_000 : 90_000, maxWait: 15_000 });
  };
  const adapter = {
    PRODUCTION_RUNTIME_FENCES: nativeLocks,
    untouchedNativeExport: 'native-extra-export-preserved',
    prepareProductionRuntimePresentations: (p: any) => prepare('RUNTIME', p),
    readProductionRuntimeSource: async (query: any) => {
      assert.equal(typeof query, 'function');
      await query('SELECT native_production_source LIMIT 1', ['40']);
      calls.push('native-cas:RUNTIME');
      return control.currentSource ?? raw.runtime.source;
    },
    publishProductionRuntimePresentationsFromTransaction: async (tx: any, prepared: any, p: any) => {
      assert.equal(prepared, raw.runtime, 'El puente devuelve el paquete nativo completo sin reconstruirlo');
      assert.equal(prepared.seal, 'exact-runtime-native-seal');
      assert.equal(prepared.rows[11].nativeMetadata.kept, true); assert.equal(p, principal);
      assert.ok(transactions.includes(tx));
      assert.deepEqual(plain(tx.options), { isolationLevel: 'ReadCommitted', timeout: 60_000, maxWait: 15_000 });
      calls.push('publisher:RUNTIME'); await control.beforeNative?.(tx, 'RUNTIME');
      if (control.nativeError) throw control.nativeError;
      await control.afterFence?.(tx, 'RUNTIME'); await insertAll(tx, 'RUNTIME');
      return { complete: true, periods: plain(periods) };
    },
  };
  const workerMocks: Record<string, any> = {
    './types': { sourceHash },
    './derived-publication-jobs': { ...jobs,
      derivedPublicationConfiguration: (p: unknown) => { effects.configurations++; return jobs.derivedPublicationConfiguration(p); },
      claimDerivedPublication: async (p: unknown) => { effects.claims++; return jobs.claimDerivedPublication(p); },
      guardDerivedPublication: async (tx: any, p: any, lease: any, next: any, checkpoint: any) => {
        calls.push(`fence:${tx.key}`);
        await jobs.guardDerivedPublication(tx, p, lease, next, checkpoint);
        if (control.fenceBarrier) await control.fenceBarrier;
        clock.now += control.fenceDelay;
      },
      derivedDatabase: async (p: any) => { clock.now += control.databaseDelay; return jobs.derivedDatabase(p); },
      failDerivedPublication: async (p: any, lease: any, error: any) => {
        failures.push({ lease: plain(lease), message: error.message }); calls.push('fail');
        return jobs.failDerivedPublication(p, lease, error);
      },
    },
    './detail-cache-store': {
      prepareDetailCacheYear: async (year: any, p: any, mode: any) => {
        assert.equal(year, '2026'); assert.equal(mode, 'real'); return prepare('DETAIL', p);
      }, publishDetailCacheYear: publish('DETAIL'),
    },
    './fast-summary-production': {
      prepareProductionFastSummaryYear: async (year: any, p: any) => { assert.equal(year, '2026'); return prepare('SUMMARY', p); },
      publishProductionFastSummaryYear: publish('SUMMARY'),
    },
    './production-runtime-adapter': { loadProductionRuntimeAdapter: async () => { calls.push('bridge'); return adapter; } },
  };
  const worker = loadReal(WORKER, workerMocks, clock);
  return { clock, state, raw, control, calls, transactions, failures, configuration, effects, database, jobs, workerMocks, job,
    checkpointFor, enqueue: (revision: string) => enqueue(state.jobs, revision),
    run: (p: any = principal) => worker.runDerivedPublicationWorker(p) };
}

// 30 tests Production originales + regresiones. Los bucles son escenarios deterministas, no subtests Stage.
test('frontera de imports Production: sin Stage operativo, wallet, red, sesión ni scheduler', () => {
  const source = fs.readFileSync(path.join(root, WORKER), 'utf8');
  const code = source.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, '');
  assert.doesNotMatch(code, /runtime-presentation-stage-producer|prepareStage|publishRuntimePresentations\(|fast-summary-store|readPublishedDetailReports|publishedPeriods|chunk|offset/);
  assert.doesNotMatch(code, /after\(|fetch\(|providers\/|ispgestion|microsoft-graph|next-auth|wallet|createP2|setInterval|DAILY_UTC/i);
  assert.match(code, /BUDGET_MS = 215_000/);
  assert.match(code, /lease\.environment !== 'PRODUCTION'/);
  assert.match(code, /loadProductionRuntimeAdapter\(\)/);
  assert.match(fs.readFileSync(path.join(root, JOBS), 'utf8'), /DERIVED_LEASE_SECONDS = 245/);
});

test('sin trabajo elegible devuelve IDLE y no prepara ni publica', async () => {
  for (const reason of ['sin-fila', 'completado', 'lease-vivo', 'agotado', 'retry']) {
    const h = harness();
    if (reason === 'sin-fila') h.state.jobs = [];
    if (reason === 'completado') h.job().phase = 'COMPLETED';
    if (reason === 'lease-vivo') Object.assign(h.job(), { token: 'otro-worker', expiry: 245_000 });
    if (reason === 'agotado') h.job().attempts = 4;
    if (reason === 'retry') h.job().retry = 30_000;
    assert.deepEqual(plain(await h.run()), { status: 'IDLE', pending: false }, reason);
    assert.ok(!h.calls.some(c => /prepare:|publisher:|fence:|insert:|bridge/.test(c)), reason);
    assert.equal(h.clock.timers.size, 0);
  }
});

test('lease STAGING se rechaza antes de cualquier preparación, incluso con imports disponibles', async () => {
  const h = harness();
  const worker = loadReal(WORKER, { ...h.workerMocks, './derived-publication-jobs': {
    ...h.workerMocks['./derived-publication-jobs'], claimDerivedPublication: async () => ({ environment: 'STAGING', phase: 'DETAIL', revision: '40' }),
  } }, h.clock);
  await assert.rejects(() => worker.runDerivedPublicationWorker(principal), /DERIVED_ENVIRONMENT_REQUIRED/);
  assert.deepEqual(h.calls, []); assert.equal(h.clock.timers.size, 0); assert.deepEqual(h.state.committed, []);
});

test('configuración STAGING se excluye antes de import DB, claim, lease, attempts y supersession', async () => {
  for (const phase of phases) {
    const h = harness(phase);
    h.configuration.environment = 'STAGING';
    Object.assign(h.state.identity, { db: 'io_staging_finanzas', usr: 'io_staging_finanzas' });
    const older = h.enqueue('39');
    Object.assign(older, { id: '00000000-0000-4000-8000-000000000039', environment: 'STAGING',
      graph: 'STAGE_GRAPH_FORBIDDEN', attempts: 2, token: 'existing-stage-lease', expiry: 245_000 });
    Object.assign(h.job(), { environment: 'STAGING', graph: 'STAGE_GRAPH_FORBIDDEN', attempts: 1 });
    const before = plain(h.state);
    await assert.rejects(() => h.run(), /^Error: DERIVED_ENVIRONMENT_REQUIRED$/);
    assert.deepEqual(h.effects, { configurations: 1, claims: 0, databaseImports: 0, supersessions: 0 });
    assert.deepEqual(h.state, before, 'Ni la lease previa ni attempts/supersession se alteran');
    assert.deepEqual(h.calls, []); assert.deepEqual(h.transactions, []); assert.deepEqual(h.failures, []);
    assert.equal(h.clock.sequence, 0); assert.equal(h.clock.timers.size, 0);
  }
});

test('configuración de entorno nulo se excluye antes de import DB, claim, lease, attempts y supersession', async () => {
  for (const phase of phases) {
    const h = harness(phase);
    h.configuration.environment = null;
    const older = h.enqueue('39');
    Object.assign(older, { id: '00000000-0000-4000-8000-000000000039', attempts: 2,
      token: 'existing-production-lease', expiry: 245_000 });
    h.job().attempts = 1;
    const before = plain(h.state);
    await assert.rejects(() => h.run(), /^Error: DERIVED_ENVIRONMENT_REQUIRED$/);
    assert.deepEqual(h.effects, { configurations: 1, claims: 0, databaseImports: 0, supersessions: 0 });
    assert.deepEqual(h.state, before, 'El gate nulo conserva toda la cola y la lease previa');
    assert.deepEqual(h.calls, []); assert.deepEqual(h.transactions, []); assert.deepEqual(h.failures, []);
    assert.equal(h.clock.sequence, 0); assert.equal(h.clock.timers.size, 0);
  }
});

test('configuración Production permite el claim real con lease 245s antes de preparar y conserva publicación nativa', async () => {
  const h = harness(), barrier = deferred();
  const older = h.enqueue('39');
  Object.assign(older, { id: '00000000-0000-4000-8000-000000000039', attempts: 2,
    token: 'existing-production-lease', expiry: 245_000 });
  h.control.preparationBarrier = barrier.promise;
  const pending = h.run(); await drain();
  try {
    assert.deepEqual(h.effects, { configurations: 1, claims: 1, databaseImports: 1, supersessions: 1 });
    assert.equal(h.job().attempts, 1); assert.match(h.job().token, /^[0-9a-f-]{36}$/);
    assert.equal(h.job().expiry, 245_000); assert.equal(h.job().superseded, false);
    const superseded = h.state.jobs.find((j: { revision: string }) => j.revision === '39');
    assert.equal(superseded.superseded, true); assert.equal(superseded.token, null); assert.equal(superseded.expiry, 0);
    assert.equal(h.transactions.length, 1); assert.ok(h.transactions[0].committed);
    assert.ok(h.calls.indexOf('claim') < h.calls.indexOf('prepare:DETAIL'));
    assert.deepEqual(h.state.committed, []); assert.deepEqual(h.failures, []);
  } finally { barrier.release(); }
  assert.deepEqual(plain(await pending), { status: 'PENDING', pending: true, revision: '40', phase: 'SUMMARY' });
  assert.deepEqual(h.job().checkpoint, detailCheckpoint()); assert.equal(h.state.committed.length, 12);
  assert.equal(h.clock.timers.size, 0);
});

test('DETAIL publica los doce reportes y conserva hashes exactos y fastSourcePin en SUMMARY', async () => {
  const h = harness('DETAIL'); const result = await h.run();
  assert.deepEqual(plain(result), { status: 'PENDING', pending: true, revision: '40', phase: 'SUMMARY' });
  assert.deepEqual(h.job().checkpoint, detailCheckpoint());
  assert.equal(new Set(h.job().checkpoint.detail.hashes.map((r: any) => r.hash)).size, 12);
  assert.deepEqual(h.state.committed, periods.map(period => ({ phase: 'DETAIL', period })));
  assert.equal(h.calls.filter(c => c.startsWith('prepare:')).length, 1);
  assert.ok(!h.calls.includes('bridge')); assert.equal(h.job().attempts, 0); assert.equal(h.job().token, null);
});

test('SUMMARY usa solamente el paquete Production completo y preserva el checkpoint DETAIL', async () => {
  const h = harness('SUMMARY'); const before = plain(h.job().checkpoint.detail);
  assert.equal((await h.run()).phase, 'RUNTIME'); assert.deepEqual(h.job().checkpoint, summaryCheckpoint());
  assert.deepEqual(h.job().checkpoint.detail, before); assert.equal(h.job().checkpoint.detail.fastSourcePin, fastPin);
  assert.deepEqual(h.job().checkpoint.summary.hashes, summaryHashes);
  assert.deepEqual(h.calls.filter(c => c.startsWith('prepare:')), ['prepare:SUMMARY']);
  assert.equal(h.state.committed.length, 12); assert.ok(!h.calls.includes('bridge'));
});

test('RUNTIME conserva el DTO nativo, orden de locks, CAS de fuente y TX acotada antes de COMPLETED', async () => {
  const h = harness('RUNTIME'); const result = await h.run();
  assert.deepEqual(plain(result), { status: 'COMPLETED', pending: false, revision: '40', phase: 'COMPLETED' });
  assert.deepEqual(h.job().checkpoint, h.checkpointFor('RUNTIME'));
  const nativeTx = h.transactions.find(tx => tx.checkpointed);
  assert.ok(nativeTx.committed); assert.equal(nativeTx.inserted, 12);
  const sourceAt = h.calls.indexOf('native-source-query');
  assert.deepEqual(h.calls.slice(h.calls.indexOf('bridge'), sourceAt).filter(c => c.startsWith('lock:')), nativeLocks.map(lock => `lock:${lock}`));
  assert.ok(sourceAt < h.calls.indexOf(`fence:${nativeTx.key}`));
  assert.ok(h.calls.indexOf(`checkpoint:${nativeTx.key}`) < h.calls.indexOf('publisher:RUNTIME'));
  assert.equal(h.job().resume, 'RUNTIME'); assert.equal(h.clock.timers.size, 0);
});

test('tres invocaciones ejecutan una sola fase cada una y la cuarta es noop IDLE', async () => {
  const h = harness();
  // Cada fase tiene su propio checkpoint inicial ya comprometido.
  for (const expected of ['SUMMARY', 'RUNTIME', 'COMPLETED']) assert.equal((await h.run()).phase, expected);
  assert.deepEqual(h.calls.filter(c => c.startsWith('prepare:')), ['prepare:DETAIL', 'prepare:SUMMARY', 'prepare:RUNTIME']);
  assert.equal(h.state.committed.length, 12 * phases.length);
  assert.equal((await h.run()).status, 'IDLE');
  assert.equal(h.job().checkpoint.detail.hashes.length, 12); assert.equal(h.job().checkpoint.detail.fastSourcePin, fastPin);
});

test('callback nativo y checkpoint usan la misma TX antes de todos los INSERT de cada fase', async () => {
  for (const phase of phases) {
    const h = harness(phase); await h.run();
    const tx = h.transactions.find(t => t.checkpointed);
    assert.ok(tx && tx.committed); assert.equal(tx.inserted, 12);
    const fenceAt = h.calls.indexOf(`fence:${tx.key}`), checkpointAt = h.calls.indexOf(`checkpoint:${tx.key}`);
    const firstInsert = h.calls.findIndex(c => c.startsWith(`insert:${tx.key}:`));
    assert.ok(h.calls.indexOf(`native-cas:${phase}`) < fenceAt); assert.ok(fenceAt < checkpointAt && checkpointAt < firstInsert);
    assert.equal(h.calls.filter(c => c.startsWith('fence:')).length, 1);
    if (phase !== 'RUNTIME') assert.ok(h.calls.indexOf(`callback:${tx.key}`) < fenceAt);
    assert.equal(tx.options.timeout, phase === 'DETAIL' ? 120_000 : phase === 'SUMMARY' ? 90_000 : 60_000);
    assert.equal(tx.options.maxWait, 15_000);
  }
});

test('fallo de INSERT revierte los doce derivados y el checkpoint, y reintenta la misma fase', async () => {
  for (const phase of phases) for (const after of [1, 6, 12]) {
    const h = harness(phase), before = plain(h.job().checkpoint); h.control.interruptAt = after;
    const result = await h.run();
    assert.equal(result.status, 'ERROR'); assert.equal(result.error, 'DERIVED_FAILED'); assert.equal(result.phase, phase);
    assert.deepEqual(h.state.committed, []); assert.deepEqual(h.job().checkpoint, before);
    assert.equal(h.job().phase, 'ERROR'); assert.equal(h.job().resume, phase);
    assert.ok(h.transactions.find(tx => tx.checkpointed && tx.rolledBack));
    h.control.interruptAt = 0; h.clock.now = h.job().retry;
    assert.equal((await h.run()).phase, nextPhase(phase)); assert.equal(h.state.committed.length, 12);
    assert.equal(h.job().checkpoint.detail.hashes.length, 12); assert.equal(h.job().checkpoint.detail.fastSourcePin, fastPin);
  }
});

test('contratos reales de los publicadores colocan callback tras CAS y antes de INSERT en su TX', () => {
  for (const [file, fn] of [['detail-cache-store.ts', 'publishDetailCacheYear'], ['fast-summary-production.ts', 'publishProductionFastSummaryYear']]) {
    const full = fs.readFileSync(path.join(root, 'lib/rentabilidad', file), 'utf8');
    const source = full.slice(full.indexOf(`export async function ${fn}`));
    const callback = source.indexOf('await beforeInsert(tx)');
    assert.ok(source.indexOf('$transaction(async tx') >= 0, file);
    assert.ok(source.indexOf('pg_advisory_xact_lock') < callback, file);
    assert.ok(source.indexOf('SOURCE_CHANGED') < callback, file);
    assert.ok(callback >= 0 && callback < source.indexOf('INSERT INTO'), file);
  }
  const worker = fs.readFileSync(path.join(root, WORKER), 'utf8');
  assert.ok(worker.indexOf("await fence('COMPLETED'") < worker.indexOf('await native.publishProductionRuntimePresentationsFromTransaction(tx, prepared, principal)'));
  assert.match(worker, /await db\.\$transaction\(async tx/);
  const runtime = fs.readFileSync(path.join(root, 'lib/rentabilidad/runtime-presentation-production.ts'), 'utf8');
  const native = runtime.slice(runtime.indexOf('export async function publishProductionRuntimePresentationsFromTransaction'));
  assert.ok(native.indexOf('sourceHash(current)') < native.indexOf('INSERT INTO'));
  assert.doesNotMatch(native.slice(0, native.indexOf('export async function publishProductionRuntimePresentations(')), /\$transaction\(/);
});

test('errores privados del publicador se sanitizan sin filtrar SQL, URL ni credenciales', async () => {
  for (const phase of phases) {
    const h = harness(phase); h.control.nativeError = Error('postgresql://secret@host/private SQL OCR wallet');
    const result = await h.run(); assert.equal(result.status, 'ERROR'); assert.equal(result.error, 'DERIVED_FAILED');
    assert.doesNotMatch(JSON.stringify({ result, jobs: h.state.jobs }), /secret|postgresql|SQL OCR|wallet/);
    assert.equal(h.state.committed.length, 0); assert.deepEqual(h.job().checkpoint, initialCheckpoint(phase));
  }
});

test('DETAIL con revisión o entorno de preparación cambiado conserva resultado SUPERSEDED', async () => {
  for (const patch of [{ revision: '41' }, { environment: 'STAGING' }]) {
    const h = harness('DETAIL'); Object.assign(h.raw.detail, patch);
    const result = await h.run(); assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
    assert.equal(result.phase, 'DETAIL'); assert.ok(!h.calls.includes('publisher:DETAIL'));
    assert.deepEqual(h.job().checkpoint, {}); assert.equal(h.state.committed.length, 0);
  }
});

test('SUMMARY rechaza revisión o fastSourcePin distintos sin perder los doce hashes DETAIL', async () => {
  for (const patch of [{ revision: '41' }, { sourcePin: '0'.repeat(64) }]) {
    const h = harness('SUMMARY'), before = plain(h.job().checkpoint); Object.assign(h.raw.summary, patch);
    const result = await h.run(); assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
    assert.ok(!h.calls.includes('publisher:SUMMARY')); assert.deepEqual(h.job().checkpoint, before);
    assert.equal(h.state.committed.length, 0); assert.equal(h.job().checkpoint.detail.hashes.length, 12);
  }
});

test('RUNTIME con revisión cambiada durante preparación no abre TX de publicación', async () => {
  const h = harness('RUNTIME'); h.raw.runtime.source.revision = '41'; const before = plain(h.job().checkpoint);
  const result = await h.run(); assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
  assert.ok(!h.calls.includes('native-source-query')); assert.ok(!h.calls.includes('publisher:RUNTIME'));
  assert.deepEqual(h.job().checkpoint, before); assert.equal(h.state.committed.length, 0);
});

test('CAS RUNTIME compara toda la fuente, incluidos publication y doce heads aunque sourceHash coincida', async () => {
  for (const mutate of [
    (s: any) => { s.sourceHash = '0'.repeat(64); },
    (s: any) => { s.publication.version++; },
    (s: any) => { s.heads[11].detailHash = '0'.repeat(64); },
    (s: any) => { s.heads[0].summaryHash = '0'.repeat(64); },
  ]) {
    const h = harness('RUNTIME'), current = plain(h.raw.runtime.source); mutate(current); h.control.currentSource = current;
    const result = await h.run(); assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
    assert.ok(!h.calls.some(c => c.startsWith('fence:'))); assert.ok(!h.calls.includes('publisher:RUNTIME'));
    assert.deepEqual(h.job().checkpoint, summaryCheckpoint()); assert.equal(h.state.committed.length, 0);
  }
});

test('cambio nativo dentro de la TX nunca convierte el resultado en COMPLETED ni conserva checkpoint parcial', async () => {
  for (const phase of phases) {
    const h = harness(phase), before = plain(h.job().checkpoint);
    h.control.nativeError = Error(phase === 'DETAIL' ? 'DETAIL_CACHE_SOURCE_CHANGED' : phase === 'SUMMARY' ? 'FAST_SUMMARY_SOURCE_CHANGED' : 'RUNTIME_PRESENTATION_SOURCE_CHANGED');
    const result = await h.run(); assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
    assert.equal(result.phase, phase); assert.deepEqual(h.job().checkpoint, before); assert.equal(h.state.committed.length, 0);
    assert.equal(h.job().phase, phase, 'El fail real reencola la fuente actual en su misma fase');
    assert.equal(h.job().desired, '2');
  }
});

test('revisión nueva durante preparación supersede la vieja y encola sólo la fuente actual', async () => {
  const h = harness('DETAIL');
  h.control.beforePreparation = () => { h.state.revision = '41'; h.enqueue('41'); h.raw.detail.revision = '41'; };
  const result = await h.run(); assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.revision, '40');
  assert.equal(result.error, 'DERIVED_SOURCE_CHANGED'); assert.equal(h.job().superseded, true);
  const current = h.state.jobs.find((j: any) => j.revision === '41'); assert.ok(current); assert.equal(current.phase, 'DETAIL');
  assert.equal(h.state.jobs.length, 2); assert.deepEqual(h.state.committed, []); assert.deepEqual(h.job().checkpoint, {});
});

test('identidad exacta Production falla en claim o callback sin INSERT ni checkpoint', async () => {
  for (const patch of [{ db: 'io_staging_finanzas' }, { usr: 'io_staging_finanzas' }, { port: 5433 }, { port: null },
    { ro: 'on' }, { isolation: 'serializable' }, { replication: 'replica' }]) {
    const early = harness(); Object.assign(early.state.identity, patch);
    await assert.rejects(() => early.run(), /DERIVED_IDENTITY_REQUIRED/); assert.equal(early.state.committed.length, 0);
    for (const phase of phases) {
      const h = harness(phase), before = plain(h.job().checkpoint);
      h.control.beforePreparation = () => { Object.assign(h.state.identity, patch); };
      // La misma autorización viva protege fail: no se inventa un status de éxito al perder identidad.
      await assert.rejects(() => h.run(), /DERIVED_IDENTITY_REQUIRED/);
      assert.equal(h.state.committed.length, 0); assert.deepEqual(h.job().checkpoint, before);
    }
  }
});

test('owner-3 activo se comprueba en claim, callback y fail sin bypass tras revocación', async () => {
  const early = harness(); early.state.active = false;
  await assert.rejects(() => early.run(), /DERIVED_OWNER_REQUIRED/);
  assert.ok(!early.calls.some(c => c.startsWith('prepare:')));
  for (const phase of phases) {
    const h = harness(phase), before = plain(h.job().checkpoint);
    h.control.beforePreparation = () => { h.state.active = false; };
    await assert.rejects(() => h.run(), /DERIVED_OWNER_REQUIRED/);
    assert.equal(h.state.committed.length, 0); assert.deepEqual(h.job().checkpoint, before);
  }
});

test('principal actor/owner, no impersonation y globalReadOnly son obligatorios antes de preparar', async () => {
  for (const patch of [{ actorId: 4 }, { principalId: 4 }, { isImpersonating: true }, { globalReadOnly: true }]) {
    const h = harness(); await assert.rejects(() => h.run({ ...principal, ...patch }));
    assert.ok(!h.calls.some(c => c.startsWith('prepare:'))); assert.deepEqual(h.state.committed, []);
    assert.deepEqual(h.job().checkpoint, {});
  }
});

test('CAS de token, generación, desired, fase o superseded falla cerrado dentro de la TX', async () => {
  for (const phase of phases) for (const patch of [{ token: 'successor-token' }, { generation: '2' }, { desired: '2' },
    { phase: 'COMPLETED' }, { superseded: true }, { graph: 'otro-graph' }]) {
    const h = harness(phase), before = plain(h.job().checkpoint);
    // DETAIL/SUMMARY invalidan antes del callback; RUNTIME invalida antes de leer su fuente nativa.
    const invalidate = (tx: any) => {
      Object.assign(tx.local.jobs.find((j: any) => j.revision === '40'), patch); Object.assign(h.job(), patch);
    };
    if (phase === 'RUNTIME') {
      h.control.beforePreparation = () => { Object.assign(h.job(), patch); };
    } else h.control.beforeNative = invalidate;
    const result = await h.run(); assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
    assert.equal(h.state.committed.length, 0); assert.deepEqual(h.job().checkpoint, before);
    assert.ok(!h.calls.some(c => c.startsWith('insert:')));
  }
});

test('lease vencido en el callback real se cerca antes de checkpoint e INSERT en las tres fases', async () => {
  for (const phase of phases) {
    const h = harness(phase), before = plain(h.job().checkpoint);
    h.control.beforePreparation = () => { h.job().expiry = h.clock.now; };
    const result = await h.run();
    assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
    assert.equal(result.phase, phase); assert.deepEqual(h.job().checkpoint, before);
    assert.ok(!h.transactions.some(tx => tx.checkpointed)); assert.equal(h.state.committed.length, 0);
  }
});

test('la guarda real detecta revisión viva distinta tras preparar y antes de avanzar el checkpoint', async () => {
  for (const phase of phases) {
    const h = harness(phase), before = plain(h.job().checkpoint);
    h.control.beforePreparation = () => { h.state.revision = '41'; };
    // El paquete preparado mantiene revisión 40: sólo la guarda viva puede detectar este cambio.
    const result = await h.run();
    assert.equal(result.status, 'SUPERSEDED'); assert.equal(result.error, 'DERIVED_SOURCE_CHANGED');
    assert.equal(result.revision, '40'); assert.equal(result.phase, phase);
    assert.ok(!h.transactions.some(tx => tx.checkpointed)); assert.equal(h.state.committed.length, 0);
    assert.deepEqual(h.job().checkpoint, before); assert.equal(h.job().superseded, true);
    assert.equal(h.state.jobs.find((j: any) => j.revision === '41').phase, 'DETAIL');
  }
});

test('lease real de 245s vence sin espera: se reclama sucesor y el token anterior no publica', async () => {
  const h = harness(); assert.equal(h.jobs.DERIVED_LEASE_SECONDS, 245);
  const first = await h.jobs.claimDerivedPublication(principal); assert.ok(first);
  assert.equal(h.job().expiry, 245_000); assert.equal(await h.jobs.claimDerivedPublication(principal), null);
  h.clock.now = 245_000; const second = await h.jobs.claimDerivedPublication(principal);
  assert.ok(second); assert.notEqual(second.token, first.token);
  await assert.rejects(() => h.database.$transaction(async (tx: any) => {
    await h.jobs.guardDerivedPublication(tx, principal, first, 'SUMMARY', detailCheckpoint());
    tx.local.committed.push({ phase: 'DETAIL', period: periods[0] });
  }), /DERIVED_FENCED/);
  assert.deepEqual(h.job().checkpoint, {}); assert.deepEqual(h.state.committed, []);
  await h.database.$transaction(async (tx: any) => {
    await h.jobs.guardDerivedPublication(tx, principal, second, 'SUMMARY', detailCheckpoint());
    tx.local.committed.push(...periods.map(period => ({ phase: 'DETAIL', period })));
  });
  assert.deepEqual(h.job().checkpoint, detailCheckpoint()); assert.equal(h.state.committed.length, 12);
});

test('presupuesto 215s reserva timeout nativo por fase y rechaza exactamente el límite de preparación', async () => {
  for (const phase of phases) {
    const limit = BUDGET - reserves[phase] - MARGIN;
    const timely = harness(phase); timely.control.elapsed = limit - 1;
    assert.equal((await timely.run()).phase, nextPhase(phase)); assert.equal(timely.state.committed.length, 12);
    for (const elapsed of [limit, limit + 1]) {
      const late = harness(phase); late.control.elapsed = elapsed;
      const result = await late.run(); assert.equal(result.status, 'ERROR'); assert.equal(result.error, 'DERIVED_BUDGET_EXCEEDED');
      assert.ok(!late.calls.some(c => c.startsWith('publisher:') || c.startsWith('fence:')));
      assert.equal(late.state.committed.length, 0); assert.deepEqual(late.job().checkpoint, initialCheckpoint(phase));
      assert.equal(late.clock.timers.size, 0);
    }
  }
  for (const elapsed of [95_700, 125_000, 130_000]) {
    const h = harness('RUNTIME'); h.control.elapsed = elapsed;
    assert.equal((await h.run()).status, 'COMPLETED'); assert.equal(h.state.committed.length, 12);
  }
});

test('tiempo de claim y adquisición de DB también consume el presupuesto, sin publicar tarde', async () => {
  for (const phase of phases) {
    const h = harness(phase); h.control.claimDelay = 1_000;
    h.control.elapsed = BUDGET - reserves[phase] - MARGIN - h.control.claimDelay;
    assert.equal((await h.run()).error, 'DERIVED_BUDGET_EXCEEDED'); assert.equal(h.state.committed.length, 0);
  }
  const runtime = harness('RUNTIME'); runtime.control.elapsed = 130_000; runtime.control.databaseDelay = 5_000;
  assert.equal((await runtime.run()).error, 'DERIVED_BUDGET_EXCEEDED');
  assert.ok(!runtime.calls.includes('native-source-query')); assert.equal(runtime.state.committed.length, 0);
});

test('recomprobación de presupuesto tras esperar la guarda revierte checkpoint antes del primer INSERT', async () => {
  for (const phase of phases) {
    const h = harness(phase), before = plain(h.job().checkpoint);
    h.control.elapsed = 1_000; h.control.fenceDelay = BUDGET - MARGIN - h.control.elapsed;
    const result = await h.run(); assert.equal(result.status, 'ERROR'); assert.equal(result.error, 'DERIVED_BUDGET_EXCEEDED');
    assert.ok(h.transactions.find(tx => tx.checkpointed && tx.rolledBack));
    assert.ok(!h.calls.some(c => c.startsWith('insert:'))); assert.deepEqual(h.state.committed, []);
    assert.deepEqual(h.job().checkpoint, before); assert.equal(h.clock.timers.size, 0);
  }
});

test('carrera de timeout a 215s durante preparación no permite publicar al resolver la Promise vieja', async () => {
  for (const phase of phases) {
    const h = harness(phase), barrier = deferred(), before = plain(h.job().checkpoint);
    h.control.preparationBarrier = barrier.promise;
    const pending = h.run(); await drain();
    assert.equal(h.clock.timers.size, 1); assert.equal([...h.clock.timers.values()][0].delay, BUDGET);
    h.clock.now = BUDGET; h.clock.expire();
    const result = await pending; assert.equal(result.error, 'DERIVED_BUDGET_EXCEEDED');
    barrier.release(); await drain();
    assert.ok(!h.calls.some(c => c.startsWith('publisher:') || c.startsWith('insert:')));
    assert.deepEqual(h.state.committed, []); assert.deepEqual(h.job().checkpoint, before);
    assert.equal(h.failures.length, 1); assert.equal(h.clock.timers.size, 0);
  }
});

test('carrera de timeout con checkpoint todavía en TX no hace INSERT ni commit tardío', async () => {
  for (const phase of phases) {
    const h = harness(phase), barrier = deferred(), before = plain(h.job().checkpoint);
    h.control.fenceBarrier = barrier.promise; h.control.elapsed = 1_000;
    const pending = h.run(); await drain(); assert.ok(h.transactions.some(tx => tx.checkpointed));
    assert.deepEqual(h.job().checkpoint, before, 'El checkpoint en curso no salió de la TX');
    h.clock.now = BUDGET; h.clock.expire(); assert.equal((await pending).error, 'DERIVED_BUDGET_EXCEEDED');
    barrier.release(); await drain();
    assert.ok(h.transactions.some(tx => tx.checkpointed && tx.rolledBack));
    assert.deepEqual(h.state.committed, []); assert.deepEqual(h.job().checkpoint, before);
    assert.equal(h.failures.length, 1); assert.equal(h.clock.timers.size, 0);
  }
});

test('failure CAS de un worker viejo no altera checkpoint, token ni COMPLETED del sucesor', async () => {
  for (const sourceError of [false, true]) {
    const h = harness('RUNTIME'), lease = await h.jobs.claimDerivedPublication(principal);
    Object.assign(h.job(), { phase: 'COMPLETED', desired: '2', generation: '2', token: 'successor-token',
      checkpoint: h.checkpointFor('RUNTIME'), attempts: 0, expiry: h.clock.now + 245_000 });
    const successor = plain(h.job());
    await h.jobs.failDerivedPublication(principal, lease, Error(sourceError ? 'RUNTIME_PRESENTATION_SOURCE_CHANGED' : 'INSERT_INTERRUPTED'));
    assert.deepEqual(h.job(), successor); assert.equal(h.job().checkpoint.detail.hashes.length, 12);
    assert.equal(h.job().checkpoint.detail.fastSourcePin, fastPin); assert.equal(h.state.committed.length, 0);
  }
});

async function runtimeAdapterHarness(row: Record<string, unknown> = { period: '2026-11', hash: 'a'.repeat(64) }, nativeError?: Error) {
  const prepared = { schema: 'native-schema', source: { revision: '29', fingerprint: 'native-source' },
    rows: [row], seal: { hash: 'native-seal', heads: ['native-head'] }, extraNativeMetadata: { preserved: true } };
  let preparations = 0;
  const read = async () => prepared.source;
  const publish = async () => prepared;
  const fences = ['native-runtime-fence'];
  const module = loadReal(ADAPTER, { './runtime-presentation-production': {
    PRODUCTION_RUNTIME_FENCES: fences, readProductionRuntimeSource: read,
    publishProductionRuntimePresentationsFromTransaction: publish,
    prepareProductionRuntimePresentations: async (owner: unknown) => {
      assert.equal(owner, principal); preparations++;
      if (nativeError) throw nativeError;
      return prepared;
    },
  } }, new Clock());
  return { adapter: await module.loadProductionRuntimeAdapter(), prepared, read, publish, fences,
    preparations: () => preparations };
}

test('adaptador Production conserva paquete nativo íntegro y prepara una sola vez sin recalcular sellos', async () => {
  const h = await runtimeAdapterHarness();
  const result = await h.adapter.prepareProductionRuntimePresentations(principal);
  assert.deepEqual(plain(result), plain(h.prepared));
  assert.equal(result.rows[0], h.prepared.rows[0]);
  assert.equal(result.source, h.prepared.source); assert.equal(result.seal, h.prepared.seal);
  assert.equal(result.extraNativeMetadata, h.prepared.extraNativeMetadata); assert.equal(h.preparations(), 1);
  assert.equal(h.adapter.readProductionRuntimeSource, h.read);
  assert.equal(h.adapter.publishProductionRuntimePresentationsFromTransaction, h.publish);
  assert.equal(h.adapter.PRODUCTION_RUNTIME_FENCES, h.fences);
});

test('adaptador Production rechaza periodo ausente sin imputarlo desde otro documento', async () => {
  const h = await runtimeAdapterHarness({ hash: 'a'.repeat(64) });
  await assert.rejects(h.adapter.prepareProductionRuntimePresentations(principal), /RUNTIME_PRESENTATION_COVERAGE_REQUIRED/);
  assert.equal(h.preparations(), 1); assert.ok(!Object.hasOwn(h.prepared.rows[0], 'period'));
});

test('adaptador Production rechaza periodo nulo, no textual o fuera de cobertura 2026', async () => {
  for (const period of [null, 202611, '', '2025-11', '2026-00', '2026-13', '2026-1']) {
    const h = await runtimeAdapterHarness({ period, hash: 'a'.repeat(64) });
    await assert.rejects(h.adapter.prepareProductionRuntimePresentations(principal), /RUNTIME_PRESENTATION_COVERAGE_REQUIRED/);
    assert.equal(h.preparations(), 1);
  }
});

test('adaptador Production rechaza hash ausente o inválido, sin casts para estrechar filas', async () => {
  for (const row of [{ period: '2026-11' }, { period: '2026-11', hash: null },
    { period: '2026-11', hash: 'short' }, { period: '2026-11', hash: 'G'.repeat(64) }]) {
    const h = await runtimeAdapterHarness(row);
    await assert.rejects(h.adapter.prepareProductionRuntimePresentations(principal), /RUNTIME_PRESENTATION_COVERAGE_REQUIRED/);
  }
  const source = fs.readFileSync(path.join(root, ADAPTER), 'utf8');
  assert.doesNotMatch(source, /\bas\s+(?:unknown|any|ProductionRuntimePrepared|ValidRuntimeRow)\b|\bany\b/);
  assert.match(source, /row is ValidRuntimeRow/);
});

test('adaptador Production conserva el rechazo nativo de cobertura o sellos sin segunda preparación', async () => {
  const nativeError = Error('NATIVE_SEAL_REJECTED');
  const h = await runtimeAdapterHarness(undefined, nativeError);
  await assert.rejects(h.adapter.prepareProductionRuntimePresentations(principal), error => error === nativeError);
  assert.equal(h.preparations(), 1);
});
