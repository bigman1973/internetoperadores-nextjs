import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import { ReportsError, assertReportsPdfEnvironment } from '../lib/grandes-cuentas-informes/core'

/**
 * M6 selectivo: archivo PREPARADO, NO ejecutado durante su elaboración.
 * Tras portarlo, ejecutar desde el cwd del worktree que contiene lib/ y app/.
 * NextRequest/NextResponse, core, auth, history-disabled y los handlers son reales.
 * Identidad/capacidades/sesión/Prisma son fixtures explícitas, NO integración nativa.
 * isArea4Owner sí se carga del policy nativo, con owner=3 SINTÉTICO y sin leer env real.
 * El árbol JSX de page es una representación de prueba: no render React/SSR/browser.
 * No se prueba aquí el render PDF, HTML legacy completo, DB real, Graph ni despliegue.
 * No se cambia process.env: los únicos entornos utilizados son objetos de fixture.
 */
const AREA = 'admin.clientes.ggcc.draxton.informes'
const PAGE = '/admin/clientes/ggcc/draxton/informes'
const GENERATOR = '/api/admin/clientes/ggcc/draxton/informes/generar'
const ROUTE_FILE = 'app/api/admin/clientes/ggcc/draxton/informes/route.ts'
const GENERATOR_FILE = 'app/api/admin/clientes/ggcc/draxton/informes/generar/route.ts'
const PAGE_FILE = 'app/admin/clientes/ggcc/draxton/informes/page.tsx'
const LIB = 'lib/grandes-cuentas-informes'
const ORIGIN = 'https://m6-fixture.invalid'
const PRODUCTION = { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }
const STAGING = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }
const OWNER = { id: 3, activo: true, rol: 'SUPER_ADMIN' }
const MANAGER = { id: 7, activo: true, rol: 'GERENTE' }
const JSON_HEADERS = { 'content-type': 'application/json' }
const SAFE_HEADERS = {
  'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie',
}

type Principal = { id: number; activo: boolean; rol: string; roles?: string[] }
type Environment = Record<string, string | undefined>
type Counters = ReturnType<typeof newCounters>
function newCounters() {
  return {
    identity: 0, canonical: 0, owner: 0, headers: 0, session: 0,
    prismaAccess: 0, db: 0, fetch: 0, graph: 0, unexpectedImport: 0,
    json: 0, formData: 0, text: 0, arrayBuffer: 0, blob: 0, bytes: 0, body: 0, clone: 0,
    dispatch: 0, parse: 0, reader: 0, render: 0,
  }
}
function effects(c: Counters, expected: Partial<Counters> = {}) {
  assert.deepEqual(c, { ...newCounters(), ...expected }, 'contadores exactos; ningún efecto oculto')
}
function plain<T>(value: T): T {
  // Los objetos creados en VM tienen prototipos de otro realm.
  return JSON.parse(JSON.stringify(value))
}
function unexpectedImport(c: Counters, name: string): never {
  if (/graph|onedrive|archive/i.test(name)) c.graph++
  c.unexpectedImport++
  throw new Error('Import no autorizado por el harness: ' + name)
}
function noFetch(c: Counters) {
  return async (..._args: unknown[]): Promise<never> => {
    c.fetch++
    throw new Error('Red prohibida en estas pruebas aisladas')
  }
}
function deniedDatabase(c: Counters) {
  return new Proxy({}, {
    get(_target, key): never {
      c.prismaAccess++
      throw new Error('Prisma no debe leerse: ' + String(key))
    },
  })
}
function loadVm(file: string, resolve: (name: string) => unknown, globals: Record<string, unknown> = {}): any {
  const module = { exports: {} }
  const source = readFileSync(file, 'utf8')
  const output = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    },
  }).outputText
  vm.runInNewContext(output, {
    module, exports: module.exports, require: resolve,
    URL, URLSearchParams, Headers, Uint8Array, Date,
    ...globals,
  }, { filename: file })
  return module.exports
}
function request(c: Counters, path = GENERATOR + '?formato=horas', method = 'GET', headers: Record<string, string> = {}, body?: unknown) {
  const req = new NextRequest(ORIGIN + path, {
    method, headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  // Instrumentación sobre un NextRequest auténtico, después de construirlo.
  // No sustituye req por un objeto con un supuesto contrato de Next.
  for (const name of ['json', 'formData', 'text', 'arrayBuffer', 'blob', 'bytes'] as const) {
    const original = (req as any)[name]
    if (typeof original === 'function') {
      Object.defineProperty(req, name, {
        configurable: true,
        value: (...args: unknown[]) => { c[name]++; return original.apply(req, args) },
      })
    }
  }
  const originalBody = req.body
  const originalClone = req.clone.bind(req)
  Object.defineProperty(req, 'body', { configurable: true, get: () => { c.body++; return originalBody } })
  Object.defineProperty(req, 'clone', { configurable: true, value: () => { c.clone++; return originalClone() } })
  assert.ok(req instanceof NextRequest)
  return req
}
function isReportsStatus(status: number) {
  return (error: unknown) => error instanceof ReportsError && error.status === status
}
async function protectedJson(response: NextResponse, status: number, expected?: unknown) {
  assert.ok(response instanceof NextResponse)
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('vary'), 'Cookie')
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/)
  const body = await response.json()
  if (expected !== undefined) assert.deepEqual(body, expected)
  return body
}

// Sólo se usa la función real isArea4Owner. Las otras dependencias del módulo
// no se invocan: no hay evaluación nativa de grants/registro simulada como real.
function nativeOwnerFixture(c: Counters) {
  const policy = loadVm('lib/area4/policy.ts', name => {
    if (name === './section-registry') return {
      AREA4_ACTIONS: [], area4CodeIsBaseline: () => { throw new Error('Fuera del alcance: registry') },
    }
    if (name === '../impuestos/auth-permisos') return {
      permisosFin: () => { throw new Error('Fuera del alcance: permisos finanzas') },
    }
    return unexpectedImport(c, name)
  }, { process: { env: {} }, fetch: noFetch(c) })
  return (principal: Principal) => {
    c.owner++
    return policy.isArea4Owner(principal, { AREA4_OWNER_USER_ID: '3' })
  }
}
type AuthOptions = {
  env?: Environment; principal?: Principal; identityStatus?: number; identityError?: Error
  impersonation?: unknown; canonicalAllowed?: boolean; canonicalStatus?: number
  canonicalPrincipal?: Principal; canonicalImpersonation?: unknown; canonicalError?: Error
  requestHeaders?: Record<string, string>; headersError?: Error
}
function authHarness(options: AuthOptions = {}, c = newCounters()) {
  const env: Environment = { ...(options.env ?? PRODUCTION) }
  const principal = options.principal ?? OWNER
  const events: string[] = []
  const capabilities: { area: string; capability: string; path: string }[] = []
  const prisma = deniedDatabase(c)
  const owner = nativeOwnerFixture(c)
  const api = loadVm(LIB + '/auth.ts', name => {
    if (name === 'next/server') return { NextRequest, NextResponse }
    if (name === 'next/headers') return {
      headers: async () => {
        c.headers++; events.push('headers')
        // El rechazo tras un await detecta que el consumidor espere la API async.
        await Promise.resolve()
        if (options.headersError) throw options.headersError
        return new Headers(options.requestHeaders)
      },
    }
    if (name === '@/lib/prisma') return { prisma }
    if (name === '@/lib/area4/policy') return { isArea4Owner: owner }
    if (name === './core') return { ReportsError, assertReportsPdfEnvironment: () => assertReportsPdfEnvironment(env) }
    if (name === '@/lib/area4/live-admin') return {
      requireLiveArea4Admin: async (database: unknown) => {
        c.identity++; events.push('identity'); assert.equal(database, prisma)
        if (options.identityError) throw options.identityError
        if (options.identityStatus) return {
          ok: false, response: NextResponse.json({ error: 'fixture sin identidad' }, { status: options.identityStatus }),
        }
        return { ok: true, principal, session: { impersonation: options.impersonation ?? null } }
      },
      requireArea4Capability: async (database: unknown, area: string, capability: string, path: string) => {
        c.canonical++; events.push('canonical'); assert.equal(database, prisma)
        capabilities.push({ area, capability, path })
        if (options.canonicalError) throw options.canonicalError
        // Fixture independiente: NO decide por rol, área ni la expectativa del test.
        if (options.canonicalAllowed === false) return {
          ok: false, response: NextResponse.json({ error: 'fixture denegada' }, { status: options.canonicalStatus ?? 403 }),
        }
        return {
          ok: true, principal: options.canonicalPrincipal ?? principal,
          session: { impersonation: options.canonicalImpersonation ?? null },
        }
      },
    }
    return unexpectedImport(c, name)
  }, { process: { env }, fetch: noFetch(c) })
  return { api, c, env, capabilities, events, prisma }
}
function exactCapability(h: ReturnType<typeof authHarness>, capability: 'exportar' | 'lectura', times = 1) {
  assert.deepEqual(h.capabilities, Array.from({ length: times }, () => ({
    area: AREA, capability, path: capability === 'exportar' ? GENERATOR : PAGE,
  })))
}

const rejectedEnvironments: { name: string; env: Environment }[] = [
  { name: 'ambas ausentes', env: {} },
  { name: 'ref ausente', env: { VERCEL_ENV: 'production' } },
  { name: 'entorno ausente', env: { VERCEL_GIT_COMMIT_REF: 'main' } },
  { name: 'development/main', env: { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'main' } },
  { name: 'development/staging', env: { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'staging' } },
  { name: 'production/staging', env: { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' } },
  { name: 'preview/main', env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' } },
  { name: 'preview/PR', env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/m6' } },
  { name: 'PRODUCTION/main', env: { VERCEL_ENV: 'PRODUCTION', VERCEL_GIT_COMMIT_REF: 'main' } },
  { name: 'production/MAIN', env: { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'MAIN' } },
  { name: 'PREVIEW/staging', env: { VERCEL_ENV: 'PREVIEW', VERCEL_GIT_COMMIT_REF: 'staging' } },
  { name: 'preview/STAGING', env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'STAGING' } },
  { name: 'vacías', env: { VERCEL_ENV: '', VERCEL_GIT_COMMIT_REF: '' } },
]
for (const [name, env] of [['production/main', PRODUCTION], ['preview/staging', STAGING]] as const) {
  test('gate PDF permite exactamente ' + name + ' y exige exportar nativo', async () => {
    assert.doesNotThrow(() => assertReportsPdfEnvironment(env))
    const h = authHarness({ env })
    assert.equal((await h.api.requireReportsRequest(request(h.c))).id, 3)
    exactCapability(h, 'exportar')
    assert.deepEqual(h.events, ['identity', 'canonical'])
    effects(h.c, { identity: 1, canonical: 1, owner: 1 })
  })
}
for (const scenario of rejectedEnvironments) {
  test('gate 403 antes de identidad: ' + scenario.name, async () => {
    assert.throws(() => assertReportsPdfEnvironment(scenario.env), isReportsStatus(403))
    const h = authHarness({ env: scenario.env })
    await assert.rejects(() => h.api.requireReportsRequest(request(h.c)), isReportsStatus(403))
    assert.deepEqual(h.capabilities, []); assert.deepEqual(h.events, [])
    effects(h.c)
  })
}
const ACTING_HEADERS = ['x-io-acting-session', 'x-io-impersonation-context', 'next-action'] as const
for (const key of ACTING_HEADERS) {
  for (const value of ['', 'fixture-actuacion-invalida']) {
    test('PDF rechaza presencia de ' + key + '=' + JSON.stringify(value) + ' antes de identidad', async () => {
      const h = authHarness()
      await assert.rejects(() => h.api.requireReportsRequest(request(h.c, undefined, 'GET', { [key]: value })), isReportsStatus(403))
      assert.deepEqual(h.capabilities, []); assert.deepEqual(h.events, []); effects(h.c)
    })
  }
}
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
  test('requireReportsRequest sólo GET: ' + method + ' sin lecturas', async () => {
    const h = authHarness()
    await assert.rejects(() => h.api.requireReportsRequest(request(h.c, undefined, method)), isReportsStatus(403))
    assert.deepEqual(h.capabilities, []); effects(h.c)
  })
}
for (const path of [
  '/api/admin/clientes/ggcc/draxton/informes', GENERATOR + '/',
  '/api/admin/clientes/ggcc/exagrid/informes/generar',
  '/api/admin/clientes/ggcc/draxton/informes/Generar', PAGE,
]) {
  test('requireReportsRequest sólo path generador exacto: ' + path, async () => {
    const h = authHarness()
    await assert.rejects(() => h.api.requireReportsRequest(request(h.c, path)), isReportsStatus(403))
    assert.deepEqual(h.capabilities, []); effects(h.c)
  })
}
test('sin sesión: 401 y cero capacidad, cuerpo, Prisma o red', async () => {
  const h = authHarness({ identityStatus: 401 })
  await assert.rejects(() => h.api.requireReportsRequest(request(h.c)), isReportsStatus(401))
  assert.deepEqual(h.capabilities, []); effects(h.c, { identity: 1 })
})
const rejectedPrincipals: { name: string; principal: Principal; owner: number }[] = [
  { name: 'owner inactivo', principal: { ...OWNER, activo: false }, owner: 0 },
  { name: 'GERENTE inactivo', principal: { ...MANAGER, activo: false }, owner: 0 },
  { name: 'VISOR', principal: { id: 8, activo: true, rol: 'VISOR' }, owner: 1 },
  { name: 'GERENTE sólo secundario', principal: { id: 8, activo: true, rol: 'TECNICO', roles: ['GERENTE'] }, owner: 1 },
  { name: 'SUPER_ADMIN sólo secundario', principal: { id: 8, activo: true, rol: 'VISOR', roles: ['SUPER_ADMIN', 'GERENTE'] }, owner: 1 },
  { name: 'SUPER_ADMIN no owner', principal: { id: 8, activo: true, rol: 'SUPER_ADMIN' }, owner: 1 },
]
for (const scenario of rejectedPrincipals) {
  test('principal vivo denegado: ' + scenario.name, async () => {
    const h = authHarness({ principal: scenario.principal })
    await assert.rejects(() => h.api.requireReportsRequest(request(h.c)), isReportsStatus(403))
    assert.deepEqual(h.capabilities, []); effects(h.c, { identity: 1, owner: scenario.owner })
  })
}
for (const principal of [MANAGER, OWNER]) {
  test('principal primario activo ' + principal.rol + ' con autorización canónica explícita; sin caché', async () => {
    const h = authHarness({ principal })
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await h.api.requireReportsRequest(request(h.c))).id, principal.id)
    }
    exactCapability(h, 'exportar', 2)
    assert.deepEqual(h.events, ['identity', 'canonical', 'identity', 'canonical'])
    effects(h.c, { identity: 2, canonical: 2, owner: principal.rol === 'GERENTE' ? 0 : 2 })
  })
}
for (const principal of [MANAGER, OWNER]) {
  test('sin X canónica ni siquiera ' + principal.rol + ' obtiene PDF', async () => {
    const h = authHarness({ principal, canonicalAllowed: false })
    await assert.rejects(() => h.api.requireReportsRequest(request(h.c)), isReportsStatus(403))
    exactCapability(h, 'exportar')
    effects(h.c, { identity: 1, canonical: 1, owner: principal.rol === 'GERENTE' ? 0 : 1 })
  })
}
for (const scenario of [
  { name: 'sesión inicial actuando', options: { impersonation: { actorId: 3, targetId: 8 } }, canonical: 0, owner: 0 },
  { name: 'sesión canónica actuando', options: { canonicalImpersonation: { actorId: 3, targetId: 8 } }, canonical: 1, owner: 1 },
  { name: 'ID canónico cambiado', options: { canonicalPrincipal: { ...OWNER, id: 8 } }, canonical: 1, owner: 1 },
  { name: 'denegación canónica 401 se cierra con 403', options: { canonicalAllowed: false, canonicalStatus: 401 }, canonical: 1, owner: 1 },
]) {
  test('PDF 403: ' + scenario.name, async () => {
    const h = authHarness(scenario.options)
    await assert.rejects(() => h.api.requireReportsRequest(request(h.c)), isReportsStatus(403))
    if (scenario.canonical) exactCapability(h, 'exportar')
    else assert.deepEqual(h.capabilities, [])
    effects(h.c, { identity: 1, canonical: scenario.canonical, owner: scenario.owner })
  })
}

for (const [name, env] of [['production/main', PRODUCTION], ['preview/staging', STAGING]] as const) {
  test('canViewHoursReport espera next/headers async y pide lectura/V exacta: ' + name, async () => {
    const h = authHarness({ env, principal: MANAGER })
    assert.equal(await h.api.canViewHoursReport(), true)
    exactCapability(h, 'lectura')
    assert.deepEqual(h.events, ['headers', 'identity', 'canonical'])
    effects(h.c, { headers: 1, identity: 1, canonical: 1 })
  })
}
for (const scenario of rejectedEnvironments) {
  test('panel false sin siquiera headers/identidad en ' + scenario.name, async () => {
    const h = authHarness({ env: scenario.env })
    assert.equal(await h.api.canViewHoursReport(), false)
    assert.deepEqual(h.capabilities, []); assert.deepEqual(h.events, []); effects(h.c)
  })
}
for (const key of ACTING_HEADERS) {
  test('panel false por presencia de ' + key + ' antes de identidad', async () => {
    const h = authHarness({ requestHeaders: { [key]: '' } })
    assert.equal(await h.api.canViewHoursReport(), false)
    assert.deepEqual(h.capabilities, []); effects(h.c, { headers: 1 })
  })
}
const pageDenials: { name: string; options: AuthOptions; expected: Partial<Counters> }[] = [
  { name: 'headers async falla', options: { headersError: new Error('fixture privada') }, expected: { headers: 1 } },
  { name: 'sin sesión', options: { identityStatus: 401 }, expected: { headers: 1, identity: 1 } },
  { name: 'resolver falla', options: { identityError: new Error('fixture SQL privada') }, expected: { headers: 1, identity: 1 } },
  { name: 'inactivo', options: { principal: { ...OWNER, activo: false } }, expected: { headers: 1, identity: 1 } },
  { name: 'VISOR', options: { principal: { id: 8, activo: true, rol: 'VISOR' } }, expected: { headers: 1, identity: 1, owner: 1 } },
  { name: 'canónica deniega', options: { canonicalAllowed: false }, expected: { headers: 1, identity: 1, canonical: 1, owner: 1 } },
  { name: 'canónica falla', options: { canonicalError: new Error('fixture token privado') }, expected: { headers: 1, identity: 1, canonical: 1, owner: 1 } },
  { name: 'sesión actuando', options: { impersonation: { targetId: 8 } }, expected: { headers: 1, identity: 1 } },
  { name: 'canónica actuando', options: { canonicalImpersonation: { targetId: 8 } }, expected: { headers: 1, identity: 1, canonical: 1, owner: 1 } },
  { name: 'ID cambiado', options: { canonicalPrincipal: { ...OWNER, id: 8 } }, expected: { headers: 1, identity: 1, canonical: 1, owner: 1 } },
]
for (const scenario of pageDenials) {
  test('canViewHoursReport devuelve false: ' + scenario.name, async () => {
    const h = authHarness(scenario.options)
    assert.equal(await h.api.canViewHoursReport(), false)
    if (scenario.expected.canonical) exactCapability(h, 'lectura')
    else assert.deepEqual(h.capabilities, [])
    effects(h.c, scenario.expected)
  })
}
for (const show of [true, false]) {
  test('page conserva LegacyMonthlyReports incondicional con panel ' + show, async () => {
    const h = authHarness(show ? { principal: MANAGER } : { identityStatus: 401 })
    const ReportsPanel = () => null
    const LegacyMonthlyReports = () => null
    const jsx = (type: unknown, props: any) => ({ type, props })
    const page = loadVm(PAGE_FILE, name => {
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx }
      if (name === '@/components/admin/grandes-cuentas-informes/ReportsPanel') return { default: ReportsPanel, __esModule: true }
      if (name === '@/components/admin/grandes-cuentas-informes/LegacyMonthlyReports') return { default: LegacyMonthlyReports, __esModule: true }
      if (name === '@/lib/grandes-cuentas-informes/auth') return h.api
      return unexpectedImport(h.c, name)
    }, { fetch: noFetch(h.c) })
    const tree = await page.default()
    assert.equal(tree.type, 'div')
    const children = tree.props.children.filter(Boolean)
    assert.equal(children.length, show ? 2 : 1)
    assert.equal(children.at(-1).type, LegacyMonthlyReports)
    if (show) {
      assert.equal(children[0].type, ReportsPanel)
      assert.deepEqual(plain(children[0].props), { account: 'draxton', accountName: 'Draxton' })
      exactCapability(h, 'lectura')
    } else assert.deepEqual(h.capabilities, [])
    effects(h.c, show ? { headers: 1, identity: 1, canonical: 1 } : { headers: 1, identity: 1 })
  })
}
for (const scenario of [
  { name: 'ReportsError seguro', value: new ReportsError('Operación denegada.', 403), status: 403, error: 'Operación denegada.' },
  { name: 'Error inesperado', value: new Error('SELECT salary SQL; token=SECRET_FIXTURE; Graph private cost'), status: 500, error: 'No se pudo completar el informe. Inténtalo de nuevo.' },
  { name: 'objeto inesperado', value: { message: 'SECRET_FIXTURE', sql: 'SELECT private', access_token: 'SECRET_FIXTURE' }, status: 500, error: 'No se pudo completar el informe. Inténtalo de nuevo.' },
]) {
  test('reportsErrorResponse privado, no-store, nosniff y sin secretos: ' + scenario.name, async () => {
    const h = authHarness()
    const body = await protectedJson(h.api.reportsErrorResponse(scenario.value), scenario.status, { error: scenario.error })
    assert.doesNotMatch(JSON.stringify(body), /SECRET_FIXTURE|SELECT|salary|access_token|Graph/)
    effects(h.c)
  })
}

// HISTÓRICO: helper REAL por VM, enlazado a los cuatro handlers REALES.
// No hay mock que devuelva de antemano un 403 ni que sustituya el guard.
type CrudMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
const CRUD_METHODS: CrudMethod[] = ['GET', 'POST', 'PUT', 'DELETE']
const FIXTURE_AUTH_OPTIONS = Object.freeze({ fixture: 'opciones sin proveedores ni secretos' })
const STORED_REPORT = Object.freeze({ id: 'monthly-fixture', mes: 12, anio: 2026, planta: 'TODAS', titulo: 'Fixture mensual' })
function crudHarness(options: { noSession?: boolean; email?: string | null } = {}) {
  const c = newCounters()
  const queries: { method: string; args: any }[] = []
  const model = Object.fromEntries(['findMany', 'upsert', 'update', 'delete'].map(method => [method, async (args: unknown) => {
    c.db++; queries.push({ method, args })
    return method === 'findMany' ? [STORED_REPORT] : STORED_REPORT
  }]))
  const prisma = new Proxy({}, { get(_target, key) {
    c.prismaAccess++
    if (key !== 'informeMensualDraxton') throw new Error('Modelo inesperado: ' + String(key))
    return model
  } })
  const history = loadVm(LIB + '/history-disabled.ts', name => {
    if (name === 'next/server') return { NextRequest, NextResponse }
    return unexpectedImport(c, name)
  }, { fetch: noFetch(c) })
  const api = loadVm(ROUTE_FILE, name => {
    if (name === 'next/server') return { NextRequest, NextResponse }
    if (name === 'next-auth') return {
      getServerSession: async (authOptions: unknown) => {
        c.session++; assert.equal(authOptions, FIXTURE_AUTH_OPTIONS)
        return options.noSession ? null : { user: { email: options.email === undefined ? 'monthly-fixture@example.invalid' : options.email } }
      },
    }
    if (name === '@/lib/auth') return { authOptions: FIXTURE_AUTH_OPTIONS }
    if (name === '@/lib/prisma') return { prisma }
    if (name === '@/lib/grandes-cuentas-informes/history-disabled') return history
    return unexpectedImport(c, name)
  }, { fetch: noFetch(c) })
  for (const method of CRUD_METHODS) assert.equal(typeof api[method], 'function')
  return { api, c, queries, history }
}
const HISTORY_ERROR = { error: 'El histórico de OneDrive no está habilitado.' }
const historicalQueries = [
  '?modo=historico', '?modo=', '?modo=otro', '?modo',
  '?modo=historico&modo=historico', '?modo=&modo=historico', '?modo=otro&modo=',
  '?informeId=archive-fixture-inline', '?informeId=',
  '?download=1', '?download=', '?informeId=archive-fixture&download=1',
  '?cuenta=cuenta-ajena', '?cuenta=draxton', '?cuenta=',
  '?limit=10', '?limit=', '?offset=0', '?offset=',
  '?anio=2026&modo=otro', '?anio=2026&informeId=archive-fixture', '?%6dodo=historico',
]
for (const method of CRUD_METHODS) {
  for (const query of historicalQueries) {
    test('histórico cerrado ' + method + ' ' + query + ' antes de cualquier lectura', async () => {
      const h = crudHarness()
      const req = request(h.c, '/api/admin/clientes/ggcc/draxton/informes' + query, method, JSON_HEADERS,
        method === 'POST' || method === 'PUT' ? { fixture: 'cuerpo que NO debe leerse' } : undefined)
      await protectedJson(await h.api[method](req), 403, HISTORY_ERROR)
      assert.deepEqual(h.queries, [])
      effects(h.c)
    })
  }
}
const multipartTypes = [
  'multipart/form-data; boundary=m6-fixture',
  'Multipart/Form-Data; boundary=m6-fixture',
  'multipart/mixed; boundary=m6-fixture',
  '  multipart/form-data; boundary=m6-fixture  ',
]
const multipartQueries = ['', '?anio=2026', '?modo=historico', '?informeId=archive-fixture']
for (const method of CRUD_METHODS) {
  for (const contentType of multipartTypes) {
    for (const query of multipartQueries) {
      test('multipart cerrado ' + method + ' ' + JSON.stringify(contentType) + ' ' + (query || '(sin query)'), async () => {
        const h = crudHarness()
        // No es necesario parsear multipart: el guard sólo debe inspeccionar Content-Type.
        const req = request(h.c, '/api/admin/clientes/ggcc/draxton/informes' + query, method,
          { 'content-type': contentType }, method === 'POST' || method === 'PUT' ? { unread: true } : undefined)
        await protectedJson(await h.api[method](req), 403, HISTORY_ERROR)
        assert.deepEqual(h.queries, []); effects(h.c)
      })
    }
  }
}
for (const method of CRUD_METHODS) {
  test('histórico ' + method + ' también se cierra sin sesión; el guard no la consulta', async () => {
    const h = crudHarness({ noSession: true })
    await protectedJson(await h.api[method](request(h.c, '/api/admin/clientes/ggcc/draxton/informes?modo=historico', method)), 403, HISTORY_ERROR)
    assert.deepEqual(h.queries, []); effects(h.c)
  })
}
for (const [query, where] of [['?anio=2026', { anio: 2026 }], ['', {}]] as const) {
  test('legacy GET conserva listado y filtro anio: ' + (query || '(sin filtro)'), async () => {
    const h = crudHarness()
    const response = await h.api.GET(request(h.c, '/api/admin/clientes/ggcc/draxton/informes' + query))
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), [STORED_REPORT])
    assert.deepEqual(plain(h.queries), [{ method: 'findMany', args: { where, orderBy: [{ anio: 'desc' }, { mes: 'desc' }] } }])
    effects(h.c, { session: 1, prismaAccess: 1, db: 1 })
  })
}
for (const scenario of [
  { name: 'planta vacía -> TODAS y autor sesión', planta: '', storedPlanta: 'TODAS', email: 'monthly-fixture@example.invalid' },
  { name: 'planta explícita y autor null', planta: 'BARCELONA', storedPlanta: 'BARCELONA', email: null },
]) {
  test('legacy POST JSON conserva upsert exacto: ' + scenario.name, async () => {
    const h = crudHarness({ email: scenario.email })
    const body = { mes: 12, anio: 2026, planta: scenario.planta, titulo: 'Diciembre', resumenEjecutivo: 'Resumen', recomendaciones: 'Recomendaciones' }
    const response = await h.api.POST(request(h.c, '/api/admin/clientes/ggcc/draxton/informes', 'POST', JSON_HEADERS, body))
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), STORED_REPORT)
    const fields = { titulo: body.titulo, resumenEjecutivo: body.resumenEjecutivo, recomendaciones: body.recomendaciones, creadoPor: scenario.email }
    assert.deepEqual(plain(h.queries), [{ method: 'upsert', args: {
      where: { mes_anio_planta: { mes: 12, anio: 2026, planta: scenario.storedPlanta } }, update: fields,
      create: { mes: 12, anio: 2026, planta: scenario.storedPlanta, ...fields },
    } }])
    effects(h.c, { session: 1, json: 1, prismaAccess: 1, db: 1 })
  })
}
for (const scenario of [
  { name: 'estado revisado', body: { id: 'monthly-fixture', estado: 'revisado' }, data: { estado: 'revisado' } },
  { name: 'entregado false sin nueva fecha', body: { id: 'monthly-fixture', entregado: false }, data: { entregado: false } },
]) {
  test('legacy PUT JSON conserva actualización exacta: ' + scenario.name, async () => {
    const h = crudHarness()
    const response = await h.api.PUT(request(h.c, '/api/admin/clientes/ggcc/draxton/informes', 'PUT', JSON_HEADERS, scenario.body))
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), STORED_REPORT)
    assert.deepEqual(plain(h.queries), [{ method: 'update', args: { where: { id: 'monthly-fixture' }, data: scenario.data } }])
    effects(h.c, { session: 1, json: 1, prismaAccess: 1, db: 1 })
  })
}
test('legacy PUT entregado true conserva fechaEntrega y estado', async () => {
  const h = crudHarness()
  const before = Date.now()
  const response = await h.api.PUT(request(h.c, '/api/admin/clientes/ggcc/draxton/informes', 'PUT', JSON_HEADERS,
    { id: 'monthly-fixture', estado: 'entregado', entregado: true }))
  const after = Date.now()
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), STORED_REPORT)
  assert.equal(h.queries.length, 1)
  const query = h.queries[0]
  const date = query.args.data.fechaEntrega
  assert.ok(date instanceof Date); assert.ok(date.getTime() >= before && date.getTime() <= after)
  assert.deepEqual(plain(h.queries), [{ method: 'update', args: {
    where: { id: 'monthly-fixture' }, data: { estado: 'entregado', entregado: true, fechaEntrega: date.toISOString() },
  } }])
  effects(h.c, { session: 1, json: 1, prismaAccess: 1, db: 1 })
})
test('legacy DELETE id conserva consulta exacta y respuesta success', async () => {
  const h = crudHarness()
  const response = await h.api.DELETE(request(h.c, '/api/admin/clientes/ggcc/draxton/informes?id=monthly-fixture', 'DELETE'))
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { success: true })
  assert.deepEqual(plain(h.queries), [{ method: 'delete', args: { where: { id: 'monthly-fixture' } } }])
  effects(h.c, { session: 1, prismaAccess: 1, db: 1 })
})
test('legacy DELETE sin id conserva 400 después de sesión y antes de Prisma', async () => {
  const h = crudHarness()
  const response = await h.api.DELETE(request(h.c, '/api/admin/clientes/ggcc/draxton/informes', 'DELETE'))
  assert.equal(response.status, 400); assert.deepEqual(await response.json(), { error: 'ID requerido' })
  assert.deepEqual(h.queries, []); effects(h.c, { session: 1 })
})
for (const method of CRUD_METHODS) {
  test('legacy ' + method + ' sin sesión conserva 401 sin leer cuerpo ni DB', async () => {
    const h = crudHarness({ noSession: true })
    const response = await h.api[method](request(h.c, '/api/admin/clientes/ggcc/draxton/informes?id=monthly-fixture&anio=2026', method,
      JSON_HEADERS, method === 'POST' || method === 'PUT' ? { unread: true } : undefined))
    assert.equal(response.status, 401); assert.deepEqual(await response.json(), { error: 'No autorizado' })
    assert.deepEqual(h.queries, []); effects(h.c, { session: 1 })
  })
}

// Dispatch REAL generar -> hours-http REAL para formatos inválidos. Los mocks
// posteriores fallan si se alcanzan, por lo que un 400 prefabricado no es el oráculo.
function generatorHarness(options: AuthOptions = {}, dispatchOnly = false) {
  const h = authHarness(options)
  const sentinel = NextResponse.json({ fixture: 'sólo dispatch, NO bytes PDF' }, { headers: SAFE_HEADERS })
  const hours = loadVm(LIB + '/hours-http.ts', name => {
    if (name === 'next/server') return { NextRequest, NextResponse }
    if (name === '@/lib/prisma') return { prisma: h.prisma }
    if (name === '@/lib/grandes-cuentas-informes/auth') return h.api
    if (name === '@/lib/grandes-cuentas-informes/core') return { ReportsError }
    if (name === '@/lib/grandes-cuentas-informes/report-core') return {
      parseHoursReportQuery: () => { h.c.parse++; throw new Error('No debe parsearse un formato inválido') },
    }
    if (name === '@/lib/grandes-cuentas-informes/report-reader') return {
      readHoursReport: async () => { h.c.reader++; throw new Error('No debe leerse un informe aquí') },
    }
    if (name === '@/lib/grandes-cuentas-informes/report-pdf') return {
      renderHoursReportPdf: async () => { h.c.render++; throw new Error('No debe renderizarse un PDF aquí') },
    }
    return unexpectedImport(h.c, name)
  }, { fetch: noFetch(h.c) })
  const api = loadVm(GENERATOR_FILE, name => {
    if (name === 'next/server') return { NextRequest, NextResponse }
    if (name === 'next-auth') return {
      getServerSession: async (authOptions: unknown) => {
        h.c.session++; assert.equal(authOptions, FIXTURE_AUTH_OPTIONS)
        return null // Evita deliberadamente ejecutar HTML/queries legacy completos.
      },
    }
    if (name === '@/lib/auth') return { authOptions: FIXTURE_AUTH_OPTIONS }
    if (name === '@/lib/prisma') return { prisma: h.prisma }
    if (name === '@/lib/grandes-cuentas-informes/hours-http') return {
      hoursReportGET: async (req: NextRequest) => {
        h.c.dispatch++
        return dispatchOnly ? sentinel : hours.hoursReportGET(req)
      },
    }
    return unexpectedImport(h.c, name)
  }, { fetch: noFetch(h.c) })
  return { ...h, generator: api, sentinel }
}
const invalidFormats = [
  '?formato=', '?formato=otro', '?formato=html', '?formato=pdf', '?formato=HORAS',
  '?formato=horas&formato=horas', '?formato=otro&formato=horas', '?formato=horas&formato=',
]
for (const query of invalidFormats) {
  test('generar presencia formato despacha PDF y rechaza sin HTML legacy: ' + query, async () => {
    const h = generatorHarness()
    const response = await h.generator.GET(request(h.c, GENERATOR + query))
    await protectedJson(response, 400, { error: 'Formato de informe no válido.' })
    exactCapability(h, 'exportar')
    effects(h.c, { dispatch: 1, identity: 1, canonical: 1, owner: 1 })
  })
}
test('generar formato=horas despacha exactamente una vez (sentinel explícito, no prueba PDF)', async () => {
  const h = generatorHarness({}, true)
  const response = await h.generator.GET(request(h.c))
  assert.equal(response, h.sentinel)
  assert.deepEqual(await response.json(), { fixture: 'sólo dispatch, NO bytes PDF' })
  assert.deepEqual(h.capabilities, []); effects(h.c, { dispatch: 1 })
})
for (const query of ['', '?mes=12&anio=2026', '?otro=formato']) {
  test('generar sin clave formato mantiene sesión legacy: ' + (query || '(sin query)'), async () => {
    const h = generatorHarness()
    const response = await h.generator.GET(request(h.c, GENERATOR + query))
    assert.equal(response.status, 401); assert.deepEqual(await response.json(), { error: 'No autorizado' })
    assert.deepEqual(h.capabilities, []); effects(h.c, { session: 1 })
  })
}
for (const scenario of [
  { name: 'entorno no autorizado', options: { env: { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' } }, expected: { dispatch: 1 } },
  { name: 'sin sesión PDF', options: { identityStatus: 401 }, expected: { dispatch: 1, identity: 1 } },
  { name: 'canónica sin X', options: { canonicalAllowed: false }, expected: { dispatch: 1, identity: 1, canonical: 1, owner: 1 } },
]) {
  test('generar no cae a legacy ante denegación PDF: ' + scenario.name, async () => {
    const h = generatorHarness(scenario.options)
    const status = scenario.options.identityStatus ? 401 : 403
    const body = await protectedJson(await h.generator.GET(request(h.c)), status)
    assert.equal(typeof body.error, 'string')
    if (scenario.expected.canonical) exactCapability(h, 'exportar')
    else assert.deepEqual(h.capabilities, [])
    effects(h.c, scenario.expected)
  })
}

// ESTÁTICA DEL PAQUETE: sólo lectura, sin Git, red, ejecución de build ni variables.
const PDF_MODULE_FILES = [
  LIB + '/core.ts', LIB + '/auth.ts', LIB + '/history-disabled.ts', LIB + '/hours-http.ts',
  LIB + '/report-core.ts', LIB + '/report-reader.ts', LIB + '/report-pdf.tsx',
  'components/admin/grandes-cuentas-informes/ReportsPanel.tsx',
  'components/admin/grandes-cuentas-informes/LegacyMonthlyReports.tsx',
  PAGE_FILE, ROUTE_FILE, GENERATOR_FILE,
]
function parsed(file: string) {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
}
function importsOf(file: string) {
  const imports: string[] = []
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      assert.ok(ts.isStringLiteral(node.moduleSpecifier), file + ': import estático literal')
      imports.push(node.moduleSpecifier.text)
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      assert.ok(node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]), file + ': import/require dinámico no auditable')
      imports.push((node.arguments[0] as ts.StringLiteral).text)
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed(file))
  return imports
}
test('paquete lib PDF exacto: sin implementación de archivo/Graph/histórico', () => {
  assert.deepEqual(readdirSync(LIB).filter(file => /\.tsx?$/.test(file)).sort(), [
    'auth.ts', 'core.ts', 'history-disabled.ts', 'hours-http.ts', 'report-core.ts', 'report-pdf.tsx', 'report-reader.ts',
  ])
  for (const file of PDF_MODULE_FILES) {
    for (const imported of importsOf(file)) {
      assert.doesNotMatch(imported, /archive|HistoryPanel|history-http|onedrive|microsoft-graph|(?:^|[\/@-])graph(?:[\/.-]|$)/i, file + ' importa ' + imported)
    }
  }
})
test('page sólo importa ReportsPanel, Legacy y auth; ningún HistoryPanel/archive', () => {
  assert.deepEqual(importsOf(PAGE_FILE).sort(), [
    '@/components/admin/grandes-cuentas-informes/LegacyMonthlyReports',
    '@/components/admin/grandes-cuentas-informes/ReportsPanel',
    '@/lib/grandes-cuentas-informes/auth',
  ].sort())
  const tags: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) tags.push(node.tagName.getText())
    ts.forEachChild(node, visit)
  }
  visit(parsed(PAGE_FILE))
  assert.deepEqual(tags.sort(), ['LegacyMonthlyReports', 'ReportsPanel', 'div'].sort())
  assert.doesNotMatch(readFileSync(PAGE_FILE, 'utf8'), /HistoryPanel|archive|onedrive|graph/i)
})
test('LegacyMonthlyReports conserva el contrato mensual previo, sin depender de huellas por archivo', () => {
  const legacy = readFileSync('components/admin/grandes-cuentas-informes/LegacyMonthlyReports.tsx', 'utf8')
  assert.equal((legacy.match(/export default function LegacyMonthlyReports\(\)/g) ?? []).length, 1)
  assert.match(legacy, /Informes Mensuales para Cliente/)
  assert.match(legacy, /\/api\/admin\/clientes\/ggcc\/draxton\/informes\?anio=/)
  assert.match(legacy, /method: 'POST'/)
  assert.match(legacy, /method: 'PUT'/)
  assert.match(legacy, /method: 'DELETE'/)
  assert.match(legacy, /informes\/generar\?mes=/)
  assert.doesNotMatch(legacy, /HistoryPanel|modo=historico|FormData|Conectar OneDrive/)
})
test('el PDF usa la frontera nativa existente sin copiar políticas, crear grants o escribir permisos', () => {
  const auth = readFileSync(LIB + '/auth.ts', 'utf8')
  assert.match(auth, /import \{ requireLiveArea4Admin, requireArea4Capability \} from '@\/lib\/area4\/live-admin'/)
  assert.match(auth, /import \{ isArea4Owner \} from '@\/lib\/area4\/policy'/)
  assert.match(auth, /await requireLiveArea4Admin\(prisma\)/)
  assert.match(auth, /await requireArea4Capability\(prisma, reportsArea, capability, path\)/)
  assert.match(auth, /canonical.principal.id !== resolved.principal.id/)
  assert.doesNotMatch(auth, /assertReportsStage|FINANCE_STAGING_SANDBOX|evaluateArea4Capability|permisosArea4Vivos\s*:/)
  assert.doesNotMatch(auth, /prisma\.[a-zA-Z]+\.(create|update|upsert|delete)\(/)
})
