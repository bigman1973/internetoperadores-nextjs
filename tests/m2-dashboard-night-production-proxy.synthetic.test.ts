import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import * as renderSurface from '../lib/admin-render-surface'
import * as highRiskPolicy from '../lib/high-risk-api-policy'
import * as m2Boundary from '../lib/m2/dashboard-summary-night-boundary'
import { createM2DashboardNightHttpHandler } from '../lib/m2/dashboard-summary-night-http'
import * as supportBoundary from '../lib/soporte-remoto/boundary'

type Env = m2Boundary.M2DashboardNightEnvironment
const endpoint = `${m2Boundary.M2_DASHBOARD_NIGHT_ORIGIN}${m2Boundary.M2_DASHBOARD_NIGHT_PATH}`
const bearer = 'm2-proxy-only-synthetic-bearer-not-live'
const stage: Env = Object.freeze({
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  FINANCE_MODEL_PRODUCTION_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
  M2_CRON_SECRET: bearer,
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
    './lib/soporte-remoto/boundary': supportBoundary, // Published Main boundary, not a forced denial.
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
    './lib/m16/boundary': { m16QuestionPostAllowed: () => false },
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

async function assertOriginalSandboxBlocked(reply: NextResponse) {
  assert.ok(reply instanceof NextResponse)
  assert.equal(reply.status, 403)
  assert.equal(reply.headers.get('x-middleware-next'), null)
  assert.match(reply.headers.get('cache-control') ?? '', /private.*no-store/)
  assert.deepEqual(await reply.json(), {
    error: 'Sandbox de Finanzas: esta acción está bloqueada en staging; no se envían comunicaciones ni se ejecutan sincronizaciones ajenas a los bloques autorizados.',
  })
}

async function assertHandlerRejects(input: Request, env: Env, status = 404, code = 'M2_NIGHT_PRODUCTION_ONLY') {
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

test('Production AST: one exact routing exception, only external gate; Stage and readonly unchanged', () => {
  const declaration = variable('m2DashboardNightAllowed')
  assert.equal(compact(declaration.initializer!), compact(`request.nextUrl.pathname === '/api/cron/m2-dashboard-night'
    && !trustedHeaders.has(IMPERSONATION_HEADER)
    && (await import('./lib/m2/dashboard-summary-night-boundary')).m2DashboardNightRequestAllowed(request, process.env)`))
  const refs = identifiers(proxyBody, 'm2DashboardNightAllowed')
  assert.equal(refs.length, 2)
  assert.equal(identifiers(sandboxGate, 'm2DashboardNightAllowed').length, 0)
  assert.equal(identifiers(externalGate, 'm2DashboardNightAllowed').length, 1)
  assert.equal(identifiers(readonlyGate, 'm2DashboardNightAllowed').length, 0)
  const use = refs[1]
  assert.ok(ts.isPrefixUnaryExpression(use.parent) && use.parent.operator === ts.SyntaxKind.ExclamationToken)
  assert.ok(declaration.pos < sandboxGate.pos && sandboxGate.pos < externalGate.pos && externalGate.pos < readonlyGate.pos)
  assert.doesNotMatch(readonlyGate.getText(proxyAst), /m2DashboardNightAllowed/)
})

test('complete actual Main proxy reaches NextResponse.next only for canonical Production empty POST', async () => {
  const input = request(), h = harness()
  assert.equal(m2Boundary.m2DashboardNightRequestAllowed(input, h.env), true)
  assert.deepEqual(input.cookies.getAll(), [])
  assertNext(await h.run(input))
  assert.equal(h.imports.filter(name => name === './lib/m2/dashboard-summary-night-boundary').length, 1)
  assert.deepEqual(h.authCookies, [0], 'Live profile flow still evaluated without a fabricated identity')
  assert.equal(h.imports.includes('@/lib/prisma'), false)
})

for (const [label, delta] of [
  ['Stage', { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1' }],
  ['Preview Main', { VERCEL_ENV: 'preview' }],
  ['Preview feature', { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/synthetic' }],
  ['Production wrong branch', { VERCEL_GIT_COMMIT_REF: 'staging' }],
  ['missing deployment', { VERCEL_ENV: undefined }],
  ['missing branch', { VERCEL_GIT_COMMIT_REF: undefined }],
  ['custom Preview target', { VERCEL_TARGET_ENV: 'preview' }],
  ['sandbox flag', { FINANCE_STAGING_SANDBOX: '1' }],
  ['financial readonly', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
  ['IO readonly', { IO_PRODUCTION_READ_ONLY: '1' }],
] as [string, Env][]) {
  test(`Production proxy and handler deny nonmatching context: ${label}`, async () => {
    const h = harness(delta), input = request()
    assert.equal(m2Boundary.m2DashboardNightRequestAllowed(input, h.env), false)
    const reply = await h.run(input)
    if (h.env.FINANCE_STAGING_SANDBOX === '1') await assertOriginalSandboxBlocked(reply)
    else await assertBlocked(reply)
    await assertHandlerRejects(request(), h.env)
  })
}

test('original readonly gate still blocks M2 independently when external flag is off', async () => {
  const h = harness({ FINANCE_EXTERNAL_ACTIONS_DISABLED: undefined, FINANCE_DEPLOYMENT_READ_ONLY: '1' })
  await assertBlocked(await h.run(request()), 'FINANCE_DEPLOYMENT_READ_ONLY')
  await assertHandlerRejects(request(), h.env)
})

for (const [label, make] of [
  ['Stage host', () => request(endpoint.replace('www.internetoperadores.com', 'staging.internetoperadores.com'))],
  ['apex host', () => request(endpoint.replace('www.internetoperadores.com', 'internetoperadores.com'))],
  ['foreign host', () => request(endpoint.replace('www.internetoperadores.com', 'synthetic.invalid'))],
  ['suffixed host', () => request(endpoint.replace('www.internetoperadores.com', 'www.internetoperadores.com.synthetic.invalid'))],
  ['HTTP', () => request(endpoint.replace('https:', 'http:'))],
  ['different port', () => request(endpoint.replace('.com/', '.com:444/'))],
  ['neighbour path', () => request(`${endpoint}-other`)],
  ['extra path', () => request(`${endpoint}/extra`)],
  ['trailing slash', () => request(`${endpoint}/`)],
  ['query', () => request(`${endpoint}?synthetic=1`)],
  ['bare raw query', rawEmptyQueryRequest],
  ...['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE'].map(method => [method, () => request(endpoint, method)]),
  ...['content-type', 'cookie', 'x-io-impersonation-context', 'next-action', 'transfer-encoding'].flatMap(header =>
    ['', 'synthetic-value'].map(value => [`${header}/${value}`, () => request(endpoint, 'POST', { [header]: value })])),
  ...['1', '-1', '1e2', ''].map(length => [`content-length=${length}`, () => request(endpoint, 'POST', { 'content-length': length })]),
] as [string, () => NextRequest][]) {
  test(`Production rejects exact request-boundary violation: ${label}`, async () => {
    const h = harness()
    assert.equal(m2Boundary.m2DashboardNightRequestAllowed(make(), h.env), false)
    await assertBlocked(await h.run(make()))
    await assertHandlerRejects(make(), h.env)
  })
}

test('stale acting form remains denied before importing M2 boundary', async () => {
  const make = () => request(endpoint, 'POST', { 'x-io-acting-session': '00000000-0000-4000-8000-000000000001' })
  const h = harness()
  await assertBlocked(await h.run(make()), 'IMPERSONATION_STALE_SESSION_DENIED')
  assert.equal(h.imports.includes('./lib/m2/dashboard-summary-night-boundary'), false)
  await assertHandlerRejects(make(), h.env)
})

test('routing is not authentication: missing/wrong Bearer never reaches runtime', async () => {
  for (const authorization of [null, 'Bearer incorrect-synthetic']) {
    const h = harness(), make = () => request(endpoint, 'POST', { authorization })
    assertNext(await h.run(make()))
    await assertHandlerRejects(make(), h.env, 401, 'M2_NIGHT_UNAUTHORIZED')
  }
})

test('routing is not EOF: false Content-Length zero is denied by handler', async () => {
  const make = () => {
    const input = request(endpoint, 'POST', {}, 'synthetic-nonempty')
    input.headers.delete('content-type')
    return input
  }
  const h = harness()
  assertNext(await h.run(make()))
  await assertHandlerRejects(make(), h.env, 400, 'M2_NIGHT_EMPTY_POST_REQUIRED')
})

test('expired Stage manual headers cannot invoke the Production engine', async () => {
  for (const invocation of ['', 'manual-fresh-2026-12-30-margin-v1', 'manual-fresh-2026-12-31-margin-v1']) {
    const h = harness(), make = () => request(endpoint, 'POST', { 'x-m2-night-invocation': invocation })
    // Boundary routing may continue; the handler owns rejection of this forbidden selector.
    assertNext(await h.run(make()))
    await assertHandlerRejects(make(), h.env, 400, 'M2_NIGHT_INVOCATION_INVALID')
  }
})

for (const path of ['/api/cron/m2-dashboard', '/api/cron/m2-dashboard-night/extra',
  '/api/cron/finance-sync-worker', '/api/cron/finance-sync-daily', '/api/cron/asistente-informe',
  '/api/cron/soporte-remoto-check', '/api/cron/soporte-remoto-test', '/api/cron/otro-cron']) {
  for (const method of ['POST', 'GET']) {
    test(`M2 grants no other cron; published M18 keeps its own routing: ${method} ${path}`, async () => {
      const h = harness(), url = `https://www.internetoperadores.com${path}`
      const input = request(url, method)
      if (path === '/api/cron/soporte-remoto-check' && method === 'GET') {
        // Main M18 already routes this exact GET; its handler still requires
        // its own M18 credential. Never force its real boundary to false.
        assert.equal(supportBoundary.supportDownloadRequestAllowed(input, h.env), true)
        assertNext(await h.run(input))
        assert.equal(h.imports.filter(name => name === './lib/soporte-remoto/boundary').length, 1)
      } else await assertBlocked(await h.run(input))
      assert.equal(h.imports.includes('./lib/m2/dashboard-summary-night-boundary'), false)
      await assertHandlerRejects(request(url, method), h.env)
    })
  }
}

test('legacy proxy continuation without external flag is not a Production boundary grant', async () => {
  for (const delta of [{ VERCEL_ENV: 'preview' }, { VERCEL_GIT_COMMIT_REF: 'feature/synthetic' }]) {
    const h = harness({ ...delta, FINANCE_EXTERNAL_ACTIONS_DISABLED: undefined })
    assertNext(await h.run(request()))
    await assertHandlerRejects(request(), h.env)
  }
})
