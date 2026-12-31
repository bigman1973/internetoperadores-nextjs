import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import { supportDownloadRequestAllowed } from '../lib/soporte-remoto/boundary'
import { requireSupportDownloadConfig } from '../lib/soporte-remoto/check'
import * as m2Boundary from '../lib/m2/dashboard-summary-night-boundary'

// Integración de código real en VM, sin red, DB, sesiones reales ni cambios de process.env.
// El extracto NO acredita el proxy completo, autenticación HTTP, ACL ni proveedores.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const endpoint = 'https://www.internetoperadores.com/api/cron/soporte-remoto-check'
const syntheticSecret = 'm18-synthetic-secret-not-a-real-credential'
type Env = Record<string, string | undefined>
const production: Env = {
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', M18_CRON_SECRET: syntheticSecret,
  DATABASE_URL: 'postgresql://postgres@fixture.invalid/railway',
}
function transpile(source: string, fileName: string) {
  return ts.transpileModule(source, {
    fileName, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
}
function astOf(source: string, name: string, kind = ts.ScriptKind.TS) {
  return ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, kind)
}
function namedFunction(ast: ts.SourceFile, name: string) {
  const node = ast.statements.find((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(node, `Función real ${name} presente`)
  return node
}
function namedVariable(statements: ts.NodeArray<ts.Statement>, name: string) {
  const nodes = statements.filter((node): node is ts.VariableStatement =>
    ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText() === name))
  assert.equal(nodes.length, 1, `Declaración real única ${name}`)
  return nodes[0]
}

type Reply = { status: number; body: Record<string, unknown>; headers?: Record<string, string> }
const NextResponseStub = {
  json(body: Record<string, unknown>, options: { status?: number; headers?: Record<string, string> } = {}): Reply {
    return { body, status: options.status ?? 200, headers: options.headers }
  },
}

const proxySource = read('proxy.js')
const proxyAst = astOf(proxySource, 'proxy.js', ts.ScriptKind.JS)
const proxyBody = namedFunction(proxyAst, 'proxy').body!
type BlockName = 'sandbox' | 'external' | 'readonly'
const blockPrefixes: Record<BlockName, string> = {
  sandbox: "process.env.FINANCE_STAGING_SANDBOX === '1'",
  external: "process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED === '1'",
  readonly: "process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1'",
}
const proxyBlocks = Object.fromEntries(Object.entries(blockPrefixes).map(([name, prefix]) => {
  const matches = proxyBody.statements.filter((node): node is ts.IfStatement =>
    ts.isIfStatement(node) && node.expression.getText(proxyAst).startsWith(prefix))
  assert.equal(matches.length, 1, `Bloque real único ${name}`)
  return [name, matches[0]]
})) as Record<BlockName, ts.IfStatement>
const proxyHelpers = [
  'blockedBoundary', 'isNextAuthOrLoginPath', 'isSyncImportOrGraphPath',
  'isOutboundMailOrCommunicationPath', 'isAuthorizedP2Path',
].map(name => namedFunction(proxyAst, name).getText(proxyAst)).join('\n')
const proxyConstants = ['SAFE_API_METHODS', 'IMPERSONATION_HEADER', 'EXPECTED_IMPERSONATION_SESSION_HEADER']
  .map(name => namedVariable(proxyAst.statements, name).getText(proxyAst)).join('\n')

function routeHarness(env: Env, outcome: unknown = { ok: true, checkId: '00000000-0000-4000-a000-000000000001', day: '2026-12-29', mailStatus: 'NOT_NEEDED' }, fail = false) {
  let imports = 0
  let executions = 0
  const module = { exports: {} as { GET: (request: Request) => Promise<Reply> } }
  vm.runInNewContext(transpile(read('app/api/cron/soporte-remoto-check/route.ts'), 'route.ts'), {
    module, exports: module.exports, Buffer, process: { env: { ...env } },
    require(name: string) {
      if (name === 'next/server') return { NextResponse: NextResponseStub }
      if (name === 'node:crypto') return { timingSafeEqual }
      if (name === '@/lib/soporte-remoto/boundary') {
        return { supportDownloadRequestAllowed: (request: Request) => supportDownloadRequestAllowed(request, env) }
      }
      if (name === '@/lib/soporte-remoto/check') return { requireSupportDownloadConfig: () => requireSupportDownloadConfig(env) }
      if (name === '@/lib/soporte-remoto/store') {
        imports++
        return { executeSupportDownloadMonitor: async () => {
          executions++
          if (fail) throw new Error('RAW_PRIVATE_ERROR')
          return outcome
        } }
      }
      throw new Error(`Dependencia no autorizada en route VM: ${name}`)
    },
  }, { timeout: 1000 })
  return { get: module.exports.GET, counts: () => ({ imports, executions }) }
}

type ProxyOptions = {
  url?: string; method?: string; headers?: Record<string, string>; env?: Env
  trustedActing?: boolean; blocks?: BlockName[]; handler?: (request: Request) => Promise<Reply>
}
async function proxyHarness(options: ProxyOptions = {}) {
  const env = { ...production, ...options.env }
  const request = new Request(options.url ?? endpoint, { method: options.method ?? 'GET', headers: options.headers })
  Object.defineProperty(request, 'nextUrl', { value: new URL(request.url) })
  const trustedHeaders = new Headers(request.headers)
  if (options.trustedActing) trustedHeaders.set('x-io-impersonation-context', 'synthetic-server-context')
  const trace = { supportDownloadsAllowed: false, handlerCalls: 0 }
  const selected = options.blocks ?? ['external', 'readonly']
  // Sin copia manual de lógica: declaración, helpers y bloques proceden del AST real.
  const source = `async function isolatedProxy() {
    const path = request.nextUrl.pathname;
    const isMutatingApiMethod = !SAFE_API_METHODS.has(request.method);
    ${namedVariable(proxyBody.statements, 'm2DashboardNightAllowed').getText(proxyAst)}
    ${selected.map(name => proxyBlocks[name].getText(proxyAst).replace('if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed && !crmOutlookReadAllowed', 'trace.supportDownloadsAllowed = supportDownloadsAllowed;\n    if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed && !crmOutlookReadAllowed')).join('\n')}
    return continueToHandler(request);
  }
  ${proxyConstants}
  ${proxyHelpers}
  isolatedProxy();`
  const reply: Reply = await vm.runInNewContext(transpile(source, 'proxy-extract.ts'), {
    request, trustedHeaders, trace, process: { env }, NextResponse: NextResponseStub,
    // Excepciones ajenas a M18 cerradas; no son stubs de identidad/autenticación.
    m16QuestionPostAllowed: () => false, m10LocalStageAllowed: false, m17LocalWriteAllowed: false, draxtonNativeMutationAllowed: false,
    reportsHistoryStagePostAllowed: () => false, m9StagePostAllowed: () => false,
    m365LegacyLocalSandboxEnabled: () => false, m365LegacyMailRouteFromPath: () => false,
    m365FichaLecturaRequestAllowed: () => false,
    m365LegacyPendingBody: () => { throw new Error('La fixture M18 no debe entrar en correo M365') },
    async continueToHandler(r: Request) {
      trace.handlerCalls++
      return options.handler ? options.handler(r) : { status: 200, body: { code: 'CONTINUE_TO_OTHER_GUARDS_NOT_AUTHORIZED' } }
    },
    require(name: string) {
      if (name === './lib/soporte-remoto/boundary') {
        return {
          supportDownloadRequestAllowed: (r: Request, runtime: Env) => supportDownloadRequestAllowed(r, runtime),
        }
      }
      if (name === './lib/m2/dashboard-summary-night-boundary') return m2Boundary
      if (name === '@/lib/area4/crm-staging-import') return { area4CrmStagingImportEnabled: () => false }
      if (name === '@/lib/m16/boundary') return { m16QuestionPostAllowed: () => false }
      throw new Error(`Dependencia no autorizada en proxy VM: ${name}`)
    },
  }, { timeout: 1000 })
  return { reply, trace }
}


const supportDeclaration = namedVariable((proxyBlocks.external.thenStatement as ts.Block).statements, 'supportDownloadsAllowed')

test('Main AST: M18 sólo dentro del bloqueo externo; actuación, perfil y solo lectura conservan orden', () => {
  assert.ok(proxyBlocks.external.pos < supportDeclaration.pos)
  assert.ok(supportDeclaration.pos < proxyBlocks.readonly.pos)
  for (const name of ['actingBoundary', 'personalBoundary', 'mustCheckEasyOnlyProfile']) {
    assert.ok(namedVariable(proxyBody.statements, name).pos < proxyBlocks.external.pos)
  }
  assert.equal((proxySource.match(/supportDownloadsAllowed/g) || []).length, 2)
  assert.equal(proxyBlocks.sandbox.getText(proxyAst).includes('supportDownloadsAllowed'), false)
  assert.equal(proxyBlocks.readonly.getText(proxyAst).includes('supportDownloadsAllowed'), false)
})

test('Main VM: GET WWW exacto sólo supera bloqueo externo y todavía exige Bearer del handler', async () => {
  const h = routeHarness(production)
  const denied = await proxyHarness({ handler: h.get })
  assert.equal(denied.trace.supportDownloadsAllowed, true)
  assert.equal(denied.trace.handlerCalls, 1)
  assert.equal(denied.reply.status, 401)
  assert.deepEqual(h.counts(), { imports: 0, executions: 0 })
  const allowed = await proxyHarness({ handler: h.get, headers: { authorization: `Bearer ${syntheticSecret}` } })
  assert.equal(allowed.reply.status, 200)
  assert.deepEqual(h.counts(), { imports: 1, executions: 1 })
  assert.equal(allowed.reply.headers?.['Cache-Control'], 'private, no-store')
})

test('Main VM: vecinos, TEST, POST/query/origen/actuación no ganan excepción', async () => {
  const denied: ProxyOptions[] = [
    ...['POST', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE'].map(method => ({ method })),
    ...['/', '/extra', '-otro', '?url=https://forbidden.invalid', '?', '#x'].map(suffix => ({ url: endpoint + suffix })),
    { url: endpoint.replace('-check', '-test') },
    { url: endpoint.replace('https:', 'http:') }, { url: endpoint.replace('www.', 'staging.') },
    { url: endpoint.replace('www.internetoperadores.com', 'www.internetoperadores.com.evil.invalid') },
    { url: endpoint.replace('internetoperadores.com', 'internetoperadores.com:444') },
    { env: { VERCEL_ENV: 'preview' } }, { env: { VERCEL_GIT_COMMIT_REF: 'staging' } },
    { env: { VERCEL_TARGET_ENV: 'preview' } }, { env: { FINANCE_STAGING_SANDBOX: '1' } },
    { trustedActing: true },
    ...['x-io-acting-session', 'x-io-impersonation-context', 'next-action', 'transfer-encoding'].map(name => ({ headers: { [name]: 'synthetic' } })),
    { headers: { 'content-length': '1' } },
  ]
  for (const options of denied) {
    const result = await proxyHarness(options)
    assert.equal(result.trace.supportDownloadsAllowed, false, JSON.stringify(options))
    assert.equal(result.reply.status, 403, JSON.stringify(options))
    assert.equal(result.trace.handlerCalls, 0)
  }
})

test('Main VM: readonly sin external sigue bloqueando cron GET y sandbox no recibe excepción M18', async () => {
  const only = await proxyHarness({ env: { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0', FINANCE_DEPLOYMENT_READ_ONLY: '1' } })
  assert.equal(only.reply.body.codigo, 'FINANCE_DEPLOYMENT_READ_ONLY')
  assert.equal(only.trace.handlerCalls, 0)
  const sandbox = await proxyHarness({ env: { FINANCE_STAGING_SANDBOX: '1' }, blocks: ['sandbox', 'external', 'readonly'] })
  assert.equal(sandbox.reply.status, 403)
  assert.equal(sandbox.trace.handlerCalls, 0)
})

test('Handler VM: configuración rechazada 404 y secreto inválido 401 antes del import motor', async () => {
  for (const patch of [
    { VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'staging' }, { VERCEL_GIT_COMMIT_REF: 'staging' },
    { VERCEL_TARGET_ENV: 'custom-prod' }, { FINANCE_STAGING_SANDBOX: '1' },
    { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { DATABASE_URL: undefined },
    { DATABASE_URL: 'postgresql://postgres@fixture.invalid/postgres' },
  ]) {
    const h = routeHarness({ ...production, ...patch })
    assert.equal((await h.get(new Request(endpoint, { headers: { authorization: `Bearer ${syntheticSecret}` } }))).status, 404)
    assert.deepEqual(h.counts(), { imports: 0, executions: 0 })
  }
  for (const secret of [undefined, '', 'short', syntheticSecret + '\n', syntheticSecret + '\r']) {
    const h = routeHarness({ ...production, M18_CRON_SECRET: secret })
    assert.equal((await h.get(new Request(endpoint))).status, 401)
    assert.deepEqual(h.counts(), { imports: 0, executions: 0 })
  }
  const h = routeHarness(production)
  for (const auth of ['', 'Basic fake', 'Bearer wrong', 'bearer ' + syntheticSecret, 'Bearer ' + syntheticSecret + 'x']) {
    assert.equal((await h.get(new Request(endpoint, { headers: { authorization: auth } }))).status, 401)
  }
  assert.deepEqual(h.counts(), { imports: 0, executions: 0 })
})

test('Handler VM: global/Rentabilidad/Stage/legacy no autorizan sin M18 ni con M18 inválido antes del import motor', async () => {
  const keys = ['CRON_SECRET', 'RENTABILIDAD_CRON_SECRET', 'RENTABILIDAD_STAGING_CRON_SECRET', 'M18_STAGING_CRON_SECRET', 'M18_PRODUCTION_CRON_SECRET', 'M2_CRON_SECRET']
  for (const key of keys) {
    for (const own of [undefined, '', 'short', syntheticSecret + '\r', syntheticSecret + '\n']) {
      const h = routeHarness({ ...production, M18_CRON_SECRET: own, [key]: syntheticSecret })
      const reply = await h.get(new Request(endpoint, { headers: { authorization: `Bearer ${syntheticSecret}` } }))
      assert.equal(reply.status, 401, key)
      assert.deepEqual(JSON.parse(JSON.stringify(reply.body)), { code: 'CHECK_UNAUTHORIZED' })
      assert.equal(reply.headers?.['Cache-Control'], 'private, no-store')
      assert.deepEqual(h.counts(), { imports: 0, executions: 0 })
    }
    const h = routeHarness({ ...production, [key]: syntheticSecret + 'x' })
    assert.equal((await h.get(new Request(endpoint, { headers: { authorization: `Bearer ${syntheticSecret}x` } }))).status, 401, key)
    assert.deepEqual(h.counts(), { imports: 0, executions: 0 })
    assert.equal((await h.get(new Request(endpoint, { headers: { authorization: `Bearer ${syntheticSecret}` } }))).status, 200, key)
  }
})

test('Handler VM: persistencia/DB error conservan outcome 503 y throw responde código acotado', async () => {
  for (const errorCode of ['DB_UNAVAILABLE', 'PERSISTENCE_FAILED', 'MAIL_PERSISTENCE_FAILED']) {
    const h = routeHarness(production, { ok: false, checkId: null, day: null, mailStatus: 'NOT_NEEDED', errorCode })
    const reply = await h.get(new Request(endpoint, { headers: { authorization: `Bearer ${syntheticSecret}` } }))
    assert.equal(reply.status, 503)
    assert.equal(reply.body.errorCode, errorCode)
  }
  const h = routeHarness(production, undefined, true)
  const reply = await h.get(new Request(endpoint, { headers: { authorization: `Bearer ${syntheticSecret}` } }))
  assert.equal(reply.status, 503)
  assert.equal(reply.body.code, 'SUPPORT_DOWNLOAD_CHECK_FAILED')
  assert.equal(JSON.stringify(reply).includes('RAW_PRIVATE'), false)
  const ast = astOf(read('app/api/cron/soporte-remoto-check/route.ts'), 'route.ts')
  assert.deepEqual(ast.statements.filter(ts.isFunctionDeclaration).map(n => n.name?.text), ['GET'])
})

const serverOutput = transpile(read('lib/estado-panel/server.ts'), 'server.ts')
type ProcessFixture = {
  id: string; name: string; href: string; lastRunAt: string | null; result: string
  processedRows: number | null; error: string | null; light: string; detail: string; evidence: string
}
const supportFixture: ProcessFixture = {
  id: 'support-downloads', name: 'Descargas de soporte remoto', href: '/soporte',
  lastRunAt: '2026-12-27T06:00:00.000Z', result: 'NOT_NEEDED', processedRows: 3,
  error: null, light: 'green', detail: 'Recibo sintético existente', evidence: 'Sin ejecución externa',
}
function panelHarness(env: Env, failure?: 'import' | 'reader') {
  const now = new Date('2026-12-28T23:30:00.000Z')
  const priorProcesses: ProcessFixture[] = Array.from({ length: 6 }, (_, i) => ({
    id: `previous-process-${i + 1}`, name: `Proceso previo ${i + 1}`, href: `/previous/${i + 1}`,
    lastRunAt: null, result: 'Sin cambios', processedRows: i, error: null, light: 'amber',
    detail: `Detalle previo ${i + 1}`, evidence: `Evidencia previa ${i + 1}`,
  }))
  const priorAlerts = Array.from({ length: 5 }, (_, i) => ({
    key: ['missing-invoice', 'wrong-customer', 'missing-payment', 'returned-payment', 'pending-confirming'][i],
    label: `Alerta previa ${i + 1}`, state: 'ready', detail: `Detalle ${i + 1}`, count: i,
    items: [], truncated: false,
  }))
  const snapshot = JSON.parse(JSON.stringify(priorProcesses))
  const alertSnapshot = JSON.parse(JSON.stringify(priorAlerts))
  const readerCalls: { reader: string; now: Date }[] = []
  const imports: string[] = []
  const module = { exports: {} as { readPanelStatus: (now: Date) => Promise<{
    processes: ProcessFixture[]; alerts: typeof priorAlerts; generatedAt: string; day: string
  }> } }
  vm.runInNewContext(serverOutput, {
    module, exports: module.exports, process: { env: { ...env } },
    require(name: string) {
      if (name === './processes') return { readProcessStatuses: async (date: Date) => {
        readerCalls.push({ reader: 'processes', now: date }); return priorProcesses
      } }
      if (name === './alerts') return { readBusinessAlerts: async (date: Date) => {
        readerCalls.push({ reader: 'alerts', now: date }); return priorAlerts
      } }
      if (name === '@/lib/soporte-remoto/status') {
        imports.push(name)
        if (failure === 'import') throw new Error('raw-provider-error-not-for-panel')
        return { readSupportDownloadStatus: async (date: Date) => {
          readerCalls.push({ reader: 'support', now: date })
          if (failure === 'reader') throw new Error('raw-provider-error-not-for-panel')
          return supportFixture
        } }
      }
      throw new Error(`Dependencia no autorizada en panel VM: ${name}`)
    },
  }, { timeout: 1000 })
  return { now, read: () => module.exports.readPanelStatus(now), priorProcesses, priorAlerts, snapshot, alertSnapshot, readerCalls, imports }
}



test('M3 Main VM: baseline real 6/5 intacto, añade sólo séptimo lector SELECT M18', async () => {
  const panel = panelHarness(production)
  const result = await panel.read()
  assert.equal(result.processes.length, 7)
  assert.deepEqual(Array.from(result.processes).slice(0, 6), panel.snapshot)
  assert.equal(result.processes[6], supportFixture)
  assert.equal(result.alerts, panel.priorAlerts)
  assert.deepEqual(result.alerts, panel.alertSnapshot)
  assert.equal(result.alerts.length, 5)
  assert.deepEqual(panel.imports, ['@/lib/soporte-remoto/status'])
  assert.deepEqual(panel.readerCalls.map(call => call.reader), ['processes', 'alerts', 'support'])
  assert.ok(panel.readerCalls.every(call => call.now === panel.now))
  assert.equal(result.generatedAt, panel.now.toISOString())
})

test('M3 Main VM: sólo fallo M18 import/reader pasa a amber y no modifica baseline 6/5', async () => {
  for (const failure of ['import', 'reader'] as const) {
    const panel = panelHarness(production, failure)
    const result = await panel.read()
    assert.equal(result.processes.length, 7)
    assert.deepEqual(Array.from(result.processes).slice(0, 6), panel.snapshot)
    assert.equal(result.alerts, panel.priorAlerts)
    assert.deepEqual(result.alerts, panel.alertSnapshot)
    assert.equal(result.processes[6].light, 'amber')
    assert.equal(result.processes[6].lastRunAt, null)
    assert.equal(result.processes[6].error, null)
    assert.equal(JSON.stringify(result).includes('raw-provider-error'), false)
  }
})

test('M3 Main VM: Preview/staging/readOnly/target/rama incompleta mantienen exactamente 6/5 sin importar M18', async () => {
  for (const env of [
    { ...production, VERCEL_ENV: 'preview' }, { ...production, VERCEL_ENV: 'development' },
    { ...production, VERCEL_GIT_COMMIT_REF: 'staging' }, { ...production, VERCEL_GIT_COMMIT_REF: 'main-other' },
    { ...production, VERCEL_TARGET_ENV: 'staging' }, { ...production, FINANCE_STAGING_SANDBOX: '1' },
    { ...production, FINANCE_DEPLOYMENT_READ_ONLY: '1' }, {}, { VERCEL_ENV: 'production' },
  ]) {
    const panel = panelHarness(env, 'import')
    const result = await panel.read()
    assert.deepEqual(panel.imports, [], JSON.stringify(env))
    assert.deepEqual(panel.readerCalls.map(call => call.reader), ['processes', 'alerts'])
    assert.equal(result.processes.length, 6)
    assert.deepEqual(result.processes, panel.snapshot)
    assert.equal(result.alerts.length, 5)
    assert.equal(result.alerts, panel.priorAlerts)
    assert.deepEqual(result.alerts, panel.alertSnapshot)
  }
})
