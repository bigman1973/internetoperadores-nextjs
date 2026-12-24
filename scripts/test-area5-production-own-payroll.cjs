'use strict'
/**
 * Production A5 — propuesta focal, NO EJECUTADA al prepararla.
 *
 * Instalación: colocar este único archivo en scripts/ del worktree integrado.
 *   node --test scripts/test-area5-production-own-payroll.cjs
 * Preparación fuera del worktree (sin copiar fuentes):
 *   AREA5_CANDIDATE_ROOT=/home/ubuntu/area5-production-preparacion-20261224/candidato \
 *     node --test /home/ubuntu/area5-production-preparacion-20261224/test-area5-production-own-payroll.cjs
 *
 * ROOT = dirname/.. salvo override EXPLÍCITO AREA5_CANDIDATE_ROOT.
 * AREA5_BASE_MAIN_ROOT: referencia main (default área5-production-20261224).
 * AREA5_TEST_DEPS_ROOT: node_modules (local si existe; luego el anchor indicado).
 * El overlay preparatorio no contiene context/owner/server: sólo esos soportes
 * conocidos se leen desde baseMain. Guard/contract/canonical/domain/handlers/proxy
 * SIEMPRE son los del candidato. No git, SQL, build, HTTP, copias ni escrituras.
 *
 * REAL, transpileModule + VM: guard, contrato, política canónica, MAC de context,
 * owner-policy y catálogo; ambos handlers; proxy COMPLETO, exponiendo sus tres
 * boundaries internas sin reconstruirlas; dominio A5 para el caso de inactividad.
 * DOBLES EXPLÍCITOS: getToken/getServerSession/authOptions, readDraxtonPageScope,
 * resolveLiveImpersonation/readImpersonationClaims/audit, DB y Graph. Las marcas
 * cookies son objetos inertes, NO cookies NextAuth/JWE reales. El MAC usa una
 * clave sintética de memoria; no es credencial ni prueba del ledger nativo.
 *
 * Límites: no Auth/OAuth/callback/JWE, SQL/Prisma real, HTTP/Next middleware real,
 * Graph ni ledger/fingerprint/receipt/adopción reales. Scope válido es una fixture
 * tipada, no evidencia Production. El guard no verifica activo: A5 dominio lo hace.
 * La rama Native Production sigue intacta; no se amplía MATRIX/SENSITIVE ni se
 * pretende cobertura global/100%. Sync se evalúa desde AST, no ejecuta su handler.
 * Un import o IO inesperado se registra y hace FALLAR incluso si el source catch
 * lo transforma en DENY; nunca se permite require/fetch libre dentro de las VM.
 */
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const ROOT = path.resolve(process.env.AREA5_CANDIDATE_ROOT || path.join(__dirname, '..'))
const BASE = path.resolve(process.env.AREA5_BASE_MAIN_ROOT || '/home/ubuntu/area5-production-20261224')
const DEPS = path.resolve(process.env.AREA5_TEST_DEPS_ROOT ||
  (fs.existsSync(path.join(ROOT, 'node_modules/typescript')) ? path.join(ROOT, 'node_modules') :
    '/home/ubuntu/internetoperadores-nextjs/node_modules'))
const dependencyRequire = createRequire(path.join(DEPS, '__area5_dependency_anchor__.cjs'))
const ts = dependencyRequire('typescript')
const { NextResponse } = dependencyRequire('next/server')
const FILES = {
  guard: 'lib/area4/own-payroll.ts', contract: 'lib/area4/draxton-page-contract.ts',
  canonical: 'lib/impersonation-policy.ts', context: 'lib/impersonation-context.ts',
  owner: 'lib/area4/policy.ts', finance: 'lib/impuestos/auth-permisos.ts',
  registry: 'lib/area4/section-registry.ts', server: 'lib/area4/draxton-page-server.ts',
  domain: 'lib/area5/nominas-propias.ts', proxy: 'proxy.js',
  list: 'app/api/empleado/nominas/route.ts',
  pdf: 'app/api/empleado/nominas/documento/[fileId]/route.ts',
}
const SUPPORT = new Set(['context', 'owner', 'finance', 'server'])
const SOURCE_PATH = Object.fromEntries(Object.entries(FILES).map(([key, relative]) => {
  const candidate = path.join(ROOT, relative)
  return [key, SUPPORT.has(key) && !fs.existsSync(candidate) ? path.join(BASE, relative) : candidate]
}))
const SOURCE = Object.fromEntries(Object.entries(SOURCE_PATH).map(([key, filename]) => {
  assert.ok(fs.existsSync(filename), `Falta source REAL ${key}: ${filename}; integrar o usar AREA5_CANDIDATE_ROOT`)
  return [key, fs.readFileSync(filename, 'utf8')]
}))
const ORIGIN = 'https://www.internetoperadores.com'
const LIST = '/api/empleado/nominas'
const DOCUMENT = LIST + '/documento/'
const FILE_ID = 'AbCd!_.~-2026'
const PDF = DOCUMENT + FILE_ID
const SID = '11111111-1111-4111-8111-111111111111'
const OTHER_SID = '22222222-2222-4222-8222-222222222222'
const COOKIE = '__Secure-next-auth.session-token'
const PRIVATE = 'ISOLATED_PRIVATE_FAULT_NEVER_SERIALIZE'
const copy = value => structuredClone(value)
const plain = value => JSON.parse(JSON.stringify(value))
const inertCookie = () => ({ name: COOKIE, value: 'INERT_MARKER_NOT_A_COOKIE_NOT_A_JWE' })
const parse = key => ts.createSourceFile(SOURCE_PATH[key], SOURCE[key], ts.ScriptTarget.Latest, true,
  key === 'proxy' ? ts.ScriptKind.JS : ts.ScriptKind.TS)
function nodes(node, predicate) {
  const found = []
  function visit(current) { if (predicate(current)) found.push(current); ts.forEachChild(current, visit) }
  visit(node)
  return found
}
function one(items, label) { assert.equal(items.length, 1, `AST único: ${label}`); return items[0] }
function fn(key, name) { return one(nodes(parse(key), n => ts.isFunctionDeclaration(n) && n.name?.text === name), name) }
function declaration(key, name) {
  return one(nodes(parse(key), n => ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name), name)
}
const printer = ts.createPrinter({ removeComments: true })
function printed(node, sourceFile) { return printer.printNode(ts.EmitHint.Unspecified, node, sourceFile) }
function baseAst(relative) {
  const filename = path.join(BASE, relative)
  assert.ok(fs.existsSync(filename), `Falta referencia baseMain ${filename}`)
  return ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true)
}
function callNames(node) {
  return nodes(node, ts.isCallExpression).map(n => ({ name: n.expression.getText(), pos: n.pos, node: n }))
}

function rig(options = {}) {
  // Sólo memoria: NUNCA heredar secretos, URL de DB o process.env del host.
  const env = {
    NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
    FINANCE_STAGING_SANDBOX: '0', IO_PRODUCTION_READ_ONLY: '0', FINANCE_DEPLOYMENT_READ_ONLY: '0',
    FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', NEXTAUTH_URL: ORIGIN,
    NEXTAUTH_SECRET: 'AREA5_ISOLATED_SYNTHETIC_MAC_KEY_NOT_CREDENTIAL_'.repeat(2),
    DATABASE_URL: 'postgresql://postgres:INERT_NOT_A_PASSWORD@yamanote.proxy.rlwy.net:34880/railway?sslmode=require',
    AREA4_OWNER_USER_ID: '3', IMPERSONATION_ALLOWED_ACTOR_IDS: '3', IMPERSONATION_PRODUCTION_ENABLED: '1',
    ...options.env,
  }
  const calls = [], unexpected = []
  function trap(label) { unexpected.push(label); throw Error('UNEXPECTED_IMPORT_OR_IO:' + label) }
  function clean() { assert.deepEqual(unexpected, [], 'Import/IO inesperado: no aceptar el DENY como prueba válida') }
  function load(key, imports = {}, suffix = '') {
    const compiled = ts.transpileModule(SOURCE[key] + suffix, {
      fileName: SOURCE_PATH[key], compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true, allowJs: true,
      }, reportDiagnostics: true,
    })
    const errors = (compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error)
    assert.equal(errors.length, 0, errors.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'))
    const module = { exports: {} }
    vm.runInNewContext(compiled.outputText, {
      module, exports: module.exports,
      require(name) { return Object.hasOwn(imports, name) ? imports[name] : trap(`${key}:${name}`) },
      process: { env }, Buffer, URL, URLSearchParams, Headers, Date, Error, Uint8Array, TextDecoder,
      console: { log: () => trap('console.log'), info: () => trap('console.info'), error: () => trap('console.error') },
      fetch: () => trap('fetch'), performance: { now: () => 0 },
    }, { filename: SOURCE_PATH[key], timeout: 2000 })
    clean()
    return module.exports
  }
  const contract = load('contract')
  const canonical = load('canonical', { './area4/draxton-page-contract': contract })
  const context = load('context', { 'node:crypto': crypto, '@/lib/impersonation-policy': canonical })
  const registry = load('registry')
  const finance = load('finance')
  const owner = load('owner', { '../impuestos/auth-permisos': finance, './section-registry': registry })
  const state = {
    decoded: { id: '7', userType: 'admin', role: 'VISOR' },
    session: { user: { id: '7', userType: 'admin', role: 'VISOR', email: 'obsolete@example.invalid' } },
    scope: null, scopeFault: false, decodeFault: false, sessionFault: false, liveFault: false, auditFault: false,
    live: { actor: { id: 3 }, target: { id: 7 }, active: { targetId: '7', sessionId: SID, targetName: 'Memory target' }, reason: null },
    domainResult: null, domainFault: false, graphFault: false,
  }
  function scopeFixture() {
    // Shape real de DraxtonPageScope; valid NO acredita receipts/adopción/DB.
    return { userId: 7, valid: true, email: 'fixture@example.invalid', revision: 'fixture-revision-not-a-receipt',
      grants: copy(contract.DRAXTON_PAGE_GRANTS), operationId: 'fixture-only-operation', bindingHash: contract.DRAXTON_PRODUCTION_BINDING_HASH }
  }
  function setActing() {
    state.decoded = { id: '7', userType: 'admin', original: { id: '3', synthetic: true },
      impersonation: { v: 'v1', actorId: '3', targetId: '7', sessionId: SID } }
    state.session = { user: { id: '7', userType: 'admin', role: 'SUPER_ADMIN', roles: ['RRHH'] },
      impersonation: copy(state.decoded.impersonation) }
    state.scope = scopeFixture()
  }
  if (options.scoped) state.scope = scopeFixture()
  if (options.acting) setActing()
  let currentRequest
  const database = new Proxy({}, { get(_target, name) { return trap('database.' + String(name)) } })
  const jwtDouble = { getToken: async input => {
    calls.push('decode:double'); assert.equal(input.req, currentRequest)
    assert.equal(input.cookieName, COOKIE); assert.equal(input.secret, env.NEXTAUTH_SECRET)
    if (state.decodeFault) throw Error(PRIVATE)
    return state.decoded
  } }
  const authOptions = { syntheticAuthOptionsDouble: true }
  const sessionDouble = { getServerSession: async input => {
    calls.push('session:double'); assert.equal(input, authOptions)
    if (state.sessionFault) throw Error(PRIVATE)
    return state.session
  } }
  const scopeDouble = {
    readDraxtonPageScope: async (db, id) => {
      calls.push('scope:double'); assert.equal(db, database); assert.equal(id, Number(state.decoded?.id || state.session?.user?.id))
      if (state.scopeFault) throw Error(PRIVATE)
      return state.scope
    },
    // Capability es función REAL del server nativo, aislada desde su AST; no
    // cargar el servidor completo ni reemplazar sus receipts/consultas SQL.
    draxtonScopeCapability: null,
  }
  const capabilityAst = one(nodes(parse('server'), n => ts.isFunctionDeclaration(n) && n.name?.text === 'draxtonScopeCapability'), 'draxtonScopeCapability')
  const capabilityJs = ts.transpileModule(capabilityAst.getText(), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText
  const capabilityModule = { exports: {} }
  vm.runInNewContext(capabilityJs, { module: capabilityModule, exports: capabilityModule.exports }, { timeout: 1000 })
  scopeDouble.draxtonScopeCapability = capabilityModule.exports.draxtonScopeCapability
  assert.equal(typeof scopeDouble.draxtonScopeCapability, 'function')
  const liveDouble = async token => {
    calls.push('live:double'); assert.equal(token, state.decoded)
    if (state.liveFault) throw Error(PRIVATE)
    return state.live
  }
  const nativeDouble = {
    nextAuthSessionCookieName: () => COOKIE, resolveLiveImpersonation: liveDouble,
    readImpersonationClaims: token => { calls.push('claims:double'); return token?.impersonation || null },
    appendImpersonationAudit: async record => {
      calls.push('audit:double'); assert.ok(['DENIED', 'ATTEMPT'].includes(record.outcome))
      if (state.auditFault) throw Error(PRIVATE)
    },
    terminateImpersonationToken: () => trap('native.terminate'),
  }
  const guard = load('guard', {
    'next/server': { NextResponse }, './draxton-page-contract': contract, './draxton-page-server': scopeDouble,
    '@/lib/impersonation-context': { ...context, resolveSignedImpersonationContext: value => {
      calls.push('mac:real'); return context.resolveSignedImpersonationContext(value)
    } },
    'next-auth/jwt': jwtDouble, 'next-auth': sessionDouble, '@/lib/auth': { authOptions },
    '@/lib/impersonation': nativeDouble, '@/lib/impersonation-policy': canonical, '@/lib/area4/policy': owner,
  })
  function request(input = {}) {
    const pathname = input.path ?? LIST, query = new URLSearchParams(input.query ?? '')
    const origin = input.origin ?? ORIGIN, method = input.method ?? 'GET'
    const headers = new Headers(input.headers || {})
    currentRequest = { method, headers, url: input.rawUrl ?? origin + pathname + (query.size ? '?' + query.toString() : ''),
      nextUrl: { origin, pathname, searchParams: query, protocol: origin.startsWith('https:') ? 'https:' : 'http:' },
      cookies: { getAll: () => input.cookies || [] } }
    for (const member of ['body', 'json', 'text', 'arrayBuffer', 'formData', 'clone']) {
      Object.defineProperty(currentRequest, member, { get: () => trap('request.' + member) })
    }
    if (input.mac === 'valid' || input.mac === 'tampered') {
      let signed = context.signTrustedImpersonationContext({ v: 'v1', actorId: 3, targetId: 7, sessionId: SID,
        reason: null, method, path: pathname, action: null, ip: null, ipSource: 'untrusted_proxy', ...input.bindings })
      if (input.mac === 'tampered') {
        const [payload, signature] = signed.split('.')
        signed = payload + '.' + (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)
      }
      headers.set('x-io-impersonation-context', signed)
    } else if (input.mac === 'invalid') headers.set('x-io-impersonation-context', 'INERT_NOT_A_MAC')
    return currentRequest
  }
  async function authorize(input = {}) {
    const result = await guard.authorizeArea4OwnPayrollRequest(database, request(input))
    clean(); return result
  }
  function domainDouble() {
    return {
      readOwnPayroll: async (db, session, query) => {
        calls.push('domain:list:double'); assert.equal(db, database); assert.equal(session, state.session)
        assert.equal(query.get('offset'), '25')
        if (state.domainFault) throw Error(PRIVATE)
        return state.domainResult || { status: 200, body: { empleado: { nombreCompleto: 'Memory' }, nominas: [],
          isImpersonating: state.session.impersonation != null, hayMas: false, offset: 25 } }
      },
      resolveOwnPayrollDocument: async (db, session, id, query) => {
        calls.push('domain:ownership:double'); assert.equal(db, database); assert.equal(session, state.session)
        assert.equal(id, FILE_ID); assert.equal(query.size, 0)
        if (state.domainFault) throw Error(PRIVATE)
        return state.domainResult || { ok: true, fileId: FILE_ID }
      },
    }
  }
  async function handler(kind, input = {}) {
    const route = load(kind, {
      'next/server': { NextResponse }, '@/lib/prisma': { __esModule: true, default: database },
      '@/lib/area4/own-payroll': guard, '@/lib/area5/nominas-propias': domainDouble(),
      '@/lib/microsoft-graph': { downloadCostesFile: async id => {
        calls.push('graph:double'); assert.equal(id, FILE_ID)
        if (state.graphFault) throw Error(PRIVATE)
        return Buffer.from('%PDF-INERT-NOT-A-REAL-DOCUMENT')
      } },
    })
    const req = request({ path: kind === 'pdf' ? PDF : LIST, query: kind === 'list' ? 'offset=25' : '', ...input })
    const params = { then(resolve) { calls.push('params:double'); resolve({ fileId: FILE_ID }) } }
    const response = await route.GET(req, { params }); clean(); return response
  }
  function proxyBoundaries() {
    const notCalled = label => () => trap(label)
    const deniedPageDouble = { isDocumentNavigation: () => false,
      renderDraxtonPageDenied: notCalled('renderDraxtonPageDenied'), renderActingDeniedPage: notCalled('renderActingDeniedPage') }
    // Se transpila TODO proxy.js. No extraer/recrear sus boundaries ni su lógica.
    return load('proxy', {
      'next/server': { NextResponse },
      './lib/admin-render-surface': { ADMIN_RENDER_SURFACE_HEADER: 'x-inert-admin-surface', adminRenderSurface: notCalled('adminRenderSurface') },
      './lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: notCalled('conciliarRuntimeConfigured') },
      './lib/high-risk-api-policy': { highRiskApiRequirement: notCalled('highRiskApiRequirement') },
      './lib/altas/contrato-access': { hasAltaContractCapability: notCalled('hasAltaContractCapability') },
      './lib/m365-legacy-policy': { isM365LegacyLocalActivity: notCalled('m365.local'), m365LegacyLocalSandboxEnabled: notCalled('m365.enabled'),
        m365LegacyMailRouteFromPath: notCalled('m365.mail'), m365LegacyPendingBody: notCalled('m365.pending') },
      'next-auth/jwt': jwtDouble, '@/lib/impersonation-policy': canonical, '@/lib/impersonation': nativeDouble,
      '@/lib/impersonation-context': context, '@/lib/prisma': { __esModule: true, default: database },
      '@/lib/area4/draxton-page-server': scopeDouble, '@/lib/area4/draxton-page-contract': contract,
      '@/lib/area4/section-registry': registry, '@/lib/impersonation-denied-page': deniedPageDouble,
      '@/lib/area4/production-presentation': { productionPresentationEnabled: () => false },
    }, '\nexport const __area5FocusedBoundaries = { impersonationBoundary, draxtonPersonalPageBoundary, area4RegisteredAdminApiBoundary };\n').__area5FocusedBoundaries
  }
  async function boundary(which, input = {}, verifiedScope) {
    const real = proxyBoundaries()
    const req = request(input)
    const result = which === 'personal' ? await real.draxtonPersonalPageBoundary(req, verifiedScope) :
      which === 'registered' ? await real.area4RegisteredAdminApiBoundary(req) : await real.impersonationBoundary(req)
    clean(); return result
  }
  return { env, calls, state, unexpected, clean, trap, load, contract, canonical, context, owner, registry,
    scopeFixture, setActing, database, authorize, handler, request, boundary }
}
async function denied(r, input = {}, status = 403) {
  const result = await r.authorize(input)
  assert.equal(result.ok, false); assert.equal(result.response.status, status)
  assert.equal(result.response.headers.get('cache-control'), 'private, no-store, max-age=0')
  assert.equal(result.response.headers.get('vary'), 'Cookie')
  assert.equal(result.response.headers.get('x-content-type-options'), 'nosniff')
  const body = await result.response.json()
  assert.deepEqual(body, { error: r.contract.DRAXTON_PAGE_DENIED })
  assert.doesNotMatch(JSON.stringify(body), /ISOLATED_PRIVATE|postgresql:|example.invalid/)
  r.clean(); return result
}
function before(calls, earlier, later) {
  assert.ok(calls.includes(earlier) && calls.includes(later), `Faltan ${earlier}/${later}: ${calls}`)
  assert.ok(calls.indexOf(earlier) < calls.indexOf(later), `${earlier} debe preceder ${later}: ${calls}`)
}
function noDomain(r) { assert.ok(!r.calls.some(c => /^(?:domain:|graph:|params:)/.test(c))); r.clean() }
function equalSuccess(r, result) {
  assert.equal(result.ok, true); assert.equal(result.session, r.state.session)
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'session']); r.clean()
}

// 34 casos focales (tablas internas acotadas, no matriz histórica de 375 tests).
test('01 sources: guard sin SQL/body/Graph ni privilegio; MAC primero; servidor Native Production intacto', () => {
  assert.doesNotMatch(SOURCE.guard, /request\.(?:body|json|text|clone|formData|arrayBuffer)|\$(?:queryRaw|executeRaw|transaction)|\.(?:findUnique|findMany|create|update|delete|upsert)\(/)
  assert.doesNotMatch(SOURCE.guard, /(?:from|import\()['"]@\/lib\/(?:area5|microsoft-graph)|SUPER_ADMIN|RRHH/)
  const calls = callNames(fn('guard', 'authorizeArea4OwnPayrollRequest'))
  assert.ok(calls.find(c => c.name === 'resolveSignedImpersonationContext').pos < calls.find(c => c.name === 'getToken').pos)
  assert.ok(calls.find(c => c.name === 'getToken').pos < calls.find(c => c.name === 'getServerSession').pos)
  const baseServer = fs.readFileSync(path.join(BASE, FILES.server), 'utf8')
  assert.equal(SOURCE.server, baseServer, 'No cambiar el servidor nativo Production')
  // En overlay ausencia significa NO incluido; no se vende como ejecución del servidor.
  assert.ok(SOURCE_PATH.server === path.join(ROOT, FILES.server) || SUPPORT.has('server'))
})
test('02 MATRIX y SENSITIVE no se amplían: comparación AST con baseMain, nómina propia no recibe grant global', () => {
  const candidate = parse('canonical'), base = baseAst(FILES.canonical)
  for (const name of ['IMPERSONATION_ROUTE_MATRIX']) {
    const a = one(nodes(candidate, n => ts.isVariableDeclaration(n) && n.name.getText(candidate) === name), name)
    const b = one(nodes(base, n => ts.isVariableDeclaration(n) && n.name.getText(base) === name), name)
    assert.equal(printed(a.initializer, candidate), printed(b.initializer, base))
  }
  const a = fn('canonical', 'isSensitiveImpersonationPath')
  const b = one(nodes(base, n => ts.isFunctionDeclaration(n) && n.name?.text === 'isSensitiveImpersonationPath'), 'base sensitive')
  assert.equal(printed(a, candidate), printed(b, base))
  const r = rig()
  for (const pathname of ['/empleado/nominas', LIST, PDF]) {
    assert.equal(r.canonical.impersonationRouteDecision(pathname, 'GET', new URLSearchParams(), 7).allowed, false)
  }
  assert.equal(r.canonical.isSensitiveImpersonationPath('/api/admin/nominas/sync'), true)
})
test('03 contrato REAL: hojas exactas, offset 0..100000, fileId ASCII 4..220 y Portal V existente', () => {
  const r = rig(), allows = r.contract.draxtonOwnPayrollRequestAllowed
  for (const query of ['', 'offset=0', 'offset=25', 'offset=100000']) assert.equal(allows(LIST, 'GET', new URLSearchParams(query)), true)
  for (const id of ['abcd', FILE_ID, 'A'.repeat(220)]) {
    const pathname = DOCUMENT + id
    assert.equal(allows(pathname, 'GET', new URLSearchParams()), true)
    assert.deepEqual(plain(r.contract.draxtonApiCapability(pathname, 'GET')), { code: 'empleado.portal', capability: 'lectura' })
    assert.equal(r.contract.draxtonActingReadCode(pathname), 'empleado.portal')
  }
  assert.equal(r.contract.DRAXTON_PRODUCTION_ORIGIN, ORIGIN)
  assert.equal(r.contract.DRAXTON_PAGE_GRANTS.filter(g => g.codigo === 'empleado.portal').length, 1)
})
test('04 guard niega métodos no GET antes de decode/scope/body', async () => {
  for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'get']) {
    const r = rig({ acting: true }); await denied(r, { method }); assert.deepEqual(r.calls, ['mac:real'])
  }
})
test('05 query: offset no canónico, duplicados, selectores, keys extra y PDF con query', async () => {
  const queries = ['offset=', 'offset=01', 'offset=-1', 'offset=1e2', 'offset=1.5', 'offset=100001',
    'offset=1%0A', 'offset=%201', 'offset=0&offset=0', 'offset=25&as=3', 'empleado_id=7',
    '%75serId=7', 'actorId=3', 'targetId=7', 'foo=bar', 'limit=25']
  for (const query of queries) {
    const r = rig(); await denied(r, { query }); assert.deepEqual(r.calls, ['mac:real'])
  }
  for (const query of ['offset=0', 'download=1', 'as=3']) {
    const r = rig(); await denied(r, { path: PDF, query }); assert.deepEqual(r.calls, ['mac:real'])
  }
})
test('06 fileId/path: longitud, Unicode, final newline, nested, trailing, encoded y vecinos', async () => {
  for (const pathname of [LIST + '/', LIST + '-extra', '/api/admin/nominas', '/api/empleado/gastos',
    DOCUMENT + 'abc', DOCUMENT + 'a'.repeat(221), DOCUMENT + 'éabc', DOCUMENT + 'abcd\n',
    DOCUMENT + 'abcd\r\n', DOCUMENT + 'a%2Fbc', DOCUMENT + 'abc%64', PDF + '/', PDF + '/nested']) {
    const r = rig(); assert.equal(r.contract.draxtonOwnPayrollRequestAllowed(pathname, 'GET', new URLSearchParams()), false)
    await denied(r, { path: pathname }); assert.deepEqual(r.calls, ['mac:real'])
  }
})
test('07 entorno Production exacto: Stage/Preview/development, readonly y DSN alterados niegan sin SQL', async () => {
  const changes = [{ VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'development' }, { FINANCE_STAGING_SANDBOX: '1' },
    { IO_PRODUCTION_READ_ONLY: '1' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { DATABASE_URL: 'not-a-dsn' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas:x@yamanote.proxy.rlwy.net:34880/io_staging_finanzas' },
    { DATABASE_URL: 'postgresql://postgres:x@elsewhere.invalid:34880/railway' },
    { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:5432/railway' },
    { DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway' },
    { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:34880/railway?sslmode=require&sslmode=require' },
    { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:34880/railway?other=1' },
    { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:34880/railway#fragment' }]
  for (const env of changes) {
    const r = rig({ env, acting: true }); assert.equal(r.contract.draxtonProductionEnvironment(r.env), false)
    await denied(r); assert.deepEqual(r.calls, ['mac:real'])
  }
})
test('08 origen sólo https://www exacto, no apex/Stage/Preview/http/puerto', async () => {
  for (const origin of ['https://internetoperadores.com', 'https://staging.internetoperadores.com',
    'https://fixture-preview.vercel.app', 'http://www.internetoperadores.com', ORIGIN + ':444']) {
    const r = rig(); await denied(r, { origin }); assert.deepEqual(r.calls, ['mac:real'])
  }
  const r = rig(); await denied(r, { headers: { 'next-action': 'INERT' } }); assert.deepEqual(r.calls, ['mac:real'])
})
test('09 política canónica REAL conserva mixed case PDF; raw path mismatch y escapes/dot/backslash niegan', async () => {
  const r = rig()
  assert.equal(r.canonical.canonicalActingPath(PDF, PDF), PDF)
  for (const raw of ['/api/empleado/%6Eominas', '/api/empleado/x/../nominas',
    '/api//empleado/nominas', '/api/empleado/nominas/', DOCUMENT + 'ab%2Fcd', DOCUMENT + 'ab%2563d',
    '/api\\empleado/nominas', DOCUMENT + 'abcd\n']) {
    assert.equal(r.canonical.canonicalActingPath(raw, raw), null, raw)
    const isolated = rig(); await denied(isolated, { rawUrl: ORIGIN + raw, path: LIST })
    assert.ok(!isolated.calls.includes('decode:double'))
  }
  assert.equal(r.canonical.rawRequestPathBeforeNormalization(ORIGIN + '/api/empleado/%6Eominas?x=1'), '/api/empleado/%6Eominas')
})
test('10 MAC REAL inválido/tampered/empty y header acting retirado antes de auth/scope', async () => {
  for (const input of [{ mac: 'invalid' }, { mac: 'tampered' }, { headers: { 'x-io-impersonation-context': '' } },
    { headers: { 'x-io-acting-session': SID } }]) {
    const r = rig({ acting: true }); r.state.session = null
    await denied(r, input); assert.deepEqual(r.calls, ['mac:real'])
  }
})
test('11 sin sesión 401; credential-marker indescifrable/session sin token 403 sin SQL', async () => {
  const absent = rig(); absent.state.decoded = null; absent.state.session = null
  await denied(absent, {}, 401); assert.deepEqual(absent.calls, ['mac:real', 'decode:double', 'session:double'])
  for (const input of [{ cookies: [inertCookie()] }, { cookies: [{ ...inertCookie(), name: COOKIE + '.0' }] },
    { headers: { authorization: 'Bearer INERT_NOT_A_CREDENTIAL' } }]) {
    const r = rig(); r.state.decoded = null; await denied(r, input)
    assert.deepEqual(r.calls, ['mac:real', 'decode:double'])
  }
  const r = rig(); r.state.decoded = null; await denied(r); assert.ok(!r.calls.includes('scope:double'))
})
test('12 identidad: admin y UID string decimal int32 exacto/matching; no privilegios RRHH/actor', async () => {
  const mutations = [r => { r.state.decoded.id = '5' }, r => { r.state.decoded.id = 7 },
    r => { r.state.decoded.userType = 'cliente' }, r => { r.state.session.user.userType = 'cliente' },
    ...['07', '0', '-1', '7\n', '7 ', '2147483648', '9007199254740993', 7].map(id => r => { r.state.session.user.id = id })]
  for (const mutate of mutations) {
    const r = rig(); r.state.session.user.role = 'SUPER_ADMIN'; r.state.session.user.roles = ['RRHH']
    mutate(r); await denied(r); assert.ok(!r.calls.includes('scope:double'))
  }
})
test('13 positivo native ordinary scope NULL: retorno exacto {ok,session}, no ledger ni SQL', async () => {
  for (const id of ['3', '7', '52']) for (const input of [{}, { query: 'offset=100000' }, { path: PDF }]) {
    const r = rig(); r.state.decoded.id = id; r.state.session.user.id = id
    equalSuccess(r, await r.authorize(input))
    assert.deepEqual(r.calls, ['mac:real', 'decode:double', 'session:double', 'scope:double'])
  }
})
test('14 scope adoptado: invalid/UID discordante/Portal V ausente no fallback; ordinary válido sí', async () => {
  const positive = rig({ scoped: true }); equalSuccess(positive, await positive.authorize())
  for (const mutate of [r => { r.state.scope.valid = false }, r => { r.state.scope.userId = 5 },
    r => { r.state.scope.grants = [] }, r => { r.state.scope.grants.find(g => g.codigo === 'empleado.portal').lectura = false },
    r => { r.state.scope.grants = [{ codigo: 'admin', lectura: true, escritura: true }] }]) {
    const r = rig({ scoped: true }); mutate(r); await denied(r); assert.ok(!r.calls.includes('live:double'))
  }
})
test('15 scope NULL + acting identificable: decoded/session/context/falsy/original siempre DENY', async () => {
  for (const signal of ['decoded', 'session', 'context', 'false', 'null', 'original']) {
    const r = rig()
    if (signal === 'decoded') r.state.decoded.impersonation = { sessionId: SID }
    if (signal === 'session') r.state.session.impersonation = { sessionId: SID }
    if (signal === 'false') r.state.decoded.impersonation = false
    if (signal === 'null') r.state.decoded.impersonation = null
    if (signal === 'original') r.state.decoded.original = {}
    await denied(r, signal === 'context' ? { mac: 'valid' } : {})
    assert.ok(!r.calls.includes('live:double')); noDomain(r)
  }
})
test('16 session NULL y acting identificable son 403, no ordinary 401 ni fallback', async () => {
  for (const mac of [undefined, 'valid']) {
    const r = rig({ acting: true }); r.state.session = null
    await denied(r, { mac }); assert.ok(!r.calls.includes('scope:double'))
  }
})
test('17 positivo prod scoped acting con shapes correctos, MAC real y ledger DOUBLE explícito', async () => {
  for (const input of [{}, { query: 'offset=25' }, { query: 'offset=100000' }, { path: PDF }, { path: DOCUMENT + 'A'.repeat(220) }]) {
    const r = rig({ acting: true }); equalSuccess(r, await r.authorize({ ...input, mac: 'valid' }))
    assert.deepEqual(r.calls, ['mac:real', 'decode:double', 'session:double', 'scope:double', 'live:double'])
    assert.equal(r.state.live.active.targetId, '7'); assert.equal(r.state.live.target.id, 7)
  }
})
test('18 MAC path/method/action/owner actor/target/sessionId discordantes niegan antes ledger', async () => {
  for (const bindings of [{ path: PDF }, { method: 'HEAD' }, { action: 'download' }, { actorId: 52 },
    { targetId: 5 }, { sessionId: OTHER_SID }]) {
    const r = rig({ acting: true }); await denied(r, { mac: 'valid', bindings }); assert.ok(!r.calls.includes('live:double'))
  }
})
test('19 envelopes session/token ausentes o session bindings/config owner discordantes niegan', async () => {
  for (const mutate of [r => { delete r.state.session.impersonation }, r => { delete r.state.decoded.impersonation },
    r => { r.state.session.impersonation.actorId = '52' }, r => { r.state.session.impersonation.targetId = '5' },
    r => { r.state.session.impersonation.targetId = '07' }, r => { r.state.session.impersonation.sessionId = OTHER_SID },
    r => { r.env.AREA4_OWNER_USER_ID = '52' }]) {
    const r = rig({ acting: true }); mutate(r); await denied(r, { mac: 'valid' }); assert.ok(!r.calls.includes('live:double'))
  }
})
test('20 ledger DOUBLE: mismatches live target/actor/active target/sessionId y fallo niegan sin domain', async () => {
  for (const mutate of [r => { r.state.live.target.id = 5 }, r => { r.state.live.target.id = '7' },
    r => { r.state.live.actor.id = 52 }, r => { r.state.live.active.targetId = '5' },
    r => { r.state.live.active.targetId = 7 }, r => { r.state.live.active.sessionId = OTHER_SID },
    r => { r.state.live = null }, r => { r.state.liveFault = true }]) {
    const r = rig({ acting: true }); mutate(r); await denied(r, { mac: 'valid' })
    assert.ok(r.calls.includes('live:double')); noDomain(r)
  }
})
test('21 no cache de proof: revocación de Portal V o live entre llamadas vuelve a DENY', async () => {
  const r = rig({ acting: true }); equalSuccess(r, await r.authorize({ mac: 'valid' }))
  r.state.scope.grants.find(g => g.codigo === 'empleado.portal').lectura = false
  await denied(r, { mac: 'valid' }); assert.equal(r.calls.filter(c => c === 'scope:double').length, 2)
  assert.equal(r.calls.filter(c => c === 'live:double').length, 1)
  const live = rig({ acting: true }); equalSuccess(live, await live.authorize({ mac: 'valid' }))
  live.state.live.active.sessionId = OTHER_SID; await denied(live, { mac: 'valid' })
  assert.equal(live.calls.filter(c => c === 'live:double').length, 2)
})
test('22 fallos de decode/session/scope se cierran y no filtran detalles; unexpected imports no se ocultan', async () => {
  for (const phase of ['decodeFault', 'sessionFault', 'scopeFault']) {
    const r = rig({ acting: true }); r.state[phase] = true; await denied(r, { mac: 'valid' }); noDomain(r)
  }
  // Autoprueba del mecanismo: import inesperado queda registrado aunque una VM lo capture.
  const r = rig(); assert.throws(() => r.load('contract', {}, '\ntry { require("NOT_ALLOWED"); } catch {}\n'), /Import\/IO inesperado/)
  assert.ok(r.unexpected.some(label => label.endsWith(':NOT_ALLOWED')))
})
test('23 ambos handlers: source AST causal guard→dominio; PDF domain DENY antes Graph; no Graph en lista', () => {
  for (const key of ['list', 'pdf']) {
    const real = fn(key, 'GET'), calls = callNames(real)
    const auth = one(calls.filter(c => c.name === 'authorizeArea4OwnPayrollRequest'), key + ' guard')
    const domain = one(calls.filter(c => c.name === (key === 'list' ? 'readOwnPayroll' : 'resolveOwnPayrollDocument')), key + ' domain')
    assert.ok(auth.pos < domain.pos)
    const authDeny = one(nodes(real, n => ts.isIfStatement(n) && n.expression.getText() === 'auth.ok === false'), key + ' auth deny')
    assert.ok(authDeny.pos > auth.pos && authDeny.end < domain.pos)
    assert.ok(nodes(authDeny.thenStatement, ts.isReturnStatement).length > 0)
    if (key === 'pdf') {
      const graph = one(calls.filter(c => c.name === 'downloadCostesFile'), 'Graph')
      const ownDeny = one(nodes(real, n => ts.isIfStatement(n) && n.expression.getText() === 'own.ok === false'), 'own deny')
      assert.ok(domain.pos < ownDeny.pos && ownDeny.end < graph.pos)
      assert.ok(nodes(ownDeny.thenStatement, ts.isReturnStatement).length > 0)
    } else assert.ok(!calls.some(c => c.name === 'downloadCostesFile'))
  }
})
test('24 handlers reales + guard real: auth DENY no toca params/domino/Graph', async () => {
  for (const key of ['list', 'pdf']) for (const failure of ['mac', 'scopeNULL', 'sessionNULL', 'PortalV', 'live']) {
    const r = rig({ acting: true })
    if (failure === 'scopeNULL') r.state.scope = null
    if (failure === 'sessionNULL') r.state.session = null
    if (failure === 'PortalV') r.state.scope.grants = []
    if (failure === 'live') r.state.live.active.sessionId = OTHER_SID
    const response = await r.handler(key, { mac: failure === 'mac' ? 'invalid' : 'valid' })
    assert.equal(response.status, 403); noDomain(r)
  }
})
test('25 dispatch positivo handlers reales: guard→domain lista; guard→params→ownership→Graph DOUBLE', async () => {
  for (const acting of [false, true]) for (const key of ['list', 'pdf']) {
    const r = rig({ acting }); const response = await r.handler(key, acting ? { mac: 'valid' } : {})
    assert.equal(response.status, 200)
    const lastGuard = acting ? 'live:double' : 'scope:double'
    before(r.calls, lastGuard, key === 'list' ? 'domain:list:double' : 'params:double')
    if (key === 'pdf') {
      before(r.calls, 'params:double', 'domain:ownership:double'); before(r.calls, 'domain:ownership:double', 'graph:double')
      assert.equal(response.headers.get('content-type'), 'application/pdf')
    } else assert.ok(!r.calls.includes('graph:double'))
    assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0'); r.clean()
  }
})
test('26 PDF ownership DENY DOUBLE devuelve 403 sin Graph, aun con guard permitido', async () => {
  const r = rig({ acting: true }); r.state.domainResult = { ok: false, status: 403, error: 'Acceso no permitido' }
  const response = await r.handler('pdf', { mac: 'valid' })
  assert.equal(response.status, 403); assert.ok(r.calls.includes('domain:ownership:double'))
  assert.ok(!r.calls.includes('graph:double')); assert.deepEqual(await response.json(), { error: 'Acceso no permitido' })
})
test('27 handlers: errores domain/Graph sanitizados y privados, no detalles internos', async () => {
  for (const [key, phase, status] of [['list', 'domainFault', 503], ['pdf', 'domainFault', 502], ['pdf', 'graphFault', 502]]) {
    const r = rig(); r.state[phase] = true; const response = await r.handler(key)
    assert.equal(response.status, status); assert.doesNotMatch(await response.text(), /ISOLATED_PRIVATE|postgresql:/)
    assert.equal(response.headers.get('vary'), 'Cookie'); r.clean()
  }
})
test('28 activo es frontera REAL A5 dominio, NO guard SQL: ordinary NULL permite guard pero fila inactive DOUBLE niega', async () => {
  const r = rig(); equalSuccess(r, await r.authorize())
  const domain = r.load('domain')
  const memoryDb = new Proxy({ usuarioAdmin: { findUnique: async query => {
    r.calls.push('identity-row:double'); assert.equal(query.where.id, 7)
    assert.deepEqual(plain(query.select), { id: true, activo: true, email: true })
    return { id: 7, activo: false, email: 'memory@example.invalid' }
  } } }, { get(target, name) { return name in target ? target[name] : r.trap('A5domain.' + String(name)) } })
  const result = await domain.readOwnPayroll(memoryDb, r.state.session, new URLSearchParams())
  assert.equal(result.status, 403); assert.deepEqual(plain(result.body), { error: 'Acceso no permitido' })
  assert.deepEqual(r.calls.slice(4), ['identity-row:double']); r.clean()
})
test('29 proxy COMPLETO: own non-GET niega antes clone y antes scope/domain, tras live DOUBLE', async () => {
  for (const pathname of ['/empleado/nominas', LIST, PDF]) for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
    const r = rig({ acting: true })
    const result = await r.boundary('acting', { path: pathname, method, headers: { 'content-type': 'application/json' }, cookies: [inertCookie()] })
    assert.equal(result.response.status, 403)
    assert.ok(r.calls.includes('live:double')); assert.ok(r.calls.includes('audit:double'))
    assert.ok(!r.calls.includes('scope:double')); noDomain(r) // Cualquier acceso a clone hace fallar clean().
  }
})
test('30 proxy personal REAL: rama offset propia exacta, no query genérico vacío; acting exige scope verificado', async () => {
  for (const query of ['', 'offset=0', 'offset=25', 'offset=100000']) {
    const r = rig({ scoped: true }); const result = await r.boundary('personal', { query, cookies: [inertCookie()] })
    assert.deepEqual(plain(result), {}); r.clean()
  }
  for (const query of ['offset=01', 'offset=0&offset=0', 'as=3', 'offset=25&foo=1']) {
    const r = rig({ scoped: true }); const result = await r.boundary('personal', { query, cookies: [inertCookie()] })
    assert.equal(result.response.status, 403)
  }
  const acting = rig({ acting: true })
  const good = await acting.boundary('personal', { query: 'offset=25', cookies: [inertCookie()] }, acting.state.scope)
  assert.deepEqual(plain(good), {})
  const bad = await acting.boundary('personal', { query: 'offset=25', cookies: [inertCookie()] })
  assert.equal(bad.response.status, 403)
})
test('31 proxy registered REAL: delegación PDF sólo hoja Production www exacta, sin auth/SQL adelantados', async () => {
  const positive = rig(); assert.equal(await positive.boundary('registered', { path: PDF }), null)
  assert.deepEqual(positive.calls, []) // Sólo delegación al handler; NO claim de autenticación.
  const negatives = [{ path: PDF, method: 'POST' }, { path: PDF, query: 'offset=0' },
    { path: DOCUMENT + 'abc' }, { path: DOCUMENT + 'abcd\n' }, { path: DOCUMENT + 'ab%2Fcd' },
    { path: PDF + '/extra' }, { path: PDF, origin: 'https://internetoperadores.com' },
    { path: PDF, headers: { 'next-action': 'INERT' } }]
  for (const input of negatives) {
    const r = rig(); const response = await r.boundary('registered', input)
    assert.equal(response.status, 403); assert.deepEqual(r.calls, [])
  }
  for (const env of [{ VERCEL_ENV: 'preview' }, { FINANCE_STAGING_SANDBOX: '1' }, { IO_PRODUCTION_READ_ONLY: '1' }]) {
    const r = rig({ env }); assert.equal((await r.boundary('registered', { path: PDF })).status, 403)
  }
})
test('32 proxy Native Production REAL branch: scope adoptado permite scopedRead, scope NULL acting no matriz/fallback', async () => {
  for (const input of [{ path: '/empleado/nominas' }, { query: 'offset=25' }, { path: PDF }]) {
    const r = rig({ acting: true }); const result = await r.boundary('acting', { ...input, cookies: [inertCookie()] })
    assert.ok(!result.response); assert.equal(result.draxtonScope, r.state.scope)
    const signed = r.context.resolveSignedImpersonationContext(result.headers.get('x-io-impersonation-context'))
    assert.equal(signed.status, 'valid'); assert.equal(signed.context.targetId, 7); assert.equal(signed.context.action, null)
    before(r.calls, 'live:double', 'scope:double'); before(r.calls, 'scope:double', 'audit:double')
  }
  const noScope = rig({ acting: true }); noScope.state.scope = null
  assert.equal((await noScope.boundary('acting', { cookies: [inertCookie()] })).response.status, 403)
  await denied(noScope, { mac: 'valid' }) // Guard scopeNULL + acting DENY independiente del proxy.
  for (const mutate of [r => { r.state.scope.valid = false }, r => { r.state.scope.grants = [] }]) {
    const r = rig({ acting: true }); mutate(r)
    assert.equal((await r.boundary('acting', { cookies: [inertCookie()] })).response.status, 403)
  }
})
test('33 sync sólo exacto GET/POST desde AST REAL, con bloqueo causal restante y readonly independiente', () => {
  const sourceFile = parse('proxy'), sync = declaration('proxy', 'payrollSyncAllowed')
  const initializer = printed(sync.initializer, sourceFile)
  assert.equal(nodes(sync.initializer, ts.isCallExpression).length, 0, 'No prefix/includes/regex/effects en excepción sync')
  for (const pathname of ['/api/admin/nominas/sync', '/api/admin/nominas/sync/', '/api/admin/nominas/sync-extra',
    '/api/admin/nominas/sync/other', '/api/admin/nominas/SYNC', '/api/admin/nominas/upload', '/api/cron/nominas-sync']) {
    for (const method of ['GET', 'POST', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']) {
      const actual = vm.runInNewContext(initializer, { path: pathname, request: { method } }, { timeout: 1000 })
      assert.equal(actual, pathname === '/api/admin/nominas/sync' && ['GET', 'POST'].includes(method))
    }
  }
  const enclosing = one(nodes(sourceFile, n => ts.isIfStatement(n) && n.expression.getText(sourceFile).includes('FINANCE_EXTERNAL_ACTIONS_DISABLED')
    && n.pos < sync.pos && n.end > sync.end), 'external fence')
  const sinks = nodes(enclosing.thenStatement, n => ts.isIfStatement(n) && n.expression.getText(sourceFile).includes('!payrollSyncAllowed'))
  assert.equal(sinks.length, 2); assert.ok(sinks.every(n => n.pos > sync.end && nodes(n.thenStatement, ts.isReturnStatement).length > 0))
  const readonly = one(nodes(fn('proxy', 'proxy'), n => ts.isIfStatement(n) && n.expression.getText().startsWith("process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1'")), 'readonly fence')
  assert.ok(readonly.pos > enclosing.end); assert.doesNotMatch(readonly.getText(), /payrollSyncAllowed/)
  assert.ok(callNames(readonly).some(c => c.name === 'isSyncImportOrGraphPath'))
})
test('34 proxy source causal mínimo: acting→personal→external/readonly→registered→highRisk sin return temprano scoped', () => {
  const main = fn('proxy', 'proxy'), calls = callNames(main)
  const position = name => one(calls.filter(c => c.name === name), name).pos
  assert.ok(position('impersonationBoundary') < position('draxtonPersonalPageBoundary'))
  assert.ok(position('draxtonPersonalPageBoundary') < position('area4RegisteredAdminApiBoundary'))
  assert.ok(position('area4RegisteredAdminApiBoundary') < position('highRiskApiBoundary'))
  const readonly = one(nodes(main, n => ts.isIfStatement(n) && n.expression.getText().startsWith("process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1'")), 'readonly')
  assert.ok(readonly.end < position('area4RegisteredAdminApiBoundary'))
  const earlySuccess = nodes(main, n => ts.isIfStatement(n) && n.pos < position('area4RegisteredAdminApiBoundary')
    && n.expression.getText().includes('actingBoundary.draxtonScope')
    && nodes(n.thenStatement, ts.isReturnStatement).some(ret => /NextResponse\.next|continueRequest/.test(ret.getText())))
  assert.equal(earlySuccess.length, 0, 'Scope no debe saltarse gates nativos posteriores')
})
