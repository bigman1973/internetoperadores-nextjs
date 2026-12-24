import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { panelStatusStagingEnabled } from '../lib/estado-panel/access'

/** Real Dashboard entry point, with only its native session/model/render IO doubled. */
function dashboard(model: Record<string, unknown>, staging = true) {
  const events: string[] = []
  const exports: Record<string, unknown> = {}
  const session = { user: { id: '3', userType: 'admin' } }
  const code = ts.transpileModule(readFileSync('app/admin/page.tsx', 'utf8'), {
    fileName: 'page.tsx', compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const require = (path: string) => {
    if (path === 'react/jsx-runtime') return { jsx: (type: unknown, props: unknown) => ({ type, props }) }
    if (path === '@/lib/middleware/auth') return { requireAuth: async (kind: string) => {
      assert.equal(kind, 'admin'); events.push('auth'); return session
    } }
    if (path === '@/lib/area4/dashboard-server') return { readDashboardForSession: async (nativeSession: unknown, now: Date, persona: unknown) => {
      assert.equal(nativeSession, session); assert.ok(Number.isFinite(now.getTime()))
      events.push(`model:${String(persona)}`); return model
    } }
    if (path === '@/components/admin/DashboardClient') return { default: 'DashboardClient' }
    if (path === '@/components/admin/estado-panel/DashboardStatusClient') return { default: 'DashboardStatusClient' }
    if (path === '@/lib/estado-panel/access') return { panelStatusStagingEnabled: () => panelStatusStagingEnabled({
      VERCEL_ENV: staging ? 'preview' : 'production', VERCEL_GIT_COMMIT_REF: 'staging',
    }) }
    throw new Error(`Unexpected import in Dashboard SSR: ${path}`)
  }
  vm.runInNewContext(code, { exports, require, Object, Date, Number }, { filename: 'estado-panel-dashboard.cjs' })
  return { render: exports.default as (props: { searchParams: Promise<{ dashboardPersona?: string }> }) => Promise<{ type: string; props: { model: unknown } }>, events }
}
const owner = { owner: true, role: 'superadmin', acting: false, previewingPerson: false, actorId: 3, viewerId: 3 }

test('Dashboard real monta el resumen diferido solamente después de autenticar y resolver el modelo vivo', async () => {
  const real = dashboard(owner)
  const result = await real.render({ searchParams: Promise.resolve({}) })
  assert.deepEqual(real.events, ['auth', 'model:undefined'])
  assert.equal(result.type, 'DashboardStatusClient')
  assert.equal(result.props.model, owner)
})
test('Dashboard real conserva el componente original fuera de Stage, sin propietario, con rol distinto, actuación o persona', async () => {
  for (const [model, staging] of [
    [owner, false], [{ ...owner, owner: false }, true], [{ ...owner, role: 'gerente' }, true],
    [{ ...owner, role: 'visor' }, true], [{ ...owner, acting: true }, true], [{ ...owner, previewingPerson: true }, true],
  ] as const) {
    const real = dashboard(model, staging)
    const result = await real.render({ searchParams: Promise.resolve({ dashboardPersona: 'persona-sintetica' }) })
    assert.deepEqual(real.events, ['auth', 'model:persona-sintetica'])
    assert.equal(result.type, 'DashboardClient')
    assert.equal(result.props.model, model)
  }
})
