import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as Auth from 'next-auth/react'
import type { Session } from 'next-auth'
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { PathnameContext, SearchParamsContext, PathParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import ts from 'typescript'
import * as Contract from '../lib/area4/draxton-page-contract'
import * as Registry from '../lib/area4/section-registry'
import * as Policy from '../lib/area4/policy'
import * as RequestPolicy from '../lib/area4/request-policy'
import * as Payroll from '../lib/area4/payroll-access'
import * as Pages from '../lib/impersonation-denied-page'
import * as Roles from '../components/admin/RoleContext'
import * as Scope from '../components/admin/DraxtonPageScope'
import * as SurfaceContract from '../lib/area4/surface-access-contract'
import * as SeedContract from '../lib/admin-permissions-ssr-contract'
import * as SidebarAccess from '../components/admin/sidebar-access-evaluator'
import * as Navigation from '../components/admin/sidebar-navigation'
import * as ProductionDoors from '../lib/area1-puertas-produccion'
import * as ActuationContract from '../components/impersonation/contract'
import { STAGING_ACCESS_PATH } from '../lib/staging-access'
import { stagingLoginReturn, preserveStagingLoginReturn } from '../lib/area4/staging-login-return'

// SYNTHETIC ONLY: no OAuth, JWT decoding, HTTP server, mobile/browser, SQL or PII.
// getToken below projects an explicitly synthetic JWT; it is NOT authentication.
// VM executes current real functions; source-order assertions are NOT live acting acceptance.
const requireLocal = createRequire(import.meta.url)
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const STAGE = 'https://staging.internetoperadores.com'
const env = Object.freeze({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  NEXTAUTH_URL: STAGE, AREA4_OWNER_USER_ID: '3',
  DATABASE_URL: 'postgresql://io_staging_finanzas:SYNTHETIC-NOT-A-CREDENTIAL@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require' })
const first = Contract.DRAXTON_PAGE_SURFACES[0].path
const sessionCookie = '__Secure-next-auth.session-token'
const issued = `${sessionCookie}=SYNTHETIC-UNUSABLE; Path=/; HttpOnly; Secure; SameSite=Lax`
const closed = { lectura: false, escritura: false, confirmar: false, exportar: false }
const syntheticGrants = () => [...Contract.DRAXTON_PAGE_GRANTS.map(g => ({ ...g, confirmar: false, exportar: false })),
  ...Array.from({ length: 116 }, (_, i) => ({ codigo: `synthetic.denied.${String(i).padStart(3, '0')}`, ...closed }))]
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1].replaceAll('&amp;', '&'))
const noHome = (response: Response | null | undefined) => {
  assert.notEqual(response?.status, 200)
  assert.equal(response?.headers.get('location') ?? null, null)
}
function functions(path: string, names: string[]): string {
  const text = source(path)
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
  return names.map(name => {
    const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)
    assert.ok(node, `Required REAL source function: ${name}`)
    return node.getFullText(ast)
  }).join('\n')
}
function moduleVm(text: string, dependencies: Record<string, any>, globals: Record<string, any> = {}): any {
  const mod = { exports: {} }
  const code = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  runInNewContext(code, { module: mod, exports: mod.exports, URL, URLSearchParams, Headers, Response,
    NextResponse, Buffer, TextDecoder, process: { env }, ...globals, require(name: string) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name]
      if (['react', 'react/jsx-runtime', 'next/navigation', 'next/link', 'next/server', 'node:crypto', '@heroicons/react/24/outline'].includes(name)) return requireLocal(name)
      throw new Error(`Unmapped REAL dependency: ${name}`)
    } })
  return mod.exports
}
const Server = moduleVm(source('lib/area4/draxton-page-server.ts'), { './draxton-page-contract': Contract, '@prisma/client': { Prisma } })
function scopeRig(userId = 5, patch: Record<string, any> = {}) {
  const grants = patch.grants ?? syntheticGrants()
  const user = { id: userId, activo: true, email: '', permisosArea4Vivos: true, perfilAsignado: Contract.DRAXTON_PAGE_PROFILE, ...patch.user }
  const revision = Server.draxtonPageRevision({ userId, ...user, grants })
  const after = { usuarioId: userId, perfilAsignado: Contract.DRAXTON_PAGE_PROFILE, revision, ...patch.audit }
  const database = {
    $queryRaw: async (query: Prisma.Sql): Promise<unknown[]> => {
      assert.match(query.sql, /ORDER BY created_at DESC LIMIT 1/)
      assert.deepEqual(query.values, [userId, userId, Server.DRAXTON_PAGE_AUDIT_ORIGIN, userId])
      const selectedUser = await database.usuarioAdmin.findUnique({ where: { id: userId } })
      const latest = await database.auditoriaPermisosArea4.findFirst({ where: { objetivoUsuarioId: userId, origen: Server.DRAXTON_PAGE_AUDIT_ORIGIN } })
      const rows = await database.permisoUsuario.findMany({ where: { usuarioId: userId } })
      return [{ user: selectedUser, latest, rows }]
    },
    usuarioAdmin: { findUnique: async (args: any) => { assert.equal(args.where.id, userId); return user } },
    permisoUsuario: { findMany: async (args: any) => { assert.equal(args.where.usuarioId, userId)
      return grants.map((g: any) => ({ ...g, area: { codigo: g.codigo, activo: patch.areasActive !== false } })) } },
    auditoriaPermisosArea4: { findFirst: async (args: any) => {
      assert.equal(args.where.origen, Server.DRAXTON_PAGE_AUDIT_ORIGIN)
      return patch.noAudit ? null : { despues: after }
    } },
  }
  return { database, scope: () => Server.readDraxtonPageScope(database, userId) }
}
function request(path = '/admin', options: { method?: string; origin?: string; headers?: Record<string, string>; cookie?: string } = {}) {
  return new NextRequest((options.origin ?? STAGE) + path, { method: options.method ?? 'GET',
    headers: { accept: 'text/html', ...(options.cookie ? { cookie: options.cookie } : {}), ...options.headers } })
}
function proxyModule(database: any, token: any, stageEnv: Record<string, string> = env) {
  const names = ['configuredSessionCookieName', 'privateBoundary', 'draxtonHomeDestination',
    'draxtonHomeRedirectResponse', 'draxtonPageDeniedResponse', 'draxtonPersonalPageBoundary', 'area4JsonCommand', 'area4RegisteredAdminApiBoundary']
  return moduleVm(`${functions('proxy.js', names)}\nexport { ${names.join(',')} };`, {
    'next-auth/jwt': { getToken: async () => token }, '@/lib/prisma': { __esModule: true, default: database },
    '@/lib/area4/draxton-page-contract': Contract, '@/lib/area4/draxton-page-server': Server,
    '@/lib/impersonation-denied-page': Pages, '@/lib/area4/section-registry': Registry,
    '@/lib/area4/policy': Policy, '@/lib/area4/request-policy': RequestPolicy, '@/lib/area4/payroll-access': Payroll,
    './lib/staging-access': { STAGING_ACCESS_PATH },
  }, { process: { env: stageEnv }, console: { error() {} } })
}
function response(location = '/', cookies: string[] = [issued], status = 302) {
  const headers = new Headers({ Location: location, 'X-Synthetic': 'retained', Vary: 'Cookie' })
  cookies.forEach(cookie => headers.append('Set-Cookie', cookie))
  return new Response('SYNTHETIC-RESPONSE-BODY', { status, statusText: 'Synthetic Redirect', headers })
}
const setCookies = (headers: Headers): string[] => (headers as Headers & { getSetCookie(): string[] }).getSetCookie()
function callback(query = '', path = '/api/auth/callback/azure-ad', method = 'GET', cookieValues: Record<string, string> = {}, origin = STAGE) {
  return { url: origin + path + query, method, cookies: { get: (name: string) => name in cookieValues ? { value: cookieValues[name] } : undefined } }
}

test('SYNTHETIC LOGIN01 · parser real conserva sólo destinos internos seguros; Production sigue admin', () => {
  for (const value of ['/admin', first, `${first}?tab=plan&x=1`, `${STAGE}${first}?x=1`, '/peticiones']) {
    assert.equal(stagingLoginReturn(value, STAGE), value.replace(STAGE, ''))
    assert.equal(stagingLoginReturn(value, 'https://internetoperadores.com'), '/admin')
  }
  for (const value of [null, undefined, '', '/', '/?x=1', '//external.invalid/x', 'https://external.invalid/admin',
    `${STAGE}.external.invalid/admin`, `http://staging.internetoperadores.com/admin`, '/admin\\x', '/admin//x',
    '/admin/../x', '/admin/./x', '/admin/%2e%2e/x', '/admin/%2Fx', '/admin/%255Cx', '/admin#x',
    '/api', '/api/admin/x', '/api/auth/callback/azure-ad', '/login', '/login/error', STAGING_ACCESS_PATH,
    '/admin\n', '/admin\u0000', '/admin\t', `/${'x'.repeat(2049)}`]) {
    assert.equal(stagingLoginReturn(value, STAGE), '/admin', `unsafe synthetic value ${JSON.stringify(value)}`)
  }
})
test('SYNTHETIC LOGIN02 · GET/POST 302/303 reales: sólo Location cambia, todos los cookies/body se preservan', async () => {
  const cookies = ['synthetic.other=ok; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/',
    `${sessionCookie}.0=; Max-Age=0; Path=/; Secure`, `${sessionCookie}.1=; Max-Age=0; Path=/; Secure`,
    `${sessionCookie}.0=SYNTHETIC-NEW-A; Path=/; Secure; HttpOnly`, `${sessionCookie}.1=SYNTHETIC-NEW-B; Path=/; Secure; HttpOnly`]
  for (const method of ['GET', 'POST']) for (const status of [302, 303]) for (const location of ['/', STAGE + '/']) {
    const original = response(location, cookies, status)
    const originalSnapshot = original.clone()
    const result = preserveStagingLoginReturn(callback(`?next=${encodeURIComponent(first + '?tab=1')}`, undefined, method), original, env)
    assert.notEqual(result, original)
    assert.equal(new URL(result.headers.get('location')!, STAGE).pathname, first)
    assert.equal(new URL(result.headers.get('location')!, STAGE).search, '?tab=1')
    assert.deepEqual(setCookies(result.headers), setCookies(original.headers))
    assert.equal(result.status, original.status); assert.equal(result.statusText, original.statusText)
    assert.equal(result.headers.get('x-synthetic'), 'retained'); assert.equal(result.headers.get('vary'), 'Cookie')
    assert.equal(await result.clone().text(), await originalSnapshot.text())
  }
})
test('SYNTHETIC LOGIN03 · next/callback-url prioridad y cookie entera codificada una vez; no decodifica sesión', () => {
  const cases: Array<[string, Record<string, string>, string]> = [
    ['', {}, '/admin'], ['?next=https%3A%2F%2Fexternal.invalid%2Fx', {}, '/admin'],
    [`?callbackUrl=${encodeURIComponent(first)}`, {}, first],
    [`?next=${encodeURIComponent('/peticiones')}&callbackUrl=${encodeURIComponent(first)}`, {}, '/peticiones'],
    ['', { '__Secure-next-auth.callback-url': encodeURIComponent(STAGE + first + '?q=synthetic') }, first + '?q=synthetic'],
    ['', { '__Secure-next-auth.callback-url': encodeURIComponent(encodeURIComponent(STAGE + first)) }, '/admin'],
  ]
  for (const [query, values, destination] of cases) {
    const result = preserveStagingLoginReturn(callback(query, undefined, 'GET', values), response(), env)
    const url = new URL(result.headers.get('location')!, STAGE)
    assert.equal(url.pathname + url.search, destination)
  }
})
test('SYNTHETIC LOGIN04 · cualquier guarda fallida devuelve el MISMO objeto, incluso sesión preexistente', () => {
  const checks: Array<[ReturnType<typeof callback>, Response, Record<string, string>]> = [
    [callback(), response('/', []), env], [callback('', undefined, 'GET', { [sessionCookie]: 'SYNTHETIC-OLD' }), response('/', []), env],
    ...['', `${sessionCookie}=; Path=/; Secure`, `${sessionCookie}=synthetic; Path=/; HttpOnly`, `${sessionCookie}=old; Max-Age=0; Secure`,
      `${sessionCookie}=old; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure`, `${sessionCookie}.x=synthetic; Secure`,
      'next-auth.session-token=synthetic; Path=/', 'synthetic.session=synthetic; Secure'].map(c => [callback(), response('/', c ? [c] : []), env] as [ReturnType<typeof callback>, Response, Record<string, string>]),
    ...['/?x=1', '/#synthetic', '/login?error=OAuthCallback', first, 'https://external.invalid/', '/?error=OAuthCallback'].map(l => [callback(), response(l), env] as [ReturnType<typeof callback>, Response, Record<string, string>]),
    ...[200, 307, 400, 500].map(s => [callback(), response('/', [issued], s), env] as [ReturnType<typeof callback>, Response, Record<string, string>]),
    [callback('?error=OAuthCallback'), response(), env], [callback('', '/api/auth/callback/other'), response(), env],
    [callback('', '/api/auth/callback/azure-ad/'), response(), env], [callback('', undefined, 'PUT'), response(), env],
    [callback('', undefined, 'GET', {}, 'https://internetoperadores.com'), response(), env],
    [callback('', '/api/auth/callback/%61zure-ad'), response(), env], [callback('', '/api/auth/callback/x/../azure-ad'), response(), env],
    [callback('', undefined, 'GET', {}, 'http://staging.internetoperadores.com'), response(), env],
    ...[{ VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_GIT_COMMIT_REF: 'main' },
      { NEXTAUTH_URL: 'http://staging.internetoperadores.com' }].map(p => [callback(), response(), { ...env, ...p }] as [ReturnType<typeof callback>, Response, Record<string, string>]),
  ]
  checks.forEach(([req, original, fixtureEnv]) => assert.equal(preserveStagingLoginReturn(req, original, fixtureEnv), original))
  const unsupported = response(); Object.defineProperty(unsupported.headers, 'getSetCookie', { value: undefined })
  assert.equal(preserveStagingLoginReturn(callback(), unsupported, env), unsupported)
})

test('SYNTHETIC HOME01 · scope se deriva de readDraxtonPageScope/perfil/revisión/auditoría reales y 122 ACL', async () => {
  assert.equal(Contract.draxtonStageEnvironment(env), true)
  for (const userId of [5, 7]) {
    const scope = await scopeRig(userId).scope()
    assert.equal(scope.valid, true); assert.equal(scope.grants.length, 122)
    const proxy = proxyModule(scopeRig(userId).database, { id: String(userId), userType: 'admin' })
    assert.equal(proxy.draxtonHomeDestination(request(), scope, Contract, Server), first)
    assert.equal(proxy.draxtonHomeDestination(request('/admin?_rsc=SYNTHETIC_1'), scope, Contract, Server), first)
    for (const req of [request('/admin?as=5'), request('/admin?action=exportar'), request('/admin?other=1'),
      request('/admin?_rsc=bad%20value'), request(first), request('/admin', { method: 'POST' }),
      request('/admin', { method: 'HEAD' }), request('/admin', { headers: { 'next-action': 'synthetic' } })]) {
      assert.equal(proxy.draxtonHomeDestination(req, scope, Contract, Server), null)
    }
  }
  for (const patch of [{ user: { activo: false } }, { user: { permisosArea4Vivos: false } },
    { user: { perfilAsignado: 'area4:draxton-pages:unknown' } }, { audit: { revision: '0'.repeat(64) } },
    { audit: { usuarioId: 9 } }, { noAudit: true }, { areasActive: false },
    { grants: syntheticGrants().map((g, i) => i ? g : { ...g, lectura: false }) }]) {
    const rig = scopeRig(5, patch); const scope = await rig.scope(); assert.equal(scope.valid, false)
    assert.equal(proxyModule(rig.database, {}).draxtonHomeDestination(request(), scope, Contract, Server), null)
  }
  const rig = scopeRig(); const scope = await rig.scope()
  assert.equal(proxyModule(rig.database, {}, { ...env, FINANCE_STAGING_SANDBOX: '0' }).draxtonHomeDestination(request(), scope, Contract, Server), null)
  assert.equal(await scopeRig(9).scope(), null, 'REAL scope reader never identifies another ID as an adopted target')
  assert.equal(proxyModule(rig.database, {}).draxtonHomeDestination(request(), await scopeRig(9).scope(), Contract, Server), null)
  for (const fixtureEnv of [{ ...env, VERCEL_ENV: 'production' }, { ...env, VERCEL_GIT_COMMIT_REF: 'main' }, { ...env, DATABASE_URL: 'synthetic-invalid' }]) {
    assert.equal(proxyModule(rig.database, {}, fixtureEnv).draxtonHomeDestination(request(), scope, Contract, Server), null)
  }
  assert.equal(proxyModule(rig.database, {}).draxtonHomeDestination(request('/admin', { origin: 'https://other-stage.invalid' }), scope, Contract, Server), null)
})
test('SYNTHETIC HOME02 · frontera nativa REAL: sin cookie cerrada, root válido redirect, acting sin rescate de admin ni writes', async () => {
  const rig = scopeRig(); const native = proxyModule(rig.database, { id: '5', userType: 'admin' })
  const noCookie = await native.draxtonPersonalPageBoundary(request())
  assert.equal(noCookie.response, undefined); assert.equal(noCookie.nativeMutationAllowed, false)
  const result = await native.draxtonPersonalPageBoundary(request('/admin', { cookie: `${sessionCookie}=SYNTHETIC-UNUSABLE` }))
  assert.equal(result.response.status, 307); assert.equal(result.nativeMutationAllowed, false)
  assert.equal(new URL(result.response.headers.get('location')).pathname, first)
  assert.equal(result.response.headers.get('cache-control'), 'private, no-store, max-age=0')
  assert.equal(result.response.headers.get('vary'), 'Cookie')
  for (const req of [request('/admin?as=5'), request('/admin?action=exportar'), request('/admin', { method: 'POST' }),
    request('/admin', { headers: { 'next-action': 'synthetic' } })]) {
    req.cookies.set(sessionCookie, 'SYNTHETIC-UNUSABLE')
    const denied = await native.draxtonPersonalPageBoundary(req)
    assert.equal(denied.response.status, 403); assert.equal(denied.nativeMutationAllowed, false); noHome(denied.response)
  }
  const acting = proxyModule(rig.database, { id: '5', userType: 'admin', name: 'Cuenta sintética', impersonation: { synthetic: true } })
  // This sub-boundary receives a REAL valid Stage122 scope; synthetic token is NOT live MAC/ledger acceptance.
  const own = request('/empleado', { cookie: `${sessionCookie}=SYNTHETIC-UNUSABLE` })
  const ownRead = await acting.draxtonPersonalPageBoundary(own, await rig.scope())
  assert.equal(ownRead.response, undefined); assert.equal(ownRead.nativeMutationAllowed, false)
  for (const req of [request('/admin'), request(first, { method: 'POST' }), request('/admin/finanzas'),
    request('/admin/rrhh/nominas'), request('/empleado/detalle'), request('/empleado?as=5'),
    request('/empleado', { method: 'POST' }), request('/empleado/gastos', { method: 'HEAD' })]) {
    req.cookies.set(sessionCookie, 'SYNTHETIC-UNUSABLE')
    const denied = await acting.draxtonPersonalPageBoundary(req, await rig.scope())
    assert.equal(denied.response.status, 403); assert.equal(denied.nativeMutationAllowed, false); noHome(denied.response)
  }
  const invalid = scopeRig(5, { audit: { revision: 'stale' } })
  const req = request('/admin', { cookie: `${sessionCookie}=SYNTHETIC-UNUSABLE` })
  assert.equal((await proxyModule(invalid.database, { id: '5', userType: 'admin' }).draxtonPersonalPageBoundary(req)).response.status, 403)
})
test('SYNTHETIC HOME03 · orden fuente REAL: acting live/scope y ATTEMPT durable antes de redirect; no HTTP', () => {
  const personal = functions('proxy.js', ['draxtonPersonalPageBoundary'])
  const deny = personal.indexOf('if (acting && !contract.draxtonActingReadAllows')
  const home = personal.indexOf('draxtonHomeDestination(')
  assert.ok(deny >= 0 && home > deny)
  assert.match(personal.slice(deny, home), /!acting/)
  const acting = functions('proxy.js', ['impersonationBoundary'])
  const purpose = acting.indexOf('AREA4_DRAXTON_HOME_REDIRECT')
  const redirect = acting.indexOf('draxtonHomeRedirectResponse(')
  const audit = acting.lastIndexOf('await acting.appendImpersonationAudit(', purpose)
  assert.ok(purpose >= 0 && audit >= 0 && redirect > purpose)
  for (const guard of ['expectedSession !== null', 'canonicalActingPath(', "request.headers.has('next-action')", 'resolveLiveImpersonation(token)', 'readDraxtonPageScope(']) {
    assert.ok(acting.indexOf(guard) >= 0 && acting.indexOf(guard) < audit, `REAL guard before audit: ${guard}`)
  }
  assert.match(acting.slice(audit, redirect), /kind:\s*'REQUEST',\s*outcome:\s*'ATTEMPT'/)
  assert.match(acting.slice(audit, redirect), /actorId: live\.actor\.id, targetId: live\.target\.id/)
  assert.match(acting.slice(audit, redirect), /reason: live\.reason/)
  assert.match(acting, /IMPERSONATION_FAIL_CLOSED'[\s\S]*503/)
  const caller = source('proxy.js').slice(source('proxy.js').indexOf('export async function proxy('))
  const live = functions('lib/impersonation.ts', ['resolveLiveImpersonation'])
  assert.match(live, /ledger\.source_session_hash === claims\.sourceSessionHash/)
  assert.match(live, /effectiveSourceSessionHash\(token\) === claims\.sourceSessionHash/)
  assert.match(live, /readLiveImpersonationSnapshot\(claims, positiveId\(claims\.actorId\), positiveId\(claims\.targetId\)\)/)
  const liveSnapshot = functions('lib/impersonation.ts', ['readLiveImpersonationSnapshot'])
  assert.match(liveSnapshot, /LEFT JOIN usuarios_admin actor ON connection\.environment_matches AND actor\.id=\$\{actorId\}::integer/)
  assert.match(liveSnapshot, /LEFT JOIN usuarios_admin target ON connection\.environment_matches AND target\.id=\$\{targetId\}::integer/)
  assert.match(liveSnapshot, /identityFromRow\(\{ id: row\.actor_user_id, email: row\.actor_email/)
  assert.match(liveSnapshot, /identityFromRow\(\{ id: row\.target_user_id, email: row\.target_email/)
  assert.match(live, /sourceSessionMatches: sourceMatches, runtimeEnabled: impersonationActorAllowed/)
  assert.match(live, /if \(decision\.ok === false\)/)
  assert.ok(caller.indexOf('if (actingBoundary.response)') < caller.indexOf('await draxtonPersonalPageBoundary('))
  assert.equal(Contract.draxtonPageAllows('/admin'), false)
  assert.equal(Contract.draxtonActingReadAllows('/admin', 'GET', new URLSearchParams()), false)
  assert.equal(Contract.draxtonActingReadAllows('/empleado', 'GET', new URLSearchParams()), true, 'Own3 exact GET is a route contract, not an acting identity grant')
  assert.equal(Contract.draxtonActingReadAllows('/empleado', 'HEAD', new URLSearchParams()), false)
  assert.equal(Contract.draxtonActingReadAllows('/empleado/detalle', 'GET', new URLSearchParams()), false)
  assert.equal(Contract.draxtonActingReadAllows('/empleado', 'GET', new URLSearchParams('as=5')), false)
})

function rootRig(grants: any[] = [], patch: Record<string, any> = {}) {
  const user = { id: 100, activo: true, rol: 'VISOR', roles: ['VISOR'], permisosArea4Vivos: true, ...patch.user,
    permisos: grants.map(g => ({ ...g, area: { codigo: g.codigo, activo: true } })) }
  let reads = 0
  const database = { usuarioAdmin: { findUnique: async () => { reads++; if (patch.dbFailure) throw new Error('SYNTHETIC_DB_FAILURE'); return user } } }
  const proxy = proxyModule(database, { id: '100', userType: 'admin', ...(patch.acting ? { impersonation: { synthetic: true } } : {}) }, { ...env, ...patch.env })
  return { boundary: proxy.area4RegisteredAdminApiBoundary, reads: () => reads }
}
test('SYNTHETIC HOME04 · frontera live completa REAL: adopted healthy Stage+puerta, cero grants da 200 cero links sin SSR', async () => {
  const rig = rootRig(); const res = await rig.boundary(request('/admin', { cookie: 'staging-auth=authenticated' }))
  assert.equal(res.status, 200); assert.ok(rig.reads() >= 3)
  const html = await res.text(); assert.match(html, /Hola[\s\S]*Tus apartados/)
  assert.match(html, /No tienes apartados disponibles/); assert.deepEqual(hrefs(html), [])
  assert.doesNotMatch(html, /Dashboard|<script|fetch\(/)
  assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0'); assert.equal(res.headers.get('vary'), 'Cookie')
  const own = Contract.DRAXTON_OWN_PAGES[1]
  const match = Registry.area4RegisteredSurface(own.path, 'page')!
  assert.equal(match.baseline, true)
  const allowed = await rootRig([{ codigo: match.section.areaCode, ...closed, lectura: true }]).boundary(request('/admin', { cookie: 'staging-auth=authenticated' }))
  assert.deepEqual(hrefs(await allowed.text()), [own.path])
  const denied = await rootRig([{ codigo: 'empleado', ...closed, lectura: true }, { codigo: match.section.areaCode, ...closed }]).boundary(request('/admin', { cookie: 'staging-auth=authenticated' }))
  assert.deepEqual(hrefs(await denied.text()), [])
})
test('SYNTHETIC HOME05 · puerta existente precede HTML; demás métodos/query/RSC/env/identidades no reciben nuevo inicio', async () => {
  const absent = await rootRig().boundary(request())
  assert.equal(absent.status, 307)
  const door = new URL(absent.headers.get('location')); assert.equal(door.pathname, STAGING_ACCESS_PATH); assert.equal(door.searchParams.get('next'), '/admin')
  assert.doesNotMatch(await absent.text(), /Hola|Tus apartados/)
  for (const req of [request('/admin?x=1'), request('/admin?_rsc=synthetic'), request('/admin', { method: 'POST' }),
    request('/admin', { method: 'HEAD' }), request('/admin', { headers: { 'next-action': 'synthetic' } }),
    request('/admin', { headers: { rsc: '1' } }), request('/admin', { headers: { accept: 'application/json' } }),
    request('/admin', { origin: 'https://other-stage.invalid' })]) noHome(await rootRig().boundary(req))
  for (const patch of [{ acting: true }, { env: { VERCEL_ENV: 'production' } }, { env: { VERCEL_GIT_COMMIT_REF: 'main' } },
    { env: { FINANCE_STAGING_SANDBOX: '0' } }, { env: { DATABASE_URL: 'synthetic-invalid' } },
    { user: { activo: false } }, { user: { permisosArea4Vivos: false } }, { dbFailure: true }]) {
    noHome(await rootRig([], patch).boundary(request('/admin', { cookie: 'staging-auth=authenticated' })))
  }
  const live = functions('proxy.js', ['area4RegisteredAdminApiBoundary'])
  const home = live.indexOf('renderStagingHomePage(')
  assert.ok(home > live.indexOf('if (!marker?.permisosArea4Vivos)'))
  assert.ok(home > live.indexOf('if (!user?.activo)'))
  assert.ok(home > live.indexOf("request.headers.has('next-action')"))
  assert.match(live.slice(0, home), /!isImpersonating/)
})

test('SYNTHETIC DENIED01 · renderers reales opcionales, escapes, script salida/default conservados', () => {
  const native = Pages.renderDraxtonPageDenied(first)
  assert.match(native, /No tienes acceso a esta página/); assert.deepEqual(hrefs(native), [first]); assert.match(native, /Ir a mis apartados/)
  assert.deepEqual(hrefs(Pages.renderDraxtonPageDenied()), ['/empleado'])
  assert.doesNotMatch(Pages.renderDraxtonPageDenied(), /Ir a mis apartados/)
  const options = { message: 'No tienes acceso a esta página', backPath: first }
  const defaultActing = Pages.renderActingDeniedPage('Cuenta sintética', options)
  const acting = Pages.renderActingDeniedPage('SYNTHETIC <&"', { ...options, homePath: '/peticiones?q="<&' })
  const escapedBack = Pages.renderActingDeniedPage('Cuenta sintética', { ...options, backPath: '/<SYNTHETIC>' })
  assert.match(escapedBack, /\\u003cSYNTHETIC/, 'legacy backPath JS escaping must remain unchanged')
  assert.match(acting, /SYNTHETIC &lt;&amp;&quot;/); assert.match(acting, /href="\/peticiones\?q=&quot;&lt;&amp;"/)
  assert.match(acting, /No tienes acceso a esta página/); assert.doesNotMatch(defaultActing, /Ir a mis apartados/)
  assert.equal(acting.match(/<script>([\s\S]*?)<\/script>/)?.[1], defaultActing.match(/<script>([\s\S]*?)<\/script>/)?.[1])
  assert.match(defaultActing, /Volver a mi usuario/); assert.match(defaultActing, /action:'salir'/)
  assert.match(Pages.renderActingDeniedPage('Cuenta sintética'), /Esta pantalla no está disponible/)
  const home = Pages.renderStagingHomePage([]); assert.deepEqual(hrefs(home), []); assert.match(home, /No tienes apartados disponibles/)
  assert.doesNotMatch(home, /<script|fetch\(|Dashboard/)
  const item = Pages.renderStagingHomePage([{ name: '<SYNTHETIC &>', href: '/peticiones?q="&' }])
  assert.match(item, /&lt;SYNTHETIC &amp;&gt;/); assert.match(item, /href="\/peticiones\?q=&quot;&amp;"/)
})
test('SYNTHETIC DENIED02 · respuesta nativa real mantiene 403 documento y API/RSC JSON sin Location', async () => {
  const proxy = proxyModule({}, {})
  for (const req of [request('/admin/clientes'), request('/api/admin/denied'), request('/admin/clientes', { headers: { rsc: '1' } })]) {
    const res = await proxy.draxtonPageDeniedResponse(req)
    assert.equal(res.status, 403); assert.equal(res.headers.get('location'), null)
    const body = await res.text(); assert.match(body, /No tienes acceso a esta página/)
    if (req.nextUrl.pathname.startsWith('/api/') || req.headers.has('rsc')) {
      assert.match(res.headers.get('content-type')!, /application\/json/); assert.equal(JSON.parse(body).codigo, 'AREA4_DRAXTON_PAGE_DENIED')
    } else { assert.match(res.headers.get('content-type')!, /text\/html/); assert.match(body, /Ir a mis apartados/) }
  }
})

const throwingRouter = (): never => { throw new Error('SYNTHETIC SSR never navigates') }
const router: AppRouterInstance = { back: throwingRouter, forward: throwingRouter, refresh: throwingRouter,
  push: throwingRouter, replace: throwingRouter, prefetch: throwingRouter }
const roleDependencies = { './RoleContext': Roles, './DraxtonPageScope': Scope,
  '@/lib/area4/section-registry': Registry, '@/lib/area4/policy': Policy, '@/lib/area4/draxton-page-contract': Contract }
function Providers({ children, path = '/admin', role = 'VISOR', secondary = [], permissions = [], loaded = true,
  restricted = false, actingUser, roleModule = Roles }: { children: React.ReactNode; path?: string; role?: string; secondary?: string[];
  permissions?: any[]; loaded?: boolean; restricted?: boolean; actingUser?: any; roleModule?: any }) {
  const principal = { id: role === 'SUPER_ADMIN' ? 3 : 100, activo: true, rol: role, roles: secondary }
  const session: Session = { expires: '2099-01-01T00:00:00.000Z', user: {
    id: String(principal.id), name: 'Cuenta sintética', email: '', role, roles: secondary, userType: 'admin' } }
  const RoleProvider = roleModule.RoleProvider
  return <AppRouterContext.Provider value={router}><PathnameContext.Provider value={path}>
    <SearchParamsContext.Provider value={new URLSearchParams()}><PathParamsContext.Provider value={{}}>
      <Auth.SessionProvider session={session} refetchInterval={0} refetchOnWindowFocus={false}>
        <Scope.DraxtonPageScopeProvider restricted={restricted}>
          <RoleProvider userRole={role} userRoles={secondary} userId={principal.id} isArea4Owner={Policy.isArea4Owner(principal, env)}
            initialPermissions={permissions} initialPermissionsLoaded={loaded} permissionsAdopted actingUser={actingUser}>
            {children}
          </RoleProvider>
        </Scope.DraxtonPageScopeProvider>
      </Auth.SessionProvider>
    </PathParamsContext.Provider></SearchParamsContext.Provider>
  </PathnameContext.Provider></AppRouterContext.Provider>
}
const ProtectedRoute = moduleVm(source('components/admin/ProtectedRoute.tsx'), roleDependencies).default
function protectedHtml(props: Record<string, any> = {}, provider: Record<string, any> = {}) {
  return renderToStaticMarkup(<Providers {...provider}><ProtectedRoute {...props}><strong>SYNTHETIC_DASHBOARD_CHILD</strong></ProtectedRoute></Providers>)
}
test('SYNTHETIC CLIENT01 · ProtectedRoute REAL + Role/Scope/Next: Stage sin admin V saludo cero links; default intacto', t => {
  let fetches = 0; t.mock.method(globalThis, 'fetch', async () => { fetches++; throw new Error('SYNTHETIC SSR must not fetch') })
  for (const role of ['VISOR', 'GERENTE']) {
    const home = protectedHtml({ stagingHomeEnabled: true, stagingHomeName: 'Cuenta sintética' }, { role })
    assert.match(home, /Hola[\s\S]*Cuenta sintética[\s\S]*Tus apartados/)
    assert.match(home, /No tienes apartados disponibles/); assert.deepEqual(hrefs(home), [])
    assert.doesNotMatch(home, /Acceso denegado|SYNTHETIC_DASHBOARD_CHILD/)
    assert.match(protectedHtml({}, { role }), /SYNTHETIC_DASHBOARD_CHILD/)
    const loading = protectedHtml({ stagingHomeEnabled: true }, { role, loaded: false })
    assert.match(loading, /animate-spin/); assert.doesNotMatch(loading, /Acceso denegado|SYNTHETIC_DASHBOARD_CHILD|Tus apartados/)
  }
  assert.match(protectedHtml({ stagingHomeEnabled: true }, { permissions: [{ codigo: 'admin', ...closed, lectura: true }] }), /SYNTHETIC_DASHBOARD_CHILD/)
  assert.equal(fetches, 0, 'SSR effects do not run; no API or browser acceptance claim')
})
function realMenuSeed(permissions: any[]) {
  const names = ['getSidebarInitialModel', 'stagingHomeItems']
  const helpers = moduleVm(`${functions('app/admin/layout.tsx', names)}\nexport { ${names.join(',')} };`, {}, {
    filterAuthorizedSidebarNavigation: Navigation.filterAuthorizedSidebarNavigation,
    filterDraxtonSidebarNavigation: Navigation.filterDraxtonSidebarNavigation,
    getEasyOnlySidebarNavigation: Navigation.getEasyOnlySidebarNavigation,
    hasAccess: SidebarAccess.hasAccess, permissionSignature: SidebarAccess.permissionSignature,
    area4PayrollSurface: Payroll.area4PayrollSurface, area4SurfaceSeedAllows: SurfaceContract.area4SurfaceSeedAllows,
    area4SurfacePermissionSignature: SurfaceContract.area4SurfacePermissionSignature, draxtonPageAllows: Contract.draxtonPageAllows,
    importacionesCrmCerradas: () => ProductionDoors.importacionesCrmCerradas(env),
  })
  const model = helpers.getSidebarInitialModel({ userRole: 'VISOR', userRoles: ['VISOR'], easyOnly: false,
    financeEnvironment: 'staging', conciliarEnabled: true, initialPermissions: permissions,
    isArea4Owner: Policy.isArea4Owner({ id: 100, activo: true, rol: 'VISOR' }, env),
    isViewingAsUser: false, viewingUser: null, menuPresentation: 'ordenado', permissionsAdopted: true,
    surfacePermissions: [], payrollAllowed: Payroll.area4CanManagePayroll({ id: 100, activo: true, rol: 'VISOR', email: '' }), draxtonRestricted: false })
  assert.ok(model)
  return structuredClone(helpers.stagingHomeItems(model.navigation)) as { name: string; href: string }[]
}
test('SYNTHETIC CLIENT02 · seed se intersecta con registry/policy reales; hija exacta sin padre, revocación y denies', () => {
  const contact = { name: 'Contacto sintético', href: '/admin/crm/contactos' }
  const grant = { codigo: 'admin.crm.contactos', ...closed, lectura: true }
  const seed = realMenuSeed([grant]); assert.deepEqual(seed.map(item => item.href), [contact.href])
  assert.deepEqual(realMenuSeed([]), [])
  const flatten = moduleVm(`${functions('app/admin/layout.tsx', ['stagingHomeItems'])}\nexport { stagingHomeItems };`, {}).stagingHomeItems
  // Display-only navigation fixture exercises the REAL traversal, not authorization.
  const grouped = [{ name: 'Grupo sintético', children: [{ name: 'Container', href: '/admin/crm', containerOnly: true,
    subitems: [contact, { name: 'Root query', href: '/admin?x=1' }] }, contact, { name: 'Root', href: '/admin' }] }]
  assert.deepEqual(structuredClone(flatten(grouped)), [contact])
  const items = [...seed, { name: 'Root', href: '/admin' }, { name: 'Root query', href: '/admin?x=1' },
    { name: 'Denied', href: '/admin/usuarios' }, { name: 'Unknown', href: '/admin/synthetic-unregistered' }]
  const html = protectedHtml({ stagingHomeEnabled: true, stagingHomeItems: items }, { permissions: [grant] })
  assert.deepEqual(hrefs(html), [contact.href]); assert.doesNotMatch(html, /SYNTHETIC_DASHBOARD_CHILD|Acceso denegado/)
  assert.deepEqual(hrefs(protectedHtml({ stagingHomeEnabled: true, stagingHomeItems: items }, { permissions: [{ ...grant, lectura: false }] })), [])
  for (const path of ['/admin/usuarios', '/admin/clientes']) {
    const stage = protectedHtml({ stagingHomeEnabled: true }, { path })
    assert.match(stage, /Acceso denegado/); assert.match(stage, /Ir a mis apartados/); assert.deepEqual(hrefs(stage), ['/admin'])
    const prod = protectedHtml({}, { path }); assert.match(prod, /Acceso denegado/); assert.doesNotMatch(prod, /Ir a mis apartados/)
  }
  assert.match(protectedHtml({ stagingHomeEnabled: true }, { restricted: true }), /No tienes acceso a esta página/)
})
function headerHtml(role: string, options: { acting?: boolean; canStart?: boolean; secondary?: string[]; preview?: boolean } = {}) {
  const active = options.acting ? { sessionId: '00000000-0000-4000-8000-000000000001', actorName: 'Actor sintético',
    targetName: 'Destino sintético', targetId: 5, expiresAt: '2099-01-01T00:00:00.000Z' } : null
  const state = ActuationContract.parseActuationState({ enabled: true, canStart: options.canStart !== false, active })
  let slot = 0
  const hookReact = { ...React, useState: (initial: any) => React.useState(slot++ === 0 ? state : initial) }
  const actuation = moduleVm(source('components/impersonation/ActuationProvider.tsx'), {
    react: hookReact, 'next-auth/react': Auth, './contract': ActuationContract })
  function SyntheticActuation({ children }: { children: React.ReactNode }) { slot = 0; return <actuation.ActuationProvider>{children}</actuation.ActuationProvider> }
  let roleSlot = 0
  const roleModule = options.preview ? moduleVm(source('components/admin/RoleContext.tsx'), {
    ...roleDependencies, react: { ...React, useState: (initial: any) => React.useState(roleSlot++ === 0 ? 'VISOR' : initial) },
    './sidebar-access-evaluator': SidebarAccess, '@/lib/area4/surface-access-contract': SurfaceContract,
    '@/lib/admin-permissions-ssr-contract': SeedContract,
  }) : Roles
  const Header = moduleVm(source('components/admin/AdminHeader.tsx'), {
    './RoleContext': roleModule, 'next-auth/react': Auth, '@/components/impersonation/ActuationProvider': actuation,
    // Explicit display-only unused lazy selector and sidebar interaction; no role/acting booleans are stubbed.
    'next/dynamic': () => () => null, './AdminUserPreviewSelectorLoader': { loadAdminUserPreviewSelector: () => { throw new Error('Unused synthetic lazy selector') } },
    './AdminSidebarContext': { useSidebar: () => ({ setIsOpen() {} }) },
  }).default
  const actingUser = options.acting ? { id: 5, nombre: 'Destino sintético', email: '', rol: 'VISOR', roles: ['VISOR'] } : undefined
  roleSlot = 0
  return renderToStaticMarkup(<Providers role={role} secondary={options.secondary} actingUser={actingUser} roleModule={roleModule}>
    <SyntheticActuation><Header /></SyntheticActuation>
  </Providers>)
}
test('SYNTHETIC HEADER01 · Header BYTEINTACTO/providers reales: owner controles; roles secundarios y acting no abren', t => {
  let fetches = 0; t.mock.method(globalThis, 'fetch', async () => { fetches++; throw new Error('SYNTHETIC header SSR must not fetch') })
  const owner = headerHtml('SUPER_ADMIN')
  assert.match(owner, /aria-label="Previsualizar rol"/); assert.match(owner, /aria-label="Previsualizar usuario"/)
  assert.ok(hrefs(owner).includes('/admin/actuar-como'))
  for (const role of ['VISOR', 'GERENTE']) for (const secondary of [[], ['SUPER_ADMIN']]) {
    const html = headerHtml(role, { secondary })
    assert.doesNotMatch(html, /Previsualizar rol|Previsualizar usuario|Actuar como/)
  }
  for (const role of ['SUPER_ADMIN', 'VISOR']) assert.doesNotMatch(headerHtml(role, { acting: true }), /Previsualizar rol|Previsualizar usuario|Actuar como/)
  const noStart = headerHtml('SUPER_ADMIN', { canStart: false }); assert.match(noStart, /Previsualizar rol/); assert.doesNotMatch(noStart, /Actuar como/)
  const preview = headerHtml('SUPER_ADMIN', { preview: true, canStart: false }); assert.match(preview, /Previsualizar rol/); assert.match(preview, /value="VISOR" selected/); assert.doesNotMatch(preview, /Actuar como/)
  assert.equal(fetches, 0, 'only parsed synthetic display-state injection; not live HTTP/OAuth/400px/mobile')
})
test('SYNTHETIC SOURCE01 · Header/policy/registry byteidénticos; tres finales runtime autorizados y wiring limitado', () => {
  // Final authorized deltas: exact Own GET contract, verified SSR seed/terminal ACL, exact /peticiones recovery.
  // These three hashes pin the reviewed final sources; they do NOT assert byteidentity with Stage93.
  const hashes: Record<string, string> = {
    'components/admin/AdminHeader.tsx': '8f69a22488e604b392e454bc51cde1c1c6654df92d51ddde48a842bd9b01e2fd',
    'lib/area4/policy.ts': 'ff063456dc58d25575e54baf0b70ea97dae4c92f491e4c07625a2e600a3e7149',
    'lib/area4/draxton-page-contract.ts': '1e99aea882a3363b5aee7d22f43e52f85ebe0b2da132bd7cfe8dd3879e3eb429',
    'lib/area4/section-registry.ts': '265057e4dad992f8a13609ad9876d5b08b8b69c472ac38b4aff5843e57847d60',
    'components/admin/RoleContext.tsx': 'f10c70b794241e538572f92d583717b26c08264838bdbb5e9e86ba00a6c44763',
    'components/impersonation/ActuationProvider.tsx': 'aed4b657afdd2ef2ff5138305559bda715495970fd7b0c4ac50c6b4e4afb59b7',
  }
  for (const [path, hash] of Object.entries(hashes)) assert.equal(createHash('sha256').update(source(path)).digest('hex'), hash, path)
  assert.match(source('app/api/auth/[...nextauth]/route.ts'), /preserveStagingLoginReturn\(request, response\)/)
  assert.match(source('app/login/page.tsx'), /callbackUrl:\s*stagingLoginReturn\(/)
  const layout = source('app/admin/layout.tsx')
  assert.match(layout, /stagingHomeEnabled=/); assert.match(layout, /stagingHomeItems=/); assert.match(layout, /stagingHomeName=/)
  assert.match(layout, /const initialMenu = initialSidebar \? \(/, 'the restricted eligible model is no longer discarded')
  assert.match(layout, /initialMenuMode=\{initialSidebar\?\.mode \?\? 'unavailable'\}/, 'restricted seed uses the real model mode, not a forced unavailable placeholder')
  assert.doesNotMatch(source('lib/area4/staging-login-return.ts'), /from ['"](?:next-auth|@prisma|.*prisma|node:)/)
})
