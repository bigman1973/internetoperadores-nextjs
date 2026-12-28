import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// Real Main page, explicit synthetic IO/client boundaries; not Next HTTP/Flight QA.
function pageHarness(summaryMode: boolean, stream: boolean, statusEnabled = true) {
  const exports: any = {}, events: string[] = []
  const dashboardModel = { owner: true, role: 'superadmin', acting: false, previewingPerson: false, summaryMode }
  const code = ts.transpileModule(readFileSync('app/admin/page.tsx', 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText
  const session = { user: { id: '3', userType: 'admin' } }, db = {}, header = {}
  runInNewContext(code, { exports, Date, require: (path: string) => {
    if (path === 'react/jsx-runtime') return { jsx: (type: unknown, props: unknown) => ({ type, props }) }
    if (path === 'react') return { Suspense: 'Suspense' }
    if (path === '@/lib/middleware/auth') return { requireAuth: async (kind: string) => { assert.equal(kind, 'admin'); events.push('auth'); return session } }
    if (path === 'next/headers') return { headers: async () => header }
    if (path === 'next/navigation') return { redirect: () => { throw Error('UNEXPECTED_REDIRECT') } }
    if (path === '@/lib/prisma') return { default: db }
    if (path === '@/lib/area4/production-presentation') return { productionPresentationOrigin: () => 'https://www.internetoperadores.com' }
    if (path === '@/lib/area4/production-home-server') return { readProductionHomeForSession: async (database: unknown, current: unknown) => {
      assert.equal(database, db); assert.equal(current, session); events.push('home'); return { kind: 'dashboard' }
    } }
    if (path === '@/components/admin/ProtectedRoute') return { ProductionHome: 'ProductionHome' }
    if (path === '@/lib/area4/draxton-page-contract') return { DRAXTON_PAGE_DENIED: 'DENIED_SYNTHETIC' }
    if (path === '@/lib/area4/dashboard-server') return { prepareDashboardForSession: async (current: unknown) => {
      assert.equal(current, session); events.push('prepare'); return { canStream: stream,
        read: async () => { events.push('read'); return dashboardModel } }
    } }
    if (path === '@/components/admin/DashboardClient') return { default: 'DashboardClient' }
    if (path === '@/components/admin/estado-panel/DashboardStatusClient') return { default: 'DashboardStatusClient' }
    if (path === '@/components/admin/dashboard/DashboardLoadState') return { default: 'DashboardLoadState', DashboardReadySignal: 'DashboardReadySignal' }
    if (path === '@/lib/estado-panel/access') return { panelStatusStagingEnabled: () => statusEnabled }
    throw new Error(`UNEXPECTED_PAGE_IMPORT:${path}`)
  } })
  return { page: () => exports.default({ searchParams: Promise.resolve({}) }), events, dashboardModel }
}

test('página Main summaryMode evita DashboardStatusClient sólo tras auth/home/preparación', async () => {
  const h = pageHarness(true, false), tree = await h.page()
  assert.equal(tree.type, 'DashboardClient'); assert.equal(tree.props.model, h.dashboardModel)
  assert.deepEqual(h.events, ['auth', 'home', 'prepare', 'read'])
})
test('página Main no-summary conserva DashboardStatusClient original si M3 está habilitado', async () => {
  const h = pageHarness(false, false), tree = await h.page()
  assert.equal(tree.type, 'DashboardStatusClient'); assert.equal(tree.props.model, h.dashboardModel)
})
test('página Main summaryMode mantiene shell streaming sin leer modelo antes de auth/home/selector', async () => {
  const h = pageHarness(true, true), shell = await h.page()
  assert.equal(shell.type, 'DashboardLoadState'); assert.deepEqual(h.events, ['auth', 'home', 'prepare'])
  const suspense = shell.props.children
  assert.equal(suspense.type, 'Suspense'); assert.equal(suspense.props.fallback, null)
  const child = suspense.props.children, ready = await child.type(child.props)
  assert.equal(ready.type, 'DashboardReadySignal'); assert.equal(ready.props.children.type, 'DashboardClient')
  assert.deepEqual(h.events, ['auth', 'home', 'prepare', 'read'])
})
