'use strict'
/**
 * PROPOSAL / NOT RUN. Copy to scripts/ only in the private integration checkout.
 * node --test scripts/test-area4-own-payroll-guard.cjs
 * Full current source in VM: guard, contract, scope reader, MAC, native ledger
 * resolver and owner policy. Native getToken/getServerSession are IO DOUBLES:
 * no OAuth, JWE/cookie issuance, real credential, auth callback or HTTP proof.
 * Scope/global ledger adapters return memory rows; no SQL executes. VM env is
 * synthetic and never reads or changes host process.env. Missing imports fail.
 * This suite requires the sibling contract helper and A5 handlers integrated.
 */
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const ROOT = path.resolve(__dirname, '..')
// Dependency anchor only: no BaseRO application/auth/Prisma source is imported.
const localRequire = createRequire(path.join(ROOT, 'package.json'))
const ts = localRequire('typescript')
const { Prisma } = localRequire('@prisma/client')
const { NextResponse } = localRequire('next/server')
const FILES = {
  guard: 'lib/area4/own-payroll.ts', contract: 'lib/area4/draxton-page-contract.ts',
  scope: 'lib/area4/draxton-page-server.ts', context: 'lib/impersonation-context.ts',
  native: 'lib/impersonation.ts', nativePolicy: 'lib/impersonation-policy.ts', owner: 'lib/area4/policy.ts',
  list: 'app/api/empleado/nominas/route.ts',
  pdf: 'app/api/empleado/nominas/documento/[fileId]/route.ts',
}
const handlerFixtures = process.env.AREA4_A5_HANDLER_FIXTURES
const sourceFile = (key, file) => handlerFixtures && (key === 'list' || key === 'pdf')
  ? path.join(handlerFixtures, key === 'list' ? 'nominas-route.candidate.ts' : 'nominas-documento-route.candidate.ts')
  : path.join(ROOT, file)
const SOURCES = Object.fromEntries(Object.entries(FILES).map(([key, file]) => [key, fs.readFileSync(sourceFile(key, file), 'utf8')]))
const SID = '00000000-0000-4000-8000-000000000001'
const OTHER_SID = '00000000-0000-4000-8000-000000000002'
const ORIGIN = 'https://staging.internetoperadores.com'
const LIST = '/api/empleado/nominas'
const PDF = LIST + '/documento/fixture_pdf'
const PRIVATE = 'ISOLATED_PRIVATE_ERROR_NEVER_SERIALIZE'
const clone = value => structuredClone(value)
const plain = value => JSON.parse(JSON.stringify(value))
function load(key, env, imports) {
  const filename = path.join(ROOT, FILES[key])
  const compiled = ts.transpileModule(SOURCES[key], { fileName: filename, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  }, reportDiagnostics: true })
  assert.deepEqual((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error), [])
  const module = { exports: {} }
  vm.runInNewContext(compiled.outputText, {
    module, exports: module.exports,
    require(name) { if (Object.hasOwn(imports, name)) return imports[name]; throw Error('UNEXPECTED_IMPORT:' + name) },
    process: { env }, Buffer, URL, URLSearchParams, Headers, Date, Error, Object, Number, Array, JSON, Uint8Array,
    console: { log() { throw Error('NO_LOGGING') }, error() { throw Error('NO_LOGGING') } },
    fetch() { throw Error('NO_NETWORK') },
  }, { filename, timeout: 1000 })
  return module.exports
}
function rig(options = {}) {
  const env = {
    FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
    NEXTAUTH_URL: ORIGIN, NEXTAUTH_SECRET: 'ISOLATED-MAC-ONLY-NOT-A-REAL-SECRET-'.repeat(2),
    DATABASE_URL: 'postgresql://io_staging_finanzas:ISOLATED-NOT-A-CREDENTIAL@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require',
    AREA4_OWNER_USER_ID: '3', IMPERSONATION_ALLOWED_ACTOR_IDS: '3',
    ...options.env,
  }
  const calls = [], unexpected = []
  const trap = name => { unexpected.push(name); throw Error('UNEXPECTED_IO:' + name) }
  const contract = load('contract', env, {})
  const nativePolicy = load('nativePolicy', env, { './area4/draxton-page-contract': contract })
  const owner = load('owner', env, {
    '../impuestos/auth-permisos': { permisosFin: () => trap('finance-policy') },
    './section-registry': { AREA4_ACTIONS: [], area4CodeIsBaseline: () => trap('registry') },
  })
  assert.equal(typeof contract.draxtonOwnPayrollRequestAllowed, 'function', 'Integrate the sibling REAL contract helper; never stub it')
  const context = load('context', env, { 'node:crypto': crypto, '@/lib/impersonation-policy': nativePolicy })
  const scope = load('scope', env, {
    'node:crypto': crypto, '@prisma/client': { Prisma }, 'next/server': { NextResponse },
    './draxton-page-contract': contract,
  })
  const state = {
    databaseName: 'io_staging_finanzas', databaseUser: 'io_staging_finanzas', nativeFault: null, scopeFault: null,
    scopeShape: undefined, onAfterScope: null,
    scopeUser: { id: 7, activo: true, email: 'effective@example.invalid', perfilAsignado: contract.DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true },
    rows: [...contract.DRAXTON_PAGE_GRANTS.map(g => ({ ...g, area: { codigo: g.codigo, activo: true } })),
      ...Array.from({ length: 116 }, (_, i) => ({ lectura: false, escritura: false, confirmar: false, exportar: false,
        area: { codigo: 'isolated.denied.' + i, activo: true } }))],
    latest: null,
    actor: { id: 3, email: 'actor@example.invalid', nombre: 'Actor memory', rol: 'SUPER_ADMIN', roles: [], activo: true },
    target: { id: 7, email: 'target@example.invalid', nombre: 'Target memory', rol: 'VISOR', roles: [], activo: true },
    ledger: null, decoded: null, session: null,
  }
  const refreshReceipt = () => {
    const u = state.scopeUser
    state.latest = { despues: { usuarioId: 7, perfilAsignado: contract.DRAXTON_PAGE_PROFILE,
      revision: scope.draxtonPageRevision({ userId: 7, activo: u.activo, permisosArea4Vivos: u.permisosArea4Vivos,
        perfilAsignado: u.perfilAsignado, grants: state.rows.map(r => ({ codigo: r.area.codigo,
          lectura: r.lectura, escritura: r.escritura, confirmar: r.confirmar, exportar: r.exportar })) }) } }
  }
  refreshReceipt()
  const scopeDb = new Proxy({
    async $queryRaw(sql) {
      calls.push('scope:read')
      const requestedId = sql.values[0]
      assert.deepEqual([...sql.values], [requestedId, requestedId, scope.DRAXTON_PAGE_AUDIT_ORIGIN, requestedId])
      assert.match(sql.strings.join('?'), /ORDER BY created_at DESC LIMIT 1/)
      if (state.scopeFault) throw Error(PRIVATE)
      const user = clone(state.scopeUser)
      if (options.noScope && user) user.id = requestedId
      return state.scopeShape === undefined ? [{ user, latest: clone(state.latest), rows: clone(state.rows) }] : clone(state.scopeShape)
    },
  }, { get(target, key) { return key in target ? target[key] : trap('scopeDb.' + String(key)) } })
  const globalDb = new Proxy({
    async $queryRaw(sql) {
      const text = sql.strings.join('?')
      if (state.nativeFault) throw Error(PRIVATE)
      const identity = { database_name: state.databaseName, database_user: state.databaseUser }
      if (!text.includes('AS actor_user_id')) { calls.push('native:identity'); assert.match(text, /current_database/); return [identity] }
      calls.push('native:snapshot')
      assert.deepEqual([...sql.values], ['io_staging_finanzas', 'io_staging_finanzas', SID, 3, 7])
      assert.match(text, /LEFT JOIN impersonation_session_ends/)
      assert.match(text, /LIMIT 1/)
      const columns = (prefix, user) => Object.fromEntries(['id', 'email', 'nombre', 'rol', 'roles', 'activo'].map(key =>
        [prefix + '_' + (key === 'id' ? 'user_id' : key), user ? clone(user[key]) : null]))
      return [{ ...identity, ...(state.ledger || { id: null, actor_id: null, target_id: null, expires_at: null,
        source_session_hash: null, reason: null, end_id: null }), ...columns('actor', state.actor), ...columns('target', state.target) }]
    },
    async $transaction() {
      // Existing native denial may try best-effort EXPIRED/REVOKED receipts.
      // Stop the IO at this seam: no tx, fence, INSERT or UPDATE is executed.
      calls.push('native:terminal-io-blocked'); throw Error('NO_TERMINAL_WRITE_IO')
    },
  }, { get(target, key) { return key in target ? target[key] : trap('globalDb.' + String(key)) } })
  const native = load('native', env, {
    'node:crypto': crypto, 'next-auth/jwt': { encode() { return trap('JWE-encode') } },
    '@prisma/client': { Prisma }, '@/lib/prisma': { __esModule: true, default: globalDb },
    '@/lib/impersonation-policy': nativePolicy,
  })
  const original = { id: '3', sub: '3', jti: 'isolated-source-not-a-cookie',
    ioActuationSourceId: '11111111-1111-4111-8111-111111111111',
    email: 'actor@example.invalid', name: 'Actor memory', userType: 'admin', sourceExpiresAt: 4102444800 }
  const actingDecoded = { id: '7', userType: 'admin', original,
    impersonation: { v: 'v1', sessionId: SID, actorId: '3', targetId: '7', actorName: 'Memory actor', targetName: 'Memory target',
      expiresAt: '2099-01-01T00:00:00.000Z', sourceSessionHash: native.sourceSessionHash(original) } }
  state.ledger = { id: SID, actor_id: 3, target_id: 7, expires_at: new Date('2099-01-01T00:00:00.000Z'),
    source_session_hash: actingDecoded.impersonation.sourceSessionHash, reason: null, end_id: null }
  const setOrdinary = (id = '7', role = 'VISOR') => {
    state.decoded = { id, userType: 'admin', role, roles: [] }
    state.session = { user: { id, userType: 'admin', role, roles: [], email: 'obsolete@example.invalid', name: 'Memory' } }
  }
  const setActing = () => {
    state.decoded = clone(actingDecoded)
    state.session = { user: { id: '7', userType: 'admin', role: 'SUPER_ADMIN', roles: ['RRHH'], name: 'Memory', email: 'obsolete@example.invalid' },
      impersonation: clone(actingDecoded.impersonation) }
  }
  options.acting ? setActing() : setOrdinary(options.id || '7', options.role || 'VISOR')
  if (options.noScope) { state.scopeUser.perfilAsignado = null; state.latest = null }
  let req
  const guard = load('guard', env, {
    'next/server': { NextResponse }, './draxton-page-contract': contract,
    './draxton-page-server': { ...scope,
      readDraxtonPageScope: async (db, id) => { calls.push('scope'); assert.equal(db, scopeDb);
        const result = await scope.readDraxtonPageScope(db, id); if (state.onAfterScope) state.onAfterScope(); return result },
    },
    '@/lib/impersonation-context': { ...context, resolveSignedImpersonationContext: header => {
      calls.push('mac'); if (options.contextThrow) throw Error(PRIVATE); return context.resolveSignedImpersonationContext(header)
    } },
    'next-auth/jwt': { getToken: async input => { calls.push('decode-io'); assert.equal(input.req, req);
      assert.equal(input.cookieName, '__Secure-next-auth.session-token'); assert.equal(input.secret, env.NEXTAUTH_SECRET);
      if (options.decodeThrow) throw Error(PRIVATE); return state.decoded } },
    'next-auth': { getServerSession: async authOptions => { calls.push('session-io'); assert.equal(authOptions.isolatedIo, true);
      if (options.sessionThrow) throw Error(PRIVATE); return state.session } },
    '@/lib/auth': { authOptions: { isolatedIo: true } },
    '@/lib/impersonation': { ...native, resolveLiveImpersonation: async decoded => {
      calls.push('live'); assert.equal(decoded, state.decoded); return native.resolveLiveImpersonation(decoded)
    } },
    '@/lib/impersonation-policy': nativePolicy, '@/lib/area4/policy': owner,
  })
  function request(input = {}) {
    const pathname = input.path || LIST, query = new URLSearchParams(input.query || '')
    const headers = new Headers(input.headers || {})
    req = { method: input.method || 'GET', headers,
      url: input.rawUrl || (input.origin || ORIGIN) + pathname + (query.size ? '?' + query.toString() : ''),
      nextUrl: { origin: input.origin || ORIGIN, pathname, searchParams: query },
      cookies: { getAll: () => input.cookies || [] } }
    for (const member of ['body', 'json', 'text', 'formData', 'arrayBuffer']) {
      Object.defineProperty(req, member, { get() { return trap('request.' + member) } })
    }
    if (input.mac === 'valid') headers.set('x-io-impersonation-context', context.signTrustedImpersonationContext({
      v: 'v1', sessionId: SID, actorId: 3, targetId: 7, reason: null, method: req.method, path: pathname,
      action: null, ip: null, ipSource: 'untrusted_proxy', ...input.bindings,
    }))
    else if (input.mac === 'invalid') headers.set('x-io-impersonation-context', 'invalid-not-a-MAC')
    return req
  }
  async function authorize(input = {}) { return guard.authorizeArea4OwnPayrollRequest(scopeDb, request(input)) }
  function handler(kind, input = {}) {
    const module = load(kind, env, {
      'next/server': { NextResponse }, '@/lib/prisma': { __esModule: true, default: scopeDb },
      '@/lib/area4/own-payroll': guard,
      '@/lib/area5/nominas-propias': {
        readOwnPayroll: async (_db, session, query) => { calls.push('domain:list'); assert.equal(session, state.session);
          assert.equal(query.get('offset'), '25'); return { status: 200, body: { nominas: [] } } },
        resolveOwnPayrollDocument: async (_db, session, fileId, query) => { calls.push('domain:ownership');
          assert.equal(session, state.session); assert.equal(fileId, 'fixture_pdf'); assert.equal(query.size, 0); return { ok: true, fileId } },
      },
      '@/lib/microsoft-graph': { downloadCostesFile: async fileId => { calls.push('graph-io'); assert.equal(fileId, 'fixture_pdf'); return Buffer.from('%PDF-isolated') } },
    })
    const requestValue = request({ path: kind === 'pdf' ? PDF : LIST, query: kind === 'list' ? 'offset=25' : '', ...input })
    return module.GET(requestValue, { params: { then(resolve) { calls.push('params'); resolve({ fileId: 'fixture_pdf' }) } } })
  }
  return { state, env, calls, unexpected, contract, scope, native, owner, context, scopeDb,
    authorize, handler, setOrdinary, setActing, refreshReceipt }
}
async function denied(r, input = {}, expected = 403) {
  const result = await r.authorize(input)
  assert.equal(result.ok, false); assert.equal(result.response.status, expected)
  assert.match(result.response.headers.get('cache-control'), /private, no-store/)
  assert.equal(result.response.headers.get('vary'), 'Cookie')
  assert.equal(result.response.headers.get('x-content-type-options'), 'nosniff')
  assert.doesNotMatch(await result.response.text(), /ISOLATED_PRIVATE|postgresql:|source_session_hash|example.invalid/)
  assert.deepEqual(r.unexpected, [])
  return result
}

test('legacy 2 Own / 4 Draxton server is whole-file byte-identical to authorized HEAD', () => {
  assert.equal(crypto.createHash('sha256').update(SOURCES.scope).digest('hex'), '09260361526de09226e53d4d82ebbf425ebcc0aa79e3d425eda7fc653fa2c7f5')
})
test('guard has no body/domain/Graph/DML, fake scope, role privilege or app wiring change', () => {
  assert.doesNotMatch(SOURCES.guard, /(?:from|import\()['"](?:@\/lib\/(?:area5|microsoft-graph)|.*payroll-access)/)
  assert.doesNotMatch(SOURCES.guard, /request\.(?:body|json|text|formData|arrayBuffer)|\$(?:executeRaw|transaction)|\.(?:create|update|upsert|delete)\(/)
  assert.doesNotMatch(SOURCES.guard, /(?:session|decodedToken)\.user\.(?:role|roles)|SUPER_ADMIN|RRHH|scope\s*=\s*\{/)
  assert.ok(SOURCES.guard.indexOf('resolveSignedImpersonationContext(request.headers') < SOURCES.guard.indexOf('const decodedToken = await getToken'))
  assert.ok(SOURCES.guard.indexOf('const decodedToken = await getToken') < SOURCES.guard.indexOf('if (!session?.user)'))
  assert.ok(SOURCES.guard.indexOf('await resolveLiveImpersonation(decodedToken)') < SOURCES.guard.lastIndexOf('return { ok: true, session }'))
})

test('invalid MAC and retired acting header precede decode/session/scope/business', async () => {
  for (const input of [{ mac: 'invalid' }, { headers: { 'x-io-acting-session': '1' } }, { headers: { 'x-io-impersonation-context': '' } }]) {
    const r = rig({ acting: true }); r.state.session = null
    await denied(r, input); assert.deepEqual(r.calls, ['mac'])
  }
})
test('missing MAC: identifiable decoded acting cannot fall back at sessionNULL or scopeNULL', async () => {
  for (const sessionNull of [false, true]) for (const noScope of [false, true]) {
    const r = rig({ acting: true, noScope }); if (sessionNull) r.state.session = null
    await denied(r); assert.deepEqual(r.calls.slice(0, 3), ['mac', 'decode-io', 'session-io'])
    assert.ok(!r.calls.includes('live'))
  }
})
test('acting token / session / context independently identify failures, including falsy envelope', async () => {
  for (const signal of ['decoded-only', 'session-only', 'context-only', 'malformed-false', 'orphan-original']) {
    const r = rig({ noScope: true })
    if (signal === 'decoded-only') r.state.decoded.impersonation = { sessionId: SID }
    if (signal === 'session-only') r.state.session.impersonation = { sessionId: SID }
    if (signal === 'malformed-false') r.state.decoded.impersonation = false
    if (signal === 'orphan-original') r.state.decoded.original = {}
    await denied(r, signal === 'context-only' ? { mac: 'valid' } : {})
  }
})
test('decode precedes session absence: no native auth is 401; presented undecodable credential stays 403', async () => {
  const absent = rig(); absent.state.decoded = null; absent.state.session = null
  await denied(absent, {}, 401); assert.deepEqual(absent.calls, ['mac', 'decode-io', 'session-io'])
  for (const input of [{ cookies: [{ name: '__Secure-next-auth.session-token', value: 'isolated-not-a-credential' }] },
    { cookies: [{ name: '__Secure-next-auth.session-token.0', value: 'isolated-not-a-credential' }] },
    { headers: { authorization: 'Bearer isolated-not-a-credential' } }]) {
    const r = rig({ noScope: true }); r.state.decoded = null
    await denied(r, input); assert.deepEqual(r.calls, ['mac', 'decode-io'])
  }
  const sessionWithoutNative = rig({ noScope: true }); sessionWithoutNative.state.decoded = null
  await denied(sessionWithoutNative); assert.ok(!sessionWithoutNative.calls.includes('scope'))
})

test('native effective userType admin, matching canonical int32 UID; payroll admin grants are never consulted', async () => {
  for (const mutation of [
    r => { r.state.session.user.userType = 'cliente' }, r => { r.state.decoded.userType = 'cliente' },
    r => { r.state.decoded.id = '5' }, r => { r.state.session.user.id = '07' },
    r => { r.state.session.user.id = 7 }, r => { r.state.session.user.id = '7\n' },
    r => { r.state.session.user.id = '2147483648' },
  ]) { const r = rig({ noScope: true, role: 'SUPER_ADMIN' }); mutation(r); await denied(r); assert.ok(!r.calls.includes('scope')) }
  for (const id of ['3', '5', '7', '9', '52']) for (const role of ['VISOR', 'RRHH', 'GERENTE', 'SUPER_ADMIN', 'NO_ROLE']) {
    const r = rig({ noScope: true, id, role }); const result = await r.authorize()
    assert.equal(result.ok, true); assert.equal(result.session, r.state.session)
    assert.deepEqual(Object.keys(result).sort(), ['ok', 'session']); assert.ok(!r.calls.includes('live')); assert.deepEqual(r.unexpected, [])
  }
})
test('adopted ordinary read uses exact PortalLect; failed marker/ACL/receipt/UID never reopens own ordinary', async () => {
  const good = rig(); assert.equal((await good.authorize()).ok, true)
  for (const [name, mutation] of [
    ['marker removed but receipt retained', r => { r.state.scopeUser.perfilAsignado = null }],
    ['marker version', r => { r.state.scopeUser.perfilAsignado = 'area4:draxton-pages:v99' }],
    ['receipt absent', r => { r.state.latest = null }],
    ['receipt null', r => { r.state.latest.despues = null }],
    ['receipt revision revoked', r => { r.state.latest.despues.revision = 'revoked' }],
    ['receipt uid mismatch', r => { r.state.latest.despues.usuarioId = 5 }],
    ['ACL row count revoked', r => { r.state.rows.pop(); r.refreshReceipt() }],
    ['PortalLect revoked', r => { r.state.rows.find(row => row.area.codigo === 'empleado.portal').lectura = false; r.refreshReceipt() }],
    ['ACL extra read', r => { r.state.rows.at(-1).lectura = true; r.refreshReceipt() }],
    ['ACL export', r => { r.state.rows.at(-1).exportar = true; r.refreshReceipt() }],
    ['positive area inactive', r => { r.state.rows[0].area.activo = false }],
    ['scope uid mismatch', r => { r.state.scopeUser.id = 5 }],
    ['scope user inactive', r => { r.state.scopeUser.activo = false }],
    ['missing user receipt retained', r => { r.state.scopeUser = null }],
  ]) { const r = rig(); mutation(r); await denied(r); assert.ok(r.calls.includes('scope:read'), name); assert.ok(!r.calls.includes('live'), name) }
})

const invalidRequests = [
  ...['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'get'].map(method => ({ method })),
  ...[LIST + '/', LIST + '/extra', LIST + '-extra', '/api/admin/nominas', '/api/empleado/gastos',
    LIST + '/documento/abc', PDF + '/', PDF + '/nested', LIST + '/documento/a%2Fbc',
    LIST + '/documento/abc%64', LIST + '/documento/abcd\n', LIST + '/documento/éabc',
    LIST + '/documento/' + 'a'.repeat(221), '/api/empleado/%6Eominas'].map(path => ({ path })),
  ...['offset=', 'offset=01', 'offset=-1', 'offset=1e2', 'offset=1.5', 'offset=100001',
    'offset=1%0A', 'offset=%201', 'offset=0&offset=0', 'offset=0&as=3', 'as=3', 'empleadoId=7',
    'targetId=7', 'actorId=3', '%75serId=7', 'foo=bar', 'limit=25', 'offset=NaN'].map(query => ({ query })),
  { path: PDF, query: 'offset=0' }, { path: PDF, query: 'download=1' }, { headers: { 'next-action': 'opaque' } },
  { rawUrl: ORIGIN + '/api/empleado/%6eominas', path: LIST },
  { rawUrl: ORIGIN + LIST + '/x/../', path: LIST },
]
for (const [index, input] of invalidRequests.entries()) test(`E0 rejects method/path/query ${index + 1} before scope/business`, async () => {
  for (const acting of [false, true]) { const r = rig({ acting }); await denied(r, input); assert.ok(!r.calls.includes('scope')); assert.ok(!r.calls.includes('live')) }
})
test('REAL sibling helper boundaries: offset default/canonical 0..100000; ASCII file id exactly 4..220', () => {
  const r = rig(), allows = r.contract.draxtonOwnPayrollRequestAllowed
  for (const query of ['', 'offset=0', 'offset=1', 'offset=25', 'offset=99999', 'offset=100000']) assert.equal(allows(LIST, 'GET', new URLSearchParams(query)), true, query)
  for (const fileId of ['abcd', 'ABCD!_.~-', 'a'.repeat(220)]) assert.equal(allows(LIST + '/documento/' + fileId, 'GET', new URLSearchParams()), true, fileId)
  for (const input of invalidRequests.filter(x => !x.rawUrl && !x.headers)) {
    assert.equal(allows(input.path || LIST, input.method || 'GET', new URLSearchParams(input.query || '')), false, JSON.stringify(input))
  }
})
test('both ordinary and acting accepted exact list/document shapes through real guard + real native resolver', async () => {
  for (const acting of [false, true]) for (const input of [{ query: '' }, { query: 'offset=0' }, { query: 'offset=100000' },
    { path: PDF }, { path: LIST + '/documento/ABCD!_.~-2026' }, { path: LIST + '/documento/' + 'a'.repeat(220) }]) {
    const r = rig({ acting }); const result = await r.authorize({ ...input, ...(acting ? { mac: 'valid' } : {}) })
    assert.equal(result.ok, true); assert.equal(result.session, r.state.session); assert.deepEqual(r.unexpected, [])
    if (acting) assert.deepEqual(r.calls, ['mac', 'decode-io', 'session-io', 'scope', 'scope:read', 'live', 'native:snapshot'])
  }
})
test('Stage environment and alias exact, never preview/Production fallback', async () => {
  const envChanges = [
    { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_GIT_COMMIT_REF: 'main' },
    { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' },
    { DATABASE_URL: 'not-a-dsn' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas:x@elsewhere.invalid:34880/io_staging_finanzas' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas:x@yamanote.proxy.rlwy.net:5432/io_staging_finanzas' },
    { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:34880/railway' },
  ]
  for (const env of envChanges) for (const acting of [false, true]) { const r = rig({ env, acting }); await denied(r); assert.deepEqual(r.calls, ['mac']) }
  for (const origin of ['https://fixture-preview.vercel.app', 'https://www.internetoperadores.com', 'http://staging.internetoperadores.com', ORIGIN + ':444']) {
    const r = rig(); await denied(r, { origin }); assert.deepEqual(r.calls, ['mac'])
  }
})

test('MAC binds path/method/actionNULL/owner actor/target/effective UID/sessionId, not mere presence', async () => {
  for (const bindings of [{ path: PDF }, { method: 'HEAD' }, { action: 'download' },
    { actorId: 52 }, { targetId: 5 }, { sessionId: OTHER_SID }]) {
    const r = rig({ acting: true }); await denied(r, { mac: 'valid', bindings }); assert.ok(!r.calls.includes('live'))
  }
  for (const mutation of [r => { r.state.session.impersonation.actorId = '52' },
    r => { r.state.session.impersonation.targetId = '5' }, r => { r.state.session.impersonation.targetId = '07' },
    r => { r.state.session.impersonation.sessionId = OTHER_SID }, r => { r.env.AREA4_OWNER_USER_ID = '52' },
    r => { delete r.state.session.impersonation }, r => { delete r.state.decoded.impersonation }]) {
    const r = rig({ acting: true }); mutation(r); await denied(r, { mac: 'valid' }); assert.ok(!r.calls.includes('live'))
  }
})
test('native fresh ledger/fingerprint/current identities: revocations and mismatches deny before domain', async () => {
  for (const [name, mutation] of [
    ['closed ledger', r => { r.state.ledger.end_id = OTHER_SID }],
    ['missing ledger', r => { r.state.ledger = null }],
    ['ledger expiry', r => { r.state.ledger.expires_at = new Date('2000-01-01') }],
    ['ledger fingerprint', r => { r.state.ledger.source_session_hash = '0'.repeat(64) }],
    ['original fingerprint', r => { r.state.decoded.original.ioActuationSourceId = OTHER_SID }],
    ['ledger actor', r => { r.state.ledger.actor_id = 52 }],
    ['ledger target', r => { r.state.ledger.target_id = 5 }],
    ['live actor UID mismatch', r => { r.state.actor.id = 52 }],
    ['live target UID mismatch', r => { r.state.target.id = 5 }],
    ['actor inactive', r => { r.state.actor.activo = false }],
    ['actor removed', r => { r.state.actor = null }],
    ['actor lost native role', r => { r.state.actor.rol = 'VISOR' }],
    ['target inactive after scope', r => { r.state.onAfterScope = () => { r.state.target.activo = false } }],
    ['target removed', r => { r.state.target = null }],
    ['target current SUPER_ADMIN', r => { r.state.target.roles = ['SUPER_ADMIN'] }],
    ['live database identity', r => { r.state.databaseName = 'railway' }],
    ['live user identity', r => { r.state.databaseUser = 'postgres' }],
    ['native runtime revoked', r => { r.env.IMPERSONATION_ALLOWED_ACTOR_IDS = '52' }],
  ]) { const r = rig({ acting: true }); mutation(r); await denied(r, { mac: 'valid' }); assert.ok(r.calls.includes('live'), name); assert.deepEqual(r.unexpected, []) }
})
test('no cached scope/native grant: ledger and ACL revocations between separate calls remain denied', async () => {
  const ledger = rig({ acting: true }); assert.equal((await ledger.authorize({ mac: 'valid' })).ok, true)
  ledger.state.ledger.end_id = OTHER_SID; await denied(ledger, { mac: 'valid' })
  assert.equal(ledger.calls.filter(x => x === 'native:snapshot').length, 2)
  const acl = rig({ acting: true }); assert.equal((await acl.authorize({ mac: 'valid' })).ok, true)
  acl.state.rows.find(row => row.area.codigo === 'empleado.portal').lectura = false; acl.refreshReceipt()
  await denied(acl, { mac: 'valid' }); assert.equal(acl.calls.filter(x => x === 'scope:read').length, 2)
  assert.equal(acl.calls.filter(x => x === 'live').length, 1)
})
test('throws and malformed scope fail closed, never bubble secrets or continue to domain', async () => {
  for (const options of [{ contextThrow: true }, { decodeThrow: true }, { sessionThrow: true }]) await denied(rig(options))
  for (const phase of ['scopeFault', 'nativeFault']) {
    const r = rig({ acting: true }); r.state[phase] = true; await denied(r, { mac: 'valid' })
  }
  for (const shape of [[], [{}], [null], [{ user: null, latest: null, rows: null }]]) {
    const r = rig(); r.state.scopeShape = shape; await denied(r)
  }
})

test('real A5 handlers + real guard: denied auth never reads params/body/business/Graph', async () => {
  for (const kind of ['list', 'pdf']) for (const failure of ['invalidMAC', 'missingMAC', 'sessionNULL', 'scopeNULL', 'ledger', 'acl', 'throw']) {
    const r = rig({ acting: true, noScope: failure === 'scopeNULL', decodeThrow: failure === 'throw' })
    if (failure === 'sessionNULL') r.state.session = null
    if (failure === 'ledger') r.state.ledger.end_id = OTHER_SID
    if (failure === 'acl') r.state.rows.find(row => row.area.codigo === 'empleado.portal').lectura = false
    const response = await r.handler(kind, { mac: failure === 'invalidMAC' ? 'invalid' : failure === 'missingMAC' ? undefined : 'valid' })
    assert.equal(response.status, 403)
    assert.ok(!r.calls.some(x => /^(?:domain:|graph-io|params)/.test(x)), failure)
    assert.deepEqual(r.unexpected, []); assert.doesNotMatch(await response.text(), /ISOLATED_PRIVATE/)
  }
})
test('handler allow dispatch is guard→domain and guard→params→ownership→Graph IO, never an auth PASS claim', async () => {
  for (const acting of [false, true]) for (const kind of ['list', 'pdf']) {
    const r = rig({ acting }); const response = await r.handler(kind, acting ? { mac: 'valid' } : {})
    assert.equal(response.status, 200); assert.deepEqual(r.unexpected, [])
    const authEnd = acting ? r.calls.indexOf('native:snapshot') : r.calls.indexOf('scope:read')
    assert.deepEqual(r.calls.slice(authEnd + 1), kind === 'list' ? ['domain:list'] : ['params', 'domain:ownership', 'graph-io'])
    assert.match(response.headers.get('cache-control'), /private, no-store/)
  }
})
