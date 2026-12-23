import assert from 'node:assert/strict'
import test, { beforeEach, after } from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import * as guard from '../lib/area4/crm-isp-manda'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as requestPolicy from '../lib/area4/request-policy'
import * as staging from '../lib/area4/crm-staging-import'
import * as audit from '../lib/area4/audit'
import * as productionImport from '../lib/area4/crm-isp-production-import'
import * as productionBlock from '../lib/area4/crm-vinculos-production'
import * as productionGates from '../lib/area1-puertas-produccion'

// Sólo configuración ficticia: nunca se importa Prisma ni el servicio de negocio real.
const stage = {
  AREA4_OWNER_USER_ID: '3', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@127.0.0.1:9/io_staging_finanzas',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
  AREA1_ISP_MANDA_PRODUCCION: '0', AREA1_IMPORTACIONES_PRODUCCION: '0', AREA1_VINCULOS_BLOQUE_PRODUCCION: '0',
}
const production = {
  ...stage, VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', FINANCE_STAGING_SANDBOX: '0',
  DATABASE_URL: 'postgresql://postgres:synthetic-not-a-credential@yamanote.proxy.rlwy.net:34880/railway',
  AREA1_ISP_MANDA_PRODUCCION: '1',
}
const saved = { ...process.env }
function environment(change: Record<string, string | undefined> = {}) {
  for (const [key, value] of Object.entries({ ...stage, ...change })) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
let token: any, principal: any, entries: any[], readCount: number, confirmCount: number, owner: any
let liveReads: number, txCount: number, unexpectedIoCount: number, events: string[], requireAttempt: boolean
let dbReadFailure: boolean, auditFailure: boolean
const db = {
  usuarioAdmin: { findUnique: async ({ where }: any) => {
    liveReads++
    if (dbReadFailure) throw Error('DB_SYNTHETIC_FAILURE')
    return principal?.id === where.id ? principal : null
  } },
  $transaction: async (fn: any) => {
    txCount++
    return fn({ auditoriaPermisosArea4: { create: async ({ data }: any) => {
      if (auditFailure) throw Error('AUDIT_SYNTHETIC_FAILURE')
      entries.push(data); events.push('INTENTO'); return data
    } } })
  },
}
const hash = 'a'.repeat(64)
const body = JSON.stringify({ confirmacion: 'CONFIRMAR_ISP_MANDA', hashEsperado: hash })
const origin = 'https://staging.example.test'
const request = (path: string, method = 'GET', content?: string, custom: Record<string, string> = {}) => new NextRequest(`${origin}${path}`, {
  method, headers: { origin, 'sec-fetch-site': 'same-origin', ...(content ? { 'content-type': 'application/json' } : {}), ...custom }, ...(content ? { body: content } : {}),
})
const req = (method = 'GET', content?: string, suffix = '', custom: Record<string, string> = {}) => request(`${guard.ISP_MANDA_API}${suffix}`, method, content, custom)
function unexpectedIo(..._args: any[]): never { unexpectedIoCount++; throw Error('I/O_VECINO_NO_AUTORIZADO') }
function load(path: string, extra: Record<string, unknown> = {}, suffix = '') {
  const module = { exports: {} as any }
  const code = ts.transpileModule(readFileSync(path, 'utf8') + suffix, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(code, {
    module, exports: module.exports, process, console: { error() {} }, Request, Response, Headers, URL, TextDecoder, Buffer,
    fetch: unexpectedIo,
    require(name: string) {
      // Observational dependency only; all original IO and policy assertions remain unchanged.
      if (['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(name)) return { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} }

      if (name in extra) return extra[name]
      const map: Record<string, unknown> = {
        'next/server': { NextRequest, NextResponse }, '@/lib/prisma': { default: db },
        'next-auth/jwt': { getToken: async () => token },
        '@/lib/area4/section-registry': registry, './section-registry': registry,
        '@/lib/area4/policy': policy, './policy': policy, '@/lib/area4/request-policy': requestPolicy,
        '@/lib/area4/crm-isp-manda': guard, '@/lib/area4/crm-staging-import': staging, '@/lib/area4/audit': audit,
        '@/lib/area4/crm-isp-production-import': productionImport, '@/lib/area4/crm-vinculos-production': productionBlock,
        '@/lib/area1-puertas-produccion': productionGates,
        // Dependencias ajenas al boundary aislado: stubs explícitos, nunca un fallback permisivo.
        './lib/admin-render-surface': { adminRenderSurface: unexpectedIo },
        './lib/finanzas/conciliar-runtime': { conciliarRuntimeConfigured: unexpectedIo },
        './lib/high-risk-api-policy': { highRiskApiRequirement: unexpectedIo },
        './lib/altas/contrato-access': { hasAltaContractCapability: unexpectedIo },
        './lib/m365-legacy-policy': {
          isM365LegacyLocalActivity: unexpectedIo, m365LegacyLocalSandboxEnabled: unexpectedIo,
          m365LegacyMailRouteFromPath: unexpectedIo, m365LegacyPendingBody: unexpectedIo,
        },
      }
      if (name in map) return map[name]
      throw Error(`Dependencia inesperada: ${name}`)
    },
  })
  return module.exports
}
const boundary = load('proxy.js', {}, '\nmodule.exports.boundary = area4RegisteredAdminApiBoundary;').boundary
// Guard vivo real sobre sesión y fila persistida sintéticas; no se carga auth/Prisma reales.
const liveAdmin = load('lib/area4/live-admin.ts', {
  'next-auth': { getServerSession: async () => owner.session }, '@/lib/auth': { authOptions: {} },
})
class ErrorReglaIspManda extends Error { constructor(public codigo: string, public status = 409) { super(codigo) } }
const routes = load('app/api/admin/crm/isp/regla-isp-manda/route.ts', {
  '@/lib/area4/live-admin': liveAdmin,
  '@/lib/area1-isp-manda': {
    ErrorReglaIspManda,
    simularReglaIspManda: async (database: any) => {
      assert.equal(database, db); readCount++; events.push('GET_HANDLER')
      return { hash, acciones: [], decisiones: [], resumen: {}, avisos: [] }
    },
    confirmarReglaIspManda: async (database: any, input: any) => {
      assert.equal(database, db)
      if (requireAttempt) {
        assert.equal(entries.length, 1, 'El INTENTO debe existir antes del confirmador')
        assert.equal(entries[0].despues.fase, 'ANTES_DEL_HANDLER')
        assert.equal(entries[0].despues.resultado, 'INTENTO')
        assert.equal(input.actorId, 3)
        assert.equal(input.actor, 'synthetic@example.test')
      }
      confirmCount++; events.push('POST_HANDLER')
      if (input.hashEsperado !== hash) throw new ErrorReglaIspManda('HASH_DISTINTO')
      return { ok: true }
    },
  },
})
// Se cargan los handlers vecinos reales. Si su gate falla abierto, cualquier
// autorización, parser, proveedor o negocio invocado cuenta y hace fallar el test.
const noIoDependencies = {
  'next-auth': { getServerSession: unexpectedIo }, '@/lib/auth': { authOptions: {} },
  '@/lib/area4/live-admin': { requireArea4Owner: unexpectedIo },
  '@/lib/crm-isp-auth': { autorizarSuperadminIsp: unexpectedIo },
  '@/lib/crm-isp-import-core': { ErrorFicheroIsp: Error, leerFicheroIsp: unexpectedIo },
  '@/lib/crm-isp-import': {
    aplicarImportacion: unexpectedIo, obtenerBajas: unexpectedIo, planificarImportacion: unexpectedIo,
    ErrorVinculo: Error, resolverVinculoEnTx: unexpectedIo,
  },
  '@/lib/area1-import-recibo': {
    aplicarIspConRecibo: unexpectedIo, propietarioImportacion: unexpectedIo,
    ErrorAuditoriaImportacion: Error, ErrorImportacionNoAuditada: Error,
  },
  '@/lib/area1-m365': { bloqueoActuacion: unexpectedIo },
  '@/lib/area1-isp-bloque': { CONFIRMACION_BLOQUE: 'CONFIRMAR_BLOQUE', ErrorBloque: Error, confirmarBloque: unexpectedIo, simularBloque: unexpectedIo },
  '@/lib/area1-hubspot-historial': { ejecutarHistorialHubspot: unexpectedIo },
}
const importRoutes = load('app/api/admin/crm/isp/importar/route.ts', noIoDependencies)
const manualRoutes = load('app/api/admin/crm/isp/vinculos/route.ts', noIoDependencies)
const blockRoutes = load('app/api/admin/crm/isp/vinculos/bloque/route.ts', noIoDependencies)
const hubRoutes = load('app/api/admin/crm/hubspot/historial/route.ts', noIoDependencies)
class PageNotFound extends Error {}
const jsx = (type: any, props: any) => ({ type, props })
const page = load('app/admin/crm/isp/page.tsx', {
  'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'Link' },
  'next/navigation': { notFound: () => { throw new PageNotFound() } },
  '@heroicons/react/24/outline': { ArrowLeftIcon: 'ArrowLeftIcon' },
  '@/lib/middleware/auth': { requireAuth: async () => owner.session },
  '@/components/admin/CrmIspImportPanel': { default: 'CrmIspImportPanel' },
  '@/components/admin/CrmIspMandaPanel': { default: 'CrmIspMandaPanel' },
}).default
function renderedTypes(node: any): string[] {
  if (Array.isArray(node)) return node.flatMap(renderedTypes)
  if (!node || typeof node !== 'object') return []
  return [node.type, ...renderedTypes(node.props?.children)]
}
function renderedNode(node: any, type: string): any {
  if (Array.isArray(node)) return node.map(child => renderedNode(child, type)).find(Boolean)
  if (!node || typeof node !== 'object') return undefined
  return node.type === type ? node : renderedNode(node.props?.children, type)
}
beforeEach(() => {
  environment(); token = { id: '3', userType: 'admin' }; principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }
  entries = []; readCount = confirmCount = liveReads = txCount = unexpectedIoCount = 0; events = []
  requireAttempt = dbReadFailure = auditFailure = false
  owner = { ok: true, principal, session: { user: { id: '3', email: 'synthetic@example.test', userType: 'admin' } } }
})
after(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
  Object.assign(process.env, saved)
})

// Los once tests originales se conservan, incluido el cierre por defecto de Production.
test('registro V/C nuevo y pendiente, nunca baseline', () => {
  const m = registry.area4RegisteredSurface(guard.ISP_MANDA_API, 'api')!
  assert.equal(m.baseline, false); assert.equal(m.section.key, 'crm-isp'); assert.deepEqual(m.surface.actions, ['V', 'C'])
  assert.ok(requestPolicy.area4RequestCapabilities({ path: guard.ISP_MANDA_API, method: 'POST' }).includes('confirmar'))
})
test('staging aislado intacto; Production cerrada por defecto y readonly domina staging', () => {
  assert.equal(guard.ispMandaStagingEnabled(stage), true); assert.equal(guard.ispMandaEnabled(stage), true)
  for (const changes of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' }, { DATABASE_URL: 'postgresql://postgres@127.0.0.1:9/railway' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { IO_PRODUCTION_READ_ONLY: '1' }]) assert.equal(guard.ispMandaStagingEnabled({ ...stage, ...changes }), false)
})
test('GET nativo sin Origin permitido sólo con HTTPS y same-origin', () => {
  const r = req(); r.headers.delete('origin'); assert.equal(guard.ispMandaOriginAllowed(r), true)
  r.headers.delete('sec-fetch-site'); assert.equal(guard.ispMandaOriginAllowed(r), false)
  assert.equal(guard.ispMandaOriginAllowed(req('POST', body, '', { origin: 'https://other.example.test' })), false)
})
test('rutas exactas, no query, hash, NextAction ni métodos vecinos', () => {
  for (const suffix of ['?x=1', '#x', '/']) assert.equal(guard.ispMandaSurface(req('GET', undefined, suffix)), false)
  assert.equal(guard.ispMandaSurface(req('GET', undefined, '', { 'next-action': 'x' })), false)
  assert.equal(guard.ispMandaSurface(req('HEAD')), false)
})
test('JSON cerrado acepta ambas ordenaciones sin consumir original', async () => {
  for (const text of [body, JSON.stringify({ hashEsperado: hash, confirmacion: 'CONFIRMAR_ISP_MANDA' })]) {
    const r = req('POST', text); assert.equal((await guard.readIspMandaCommand(r)).body?.hashEsperado, hash)
    assert.equal(r.bodyUsed, false); assert.equal(await r.text(), text)
  }
})
test('JSON rechaza duplicados, selectores, escapes, errores UTF8 y límites', async () => {
  for (const text of ['{}', '[]', body.replace('CONFIRMAR_ISP_MANDA', 'CONFIRMAR_BLOQUE'), body.replace(/}$/, ',"id":"x"}'), body.replace(/}$/, ',"hashEsperado":"' + hash + '"}'), body.replace('confirmacion', 'confirm\\u0061cion')]) assert.equal((await guard.readIspMandaCommand(req('POST', text))).errorStatus, 400)
  assert.equal((await guard.readIspMandaCommand(req('POST', body, '', { 'content-type': 'text/plain' }))).errorStatus, 415)
  assert.equal((await guard.readIspMandaCommand(req('POST', ' '.repeat(16385)))).errorStatus, 413)
  const invalid = new Request(origin, { method: 'POST', body: new Uint8Array([255]), headers: { 'content-type': 'application/json' } })
  assert.equal((await guard.readIspMandaCommand(invalid)).errorStatus, 400)
})
test('frontera real: GET owner continúa sin escribir; POST exige C y conserva cuerpo', async () => {
  assert.equal(await boundary(req()), null); assert.equal(entries.length, 0)
  const r = req('POST', body); assert.equal(await boundary(r), null); assert.equal(entries.length, 1)
  assert.equal(entries[0].despues.resultado, 'INTENTO'); assert.equal(await r.text(), body)
})
test('frontera real: todos los roles ajenos, inactivo y actuación incluso falsy bloqueados', async () => {
  for (const rol of ['GERENTE', 'CONTABILIDAD', 'COMERCIAL', 'EMPLEADO', 'DRAxton']) { principal.rol = rol; assert.equal((await boundary(req())).status, 403) }
  principal.rol = 'SUPER_ADMIN'; principal.activo = false; assert.equal((await boundary(req())).status, 401); principal.activo = true
  for (const acting of [false, 0, '', {}]) { token.impersonation = acting; assert.equal((await boundary(req())).status, 403) }
  assert.equal(entries.length, 0)
})
test('frontera real: Production cerrada por defecto incluso con flags existentes', async () => {
  environment({ ...production, AREA1_ISP_MANDA_PRODUCCION: '0', AREA1_IMPORTACIONES_PRODUCCION: '1', AREA1_VINCULOS_BLOQUE_PRODUCCION: '1' })
  for (const method of ['GET', 'POST']) assert.equal((await boundary(req(method, method === 'POST' ? body : undefined))).status, 404)
  assert.equal(entries.length, 0)
})
test('ruta real: Production cerrada por defecto sin I/O; GET staging devuelve plan no-store', async () => {
  environment({ VERCEL_ENV: 'production' }); assert.equal((await routes.GET(req())).status, 404)
  assert.equal((await routes.POST(req('POST', body))).status, 404); assert.equal(readCount + confirmCount, 0)
  environment(); const response = await routes.GET(req()); assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /private.*no-store/); assert.equal((await response.json()).plan.hash, hash)
})
test('ruta real: body incorrecto y actuación explícita no ejecutan confirmador; hash cambiante 409', async () => {
  owner.session.impersonation = false; assert.equal((await routes.POST(req('POST', body))).status, 403)
  delete owner.session.impersonation; assert.equal((await routes.POST(req('POST', '{}'))).status, 400); assert.equal(confirmCount, 0)
  const response = await routes.POST(req('POST', body.replace(hash, 'b'.repeat(64)))); assert.equal(response.status, 409)
  assert.equal((await response.json()).codigo, 'HASH_DISTINTO')
})

test('Production: DSN ficticia exacta y nueva bandera abren sólo ISP manda con legacy flags 0', () => {
  environment(production)
  assert.equal(process.env.AREA1_IMPORTACIONES_PRODUCCION, '0'); assert.equal(process.env.AREA1_VINCULOS_BLOQUE_PRODUCCION, '0')
  assert.equal(guard.ispMandaStagingEnabled(production), false); assert.equal(guard.ispMandaProductionEnabled(production), true)
  assert.equal(guard.ispMandaEnabled(production), true)
  assert.equal(productionImport.area4IspProductionImportEnabled(production), false)
  assert.equal(productionBlock.area4VinculosBloqueProductionEnabled(production), false)
  assert.equal(productionGates.importacionesCrmCerradas(production), true)
})
test('Production GET: propietario vivo sin actuación, lectura de handler y cero escrituras', async () => {
  environment(production)
  const r = req(); r.headers.delete('origin')
  assert.equal(await boundary(r), null); assert.equal(liveReads, 1)
  assert.equal(txCount, 0); assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0)
  const response = await routes.GET(r); assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /private.*no-store/)
  assert.equal((await response.json()).plan.hash, hash); assert.equal(readCount, 1); assert.equal(confirmCount, 0)
  assert.equal(txCount, 0); assert.equal(entries.length, 0); assert.deepEqual(events, ['GET_HANDLER'])
})
test('Production POST: V/C, INTENTO durable ANTES_DEL_HANDLER y cuerpo intacto', async () => {
  environment(production); requireAttempt = true
  assert.deepEqual(registry.area4RegisteredSurface(guard.ISP_MANDA_API, 'api')!.surface.request!.requiredActions!.POST, ['V', 'C'])
  // El policy común añade E a todo POST; se conserva esa exigencia, no se relaja.
  assert.deepEqual(requestPolicy.area4RequestCapabilities({ path: guard.ISP_MANDA_API, method: 'POST' }), ['lectura', 'escritura', 'confirmar'])
  const r = req('POST', body); assert.equal(await boundary(r), null)
  assert.equal(r.bodyUsed, false); assert.equal(await r.clone().text(), body)
  assert.equal(liveReads, 1); assert.equal(txCount, 1); assert.equal(confirmCount, 0); assert.equal(entries.length, 1)
  assert.equal(entries[0].actorId, 3); assert.equal(entries[0].operacion, 'CONFIRMACION_SOLICITADA')
  assert.equal(entries[0].origen, guard.ISP_MANDA_API)
  assert.deepEqual({ ...entries[0].despues }, { fase: 'ANTES_DEL_HANDLER', resultado: 'INTENTO', metodo: 'POST', capacidad: 'confirmar' })
  const response = await routes.POST(r); assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /private.*no-store/); assert.equal((await response.json()).resultado.ok, true)
  assert.equal(liveReads, 2); assert.equal(confirmCount, 1); assert.equal(readCount, 0)
  assert.deepEqual(events, ['INTENTO', 'POST_HANDLER']); assert.equal(unexpectedIoCount, 0)
})
const closedProductionCases: [string, Record<string, string | undefined>][] = [
  ['bandera ausente', { AREA1_ISP_MANDA_PRODUCCION: undefined }],
  ['bandera 0', { AREA1_ISP_MANDA_PRODUCCION: '0' }],
  ['bandera espacio inicial', { AREA1_ISP_MANDA_PRODUCCION: ' 1' }],
  ['bandera salto final', { AREA1_ISP_MANDA_PRODUCCION: '1\n' }],
  ['bandera salto inicial', { AREA1_ISP_MANDA_PRODUCCION: '\n1' }],
  ['runtime preview', { VERCEL_ENV: 'preview' }],
  ['DSN host incorrecto', { DATABASE_URL: production.DATABASE_URL.replace('yamanote.proxy.rlwy.net', 'other.example.test') }],
  ['DSN puerto incorrecto', { DATABASE_URL: production.DATABASE_URL.replace(':34880/', ':34881/') }],
  ['DSN usuario incorrecto', { DATABASE_URL: production.DATABASE_URL.replace('//postgres:', '//readonly:') }],
  ['DSN base incorrecta', { DATABASE_URL: production.DATABASE_URL.replace('/railway', '/otra') }],
  ['DSN sandbox', { DATABASE_URL: stage.DATABASE_URL }],
  ['sandbox 1 con DSN exacta', { FINANCE_STAGING_SANDBOX: '1' }],
  ['FINANCE_DEPLOYMENT_READ_ONLY 1', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
  ['IO_PRODUCTION_READ_ONLY 1', { IO_PRODUCTION_READ_ONLY: '1' }],
  ['ambos readonly 1', { FINANCE_DEPLOYMENT_READ_ONLY: '1', IO_PRODUCTION_READ_ONLY: '1' }],
]
for (const [label, change] of closedProductionCases) test(`Production cerrada: ${label}, GET/POST antes de negocio`, async () => {
  environment({ ...production, ...change })
  assert.equal(guard.ispMandaProductionEnabled(process.env), false); assert.equal(guard.ispMandaEnabled(process.env), false)
  for (const method of ['GET', 'POST']) {
    assert.equal((await boundary(req(method, method === 'POST' ? body : undefined))).status, 404)
    assert.equal((await routes[method](req(method, method === 'POST' ? body : undefined))).status, 404)
  }
  if (process.env.VERCEL_ENV === 'production') {
    await assert.rejects(page(), PageNotFound)
    if (process.env.AREA1_ISP_MANDA_PRODUCCION === '1') assert.equal((await boundary(request('/admin/crm/isp'))).status, 404)
  }
  assert.equal(entries.length, 0); assert.equal(txCount, 0); assert.equal(readCount + confirmCount, 0); assert.equal(unexpectedIoCount, 0)
})
for (const rol of ['GERENTE', 'CONTABILIDAD', 'COMERCIAL', 'EMPLEADO', 'DRAxton']) test(`Production: rol persistido ${rol} bloqueado aunque JWT diga SUPER_ADMIN`, async () => {
  environment(production); principal.rol = rol; token.role = 'SUPER_ADMIN'; owner.session.user.role = 'SUPER_ADMIN'
  for (const method of ['GET', 'POST']) assert.equal((await boundary(req(method, method === 'POST' ? body : undefined))).status, 403)
  assert.equal((await routes.POST(req('POST', body))).status, 403)
  assert.equal((await boundary(request('/admin/crm/isp'))).status, 403); await assert.rejects(page(), PageNotFound)
  assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0); assert.equal(txCount, 0)
})
test('Production: SUPER_ADMIN con owner ID distinto no hereda privilegio', async () => {
  environment(production); principal.id = 4; token.id = '4'; owner.session.user.id = '4'
  for (const path of [guard.ISP_MANDA_API, '/admin/crm/isp']) assert.equal((await boundary(request(path))).status, 403)
  assert.equal((await boundary(req('POST', body))).status, 403); assert.equal((await routes.POST(req('POST', body))).status, 403)
  await assert.rejects(page(), PageNotFound); assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0)
})
test('Production: owner inactivo o eliminado se rechaza mediante lectura viva', async () => {
  environment(production)
  for (const state of [false, null]) {
    if (state === false) principal.activo = false
    else principal = null
    for (const method of ['GET', 'POST']) assert.equal((await boundary(req(method, method === 'POST' ? body : undefined))).status, 401)
    assert.equal((await routes.POST(req('POST', body))).status, 401); await assert.rejects(page(), PageNotFound)
  }
  assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0)
})
for (const acting of [false, 0, '', {}]) test(`Production: actuación explícita ${JSON.stringify(acting)} bloquea API, POST y página`, async () => {
  environment(production); token.impersonation = acting; owner.session.impersonation = acting
  for (const method of ['GET', 'POST']) assert.equal((await boundary(req(method, method === 'POST' ? body : undefined))).status, 403)
  assert.equal((await boundary(request('/admin/crm/isp'))).status, 403)
  assert.equal((await routes.POST(req('POST', body))).status, 403); await assert.rejects(page(), PageNotFound)
  assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0); assert.equal(txCount, 0)
})
for (const [label, custom] of [
  ['Origin cross-site', { origin: 'https://other.example.test', 'sec-fetch-site': 'cross-site' }],
  ['Origin vecino same-site', { origin: 'https://sibling.staging.example.test', 'sec-fetch-site': 'same-site' }],
  ['Origin ajeno con same-origin falsificado', { origin: 'https://other.example.test', 'sec-fetch-site': 'same-origin' }],
  ['Origin exacto pero Sec-Fetch-Site same-site', { origin, 'sec-fetch-site': 'same-site' }],
] as const) test(`Production: ${label} no llega al handler`, async () => {
  environment(production)
  for (const method of ['GET', 'POST']) {
    const r = req(method, method === 'POST' ? body : undefined, '', custom)
    assert.equal(guard.ispMandaOriginAllowed(r), false)
    const denied = await boundary(r); assert.equal(denied.status, 403); assert.equal((await denied.json()).codigo, 'ORIGIN_NOT_ALLOWED')
    assert.equal((await routes[method](r)).status, 403)
  }
  assert.equal(entries.length, 0); assert.equal(txCount, 0); assert.equal(readCount + confirmCount, 0)
})
test('Production: POST sin Origin y GET sin Sec-Fetch-Site nunca se autorizan', async () => {
  environment(production)
  const post = req('POST', body); post.headers.delete('origin')
  const get = req(); get.headers.delete('sec-fetch-site')
  for (const r of [post, get]) {
    assert.equal((await boundary(r)).status, 403); assert.equal((await routes[r.method](r)).status, 403)
  }
  assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0)
})
test('Production: página exacta GET/HEAD abre sólo panel ISP manda, carga permanece oculta', async () => {
  environment(production)
  for (const method of ['GET', 'HEAD']) {
    const r = request('/admin/crm/isp', method); r.headers.delete('origin')
    assert.equal(guard.ispMandaPageSurface(r), true); assert.equal(await boundary(r), null)
  }
  const readsBeforePage = liveReads
  const tree = await page(); const types = renderedTypes(tree)
  assert.ok(types.includes('CrmIspMandaPanel')); assert.ok(!types.includes('CrmIspImportPanel'))
  assert.equal(renderedNode(tree, 'CrmIspMandaPanel').props.entorno, 'producción')
  assert.equal(liveReads - readsBeforePage, 1); assert.equal(unexpectedIoCount, 0)
  assert.equal(txCount, 0); assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0)
})
test('Production: página rechaza query, hash, NextAction, PUT, POST y barra final', async () => {
  environment(production)
  for (const r of [request('/admin/crm/isp?x=1'), request('/admin/crm/isp#x'), request('/admin/crm/isp', 'GET', undefined, { 'next-action': 'x' }), request('/admin/crm/isp', 'PUT'), request('/admin/crm/isp', 'POST')]) {
    assert.equal(guard.ispMandaPageSurface(r), false); assert.equal((await boundary(r)).status, 404)
  }
  assert.equal(guard.ispMandaPageSurface(request('/admin/crm/isp/')), false)
  assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0)
})
test('Production: API rechaza query, hash, NextAction, PUT y barra final antes de handler', async () => {
  environment(production)
  for (const r of [req('GET', undefined, '?x=1'), req('GET', undefined, '#x'), req('GET', undefined, '', { 'next-action': 'x' }), req('PUT')]) {
    assert.equal(guard.ispMandaSurface(r), false); assert.equal((await boundary(r)).status, 404)
    assert.equal((await routes.GET(r)).status, 404); assert.equal((await routes.POST(r)).status, 404)
  }
  assert.equal(guard.ispMandaSurface(req('GET', undefined, '/')), false)
  assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0)
})
test('Production: nueva bandera no abre importar, manual, bloque ni HubSpot (proxy y handlers reales)', async () => {
  environment(production)
  const neighbors: [string, string, any, string | undefined, number, number][] = [
    ['/api/admin/crm/isp/importar', 'POST', importRoutes, undefined, 403, 404],
    // Main conserva su cierre TANDA 3c: con importaciones=0 responde 404 antes de cualquier excepción staging.
    ['/api/admin/crm/isp/vinculos', 'POST', manualRoutes, JSON.stringify({ accion: 'CONFIRMAR', ids: ['synthetic'] }), 404, 404],
    ['/api/admin/crm/isp/vinculos/bloque', 'GET', blockRoutes, undefined, 403, 404],
    ['/api/admin/crm/isp/vinculos/bloque', 'POST', blockRoutes, body.replace('CONFIRMAR_ISP_MANDA', 'CONFIRMAR_BLOQUE'), 403, 404],
    ['/api/admin/crm/hubspot/historial', 'GET', hubRoutes, undefined, 404, 404],
    ['/api/admin/crm/hubspot/historial', 'POST', hubRoutes, '{"confirmar":true}', 403, 404],
  ]
  for (const [path, method, handlers, content, proxyStatus, routeStatus] of neighbors) {
    // FormData real sintético para el importador: el cierre no depende de un body inválido.
    let r = request(path, method, content)
    if (path.endsWith('/importar')) {
      const form = new FormData(); form.set('fichero', new Blob(['synthetic-xlsx']), 'synthetic.xlsx')
      form.set('modo', 'simular'); form.set('consultarBrevo', '0')
      r = new NextRequest(`${origin}${path}`, { method, headers: { origin, 'sec-fetch-site': 'same-origin' }, body: form })
    }
    assert.equal((await boundary(r)).status, proxyStatus, `Proxy ${method} ${path}`)
    assert.equal((await handlers[method](r)).status, routeStatus, `Handler ${method} ${path}`)
    assert.equal(r.bodyUsed, false, `El cierre no consume el body ${path}`)
  }
  assert.equal((await boundary(request('/admin/crm/isp/vinculos-bloque'))).status, 403)
  assert.equal(unexpectedIoCount, 0); assert.equal(entries.length, 0); assert.equal(txCount, 0); assert.equal(readCount + confirmCount, 0)
})
test('Production: errores de DB viva y auditoría sintéticas fallan cerrados antes de confirmar', async () => {
  environment(production); dbReadFailure = true
  assert.equal((await boundary(req())).status, 503); assert.equal((await routes.POST(req('POST', body))).status, 500)
  dbReadFailure = false; auditFailure = true
  assert.equal((await boundary(req('POST', body))).status, 503)
  assert.equal(entries.length, 0); assert.equal(readCount + confirmCount, 0); assert.equal(unexpectedIoCount, 0)
})
