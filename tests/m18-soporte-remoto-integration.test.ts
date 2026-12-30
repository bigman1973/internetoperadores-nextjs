import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import { supportDownloadRequestAllowed, supportDownloadOperatorTestRequestAllowed } from '../lib/soporte-remoto/boundary'
import { m2DashboardNightRequestAllowed } from '../lib/m2/dashboard-summary-night-boundary'

// Integración de código real en VM, sin red, DB, sesiones reales ni cambios de process.env.
// El extracto NO acredita el proxy completo, autenticación HTTP, ACL ni proveedores.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const endpoint = 'https://staging.internetoperadores.com/api/cron/soporte-remoto-check'
const syntheticSecret = 'm18-synthetic-secret-not-a-real-credential'
type Env = Record<string, string | undefined>
const stage: Env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  FINANCE_STAGING_SANDBOX: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
  M18_CRON_SECRET: syntheticSecret,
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
const supportDeclaration = namedVariable(proxyBody.statements, 'supportDownloadsAllowed')
const m2DashboardNightDeclaration = namedVariable(proxyBody.statements, 'm2DashboardNightAllowed')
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

function routeHarness(env: Env) {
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
      if (name === '@/lib/soporte-remoto/store') {
        imports++
        return { executeSupportDownloadMonitor: async () => {
          executions++
          return { ok: true, mailStatus: 'NOT_NEEDED' }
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
  const env = { ...stage, ...options.env }
  const request = new Request(options.url ?? endpoint, { method: options.method ?? 'GET', headers: options.headers })
  Object.defineProperty(request, 'nextUrl', { value: new URL(request.url) })
  const trustedHeaders = new Headers(request.headers)
  if (options.trustedActing) trustedHeaders.set('x-io-impersonation-context', 'synthetic-server-context')
  const trace = { supportDownloadsAllowed: false, handlerCalls: 0 }
  const selected = options.blocks ?? ['sandbox', 'external', 'readonly']
  // Sin copia manual de lógica: declaración, helpers y bloques proceden del AST real.
  const source = `async function isolatedProxy() {
    ${supportDeclaration.getText(proxyAst)}
    ${m2DashboardNightDeclaration.getText(proxyAst)}
    trace.supportDownloadsAllowed = supportDownloadsAllowed;
    const path = request.nextUrl.pathname;
    const isMutatingApiMethod = !SAFE_API_METHODS.has(request.method);
    ${selected.map(name => proxyBlocks[name].getText(proxyAst)).join('\n')}
    return continueToHandler(request);
  }
  ${proxyConstants}
  ${proxyHelpers}
  isolatedProxy();`
  const reply: Reply = await vm.runInNewContext(transpile(source, 'proxy-extract.ts'), {
    request, trustedHeaders, trace, process: { env }, NextResponse: NextResponseStub,
    // Excepciones ajenas a M18 cerradas; no son stubs de identidad/autenticación.
    m10LocalStageAllowed: false, m17LocalWriteAllowed: false, draxtonNativeMutationAllowed: false,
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
          supportDownloadOperatorTestRequestAllowed: (r: Request, runtime: Env) => supportDownloadOperatorTestRequestAllowed(r, runtime),
        }
      }
      if (name === './lib/m2/dashboard-summary-night-boundary') return { m2DashboardNightRequestAllowed }
      if (name === '@/lib/m16/boundary') return { m16QuestionPostAllowed: () => false }
      throw new Error(`Dependencia no autorizada en proxy VM: ${name}`)
    },
  }, { timeout: 1000 })
  return { reply, trace }
}

test('M18 integración: AST conserva orden sandbox → external → readonly; GET Stage exacto atraviesa los tres', async () => {
  assert.ok(supportDeclaration.pos < proxyBlocks.sandbox.pos)
  assert.ok(proxyBlocks.sandbox.pos < proxyBlocks.external.pos)
  assert.ok(proxyBlocks.external.pos < proxyBlocks.readonly.pos)
  for (const blocks of [['sandbox'], ['external'], ['readonly'], ['sandbox', 'external', 'readonly']] as BlockName[][]) {
    const { reply, trace } = await proxyHarness({ blocks })
    assert.equal(trace.supportDownloadsAllowed, true)
    assert.equal(reply.status, 200)
    assert.equal(trace.handlerCalls, 1)
  }
})

test('M18 integración: seis cron vecinos no ganan excepción ni alcanzan la continuación', async () => {
  const neighbours = [
    `${endpoint}/`, `${endpoint}/extra`, `${endpoint}-otro`,
    endpoint.replace('soporte-remoto-check', 'Soporte-remoto-check'),
    endpoint.replace('soporte-remoto-check', 'soporte-remoto'),
    endpoint.replace('soporte-remoto-check', 'otro-cron'),
  ]
  for (const url of neighbours) {
    for (const blocks of [['sandbox'], ['external'], ['sandbox', 'external', 'readonly']] as BlockName[][]) {
      const { reply, trace } = await proxyHarness({ url, blocks })
      assert.equal(trace.supportDownloadsAllowed, false, url)
      assert.equal(reply.status, 403, url)
      assert.equal(reply.body.codigo, 'FINANCE_EXTERNAL_ACTIONS_DISABLED', url)
      assert.equal(trace.handlerCalls, 0, url)
    }
  }
})

test('M18 integración: métodos, query, host, branch, sandbox y actuación no ensanchan la guarda real', async () => {
  const denied: ProxyOptions[] = [
    ...['POST', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE'].map(method => ({ method })),
    { url: `${endpoint}?url=https://forbidden.invalid/payload` },
    { url: endpoint.replace('https:', 'http:') },
    { url: endpoint.replace('staging.', 'www.') },
    { url: endpoint.replace('staging.internetoperadores.com', 'staging.internetoperadores.com.evil.invalid') },
    { url: endpoint.replace('internetoperadores.com', 'internetoperadores.com:444') },
    { env: { VERCEL_ENV: 'production' } },
    { env: { VERCEL_GIT_COMMIT_REF: 'fix/m18-soporte-remoto' } },
    { env: { VERCEL_GIT_COMMIT_REF: 'staging-neighbour' } },
    { env: { FINANCE_STAGING_SANDBOX: '0' } },
    { trustedActing: true },
    ...['x-io-acting-session', 'x-io-impersonation-context', 'next-action'].map(name => ({ headers: { [name]: 'synthetic-only' } })),
  ]
  for (const options of denied) {
    // Aislar ambos bloqueos demuestra que ninguno depende accidentalmente del otro.
    for (const blocks of [['sandbox'], ['external'], ['sandbox', 'external', 'readonly']] as BlockName[][]) {
      // Con sandbox apagado, su bloque no aplica; external debe seguir rechazando.
      if (options.env?.FINANCE_STAGING_SANDBOX === '0' && blocks.length === 1 && blocks[0] === 'sandbox') continue
      const { reply, trace } = await proxyHarness({ ...options, blocks })
      assert.equal(trace.supportDownloadsAllowed, false, JSON.stringify(options))
      assert.equal(reply.status, 403, JSON.stringify(options))
      assert.equal(reply.body.codigo, 'FINANCE_EXTERNAL_ACTIONS_DISABLED')
      assert.equal(trace.handlerCalls, 0)
    }
  }
})

test('M18 integración: readonly rechaza GET exacto incluso sin los otros bloqueos y sigue después de las excepciones', async () => {
  for (const method of ['GET', 'POST', 'HEAD', 'OPTIONS']) {
    const isolated = await proxyHarness({
      method, env: { FINANCE_DEPLOYMENT_READ_ONLY: '1', FINANCE_STAGING_SANDBOX: '0', FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' },
    })
    assert.equal(isolated.trace.supportDownloadsAllowed, false)
    assert.equal(isolated.reply.status, 403)
    assert.equal(isolated.reply.body.codigo, 'FINANCE_DEPLOYMENT_READ_ONLY')
    assert.equal(isolated.trace.handlerCalls, 0)
  }
  const all = await proxyHarness({ env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } })
  assert.equal(all.trace.supportDownloadsAllowed, false)
  assert.equal(all.reply.status, 403)
  assert.equal(all.trace.handlerCalls, 0)
  const readOnlyAlone = await proxyHarness({ blocks: ['readonly'], env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } })
  assert.equal(readOnlyAlone.reply.body.codigo, 'FINANCE_DEPLOYMENT_READ_ONLY')
})

test('M18 integración: continuación del extracto llega al GET real, que aún exige Bearer sintético (no auth HTTP real)', async () => {
  const handler = routeHarness(stage)
  const unauthorized = await proxyHarness({ handler: handler.get })
  assert.equal(unauthorized.trace.handlerCalls, 1)
  assert.equal(unauthorized.reply.status, 401)
  assert.deepEqual(handler.counts(), { imports: 0, executions: 0 })
  const allowed = await proxyHarness({ headers: { authorization: `Bearer ${syntheticSecret}` }, handler: handler.get })
  assert.equal(allowed.trace.handlerCalls, 1)
  assert.equal(allowed.reply.status, 200)
  assert.equal(allowed.reply.body.ok, true)
  assert.deepEqual(handler.counts(), { imports: 1, executions: 1 })
  const blocked = await proxyHarness({
    headers: { authorization: `Bearer ${syntheticSecret}` }, env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, handler: handler.get,
  })
  assert.equal(blocked.reply.status, 403)
  assert.equal(blocked.trace.handlerCalls, 0)
  assert.deepEqual(handler.counts(), { imports: 1, executions: 1 })
})

const runnerSource = read('scripts/run-soporte-remoto-staging-daily.cjs')
type FetchReply = { status: number; headers: { get: (name: string) => string | null }; text: () => Promise<string> }
function response(body: unknown = { ok: true, mailStatus: 'NOT_NEEDED' }, status = 200, type = 'application/json'): FetchReply {
  return { status, headers: { get: name => name.toLowerCase() === 'content-type' ? type : null },
    text: async () => typeof body === 'string' ? body : JSON.stringify(body) }
}
async function runnerHarness(env: Env = {}, reply: FetchReply | Error = response()) {
  const calls: { url: string; options: { method: string; redirect: string; headers: Record<string, string>; signal: unknown } }[] = []
  const logs: string[] = []
  const errors: string[] = []
  const timeouts: number[] = []
  const signal = Object.freeze({ synthetic: 'no-real-timer' })
  const processStub = { env: { RENTABILIDAD_SCHEDULER_TARGET: 'staging', M18_CRON_SECRET: syntheticSecret, ...env }, exitCode: 0 }
  // La última expresión REAL es main().catch(...); su Promise permite esperar sin sleeps.
  const completion = vm.runInNewContext(runnerSource, {
    process: processStub, Buffer,
    console: { log: (...parts: unknown[]) => logs.push(parts.join(' ')), error: (...parts: unknown[]) => errors.push(parts.join(' ')) },
    AbortSignal: { timeout: (ms: number) => { timeouts.push(ms); return signal } },
    fetch: async (url: string, options: typeof calls[number]['options']) => {
      calls.push({ url, options })
      if (reply instanceof Error) throw reply
      return reply
    },
  }, { timeout: 1000 })
  assert.ok(completion && typeof completion.then === 'function', 'Se espera el main real, no un runner reconstruido')
  await completion
  return { calls, logs, errors, timeouts, signal, exitCode: processStub.exitCode }
}

test('M18 runner VM: target/secreto inválidos no llaman fetch ni crean timeout', async () => {
  for (const env of [
    { RENTABILIDAD_SCHEDULER_TARGET: undefined }, { RENTABILIDAD_SCHEDULER_TARGET: 'production' },
    { RENTABILIDAD_SCHEDULER_TARGET: 'Staging' }, { M18_CRON_SECRET: undefined },
    { M18_CRON_SECRET: '' }, { M18_CRON_SECRET: 'short' },
    { M18_CRON_SECRET: `${syntheticSecret}\n` }, { M18_CRON_SECRET: `${syntheticSecret}\r` },
  ]) {
    const result = await runnerHarness(env)
    assert.notEqual(result.exitCode, 0)
    assert.equal(result.calls.length, 0)
    assert.deepEqual(result.timeouts, [])
    assert.deepEqual(result.logs, [])
    assert.deepEqual(result.errors, ['M18: STAGING_ENV_REQUIRED'])
  }
})

test('M18 runner VM: global/Rentabilidad/legacy no sustituyen el secreto propio ni evitan el rechazo previo a red', async () => {
  for (const key of ['CRON_SECRET', 'RENTABILIDAD_CRON_SECRET', 'RENTABILIDAD_STAGING_CRON_SECRET', 'M18_STAGING_CRON_SECRET', 'M18_PRODUCTION_CRON_SECRET']) {
    for (const own of [undefined, '', 'short', `${syntheticSecret}\n`, `${syntheticSecret}\r`]) {
      const result = await runnerHarness({ M18_CRON_SECRET: own, [key]: syntheticSecret })
      assert.equal(result.exitCode, 1, key)
      assert.equal(result.calls.length, 0, key)
      assert.deepEqual(result.timeouts, [])
      assert.deepEqual(result.logs, [])
      assert.deepEqual(result.errors, ['M18: STAGING_ENV_REQUIRED'])
    }
    const result = await runnerHarness({ [key]: `${syntheticSecret}x` })
    assert.equal(result.exitCode, 0, key)
    assert.equal(result.calls.length, 1, key)
    assert.equal(result.calls[0].options.headers.Authorization, `Bearer ${syntheticSecret}`, key)
  }
})

test('M18 runner VM: endpoint fijo, GET Bearer, redirect manual y ok/NOT_NEEDED exit 0', async () => {
  const result = await runnerHarness({ URL: 'https://forbidden.invalid', SUPPORT_DOWNLOAD_URL: 'https://forbidden.invalid' })
  assert.equal(result.exitCode, 0)
  assert.equal(result.calls.length, 1)
  assert.equal(result.calls[0].url, endpoint)
  assert.equal(result.calls[0].options.method, 'GET')
  assert.equal(result.calls[0].options.redirect, 'manual')
  assert.equal(result.calls[0].options.headers.Authorization, `Bearer ${syntheticSecret}`)
  assert.equal(result.calls[0].options.headers.Accept, 'application/json')
  assert.equal(result.calls[0].options.signal, result.signal)
  assert.deepEqual(result.timeouts, [75_000])
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.logs.map(line => JSON.parse(line)), [{ monitor: 'support-downloads', target: 'staging', ok: true, mailStatus: 'NOT_NEEDED' }])
})

test('M18 runner VM: 302, HTTP error, fetch/text error, JSON malformado y oversize fallan sin divulgar contenido', async () => {
  const raw = `provider-body:${syntheticSecret}:https://provider.invalid/private?token=redact-me`
  let rejectedBodyReads = 0
  const cases: { name: string; reply: FetchReply | Error; message: string }[] = [
    { name: 'redirect 302', reply: { ...response(raw, 302), text: async () => { rejectedBodyReads++; return raw } }, message: 'M18: CHECK_HTTP_302' },
    { name: 'HTTP 503', reply: response(raw, 503), message: 'M18: CHECK_HTTP_503' },
    { name: 'content-type no JSON', reply: response(raw, 200, 'text/html'), message: 'M18: CHECK_HTTP_200' },
    { name: 'fetch error', reply: new Error(raw), message: 'M18: CHECK_FAILED' },
    { name: 'text error', reply: { ...response(), text: async () => { throw new Error(raw) } }, message: 'M18: CHECK_FAILED' },
    { name: 'JSON inválido', reply: response(`not-json-${raw}`), message: 'M18: CHECK_FAILED' },
    { name: 'ok ausente', reply: response({ message: raw }), message: 'M18: CHECK_FAILED' },
    { name: 'ok no booleano', reply: response({ ok: 'true', message: raw }), message: 'M18: CHECK_FAILED' },
    { name: 'oversize', reply: response({ ok: true, mailStatus: 'NOT_NEEDED', raw, padding: 'x'.repeat(32 * 1024) }), message: 'M18: CHECK_FAILED' },
    { name: 'oversize UTF-8 (bytes, no caracteres)', reply: response({ ok: true, mailStatus: 'NOT_NEEDED', raw, padding: 'ñ'.repeat(17 * 1024) }), message: 'M18: CHECK_FAILED' },
  ]
  for (const fixture of cases) {
    const result = await runnerHarness({}, fixture.reply)
    assert.notEqual(result.exitCode, 0, fixture.name)
    assert.equal(result.calls.length, 1, fixture.name)
    assert.deepEqual(result.logs, [], fixture.name)
    assert.deepEqual(result.errors, [fixture.message], fixture.name)
    assert.equal(result.logs.concat(result.errors).join('\n').includes(syntheticSecret), false, fixture.name)
    assert.equal(result.logs.concat(result.errors).join('\n').includes('provider.invalid'), false, fixture.name)
  }
  assert.equal(rejectedBodyReads, 0, '302 no sigue redirect ni lee su cuerpo')
})

test('M18 runner VM: ok falso o correo fallido/pendiente salen !=0 y sólo imprimen campos permitidos', async () => {
  for (const [ok, mailStatus, expectedExit] of [
    [false, 'NOT_NEEDED', 2], [true, 'FAILED', 2], [true, 'UNCERTAIN', 2], [true, 'PENDING', 2],
    [true, `unknown-${syntheticSecret}`, 2], [true, 'SENT', 0], [true, 'DEDUPLICATED', 0],
  ] as const) {
    const result = await runnerHarness({}, response({ ok, mailStatus, raw: syntheticSecret, url: 'https://provider.invalid/private' }))
    assert.equal(result.exitCode, expectedExit)
    assert.deepEqual(result.errors, [])
    assert.deepEqual(result.logs.map(line => JSON.parse(line)), [{
      monitor: 'support-downloads', target: 'staging', ok,
      mailStatus: mailStatus.startsWith('unknown-') ? 'UNKNOWN' : mailStatus,
    }])
    assert.equal(result.logs.join('\n').includes(syntheticSecret), false)
    assert.equal(result.logs.join('\n').includes('provider.invalid'), false)
  }
})

const serverOutput = transpile(read('lib/estado-panel/server.ts'), 'server.ts')
// Se ejecuta la guarda de entorno REAL, sin cargar access.ts y sus dependencias de permisos.
const accessAst = astOf(read('lib/estado-panel/access.ts'), 'access.ts')
const accessFunction = namedFunction(accessAst, 'panelStatusStagingEnabled')
const accessModule = { exports: {} as { panelStatusStagingEnabled: (env: Env) => boolean } }
vm.runInNewContext(transpile(accessFunction.getText(accessAst), 'access-extract.ts'), {
  module: accessModule, exports: accessModule.exports,
}, { timeout: 1000 })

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
      if (name === './access') return accessModule.exports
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

test('M18 panel VM: dos lectores reales enlazados a stubs 6/5, suma séptimo sólo en Stage exacto', async () => {
  const panel = panelHarness(stage)
  const result = await panel.read()
  assert.equal(result.processes.length, 7)
  assert.deepEqual(result.processes.slice(0, 6), panel.snapshot)
  assert.equal(result.processes[6], supportFixture)
  assert.equal(result.alerts, panel.priorAlerts)
  assert.deepEqual(result.alerts, panel.alertSnapshot)
  assert.equal(result.alerts.length, 5)
  assert.deepEqual(panel.imports, ['@/lib/soporte-remoto/status'])
  assert.deepEqual(panel.readerCalls.map(call => call.reader), ['processes', 'alerts', 'support'])
  assert.ok(panel.readerCalls.every(call => call.now === panel.now))
  assert.equal(result.generatedAt, panel.now.toISOString())
  assert.equal(result.day, new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(panel.now))
})

test('M18 panel VM: fallo de import o de lector conserva seis procesos/cinco alertas y añade amber sin error crudo', async () => {
  for (const failure of ['import', 'reader'] as const) {
    const panel = panelHarness(stage, failure)
    const result = await panel.read()
    assert.equal(result.processes.length, 7)
    assert.deepEqual(result.processes.slice(0, 6), panel.snapshot)
    assert.equal(result.alerts, panel.priorAlerts)
    assert.deepEqual(result.alerts, panel.alertSnapshot)
    assert.equal(result.alerts.length, 5)
    const fallback = result.processes[6]
    assert.equal(fallback.id, 'support-downloads')
    assert.equal(fallback.light, 'amber')
    assert.equal(fallback.result, 'No se pudo consultar')
    assert.equal(fallback.lastRunAt, null)
    assert.equal(fallback.processedRows, null)
    assert.equal(fallback.error, null)
    assert.match(fallback.evidence, /lectores anteriores se conservan/)
    assert.equal(JSON.stringify(result).includes('raw-provider-error'), false)
    assert.deepEqual(panel.readerCalls.slice(0, 2).map(call => call.reader), ['processes', 'alerts'])
    assert.deepEqual(panel.imports, ['@/lib/soporte-remoto/status'])
  }
})

test('M18 panel VM: producción, otra rama y entorno incompleto nunca importan ni ejecutan adaptador M18', async () => {
  for (const env of [
    { ...stage, VERCEL_ENV: 'production' },
    { ...stage, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'fix/m18-soporte-remoto' },
    { ...stage, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging-other' },
    { ...stage, VERCEL_ENV: 'development' },
    { ...stage, VERCEL_ENV: 'Preview' },
    { VERCEL_ENV: 'preview' }, { VERCEL_GIT_COMMIT_REF: 'staging' }, {},
  ]) {
    // Si hubiera import accidental, lanzaría; también se registra para detectar catches silenciosos.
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
