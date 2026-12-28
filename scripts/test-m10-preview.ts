import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { financeEnvironment } from '../lib/finanzas/finance-environment'

const stageEnv = {
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@fixture.invalid/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
}
const previewEnv = {
  ...stageEnv, VERCEL_GIT_COMMIT_REF: 'feat/m10-cierre-catalogo-20261225',
  FINANCE_DEPLOYMENT_READ_ONLY: '1', RENTABILIDAD_STAGING_ONLY: '1',
}
const productionEnv = {
  DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway',
  FINANCE_STAGING_SANDBOX: '0', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  FINANCE_MODEL_PRODUCTION_ENABLED: '1', FINANCE_AUTOMATIC_LINKS_DISABLED: '1',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
}
const victor = { id: 3, activo: true, rol: 'SUPER_ADMIN' }
const runtimeOutput = ts.transpileModule(readFileSync('lib/m10/runtime.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText

type ProbeOptions = {
  env?: Record<string, string | undefined>
  principal?: typeof victor
  ownerId?: number | null
  acting?: boolean
  denied?: number
  identity?: { db: string; usuario: string }
  identities?: Array<{ db: string; usuario: string }>
  sessionId?: string
  userType?: string
  denyCapability?: string
}

/** The real runtime runs in a VM. No real Prisma, sessions, ACL, environment mutation or DB connection. */
function probe(options: ProbeOptions = {}) {
  const calls: string[] = [], imports: string[] = []
  const mod = { exports: {} as any }
  let identityIndex = 0
  const tx = {
    $executeRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join('')
      assert.equal(sql, 'SET TRANSACTION READ ONLY')
      calls.push('readonly')
      return 0
    },
    $queryRaw: async (strings: TemplateStringsArray) => {
      assert.match(strings.join(''), /SELECT current_database\(\) AS db, current_user AS usuario LIMIT 1/)
      calls.push('identity')
      const production = options.env?.VERCEL_ENV === 'production'
      return [options.identities?.[identityIndex++] ?? options.identity ?? (production
        ? { db: 'railway', usuario: 'postgres' }
        : { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' })]
    },
  }
  const mocks: Record<string, any> = {
    'next/server': { NextResponse: { json: (body: unknown, init: ResponseInit) => Response.json(body, init) } },
    '../finanzas/finance-environment': { financeEnvironment },
    '@/lib/prisma': { prisma: {
      $transaction: async (operation: (client: typeof tx) => Promise<unknown>, config: unknown) => {
        assert.deepEqual(JSON.parse(JSON.stringify(config)), { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 15_000 })
        calls.push('transaction')
        return operation(tx)
      },
    } },
    '@/lib/area4/live-admin': { requireArea4Capability: async (_client: unknown, code: string, capability: string, surface: string) => {
      calls.push(`acl:${code}:${capability}:${surface}`)
      if (options.denied || options.denyCapability === capability) return { response: { status: options.denied ?? 403 } }
      return { session: { user: { id: options.sessionId ?? '3', userType: options.userType ?? 'admin' },
        impersonation: options.acting ? { synthetic: true } : undefined }, principal: options.principal ?? victor }
    } },
    '@/lib/area4/policy': { configuredArea4OwnerId: () => {
      calls.push('owner')
      return options.ownerId === undefined ? 3 : options.ownerId
    } },
  }
  vm.runInNewContext(runtimeOutput, {
    module: mod, exports: mod.exports, process: { env: { ...previewEnv, ...options.env } }, URL, Response,
    require: (name: string) => {
      imports.push(name)
      if (!(name in mocks)) throw new Error('Import inesperado: ' + name)
      return mocks[name]
    },
  })
  // Only NextResponse and the pure financial configuration helper are imported before the gate.
  assert.deepEqual(imports, ['next/server', '../finanzas/finance-environment'])
  imports.length = 0
  return { runtime: mod.exports, calls, imports }
}

function isM10Error(p: ReturnType<typeof probe>, code: string, status: number) {
  return (error: any) => error instanceof p.runtime.M10Error && error.code === code && error.status === status
}

for (const [area, capability, code, surface] of [
  ['tarifas', 'lectura', 'admin.tarifas.catalogo', '/api/admin/tarifas/catalogo'],
  ['tarifas', 'exportar', 'admin.tarifas.catalogo', '/api/admin/tarifas/catalogo/excel'],
  ['cierre', 'lectura', 'admin.finanzas.cierre_mes', '/api/admin/finanzas/cierre-mes'],
  ['cierre', 'exportar', 'admin.finanzas.cierre_mes', '/api/admin/finanzas/cierre-mes/pdf'],
] as const) {
  test(`Preview ${area}/${capability}: transacción RO e identidad antes del ACL vivo; canReview false`, async () => {
    const p = probe(), access = await p.runtime.requireM10Access(area, capability)
    assert.equal(access.userId, 3)
    assert.equal(access.principal, victor)
    assert.equal(access.canReview, false)
    assert.deepEqual(p.calls, ['transaction', 'readonly', 'identity', `acl:${code}:${capability}:${surface}`, 'owner'])
  })
}

test('Preview confirmar se deniega aun al propietario Víctor activo; no retorna capacidad mutable', async () => {
  for (const area of ['tarifas', 'cierre']) {
    const p = probe()
    await assert.rejects(() => p.runtime.requireM10Access(area, 'confirmar'), isM10Error(p, 'M10_REVIEW_OWNER_REQUIRED', 403))
    assert.equal(p.calls.filter(c => c === 'readonly').length, 1)
    assert.equal(p.calls.filter(c => c.startsWith('acl:')).length, 1)
  }
})

test('flags/branch/env/DB inválidos se bloquean antes de Prisma, sesiones o ACL; ningún override', async () => {
  for (const env of [
    { FINANCE_DEPLOYMENT_READ_ONLY: '0' }, { FINANCE_DEPLOYMENT_READ_ONLY: undefined },
    { RENTABILIDAD_STAGING_ONLY: '0' }, { RENTABILIDAD_STAGING_ONLY: undefined },
    { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_REF: 'feat/otra-rama' },
    { VERCEL_GIT_COMMIT_REF: 'feat/m10-cierre-catalogo-20261225-extra' },
    { VERCEL_GIT_COMMIT_REF: 'main', M10_DEPLOYMENT_TARGET: 'staging', M10_BRANCH_OVERRIDE: 'staging' },
    { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: undefined },
    { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@fixture.invalid/railway' },
    { DATABASE_URL: 'postgresql://postgres:synthetic@fixture.invalid/io_staging_finanzas' },
  ]) {
    const p = probe({ env })
    await assert.rejects(() => p.runtime.requireM10Access('tarifas', 'lectura'), isM10Error(p, 'M10_STAGING_REQUIRED', 404))
    assert.deepEqual(p.calls, [])
    assert.deepEqual(p.imports, [])
  }
})

test('identidad real equivocada se deniega antes de cargar ACL o sesiones', async () => {
  for (const identity of [
    { db: 'railway', usuario: 'io_staging_finanzas' },
    { db: 'io_staging_finanzas', usuario: 'postgres' },
  ]) {
    const p = probe({ identity })
    await assert.rejects(() => p.runtime.requireM10Access('cierre'), isM10Error(p, 'M10_STAGING_REQUIRED', 404))
    assert.deepEqual(p.calls, ['transaction', 'readonly', 'identity'])
    assert.deepEqual(p.imports, ['@/lib/prisma'])
  }
})

test('Preview no concede ACL nueva: 401/403 vivos bloquean lectura y exportación', async () => {
  for (const denied of [401, 403]) for (const area of ['tarifas', 'cierre']) for (const capability of ['lectura', 'exportar']) {
    const p = probe({ denied })
    await assert.rejects(() => p.runtime.requireM10Access(area, capability), isM10Error(p, 'M10_ACCESS_REQUIRED', denied))
    assert.equal(p.calls.filter(c => c.startsWith('acl:')).length, 1)
    assert.equal(p.calls.includes('owner'), false)
  }
})

test('Preview continúa prohibiendo Actuar como para lectura/exportación/confirmación', async () => {
  for (const capability of ['lectura', 'exportar', 'confirmar']) {
    const p = probe({ acting: true })
    await assert.rejects(() => p.runtime.requireM10Access('cierre', capability), isM10Error(p, 'M10_IMPERSONATION_DENIED', 403))
    assert.equal(p.calls.includes('owner'), false)
  }
})

test('staging conserva revisión solo del propietario activo y readonly sigue denegando confirmar', async () => {
  const writable = probe({ env: stageEnv })
  const access = await writable.runtime.requireM10Access('cierre', 'confirmar')
  assert.equal(access.canReview, true)
  for (const options of [
    { env: { ...stageEnv, FINANCE_DEPLOYMENT_READ_ONLY: '1' } },
    { env: stageEnv, ownerId: 4 }, { env: stageEnv, ownerId: null },
    { env: stageEnv, principal: { ...victor, id: 4 } },
    { env: stageEnv, principal: { ...victor, activo: false } },
    { env: stageEnv, principal: { ...victor, rol: 'GERENTE' } },
  ]) {
    const p = probe(options)
    assert.equal((await p.runtime.requireM10Access('cierre', 'lectura')).canReview, false)
    await assert.rejects(() => p.runtime.requireM10Access('cierre', 'confirmar'), isM10Error(p, 'M10_REVIEW_OWNER_REQUIRED', 403))
  }
})

test('cron guard puro bloquea Preview propio con secreto heredado sin cargar DB, ACL o handlers', () => {
  const p = probe({ env: { CRON_SECRET: 'synthetic-inherited-secret', RENTABILIDAD_SYSTEM_ACTOR_ID: '3' } })
  assert.throws(() => p.runtime.assertM10CronConfiguration(), isM10Error(p, 'M10_STAGING_REQUIRED', 404))
  assert.deepEqual(p.calls, [])
  assert.deepEqual(p.imports, [])
  const stage = probe({ env: stageEnv })
  assert.doesNotThrow(() => stage.runtime.assertM10CronConfiguration())
  assert.deepEqual(stage.calls, [])
  assert.deepEqual(stage.imports, [])
})

/** Load route/store code with an explicit mock allowlist, never their real transitive dependencies. */
function loadIsolated(file: string, mocks: Record<string, any>, env: Record<string, string | undefined> = {}) {
  const mod = { exports: {} as any }
  const output = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(output, {
    module: mod, exports: mod.exports, process: { env }, Date,
    require: (name: string) => {
      if (!(name in mocks)) throw new Error('Import real no autorizado: ' + name)
      return mocks[name]
    },
  })
  return mod.exports
}

function cronRoute(p: ReturnType<typeof probe>) {
  const calls: string[] = []
  const route = loadIsolated('app/api/cron/cierre-mes/route.ts', {
    '@/lib/m10/runtime': p.runtime,
    '@/lib/m10/cierre-http': { authorizeCierreCron: (request: Request) => {
      calls.push('auth')
      assert.equal(request.headers.get('authorization'), 'Bearer synthetic-inherited-secret')
    } },
    '@/lib/m10/cierre-store': {
      getDueMonthlyCloseStatus: async () => { calls.push('status'); return { due: false, period: null, mailEnabled: false } },
      runDueMonthlyClose: async () => { calls.push('run'); throw new Error('Cron real prohibido en tests') },
    },
  })
  return { route, calls }
}

test('GET/POST cron bloquean Preview antes de secreto heredado, body, status o ejecución', async () => {
  for (const env of [
    {}, { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_ENV: 'production' },
    productionEnv,
    { ...stageEnv, FINANCE_DEPLOYMENT_READ_ONLY: '1' },
  ]) for (const method of ['GET', 'POST']) {
    const p = probe({ env }), c = cronRoute(p)
    const request = {
      headers: new Headers({ authorization: 'Bearer synthetic-inherited-secret' }),
      get body() { c.calls.push('body'); throw new Error('Body no debe leerse fuera de stage') },
    }
    const response = await c.route[method](request)
    assert.equal(response.status, 404)
    assert.equal((await response.json()).code, 'M10_STAGING_REQUIRED')
    assert.deepEqual(c.calls, [])
    assert.deepEqual(p.calls, [])
    assert.deepEqual(p.imports, [])
  }
})

test('GET cron canónico conserva status-only readonly y mail false; no llama run ni lee body', async () => {
  const p = probe({ env: stageEnv }), c = cronRoute(p)
  const response = await c.route.GET({ headers: new Headers({ authorization: 'Bearer synthetic-inherited-secret' }),
    get body() { throw new Error('GET nunca debe leer body') } })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { due: false, period: null, mailEnabled: false, executionMethod: 'POST', readOnly: true })
  assert.deepEqual(c.calls, ['auth', 'status'])
  assert.deepEqual(p.calls, [])
})

test('getDue/runDue del store bloquean Preview fuera de stage antes de cualquier lectura o generación', async () => {
  for (const env of [{}, { VERCEL_GIT_COMMIT_REF: 'main' }, productionEnv, { ...stageEnv, FINANCE_DEPLOYMENT_READ_ONLY: '1' }]) {
    const p = probe({ env }), calls: string[] = []
    const forbidden = () => { calls.push('forbidden'); throw new Error('Lectura/escritura real prohibida') }
    const store = loadIsolated('lib/m10/cierre-store.ts', {
      '@prisma/client': { Prisma: {} }, 'node:crypto': { randomUUID: forbidden },
      '../area4/policy': { configuredArea4OwnerId: forbidden }, '../rentabilidad/types': { sourceHash: forbidden },
      './runtime': { ...p.runtime, m10Read: forbidden },
      './cierre': { dueMonthlyClosePeriod: forbidden }, './cierre-sources': { prepareCierreSnapshot: forbidden },
    }, { RENTABILIDAD_SYSTEM_ACTOR_ID: '3' })
    for (const method of ['getDueMonthlyCloseStatus', 'runDueMonthlyClose']) {
      await assert.rejects(() => store[method](new Date('2026-12-25T08:00:00Z')), isM10Error(p, 'M10_STAGING_REQUIRED', 404))
    }
    assert.deepEqual(calls, [])
    assert.deepEqual(p.calls, [])
    assert.deepEqual(p.imports, [])
  }
})

test('enganche del guard es la primera instrucción del store y precede auth en ambos handlers', () => {
  const store = readFileSync('lib/m10/cierre-store.ts', 'utf8')
  assert.match(store, /export async function getDueMonthlyCloseStatus\([^\n]*\) \{\s*assertM10CronConfiguration\(\)/)
  const route = readFileSync('app/api/cron/cierre-mes/route.ts', 'utf8')
  for (const method of ['GET', 'POST']) {
    assert.match(route, new RegExp(`export async function ${method}\\([^\\n]*\\) \\{\\s*try \\{\\s*assertM10CronConfiguration\\(\\); authorizeCierreCron\\(request\\)`))
  }
  assert.match(store, /getDueMonthlyCloseStatus\(now\)/)
})

for (const [area, capability, code, surface] of [
  ['tarifas', 'lectura', 'admin.tarifas.catalogo', '/api/admin/tarifas/catalogo'],
  ['tarifas', 'exportar', 'admin.tarifas.catalogo', '/api/admin/tarifas/catalogo/excel'],
  ['cierre', 'lectura', 'admin.finanzas.cierre_mes', '/api/admin/finanzas/cierre-mes'],
  ['cierre', 'exportar', 'admin.finanzas.cierre_mes', '/api/admin/finanzas/cierre-mes/pdf'],
  ['cierre', 'confirmar', 'admin.finanzas.cierre_mes', '/api/admin/finanzas/cierre-mes'],
] as const) {
  test(`Production main ${area}/${capability}: identidad railway/postgres RO y ACL actual; manual owner3`, async () => {
    const p = probe({ env: productionEnv }), access = await p.runtime.requireM10Access(area, capability)
    assert.equal(access.userId, 3)
    assert.equal(access.canReview, true)
    assert.deepEqual(p.calls, ['transaction', 'readonly', 'identity', `acl:${code}:${capability}:${surface}`, 'owner',
      ...(capability === 'lectura' ? [] : [`acl:${code}:lectura:${surface}`]),
      ...(capability === 'confirmar' ? ['owner', `acl:${code}:escritura:${surface}`, 'owner'] : [])])
  })
}

test('producción inválida bloquea antes de Prisma/sesiones/ACL, sin fallback de preview o sandbox', async () => {
  for (const patch of [
    { VERCEL_GIT_COMMIT_REF: undefined }, { VERCEL_GIT_COMMIT_REF: '' }, { VERCEL_GIT_COMMIT_REF: 'staging' },
    { VERCEL_GIT_COMMIT_REF: 'feat/m10-cierre-catalogo-20261225' }, { VERCEL_ENV: 'preview' },
    { FINANCE_MODEL_PRODUCTION_ENABLED: '0' }, { FINANCE_AUTOMATIC_LINKS_DISABLED: '0' },
    { FINANCE_STAGING_SANDBOX: '1' },
    { DATABASE_URL: 'postgresql://postgres:synthetic@fixture.invalid:34880/railway' },
    { DATABASE_URL: 'postgresql://other:synthetic@yamanote.proxy.rlwy.net:34880/railway' },
  ]) {
    const p = probe({ env: { ...productionEnv, ...patch } })
    await assert.rejects(() => p.runtime.requireM10Access('cierre'), isM10Error(p, 'M10_STAGING_REQUIRED', 404))
    assert.deepEqual(p.calls, [])
    assert.deepEqual(p.imports, [])
  }
})

test('producción comprueba identidad fresca en CADA transacción RR/RO, sin reutilizar una prueba válida', async () => {
  const p = probe({ env: productionEnv, identities: [
    { db: 'railway', usuario: 'postgres' }, { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' },
  ] })
  assert.equal(await p.runtime.m10Read(async () => 'read-one'), 'read-one')
  let operationRan = false
  await assert.rejects(() => p.runtime.m10Read(async () => { operationRan = true }), isM10Error(p, 'M10_PRODUCTION_IDENTITY_REQUIRED', 404))
  assert.equal(operationRan, false)
  assert.deepEqual(p.calls, ['transaction', 'readonly', 'identity', 'transaction', 'readonly', 'identity'])
  for (const identity of [{ db: 'railway', usuario: 'other' }, { db: 'other', usuario: 'postgres' }]) {
    const wrong = probe({ env: productionEnv, identity })
    await assert.rejects(() => wrong.runtime.requireM10Access('cierre'), isM10Error(wrong, 'M10_PRODUCTION_IDENTITY_REQUIRED', 404))
    assert.deepEqual(wrong.calls, ['transaction', 'readonly', 'identity'])
    assert.deepEqual(wrong.imports, ['@/lib/prisma'])
  }
})

test('assertM10StageIdentity no adopta producción aunque la identidad railway sea válida', async () => {
  const p = probe({ env: productionEnv })
  let queried = false
  await assert.rejects(() => p.runtime.assertM10StageIdentity({ $queryRaw: async () => { queried = true; return [{ db: 'railway', usuario: 'postgres' }] } }),
    isM10Error(p, 'M10_STAGING_REQUIRED', 404))
  assert.equal(queried, false)
  assert.deepEqual(p.calls, [])
  assert.deepEqual(p.imports, [])
})

test('producción conserva readonly para lectura/export y rechaza confirmar antes de devolver autoridad mutable', async () => {
  for (const flag of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) {
    const p = probe({ env: { ...productionEnv, [flag]: '1' } })
    for (const capability of ['lectura', 'exportar']) {
      assert.equal((await p.runtime.requireM10Access('cierre', capability)).canReview, false)
    }
    await assert.rejects(() => p.runtime.requireM10Access('cierre', 'confirmar'), isM10Error(p, 'M10_REVIEW_OWNER_REQUIRED', 403))
  }
})

test('producción manual exige sesión real owner3 activo SUPER_ADMIN y no actuación, con C y V actuales', async () => {
  for (const options of [
    { ownerId: 4 }, { ownerId: null }, { principal: { ...victor, id: 4 } },
    { principal: { ...victor, activo: false } }, { principal: { ...victor, rol: 'GERENTE' } },
    { sessionId: '4' }, { userType: 'cliente' },
  ]) {
    const p = probe({ env: productionEnv, ...options })
    await assert.rejects(() => p.runtime.requireM10Access('cierre', 'confirmar'), isM10Error(p, 'M10_REVIEW_OWNER_REQUIRED', 403))
  }
  const acting = probe({ env: productionEnv, acting: true })
  await assert.rejects(() => acting.runtime.requireM10Access('cierre', 'confirmar'), isM10Error(acting, 'M10_IMPERSONATION_DENIED', 403))
  assert.equal(acting.calls.includes('owner'), false)
  for (const capability of ['confirmar', 'exportar']) for (const denyCapability of [capability, 'lectura', ...(capability === 'confirmar' ? ['escritura'] : [])]) {
    const p = probe({ env: productionEnv, denyCapability })
    await assert.rejects(() => p.runtime.requireM10Access('cierre', capability), isM10Error(p, 'M10_ACCESS_REQUIRED', 403))
    assert.equal(p.calls.filter(c => c.includes(`:${denyCapability}:`)).length, 1)
  }
  for (const denied of [401, 403]) {
    const p = probe({ env: productionEnv, denied })
    await assert.rejects(() => p.runtime.requireM10Access('cierre', 'confirmar'), isM10Error(p, 'M10_ACCESS_REQUIRED', denied))
    assert.equal(p.calls.includes('owner'), false)
  }
})

test('store manual usa configuración antes de Prisma, identidad fresca y mantiene tablas/triggers/locks/hash/audits locales', () => {
  const source = readFileSync('lib/m10/cierre-store.ts', 'utf8')
  const writer = source.slice(source.indexOf('async function write'), source.indexOf('async function audit'))
  assert.ok(writer.indexOf('assertM10WriteConfiguration()') >= 0)
  assert.ok(writer.indexOf('assertM10WriteConfiguration()') < writer.indexOf("import('../prisma')"))
  assert.ok(writer.indexOf('assertM10Identity(tx)') < writer.indexOf('await actor(tx, userId)'))
  assert.ok(writer.includes("identity[0]?.ro !== 'off' || identity[0]?.replication !== 'origin'"))
  assert.ok(writer.includes("isolationLevel: 'ReadCommitted'"))
  assert.match(source, /guards\[0\]\?\.count !== 6/)
  assert.match(source, /pg_advisory_xact_lock/)
  assert.match(source, /sourceHash\(row.payload\) !== row.snapshot_hash/)
  assert.match(source, /snapshot.sourceFingerprint === snapshot.sourceFingerprint|current\?\.snapshot.sourceFingerprint === snapshot.sourceFingerprint/)
  assert.match(source, /assertExactCierre\(current, expected\)/)
  assert.match(source, /sourceNow.sourceFingerprint !== current!\.snapshot.sourceFingerprint/)
  for (const table of ['m10_cierres_mensuales', 'm10_cierre_auditoria']) assert.ok(source.includes(`INSERT INTO ${table}`))
  const inserts = [...source.matchAll(/INSERT INTO (\w+)/g)].map(match => match[1])
  assert.deepEqual(inserts, ['m10_cierre_auditoria', 'm10_cierres_mensuales'])
})

/** The actual store executes against a synthetic transaction only: never a connection or financial SQL. */
function manualStore(options: {
  identity?: { db: string; usuario: string }; ro?: string; replication?: string;
  ready?: boolean; triggers?: number; actorIds?: Array<number | null>; ownerId?: number;
  env?: Record<string, string | undefined>; badHash?: boolean;
} = {}) {
  const env = { ...productionEnv, ...options.env }
  const p = probe({ env, ownerId: options.ownerId }), calls: string[] = []
  let row: any = null, actorIndex = 0, inserts = 0, audits = 0
  const snapshot = { schema: 'M10_SYNTHETIC_SCHEMA', period: '2026-11', state: 'BORRADOR',
    preparedMail: { enabled: false }, sourceFingerprint: 'synthetic-fingerprint' }
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join('?'), values })
  const text = (query: any) => Array.isArray(query) ? query.join('') : query.text
  const tx = {
    $queryRaw: async (query: any) => {
      const statement = text(query)
      if (statement.includes('SELECT current_database()')) {
        calls.push('identity')
        return [options.identity ?? { db: 'railway', usuario: 'postgres' }]
      }
      if (statement.includes("current_setting('transaction_read_only')")) {
        calls.push('write-state')
        return [{ ro: options.ro ?? 'off', replication: options.replication ?? 'origin' }]
      }
      if (statement.includes('SELECT id FROM usuarios_admin')) {
        calls.push('actor')
        assert.match(statement, /activo=true AND rol::text='SUPER_ADMIN'/)
        const id = options.actorIds?.[actorIndex++] ?? (options.actorIds ? null : 3)
        return id === null ? [] : [{ id }]
      }
      if (statement.includes('AS ready')) { calls.push('tables'); return [{ ready: options.ready ?? true }] }
      if (statement.includes('FROM pg_trigger')) { calls.push('triggers'); return [{ count: options.triggers ?? 6 }] }
      if (statement.includes('pg_advisory_xact_lock')) { calls.push('lock'); return [{ locked: '' }] }
      if (statement.includes('SELECT c.id,c.period,c.version')) { calls.push('snapshot'); return row ? [row] : [] }
      throw new Error('Consulta sintética no prevista: ' + statement)
    },
    $executeRaw: async (query: any) => {
      const statement = text(query), values = query.values
      if (statement.includes('INSERT INTO m10_cierres_mensuales')) {
        calls.push('insert-close'); inserts++
        const [id, period, version, hash, fingerprint, payload, actor, origin] = values
        assert.equal(actor, 3); assert.equal(origin, 'MANUAL')
        row = { id, period, version, snapshot_hash: options.badHash ? 'tampered' : hash,
          source_fingerprint: fingerprint, payload: JSON.parse(payload), created_at: '2026-12-28T07:10:00Z' }
      } else if (statement.includes('INSERT INTO m10_cierre_auditoria')) {
        calls.push('audit:' + values[5]); audits++
        assert.equal(values[6], 3)
        if (values[5] === 'REVISADO') { row.reviewed_actor = 3; row.reviewed_at = '2026-12-28T07:11:00Z' }
      } else throw new Error('Escritura sintética no prevista: ' + statement)
      return 1
    },
  }
  const store = loadIsolated('lib/m10/cierre-store.ts', {
    '@prisma/client': { Prisma: { sql, empty: { text: '', values: [] } } },
    'node:crypto': { randomUUID: () => '00000000-0000-4000-8000-000000000001' },
    '../area4/policy': { configuredArea4OwnerId: () => options.ownerId ?? 3 },
    '../rentabilidad/types': { sourceHash: (value: unknown) => JSON.stringify(value) },
    './runtime': p.runtime,
    './cierre': {
      CIERRE_SCHEMA: snapshot.schema, cierrePeriod: { parse: (value: unknown) => { assert.equal(value, '2026-11'); return value } },
      reviewInput: { parse: (value: unknown) => value },
      assertExactCierre: (current: any, expected: any) => {
        assert.ok(current); assert.equal(current.period, expected.period)
        assert.equal(current.version, expected.version); assert.equal(current.snapshotHash, expected.snapshotHash)
      },
      dueMonthlyClosePeriod: () => { throw new Error('Cron prohibido en producción') },
    },
    './cierre-sources': { prepareCierreSnapshot: async () => { calls.push('source-ro'); return snapshot } },
    '../prisma': { prisma: { $transaction: async (operation: (client: typeof tx) => Promise<unknown>, config: any) => {
      assert.equal(config.isolationLevel, 'ReadCommitted'); calls.push('write-tx'); return operation(tx)
    } } },
  }, env)
  return { store, p, calls, counters: () => ({ inserts, audits }) }
}

test('store producción genera MANUAL y revisa con evidencia RO separada; snapshot/hash y auditoría append-only', async () => {
  const s = manualStore(), first = await s.store.generateMonthlyClose('2026-11')
  assert.equal(first.idempotent, false)
  assert.deepEqual(s.calls, ['write-tx', 'identity', 'write-state', 'actor', 'tables', 'triggers', 'lock',
    'snapshot', 'source-ro', 'insert-close', 'snapshot', 'audit:GENERADO'])
  assert.deepEqual(s.counters(), { inserts: 1, audits: 1 })
  const repeated = await s.store.generateMonthlyClose('2026-11')
  assert.equal(repeated.idempotent, true)
  assert.deepEqual(s.counters(), { inserts: 1, audits: 1 })
  const expected = { period: first.close.period, version: first.close.version, snapshotHash: first.close.snapshotHash }
  const reviewed = await s.store.reviewMonthlyClose(expected)
  assert.equal(reviewed.close.reviewed.actorId, 3)
  assert.deepEqual(s.counters(), { inserts: 1, audits: 2 })
  assert.equal((await s.store.reviewMonthlyClose(expected)).idempotent, true)
  assert.deepEqual(s.counters(), { inserts: 1, audits: 2 })
  assert.ok(s.p.calls.filter(call => call === 'readonly').length >= 6)
  assert.ok(s.p.calls.filter(call => call === 'identity').length >= 6)
})

test('store producción aborta sin lock/source/INSERT ante identidad, modo escritura, owner o esquema equivocado', async () => {
  for (const [options, code] of [
    [{ identity: { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' } }, 'M10_PRODUCTION_IDENTITY_REQUIRED'],
    [{ ro: 'on' }, 'M10_WRITE_IDENTITY_REQUIRED'], [{ replication: 'replica' }, 'M10_WRITE_IDENTITY_REQUIRED'],
    [{ actorIds: [4] }, 'M10_REVIEW_OWNER_REQUIRED'], [{ actorIds: [null] }, 'M10_REVIEW_OWNER_REQUIRED'],
    [{ ready: false }, 'M10_CIERRE_MIGRATION_REQUIRED'], [{ triggers: 5 }, 'M10_CIERRE_IMMUTABILITY_REQUIRED'],
    [{ triggers: 7 }, 'M10_CIERRE_IMMUTABILITY_REQUIRED'],
  ] as const) {
    const s = manualStore(options as Parameters<typeof manualStore>[0])
    await assert.rejects(() => s.store.generateMonthlyClose('2026-11'), (error: any) => error.code === code)
    assert.deepEqual(s.counters(), { inserts: 0, audits: 0 })
    assert.equal(s.calls.includes('lock'), false)
    assert.equal(s.calls.includes('source-ro'), false)
  }
})

test('store producción vuelve a comprobar owner activo dentro de cada TX y deniega snapshot corrupto', async () => {
  const s = manualStore({ actorIds: [3, null] })
  await s.store.generateMonthlyClose('2026-11')
  await assert.rejects(() => s.store.generateMonthlyClose('2026-11'), (error: any) => error.code === 'M10_REVIEW_OWNER_REQUIRED')
  assert.equal(s.calls.filter(call => call === 'actor').length, 2)
  assert.equal(s.calls.filter(call => call === 'identity').length, 2)
  assert.deepEqual(s.counters(), { inserts: 1, audits: 1 })
  const corrupted = manualStore({ badHash: true })
  await assert.rejects(() => corrupted.store.generateMonthlyClose('2026-11'), (error: any) => error.code === 'M10_CIERRE_SNAPSHOT_INVALID')
  assert.equal(corrupted.calls.some(call => call.startsWith('audit:')), false)
})

test('store producción readonly no abre TX mutable ni genera evidencia; cron siempre se deniega sin efectos', async () => {
  for (const flag of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) {
    const s = manualStore({ env: { [flag]: '1' } })
    await assert.rejects(() => s.store.generateMonthlyClose('2026-11'), (error: any) => error.code === 'M10_REVIEW_OWNER_REQUIRED')
    await assert.rejects(() => s.store.reviewMonthlyClose({ period: '2026-11' }), (error: any) => error.code === 'M10_REVIEW_OWNER_REQUIRED')
    assert.deepEqual(s.calls, [])
  }
  const s = manualStore()
  for (const method of ['getDueMonthlyCloseStatus', 'runDueMonthlyClose']) {
    await assert.rejects(() => s.store[method](), (error: any) => error.code === 'M10_STAGING_REQUIRED')
  }
  assert.deepEqual(s.calls, [])
  assert.deepEqual(s.p.calls, [])
})

test('Stage tampoco reutiliza identidad entre transacciones después de añadir el camino manual Production', async () => {
  const p = probe({ env: stageEnv, identities: [
    { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' }, { db: 'railway', usuario: 'postgres' },
  ] })
  await p.runtime.m10Read(async () => undefined)
  let ran = false
  await assert.rejects(() => p.runtime.m10Read(async () => { ran = true }), isM10Error(p, 'M10_STAGING_REQUIRED', 404))
  assert.equal(ran, false)
  assert.deepEqual(p.calls, ['transaction', 'readonly', 'identity', 'transaction', 'readonly', 'identity'])
})
