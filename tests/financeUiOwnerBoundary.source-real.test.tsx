import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

/**
 * SOURCE-REAL / SYNTHETIC ONLY. This file does not authenticate a real user.
 * The real live-admin, owner policy, RSC pages and GET modules are compiled in
 * isolated VMs. No owner guard or owner-policy decision is stubbed or copied.
 * Native getServerSession(authOptions) is the sole session-return seam; Prisma
 * is an in-memory adapter. authOptions is an opaque argument token, not an
 * OAuth implementation, credential, cookie, MAC or evidence of native login.
 * Only financial-domain boundaries are doubled after admission. Their empty
 * DTO is a transport fixture, NOT verified financial data or a financial test.
 * Installed NextRequest/NextResponse/redirect, React, client component and HTML
 * renderer are real. SSR never runs effects or event handlers. No browser,
 * live SQL, Graph, legacy confirming/sync handlers, build or battery is run.
 * No host environment variable or require.cache is read/changed by the rig.
 * Parent/operator, from the repository root:
 *   pnpm exec tsx --test tests/financeUiOwnerBoundary.source-real.test.tsx
 */
const ROOT = resolve(__dirname, '..')
const local = createRequire(join(ROOT, 'package.json'))
const next = local('next/server') as typeof import('next/server')
const navigation = local('next/navigation') as typeof import('next/navigation')
const jsx = local('react/jsx-runtime') as typeof import('react/jsx-runtime')
const BASE = 'e9092c0260055fd3f3fa8caa1a30b0b452d3afba'
const PAGE = 'app/admin/clientes/ggcc/draxton/finanzas/page.tsx'
const CLIENT = 'app/admin/clientes/ggcc/draxton/finanzas/DraxtonFinanzasClient.tsx'
const OLD_PAGE = 'app/admin/finanzas/clientes/ggcc-draxton/page.tsx'
const API = 'app/api/admin/clientes/ggcc/draxton/finanzas/route.ts'
const OLD_API = 'app/api/admin/finanzas/clientes/ggcc-draxton/route.ts'
const INFORME = 'app/api/admin/clientes/ggcc/draxton/finanzas/informe/route.ts'
const LIVE = 'lib/area4/live-admin.ts'
const POLICY = 'lib/area4/policy.ts'
const CANONICAL_PATH = '/admin/clientes/ggcc/draxton/finanzas'
const ORIGIN = 'https://finance-boundary.example.invalid'
const OWNER = 101 // Isolated synthetic identifiers, not a database export.
const OTHER = 202
const ORIGINAL_SHA256 = 'b7f5cbd2409bd49a4ab9d8acb2351c7708b59869bb92bc2c1a51a165f4450d93'
const ORIGINAL_BYTES = 12473
const text = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')
const plain = (value: unknown): any => JSON.parse(JSON.stringify(value))
const sha256 = (value: Buffer) => createHash('sha256').update(value).digest('hex')

type Principal = { id: number; activo: boolean; rol: string; roles?: string[] }
type Fixture = {
  name: string
  status: 200 | 401 | 403
  session: any
  principal: Principal | null
  env: Record<string, string | undefined>
}
const nativeSession = (id: unknown = String(OWNER), patch: Record<string, unknown> = {}) => ({
  expires: '2099-01-01T00:00:00.000Z',
  user: { id, userType: 'admin', role: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], ...patch },
})
const ownerRow = (): Principal => ({ id: OWNER, activo: true, rol: 'SUPER_ADMIN', roles: [] })
function fixture(name: string, status: Fixture['status'], patch: Partial<Omit<Fixture, 'name' | 'status'>> = {}): Fixture {
  return { name, status, session: nativeSession(), principal: ownerRow(), env: { AREA4_OWNER_USER_ID: String(OWNER) }, ...patch }
}
const identities: Fixture[] = [
  fixture('anónimo', 401, { session: null }),
  fixture('sesión sin user', 401, { session: { expires: '2099-01-01' } }),
  fixture('cliente con id coincidente y claims SUPER_ADMIN', 401, { session: nativeSession(String(OWNER), { userType: 'cliente' }) }),
  fixture('sin tipo administrativo', 401, { session: nativeSession(String(OWNER), { userType: undefined }) }),
  fixture('id no numérico', 401, { session: nativeSession('invalid-id') }),
  fixture('id ausente', 401, { session: nativeSession(undefined, { id: undefined }) }),
  fixture('id vacío', 401, { session: nativeSession('') }),
  fixture('id cero', 401, { session: nativeSession('0') }),
  fixture('id negativo', 401, { session: nativeSession('-1') }),
  fixture('id fraccionario', 401, { session: nativeSession('101.5') }),
  fixture('id fuera de entero seguro', 401, { session: nativeSession('9007199254740992') }),
  fixture('fila viva ausente', 401, { principal: null }),
  fixture('fila viva inactiva aunque JWT diga SUPER_ADMIN', 401, { principal: { ...ownerRow(), activo: false } }),
  fixture('fila degradada VISOR aunque JWT diga SUPER_ADMIN', 403, { principal: { ...ownerRow(), rol: 'VISOR' } }),
  fixture('otro SUPER_ADMIN primario', 403, { session: nativeSession(String(OTHER)), principal: { ...ownerRow(), id: OTHER } }),
  fixture('SUPER_ADMIN sólo secundario', 403, { principal: { ...ownerRow(), rol: 'VISOR', roles: ['SUPER_ADMIN'] } }),
  fixture('GERENTE con grant financiero explícito', 403, { principal: { ...ownerRow(), rol: 'GERENTE' } }),
  fixture('CONTABILIDAD primaria con grant', 403, { principal: { ...ownerRow(), rol: 'CONTABILIDAD' } }),
  fixture('CONTABILIDAD secundaria y claims elevados', 403, { principal: { ...ownerRow(), rol: 'VISOR', roles: ['CONTABILIDAD', 'SUPER_ADMIN'] } }),
  fixture('owner actuando como otra identidad', 403, { session: { ...nativeSession(), impersonation: { actorId: String(OWNER), targetId: String(OTHER) } } }),
  fixture('owner con marcador acting vacío', 403, { session: { ...nativeSession(), impersonation: {} } }),
  fixture('sin configuración de propietario', 403, { env: {} }),
  fixture('legacy owner ambiguo', 403, { env: { IMPERSONATION_ALLOWED_ACTOR_IDS: `${OWNER},${OTHER}` } }),
  fixture('owner explícito inválido no cae al legacy', 403, { env: { AREA4_OWNER_USER_ID: 'invalid', IMPERSONATION_ALLOWED_ACTOR_IDS: String(OWNER) } }),
  fixture('owner explícito ambiguo no cae al legacy', 403, { env: { AREA4_OWNER_USER_ID: `${OWNER},${OTHER}`, IMPERSONATION_ALLOWED_ACTOR_IDS: String(OWNER) } }),
  fixture('configuración apunta a otro propietario', 403, { env: { AREA4_OWNER_USER_ID: String(OTHER) } }),
  fixture('configuración owner cero', 403, { env: { AREA4_OWNER_USER_ID: '0' } }),
  fixture('configuración owner fraccionaria', 403, { env: { AREA4_OWNER_USER_ID: '101.5' } }),
  fixture('owner correcto vivo aunque claims sean VISOR', 200, { session: nativeSession(String(OWNER), { role: 'VISOR', roles: ['VISOR'] }) }),
  fixture('owner correcto por único legacy', 200, { env: { IMPERSONATION_ALLOWED_ACTOR_IDS: String(OWNER) } }),
  fixture('owner explícito prevalece ante legacy ambiguo', 200, { env: { AREA4_OWNER_USER_ID: String(OWNER), IMPERSONATION_ALLOWED_ACTOR_IDS: `${OWNER},${OTHER}` } }),
]

// Exact allowlist: unexpected imports fail instead of falling through to native
// server/auth/database modules. Button imports are real presentation modules;
// their event handlers, attachments and transports are never invoked.
const actualModules = new Set([
  LIVE, POLICY, 'lib/area4/section-registry.ts', 'lib/impuestos/auth-permisos.ts',
  PAGE, CLIENT, OLD_PAGE, API, OLD_API, INFORME,
  'lib/finanzas/draxton-finance-client.ts', 'lib/finanzas/draxton-finance-html.ts',
  'app/admin/clientes/ggcc/draxton/finanzas/ConfirmingFolderImportButton.tsx',
  'app/admin/finanzas/clientes/ggcc-draxton/ConfirmingAttachmentButton.tsx',
])
function resolveActual(from: string, name: string): string | null {
  const stem = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? join(dirname(from), name) : null
  if (!stem) return null
  for (const suffix of ['', '.ts', '.tsx']) if (actualModules.has(stem + suffix)) return stem + suffix
  return null
}
function transportFixture(year: number) {
  // Deliberately contains no real invoice, amount, identity or financial evidence.
  return { boundaryFixture: 'SYNTHETIC_TRANSPORT_ONLY', year,
    criterio: 'MISMO_INFORME_FACTURAS_COBRADAS',
    resumen: { totalFacturas: 0, totalBase: 0, totalTotal: 0, totalCobrado: 0,
      totalPendiente: 0, cobradas: 0, pendientes: 0, revision: 0, devueltas: 0 },
    porMes: [], porSociedad: [], detalle: [],
    confirming: { cobertura: 'AVAILABLE', facturas: 0, nominal: 0, faltan: 0,
      composicionRepetida: 0, aviso: null, porFechaLiquidacion: [] },
  }
}
function rig(identity: Fixture, options: { runtimeError?: boolean; singleSessionIdRead?: boolean } = {}) {
  const counts = { session: 0, principal: 0, sessionId: 0, acl: 0, runtime: 0,
    tx: 0, readOnly: 0, transactionActor: 0, business: 0, body: 0, fetch: 0,
    foreignAuth: 0, clientElements: 0, ssr: 0, redirect: 0 }
  const events: string[] = []
  const queries: Array<{ module: string; url: string }> = []
  const cache = new Map<string, any>()
  const authOptions = Object.freeze({ boundary: 'opaque-native-getServerSession-argument' })
  const session = identity.session === null ? null : structuredClone(identity.session)
  if (session?.user && options.singleSessionIdRead) {
    const firstId = session.user.id
    Object.defineProperty(session.user, 'id', { get() {
      counts.sessionId++
      assert.equal(counts.sessionId, 1, 'actorId must come from auth.principal.id, never re-read session.user.id')
      return firstId
    } })
  }
  const trap = (name: string): never => { throw new Error(`UNINJECTED_OR_FORBIDDEN_BOUNDARY: ${name}`) }
  const recordBusiness = (name: string) => { counts.business++; events.push(`business:${name}`) }
  const verifyLiveLookup = (input: any) => {
    assert.deepEqual(plain(input), { where: { id: Number(identity.session.user.id) },
      select: { id: true, activo: true, rol: true, roles: true } })
  }
  const forbiddenAcl = () => { counts.acl++; return trap('ACL is not an owner grant') }
  const legacyRead = (name: string, result: unknown) => async () => { recordBusiness(name); return result }
  const db: any = {
    usuarioAdmin: { async findUnique(input: any) {
      counts.principal++; events.push('principal')
      verifyLiveLookup(input)
      return identity.principal ? structuredClone(identity.principal) : null
    } },
    permisoArea: { findUnique: forbiddenAcl },
    // A generous Gerente/Contabilidad ACL exists in memory, but owner admission
    // must not consult it. Even an attempted read is a test failure.
    permisoUsuario: { findMany() {
      counts.acl++
      return [{ area: { codigo: 'admin.finanzas.ggcc_draxton' }, lectura: true,
        escritura: true, confirmar: true, exportar: true }]
    } },
    auditoriaPermisosArea4: { findFirst: forbiddenAcl },
    facturaEmitida: { findMany: legacyRead('legacy-invoices', []) },
    facturaRecibida: { findMany: legacyRead('legacy-documents', []) },
    movimientoBancario: { findMany: legacyRead('legacy-movements', []) },
    confirmingLinea: { aggregate: legacyRead('legacy-aggregate', {
      _sum: { gastosFinancieros: null, comision: null, intereses: null },
    }) },
    async $transaction(callback: any) {
      counts.tx++; events.push('tx')
      const tx = {
        async $executeRawUnsafe(sql: string) {
          counts.readOnly++; events.push('tx:read-only')
          assert.equal(sql, 'SET TRANSACTION READ ONLY')
          return 0 // In-memory interception only; no SQL engine or connection.
        },
        async $queryRawUnsafe() { recordBusiness('unexpected-raw-read'); return trap('raw financial read') },
        usuarioAdmin: { async findUnique(input: any) {
          counts.transactionActor++; events.push('tx:actor')
          assert.deepEqual(plain(input), { where: { id: identity.principal!.id }, select: { activo: true } })
          return { activo: identity.principal!.activo }
        } },
        facturaEmitida: { findMany: legacyRead('transaction-invoices', []) },
      }
      return callback(tx)
    },
    async $queryRawUnsafe() { recordBusiness('unexpected-global-raw-read'); return trap('global raw read') },
  }
  const finance: Record<string, any> = {
    '@/lib/finanzas/finance-runtime-safety': { async assertFinanceRuntimeReady() {
      counts.runtime++; events.push('runtime')
      if (options.runtimeError) throw new Error('SYNTHETIC_RUNTIME_CLOSED')
    } },
    '@/lib/finanzas/bank-invoicing-db': { async readBankInvoicingPopulation() {
      recordBusiness('population'); return { bankCoverage: 'SYNTHETIC_TRANSPORT_ONLY' }
    } },
    '@/lib/finanzas/confirming-paid-evidence': { async readConfirmingPaidInvoiceEvidence() {
      recordBusiness('confirming-evidence'); return {}
    } },
    '@/lib/finanzas/paid-invoices-collection-db': { async readPaidInvoiceCollectionEvidence() {
      recordBusiness('collection-evidence'); return {}
    } },
    '@/lib/finanzas/paid-invoices-report': { buildPaidInvoicesReport() {
      recordBusiness('paid-report'); return { items: [], pendingItems: [], reviewItems: [], returnedItems: [] }
    } },
    '@/lib/finanzas/draxton-finance-report': { buildDraxtonFinanceReport(year: number) {
      recordBusiness('finance-report'); return transportFixture(year)
    } },
  }
  const instrumentedJsx: any = { ...jsx }
  for (const name of ['jsx', 'jsxs'] as const) {
    instrumentedJsx[name] = (type: any, ...args: any[]) => {
      if (type === cache.get(CLIENT)?.default) { counts.clientElements++; events.push('client-element') }
      return (jsx[name] as any)(type, ...args)
    }
  }
  function actual(rel: string): any {
    assert.ok(actualModules.has(rel), `Real-module allowlist: ${rel}`)
    if (cache.has(rel)) return cache.get(rel)
    const compiled = ts.transpileModule(text(rel), { fileName: rel, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    }, reportDiagnostics: true })
    assert.equal((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, rel)
    const module = { exports: {} as any }
    cache.set(rel, module.exports)
    class ObservedURL extends URL {
      constructor(input: string | URL, base?: string | URL) {
        super(input, base)
        queries.push({ module: rel, url: this.href }); events.push(`query:${rel}`)
      }
    }
    runInNewContext(compiled.outputText, {
      module, exports: module.exports,
      require(name: string) {
        if (name === 'next/server') return next
        if (name === 'next/navigation') return navigation
        if (name === 'react') return React
        if (name === 'react/jsx-runtime') return instrumentedJsx
        if (name === 'next-auth') return { async getServerSession(input: unknown) {
          assert.equal(input, authOptions)
          counts.session++; events.push('session')
          return session
        } }
        if (name === '@/lib/auth') return { authOptions }
        if (name === '@/lib/prisma') return { __esModule: true, default: db, prisma: db }
        if (Object.hasOwn(finance, name)) return finance[name]
        if (name === '@/lib/api-admin-area-read') {
          // This import belongs to the untouched legacy POST. It is poisoned,
          // not an allowing/denying substitute for any GET authentication.
          const forbidden = () => { counts.foreignAuth++; return trap('legacy POST/read auth invoked by GET') }
          return { checkAdminAreaWrite: forbidden, checkAdminAreaRead: forbidden }
        }
        const target = resolveActual(rel, name)
        if (target) return actual(target)
        return trap(`${rel} -> ${name}`)
      },
      process: { env: { ...identity.env } },
      URL: ObservedURL, URLSearchParams, Request, Response, Headers, Buffer,
      Error, Date, AbortController, TextEncoder, TextDecoder, structuredClone,
      console: { error() {}, warn() {}, log() {} },
      fetch() { counts.fetch++; events.push('fetch:blocked'); return trap('network') },
      setTimeout: () => trap('timer'), setInterval: () => trap('timer'),
      clearTimeout() {}, clearInterval() {},
    }, { filename: join(ROOT, rel) })
    cache.set(rel, module.exports)
    return module.exports
  }
  function request(path: string, query = 'year=2026', poisonUrl = false): any {
    const native = new next.NextRequest(`${ORIGIN}${path}${query ? `?${query}` : ''}`)
    return {
      get url() { if (poisonUrl) return trap('query/URL touched before denied owner'); return native.url },
      get nextUrl() { if (poisonUrl) return trap('nextUrl touched before denied owner'); return native.nextUrl },
      method: 'GET', headers: native.headers,
      get body() { counts.body++; return trap('GET body') },
      async json() { counts.body++; return trap('GET json') },
      async text() { counts.body++; return trap('GET text') },
      async arrayBuffer() { counts.body++; return trap('GET bytes') },
      async formData() { counts.body++; return trap('GET form data') },
      clone() { counts.body++; return trap('GET clone/body') },
    }
  }
  async function page(rel: string) {
    try { return { tree: await actual(rel).default(), redirected: null as string | null } }
    catch (error) {
      const digest = (error as { digest?: unknown })?.digest
      if (typeof digest !== 'string' || !digest.startsWith('NEXT_REDIRECT;')) throw error
      counts.redirect++
      const destination = digest.split(';')[2]
      events.push(`redirect:${destination}`)
      return { tree: null, redirected: destination }
    }
  }
  function render(tree: React.ReactElement) {
    counts.ssr++; events.push('ssr')
    return renderToStaticMarkup(tree)
  }
  return { identity, counts, events, queries, db, actual, request, page, render }
}
type Rig = ReturnType<typeof rig>
function noEffects(r: Rig) {
  assert.equal(r.counts.body, 0)
  assert.equal(r.counts.fetch, 0)
  assert.equal(r.counts.foreignAuth, 0)
  assert.equal(r.counts.acl, 0, 'role or grant cannot replace owner admission')
}
function noFinance(r: Rig) {
  assert.equal(r.counts.runtime, 0)
  assert.equal(r.counts.business, 0)
  assert.equal(r.counts.tx, 0)
  assert.equal(r.counts.readOnly, 0)
  assert.equal(r.counts.transactionActor, 0)
  noEffects(r)
}
function before(r: Rig, first: string, second: string) {
  const a = r.events.indexOf(first), b = r.events.indexOf(second)
  assert.ok(a >= 0 && b > a, `${first} must precede ${second}; ${r.events.join(' -> ')}`)
}
function nativeSessionOnce(r: Rig) {
  assert.equal(r.counts.session, 1)
  if (r.counts.principal) before(r, 'session', 'principal')
  noEffects(r)
}
function protectedQuery(r: Rig, rel: string) {
  const found = r.queries.filter(q => q.module === rel)
  assert.equal(found.length, 1)
  before(r, 'principal', `query:${rel}`)
  return new URL(found[0].url)
}
async function privateDenied(response: Response, status: number) {
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const body = await response.text()
  assert.doesNotMatch(body, /SYNTHETIC_TRANSPORT_ONLY|boundaryFixture|porSociedad|totalBase|facturasEmitidas/)
}

for (const identity of identities) {
  test(`OWNER real · ${identity.name}`, async () => {
    const r = rig(identity)
    const result = await r.actual(LIVE).requireArea4Owner(r.db)
    assert.equal(result.ok, identity.status === 200)
    if (result.ok) {
      assert.deepEqual(plain(result.principal), identity.principal)
      assert.equal(result.session.user.userType, 'admin')
    } else {
      // Native guard responses need not carry caching; GET surfaces add it.
      assert.equal(result.response.status, identity.status)
    }
    nativeSessionOnce(r); noFinance(r)
    assert.equal(r.counts.clientElements, 0); assert.equal(r.counts.ssr, 0)
  })

  test(`RSC canónico real · ${identity.name}`, async () => {
    const r = rig(identity)
    const result = await r.page(PAGE)
    if (identity.status === 200) {
      assert.equal(result.redirected, null)
      assert.equal(result.tree.type, r.actual(CLIENT).default, 'actual byte-exact client, not a stub')
      assert.equal(r.counts.clientElements, 1)
      before(r, 'principal', 'client-element')
      assert.match(r.render(result.tree), /Finanzas Draxton/)
      assert.equal(r.counts.ssr, 1)
      before(r, 'client-element', 'ssr')
    } else {
      assert.equal(result.redirected, '/admin')
      assert.equal(result.tree, null)
      assert.equal(r.counts.clientElements, 0, 'denied RSC never constructs the finance client')
      assert.equal(r.counts.ssr, 0, 'denied RSC never mounts/renders the finance subtree')
      assert.ok(!r.events.includes(`redirect:${CANONICAL_PATH}`))
    }
    nativeSessionOnce(r); noFinance(r)
  })

  test(`RSC alias real · ${identity.name}`, async () => {
    const r = rig(identity)
    const result = await r.page(OLD_PAGE)
    assert.equal(result.tree, null)
    assert.equal(result.redirected, identity.status === 200 ? CANONICAL_PATH : '/admin')
    assert.equal(r.counts.redirect, 1)
    if (identity.status === 200) before(r, 'principal', `redirect:${CANONICAL_PATH}`)
    else assert.ok(!r.events.includes(`redirect:${CANONICAL_PATH}`))
    assert.equal(r.counts.clientElements, 0); assert.equal(r.counts.ssr, 0)
    nativeSessionOnce(r); noFinance(r)
  })

  test(`GET canónico real · ${identity.name}`, async () => {
    const r = rig(identity)
    const response = await r.actual(API).GET(r.request('/api/admin/clientes/ggcc/draxton/finanzas', 'year=2026', identity.status !== 200))
    if (identity.status !== 200) {
      await privateDenied(response, identity.status)
      assert.equal(r.queries.filter(q => q.module === API).length, 0)
      noFinance(r)
    } else {
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(protectedQuery(r, API).search, '?year=2026')
      before(r, `query:${API}`, 'runtime'); before(r, 'runtime', 'tx')
      before(r, 'tx', 'tx:actor'); before(r, 'tx:actor', 'business:population')
      assert.equal(r.counts.runtime, 2); assert.equal(r.counts.tx, 1)
      assert.equal(r.counts.transactionActor, 1)
      assert.ok(r.counts.business > 0)
    }
    assert.equal(r.counts.clientElements, 0); assert.equal(r.counts.ssr, 0)
    assert.equal(r.counts.redirect, 0)
    nativeSessionOnce(r)
  })

  test(`GET API vieja real · ${identity.name}`, async () => {
    const r = rig(identity)
    const response = await r.actual(OLD_API).GET(r.request('/api/admin/finanzas/clientes/ggcc-draxton', 'year=2026', identity.status !== 200))
    if (identity.status !== 200) {
      await privateDenied(response, identity.status)
      assert.equal(r.queries.filter(q => q.module === OLD_API).length, 0)
      noFinance(r)
    } else {
      assert.equal(response.status, 200)
      protectedQuery(r, OLD_API)
      before(r, `query:${OLD_API}`, 'business:legacy-invoices')
      assert.ok(r.counts.business > 0)
      assert.equal(r.counts.tx, 0)
    }
    assert.equal(r.counts.clientElements, 0); assert.equal(r.counts.ssr, 0)
    assert.equal(r.counts.redirect, 0)
    nativeSessionOnce(r)
  })

  for (const tipo of ['interno', 'cliente']) {
    test(`INFORME ${tipo} -> GET real protegido · ${identity.name}`, async () => {
      const r = rig(identity)
      const canonical = r.actual(API)
      const report = r.actual(INFORME) // ../route resolves to that same actual module.
      assert.equal(r.actual(API), canonical)
      const response = await report.GET(r.request('/api/admin/clientes/ggcc/draxton/finanzas/informe', `anio=2026&tipo=${tipo}`))
      if (identity.status !== 200) {
        await privateDenied(response, identity.status)
        assert.equal(r.queries.filter(q => q.module === API).length, 0)
        noFinance(r)
      } else {
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'private, no-store')
        assert.match(response.headers.get('content-type') || '', /text\/html/)
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
        const delegated = protectedQuery(r, API)
        assert.equal(delegated.pathname, '/api/admin/clientes/ggcc/draxton/finanzas')
        assert.equal(delegated.search, '?year=2026')
        before(r, `query:${API}`, 'runtime')
        assert.equal(r.counts.tx, 1, 'report must not perform a second independent financial read')
        assert.equal(r.counts.transactionActor, 1)
        assert.equal(r.counts.runtime, 2)
        assert.match(await response.text(), /<!DOCTYPE html>/)
      }
      // Exactly one native-session call is evidence of the real canonical GET
      // admission, not an allowing report mock. No separate Prisma/report IO.
      nativeSessionOnce(r)
      assert.equal(r.counts.redirect, 0); assert.equal(r.counts.clientElements, 0)
    })
  }
}

function sourceFunction(rel: string, name = 'GET') {
  const source = ts.createSourceFile(rel, text(rel), ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(fn && ts.isFunctionDeclaration(fn) && fn.body, `${rel} exports real ${name}`)
  return { source, fn: fn as ts.FunctionDeclaration, body: (fn as ts.FunctionDeclaration).body!.getText(source) }
}
function sourceCalls(rel: string, name: string) {
  const { source, fn } = sourceFunction(rel, name)
  const calls: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) calls.push(node.expression.getText(source))
    ts.forEachChild(node, visit)
  }
  visit(fn)
  return calls
}

test('BYTEEXACT · cliente completo contra git show de base REAL y hash fijo, imports/URLs intactos', () => {
  // Read-only git show, never checkout/reset/add/commit/push; no fixture is
  // fabricated from the candidate component or its concurrent page wrapper.
  const original = execFileSync('git', ['show', `${BASE}:${PAGE}`], { cwd: ROOT, maxBuffer: 1024 * 1024 })
  const client = readFileSync(join(ROOT, CLIENT))
  assert.equal(original.length, ORIGINAL_BYTES)
  assert.equal(sha256(original), ORIGINAL_SHA256)
  assert.equal(sha256(client), ORIGINAL_SHA256)
  assert.ok(client.equals(original), 'every byte, including imports, URLs, component name and newline, is preserved')
  assert.match(client.toString('utf8'), /^'use client'/)
  assert.match(client.toString('utf8'), /from '\.\/ConfirmingFolderImportButton'/)
  assert.match(client.toString('utf8'), /from '@\/app\/admin\/finanzas\/clientes\/ggcc-draxton\/ConfirmingAttachmentButton'/)
  assert.match(client.toString('utf8'), /from '@\/lib\/finanzas\/draxton-finance-client'/)
  assert.match(client.toString('utf8'), /\/api\/admin\/clientes\/ggcc\/draxton\/finanzas\/informe\?anio=\$\{year\}&tipo=interno/)
  assert.match(client.toString('utf8'), /\/api\/admin\/clientes\/ggcc\/draxton\/finanzas\/informe\?anio=\$\{year\}&tipo=cliente/)
})

test('RSC source · ambas páginas sin use-client ni auth/ACL alternativa; owner antes de return/redirect', () => {
  for (const rel of [PAGE, OLD_PAGE]) {
    assert.doesNotMatch(text(rel), /['"]use client['"]|getServerSession|checkAdminAreaRead|requireArea4Capability/)
    const ast = ts.createSourceFile(rel, text(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword))
    assert.ok(fn && ts.isFunctionDeclaration(fn) && fn.body, rel)
    const body = (fn as ts.FunctionDeclaration).body!.getText(ast)
    assert.match(body, /await requireArea4Owner\(prisma\)/)
    assert.match(body, /redirect\(['"]\/admin['"]\)/)
    assert.ok(body.indexOf('requireArea4Owner(prisma)') < body.indexOf('redirect('))
    if (rel === PAGE) {
      assert.ok(body.indexOf('requireArea4Owner(prisma)') < body.indexOf('<DraxtonFinanzasClient'))
      assert.match(text(rel), /from ['"]\.\/DraxtonFinanzasClient['"]/)
    } else {
      assert.ok(body.indexOf('requireArea4Owner(prisma)') < body.indexOf(CANONICAL_PATH))
      assert.doesNotMatch(text(rel), /useEffect|fetch\(|ConfirmingAttachmentButton|DraxtonFinanzasClient/)
    }
  }
})

test('GET source · owner real y actorId de principal antes de query/runtime; ninguna ACL/claim fallback', () => {
  for (const rel of [API, OLD_API]) {
    const { body } = sourceFunction(rel)
    assert.match(body, /await requireArea4Owner\(prisma\)/)
    assert.doesNotMatch(body, /getServerSession|checkAdminAreaRead|requireArea4Capability|session\.user/)
    assert.ok(body.indexOf('requireArea4Owner(prisma)') < body.indexOf('new URL('))
    if (rel === API) {
      assert.match(body, /const actorId = auth\.principal\.id/)
      assert.ok(body.indexOf('auth.principal.id') < body.indexOf('new URL('))
      assert.ok(body.indexOf('auth.principal.id') < body.indexOf('assertFinanceRuntimeReady('))
    }
  }
})

test('INFORME source · importa GET canónico real, una delegación y sin DB/auth/runtime independientes', () => {
  assert.match(text(INFORME), /import\s*\{\s*GET as getCanonicalFinance\s*\}\s*from ['"]\.\.\/route['"]/)
  assert.equal(sourceCalls(INFORME, 'GET').filter(name => name === 'getCanonicalFinance').length, 1)
  assert.doesNotMatch(text(INFORME), /prisma|getServerSession|requireArea4Owner|assertFinanceRuntimeReady|readBankInvoicingPopulation|\bfetch\s*\(/)
})

test('POLICY real · configuración cerrada, legacy único y prioridad explícita sin delegación por rol', () => {
  const r = rig(fixture('policy', 200))
  const policy = r.actual(POLICY)
  for (const env of [{}, { IMPERSONATION_ALLOWED_ACTOR_IDS: `${OWNER},${OTHER}` },
    { AREA4_OWNER_USER_ID: 'invalid' }, { AREA4_OWNER_USER_ID: '0' }]) {
    assert.equal(policy.configuredArea4OwnerId(env), null)
    assert.equal(policy.isArea4Owner(ownerRow(), env), false)
  }
  const configured = { AREA4_OWNER_USER_ID: String(OWNER), IMPERSONATION_ALLOWED_ACTOR_IDS: `${OWNER},${OTHER}` }
  assert.equal(policy.configuredArea4OwnerId(configured), OWNER)
  assert.equal(policy.configuredArea4OwnerId({ IMPERSONATION_ALLOWED_ACTOR_IDS: String(OWNER) }), OWNER)
  for (const rol of ['VISOR', 'GERENTE', 'CONTABILIDAD'])
    assert.equal(policy.isArea4Owner({ ...ownerRow(), rol, roles: ['SUPER_ADMIN'] }, configured), false)
  assert.equal(policy.isArea4Owner(ownerRow(), configured), true)
  noFinance(r); assert.equal(r.counts.session, 0)
})

test('GET canónico · actorId ligado a principal real, sin segunda lectura de session.user.id', async () => {
  const r = rig(fixture('single session-id read', 200), { singleSessionIdRead: true })
  const response = await r.actual(API).GET(r.request('/api/admin/clientes/ggcc/draxton/finanzas'))
  assert.equal(response.status, 200)
  assert.equal(r.counts.sessionId, 1)
  assert.equal(r.counts.transactionActor, 1)
  nativeSessionOnce(r)
  before(r, 'principal', 'runtime')
})

test('GET canónico · owner admitido antes de runtime cerrado, sin transacción ni negocio', async () => {
  const r = rig(fixture('closed runtime', 200), { runtimeError: true })
  const response = await r.actual(API).GET(r.request('/api/admin/clientes/ggcc/draxton/finanzas'))
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(r.counts.runtime, 1); assert.equal(r.counts.tx, 0); assert.equal(r.counts.business, 0)
  nativeSessionOnce(r)
  before(r, 'principal', `query:${API}`); before(r, `query:${API}`, 'runtime')
})

test('GET canónico · owner antes de query inválida; year duplicado/desconocido no alcanza runtime', async () => {
  for (const query of ['year=2026&year=2026', 'year=invalid', 'year=2026&unknown=1']) {
    const r = rig(fixture('invalid query', 200))
    const response = await r.actual(API).GET(r.request('/api/admin/clientes/ggcc/draxton/finanzas', query))
    assert.equal(response.status, 400)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    protectedQuery(r, API); nativeSessionOnce(r); noFinance(r)
  }
})

test('INFORME · denegación real prevalece aun con tipo/anio inválidos o duplicados', async () => {
  for (const identity of [identities[0], identities.find(f => f.name === 'GERENTE con grant financiero explícito')!]) {
    for (const query of ['anio=invalid&tipo=invalid', 'anio=2026&anio=2025&tipo=interno&tipo=cliente', 'anio=2026&unknown=1&tipo=cliente']) {
      const r = rig(identity)
      const response = await r.actual(INFORME).GET(r.request('/api/admin/clientes/ggcc/draxton/finanzas/informe', query))
      await privateDenied(response, identity.status)
      assert.equal(r.queries.filter(q => q.module === API).length, 0)
      nativeSessionOnce(r); noFinance(r)
    }
  }
})

test('INFORME · year inválido/duplicado delegado al GET real no produce lectura financiera', async () => {
  for (const query of ['anio=invalid&tipo=interno', 'anio=2026&anio=2025&tipo=cliente', 'anio=2026&unknown=1&tipo=interno']) {
    const r = rig(fixture('invalid report query', 200))
    const response = await r.actual(INFORME).GET(r.request('/api/admin/clientes/ggcc/draxton/finanzas/informe', query))
    assert.equal(response.status, 400)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    protectedQuery(r, API); nativeSessionOnce(r); noFinance(r)
  }
})
