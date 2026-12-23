import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { Prisma } from '@prisma/client'
import ts from 'typescript'

/**
 * Offline regression: actual repository, installed lib/prisma.ts middleware,
 * tokenizer and ISP policy/server functions. Only persistence and the absent
 * request-context boundary are synthetic. No real PrismaClient, .env, DB,
 * network, provider, user or session is loaded/used.
 *
 * Run: ./node_modules/.bin/tsx --test scripts/test-finance-sync-counters-isp-guard.ts
 * The SQL dispatcher below models only the exercised statements, NOT PostgreSQL
 * syntax, isolation/concurrency or provider/B7 integration; unexpected IO fails.
 */
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')
const ADAPTER = 'lib/finanzas/sync-jobs/prisma-repository.ts'
const NOW = new Date('2026-12-04T22:00:00.000Z')
const UNTIL = new Date('2026-12-04T23:00:00.000Z')
const JOB_ID = '11111111-1111-4111-8111-111111111111'
const ITEM_ID = '22222222-2222-4222-8222-222222222222'
const TOKEN = 'synthetic-lease'
type Source = 'ISP' | 'ONEDRIVE'
type Row = Record<string, any>
type State = { job: Row; items: Row[]; domain: Row[]; banking: Row; sourceIdentity: Row }

function fixture(source: Source, empty = false): State {
  return {
    job: {
      id: JOB_ID, source, trigger: 'MANUAL', status: 'RUNNING', phase: 'PROCESSING',
      scope: {}, checkpoint: {}, total: empty ? 0 : 1, processed: 0, nuevas: 0,
      actualizadas: 0, errores: 0, unchanged: 0, cancelled: 0, actorId: null,
      recoveries: 0, cancelRequestedAt: null, leaseToken: TOKEN, leaseUntil: UNTIL,
      lastError: null, lastErrorDetail: null, createdAt: NOW, startedAt: NOW,
      finishedAt: null, idempotencyKey: 'synthetic-key', requestHash: '',
    },
    items: empty ? [] : [{
      id: ITEM_ID, jobId: JOB_ID, source, sourceKey: 'synthetic:invoice:1',
      tipo: source === 'ISP' ? 'ISP_FACTURA' : 'ONEDRIVE_FACTURA', data: { synthetic: true },
      sequence: 1, status: 'PROCESSING', outcome: null, attempts: 3, retryAt: null,
      leaseToken: TOKEN, leaseUntil: UNTIL, confirmedAt: null, lastError: null,
      lastErrorDetail: null, createdAt: NOW, updatedAt: NOW, processedAt: null,
      appliedSourceHash: null,
    }],
    domain: [],
    banking: { balanceCents: 12100, collections: [], remittances: [] },
    sourceIdentity: { name: 'Synthetic identity preserved', taxId: 'SYNTHETIC' },
  }
}

/** Reinsert only the historical comment in memory, at the actual counters AST. */
function historicalComment(source: string): string {
  const file = ts.createSourceFile(ADAPTER, source, ts.ScriptTarget.Latest, true)
  let insertion: number | undefined
  function visit(node: ts.Node) {
    if (ts.isMethodDeclaration(node) && node.name.getText(file) === 'counters') {
      function findTemplate(child: ts.Node) {
        if (ts.isTaggedTemplateExpression(child) && child.tag.getText(file) === 'tx.$executeRaw') {
          const part = ts.isNoSubstitutionTemplateLiteral(child.template) ? child.template : child.template.head
          const offset = part.getText(file).indexOf('last_error=')
          assert(offset >= 0, 'Historical counters insertion point missing')
          insertion = part.getStart(file) + offset
        }
        ts.forEachChild(child, findTemplate)
      }
      ts.forEachChild(node, findTemplate)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  assert.notEqual(insertion, undefined)
  return source.slice(0, insertion) + '-- Keep the latest durable per-item code; successful items never carry one.\n        ' + source.slice(insertion)
}

function harness(source: Source, options: { historical?: boolean; empty?: boolean } = {}) {
  const cache = new Map<string, any>()
  const stats = { transactions: 0, rollbacks: 0, counters: 0, domainAttempts: 0, passed: [] as any[], attempted: [] as any[] }
  let failureAfterCounters = false

  class SyntheticPrisma {
    state = fixture(source, options.empty)
    middleware: any[] = []
    $use(fn: any) { this.middleware.push(fn) }
    async call(params: any): Promise<any> {
      stats.attempted.push(params)
      let index = 0
      const next = async (p: any): Promise<any> => index < this.middleware.length
        ? this.middleware[index++](p, next) : this.finish(p)
      return next(params)
    }
    finish(params: any): any {
      stats.passed.push(params)
      if (params.model) {
        assert.equal(params.model, 'DocumentoConciliable', 'Unexpected model IO')
        assert.equal(params.action, 'create')
        stats.domainAttempts++
        assert(!this.state.domain.some(row => row.id === params.args.data.id), 'Synthetic duplicate domain write')
        const row = structuredClone(params.args.data)
        this.state.domain.push(row)
        return row
      }
      const first = params.args[0]
      const strings = typeof first === 'string' ? [first] : Array.isArray(first) ? first : first.strings
      const values = Array.isArray(first) || typeof first === 'string' ? params.args.slice(1) : first.values
      const sql = strings.join('?').replace(/\s+/g, ' ').trim()
      const state = this.state
      if (sql === 'SELECT clock_timestamp() AS now LIMIT 1') return [{ now: NOW }]
      if (sql === 'SELECT pg_advisory_xact_lock(hashtextextended(?, 0))::text AS locked') {
        assert.deepEqual(values, ['isp-origen:ownership:v1'])
        return [{ locked: '' }]
      }
      if (sql.startsWith('SELECT finance_sync_p2_assert_apply_guard(')) {
        const [jobId, itemId, token, deadline] = values
        const item = state.items.find(row => row.id === itemId)
        if (jobId !== state.job.id || state.job.status !== 'RUNNING' || state.job.cancelRequestedAt
          || state.job.leaseToken !== token || state.job.leaseUntil <= NOW || deadline <= NOW
          || !item || item.confirmedAt || item.status !== 'PROCESSING'
          || item.leaseToken !== token || item.leaseUntil <= NOW) throw new Error('FINANCE_SYNC_P2_ITEM_FENCE')
        return 1
      }
      if (sql.includes('FROM finance_sync_items_p2 i JOIN finance_sync_jobs_p2 j')) {
        assert.equal(values[0], ITEM_ID)
        return structuredClone(state.items.filter(row => row.id === values[0]))
      }
      if (sql.startsWith('SELECT') && sql.includes('FROM finance_sync_jobs_p2 j') && sql.includes('WHERE j.id=')) {
        assert.equal(values[0], JOB_ID)
        return structuredClone(values[0] === state.job.id ? [state.job] : [])
      }
      if (sql.startsWith('SELECT id FROM finance_sync_items_p2 WHERE job_id=')) {
        assert.equal(values[0], JOB_ID)
        return state.items.filter(row => !row.confirmedAt).slice(0, 1).map(row => ({ id: row.id }))
      }
      if (sql.startsWith('UPDATE finance_sync_items_p2 SET outcome=')) {
        const [outcome, status, confirmedAt, processedAt, lastError, hash, itemId, jobId, token] = values
        assert.equal(jobId, JOB_ID)
        const row = state.items.find(item => item.id === itemId && !item.confirmedAt && item.status === 'PROCESSING' && item.leaseToken === token)
        assert(row, 'Synthetic acknowledgement fence')
        Object.assign(row, { outcome, status, confirmedAt, processedAt, lastError, lastErrorDetail: null,
          appliedSourceHash: hash, retryAt: null, leaseToken: null, leaseUntil: null, updatedAt: NOW })
        return 1
      }
      if (sql.startsWith('UPDATE finance_sync_items_p2 SET status=?')) {
        const [status, outcome, confirmedAt, processedAt, retryAt, lastError, itemId, jobId, token] = values
        assert.equal(jobId, JOB_ID)
        const row = state.items.find(item => item.id === itemId && !item.confirmedAt && item.leaseToken === token)
        assert(row, 'Synthetic failure fence')
        Object.assign(row, { status, outcome, confirmedAt, processedAt, retryAt, lastError,
          lastErrorDetail: null, leaseToken: null, leaseUntil: null, updatedAt: NOW })
        return 1
      }
      if (sql.startsWith('UPDATE finance_sync_jobs_p2 SET last_error=?')) {
        const [lastError, jobId, token] = values
        assert.equal(jobId, JOB_ID); assert.equal(token, TOKEN)
        Object.assign(state.job, { lastError, lastErrorDetail: null })
        return 1
      }
      if (sql.startsWith('UPDATE finance_sync_jobs_p2 j SET processed=c.processed')) {
        assert.equal(values.length, 4)
        assert(values.every((value: any) => value === JOB_ID), 'Counters must bind the same job four times')
        stats.counters++
        // Synthetic aggregate storage, reached ONLY after the actual middleware.
        const rows = state.items.filter(row => row.jobId === JOB_ID)
        const latest = rows.filter(row => row.lastError !== null)
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.sequence - a.sequence)[0]
        Object.assign(state.job, {
          processed: rows.filter(row => row.confirmedAt !== null).length,
          nuevas: rows.filter(row => row.outcome === 'NUEVA').length,
          actualizadas: rows.filter(row => row.outcome === 'ACTUALIZADA').length,
          errores: rows.filter(row => ['ERROR', 'REVISAR'].includes(row.outcome)).length,
          unchanged: rows.filter(row => row.outcome === 'SIN_CAMBIOS').length,
          cancelled: rows.filter(row => row.status === 'CANCELLED').length,
          lastError: latest?.lastError ?? null, lastErrorDetail: latest?.lastErrorDetail ?? null,
        })
        if (failureAfterCounters) throw Object.assign(new Error('SYNTHETIC_SERIALIZATION_FAILURE'), { code: 'P2034' })
        return 1
      }
      if (sql.startsWith("UPDATE finance_sync_jobs_p2 SET phase='FINALIZING'")) {
        const [finishedAt, jobId, token] = values
        assert.equal(jobId, JOB_ID); assert.equal(token, TOKEN)
        Object.assign(state.job, { phase: 'FINALIZING', status: state.job.errores > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED', finishedAt })
        return 1
      }
      throw new Error(`UNEXPECTED_SYNTHETIC_SQL:${sql}`)
    }
    async $transaction(callback: (tx: any) => Promise<any>, config: any): Promise<any> {
      assert.equal(config.isolationLevel, Prisma.TransactionIsolationLevel.Serializable)
      stats.transactions++
      const before = structuredClone(this.state)
      const raw = (action: string) => (...args: any[]) => {
        // Prisma flattens nested Prisma.sql fragments before invoking $use.
        // Preserve its real [string[], ...values] / [Prisma.Sql] argument shapes.
        if (Array.isArray(args[0])) {
          const sql = Prisma.sql(args[0] as TemplateStringsArray, ...args.slice(1))
          args = [sql.strings, ...sql.values]
        }
        return this.call({ action, args, runInTransaction: true })
      }
      const tx = {
        $queryRaw: raw('queryRaw'), $executeRaw: raw('executeRaw'),
        documentoConciliable: { create: (args: any) => this.call({ model: 'DocumentoConciliable', action: 'create', args, runInTransaction: true }) },
      }
      try { return await callback(tx) } catch (error) { this.state = before; stats.rollbacks++; throw error }
    }
  }

  function load(relative: string): any {
    const file = resolve(ROOT, relative)
    assert(file.startsWith(resolve(ROOT, 'lib') + '/'), 'Only reviewed local library imports')
    if (cache.has(file)) return cache.get(file)
    const module = { exports: {} as any }
    cache.set(file, module.exports)
    const mocks: Record<string, any> = {
      '@prisma/client': { Prisma, PrismaClient: SyntheticPrisma },
      'node:async_hooks': { AsyncLocalStorage },
      '@/lib/impersonation-context': { trustedImpersonationContextResolutionFromRequest: async () => ({ status: 'absent' }) },
      '@/lib/impersonation-policy': { impersonationEnabled: () => false, impersonationActorListed: () => false, impersonationRequestAllowed: () => false },
      '@/lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => null },
      '@/lib/finanzas/conciliar-recovery-lock-sql': { REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL: new Set() },
    }
    let sourceText = readFileSync(file, 'utf8')
    if (file === resolve(ROOT, ADAPTER) && options.historical) sourceText = historicalComment(sourceText)
    const compiled = ts.transpileModule(sourceText, { fileName: file, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText
    runInNewContext(compiled, {
      module, exports: module.exports, Date, Error, URL, URLSearchParams, console, setTimeout, clearTimeout,
      // The real guards read ONLY this empty, isolated environment, never the host.
      process: { env: Object.freeze({}) }, globalThis: {},
      require(name: string) {
      // Observational dependency only; all original IO and policy assertions remain unchanged.
      if (['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(name)) return { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} }

        if (Object.hasOwn(mocks, name)) return mocks[name]
        if (name.startsWith('.')) return load(resolve(dirname(file), name + '.ts'))
        throw new Error(`UNEXPECTED_IMPORT:${name}`)
      },
    }, { filename: file })
    cache.set(file, module.exports)
    return module.exports
  }

  const core = load('lib/prisma.ts')
  const server = load('lib/isp-origen-server.ts')
  const db = core.prisma as SyntheticPrisma
  assert.equal(db.middleware.length, 1, 'Actual singleton middleware must be installed')
  const Repository = load(ADAPTER).PrismaFinanceSyncRepository
  const repo = new Repository(db)
  const transaction = (fn: (tx: any) => Promise<any>) => db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  const counters = () => transaction(tx => repo.counters(tx, JOB_ID))
  const finalize = () => repo.finalizeIfDone({ jobId: JOB_ID, token: TOKEN, now: NOW })
  const apply = (callback: (tx: any) => Promise<any>) => repo.applyClaimedItem({
    jobId: JOB_ID, itemId: ITEM_ID, token: TOKEN, now: NOW, deadline: UNTIL,
    actorId: null, appliedSourceHash: 'a'.repeat(64), apply: callback,
  })
  return { db, repo, core, server, stats, transaction, counters, finalize, apply,
    failAfterCounters(value: boolean) { failureAfterCounters = value } }
}

const rejectedByIsp = (error: any) => error.message === 'ISP_ORIGEN_NO_EDITABLE' && error.code === 'ISP_ORIGEN_NO_EDITABLE' && error.status === 409

for (const source of ['ISP', 'ONEDRIVE'] as const) {
  test(`${source}: historical counters comment is rejected by the actual middleware before persistence`, async () => {
    const h = harness(source, { historical: true })
    const before = structuredClone(h.db.state)
    await assert.rejects(h.counters, rejectedByIsp)
    assert.equal(h.stats.passed.length, 0)
    assert.equal(h.stats.counters, 0)
    assert.deepEqual(h.db.state, before)
    assert.equal(h.core.classifyPrisma5RawSqlStatement(h.stats.attempted[0].args), 'unknown')
  })

  test(`${source}: historical comment rolls back a domain write and its item acknowledgement together`, async () => {
    const h = harness(source, { historical: true })
    const before = structuredClone(h.db.state)
    let callbacks = 0
    await assert.rejects(() => h.apply(async (tx: any) => {
      callbacks++
      await tx.documentoConciliable.create({ data: { id: 'synthetic-historical-rollback' } })
      return 'NUEVA'
    }), rejectedByIsp)
    assert.equal(callbacks, 1)
    assert.equal(h.stats.domainAttempts, 1)
    assert.equal(h.stats.counters, 0, 'Old counters must be rejected before persistence')
    assert.equal(h.stats.rollbacks, 1)
    assert.deepEqual(h.db.state, before, 'Historical failure leaves processed=0 and no durable domain/ack')
  })

  test(`${source}: clean counters pass real tagged/Prisma.Sql middleware and preserve aggregate/error semantics`, async () => {
    const h = harness(source)
    const base = h.db.state.items[0]
    h.db.state.items = ['NUEVA', 'ACTUALIZADA', 'SIN_CAMBIOS', 'REVISAR', 'ERROR', null, null].map((outcome, index) => ({
      ...base, id: `synthetic-${index}`, sequence: index + 1, outcome,
      status: outcome === 'ERROR' ? 'FINAL_ERROR' : outcome ? 'COMPLETED' : index === 5 ? 'CANCELLED' : 'QUEUED',
      confirmedAt: outcome ? NOW : null, lastError: outcome === 'REVISAR' ? 'ISP_SOURCE_REQUIRES_REVIEW' : outcome === 'ERROR' ? 'RETRY_EXHAUSTED' : null,
    }))
    await h.counters()
    const row = h.db.state.job
    assert.deepEqual([row.processed, row.nuevas, row.actualizadas, row.errores, row.unchanged, row.cancelled], [5, 1, 1, 2, 1, 1])
    assert.equal(row.lastError, 'RETRY_EXHAUSTED')
    const params = h.stats.passed[0]
    assert.equal(h.core.classifyPrisma5RawSqlStatement(params.args), 'mutating')
    await h.transaction(tx => tx.$executeRaw(Prisma.sql(params.args[0], ...params.args.slice(1))))
    assert.equal(h.stats.counters, 2)
    h.db.state.items = []
    await h.counters()
    assert.equal(h.db.state.job.processed, 0)
    assert.equal(h.db.state.job.errores, 0)
    assert.equal(h.db.state.job.lastError, null, 'No stale item failure after recomputation')
    assert.equal(h.db.state.job.lastErrorDetail, null)
  })

  test(`${source}: empty inventory fails with the old comment and closes with clean counters`, async () => {
    const old = harness(source, { historical: true, empty: true })
    const before = structuredClone(old.db.state)
    await assert.rejects(old.finalize, rejectedByIsp)
    assert.deepEqual(old.db.state, before)
    const h = harness(source, { empty: true })
    const result = await h.finalize()
    assert.equal(result.status, 'COMPLETED')
    assert.equal(result.phase, 'FINALIZING')
    assert.equal(result.total, 0)
    assert.equal(result.processed, 0)
    assert.equal(result.finishedAt.getTime(), NOW.getTime())
    assert.equal(h.stats.counters, 1)
    assert.equal(await h.finalize(), null)
  })

  test(`${source}: REVISAR is durably confirmed, retains its code, and completes with errors rather than stalling`, async () => {
    const h = harness(source)
    const protectedBefore = structuredClone({ banking: h.db.state.banking, sourceIdentity: h.db.state.sourceIdentity })
    let callbacks = 0
    const result = await h.apply(async () => { callbacks++; return { outcome: 'REVISAR', safeError: 'ISP_SOURCE_REQUIRES_REVIEW' } })
    assert.equal(result.kind, 'applied')
    assert.equal(result.item.status, 'COMPLETED')
    assert.equal(result.item.outcome, 'REVISAR')
    assert.equal(result.item.confirmedAt.getTime(), NOW.getTime())
    assert.equal(h.db.state.items[0].appliedSourceHash, null)
    assert.equal(result.job.processed, 1)
    assert.equal(result.job.errores, 1)
    assert.equal(result.job.lastError, 'ISP_SOURCE_REQUIRES_REVIEW')
    const terminal = await h.finalize()
    assert.equal(terminal.status, 'COMPLETED_WITH_ERRORS')
    assert.equal(terminal.finishedAt.getTime(), NOW.getTime())
    assert.equal(terminal.lastError, 'ISP_SOURCE_REQUIRES_REVIEW')
    assert.equal((await h.apply(async () => { callbacks++; return 'NUEVA' })).kind, 'lost_lease')
    assert.equal(callbacks, 1)
    assert.deepEqual(h.db.state.domain, [])
    assert.deepEqual({ banking: h.db.state.banking, sourceIdentity: h.db.state.sourceIdentity }, protectedBefore)
  })

  test(`${source}: exhausted prepare failure is terminal and does not leave finalization stuck`, async () => {
    const h = harness(source)
    const result = await h.repo.failPreparedItem({ jobId: JOB_ID, itemId: ITEM_ID, token: TOKEN, now: NOW, safeError: 'PREPARE_TIMEOUT', maxAttempts: 3 })
    assert.equal(result, 'final_error')
    const row = h.db.state.items[0]
    assert.equal(row.status, 'FINAL_ERROR')
    assert.equal(row.outcome, 'ERROR')
    assert.equal(row.confirmedAt.getTime(), NOW.getTime())
    assert.equal(h.db.state.job.processed, 1)
    assert.equal(h.db.state.job.errores, 1)
    assert.equal(h.db.state.job.lastError, 'PREPARE_TIMEOUT')
    const terminal = await h.finalize()
    assert.equal(terminal.status, 'COMPLETED_WITH_ERRORS')
    assert.equal(terminal.lastError, 'PREPARE_TIMEOUT')
  })

  test(`${source}: synthetic post-counters P2034 rolls back domain/ack/counters without automatic callback replay`, async () => {
    const h = harness(source)
    const before = structuredClone(h.db.state)
    let callbacks = 0
    const domainApply = async (tx: any) => {
      callbacks++
      await tx.documentoConciliable.create({ data: { id: 'synthetic-domain-once', synthetic: true } })
      return 'NUEVA'
    }
    h.failAfterCounters(true)
    await assert.rejects(() => h.apply(domainApply), (error: any) => error.code === 'P2034')
    assert.equal(h.stats.transactions, 1, 'Domain callbacks must not automatically replay on P2034')
    assert.equal(h.stats.rollbacks, 1)
    assert.equal(h.stats.counters, 1, 'Failure occurs after the counter aggregate changed')
    assert.equal(callbacks, 1)
    assert.deepEqual(h.db.state, before, 'Domain, acknowledgement and counters must roll back together')
    h.failAfterCounters(false)
    const result = await h.apply(domainApply)
    assert.equal(result.kind, 'applied')
    assert.equal(result.job.processed, 1)
    assert.equal(result.job.nuevas, 1)
    assert.equal(h.db.state.domain.length, 1)
    assert.equal(h.db.state.items[0].appliedSourceHash, source === 'ISP' ? 'a'.repeat(64) : null)
    assert.equal((await h.apply(domainApply)).kind, 'lost_lease')
    assert.equal(callbacks, 2, 'Explicit recovery runs once; confirmed item replay must not call domain apply')
    assert.equal(h.db.state.domain.length, 1)
    assert.equal(h.db.state.job.processed, 1)
    assert.equal((await h.finalize()).status, 'COMPLETED')
    assert.deepEqual(h.db.state.banking, before.banking)
    assert.deepEqual(h.db.state.sourceIdentity, before.sourceIdentity)
  })
}

test('Clean counters grant no raw source-header permission and no source-capability raw bypass', async () => {
  const h = harness('ISP')
  const before = structuredClone(h.db.state)
  await assert.rejects(() => h.transaction(tx => tx.$executeRaw`UPDATE facturas SET nombre_completo=${'blocked'} WHERE id=${1}`), rejectedByIsp)
  await assert.rejects(() => h.transaction(tx => tx.$executeRaw`UPDATE facturas_emitidas SET cliente=${'blocked'} WHERE id=${'synthetic'}`), rejectedByIsp)
  await assert.rejects(() => h.transaction(tx => h.server.runWithIspSourceWriteTx('finance-p2', tx, () => h.repo.counters(tx, JOB_ID))), rejectedByIsp)
  assert.equal(h.stats.counters, 0)
  assert.deepEqual(h.db.state, before)
})
