import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { Suspense } from 'react'
import { panelStatusStagingEnabled } from '../lib/estado-panel/access'
import type { ProductionHomeDecision } from '../lib/area4/production-home-server'

const allowedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'custom-stage' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
]
const deniedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
  {},
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'feature', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  ...['preview', 'staging', 'development', 'custom-prod', ''].map(VERCEL_TARGET_ENV => ({
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV,
  })),
]

/** Execute the real Main entry point; only explicit native IO is doubled. Unknown imports fail. */
function dashboard(
  model: Record<string, unknown>,
  env: Record<string, string | undefined> = allowedEnvironments[0],
  home: ProductionHomeDecision = { kind: 'legacy' },
  failures: { auth?: Error; prepare?: Error; read?: Error } = {},
) {
  const events: string[] = []
  const exports: Record<string, unknown> = {}
  const session = { user: { id: '3', userType: 'admin' } }
  const database = Object.freeze({ synthetic: true })
  const nativeHeaders = Object.freeze({ synthetic: true })
  const origin = env.VERCEL_ENV === 'production' ? 'https://www.internetoperadores.com' : 'https://staging.internetoperadores.com'
  const code = ts.transpileModule(readFileSync('app/admin/page.tsx', 'utf8'), {
    fileName: 'page.tsx', compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const require = (path: string) => {
    if (path === 'react/jsx-runtime') return { jsx: (type: unknown, props: unknown) => ({ type, props }) }
    if (path === 'react') return { Suspense }
    if (path === '@/lib/middleware/auth') return { requireAuth: async (kind: string) => {
      assert.equal(kind, 'admin'); events.push('auth'); if (failures.auth) throw failures.auth; return session
    } }
    if (path === 'next/headers') return { headers: async () => { events.push('headers'); return nativeHeaders } }
    if (path === 'next/navigation') return { redirect: (target: string) => {
      events.push(`redirect:${target}`); throw new Error(`REDIRECT:${target}`)
    } }
    if (path === '@/lib/prisma') return { default: database }
    if (path === '@/lib/area4/production-presentation') return { productionPresentationOrigin: (headers: unknown) => {
      assert.equal(headers, nativeHeaders); events.push('origin'); return origin
    } }
    if (path === '@/lib/area4/production-home-server') return { readProductionHomeForSession: async (nativeDatabase: unknown, nativeSession: unknown, nativeOrigin: string) => {
      assert.equal(nativeDatabase, database); assert.equal(nativeSession, session); assert.equal(nativeOrigin, origin)
      events.push(`home:${home.kind}`); return home
    } }
    if (path === '@/components/admin/ProtectedRoute') return { ProductionHome: 'ProductionHome' }
    if (path === '@/lib/area4/draxton-page-contract') return { DRAXTON_PAGE_DENIED: 'DENEGACION_NATIVA_SINTETICA' }
    if (path === '@/lib/area4/dashboard-server') return { prepareDashboardForSession: async (nativeSession: unknown, now: Date, persona: unknown) => {
      assert.equal(nativeSession, session); assert.ok(Number.isFinite(now.getTime()))
      events.push(`prepare:${String(persona)}`); if (failures.prepare) throw failures.prepare
      return {
        canStream: model.owner && model.role === 'superadmin' && !model.acting && !model.previewingPerson,
        read: async () => { events.push(`model:${String(persona)}`); if (failures.read) throw failures.read; return model },
      }
    } }
    if (path === '@/components/admin/DashboardClient') return { default: 'DashboardClient' }
    if (path === '@/components/admin/estado-panel/DashboardStatusClient') return { default: 'DashboardStatusClient' }
    if (path === '@/components/admin/dashboard/DashboardLoadState') return { default: 'DashboardLoadState', DashboardReadySignal: 'DashboardReadySignal' }
    if (path === '@/lib/estado-panel/access') return { panelStatusStagingEnabled: () => panelStatusStagingEnabled(env) }
    throw new Error(`Unexpected import in Dashboard SSR: ${path}`)
  }
  vm.runInNewContext(code, { exports, require, Object, Date, Number }, { filename: 'estado-panel-dashboard.cjs' })
  return { render: exports.default as (props: { searchParams: Promise<{ dashboardPersona?: string }> }) => Promise<{ type: string; props: { model?: unknown; items?: unknown; children?: unknown; role?: string } }>, events }
}
const owner = { owner: true, role: 'superadmin', acting: false, previewingPerson: false, actorId: 3, viewerId: 3 }
const prefix = (kind: ProductionHomeDecision['kind']) => ['auth', 'headers', 'origin', `home:${kind}`]

// Explicit server-child IO bridge, not Next Flight, HTTP or a paint benchmark.
async function resolveBoundary(result: any, events: string[]) {
  if (result.type !== 'DashboardLoadState') return result
  assert.ok(!events.some(event => event.startsWith('model:')), 'the complete model is not read before the shell')
  const boundary = result.props.children
  assert.equal(boundary.type, Suspense)
  assert.equal(boundary.props.fallback, null)
  const child = boundary.props.children
  assert.equal(typeof child.type, 'function')
  const ready = await child.type(child.props)
  assert.equal(ready.type, 'DashboardReadySignal')
  return ready.props.children
}

test('Dashboard real monta el resumen diferido después de autenticar y resolver ambas decisiones nativas permitidas', async () => {
  for (const env of allowedEnvironments) for (const kind of ['legacy', 'dashboard'] as const) {
    const real = dashboard(owner, env, { kind })
    const shell = await real.render({ searchParams: Promise.resolve({}) })
    assert.equal(shell.type, 'DashboardLoadState')
    assert.deepEqual(real.events, [...prefix(kind), 'prepare:undefined'])
    const result = await resolveBoundary(shell, real.events)
    assert.deepEqual(real.events, [...prefix(kind), 'prepare:undefined', 'model:undefined'])
    assert.equal(result.type, 'DashboardStatusClient')
    assert.equal(result.props.model, owner)
  }
})
test('Dashboard real conserva el componente original fuera del gate o sin propietario, con rol distinto, actuación o persona', async () => {
  const cases: Array<readonly [Record<string, unknown>, Record<string, string | undefined>]> = [
    ...deniedEnvironments.map(env => [owner, env] as const),
    ...allowedEnvironments.flatMap(env => [
      { ...owner, owner: false }, { ...owner, role: 'gerente' }, { ...owner, role: 'visor' },
      { ...owner, acting: true }, { ...owner, previewingPerson: true },
    ].map(model => [model, env] as const)),
  ]
  for (const [model, env] of cases) for (const kind of ['legacy', 'dashboard'] as const) {
    const real = dashboard(model, env, { kind })
    const result = await real.render({ searchParams: Promise.resolve({ dashboardPersona: 'persona-sintetica' }) })
    assert.deepEqual(real.events, [...prefix(kind), 'prepare:persona-sintetica', 'model:persona-sintetica'])
    assert.equal(result.type, 'DashboardClient')
    assert.equal(result.props.model, model)
  }
})
test('denegación nativa termina antes del modelo y nunca monta el resumen M3', async () => {
  for (const env of allowedEnvironments) {
    const real = dashboard(owner, env, { kind: 'denied' })
    const result = await real.render({ searchParams: Promise.resolve({}) })
    assert.deepEqual(real.events, prefix('denied'))
    assert.equal(result.type, 'section')
    assert.equal(result.props.role, 'alert')
    assert.equal(result.props.children, 'DENEGACION_NATIVA_SINTETICA')
  }
})
test('redirección nativa conserva el destino y no consulta el modelo ni monta M3', async () => {
  for (const env of allowedEnvironments) {
    const path = '/admin/finanzas/conciliar'
    const real = dashboard(owner, env, { kind: 'redirect', path, items: [] })
    await assert.rejects(real.render({ searchParams: Promise.resolve({}) }), /REDIRECT:\/admin\/finanzas\/conciliar/)
    assert.deepEqual(real.events, [...prefix('redirect'), `redirect:${path}`])
  }
})
test('ProductionHome nativa conserva exactamente sus items y no consulta el Dashboard ni monta M3', async () => {
  for (const env of allowedEnvironments) {
    const items = [{ name: 'Conciliar', href: '/admin/finanzas/conciliar' }]
    const real = dashboard(owner, env, { kind: 'home', homePath: '/admin', items })
    const result = await real.render({ searchParams: Promise.resolve({}) })
    assert.deepEqual(real.events, prefix('home'))
    assert.equal(result.type, 'ProductionHome')
    assert.equal(result.props.items, items)
  }
})

test('el anónimo falla antes de headers, decisión nativa, preparación o shell', async () => {
  const error = new Error('AUTH_REQUIRED')
  const real = dashboard(owner, allowedEnvironments[2], { kind: 'dashboard' }, { auth: error })
  await assert.rejects(real.render({ searchParams: Promise.resolve({}) }), failure => failure === error)
  assert.deepEqual(real.events, ['auth'])
})

test('el fallo de preparación conserva el rechazo antes de ofrecer un shell', async () => {
  const error = new Error('LIVE_PERMISSION_UNKNOWN')
  const real = dashboard(owner, allowedEnvironments[2], { kind: 'dashboard' }, { prepare: error })
  await assert.rejects(real.render({ searchParams: Promise.resolve({}) }), failure => failure === error)
  assert.deepEqual(real.events, [...prefix('dashboard'), 'prepare:undefined'])
})

test('el error del modelo tras el shell no se oculta, ni se cambia por cero o éxito', async () => {
  const error = new Error('SOURCE_UNAVAILABLE')
  const real = dashboard(owner, allowedEnvironments[2], { kind: 'dashboard' }, { read: error })
  const shell = await real.render({ searchParams: Promise.resolve({}) })
  assert.equal(shell.type, 'DashboardLoadState')
  await assert.rejects(resolveBoundary(shell, real.events), failure => failure === error)
  assert.deepEqual(real.events, [...prefix('dashboard'), 'prepare:undefined', 'model:undefined'])
})

test('el modelo degradado completo se entrega con la misma identidad y avisos', async () => {
  const model = { ...owner, notice: 'Fuente no disponible', kpis: [], columns: [[{ state: 'unavailable', message: 'No se pudo verificar' }]] }
  const real = dashboard(model, allowedEnvironments[2], { kind: 'dashboard' })
  const result = await resolveBoundary(await real.render({ searchParams: Promise.resolve({}) }), real.events)
  assert.equal(result.props.model, model)
  assert.equal(result.props.model.notice, 'Fuente no disponible')
  assert.equal(result.props.model.columns[0][0].state, 'unavailable')
  assert.deepEqual(real.events, [...prefix('dashboard'), 'prepare:undefined', 'model:undefined'])
})
