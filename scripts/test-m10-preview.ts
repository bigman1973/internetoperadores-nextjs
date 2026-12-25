import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const stageEnv = {
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@fixture.invalid/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
}
const previewEnv = {
  ...stageEnv, VERCEL_GIT_COMMIT_REF: 'feat/m10-cierre-catalogo-20261225',
  FINANCE_DEPLOYMENT_READ_ONLY: '1', RENTABILIDAD_STAGING_ONLY: '1',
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
}

/** The real runtime runs in a VM. No real Prisma, sessions, ACL, environment mutation or DB connection. */
function probe(options: ProbeOptions = {}) {
  const calls: string[] = [], imports: string[] = []
  const mod = { exports: {} as any }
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
      return [options.identity ?? { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' }]
    },
  }
  const mocks: Record<string, any> = {
    'next/server': { NextResponse: { json: (body: unknown, init: ResponseInit) => Response.json(body, init) } },
    '@/lib/prisma': { prisma: {
      $transaction: async (operation: (client: typeof tx) => Promise<unknown>, config: unknown) => {
        assert.deepEqual(JSON.parse(JSON.stringify(config)), { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 15_000 })
        calls.push('transaction')
        return operation(tx)
      },
    } },
    '@/lib/area4/live-admin': { requireArea4Capability: async (_client: unknown, code: string, capability: string, surface: string) => {
      calls.push(`acl:${code}:${capability}:${surface}`)
      if (options.denied) return { response: { status: options.denied } }
      return { session: { impersonation: options.acting ? { synthetic: true } : undefined }, principal: options.principal ?? victor }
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
  // The one static import is a mock of NextResponse; all subsequent imports are gated.
  assert.deepEqual(imports, ['next/server'])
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
  for (const env of [{}, { VERCEL_GIT_COMMIT_REF: 'main' }, { ...stageEnv, FINANCE_DEPLOYMENT_READ_ONLY: '1' }]) {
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
