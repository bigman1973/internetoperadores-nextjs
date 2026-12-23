import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Session } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import * as presentation from '../lib/area4/production-presentation'
import * as loginReturn from '../lib/area4/login-return'
import * as core from '../lib/area4/draxton-page-contract'
import * as navigation from '../components/admin/sidebar-navigation'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import { area4SurfaceSeedAllows } from '../lib/area4/surface-access-contract'
import { hasAccess } from '../components/admin/sidebar-access-evaluator'
import { decideProductionHome, type ProductionHomeDecision } from '../lib/area4/production-home-server'
import { DraxtonPageScopeProvider } from '../components/admin/DraxtonPageScope'
import * as scopeProvider from '../components/admin/DraxtonPageScope'
import { RoleProvider } from '../components/admin/RoleContext'
import AdminSidebarMenu from '../components/admin/server/AdminSidebarMenu'
import { renderActingDeniedPage, renderDraxtonPageDenied, renderProductionHomePage, isDocumentNavigation } from '../lib/impersonation-denied-page'
import * as deniedPage from '../lib/impersonation-denied-page'
import * as impersonationPolicy from '../lib/impersonation-policy'
import { draxtonScopeCapability } from '../lib/area4/draxton-page-server'

const origin = presentation.AREA4_PRODUCTION_ORIGIN
const env = { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production' }
const principal = { id: 1042, activo: true, rol: 'VISOR', roles: ['VISOR'] }
const grants = core.DRAXTON_PAGE_GRANTS
const personalScope = { userId: principal.id, valid: true, email: 'synthetic@example.test', revision: 'synthetic-revision', grants }
const session = { user: { id: String(principal.id), userType: 'admin', role: 'VISOR', roles: ['VISOR'], name: 'Sintético', email: 'synthetic@example.test' }, expires: '2099-01-01' } as Session
const sectionAccess = (section: string) => hasAccess({ section, effectiveRole: principal.rol, isSuperAdmin: false, isArea4Owner: false,
  isViewingAs: false, isViewingAsUser: false, viewAsRole: null, userRoles: principal.roles, viewingUser: null,
  permisosGranulares: [...grants], tienePermisosGranulares: true, permissionsAdopted: true })
const authorized = navigation.filterAuthorizedSidebarNavigation(null, sectionAccess, false, 'ordenado', href => area4SurfaceSeedAllows([], href), false, { orderedEnabled: true })
const restricted = navigation.filterDraxtonSidebarNavigation(authorized, true)
const items = navigation.sidebarAuthorizedHomeItems(restricted)
const base = { enabled: true, principal, grants, permissionsAdopted: true, rootAvailable: true, navigation: authorized, scope: null }
function load(sourcePath: string, dependencies: Record<string, unknown>) {
  const source = ts.transpileModule(readFileSync(sourcePath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText
  const exports: Record<string, any> = {}
  runInNewContext(source, { exports, React, Response, Headers, URL, URLSearchParams, process, require: (id: string) => {
    if (id === 'react') return React
    if (!(id in dependencies)) throw new Error(`Dependencia REAL no declarada de ${sourcePath}: ${id}`)
    return dependencies[id]
  } })
  return exports
}

test('Scope sparse Core real: cuatro Draxton y tres Own sólo después de ACL/surface', () => {
  assert.equal(core.draxtonExactAcl(grants), true)
  const expected = [...core.DRAXTON_PAGE_SURFACES, ...core.DRAXTON_OWN_PAGES].map(surface => surface.path).sort()
  assert.deepEqual(items.map(item => item.href).sort(), expected)
  for (const denied of ['/admin', '/admin/clientes', '/admin/clientes/ggcc/draxton', '/admin/clientes/ggcc/draxton/finanzas', '/admin/finanzas/clientes/ggcc-draxton']) {
    assert.ok(!items.some(item => item.href === denied))
  }
  const target = core.DRAXTON_PAGE_SURFACES[0].path
  const revoked = navigation.filterDraxtonSidebarNavigation(navigation.filterAuthorizedSidebarNavigation(null, sectionAccess, false, 'ordenado', href => href !== target && area4SurfaceSeedAllows([], href), false, { orderedEnabled: true }), true)
  assert.ok(!navigation.sidebarAuthorizedHomeItems(revoked).some(item => item.href === target))
  assert.deepEqual(navigation.filterDraxtonSidebarNavigation(navigation.filterAuthorizedSidebarNavigation(null, () => false, false, 'ordenado', () => true, false, { orderedEnabled: true }), true), [])
  const acting = navigation.filterDraxtonSidebarNavigation(authorized, true, true)
  assert.deepEqual(navigation.sidebarAuthorizedHomeItems(acting).map(item => item.href).sort(), expected)
})

test('HOME puro: sin admin/root no hay Dashboard, invalidación jamás legacy, firstleaf real', () => {
  const home = decideProductionHome(base)
  assert.equal(home.kind, 'home')
  if (home.kind === 'home') assert.ok(home.items.every(item => item.href !== '/admin'))
  assert.deepEqual(decideProductionHome({ ...base, grants: [], navigation: [] }), { kind: 'home', items: [], homePath: '/admin' })
  assert.equal(decideProductionHome({ ...base, grants: null }).kind, 'denied')
  assert.equal(decideProductionHome({ ...base, principal: null }).kind, 'denied')
  assert.equal(decideProductionHome({ ...base, permissionsAdopted: null }).kind, 'denied')
  assert.equal(decideProductionHome({ ...base, enabled: false, scope: { ...personalScope, valid: false } }).kind, 'denied')
  assert.equal(decideProductionHome({ ...base, scope: { ...personalScope, userId: 1043 } }).kind, 'denied')
  const first = decideProductionHome({ ...base, scope: personalScope })
  assert.equal(first.kind, 'redirect')
  if (first.kind === 'redirect') assert.equal(first.path, items[0].href)
  assert.equal(decideProductionHome({ ...base, scope: personalScope, isActing: true }).kind, 'denied', 'acting root no es rescate RSC')
  assert.equal(decideProductionHome({ ...base, grants: [{ codigo: 'admin', lectura: true, escritura: false }] }).kind, 'dashboard')
  assert.equal(decideProductionHome({ ...base, rootAvailable: false, grants: [{ codigo: 'admin', lectura: true, escritura: false }] }).kind, 'home')
})

test('app/admin/page REAL no llama al Dashboard en HOME/invalid/scope, incluido transporte RSC', async () => {
  let decision: ProductionHomeDecision = decideProductionHome(base)
  let dashboardCalls = 0
  let homeCalls = 0
  const page = load('app/admin/page.tsx', {
    '@/lib/middleware/auth': { requireAuth: async () => session },
    '@/lib/area4/dashboard-server': { readDashboardForSession: async () => { dashboardCalls++; return { synthetic: true } } },
    '@/components/admin/DashboardClient': { default: () => React.createElement('div', null, 'Dashboard legado') },
    'next/headers': { headers: async () => new Headers({ host: 'www.internetoperadores.com', 'x-forwarded-proto': 'https', rsc: '1' }) },
    'next/navigation': { redirect: (path: string) => { throw new Error(`NEXT_REDIRECT:${path}`) } },
    '@/lib/prisma': { default: {} },
    '@/lib/area4/production-home-server': { readProductionHomeForSession: async () => { homeCalls++; return decision } },
    '@/lib/area4/production-presentation': presentation,
    '@/components/admin/ProtectedRoute': { ProductionHome: ({ items: safeItems }: any) => React.createElement('nav', null, safeItems.map((item: any) => React.createElement('a', { key: item.href, href: item.href }, item.name))) },
    '@/lib/area4/draxton-page-contract': core,
  })
  const input = { searchParams: Promise.resolve({ dashboardPersona: 'should-not-be-read' }) }
  for (const next of [decideProductionHome(base), decideProductionHome({ ...base, grants: null })]) {
    decision = next
    const html = renderToStaticMarkup(await page.default(input))
    assert.doesNotMatch(html, /Dashboard legado/)
    assert.equal(dashboardCalls, 0)
  }
  decision = decideProductionHome({ ...base, scope: personalScope })
  await assert.rejects(() => page.default(input), /NEXT_REDIRECT:/)
  assert.equal(dashboardCalls, 0)
  decision = decideProductionHome({ ...base, grants: [{ codigo: 'admin', lectura: true, escritura: false }] })
  await page.default(input)
  assert.equal(dashboardCalls, 1, 'sólo permiso real admin conserva lector legado')
  assert.equal(homeCalls, 4)
})

test('ProtectedRoute REAL intersecta semilla con RoleProvider y Scope REAL sin hooks falsos', () => {
  let pathname = '/admin'
  const protectedRoute = load('components/admin/ProtectedRoute.tsx', {
    'next/navigation': { usePathname: () => pathname }, './RoleContext': { useRole: requireRole },
    '@/lib/area4/section-registry': registry, '@/lib/area4/policy': policy,
    '@/lib/area4/draxton-page-contract': core, './DraxtonPageScope': scopeProvider,
    '@/lib/area4/login-return': loginReturn,
  })
  function render(seed = items, path = '/admin') {
    pathname = path
    return renderToStaticMarkup(React.createElement(DraxtonPageScopeProvider, { restricted: true, children:
      React.createElement(RoleProvider, { userRole: principal.rol, userRoles: principal.roles, isArea4Owner: false, userId: principal.id,
        initialPermissions: [...grants], initialPermissionsLoaded: true, permissionsAdopted: true, initialSurfacePermissions: [], children:
          React.createElement(protectedRoute.default, { productionHomeEnabled: true, productionHomeItems: seed, homePath: items[0].href, children: React.createElement('div', null, 'NEVER_DASHBOARD_MODEL') }) }) }))
  }
  const html = render([...items, { name: 'No permitido', href: '/admin/clientes/ggcc/draxton/finanzas' }])
  assert.doesNotMatch(html, /NEVER_DASHBOARD_MODEL|No permitido/)
  assert.match(html, /Tus apartados/)
  const denied = render(items, '/admin/clientes/ggcc/draxton/finanzas')
  assert.match(denied, /No tienes acceso a esta página/)
  assert.match(denied, /Ir a mis apartados/)
  assert.doesNotMatch(denied, /NEVER_DASHBOARD_MODEL/)
})
import { useRole as requireRole } from '../components/admin/RoleContext'

test('SSR ordenado abre sólo ascendencia real y logo autorizado, sin prefetch', () => {
  const html = renderToStaticMarkup(React.createElement(AdminSidebarMenu, { navigation: restricted, user: { name: 'Sintético', email: 'synthetic@example.test' }, orderedEnabled: true, pathname: items[0].href, homePath: items[0].href }))
  assert.match(html, /data-admin-sidebar-group="Clientes" open=""/)
  assert.match(html, /href="\/admin\/clientes\/ggcc\/draxton\/actualizaciones"/)
  assert.doesNotMatch(html, /href="\/admin"|href="\/admin\/clientes\/ggcc\/draxton"|prefetch/)
})

function response(cookies: string[], status = 302, location = '/') {
  const headers = new Headers({ location, 'x-synthetic': 'preserved' })
  for (const cookie of cookies) headers.append('set-cookie', cookie)
  return new Response('same body', { status, statusText: 'Synthetic Redirect', headers })
}
const cookie = '__Secure-next-auth.session-token=NEW; Path=/; HttpOnly; Secure; SameSite=Lax'
const request = (method = 'GET', next = '/admin/clientes/ggcc/draxton/personal') => ({ url: `${origin}/api/auth/callback/azure-ad?next=${encodeURIComponent(next)}`, method })
test('OAuth Production exacto: nuevas sesiones/chunks Secure, todos Set-Cookie separados y cuerpo/status', async () => {
  const cookies = [cookie, '__Secure-next-auth.callback-url=old; Path=/; Secure; Expires=Wed, 01 Jan 2099 00:00:00 GMT', '__Secure-next-auth.csrf-token=csrf; Path=/; Secure']
  for (const method of ['GET', 'POST']) for (const status of [302, 303]) {
    const original = response(cookies, status)
    const result = loginReturn.preserveProductionLoginReturn(request(method), original, env)
    assert.notEqual(result, original)
    assert.equal(result.status, status)
    assert.equal(result.statusText, original.statusText)
    assert.equal(result.headers.get('location'), `${origin}/admin/clientes/ggcc/draxton/personal`)
    assert.deepEqual(result.headers.getSetCookie(), cookies)
    assert.equal(await result.text(), 'same body')
  }
  const chunks = ['__Secure-next-auth.session-token=; Max-Age=0; Secure', '__Secure-next-auth.session-token.0=NEW0; Secure; Path=/', '__Secure-next-auth.session-token.1=NEW1; Secure; Path=/']
  const result = loginReturn.preserveProductionLoginReturn(request(), response(chunks), env)
  assert.deepEqual(result.headers.getSetCookie(), chunks)
  assert.equal(result.headers.get('x-synthetic'), 'preserved')
})

test('OAuth negativos conservan MISMO Response: State/CSRF/preexistente no son sesión emitida', () => {
  for (const cookies of [[], ['__Secure-next-auth.csrf-token=csrf; Secure'], ['__Secure-next-auth.state=state; Secure'], ['next-auth.session-token=NEW; Secure'], [cookie.replace('; Secure', '')], ['__Secure-next-auth.session-token=; Secure'], ['__Secure-next-auth.session-token=NEW; Secure; Max-Age=0'], ['__Secure-next-auth.session-token=NEW; Secure; Expires=Wed, 01 Jan 2000 00:00:00 GMT']]) {
    const original = response(cookies)
    assert.equal(loginReturn.preserveProductionLoginReturn({ ...request(), cookies: { get: () => ({ value: 'preexisting' }) } }, original, env), original)
  }
  for (const url of [`${origin}/api/auth/callback/azure-ad/`, `${origin}/api/auth/callback/credentials`, `${origin}/api/auth/x/../callback/azure-ad`, `${origin}/api/auth/callback/azure-ad?error=denied`, 'http://www.internetoperadores.com/api/auth/callback/azure-ad', 'https://staging.internetoperadores.com/api/auth/callback/azure-ad']) {
    const original = response([cookie]); assert.equal(loginReturn.preserveProductionLoginReturn({ url, method: 'GET' }, original, env), original)
  }
  for (const location of ['/admin', '/?next=x', `${origin}/?next=x`, `${origin}/#x`, 'https://evil.example/']) {
    const original = response([cookie], 302, location); assert.equal(loginReturn.preserveProductionLoginReturn(request(), original, env), original)
  }
  for (const wrong of [{ VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'preview' }]) {
    const original = response([cookie]); assert.equal(loginReturn.preserveProductionLoginReturn(request(), original, wrong), original)
  }
  const original = response([cookie]); assert.equal(loginReturn.preserveProductionLoginReturn(request('PUT'), original, env), original)
  for (const unsafe of ['//evil.test', '/admin/../api/auth', '/admin%2fprivate', '/admin\\evil', '/admin#x', '/api/auth', '/login', '/', 'https://evil.test', '/admin?next=%255c']) assert.equal(loginReturn.safeLoginReturn(unsafe), '/admin')
  assert.equal(loginReturn.safeLoginReturn('/peticiones?estado=PENDIENTE'), '/peticiones?estado=PENDIENTE')
})

test('denied personal es 403 sin Location; API/RSC no se convierten en documento/home', () => {
  const document = renderDraxtonPageDenied('/peticiones?x=1&y=2')
  assert.match(document, /Ir a mis apartados/)
  assert.match(document, /href="\/peticiones\?x=1&amp;y=2"/)
  assert.doesNotMatch(document, /class="band"|id="io-exit"|<script>/)
  assert.doesNotMatch(document, /href="[^"]*<script>/)
  const denied = new Response(document, { status: 403, headers: { 'Content-Type': 'text/html' } })
  assert.equal(denied.status, 403)
  assert.equal(denied.headers.get('location'), null)
  const defaultActing = renderActingDeniedPage('Sintético')
  assert.match(defaultActing, /x-io-actuation-csrf/)
  assert.match(defaultActing, /Volver a mi usuario/)
  const scopedActing = renderActingDeniedPage('Sintético <script>', { message: core.DRAXTON_PAGE_DENIED, homePath: items[0].href, backPath: items[1].href })
  assert.match(scopedActing, /No tienes acceso a esta página/)
  assert.match(scopedActing, /class="band"|x-io-actuation-csrf/)
  assert.match(scopedActing, /Sintético &lt;script&gt;/)
  assert.match(scopedActing, /Ir a mis apartados/)
  assert.equal(isDocumentNavigation('/admin', 'GET', new Headers({ accept: 'text/html', rsc: '1' })), false)
  assert.equal(isDocumentNavigation('/api/admin', 'GET', new Headers({ accept: 'text/html' })), false)
  assert.equal(isDocumentNavigation('/admin', 'POST', new Headers({ accept: 'text/html' })), false)
  const home = renderProductionHomePage([...items, { name: 'bad', href: '//evil.test' }, { name: 'root', href: '/admin' }])
  assert.match(home, /Tus apartados/)
  assert.doesNotMatch(home, /Dashboard|href="\/admin"|evil\.test|<script>/)
})

test('wrapper auth posterior y selector header MAIN SuperAdmin&&!acting permanecen reales', () => {
  const auth = readFileSync('app/api/auth/[...nextauth]/route.ts', 'utf8')
  assert.match(auth, /await handler\(request, context\)/)
  assert.match(auth, /return preserveProductionLoginReturn\(request, response\)/)
  assert.doesNotMatch(auth, /staging-auth-bridge|__area4_same_site/)
  let superAdmin = true
  let acting = false
  const header = load('components/admin/AdminHeader.tsx', {
    'next/dynamic': { default: () => () => null }, 'next-auth/react': { useSession: () => ({ data: session }), signOut: () => {} },
    '@heroicons/react/24/outline': new Proxy({}, { get: () => () => React.createElement('svg') }),
    'next/link': { default: ({ children, ...props }: any) => React.createElement('a', props, children) },
    './AdminSidebarContext': { useSidebar: () => ({ setIsOpen: () => {} }) },
    './RoleContext': { useRole: () => ({ isSuperAdmin: superAdmin, isViewingAs: false, isViewingAsUser: false, activeRole: null, setViewAsRole: () => {}, setViewAsUser: () => {} }), ROLES_DISPONIBLES: [] },
    '@/components/impersonation/ActuationProvider': { useActuation: () => ({ canStart: true, isActing: acting }) },
    './AdminUserPreviewSelectorLoader': { loadAdminUserPreviewSelector: () => {} },
  })
  assert.match(renderToStaticMarkup(React.createElement(header.default)), /Previsualizar usuario/)
  acting = true
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(header.default)), /Previsualizar usuario/)
  acting = false; superAdmin = false
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(header.default)), /Previsualizar usuario/)
  assert.match(readFileSync('components/admin/AdminHeader.tsx', 'utf8'), /\{isSuperAdmin && !isActing && \(/)
})

/** Entire REAL proxy source, with only session/ledger/database IO synthetic.
 * No browser, OAuth, SQL or MAC acceptance is asserted by these regressions. */
function productionProxyRig(options: { acting?: boolean; invalid?: boolean; auditFailure?: boolean } = {}) {
  const events: string[] = []
  const syntheticSessionId = '00000000-0000-4000-8000-000000000001'
  const proxyEnv = { ...env, NEXTAUTH_URL: origin,
    DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway?sslmode=require' }
  const scope = options.invalid ? { ...personalScope, valid: false } : personalScope
  const claims = { sessionId: syntheticSessionId, actorId: 9001, targetId: principal.id }
  const token = { id: String(principal.id), userType: 'admin', name: 'Sintético',
    ...(options.acting ? { impersonation: claims } : {}) }
  const dependencies: Record<string, any> = {
    'next/server': { NextResponse },
    './lib/admin-render-surface': {}, './lib/finanzas/conciliar-runtime': {},
    './lib/high-risk-api-policy': {}, './lib/altas/contrato-access': {}, './lib/m365-legacy-policy': {},
    'next-auth/jwt': { getToken: async () => token },
    '@/lib/prisma': { default: {} },
    '@/lib/area4/draxton-page-contract': core,
    '@/lib/area4/draxton-page-server': {
      draxtonScopeCapability,
      readDraxtonPageScope: async () => { events.push('scope:live'); return scope },
    },
    '@/lib/area4/production-presentation': { ...presentation,
      productionPresentationEnabled: (url: string) => presentation.productionPresentationEnabled(url, proxyEnv) },
    '@/lib/impersonation-denied-page': deniedPage,
    '@/lib/impersonation-policy': impersonationPolicy,
    '@/lib/impersonation-context': { trustedRequestOrigin: () => ({ ip: null, source: 'synthetic' }) },
    '@/lib/impersonation': {
      nextAuthSessionCookieName: () => '__Secure-next-auth.session-token',
      readImpersonationClaims: (value: any) => value.impersonation ?? null,
      resolveLiveImpersonation: async (value: any) => {
        assert.equal(value, token); events.push('ledger:live')
        return { actor: { id: claims.actorId }, target: { id: claims.targetId },
          active: { sessionId: syntheticSessionId, targetName: 'Sintético' }, reason: 'synthetic' }
      },
      appendImpersonationAudit: async (entry: any) => {
        assert.equal(entry.actorId, claims.actorId); assert.equal(entry.targetId, principal.id)
        assert.equal(entry.sessionId, syntheticSessionId); events.push(`audit:${entry.outcome}`)
        if (options.auditFailure) throw new Error('SYNTHETIC_AUDIT_FAILURE')
      },
    },
  }
  const actual = readFileSync('proxy.js', 'utf8')
  const output = ts.transpileModule(actual + '\nexport { draxtonPersonalPageBoundary, impersonationBoundary };\n', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports: Record<string, any> = {}
  runInNewContext(output, { exports, Headers, URL, URLSearchParams, Response, TextDecoder, console,
    process: { env: proxyEnv }, require: (name: string) => {
      // Observational dependency only; all original IO and policy assertions remain unchanged.
      if (['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(name)) return { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} }

      if (!(name in dependencies)) throw new Error(`Dependencia REAL proxy no declarada: ${name}`)
      return dependencies[name]
    } })
  const req = (path: string, headers: Record<string, string> = {}, method = 'GET') => new NextRequest(origin + path, {
    method, headers: { accept: 'text/html', cookie: '__Secure-next-auth.session-token=synthetic', ...headers },
  })
  const dispatch = async (request: NextRequest) => options.acting
    ? exports.impersonationBoundary(request) : exports.draxtonPersonalPageBoundary(request)
  return { events, req, dispatch }
}

test('Proxy REAL: root DOC GET query0 redirects only after live scope and durable acting audit; RSC/API never rescue', async () => {
  for (const acting of [false, true]) {
    const rig = productionProxyRig({ acting })
    const document = await rig.dispatch(rig.req('/admin'))
    assert.equal(document.response.status, 307)
    assert.equal(document.response.headers.get('location'), origin + core.DRAXTON_PAGE_SURFACES[0].path)
    assert.ok(rig.events.includes('scope:live'))
    if (acting) {
      assert.deepEqual(rig.events, ['ledger:live', 'scope:live', 'audit:ATTEMPT'])
    }
    for (const [path, headers, method] of [
      ['/admin?_rsc=synthetic', {}, 'GET'], ['/admin', { rsc: '1' }, 'GET'],
      ['/admin', { 'next-router-state-tree': 'synthetic' }, 'GET'],
      ['/admin', { 'next-router-prefetch': '1' }, 'GET'],
      ['/admin', { 'next-router-segment-prefetch': 'synthetic' }, 'GET'],
      ['/admin', { 'next-action': 'synthetic' }, 'GET'],
      ['/admin', { accept: 'text/x-component' }, 'GET'],
      ['/admin', {}, 'HEAD'], ['/admin', {}, 'POST'], ['/api/admin', {}, 'GET'],
    ] as Array<[string, Record<string, string>, string]>) {
      const denied = productionProxyRig({ acting })
      const result = await denied.dispatch(denied.req(path, headers, method))
      assert.equal(result.response.status, 403, `${acting}:${path}:${method}`)
      assert.equal(result.response.headers.get('location'), null)
      assert.ok(!denied.events.includes('audit:ATTEMPT'))
    }
  }
  const failure = productionProxyRig({ acting: true, auditFailure: true })
  const result = await failure.dispatch(failure.req('/admin'))
  assert.equal(result.response.status, 503)
  assert.equal(result.response.headers.get('location'), null)
})

test('Proxy REAL: invalid scope has no home link; valid denial links only a distinct live V leaf and acting retains exit', async () => {
  for (const acting of [false, true]) {
    const invalid = productionProxyRig({ acting, invalid: true })
    const result = await invalid.dispatch(invalid.req(core.DRAXTON_PAGE_SURFACES[0].path))
    assert.equal(result.response.status, 403); assert.equal(result.response.headers.get('location'), null)
    const html = await result.response.text()
    assert.doesNotMatch(html, /Ir a mis apartados/)
    if (acting) assert.match(html, /id="io-exit"|Volver a mi usuario/)
    else assert.doesNotMatch(html, /class="band"|id="io-exit"|<script>/)

    const valid = productionProxyRig({ acting })
    const current = core.DRAXTON_PAGE_SURFACES[0].path
    const denied = await valid.dispatch(valid.req(current + '?as=synthetic'))
    assert.equal(denied.response.status, 403); assert.equal(denied.response.headers.get('location'), null)
    const validHtml = await denied.response.text()
    assert.match(validHtml, /Ir a mis apartados/)
    const destination = validHtml.match(/href="([^"]+)">Ir a mis apartados/)?.[1]
    assert.ok(destination); assert.notEqual(destination, current)
    const leaf = core.DRAXTON_PAGE_SURFACES.find(surface => surface.path === destination)
    assert.ok(leaf); assert.equal(draxtonScopeCapability(personalScope, leaf.code, 'lectura'), true)
    assert.ok(!core.DRAXTON_OWN_PAGES.some(surface => surface.path === destination))
    if (acting) assert.match(validHtml, /id="io-exit"|Volver a mi usuario/)
  }
})
