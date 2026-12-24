import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest, NextResponse } from 'next/server'
import * as icons from '@heroicons/react/24/outline'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as seedContract from '../lib/admin-permissions-ssr-contract'
import * as surfaceContract from '../lib/area4/surface-access-contract'
import * as sidebarPolicy from '../components/admin/sidebar-access-evaluator'
import * as draxtonContract from '../lib/area4/draxton-page-contract'
import { draxtonScopeCapability } from '../lib/area4/draxton-page-server'
import * as loginReturn from '../lib/area4/login-return'
import * as impersonationPolicy from '../lib/impersonation-policy'
import * as guardiasValidation from '../lib/draxton-guardias-validation'
import { EASY_ONLY_HOME } from '../lib/finanzas/easy-access-core'

/**
 * SYNTHETIC ONLY: actual exported POST and actual client components/helpers,
 * transpiled from the candidate working tree. Session, ledger, cookie crypto,
 * scope IO, fetch and React's hook dispatcher are in-memory fixtures.
 * This is NOT native Microsoft authentication, real MAC verification, live SQL,
 * a browser hydration test, or acceptance evidence for a production identity.
 * No PrismaClient, credentials, network requests or persistent writes are used.
 * Existing production-home/permissions/client-boundary batteries stay separate.
 */
const localRequire = createRequire(import.meta.url)
const codeCache = new Map<string, string>()
function loadActual(path: string, resolve: (name: string) => unknown, globals: Record<string, unknown> = {}): any {
  let code = codeCache.get(path)
  if (!code) {
    code = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      fileName: path,
    }).outputText
    codeCache.set(path, code)
  }
  const module = { exports: {} as any }
  vm.runInNewContext(code, {
    module, exports: module.exports, require: resolve,
    // Native Error preserves real instanceof checks. Native Object/JSON keep
    // res.json IO fixtures and plain-object validation in the same realm.
    Error, TypeError, SyntaxError, RangeError, Object, JSON, AbortController, AbortSignal,
    URL, URLSearchParams, TextDecoder, TextEncoder, Buffer,
    process: { env: {} }, console,
    // Accidental un-injected transport/timers must fail, never touch the network.
    fetch: () => { throw new Error('Uninjected synthetic transport') },
    setTimeout: () => { throw new Error('Uninjected synthetic timer') },
    clearTimeout: () => { throw new Error('Uninjected synthetic timer') },
    ...globals,
  }, { filename: path })
  return module.exports
}
const plain = (value: unknown): any => JSON.parse(JSON.stringify(value))
const failDependency = (name: string): never => { throw new Error(`Unexpected dependency: ${name}`) }
const ACTOR = 100
const TARGET = 101
const KEY = '00000000-0000-4000-8000-000000000101'
const ORIGIN = 'https://actuation.example.test'
const BODY_SENTINEL = 'SYNTHETIC_PRIVATE_BODY_SENTINEL'
const LATE_SENTINEL = 'SYNTHETIC_LATE_DATA_SENTINEL'
const ERROR_TEXT = 'No se pudo verificar tu acceso. Vuelve a cargar la página.'
const target = { id: TARGET, nombre: 'Destino sintético', email: 'target101@example.test', rol: 'GERENTE', roles: [] }
const grants = draxtonContract.DRAXTON_PAGE_GRANTS.map(p => ({ ...p }))
const surfaceSeeds = draxtonContract.DRAXTON_PAGE_SURFACES.map(surface => {
  const match = registry.area4RegisteredSurface(surface.path, 'page')
  assert.ok(match, `Real registered page missing: ${surface.path}`)
  return { id: match.id, descriptor: match.descriptor, actions: surface.editable ? 'VE' : 'V' }
})
const ENDPOINTS = [
  '/api/admin/clientes/ggcc/draxton/actualizaciones',
  '/api/admin/clientes/ggcc/draxton/guardias',
  '/api/admin/clientes/ggcc/draxton/organigrama',
  '/api/admin/clientes/ggcc/draxton/personal-contrato',
] as const

function deferred<T = any>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
async function microtasks() { for (let i = 0; i < 40; i++) await Promise.resolve() }
function observe<T>(promise: Promise<T>) {
  const result: { state: 'pending' | 'fulfilled' | 'rejected'; value?: T; error?: any } = { state: 'pending' }
  // Attach both handlers immediately, including before advancing a fake deadline.
  void promise.then(value => { result.state = 'fulfilled'; result.value = value }, error => { result.state = 'rejected'; result.error = error })
  return result
}
class FakeTimers {
  now = 0
  nextId = 1
  tasks = new Map<number, { due: number; callback: () => void }>()
  delays: number[] = []
  setTimeout = (callback: () => void, delay: number) => {
    assert.ok(Number.isFinite(delay) && delay >= 0)
    this.delays.push(delay)
    const id = this.nextId++
    this.tasks.set(id, { due: this.now + delay, callback })
    return id
  }
  clearTimeout = (id: number) => { this.tasks.delete(id) }
  advance(ms: number) {
    const until = this.now + ms
    for (;;) {
      const next = [...this.tasks.entries()].filter(([, t]) => t.due <= until)
        .sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0]
      if (!next) break
      this.now = next[1].due
      this.tasks.delete(next[0])
      next[1].callback()
    }
    this.now = until
  }
  globals() { return { setTimeout: this.setTimeout, clearTimeout: this.clearTimeout } }
}
function response(status: number, body: unknown, reads: { count: number } = { count: 0 }) {
  return { status, ok: status >= 200 && status < 300, json: async () => { reads.count++; return body } }
}

// POST executes the ACTUAL export. None of the IO stubs implement redirect logic.
function postRig(options: { replay: boolean; scope: any; csrf?: boolean }) {
  const timers = new FakeTimers()
  const events: string[] = []
  const scopeIds: number[] = []
  const starts: any[] = [], replays: any[] = [], csrfInputs: any[] = []
  const sourceToken = { id: String(options.replay ? TARGET : ACTOR), email: options.replay ? target.email : 'actor100@example.test', syntheticEffective: options.replay }
  const effectiveToken = { id: String(TARGET), email: target.email, syntheticEffective: true }
  const active = { sessionId: KEY, actorId: ACTOR, target: { id: TARGET, nombre: target.nombre, rol: target.rol }, expiresAt: '2099-01-01T00:00:00Z' }
  const db = Object.freeze({ syntheticPrismaIO: true })
  class SyntheticImpersonationError extends Error {
    constructor(public status: number, public code: string, message: string) { super(message) }
  }
  const unused = () => { throw new Error('Unexpected ledger/session operation') }
  const fakeSessionLedgerCookieIO = {
    ImpersonationError: SyntheticImpersonationError,
    IMPERSONATION_CSRF_COOKIE_NAME: '__Host-synthetic-actuation-csrf',
    IMPERSONATION_CSRF_HEADER_NAME: 'x-synthetic-actuation-csrf',
    nextAuthSessionCookieName: () => '__Secure-next-auth.session-token',
    privateJsonHeaders: () => ({ 'cache-control': 'private, no-store', vary: 'Cookie' }),
    isActiveImpersonationToken: (token: any) => token.syntheticEffective === true,
    assertImpersonationCsrf: (token: any, cookie: unknown, header: unknown) => {
      events.push('csrf'); csrfInputs.push({ token, cookie, header })
      if (cookie !== 'synthetic-source-csrf' || header !== 'synthetic-source-csrf')
        throw new SyntheticImpersonationError(403, 'CSRF_INVALID', 'Solicitud no autorizada.')
    },
    requireLiveSuperAdmin: async (token: any) => { assert.equal(token, sourceToken); events.push('live-actor'); return { id: ACTOR, role: 'SUPER_ADMIN' } },
    startImpersonation: async (input: any) => { events.push('start'); starts.push(input); return { token: effectiveToken, active, replayed: false } },
    replayEffectiveImpersonationStart: async (...args: any[]) => { events.push('replay'); replays.push(args); return { token: effectiveToken, active, replayed: true } },
    issueEffectiveSessionCookieToken: async (token: any) => { assert.equal(token, effectiveToken); events.push('cookie-issuer'); return 'synthetic-effective-cookie' },
    issueImpersonationCsrfToken: (token: any) => { assert.equal(token, effectiveToken); events.push('csrf-issuer'); return 'synthetic-effective-csrf' },
    sourceSessionMaxAge: (token: any) => { assert.equal(token, effectiveToken); return 1800 },
    exitImpersonation: unused, issueRestoredSessionCookieToken: unused,
    listImpersonationTargets: unused, readImpersonationLog: unused,
    replayRestoredImpersonationExit: unused, requireArea4ImpersonationOwner: unused,
    resolveLiveImpersonation: unused, resolveRestorableImpersonation: unused,
  }
  const actual = loadActual('app/api/admin/actuar-como/route.ts', name => {
    if (name === 'next/server') return { NextRequest, NextResponse }
    if (name === 'next-auth/jwt') return { getToken: async (input: any) => {
      events.push('session'); assert.equal(input.cookieName, '__Secure-next-auth.session-token')
      assert.equal(input.req.cookies.get('__Secure-next-auth.session-token')?.value, 'synthetic-source-cookie')
      return sourceToken
    } }
    if (name === '@/lib/impersonation') return fakeSessionLedgerCookieIO
    if (name === '@/lib/impersonation-policy') return impersonationPolicy
    if (name === '@/lib/impersonation-context') return { trustedRequestOrigin: () => ({ ip: null, source: 'untrusted_proxy' }) }
    if (name === '@/lib/finanzas/easy-access-core') return { EASY_ONLY_HOME }
    if (name === '@/lib/area4/draxton-page-contract') return draxtonContract
    if (name === '@/lib/prisma') return { __esModule: true, default: db }
    if (name === '@/lib/area4/live-admin') return { requireArea4Owner: async (prisma: any) => { assert.equal(prisma, db); events.push('owner'); return { ok: true } } }
    if (name === '@/lib/area4/draxton-page-server') return { readDraxtonPageScope: async (prisma: any, userId: number) => {
      assert.equal(prisma, db); assert.equal(typeof userId, 'number')
      events.push('scope'); scopeIds.push(userId)
      return options.scope
    }, draxtonScopeCapability }
    return failDependency(name)
  }, { process: { env: { NEXTAUTH_URL: ORIGIN } }, ...timers.globals() })
  const request = () => new NextRequest(`${ORIGIN}/api/admin/actuar-como`, {
    method: 'POST', headers: {
      'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin',
      cookie: '__Secure-next-auth.session-token=synthetic-source-cookie; __Host-synthetic-actuation-csrf=synthetic-source-csrf',
      ...(options.csrf === false ? {} : { 'x-synthetic-actuation-csrf': 'synthetic-source-csrf' }),
    }, body: JSON.stringify({ action: 'iniciar', targetId: TARGET, motivo: 'Prueba sintética', idempotencyKey: KEY }),
  })
  return { actual, request, events, scopeIds, starts, replays, csrfInputs, sourceToken, effectiveToken, active, timers }
}
for (const replay of [false, true]) {
  for (const [label, scope] of [
    ['valid-identifiable', { userId: TARGET, valid: true, email: target.email, grants }],
    ['invalid-identifiable-no-grants', { userId: TARGET, valid: false, email: target.email, grants: [], reason: 'SYNTHETIC_INVALID_RECEIPT' }],
    // The real scope reader catches IO errors and returns identifiable INVALID; no artificial post-ledger throw.
    ['invalid-scope-IO-unavailable-no-grants', { userId: TARGET, valid: false, email: target.email, grants: [], reason: 'SCOPE_UNAVAILABLE' }],
    ['null-MAIN-unchanged', null],
  ] as const) {
    test(`SYNTHETIC actual POST ${replay ? 'replay' : 'new'}: ${label}, result target scope and existing cookie/CSRF/key`, async () => {
      const rig = postRig({ replay, scope })
      const res = await rig.actual.POST(rig.request())
      assert.equal(res.status, 200)
      const body = await res.json()
      assert.equal(body.redirectTo, scope === null ? EASY_ONLY_HOME : scope.valid ? draxtonContract.DRAXTON_PAGE_SURFACES[0].path : '/admin')
      assert.equal(body.ok, true); assert.deepEqual(body.active, rig.active)
      assert.deepEqual(rig.scopeIds, [TARGET]); assert.notEqual(rig.scopeIds[0], ACTOR)
      assert.equal(body.csrfToken, 'synthetic-effective-csrf')
      assert.equal(body.grants, undefined); assert.equal(body.permissions, undefined)
      assert.match(res.headers.get('cache-control') || '', /no-store/)
      const sessionCookie = res.cookies.get('__Secure-next-auth.session-token')
      assert.equal(sessionCookie?.value, 'synthetic-effective-cookie')
      assert.equal(sessionCookie?.httpOnly, true); assert.equal(sessionCookie?.secure, true)
      assert.equal(sessionCookie?.sameSite, 'lax'); assert.equal(sessionCookie?.path, '/'); assert.equal(sessionCookie?.maxAge, 1800)
      const csrfCookie = res.cookies.get('__Host-synthetic-actuation-csrf')
      assert.equal(csrfCookie?.value, body.csrfToken); assert.equal(csrfCookie?.httpOnly, true)
      assert.equal(csrfCookie?.secure, true); assert.equal(csrfCookie?.sameSite, 'strict'); assert.equal(csrfCookie?.maxAge, 600)
      for (let index = 0; index < 8; index++) {
        const chunk = res.cookies.get(`__Secure-next-auth.session-token.${index}`)
        assert.equal(chunk?.value, ''); assert.equal(chunk?.maxAge, 0)
      }
      assert.equal(rig.csrfInputs.length, 1); assert.equal(rig.csrfInputs[0].token, rig.sourceToken)
      assert.equal(rig.csrfInputs[0].cookie, 'synthetic-source-csrf'); assert.equal(rig.csrfInputs[0].header, 'synthetic-source-csrf')
      assert.ok(rig.events.indexOf('scope') > rig.events.indexOf(replay ? 'replay' : 'start'), 'V1 reads the resulting effective target after the native ledger result')
      assert.ok(rig.events.indexOf('cookie-issuer') > rig.events.indexOf('scope'))
      assert.deepEqual(rig.timers.delays, [1000]); assert.equal(rig.timers.tasks.size, 0)
      if (replay) {
        assert.equal(rig.starts.length, 0); assert.equal(rig.replays.length, 1)
        assert.equal(rig.replays[0][0], rig.sourceToken)
        assert.deepEqual(rig.replays[0].slice(1), [TARGET, KEY, null])
        assert.ok(!rig.events.includes('owner')); assert.ok(!rig.events.includes('live-actor'))
      } else {
        assert.equal(rig.replays.length, 0); assert.equal(rig.starts.length, 1)
        assert.equal(rig.starts[0].sourceToken, rig.sourceToken)
        assert.equal(rig.starts[0].targetId, TARGET); assert.equal(rig.starts[0].idempotencyKey, KEY)
        assert.equal(rig.starts[0].reason, 'Prueba sintética'); assert.equal(rig.starts[0].ip, null)
        assert.ok(rig.events.indexOf('owner') < rig.events.indexOf('start'))
        assert.ok(rig.events.indexOf('live-actor') < rig.events.indexOf('start'))
      }
    })
  }
}
test('SYNTHETIC actual POST preserves CSRF rejection before ledger/scope/cookie IO', async () => {
  const rig = postRig({ replay: false, scope: null, csrf: false })
  const res = await rig.actual.POST(rig.request())
  assert.equal(res.status, 403); assert.equal((await res.json()).codigo, 'CSRF_INVALID')
  assert.equal(rig.starts.length, 0); assert.equal(rig.scopeIds.length, 0)
  assert.equal(res.cookies.get('__Secure-next-auth.session-token'), undefined)
  assert.deepEqual(rig.timers.delays, []); assert.equal(rig.timers.tasks.size, 0)
})

for (const replay of [false, true]) {
  test(`SYNTHETIC actual POST ${replay ? 'replay' : 'new'}: invalid body target is rejected before scope or ledger`, async () => {
    const rig = postRig({ replay, scope: null })
    const req = new NextRequest(`${ORIGIN}/api/admin/actuar-como`, {
      method: 'POST', headers: rig.request().headers,
      body: JSON.stringify({ action: 'iniciar', targetId: 0, idempotencyKey: KEY }),
    })
    const res = await rig.actual.POST(req)
    assert.equal(res.status, 400); assert.equal((await res.json()).codigo, 'TARGET_INVALID')
    assert.equal(rig.scopeIds.length, 0); assert.equal(rig.starts.length, 0); assert.equal(rig.replays.length, 0)
    assert.ok(!rig.events.includes('owner')); assert.ok(!rig.events.includes('live-actor'))
    assert.equal(res.cookies.get('__Secure-next-auth.session-token'), undefined)
    assert.deepEqual(rig.timers.delays, []); assert.equal(rig.timers.tasks.size, 0)
  })
}

// Independent hook dispatcher: stable state/memo/ref slots, dependency comparison,
// synchronous rerenders and cleanup BEFORE replacement effects, plus unmount IO.
// JSX creation and final HTML rendering use REAL React, not copied components.
class HookHarness {
  slots: any[] = []
  slotIndex = 0
  effectIndex = 0
  effects: Array<{ deps?: readonly unknown[]; cleanup?: () => void }> = []
  queued: Array<{ index: number; callback: () => unknown; deps?: readonly unknown[] }> = []
  contextValues = new Map<any, any>()
  contexts: any[] = []
  dirty = false
  mounted = true
  postUnmountUpdates = 0
  updates: Array<{ index: number; value: any }> = []
  props: any = {}
  component!: (props: any) => any
  tree: any
  same(a?: readonly unknown[], b?: readonly unknown[]) {
    return a !== undefined && b !== undefined && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  }
  react: any = {
    ...React,
    createContext: (initial: any) => { const context = React.createContext(initial); this.contexts.push(context); return context },
    useContext: (context: any) => this.contextValues.has(context) ? this.contextValues.get(context) : context._currentValue,
    useState: (initial: any) => {
      const index = this.slotIndex++
      if (!(index in this.slots)) this.slots[index] = typeof initial === 'function' ? initial() : initial
      return [this.slots[index], (update: any) => {
        if (!this.mounted) { this.postUnmountUpdates++; return }
        const next = typeof update === 'function' ? update(this.slots[index]) : update
        this.updates.push({ index, value: next })
        if (!Object.is(next, this.slots[index])) { this.slots[index] = next; this.dirty = true }
      }]
    },
    useRef: (initial: any) => {
      const index = this.slotIndex++
      if (!(index in this.slots)) this.slots[index] = { current: initial }
      return this.slots[index]
    },
    useMemo: (factory: () => any, deps?: readonly unknown[]) => {
      const index = this.slotIndex++
      const previous = this.slots[index]
      if (!previous || !this.same(previous.deps, deps)) this.slots[index] = { value: factory(), deps }
      return this.slots[index].value
    },
    useCallback: (callback: any, deps?: readonly unknown[]) => this.react.useMemo(() => callback, deps),
    useEffect: (callback: () => unknown, deps?: readonly unknown[]) => {
      const index = this.effectIndex++
      if (!this.effects[index] || !this.same(this.effects[index].deps, deps)) this.queued.push({ index, callback, deps })
    },
  }
  render() {
    assert.ok(this.mounted, 'Cannot render an unmounted synthetic component')
    for (let pass = 0; pass < 30; pass++) {
      this.dirty = false; this.slotIndex = 0; this.effectIndex = 0; this.queued = []
      this.tree = this.component(this.props)
      // Real page wrappers delegate directly to their restricted component.
      while (React.isValidElement(this.tree) && typeof this.tree.type === 'function') {
        this.tree = (this.tree.type as any)(this.tree.props)
      }
      for (const effect of this.queued) {
        this.effects[effect.index]?.cleanup?.()
        const cleanup = effect.callback()
        this.effects[effect.index] = { deps: effect.deps, cleanup: typeof cleanup === 'function' ? cleanup as () => void : undefined }
      }
      if (!this.dirty) return this.tree
    }
    throw new Error('Synthetic hook dispatcher failed to stabilize')
  }
  mount(component: (props: any) => any, props: any = {}) { this.component = component; this.props = props; return this.render() }
  update(props: any) { this.props = props; return this.render() }
  async flush() { await microtasks(); if (this.mounted) this.render() }
  unmount() { this.mounted = false; for (const effect of this.effects) effect.cleanup?.() }
  html() { return renderToStaticMarkup(this.tree) }
}
const baseRoleProps = {
  userRole: 'GERENTE', userRoles: [], userId: TARGET, isArea4Owner: false,
  actingUser: target, initialPermissions: grants, initialPermissionsLoaded: true,
  permissionsAdopted: true, initialSurfacePermissions: surfaceSeeds, initialActingSeedVerified: true, children: null,
}
function clientRig(fetchIO: (input: string, init?: any) => any, restricted = true) {
  const hooks = new HookHarness(), timers = new FakeTimers()
  const calls: Array<{ input: string; init: any }> = []
  const modules = new Map<string, any>()
  const fetch = (input: string, init: any = {}) => { calls.push({ input, init }); return fetchIO(input, init) }
  let session: any = { data: { user: { id: String(TARGET), email: target.email }, impersonation: { sessionId: KEY } }, status: 'authenticated' }
  let currentPath: string = draxtonContract.DRAXTON_PAGE_SURFACES[0].path
  function actual(path: string): any {
    if (modules.has(path)) return modules.get(path)
    const mod = loadActual(path, resolve, { fetch, ...timers.globals() })
    modules.set(path, mod)
    return mod
  }
  function resolve(name: string): any {
    if (name === 'react') return hooks.react
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next-auth/react') return { useSession: () => session }
    if (name === 'next/navigation') return { usePathname: () => currentPath }
    if (name === 'next/link') return localRequire('next/link')
    if (name === '@heroicons/react/24/outline') return icons
    if (name === '@/lib/area4/section-registry') return registry
    if (name === '@/lib/area4/policy') return policy
    if (name === '@/lib/area4/surface-access-contract') return surfaceContract
    if (name === '@/lib/admin-permissions-ssr-contract') return seedContract
    if (name === '@/lib/area4/draxton-page-contract') return draxtonContract
    if (name === '@/lib/area4/login-return') return loginReturn
    if (name === '@/lib/draxton-guardias-validation') return guardiasValidation
    if (name === './sidebar-access-evaluator') return sidebarPolicy
    if (name === './RoleContext' || name === '@/components/admin/RoleContext') return actual('components/admin/RoleContext.tsx')
    if (name === './DraxtonPageScope' || name === '@/components/admin/DraxtonPageScope') return actual('components/admin/DraxtonPageScope.tsx')
    if (name === '@/components/admin/DraxtonGuardiasOperational') return actual('components/admin/DraxtonGuardiasOperational.tsx')
    if (name === '@/components/admin/DraxtonActualizacionesOperational') return actual('components/admin/DraxtonActualizacionesOperational.tsx')
    return failDependency(name)
  }
  const scope = actual('components/admin/DraxtonPageScope.tsx')
  const scopeTree = scope.DraxtonPageScopeProvider({ restricted, children: null })
  hooks.contextValues.set(scopeTree.type, restricted)
  const role = actual('components/admin/RoleContext.tsx')
  function mountRole(props: any = baseRoleProps) { hooks.mount(role.RoleProvider, props); return value() }
  function value(): any { return hooks.tree.props.value }
  function protectedHtml(valueInput: any = value(), path = currentPath, props: any = {}) {
    const roleContext = hooks.contexts.find(context => context._currentValue && 'permisosLoaded' in context._currentValue)
    assert.ok(roleContext, 'Actual RoleContext not captured')
    hooks.contextValues.set(roleContext, valueInput); currentPath = path
    const Protected = actual('components/admin/ProtectedRoute.tsx').default
    return renderToStaticMarkup(Protected({ children: React.createElement('strong', null, 'SYNTHETIC_PROTECTED_CHILD'), ...props }))
  }
  function setPageRole(acting: boolean) {
    const roleContext = hooks.contexts.find(context => context._currentValue && 'permisosLoaded' in context._currentValue)
    hooks.contextValues.set(roleContext, { isViewingAs: acting })
    session = { data: { user: { id: String(TARGET), email: target.email }, ...(acting ? { impersonation: { sessionId: KEY } } : {}) }, status: 'authenticated' }
  }
  return { actual, hooks, timers, calls, role, mountRole, value, protectedHtml, setPageRole }
}
function assertDeniedTerminal(rig: ReturnType<typeof clientRig>) {
  const value = rig.value()
  assert.equal(value.permisosLoaded, false); assert.equal(value.permisosError, ERROR_TEXT)
  assert.deepEqual(plain(value.permisosGranulares), []); assert.deepEqual(plain(value.surfacePermissions), [])
  assert.equal(value.hasAccess('clientes'), false)
  assert.equal(value.hasAccess('subida-precios'), false)
  assert.equal(value.hasAreaAccess('admin.clientes.ggcc.draxton.actualizaciones'), false)
  const html = rig.protectedHtml()
  assert.match(html, /role="alert"/); assert.match(html, /Volver a cargar/)
  assert.doesNotMatch(html, /SYNTHETIC_PROTECTED_CHILD|animate-spin|SYNTHETIC_PRIVATE_BODY_SENTINEL|SYNTHETIC_LATE_DATA_SENTINEL/)
}

test('SYNTHETIC real RoleProvider effects: Draxton acting target SSR seed stays loaded with public acting true and zero auxiliary GET', async () => {
  const rig = clientRig(() => { throw new Error('SSR target seed must not issue an auxiliary GET') })
  const first = rig.mountRole()
  assert.equal(first.permisosLoaded, true); assert.equal(first.permisosError, null)
  await rig.hooks.flush()
  const value = rig.value()
  assert.equal(value.effectiveUserId, TARGET)
  assert.equal(value.isViewingAs, true); assert.equal(value.isViewingAsUser, true)
  assert.equal(value.viewingUser.id, TARGET); assert.equal(value.permisosLoaded, true)
  assert.equal(value.tienePermisosGranulares, true); assert.equal(value.permisosError, null)
  assert.deepEqual(plain(value.permisosGranulares), grants)
  assert.deepEqual(plain(value.surfacePermissions), surfaceSeeds)
  assert.equal(rig.calls.length, 0); assert.equal(rig.timers.tasks.size, 0)
  for (const surface of draxtonContract.DRAXTON_PAGE_SURFACES) {
    assert.equal(value.hasAreaAccess(surface.code, 'lectura'), true, surface.code)
    assert.equal(value.hasSurfaceAccess(surface.path), true, surface.path)
    assert.match(rig.protectedHtml(value, surface.path), /SYNTHETIC_PROTECTED_CHILD/)
  }
  for (const area of ['admin', 'admin.finanzas', 'admin.usuarios', 'admin.sistemas']) assert.equal(value.hasAreaAccess(area), false, area)
  assert.equal(value.hasSurfaceAccess('/empleado'), true, 'verified acting target exposes the authorized own portal UI')
  rig.hooks.unmount()
})
for (const [label, restricted, overrides] of [
  ['mismatched-target', true, { userId: ACTOR }],
  ['non-Draxton-acting', false, {}],
  ['missing-loaded-seed', true, { initialPermissionsLoaded: undefined, initialPermissions: undefined }],
  ['explicit-unloaded-seed', true, { initialPermissionsLoaded: false }],
] as const) {
  test(`SYNTHETIC RoleProvider cannot reuse ${label}; fetch selects effective target only`, async () => {
    const pending = deferred()
    const rig = clientRig(() => pending.promise, restricted)
    rig.mountRole({ ...baseRoleProps, ...overrides })
    assert.equal(rig.value().permisosLoaded, false); assert.equal(rig.value().isViewingAs, true)
    assert.equal(rig.calls.length, 1)
    assert.equal(rig.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET}`)
    assert.equal(rig.calls[0].init.cache, 'no-store')
    assert.equal(rig.calls[0].init.signal.aborted, false)
    assert.deepEqual(plain(rig.value().permisosGranulares), [])
    assert.doesNotMatch(rig.protectedHtml(), /SYNTHETIC_PROTECTED_CHILD/)
    rig.hooks.unmount(); assert.equal(rig.calls[0].init.signal.aborted, true)
    pending.resolve(response(200, { permisos: [], permisosArea4Vivos: true })); await microtasks()
    assert.equal(rig.hooks.postUnmountUpdates, 0); assert.equal(rig.timers.tasks.size, 0)
  })
}
test('SYNTHETIC RoleProvider local preview and return permanently invalidate initial SSR seed', async () => {
  const rig = clientRig(() => deferred().promise)
  rig.mountRole({ ...baseRoleProps, actingUser: undefined, userId: ACTOR, isArea4Owner: true })
  assert.equal(rig.value().permisosLoaded, true); assert.equal(rig.calls.length, 0)
  rig.value().setViewAsUser(target); rig.hooks.render()
  assert.equal(rig.value().effectiveUserId, TARGET); assert.equal(rig.value().permisosLoaded, false)
  assert.equal(rig.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET}`)
  rig.value().setViewAsUser(null); rig.hooks.render()
  assert.equal(rig.value().effectiveUserId, ACTOR); assert.equal(rig.value().permisosLoaded, false)
  assert.equal(rig.calls.length, 2); assert.equal(rig.calls[0].init.signal.aborted, true)
  assert.equal(rig.calls[1].input, `/api/admin/permisos?action=usuario&usuarioId=${ACTOR}`)
  rig.hooks.unmount(); assert.equal(rig.timers.tasks.size, 0)
})
test('SYNTHETIC RoleProvider acting target seed also stops reusing after a local invalidation', async () => {
  const rig = clientRig(() => deferred().promise)
  rig.mountRole({ ...baseRoleProps, isArea4Owner: true })
  assert.equal(rig.calls.length, 0)
  rig.value().setViewAsRole('VISOR'); rig.hooks.render()
  assert.equal(rig.calls.length, 1); assert.equal(rig.value().permisosLoaded, false)
  rig.value().setViewAsRole(null); rig.hooks.render()
  assert.equal(rig.value().permisosLoaded, false)
  assert.equal(rig.value().isViewingAs, true); assert.equal(rig.value().effectiveUserId, TARGET)
  assert.equal(rig.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET}`)
  rig.hooks.unmount()
})
test('SYNTHETIC RoleProvider missing effective identity is terminal idle, not loaded legacy', () => {
  const rig = clientRig(() => { throw new Error('Idle must not fetch') })
  rig.mountRole({ ...baseRoleProps, actingUser: undefined, userId: undefined, initialPermissionsLoaded: false })
  assert.equal(rig.calls.length, 0); assertDeniedTerminal(rig); rig.hooks.unmount()
})
for (const status of [401, 403, 500]) {
  test(`SYNTHETIC RoleProvider ${status} is terminal; denied body is never consumed or shown`, async () => {
    const reads = { count: 0 }
    const rig = clientRig(async () => response(status, { error: BODY_SENTINEL, permisos: grants }, reads))
    rig.mountRole({ ...baseRoleProps, initialPermissionsLoaded: false })
    await rig.hooks.flush(); assertDeniedTerminal(rig)
    assert.equal(reads.count, 0); assert.equal(rig.timers.tasks.size, 0)
    rig.hooks.unmount()
  })
}
for (const mode of ['network', 'malformed-JSON', 'missing-permisos', 'malformed-permission-row'] as const) {
  test(`SYNTHETIC RoleProvider ${mode} fails closed without legacy grant or raw error`, async () => {
    const rig = clientRig(async () => {
      if (mode === 'network') throw new Error(BODY_SENTINEL)
      if (mode === 'malformed-JSON') return { ok: true, status: 200, json: async () => { throw new SyntaxError(BODY_SENTINEL) } }
      if (mode === 'malformed-permission-row') return response(200, { permisos: [{ lectura: true, escritura: true }], error: BODY_SENTINEL })
      return response(200, { error: BODY_SENTINEL })
    })
    rig.mountRole({ ...baseRoleProps, initialPermissionsLoaded: false })
    await rig.hooks.flush(); assertDeniedTerminal(rig); assert.equal(rig.timers.tasks.size, 0)
    rig.hooks.unmount()
  })
}
for (const phase of ['fetch', 'JSON'] as const) {
  test(`SYNTHETIC RoleProvider pending ${phase}: explicit 15000ms deadline, terminal error and late promise cannot override`, async () => {
    const late = deferred()
    const rig = clientRig(() => phase === 'fetch' ? late.promise : Promise.resolve({ ok: true, status: 200, json: () => late.promise }))
    rig.mountRole({ ...baseRoleProps, initialPermissionsLoaded: false })
    await rig.hooks.flush()
    assert.equal(rig.value().permisosLoaded, false); assert.equal(rig.value().permisosError, null)
    assert.deepEqual(rig.timers.delays, [15_000])
    rig.timers.advance(14_999); await rig.hooks.flush(); assert.equal(rig.value().permisosError, null)
    rig.timers.advance(1); await rig.hooks.flush(); assertDeniedTerminal(rig)
    assert.equal(rig.calls[0].init.signal.aborted, true)
    const success = { ...validPermissionResponse(), error: LATE_SENTINEL }
    late.resolve(phase === 'fetch' ? response(200, success) : success)
    await rig.hooks.flush(); assertDeniedTerminal(rig)
    assert.equal(rig.timers.tasks.size, 0); rig.hooks.unmount()
  })
}
test('SYNTHETIC RoleProvider effect cleanup blocks old fetch/JSON from overriding a newer target', async () => {
  const oldJSON = deferred()
  const rig = clientRig(async (_input, _init) => rig.calls.length === 1
    ? { ok: true, status: 200, json: () => oldJSON.promise }
    : response(200, { permisos: [], permisosArea4Vivos: true, surfacePermissions: [] }))
  rig.mountRole({ ...baseRoleProps, initialPermissionsLoaded: false })
  await rig.hooks.flush()
  rig.hooks.update({ ...baseRoleProps, initialPermissionsLoaded: false, userId: ACTOR, actingUser: { ...target, id: ACTOR, email: 'actor100@example.test' } })
  await rig.hooks.flush()
  assert.equal(rig.calls[0].init.signal.aborted, true)
  assert.equal(rig.calls[1].input, `/api/admin/permisos?action=usuario&usuarioId=${ACTOR}`)
  assert.equal(rig.value().effectiveUserId, ACTOR); assert.equal(rig.value().permisosLoaded, true)
  oldJSON.resolve(validPermissionResponse())
  await rig.hooks.flush()
  assert.deepEqual(plain(rig.value().permisosGranulares), [])
  assert.deepEqual(plain(rig.value().surfacePermissions), [])
  assert.equal(rig.value().hasAreaAccess(grants[0].codigo), false)
  rig.hooks.unmount(); assert.equal(rig.timers.tasks.size, 0)
})
test('SYNTHETIC real ProtectedRoute renders terminal permission error without children even if an obsolete snapshot says loaded', () => {
  const rig = clientRig(() => { throw new Error('No transport expected') })
  rig.mountRole()
  const html = rig.protectedHtml({ ...rig.value(), permisosLoaded: true, permisosError: ERROR_TEXT })
  assert.match(html, /role="alert"/); assert.match(html, /Volver a cargar/)
  assert.doesNotMatch(html, /SYNTHETIC_PROTECTED_CHILD|animate-spin/)
  rig.hooks.unmount()
})

const validBodies: Record<string, any> = {
  [ENDPOINTS[0]]: { operational: true, planificaciones: [{ id: 'synthetic-plan', titulo: 'Plan sintético', descripcion: null, prioridad: 'normal', estado: 'pendiente', fechaPropuesta: null, servidoresAfectados: null, plantasAfectadas: null, solicitadoPor: null, notas: null }] },
  [ENDPOINTS[1]]: { operational: true, config: { id: 'synthetic-config', contratoId: 'synthetic-contract' }, tecnicos: [{ id: 'synthetic-tech', nombre: 'Técnico sintético' }], asignaciones: [], incidencias: [] },
  [ENDPOINTS[2]]: { operational: true, nodos: [{ id: 'synthetic-node', nombre: 'Nodo sintético', rol: 'Consulta', departamento: null, especialidad: null, tipoEntidad: '', empresa: null, ubicacion: '', esColaborador: false, reportaAId: null, orden: 0 }] },
  [ENDPOINTS[3]]: { operational: true, asignaciones: [{ id: 'synthetic-personal', contratoDraxtonId: 'synthetic-contract', empleadoId: 'synthetic-person', empleado: { id: 'synthetic-person', nombreCompleto: 'Personal sintético', categoria: null, departamento: null, estado: null }, contrato: { id: 'synthetic-contract', titulo: 'Servicio sintético', tipo: 'RECURSO' }, porcentajeDedicacion: 100, nivelTecnico: null, rol: null, funciones: null, fechaInicio: null, fechaFin: null, activo: true, notas: null, tareas: [] }] },
}
function assertGenericFailure(outcome: ReturnType<typeof observe>, pattern: RegExp) {
  assert.equal(outcome.state, 'rejected', 'deadline/failure must settle, even if transport ignores abort')
  assert.ok(outcome.error instanceof Error, 'VM must preserve native Error identity')
  assert.match(outcome.error.message, pattern)
  assert.doesNotMatch(outcome.error.message, /SYNTHETIC_PRIVATE_BODY_SENTINEL|SYNTHETIC_LATE_DATA_SENTINEL|salary|costeHora|importeMensual/)
}
for (const endpoint of ENDPOINTS) {
  test(`SYNTHETIC real shared helper ${endpoint}: 200 operational GET exact path and private controller`, async () => {
    const rig = clientRig(async () => response(200, validBodies[endpoint]))
    const caller = new AbortController()
    const helper = rig.actual('components/admin/DraxtonGuardiasOperational.tsx')
    const outcome = observe(helper.requestOperational(endpoint, undefined, caller.signal))
    await microtasks()
    assert.equal(outcome.state, 'fulfilled'); assert.deepEqual(plain(outcome.value), validBodies[endpoint])
    assert.equal(rig.calls.length, 1); assert.equal(rig.calls[0].input, endpoint)
    assert.equal(rig.calls[0].init.cache, 'no-store'); assert.equal(rig.calls[0].init.body, undefined)
    assert.equal(rig.calls[0].init.method, undefined); assert.notEqual(rig.calls[0].init.signal, caller.signal)
    assert.equal(caller.signal.aborted, false); assert.equal(rig.calls[0].init.signal.aborted, true)
    assert.deepEqual(rig.timers.delays, [15_000]); assert.equal(rig.timers.tasks.size, 0)
  })
  for (const status of [401, 403, 500]) {
    test(`SYNTHETIC real shared helper ${endpoint}: ${status} status BEFORE body`, async () => {
      const reads = { count: 0 }
      const rig = clientRig(async () => response(status, { error: BODY_SENTINEL, costeHora: BODY_SENTINEL }, reads))
      const caller = new AbortController()
      const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(endpoint, undefined, caller.signal))
      await microtasks()
      assertGenericFailure(outcome, /No se pudo autorizar|No se pudo completar/)
      assert.equal(reads.count, 0); assert.equal(caller.signal.aborted, false)
      assert.equal(rig.timers.tasks.size, 0)
    })
  }
  for (const phase of ['fetch', 'JSON'] as const) {
    test(`SYNTHETIC real shared helper ${endpoint}: pending 200 ${phase}, 15000ms timeout without aborting external signal or accepting late data`, async () => {
      const late = deferred()
      // Deliberately ignores the native internal AbortSignal in both phases.
      const rig = clientRig(() => phase === 'fetch' ? late.promise : Promise.resolve({ ok: true, status: 200, json: () => late.promise }))
      const caller = new AbortController()
      const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(endpoint, undefined, caller.signal))
      await microtasks(); assert.equal(outcome.state, 'pending')
      rig.timers.advance(14_999); await microtasks(); assert.equal(outcome.state, 'pending')
      rig.timers.advance(1); await microtasks()
      assertGenericFailure(outcome, /no respondió a tiempo/)
      assert.equal(caller.signal.aborted, false); assert.equal(rig.calls[0].init.signal.aborted, true)
      const terminalError = outcome.error
      late.resolve(phase === 'fetch' ? response(200, validBodies[endpoint]) : validBodies[endpoint])
      await microtasks()
      assert.equal(outcome.state, 'rejected'); assert.equal(outcome.error, terminalError); assert.equal(outcome.value, undefined)
      assert.equal(rig.timers.tasks.size, 0)
    })
  }
  test(`SYNTHETIC real shared helper ${endpoint}: already aborted caller makes zero fetches`, async () => {
    const rig = clientRig(() => { throw new Error('Already aborted caller must not fetch') })
    const caller = new AbortController(); caller.abort()
    const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(endpoint, undefined, caller.signal))
    await microtasks(); assertGenericFailure(outcome, /cancelado/)
    assert.equal(rig.calls.length, 0); assert.equal(rig.timers.tasks.size, 0)
  })
}
for (const phase of ['fetch', 'JSON'] as const) {
  test(`SYNTHETIC helper caller abort during ${phase} settles despite ignored transport abort`, async () => {
    const late = deferred()
    const rig = clientRig(() => phase === 'fetch' ? late.promise : Promise.resolve({ ok: true, status: 200, json: () => late.promise }))
    const caller = new AbortController()
    const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(ENDPOINTS[0], undefined, caller.signal))
    await microtasks(); caller.abort(); await microtasks()
    assertGenericFailure(outcome, /cancelado/); assert.equal(rig.calls[0].init.signal.aborted, true)
    const error = outcome.error
    late.resolve(phase === 'fetch' ? response(200, validBodies[ENDPOINTS[0]]) : validBodies[ENDPOINTS[0]])
    await microtasks(); assert.equal(outcome.error, error); assert.equal(outcome.value, undefined)
    assert.equal(rig.timers.tasks.size, 0)
  })
}
for (const mode of ['network', 'malformed-JSON', 'null-JSON', 'array-JSON', 'success-false'] as const) {
  test(`SYNTHETIC shared helper ${mode} has only generic terminal errors`, async () => {
    const rig = clientRig(async () => {
      if (mode === 'network') throw new Error(BODY_SENTINEL)
      if (mode === 'malformed-JSON') return { ok: true, status: 200, json: async () => { throw new SyntaxError(BODY_SENTINEL) } }
      return response(200, mode === 'null-JSON' ? null : mode === 'array-JSON' ? [] : { operational: true, success: false, error: BODY_SENTINEL })
    })
    const caller = new AbortController()
    const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(ENDPOINTS[0], undefined, caller.signal))
    await microtasks(); assertGenericFailure(outcome, /No se pudo conectar|formato esperado|no ha confirmado/)
    assert.equal(caller.signal.aborted, false); assert.equal(rig.timers.tasks.size, 0)
  })
}
for (const field of ['costeHora', 'importeMensual', 'tarifa', 'precioFacturacion', 'salary', 'nominas', 'payroll', 'saldo', 'balance', 'factura', 'horasDedicadas', 'factor_conversion', 'baseCotizacion']) {
  test(`SYNTHETIC shared helper blocks raw nested financial field ${field} before any data return`, async () => {
    const rig = clientRig(async () => response(200, { ...validBodies[ENDPOINTS[0]], nested: [{ [field]: BODY_SENTINEL }] }))
    const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(ENDPOINTS[0]))
    await microtasks(); assertGenericFailure(outcome, /información no permitida/)
    assert.equal(outcome.value, undefined); assert.equal(rig.timers.tasks.size, 0)
  })
}
test('SYNTHETIC helper preserves exact native POST body and requires affirmative operational success', async () => {
  const payload = { action: 'crearPlanificacion', titulo: 'Plan sintético' }
  for (const body of [{ operational: true, success: true }, { operational: true }, { success: true }, { operational: false, success: true }]) {
    const rig = clientRig(async () => response(200, body))
    const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(ENDPOINTS[0], payload))
    await microtasks()
    assert.equal(rig.calls[0].input, ENDPOINTS[0]); assert.equal(rig.calls[0].init.method, 'POST')
    assert.deepEqual(JSON.parse(rig.calls[0].init.body), payload)
    assert.equal(rig.calls[0].init.headers['Content-Type'], 'application/json')
    if (body.operational === true && body.success === true) assert.equal(outcome.state, 'fulfilled')
    else assertGenericFailure(outcome, /no ha confirmado/)
    assert.equal(rig.timers.tasks.size, 0)
  }
})

// Real restricted wrappers AND real underlying operational render/effects. The
// legacy branches are loaded but never called; no out-of-scope legacy coverage.
const PAGE_CASES = [
  { page: 'app/admin/clientes/ggcc/draxton/actualizaciones/page.tsx', endpoint: ENDPOINTS[0], loaded: 'Plan sintético', loading: /Cargando actualizaciones/, write: /Nueva planificación|Editar planificación|Guardar planificación/ },
  { page: 'app/admin/clientes/ggcc/draxton/contrato-guardias/page.tsx', endpoint: ENDPOINTS[1], loaded: 'Asignaciones semanales', loading: /Cargando guardias/, write: /Asignar semana|Nueva incidencia|Editar incidencia|Guardar incidencia|Guardar asignación/ },
  { page: 'app/admin/clientes/ggcc/draxton/organigrama/page.tsx', endpoint: ENDPOINTS[2], loaded: 'Nodo sintético', loading: /Cargando…/, write: null },
  { page: 'app/admin/clientes/ggcc/draxton/personal/page.tsx', endpoint: ENDPOINTS[3], loaded: 'Personal sintético', loading: /Cargando…/, write: null },
] as const
function walk(node: any, predicate: (node: any) => boolean): any[] {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(child => walk(child, predicate))
  return [...(predicate(node) ? [node] : []), ...walk(node.props?.children, predicate)]
}
function text(node: any): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text(node.props?.children)
}
function assertPageNoWrite(rig: ReturnType<typeof clientRig>, spec: typeof PAGE_CASES[number], requireControl: boolean) {
  const writes = walk(rig.hooks.tree, node => node.type === 'button' && Boolean(spec.write?.test(text(node))))
  if (requireControl && spec.write) assert.ok(writes.length > 0, 'Real write controls must be found, not a vacuous disabled assertion')
  for (const button of writes) assert.equal(button.props.disabled, true, text(button))
  if (!spec.write) {
    assert.equal(walk(rig.hooks.tree, node => node.type === 'form').length, 0)
    assert.equal(walk(rig.hooks.tree, node => node.type === 'button' && /Guardar|Crear|Editar|Eliminar|Añadir/.test(text(node))).length, 0)
  }
  assert.ok(rig.calls.every(call => call.init.method !== 'POST'))
}
for (const spec of PAGE_CASES) {
  test(`SYNTHETIC actual operational page ${spec.endpoint}: final loaded render and acting writes disabled`, async () => {
    const rig = clientRig(async () => response(200, validBodies[spec.endpoint]))
    rig.setPageRole(true)
    rig.hooks.mount(rig.actual(spec.page).default)
    assert.match(rig.hooks.html(), spec.loading)
    await rig.hooks.flush()
    const html = rig.hooks.html()
    assert.match(html, new RegExp(spec.loaded)); assert.doesNotMatch(html, spec.loading)
    assert.doesNotMatch(html, /role="alert"|SYNTHETIC_PRIVATE_BODY_SENTINEL/)
    assert.equal(rig.calls.length, 1); assert.equal(rig.calls[0].input, spec.endpoint)
    assertPageNoWrite(rig, spec, true)
    assert.equal(rig.timers.tasks.size, 0); rig.hooks.unmount()
  })
  for (const mode of ['403', 'network', 'malformed-JSON', 'pending-fetch', 'pending-JSON', 'financial'] as const) {
    test(`SYNTHETIC actual operational page ${spec.endpoint}: ${mode} exits loading, shows generic error, no writes or late data`, async () => {
      const late = deferred(), reads = { count: 0 }
      const rig = clientRig(async () => {
        if (mode === '403') return response(403, { error: BODY_SENTINEL }, reads)
        if (mode === 'network') throw new Error(BODY_SENTINEL)
        if (mode === 'malformed-JSON') return { ok: true, status: 200, json: async () => { throw new SyntaxError(BODY_SENTINEL) } }
        if (mode === 'pending-fetch') return late.promise
        if (mode === 'pending-JSON') return { ok: true, status: 200, json: () => late.promise }
        return response(200, { ...validBodies[spec.endpoint], nested: { importeMensual: BODY_SENTINEL } })
      })
      // A native authenticated non-acting user still cannot write on load failure.
      rig.setPageRole(false)
      rig.hooks.mount(rig.actual(spec.page).default)
      await rig.hooks.flush()
      if (mode === 'pending-fetch' || mode === 'pending-JSON') {
        assert.match(rig.hooks.html(), spec.loading)
        rig.timers.advance(14_999); await rig.hooks.flush(); assert.match(rig.hooks.html(), spec.loading)
        rig.timers.advance(1); await rig.hooks.flush()
      }
      const html = rig.hooks.html()
      assert.match(html, /role="alert"/); assert.doesNotMatch(html, spec.loading)
      assert.doesNotMatch(html, /SYNTHETIC_PRIVATE_BODY_SENTINEL|SYNTHETIC_LATE_DATA_SENTINEL/)
      assert.doesNotMatch(html, new RegExp(spec.loaded)); assertPageNoWrite(rig, spec, false)
      assert.equal(rig.calls.length, 1); assert.equal(rig.calls[0].input, spec.endpoint)
      if (mode === '403') assert.equal(reads.count, 0)
      if (mode === 'pending-fetch' || mode === 'pending-JSON') {
        const lateBody = plain(validBodies[spec.endpoint])
        lateBody.late = LATE_SENTINEL
        late.resolve(mode === 'pending-fetch' ? response(200, lateBody) : lateBody)
        await rig.hooks.flush()
        assert.equal(rig.hooks.html(), html, 'Late success must not erase terminal error or revive data')
      }
      assert.equal(rig.timers.tasks.size, 0)
      // Simulate retry click where the real page renders it: not disabled forever.
      const retry = walk(rig.hooks.tree, node => node.type === 'button' && /Volver a cargar/.test(text(node)))
      for (const button of retry) assert.equal(button.props.disabled, false)
      rig.hooks.unmount()
    })
  }
  test(`SYNTHETIC actual operational page ${spec.endpoint}: unmount cleanup blocks late JSON state updates`, async () => {
    const lateJSON = deferred()
    const rig = clientRig(async () => ({ ok: true, status: 200, json: () => lateJSON.promise }))
    rig.setPageRole(true); rig.hooks.mount(rig.actual(spec.page).default)
    await rig.hooks.flush(); assert.equal(rig.calls.length, 1)
    rig.hooks.unmount(); assert.equal(rig.calls[0].init.signal.aborted, true)
    lateJSON.resolve(validBodies[spec.endpoint]); await microtasks()
    assert.equal(rig.hooks.postUnmountUpdates, 0); assert.equal(rig.timers.tasks.size, 0)
  })
}


// B1: exercise the REAL RoleProvider parser, never a second validator. Every
// malformed fixture begins with a fully valid response and changes one field.
function validPermissionResponse(adopted = true) {
  return {
    permisosArea4Vivos: adopted,
    permisos: grants.map((grant, index) => ({ areaId: `synthetic-area-${index}`, area: { codigo: grant.codigo },
      lectura: grant.lectura, escritura: grant.escritura, confirmar: grant.confirmar, exportar: grant.exportar })),
    surfacePermissions: surfaceSeeds.map(surface => ({ ...surface })),
  }
}
const malformedPermissionCases: Array<{ name: string; make: () => any }> = []
function malformed(name: string, mutate: (value: any) => void) {
  malformedPermissionCases.push({ name, make: () => { const value = validPermissionResponse(); mutate(value); return value } })
}
malformedPermissionCases.push(
  { name: 'root-null', make: () => null },
  { name: 'root-array', make: () => [] },
  { name: 'root-string', make: () => BODY_SENTINEL },
)
malformed('missing-permisos', value => { delete value.permisos })
malformed('permisos-object-not-array', value => { value.permisos = {} })
malformed('permisos-string-not-array', value => { value.permisos = BODY_SENTINEL })
for (const [name, marker] of [['marker-null', null], ['marker-string-true', 'true'], ['marker-string-false', 'false'], ['marker-number-one', 1], ['marker-number-zero', 0]] as const) {
  malformed(name, value => { value.permisosArea4Vivos = marker })
}
malformed('missing-adoption-marker', value => { delete value.permisosArea4Vivos })
malformed('permission-null', value => { value.permisos[0] = null })
malformed('permission-array', value => { value.permisos[0] = [] })
malformed('missing-areaId', value => { delete value.permisos[0].areaId })
malformed('numeric-areaId', value => { value.permisos[0].areaId = TARGET })
malformed('missing-area', value => { delete value.permisos[0].area })
malformed('null-area', value => { value.permisos[0].area = null })
malformed('array-area', value => { value.permisos[0].area = [] })
malformed('missing-codigo', value => { delete value.permisos[0].area.codigo })
malformed('empty-codigo', value => { value.permisos[0].area.codigo = '' })
malformed('blank-codigo', value => { value.permisos[0].area.codigo = '   ' })
malformed('numeric-codigo', value => { value.permisos[0].area.codigo = TARGET })
for (const flag of ['lectura', 'escritura', 'confirmar', 'exportar']) {
  malformed(`missing-${flag}`, value => { delete value.permisos[0][flag] })
  malformed(`string-${flag}`, value => { value.permisos[0][flag] = 'true' })
  malformed(`numeric-${flag}`, value => { value.permisos[0][flag] = 1 })
}
malformed('missing-surfacePermissions', value => { delete value.surfacePermissions })
malformed('null-surfacePermissions', value => { value.surfacePermissions = null })
malformed('object-surfacePermissions', value => { value.surfacePermissions = {} })
malformed('null-surface', value => { value.surfacePermissions[0] = null })
malformed('array-surface', value => { value.surfacePermissions[0] = [] })
for (const field of ['id', 'descriptor', 'actions']) {
  malformed(`missing-surface-${field}`, value => { delete value.surfacePermissions[0][field] })
  malformed(`numeric-surface-${field}`, value => { value.surfacePermissions[0][field] = TARGET })
}
for (const fixture of malformedPermissionCases) {
  test(`SYNTHETIC B1 real RoleProvider 200 ${fixture.name}: validate complete JSON BEFORE adoption/loading setters`, async () => {
    const rig = clientRig(async () => response(200, fixture.make()))
    rig.mountRole({ ...baseRoleProps, initialPermissionsLoaded: false, permissionsAdopted: false })
    // Initial effect legitimately clears state; only asynchronous parser updates follow.
    rig.hooks.updates.length = 0
    await rig.hooks.flush()
    assertDeniedTerminal(rig)
    assert.equal(rig.value().tienePermisosGranulares, false)
    assert.equal(rig.hooks.updates.filter(update => update.value === true).length, 0,
      'Invalid JSON must not transiently set adopted or loaded true before a later catch')
    assert.equal(rig.calls.length, 1)
    assert.equal(rig.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET}`)
    assert.equal(rig.timers.tasks.size, 0); rig.hooks.unmount()
  })
}
for (const adopted of [false, true]) {
  test(`SYNTHETIC B1 real RoleProvider exact boolean marker ${adopted}: valid API data loads without coercing marker`, async () => {
    const data = validPermissionResponse(adopted)
    const rig = clientRig(async () => response(200, data))
    rig.mountRole({ ...baseRoleProps, initialPermissionsLoaded: false, permissionsAdopted: !adopted })
    await rig.hooks.flush()
    assert.equal(rig.value().permisosLoaded, true); assert.equal(rig.value().permisosError, null)
    assert.deepEqual(plain(rig.value().permisosGranulares), data.permisos.map(({ area, ...row }) => ({ ...row, codigo: area.codigo })))
    assert.deepEqual(plain(rig.value().surfacePermissions), data.surfacePermissions)
    assert.equal(rig.calls.length, 1); assert.equal(rig.timers.tasks.size, 0)
    rig.hooks.unmount()
  })
}
for (const adopted of [false, true]) {
  test(`SYNTHETIC B1 exact boolean ${adopted} with empty legacy grants: existing legacy policy is preserved, not defaulted`, async () => {
    const rig = clientRig(async () => response(200, { permisosArea4Vivos: adopted, permisos: [], surfacePermissions: [] }), false)
    rig.mountRole({ ...baseRoleProps, actingUser: undefined, userId: ACTOR, initialPermissionsLoaded: false, permissionsAdopted: !adopted })
    await rig.hooks.flush()
    const value = rig.value()
    assert.equal(value.permisosLoaded, true); assert.equal(value.permisosError, null)
    assert.equal(value.tienePermisosGranulares, adopted)
    assert.deepEqual(plain(value.permisosGranulares), []); assert.deepEqual(plain(value.surfacePermissions), [])
    assert.equal(value.hasAccess('clientes'), !adopted)
    assert.equal(value.hasAreaAccess('admin.clientes', 'lectura'), !adopted)
    const html = rig.protectedHtml(value, '/admin/clientes')
    if (adopted) assert.doesNotMatch(html, /SYNTHETIC_PROTECTED_CHILD/)
    else assert.match(html, /SYNTHETIC_PROTECTED_CHILD/)
    assert.equal(value.hasAreaAccess('admin.usuarios'), false)
    assert.equal(rig.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${ACTOR}`)
    rig.hooks.unmount()
  })
}

// Organigrama proposal: same real page, shared requestOperational and JSON mocks.
// Existing assertions above are unchanged; pure child components are expanded here
// so handler/hierarchy checks inspect actual boxes rather than opaque JSX wrappers.
const ORGANIGRAMA_PAGE = 'app/admin/clientes/ggcc/draxton/organigrama/page.tsx'
function orgNode(id: string, patch: Record<string, unknown> = {}) {
  return { ...validBodies[ENDPOINTS[2]].nodos[0], id, nombre: `Nodo ${id}`, ...patch }
}
function orgPayload(nodos: unknown[]) { return { operational: true, nodos } }
function expandOrganigramaElements(node: any): any {
  if (Array.isArray(node)) return node.map(expandOrganigramaElements)
  if (!React.isValidElement(node)) return node
  const element = node as any
  if (typeof element.type === 'function') return expandOrganigramaElements(element.type(element.props))
  return React.cloneElement(element, undefined, expandOrganigramaElements(element.props.children))
}
function elementChildren(node: any): any[] {
  return React.Children.toArray(node.props?.children).filter(React.isValidElement)
}
function orgLabel(li: any): string {
  return text(elementChildren(elementChildren(li)[0])[0])
}
function orgChildren(li: any): any[] {
  const ul = elementChildren(li).find(node => node.type === 'ul' && node.props.className === 'org-ul')
  return ul ? elementChildren(ul) : []
}
async function mountOrg(body: unknown, acting: boolean) {
  const reads = { count: 0 }
  const rig = clientRig(async () => response(200, body, reads))
  rig.setPageRole(acting)
  rig.hooks.mount(rig.actual(ORGANIGRAMA_PAGE).default)
  assert.match(rig.hooks.html(), /Cargando…/)
  await rig.hooks.flush()
  return { rig, reads, expanded: expandOrganigramaElements(rig.hooks.tree) }
}
function assertOrgReadOnly(rig: ReturnType<typeof clientRig>, expanded: any) {
  assert.equal(rig.calls.length, 1)
  assert.equal(rig.calls[0].input, ENDPOINTS[2])
  assert.equal(rig.calls[0].init.method, undefined, 'Native GET is implicit in the unchanged shared helper')
  assert.equal(rig.calls[0].init.body, undefined)
  assert.equal(rig.calls[0].init.headers, undefined)
  assert.equal(rig.calls[0].init.cache, 'no-store')
  assert.deepEqual(rig.timers.delays, [15_000])
  assert.equal(rig.timers.tasks.size, 0)
  assert.equal(walk(expanded, node => ['button', 'form', 'input', 'select', 'textarea', 'a'].includes(node.type)).length, 0)
  assert.equal(walk(expanded, node => Object.keys(node.props || {}).some(key => /^on[A-Z]/.test(key))).length, 0)
  assert.equal(walk(expanded, node => node.props?.tabIndex !== undefined || node.props?.role === 'button').length, 0)
  assert.doesNotMatch(renderToStaticMarkup(expanded), /cursor-pointer|hover:shadow-md|\/imprimir|Añadir persona|Directorio completo/)
}
test('SYNTHETIC organigrama real hierarchy, stable legacy order, collaborators and identical acting/native readonly markup', async () => {
  const body = orgPayload([
    orgNode('R2', { orden: 20 }),
    orgNode('B', { reportaAId: 'R1', orden: 0 }),
    orgNode('G', { reportaAId: 'A', orden: 0 }),
    orgNode('R1', { orden: 10 }),
    orgNode('D', { reportaAId: 'R1', orden: -1 }),
    orgNode('A', { reportaAId: 'R1', orden: 0 }),
    orgNode('C1', { esColaborador: true, reportaAId: 'R1', empresa: '__proto__', especialidad: 'Redes sintéticas' }),
    orgNode('C2', { esColaborador: true, empresa: 'constructor' }),
  ])
  let firstHtml: string | undefined
  for (const acting of [true, false]) {
    const { rig, reads, expanded } = await mountOrg(body, acting)
    const trees = walk(expanded, node => node.props?.className?.split(/\s+/).includes('org-tree'))
    assert.equal(trees.length, 1)
    assert.ok(trees[0].props.className.split(/\s+/).includes('min-w-max'))
    assert.ok(trees[0].props.className.split(/\s+/).includes('md:min-w-[900px]'))
    assert.equal(trees[0].props.style, undefined)
    assert.ok(walk(expanded, node => node.type === 'div' && node.props.className === 'bg-white rounded-xl border p-8 overflow-x-auto').length === 1)
    const roots = elementChildren(elementChildren(trees[0])[0])
    assert.deepEqual(roots.map(orgLabel), ['Nodo R2', 'Nodo R1'], 'Roots retain received order exactly like legacy')
    assert.deepEqual(orgChildren(roots[0]).map(orgLabel), [])
    const children = orgChildren(roots[1])
    assert.deepEqual(children.map(orgLabel), ['Nodo D', 'Nodo B', 'Nodo A'], 'Negative/zero order and stable ties; no local name sort')
    assert.deepEqual(orgChildren(children[2]).map(orgLabel), ['Nodo G'])
    assert.equal(walk(trees[0], node => node.type === 'li' && node.props.className === 'org-li').length, 6)
    assert.doesNotMatch(text(trees[0]), /Nodo C1|Nodo C2/)
    assert.match(text(expanded), /Colaboradores Externos/)
    assert.match(text(expanded), /__proto__|constructor/)
    const groups = walk(expanded, node => node.type === 'div' && node.props.className === 'border rounded-lg p-3 bg-purple-50')
    assert.equal(groups.length, 2)
    assert.match(text(groups[0]), /__proto__.*Nodo C1.*Redes sintéticas/)
    assert.match(text(groups[1]), /constructor.*Nodo C2/)
    assert.doesNotMatch(rig.hooks.html(), /role="alert"|Cargando…/)
    assert.equal(reads.count, 1)
    assertOrgReadOnly(rig, expanded)
    const html = rig.hooks.html()
    if (firstHtml === undefined) firstHtml = html
    else assert.equal(html, firstHtml)
    rig.hooks.unmount()
  }
})
test('SYNTHETIC organigrama preserves opaque ids/parents, empty/null texts and no invented nonempty or text-length constraints', async () => {
  const longText = 'T'.repeat(2101)
  const body = orgPayload([
    orgNode('', { nombre: '', rol: null, ubicacion: null, tipoEntidad: null, departamento: '' }),
    orgNode(' x ', { reportaAId: '', nombre: longText, rol: '', ubicacion: '', empresa: '', especialidad: longText, orden: -2147483648 }),
    orgNode('__proto__', { reportaAId: ' x ', orden: 2147483647 }),
  ])
  const { rig, expanded } = await mountOrg(body, false)
  assert.doesNotMatch(rig.hooks.html(), /role="alert"/)
  const state = rig.hooks.slots[0]
  assert.deepEqual(plain(state.raices.map((row: any) => row.id)), [''])
  const child = state.hijos.get('')[0]
  assert.equal(child.id, ' x '); assert.equal(child.reportaAId, '')
  assert.equal(child.nombre, longText); assert.equal(child.rol, ''); assert.equal(child.ubicacion, '')
  assert.equal(child.empresa, ''); assert.equal(child.especialidad, longText)
  assert.equal(child.orden, -2147483648)
  assert.equal(state.raices[0].rol, null); assert.equal(state.raices[0].ubicacion, null)
  assert.equal(state.raices[0].tipoEntidad, null); assert.equal(state.raices[0].departamento, '')
  assert.equal(state.hijos.get(' x ')[0].id, '__proto__')
  assert.equal(state.hijos.get(' x ')[0].orden, 2147483647)
  assert.deepEqual(Object.keys(child).sort(), ['id', 'nombre', 'rol', 'tipoEntidad', 'empresa', 'ubicacion', 'departamento', 'esColaborador', 'especialidad', 'reportaAId', 'orden'].sort())
  assert.match(rig.hooks.html(), new RegExp(longText))
  assertOrgReadOnly(rig, expanded); rig.hooks.unmount()
})
test('SYNTHETIC organigrama never infers a parent or deduplicates by name, role or company', async () => {
  const body = orgPayload([orgNode('R2', { nombre: 'Mismo nombre', orden: 0 }), orgNode('R1', { nombre: 'Mismo nombre', orden: 0 })])
  const { rig, expanded } = await mountOrg(body, true)
  const tree = walk(expanded, node => node.props?.className?.split(/\s+/).includes('org-tree'))[0]
  const roots = elementChildren(elementChildren(tree)[0])
  assert.equal(roots.length, 2)
  assert.deepEqual(roots.map(orgLabel), ['Mismo nombre', 'Mismo nombre'])
  assert.deepEqual(roots.map(li => orgChildren(li).length), [0, 0])
  assertOrgReadOnly(rig, expanded); rig.hooks.unmount()
})
test('SYNTHETIC organigrama no arbitrary 500-node cap and no partial slicing', async () => {
  const body = orgPayload(Array.from({ length: 501 }, (_, index) => orgNode(`R${index}`, { orden: index })))
  const { rig, expanded } = await mountOrg(body, false)
  assert.doesNotMatch(rig.hooks.html(), /role="alert"/)
  const tree = walk(expanded, node => node.props?.className?.split(/\s+/).includes('org-tree'))[0]
  assert.equal(walk(tree, node => node.type === 'li' && node.props.className === 'org-li').length, 501)
  assert.equal(rig.hooks.slots[0].raices.length, 501)
  assertOrgReadOnly(rig, expanded); rig.hooks.unmount()
})
for (const body of [orgPayload([]), orgPayload([orgNode('C', { esColaborador: true, empresa: null, especialidad: '' })])]) {
  test(`SYNTHETIC organigrama empty hierarchy with ${body.nodos.length} collaborator rows has no invented roots`, async () => {
    const { rig, expanded } = await mountOrg(body, false)
    assert.match(rig.hooks.html(), /No hay nodos jerárquicos disponibles\./)
    assert.doesNotMatch(rig.hooks.html(), /role="alert"|Cargando…/)
    assert.equal(walk(expanded, node => node.props?.className?.split(/\s+/).includes('org-tree')).length, 0)
    if (body.nodos.length) { assert.match(text(expanded), /Sin empresa/); assert.match(text(expanded), /Nodo C/) }
    assertOrgReadOnly(rig, expanded); rig.hooks.unmount()
  })
}
const invalidOrgCases: Array<{ name: string; body: unknown }> = [
  { name: 'orphan-with-valid-root', body: orgPayload([orgNode('R'), orgNode('O', { reportaAId: 'MISSING' })]) },
  { name: 'opaque-parent-not-trimmed', body: orgPayload([orgNode('R'), orgNode('O', { reportaAId: ' R ' })]) },
  { name: 'organizational-parent-is-collaborator', body: orgPayload([orgNode('R'), orgNode('C', { esColaborador: true }), orgNode('O', { reportaAId: 'C' })]) },
  { name: 'self-cycle-with-valid-root', body: orgPayload([orgNode('R'), orgNode('A', { reportaAId: 'A' })]) },
  { name: 'disconnected-cycle-with-valid-root', body: orgPayload([orgNode('R'), orgNode('A', { reportaAId: 'B' }), orgNode('B', { reportaAId: 'A' })]) },
  { name: 'descendant-of-cycle-with-valid-root', body: orgPayload([orgNode('R'), orgNode('A', { reportaAId: 'B' }), orgNode('B', { reportaAId: 'C' }), orgNode('C', { reportaAId: 'B' })]) },
  { name: 'collaborator-orphan', body: orgPayload([orgNode('R'), orgNode('C', { esColaborador: true, reportaAId: 'MISSING' })]) },
  { name: 'collaborator-self-cycle', body: orgPayload([orgNode('R'), orgNode('C', { esColaborador: true, reportaAId: 'C' })]) },
  { name: 'duplicate-id', body: orgPayload([orgNode('R'), orgNode('R')]) },
  { name: 'duplicate-across-collaborator-and-org', body: orgPayload([orgNode('R'), orgNode('R', { esColaborador: true })]) },
  { name: 'operational-false', body: { operational: false, nodos: [orgNode('R')] } },
  { name: 'operational-string', body: { operational: 'true', nodos: [orgNode('R')] } },
  { name: 'missing-marker', body: { nodos: [orgNode('R')] } },
  { name: 'nodos-object', body: { operational: true, nodos: {} } },
  { name: 'nodos-null', body: { operational: true, nodos: null } },
  { name: 'row-null', body: orgPayload([orgNode('R'), null]) },
  { name: 'row-array', body: orgPayload([orgNode('R'), []]) },
  { name: 'root-null', body: null },
  { name: 'root-array', body: [] },
  { name: 'root-string', body: BODY_SENTINEL },
]
for (const field of ['id', 'reportaAId', 'orden', 'esColaborador', 'rol', 'ubicacion']) {
  const row = orgNode('O'); delete row[field]
  invalidOrgCases.push({ name: `missing-${field}`, body: orgPayload([orgNode('R'), row]) })
}
for (const [field, values] of [
  ['id', [null, 1, {}]],
  ['reportaAId', [undefined, 0, {}]],
  ['orden', [undefined, null, '1', 1.5, NaN, Infinity, 2147483648, -2147483649]],
  ['esColaborador', [undefined, null, 'false', 0]],
  ['rol', [1, {}]],
  ['ubicacion', [1, {}]],
] as const) {
  for (const [index, value] of values.entries()) {
    invalidOrgCases.push({ name: `invalid-${field}-${index}`, body: orgPayload([orgNode('R'), orgNode('O', { [field]: value })]) })
  }
}
for (const field of ['email', 'telefono', 'notas', 'salary', 'costeHora', 'depth']) {
  invalidOrgCases.push({ name: `extra-row-${field}`, body: orgPayload([orgNode('R'), orgNode('O', { [field]: BODY_SENTINEL })]) })
}
for (const field of ['debug', 'nested']) {
  invalidOrgCases.push({ name: `extra-envelope-${field}`, body: { ...orgPayload([orgNode('R')]), [field]: { value: BODY_SENTINEL } } })
}
for (const fixture of invalidOrgCases) {
  test(`SYNTHETIC organigrama ${fixture.name}: total generic failure, no truncation, fabricated root or data adoption`, async () => {
    for (const acting of [true, false]) {
      const { rig, reads, expanded } = await mountOrg(fixture.body, acting)
      const html = rig.hooks.html()
      assert.match(html, /role="alert"/)
      assert.match(html, /No se pudo consultar la información\./)
      assert.doesNotMatch(html, /Cargando…|Nodo R|Nodo O|Nodo A|Nodo B|Nodo C|SYNTHETIC_PRIVATE_BODY_SENTINEL|salary|costeHora/)
      assert.equal(walk(expanded, node => node.props?.className?.split(/\s+/).includes('org-tree')).length, 0)
      assert.equal(rig.hooks.slots[0], null)
      assert.equal(rig.hooks.updates.filter(update => update.index === 0 && update.value !== null).length, 0,
        'No tree state may be adopted before complete validation')
      assert.equal(reads.count, 1)
      assertOrgReadOnly(rig, expanded); rig.hooks.unmount()
    }
  })
}
for (const status of [401, 403, 500]) {
  test(`SYNTHETIC organigrama ${status}: unchanged JSON transport rejects before consuming denied body, without legacy fallback`, async () => {
    const reads = { count: 0 }
    const rig = clientRig(async () => response(status, { error: BODY_SENTINEL }, reads))
    rig.setPageRole(false); rig.hooks.mount(rig.actual(ORGANIGRAMA_PAGE).default)
    await rig.hooks.flush()
    assert.match(rig.hooks.html(), /role="alert"/)
    assert.doesNotMatch(rig.hooks.html(), /Cargando…|SYNTHETIC_PRIVATE_BODY_SENTINEL/)
    assert.equal(reads.count, 0)
    assertOrgReadOnly(rig, expandOrganigramaElements(rig.hooks.tree)); rig.hooks.unmount()
  })
}
test('SYNTHETIC organigrama connector CSS is literal legacy CSS; readonly code does not add transport, CRUD or print', () => {
  const source = readFileSync(new URL(`../${ORGANIGRAMA_PAGE}`, import.meta.url), 'utf8')
  const css = [...source.matchAll(/__html: `([\s\S]*?)`/g)].map(match => match[1])
  assert.equal(css.length, 2)
  assert.equal(css[1], css[0], 'Do not weaken the exact literal connector comparison')
  const readonly = source.slice(source.indexOf('function ReadonlyOrganigrama('))
  assert.match(readonly, /requestOperational\('\/api\/admin\/clientes\/ggcc\/draxton\/organigrama', undefined, controller\.signal\)/)
  assert.doesNotMatch(readonly, /\bfetch\s*\(|getReader|ReadableStream|Content-Length|setTimeout|MAX_BYTES|MAX_NODOS|MAX_NIVELES|onClick|openEdit|\/imprimir/)
})


// Menu proposal: APPEND ONLY after the complete Org proposal. Actual RoleProvider,
// AdminSidebar and SSR menu/navigation; existing HookHarness/VM/React are reused.
// DOM/router/dynamic IO is injected: NOT browser hydration, native UI acceptance,
// downloaded-chunk evidence or a timing measurement. No new hook/dependency.
// Original test line 430 forbade Own; its reviewed expectation now follows
// the authorized own-read contract. All unrelated denial assertions remain.
const MENU_USER = { name: target.nombre, email: target.email, role: target.rol, roles: target.roles }
const menuModules = new Map<string, any>()
function actualMenuModule(path: string): any {
  if (menuModules.has(path)) return menuModules.get(path)
  const mod = loadActual(path, name => {
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === '@/lib/area4/section-registry') return registry
    if (name === '@/lib/area4/draxton-page-contract') return draxtonContract
    if (name === './sidebar-active') return actualMenuModule('components/admin/sidebar-active.ts')
    if (name === '../sidebar-navigation') return actualMenuModule('components/admin/sidebar-navigation.ts')
    if (name === '../presentation/AdminSidebarIcon') return {
      AdminSidebarIcon: (props: any) => React.createElement('svg', { 'data-synthetic-icon': props.name }),
      AdminSidebarChevron: () => React.createElement('svg'),
    }
    return failDependency(name)
  })
  menuModules.set(path, mod)
  return mod
}
const actualNavigation = actualMenuModule('components/admin/sidebar-navigation.ts')
function authorizedMenu(value: any, restricted = true, acting = value.isViewingAs) {
  // Real callbacks, never an always-true ACL evaluator or fabricated grants.
  return actualNavigation.filterDraxtonSidebarNavigation(
    actualNavigation.filterAuthorizedSidebarNavigation('production', value.hasAccess, false, 'ordenado',
      value.hasSurfaceAccess, false, { orderedEnabled: true, isActing: acting }), restricted, acting)
}
function menuLeafPaths(entries: any[]): string[] {
  const visit = (item: any): string[] => [...(!item.containerOnly ? [item.href] : []), ...(item.subitems || []).flatMap(visit)]
  return entries.flatMap(entry => entry.children ? entry.children.flatMap(visit) : visit(entry))
}
const SEVEN_MENU_PATHS: string[] = [...draxtonContract.DRAXTON_PAGE_SURFACES, ...draxtonContract.DRAXTON_OWN_PAGES].map(s => s.path)
function roleMenuSignature(value: any) {
  return `${sidebarPolicy.permissionSignature(value.permisosGranulares)}::${surfaceContract.area4SurfacePermissionSignature(value.surfacePermissions)}`
}
// Minimum Element API actually used by the component. No layout/default actions.
class SyntheticSidebarElement {
  parentElement: SyntheticSidebarElement | null = null
  children: SyntheticSidebarElement[] = []
  attrs = new Map<string, string>()
  classes = new Set<string>()
  open = false
  target = ''
  classList = { toggle: (name: string, active: boolean) => { if (active) this.classes.add(name); else this.classes.delete(name) } }
  constructor(public tag: string, attrs: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(attrs)) this.attrs.set(key, value)
  }
  get href() { return new URL(this.attrs.get('href') || '', `${ORIGIN}/admin`).href }
  append(child: SyntheticSidebarElement) { child.parentElement = this; this.children.push(child); return child }
  getAttribute(name: string) { return this.attrs.get(name) ?? null }
  setAttribute(name: string, value: string) { this.attrs.set(name, value) }
  removeAttribute(name: string) { this.attrs.delete(name) }
  hasAttribute(name: string) { return this.attrs.has(name) }
  descendants(): SyntheticSidebarElement[] { return this.children.flatMap(child => [child, ...child.descendants()]) }
  contains(child: SyntheticSidebarElement) { return child === this || this.descendants().includes(child) }
  closest(selector: string): SyntheticSidebarElement | null {
    for (let node: SyntheticSidebarElement | null = this; node; node = node.parentElement) {
      if (selector === 'details' && node.tag === 'details') return node
      if (selector === '[data-admin-sidebar-ssr] a[href]' && node.tag === 'a' && node.hasAttribute('href')) {
        for (let parent = node.parentElement; parent; parent = parent.parentElement) {
          if (parent.hasAttribute('data-admin-sidebar-ssr')) return node
        }
      }
    }
    return null
  }
  querySelectorAll(selector: string): SyntheticSidebarElement[] {
    if (selector === 'a[href]') return this.descendants().filter(node => node.tag === 'a' && node.hasAttribute('href'))
    if (selector === 'details') return this.descendants().filter(node => node.tag === 'details')
    throw new Error(`Uninjected DOM selector: ${selector}`)
  }
  querySelector(selector: string): SyntheticSidebarElement | null {
    if (selector !== '[data-admin-sidebar-ssr] nav') throw new Error(`Uninjected DOM selector: ${selector}`)
    return this.descendants().find(node => node.tag === 'nav' && this.descendants()
      .some(parent => parent.hasAttribute('data-admin-sidebar-ssr') && parent.contains(node))) || null
  }
}
function menuDom(navigation: any[]) {
  const root = new SyntheticSidebarElement('div')
  const ssr = root.append(new SyntheticSidebarElement('div', { 'data-admin-sidebar-ssr': '' }))
  const nav = ssr.append(new SyntheticSidebarElement('nav'))
  const visit = (item: any, parent: SyntheticSidebarElement, depth = 0) => {
    const container = item.collapsible && item.subitems?.length ? parent.append(new SyntheticSidebarElement('details')) : parent
    if (!item.containerOnly) container.append(new SyntheticSidebarElement('a', { href: item.href,
      'data-admin-sidebar-depth': String(depth), 'data-admin-sidebar-exact': String(item.exact === true) }))
    item.subitems?.forEach((child: any) => visit(child, container, depth + 1))
  }
  for (const entry of navigation) {
    if (entry.children) {
      const group = nav.append(new SyntheticSidebarElement('details', { 'data-admin-sidebar-group': entry.name }))
      entry.children.forEach((child: any) => visit(child, group))
    } else visit(entry, nav)
  }
  return { root, nav, anchor: (path: string) => nav.querySelectorAll('a[href]').find(node => node.getAttribute('href') === path)! }
}
function sidebarRig(roleRig: ReturnType<typeof clientRig>, options: { isOpen?: boolean; signature?: string; mode?: string; pathname?: string } = {}) {
  const hooks = new HookHarness()
  const navigation = authorizedMenu(roleRig.value())
  const ServerMenu = actualMenuModule('components/admin/server/AdminSidebarMenu.tsx').default
  const initialMenu = React.createElement(ServerMenu, { navigation, user: MENU_USER, orderedEnabled: true,
    pathname: options.pathname || '/empleado/gastos', homePath: SEVEN_MENU_PATHS[0] })
  const desktop = menuDom(navigation), mobile = menuDom(navigation)
  let isOpen = options.isOpen === true, pathname = options.pathname || '/empleado/gastos', search = ''
  const closed: boolean[] = [], pushes: string[] = []
  const setIsOpen = (open: boolean) => { isOpen = open; closed.push(open) }
  const documentIO = { body: { style: { overflow: '' } }, addEventListener: () => {}, removeEventListener: () => {} }
  let lazyRenders = 0
  const dynamicIO = (_loader: unknown, _options: unknown) => function SyntheticLazyMenu() {
    lazyRenders++
    return React.createElement('div', { 'data-admin-sidebar-live-fixture': true }, 'SYNTHETIC_LIVE_MENU')
  }
  const actual = loadActual('components/admin/AdminSidebar.tsx', name => {
    if (name === 'react') return hooks.react
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/dynamic') return dynamicIO
    if (name === 'next/navigation') return { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ push: (url: string) => pushes.push(url) }) }
    if (name === './RoleContext') return roleRig.role
    if (name === './AdminSidebarContext') return { useSidebar: () => ({ isOpen, setIsOpen }), SidebarProvider: () => null, SidebarContext: {} }
    if (name === './sidebar-access-evaluator') return sidebarPolicy
    if (name === './sidebar-active') return actualMenuModule('components/admin/sidebar-active.ts')
    if (name === '@/lib/area4/surface-access-contract') return surfaceContract
    if (name === './presentation/AdminSidebarPlaceholder') return actualMenuModule('components/admin/presentation/AdminSidebarPlaceholder.tsx')
    return failDependency(name)
  }, { Element: SyntheticSidebarElement, window: { location: new URL(`${ORIGIN}/admin`) }, document: documentIO })
  const context = roleRig.hooks.contexts.find(c => c._currentValue && 'permisosLoaded' in c._currentValue)
  assert.ok(context)
  const renderTrees: any[] = []
  const component = (props: any) => {
    // Actual useRole receives actual RoleProvider state, not a copied seed rule.
    roleRig.hooks.contextValues.set(context, roleRig.value())
    const tree = actual.default(props)
    for (const node of walk(tree, node => node.type === 'div' && node.props.ref)) {
      node.props.ref.current = node.props.className.includes('hidden lg:fixed') ? desktop.root : mobile.root
    }
    renderTrees.push(tree)
    return tree
  }
  const props: any = { user: MENU_USER, initialMenu, initialMenuMode: options.mode || 'seed',
    initialPermissionSignature: options.signature ?? roleMenuSignature(roleRig.value()), menuPresentation: 'ordenado', orderedEnabled: true }
  hooks.mount(component, props)
  function render(overrides: any = {}) { Object.assign(props, overrides); hooks.update(props); return hooks.html() }
  function open(open = true) { isOpen = open; return render() }
  function route(path: string, query = '') { pathname = path; search = query; return render() }
  function click(path: string, mobileClick = false, eventPatch: Record<string, any> = {}, attrs: Record<string, string> = {}) {
    const dom = mobileClick ? mobile : desktop
    let anchor = dom.anchor(path)
    if (!anchor) anchor = dom.root.children[0].append(new SyntheticSidebarElement('a', { href: path, ...attrs }))
    for (const [key, value] of Object.entries(attrs)) anchor.setAttribute(key, value)
    anchor.target = attrs.target || ''
    const span = anchor.append(new SyntheticSidebarElement('span'))
    let prevented = false
    const event = { defaultPrevented: false, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
      target: span, preventDefault: () => { prevented = true }, ...eventPatch }
    const wrapper = walk(hooks.tree, node => node.type === 'div' && node.props.ref?.current === dom.root)[0]
    assert.ok(wrapper, 'Current menu wrapper must be mounted')
    wrapper.props.onClick(event)
    return prevented
  }
  return { hooks, initialMenu, navigation, desktop, mobile, props, render, open, route, click, pushes, closed,
    documentIO, lazyRenders: () => lazyRenders, firstTree: () => renderTrees[0] }
}
function assertNoInitialTree(menu: ReturnType<typeof sidebarRig>, terminal = false) {
  const html = menu.render()
  assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, 0)
  assert.doesNotMatch(html, /data-admin-sidebar-ssr|href=|SYNTHETIC_LIVE_MENU/)
  if (terminal) {
    assert.match(html, /role="alert"/); assert.match(html, /No se pudo verificar tu acceso/)
    assert.doesNotMatch(html, /data-admin-sidebar-placeholder|Cargando navegación|SYNTHETIC_PRIVATE_BODY_SENTINEL/)
  } else assert.match(html, /data-admin-sidebar-placeholder/)
}

test('SYNTHETIC menu actual strict seed: first acting SSR and opened mobile share identical initialMenu without live menu render', () => {
  const role = clientRig(() => { throw new Error('Strict seed must reuse without GET') })
  role.mountRole(baseRoleProps)
  assert.equal(role.value().hasVerifiedActingSeed, true)
  const menu = sidebarRig(role, { isOpen: true })
  const html = menu.render()
  assert.equal(walk(menu.firstTree(), node => node === menu.initialMenu).length, 2, 'First render already reuses seed; no false→true cycle')
  assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, 2, 'Exact same ReactNode, not a recomputed actor tree')
  assert.equal((html.match(/data-admin-sidebar-ssr/g) || []).length, 2)
  assert.equal((html.match(/aria-label="Navegación administrativa"/g) || []).length, 2)
  assert.match(html, /role="dialog"/)
  assert.doesNotMatch(html, /data-admin-sidebar-placeholder|SYNTHETIC_LIVE_MENU|Nóminas|\/empleado\/nominas/)
  assert.deepEqual([...menuLeafPaths(menu.navigation)].sort(), [...SEVEN_MENU_PATHS].sort())
  assert.equal(menu.lazyRenders(), 0); assert.equal(role.calls.length, 0); assert.equal(role.timers.tasks.size, 0)
  menu.hooks.unmount(); role.hooks.unmount()
})
test('SYNTHETIC actual two-menu active effect: independent DOM, same-path manual collapse and isOpen rerun', () => {
  const role = clientRig(() => { throw new Error('Strict seed must not GET') }); role.mountRole()
  const menu = sidebarRig(role)
  const desk = menu.desktop.anchor('/empleado/gastos'), deskGroup = desk.closest('details')!
  assert.equal(desk.getAttribute('aria-current'), 'page'); assert.ok(deskGroup.open)
  deskGroup.open = false
  menu.open()
  const mob = menu.mobile.anchor('/empleado/gastos'), mobileGroup = mob.closest('details')!
  assert.equal(mob.getAttribute('aria-current'), 'page'); assert.ok(mobileGroup.open)
  assert.equal(deskGroup.open, false, 'Opening mobile cannot reopen manually closed desktop branch')
  mobileGroup.open = false
  menu.render({ initialMenu: React.cloneElement(menu.initialMenu) })
  assert.equal(deskGroup.open, false); assert.equal(mobileGroup.open, false, 'Reevaluation of same route/DOM preserves both manual closures')
  menu.route('/peticiones')
  for (const dom of [menu.desktop, menu.mobile]) {
    assert.equal(dom.anchor('/empleado/gastos').getAttribute('aria-current'), null)
    assert.equal(dom.anchor('/peticiones').getAttribute('aria-current'), 'page')
    assert.ok(dom.anchor('/peticiones').closest('details')!.open)
  }
  menu.hooks.unmount(); role.hooks.unmount()
})
for (const [label, restricted, overrides] of [
  ['user-mismatch', true, { userId: ACTOR }],
  ['not-restricted', false, {}],
  ['not-initially-loaded', true, { initialPermissionsLoaded: false }],
  ['missing-initial-load', true, { initialPermissionsLoaded: undefined }],
] as const) {
  test(`SYNTHETIC menu actual Role+Sidebar ${label}: strict reuse false and no prior SSR tree in either viewport`, () => {
    const role = clientRig(() => deferred().promise, restricted)
    role.mountRole({ ...baseRoleProps, ...overrides })
    assert.equal(role.value().hasVerifiedActingSeed, false)
    assert.equal(role.value().permisosLoaded, false)
    const menu = sidebarRig(role, { isOpen: true })
    assertNoInitialTree(menu)
    assert.equal(role.calls.length, 1)
    assert.equal(role.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET}`)
    menu.hooks.unmount(); role.hooks.unmount()
  })
}
test('SYNTHETIC menu actual local invalidation of a reused acting seed waits false→true, never revives initialMenu', async () => {
  const pending = deferred()
  const role = clientRig(() => pending.promise); role.mountRole({ ...baseRoleProps, isArea4Owner: true })
  const menu = sidebarRig(role, { isOpen: true })
  assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, 2)
  role.value().setViewAsRole('VISOR'); role.hooks.render()
  assert.equal(role.value().hasVerifiedActingSeed, false); assertNoInitialTree(menu)
  role.value().setViewAsRole(null); role.hooks.render(); assertNoInitialTree(menu)
  pending.resolve(response(200, validPermissionResponse())); await role.hooks.flush()
  const html = menu.render()
  assert.equal(role.value().permisosLoaded, true)
  assert.doesNotMatch(html, /data-admin-sidebar-ssr|data-admin-sidebar-placeholder/)
  assert.match(html, /SYNTHETIC_LIVE_MENU/)
  menu.hooks.unmount(); role.hooks.unmount()
})
test('SYNTHETIC menu actual manual preview, changed target and return retain false→true barrier with no actor tree', async () => {
  const pending: ReturnType<typeof deferred>[] = []
  const role = clientRig(() => { const p = deferred(); pending.push(p); return p.promise }, false)
  role.mountRole({ ...baseRoleProps, actingUser: undefined, userId: ACTOR, userRole: 'SUPER_ADMIN', isArea4Owner: true })
  const menu = sidebarRig(role, { isOpen: true, mode: 'privileged' })
  assert.equal(role.value().hasVerifiedActingSeed, false)
  role.value().setViewAsUser(target); role.hooks.render(); assertNoInitialTree(menu)
  pending[0].resolve(response(200, validPermissionResponse())); await role.hooks.flush()
  assert.match(menu.render(), /SYNTHETIC_LIVE_MENU/)
  role.value().setViewAsUser({ ...target, id: TARGET + 1 }); role.hooks.render(); assertNoInitialTree(menu)
  assert.equal(role.calls[1].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET + 1}`)
  pending[1].resolve(response(200, validPermissionResponse())); await role.hooks.flush()
  assert.match(menu.render(), /SYNTHETIC_LIVE_MENU/)
  role.value().setViewAsUser(null); role.hooks.render(); assertNoInitialTree(menu)
  assert.equal(role.calls[2].input, `/api/admin/permisos?action=usuario&usuarioId=${ACTOR}`)
  pending[2].resolve(response(200, validPermissionResponse())); await role.hooks.flush()
  assert.match(menu.render(), /SYNTHETIC_LIVE_MENU/)
  assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, 0)
  menu.hooks.unmount(); role.hooks.unmount()
})
test('SYNTHETIC menu actual changed acting identity cannot display the old strict SSR tree', () => {
  const role = clientRig(() => deferred().promise); role.mountRole()
  const menu = sidebarRig(role, { isOpen: true })
  role.hooks.update({ ...baseRoleProps, actingUser: { ...target, id: TARGET + 1 } })
  assert.equal(role.value().hasVerifiedActingSeed, false); assertNoInitialTree(menu)
  assert.equal(role.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET + 1}`)
  menu.hooks.unmount(); role.hooks.unmount()
})
test('SYNTHETIC menu signature mismatch with otherwise strict seed selects current live menu, not initialMenu', () => {
  const role = clientRig(() => { throw new Error('Role still reuses its strict seed') }); role.mountRole()
  const menu = sidebarRig(role, { isOpen: true, signature: `${roleMenuSignature(role.value())}:drift` })
  const html = menu.render()
  assert.equal(role.value().hasVerifiedActingSeed, true)
  assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, 0)
  assert.doesNotMatch(html, /data-admin-sidebar-ssr|href=/)
  assert.match(html, /SYNTHETIC_LIVE_MENU/); assert.equal(role.calls.length, 0)
  menu.hooks.unmount(); role.hooks.unmount()
})
for (const failure of ['403', 'network', 'malformed', 'timeout'] as const) {
  test(`SYNTHETIC menu actual permission ${failure}: terminal alert, no links, no infinite placeholder in either viewport`, async () => {
    const role = clientRig(async () => {
      if (failure === '403') return response(403, { error: BODY_SENTINEL })
      if (failure === 'network') throw new Error(BODY_SENTINEL)
      if (failure === 'malformed') return response(200, { ...validPermissionResponse(), permisosArea4Vivos: 'true' })
      return deferred().promise
    })
    role.mountRole({ ...baseRoleProps, initialPermissionsLoaded: false })
    const menu = sidebarRig(role, { isOpen: true, mode: 'unavailable' })
    assertNoInitialTree(menu)
    await role.hooks.flush()
    if (failure === 'timeout') { role.timers.advance(15_000); await role.hooks.flush() }
    assert.equal(role.value().permisosError, ERROR_TEXT)
    assertNoInitialTree(menu, true)
    assert.equal((menu.render().match(/role="alert"/g) || []).length, 2)
    assert.equal(menu.lazyRenders(), 0)
    menu.hooks.unmount(); role.hooks.unmount()
  })
}
for (const acting of [true, false]) {
  test(`SYNTHETIC actual Own filter ${acting ? 'acting' : 'native'}: seven exact leaves after real ACL, denied leaves never reintroduced`, () => {
    const role = clientRig(() => { throw new Error('Same response seed must not GET') })
    role.mountRole({ ...baseRoleProps, actingUser: acting ? target : undefined })
    assert.equal(role.value().hasVerifiedActingSeed, acting)
    for (const path of draxtonContract.DRAXTON_OWN_PAGES.map(s => s.path)) assert.equal(role.value().hasSurfaceAccess(path), true)
    assert.deepEqual([...menuLeafPaths(authorizedMenu(role.value()))].sort(), [...SEVEN_MENU_PATHS].sort())
    assert.deepEqual(plain(authorizedMenu(role.value(), true, true)), plain(authorizedMenu(role.value(), true, false)), 'Third signature parameter stays accepted, not an Own grant gate')
    for (const code of ['empleado.portal', 'empleado.peticiones', draxtonContract.DRAXTON_PAGE_SURFACES[0].code]) {
      const denied = grants.map(grant => ({ ...grant, ...(grant.codigo === code ? { lectura: false, escritura: false } : {}) }))
      role.hooks.update({ ...baseRoleProps, actingUser: acting ? target : undefined, initialPermissions: denied })
      const paths = menuLeafPaths(authorizedMenu(role.value()))
      const closedPaths = code === 'empleado.portal' ? ['/empleado', '/empleado/gastos', '/empleado/nominas']
        : code === 'empleado.peticiones' ? ['/peticiones'] : [draxtonContract.DRAXTON_PAGE_SURFACES[0].path]
      for (const path of closedPaths) assert.ok(!paths.includes(path), `Denied ACL leaf cannot be added by whitelist: ${path}`)
      assert.equal(paths.length, SEVEN_MENU_PATHS.length - closedPaths.length)
      for (const path of paths) assert.ok(SEVEN_MENU_PATHS.includes(path))
    }
    for (const overrides of [{ permissionsAdopted: false }, { initialSurfacePermissions: [] }]) {
      role.hooks.update({ ...baseRoleProps, actingUser: acting ? target : undefined, ...overrides })
      assert.deepEqual([...menuLeafPaths(authorizedMenu(role.value()))].sort(), [...SEVEN_MENU_PATHS].sort(), 'Baseline Draxton and Own pages retain explicit ACL access without new-surface consent')
    }
    for (const path of ['/empleado/nominas/extra', '/empleado/gastos/aprobar', '/admin/finanzas', '/admin/proyectos', '/admin/estadisticas']) {
      assert.equal(role.value().hasSurfaceAccess(path), false, 'Draxton whitelist remains exact')
    }
    role.hooks.unmount()
  })
}
test('SYNTHETIC actual unrestricted MAIN projection stays identical and keeps existing ordered groups/URLs', () => {
  const role = clientRig(() => { throw new Error('Native owner must not GET') }, false)
  role.mountRole({ ...baseRoleProps, actingUser: undefined, userId: ACTOR, userRole: 'SUPER_ADMIN', isArea4Owner: true })
  const value = role.value()
  assert.equal(value.hasVerifiedActingSeed, false)
  const original = actualNavigation.filterAuthorizedSidebarNavigation('production', value.hasAccess, false, 'ordenado', value.hasSurfaceAccess, false, { orderedEnabled: true })
  assert.deepEqual(plain(actualNavigation.filterDraxtonSidebarNavigation(original, false, true)), plain(original))
  assert.deepEqual(plain(original.map((group: any) => group.name)), ['Inicio', 'Clientes', 'Dinero', 'Proyectos', 'Equipo', 'Mi espacio', 'Herramientas'])
  const paths = menuLeafPaths(original)
  assert.ok(paths.includes('/empleado/gastos')); assert.ok(paths.includes('/admin/clientes'))
  assert.ok(paths.includes('/admin/proyectos')); assert.ok(paths.includes('/admin/empleados/nominas'))
  role.hooks.unmount()
})
for (const acting of [true, false]) {
  test(`SYNTHETIC actual SSR anchor interceptor ${acting ? 'acting' : 'native'}: Admin plus EXACT Own3 and mobile push+close`, () => {
    const role = clientRig(() => { throw new Error('Same response seed must not GET') }); role.mountRole({ ...baseRoleProps, actingUser: acting ? target : undefined })
    const menu = sidebarRig(role, { isOpen: acting })
    for (const path of ['/admin', '/admin/clientes/ggcc/draxton/organigrama', '/empleado', '/peticiones', '/empleado/gastos?tab=propios#ticket', '/empleado/nominas']) {
      const before = menu.pushes.length
      assert.equal(menu.click(path), true)
      assert.equal(menu.pushes.length, before + 1); assert.equal(menu.pushes.at(-1), path)
    }
    if (acting) for (const path of ['/empleado', '/peticiones', '/empleado/gastos', '/empleado/nominas']) {
      menu.open()
      assert.equal(menu.click(path, true), true); assert.equal(menu.pushes.at(-1), path)
      assert.equal(menu.closed.at(-1), false)
    }
    for (const path of ['/empleado/nominas/extra', '/empleado/gastos/aprobar', '/empleado/', '/peticiones/extra', '/admin-extra', 'https://external.example.test/admin', 'https://external.example.test/empleado', 'mailto:synthetic@example.test']) {
      if (acting) menu.open()
      const pushes = menu.pushes.length, closures = menu.closed.length
      assert.equal(menu.click(path, acting), false, path)
      assert.equal(menu.pushes.length, pushes); assert.equal(menu.closed.length, closures)
    }
    for (const patch of [{ button: 1 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { defaultPrevented: true }]) {
      const before = menu.pushes.length
      assert.equal(menu.click('/empleado', false, patch), false); assert.equal(menu.pushes.length, before)
    }
    for (const attrs of [{ target: '_blank' }, { download: 'file' }]) {
      const before = menu.pushes.length
      assert.equal(menu.click('/peticiones', false, {}, attrs as Record<string, string>), false); assert.equal(menu.pushes.length, before)
    }
    menu.hooks.unmount(); role.hooks.unmount()
  })
}
