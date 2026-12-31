import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { runInNewContext } from 'node:vm'
import { Prisma } from '@prisma/client'
import ts from 'typescript'
import * as crypto from 'node:crypto'
import * as contract from '../lib/finanzas/conciliar-rebuild-contract'

const ACTOR = 41
const KEY = '11111111-1111-4111-8111-111111111111'
const OTHER_KEY = '22222222-2222-4222-8222-222222222222'
const DATE = '2026-12-31T08:45:00.000Z'
const COMMAND = { action: 'reconstruir_bandeja', idempotencyKey: KEY }
const RESPONSE = { action: 'reconstruir_bandeja', operationId: OTHER_KEY, rows: 9, emitted: 3, rebuiltAt: DATE, projectionVersion: '8', confirmed: 0, idempotent: false }
const serviceSource = readFileSync('lib/finanzas/conciliar-manual-rebuild.ts', 'utf8')
const localRequire = createRequire(import.meta.url)

test('closed pure command accepts only action and a normalized UUID without mutating input', () => {
  const raw = { idempotencyKey: KEY.toUpperCase(), action: 'reconstruir_bandeja' }
  const before = JSON.stringify(raw)
  assert.deepEqual(contract.parseConciliarRebuildCommand(raw), COMMAND)
  assert.equal(JSON.stringify(raw), before)
  assert.deepEqual(contract.parseConciliarRebuildCommand(Object.assign(Object.create(null), COMMAND)), COMMAND)
})

for (const [key, value] of Object.entries({
  actorId: ACTOR, actorRealId: 3, actorEffectiveId: ACTOR, importe: 100, importeCentimos: 100,
  fuente: 'cliente', source: { kind: 'COBRO_PROPUESTA' }, items: [], responseView: {},
  confirmed: true, confirmacion: true, capability: 'manual', requireCompletePopulation: true,
  preparationToken: 'client', environment: 'staging', force: true, dryRun: false,
})) test(`closed command rejects extra ${key}`, () => {
  assert.throws(() => contract.parseConciliarRebuildCommand({ ...COMMAND, [key]: value }), contract.ConciliarRebuildValidationError)
})

for (const raw of [null, [], 'reconstruir_bandeja', {}, { action: 'reconstruir_bandeja' }, { idempotencyKey: KEY },
  { ...COMMAND, action: 'confirmar' }, { ...COMMAND, idempotencyKey: null }, { ...COMMAND, idempotencyKey: 1 },
  { ...COMMAND, idempotencyKey: ` ${KEY}` }, { ...COMMAND, idempotencyKey: KEY.replace(/-/g, '') },
  Object.create(COMMAND), new Date(DATE)]) test(`invalid manual command: ${String(raw)}`, () => {
  assert.throws(() => contract.parseConciliarRebuildCommand(raw), contract.ConciliarRebuildValidationError)
})

test('closed parser also rejects symbols, non-enumerable fields and accessors without executing them', () => {
  assert.throws(() => contract.parseConciliarRebuildCommand({ ...COMMAND, [Symbol('actor')]: ACTOR }))
  const hidden = { ...COMMAND }; Object.defineProperty(hidden, 'actorId', { value: ACTOR })
  assert.throws(() => contract.parseConciliarRebuildCommand(hidden))
  let read = false
  const accessor = { idempotencyKey: KEY }
  Object.defineProperty(accessor, 'action', { enumerable: true, get: () => { read = true; return 'reconstruir_bandeja' } })
  assert.throws(() => contract.parseConciliarRebuildCommand(accessor)); assert.equal(read, false)
})

test('pure UI response is an exact historical summary with confirmed zero and bigint-safe version', () => {
  assert.deepEqual(contract.parseConciliarRebuildResponse(RESPONSE), RESPONSE)
  assert.deepEqual(contract.parseConciliarRebuildResponse({ ...RESPONSE, projectionVersion: '9223372036854775807', idempotent: true }),
    { ...RESPONSE, projectionVersion: '9223372036854775807', idempotent: true })
  const source = readFileSync('lib/finanzas/conciliar-rebuild-contract.ts', 'utf8')
  assert.doesNotMatch(source, /^import |process\.env|prisma|fetch\(|setTimeout|next\//m)
})

for (const override of [
  { projection: {} }, { actorId: ACTOR }, { confirmed: 1 }, { confirmed: true }, { idempotent: 1 },
  { rows: -1 }, { rows: 1.5 }, { rows: '9' }, { rows: NaN }, { rows: -0 }, { emitted: Infinity },
  { projectionVersion: '0' }, { projectionVersion: '08' }, { projectionVersion: 8 }, { projectionVersion: '9223372036854775808' },
  { rebuiltAt: '2026-02-30T08:45:00.000Z' }, { rebuiltAt: '2026-12-31' }, { operationId: 'not-uuid' }, { action: 'confirmar' },
]) test(`invalid UI summary ${JSON.stringify(override)}`, () => {
  assert.throws(() => contract.parseConciliarRebuildResponse({ ...RESPONSE, ...override }))
})

type MemoryReceipt = { id: string; requestHash: string; state: string; result: unknown; beforeVersion: string; afterVersion: string }
type State = { version: string; dirty: boolean; rows: number; proposals: number; receipts: Record<string, MemoryReceipt>; audit: unknown[] }
type Failure = 'materializer' | 'projection' | 'receipt' | 'audit' | 'commit'
type FixtureOptions = { acting?: boolean; fail?: Failure; conflicts?: number; error?: unknown; revokeAfterConflict?: boolean }

/** Executes the unmodified TS service plus installed Prisma middleware and its
 * actual transaction/audit ALS wrapper. Only persistence and existing business
 * dependencies are finite memory fixtures; no .env, SQL server or auth session. */
function harness(options: FixtureOptions = {}) {
  let state: State = { version: '7', dirty: true, rows: 2, proposals: 0, receipts: {}, audit: [] }
  const events: string[] = [], statements: Array<{ sql: string; values: unknown[] }> = []
  const cache = new Map<string, any>()
  let attempts = 0, liveChecks = 0, materializerCalls = 0, rebuildCalls = 0, allowed = true, runtimeEnabled = true, actingLive = true
  let inside = false, txState: State | null = null, currentTx: any
  const env = { FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas', IO_PRODUCTION_READ_ONLY: '0' }
  const acting = { v: 'v1', sessionId: KEY, actorId: 3, targetId: ACTOR, reason: 'Prueba sintética', method: 'POST', path: '/api/admin/finanzas/conciliar', action: 'reconstruir_bandeja', ip: null, ipSource: 'unknown' }
  const deniedDependency = (name: string): never => { throw new Error(`FORBIDDEN_DEPENDENCY:${name}`) }
  class RuntimeError extends Error { status = 404; code = 'FINANCE_CONCILIAR_RUNTIME_DISABLED' }
  class DbError extends Error {
    constructor(public status: number, public code: string, message: string) { super(message) }
  }
  class MemoryPrisma {
    middleware: any[] = []
    $use(fn: any) { this.middleware.push(fn) }
    async invoke(params: any) {
      let index = 0
      const next = (p: any): Promise<any> => index < this.middleware.length ? this.middleware[index++](p, next) : Promise.resolve(this.finish(p))
      return next(params)
    }
    finish(params: any): any {
      assert.equal(inside, true, 'all receipt and derived/audit statements stay in this transaction')
      assert.equal(params.model, undefined, 'no financial model writer is reachable')
      const query = params.args[0]
      const sql = Array.isArray(query) ? query.join('?') : query.strings.join('?')
      const values = Array.isArray(query) ? params.args.slice(1) : query.values
      statements.push({ sql, values })
      assert.doesNotMatch(sql, /\b(?:CREATE|ALTER|DROP|TRUNCATE|GRANT|COPY)\b/i)
      if (sql.includes('FROM impersonation_sessions')) {
        events.push('acting-live')
        return actingLive ? [{ id: KEY, expiresAt: new Date('2099-01-01T00:00:00.000Z') }] : []
      }
      if (sql.includes('SELECT id,nombre FROM usuarios_admin')) {
        events.push('actors-photo')
        assert.deepEqual(values, [options.acting ? 3 : ACTOR, ACTOR])
        return options.acting ? [{ id: 3, nombre: 'Actor real sintético' }, { id: ACTOR, nombre: 'Actor efectivo sintético' }]
          : [{ id: ACTOR, nombre: 'Actor efectivo sintético' }]
      }
      if (sql.includes('INSERT INTO impersonation_event_log')) {
        events.push('audit')
        if (options.fail === 'audit') throw new Error('AUDIT_FAILURE')
        txState!.audit.push(...values)
        return 1
      }
      if (sql.includes('pg_advisory_xact_lock')) {
        assert.match(sql, /^SELECT pg_advisory_xact_lock\(hashtextextended\(\?,0\)\)::text AS locked$/)
        assert.ok(values[0] === `conciliar:${ACTOR}:${KEY}` || values[0] === `conciliar:${ACTOR}:${OTHER_KEY}` || values[0] === 'conciliar:projection:rebuild:v1')
        events.push(values[0] === 'conciliar:projection:rebuild:v1' ? 'global-lock' : 'key-lock')
        return [{ locked: '' }]
      }
      if (sql.includes('FROM recibos_reconstruccion_conciliar')) {
        assert.match(sql, /LIMIT 1 FOR UPDATE/)
        events.push('receipt-read')
        const row = txState!.receipts[`${values[0]}:${values[1]}`]
        return row ? [structuredClone(row)] : []
      }
      if (sql.includes('FROM estado_proyeccion_conciliar')) {
        assert.match(sql, /LIMIT 1/)
        events.push(sql.includes('FOR UPDATE') ? 'singleton-lock' : 'version-after')
        return [{ projectionVersion: txState!.version }]
      }
      if (sql.includes('INSERT INTO recibos_reconstruccion_conciliar')) {
        events.push('receipt-insert')
        if (options.fail === 'receipt') throw new Error('RECEIPT_FAILURE')
        const [id, actorId, key, requestHash, result, beforeVersion, afterVersion, actorRealId, realDisplay, effectiveDisplay] = values
        assert.equal(actorId, ACTOR); assert.match(requestHash, /^[a-f0-9]{64}$/)
        assert.equal(actorRealId, options.acting ? 3 : ACTOR)
        assert.equal(realDisplay, options.acting ? 'Actor real sintético' : 'Actor efectivo sintético')
        assert.equal(effectiveDisplay, 'Actor efectivo sintético')
        assert.equal(txState!.receipts[`${actorId}:${key}`], undefined)
        txState!.receipts[`${actorId}:${key}`] = { id, requestHash, state: 'RECONSTRUIDA', result: JSON.parse(result), beforeVersion, afterVersion }
        return 1
      }
      if (sql === 'INSERT INTO synthetic_direct_proposals (actor_id) VALUES (?)') {
        txState!.proposals++; return 1
      }
      if (sql === 'UPDATE synthetic_projection SET rows=?') {
        txState!.rows = values[0]; txState!.dirty = false; txState!.version = String(BigInt(txState!.version) + BigInt(1)); return 1
      }
      return deniedDependency(sql)
    }
    async $transaction(fn: any, settings: any) {
      attempts++; events.push('begin')
      assert.equal(settings.isolationLevel, 'Serializable'); assert.equal(settings.timeout, 120_000)
      assert.equal(inside, false); inside = true; txState = structuredClone(state)
      currentTx = {
        $queryRaw: (query: any) => this.invoke({ action: 'queryRaw', args: [query], runInTransaction: true }),
        $executeRaw: (query: any) => this.invoke({ action: 'executeRaw', args: [query], runInTransaction: true }),
      }
      try {
        const result = await fn(currentTx)
        if (attempts <= (options.conflicts ?? 0)) {
          if (options.revokeAfterConflict) allowed = false
          throw options.error ?? new Prisma.PrismaClientKnownRequestError('serialization fixture', { code: 'P2034', clientVersion: '5.22.0' })
        }
        if (options.fail === 'commit') throw new Error('COMMIT_FAILURE')
        state = txState!; events.push('commit'); return result
      } catch (error) { events.push('rollback'); throw error }
      finally { inside = false; txState = null }
    }
  }
  function load(path: string): any {
    const file = resolve(path)
    if (cache.has(file)) return cache.get(file)
    const module = { exports: {} as any }; cache.set(file, module.exports)
    const deps: Record<string, any> = {
      '@prisma/client': { Prisma, PrismaClient: MemoryPrisma },
      'node:crypto': crypto,
      '@/lib/impersonation-context': { trustedImpersonationContextResolutionFromRequest: async () => options.acting ? { status: 'valid', context: acting } : { status: 'absent' } },
      // The existing path matrix is a dependency fixture, NOT a grant: acting
      // writes still run Prisma's exact live ledger query before every mutation.
      '@/lib/impersonation-policy': {
        impersonationEnabled: () => true, impersonationActorListed: (id: number) => id === 3,
        impersonationRequestAllowed: (path: string, method: string, _query: unknown, target: number, action: string) => path === acting.path && method === 'POST' && target === ACTOR && action === 'reconstruir_bandeja',
      },
      '@/lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => runtimeEnabled ? 'staging' : null, ConciliarRuntimeError: RuntimeError },
      './conciliar-runtime': { ConciliarRuntimeError: RuntimeError },
      './conciliar-errors': { ConciliarDbError: DbError, conciliarDbErrorResponse: (error: DbError) => ({ status: error.status, body: { error: error.message, codigo: error.code } }) },
      // Object literals belong to the VM realm; JSON crosses that boundary just
      // as it does HTTP. Keep the actual closed parser, not a reimplementation.
      './conciliar-rebuild-contract': { ...contract,
        parseConciliarRebuildResponse: (raw: unknown) => contract.parseConciliarRebuildResponse(JSON.parse(JSON.stringify(raw))),
      },
      './conciliar-live-access': { assertConciliarLiveAccessTx: async (tx: any, actor: number) => {
        events.push('live-access'); liveChecks++; assert.equal(tx, currentTx); assert.equal(actor, ACTOR)
        if (!runtimeEnabled) throw new RuntimeError('RUNTIME_DISABLED')
        return allowed ? { ok: true, actor: { id: ACTOR } } : { ok: false, response: { status: 403 } }
      } },
      './conciliar-direct-proposals': { ConciliarDirectMaterializationError: DbError, materializeConciliarDirectProposalsTx: async (tx: any, actor: number) => {
        assert.equal(tx, currentTx); assert.equal(actor, ACTOR); events.push('materializer'); materializerCalls++
        await tx.$executeRaw(Prisma.sql`INSERT INTO synthetic_direct_proposals (actor_id) VALUES (${actor})`)
        if (options.fail === 'materializer') throw new Error('MATERIALIZER_FAILURE')
        return { proposals: 1, privateTechnicalData: 'never expose me', reviewSources: [{ seleccionable: false, synthetic: true }] }
      } },
      './conciliar-db': {
        ConciliarDbError: DbError, conciliarDbErrorResponse: (error: DbError) => ({ status: error.status, body: { codigo: error.code } }),
        rebuildConciliarProjectionTx: async (tx: any, actor: number, affected: unknown, complete: boolean, reviewSources: unknown) => {
          assert.equal(tx, currentTx); assert.equal(actor, ACTOR); assert.equal(affected, undefined); assert.equal(complete, true)
          assert.equal(JSON.stringify(reviewSources), JSON.stringify([{ seleccionable: false, synthetic: true }]))
          events.push('rebuild'); rebuildCalls++
          await tx.$executeRaw(Prisma.sql`UPDATE synthetic_projection SET rows=${9}`)
          if (options.fail === 'projection') throw new DbError(409, 'PROYECCION_DEMASIADA', 'La población está truncada')
          return { rows: 9, emitted: 3, rebuiltAt: DATE }
        },
      },
    }
    runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, {
      module, exports: module.exports, Object, Array, Error, Number, String, BigInt, Date, Set, Map, Symbol, JSON, Buffer, URL, URLSearchParams, console,
      process: { env }, globalThis: {},
      setTimeout: (fn: () => void, ms: number) => { events.push(`retry-delay:${ms}`); fn(); return 0 },
      require(name: string) {
        if (name in deps) return deps[name]
        if (name === '@/lib/prisma') return load('lib/prisma.ts')
        if (name.startsWith('node:')) return localRequire(name)
        if (name === '@/lib/finanzas/conciliar-recovery-lock-sql') return load('lib/finanzas/conciliar-recovery-lock-sql.ts')
        if (name.startsWith('.')) return load(resolve(dirname(file), name + '.ts'))
        return deniedDependency(name)
      },
    }, { filename: file })
    cache.set(file, module.exports); return module.exports
  }
  const api = load('lib/finanzas/conciliar-manual-rebuild.ts')
  return {
    run: async (raw: unknown = COMMAND, actor = ACTOR) => JSON.parse(JSON.stringify(await api.runConciliarManualRebuild(actor, raw))), api, events, statements,
    state: () => structuredClone(state), counts: () => ({ attempts, liveChecks, materializerCalls, rebuildCalls }),
    revoke: () => { allowed = false }, disableRuntime: () => { runtimeEnabled = false }, revokeActing: () => { actingLive = false },
    mutate: (fn: (state: State) => void) => fn(state),
  }
}

test('native service publishes proposals then a complete projection and own receipt in one SERIALIZABLE transaction', async () => {
  const h = harness(), result = await h.run()
  assert.deepEqual(contract.parseConciliarRebuildResponse(result), { ...RESPONSE, operationId: result.operationId })
  assert.equal(h.state().version, '8'); assert.equal(h.state().dirty, false); assert.equal(h.state().proposals, 1)
  assert.deepEqual(h.events, ['begin', 'live-access', 'actors-photo', 'key-lock', 'receipt-read', 'singleton-lock', 'global-lock', 'materializer', 'rebuild', 'version-after', 'receipt-insert', 'commit'])
  const receipt = h.state().receipts[`${ACTOR}:${KEY}`]
  assert.deepEqual(receipt.result, result); assert.equal(receipt.beforeVersion, '7'); assert.equal(receipt.afterVersion, '8')
  assert.doesNotMatch(JSON.stringify(result), /privateTechnicalData|proposal|actor|hash|capability/i)
})

test('idempotency replay rechecks live ACL and returns the same historical result, never today’s projection', async () => {
  const h = harness(), first = await h.run()
  h.mutate(s => { s.version = '99'; s.rows = 70; s.dirty = true })
  const replay = await h.run({ idempotencyKey: KEY.toUpperCase(), action: 'reconstruir_bandeja' })
  assert.deepEqual(replay, { ...first, idempotent: true }); assert.equal(replay.projectionVersion, '8')
  assert.deepEqual(h.counts(), { attempts: 2, liveChecks: 2, materializerCalls: 1, rebuildCalls: 1 })
  assert.equal(h.state().version, '99'); assert.equal(h.state().rows, 70); assert.equal(h.state().dirty, true)
  assert.deepEqual(h.events.slice(-6), ['begin', 'live-access', 'actors-photo', 'key-lock', 'receipt-read', 'commit'])
  h.revoke(); await assert.rejects(h.run(), (error: any) => error.code === 'ACCESS_REVOKED')
  assert.equal(h.state().version, '99'); assert.equal(h.counts().materializerCalls, 1)
})

test('runtime revocation also denies receipt replay before any key, singleton or source access', async () => {
  const h = harness(); await h.run(); const before = h.state(); h.disableRuntime()
  await assert.rejects(h.run(), /RUNTIME_DISABLED/); assert.deepEqual(h.state(), before)
  assert.deepEqual(h.events.slice(-3), ['begin', 'live-access', 'rollback'])
})

for (const fail of ['materializer', 'projection', 'receipt', 'audit', 'commit'] as const) test(`atomic rollback also preserves dirty state and proposals when ${fail} fails`, async () => {
  const h = harness({ fail, acting: fail === 'audit' }), before = h.state()
  await assert.rejects(h.run()); assert.deepEqual(h.state(), before)
  assert.equal(h.counts().attempts, 1); assert.equal(h.events.at(-1), 'rollback')
})

test('Prisma’s installed acting wrapper retains real/effective audit identities and rolls success receipts back atomically', async () => {
  const h = harness({ acting: true }), first = await h.run()
  assert.equal(first.confirmed, 0); assert.ok(h.state().audit.length > 0)
  assert.ok(h.state().audit.includes(3)); assert.ok(h.state().audit.includes(ACTOR))
  assert.ok(h.state().audit.some(value => typeof value === 'string' && value.includes('reconstruir_bandeja')))
  const before = h.state(); h.revokeActing()
  await assert.rejects(h.run({ ...COMMAND, idempotencyKey: OTHER_KEY }), /IMPERSONATION_WRITE_DENIED/)
  assert.deepEqual(h.state(), before)
})

test('P2034 retry is bounded to two retries and every attempt revalidates access and has a fresh rolled-back tx', async () => {
  const h = harness({ conflicts: 2 }), result = await h.run()
  assert.equal(result.projectionVersion, '8'); assert.equal(h.state().proposals, 1); assert.equal(Object.keys(h.state().receipts).length, 1)
  assert.deepEqual(h.counts(), { attempts: 3, liveChecks: 3, materializerCalls: 3, rebuildCalls: 3 })
  assert.deepEqual(h.events.filter(e => e.startsWith('retry-delay')), ['retry-delay:25', 'retry-delay:50'])
  const exhausted = harness({ conflicts: 3 }), before = exhausted.state()
  await assert.rejects(exhausted.run(), (error: any) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034')
  assert.equal(exhausted.counts().attempts, 3); assert.deepEqual(exhausted.state(), before)
})

test('revocation after P2034 stops the second attempt before proposals and receipt', async () => {
  const h = harness({ conflicts: 1, revokeAfterConflict: true }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === 'ACCESS_REVOKED')
  assert.deepEqual(h.state(), before); assert.deepEqual(h.counts(), { attempts: 2, liveChecks: 2, materializerCalls: 1, rebuildCalls: 1 })
})

for (const error of [Object.assign(new Error('lookalike'), { code: 'P2034' }),
  new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '5.22.0' }),
  Object.assign(new Error('SQLSTATE'), { code: '40001' }), Object.assign(new Error('timeout'), { code: 'P2028' })]) {
  test(`does not retry ${error.message} just because an error carries a code`, async () => {
    const h = harness({ conflicts: 1, error }), before = h.state()
    await assert.rejects(h.run(), candidate => candidate === error)
    assert.equal(h.counts().attempts, 1); assert.deepEqual(h.state(), before)
    assert.equal(h.events.some(e => e.startsWith('retry-delay')), false)
  })
}

test('malformed request and server actor fail before any transaction; no background/automatic dependency can be reached', async () => {
  const h = harness()
  await assert.rejects(h.run({ ...COMMAND, actorId: 3 })); await assert.rejects(h.run(COMMAND, 0)); await assert.rejects(h.run(COMMAND, 1.5))
  assert.equal(h.counts().attempts, 0); assert.deepEqual(h.events, [])
  assert.doesNotMatch(serviceSource, /confirmarB4Tx|confirmEasy|runEasy|confirmarRecibo|schedule|after\(|preparation|financial-command|new PrismaClient|\$queryRawUnsafe|\$executeRawUnsafe|process\.env|refreshAffected/)
  assert.match(serviceSource, /rebuildConciliarProjectionTx\(tx, actorId, undefined, true, materialized.reviewSources\)/)
})

for (const corrupt of ['hash', 'state', 'extra', 'operation', 'version'] as const) test(`corrupted ${corrupt} receipt fails closed without rebuilding`, async () => {
  const h = harness(); await h.run()
  h.mutate(s => {
    const r = s.receipts[`${ACTOR}:${KEY}`]
    if (corrupt === 'hash') r.requestHash = 'f'.repeat(64)
    if (corrupt === 'state') r.state = 'PENDING'
    if (corrupt === 'extra') (r.result as any).actorId = ACTOR
    if (corrupt === 'operation') (r.result as any).operationId = KEY
    if (corrupt === 'version') r.afterVersion = '999'
  })
  const before = h.state(); await assert.rejects(h.run()); assert.deepEqual(h.state(), before)
  assert.equal(h.counts().rebuildCalls, 1)
})

test('manual staging migration is DDL only and stores actor FK, exact typed result and before/after versions without financial receipts', () => {
  const ddl = readFileSync('prisma/migrations/20261231094500_conciliar_manual_rebuild/migration.sql', 'utf8')
  assert.match(ddl, /CREATE TABLE public\.recibos_reconstruccion_conciliar/)
  assert.match(ddl, /REFERENCES public\.usuarios_admin\(id\)/)
  assert.match(ddl, /UNIQUE \(actor_id,idempotency_key\)/)
  assert.match(ddl, /projection_version_before/); assert.match(ddl, /projection_version_after/)
  assert.doesNotMatch(ddl, /\b(?:INSERT|UPDATE\s+\w+\s+SET|DELETE\s+FROM|GRANT|TRIGGER|DO\s+\$\$)\b/)
  assert.doesNotMatch(serviceSource, /operaciones_conciliar|sync_logs|CONFIRMAR/)
})
