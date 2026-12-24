import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { renovacionesProduccion } from '../lib/renovaciones/store'
import { parseRenovaciones } from '../lib/renovaciones/response'
import { RENOVACIONES_SECTIONS } from '../lib/renovaciones/registry'
import { diasEntre, ventana, type RenovacionesDTO } from '../lib/renovaciones/core'

// Runtime source-real, exclusivamente sintético. AuthOptions es un token opaco:
// getServerSession es el único seam de sesión; owner/live-admin/policy NO se doblan.
// NextResponse, redirect y JSX son nativos. Prisma sólo es un adaptador en memoria.
// Sin red, login, cookies, SQL real, cambios de env host ni bypass en la app.
const ROOT = resolve(__dirname, '..')
const local = createRequire(join(ROOT, 'package.json'))
const next = local('next/server') as typeof import('next/server')
const navigation = local('next/navigation') as typeof import('next/navigation')
const jsx = local('react/jsx-runtime') as typeof import('react/jsx-runtime')
const API = 'app/api/admin/renovaciones/route.ts'
const PAGE = 'app/admin/renovaciones/page.tsx'
const AUTH = 'lib/renovaciones/auth.ts'
const LIVE = 'lib/area4/live-admin.ts'
const POLICY = 'lib/area4/policy.ts'
const OWNER = 101
const OTHER = 202
const PROD = { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', FINANCE_STAGING_SANDBOX: '0', DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway', AREA4_OWNER_USER_ID: String(OWNER) }
const text = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
const plain = (x: unknown): any => JSON.parse(JSON.stringify(x))
const owner = () => ({ id: OWNER, activo: true, rol: 'SUPER_ADMIN', roles: [] as string[] })
const session = (id: unknown = String(OWNER), patch: Record<string, unknown> = {}) => ({ expires: '2099-01-01T00:00:00.000Z', user: { id, userType: 'admin', role: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], ...patch } })
function dto(): RenovacionesDTO {
  return { version: 'M5_V1', fecha: '2026-12-24', generado: '2026-12-24T12:00:00.000Z', soloLectura: true,
    servicios: [{ id: 'synthetic-service', contrato: '9001', cliente: 'Cliente ficticio', clienteClave: 'synthetic-client', nif: 'B11111111', producto: 'Hosting', cantidad: 1, proveedor: null, inicio: '2027-01-01', fin: null, renovacionProveedor: null, periodicidadOrigen: 'TRIMESTRAL', periodicidad: 'TRIMESTRAL', cambioDesde: null, ventaCentimos: 1000, costeCentimos: null, importePrevistoCentimos: 1000, primeraFactura: '2027-01-01', fuente: 'SYNTHETIC_TRANSPORT_ONLY', notas: [], componentes: [{ nombre: 'Hosting', contrato: '9001', cantidad: 1, precioMensualCentimos: 1000, importeCentimos: 1000 }] }],
    avisos: [{ id: 'synthetic-warning', servicioId: 'synthetic-service', contrato: '9001', cliente: 'Cliente ficticio', producto: 'Hosting', tipo: 'FACTURA', fecha: '2027-01-01', periodoInicio: '2027-01-01', periodoFin: '2027-03-31', dias: 8, ventana: '30_DIAS', estado: 'PENDIENTE', importeCentimos: 1000, facturas: [], mensaje: 'Fixture de transporte, no evidencia financiera' }],
    cobertura: { completa: true, fuentes: ['SYNTHETIC_TRANSPORT_ONLY'], notas: [] } }
}
type Fixture = { name: string; status: number; session: any; principal: ReturnType<typeof owner> | null; env?: Record<string, string | undefined> }
const fixture = (name: string, status: number, patch: Partial<Fixture> = {}): Fixture => ({ name, status, session: session(), principal: owner(), ...patch })
const identities: Fixture[] = [
  fixture('anónimo', 401, { session: null }),
  fixture('sesión sin user', 401, { session: {} }),
  fixture('cliente con claims SUPER_ADMIN e id owner', 401, { session: session(String(OWNER), { userType: 'cliente' }) }),
  fixture('id inválido', 401, { session: session('not-an-id') }),
  fixture('id cero', 401, { session: session('0') }),
  fixture('fila ausente', 401, { principal: null }),
  fixture('owner desactivado con JWT elevado', 401, { principal: { ...owner(), activo: false } }),
  fixture('owner degradado con JWT elevado', 403, { principal: { ...owner(), rol: 'VISOR' } }),
  fixture('otro SUPER_ADMIN', 403, { session: session(String(OTHER)), principal: { ...owner(), id: OTHER } }),
  fixture('GERENTE con grants generosos', 403, { principal: { ...owner(), rol: 'GERENTE' } }),
  fixture('CONTABILIDAD con grants generosos', 403, { principal: { ...owner(), rol: 'CONTABILIDAD' } }),
  fixture('SUPER_ADMIN sólo rol secundario', 403, { principal: { ...owner(), rol: 'VISOR', roles: ['SUPER_ADMIN'] } }),
  fixture('owner acting como otro', 403, { session: { ...session(), impersonation: { actorId: String(OWNER), targetId: String(OTHER) } } }),
  fixture('owner con marker acting vacío', 403, { session: { ...session(), impersonation: {} } }),
  fixture('owner sin configuración', 403, { env: { ...PROD, AREA4_OWNER_USER_ID: undefined } }),
  fixture('owner configurado diferente', 403, { env: { ...PROD, AREA4_OWNER_USER_ID: String(OTHER) } }),
  fixture('owner config inválida no cae al legacy', 403, { env: { ...PROD, AREA4_OWNER_USER_ID: 'invalid', IMPERSONATION_ALLOWED_ACTOR_IDS: String(OWNER) } }),
  fixture('owner vivo aun con JWT VISOR', 200, { session: session(String(OWNER), { role: 'VISOR', roles: ['VISOR'] }) }),
  fixture('owner vivo por legacy único', 200, { env: { ...PROD, AREA4_OWNER_USER_ID: undefined, IMPERSONATION_ALLOWED_ACTOR_IDS: String(OWNER) } }),
]
function rig(f: Fixture, options: { storeError?: Error; authError?: Error } = {}) {
  const events: string[] = []
  const counts = { session: 0, principal: 0, acl: 0, store: 0, panel: 0, fetch: 0, sql: 0 }
  const authOptions = Object.freeze({ opaque: 'native-session-argument-only' })
  const cache = new Map<string, any>()
  // La integración central importa este único módulo de metadatos M5, también source-real.
  const actualFiles = new Set([API, PAGE, AUTH, LIVE, POLICY, 'lib/area4/section-registry.ts', 'lib/renovaciones/registry.ts', 'lib/impuestos/auth-permisos.ts'])
  const trap = (name: string): never => { throw Error(`FORBIDDEN_BOUNDARY: ${name}`) }
  const acl = () => { counts.acl++; return trap('ACL no sustituye owner') }
  const db = { usuarioAdmin: { async findUnique(input: any) {
    counts.principal++; events.push('principal')
    assert.deepEqual(plain(input), { where: { id: Number(f.session.user.id) }, select: { id: true, activo: true, rol: true, roles: true } })
    return f.principal ? structuredClone(f.principal) : null
  } }, permisoArea: { findUnique: acl }, permisoUsuario: { findMany: acl }, auditoriaPermisosArea4: { findFirst: acl },
    $transaction() { counts.sql++; return trap('DB transaction') }, $queryRawUnsafe() { counts.sql++; return trap('DB SQL') } }
  const panel = function SyntheticPanelBoundary() { return null }
  const storeBoundary = { renovacionesProduccion(env?: NodeJS.ProcessEnv) {
    events.push('production')
    return renovacionesProduccion(env ?? (f.env ?? PROD))
  }, async leerRenovaciones() {
    counts.store++; events.push('store')
    if (options.storeError) throw options.storeError
    return dto()
  } }
  function actual(rel: string): any {
    assert.ok(actualFiles.has(rel), `módulo source-real fuera de allowlist: ${rel}`)
    if (cache.has(rel)) return cache.get(rel)
    const compiled = ts.transpileModule(text(rel), { fileName: rel, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } })
    assert.equal((compiled.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, rel)
    const module = { exports: {} as any }; cache.set(rel, module.exports)
    runInNewContext(compiled.outputText, {
      module, exports: module.exports, process: { env: { ...(f.env ?? PROD) } }, URL, Date, Error, Headers, Request, Response, structuredClone,
      require(name: string) {
        if (name === 'next/server') return next
        if (name === 'next/navigation') return navigation
        if (name === 'react/jsx-runtime') return { ...jsx, jsx(type: any, ...args: any[]) { if (type === panel) { counts.panel++; events.push('panel') }; return (jsx.jsx as any)(type, ...args) } }
        if (name === 'next-auth') return { async getServerSession(arg: unknown) { assert.equal(arg, authOptions); counts.session++; events.push('session'); if (options.authError) throw options.authError; return f.session } }
        if (name === '@/lib/auth') return { authOptions }
        if (name === '@/lib/prisma') return { prisma: db }
        if (name === '@/lib/renovaciones/store' || (rel === AUTH && name === './store')) return storeBoundary
        if (name === '@/components/admin/renovaciones/RenovacionesPanel') return { __esModule: true, default: panel }
        const stem = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? join(dirname(rel), name) : ''
        const target = ['', '.ts', '.tsx'].map(s => stem + s).find(s => actualFiles.has(s))
        if (target) return actual(target)
        return trap(`${rel} require ${name}`)
      },
      fetch() { counts.fetch++; return trap('red') }, setTimeout() { return trap('timer') }, setInterval() { return trap('timer') },
    }, { filename: resolve(ROOT, rel) })
    cache.set(rel, module.exports); return module.exports
  }
  async function page() {
    try { return { tree: await actual(PAGE).default(), redirect: null } }
    catch (e) { const digest = (e as any)?.digest; if (typeof digest !== 'string' || !digest.startsWith('NEXT_REDIRECT;')) throw e; return { tree: null, redirect: digest.split(';')[2] } }
  }
  return { actual, page, events, counts, db, panel }
}
function noSideEffects(r: ReturnType<typeof rig>) {
  assert.equal(r.counts.acl, 0); assert.equal(r.counts.fetch, 0); assert.equal(r.counts.sql, 0)
}
for (const f of identities) {
  test(`helper owner nativo · ${f.name}`, async () => {
    const r = rig(f), result = await r.actual(LIVE).requireArea4Owner(r.db)
    assert.equal(result.ok, f.status === 200)
    if (!result.ok) assert.equal(result.response.status, f.status)
    else assert.deepEqual(plain(result.principal), f.principal)
    assert.equal(r.counts.session, 1); assert.equal(r.counts.store, 0); noSideEffects(r)
  })
  test(`GET nativo · ${f.name}: auth antes de store`, async () => {
    const r = rig(f), response = await r.actual(API).GET()
    assert.ok(response instanceof Response); assert.equal(response.status, f.status)
    if (f.status !== 200) {
      assert.equal(r.counts.store, 0)
      assert.doesNotMatch(await response.text(), /SYNTHETIC_TRANSPORT_ONLY|servicios|avisos|importeCentimos/)
    } else {
      assert.deepEqual(await response.json(), dto())
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(r.counts.store, 1)
      assert.ok(r.events.indexOf('session') < r.events.indexOf('principal'))
      assert.ok(r.events.indexOf('principal') < r.events.indexOf('store'))
    }
    assert.equal(r.counts.session, 1); noSideEffects(r)
  })
  test(`página RSC nativa · ${f.name}: auth antes de construir panel`, async () => {
    const r = rig(f), result = await r.page()
    if (f.status === 200) {
      assert.equal(result.redirect, null); assert.equal(result.tree.type, r.panel); assert.equal(r.counts.panel, 1)
      assert.ok(r.events.indexOf('principal') < r.events.indexOf('panel'))
    } else {
      assert.equal(result.redirect, f.status === 401 ? '/login' : '/admin'); assert.equal(result.tree, null); assert.equal(r.counts.panel, 0)
    }
    assert.equal(r.counts.store, 0); assert.equal(r.counts.session, 1); noSideEffects(r)
  })
}
for (const env of [{}, { ...PROD, VERCEL_ENV: 'preview' }, { ...PROD, VERCEL_ENV: undefined }, { ...PROD, VERCEL_TARGET_ENV: 'preview' }, { ...PROD, VERCEL_GIT_COMMIT_REF: undefined }, { ...PROD, VERCEL_GIT_COMMIT_REF: 'staging' }, { ...PROD, FINANCE_STAGING_SANDBOX: '1' }, { ...PROD, DATABASE_URL: undefined }, { ...PROD, DATABASE_URL: 'not-a-url' }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('/railway', '/io_staging_finanzas') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('postgres:', 'io_staging_finanzas:') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('yamanote.proxy.rlwy.net', 'invalid.example') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace(':34880/', ':5432/') }, { ...PROD, DATABASE_URL: PROD.DATABASE_URL.replace('postgresql:', 'https:') }]) test(`GET entorno Production cerrado ${JSON.stringify(env)} antes de sesión/store`, async () => {
  const r = rig(fixture('entorno cerrado', 404, { env })), response = await r.actual(API).GET()
  assert.equal(response.status, 404); assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(r.counts.session, 0); assert.equal(r.counts.principal, 0); assert.equal(r.counts.store, 0); noSideEffects(r)
})
test('GET fallo SQL/store: 503, no-store, error genérico sin cifras ni payload parcial', async () => {
  const r = rig(fixture('owner válido', 200), { storeError: Error('SQL_SECRET_SYNTHETIC amount=987654 partial services') })
  const response = await r.actual(API).GET(), body = await response.json()
  assert.equal(response.status, 503); assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(Object.keys(body), ['error'])
  assert.match(body.error, /No se muestra ninguna cifra parcial/)
  assert.doesNotMatch(JSON.stringify(body), /SQL_SECRET|987654|SYNTHETIC_TRANSPORT_ONLY|servicios|avisos|cobertura|importeCentimos/)
  assert.equal(r.counts.store, 1); assert.ok(r.events.indexOf('principal') < r.events.indexOf('store')); noSideEffects(r)
})
test('error del helper de sesión produce 503 sin llamar al store ni inventar autorización', async () => {
  const error = Error('SYNTHETIC_SESSION_FAILURE'), r = rig(fixture('sesión falla', 200), { authError: error })
  const response = await r.actual(API).GET()
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const body = await response.json()
  assert.deepEqual(Object.keys(body), ['error'])
  assert.doesNotMatch(JSON.stringify(body), /SYNTHETIC_SESSION_FAILURE|servicios|avisos|importeCentimos/)
  assert.equal(r.counts.store, 0); assert.equal(r.counts.principal, 0); noSideEffects(r)
})
test('route no exporta POST, PUT, PATCH, DELETE ni export financiero', () => {
  const r = rig(fixture('inspección', 200)), mod = r.actual(API)
  assert.equal(mod.dynamic, 'force-dynamic')
  assert.deepEqual(Object.keys(mod).sort(), ['GET', 'dynamic'])
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(Object.hasOwn(mod, method), false)
  noSideEffects(r); assert.equal(r.counts.session, 0)
})
test('delegación literal source-real: rutas usan helper común, éste owner nativo con prisma; sin ACL/auth bypass', () => {
  for (const rel of [API, PAGE]) {
    const source = text(rel)
    assert.match(source, /from ['"]@\/lib\/renovaciones\/auth['"]/)
    assert.match(source, /await requireRenovacionesRead\(\)/)
    assert.doesNotMatch(source, /getServerSession|requireArea4Capability|checkAdminArea|session\.user|authOptions|NEXT_PUBLIC.*OWNER/)
  }
  assert.match(text(AUTH), /await requireArea4Owner\(prisma\)/)
  assert.match(text(AUTH), /from ['"]@\/lib\/area4\/live-admin['"]/)
  assert.doesNotMatch(text(AUTH), /getServerSession|requireArea4Capability|checkAdminArea|session\.user|\brol\s*===/)
  assert.match(text(LIVE), /resolved\.session\?\.impersonation \|\| !isArea4Owner\(resolved\.principal\)/)
})
test('registry propio: dos paths exactos, sólo V, sin baseline ni mutaciones/export', () => {
  assert.equal(RENOVACIONES_SECTIONS.length, 1)
  const section = RENOVACIONES_SECTIONS[0]
  assert.equal(section.key, 'renovaciones'); assert.equal(section.areaCode, 'admin.finanzas.renovaciones')
  assert.equal(Object.hasOwn(section, 'baselineIdentity'), false)
  assert.equal(Object.hasOwn(section, 'delegatedReads'), false)
  assert.deepEqual(section.surfaces.map(s => [s.path, s.kind]), [['/admin/renovaciones', 'page'], ['/api/admin/renovaciones', 'api']])
  for (const surface of section.surfaces) {
    assert.deepEqual(surface.actions, ['V']); assert.equal(surface.availability, undefined)
    assert.equal(Object.hasOwn(surface, 'baselineDescriptor'), false)
    assert.equal((surface.actions as readonly string[]).some(a => ['E', 'C', 'X'].includes(a)), false)
  }
  assert.deepEqual(section.surfaces[1].request, { requiredActions: { GET: ['V'], HEAD: ['V'] } })
  const source = text('lib/renovaciones/registry.ts')
  assert.doesNotMatch(source, /baselineIdentity\s*:|baselineDescriptor\s*:|stagingImport\s*:|confirmCommands\s*:|POST\s*:|PUT\s*:|PATCH\s*:|DELETE\s*:/)
})
test('schema DTO válido conserva contrato completo y no requiere datos inventados en nullable', () => {
  assert.deepEqual(parseRenovaciones(dto()), dto())
  const raw = dto(); raw.servicios[0].cantidad = null; raw.servicios[0].costeCentimos = null; raw.servicios[0].inicio = null
  assert.ok(parseRenovaciones(raw))
})
const invalidMutations: [string, (raw: any) => void][] = [
  ['version', x => { x.version = 'M5_V2' }], ['soloLectura false', x => { x.soloLectura = false }], ['soloLectura ausente', x => { delete x.soloLectura }],
  ['fecha imposible', x => { x.fecha = '2026-02-30' }], ['fecha sin formato', x => { x.fecha = '24/12/2026' }], ['generado inválido', x => { x.generado = 'no-date' }],
  ['servicio inicio imposible', x => { x.servicios[0].inicio = '2027-02-29' }], ['aviso fecha imposible', x => { x.avisos[0].fecha = '2027-13-01' }],
  ['cantidad cero', x => { x.servicios[0].cantidad = 0 }], ['cantidad negativa', x => { x.servicios[0].cantidad = -1 }], ['cantidad infinita', x => { x.servicios[0].cantidad = Infinity }],
  ['venta string', x => { x.servicios[0].ventaCentimos = '1000' }], ['venta decimal', x => { x.servicios[0].ventaCentimos = 1.5 }], ['coste NaN', x => { x.servicios[0].costeCentimos = NaN }],
  ['importe unsafe', x => { x.avisos[0].importeCentimos = Number.MAX_SAFE_INTEGER + 1 }], ['componente cantidad cero', x => { x.servicios[0].componentes[0].cantidad = 0 }], ['componente importe decimal', x => { x.servicios[0].componentes[0].importeCentimos = 1.1 }],
  ['periodicidad inválida', x => { x.servicios[0].periodicidad = 'SEMANAL' }], ['tipo aviso inválido', x => { x.avisos[0].tipo = 'EXPORT' }], ['estado inválido', x => { x.avisos[0].estado = 'OK' }],
  ['campo servicio obligatorio ausente', x => { delete x.servicios[0].producto }], ['campo aviso obligatorio ausente', x => { delete x.avisos[0].mensaje }], ['factura incompleta', x => { x.avisos[0].facturas = [{ id: 'f' }] }],
  ['cobertura no booleana', x => { x.cobertura.completa = 'true' }], ['notas tipo incorrecto', x => { x.cobertura.notas = [123] }], ['servicios no-array', x => { x.servicios = {} }],
  ['ID servicio duplicado', x => { x.servicios.push(structuredClone(x.servicios[0])) }], ['ID aviso duplicado', x => { x.avisos.push(structuredClone(x.avisos[0])) }], ['referencia huérfana', x => { x.avisos[0].servicioId = 'missing' }],
  ['días incoherentes', x => { x.avisos[0].dias = 9 }], ['ventana incoherente', x => { x.avisos[0].ventana = 'VENCIDO' }], ['periodo invertido', x => { x.avisos[0].periodoFin = '2026-12-31' }],
  ['FACTURADO sin cobertura', x => { x.cobertura.completa = false; x.avisos[0].estado = 'FACTURADO' }], ['SIN_FACTURAR sin cobertura', x => { x.cobertura.completa = false; x.avisos[0].estado = 'SIN_FACTURAR' }],
]
for (const [name, mutate] of invalidMutations) test(`schema rechaza ${name}`, () => { const raw = dto(); mutate(raw); assert.equal(parseRenovaciones(raw), null) })
for (const raw of [null, undefined, [], {}, 'json', 1]) test(`schema rechaza raíz inválida ${JSON.stringify(raw)}`, () => { assert.equal(parseRenovaciones(raw), null) })
test('schema admite días/ventanas coherentes y cobertura incompleta sólo en REVISAR', () => {
  for (const date of ['2026-12-01', '2026-12-24', '2027-01-23', '2027-02-22', '2027-04-01']) {
    const raw = dto(); raw.avisos[0].fecha = date; raw.avisos[0].dias = diasEntre(raw.fecha, date); raw.avisos[0].ventana = ventana(raw.avisos[0].dias)
    raw.cobertura.completa = false; raw.avisos[0].estado = 'REVISAR'
    assert.ok(parseRenovaciones(raw), date)
  }
})

test('schema rechaza generado ISO con día inexistente, no lo normaliza al mes siguiente', () => {
  const raw = dto(); raw.generado = '2026-02-30T12:00:00.000Z'
  assert.equal(parseRenovaciones(raw), null)
})
