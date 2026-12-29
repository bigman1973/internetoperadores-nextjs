import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import * as renderSurface from '../lib/admin-render-surface'
import * as highRiskPolicy from '../lib/high-risk-api-policy'
import * as m2Boundary from '../lib/m2/dashboard-summary-night-boundary'
import * as supportBoundary from '../lib/soporte-remoto/boundary'
import { createM2DashboardNightHttpHandler } from '../lib/m2/dashboard-summary-night-http'

type Env = m2Boundary.M2DashboardNightEnvironment
const endpoint = `${m2Boundary.M2_DASHBOARD_NIGHT_ORIGIN}${m2Boundary.M2_DASHBOARD_NIGHT_PATH}`
const bearer = 'm2-proxy-only-synthetic-bearer-not-live'
const stage: Env = Object.freeze({
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  FINANCE_STAGING_SANDBOX: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
  RENTABILIDAD_STAGING_CRON_SECRET: bearer,
})

function request(url = endpoint, method = 'POST', changes: Record<string, string | null> = {}, body?: string) {
  const headers = new Headers({ authorization: `Bearer ${bearer}`, 'content-length': '0' })
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) headers.delete(name)
    else headers.set(name, value)
  }
  return new NextRequest(url, { method, headers, ...(body === undefined ? {} : { body }) })
}

function rawEmptyQueryRequest(): NextRequest {
  // NextRequest removes a bare '?'. Preserve the native Request URL here;
  // borrow only real empty cookies/NextURL context, not a routing decision.
  const context = request()
  const raw = new Request(`${endpoint}?`, { method: 'POST', headers: context.headers })
  Object.defineProperties(raw, {
    nextUrl: { value: request(`${endpoint}?`).nextUrl },
    cookies: { value: context.cookies },
  })
  assert.equal(raw.url, `${endpoint}?`)
  assert.equal(request(`${endpoint}?`).url, endpoint, 'Framework normalization is not a boundary rejection')
  return raw as NextRequest
}

const proxySource = readFileSync(new URL('../proxy.js', import.meta.url), 'utf8')
const proxyAst = ts.createSourceFile('proxy.js', proxySource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
// The entire actual source, unchanged: no AST extraction, substitution, appended
// function override, early continuation or replacement of the subject's guards.
const proxyCode = ts.transpileModule(proxySource, {
  fileName: 'proxy.js',
  compilerOptions: { allowJs: true, module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText

function harness(delta: Env = {}) {
  // Explicit, frozen environment; never spread/read process.env or load dotenv.
  const env: Env = Object.freeze({ ...stage, ...delta })
  const imports: string[] = []
  const authCookies: number[] = []
  const violations: string[] = []
  function forbidden(operation: string): never {
    violations.push(operation)
    throw new Error(`Unexpected synthetic dependency/I/O: ${operation}`)
  }
  const noDatabase = new Proxy({}, { get: (_target, key) => forbidden(`prisma.${String(key)}`) })
  const modules: Record<string, unknown> = {
    'next/server': { NextResponse }, // Actual NextResponse, including .next().
    './lib/admin-render-surface': renderSurface,
    './lib/high-risk-api-policy': highRiskPolicy,
    './lib/m2/dashboard-summary-night-boundary': m2Boundary, // Native export; never always-true.
    './lib/soporte-remoto/boundary': supportBoundary, // Original M18 contracts, not a broad cron grant.
    './lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => null },
    './lib/altas/contrato-access': { hasAltaContractCapability: () => forbidden('alta capability') },
    './lib/m365-legacy-policy': {
      m365LegacyLocalSandboxEnabled: () => false,
      isM365LegacyLocalActivity: () => false,
      m365LegacyMailRouteFromPath: () => false,
      m365LegacyPendingBody: () => forbidden('M365 pending body'),
    },
    './lib/area1-m365': { m365FichaLecturaRequestAllowed: () => false },
    './lib/grandes-cuentas-informes/boundary': { reportsHistoryStagePostAllowed: () => false },
    './lib/finanzas/m9-stage-boundary': { m9StagePostAllowed: () => false },
    './lib/m17/boundary': { m17StageWriteAllowed: () => false },
    '@/lib/m16/boundary': { m16QuestionPostAllowed: () => false },
    'next-auth/jwt': { getToken: async ({ req }: { req: NextRequest }) => {
      authCookies.push(req.cookies.getAll().length)
      return null // No JWT, fabricated user, permissions, sessions or cookies.
    } },
    '@/lib/finanzas/easy-access-profile': { isEasyOnlyFinanceUser: () => forbidden('live profile without identity') },
    '@/lib/finanzas/easy-access-core': { easyOnlyRequestAllowed: () => forbidden('easy profile access') },
    '@/lib/prisma': { __esModule: true, default: noDatabase },
    // Only needed for a stale acting-form negative. The actual proxy evaluates
    // its stale-session if; these foreign adapters provide no identity/claims.
    '@/lib/impersonation-policy': { IMPERSONATION_UUID: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i },
    '@/lib/impersonation': {
      nextAuthSessionCookieName: () => 'next-auth.session-token',
      readImpersonationClaims: (token: unknown) => {
        assert.equal(token, null)
        return null
      },
    },
    '@/lib/impersonation-context': {},
  }
  const module = { exports: {} as { proxy: (input: NextRequest) => Promise<NextResponse> } }
  vm.runInNewContext(proxyCode, {
    module, exports: module.exports, Headers, URL, performance,
    process: { env },
    console: { info: () => forbidden('unexpected console.info'), error: () => forbidden('caught dependency error') },
    fetch: () => forbidden('network fetch'),
    require(name: string) {
      imports.push(name)
      if (!Object.hasOwn(modules, name)) return forbidden(`require(${name})`)
      return modules[name]
    },
  }, { filename: 'proxy.js.m2-night-synthetic', timeout: 1000 })
  return {
    env, imports, authCookies,
    async run(input: NextRequest) {
      try { return await module.exports.proxy(input) }
      finally {
        // Even when a real fail-closed catch absorbs an unexpected require/DB
        // error, it must fail this test, not masquerade as a valid negative.
        assert.deepEqual(violations, [], 'No unexpected import, DB, network or swallowed error')
      }
    },
  }
}

function assertNext(reply: NextResponse) {
  assert.ok(reply instanceof NextResponse)
  assert.equal(reply.status, 200)
  assert.equal(reply.headers.get('x-middleware-next'), '1')
  assert.equal(reply.headers.get('set-cookie'), null)
}

async function assertBlocked(reply: NextResponse, code = 'FINANCE_EXTERNAL_ACTIONS_DISABLED') {
  assert.ok(reply instanceof NextResponse)
  assert.equal(reply.status, 403)
  assert.equal(reply.headers.get('x-middleware-next'), null)
  assert.match(reply.headers.get('cache-control') ?? '', /private.*no-store/)
  assert.equal((await reply.json()).codigo, code)
}

async function assertHandlerRejects(input: Request, env: Env, status = 404, code = 'M2_NIGHT_STAGE_ONLY') {
  let clockCalls = 0, runtimeLoads = 0
  const handler = createM2DashboardNightHttpHandler({
    env,
    now: () => { clockCalls++; throw new Error('Must reject before clock/engine') },
    loadRuntime: async () => { runtimeLoads++; throw new Error('Engine must never load') },
  })
  const reply = await handler(input)
  assert.equal(reply.status, status)
  assert.deepEqual(await reply.json(), { code })
  assert.match(reply.headers.get('cache-control') ?? '', /private.*no-store/)
  assert.equal(clockCalls, 0)
  assert.equal(runtimeLoads, 0)
}

function compact(node: ts.Node | string) {
  return (typeof node === 'string' ? node : node.getText(proxyAst)).replace(/\s+/g, '')
}
const proxyFunction = proxyAst.statements.find((node): node is ts.FunctionDeclaration =>
  ts.isFunctionDeclaration(node) && node.name?.text === 'proxy')!
assert.ok(proxyFunction?.body)
const proxyBody = proxyFunction.body!
function variable(name: string) {
  const matches = proxyBody.statements.filter(ts.isVariableStatement)
    .flatMap(statement => [...statement.declarationList.declarations])
    .filter(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name)
  assert.equal(matches.length, 1, `Unique real declaration ${name}`)
  return matches[0]
}
function gate(prefix: string) {
  const matches = proxyBody.statements.filter((node): node is ts.IfStatement =>
    ts.isIfStatement(node) && node.expression.getText(proxyAst).startsWith(prefix))
  assert.equal(matches.length, 1, `Unique real gate ${prefix}`)
  return matches[0]
}
function identifiers(root: ts.Node, name: string) {
  const found: ts.Identifier[] = []
  function visit(node: ts.Node) {
    if (ts.isIdentifier(node) && node.text === name) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(root)
  return found
}
const sandboxGate = gate("process.env.FINANCE_STAGING_SANDBOX === '1'")
const externalGate = gate("process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED === '1'")
const readonlyGate = gate("process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1'")

test('M2 AST: boundary exacto y sólo tres referencias negativas en los if reales Stage/externo; readonly intacto', () => {
  const declaration = variable('m2DashboardNightAllowed')
  assert.equal(compact(declaration.initializer!), compact(`request.nextUrl.pathname === '/api/cron/m2-dashboard-night'
    && !trustedHeaders.has(IMPERSONATION_HEADER)
    && (await import('./lib/m2/dashboard-summary-night-boundary')).m2DashboardNightRequestAllowed(request, process.env)`))
  assert.ok(declaration.pos < sandboxGate.pos && sandboxGate.pos < externalGate.pos && externalGate.pos < readonlyGate.pos)
  const refs = identifiers(proxyBody, 'm2DashboardNightAllowed')
  assert.equal(refs.length, 4) // Declaration plus exactly three uses; no early return.
  assert.equal(identifiers(sandboxGate, 'm2DashboardNightAllowed').length, 2)
  assert.equal(identifiers(externalGate, 'm2DashboardNightAllowed').length, 1)
  assert.equal(identifiers(readonlyGate, 'm2DashboardNightAllowed').length, 0)
  for (const ref of refs.slice(1)) {
    assert.ok(ts.isPrefixUnaryExpression(ref.parent) && ref.parent.operator === ts.SyntaxKind.ExclamationToken)
    let containingIf: ts.Node | undefined = ref.parent
    while (containingIf && !ts.isIfStatement(containingIf)) containingIf = containingIf.parent
    assert.ok(containingIf && ts.isIfStatement(containingIf))
    assert.ok(ref.pos >= containingIf.expression.pos && ref.end <= containingIf.expression.end)
  }
  const sandboxIf = sandboxGate.thenStatement
  assert.ok(ts.isBlock(sandboxIf))
  const stop = sandboxIf.statements.find((node): node is ts.IfStatement =>
    ts.isIfStatement(node) && identifiers(node.expression, 'm2DashboardNightAllowed').length === 2)!
  assert.ok(stop)
  assert.equal(compact(stop.expression), compact(`(path.startsWith('/api/cron/')
    && !(path === '/api/cron/rentabilidad-daily' && request.method === 'GET')
    && !m10LocalStageAllowed && !supportDownloadsAllowed && !m2DashboardNightAllowed)
    || (mutating && !allowed && !supportDownloadsAllowed && !m2DashboardNightAllowed)`))
  assert.doesNotMatch(readonlyGate.getText(proxyAst), /m2DashboardNightAllowed|supportDownloadsAllowed/)
})

test('M2 proxy completo: POST vacío canónico atraviesa cron + mutación Stage + externo y produce NextResponse.next real', async () => {
  const input = request()
  assert.equal(input.body, null)
  assert.equal(input.headers.get('content-length'), '0')
  assert.deepEqual(input.cookies.getAll(), [])
  assert.equal(m2Boundary.m2DashboardNightRequestAllowed(input, stage), true)
  const h = harness()
  assertNext(await h.run(input))
  assert.equal(h.imports.filter(name => name === './lib/m2/dashboard-summary-night-boundary').length, 1)
  assert.ok(h.imports.includes('@/lib/m16/boundary'), 'Evaluated actual Stage block')
  assert.deepEqual(h.authCookies, [0], 'Anonymous live-profile check still ran; no cookie/token granted')
  assert.equal(h.imports.includes('@/lib/prisma'), false)
  assert.equal(h.imports.includes('./lib/soporte-remoto/boundary'), false)
  // .next is routing only. No handler/motor invocation or live ACL/DB proof.
})

test('M2 causal: externo independiente también exige boundary nativo sin depender del sandbox Stage', async () => {
  const h = harness({ FINANCE_STAGING_SANDBOX: undefined })
  const input = request()
  assert.equal(m2Boundary.m2DashboardNightRequestAllowed(input, h.env), false)
  await assertBlocked(await h.run(input))
  assert.equal(h.imports.includes('@/lib/m16/boundary'), false)
  assert.equal(h.authCookies.length, 0)
  await assertHandlerRejects(request(), h.env)
})

test('M2 negativas reales: Production/main/feature, flags ausentes y readonly no habilitan el POST', async () => {
  const cases: [string, Env][] = [
    ['Production', { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }],
    ['Preview main', { VERCEL_GIT_COMMIT_REF: 'main' }],
    ['Preview feature', { VERCEL_GIT_COMMIT_REF: 'feature/synthetic' }],
    ['sin entorno', { VERCEL_ENV: undefined }],
    ['sin rama', { VERCEL_GIT_COMMIT_REF: undefined }],
    ['sandbox ausente', { FINANCE_STAGING_SANDBOX: undefined }],
    ['sandbox apagado', { FINANCE_STAGING_SANDBOX: '0' }],
    ['readonly financiero', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
    ['readonly IO', { IO_PRODUCTION_READ_ONLY: '1' }],
  ]
  for (const [name, delta] of cases) {
    const h = harness(delta)
    assert.equal(m2Boundary.m2DashboardNightRequestAllowed(request(), h.env), false, name)
    await assertBlocked(await h.run(request()))
    await assertHandlerRejects(request(), h.env)
  }
})

test('M2 readonly financiero conserva su propio bloqueo cron aun sin sandbox ni externo', async () => {
  const h = harness({ FINANCE_STAGING_SANDBOX: undefined, FINANCE_EXTERNAL_ACTIONS_DISABLED: undefined,
    FINANCE_DEPLOYMENT_READ_ONLY: '1' })
  await assertBlocked(await h.run(request()), 'FINANCE_DEPLOYMENT_READ_ONLY')
  await assertHandlerRejects(request(), h.env)
})

test('M2 transporte: host/path/método/query/content-type/cookie y headers de actuación son rechazados', async () => {
  const cases: [string, () => NextRequest][] = [
    ['host ajeno', () => request(endpoint.replace('staging.internetoperadores.com', 'synthetic.invalid'))],
    ['host sufijado', () => request(endpoint.replace('staging.internetoperadores.com', 'staging.internetoperadores.com.synthetic.invalid'))],
    ['HTTP', () => request(endpoint.replace('https:', 'http:'))],
    ['puerto', () => request(endpoint.replace('.com/', '.com:444/'))],
    ['path vecino', () => request(`${endpoint}-other`)],
    ['slash final', () => request(`${endpoint}/`)],
    ['query', () => request(`${endpoint}?synthetic=1`)],
    ['query vacía preservada en Request nativo', rawEmptyQueryRequest],
    ...['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE'].map(method =>
      [method, () => request(endpoint, method)] as [string, () => NextRequest]),
    ['content-type', () => request(endpoint, 'POST', { 'content-type': 'application/json' })],
    ['content-type vacío', () => request(endpoint, 'POST', { 'content-type': '' })],
    ['cookie no-auth', () => request(endpoint, 'POST', { cookie: 'synthetic-unrelated=1' })],
    ['cookie vacío', () => request(endpoint, 'POST', { cookie: '' })],
    ['acting context del cliente', () => request(endpoint, 'POST', { 'x-io-impersonation-context': 'synthetic-untrusted' })],
    ['next-action', () => request(endpoint, 'POST', { 'next-action': 'synthetic' })],
    ['transfer-encoding', () => request(endpoint, 'POST', { 'transfer-encoding': 'chunked' })],
    ...['1', '-1', '1e2', ''].map(length =>
      [`content-length=${length}`, () => request(endpoint, 'POST', { 'content-length': length })] as [string, () => NextRequest]),
  ]
  for (const [name, make] of cases) {
    const h = harness()
    assert.equal(m2Boundary.m2DashboardNightRequestAllowed(make(), h.env), false, name)
    await assertBlocked(await h.run(make()))
    await assertHandlerRejects(make(), h.env)
  }
})

test('M2 acting: stale-session real del proxy falla antes de importar boundary o dar autoridad', async () => {
  const make = () => request(endpoint, 'POST', { 'x-io-acting-session': '00000000-0000-4000-8000-000000000001' })
  const h = harness()
  assert.equal(m2Boundary.m2DashboardNightRequestAllowed(make(), h.env), false)
  await assertBlocked(await h.run(make()), 'IMPERSONATION_STALE_SESSION_DENIED')
  assert.equal(h.imports.includes('./lib/m2/dashboard-summary-night-boundary'), false)
  assert.deepEqual(h.authCookies, [0])
  await assertHandlerRejects(make(), h.env)
})

test('M2 rutas cron vecinas no se abren en Stage ni con todos los gates externos cerrados', async () => {
  const neighbours = [
    '/api/cron/m2-dashboard', '/api/cron/m2-dashboard-night/extra', '/api/cron/finance-sync-worker',
    '/api/cron/finance-sync-daily', '/api/cron/asistente-informe', '/api/cron/otro-cron',
  ]
  for (const path of neighbours) for (const method of ['POST', 'GET']) {
    const h = harness()
    const url = `${m2Boundary.M2_DASHBOARD_NIGHT_ORIGIN}${path}`
    await assertBlocked(await h.run(request(url, method)))
    assert.equal(h.imports.includes('./lib/m2/dashboard-summary-night-boundary'), false)
    await assertHandlerRejects(request(url, method), h.env)
  }
})

test('M2 legacy Production: proxy puede continuar sin gates; handler real rechaza 404 antes del motor', async () => {
  // Do NOT claim the historical Production path is denied by proxy: with its
  // deployment gates off, non-finance APIs retain their own handler auth/boundary.
  for (const delta of [
    { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
    { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' },
    { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/synthetic' },
  ]) {
    const h = harness({ ...delta, FINANCE_STAGING_SANDBOX: undefined, FINANCE_EXTERNAL_ACTIONS_DISABLED: undefined })
    assertNext(await h.run(request()))
    assert.equal(m2Boundary.m2DashboardNightRequestAllowed(request(), h.env), false)
    await assertHandlerRejects(request(), h.env)
  }
})

test('M2 .next no implica auth: sin Bearer o incorrecto pasa transporte pero handler exige credencial sintética', async () => {
  for (const authorization of [null, 'Bearer incorrect-synthetic']) {
    const make = () => request(endpoint, 'POST', { authorization })
    const h = harness()
    assert.equal(m2Boundary.m2DashboardNightRequestAllowed(make(), h.env), true)
    assertNext(await h.run(make()))
    await assertHandlerRejects(make(), h.env, 401, 'M2_NIGHT_UNAUTHORIZED')
  }
})

test('M2 .next no prueba EOF: Content-Length 0 falso sólo es rechazado por handler real antes del motor', async () => {
  const make = () => {
    const input = request(endpoint, 'POST', {}, 'synthetic-nonempty')
    input.headers.delete('content-type') // Isolate actual bytes from the content-type rejection above.
    return input
  }
  const h = harness()
  assert.equal(m2Boundary.m2DashboardNightRequestAllowed(make(), h.env), true)
  assertNext(await h.run(make()))
  await assertHandlerRejects(make(), h.env, 400, 'M2_NIGHT_EMPTY_POST_REQUIRED')
})

test('M18 original: dos rutas/condiciones exactas y tres usos originales, sin convertirlos en excepción M2', async () => {
  assert.equal(compact(variable('supportDownloadsAllowed').initializer!), compact(`(request.nextUrl.pathname === '/api/cron/soporte-remoto-check'
    || request.nextUrl.pathname === '/api/cron/soporte-remoto-test')
    && !trustedHeaders.has(IMPERSONATION_HEADER)
    && await import('./lib/soporte-remoto/boundary').then(({ supportDownloadRequestAllowed, supportDownloadOperatorTestRequestAllowed }) =>
      supportDownloadRequestAllowed(request, process.env) || supportDownloadOperatorTestRequestAllowed(request, process.env))`))
  assert.equal(identifiers(proxyBody, 'supportDownloadsAllowed').length, 4)
  assert.equal(identifiers(sandboxGate, 'supportDownloadsAllowed').length, 2)
  assert.equal(identifiers(externalGate, 'supportDownloadsAllowed').length, 1)
  assert.equal(identifiers(readonlyGate, 'supportDownloadsAllowed').length, 0)
  for (const [path, method] of [
    ['/api/cron/soporte-remoto-check', 'GET'], ['/api/cron/soporte-remoto-test', 'POST'],
  ]) {
    const url = `${supportBoundary.SUPPORT_DOWNLOAD_STAGING_ORIGIN}${path}`
    const h = harness()
    assertNext(await h.run(request(url, method)))
    assert.equal(h.imports.filter(name => name === './lib/soporte-remoto/boundary').length, 1)
    assert.equal(h.imports.includes('./lib/m2/dashboard-summary-night-boundary'), false)
    // M18 routing remains its own native contract, never an M2 handler grant.
    await assertHandlerRejects(request(url, method), h.env)
    const wrongMethod = method === 'GET' ? 'POST' : 'GET'
    await assertBlocked(await harness().run(request(url, wrongMethod)))
    await assertBlocked(await harness().run(request(`${url}?synthetic=1`, method)))
    for (const delta of [{ VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }]) {
      await assertBlocked(await harness(delta).run(request(url, method)))
    }
  }
  // Existing M18 test files/expectations are not rewritten or executed here.
})
