import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import { parseScheduleEvent, type ScheduleMetadata } from '@vercel/schedules'
import { isArea4Owner } from '../lib/area4/policy'
import { m2DashboardStagingEnabled } from '../lib/m2/dashboard-summary-access'
import { readM2DashboardExecutionReceipt, appendM2DashboardExecutionReceipt } from '../lib/m2/dashboard-summary-audit'
import {
  createM2DashboardNightHandler, executeM2DashboardNight, M2_DASHBOARD_NIGHT_DESIGN,
  type M2DashboardNightDependencies, type M2DashboardNightOutcome,
} from '../lib/m2/dashboard-summary-schedule'

/** Real installed SDK parser/handler, real parent audit module and real producer service
 * authorization source. DB IO/calculation/coordinator are mocked, not actual PostgreSQL.
 * Duplicate tests prove delegation + audit contract, NOT the full engine's lock/isolation.
 * No network, SQL execution, process.env mutation, provider command, build or deployment.
 */
const root = resolve(__dirname, '..')
const clock = new Date('2026-12-27T23:00:01.000Z')
const sources = ['finance', 'clients', 'contracts', 'rentabilidad', 'decisions', 'crm']
const metadata = (): ScheduleMetadata => ({ scheduleId: 'sch_synthetic', executionId: 'schx_synthetic',
  name: 'm2-dashboard-night', namespace: 'default', scheduledAt: new Date('2026-12-27T23:00:00.000Z'),
  source: 'static', expression: '0 0 * * *' })
const result = (state = 'ready'): any => ({ state, counts: Object.fromEntries(sources.map(source =>
  [source, { ready: state === 'ready' ? 1 : 0, error: 0 }])),
  updatedAt: state === 'ready' ? clock.toISOString() : null,
  equivalence: { checked: state === 'ready' ? 6 : 0, matched: state === 'ready' ? 6 : 0, differences: [] }, elapsedMs: 1 })
const copy = (value: unknown) => JSON.parse(JSON.stringify(value))
const privateFailure = 'SYNTHETIC_PRIVATE_DB_OR_READER_MESSAGE'

function nativeAuthorization(env: Record<string, string | undefined>) {
  const producer = readFileSync(resolve(root, 'lib/m2/dashboard-summary-producer.ts'), 'utf8')
  const code = producer.slice(producer.indexOf('class SummaryAuthorizationError'), producer.indexOf('const emptyCounts'))
    + '\nmodule.exports = { authorizeM2DashboardSummaryService };'
  const module = { exports: {} as any }
  vm.runInNewContext(ts.transpileModule(code, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { module, exports: module.exports, Prisma,
    m2DashboardStagingEnabled: () => m2DashboardStagingEnabled(env),
    isArea4Owner: (actor: any) => isArea4Owner(actor, env) })
  return module.exports.authorizeM2DashboardSummaryService
}

type Shared = { rows: Map<string, any>; locked: boolean }
type Options = {
  env?: Record<string, string | undefined>; shared?: Shared; database?: string; dbRole?: string;
  role?: string; actorId?: number; active?: boolean; state?: string; calculationFailure?: boolean;
  invalidResult?: boolean; extraPrivateFields?: boolean; busy?: boolean; runtimeFailure?: boolean;
  beforeCalculate?: () => Promise<void>; now?: () => Date; auditFailure?: boolean;
}
function harness(options: Options = {}) {
  const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', AREA4_OWNER_USER_ID: '3', ...options.env }
  const shared = options.shared ?? { rows: new Map<string, any>(), locked: false }
  const calls: string[] = [], sql: string[] = [], runIds: string[] = []
  let engineCalls = 0, runtimeLoads = 0, sourceCalculations = 0
  const authorization = nativeAuthorization(env)
  const db: any = {
    $queryRaw: async (statement: Prisma.Sql) => {
      sql.push(statement.text.replace(/\s+/g, ' ').trim())
      if (statement.text.includes('current_database()')) return [{ db: options.database ?? 'io_staging_finanzas', usr: options.dbRole ?? 'io_staging_finanzas' }]
      if (statement.text.includes('usuarios_admin')) return [{ id: options.actorId ?? 3, activo: options.active ?? true, rol: options.role ?? 'SUPER_ADMIN' }]
      throw new Error('UNEXPECTED_SYNTHETIC_SQL')
    },
    syncLog: {
      findUnique: async ({ where, select }: any) => {
        assert(shared.locked, 'audit read must run inside engine coordinator lock'); calls.push('audit-read')
        assert.deepEqual(select, { mensaje: true, fuente: true, tipo: true })
        const row = shared.rows.get(where.id)
        return row ? Object.fromEntries(Object.keys(select).map(key => [key, row[key]])) : null
      },
      create: async ({ data }: any) => {
        assert(shared.locked, 'audit append must run inside engine coordinator lock'); calls.push('audit-append')
        if (options.auditFailure) throw new Error(privateFailure)
        assert.match(data.id, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/)
        if (shared.rows.has(data.id)) throw Object.assign(new Error(privateFailure), { code: 'P2002' })
        shared.rows.set(data.id, copy(data)); return data
      },
    },
  }
  const dependencies: M2DashboardNightDependencies = { env, now: options.now ?? (() => clock), loadRuntime: async () => {
    runtimeLoads++; calls.push('runtime-load')
    if (options.runtimeFailure) throw new Error(privateFailure)
    return { recalculate: async (actor, reason, now, executionId) => {
      engineCalls++; calls.push('engine'); runIds.push(executionId)
      assert.equal(actor, 3); assert.equal(reason, 'night'); assert.equal(now.toISOString(), clock.toISOString())
      // Mock engine IO, preserving real native authorization and the parent's sole receipt API.
      try { await authorization(actor, db) } catch { return result('forbidden') }
      if (options.busy || shared.locked) return result('busy')
      shared.locked = true; calls.push('lock')
      try {
        const prior = await readM2DashboardExecutionReceipt(db, reason, executionId)
        if (prior) return prior
        sourceCalculations++; calls.push('sources'); await options.beforeCalculate?.()
        if (options.calculationFailure) throw new Error(privateFailure)
        const outcome = result(options.state)
        if (options.invalidResult) outcome.equivalence.matched = 999
        if (options.extraPrivateFields) { outcome.payload = privateFailure; outcome.counts.finance.user = privateFailure }
        await appendM2DashboardExecutionReceipt(db, actor, reason, outcome, executionId)
        return outcome
      } finally { shared.locked = false; calls.push('unlock') }
    } }
  } }
  return { shared, calls, sql, runIds, dependencies,
    run: (event = metadata()) => executeM2DashboardNight(event, dependencies),
    handler: createM2DashboardNightHandler(dependencies),
    get engineCalls() { return engineCalls }, get runtimeLoads() { return runtimeLoads },
    get sourceCalculations() { return sourceCalculations } }
}

function request(event: ScheduleMetadata = metadata()) {
  return new Request('https://synthetic.invalid/private-not-deployed', { method: 'POST', headers: {
    'ce-specversion': '1.0', 'ce-type': 'com.vercel.schedule.v1beta',
    'ce-source': `/schedule/${event.namespace}/${event.name}`, 'ce-id': event.executionId,
    'ce-vssscheduleid': event.scheduleId, 'ce-vssschedulename': event.name, 'ce-vssnamespace': event.namespace,
    'ce-vssscheduledat': event.scheduledAt.toISOString(), 'ce-vssschedulesource': event.source,
    'ce-vssexpression': event.expression,
  } })
}
function blocked(outcome: M2DashboardNightOutcome, code: string) {
  assert.equal(outcome.state, 'blocked'); assert.equal(outcome.code, code)
  assert(!JSON.stringify(outcome).includes(privateFailure))
}

for (const env of [
  { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: undefined },
  { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_REF: undefined },
  { VERCEL_GIT_COMMIT_REF: 'feat/m2-dashboard-summary-staging-20261228' },
]) test(`night strictly staging before runtime/SQL: ${JSON.stringify(env)}`, async () => {
  const h = harness({ env }); blocked(await h.run(), 'M2_NIGHT_STAGE_ONLY')
  assert.deepEqual(h.calls, []); assert.equal(h.shared.rows.size, 0)
})

for (const patch of [
  { name: 'other' }, { namespace: 'other' }, { source: 'dynamic' }, { expression: '* * * * *' },
  { executionId: '' }, { executionId: 'id with private whitespace' }, { executionId: 'x'.repeat(129) },
  { executionId: 'id.with.dot' }, { scheduleId: '' }, { scheduleId: 'bad/private' },
  { scheduledAt: new Date('invalid') }, { scheduledAt: '2026-12-27T23:00:00.000Z' }, { executionId: 3 },
]) test(`application metadata rejected before IO: ${Object.keys(patch).join(',')}/${String(Object.values(patch)[0])}`, async () => {
  const h = harness(); blocked(await h.run({ ...metadata(), ...patch } as any), 'M2_NIGHT_METADATA_INVALID')
  assert.deepEqual(h.calls, []); assert.equal(h.shared.rows.size, 0)
})

test('real SDK returns400 for nonschedule/invalid CloudEvent without runtime IO', async () => {
  const h = harness()
  const invalid = [new Request('https://synthetic.invalid', { method: 'POST' }), request()]
  invalid[1].headers.set('ce-vssscheduledat', 'invalid')
  for (const input of invalid) assert.equal((await h.handler(input)).status, 400)
  assert.deepEqual(h.calls, [])
})

test('SDK only requires nonempty executionId; application fail-closes on unsupported format without sanitizing', async () => {
  const input = request({ ...metadata(), executionId: 'execution.with.dot' })
  assert.equal((await parseScheduleEvent(input)).executionId, 'execution.with.dot')
  const h = harness(); await assert.rejects(h.handler(input), { message: 'M2_NIGHT_METADATA_INVALID' })
  assert.equal(h.engineCalls, 0)
})

for (const options of [
  { database: 'production' }, { dbRole: 'production_role' }, { actorId: 904 }, { active: false },
  { role: 'GERENTE' }, { env: { AREA4_OWNER_USER_ID: '904' } }, { env: { AREA4_OWNER_USER_ID: undefined } },
]) test(`delegated native engine DB/actor/owner authorization preserved: ${JSON.stringify(options)}`, async () => {
  const h = harness(options), outcome = await h.run()
  assert.equal(outcome.state, 'completed')
  if (outcome.state === 'completed') assert.equal(outcome.result.state, 'forbidden')
  assert.equal(h.sourceCalculations, 0); assert.equal(h.shared.rows.size, 0)
  for (const statement of h.sql) assert.match(statement, /LIMIT 1$/)
})

test('same executionId delegates to sole engine audit receipt; prior DTO returned without sources', async () => {
  const h = harness({ extraPrivateFields: true }), first = await h.run(), second = await h.run()
  assert.deepEqual(second, first); assert.equal(first.state, 'completed')
  assert.equal(h.engineCalls, 2, 'wrapper calls engine once per delivery; no parallel receipt mechanism')
  assert.equal(h.sourceCalculations, 1); assert.equal(h.shared.rows.size, 1)
  assert.deepEqual(h.runIds, ['schx_synthetic', 'schx_synthetic'])
  assert.deepEqual(h.calls.filter(c => ['audit-read', 'sources', 'audit-append'].includes(c)),
    ['audit-read', 'sources', 'audit-append', 'audit-read'])
  const row = [...h.shared.rows.values()][0], body = JSON.parse(row.mensaje)
  assert.equal(body.actorId, 3); assert.equal(body.reason, 'night'); assert.equal(body.runId, 'schx_synthetic')
  assert(!JSON.stringify(first).includes(privateFailure)); assert(!row.mensaje.includes(privateFailure))
})

test('another synthetic process shares audit receipt; distinct execution same night is not temporal dedup', async () => {
  const shared = { rows: new Map<string, any>(), locked: false }, first = harness({ shared }), second = harness({ shared })
  const prior = await first.run(); assert.deepEqual(await second.run(), prior); assert.equal(second.sourceCalculations, 0)
  assert.equal((await second.run({ ...metadata(), executionId: 'schx_distinct_same_night' })).state, 'completed')
  assert.equal(second.sourceCalculations, 1); assert.equal(shared.rows.size, 2)
})

test('concurrent delivery gets engine busy once; sequential redelivery reads previous receipt', async () => {
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
  const h = harness({ beforeCalculate: async () => { entered(); await gate } })
  const original = h.run(); await started; const busy = await h.run()
  assert.equal(busy.state, 'completed'); if (busy.state === 'completed') assert.equal(busy.result.state, 'busy')
  assert.equal(h.sourceCalculations, 1); release(); const completed = await original
  assert.deepEqual(await h.run(), completed); assert.equal(h.sourceCalculations, 1)
})

for (const state of ['error', 'pending', 'forbidden']) test(`engine ${state} technical result preserved without wrapper retry`, async () => {
  const h = harness({ state }), outcome = await h.run()
  assert.equal(outcome.state, 'completed'); if (outcome.state === 'completed') assert.equal(outcome.result.state, state)
  assert.equal(h.engineCalls, 1); assert.equal(h.sourceCalculations, 1)
  assert.deepEqual(await h.run(), outcome); assert.equal(h.sourceCalculations, 1)
})

test('busy does not calculate, write wrapper receipt, retry or block other triggers', async () => {
  const h = harness({ busy: true }), outcome = await h.run()
  assert.equal(outcome.state, 'completed'); if (outcome.state === 'completed') assert.equal(outcome.result.state, 'busy')
  assert.equal(h.engineCalls, 1); assert.equal(h.sourceCalculations, 0); assert.equal(h.shared.rows.size, 0)
})

for (const options of [{ runtimeFailure: true }, { calculationFailure: true }, { auditFailure: true }, { invalidResult: true }]) {
  test(`runtime/calculation/audit/technical error fails closed: ${JSON.stringify(options)}`, async () => {
    const h = harness(options); blocked(await h.run(), options.runtimeFailure ? 'M2_NIGHT_RUNTIME_BLOCKED'
      : options.invalidResult ? 'M2_NIGHT_RESULT_INVALID' : 'M2_NIGHT_CALCULATION_FAILED')
    assert.equal(h.engineCalls, options.runtimeFailure ? 0 : 1)
  })
}

test('invalid execution clock blocks before loading runtime', async () => {
  const h = harness({ now: () => new Date('invalid') }); blocked(await h.run(), 'M2_NIGHT_METADATA_INVALID')
  assert.deepEqual(h.calls, [])
})

test('metadata copied before awaits; executionId unmodified, actor3/night/fixed now', async () => {
  const event = metadata(), h = harness(), pending = h.run(event)
  event.executionId = 'schx_changed'; event.scheduleId = 'sch_changed'; event.scheduledAt.setTime(0)
  const outcome = await pending; assert.equal(outcome.state, 'completed'); assert.deepEqual(h.runIds, ['schx_synthetic'])
  assert.equal(JSON.parse([...h.shared.rows.values()][0].mensaje).runId, 'schx_synthetic')
})

test('real SDK ready/busy200; errors propagate500-equivalent; logs only technical output', async () => {
  const originalInfo = console.info, logs: string[] = []
  console.info = (...args) => { logs.push(args.map(String).join(' ')) }
  try {
    for (const options of [{ busy: true }, { extraPrivateFields: true }]) {
      const h = harness(options); assert.equal((await h.handler(request())).status, 200); assert.equal(h.engineCalls, 1)
    }
    const bad = harness({ calculationFailure: true })
    await assert.rejects(bad.handler(request()), { message: 'M2_NIGHT_CALCULATION_FAILED' }); assert.equal(bad.engineCalls, 1)
    const error = harness({ state: 'error' })
    await assert.rejects(error.handler(request()), { message: 'M2_NIGHT_RESULT_NOT_READY' }); assert.equal(error.engineCalls, 1)
    const production = harness({ env: { VERCEL_ENV: 'production' } })
    await assert.rejects(production.handler(request()), { message: 'M2_NIGHT_STAGE_ONLY' }); assert.equal(production.runtimeLoads, 0)
    assert(!logs.join('\n').includes(privateFailure))
  } finally { console.info = originalInfo }
})

test('single Madrid midnight expression follows winter/summer offsets without a second job', () => {
  assert.equal(M2_DASHBOARD_NIGHT_DESIGN.schedule, '0 0 * * *'); assert.equal(M2_DASHBOARD_NIGHT_DESIGN.timezone, 'Europe/Madrid')
  const format = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid',
    hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  assert.equal(format('2026-12-27T23:00:00Z'), '00:00'); assert.equal(format('2026-07-27T22:00:00Z'), '00:00')
})

test('wrapper neither imports DB nor implements a second receipt; inactive design has no endpoint/trigger', () => {
  const code = readFileSync(resolve(root, 'lib/m2/dashboard-summary-schedule.ts'), 'utf8')
  assert(!/syncLog\.(create|update|findUnique)|import\(['"]\.\.\/prisma['"]\)|Schedules\.(create|enable|invoke)/.test(code))
  assert(!existsSync(resolve(root, 'api/m2-dashboard-night.ts')))
  assert(!existsSync(resolve(root, 'app/api/m2-dashboard-night/route.ts')))
  assert.equal(M2_DASHBOARD_NIGHT_DESIGN.readiness, 'blocked-unverified-team-and-next-private-output')
})

test('vercel.json preserves all9 previous flags/all7 crons and inhibits only this new unisolated Preview', () => {
  const config = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'))
  assert.equal(config.framework, 'nextjs'); assert.equal(config.schedules, undefined); assert.equal(config.functions, undefined)
  assert.deepEqual(config.git.deploymentEnabled, {
    'feat/m8-draxton-confirming-20261229': false,
    'feat/m17-herramientas-ia': false, 'feat/pr25-clasificacion-memoria-20261215': false,
    'feat/pr25-clasificaciones-20261216': false, 'feat/m8-m11-consumer': false,
    'feat/m16-preguntale-al-panel': false, 'feat/m10-cierre-catalogo-20261225': false,
    'perf/m10-catalogo-r2-20261225': false, 'perf/m2-dashboard-timeout-20261226': false,
    'perf/m2-dashboard-durable-stage-20261226': false,
    'feat/m2-dashboard-summary-staging-20261228': false,
    'feat/m2-dashboard-night-railway-staging-20261229': false,
    'fix/m2-night-partial-warning-staging-20261230': false,
  })
  assert.deepEqual(config.crons, [
    { path: '/api/cron/abandoned-carts', schedule: '*/10 * * * *' },
    { path: '/api/cron/recordatorio-wizard', schedule: '0 9,15,21 * * *' },
    { path: '/api/cron/keep-supabase-alive', schedule: '0 8 */3 * *' },
    { path: '/api/cron/finance-sync-worker', schedule: '*/5 * * * *' },
    { path: '/api/cron/finance-sync-daily', schedule: '0 1 * * *' },
    { path: '/api/cron/asistente-informe', schedule: '0 6,7 * * *' },
    { path: '/api/cron/rentabilidad-daily', schedule: '0 3 * * *' },
  ])
})
