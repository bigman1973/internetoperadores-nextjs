import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

/** Complete Main worker, with fail-closed synthetic lease/publication/DB boundaries.
 * A controlled acknowledgement represents a committed transaction, not a PostgreSQL
 * integration test. No actual SQL, network, auth, timers or Stage producers. */
const workerPath = resolve(__dirname, '../lib/rentabilidad/derived-publication-worker.ts')
const code = ts.transpileModule(readFileSync(workerPath, 'utf8'), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText
const principal = { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false }
const completed = { status: 'COMPLETED', pending: false, revision: '40', phase: 'COMPLETED' }
const secret = 'SYNTHETIC_PRIVATE_FAILURE_SQL_CREDENTIAL'
const plain = (value: any) => JSON.parse(JSON.stringify(value))
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void, reject!: (reason?: any) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function harness(options: { environment?: string; phase?: string; hookFail?: boolean; holdHook?: boolean; prepareFail?: boolean } = {}) {
  const publication = deferred<void>(), entered = deferred<void>(), notification = deferred<void>(), hookEntered = deferred<void>()
  const calls: string[] = [], logs: string[] = [], failures: unknown[] = [], loaded: string[] = []
  const timers = new Map<number, () => void>(); let timerId = 0, committed = false, inTx = false
  const source = { revision: '40', sourceHash: 'a'.repeat(64) }, rows = [{ period: '2026-01', hash: 'b'.repeat(64) }]
  const lease = { id: 'synthetic-lease', environment: options.environment ?? 'PRODUCTION', phase: options.phase ?? 'RUNTIME', revision: '40', checkpoint: { detail: { fastSourcePin: 'pin' } } }
  const tx = { $queryRawUnsafe: async () => { assert(inTx); calls.push('native-lock'); return [] } }
  const db = { $transaction: async (fn: any, opts: any) => {
    assert.equal(opts.isolationLevel, 'ReadCommitted'); assert.equal(opts.timeout, 60000); assert.equal(opts.maxWait, 15000)
    inTx = true
    try { await fn(tx); calls.push('await-commit'); entered.resolve(); await publication.promise; committed = true; calls.push('commit') }
    catch (error) { calls.push('rollback'); throw error } finally { inTx = false }
  } }
  const imports: Record<string, any> = {
    './types': { sourceHash: (value: any) => JSON.stringify(value) }, './detail-cache-store': {
      prepareDetailCacheYear: async () => ({ revision: '40', environment: 'PRODUCTION', sourcePin: 'pin', pins: { fastSourcePin: 'pin' }, rows: [] }),
      publishDetailCacheYear: async () => { calls.push('detail-commit') },
    }, './derived-publication-jobs': {
      derivedPublicationConfiguration: () => ({ environment: options.environment ?? 'PRODUCTION' }),
      claimDerivedPublication: async (actual: any) => { assert.equal(actual, principal); calls.push('claim'); return lease },
      derivedDatabase: async () => db,
      guardDerivedPublication: async (actualTx: any, actualPrincipal: any, actualLease: any, next: string, checkpoint: any) => {
        assert(inTx); assert.equal(committed, false); assert.equal(actualTx, tx); assert.equal(actualPrincipal, principal); assert.equal(actualLease, lease); assert.equal(next, 'COMPLETED')
        assert.deepEqual(plain(checkpoint), { ...lease.checkpoint, runtime: { sourceHash: source.sourceHash, hashes: rows.map(row => ({ period: row.period, hash: row.hash })) } }); calls.push('fence')
      }, sanitizedDerivedError: () => 'DERIVED_FAILED',
      failDerivedPublication: async (actualPrincipal: any, actualLease: any, error: unknown) => { assert.equal(actualPrincipal, principal); assert.equal(actualLease, lease); assert.equal(committed, false); failures.push(error); calls.push('fail') },
    }, './production-runtime-adapter': { loadProductionRuntimeAdapter: async () => ({
      PRODUCTION_RUNTIME_FENCES: ['native-runtime-fence'],
      prepareProductionRuntimePresentations: async () => { calls.push('prepare'); if (options.prepareFail) throw Error(secret); return { source, rows } },
      readProductionRuntimeSource: async () => { assert(inTx); calls.push('native-read'); return source },
      publishProductionRuntimePresentationsFromTransaction: async (actualTx: any, prepared: any, actualPrincipal: any) => {
        assert(inTx); assert.equal(actualTx, tx); assert.equal(actualPrincipal, principal); assert.equal(prepared.source, source); calls.push('native-publish')
      },
    }) },
    './fast-summary-production': { prepareProductionFastSummaryYear: async () => ({ revision: '40', sourcePin: 'pin', rows: [] }), publishProductionFastSummaryYear: async () => { calls.push('summary-commit') } },
    '../m2/dashboard-summary-import': { notifyM2DashboardImport: async (reason: string) => {
      assert.equal(committed, true); assert.equal(inTx, false); assert.equal(timers.size, 0); assert.equal(reason, 'rentabilidad-runtime-publication'); calls.push('notify'); hookEntered.resolve()
      if (options.holdHook) await notification.promise
      if (options.hookFail) throw Error(secret)
      return { state: 'blocked', code: 'M2_AFTER_UNAVAILABLE' }
    } },
  }
  const module = { exports: {} as any }
  vm.runInNewContext(code, { module, exports: module.exports, Date: class extends Date { static now() { return 0 } }, Error,
    console: { info: (...args: any[]) => logs.push(args.map(String).join(' ')) },
    setTimeout: (callback: () => void) => { const id = ++timerId; timers.set(id, callback); return id }, clearTimeout: (id: number) => { timers.delete(id) },
    require: (name: string) => { loaded.push(name); if (!Object.hasOwn(imports, name)) throw Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`); return imports[name] },
  }, { filename: workerPath })
  return { run: () => module.exports.runDerivedPublicationWorker(principal), publication, entered: entered.promise, hookEntered: hookEntered.promise, notification, calls, logs, failures, timers, loaded, get committed() { return committed } }
}
test('Production RUNTIME: native publisher resolution is not a commit; no M2 until transaction acknowledgement', async () => {
  const h = harness(), pending = h.run(); let settled = false; pending.then(() => { settled = true })
  await h.entered
  assert.deepEqual(h.calls, ['claim', 'prepare', 'native-lock', 'native-read', 'fence', 'native-publish', 'await-commit']); assert.equal(h.committed, false); assert.equal(settled, false); assert(!h.loaded.includes('../m2/dashboard-summary-import')); assert.equal(h.timers.size, 1)
  h.publication.resolve(); assert.deepEqual(plain(await pending), completed)
  assert.equal(h.calls.at(-2), 'commit'); assert.equal(h.calls.at(-1), 'notify'); assert.equal(h.calls.filter(x => x === 'notify').length, 1); assert.equal(h.timers.size, 0); assert.deepEqual(h.failures, [])
})
test('Production RUNTIME: rollback preserves ERROR DTO and original failure, with no notifier import', async () => {
  const error = Error(secret), h = harness(), pending = h.run(); await h.entered; h.publication.reject(error)
  assert.deepEqual(plain(await pending), { status: 'ERROR', pending: true, revision: '40', phase: 'RUNTIME', error: 'DERIVED_FAILED' })
  assert.deepEqual(h.failures, [error]); assert.equal(h.committed, false); assert.equal(h.calls.at(-1), 'fail'); assert(!h.loaded.includes('../m2/dashboard-summary-import')); assert.equal(h.timers.size, 0)
})
test('Production RUNTIME: preparation failure never reaches transaction or M2', async () => {
  const h = harness({ prepareFail: true }); assert.equal((await h.run()).status, 'ERROR'); assert.deepEqual(h.calls, ['claim', 'prepare', 'fail']); assert(!h.loaded.includes('../m2/dashboard-summary-import')); assert.equal(h.timers.size, 0)
})
test('Production RUNTIME: failed notifier cannot turn a real COMPLETED commit into worker ERROR or leak cause', async () => {
  const h = harness({ hookFail: true }), pending = h.run(); await h.entered; h.publication.resolve()
  assert.deepEqual(plain(await pending), completed); assert.deepEqual(h.failures, []); assert.deepEqual(h.logs, ['[m2-dashboard-import] {"code":"M2_DURABLE_NOTIFY_FAILED"}']); assert(!h.logs.join('\n').includes(secret))
})
test('Production RUNTIME: notifier is awaited outside the native publication timeout', async () => {
  const h = harness({ holdHook: true }), pending = h.run(); let settled = false; pending.then(() => { settled = true })
  await h.entered; h.publication.resolve(); await h.hookEntered
  assert.equal(h.committed, true); assert.equal(h.timers.size, 0); assert.equal(settled, false)
  h.notification.resolve(); assert.deepEqual(plain(await pending), completed); assert.deepEqual(h.failures, [])
})
test('Main DETAIL/SUMMARY and non-Production guards do not acquire the RUNTIME hook or any Stage helper', async () => {
  for (const phase of ['DETAIL', 'SUMMARY']) { const h = harness({ phase }), result = await h.run(); assert.equal(result.status, 'PENDING'); assert.equal(result.phase, phase === 'DETAIL' ? 'SUMMARY' : 'RUNTIME'); assert(!h.loaded.includes('../m2/dashboard-summary-import')); assert(!h.loaded.some(x => x.includes('stage-producer'))) }
  const stage = harness({ environment: 'STAGING' }); await assert.rejects(stage.run(), /DERIVED_ENVIRONMENT_REQUIRED/); assert.deepEqual(stage.calls, []); assert(!stage.loaded.includes('../m2/dashboard-summary-import'))
})
