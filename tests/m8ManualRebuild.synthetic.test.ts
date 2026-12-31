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
type QueueRow = { kind: string; sourceId: string; xmin: string; changedAt: string }
type ReviewSource = { id: string; facturaEmitidaId: string; seleccionable: boolean; synthetic: string; sourceXmin: string; residualCentimos: number }
type State = {
  version: string; stateXmin: string; dirty: boolean; dirtyReason: string | null; rows: number; rowIds: string[];
  proposals: number; proposalIds: string[]; receipts: Record<string, MemoryReceipt>; audit: unknown[];
  queue: QueueRow[]; metadata: string[]; accounts: unknown[]; rebuiltAt: string | null; rebuiltBy: number | null;
}
type Phase = 'receipt' | 'materializer' | 'picture' | 'review' | 'document' | 'g7' | 'publication'
type Failure = 'materializer' | 'document' | 'g7' | 'projection' | 'metadata' | 'receipt' | 'audit' | 'commit'
type FixtureOptions = {
  acting?: boolean; fail?: Failure; failBatch?: number; conflicts?: number; conflictPhase?: Phase; error?: unknown;
  revokeAfterConflict?: boolean; rowCount?: number; materializerBatches?: number; accountCount?: number;
  auditPhase?: 'materializer' | 'publication'; duplicateRows?: boolean; brokenSeal?: 'missing' | 'reordered';
  lockXmin?: string; returning?: 'missing' | 'invalid' | 'unchanged'; receiptInserted?: number;
  queueConsumed?: number; remainingQueue?: boolean;
  materializedReviews?: ReviewSource[]; freshReviews?: ReviewSource[];
  stepFailure?: 'epoch' | 'plan'; stepFailureAt?: number;
  epochFailureDiagnostic?: Readonly<{ pageIndex: number; pageCount: number; pageTableCount: number; pageElapsedMs: number; previousPageElapsedMs: number | null }>;
}
type Trace = { id: number; tx: any; timeout: number; phases: Phase[]; outcome?: 'commit' | 'rollback'; committed?: State }
type BatchCall = { tx: any; ids: string[]; contextIds?: string[]; context?: any }

/** Executes the unmodified TS service plus installed Prisma middleware and its
 * actual transaction/audit ALS wrapper. Only persistence and existing business
 * dependencies are finite memory fixtures; no .env, SQL server or auth session. */
function harness(options: FixtureOptions = {}) {
  let state: State = {
    version: '7', stateXmin: '101', dirty: true, dirtyReason: 'SYNTHETIC_SOURCE_CHANGED', rows: 2, rowIds: ['old-1', 'old-2'],
    proposals: 0, proposalIds: [], receipts: {}, audit: [],
    queue: [{ kind: 'COBRO_PROPUESTA', sourceId: 'source-1', xmin: '44', changedAt: DATE }],
    metadata: ['old-1', 'old-2'], accounts: [{ id: 'old-account' }], rebuiltAt: null, rebuiltBy: null,
  }
  const events: string[] = [], statements: Array<{ sql: string; values: any[]; tx: any }> = [], traces: Trace[] = []
  const documentCalls: BatchCall[] = [], g7Calls: BatchCall[] = [], insertCalls: BatchCall[] = [], metadataCalls: BatchCall[] = []
  const reviewCalls: BatchCall[] = [], decoratedReviews: ReviewSource[][] = []
  const materializedReviews = options.materializedReviews ?? [{ id: 'stale-materializer-source', facturaEmitidaId: KEY,
    seleccionable: false, synthetic: 'stale-discovery-only', sourceXmin: '10', residualCentimos: 900 }]
  let freshReviews = options.freshReviews ?? [{ id: 'fresh-native-source', facturaEmitidaId: KEY,
    seleccionable: false, synthetic: 'fresh-baseline-only', sourceXmin: '11', residualCentimos: 450 }]
  let lastFreshReviewSources: ReviewSource[] | undefined
  const cache = new Map<string, any>(), hooks: Array<{ phase: Phase; at: number; callback: () => void }> = []
  const phaseCommits = new Map<Phase, number>()
  let attempts = 0, liveChecks = 0, materializerCalls = 0, materializerBatchCalls = 0, rebuildCalls = 0, epochReads = 0, injectedConflicts = 0
  let allowed = true, runtimeEnabled = true, actingLive = true, sourceEpoch = 'synthetic-complete-epoch-1'
  let inside = false, txState: State | null = null, currentTx: any, currentTrace: Trace
  let failure = options.fail
  const rowCount = options.rowCount ?? 9, materializerBatches = options.materializerBatches ?? 1
  const expectedIds = Array.from({ length: rowCount }, (_, i) => `projection-${i + 1}`)
  const env = { FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas', IO_PRODUCTION_READ_ONLY: '0' }
  const acting = { v: 'v1', sessionId: KEY, actorId: 3, targetId: ACTOR, reason: 'Prueba sintética', method: 'POST', path: '/api/admin/finanzas/conciliar', action: 'reconstruir_bandeja', ip: null, ipSource: 'unknown' }
  const deniedDependency = (name: string): never => { throw new Error(`FORBIDDEN_DEPENDENCY:${name}`) }
  const mark = (phase: Phase) => { if (!currentTrace.phases.includes(phase)) currentTrace.phases.push(phase) }
  const assertTx = (tx: any) => {
    assert.equal(inside, true); assert.equal(tx, currentTx)
    const native = load('lib/prisma.ts')
    assert.equal(native.currentImpersonationTransactionClient(), tx, 'installed transaction ALS uses this exact new tx')
    assert.equal(native.hasConciliarSerializableAuthorizationForActor(tx, ACTOR), true, 'native authorization marker is scoped to this verified tx')
    assert.equal(native.hasConciliarSerializableAuthorizationForActor(tx, 3), false)
    for (const trace of traces) if (trace.tx !== tx) {
      assert.equal(native.hasConciliarSerializableAuthorizationForActor(trace.tx, ACTOR), false, 'no authorization leaks from earlier batches')
    }
  }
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
      assert.equal(inside, true, 'all receipt, source, projection and audit statements stay inside their own tx')
      assert.equal(params.model, undefined, 'no financial model writer is reachable')
      const query = params.args[0]
      const sql = Array.isArray(query) ? query.join('?') : query.strings.join('?')
      const values = Array.isArray(query) ? params.args.slice(1) : query.values
      statements.push({ sql, values, tx: currentTx })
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
        if (failure === 'audit' && currentTrace.phases.includes(options.auditPhase ?? 'publication')) throw new Error('AUDIT_FAILURE')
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
        mark('receipt'); events.push('receipt-read')
        const row = txState!.receipts[`${values[0]}:${values[1]}`]
        return row ? [structuredClone(row)] : []
      }
      if (sql.includes('FROM estado_proyeccion_conciliar')) {
        assert.match(sql, /LIMIT 1/)
        if (sql.includes('FOR UPDATE')) {
          events.push('singleton-lock')
          return [{ stateXmin: options.lockXmin ?? txState!.stateXmin }]
        }
        events.push('control-state')
        return [{ stateXmin: txState!.stateXmin, projectionVersion: txState!.version,
          dirtyAt: txState!.dirty ? DATE : null, dirtyReason: txState!.dirtyReason }]
      }
      if (sql.includes('FROM area3_conciliar_projection_changes ORDER BY')) {
        assert.match(sql, /ORDER BY kind,source_id LIMIT \?/); assert.deepEqual(values, [25_001])
        events.push('control-queue'); return structuredClone(txState!.queue)
      }
      if (sql === 'DELETE FROM conciliar_proyecciones') {
        mark('publication'); events.push('projection-delete')
        txState!.rows = 0; txState!.rowIds = []; txState!.metadata = []; return 2
      }
      if (sql.includes('FROM cuentas_bancarias')) {
        assert.match(sql, /WHERE activa=true ORDER BY banco,alias NULLS LAST,id LIMIT 101/)
        events.push('accounts')
        return Array.from({ length: options.accountCount ?? 2 }, (_, i) => ({ id: `account-${i}`, banco: 'Banco sintético', alias: null }))
      }
      if (sql.startsWith('UPDATE estado_proyeccion_conciliar SET read_accounts=')) {
        txState!.accounts = JSON.parse(values[0]); events.push('accounts-update'); return 1
      }
      if (sql.includes('DELETE FROM area3_conciliar_projection_changes q')) {
        assert.match(sql, /USING jsonb_to_recordset\(CAST\(\? AS jsonb\)\)/)
        assert.match(sql, /q.kind=old.kind AND q.source_id=old\."sourceId" AND q.xmin::text=old.xmin/)
        const page: QueueRow[] = JSON.parse(values[0]); assert.ok(page.length > 0 && page.length <= 50)
        const matches = (entry: QueueRow) => page.some(old => old.kind === entry.kind && old.sourceId === entry.sourceId && old.xmin === entry.xmin)
        const consumed = txState!.queue.filter(matches).length
        txState!.queue = txState!.queue.filter(entry => !matches(entry)); events.push('queue-delete')
        if (options.remainingQueue) txState!.queue.push({ kind: 'DOCUMENT', sourceId: 'late-source', xmin: '45', changedAt: DATE })
        return options.queueConsumed ?? consumed
      }
      if (sql.includes('UPDATE estado_proyeccion_conciliar SET dirty_at=NULL,dirty_reason=NULL')) {
        assert.equal(params.action, 'queryRaw', 'final state update is read using RETURNING, not a later loose SELECT')
        assert.match(sql, /RETURNING projection_version::text AS "projectionVersion",rebuilt_at AS "rebuiltAt"/)
        assert.deepEqual(values, [ACTOR]); events.push('state-returning')
        txState!.version = String(BigInt(txState!.version) + BigInt(1)); txState!.stateXmin = String(BigInt(txState!.stateXmin) + BigInt(1))
        txState!.dirty = false; txState!.dirtyReason = null; txState!.rebuiltAt = DATE; txState!.rebuiltBy = ACTOR
        if (options.returning === 'missing') return []
        return [{ projectionVersion: options.returning === 'invalid' ? '08' : options.returning === 'unchanged' ? state.version : txState!.version, rebuiltAt: new Date(DATE) }]
      }
      if (sql.includes('INSERT INTO recibos_reconstruccion_conciliar')) {
        events.push('receipt-insert')
        if (failure === 'receipt') throw new Error('RECEIPT_FAILURE')
        const [id, actorId, key, requestHash, result, beforeVersion, afterVersion, actorRealId, realDisplay, effectiveDisplay] = values
        assert.equal(actorId, ACTOR); assert.match(requestHash, /^[a-f0-9]{64}$/)
        assert.equal(actorRealId, options.acting ? 3 : ACTOR)
        assert.equal(realDisplay, options.acting ? 'Actor real sintético' : 'Actor efectivo sintético')
        assert.equal(effectiveDisplay, 'Actor efectivo sintético')
        assert.equal(txState!.receipts[`${actorId}:${key}`], undefined)
        txState!.receipts[`${actorId}:${key}`] = { id, requestHash, state: 'RECONSTRUIDA', result: JSON.parse(result), beforeVersion, afterVersion }
        return options.receiptInserted ?? 1
      }
      if (sql === 'INSERT INTO synthetic_direct_proposals (actor_id,source_id) VALUES (?,?) ON CONFLICT DO NOTHING') {
        const [actor, sourceId] = values; assert.equal(actor, ACTOR)
        if (!txState!.proposalIds.includes(sourceId)) { txState!.proposalIds.push(sourceId); txState!.proposals++ }
        return 1
      }
      if (sql === 'INSERT INTO synthetic_projection (row_ids) VALUES (?)') {
        const ids = JSON.parse(values[0]); txState!.rowIds.push(...ids); txState!.rows += ids.length; return ids.length
      }
      if (sql === 'INSERT INTO synthetic_projection_metadata (row_ids) VALUES (?)') {
        txState!.metadata.push(...JSON.parse(values[0])); return 1
      }
      return deniedDependency(sql)
    }
    async $transaction(fn: any, settings: any) {
      attempts++; events.push('begin')
      assert.equal(settings.isolationLevel, 'Serializable'); assert.ok([30_000, 90_000].includes(settings.timeout)); assert.equal(settings.maxWait, 10_000)
      assert.equal(inside, false); inside = true; txState = structuredClone(state)
      currentTx = {
        $queryRaw: (query: any) => this.invoke({ action: 'queryRaw', args: [query], runInTransaction: true }),
        $executeRaw: (query: any) => this.invoke({ action: 'executeRaw', args: [query], runInTransaction: true }),
      }
      currentTrace = { id: attempts, tx: currentTx, timeout: settings.timeout, phases: [] }; const trace = currentTrace; traces.push(trace)
      try {
        const result = await fn(currentTx)
        if (trace.phases.includes('picture') || trace.phases.includes('publication')) assert.equal(settings.timeout, 90_000)
        else if (!result?.idempotent) assert.equal(settings.timeout, 30_000)
        if (trace.phases.includes(options.conflictPhase ?? 'receipt') && injectedConflicts < (options.conflicts ?? 0)) {
          injectedConflicts++
          if (options.revokeAfterConflict) allowed = false
          throw options.error ?? new Prisma.PrismaClientKnownRequestError('serialization fixture', { code: 'P2034', clientVersion: '5.22.0' })
        }
        if (failure === 'commit' && trace.phases.includes('publication')) throw new Error('COMMIT_FAILURE')
        state = txState!; trace.outcome = 'commit'; trace.committed = structuredClone(state); events.push('commit'); return result
      } catch (error) { trace.outcome = 'rollback'; events.push('rollback'); throw error }
      finally {
        inside = false; txState = null
        if (trace.outcome === 'commit') for (const phase of trace.phases) {
          const count = (phaseCommits.get(phase) ?? 0) + 1; phaseCommits.set(phase, count)
          for (const hook of hooks) if (hook.phase === phase && hook.at === count) hook.callback()
        }
      }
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
      // The path matrix is a dependency fixture, NOT a grant: acting locks/writes
      // still execute Prisma's exact live ledger query before every mutation.
      '@/lib/impersonation-policy': {
        impersonationEnabled: () => true, impersonationActorListed: (id: number) => id === 3,
        impersonationRequestAllowed: (path: string, method: string, _query: unknown, target: number, action: string) => path === acting.path && method === 'POST' && target === ACTOR && action === 'reconstruir_bandeja',
      },
      '@/lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => runtimeEnabled ? 'staging' : null, ConciliarRuntimeError: RuntimeError },
      './conciliar-runtime': { ConciliarRuntimeError: RuntimeError },
      './conciliar-errors': { ConciliarDbError: DbError, conciliarDbErrorResponse: (error: DbError) => ({ status: error.status, body: { error: error.message, codigo: error.code } }) },
      // VM objects cross the same JSON boundary as HTTP; retain the real parser.
      './conciliar-rebuild-contract': { ...contract,
        parseConciliarRebuildResponse: (raw: unknown) => contract.parseConciliarRebuildResponse(JSON.parse(JSON.stringify(raw))),
      },
      './conciliar-live-access': { assertConciliarLiveAccessTx: async (tx: any, actor: number) => {
        events.push('live-access'); liveChecks++; assert.equal(tx, currentTx); assert.equal(actor, ACTOR)
        assert.equal(load('lib/prisma.ts').currentImpersonationTransactionClient(), tx)
        if (!runtimeEnabled) throw new RuntimeError('RUNTIME_DISABLED')
        return allowed ? { ok: true, actor: { id: ACTOR } } : { ok: false, response: { status: 403 } }
      } },
      './conciliar-direct-proposals': { ConciliarDirectMaterializationError: DbError,
        materializeConciliarDirectProposalsBatched: async (actor: number, runTx: (work: (tx: any) => Promise<any>) => Promise<any>) => {
          assert.equal(inside, false, 'materializer owns no inherited long transaction'); assert.equal(actor, ACTOR); materializerCalls++
          for (let batch = 1; batch <= materializerBatches; batch++) await runTx(async tx => {
            assertTx(tx); mark('materializer'); events.push('materializer'); materializerBatchCalls++
            await tx.$executeRaw(Prisma.sql`INSERT INTO synthetic_direct_proposals (actor_id,source_id) VALUES (${actor},${`source-${batch}`}) ON CONFLICT DO NOTHING`)
            if (failure === 'materializer' && batch === (options.failBatch ?? 1)) throw new Error('MATERIALIZER_FAILURE')
          })
          return { proposals: materializerBatches, privateTechnicalData: 'never expose me', reviewSources: materializedReviews }
        },
        readConciliarDirectReviewSourcesBatched: async (referenceIds: string[], runTx: (work: (tx: any) => Promise<any>) => Promise<any>) => {
          assert.equal(inside, false, 'fresh review reader owns no inherited long transaction')
          assert.deepEqual(Array.from(referenceIds), [...new Set(materializedReviews.map(source => source.facturaEmitidaId))], 'service passes only unique implicated FI IDs')
          assert.ok(referenceIds.every(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))
          events.push('review-request')
          const result = await runTx(async tx => {
            assertTx(tx); mark('review'); events.push('review')
            const ownStatements = statements.filter(statement => statement.tx === tx)
            assert.equal(ownStatements.filter(statement => statement.sql.includes('FROM estado_proyeccion_conciliar')).length, 1, 'review work starts only after the service asserts baseline control in this native TX')
            assert.equal(ownStatements.filter(statement => statement.sql.includes('FROM area3_conciliar_projection_changes ORDER BY')).length, 1, 'review work checks the exact baseline queue before reading fresh FI')
            reviewCalls.push({ tx, ids: Array.from(referenceIds) })
            return structuredClone(freshReviews.filter(source => referenceIds.includes(source.facturaEmitidaId)))
          })
          lastFreshReviewSources = result
          return result
        },
      },
      './conciliar-preparation-epoch': {
        readConciliarPreparationEpochFailureDiagnostics: (error: unknown) => error === options.error ? options.epochFailureDiagnostic ?? null : null,
        readConciliarPreparationSourceEpochTx: async (tx: any, complete: boolean) => {
          assertTx(tx); assert.equal(complete, true); epochReads++; events.push('source-epoch')
          mark(currentTrace.phases.includes('receipt') ? 'publication' : 'picture')
          if (options.stepFailure === 'epoch' && epochReads === (options.stepFailureAt ?? 1)) throw options.error
          return sourceEpoch
        },
      },
      './conciliar-direct-review': { decorateConciliarDirectReviewRows: (rows: any[], reviewSources: ReviewSource[]) => {
        assert.equal(inside, false)
        assert.equal(reviewSources, lastFreshReviewSources, 'decorate receives the exact committed fresh reader result, never materializer discovery')
        assert.notEqual(reviewSources, materializedReviews)
        assert.ok(reviewSources.every(source => !materializedReviews.includes(source)))
        decoratedReviews.push(structuredClone(reviewSources)); events.push('decorate')
        return rows.map(item => ({ ...item, directReviewSourceIds: reviewSources.map(source => source.id) }))
      } },
      './conciliar-db': {
        readConciliarProjectionPlanSourcesTx: async (tx: any, affected: unknown, complete: boolean) => {
          assertTx(tx); assert.equal(affected, undefined); assert.equal(complete, true); mark('picture'); events.push('read-sources')
          if (options.stepFailure === 'plan') throw options.error
          return { ids: expectedIds, syntheticCompletePopulation: true }
        },
        calculateConciliarProjectionPlan: (sources: any) => {
          assert.equal(inside, false, 'global allocation is calculated once outside any transaction')
          assert.equal(sources.syntheticCompletePopulation, true); assert.deepEqual(sources.ids, expectedIds)
          events.push('calculate-plan'); rebuildCalls++
          const rows = sources.ids.map((id: string, index: number) => ({ row: { id: options.duplicateRows && index === 1 ? sources.ids[0] : id }, globalReservation: expectedIds.length }))
          return { rows, emitted: rowCount === 0 ? 0 : 3 }
        },
        applyConciliarDocumentSourceGuardToRebuildRowsTx: async (tx: any, rows: any[]) => {
          assertTx(tx); assert.ok(rows.length > 0 && rows.length <= 50); mark('document'); events.push('document-guard')
          documentCalls.push({ tx, ids: rows.map(item => item.row.id) })
          if (failure === 'document' && documentCalls.length === (options.failBatch ?? 1)) throw new Error('DOCUMENT_FAILURE')
          return rows.map(item => ({ ...item, documentGuarded: true }))
        },
        sealConciliarProjectionRowsTx: async (tx: any, rows: any[], context: any[]) => {
          assertTx(tx); assert.ok(rows.length > 0 && rows.length <= 20); mark('g7'); events.push('g7-seal')
          assert.deepEqual(Array.from(context, item => item.row.id), expectedIds, 'every G7 batch sees the complete global population')
          assert.ok(context.every(item => item.documentGuarded && item.globalReservation === rowCount))
          assert.ok(rows.every(item => context.includes(item)))
          g7Calls.push({ tx, ids: Array.from(rows, item => item.row.id), contextIds: Array.from(context, item => item.row.id), context })
          if (failure === 'g7' && g7Calls.length === (options.failBatch ?? 1)) throw new Error('G7_FAILURE')
          const sealed = rows.map(item => ({ ...item, sealed: true }))
          return options.brokenSeal === 'missing' ? sealed.slice(1) : options.brokenSeal === 'reordered' ? sealed.reverse() : sealed
        },
        insertProjectionBatches: async (tx: any, rows: any[], size: number) => {
          assertTx(tx); assert.equal(size, 50); assert.deepEqual(Array.from(rows, item => item.row.id), expectedIds)
          assert.ok(rows.every(item => JSON.stringify(item.directReviewSourceIds) === JSON.stringify(lastFreshReviewSources!.map(source => source.id))), 'only fresh review source IDs survive decoration, document guard, G7 and publication')
          assert.ok(rows.every(item => item.documentGuarded && item.sealed)); events.push('projection-insert')
          for (let offset = 0; offset < rows.length; offset += size) {
            const ids = Array.from(rows.slice(offset, offset + size), item => item.row.id); insertCalls.push({ tx, ids })
            await tx.$executeRaw(Prisma.sql`INSERT INTO synthetic_projection (row_ids) VALUES (${JSON.stringify(ids)})`)
          }
          if (failure === 'projection') throw new DbError(409, 'PROYECCION_DEMASIADA', 'La población está truncada')
        },
        materializeConciliarReadMetadataTx: async (tx: any, ids: string[]) => {
          assertTx(tx); assert.ok(ids.length > 0 && ids.length <= 50); events.push('metadata'); metadataCalls.push({ tx, ids: [...ids] })
          await tx.$executeRaw(Prisma.sql`INSERT INTO synthetic_projection_metadata (row_ids) VALUES (${JSON.stringify(ids)})`)
          if (failure === 'metadata') throw new Error('METADATA_FAILURE')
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
    run: async (raw: unknown = COMMAND, actor = ACTOR) => JSON.parse(JSON.stringify(await api.runConciliarManualRebuild(actor, raw))), api, events, statements, traces,
    documentCalls, g7Calls, insertCalls, metadataCalls, reviewCalls, decoratedReviews, expectedIds,
    state: () => structuredClone(state), counts: () => ({ attempts, liveChecks, materializerCalls, rebuildCalls }),
    batches: () => ({ materializerBatchCalls, epochReads }),
    revoke: () => { allowed = false }, disableRuntime: () => { runtimeEnabled = false }, revokeActing: () => { actingLive = false },
    mutate: (fn: (state: State) => void) => fn(state), changeEpoch: () => { sourceEpoch += '-changed' },
    setFreshReviews: (sources: ReviewSource[]) => { freshReviews = structuredClone(sources) },
    clearFailure: () => { failure = undefined },
    afterCommit: (phase: Phase, callback: () => void, at = 1) => { hooks.push({ phase, callback, at }) },
    assertNoLeakedAuthorization: () => {
      const native = load('lib/prisma.ts'); assert.equal(native.currentImpersonationTransactionClient(), null)
      for (const trace of traces) assert.equal(native.hasConciliarSerializableAuthorizationForActor(trace.tx, ACTOR), false)
    },
  }
}

function publicationState(state: State) {
  const { proposals: _proposals, proposalIds: _ids, audit: _audit, ...publication } = state
  return publication
}
function assertOnlyDerivedSurvived(h: ReturnType<typeof harness>, before: State, proposals = 1) {
  assert.deepEqual(publicationState(h.state()), publicationState(before), 'no partial projection, state, metadata, accounts, queue cleanup or receipt is committed')
  assert.equal(h.state().proposals, proposals)
  assert.deepEqual(h.state().proposalIds, Array.from({ length: proposals }, (_, i) => `source-${i + 1}`))
  const derivedCommit = h.traces.filter(t => t.phases.includes('materializer') && t.outcome === 'commit').at(-1)
  assert.deepEqual(h.state().audit, derivedCommit?.committed?.audit ?? before.audit, 'only honest earlier source audits can survive')
  h.assertNoLeakedAuthorization()
}

test('native service commits derived proposals separately and publishes a complete projection with its own atomic receipt', async () => {
  const h = harness(), result = await h.run()
  assert.deepEqual(contract.parseConciliarRebuildResponse(result), { ...RESPONSE, operationId: result.operationId })
  assert.equal(h.state().version, '8'); assert.equal(h.state().dirty, false); assert.equal(h.state().proposals, 1)
  assert.deepEqual(h.state().rowIds, h.expectedIds); assert.deepEqual(h.state().metadata, h.expectedIds); assert.deepEqual(h.state().queue, [])
  assert.equal(h.state().rebuiltAt, DATE); assert.equal(h.state().rebuiltBy, ACTOR)
  assert.deepEqual(h.traces.map(t => t.phases), [['receipt'], ['materializer'], ['picture'], ['review'], ['document'], ['g7'], ['receipt', 'publication']])
  assert.equal(new Set(h.traces.map(t => t.tx)).size, 7); assert.ok(h.traces.every(t => t.outcome === 'commit'))
  assert.equal(h.traces[1].committed!.rows, 2); assert.equal(h.traces[1].committed!.version, '7')
  assert.deepEqual(h.counts(), { attempts: 7, liveChecks: 7, materializerCalls: 1, rebuildCalls: 1 })
  assert.deepEqual(h.batches(), { materializerBatchCalls: 1, epochReads: 2 })
  assert.deepEqual(h.reviewCalls.map(call => call.ids), [[KEY]])
  assert.equal(h.reviewCalls[0].tx, h.traces[3].tx)
  assert.equal(h.statements.filter(s => s.sql.includes('FROM area3_conciliar_projection_changes ORDER BY')).length, 7, 'fresh review adds exactly one control queue SELECT')
  assert.deepEqual(h.decoratedReviews[0].map(source => source.id), ['fresh-native-source'])
  assert.ok(h.events.indexOf('read-sources') < h.events.indexOf('review-request'))
  assert.ok(h.events.indexOf('review') < h.events.indexOf('calculate-plan'))
  assert.ok(h.events.indexOf('calculate-plan') < h.events.indexOf('decorate'))
  const receipt = h.state().receipts[`${ACTOR}:${KEY}`]
  assert.deepEqual(receipt.result, result); assert.equal(receipt.beforeVersion, '7'); assert.equal(receipt.afterVersion, '8')
  const publication = h.traces.at(-1)!.tx
  assert.equal(h.statements.find(s => s.sql.includes('INSERT INTO recibos_reconstruccion_conciliar'))!.tx, publication)
  assert.equal(h.statements.find(s => s.sql.includes('UPDATE estado_proyeccion_conciliar SET dirty_at=NULL'))!.tx, publication)
  assert.doesNotMatch(JSON.stringify(result), /privateTechnicalData|proposal|actor|hash|capability/i)
  h.assertNoLeakedAuthorization()
})

test('130 rows use distinct document TX batches 50/50/30 and G7 TX batches of 20 with the SAME global context', async () => {
  const h = harness({ rowCount: 130, materializerBatches: 3 }), result = await h.run()
  assert.equal(result.rows, 130)
  assert.deepEqual(h.documentCalls.map(c => c.ids.length), [50, 50, 30])
  assert.deepEqual(h.g7Calls.map(c => c.ids.length), [20, 20, 20, 20, 20, 20, 10])
  assert.deepEqual(h.insertCalls.map(c => c.ids.length), [50, 50, 30]); assert.deepEqual(h.metadataCalls.map(c => c.ids.length), [50, 50, 30])
  assert.deepEqual(h.documentCalls.flatMap(c => c.ids), h.expectedIds); assert.deepEqual(h.g7Calls.flatMap(c => c.ids), h.expectedIds)
  assert.equal(new Set(h.g7Calls.map(c => c.context)).size, 1)
  assert.ok(h.g7Calls.every(c => c.contextIds!.length === 130))
  assert.equal(h.traces.length, 17); assert.equal(new Set(h.traces.map(t => t.tx)).size, 17)
  assert.equal(h.counts().liveChecks, 17); assert.equal(h.counts().rebuildCalls, 1)
  assert.equal(h.state().proposals, 3); assert.deepEqual(h.state().rowIds, h.expectedIds)
  const publication = h.traces.at(-1)!.tx
  assert.ok([...h.insertCalls, ...h.metadataCalls].every(c => c.tx === publication))
  assert.ok([...h.documentCalls, ...h.g7Calls].every(c => c.tx !== publication))
  assert.equal(h.statements.filter(s => s.sql.includes('FROM area3_conciliar_projection_changes ORDER BY')).length, 15)
  h.assertNoLeakedAuthorization()
})

test('empty complete population still publishes one atomic receipt without document/G7 loops', async () => {
  const h = harness({ rowCount: 0 }), result = await h.run()
  assert.equal(result.rows, 0); assert.equal(result.emitted, 0); assert.equal(result.projectionVersion, '8')
  assert.equal(h.traces.length, 5); assert.equal(h.documentCalls.length, 0); assert.equal(h.g7Calls.length, 0); assert.equal(h.metadataCalls.length, 0)
  assert.equal(h.state().rows, 0); assert.equal(Object.keys(h.state().receipts).length, 1)
})

test('FI changed between materializer discovery and the baseline decorates only the fresh source, with unique implicated FI IDs', async () => {
  const stale: ReviewSource = { id: 'stale-fi-discovery', facturaEmitidaId: KEY, seleccionable: false,
    synthetic: 'old-label-and-capacity', sourceXmin: '10', residualCentimos: 900 }
  const changed: ReviewSource = { id: 'changed-fi-at-baseline', facturaEmitidaId: KEY, seleccionable: true,
    synthetic: 'changed-label-and-capacity', sourceXmin: '12', residualCentimos: 125 }
  const h = harness({ materializedReviews: [stale, { ...stale, id: 'duplicate-fi-discovery' }], freshReviews: [stale] })
  h.afterCommit('materializer', () => { h.setFreshReviews([changed]); h.changeEpoch() })
  const result = await h.run()
  assert.equal(result.projectionVersion, '8'); assert.equal(result.rows, 9)
  assert.deepEqual(h.reviewCalls.map(call => call.ids), [[KEY]])
  assert.deepEqual(h.decoratedReviews, [[changed]], 'fresh label, capacity and residual replace every stale discovered source')
  assert.equal(JSON.stringify(h.decoratedReviews).includes('stale-fi-discovery'), false)
  assert.equal(h.batches().epochReads, 2, 'a discovery-to-baseline change is allowed only when both baseline and final epoch agree')
  assert.deepEqual(h.counts(), { attempts: 7, liveChecks: 7, materializerCalls: 1, rebuildCalls: 1 })
  assert.deepEqual(h.state().rowIds, h.expectedIds); assert.equal(Object.keys(h.state().receipts).length, 1)
  h.assertNoLeakedAuthorization()
})

test('a discovered FI missing from the fresh reader is discarded, never restored from materializer review sources', async () => {
  const h = harness({ freshReviews: [] }), result = await h.run()
  assert.equal(result.projectionVersion, '8'); assert.equal(result.rows, 9)
  assert.deepEqual(h.reviewCalls.map(call => call.ids), [[KEY]])
  assert.deepEqual(h.decoratedReviews, [[]], 'decorate receives an empty fresh source population rather than stale fallback')
  assert.equal(h.insertCalls.length, 1); assert.deepEqual(h.state().rowIds, h.expectedIds)
  assert.equal(Object.keys(h.state().receipts).length, 1)
  assert.deepEqual(h.counts(), { attempts: 7, liveChecks: 7, materializerCalls: 1, rebuildCalls: 1 })
  h.assertNoLeakedAuthorization()
})

test('epoch changing after the fresh review rejects final publication with 409 and preserves only derived commits', async () => {
  const h = harness(), before = h.state()
  h.afterCommit('review', h.changeEpoch)
  await assert.rejects(h.run(), (error: any) => {
    assert.equal(error.status, 409); assert.equal(error.code, 'CONCILIAR_REBUILD_SOURCE_CHANGED')
    assert.equal(h.api.conciliarManualRebuildErrorResponse(error).status, 409)
    return true
  })
  assert.equal(h.reviewCalls.length, 1); assert.equal(h.decoratedReviews.length, 1)
  assert.equal(h.documentCalls.length, 1); assert.equal(h.g7Calls.length, 1); assert.equal(h.batches().epochReads, 2)
  assert.equal(h.counts().attempts, 7); assert.equal(h.counts().liveChecks, 7)
  assert.equal(h.traces.at(-1)!.outcome, 'rollback')
  assertOnlyDerivedSurvived(h, before)
  assert.equal(h.events.includes('singleton-lock'), false); assert.equal(h.events.includes('global-lock'), false)
  assert.equal(h.events.includes('projection-delete'), false); assert.equal(h.events.includes('receipt-insert'), false)
})

test('queue changing after the baseline rejects review before fresh FI work, calculation or decoration', async () => {
  const h = harness()
  h.afterCommit('picture', () => h.mutate(s => { s.queue[0].xmin = '45' }))
  await assert.rejects(h.run(), (error: any) => error.status === 409 && error.code === 'CONCILIAR_REBUILD_SOURCE_CHANGED')
  assert.equal(h.events.includes('review-request'), true, 'the helper requested a new bounded native TX')
  assert.equal(h.reviewCalls.length, 0); assert.equal(h.events.includes('review'), false)
  assert.equal(h.decoratedReviews.length, 0); assert.equal(h.events.includes('calculate-plan'), false)
  assert.equal(h.events.includes('decorate'), false); assert.equal(h.documentCalls.length, 0); assert.equal(h.g7Calls.length, 0)
  assert.deepEqual(h.counts(), { attempts: 4, liveChecks: 4, materializerCalls: 1, rebuildCalls: 0 })
  assert.deepEqual(h.traces.map(trace => trace.phases), [['receipt'], ['materializer'], ['picture'], []])
  assert.equal(h.traces.at(-1)!.outcome, 'rollback')
  assert.equal(h.statements.filter(s => s.sql.includes('FROM area3_conciliar_projection_changes ORDER BY')).length, 3)
  assert.equal(h.state().queue[0].xmin, '45', 'the newer source queue entry is not consumed')
  assert.equal(h.state().rows, 2); assert.equal(h.state().version, '7'); assert.equal(h.state().proposals, 1)
  assert.deepEqual(h.state().receipts, {}); assert.deepEqual(h.state().metadata, ['old-1', 'old-2'])
  assert.equal(h.events.includes('projection-delete'), false); h.assertNoLeakedAuthorization()
})

test('idempotency replay rechecks live ACL and returns the same historical result, never today’s projection', async () => {
  const h = harness(), first = await h.run()
  h.mutate(s => { s.version = '99'; s.rows = 70; s.dirty = true })
  const replay = await h.run({ idempotencyKey: KEY.toUpperCase(), action: 'reconstruir_bandeja' })
  assert.deepEqual(replay, { ...first, idempotent: true }); assert.equal(replay.projectionVersion, '8')
  assert.deepEqual(h.counts(), { attempts: 8, liveChecks: 8, materializerCalls: 1, rebuildCalls: 1 })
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

test('a complete concurrent receipt discovered in the final TX wins over this request’s stale source picture', async () => {
  const concurrent = harness(), historical = await concurrent.run(), concurrentState = concurrent.state()
  const h = harness()
  h.afterCommit('g7', () => h.mutate(s => {
    s.receipts = concurrentState.receipts; s.version = '99'; s.rows = 70; s.rowIds = ['new-current-row']; s.stateXmin = '200'
  }))
  assert.deepEqual(await h.run(), { ...historical, idempotent: true })
  assert.equal(h.counts().liveChecks, 7); assert.equal(h.batches().epochReads, 1, 'historical replay does not demand a new source epoch')
  assert.equal(h.state().version, '99'); assert.equal(h.state().rows, 70); assert.equal(h.state().proposals, 1)
  assert.equal(h.events.includes('projection-delete'), false); assert.equal(h.events.includes('receipt-insert'), false)
  h.assertNoLeakedAuthorization()
})

for (const fail of ['materializer', 'projection', 'metadata', 'receipt', 'audit', 'commit'] as const) test(`own TX rollback when ${fail} fails; earlier derived commits never imply partial publication`, async () => {
  const h = harness({ fail, acting: fail === 'audit' }), before = h.state()
  await assert.rejects(h.run()); assertOnlyDerivedSurvived(h, before, fail === 'materializer' ? 0 : 1)
  assert.equal(h.counts().attempts, fail === 'materializer' ? 2 : 7); assert.equal(h.events.at(-1), 'rollback')
  if (fail === 'audit') {
    assert.ok(h.state().audit.length > 0, 'the earlier materializer audit was committed honestly')
    assert.ok(h.events.lastIndexOf('receipt-insert') < h.events.lastIndexOf('audit'))
  }
})

test('audit failure in the materializer rolls its own proposal back, without any publication or leaked audit scope', async () => {
  const h = harness({ acting: true, fail: 'audit', auditPhase: 'materializer' }), before = h.state()
  await assert.rejects(h.run(), /AUDIT_FAILURE/); assert.deepEqual(h.state(), before); assert.equal(h.counts().attempts, 2)
  h.assertNoLeakedAuthorization()
})

test('relaunch after the final audit rollback produces only one publication receipt and does not duplicate source proposals', async () => {
  const h = harness({ acting: true, fail: 'audit' }), before = h.state()
  await assert.rejects(h.run(), /AUDIT_FAILURE/); assertOnlyDerivedSurvived(h, before)
  h.clearFailure(); const result = await h.run()
  assert.equal(result.idempotent, false); assert.equal(result.projectionVersion, '8'); assert.equal(h.state().proposals, 1)
  assert.equal(Object.keys(h.state().receipts).length, 1); assert.deepEqual(h.state().receipts[`${ACTOR}:${KEY}`].result, result)
  assert.deepEqual(await h.run(), { ...result, idempotent: true }); assert.equal(h.counts().rebuildCalls, 2)
  h.assertNoLeakedAuthorization()
})

for (const fail of ['materializer', 'document', 'g7'] as const) test(`failed later ${fail} batch can relaunch the SAME command without duplicating derived sources`, async () => {
  const h = harness({ rowCount: 130, materializerBatches: 3, fail, failBatch: 2, acting: true }), before = h.state()
  await assert.rejects(h.run())
  assertOnlyDerivedSurvived(h, before, fail === 'materializer' ? 1 : 3)
  assert.equal(Object.keys(h.state().receipts).length, 0); assert.equal(h.state().dirty, true)
  h.clearFailure(); const result = await h.run()
  assert.equal(result.idempotent, false); assert.equal(result.projectionVersion, '8'); assert.equal(result.rows, 130)
  assert.equal(h.state().proposals, 3); assert.deepEqual(h.state().proposalIds, ['source-1', 'source-2', 'source-3'])
  assert.equal(Object.keys(h.state().receipts).length, 1); assert.equal(h.counts().materializerCalls, 2)
  assert.equal(h.counts().rebuildCalls, fail === 'materializer' ? 1 : 2, 'relaunch recalculates sources, not a cached partial plan')
  const replay = await h.run(); assert.deepEqual(replay, { ...result, idempotent: true }); assert.equal(h.state().proposals, 3)
  h.assertNoLeakedAuthorization()
})

for (const changed of ['epoch', 'queue', 'xmin', 'version', 'dirty', 'dirtyReason'] as const) test(`changed source ${changed} aborts before projection publication and receipt`, async () => {
  const h = harness(), before = h.state()
  h.afterCommit('g7', () => {
    if (changed === 'epoch') h.changeEpoch()
    else h.mutate(s => {
      if (changed === 'queue') s.queue[0].xmin = '45'
      if (changed === 'xmin') s.stateXmin = '102'
      if (changed === 'version') s.version = '9'
      if (changed === 'dirty') s.dirty = false
      if (changed === 'dirtyReason') s.dirtyReason = 'OTHER_WRITER'
    })
  })
  await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_SOURCE_CHANGED')
  assert.equal(h.state().proposals, 1); assert.equal(h.state().rows, before.rows); assert.deepEqual(h.state().rowIds, before.rowIds)
  assert.deepEqual(h.state().receipts, {}); assert.deepEqual(h.state().metadata, before.metadata); assert.deepEqual(h.state().accounts, before.accounts)
  assert.equal(h.events.includes('global-lock'), false); assert.equal(h.events.includes('projection-delete'), false)
  assert.equal(h.events.includes('receipt-insert'), false); assert.equal(h.events.some(e => e.startsWith('retry-delay')), false)
  h.assertNoLeakedAuthorization()
})

for (const phase of ['picture', 'document'] as const) test(`changed queue after ${phase} aborts at the next bounded batch, not just at the final publication`, async () => {
  const h = harness({ rowCount: 130 })
  h.afterCommit(phase, () => h.mutate(s => { s.queue.push({ kind: 'DOCUMENT', sourceId: 'new-source', xmin: '45', changedAt: DATE }) }))
  await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_SOURCE_CHANGED')
  assert.equal(h.documentCalls.length, phase === 'picture' ? 0 : 1); assert.equal(h.g7Calls.length, 0)
  assert.equal(h.state().rows, 2); assert.equal(h.state().proposals, 1); assert.deepEqual(h.state().receipts, {})
})

test('source epoch changing after the picture invalidates otherwise unchanged control throughout all document/G7 batches', async () => {
  const h = harness({ rowCount: 130 }), before = h.state()
  h.afterCommit('picture', h.changeEpoch)
  await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_SOURCE_CHANGED')
  assert.equal(h.documentCalls.length, 3); assert.equal(h.g7Calls.length, 7); assert.equal(h.batches().epochReads, 2)
  assertOnlyDerivedSurvived(h, before); assert.equal(h.events.includes('projection-delete'), false)
})

test('singleton xmin changed while acquiring the publication lock aborts before DELETE and receipt', async () => {
  const h = harness({ lockXmin: '102' }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_SOURCE_CHANGED')
  assertOnlyDerivedSurvived(h, before); assert.ok(h.events.includes('singleton-lock')); assert.equal(h.events.includes('projection-delete'), false)
})

for (const revoke of ['acl', 'runtime', 'acting'] as const) test(`fresh ${revoke} revocation between derived commit and source read prevents further work`, async () => {
  const h = harness({ acting: revoke === 'acting' }), before = h.state()
  h.afterCommit('materializer', () => revoke === 'acl' ? h.revoke() : revoke === 'runtime' ? h.disableRuntime() : h.revokeActing())
  // Acting checks protect locks/writes; the read-only picture is not a new grant.
  await assert.rejects(h.run(), (error: any) => revoke === 'acl' ? error.code === 'ACCESS_REVOKED'
    : revoke === 'runtime' ? /RUNTIME_DISABLED/.test(error.message) : /IMPERSONATION_WRITE_DENIED/.test(error.message))
  assertOnlyDerivedSurvived(h, before); assert.equal(h.events.includes('projection-delete'), false)
  assert.equal(h.counts().liveChecks, h.counts().attempts)
})

for (const revoke of ['acl', 'runtime', 'acting'] as const) test(`fresh ${revoke} revocation after the baseline preserves native review and acting authorization boundaries`, async () => {
  const h = harness({ acting: revoke === 'acting' }), before = h.state()
  h.afterCommit('picture', () => revoke === 'acl' ? h.revoke() : revoke === 'runtime' ? h.disableRuntime() : h.revokeActing())
  await assert.rejects(h.run(), (error: any) => revoke === 'acl' ? error.code === 'ACCESS_REVOKED'
    : revoke === 'runtime' ? /RUNTIME_DISABLED/.test(error.message) : /IMPERSONATION_WRITE_DENIED/.test(error.message))
  assert.equal(h.reviewCalls.length, revoke === 'acting' ? 1 : 0, 'acting middleware guards native locks/writes, not read-only source checks')
  assert.equal(h.decoratedReviews.length, revoke === 'acting' ? 1 : 0)
  assert.equal(h.counts().attempts, revoke === 'acting' ? 7 : 4)
  assert.equal(h.counts().liveChecks, h.counts().attempts)
  assert.equal(h.events.includes('projection-delete'), false); assert.equal(h.events.includes('receipt-insert'), false)
  assertOnlyDerivedSurvived(h, before)
})

test('Prisma’s installed acting wrapper retains real/effective audit identities and rolls success receipts back atomically', async () => {
  const h = harness({ acting: true }), first = await h.run()
  assert.equal(first.confirmed, 0); assert.ok(h.state().audit.length > 0)
  assert.ok(h.state().audit.includes(3)); assert.ok(h.state().audit.includes(ACTOR))
  assert.ok(h.state().audit.some(value => typeof value === 'string' && value.includes('reconstruir_bandeja')))
  const derived = h.traces.find(t => t.phases.includes('materializer'))!, published = h.traces.at(-1)!
  assert.ok(derived.committed!.audit.length > 0); assert.ok(published.committed!.audit.length > derived.committed!.audit.length)
  const auditTxs = h.statements.filter(s => s.sql.includes('INSERT INTO impersonation_event_log')).map(s => s.tx)
  assert.deepEqual(auditTxs, [derived.tx, published.tx])
  const before = h.state(); h.revokeActing()
  await assert.rejects(h.run({ ...COMMAND, idempotencyKey: OTHER_KEY }), /IMPERSONATION_WRITE_DENIED/)
  assert.deepEqual(h.state(), before); h.assertNoLeakedAuthorization()
})

test('P2034 retry is bounded to two retries and every attempt revalidates access in a fresh rolled-back tx', async () => {
  const h = harness({ conflicts: 2 }), result = await h.run()
  assert.equal(result.projectionVersion, '8'); assert.equal(h.state().proposals, 1); assert.equal(Object.keys(h.state().receipts).length, 1)
  assert.deepEqual(h.counts(), { attempts: 9, liveChecks: 9, materializerCalls: 1, rebuildCalls: 1 })
  assert.deepEqual(h.traces.slice(0, 3).map(t => t.outcome), ['rollback', 'rollback', 'commit'])
  assert.deepEqual(h.events.filter(e => e.startsWith('retry-delay')), ['retry-delay:25', 'retry-delay:50'])
  const exhausted = harness({ conflicts: 3 }), before = exhausted.state()
  await assert.rejects(exhausted.run(), (error: any) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034')
  assert.equal(exhausted.counts().attempts, 3); assert.deepEqual(exhausted.state(), before)
  exhausted.assertNoLeakedAuthorization(); h.assertNoLeakedAuthorization()
})

for (const phase of ['materializer', 'review', 'document', 'g7', 'publication'] as const) test(`P2034 retries only its own ${phase} batch, not already committed source materialization or the global plan`, async () => {
  const h = harness({ conflicts: 2, conflictPhase: phase }), result = await h.run()
  assert.equal(result.rows, 9); assert.equal(h.state().proposals, 1); assert.equal(h.state().version, '8')
  assert.equal(h.counts().attempts, 9); assert.equal(h.counts().liveChecks, 9)
  assert.equal(h.counts().materializerCalls, 1); assert.equal(h.counts().rebuildCalls, 1)
  assert.equal(h.batches().materializerBatchCalls, phase === 'materializer' ? 3 : 1)
  assert.equal(h.reviewCalls.length, phase === 'review' ? 3 : 1)
  assert.equal(h.decoratedReviews.length, 1, 'a retried review does not decorate a rolled-back source result')
  assert.equal(h.documentCalls.length, phase === 'document' ? 3 : 1); assert.equal(h.g7Calls.length, phase === 'g7' ? 3 : 1)
  assert.equal(h.insertCalls.length, phase === 'publication' ? 3 : 1)
  assert.equal(Object.keys(h.state().receipts).length, 1); assert.equal(new Set(h.traces.map(t => t.tx)).size, 9)
  h.assertNoLeakedAuthorization()
})

test('exhausted P2034 publication rolls back projection and receipt but preserves the earlier derived commit', async () => {
  const h = harness({ conflicts: 3, conflictPhase: 'publication', acting: true }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034')
  assertOnlyDerivedSurvived(h, before); assert.equal(h.counts().attempts, 9)
  assert.equal(h.traces.filter(t => t.phases.includes('publication') && t.outcome === 'rollback').length, 3)
})

test('exhausted P2034 fresh review preserves earlier proposals but never calculates, decorates or publishes a stale source result', async () => {
  const h = harness({ conflicts: 3, conflictPhase: 'review', acting: true }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034')
  assertOnlyDerivedSurvived(h, before)
  assert.deepEqual(h.counts(), { attempts: 6, liveChecks: 6, materializerCalls: 1, rebuildCalls: 0 })
  assert.equal(h.reviewCalls.length, 3); assert.equal(h.decoratedReviews.length, 0)
  assert.equal(h.traces.filter(trace => trace.phases.includes('review') && trace.outcome === 'rollback').length, 3)
  assert.deepEqual(h.events.filter(event => event.startsWith('retry-delay')), ['retry-delay:25', 'retry-delay:50'])
  assert.equal(h.documentCalls.length, 0); assert.equal(h.g7Calls.length, 0)
  assert.equal(h.events.includes('projection-delete'), false); assert.equal(h.events.includes('receipt-insert'), false)
})

test('revocation after P2034 stops the second attempt before proposals and receipt', async () => {
  const h = harness({ conflicts: 1, revokeAfterConflict: true }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === 'ACCESS_REVOKED')
  assert.deepEqual(h.state(), before); assert.deepEqual(h.counts(), { attempts: 2, liveChecks: 2, materializerCalls: 0, rebuildCalls: 0 })
})

for (const error of [Object.assign(new Error('lookalike'), { code: 'P2034' }),
  new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '5.22.0' }),
  Object.assign(new Error('SQLSTATE'), { code: '40001' }), Object.assign(new Error('timeout'), { code: 'P2028' }),
  new Prisma.PrismaClientKnownRequestError('real timeout', { code: 'P2028', clientVersion: '5.22.0' }),
  new Error('unknown SQL failure with private fixture data')]) {
  test(`does not retry ${error.message} just because an error carries a code`, async () => {
    const h = harness({ conflicts: 1, error }), before = h.state()
    await assert.rejects(h.run(), candidate => candidate === error)
    assert.equal(h.counts().attempts, 1); assert.deepEqual(h.state(), before)
    assert.equal(h.events.some(e => e.startsWith('retry-delay')), false)
  })
}

for (const code of ['P2028', 'UNKNOWN'] as const) test(`later ${code} failure is not automatically retried or disguised as an all-or-nothing source rollback`, async () => {
  const error = code === 'P2028' ? new Prisma.PrismaClientKnownRequestError('timeout', { code, clientVersion: '5.22.0' }) : new Error('PRIVATE_DATABASE_FAILURE')
  const h = harness({ conflicts: 1, conflictPhase: 'publication', error }), before = h.state()
  await assert.rejects(h.run(), candidate => candidate === error); assertOnlyDerivedSurvived(h, before)
  assert.equal(h.counts().attempts, 7); assert.equal(h.events.some(e => e.startsWith('retry-delay')), false)
  const mapped = h.api.conciliarManualRebuildErrorResponse(error)
  assert.equal(mapped.status, 503); assert.equal(mapped.body.codigo, 'CONCILIAR_RESULTADO_INCIERTO')
  assert.doesNotMatch(JSON.stringify(mapped), /PRIVATE_DATABASE_FAILURE|P2028|SQL|source-1/)
})

for (const code of ['P2028', 'UNKNOWN'] as const) test(`fresh review ${code} failure is never retried, calculated, decorated or published`, async () => {
  const error = code === 'P2028' ? new Prisma.PrismaClientKnownRequestError('review timeout', { code, clientVersion: '5.22.0' }) : new Error('PRIVATE_REVIEW_FAILURE')
  const h = harness({ conflicts: 1, conflictPhase: 'review', error }), before = h.state()
  await assert.rejects(h.run(), candidate => candidate === error); assertOnlyDerivedSurvived(h, before)
  assert.deepEqual(h.counts(), { attempts: 4, liveChecks: 4, materializerCalls: 1, rebuildCalls: 0 })
  assert.equal(h.reviewCalls.length, 1); assert.equal(h.decoratedReviews.length, 0)
  assert.equal(h.events.some(event => event.startsWith('retry-delay')), false)
  assert.equal(h.events.includes('calculate-plan'), false); assert.equal(h.events.includes('projection-delete'), false)
  const mapped = h.api.conciliarManualRebuildErrorResponse(error)
  assert.equal(mapped.status, 503); assert.equal(mapped.body.codigo, 'CONCILIAR_RESULTADO_INCIERTO')
  assert.doesNotMatch(JSON.stringify(mapped), /PRIVATE_REVIEW_FAILURE|P2028|SQL|source-1/)
})

test('malformed request and server actor fail before any transaction; no background/automatic dependency can be reached', async () => {
  const h = harness()
  await assert.rejects(h.run({ ...COMMAND, actorId: 3 })); await assert.rejects(h.run(COMMAND, 0)); await assert.rejects(h.run(COMMAND, 1.5))
  assert.equal(h.counts().attempts, 0); assert.deepEqual(h.events, [])
  assert.doesNotMatch(serviceSource, /confirmarB4Tx|confirmEasy|runEasy|confirmarRecibo|schedule|after\(|financial-command|new PrismaClient|\$queryRawUnsafe|\$executeRawUnsafe|process\.env|refreshAffected/)
  assert.match(serviceSource, /materializeConciliarDirectProposalsBatched\(actorId, runTx\)/)
  assert.match(serviceSource, /readConciliarPreparationSourceEpochTx\(tx, true\)/)
  assert.match(serviceSource, /sealConciliarProjectionRowsTx\(tx, page, guarded\)/)
  assert.doesNotMatch(serviceSource, /rebuildConciliarProjectionTx|timeout:\s*120_000|\bP2028\b[^\n]*throw/)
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
  assert.equal(h.counts().rebuildCalls, 1); assert.equal(h.counts().materializerCalls, 1)
})

for (const invalid of ['json', 'idempotent', 'before', 'equal', 'overflow'] as const) test(`invalid stored receipt ${invalid} cannot become a historical replay`, async () => {
  const h = harness(); await h.run()
  h.mutate(s => {
    const r = s.receipts[`${ACTOR}:${KEY}`]
    if (invalid === 'json') r.result = '{broken-json'
    if (invalid === 'idempotent') (r.result as any).idempotent = true
    if (invalid === 'before') r.beforeVersion = '-1'
    if (invalid === 'equal') r.beforeVersion = r.afterVersion
    if (invalid === 'overflow') r.afterVersion = '9223372036854775808'
  })
  const before = h.state(); await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_RECEIPT_INVALID')
  assert.deepEqual(h.state(), before); assert.equal(h.counts().rebuildCalls, 1)
})

test('historical receipt stored as JSON text is still replayed without reading the current epoch or recalculating', async () => {
  const h = harness(), result = await h.run(); h.mutate(s => { s.receipts[`${ACTOR}:${KEY}`].result = JSON.stringify(result) })
  h.changeEpoch(); const epochReads = h.batches().epochReads
  assert.deepEqual(await h.run(), { ...result, idempotent: true }); assert.equal(h.batches().epochReads, epochReads)
})

for (const brokenSeal of ['missing', 'reordered'] as const) test(`G7 ${brokenSeal} population is never partially published`, async () => {
  const h = harness({ brokenSeal }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_SOURCE_CHANGED'); assertOnlyDerivedSurvived(h, before)
  assert.equal(h.events.includes('projection-delete'), false)
})

for (const invalid of ['rows-limit', 'duplicates', 'queue-limit', 'accounts-limit'] as const) test(`closed population ${invalid} fails without a truncated publication`, async () => {
  const h = harness({ rowCount: invalid === 'rows-limit' ? 25_001 : 9, duplicateRows: invalid === 'duplicates', accountCount: invalid === 'accounts-limit' ? 101 : 2 })
  if (invalid === 'queue-limit') h.mutate(s => { s.queue = Array.from({ length: 25_001 }, (_, i) => ({ kind: 'DOCUMENT', sourceId: String(i), xmin: '44', changedAt: DATE })) })
  const before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === 'PROYECCION_DEMASIADA'); assertOnlyDerivedSurvived(h, before)
})

for (const returning of ['missing', 'invalid', 'unchanged'] as const) test(`invalid final RETURNING ${returning} rolls back projection, queue, state and receipt together`, async () => {
  const h = harness({ returning }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === (returning === 'unchanged' ? 'CONCILIAR_REBUILD_SOURCE_CHANGED' : 'CONCILIAR_PROJECTION_STATE_INVALID'))
  assertOnlyDerivedSurvived(h, before); assert.equal(h.events.includes('state-returning'), true); assert.equal(h.events.includes('receipt-insert'), false)
})

test('receipt affected-row count mismatch rolls back the entire publication, not its earlier proposals', async () => {
  const h = harness({ receiptInserted: 0 }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_RECEIPT_INVALID'); assertOnlyDerivedSurvived(h, before)
})

test('publication consumes only the photographed queue versions in 50-row batches and verifies no remaining entries', async () => {
  const h = harness()
  h.mutate(s => { s.queue = Array.from({ length: 130 }, (_, i) => ({ kind: 'DOCUMENT', sourceId: `source-${i}`, xmin: String(i + 1), changedAt: DATE })) })
  const before = h.state(), result = await h.run()
  assert.equal(result.rows, 9); assert.deepEqual(h.state().queue, [])
  const deletes = h.statements.filter(s => s.sql.includes('DELETE FROM area3_conciliar_projection_changes q'))
  assert.deepEqual(deletes.map(s => JSON.parse(s.values[0]).length), [50, 50, 30])
  assert.deepEqual(deletes.flatMap(s => JSON.parse(s.values[0])), before.queue)
  assert.ok(deletes.every(s => s.tx === h.traces.at(-1)!.tx))
  assert.ok(h.events.lastIndexOf('queue-delete') < h.events.lastIndexOf('control-queue'))
  assert.ok(h.events.lastIndexOf('control-queue') < h.events.lastIndexOf('state-returning'))
  assert.equal(h.statements.some(s => s.sql.trim() === 'DELETE FROM area3_conciliar_projection_changes'), false)
})

for (const queueFailure of ['count-mismatch', 'remaining'] as const) test(`queue ${queueFailure} rolls back publication atomically without removing newer changes`, async () => {
  const h = harness({ queueConsumed: queueFailure === 'count-mismatch' ? 0 : undefined, remainingQueue: queueFailure === 'remaining' }), before = h.state()
  await assert.rejects(h.run(), (error: any) => error.code === 'CONCILIAR_REBUILD_SOURCE_CHANGED')
  assertOnlyDerivedSurvived(h, before); assert.equal(h.events.includes('state-returning'), false); assert.equal(h.events.includes('receipt-insert'), false)
})

test('safe error mapping preserves known conflicts but never exposes unknown SQL/private failures', () => {
  const h = harness()
  for (const code of ['P2002', 'P2034']) {
    const response = h.api.conciliarManualRebuildErrorResponse(new Prisma.PrismaClientKnownRequestError('PRIVATE_SQL_DATA', { code, clientVersion: '5.22.0' }))
    assert.equal(response.status, 409); assert.equal(response.body.codigo, 'CONCURRENT_CONFLICT'); assert.doesNotMatch(JSON.stringify(response), /PRIVATE_SQL_DATA/)
  }
  const response = h.api.conciliarManualRebuildErrorResponse(new Error('PRIVATE_SQL_DATA'))
  assert.equal(response.status, 503); assert.equal(response.body.codigo, 'CONCILIAR_RESULTADO_INCIERTO'); assert.doesNotMatch(JSON.stringify(response), /PRIVATE_SQL_DATA/)
})

for (const [phase, expected] of [['picture', 'BASELINE'], ['review', 'REVIEW'], ['g7', 'G7'], ['publication', 'PUBLICATION']] as const) {
  test(`internal ${expected} timeout diagnostics retain the SAME frozen error and no source/authority fields`, async () => {
    const error = Object.freeze(new Prisma.PrismaClientKnownRequestError('PRIVATE_SOURCE_AND_SQL', { code: 'P2028', clientVersion: '5.22.0' }))
    const h = harness({ conflicts: 1, conflictPhase: phase, error })
    assert.equal(h.api.readConciliarManualRebuildFailureDiagnostics(error), null)
    await assert.rejects(h.run(), candidate => candidate === error)
    const diagnostic = h.api.readConciliarManualRebuildFailureDiagnostics(error)
    const measured = phase === 'picture' || phase === 'publication'
    assert.deepEqual(Object.keys(diagnostic).sort(), measured ? ['elapsedMs', 'phase', 'steps'] : ['elapsedMs', 'phase'])
    assert.equal(diagnostic.phase, expected); assert.ok(Number.isSafeInteger(diagnostic.elapsedMs) && diagnostic.elapsedMs >= 0)
    assert.equal(Object.isFrozen(diagnostic), true)
    if (measured) {
      assert.equal(Object.isFrozen(diagnostic.steps), true)
      assert.deepEqual(Array.from(diagnostic.steps, (s: any) => s.step), phase === 'picture' ? ['EPOCH', 'PLAN'] : ['EPOCH'])
      for (const step of diagnostic.steps) {
        assert.deepEqual(Object.keys(step).sort(), ['completed', 'elapsedMs', 'step'])
        assert.ok(Number.isSafeInteger(step.elapsedMs) && step.elapsedMs >= 0)
        assert.equal(step.completed, true); assert.equal(Object.isFrozen(step), true)
      }
    }
    assert.doesNotMatch(JSON.stringify(diagnostic), /PRIVATE|SQL|actor|source|capability|token/i)
    assert.equal(h.events.some(event => event.startsWith('retry-delay')), false)
    assert.equal(h.api.conciliarManualRebuildErrorResponse(error).body.codigo, 'CONCILIAR_RESULTADO_INCIERTO')
    h.assertNoLeakedAuthorization()
  })
}

test('technical diagnostics cannot be forged by a caller or leak across service instances', async () => {
  const error = new Error('PRIVATE_FAILED_BATCH'), h = harness({ conflicts: 1, conflictPhase: 'g7', error })
  await assert.rejects(h.run(), candidate => candidate === error)
  const independent = harness()
  assert.equal(independent.api.readConciliarManualRebuildFailureDiagnostics(error), null)
  for (const value of [null, 'G7', { phase: 'G7', elapsedMs: 1 }, new Error('PRIVATE_FAILED_BATCH')]) {
    assert.equal(h.api.readConciliarManualRebuildFailureDiagnostics(value), null)
  }
})

for (const [stepFailure, stepFailureAt, phase, steps] of [
  ['epoch', 1, 'BASELINE', [['EPOCH', false]]],
  ['plan', 1, 'BASELINE', [['EPOCH', true], ['PLAN', false]]],
  ['epoch', 2, 'PUBLICATION', [['EPOCH', false]]],
] as const) test(`failed ${phase} ${stepFailure} step is measured once with original error and no retry`, async () => {
  const error = Object.freeze(new Prisma.PrismaClientKnownRequestError('PRIVATE_SQL', { code: 'P2028', clientVersion: '5.22.0' }))
  const h = harness({ stepFailure, stepFailureAt, error }), before = h.state()
  await assert.rejects(h.run(), candidate => candidate === error)
  const diagnostic = h.api.readConciliarManualRebuildFailureDiagnostics(error)
  assert.equal(diagnostic.phase, phase)
  assert.deepEqual(Array.from(diagnostic.steps, (s: any) => [s.step, s.completed]), steps)
  assert.equal(Object.isFrozen(diagnostic), true); assert.equal(Object.isFrozen(diagnostic.steps), true)
  for (const step of diagnostic.steps) {
    assert.deepEqual(Object.keys(step).sort(), ['completed', 'elapsedMs', 'step'])
    assert.ok(Number.isSafeInteger(step.elapsedMs) && step.elapsedMs >= 0); assert.equal(Object.isFrozen(step), true)
  }
  assert.equal(h.batches().epochReads, stepFailure === 'epoch' ? stepFailureAt : 1)
  assert.equal(h.events.filter(event => event === 'read-sources').length, stepFailure === 'epoch' && stepFailureAt === 1 ? 0 : 1)
  assert.equal(h.events.some(event => event.startsWith('retry-delay')), false)
  assert.doesNotMatch(JSON.stringify(diagnostic), /PRIVATE|SQL|actor|source|capability|token/i)
  assertOnlyDerivedSurvived(h, before)
})

test('only the two epoch transactions have 90 seconds; every other committed batch remains 30 seconds', async () => {
  const h = harness({ rowCount: 123, materializerBatches: 3 })
  await h.run()
  const epochTraces = h.traces.filter(t => t.phases.includes('picture') || t.phases.includes('publication'))
  assert.equal(epochTraces.length, 2)
  for (const trace of h.traces) assert.equal(trace.timeout, epochTraces.includes(trace) ? 90_000 : 30_000)
  assert.match(serviceSource, /const options = phase === 'BASELINE' \|\| phase === 'PUBLICATION' \? EPOCH_TX_OPTIONS : TX_OPTIONS/)
  assert.match(serviceSource, /const EPOCH_TX_OPTIONS = \{ \.\.\.TX_OPTIONS, timeout: 90_000 \}/)
  assert.doesNotMatch(serviceSource, /timeout:\s*120_000/)
  assert.equal(h.events.some(event => event.startsWith('retry-delay')), false)
  h.assertNoLeakedAuthorization()
})

test('failed epoch page metrics are frozen internal attribution on the same error, never HTTP or authority', async () => {
  const error = Object.freeze(new Prisma.PrismaClientKnownRequestError('PRIVATE_SQL', { code: 'P2028', clientVersion: '5.22.0' }))
  const epochFailureDiagnostic = Object.freeze({ pageIndex: 2, pageCount: 4, pageTableCount: 5, pageElapsedMs: 1, previousPageElapsedMs: 62455 })
  const h = harness({ stepFailure: 'epoch', error, epochFailureDiagnostic }), before = h.state()
  await assert.rejects(h.run(), candidate => candidate === error)
  const diagnostic = h.api.readConciliarManualRebuildFailureDiagnostics(error)
  assert.deepEqual(Object.keys(diagnostic).sort(), ['elapsedMs', 'epochPage', 'phase', 'steps'])
  assert.equal(diagnostic.epochPage, epochFailureDiagnostic); assert.equal(Object.isFrozen(diagnostic.epochPage), true)
  assert.deepEqual(Object.keys(diagnostic.epochPage).sort(), ['pageCount', 'pageElapsedMs', 'pageIndex', 'pageTableCount', 'previousPageElapsedMs'])
  assert.equal(diagnostic.phase, 'BASELINE'); assert.equal(h.traces.at(-1)?.timeout, 90_000)
  assert.doesNotMatch(JSON.stringify(diagnostic), /PRIVATE|SQL|actor|source|capability|token/i)
  assert.doesNotMatch(JSON.stringify(h.api.conciliarManualRebuildErrorResponse(error)), /epochPage|pageElapsedMs|62455|PRIVATE_SQL/)
  assert.equal(h.events.some(event => event.startsWith('retry-delay')), false)
  assertOnlyDerivedSurvived(h, before)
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
