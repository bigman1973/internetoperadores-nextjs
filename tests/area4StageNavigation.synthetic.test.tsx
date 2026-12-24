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
import { Prisma } from '@prisma/client'
import * as icons from '@heroicons/react/24/outline'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as seedContract from '../lib/admin-permissions-ssr-contract'
import * as surfaceContract from '../lib/area4/surface-access-contract'
import * as sidebarPolicy from '../components/admin/sidebar-access-evaluator'
import * as draxtonContract from '../lib/area4/draxton-page-contract'
import * as payrollContract from '../lib/area4/payroll-access'
import * as crypto from 'node:crypto'
import * as impersonationPolicy from '../lib/impersonation-policy'
import * as guardiasValidation from '../lib/draxton-guardias-validation'
import { EASY_ONLY_HOME } from '../lib/finanzas/easy-access-core'

/**
 * SYNTHETIC ONLY: actual exported POST and actual client components/helpers,
 * transpiled from the candidate working tree. Session, ledger, cookie crypto,
 * scope IO, fetch and React's hook dispatcher are in-memory seams.
 * This is NOT native Microsoft authentication, real MAC verification, live SQL,
 * a browser hydration test, or acceptance evidence for a production identity.
 * No PrismaClient, credentials, network requests or persistent writes are used.
 * NOT EXECUTED by this implementation unit; no PASS/runtime claim is made.
 * Existing Stage tests remain untouched; this new battery uses Stage sources only.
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
    Error, TypeError, SyntaxError, RangeError, Object, Array, JSON, AbortController, AbortSignal,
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
const TARGET = 5
const KEY = '00000000-0000-4000-8000-000000000101'
const ORIGIN = 'https://staging.internetoperadores.com'
const BODY_SENTINEL = 'SYNTHETIC_PRIVATE_BODY_SENTINEL'
const LATE_SENTINEL = 'SYNTHETIC_LATE_DATA_SENTINEL'
const ERROR_TEXT = 'No se pudo verificar tu acceso. Vuelve a cargar la página.'
const STAGE_ENV = Object.freeze({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  NEXTAUTH_URL: ORIGIN, AREA4_OWNER_USER_ID: '3',
  DATABASE_URL: 'postgresql://io_staging_finanzas:SYNTHETIC-NOT-A-CREDENTIAL@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require' })
const realStageServer = loadActual('lib/area4/draxton-page-server.ts', name => {
  if (name === '@prisma/client') return { Prisma }
  if (name === 'node:crypto') return crypto
  if (name === 'next/server') return { NextRequest, NextResponse }
  if (name === './draxton-page-contract') return draxtonContract
  return failDependency(name)
}, { process: { env: STAGE_ENV } })

const target = { id: TARGET, nombre: 'Destino sintético', email: 'target5@example.test', rol: 'GERENTE', roles: [] }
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
  cleared: number[] = []
  setTimeout = (callback: () => void, delay: number) => {
    assert.ok(Number.isFinite(delay) && delay >= 0)
    this.delays.push(delay)
    const id = this.nextId++
    this.tasks.set(id, { due: this.now + delay, callback })
    return id
  }
  clearTimeout = (id: number) => { this.cleared.push(id); this.tasks.delete(id) }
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
function postRig(options: { replay: boolean; scope?: any; scopeDatabase?: any; csrf?: boolean; resultTargetId?: number }) {
  const timers = new FakeTimers()
  const events: string[] = []
  const scopeIds: number[] = []
  const starts: any[] = [], replays: any[] = [], csrfInputs: any[] = []
  const sourceToken = { id: String(options.replay ? TARGET : ACTOR), email: options.replay ? target.email : 'actor100@example.test', syntheticEffective: options.replay }
  const effectiveToken = { id: String(options.resultTargetId ?? TARGET), email: target.email, syntheticEffective: true }
  const active = { sessionId: KEY, actorId: ACTOR, target: { id: options.resultTargetId ?? TARGET, nombre: target.nombre, rol: target.rol }, expiresAt: '2099-01-01T00:00:00Z' }
  const db = options.scopeDatabase ?? Object.freeze({ syntheticPrismaIO: true })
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
      if (options.scopeDatabase) return realStageServer.readDraxtonPageScope(prisma, userId)
      if (options.scope instanceof Error) throw options.scope
      return options.scope
    }, draxtonScopeCapability: realStageServer.draxtonScopeCapability }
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
// DEFENSIVE IO seams intentionally include six/narrowed/empty valid=true scopes.
// They exercise destination guards, NOT acceptance by the real Stage122 reader.
for (const replay of [false, true]) {
  for (const [label, scope] of [
    ['valid-identifiable', { userId: TARGET, valid: true, email: target.email, grants }],
    ['invalid-identifiable-no-grants', { userId: TARGET, valid: false, email: target.email, grants: [], reason: 'SYNTHETIC_INVALID_RECEIPT' }],
    // Identifiable invalid scope is an IO seam; actual Stage reader and thrown IO are tested below.
    ['invalid-scope-IO-unavailable-no-grants', { userId: TARGET, valid: false, email: target.email, grants: [], reason: 'SCOPE_UNAVAILABLE' }],
    ['null-Stage-EASY-unchanged', null],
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
  // Actual React elements captured BEFORE effects; render()/flush() still retain
  // all prior stabilized observations. No copied permission rule is used here.
  preEffectTrees: any[] = []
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
      this.preEffectTrees.push(this.tree)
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
  ['missing-strict-marker', true, { initialActingSeedVerified: undefined }],
  ['false-strict-marker', true, { initialActingSeedVerified: false }],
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
  [ENDPOINTS[0]]: { operational: true, planificaciones: [{ id: 'synthetic-plan', titulo: 'Plan sintético', descripcion: null, prioridad: 'normal', estado: 'pendiente', fechaPropuesta: null, servidoresAfectados: null, plantasAfectadas: null, solicitadoPor: null, notas: null }], ejecuciones: [] },
  [ENDPOINTS[1]]: { operational: true, config: { id: 'synthetic-config', contratoId: 'synthetic-contract' }, tecnicos: [{ id: 'synthetic-tech', nombre: 'Técnico sintético' }], asignaciones: [], incidencias: [] },
  [ENDPOINTS[2]]: { operational: true, nodos: [{ id: 'synthetic-node', nombre: 'Nodo sintético', rol: 'Consulta', departamento: null, especialidad: null, tipoEntidad: '', empresa: null, ubicacion: '', esColaborador: false, reportaAId: null, orden: 0 }] },
  [ENDPOINTS[3]]: { operational: true, asignaciones: [{ id: 'synthetic-personal', contratoDraxtonId: 'synthetic-contract', empleadoId: 'synthetic-employee',
    empleado: { id: 'synthetic-employee', nombreCompleto: 'Personal sintético', categoria: null, departamento: null, estado: null },
    contrato: { id: 'synthetic-contract', titulo: 'Servicio sintético', tipo: 'recurso', modalidadContrato: null },
    porcentajeDedicacion: 100, nivelTecnico: null, activo: true, rol: null, funciones: null, fechaInicio: null, fechaFin: null, notas: null }] },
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
  { page: 'app/admin/clientes/ggcc/draxton/personal/page.tsx', endpoint: ENDPOINTS[3], loaded: 'Personal sintético', loading: /animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600/, write: null },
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
    const trees = walk(expanded, node => String(node.props?.className || '').split(/\s+/).includes('org-tree'))
    assert.equal(trees.length, 1)
    assert.equal(trees[0].props.className, 'org-tree min-w-max md:min-w-[900px]')
    assert.equal(trees[0].props.style, undefined, 'No inline minimum may override the mobile intrinsic width')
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
  const tree = walk(expanded, node => String(node.props?.className || '').split(/\s+/).includes('org-tree'))[0]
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
  const tree = walk(expanded, node => String(node.props?.className || '').split(/\s+/).includes('org-tree'))[0]
  assert.equal(walk(tree, node => node.type === 'li' && node.props.className === 'org-li').length, 501)
  assert.equal(rig.hooks.slots[0].raices.length, 501)
  assertOrgReadOnly(rig, expanded); rig.hooks.unmount()
})
for (const body of [orgPayload([]), orgPayload([orgNode('C', { esColaborador: true, empresa: null, especialidad: '' })])]) {
  test(`SYNTHETIC organigrama empty hierarchy with ${body.nodos.length} collaborator rows has no invented roots`, async () => {
    const { rig, expanded } = await mountOrg(body, false)
    assert.match(rig.hooks.html(), /No hay nodos jerárquicos disponibles\./)
    assert.doesNotMatch(rig.hooks.html(), /role="alert"|Cargando…/)
    assert.equal(walk(expanded, node => String(node.props?.className || '').split(/\s+/).includes('org-tree')).length, 0)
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
      assert.equal(walk(expanded, node => String(node.props?.className || '').split(/\s+/).includes('org-tree')).length, 0)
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
// The accepted Own expectation follows the authorized Stage own-read contract.
// All unrelated denial assertions remain; existing Stage tests are untouched.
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
    if (name === '../presentation/AdminSidebarIcon') return actualMenuModule('components/admin/presentation/AdminSidebarIcon.tsx')
    if (name === '@heroicons/react/24/outline') return icons
    return failDependency(name)
  })
  menuModules.set(path, mod)
  return mod
}
const actualNavigation = actualMenuModule('components/admin/sidebar-navigation.ts')
function authorizedMenu(value: any, restricted = true, acting = value.isViewingAs) {
  // Real callbacks, never an always-true ACL evaluator or fabricated grants.
  return actualNavigation.filterDraxtonSidebarNavigation(
    actualNavigation.filterAuthorizedSidebarNavigation('staging', value.hasAccess, true, 'ordenado',
      value.hasSurfaceAccess, { isActing: acting }), restricted, acting)
}
function menuLeafPaths(entries: any[]): string[] {
  const visit = (item: any): string[] => [...(!item.containerOnly ? [item.href] : []), ...(item.subitems || []).flatMap(visit)]
  return Array.from(entries).flatMap(entry => entry.children ? entry.children.flatMap(visit) : visit(entry))
}
const EIGHT_MENU_PATHS: string[] = [...draxtonContract.DRAXTON_PAGE_SURFACES, ...draxtonContract.DRAXTON_OWN_PAGES].map(s => s.path)
function withoutExactOwnPayrollMenuLinks(html: string, expectedCount: number): string {
  const exactOwnLink = /<a\b[^>]*\bhref="\/empleado\/nominas"[^>]*>[\s\S]*?<\/a>/g
  const links = [...html.matchAll(exactOwnLink)]
  assert.equal(links.length, expectedCount)
  for (const [link] of links) assert.equal(link.replace(/<[^>]*>/g, '').trim(), 'Mis nóminas')
  return html.replace(exactOwnLink, '')
}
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
// DOM IO is projected from ACTUAL SSR HTML, never rebuilt from navigation metadata.
function menuDom(navigation: any[]) {
  const ServerMenu = actualMenuModule('components/admin/server/AdminSidebarMenu.tsx').default
  const html = renderToStaticMarkup(React.createElement(ServerMenu, { navigation, user: MENU_USER,
    restricted: true, homePath: actualNavigation.sidebarAuthorizedHomeItems(navigation)[0]?.href }))
  const root = new SyntheticSidebarElement('div')
  const stack = [root]
  const decode = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>')
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
  for (const token of html.match(/<[^>]+>/g) || []) {
    if (token.startsWith('</')) { stack.pop(); continue }
    const opening = token.match(/^<([a-z][a-z0-9-]*)\b([^>]*)>/i)
    if (!opening) continue
    const attrs: Record<string, string> = {}
    for (const attr of opening[2].matchAll(/([^\s=]+)="([^"]*)"/g)) attrs[attr[1]] = decode(attr[2])
    const element = stack.at(-1)!.append(new SyntheticSidebarElement(opening[1], attrs))
    if (!voidTags.has(opening[1]) && !/\/\s*>$/.test(token)) stack.push(element)
  }
  assert.equal(stack.length, 1, 'Actual SSR HTML must be balanced')
  const nav = root.querySelector('[data-admin-sidebar-ssr] nav')!
  assert.ok(nav, 'Actual server menu must emit nav')
  assert.deepEqual(nav.querySelectorAll('a[href]').map(node => node.getAttribute('href')).sort(), menuLeafPaths(navigation).sort())
  return { root, nav, html, anchor: (path: string) => nav.querySelectorAll('a[href]').find(node => node.getAttribute('href') === path)! }
}

function sidebarRig(roleRig: ReturnType<typeof clientRig>, options: { isOpen?: boolean; signature?: string; mode?: string; pathname?: string } = {}) {
  const hooks = new HookHarness()
  const navigation = authorizedMenu(roleRig.value())
  const ServerMenu = actualMenuModule('components/admin/server/AdminSidebarMenu.tsx').default
  const initialMenu = React.createElement(ServerMenu, { navigation, user: MENU_USER, restricted: true,
    homePath: actualNavigation.sidebarAuthorizedHomeItems(navigation)[0]?.href })
  const desktop = menuDom(navigation), mobile = menuDom(navigation)
  let isOpen = options.isOpen === true, pathname = options.pathname || '/empleado/gastos', search = ''
  const closed: boolean[] = [], pushes: string[] = []
  const setIsOpen = (open: boolean) => { isOpen = open; closed.push(open) }
  const documentIO = { body: { style: { overflow: '' } }, addEventListener: () => {}, removeEventListener: () => {} }
  let lazyRenders = 0
  const liveHooks = new HookHarness()
  const LiveMenu = loadActual('components/admin/lazy/InteractiveAdminSidebarMenu.tsx', name => {
    if (name === 'react') return liveHooks.react
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/link') return localRequire('next/link')
    if (name === 'next/navigation') return { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(search) }
    if (name === '../RoleContext') return roleRig.role
    if (name === '../DraxtonPageScope') return roleRig.actual('components/admin/DraxtonPageScope.tsx')
    if (name === '../sidebar-navigation') return actualNavigation
    if (name === '../presentation/AdminSidebarIcon') return actualMenuModule('components/admin/presentation/AdminSidebarIcon.tsx')
    if (name === '@/lib/area4/payroll-access') return payrollContract
    return failDependency(name)
  }).default
  const dynamicIO = (_loader: unknown, _options: unknown) => function ActualLazyMenuProbe(props: any) {
    lazyRenders++
    const tree = liveHooks.component ? liveHooks.update(props) : liveHooks.mount(LiveMenu, props)
    return React.createElement('div', { 'data-stage-live-render': true }, tree)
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
  let publicationValue: any
  const component = (props: any) => {
    // Actual useRole receives actual RoleProvider state, not a copied seed rule.
    roleRig.hooks.contextValues.set(context, publicationValue ?? roleRig.value())
    const tree = actual.default(props)
    for (const node of walk(tree, node => node.type === 'div' && node.props.ref)) {
      node.props.ref.current = node.props.className.includes('hidden lg:fixed') ? desktop.root : mobile.root
    }
    renderTrees.push(tree)
    return tree
  }
  const props: any = { user: MENU_USER, initialMenu, initialMenuMode: options.mode || 'seed',
    initialPermissionSignature: options.signature ?? roleMenuSignature(roleRig.value()), menuPresentation: 'ordenado', financeEnvironment: 'staging', conciliarEnabled: true }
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
    documentIO, lazyRenders: () => lazyRenders, firstTree: () => renderTrees[0],
    publish: (value: any) => {
      publicationValue = value
      try { return render() } finally { publicationValue = undefined }
    } }
}
function assertNoInitialTree(menu: ReturnType<typeof sidebarRig>, terminal = false) {
  const html = menu.render()
  assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, 0)
  assert.doesNotMatch(html, /data-admin-sidebar-ssr|href=|data-stage-live-render/)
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
  assert.doesNotMatch(withoutExactOwnPayrollMenuLinks(html, 2), /data-admin-sidebar-placeholder|data-stage-live-render|Nóminas|\/empleado\/nominas|\/admin\/[^"\s]*(?:nominas|payroll)/i)
  assert.deepEqual([...menuLeafPaths(menu.navigation)].sort(), [...EIGHT_MENU_PATHS].sort())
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
  ['missing-strict-marker', true, { initialActingSeedVerified: undefined }],
  ['false-strict-marker', true, { initialActingSeedVerified: false }],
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
  assert.match(html, /data-stage-live-render/)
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
  assert.match(menu.render(), /data-stage-live-render/)
  role.value().setViewAsUser({ ...target, id: TARGET + 1 }); role.hooks.render(); assertNoInitialTree(menu)
  assert.equal(role.calls[1].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET + 1}`)
  pending[1].resolve(response(200, validPermissionResponse())); await role.hooks.flush()
  assert.match(menu.render(), /data-stage-live-render/)
  role.value().setViewAsUser(null); role.hooks.render(); assertNoInitialTree(menu)
  assert.equal(role.calls[2].input, `/api/admin/permisos?action=usuario&usuarioId=${ACTOR}`)
  pending[2].resolve(response(200, validPermissionResponse())); await role.hooks.flush()
  assert.match(menu.render(), /data-stage-live-render/)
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
  assert.doesNotMatch(html, /data-admin-sidebar-ssr/)
  assert.ok(menuLeafPaths(menu.navigation).length > 0)
  assert.match(html, /data-stage-live-render/); assert.equal(role.calls.length, 0)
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
  test(`SYNTHETIC actual Own filter ${acting ? 'acting' : 'native'}: eight exact leaves after real ACL, denied leaves never reintroduced`, () => {
    const role = clientRig(() => { throw new Error('Same response seed must not GET') })
    role.mountRole({ ...baseRoleProps, actingUser: acting ? target : undefined })
    assert.equal(role.value().hasVerifiedActingSeed, acting)
    for (const path of draxtonContract.DRAXTON_OWN_PAGES.map(s => s.path)) assert.equal(role.value().hasSurfaceAccess(path), true)
    assert.equal(draxtonContract.DRAXTON_OWN_PAGES.length, 4); assert.equal(EIGHT_MENU_PATHS.length, 8)
    assert.deepEqual([...menuLeafPaths(authorizedMenu(role.value()))].sort(), [...EIGHT_MENU_PATHS].sort())
    assert.deepEqual(plain(authorizedMenu(role.value(), true, true)), plain(authorizedMenu(role.value(), true, false)), 'Third signature parameter stays accepted, not an Own grant gate')
    for (const code of ['empleado.portal', 'empleado.peticiones', draxtonContract.DRAXTON_PAGE_SURFACES[0].code]) {
      const denied = grants.map(grant => ({ ...grant, ...(grant.codigo === code ? { lectura: false, escritura: false } : {}) }))
      role.hooks.update({ ...baseRoleProps, actingUser: acting ? target : undefined, initialPermissions: denied })
      const paths = menuLeafPaths(authorizedMenu(role.value()))
      const closedPaths = code === 'empleado.portal' ? ['/empleado', '/empleado/gastos', '/empleado/nominas']
        : code === 'empleado.peticiones' ? ['/peticiones'] : [draxtonContract.DRAXTON_PAGE_SURFACES[0].path]
      for (const path of closedPaths) assert.ok(!paths.includes(path), `Denied ACL leaf cannot be added by whitelist: ${path}`)
      assert.equal(paths.length, 8 - closedPaths.length)
      for (const path of paths) assert.ok(EIGHT_MENU_PATHS.includes(path))
    }
    // Stage baseline pages need explicit ACL denies; missing adoption/surface seeds
    // alone cannot deny them. Keep the exact Own4 negative assertion unchanged.
    const deniedDraxtonPages = grants.map(grant => ({ ...grant, ...(draxtonContract.DRAXTON_PAGE_SURFACES.some(surface => surface.code === grant.codigo)
      ? { lectura: false, escritura: false, confirmar: false, exportar: false } : {}) }))
    for (const overrides of [{ permissionsAdopted: false }, { initialSurfacePermissions: [] }]) {
      role.hooks.update({ ...baseRoleProps, actingUser: acting ? target : undefined, initialPermissions: deniedDraxtonPages, ...overrides })
      assert.deepEqual([...menuLeafPaths(authorizedMenu(role.value()))].sort(), [...draxtonContract.DRAXTON_OWN_PAGES.map(s => s.path)].sort(), 'Surface/adoption evaluator still closes all four nonbaseline Draxton pages')
    }
    assert.equal(role.value().hasSurfaceAccess('/empleado/nominas'), true, 'Only the exact own payroll page is authorized')
    for (const path of ['/empleado/nominas/', '/empleado/nominas/extra', '/empleado/nominas-extra', '/empleado/gastos/aprobar', '/admin/finanzas', '/admin/proyectos', '/admin/estadisticas', '/admin/empleados/nominas', '/admin/nominas']) {
      assert.equal(role.value().hasSurfaceAccess(path), false, 'Draxton whitelist remains exact')
    }
    role.hooks.unmount()
  })
}
test('SYNTHETIC actual unrestricted Stage projection stays identical and keeps existing ordered groups/URLs', () => {
  const role = clientRig(() => { throw new Error('Native owner must not GET') }, false)
  role.mountRole({ ...baseRoleProps, actingUser: undefined, userId: ACTOR, userRole: 'SUPER_ADMIN', isArea4Owner: true })
  const value = role.value()
  assert.equal(value.hasVerifiedActingSeed, false)
  const original = actualNavigation.filterAuthorizedSidebarNavigation('staging', value.hasAccess, true, 'ordenado', value.hasSurfaceAccess, {})
  assert.deepEqual(plain(actualNavigation.filterDraxtonSidebarNavigation(original, false, true)), plain(original))
  assert.deepEqual(plain(original.map((group: any) => group.name)), ['Inicio', 'Clientes', 'Dinero', 'Proyectos', 'Equipo', 'Mi espacio', 'Herramientas'])
  const paths = menuLeafPaths(original)
  assert.ok(paths.includes('/empleado/gastos')); assert.ok(paths.includes('/admin/clientes'))
  assert.ok(paths.includes('/admin/proyectos')); assert.ok(paths.includes('/admin/empleados/nominas'))
  role.hooks.unmount()
})
for (const acting of [true, false]) {
  test(`SYNTHETIC actual SSR anchor interceptor ${acting ? 'acting' : 'native'}: Admin plus EXACT Own4 and mobile push+close`, () => {
    const role = clientRig(() => { throw new Error('Same response seed must not GET') }); role.mountRole({ ...baseRoleProps, actingUser: acting ? target : undefined })
    const menu = sidebarRig(role, { isOpen: acting })
    for (const path of ['/admin', '/admin/clientes/ggcc/draxton/organigrama', '/empleado', '/peticiones', '/empleado/gastos?tab=propios#ticket', '/empleado/nominas']) {
      const before = menu.pushes.length
      assert.equal(menu.click(path), true)
      assert.equal(menu.pushes.length, before + 1); assert.equal(menu.pushes.at(-1), path)
    }
    if (acting) for (const path of ['/empleado', '/peticiones', '/empleado/gastos', '/empleado/nominas']) {
      menu.open()
      const pushes = menu.pushes.length, closures = menu.closed.length
      assert.equal(menu.click(path, true), true); assert.equal(menu.pushes.length, pushes + 1); assert.equal(menu.pushes.at(-1), path)
      assert.equal(menu.closed.length, closures + 1); assert.equal(menu.closed.at(-1), false)
    }
    for (const path of ['/empleado/nominas/', '/empleado/nominas/extra', '/empleado/nominas-extra', '/empleado/gastos/aprobar', '/empleado/', '/peticiones/extra', '/admin-extra', 'https://external.example.test/admin', 'https://external.example.test/empleado', 'https://external.example.test/empleado/nominas', 'mailto:synthetic@example.test']) {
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

// Stage-only SSR integration: actual scope reader + actual permissions reader +
// actual async AdminLayout + actual native SSR menu. Only storage/session/runtime
// seams are injected. The resulting RoleProvider prop is inspected, not invented.
function actualFunction(path: string, name: string): string {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(declaration, `Missing real source function ${path}:${name}`)
  return declaration.getFullText(ast)
}
function actualSeedMatcher() {
  const code = ts.transpileModule(actualFunction('app/admin/layout.tsx', 'draxtonPermissionSeedMatches')
    + '\nexports.matches = draxtonPermissionSeedMatches', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} as any }
  vm.runInNewContext(code, { module, exports: module.exports, Object, Array, Map, Set })
  return module.exports.matches as (scope: any, actor: number, permissions: any, adopted: any) => boolean
}
const actualPermissionReader = loadActual('lib/admin-permissions-ssr.ts', name => {
  if (name === '@/lib/admin-permissions-ssr-contract') return seedContract
  return failDependency(name)
})
const actualPanelAccess = loadActual('lib/admin-panel-access.ts', name => {
  if (name === './area4/policy') return policy
  return failDependency(name)
})
const DENIED_CAPABILITIES = { lectura: false, escritura: false, confirmar: false, exportar: false }
function completeStageGrants() {
  // Positives are the actual Stage contract. All other rows explicitly deny.
  const codes = [...new Set(registry.AREA4_SECTION_REGISTRY.map(section => section.areaCode))]
    .filter(code => !grants.some(grant => grant.codigo === code))
  const count = draxtonContract.DRAXTON_PAGE_ACL_ROWS - grants.length
  // Stage has fewer registry codes than historical ACL rows. Remaining synthetic
  // storage rows explicitly deny; they are never authority or menu destinations.
  const denied = codes.slice(0, count)
  while (denied.length < count) denied.push(`synthetic.denied.${denied.length}`)
  return [...grants.map(grant => ({ ...grant })), ...denied.map(codigo => ({ codigo, ...DENIED_CAPABILITIES }))]
}
function stageScopeIo(options: { userId?: number; inactiveDenied?: boolean; invalidAudit?: boolean; permissions?: any[] | null } = {}) {
  const userId = options.userId ?? TARGET
  const complete = completeStageGrants()
  const user = { id: userId, activo: true, email: target.email,
    perfilAsignado: draxtonContract.DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true }
  const revision = realStageServer.draxtonPageRevision({ userId, ...user, grants: complete })
  const rows = complete.map(grant => ({ ...grant, area: { codigo: grant.codigo,
    activo: !options.inactiveDenied || grant.lectura } }))
  const events: Array<{ kind: string; id: number; args: any }> = []
  const database = {
    $queryRaw: async (query: Prisma.Sql): Promise<unknown[]> => {
      assert.match(query.sql, /ORDER BY created_at DESC LIMIT 1/)
      const requestedId = query.values[0] as number
      assert.deepEqual(query.values, [requestedId, requestedId, realStageServer.DRAXTON_PAGE_AUDIT_ORIGIN, requestedId])
      // Synthetic projection events, not physical query counts. Preserve mutable negative fixtures.
      const selectedUser = await database.usuarioAdmin.findUnique({ where: { id: requestedId } })
      const latest = await database.auditoriaPermisosArea4.findFirst({ where: { objetivoUsuarioId: requestedId, origen: realStageServer.DRAXTON_PAGE_AUDIT_ORIGIN } })
      const selectedRows = await database.permisoUsuario.findMany({ where: { usuarioId: requestedId } })
      return [{ user: selectedUser, latest, rows: selectedRows }]
    },
    usuarioAdmin: { findUnique: async (args: any) => { events.push({ kind: 'scope-user', id: args.where.id, args }); return user } },
    auditoriaPermisosArea4: { findFirst: async (args: any) => {
      events.push({ kind: 'scope-audit', id: args.where.objetivoUsuarioId, args })
      assert.equal(args.where.origen, realStageServer.DRAXTON_PAGE_AUDIT_ORIGIN)
      return { despues: { usuarioId: userId, perfilAsignado: user.perfilAsignado,
        revision: options.invalidAudit ? BODY_SENTINEL : revision } }
    } },
    permisoUsuario: {
      findMany: async (args: any) => {
        const ssr = args.where.area?.activo === true
        events.push({ kind: ssr ? 'ssr-permissions' : 'scope-permissions', id: args.where.usuarioId, args })
        if (!ssr) return rows
        if (options.permissions === null) throw new Error(BODY_SENTINEL)
        if (options.permissions !== undefined) return options.permissions.map(({ codigo, ...grant }) => ({ ...grant, area: { codigo } }))
        return rows.filter(row => row.area.activo)
      },
      count: async () => { throw new Error('Unexpected count: real SSR seed should be reused') },
    },
  }
  return { database, complete, events, userId }
}
async function actualLayoutRig(options: Parameters<typeof stageScopeIo>[0] & { adopted?: boolean; acting?: boolean; scopeUserId?: number; surfaces?: any[] } = {}) {
  const io = stageScopeIo(options)
  const reads: string[] = []
  const role = clientRig(() => { throw new Error('Strict SSR integration must not GET') })
  const ServerMenu = actualMenuModule('components/admin/server/AdminSidebarMenu.tsx').default
  const Sidebar = loadActual('components/admin/AdminSidebar.tsx', name => {
    // We inspect the returned JSX identity/props, never call this fresh client gate here.
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/dynamic') return () => () => { throw new Error('Unused SSR lazy menu') }
    if (name === 'next/navigation') return {}
    if (name === './RoleContext') return role.role
    if (name === './AdminSidebarContext') return localRequire('../components/admin/AdminSidebarContext')
    if (name === './sidebar-access-evaluator') return sidebarPolicy
    if (name === './sidebar-active') return actualMenuModule('components/admin/sidebar-active.ts')
    if (name === '@/lib/area4/surface-access-contract') return surfaceContract
    if (name === './presentation/AdminSidebarPlaceholder') return actualMenuModule('components/admin/presentation/AdminSidebarPlaceholder.tsx')
    return failDependency(name)
  }).default
  // Provider component identities are not fake SSR renderers. No providers are executed here.
  const providerIdentity = (props: any) => props.children
  const session = { user: { id: String(io.userId), name: target.nombre, email: target.email,
    role: target.rol, roles: [], userType: 'admin' }, ...(options.acting === false ? {} : { impersonation: { sessionId: KEY } }) }
  const Layout = loadActual('app/admin/layout.tsx', name => {
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === '../../lib/middleware/auth') return { requireAuth: async (area: string) => { assert.equal(area, 'admin'); reads.push('auth'); return session } }
    if (name === 'next/navigation') return { redirect: (path: string) => { throw new Error(`Unexpected SSR redirect ${path}`) } }
    if (name === '../../lib/prisma') return { __esModule: true, default: io.database }
    if (name === '../../lib/admin-panel-access') return actualPanelAccess
    if (name === '../../lib/admin-permissions-ssr-contract') return seedContract
    if (name === '../../lib/admin-permissions-ssr') return actualPermissionReader
    if (name === '@/components/admin/sidebar-access-evaluator') return sidebarPolicy
    if (name === '@/components/admin/sidebar-navigation') return actualNavigation
    if (name === '@/components/admin/server/AdminSidebarMenu') return { __esModule: true, default: ServerMenu }
    if (name === '../../components/admin/AdminSidebar') return { __esModule: true, default: Sidebar }
    if (name === '../../components/admin/RoleContext') return role.role
    if (name === '@/components/admin/DraxtonPageScope') return role.actual('components/admin/DraxtonPageScope.tsx')
    if (name === '../../components/admin/AdminSidebarContext') return { SidebarProvider: providerIdentity }
    if (name === '../../components/SessionProvider') return { __esModule: true, default: providerIdentity }
    if (name === '@/components/impersonation/ActuationProvider') return { ActuationProvider: providerIdentity }
    // M1: presentación únicamente; las comprobaciones de auth/ACL siguientes no cambian.
    if (name === '@/components/admin/mobile/AdminMobileContent') return { __esModule: true, default: providerIdentity }
    if (name === '@/components/admin/mobile/admin-shell-mobile.css' || name === '@/components/admin/mobile/admin-content-mobile.css') return {}
    if (name === '../../components/admin/AdminHeader' || name === '../../components/admin/ProtectedRoute'
      || name === '@/components/impersonation/ImpersonationBanner' || name === '../../components/finanzas/PendingTicketsNotice') {
      return { __esModule: true, default: providerIdentity }
    }
    if (name === '@/components/admin/presentation/AdminSidebarPlaceholder') return actualMenuModule('components/admin/presentation/AdminSidebarPlaceholder.tsx')
    if (name === '@/lib/area4/policy') return policy
    if (name === '@/lib/area4/payroll-access') return payrollContract
    if (name === '@/lib/area4/draxton-page-contract') return draxtonContract
    if (name === '@/lib/area4/draxton-page-server') return { ...realStageServer,
      readDraxtonPageScope: async (database: any, id: number) => {
        assert.equal(database, io.database); reads.push('scope')
        const scope = await realStageServer.readDraxtonPageScope(database, id)
        return options.scopeUserId !== undefined ? { ...scope, userId: options.scopeUserId } : scope
      } }
    if (name === '@/lib/area4/live-admin') return {
      resolveLiveAdminPrincipal: async (database: any, id: number) => { assert.equal(database, io.database); assert.equal(id, io.userId); reads.push('principal'); return { id, activo: true, rol: target.rol, roles: [] } },
      readLiveArea4Adoption: async (database: any, id: number) => { assert.equal(database, io.database); assert.equal(id, io.userId); reads.push('adoption'); return options.adopted ?? true },
    }
    if (name === '@/lib/area4/surface-access') return { readArea4SurfacePermissionSeedWithFallback: async (database: any, id: number) => {
      assert.equal(database, io.database); assert.equal(id, io.userId); reads.push('surfaces'); return options.surfaces ?? surfaceSeeds
    } }
    if (name === '@/lib/area4/surface-access-contract') return surfaceContract
    if (name === '@/lib/area4/menu-presentation') return { readArea4MenuConfiguration: async () => null, resolveArea4MenuPresentation: () => 'historico' }
    if (name === '@/lib/area1-puertas-produccion') return { importacionesCrmCerradas: () => true }
    if (name === '@/lib/finanzas/easy-access-profile') return { isEasyOnlyFinanceUser: async () => { throw new Error('Restricted scope must not invoke Easy profile lookup') } }
    if (name === '@/lib/finanzas/prototype-staging') return { getFinanceEasyProfileRuntime: async () => null, getFinanceEasyRuntimeContext: async () => ({ runtime: 'staging' }) }
    if (name === '@/lib/finanzas/conciliar-runtime') return { getConciliarRuntimeContext: async () => null }
    return failDependency(name)
  }, { process: { env: STAGE_ENV }, performance: { now: () => 0 }, console: { info() {}, error() {} } }).default
  const tree = await Layout({ children: React.createElement('strong', null, 'SYNTHETIC_LAYOUT_CHILD') })
  const roleNode = walk(tree, node => node.type === role.role.RoleProvider)[0]
  const sidebarNode = walk(tree, node => node.type === Sidebar)[0]
  return { ...io, reads, tree, role, roleNode, sidebarNode }
}
for (const inactiveDenied of [false, true]) for (const acting of [false, true]) {
  test(`SYNTHETIC Stage real SSR verified acting=${acting}, inactive denied=${inactiveDenied}: actual scope122, actual seed IO, marker, authorized menu`, async () => {
    const rig = await actualLayoutRig({ inactiveDenied, acting })
    assert.ok(rig.roleNode); assert.ok(rig.sidebarNode)
    assert.equal(rig.roleNode.props.initialActingSeedVerified, acting)
    assert.equal(rig.roleNode.props.userId, TARGET); assert.equal(rig.roleNode.props.initialPermissionsLoaded, true)
    assert.equal(rig.sidebarNode.props.initialMenuMode, 'seed')
    assert.deepEqual(rig.reads, ['auth', 'principal', 'scope', 'adoption', 'surfaces'])
    assert.ok(rig.events.every(event => event.id === TARGET))
    assert.equal(rig.events.filter(event => event.kind === 'scope-permissions').length, 1)
    assert.equal(rig.events.filter(event => event.kind === 'ssr-permissions').length, 1)
    const initialMenu = rig.sidebarNode.props.initialMenu
    assert.deepEqual(menuLeafPaths(initialMenu.props.navigation).sort(), EIGHT_MENU_PATHS.slice().sort())
    const html = renderToStaticMarkup(initialMenu)
    assert.match(html, /data-admin-sidebar-ssr/)
    assert.doesNotMatch(withoutExactOwnPayrollMenuLinks(html, 1), /href="\/admin"|href="\/admin\/clientes\/ggcc\/draxton"|nominas|payroll|\/admin\/finanzas|SYNTHETIC_LAYOUT_CHILD/)
    assert.equal(initialMenu.props.homePath, actualNavigation.sidebarAuthorizedHomeItems(initialMenu.props.navigation)[0].href)
    assert.equal(initialMenu.props.restricted, true)
    const props = { ...rig.roleNode.props, children: null }
    rig.role.mountRole(props)
    assert.equal(rig.role.value().hasVerifiedActingSeed, acting)
    assert.equal(rig.role.value().permisosLoaded, true); assert.equal(rig.role.calls.length, 0)
    const menu = sidebarRig(rig.role, { isOpen: acting })
    assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, acting ? 2 : 1)
    assert.equal(menu.lazyRenders(), 0)
    menu.hooks.unmount(); rig.role.hooks.unmount()
  })
}
const malformedSsrSeeds: Array<{ name: string; change: (rows: any[]) => any[] }> = [
  { name: 'missing-positive', change: rows => rows.filter(row => row.codigo !== grants[0].codigo) },
  { name: 'unknown-code', change: rows => [...rows, { codigo: 'synthetic.unknown', ...DENIED_CAPABILITIES }] },
  { name: 'duplicate-code', change: rows => [...rows, { ...rows[0] }] },
  { name: 'empty-code', change: rows => [{ ...rows[0], codigo: '' }, ...rows.slice(1)] },
]
for (const flag of ['lectura', 'escritura', 'confirmar', 'exportar']) {
  malformedSsrSeeds.push({ name: `changed-${flag}`, change: rows => [{ ...rows[0], [flag]: !rows[0][flag] }, ...rows.slice(1)] })
  malformedSsrSeeds.push({ name: `malformed-${flag}`, change: rows => [{ ...rows[0], [flag]: 'true' }, ...rows.slice(1)] })
}
for (const fixture of malformedSsrSeeds) {
  test(`SYNTHETIC Stage actual AdminLayout rejects ${fixture.name} before providers/content/menu`, async () => {
    const rig = await actualLayoutRig({ permissions: fixture.change(completeStageGrants()) })
    assert.equal(rig.roleNode, undefined); assert.equal(rig.sidebarNode, undefined)
    const html = renderToStaticMarkup(rig.tree)
    assert.match(html, /role="alert"/); assert.match(html, /No se pudo verificar tu acceso/)
    assert.doesNotMatch(html, /href=|SYNTHETIC_LAYOUT_CHILD|data-admin-sidebar-ssr|animate-spin|SYNTHETIC_PRIVATE_BODY_SENTINEL/)
    rig.role.hooks.unmount()
  })
}
for (const options of [{ adopted: false }, { permissions: null }, { scopeUserId: ACTOR }, { invalidAudit: true }]) {
  test(`SYNTHETIC Stage real SSR ${JSON.stringify(options)} fails closed before provider marker or children`, async () => {
    const rig = await actualLayoutRig(options)
    assert.equal(rig.roleNode, undefined); assert.equal(rig.sidebarNode, undefined)
    assert.match(renderToStaticMarkup(rig.tree), /role="alert"/)
    assert.doesNotMatch(renderToStaticMarkup(rig.tree), /href=|SYNTHETIC_LAYOUT_CHILD|data-admin-sidebar-ssr|SYNTHETIC_PRIVATE_BODY_SENTINEL/)
    rig.role.hooks.unmount()
  })
}
test('SYNTHETIC Stage exact matcher rejects nonboolean adoption and invalid or wrong-user scope; omitted negative inactive rows alone accepted', async () => {
  const io = stageScopeIo({ inactiveDenied: true })
  const scope = await realStageServer.readDraxtonPageScope(io.database, TARGET)
  const snapshot = await actualPermissionReader.readAdminPermissionsSsrWithFallback(io.database, TARGET)
  const matches = actualSeedMatcher()
  assert.equal(scope.valid, true); assert.equal(scope.grants.length, draxtonContract.DRAXTON_PAGE_ACL_ROWS)
  assert.equal(matches(scope, TARGET, snapshot, true), true)
  for (const adopted of [false, undefined, null, 'true', 1]) assert.equal(matches(scope, TARGET, snapshot, adopted), false)
  for (const invalid of [null, { ...scope, valid: false }, { ...scope, userId: ACTOR }]) assert.equal(matches(invalid, TARGET, snapshot, true), false)
  for (const rows of [null, undefined, {}, 'snapshot']) assert.equal(matches(scope, TARGET, rows, true), false)
  assert.equal(matches(scope, ACTOR, snapshot, true), false)
})
test('SYNTHETIC Stage actual SSR menu with empty authorized tree emits no root/logo link', () => {
  const ServerMenu = actualMenuModule('components/admin/server/AdminSidebarMenu.tsx').default
  const html = renderToStaticMarkup(React.createElement(ServerMenu, { navigation: [], user: MENU_USER, restricted: true }))
  assert.match(html, /data-admin-sidebar-ssr/); assert.doesNotMatch(html, /href=/)
})
for (const replay of [false, true]) {
  test(`SYNTHETIC Stage actual START ${replay ? 'replay' : 'new'} scope throw does not interrupt durable cookie/CSRF and falls closed at admin`, async () => {
    const rig = postRig({ replay, scope: new Error(BODY_SENTINEL) })
    const res = await rig.actual.POST(rig.request()); const body = await res.json()
    assert.equal(res.status, 200); assert.equal(body.ok, true); assert.equal(body.redirectTo, '/admin')
    assert.deepEqual(rig.scopeIds, [Number(rig.effectiveToken.id)])
    assert.ok(rig.events.indexOf('scope') > rig.events.indexOf(replay ? 'replay' : 'start'))
    assert.equal(res.cookies.get('__Secure-next-auth.session-token')?.value, 'synthetic-effective-cookie')
    assert.equal(body.csrfToken, 'synthetic-effective-csrf')
    assert.doesNotMatch(JSON.stringify(body), /SYNTHETIC_PRIVATE_BODY_SENTINEL/)
  })
  // DEFENSIVE token-id seam: six-row valid=true is not a Stage122 reader positive.
  test(`SYNTHETIC Stage actual START ${replay ? 'replay' : 'new'} uses result.token.id rather than request target or original actor`, async () => {
    const resultId = draxtonContract.DRAXTON_PAGE_TARGETS[1]
    const rig = postRig({ replay, resultTargetId: resultId, scope: { userId: resultId, valid: true, email: target.email, grants } })
    const res = await rig.actual.POST(rig.request()); const body = await res.json()
    assert.equal(res.status, 200); assert.equal(body.redirectTo, draxtonContract.DRAXTON_PAGE_SURFACES[0].path)
    assert.deepEqual(rig.scopeIds, [resultId]); assert.notEqual(resultId, TARGET); assert.notEqual(resultId, ACTOR)
    assert.equal(rig.effectiveToken.id, String(resultId))
    if (replay) assert.equal(rig.replays[0][1], TARGET)
    else assert.equal(rig.starts[0].targetId, TARGET)
    assert.deepEqual(body.active, rig.active)
    assert.equal(res.cookies.get('__Secure-next-auth.session-token')?.value, 'synthetic-effective-cookie')
  })
  // DEFENSIVE only: narrowed/empty valid=true are NOT real Stage122 positives.
  for (const permissions of [grants.filter(grant => grant.codigo !== grants[0].codigo), []]) {
    test(`SYNTHETIC Stage actual START ${replay ? 'replay' : 'new'} first permitted surface derives from real scope capability (${permissions.length} rows)`, async () => {
      const scope = { userId: TARGET, valid: true, email: target.email, grants: permissions }
      const rig = postRig({ replay, scope }); const res = await rig.actual.POST(rig.request()); const body = await res.json()
      const permitted = draxtonContract.DRAXTON_PAGE_SURFACES.find(surface => realStageServer.draxtonScopeCapability(scope, surface.code, 'lectura'))
      assert.equal(res.status, 200); assert.equal(body.redirectTo, permitted?.path ?? '/admin')
      assert.deepEqual(rig.scopeIds, [Number(rig.effectiveToken.id)])
      assert.ok(rig.events.indexOf('scope') > rig.events.indexOf(replay ? 'replay' : 'start'))
    })
  }
}
// Preserve the legacy Stage body literally; this is a source oracle, not a UI PASS.
test('SYNTHETIC Stage legacy Organigrama body retains literal Stage93 hash and copied connector CSS', () => {
  const source = readFileSync(new URL(`../${ORGANIGRAMA_PAGE}`, import.meta.url), 'utf8')
  const start = source.indexOf('function LegacyOrganigramaDraxtonPage() {')
  const end = source.indexOf('\nfunction ReadonlyOrganigrama(', start)
  assert.ok(start >= 0 && end > start)
  const body = source.split('function LegacyOrganigramaDraxtonPage() {\n', 2)[1]
    .split('\n\nfunction ReadonlyOrganigrama() {', 2)[0] + '\n'
  assert.equal(crypto.createHash('sha256').update(body).digest('hex'), 'a4e3157d08ce61b557693819dda15fe7dcae7cfa772be9a14597c14967836e6d')
  const css = [...source.matchAll(/__html: `([\s\S]*?)`/g)].map(match => match[1])
  assert.equal(css.length, 2); assert.equal(css[1], css[0])
})

// DTO11 compatibility uses the unchanged REAL Stage readOperationalText function.
// These are six fixtures: all-null, all-empty and mixed texts, in acting/native.
const ORG_TEXT_FIELDS = ['nombre', 'rol', 'tipoEntidad', 'empresa', 'ubicacion', 'departamento', 'especialidad'] as const
for (const acting of [true, false]) for (const kind of ['null', 'empty', 'mixed'] as const) {
  test(`SYNTHETIC Stage Org DTO11 ${kind} texts acting=${acting}: unchanged readOperationalText, no invented content`, async () => {
    const values = Object.fromEntries(ORG_TEXT_FIELDS.map((field, index) => [field,
      kind === 'null' ? null : kind === 'empty' ? '' : index % 2 ? null : '']))
    const row = orgNode('opaque empty/null', values)
    const { rig, expanded } = await mountOrg(orgPayload([row]), acting)
    assert.doesNotMatch(rig.hooks.html(), /role="alert"|Cargando…/)
    const adopted = rig.hooks.slots[0].raices[0]
    for (const field of ORG_TEXT_FIELDS) assert.equal(adopted[field], values[field], field)
    assert.deepEqual(Object.keys(adopted).sort(), ['id', ...ORG_TEXT_FIELDS, 'esColaborador', 'reportaAId', 'orden'].sort())
    assert.equal(adopted.id, row.id); assert.equal(adopted.reportaAId, null)
    assertOrgReadOnly(rig, expanded)
    rig.hooks.unmount()
  })
}
test('SYNTHETIC Stage unchanged readOperationalText actual optional semantics and required negatives', () => {
  const rig = clientRig(() => { throw new Error('Text helper must not fetch') })
  const helper = rig.actual('components/admin/DraxtonGuardiasOperational.tsx').readOperationalText
  for (const value of [null, undefined]) assert.equal(helper(value), null)
  for (const value of ['', ' ', 'opaque text']) assert.equal(helper(value), value)
  for (const value of [false, 0, {}, []]) assert.throws(() => helper(value), /campo no válido/)
  for (const value of [null, undefined, '', ' ']) assert.throws(() => helper(value, true), /campo no válido/)
  assert.equal(helper(' retained ', true), ' retained ')
  const source = actualFunction('components/admin/DraxtonGuardiasOperational.tsx', 'readOperationalText')
  assert.match(source, /if \(value == null && !required\) return null/)
  assert.match(source, /typeof value !== 'string' \|\| \(required && !value\.trim\(\)\)/)
  assert.equal(rig.calls.length, 0)
  rig.hooks.unmount()
})

for (const finish of ['success', 'denied', 'timeout', 'cancel'] as const) {
  test(`SYNTHETIC Stage real operational helper ${finish}: external abort listener and deadline cleaned, no raw body`, async () => {
    const pending = deferred()
    const reads = { count: 0 }
    const rig = clientRig(async () => finish === 'success' ? response(200, validBodies[ENDPOINTS[2]], reads)
      : finish === 'denied' ? response(403, { error: BODY_SENTINEL }, reads)
      : { ok: true, status: 200, json: () => pending.promise })
    const caller = new AbortController()
    let added = 0, removed = 0
    const add = caller.signal.addEventListener.bind(caller.signal), remove = caller.signal.removeEventListener.bind(caller.signal)
    caller.signal.addEventListener = ((...args: any[]) => { added++; return (add as any)(...args) }) as any
    caller.signal.removeEventListener = ((...args: any[]) => { removed++; return (remove as any)(...args) }) as any
    const outcome = observe(rig.actual('components/admin/DraxtonGuardiasOperational.tsx').requestOperational(ENDPOINTS[2], undefined, caller.signal))
    await microtasks()
    if (finish === 'timeout') { rig.timers.advance(15_000); await microtasks() }
    if (finish === 'cancel') { caller.abort(); await microtasks() }
    assert.equal(outcome.state, finish === 'success' ? 'fulfilled' : 'rejected')
    assert.equal(added, 1); assert.equal(removed, 1); assert.equal(rig.timers.tasks.size, 0)
    assert.equal(caller.signal.aborted, finish === 'cancel')
    assert.equal(rig.calls[0].init.signal.aborted, true)
    if (finish === 'denied') assert.equal(reads.count, 0)
    if (finish !== 'success') assert.doesNotMatch(outcome.error.message, /SYNTHETIC_PRIVATE_BODY_SENTINEL/)
    const terminal = outcome.error
    pending.resolve(validBodies[ENDPOINTS[2]]); await microtasks()
    assert.equal(outcome.error, terminal)
    rig.hooks.unmount()
  })
}
function actualStageTabs() {
  const path = 'app/admin/clientes/ggcc/draxton/layout.tsx'
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const statement = ast.statements.find(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(declaration => declaration.name.getText(ast) === 'tabs')) as ts.VariableStatement
  assert.ok(statement, 'Read the actual Stage tab catalog, not a Main navbar')
  const tabs = statement.declarationList.declarations[0].initializer as ts.ArrayLiteralExpression
  assert.ok(ts.isArrayLiteralExpression(tabs))
  return tabs.elements.map(element => {
    assert.ok(ts.isObjectLiteralExpression(element))
    const item: Record<string, string> = {}
    for (const property of element.properties) if (ts.isPropertyAssignment(property) && ts.isStringLiteral(property.initializer)) {
      item[property.name.getText(ast)] = property.initializer.text
    }
    return item
  })
}
for (const restricted of [false, true]) {
  test(`SYNTHETIC Stage real Draxton layout restricted=${restricted}: one existing tab bar, real destinations, exact ACL/surface and orange only restricted`, () => {
    const rig = clientRig(() => { throw new Error('Seed tab render must not fetch') }, restricted)
    rig.mountRole({ ...baseRoleProps, actingUser: restricted ? target : undefined })
    const context = rig.hooks.contexts.find(c => c._currentValue && 'permisosLoaded' in c._currentValue)
    assert.ok(context)
    rig.hooks.contextValues.set(context, rig.value())
    const Layout = rig.actual('app/admin/clientes/ggcc/draxton/layout.tsx').default
    const tree = Layout({ children: React.createElement('strong', null, 'SYNTHETIC_DRAXTON_CHILD') })
    const bars = walk(tree, node => node.type === 'nav')
    assert.equal(bars.length, 1)
    const links = walk(bars[0], node => typeof node.props?.href === 'string')
    const catalog = actualStageTabs()
    const expected = catalog.filter(tab => rig.value().hasAreaAccess(tab.area, 'lectura')
      && (!restricted || rig.value().hasSurfaceAccess(tab.href)))
    assert.deepEqual(links.map(link => link.props.href), expected.map(tab => tab.href))
    assert.equal(links.length, draxtonContract.DRAXTON_PAGE_SURFACES.length)
    for (const link of links) {
      assert.ok(draxtonContract.DRAXTON_PAGE_SURFACES.some(surface => surface.path === link.props.href))
      if (restricted) {
        assert.equal(link.props.prefetch, false)
        assert.match(link.props.className, /min-h-11.*border-\[#FF5300\]/)
      } else assert.match(link.props.className, /border-b-2/)
    }
    assert.equal(bars[0].props['aria-label'], restricted ? 'Apartados Draxton' : 'Tabs')
    if (restricted) assert.match(bars[0].props.className, /flex-wrap/)
    else assert.equal(bars[0].props.className, '-mb-px flex space-x-1 overflow-x-auto')
    const html = renderToStaticMarkup(tree)
    assert.match(html, /SYNTHETIC_DRAXTON_CHILD/)
    assert.doesNotMatch(html, /href="\/admin"|href="\/admin\/finanzas|href="\/empleado|href="\/peticiones|nominas/)
    assert.equal(rig.calls.length, 0)
    rig.hooks.unmount()
  })
}

// B2: fake clock measures only the local presentation read deadline. This does
// NOT measure remote response latency, cancel SQL, or verify native auth/crypto.
function assertStartBridge(rig: ReturnType<typeof postRig>, res: NextResponse, body: any, redirectTo: string, replay: boolean) {
  assert.equal(res.status, 200); assert.equal(body.ok, true); assert.equal(body.redirectTo, redirectTo)
  assert.deepEqual(body.active, rig.active); assert.deepEqual(rig.scopeIds, [Number(rig.effectiveToken.id)])
  assert.equal(body.csrfToken, 'synthetic-effective-csrf')
  assert.equal(body.grants, undefined); assert.equal(body.permissions, undefined)
  assert.match(res.headers.get('cache-control') || '', /no-store/)
  const cookie = res.cookies.get('__Secure-next-auth.session-token')!
  assert.equal(cookie.value, 'synthetic-effective-cookie'); assert.equal(cookie.httpOnly, true)
  assert.equal(cookie.secure, true); assert.equal(cookie.sameSite, 'lax'); assert.equal(cookie.path, '/'); assert.equal(cookie.maxAge, 1800)
  const csrf = res.cookies.get('__Host-synthetic-actuation-csrf')!
  assert.equal(csrf.value, body.csrfToken); assert.equal(csrf.httpOnly, true)
  assert.equal(csrf.secure, true); assert.equal(csrf.sameSite, 'strict'); assert.equal(csrf.path, '/'); assert.equal(csrf.maxAge, 600)
  for (let index = 0; index < 8; index++) {
    const chunk = res.cookies.get(`__Secure-next-auth.session-token.${index}`)!
    assert.equal(chunk.value, ''); assert.equal(chunk.maxAge, 0)
  }
  assert.equal(rig.csrfInputs.length, 1); assert.equal(rig.csrfInputs[0].token, rig.sourceToken)
  assert.equal(rig.csrfInputs[0].cookie, 'synthetic-source-csrf'); assert.equal(rig.csrfInputs[0].header, 'synthetic-source-csrf')
  assert.ok(rig.events.indexOf('scope') > rig.events.indexOf(replay ? 'replay' : 'start'))
  assert.ok(rig.events.indexOf('cookie-issuer') > rig.events.indexOf('scope'))
  assert.equal(rig.starts.length, replay ? 0 : 1); assert.equal(rig.replays.length, replay ? 1 : 0)
  if (replay) {
    assert.equal(rig.replays[0][0], rig.sourceToken); assert.deepEqual(rig.replays[0].slice(1), [TARGET, KEY, null])
    assert.ok(!rig.events.includes('owner')); assert.ok(!rig.events.includes('live-actor'))
  } else {
    assert.equal(rig.starts[0].sourceToken, rig.sourceToken); assert.equal(rig.starts[0].targetId, TARGET)
    assert.equal(rig.starts[0].idempotencyKey, KEY); assert.equal(rig.starts[0].reason, 'Prueba sintética'); assert.equal(rig.starts[0].ip, null)
    assert.ok(rig.events.indexOf('owner') < rig.events.indexOf('start')); assert.ok(rig.events.indexOf('live-actor') < rig.events.indexOf('start'))
  }
  assert.deepEqual(rig.timers.delays, [1_000]); assert.deepEqual(rig.timers.cleared, [1]); assert.equal(rig.timers.tasks.size, 0)
}
for (const replay of [false, true]) {
  for (const finish of ['pending-forever', 'late-resolve', 'late-reject'] as const) {
    test(`SYNTHETIC B2 actual START ${replay ? 'replay' : 'new'} ${finish}: 1000ms bounded read preserves ledger/cookie/CSRF`, async () => {
      const late = deferred()
      const resultId = draxtonContract.DRAXTON_PAGE_TARGETS[1]
      const rig = postRig({ replay, resultTargetId: resultId, scope: late.promise })
      const outcome = observe(rig.actual.POST(rig.request()))
      await microtasks()
      assert.equal(outcome.state, 'pending'); assert.deepEqual(rig.scopeIds, [resultId])
      assert.deepEqual(rig.timers.delays, [1_000]); assert.ok(!rig.events.includes('cookie-issuer'))
      rig.timers.advance(999); await microtasks(); assert.equal(outcome.state, 'pending')
      rig.timers.advance(1); await microtasks(); assert.equal(outcome.state, 'fulfilled')
      const res = outcome.value as NextResponse, snapshot = res.clone(), body = await res.json()
      assertStartBridge(rig, res, body, '/admin', replay)
      const headers = [...res.headers.entries()], cookies = plain(res.cookies.getAll()), events = rig.events.slice()
      const unhandled: unknown[] = []
      const onUnhandled = (error: unknown) => { unhandled.push(error) }
      process.on('unhandledRejection', onUnhandled)
      try {
        if (finish === 'late-resolve') {
          // Use a real complete Stage scope, never a fabricated valid=true positive.
          const io = stageScopeIo({ userId: resultId })
          late.resolve(await realStageServer.readDraxtonPageScope(io.database, resultId))
        } else if (finish === 'late-reject') late.reject(new Error(LATE_SENTINEL))
        await microtasks()
        // One event-loop turn observes unhandled rejection delivery; no wall-clock deadline claim.
        await new Promise<void>(resolve => setImmediate(resolve))
        assert.deepEqual(unhandled, []); assert.equal(outcome.value, res)
        assert.deepEqual([...res.headers.entries()], headers); assert.deepEqual(plain(res.cookies.getAll()), cookies)
        assert.deepEqual(rig.events, events); assert.deepEqual(JSON.parse(await snapshot.text()), body)
        assert.equal(rig.timers.tasks.size, 0); assert.deepEqual(rig.timers.cleared, [1])
      } finally { process.off('unhandledRejection', onUnhandled) }
    })
  }
  for (const [label, scope, destination] of [
    ['null-retains-EASY', null, EASY_ONLY_HOME],
    ['invalid-closed', { valid: false, grants: [] }, '/admin'],
    ['throw-closed', new Error(BODY_SENTINEL), '/admin'],
  ] as const) {
    test(`SYNTHETIC B2 actual START ${replay ? 'replay' : 'new'} ${label}: early settlement clears deadline`, async () => {
      const rig = postRig({ replay, scope }); const res = await rig.actual.POST(rig.request())
      assertStartBridge(rig, res, await res.json(), destination, replay)
      rig.timers.advance(1_000); await microtasks(); assert.equal(rig.timers.tasks.size, 0)
    })
  }
  test(`SYNTHETIC B2 actual POST ${replay ? 'replay' : 'new'} positive: REAL Stage reader, exact122 and revision receipt`, async () => {
    assert.equal(draxtonContract.DRAXTON_PAGE_ACL_ROWS, 122)
    const io = stageScopeIo()
    assert.equal(io.complete.length, 122); assert.equal(new Set(io.complete.map(row => row.codigo)).size, 122)
    assert.equal(draxtonContract.draxtonExactAcl(io.complete), true)
    for (const surface of draxtonContract.DRAXTON_PAGE_SURFACES) {
      const registered = registry.area4RegisteredSurface(surface.path, 'page')
      assert.ok(registered); assert.equal(registered.section.areaCode, surface.code)
    }
    const scope = await realStageServer.readDraxtonPageScope(io.database, TARGET)
    assert.ok(scope); assert.equal(scope.valid, true); assert.equal(scope.grants.length, 122)
    assert.equal(scope.revision, realStageServer.draxtonPageRevision({ userId: TARGET, activo: true,
      permisosArea4Vivos: true, perfilAsignado: draxtonContract.DRAXTON_PAGE_PROFILE, grants: io.complete }))
    io.events.length = 0
    const rig = postRig({ replay, scopeDatabase: io.database })
    const res = await rig.actual.POST(rig.request())
    // Independent expected path, not find()/capability logic copied from the route.
    assertStartBridge(rig, res, await res.json(), '/admin/clientes/ggcc/draxton/actualizaciones', replay)
    assert.deepEqual(io.events.map(event => event.kind), ['scope-user', 'scope-audit', 'scope-permissions'])
    assert.ok(io.events.every(event => event.id === Number(rig.effectiveToken.id)))
  })
}
for (const mutation of ['121', '123', 'duplicate122'] as const) {
  test(`SYNTHETIC B2 REAL Stage reader cardinality ${mutation}: current revision receipt cannot bless malformed ACL`, async () => {
    assert.equal(draxtonContract.DRAXTON_PAGE_ACL_ROWS, 122)
    const io = stageScopeIo(), rows = io.complete.map(row => ({ ...row }))
    if (mutation === '121') rows.pop()
    else if (mutation === '123') rows.push({ codigo: 'synthetic.extra.denied', ...DENIED_CAPABILITIES })
    else rows[rows.length - 1] = { ...rows[rows.length - 2] }
    assert.equal(rows.length, mutation === '121' ? 121 : mutation === '123' ? 123 : 122)
    assert.equal(draxtonContract.draxtonExactAcl(rows), false)
    const revision = realStageServer.draxtonPageRevision({ userId: TARGET, activo: true, permisosArea4Vivos: true,
      perfilAsignado: draxtonContract.DRAXTON_PAGE_PROFILE, grants: rows })
    io.database.permisoUsuario.findMany = async () => rows.map(row => ({ ...row, area: { codigo: row.codigo, activo: true } }))
    io.database.auditoriaPermisosArea4.findFirst = async () => ({ despues: { usuarioId: TARGET,
      perfilAsignado: draxtonContract.DRAXTON_PAGE_PROFILE, revision } })
    const scope = await realStageServer.readDraxtonPageScope(io.database, TARGET)
    assert.ok(scope); assert.equal(scope.valid, false); assert.equal(scope.grants.length, rows.length)
    const rig = postRig({ replay: false, scopeDatabase: io.database })
    const res = await rig.actual.POST(rig.request()); assertStartBridge(rig, res, await res.json(), '/admin', false)
  })
}

// This assertion inspects EACH publication BEFORE effects. It intentionally does
// not excuse a stale ACL because a later effect repairs the stabilized state.
function assertClosedPublications(role: ReturnType<typeof clientRig>, menu: ReturnType<typeof sidebarRig>, start: number) {
  const trees = role.hooks.preEffectTrees.slice(start)
  assert.ok(trees.length > 0)
  const observations = trees.map(tree => {
    assert.ok(React.isValidElement(tree))
    const value = (tree as any).props.value
    const protectedHtml = role.protectedHtml(value)
    const menuStart = menu.hooks.preEffectTrees.length
    menu.publish(value)
    const sidebarTrees = menu.hooks.preEffectTrees.slice(menuStart)
    assert.ok(sidebarTrees.length > 0)
    return { loaded: value.permisosLoaded, grants: plain(value.permisosGranulares), surfaces: plain(value.surfacePermissions),
      oldAreaAllowed: draxtonContract.DRAXTON_PAGE_SURFACES.some(surface => value.hasAreaAccess(surface.code)),
      oldSurfaceAllowed: draxtonContract.DRAXTON_PAGE_SURFACES.some(surface => value.hasSurfaceAccess(surface.path)),
      oldAclLinks: menuLeafPaths(authorizedMenu(value)).filter(path => draxtonContract.DRAXTON_PAGE_SURFACES.some(surface => surface.path === path)),
      protectedChild: protectedHtml.includes('SYNTHETIC_PROTECTED_CHILD'),
      sidebarOldTree: sidebarTrees.reduce((count, snapshot) => count + walk(snapshot, node => node === menu.initialMenu).length, 0),
      sidebarLinks: sidebarTrees.some(snapshot => /href=|data-admin-sidebar-ssr|data-stage-live-render/.test(renderToStaticMarkup(snapshot))) }
  })
  for (const observation of observations) assert.deepEqual(observation, {
    loaded: false, grants: [], surfaces: [], oldAreaAllowed: false, oldSurfaceAllowed: false,
    oldAclLinks: [], protectedChild: false, sidebarOldTree: 0, sidebarLinks: false,
  }, 'No publication may expose the previous identity ACL, Protected child or SSR tree before effect cleanup')
}
for (const transition of ['changed-acting-UID', 'local-role-preview'] as const) {
  test(`SYNTHETIC real React PRE-EFFECT Role+Sidebar+Protected ${transition}: never publish previous ACL`, () => {
    const role = clientRig(() => deferred().promise); role.mountRole({ ...baseRoleProps, isArea4Owner: true })
    const menu = sidebarRig(role, { isOpen: true }), start = role.hooks.preEffectTrees.length
    if (transition === 'changed-acting-UID') role.hooks.update({ ...baseRoleProps, isArea4Owner: true,
      actingUser: { ...target, id: TARGET + 1 } })
    else { role.value().setViewAsRole('VISOR'); role.hooks.render() }
    try { assertClosedPublications(role, menu, start) } finally { menu.hooks.unmount(); role.hooks.unmount() }
  })
}
for (const transition of ['preview-changed-UID', 'return-to-real-actor'] as const) {
  test(`SYNTHETIC real React PRE-EFFECT Role+Sidebar+Protected ${transition}: loaded prior target never leaks`, async () => {
    const pending: ReturnType<typeof deferred>[] = []
    const role = clientRig(() => { const p = deferred(); pending.push(p); return p.promise }, false)
    role.mountRole({ ...baseRoleProps, actingUser: undefined, userId: ACTOR, userRole: 'SUPER_ADMIN', isArea4Owner: true })
    const menu = sidebarRig(role, { isOpen: true, mode: 'privileged' })
    role.value().setViewAsUser(target); role.hooks.render(); menu.render()
    pending[0].resolve(response(200, validPermissionResponse())); await role.hooks.flush(); menu.render()
    assert.equal(role.value().permisosLoaded, true); assert.deepEqual(plain(role.value().permisosGranulares),
      grants.map((grant, index) => ({ ...grant, areaId: validPermissionResponse().permisos[index].areaId })))
    const start = role.hooks.preEffectTrees.length
    role.value().setViewAsUser(transition === 'preview-changed-UID' ? { ...target, id: TARGET + 1 } : null); role.hooks.render()
    try { assertClosedPublications(role, menu, start) } finally { menu.hooks.unmount(); role.hooks.unmount() }
  })
}

// Preserve the old ':drift' defensive mismatch test. These new mismatches are
// real semantic changes, signed by the SAME production signature helpers.
for (const mutation of ['code', 'lectura', 'escritura', 'confirmar', 'exportar', 'surface-id', 'surface-descriptor', 'surface-actions'] as const) {
  test(`SYNTHETIC real semantic ${mutation} signature: current ACL replaces old SSR tree, denied link never revived`, () => {
    const role = clientRig(() => { throw new Error('Same-identity seed update must not fetch') }); role.mountRole()
    const menu = sidebarRig(role, { isOpen: true }), oldSignature = roleMenuSignature(role.value())
    const changedGrants = grants.map(row => ({ ...row })), changedSurfaces = surfaceSeeds.map(row => ({ ...row }))
    if (mutation === 'code') changedGrants[0].codigo = 'synthetic.semantic.denied'
    else if (mutation === 'surface-id') changedSurfaces[0].id += ':semantic-denied'
    else if (mutation === 'surface-descriptor') changedSurfaces[0].descriptor += ':semantic-denied'
    else if (mutation === 'surface-actions') changedSurfaces[0].actions = 'E'
    else changedGrants[0][mutation] = !changedGrants[0][mutation]
    if (mutation.startsWith('surface-')) {
      // Stage baseline pages use area ACL for denial, not new-surface consent.
      // Prove the metadata-only signature changes before adding an explicit ACL denial.
      assert.notEqual(roleMenuSignature({ ...role.value(), surfacePermissions: changedSurfaces }), oldSignature)
      changedGrants[0].lectura = false
    }
    role.hooks.update({ ...baseRoleProps, initialPermissions: changedGrants, initialSurfacePermissions: changedSurfaces })
    const current = role.value(), nextSignature = roleMenuSignature(current)
    assert.notEqual(nextSignature, oldSignature)
    assert.equal(menu.props.initialPermissionSignature, oldSignature)
    const html = menu.render()
    assert.equal(walk(menu.hooks.tree, node => node === menu.initialMenu).length, 0)
    assert.doesNotMatch(html, /data-admin-sidebar-ssr/); assert.match(html, /data-stage-live-render/)
    if (['code', 'lectura', 'surface-id', 'surface-descriptor', 'surface-actions'].includes(mutation)) {
      const path = '/admin/clientes/ggcc/draxton/actualizaciones'
      assert.equal(current.hasAreaAccess(draxtonContract.DRAXTON_PAGE_SURFACES[0].code), false)
      assert.ok(!menuLeafPaths(authorizedMenu(current)).includes(path))
      assert.ok(!html.includes(`href="${path}"`), 'A semantically denied link must not survive in either viewport')
      assert.doesNotMatch(role.protectedHtml(current, path), /SYNTHETIC_PROTECTED_CHILD/)
    }
    assert.equal(role.calls.length, 0); menu.hooks.unmount(); role.hooks.unmount()
  })
}

for (const initialFailure of ['unverified-acting-seed', 'initial-acting-UID-mismatch'] as const) {
  test(`SYNTHETIC real React PRE-EFFECT initial ${initialFailure}: serialized ACL is not current before live verification`, () => {
    const role = clientRig(() => deferred().promise)
    role.mountRole({ ...baseRoleProps,
      initialActingSeedVerified: initialFailure !== 'unverified-acting-seed',
      userId: initialFailure === 'initial-acting-UID-mismatch' ? TARGET + 1 : TARGET,
    })
    const menu = sidebarRig(role, { isOpen: true })
    try {
      assertClosedPublications(role, menu, 0)
      assert.equal(role.calls.length, 1, 'A non-reusable acting seed starts exactly one live permission verification')
    } finally { menu.hooks.unmount(); role.hooks.unmount() }
  })
}
