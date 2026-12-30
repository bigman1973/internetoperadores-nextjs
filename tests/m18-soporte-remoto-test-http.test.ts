import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import { Readable } from 'node:stream'
import { NextRequestAdapter } from 'next/dist/server/web/spec-extension/adapters/next-request'
import vm from 'node:vm'
import ts from 'typescript'
import {
  SUPPORT_DOWNLOAD_CHECK_PATH, SUPPORT_DOWNLOAD_TEST_PATH, SUPPORT_DOWNLOAD_STAGING_ORIGIN,
  supportDownloadRequestAllowed, supportDownloadOperatorTestRequestAllowed,
} from '../lib/soporte-remoto/boundary'
import { SUPPORT_OPERATOR_TEST_CONFIRMATION } from '../lib/soporte-remoto/operator-test-receipt'
import { m2DashboardNightRequestAllowed } from '../lib/m2/dashboard-summary-night-boundary'

// Sólo código real + dobles en VM: sin servidor HTTP, DB, Graph, red o env real.
type Env = Record<string, string | undefined>
const secret = 'm18-only-synthetic-http-test-secret'
const stage: Env = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', M18_CRON_SECRET: secret,
}
const endpoint = SUPPORT_DOWNLOAD_STAGING_ORIGIN + SUPPORT_DOWNLOAD_TEST_PATH
const live = SUPPORT_DOWNLOAD_STAGING_ORIGIN + SUPPORT_DOWNLOAD_CHECK_PATH
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const compile = (source: string, fileName = 'route.ts') => ts.transpileModule(source, {
  fileName, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const ast = (source: string, fileName = 'route.ts') => ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true,
  fileName.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS)
type Reply = { status: number; body: Record<string, unknown>; headers: Record<string, string> }
const NextResponse = { json(body: Record<string, unknown>, options: { status?: number; headers?: Record<string, string> } = {}): Reply {
  return { body: JSON.parse(JSON.stringify(body)), status: options.status ?? 200, headers: options.headers ?? {} }
} }
const outcome = { mode: 'TEST', scenario: 'STAGE1_FIXED_404', ok: false, scenarioPassed: true,
  checkId: 'synthetic-check', day: '2026-12-28', runId: 'synthetic-server-run', mailStatus: 'SENT' }
const authorized = { authorization: `Bearer ${secret}` }
function request(url = endpoint, method = 'POST', headers: Record<string, string> = authorized, body?: string) {
  return new Request(url, { method, headers, ...(body === undefined ? {} : { body }) })
}
function routeHarness(env: Env = stage, failure?: 'import' | 'receipt-import' | 'execute', result = outcome) {
  const imports: string[] = [], args: unknown[][] = []
  let comparisons = 0
  const module = { exports: {} as { POST: (request: Request) => Promise<Reply>; dynamic: string; maxDuration: number } }
  vm.runInNewContext(compile(read('app/api/cron/soporte-remoto-test/route.ts')), {
    module, exports: module.exports, Buffer, setTimeout, clearTimeout, process: { env: { ...env } },
    require(name: string) {
      if (name === 'next/server') return { NextResponse }
      if (name === 'node:crypto') return { timingSafeEqual: (a: Buffer, b: Buffer) => { comparisons++; return timingSafeEqual(a, b) } }
      if (name === '@/lib/soporte-remoto/boundary') return {
        supportDownloadOperatorTestRequestAllowed: (r: Request) => supportDownloadOperatorTestRequestAllowed(r, env),
      }
      if (name === '@/lib/soporte-remoto/operator-test') {
        imports.push('engine')
        if (failure === 'import') throw new Error('RAW_PROVIDER_SECRET:https://graph.invalid/private')
        return { executeSupportDownloadOperatorTest: async (...input: unknown[]) => {
          args.push(input)
          if (failure === 'execute') throw new Error('RAW_PROVIDER_SECRET:https://graph.invalid/private')
          return result
        } }
      }
      if (name === '@/lib/soporte-remoto/operator-test-receipt') {
        imports.push('receipt')
        if (failure === 'receipt-import') throw new Error('RAW_PROVIDER_SECRET')
        return { SUPPORT_OPERATOR_TEST_CONFIRMATION }
      }
      throw new Error('Import no autorizado en fixture HTTP')
    },
    console: { log() { throw new Error('No logs de proveedor') }, error() { throw new Error('No logs de proveedor') } },
  }, { timeout: 1000 })
  return { post: module.exports.POST, exports: module.exports, imports, args, comparisons: () => comparisons }
}
function noStore(reply: Reply) { assert.equal(reply.headers['Cache-Control'], 'private, no-store') }

test('TEST HTTP: exports sólo POST, dynamic y 60; motor/receipt lazy y sin lectura de payload', () => {
  const source = read('app/api/cron/soporte-remoto-test/route.ts')
  const file = ast(source)
  const imports = file.statements.filter(ts.isImportDeclaration).map(node => (node.moduleSpecifier as ts.StringLiteral).text)
  assert.deepEqual(imports, ['next/server', 'node:crypto', '@/lib/soporte-remoto/boundary'])
  const h = routeHarness()
  assert.deepEqual(Object.keys(h.exports).sort(), ['POST', 'dynamic', 'maxDuration'])
  assert.equal(h.exports.dynamic, 'force-dynamic')
  assert.equal(h.exports.maxDuration, 60)
  assert.doesNotMatch(source, /request\.(?:json|text|arrayBuffer|formData|clone)\(|process\.env\.(?:MODE|RUN_ID|TEST)|searchParams/)
  assert.deepEqual(h.imports, [])
})

test('TEST HTTP: guarda POST exacta y LIVE sólo GET; cuerpos incluso vacíos y framing no ganan autoridad', () => {
  assert.equal(supportDownloadOperatorTestRequestAllowed(request(), stage), true)
  assert.equal(supportDownloadOperatorTestRequestAllowed(request(endpoint, 'POST', { 'content-length': '0' }), stage), true)
  assert.equal(supportDownloadRequestAllowed(request(live, 'GET'), stage), true)
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(supportDownloadOperatorTestRequestAllowed(request(endpoint, method), stage), false)
  }
  assert.equal(supportDownloadOperatorTestRequestAllowed(request(live), stage), false)
  assert.equal(supportDownloadRequestAllowed(request(live), stage), false)
  assert.equal(supportDownloadRequestAllowed(request(endpoint, 'GET'), stage), false)
  for (const body of ['', '{}', '{"url":"https://forbidden.invalid","to":"other@invalid","mode":"LIVE","runId":"caller"}']) {
    assert.notEqual(request(endpoint, 'POST', authorized, body).body, null)
    assert.equal(supportDownloadOperatorTestRequestAllowed(request(endpoint, 'POST', authorized, body), stage), false)
  }
  for (const headers of [{ 'transfer-encoding': 'chunked' }, { 'transfer-encoding': '' },
    ...['1', '999999999999999999999999999', '-1', '0.0', 'NaN', '', '0, 1'].map(value => ({ 'content-length': value }))]) {
    assert.equal(supportDownloadOperatorTestRequestAllowed(request(endpoint, 'POST', headers), stage), false)
  }
})

const deniedEnvironments: Env[] = [
  { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: 'Preview' }, { VERCEL_ENV: undefined },
  { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_REF: 'staging-neighbour' },
  { VERCEL_GIT_COMMIT_REF: 'fix/m18-test-http-staging' }, { VERCEL_GIT_COMMIT_REF: undefined },
  { FINANCE_STAGING_SANDBOX: '0' }, { FINANCE_STAGING_SANDBOX: undefined }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' },
]
const deniedUrls = [endpoint + '/', endpoint + '/extra', endpoint + '-neighbour', endpoint + '?mode=TEST', endpoint + '?',
  endpoint + '?url=https://forbidden.invalid&to=other@invalid&runId=caller', endpoint + '#test',
  endpoint.replace('https:', 'http:'), endpoint.replace('staging.', 'www.'),
  endpoint.replace('staging.internetoperadores.com', 'staging.internetoperadores.com.evil.invalid'),
  endpoint.replace('internetoperadores.com', 'internetoperadores.com:444'),
  endpoint.replace('soporte-remoto-test', 'Soporte-remoto-test'), live,
]
const actingHeaders = ['x-io-acting-session', 'x-io-impersonation-context', 'next-action']

test('TEST HTTP: negativas Stage/vecina/main/readonly/origen/ruta/query/actuación dan 404 antes de motor y Bearer', async () => {
  for (const delta of deniedEnvironments) {
    const h = routeHarness({ ...stage, ...delta }, 'import')
    const reply = await h.post(request())
    assert.equal(reply.status, 404, JSON.stringify(delta))
    assert.deepEqual(h.imports, [])
    assert.deepEqual(h.args, [])
    assert.equal(h.comparisons(), 0)
    noStore(reply)
  }
  for (const r of [...deniedUrls.map(url => request(url)),
    ...actingHeaders.flatMap(name => ['synthetic', ''].map(value => request(endpoint, 'POST', { ...authorized, [name]: value }))),
    ...['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'].map(method => request(endpoint, method))]) {
    const h = routeHarness(stage, 'import')
    assert.equal((await h.post(r)).status, 404, r.url + ':' + r.method)
    assert.deepEqual(h.imports, [])
    assert.equal(h.comparisons(), 0)
  }
})

test('TEST HTTP: body no null/transfer-encoding/content-length positivo rechazados antes de import y sin consumirlos', async () => {
  const requests = [request(endpoint, 'POST', authorized, ''), request(endpoint, 'POST', authorized, '{}'),
    request(endpoint, 'POST', { ...authorized, 'content-length': '1' }),
    request(endpoint, 'POST', { ...authorized, 'transfer-encoding': 'chunked' }),
    request(endpoint, 'POST', { ...authorized, 'transfer-encoding': '', 'content-length': '0' })]
  for (const r of requests) {
    const h = routeHarness(stage, 'import')
    r.json = async () => { throw new Error('Caller body must not be parsed') }
    const reply = await h.post(r)
    assert.equal(reply.status, 404)
    noStore(reply)
    assert.deepEqual(h.imports, [])
    assert.deepEqual(h.args, [])
    assert.equal(h.comparisons(), 0)
    assert.equal(r.bodyUsed, false)
  }
})

test('TEST HTTP nativo Next: POST Content-Length 0 conserva stream vacío y alcanza sólo el motor fijo', async () => {
  const r = NextRequestAdapter.fromNodeNextRequest({ method: 'POST', url: endpoint,
    headers: { ...authorized, 'content-length': '0' }, body: Readable.from([]) } as any, new AbortController().signal)
  assert.notEqual(r.body, null, 'Representación nativa que faltaba en la seam anterior')
  assert.equal(supportDownloadOperatorTestRequestAllowed(r, stage), true)
  const h = routeHarness()
  assert.equal((await h.post(r)).status, 200)
  assert.deepEqual(h.args.map(args => Array.from(args)), [[SUPPORT_OPERATOR_TEST_CONFIRMATION]])
})

test('TEST HTTP nativo Next: framing cero no admite bytes, stream pendiente ni imports de efectos', async () => {
  const r = NextRequestAdapter.fromNodeNextRequest({ method: 'POST', url: endpoint,
    headers: { ...authorized, 'content-length': '0' }, body: Readable.from([Buffer.from('{"to":"forbidden@invalid"}')]) } as any, new AbortController().signal)
  const h = routeHarness(stage, 'import')
  assert.equal((await h.post(r)).status, 404)
  assert.deepEqual(h.imports, [])
  assert.deepEqual(h.args, [])
  const pending = new Request(endpoint, { method: 'POST', headers: { ...authorized, 'content-length': '0' },
    body: new ReadableStream({ start() {} }), duplex: 'half' } as RequestInit)
  const hanging = routeHarness(stage, 'import')
  assert.equal((await hanging.post(pending)).status, 404)
  assert.deepEqual(hanging.imports, [])
})

test('TEST HTTP: autenticación precede incluso al primer read del stream vacío nativo', async () => {
  const r = NextRequestAdapter.fromNodeNextRequest({ method: 'POST', url: endpoint,
    headers: { 'content-length': '0' }, body: Readable.from([]) } as any, new AbortController().signal)
  const h = routeHarness(stage, 'import')
  assert.equal((await h.post(r)).status, 401)
  assert.equal(r.bodyUsed, false)
  assert.deepEqual(h.imports, [])
})

test('TEST HTTP: secreto >=16 sin CRLF, Bearer exacto timingSafeEqual antes de todo import de motor/receipt', async () => {
  for (const value of [undefined, '', 'x'.repeat(15), secret + '\r', secret + '\n']) {
    const h = routeHarness({ ...stage, M18_CRON_SECRET: value }, 'import')
    const reply = await h.post(request())
    assert.equal(reply.status, 401)
    assert.deepEqual(reply.body, { code: 'TEST_UNAUTHORIZED' })
    assert.deepEqual(h.imports, [])
    assert.equal(h.comparisons(), 0)
    noStore(reply)
  }
  for (const value of ['', 'Bearer wrong', `bearer ${secret}`, `Bearer ${secret.slice(0, -1)}x`, `Bearer ${secret}x`, `Bearer ${'ñ'.repeat(secret.length)}`]) {
    const h = routeHarness(stage, 'import')
    const reply = await h.post(request(endpoint, 'POST', { authorization: value }))
    assert.equal(reply.status, 401)
    assert.deepEqual(h.imports, [])
    assert.equal(h.comparisons(), Buffer.byteLength(value) === Buffer.byteLength(`Bearer ${secret}`) ? 1 : 0)
    noStore(reply)
  }
  const minimum = 'x'.repeat(16)
  const h = routeHarness({ ...stage, M18_CRON_SECRET: minimum })
  assert.equal((await h.post(request(endpoint, 'POST', { authorization: `Bearer ${minimum}` }))).status, 200)
  assert.equal(h.comparisons(), 1)
})

test('TEST HTTP: global/Rentabilidad/legacy sin M18 no autorizan antes de imports ni del primer read nativo', async () => {
  const keys = ['CRON_SECRET', 'RENTABILIDAD_CRON_SECRET', 'RENTABILIDAD_STAGING_CRON_SECRET', 'M18_STAGING_CRON_SECRET', 'M18_PRODUCTION_CRON_SECRET']
  for (const key of keys) {
    for (const own of [undefined, '', 'short', secret + '\r', secret + '\n']) {
      const h = routeHarness({ ...stage, M18_CRON_SECRET: own, [key]: secret }, 'import')
      const r = NextRequestAdapter.fromNodeNextRequest({ method: 'POST', url: endpoint,
        headers: { ...authorized, 'content-length': '0' }, body: Readable.from([]) } as any, new AbortController().signal)
      const reply = await h.post(r)
      assert.equal(reply.status, 401, key)
      assert.deepEqual(reply.body, { code: 'TEST_UNAUTHORIZED' })
      assert.equal(r.bodyUsed, false)
      assert.deepEqual(h.imports, [])
      assert.deepEqual(h.args, [])
      assert.equal(h.comparisons(), 0)
      noStore(reply)
    }
    const h = routeHarness({ ...stage, [key]: secret + 'x' })
    assert.equal((await h.post(request(endpoint, 'POST', { authorization: `Bearer ${secret}x` }))).status, 401, key)
    assert.deepEqual(h.imports, [])
    assert.deepEqual(h.args, [])
    assert.equal((await h.post(request())).status, 200, key)
  }
})

test('TEST HTTP: autorización sin payload llama sólo confirmación constante; no usa caller URLs/to/mode/runId/flags ni Graph raw', async () => {
  const result = { ...outcome, rawGraph: { token: 'RAW_PROVIDER_SECRET' }, url: 'https://graph.invalid/private', to: 'forbidden@invalid' }
  const h = routeHarness(stage, undefined, result)
  const reply = await h.post(request(endpoint, 'POST', { ...authorized, 'content-length': '0',
    url: 'https://forbidden.invalid', to: 'other@invalid', mode: 'LIVE', runId: 'caller', test: '0' }))
  assert.equal(reply.status, 200)
  assert.deepEqual(h.imports, ['engine', 'receipt'])
  assert.deepEqual(h.args.map(args => Array.from(args)), [[SUPPORT_OPERATOR_TEST_CONFIRMATION]])
  assert.deepEqual(reply.body, outcome)
  assert.equal(JSON.stringify(reply).includes('RAW_PROVIDER_SECRET'), false)
  assert.equal(JSON.stringify(reply).includes('forbidden'), false)
  noStore(reply)
  for (const mailStatus of ['FAILED', 'UNCERTAIN', 'DEDUPLICATED']) {
    const failed = routeHarness(stage, undefined, { ...outcome, scenarioPassed: false, mailStatus })
    const own = await failed.post(request())
    assert.equal(own.body.ok, false)
    assert.equal(own.body.scenarioPassed, false)
    assert.equal(own.body.mailStatus, mailStatus)
  }
})

test('TEST HTTP: import/receipt/ejecución fallida devuelve sólo 503 cerrado sin logs ni error raw', async () => {
  for (const failure of ['import', 'receipt-import', 'execute'] as const) {
    const h = routeHarness(stage, failure)
    const reply = await h.post(request())
    assert.equal(reply.status, 503)
    assert.deepEqual(reply.body, { code: 'SUPPORT_DOWNLOAD_TEST_FAILED' })
    assert.equal(JSON.stringify(reply).includes('RAW_PROVIDER_SECRET'), false)
    assert.equal(h.comparisons(), 1)
    noStore(reply)
  }
})

test('TEST HTTP: errores propios del motor conservan outcome cerrado y HTTP 503, sin raw Graph', async () => {
  for (const errorCode of ['CONFIG_BLOCKED', 'DB_UNAVAILABLE', 'PERSISTENCE_FAILED', 'MAIL_PERSISTENCE_FAILED']) {
    const result = { ...outcome, scenarioPassed: false, errorCode, rawGraph: 'RAW_PROVIDER_SECRET' }
    const h = routeHarness(stage, undefined, result)
    const reply = await h.post(request())
    assert.equal(reply.status, 503)
    assert.equal(reply.body.errorCode, errorCode)
    assert.equal(reply.body.ok, false)
    assert.equal(reply.body.scenarioPassed, false)
    assert.equal(JSON.stringify(reply).includes('RAW_PROVIDER_SECRET'), false)
    noStore(reply)
  }
})

const proxySource = read('proxy.js'), proxyAst = ast(proxySource, 'proxy.js')
function namedFunction(name: string) {
  const node = proxyAst.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(node, 'Función real presente: ' + name)
  return node
}
function namedVariable(statements: ts.NodeArray<ts.Statement>, name: string) {
  const matches = statements.filter((node): node is ts.VariableStatement => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(d => d.name.getText(proxyAst) === name))
  assert.equal(matches.length, 1, 'Declaración real única: ' + name)
  return matches[0]
}
const proxyBody = namedFunction('proxy').body!
const declaration = namedVariable(proxyBody.statements, 'supportDownloadsAllowed')
const m2NightDeclaration = namedVariable(proxyBody.statements, 'm2DashboardNightAllowed')
type Block = 'sandbox' | 'external' | 'readonly'
const prefixes = { sandbox: "process.env.FINANCE_STAGING_SANDBOX === '1'",
  external: "process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED === '1'", readonly: "process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1'" }
const blocks = Object.fromEntries(Object.entries(prefixes).map(([key, prefix]) => {
  const nodes = proxyBody.statements.filter((node): node is ts.IfStatement => ts.isIfStatement(node) && node.expression.getText(proxyAst).startsWith(prefix))
  assert.equal(nodes.length, 1, 'Bloque real único: ' + key)
  return [key, nodes[0]]
})) as Record<Block, ts.IfStatement>
const constants = ['SAFE_API_METHODS', 'IMPERSONATION_HEADER', 'EXPECTED_IMPERSONATION_SESSION_HEADER']
  .map(name => namedVariable(proxyAst.statements, name).getText(proxyAst)).join('\n')
const helpers = ['blockedBoundary', 'isNextAuthOrLoginPath', 'isSyncImportOrGraphPath', 'isOutboundMailOrCommunicationPath', 'isAuthorizedP2Path']
  .map(name => namedFunction(name).getText(proxyAst)).join('\n')
async function proxyHarness(r = request(), delta: Env = {}, selected: Block[] = ['sandbox', 'external', 'readonly'], handler?: (request: Request) => Promise<Reply>, trustedActing = false) {
  Object.defineProperty(r, 'nextUrl', { value: new URL(r.url), configurable: true })
  const env = { ...stage, ...delta }, trustedHeaders = new Headers(r.headers)
  if (trustedActing) trustedHeaders.set('x-io-impersonation-context', 'synthetic-server-acting')
  const trace = { allowed: false, handlerCalls: 0, imports: 0 }
  const source = `async function isolatedProxy() {
    ${declaration.getText(proxyAst)}
    ${m2NightDeclaration.getText(proxyAst)}
    trace.allowed = supportDownloadsAllowed;
    const path = request.nextUrl.pathname;
    const isMutatingApiMethod = !SAFE_API_METHODS.has(request.method);
    ${selected.map(name => blocks[name].getText(proxyAst)).join('\n')}
    return continueToHandler(request);
  }
  ${constants}\n${helpers}\nisolatedProxy();`
  const reply: Reply = await vm.runInNewContext(compile(source, 'proxy-extract.ts'), {
    request: r, trustedHeaders, trace, process: { env }, NextResponse,
    m10LocalStageAllowed: false, m17LocalWriteAllowed: false, draxtonNativeMutationAllowed: false,
    reportsHistoryStagePostAllowed: () => false, m9StagePostAllowed: () => false,
    m365LegacyLocalSandboxEnabled: () => false, m365LegacyMailRouteFromPath: () => false,
    m365FichaLecturaRequestAllowed: () => false,
    m365LegacyPendingBody: () => { throw new Error('No entrada en correo M365') },
    async continueToHandler(input: Request) {
      trace.handlerCalls++
      return handler ? handler(input) : { status: 200, body: { code: 'CONTINUE_TO_OTHER_GUARDS_NOT_AUTHORIZED' }, headers: {} }
    },
    require(name: string) {
      if (name === './lib/soporte-remoto/boundary') {
        trace.imports++
        return { supportDownloadRequestAllowed, supportDownloadOperatorTestRequestAllowed }
      }
      if (name === '@/lib/m16/boundary') return { m16QuestionPostAllowed: () => false }
      if (name === './lib/m2/dashboard-summary-night-boundary') return { m2DashboardNightRequestAllowed }
      throw new Error('Dependencia no autorizada en proxy TEST')
    },
  }, { timeout: 1000 })
  return { reply, trace }
}

test('TEST proxy AST: sólo hunk M18 + mutación del mismo sandbox; cero early return o cambios readonly/ACL/cookies/Azure', () => {
  // Alcance causal AST, sin huellas por archivo ni pins de entrega.
  assert.ok(declaration.pos < blocks.sandbox.pos)
  assert.ok(blocks.sandbox.pos < blocks.external.pos && blocks.external.pos < blocks.readonly.pos)
  assert.doesNotMatch(declaration.getText(proxyAst), /\breturn\b|NextResponse|cookies|prisma|email/)
  const references: ts.Identifier[] = []
  function visit(node: ts.Node) { if (ts.isIdentifier(node) && node.text === 'supportDownloadsAllowed') references.push(node); ts.forEachChild(node, visit) }
  visit(proxyBody)
  assert.equal(references.length, 4)
  for (const ref of references.slice(1)) {
    assert.ok([blocks.sandbox, blocks.external].some(block => ref.pos > block.pos && ref.end < block.end))
  }
  assert.doesNotMatch(blocks.readonly.getText(proxyAst), /supportDownloadsAllowed/)
})

test('TEST proxy real: POST TEST y GET LIVE exactos pasan sólo los dos bloqueos y readonly normal, no early auth', async () => {
  for (const r of [request(), request(live, 'GET')]) {
    for (const selected of [['sandbox'], ['external'], ['readonly'], ['sandbox', 'external', 'readonly']] as Block[][]) {
      const result = await proxyHarness(r, {}, selected)
      assert.equal(result.trace.allowed, true)
      assert.equal(result.reply.status, 200)
      assert.equal(result.trace.handlerCalls, 1)
    }
  }
  const h = routeHarness()
  const unauth = await proxyHarness(request(endpoint, 'POST', {}), {}, undefined, h.post)
  assert.equal(unauth.reply.status, 401)
  assert.equal(unauth.trace.handlerCalls, 1)
  assert.deepEqual(h.imports, [])
  const auth = await proxyHarness(request(), {}, undefined, h.post)
  assert.equal(auth.reply.status, 200)
  assert.deepEqual(h.imports, ['engine', 'receipt'])
  assert.deepEqual(auth.reply.body, outcome)
})

test('TEST proxy real: vecinos/métodos/LIVE POST/payload/query/headers/main y Preview vecina no alcanzan continuación', async () => {
  const cases: { r: Request; delta?: Env }[] = [
    ...deniedUrls.map(url => ({ r: request(url) })),
    ...['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE'].map(method => ({ r: request(endpoint, method) })),
    { r: request(live) }, { r: request(endpoint, 'POST', authorized, '') }, { r: request(endpoint, 'POST', authorized, '{}') },
    { r: request(endpoint, 'POST', { ...authorized, 'content-length': '1' }) },
    { r: request(endpoint, 'POST', { ...authorized, 'transfer-encoding': 'chunked' }) },
    ...actingHeaders.map(name => ({ r: request(endpoint, 'POST', { ...authorized, [name]: 'synthetic' }) })),
    ...deniedEnvironments.filter(env => env.FINANCE_STAGING_SANDBOX !== '0' && !Object.hasOwn(env, 'FINANCE_STAGING_SANDBOX'))
      .map(delta => ({ r: request(), delta })),
  ]
  for (const fixture of cases) {
    for (const selected of [['sandbox'], ['external'], ['sandbox', 'external', 'readonly']] as Block[][]) {
      const result = await proxyHarness(fixture.r, fixture.delta ?? {}, selected)
      assert.equal(result.trace.allowed, false, fixture.r.url + ':' + fixture.r.method)
      assert.equal(result.reply.status, 403)
      assert.equal(result.trace.handlerCalls, 0)
    }
  }
  const acting = await proxyHarness(request(), {}, undefined, undefined, true)
  assert.equal(acting.trace.allowed, false)
  assert.equal(acting.trace.handlerCalls, 0)
  assert.equal(acting.trace.imports, 0)
  for (const delta of [{ FINANCE_STAGING_SANDBOX: '0' }, { FINANCE_STAGING_SANDBOX: undefined }]) {
    const result = await proxyHarness(request(), delta, ['external'])
    assert.equal(result.trace.allowed, false)
    assert.equal(result.reply.status, 403)
  }
})

test('TEST proxy real: readonly bloquea POST TEST aun con sandbox/external apagados; no env ni loader real', async () => {
  for (const r of [request(), request(endpoint, 'GET'), request(endpoint, 'HEAD'), request(live), request(live, 'GET')]) {
    const h = routeHarness({ ...stage, FINANCE_DEPLOYMENT_READ_ONLY: '1' }, 'import')
    const result = await proxyHarness(r, { FINANCE_DEPLOYMENT_READ_ONLY: '1', FINANCE_STAGING_SANDBOX: '0', FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' }, undefined, h.post)
    assert.equal(result.trace.allowed, false)
    assert.equal(result.reply.status, 403)
    assert.equal(result.reply.body.codigo, 'FINANCE_DEPLOYMENT_READ_ONLY')
    assert.equal(result.trace.handlerCalls, 0)
    assert.deepEqual(h.imports, [])
  }
  const result = await proxyHarness(request(), { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, ['readonly'])
  assert.equal(result.reply.body.codigo, 'FINANCE_DEPLOYMENT_READ_ONLY')
})
