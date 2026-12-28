import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as policy from '../lib/area4/policy'
import { M2_DASHBOARD_SOURCES } from '../lib/m2/dashboard-summary-types'
import type { M2DashboardSummaryRecalculation } from '../lib/m2/dashboard-summary-producer'

// Real action and central access contract, with named synthetic auth/principal/engine IO only.
const file = 'app/admin/m2-dashboard-actions.ts', source = readFileSync(file, 'utf8')
const ownerSession = { user: { id: '3', userType: 'admin', name: 'Owner sintético', email: 'fixture@example.invalid' } }
const ownerPrincipal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }
const privateFailure = 'SYNTHETIC_PRIVATE_FAILURE_MUST_NOT_LEAK'
function dto(state: M2DashboardSummaryRecalculation['state'] = 'ready'): M2DashboardSummaryRecalculation {
  return { state, counts: Object.fromEntries(M2_DASHBOARD_SOURCES.map(source => [source, { ready: 1, error: 0 }])) as M2DashboardSummaryRecalculation['counts'],
    updatedAt: state === 'ready' ? '2026-12-28T11:12:00.000Z' : null,
    equivalence: { checked: 6, matched: 6, differences: [] }, elapsedMs: 42 }
}
function evaluate(text: string, imports: Record<string, unknown>, events: string[]) {
  const exports: any = {}
  const code = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  runInNewContext(code, { exports, performance: { now: () => 100 }, require: (name: string) => {
    events.push(`import:${name}`)
    if (!(name in imports)) throw new Error(`UNEXPECTED_SYNTHETIC_IMPORT:${name}`)
    return imports[name]
  } }, { filename: file })
  return exports
}
function harness(options: {
  session?: any; principal?: any; env?: Record<string, string | undefined>; result?: M2DashboardSummaryRecalculation;
  failure?: 'session' | 'principal' | 'guard' | 'engine'; allowOverride?: boolean
} = {}) {
  const env = { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', AREA4_OWNER_USER_ID: '3', ...options.env }
  const session = 'session' in options ? options.session : ownerSession
  const principal = 'principal' in options ? options.principal : ownerPrincipal
  const events: string[] = [], engineCalls: unknown[][] = []
  const authOptions = Object.freeze({ synthetic: true }), database = Object.freeze({ synthetic: true })
  const policyMock = { ...policy, isArea4Owner: (p: policy.Area4Principal) => policy.isArea4Owner(p, env) }
  const access = evaluate(readFileSync('lib/m2/dashboard-summary-access.ts', 'utf8'), { '@/lib/area4/policy': policyMock }, [])
  const result = options.result ?? dto()
  const exports = evaluate(source, {
    'next-auth': { getServerSession: async (config: unknown) => {
      assert.equal(config, authOptions); events.push('session')
      if (options.failure === 'session') throw new Error(privateFailure)
      return session
    } },
    '@/lib/auth': { authOptions }, '@/lib/prisma': { prisma: database }, '@/lib/area4/policy': policyMock,
    '@/lib/area4/live-admin': { resolveLiveAdminPrincipal: async (db: unknown, id: number) => {
      events.push('principal'); assert.equal(db, database); assert.equal(id, Number(session.user.id))
      if (options.failure === 'principal') throw new Error(privateFailure)
      return principal
    } },
    '@/lib/m2/dashboard-summary-access': {
      m2DashboardSummaryEnabled: () => { events.push('environment'); return access.m2DashboardSummaryEnabled(env) },
      canRecalculateM2Dashboard: (s: unknown, p: unknown) => {
        events.push('authorization'); assert.equal(s, session); assert.equal(p, principal)
        return options.allowOverride ?? access.canRecalculateM2Dashboard(s, p)
      },
    },
    '@/lib/m2/dashboard-summary-types': { M2_DASHBOARD_SOURCES },
    '@/lib/m2/dashboard-summary-producer': {
      assertM2DashboardSummaryEnvironment: () => { events.push('producer-environment-guard'); if (options.failure === 'guard') throw new Error(privateFailure) },
      recalculateM2DashboardSummary: async (...args: unknown[]) => {
        events.push('engine'); engineCalls.push(args)
        if (options.failure === 'engine') throw new Error(privateFailure)
        return result
      },
    },
  }, events)
  return { run: exports.recalculateM2DashboardAction as () => Promise<M2DashboardSummaryRecalculation>, exports, events, engineCalls, result }
}
function assertTechnical(result: M2DashboardSummaryRecalculation) {
  assert.deepEqual(Object.keys(result).sort(), ['counts', 'elapsedMs', 'equivalence', 'state', 'updatedAt'])
  assert.deepEqual(Object.keys(result.counts).sort(), [...M2_DASHBOARD_SOURCES].sort())
  assert.equal(Number.isFinite(result.elapsedMs) && result.elapsedMs >= 0, true)
  assert.doesNotMatch(JSON.stringify(result), /fixture@example|Owner sintético|userType|session|principal|PRIVATE_FAILURE/)
}

test('use server exporta sólo acción async sin identidad/selector ni motor importado al iniciar', () => {
  const h = harness()
  assert.deepEqual(Object.keys(h.exports), ['recalculateM2DashboardAction']); assert.equal(h.run.length, 0)
  assert.match(source, /^'use server'/); assert.match(source, /export async function recalculateM2DashboardAction\(\)/)
  assert.doesNotMatch(source, /export (?:const|let|var)|maxDuration|dashboardPersona|credentials|signIn|impersonate/)
  assert.equal(h.events.some(e => e === 'import:@/lib/prisma' || e === 'import:@/lib/m2/dashboard-summary-producer'), false)
})
for (const env of [
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m2-dashboard-summary-staging-20261228' },
]) test(`entorno autorizado ${JSON.stringify(env)}: owner vivo 3 y guardas reales antes de motor manual`, async () => {
  const h = harness({ env }), before = JSON.stringify(ownerSession), result = await h.run()
  assert.equal(result, h.result); assertTechnical(result); assert.deepEqual(h.engineCalls, [[3, 'manual']])
  assert.deepEqual(h.events.filter(e => !e.startsWith('import:')), ['environment', 'session', 'principal', 'authorization', 'producer-environment-guard', 'engine'])
  assert.equal(JSON.stringify(ownerSession), before)
})
for (const env of [
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' }, { VERCEL_ENV: 'development' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_REF: undefined },
  { VERCEL_TARGET_ENV: 'preview' }, { FINANCE_STAGING_SANDBOX: '1' },
]) test(`entorno denegado ${JSON.stringify(env)}: sin sesión, principal ni motor`, async () => {
  const h = harness({ env }), result = await h.run()
  assert.equal(result.state, 'forbidden'); assertTechnical(result)
  assert.deepEqual(h.events.filter(e => !e.startsWith('import:')), ['environment']); assert.deepEqual(h.engineCalls, [])
  assert.equal(h.events.includes('import:@/lib/prisma'), false)
})
for (const [name, session] of [
  ['sin sesión', null], ['sin usuario', {}], ['cliente', { user: { ...ownerSession.user, userType: 'cliente' } }],
  ['otro actor', { user: { ...ownerSession.user, id: '4' } }], ['ID inválido', { user: { ...ownerSession.user, id: 'no-id' } }],
  ['actuación', { ...ownerSession, impersonation: { actorId: 3 } }], ['actuación vacía', { ...ownerSession, impersonation: {} }],
] as const) test(`${name}: denegado antes de Prisma y motor`, async () => {
  const h = harness({ session }), result = await h.run()
  assert.equal(result.state, 'forbidden'); assertTechnical(result)
  assert.equal(h.events.includes('principal'), false); assert.equal(h.events.includes('import:@/lib/prisma'), false); assert.deepEqual(h.engineCalls, [])
})
for (const [name, principal] of [
  ['ausente', null], ['inactivo', { ...ownerPrincipal, activo: false }], ['revocado', { ...ownerPrincipal, rol: 'GERENTE' }],
  ['VISOR', { ...ownerPrincipal, rol: 'VISOR' }], ['SUPER_ADMIN ajeno', { ...ownerPrincipal, id: 4 }],
] as const) test(`principal ${name}: cerrado sin confiar en sesión`, async () => {
  const h = harness({ principal }), result = await h.run()
  assert.equal(result.state, 'forbidden'); assertTechnical(result); assert.deepEqual(h.engineCalls, [])
})
test('revocación central y configuración de owner distinta no conceden motor', async () => {
  for (const options of [{ allowOverride: false }, { env: { AREA4_OWNER_USER_ID: '4' } }]) {
    const h = harness(options), result = await h.run()
    assert.equal(result.state, 'forbidden'); assert.deepEqual(h.engineCalls, [])
  }
})
test('id 3 obligatorio incluso ante permiso simulado demasiado permisivo', async () => {
  const h = harness({ principal: { ...ownerPrincipal, id: 4 }, allowOverride: true })
  assert.equal((await h.run()).state, 'forbidden'); assert.deepEqual(h.engineCalls, [])
})
for (const state of ['ready', 'error', 'pending', 'busy', 'forbidden'] as const) test(`estado ${state} sin remapeo ni datos personales`, async () => {
  const h = harness({ result: dto(state) }), result = await h.run()
  assert.equal(result, h.result); assert.equal(result.state, state); assertTechnical(result); assert.deepEqual(h.engineCalls, [[3, 'manual']])
})
for (const failure of ['session', 'principal', 'guard', 'engine'] as const) test(`excepción ${failure}: técnica sin PII ni fecha inventada`, async () => {
  const h = harness({ failure }), result = await h.run()
  assert.equal(result.state, 'error'); assert.equal(result.updatedAt, null); assertTechnical(result)
  assert.equal(result.equivalence.checked, 0); assert.equal(h.engineCalls.length, failure === 'engine' ? 1 : 0)
})
test('argumentos manipulados no seleccionan actor/persona/motivo; sólo sesión real', async () => {
  const h = harness()
  await (h.run as any)({ actorId: 904, dashboardPersona: 904, reason: 'night', canRecalculateSummary: true })
  assert.deepEqual(h.engineCalls, [[3, 'manual']])
})
