import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import * as observation from '../lib/rentabilidad/derived-publication-observability'
import type { DerivedWorkerStatus } from '../lib/rentabilidad/derived-publication-worker'

/** Executes the complete, unmodified worker in a fail-closed VM. Only publication,
 * preparation, lease IO and the M2 gate/hook are synthetic boundaries; observation
 * is the real pure module. No existing test module is imported or executed.
 * A controlled Promise represents commit acknowledgement, NOT a PostgreSQL TX.
 * No DB, network, auth, browser, real worker timers or detached work is used.
 */
const workerPath = resolve(__dirname, '../lib/rentabilidad/derived-publication-worker.ts')
const workerSource = readFileSync(workerPath, 'utf8')
const workerJS = ts.transpileModule(workerSource, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText
const principal = { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false } as const
const completed = { status: 'COMPLETED', pending: false, revision: '40', phase: 'COMPLETED' } as const
const privateMarkers = ['SYNTHETIC_PRIVATE_PERSON', 'synthetic-private@example.invalid',
  'SYNTHETIC_PRIVATE_TOKEN', 'SYNTHETIC_PRIVATE_SQL'] as const

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function harness(options: { enabled?: boolean; hookError?: unknown } = {}) {
  const publication = deferred<void>(), entered = deferred<void>()
  const calls: string[] = [], failures: unknown[] = [], sanitized: unknown[] = []
  const logs: unknown[][] = [], unexpectedImports: string[] = []
  const timers = new Map<number, { callback: () => void; delay: number }>()
  let timerSequence = 0, committed = false, hookCalls = 0, gateCalls = 0, settled = false
  const lease = { id: '00000000-0000-4000-8000-000000000001', environment: 'STAGING',
    graph: 'stage-business-blocks-material-get-v1', revision: '40', generation: '1',
    phase: 'RUNTIME', checkpoint: { summary: { sourcePin: 'c'.repeat(64) } },
    token: privateMarkers[2] }
  const rows = Array.from({ length: 12 }, (_, index) => ({
    period: `2026-${String(index + 1).padStart(2, '0')}`, revision: lease.revision,
    sourceHash: 'a'.repeat(64), hash: 'b'.repeat(64),
    report: { syntheticPrivateBody: privateMarkers.join(' ') },
  }))
  const tx = Object.freeze({ syntheticTransaction: true })
  const unavailable = () => { throw new Error('UNEXPECTED_SYNTHETIC_BRANCH') }
  const imports: Record<string, unknown> = {
    './types': { sourceHash: unavailable },
    './detail-cache-store': {}, './fast-summary': {}, './fast-summary-store': {},
    './detail-cache': {}, './bloques': {},
    './derived-publication-observability': observation,
    './production-runtime-adapter': { loadProductionRuntimeAdapter: unavailable },
    './derived-publication-jobs': {
      claimDerivedPublication: async (actual: unknown) => {
        assert.equal(actual, principal); calls.push('claim'); return lease
      },
      assertDerivedTransaction: unavailable, derivedDatabase: unavailable,
      guardDerivedPublication: async (actualTx: unknown, actualPrincipal: unknown,
        actualLease: unknown, next: string, checkpoint: any) => {
        assert.equal(actualTx, tx); assert.equal(actualPrincipal, principal); assert.equal(actualLease, lease)
        assert.equal(next, 'COMPLETED'); assert.equal(committed, false)
        assert.deepEqual(JSON.parse(JSON.stringify(checkpoint)), {
          ...lease.checkpoint, runtime: { sourceHash: rows[0].sourceHash,
            hashes: rows.map(row => ({ period: row.period, hash: row.hash })) },
        })
        calls.push('fence')
      },
      // Error classification is a boundary double, not a test of the sanitizer.
      sanitizedDerivedError: (error: unknown) => { sanitized.push(error); return 'DERIVED_FAILED' },
      failDerivedPublication: async (actualPrincipal: unknown, actualLease: unknown, error: unknown) => {
        assert.equal(actualPrincipal, principal); assert.equal(actualLease, lease)
        assert.equal(committed, false); failures.push(error); calls.push('fail')
      },
    },
    './runtime-presentation-stage-producer': {
      prepareStageRuntimePresentations: async (actual: unknown) => {
        assert.equal(actual, principal); calls.push('prepare'); return rows
      },
      afterFinalCommitStageRuntimePresentation: async (...args: unknown[]) => {
        assert.deepEqual(args, []); assert.equal(committed, true)
        hookCalls++; calls.push('hook')
        if ('hookError' in options) throw options.hookError
        return { state: 'ready', syntheticPrivateBody: privateMarkers.join(' ') }
      },
    },
    './runtime-presentation-store': {
      publishRuntimePresentations: async (actualRows: unknown, actorId: number,
        fence: (actualTx: unknown) => Promise<void>) => {
        assert.equal(actualRows, rows); assert.equal(actorId, principal.actorId)
        calls.push('publish'); await fence(tx); entered.resolve()
        await publication.promise
        committed = true; calls.push('commit')
        return { published: true, syntheticPrivateBody: privateMarkers.join(' ') }
      },
    },
    '../m2/dashboard-summary-access': {
      m2DashboardStagingEnabled: (...args: unknown[]) => {
        assert.deepEqual(args, []); assert.equal(committed, true)
        gateCalls++; calls.push('gate'); return options.enabled ?? true
      },
    },
  }
  const module = { exports: {} as { runDerivedPublicationWorker: (p: typeof principal) => Promise<DerivedWorkerStatus> } }
  vm.runInNewContext(workerJS, {
    module, exports: module.exports,
    require: (name: string) => {
      if (Object.hasOwn(imports, name)) return imports[name]
      unexpectedImports.push(name); throw new Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`)
    },
    Date: class extends Date { static now() { return 0 } },
    Error, console: { info: (...args: unknown[]) => logs.push(args) },
    setTimeout: (callback: () => void, delay: number) => {
      const id = ++timerSequence; timers.set(id, { callback, delay }); return id
    },
    clearTimeout: (id: number) => { timers.delete(id) },
  }, { filename: workerPath, timeout: 1_000 })
  const run = () => module.exports.runDerivedPublicationWorker(principal).then(result => {
    settled = true; return result
  })
  return { publication, entered: entered.promise, run, calls, logs, failures, sanitized, timers,
    get committed() { return committed }, get hookCalls() { return hookCalls },
    get gateCalls() { return gateCalls }, get settled() { return settled },
    assertClean: () => {
      assert.deepEqual(unexpectedImports, []); assert.equal(timers.size, 0)
      const text = JSON.stringify(logs)
      for (const marker of privateMarkers) assert(!text.includes(marker), `technical logs leaked ${marker}`)
    },
  }
}

const notices = (logs: unknown[][]) => logs.filter(args => args[0] === '[m2-dashboard-import]')

test('STAGING/RUNTIME: a pending publish Promise cannot invoke M2 or settle the worker', async () => {
  const h = harness(), pending = h.run()
  try {
    await h.entered
    assert.deepEqual(h.calls, ['claim', 'prepare', 'publish', 'fence'])
    assert.equal(h.committed, false); assert.equal(h.hookCalls, 0); assert.equal(h.gateCalls, 0)
    assert.equal(h.settled, false); assert.deepEqual(notices(h.logs), [])
    assert.equal(h.timers.size, 1); assert.equal([...h.timers.values()][0].delay, 215_000)
  } finally {
    // Always settle the controlled publication, even if an assertion fails.
    h.publication.resolve(); await pending
  }
  h.assertClean()
})

test('STAGING/RUNTIME: resolved final commit invokes M2 once and preserves the exact COMPLETED DTO', async () => {
  const h = harness(), pending = h.run()
  await h.entered; h.publication.resolve()
  assert.deepEqual({ ...await pending }, completed)
  assert.deepEqual(h.calls, ['claim', 'prepare', 'publish', 'fence', 'commit', 'gate', 'hook'])
  assert.equal(h.hookCalls, 1); assert.equal(h.gateCalls, 1); assert.equal(h.committed, true)
  assert.deepEqual(h.failures, []); assert.deepEqual(h.sanitized, []); assert.deepEqual(notices(h.logs), [])
  h.assertClean()
})

test('STAGING/RUNTIME: rejected publication skips M2 and preserves the original ERROR DTO and failure identity', async () => {
  const error = Object.assign(new Error(privateMarkers.join(' ')), { code: 'P2028', meta: { sql: privateMarkers[3] } })
  const h = harness(), pending = h.run()
  await h.entered; h.publication.reject(error)
  assert.deepEqual({ ...await pending }, { status: 'ERROR', pending: true, revision: '40',
    phase: 'RUNTIME', error: 'DERIVED_FAILED' })
  assert.deepEqual(h.calls, ['claim', 'prepare', 'publish', 'fence', 'fail'])
  assert.equal(h.committed, false); assert.equal(h.hookCalls, 0); assert.equal(h.gateCalls, 0)
  assert.equal(h.failures.length, 1); assert.equal(h.failures[0], error)
  assert.equal(h.sanitized.length, 1); assert.equal(h.sanitized[0], error)
  assert.deepEqual(notices(h.logs), []); h.assertClean()
})

test('STAGING/RUNTIME: disabled M2 staging gate skips the hook and preserves COMPLETED', async () => {
  const h = harness({ enabled: false }), pending = h.run()
  await h.entered; h.publication.resolve()
  assert.deepEqual({ ...await pending }, completed)
  assert.deepEqual(h.calls, ['claim', 'prepare', 'publish', 'fence', 'commit', 'gate'])
  assert.equal(h.gateCalls, 1); assert.equal(h.hookCalls, 0); assert.equal(h.committed, true)
  assert.deepEqual(h.failures, []); assert.deepEqual(h.sanitized, []); assert.deepEqual(notices(h.logs), [])
  h.assertClean()
})

test('STAGING/RUNTIME: rejected M2 hook preserves COMPLETED and emits one technical notice without PII', async () => {
  const error = Object.assign(new Error(privateMarkers.join(' ')), {
    code: privateMarkers[2], meta: { sql: privateMarkers[3] }, cause: { person: privateMarkers[0] },
  })
  const h = harness({ hookError: error }), pending = h.run()
  await h.entered; h.publication.resolve()
  assert.deepEqual({ ...await pending }, completed)
  assert.deepEqual(h.calls, ['claim', 'prepare', 'publish', 'fence', 'commit', 'gate', 'hook'])
  assert.equal(h.hookCalls, 1); assert.equal(h.gateCalls, 1); assert.equal(h.committed, true)
  assert.deepEqual(h.failures, []); assert.deepEqual(h.sanitized, [])
  assert.deepEqual(notices(h.logs), [['[m2-dashboard-import]', '{"code":"M2_DURABLE_NOTIFY_FAILED"}']])
  h.assertClean()
})
