import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { panelStatusStagingEnabled } from '../lib/estado-panel/access'

type Element = { type: string | ((props: any) => Promise<Element>); props: any }
/** Real Dashboard entry point, with only its native session/context/model/render IO doubled. */
function dashboard(model: Record<string, unknown>, staging = true) {
  const events: string[] = []
  const exports: Record<string, unknown> = {}
  const session = { user: { id: '3', userType: 'admin' } }
  const code = ts.transpileModule(readFileSync('app/admin/page.tsx', 'utf8'), {
    fileName: 'page.tsx', compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const require = (path: string) => {
    if (path === 'react') return { Suspense: 'Suspense' }
    if (path === 'react/jsx-runtime') return { jsx: (type: unknown, props: unknown) => ({ type, props }) }
    if (path === '@/lib/middleware/auth') return { requireAuth: async (kind: string) => {
      assert.equal(kind, 'admin'); events.push('auth'); return session
    } }
    if (path === '@/lib/area4/dashboard-server') return { prepareDashboardForSession: async (nativeSession: unknown, now: Date, persona: unknown) => {
      assert.equal(nativeSession, session); assert.ok(Number.isFinite(now.getTime()))
      events.push(`prepare:${String(persona)}`)
      return {
        canStream: model.owner && model.role === 'superadmin' && !model.acting && !model.previewingPerson,
        read: async () => { events.push(`model:${String(persona)}`); return model },
      }
    } }
    if (path === '@/components/admin/DashboardClient') return { default: 'DashboardClient' }
    if (path === '@/components/admin/estado-panel/DashboardStatusClient') return { default: 'DashboardStatusClient' }
    if (path === '@/components/admin/dashboard/DashboardLoadState') return { default: 'DashboardLoadState', DashboardReadySignal: 'DashboardReadySignal' }
    if (path === '@/lib/estado-panel/access') return { panelStatusStagingEnabled: () => panelStatusStagingEnabled({
      VERCEL_ENV: staging ? 'preview' : 'production', VERCEL_GIT_COMMIT_REF: 'staging',
    }) }
    throw new Error(`Unexpected import in Dashboard SSR: ${path}`)
  }
  vm.runInNewContext(code, { exports, require, Object, Date, Number }, { filename: 'estado-panel-dashboard.cjs' })
  return { render: exports.default as (props: { searchParams: Promise<{ dashboardPersona?: string }> }) => Promise<Element>, events }
}
async function resolve(element: Element): Promise<Element> {
  if (['Suspense', 'DashboardLoadState', 'DashboardReadySignal'].includes(element.type as string)) return resolve(element.props.children)
  if (typeof element.type === 'function') return resolve(await element.type(element.props))
  return element
}
const owner = { owner: true, role: 'superadmin', acting: false, previewingPerson: false, actorId: 3, viewerId: 3 }

test('Dashboard real monta el resumen diferido solamente después de autenticar y resolver el modelo vivo', async () => {
  const real = dashboard(owner)
  const shell = await real.render({ searchParams: Promise.resolve({}) })
  assert.deepEqual(real.events, ['auth', 'prepare:undefined'])
  assert.equal(shell.type, 'DashboardLoadState')
  assert.equal(shell.props.children.type, 'Suspense')
  assert.equal(shell.props.children.props.fallback, null)
  const result = await resolve(shell)
  assert.deepEqual(real.events, ['auth', 'prepare:undefined', 'model:undefined'])
  assert.equal(result.type, 'DashboardStatusClient')
  assert.equal(result.props.model, owner)
})
test('Dashboard real conserva el componente original fuera de Stage, sin propietario, con rol distinto, actuación o persona', async () => {
  for (const [model, staging] of [
    [owner, false], [{ ...owner, owner: false }, true], [{ ...owner, role: 'gerente' }, true],
    [{ ...owner, role: 'visor' }, true], [{ ...owner, acting: true }, true], [{ ...owner, previewingPerson: true }, true],
  ] as const) {
    const real = dashboard(model, staging)
    const element = await real.render({ searchParams: Promise.resolve({ dashboardPersona: 'persona-sintetica' }) })
    assert.notEqual(element.type, 'Suspense')
    assert.notEqual(element.type, 'DashboardLoadState')
    assert.deepEqual(real.events, ['auth', 'prepare:persona-sintetica', 'model:persona-sintetica'])
    const result = await resolve(element)
    assert.equal(result.type, 'DashboardClient')
    assert.equal(result.props.model, model)
  }
})
