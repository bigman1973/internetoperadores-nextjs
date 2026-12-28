import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { Writable } from 'node:stream'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import * as realJsx from 'react/jsx-runtime'
import { renderToPipeableStream } from 'react-dom/server'
import ts from 'typescript'
import { panelStatusStagingEnabled } from '../lib/estado-panel/access'
import DashboardLoadState, { DashboardReadySignal } from '../components/admin/dashboard/DashboardLoadState'

// Main page body really executes. Only named IO/client boundaries are doubled.
// Async server-component bridge is test transport, not Next Flight or HTTP QA.
function deferred<T>() {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>(resolve => { resolvePromise = resolve })
  return { promise, resolve(value: T) { settled = true; resolvePromise(value) }, get settled() { return settled } }
}
const checkpoint = async () => { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)) }
const model = { owner: true, role: 'superadmin', acting: false, previewingPerson: false, notice: 'MODELO_SINTETICO_PROTEGIDO', kpis: [], columns: [] }
const prod = { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }
type Options = {
  env?: Record<string, string | undefined>; canStream?: boolean
  auth?: ReturnType<typeof deferred<void>>; home?: ReturnType<typeof deferred<void>>
  prepare?: ReturnType<typeof deferred<void>>; read?: ReturnType<typeof deferred<void>>
}
function jsxBridge() {
  const adapters = new WeakMap<Function, Function>()
  const adapt = (type: any): any => {
    if (typeof type !== 'function' || type.constructor.name !== 'AsyncFunction') return type
    let adapter = adapters.get(type)
    if (!adapter) {
      const results = new WeakMap<object, Promise<any>>()
      adapter = function AsyncServerIo(props: object) {
        if (props == null) return null // React development stack probe, not a render.
        let result = results.get(props)
        if (!result) { result = Promise.resolve(type(props)); results.set(props, result) }
        return React.use(result)
      }
      adapters.set(type, adapter)
    }
    return adapter
  }
  return { ...realJsx,
    jsx: (type: any, props: any, key?: any) => realJsx.jsx(adapt(type), props, key),
    jsxs: (type: any, props: any, key?: any) => realJsx.jsxs(adapt(type), props, key),
  }
}
function fixture(options: Options = {}) {
  const events: string[] = []
  const exports: Record<string, any> = {}
  const env = options.env ?? prod
  const session = Object.freeze({ user: { id: '3', userType: 'admin' } })
  const db = Object.freeze({ synthetic: true })
  const headers = Object.freeze({ synthetic: true })
  const client = (name: string) => ({ default: ({ model }: any) => React.createElement('div', { 'data-client': name }, JSON.stringify(model)) })
  const source = readFileSync('app/admin/page.tsx', 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  runInNewContext(compiled, { exports, Date, require: (path: string) => {
    if (path === 'react') return React
    if (path === 'react/jsx-runtime') return jsxBridge()
    if (path === '@/lib/middleware/auth') return { requireAuth: async (kind: string) => {
      assert.equal(kind, 'admin'); events.push('auth'); await options.auth?.promise; return session
    } }
    if (path === 'next/headers') return { headers: async () => { events.push('headers'); return headers } }
    if (path === 'next/navigation') return { redirect: (path: string) => { throw new Error(`REDIRECT:${path}`) } }
    if (path === '@/lib/prisma') return { default: db }
    if (path === '@/lib/area4/production-presentation') return { productionPresentationOrigin: (value: any) => {
      assert.equal(value, headers); events.push('origin'); return 'https://www.internetoperadores.com'
    } }
    if (path === '@/lib/area4/production-home-server') return { readProductionHomeForSession: async (database: any, value: any, origin: string) => {
      assert.equal(database, db); assert.equal(value, session); assert.equal(origin, 'https://www.internetoperadores.com')
      events.push('home'); await options.home?.promise; return { kind: 'dashboard' }
    } }
    if (path === '@/components/admin/ProtectedRoute') return { ProductionHome: () => { throw new Error('UNEXPECTED_HOME') } }
    if (path === '@/lib/area4/draxton-page-contract') return { DRAXTON_PAGE_DENIED: 'DENIED_SYNTHETIC' }
    if (path === '@/lib/area4/dashboard-server') return { prepareDashboardForSession: async (value: any, now: Date, person: unknown) => {
      assert.equal(value, session); assert.ok(Number.isFinite(now.getTime())); assert.equal(person, undefined)
      events.push('prepare'); await options.prepare?.promise
      return { canStream: options.canStream ?? true, read: async () => {
        events.push('read'); await options.read?.promise; return model
      } }
    } }
    if (path === '@/components/admin/DashboardClient') return client('DashboardClient')
    if (path === '@/components/admin/estado-panel/DashboardStatusClient') return client('DashboardStatusClient')
    if (path === '@/components/admin/dashboard/DashboardLoadState') return { default: DashboardLoadState, DashboardReadySignal }
    if (path === '@/lib/estado-panel/access') return { panelStatusStagingEnabled: () => panelStatusStagingEnabled(env) }
    throw new Error(`Unexpected Main stream import: ${path}`)
  } })
  return { page: (searchParams = Promise.resolve({})) => exports.default({ searchParams }), events }
}
function streamRoot(pagePromise: Promise<any>, t: TestContext) {
  const fallback = deferred<string>(), done = deferred<string>()
  const chunks: string[] = [], errors: unknown[] = []
  let shellReady = false, finished = false
  // A document container permits SSR flush; no root Suspense is introduced.
  function Root() { return React.createElement('main', { 'data-document-fixture': true }, React.use(pagePromise)) }
  const destination = new Writable({ write(chunk, _encoding, callback) {
    chunks.push(chunk.toString())
    if (!fallback.settled && chunks.join('').includes('Cargando el panel')) fallback.resolve(chunks.join(''))
    callback()
  } })
  destination.on('finish', () => { finished = true; done.resolve(chunks.join('')) })
  const pipe = renderToPipeableStream(React.createElement(Root), {
    onShellReady() { shellReady = true; pipe.pipe(destination) },
    onError(error: unknown) { errors.push(error) },
    onShellError(error: unknown) { errors.push(error); destination.destroy() },
  })
  t.after(() => { if (!finished) pipe.abort(); destination.destroy() })
  return { fallback, done, chunks, errors, get shellReady() { return shellReady } }
}

for (const env of [prod, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }]) {
  test(`Main real ${env.VERCEL_ENV}: shell neutro antes de liberar el modelo y lectura una sola vez`, async t => {
    const gate = deferred<void>(), h = fixture({ env, read: gate })
    const page = await h.page()
    assert.equal(page.type, DashboardLoadState)
    assert.equal(page.props.children.type, React.Suspense)
    assert.equal(page.props.children.props.fallback, null)
    assert.deepEqual(h.events, ['auth', 'headers', 'origin', 'home', 'prepare'])
    const stream = streamRoot(Promise.resolve(page), t)
    const shell = await stream.fallback.promise
    assert.match(shell, /aria-busy="true"/)
    assert.match(shell, /role="status"/)
    assert.doesNotMatch(shell, /MODELO_SINTETICO_PROTEGIDO|data-client|href=|button|input/)
    assert.equal(gate.settled, false); assert.equal(stream.done.settled, false)
    gate.resolve(undefined)
    const full = await stream.done.promise
    assert.match(full, /MODELO_SINTETICO_PROTEGIDO/)
    assert.match(full, /data-client="DashboardStatusClient"/)
    assert.deepEqual(h.events, ['auth', 'headers', 'origin', 'home', 'prepare', 'read'])
    assert.deepEqual(stream.errors, [])
  })
}
for (const blocked of ['auth', 'home', 'searchParams', 'prepare'] as const) {
  test(`Main real: ${blocked} pendiente no emite shell ni ejecuta el modelo`, async t => {
    const gate = deferred<void>(), params = deferred<{}>()
    const h = fixture(blocked === 'searchParams' ? {} : { [blocked]: gate })
    const stream = streamRoot(h.page(blocked === 'searchParams' ? params.promise : Promise.resolve({})), t)
    await checkpoint()
    assert.equal(stream.shellReady, false); assert.equal(stream.chunks.length, 0)
    assert.equal(h.events.includes('read'), false)
    assert.ok(h.events.includes(blocked === 'searchParams' ? 'home' : blocked))
    if (blocked === 'searchParams') params.resolve({}); else gate.resolve(undefined)
    const full = await stream.done.promise
    assert.match(full, /MODELO_SINTETICO_PROTEGIDO/)
    assert.deepEqual(stream.errors, [])
  })
}
for (const options of [{ canStream: false }, { env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature' } }]) {
  test(`Main real control sin frontera: ${JSON.stringify(options)} espera el modelo entero`, async t => {
    const gate = deferred<void>(), h = fixture({ ...options, read: gate })
    const stream = streamRoot(h.page(), t)
    await checkpoint()
    assert.equal(stream.shellReady, false); assert.equal(stream.chunks.length, 0)
    assert.deepEqual(h.events, ['auth', 'headers', 'origin', 'home', 'prepare', 'read'])
    gate.resolve(undefined)
    const full = await stream.done.promise
    assert.doesNotMatch(full, /Cargando el panel/)
    assert.match(full, /MODELO_SINTETICO_PROTEGIDO/)
    assert.deepEqual(stream.errors, [])
  })
}
