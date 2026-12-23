'use strict'
/**
 * Synthetic differential suite. Frozen baseline versus the current shipped source.
 * Carga módulos completos reales (baseline congelado y propuesta), no reescribe
 * resolveLive/evaluateLive ni funciones de prueba en el runtime de producción.
 * Prisma.sql real; TODAS las operaciones de Prisma, JWE, red y proceso son mocks.
 * No importa lib/prisma ni crea PrismaClient. Sólo fixtures ya usadas por las
 * suites nativas/OWN de Stage, sin datos privados ni pruebas de criptanálisis.
 */
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const ROOT = path.resolve(__dirname, '..')
const localRequire = createRequire(path.join(ROOT, 'package.json'))
const ts = localRequire('typescript')
const { Prisma } = localRequire('@prisma/client')
const files = {
  old: path.join(ROOT, 'tests/fixtures/area4-performance-live-baseline.txt'),
  new: path.join(ROOT, 'lib/impersonation.ts'),
}
const texts = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, fs.readFileSync(file, 'utf8')]))
const NOW = new Date('2026-12-23T09:00:00.000Z')
const FUTURE = new Date('2099-01-01T00:00:00.000Z')
const SID = '00000000-0000-4000-8000-000000000001'
const SID2 = '00000000-0000-4000-8000-000000000002'
const SOURCE1 = '11111111-1111-4111-8111-111111111111'
const SOURCE2 = '22222222-2222-4222-8222-222222222222'
const PRIVATE = 'SYNTHETIC_PRIVATE_LEDGER_ERROR'
const clone = value => structuredClone(value)
const plain = value => JSON.parse(JSON.stringify(value))
const environments = {
  staging: {
    FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview',
    DATABASE_URL: 'postgresql://io_staging_finanzas:x@db.invalid:5432/io_staging_finanzas',
    NEXTAUTH_SECRET: 'SYNTHETIC-ONLY-SECRET-'.repeat(3),
    IMPERSONATION_ALLOWED_ACTOR_IDS: '101,303',
  },
  production: {
    VERCEL_ENV: 'production', DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:34880/railway',
    NEXTAUTH_SECRET: 'SYNTHETIC-ONLY-SECRET-'.repeat(3),
    IMPERSONATION_PRODUCTION_ENABLED: '1', IMPERSONATION_ALLOWED_ACTOR_IDS: '101,303',
  },
}
function moduleVM(source, filename, env, imports, logs = []) {
  const module = { exports: {} }
  const code = ts.transpileModule(source, { fileName: filename, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require(name) {
      if (Object.prototype.hasOwnProperty.call(imports, name)) return imports[name]
      throw new Error('UNINJECTED_MODULE:' + name)
    },
    process: { env }, Buffer, URL, URLSearchParams, Date, Error, TypeError, Object, Array, Number, JSON,
    console: Object.fromEntries(['log', 'error', 'warn', 'info', 'debug'].map(key => [key, (...args) => logs.push(args)])),
    fetch() { throw new Error('NO_NETWORK') },
  }, { filename })
  return module.exports
}
function rig(version, environment = 'production') {
  const env = { ...environments[environment] }
  const policyFile = path.join(ROOT, 'lib/impersonation-policy.ts')
  const policy = moduleVM(fs.readFileSync(policyFile, 'utf8'), policyFile, env, {})
  const state = {
    database: environment === 'staging' ? 'io_staging_finanzas' : 'railway',
    user: environment === 'staging' ? 'io_staging_finanzas' : 'postgres',
    ledger: new Map(), users: new Map(), calls: [], logs: [],
    query: 0, identity: 0, snapshot: 0, ledgerRead: 0, userRead: 0,
    endAttempt: 0, execute: 0, fault: null, rowShape: null, delay: null,
  }
  const identity = () => ({ database_name: state.database, database_user: state.user })
  const destinationMatches = () => state.database === (environment === 'staging' ? 'io_staging_finanzas' : 'railway')
    && state.user === (environment === 'staging' ? 'io_staging_finanzas' : 'postgres')
  const throwFault = phase => {
    if (state.fault?.phase === phase) throw state.fault.error
  }
  const userColumns = (prefix, id, permitted) => {
    const user = permitted ? state.users.get(Number(id)) : null
    return {
      [`${prefix}_user_id`]: user?.id ?? null, [`${prefix}_email`]: user?.email ?? null,
      [`${prefix}_nombre`]: user?.nombre ?? null, [`${prefix}_rol`]: user?.rol ?? null,
      [`${prefix}_roles`]: user?.roles ?? null, [`${prefix}_activo`]: user?.activo ?? null,
    }
  }
  const db = {
    async $queryRaw(sql) {
      assert.ok(Array.isArray(sql.strings), 'Prisma.sql real, sin SQL fabricado')
      const template = sql.strings.join('?')
      state.calls.push({ template, values: [...sql.values] })
      if (/FOR UPDATE/.test(template)) return [] // Best-effort end: fence sin fila, sin escritura.
      state.query++
      const snapshot = /AS actor_user_id/.test(template)
      if (/current_database/.test(template) && !snapshot) {
        state.identity++; throwFault('identity')
        return state.rowShape === 'empty' ? [] : state.rowShape === 'duplicate' ? [identity(), identity()] : [identity()]
      }
      state.ledgerRead++
      if (snapshot) {
        state.snapshot++; throwFault('identity'); throwFault('ledger')
        assert.equal(sql.values.length, 5, 'dos valores configuración, sessionId y dos ids de claims')
        const [database, user, sessionId, actorId, targetId] = sql.values
        assert.equal(database, environment === 'staging' ? 'io_staging_finanzas' : 'railway')
        assert.equal(user, environment === 'staging' ? 'io_staging_finanzas' : 'postgres')
        if (state.delay) await state.delay(sessionId)
        const permitted = destinationMatches()
        const ledger = permitted ? state.ledger.get(sessionId) : null
        const empty = { id: null, actor_id: null, target_id: null, expires_at: null, source_session_hash: null, reason: null, end_id: null }
        const row = { ...identity(), ...(ledger ? clone(ledger) : empty),
          ...userColumns('actor', actorId, permitted), ...userColumns('target', targetId, permitted) }
        return state.rowShape === 'empty' ? [] : state.rowShape === 'duplicate' ? [row, row] : [row]
      }
      throwFault('ledger')
      const [sessionId] = sql.values
      if (state.delay) await state.delay(sessionId)
      const ledger = state.ledger.get(sessionId)
      return ledger ? [clone(ledger)] : []
    },
    usuarioAdmin: { async findUnique({ where, select }) {
      state.userRead++
      assert.deepEqual(plain(select), { id: true, email: true, nombre: true, rol: true, roles: true, activo: true })
      return state.users.has(where.id) ? clone(state.users.get(where.id)) : null
    } },
    async $transaction(callback) { state.endAttempt++; return callback(db) },
    async $executeRaw() { state.execute++; throw new Error('NO_WRITE_ALLOWED') },
  }
  const api = moduleVM(texts[version], files[version], env, {
    'node:crypto': require('node:crypto'),
    'next-auth/jwt': { encode() { throw new Error('NO_JWE_ENCODING') } },
    '@prisma/client': { Prisma }, '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/impersonation-policy': policy,
  }, state.logs)
  function fixture(sessionId = SID, actorId = 101, targetId = 202, sourceId = SOURCE1) {
    // Identidades/email .test y stable source fixtures de la batería nativa; no cookie ni secreto real.
    const source = { id: String(actorId), sub: String(actorId), jti: 'source-session-jti', ioActuationSourceId: sourceId,
      email: 'actor@example.test', name: 'Actor sintético', userType: 'admin', sourceExpiresAt: 4102444800 }
    const token = { id: String(targetId), userType: 'admin', role: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], original: source,
      impersonation: { v: 'v1', sessionId, actorId: String(actorId), targetId: String(targetId),
        actorName: 'Nombre obsoleto actor', targetName: 'Nombre obsoleto destino', expiresAt: FUTURE.toISOString(),
        sourceSessionHash: api.sourceSessionHash(source) } }
    state.users.set(actorId, { id: actorId, email: `actor${actorId}@example.test`, nombre: `Actor vivo ${actorId}`, rol: 'SUPER_ADMIN', roles: [], activo: true })
    state.users.set(targetId, { id: targetId, email: `target${targetId}@example.test`, nombre: `Destino vivo ${targetId}`, rol: 'CONTABILIDAD', roles: ['VISOR'], activo: true })
    state.ledger.set(sessionId, { id: sessionId, actor_id: actorId, target_id: targetId, expires_at: clone(FUTURE),
      source_session_hash: token.impersonation.sourceSessionHash, reason: 'Motivo sintético', end_id: null })
    return token
  }
  return { api, env, state, db, fixture }
}
async function result(r, token) {
  try { return { ok: true, value: plain(await r.api.resolveLiveImpersonation(token, NOW)) } }
  catch (error) {
    assert.equal(error instanceof r.api.ImpersonationError, true, 'error público tipado, sin error SQL crudo')
    assert.doesNotMatch(error.message, /SYNTHETIC_PRIVATE|actor\d+@|target\d+@|postgresql:|source-session-jti/)
    return { ok: false, code: error.code, status: error.status, message: error.message }
  }
}
const rejected = (code, status = 401) => ({ code, status })
const scenarios = [
  ['positivo', () => {}, null],
  ['destino SQL incorrecto', r => { r.state.database = 'wrong_database' }, rejected('IMPERSONATION_UNAVAILABLE', 404)],
  ['usuario SQL incorrecto', r => { r.state.user = 'wrong_role' }, rejected('IMPERSONATION_UNAVAILABLE', 404)],
  ['ledger ausente', r => { r.state.ledger.delete(SID) }, rejected('IMPERSONATION_SESSION_NOT_FOUND')],
  ['ledger cerrado', r => { r.state.ledger.get(SID).end_id = SID2 }, rejected('IMPERSONATION_SESSION_CLOSED')],
  ['ledger caducado', r => { r.state.ledger.get(SID).expires_at = clone(NOW) }, rejected('IMPERSONATION_SESSION_EXPIRED')],
  ['ledger Date inválido', r => { r.state.ledger.get(SID).expires_at = new Date(NaN) }, rejected('IMPERSONATION_SESSION_EXPIRED')],
  ['ledger string no Date', r => { r.state.ledger.get(SID).expires_at = FUTURE.toISOString() }, rejected('IMPERSONATION_SESSION_EXPIRED')],
  ['actor inactivo', r => { r.state.users.get(101).activo = false }, rejected('IMPERSONATION_ACTOR_REVOKED')],
  ['actor ausente', r => { r.state.users.delete(101) }, rejected('IMPERSONATION_ACTOR_REVOKED')],
  ['actor sin SUPER_ADMIN primario', r => { Object.assign(r.state.users.get(101), { rol: 'VISOR', roles: ['SUPER_ADMIN'] }) }, rejected('IMPERSONATION_ACTOR_REVOKED')],
  ['destino inactivo', r => { r.state.users.get(202).activo = false }, rejected('IMPERSONATION_TARGET_REVOKED')],
  ['destino ausente', r => { r.state.users.delete(202) }, rejected('IMPERSONATION_TARGET_REVOKED')],
  ['destino SUPER_ADMIN primario', r => { r.state.users.get(202).rol = 'SUPER_ADMIN' }, rejected('IMPERSONATION_TARGET_SUPER_ADMIN')],
  ['destino SUPER_ADMIN secundario', r => { r.state.users.get(202).roles = ['VISOR', 'SUPER_ADMIN'] }, rejected('IMPERSONATION_TARGET_SUPER_ADMIN')],
  ['fuente estable cambiada (fixture)', (_r, token) => { token.original.ioActuationSourceId = SOURCE2 }, rejected('IMPERSONATION_SOURCE_SESSION_MISMATCH')],
  ['prueba ledger no coincide (fixture)', r => { r.state.ledger.get(SID).source_session_hash = '0'.repeat(64) }, rejected('IMPERSONATION_SOURCE_SESSION_MISMATCH')],
  ['actor ledger distinto de claims', r => { r.state.ledger.get(SID).actor_id = 303 }, rejected('IMPERSONATION_SOURCE_SESSION_MISMATCH')],
  ['destino ledger distinto de claims', r => { r.state.ledger.get(SID).target_id = 404 }, rejected('IMPERSONATION_SOURCE_SESSION_MISMATCH')],
  ['actor fuera lista runtime', r => { r.env.IMPERSONATION_ALLOWED_ACTOR_IDS = '303' }, rejected('IMPERSONATION_RUNTIME_DISABLED')],
  ['claims inválidos', (_r, token) => { token.impersonation.v = 'invalid' }, rejected('IMPERSONATION_INVALID')],
  ['expiry claims caducado', (_r, token) => { token.impersonation.expiresAt = NOW.toISOString() }, rejected('IMPERSONATION_EXPIRED')],
  ['expiry claims inválido', (_r, token) => { token.impersonation.expiresAt = '2099-99-99T00:00:00Z' }, rejected('IMPERSONATION_EXPIRED')],
  ['claim id cero', (_r, token) => { token.impersonation.actorId = '0' }, rejected('IMPERSONATION_INVALID')],
  ['table missing directo', r => { r.state.fault = { phase: 'ledger', error: Object.assign(new Error(PRIVATE), { code: '42P01' }) } }, rejected('IMPERSONATION_MIGRATION_PENDING', 503)],
  ['P2010 missing igual que antes', r => { r.state.fault = { phase: 'ledger', error: Object.assign(new Error(PRIVATE), { code: 'P2010', meta: { code: '42P01' } }) } }, rejected('IMPERSONATION_VERIFY_FAILED', 503)],
  ['error ledger genérico', r => { r.state.fault = { phase: 'ledger', error: new Error(PRIVATE) } }, rejected('IMPERSONATION_VERIFY_FAILED', 503)],
  ['fallo conexión tipado P1001', r => { r.state.fault = { phase: 'identity', error: Object.assign(new Error(PRIVATE), { code: 'P1001' }) } }, rejected('IMPERSONATION_IDENTITY_UNAVAILABLE', 503)],
]
for (const environment of ['staging', 'production']) {
  for (const [label, change, expected] of scenarios) {
    test(`SYNTHETIC REAL VM ${environment}: equivalencia old/new · ${label}`, async () => {
      const old = rig('old', environment), next = rig('new', environment)
      const before = old.fixture(), after = next.fixture()
      change(old, before); change(next, after)
      const oldResult = await result(old, before), newResult = await result(next, after)
      assert.deepEqual(newResult, oldResult)
      if (expected) { assert.equal(newResult.code, expected.code); assert.equal(newResult.status, expected.status) }
      else {
        assert.equal(newResult.ok, true)
        assert.equal(newResult.value.actor.name, 'Actor vivo 101')
        assert.equal(newResult.value.target.name, 'Destino vivo 202')
        assert.equal(newResult.value.target.role, 'CONTABILIDAD', 'ignora roles JWT obsoletos')
        assert.deepEqual(newResult.value.target.roles, ['VISOR'])
        assert.equal(newResult.value.active.actorName, newResult.value.actor.name)
        assert.equal(newResult.value.active.targetName, newResult.value.target.name)
        assert.equal(newResult.value.active.expiresAt, FUTURE.toISOString())
        assert.equal(old.state.query + old.state.userRead, 4)
        assert.equal(next.state.query + next.state.userRead, 1)
      }
      assert.equal(next.state.endAttempt, old.state.endAttempt, 'mismos intentos best-effort EXPIRED/REVOKED')
      assert.equal(next.state.execute, 0); assert.deepEqual(next.state.logs, [])
    })
  }
  test(`SYNTHETIC REAL VM ${environment}: identidad prevalece a invalid/expiry y ledger ausente`, async () => {
    for (const version of ['old', 'new']) for (const condition of ['invalid', 'expired', 'missing']) {
      const r = rig(version, environment), token = r.fixture()
      r.state.user = 'wrong_role'
      if (condition === 'invalid') token.impersonation.v = 'invalid'
      if (condition === 'expired') token.impersonation.expiresAt = NOW.toISOString()
      if (condition === 'missing') r.state.ledger.delete(SID)
      assert.equal((await result(r, token)).code, 'IMPERSONATION_UNAVAILABLE')
      assert.equal(r.state.endAttempt, 0)
      if (condition !== 'missing') { assert.equal(r.state.identity, 1); assert.equal(r.state.snapshot, 0) }
    }
  })
  test(`SYNTHETIC REAL VM ${environment}: configuración inválida bloquea antes de cualquier consulta`, async () => {
    for (const version of ['old', 'new']) {
      const r = rig(version, environment), token = r.fixture()
      r.env.DATABASE_URL = 'not-a-dsn'
      assert.equal((await result(r, token)).code, 'IMPERSONATION_UNAVAILABLE')
      assert.equal(r.state.query, 0); assert.equal(r.state.userRead, 0)
    }
  })
  test(`SYNTHETIC REAL VM ${environment}: dos llamadas separadas ven revocación confirmada, sin cache`, async () => {
    for (const version of ['old', 'new']) {
      const r = rig(version, environment), token = r.fixture()
      assert.equal((await result(r, token)).ok, true)
      r.state.ledger.get(SID).end_id = SID2 // Commit de revocación simulado ANTES de iniciar segunda llamada.
      assert.equal((await result(r, token)).code, 'IMPERSONATION_SESSION_CLOSED')
      assert.equal(r.state.ledgerRead, 2)
      if (version === 'new') { assert.equal(r.state.snapshot, 2); assert.equal(r.state.userRead, 0) }
    }
  })
  test(`SYNTHETIC REAL VM ${environment}: cambios de identidades tras loadScope y tx no reutilizan autoridad`, async () => {
    for (const version of ['old', 'new']) {
      const r = rig(version, environment), token = r.fixture()
      assert.equal((await result(r, token)).ok, true) // Admisión previa a loadScope.
      r.state.users.get(202).activo = false
      const tx = { $queryRaw() { throw new Error('LIVE_MUST_USE_GLOBAL') } }
      // Callback tx simulado: el resolver no recibe tx ni un override global.
      const insideTransaction = async callback => callback(tx)
      const outcome = await insideTransaction(async scoped => { assert.notEqual(scoped, r.db); return result(r, token) })
      assert.equal(outcome.code, 'IMPERSONATION_TARGET_REVOKED')
      assert.equal(r.state.ledgerRead, 2)
    }
  })
  test(`SYNTHETIC REAL VM ${environment}: identidades y permisos cambian entre llamadas, nunca TTL`, async () => {
    const r = rig('new', environment), token = r.fixture()
    assert.equal((await result(r, token)).ok, true)
    Object.assign(r.state.users.get(202), { nombre: 'Destino actualizado', email: 'updated@example.test', roles: ['VENTAS'] })
    const after = await result(r, token)
    assert.equal(after.value.target.name, 'Destino actualizado')
    assert.equal(after.value.target.email, 'updated@example.test')
    assert.deepEqual(after.value.target.roles, ['VENTAS'])
    assert.equal(r.state.snapshot, 2)
  })
  test(`SYNTHETIC REAL VM ${environment}: tokens distintos concurrentes, respuestas en orden inverso y sin PII cruzada`, async () => {
    const r = rig('new', environment)
    const tokenA = r.fixture(), tokenB = r.fixture(SID2, 303, 404, SOURCE2)
    let releaseA, releaseB
    const gateA = new Promise(resolve => { releaseA = resolve }), gateB = new Promise(resolve => { releaseB = resolve })
    r.state.delay = sid => sid === SID ? gateA : gateB
    const a = result(r, tokenA), b = result(r, tokenB)
    releaseB(); const outB = await b
    releaseA(); const outA = await a
    assert.equal(outA.value.actor.id, 101); assert.equal(outA.value.target.id, 202)
    assert.equal(outB.value.actor.id, 303); assert.equal(outB.value.target.id, 404)
    assert.equal(outA.value.active.sessionId, SID); assert.equal(outB.value.active.sessionId, SID2)
    assert.doesNotMatch(JSON.stringify(outA), /actor303|target404|Actor vivo 303|Destino vivo 404/)
    assert.doesNotMatch(JSON.stringify(outB), /actor101|target202|Actor vivo 101|Destino vivo 202/)
    assert.equal(r.state.snapshot, 2); assert.deepEqual(r.state.logs, [])
    for (const call of r.state.calls) assert.doesNotMatch(JSON.stringify(call.values), /@example|SYNTHETIC-ONLY-SECRET|source-session-jti|Nombre obsoleto/)
  })
}
test('SYNTHETIC REAL VM production: switch runtime apagado preserva código y precedencia sobre missing ledger', async () => {
  for (const missing of [false, true]) {
    const old = rig('old'), next = rig('new'), a = old.fixture(), b = next.fixture()
    old.env.IMPERSONATION_PRODUCTION_ENABLED = '0'; next.env.IMPERSONATION_PRODUCTION_ENABLED = '0'
    if (missing) { old.state.ledger.delete(SID); next.state.ledger.delete(SID) }
    const before = await result(old, a), after = await result(next, b)
    assert.deepEqual(after, before); assert.equal(after.code, 'IMPERSONATION_RUNTIME_DISABLED')
  }
})
test('SYNTHETIC REAL VM: filas identidad ausentes/duplicadas fallan cerradas como antes', async () => {
  for (const rowShape of ['empty', 'duplicate']) {
    const r = rig('new'), token = r.fixture(); r.state.rowShape = rowShape
    const out = await result(r, token)
    assert.equal(out.code, 'IMPERSONATION_UNAVAILABLE'); assert.equal(out.status, 404)
  }
})
test('SYNTHETIC delta explícito: error sin código en antigua fase identidad es indistinguible del ledger', async () => {
  const old = rig('old'), next = rig('new'), a = old.fixture(), b = next.fixture()
  old.state.fault = { phase: 'identity', error: new Error(PRIVATE) }
  next.state.fault = { phase: 'identity', error: new Error(PRIVATE) }
  assert.equal((await result(old, a)).code, 'IMPERSONATION_IDENTITY_UNAVAILABLE')
  assert.equal((await result(next, b)).code, 'IMPERSONATION_VERIFY_FAILED')
})

// Clasificador REAL actual aislado por AST: no import del módulo Prisma con efectos.
// Conserva literalmente listas, lexer y predicado; no añade funciones SQL revisadas.
function actualClassifier() {
  const file = path.join(ROOT, 'lib/prisma.ts'), source = fs.readFileSync(file, 'utf8')
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const names = new Set(['prisma5RawSqlTemplate', 'tokenizeReviewedSql', 'parenthesisedListIs', 'canonicalTokens',
    'withoutRowLockClauses', 'classifySqlStatement', 'classifyPrisma5RawSqlStatement',
    'BUSINESS_DML', 'FORBIDDEN_SQL_WORDS', 'NON_CALL_KEYWORDS', 'REVIEWED_READ_FUNCTIONS', 'TYPE_MODIFIER_TYPES',
    'REVIEWED_ADVISORY_LOCK', 'REVIEWED_CONCILIAR_BATCH_LOCK'])
  const declarations = []
  for (const node of ast.statements) {
    const selected = ts.isFunctionDeclaration(node) ? names.has(node.name?.text)
      : ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => names.has(declaration.name.getText(ast)))
    if (selected) declarations.push(node.getText(ast))
  }
  const found = declarations.join('\n')
  for (const name of names) assert.match(found, new RegExp('\\b' + name + '\\b'))
  // Los CTE locks revisados se importan desde su fuente actual, aunque SELECT no usa ese caso.
  const env = {}
  const lockPath = path.join(ROOT, 'lib/finanzas/conciliar-recovery-lock-sql.ts')
  const locks = moduleVM(fs.readFileSync(lockPath, 'utf8'), lockPath, env, {})
  return moduleVM('const REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL = require("locks").REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL;\n'
    + found + '\nexports.classify = classifyPrisma5RawSqlStatement;', file, env, { locks }).classify
}
test('SYNTHETIC clasificador REAL: snapshot Prisma5 read_only sin ampliar lib/prisma.ts', async () => {
  const classify = actualClassifier(), r = rig('new'), token = r.fixture()
  assert.equal((await result(r, token)).ok, true)
  const call = r.state.calls[0]
  const template = call.template
  assert.equal(classify([template]), 'read_only')
  // Forma real $use [Prisma.Sql], no objeto SQL artificial.
  const strings = template.split('?')
  const sql = Prisma.sql(strings, ...call.values)
  assert.equal(classify([sql]), 'read_only')
  assert.equal(classify([sql.strings, ...sql.values]), 'read_only')
  assert.match(template, /FROM\s*\(\s*SELECT current_database\(\)/)
  assert.match(template, /LEFT JOIN impersonation_sessions/)
  assert.match(template, /LEFT JOIN impersonation_session_ends/)
  assert.match(template, /LEFT JOIN usuarios_admin actor/)
  assert.match(template, /LEFT JOIN usuarios_admin target/)
  assert.doesNotMatch(template, /row_to_json|json_agg|jsonb_build_object|SELECT\s+\*|FOR SHARE|FOR UPDATE/)
  assert.match(template, /actor\.rol::text AS actor_rol/)
  assert.match(template, /target\.roles AS target_roles/)
  assert.match(template, /LIMIT 1/)
})
test('SYNTHETIC source boundary: assertEnvironment y todo fuera de resolver/helper siguen literales', () => {
  const marker = '/** Verifies ledger, original-session fingerprint and both current identities every request. */'
  const tail = '\n/**\n * A closed effective JWE'
  const oldStart = texts.old.indexOf(marker), newStart = texts.new.indexOf('type LiveImpersonationSnapshotRow')
  const oldEnd = texts.old.indexOf(tail, oldStart), newEnd = texts.new.indexOf(tail, newStart)
  assert.ok(oldStart > 0 && newStart > 0 && oldEnd > oldStart && newEnd > newStart)
  assert.equal(texts.new.slice(0, newStart), texts.old.slice(0, oldStart))
  assert.equal(texts.new.slice(newEnd), texts.old.slice(oldEnd))
  const digest = value => require('node:crypto').createHash('sha256').update(value).digest('hex')
  assert.equal(digest(texts.old), '5679caa6d5173811ee35d907ee9c8be063b3c6b73ecf57e82e40c60d06696119', 'literal frozen b9/0cf resolver baseline')
  // Observer-only import/installer delta; full original guard bytes are checked by area4DraxtonTelemetry.
  assert.equal(digest(fs.readFileSync(path.join(ROOT, 'lib/prisma.ts'))), 'e7eeb3b3864c81811f7bf698285cf0e8f81c5c1a3d6c3b629324e0f0a86f2486', 'shared raw guard unchanged')
})
