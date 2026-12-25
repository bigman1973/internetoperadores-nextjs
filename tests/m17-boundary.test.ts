import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { m17StageWriteAllowed } from '../lib/m17/boundary'
import { M17_BRANCH } from '../lib/m17/environment'
import { M17Error, readM17Json } from '../lib/m17/http'

// All hosts, sessions and dependencies below are synthetic. No network/real DB.
const isolated = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas@synthetic.invalid/io_staging_finanzas',
  FINANCE_EASY_PRODUCTION_ENABLED: '0', FINANCE_MODEL_PRODUCTION_ENABLED: '0',
  FINANCE_DEPLOYMENT_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
}
const publicPath = '/api/public/diagnosticos'
const privatePath = '/api/admin/crm/diagnosticos'
function request(path = publicPath, method = 'POST', origin = 'https://staging.internetoperadores.com', changes: Record<string, string | null> = {}) {
  const headers = new Headers({ origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' })
  for (const [key, value] of Object.entries(changes)) value === null ? headers.delete(key) : headers.set(key, value)
  const nextUrl = new URL(path, origin)
  return { method, nextUrl, headers, url: nextUrl.href, cookies: { getAll: () => [], get: () => undefined } }
}

test('guard real: solo dos comandos aislados, incluso con deployment READ_ONLY=1', () => {
  assert.equal(m17StageWriteAllowed(request(), isolated), true)
  assert.equal(m17StageWriteAllowed(request(privatePath, 'PATCH'), isolated), true)
  for (const patch of [
    { VERCEL_ENV: 'production', M17_ENABLED: '1', FINANCE_EASY_PRODUCTION_ENABLED: '1', FINANCE_MODEL_PRODUCTION_ENABLED: '1' },
    { VERCEL_ENV: 'production', M17_ENABLED: '1' }, { VERCEL_ENV: 'development' },
    { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_REF: 'feat/vecina' },
    { FINANCE_STAGING_SANDBOX: '0' }, { M17_ENABLED: '0' }, { IO_PRODUCTION_READ_ONLY: '1' },
    { FINANCE_EASY_PRODUCTION_ENABLED: '1' }, { FINANCE_MODEL_PRODUCTION_ENABLED: '1' },
    { DATABASE_URL: 'postgresql://postgres@synthetic.invalid/io_staging_finanzas' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas@synthetic.invalid/production' },
    { DATABASE_URL: 'mysql://io_staging_finanzas@synthetic.invalid/io_staging_finanzas' }, { DATABASE_URL: '' },
  ]) for (const req of [request(), request(privatePath, 'PATCH')]) {
    assert.equal(m17StageWriteAllowed(req, { ...isolated, ...patch }), false, JSON.stringify(patch))
  }
})

test('guard real: métodos y rutas vecinas no reciben excepción M17', () => {
  for (const path of [publicPath, privatePath]) for (const method of ['GET', 'HEAD', 'OPTIONS', 'POST', 'PATCH', 'PUT', 'DELETE']) {
    assert.equal(m17StageWriteAllowed(request(path, method), isolated), path === publicPath ? method === 'POST' : method === 'PATCH', `${method} ${path}`)
  }
  for (const path of [
    `${publicPath}/`, `${privatePath}/`, `${publicPath}/extra`, `${privatePath}/extra`,
    '/api/public/diagnosticos-extra', '/api/admin/crm/diagnosticos-extra', '/api/admin/crm/Diagnosticos',
    '/api/admin/finanzas/diagnosticos', '/api/admin/finanzas/movimientos', '/api/captacion',
    '/api/public/captacion', '/api/admin/crm/captacion', '/api/admin/crm/contactos',
    '/api/admin/crm/mail', '/api/admin/crm/contactos/synthetic/mail', '/api/cron/m17',
  ]) for (const method of ['POST', 'PATCH']) assert.equal(m17StageWriteAllowed(request(path, method), isolated), false, `${method} ${path}`)
})

test('guard real: HTTPS propio exacto; Preview acepta solo hosts Vercel declarados de la rama M17', () => {
  for (const origin of ['http://staging.internetoperadores.com', 'https://internetoperadores.com', 'https://staging.internetoperadores.com.evil.invalid', 'https://staging.internetoperadores.com:444', 'https://otro.vercel.app']) {
    assert.equal(m17StageWriteAllowed(request(publicPath, 'POST', origin), isolated), false, origin)
  }
  const env = { ...isolated, VERCEL_GIT_COMMIT_REF: M17_BRANCH, VERCEL_URL: 'm17-synthetic-123.vercel.app', VERCEL_BRANCH_URL: 'm17-synthetic-branch.vercel.app' }
  for (const host of [env.VERCEL_URL, env.VERCEL_BRANCH_URL]) assert.equal(m17StageWriteAllowed(request(publicPath, 'POST', `https://${host}`), env), true)
  for (const origin of ['https://other.vercel.app', 'https://staging.internetoperadores.com', 'https://m17-synthetic-123.vercel.app.evil.invalid']) assert.equal(m17StageWriteAllowed(request(publicPath, 'POST', origin), env), false)
  for (const host of ['https://m17-synthetic-123.vercel.app', 'm17-synthetic-123.vercel.app/path', 'm17-synthetic-123.vercel.app:443', 'x.invalid']) {
    assert.equal(m17StageWriteAllowed(request(publicPath, 'POST', 'https://m17-synthetic-123.vercel.app'), { ...env, VERCEL_URL: host, VERCEL_BRANCH_URL: undefined }), false, host)
  }
})

test('guard real: exige JSON, query vacía, same-origin y ausencia total de acting/next-action', () => {
  for (const path of [publicPath, privatePath]) {
    const method = path === publicPath ? 'POST' : 'PATCH'
    for (const changes of [
      { origin: null }, { origin: 'null' }, { origin: 'https://evil.invalid' },
      { 'sec-fetch-site': null }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' },
      { 'content-type': null }, { 'content-type': 'text/plain' }, { 'content-type': 'application/jsonp' },
      ...['x-io-acting-session', 'x-io-impersonation-context', 'next-action'].flatMap(header => [{ [header]: '' }, { [header]: 'synthetic' }]),
    ]) assert.equal(m17StageWriteAllowed(request(path, method, undefined, changes), isolated), false, JSON.stringify(changes))
    assert.equal(m17StageWriteAllowed(request(`${path}?id=synthetic`, method), isolated), false)
    assert.equal(m17StageWriteAllowed(request(path, method, undefined, { 'content-type': 'Application/JSON; charset=utf-8' }), isolated), true)
  }
})

test('guard real: Content-Length público 49152 y privado 700000 inclusivos, no intercambiables', () => {
  for (const [path, method, maximum] of [[publicPath, 'POST', 49152], [privatePath, 'PATCH', 700000]] as const) {
    for (const length of [null, '0', String(maximum - 1), String(maximum)]) assert.equal(m17StageWriteAllowed(request(path, method, undefined, { 'content-length': length }), isolated), true)
    for (const length of ['', '-1', '1.5', '1e3', 'NaN', String(maximum + 1), '999999999999999999999999']) assert.equal(m17StageWriteAllowed(request(path, method, undefined, { 'content-length': length }), isolated), false, length)
  }
  assert.equal(m17StageWriteAllowed(request(publicPath, 'POST', undefined, { 'content-length': '700000' }), isolated), false)
})

test('parser real: sin Content-Length cuenta bytes UTF-8, no caracteres, en ambos límites', async () => {
  for (const maximum of [49152, 700000]) {
    const body = JSON.stringify('é'.repeat((maximum - 2) / 2))
    assert.equal(Buffer.byteLength(body), maximum)
    const make = (text: string) => new Request('https://synthetic.invalid', { method: 'POST', headers: { 'content-type': 'application/json' }, body: text })
    assert.equal((await readM17Json(make(body), maximum) as string).length, (maximum - 2) / 2)
    await assert.rejects(readM17Json(make(body + ' '), maximum), (error: unknown) => error instanceof M17Error && error.status === 413)
  }
})

const proxySource = readFileSync(new URL('../proxy.js', import.meta.url), 'utf8')
const proxyCode = ts.transpileModule(proxySource, { compilerOptions: { allowJs: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
function proxyHarness(env = isolated, options: { trustedActing?: boolean; easyOnly?: boolean } = {}) {
  const calls: string[] = []
  const unexpectedDb = () => { throw new Error('No se permite DB real ni simulación positiva de ACL en este harness') }
  const synthetic: Record<string, unknown> = {
    'next/server': { NextResponse: { json: (body: unknown, init: { status?: number; headers?: unknown } = {}) => ({ body, status: init.status ?? 200, headers: new Headers(init.headers as HeadersInit) }), next: () => { calls.push('next'); return { status: 200, syntheticNext: true } } } },
    './lib/admin-render-surface': { ADMIN_RENDER_SURFACE_HEADER: 'x-synthetic-render', adminRenderSurface: () => 'synthetic' },
    './lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: () => null },
    './lib/high-risk-api-policy': { highRiskApiRequirement: () => null },
    './lib/altas/contrato-access': { hasAltaContractCapability: () => false },
    './lib/m365-legacy-policy': { m365LegacyLocalSandboxEnabled: () => false, m365LegacyMailRouteFromPath: () => false, m365LegacyPendingBody: () => ({ synthetic: true }) },
    './lib/area1-m365': { m365FichaLecturaRequestAllowed: () => false },
    './lib/grandes-cuentas-informes/boundary': { reportsHistoryStagePostAllowed: () => false },
    './lib/finanzas/m9-stage-boundary': { m9StagePostAllowed: () => false },
    './lib/m17/boundary': { m17StageWriteAllowed },
    '@/lib/m16/boundary': { m16QuestionPostAllowed: () => false },
    'next-auth/jwt': { getToken: async () => { calls.push('synthetic-token'); return options.easyOnly ? { id: '42', userType: 'admin' } : null } },
    '@/lib/finanzas/easy-access-profile': { isEasyOnlyFinanceUser: async () => true },
    '@/lib/finanzas/easy-access-core': { easyOnlyRequestAllowed: () => false },
    '@/lib/area4/section-registry': {}, '@/lib/area4/policy': {}, '@/lib/area4/request-policy': {},
    '@/lib/prisma': { __esModule: true, default: new Proxy({}, { get: unexpectedDb }) },
    '@/lib/area4/crm-staging-import': { area4CrmStagingImportEnabled: () => false, area4CrmStagingImportContract: () => null },
  }
  const module = { exports: {} as any }
  // Executes the entire real proxy. Only this explicit adapter can inject a
  // trusted-acting result, avoiding sessions/MACs/credentials, not proving ACL QA.
  const adapter = options.trustedActing ? '\nimpersonationBoundary = async request => ({ headers: new Headers([...request.headers, [IMPERSONATION_HEADER, "synthetic-trusted-acting"]]) });' : ''
  vm.runInNewContext(proxyCode + adapter, { module, exports: module.exports, Headers, URL, performance, console, process: { env }, require: (name: string) => {
    if (!(name in synthetic)) throw new Error(`Dependencia no declarada: ${name}`)
    if (name === '@/lib/area4/section-registry') calls.push('real-private-boundary-import')
    return synthetic[name]
  } }, { filename: 'proxy.js.synthetic-m17-test' })
  return { run: module.exports.proxy as (req: ReturnType<typeof request>) => Promise<any>, calls }
}

test('proxy real: POST aislado cruza Stage/READ_ONLY pero PATCH anónimo llega al boundary privado y devuelve 401', async () => {
  const publicHarness = proxyHarness()
  const forwarded = await publicHarness.run(request())
  assert.equal(forwarded.syntheticNext, true) // Routing only, NOT handler/session/consent authorization.
  const privateHarness = proxyHarness()
  const denied = await privateHarness.run(request(privatePath, 'PATCH'))
  assert.equal(denied.status, 401)
  assert.match(denied.headers.get('cache-control'), /private.*no-store/)
  assert.ok(privateHarness.calls.includes('real-private-boundary-import'))
  assert.equal(privateHarness.calls.includes('next'), false)
})

test('proxy real: la excepción no salta el perfil privado ni admite trusted acting', async () => {
  const profile = proxyHarness(isolated, { easyOnly: true })
  const denied = await profile.run(request(privatePath, 'PATCH'))
  assert.equal(denied.status, 403)
  assert.equal(denied.body.codigo, 'EASY_ONLY_ACCESS')
  const acting = proxyHarness(isolated, { trustedActing: true })
  const actingDenied = await acting.run(request(privatePath, 'PATCH'))
  assert.equal(actingDenied.status, 403)
  assert.equal(actingDenied.body.codigo, 'FINANCE_EXTERNAL_ACTIONS_DISABLED')
  assert.equal(acting.calls.includes('next'), false)
})

test('proxy real: vecinos, métodos y gate apagado siguen bloqueados antes del handler', async () => {
  for (const [path, method] of [[privatePath, 'POST'], [publicPath, 'PATCH'], ['/api/admin/finanzas/diagnosticos', 'POST'], ['/api/public/captacion', 'POST'], ['/api/admin/crm/mail', 'POST'], ['/api/cron/m17', 'POST']]) {
    const h = proxyHarness()
    assert.equal((await h.run(request(path, method))).status, 403, `${method} ${path}`)
    assert.equal(h.calls.includes('next'), false)
  }
  for (const env of [{ ...isolated, M17_ENABLED: '0' }, { ...isolated, DATABASE_URL: 'postgresql://postgres@synthetic.invalid/production' }, { ...isolated, VERCEL_ENV: 'production', M17_ENABLED: '1' }]) {
    const h = proxyHarness(env)
    assert.equal((await h.run(request())).status, 403)
    assert.equal(h.calls.includes('next'), false)
  }
})
