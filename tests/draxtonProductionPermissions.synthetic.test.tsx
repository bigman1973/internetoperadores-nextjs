import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SessionProvider } from 'next-auth/react'
import { NextRequest, NextResponse } from 'next/server'
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import { DraxtonPageScopeProvider } from '../components/admin/DraxtonPageScope'
import EmpleadoPage from '../app/empleado/page'
import EmpleadoSidebar from '../components/empleado/EmpleadoSidebar'
import EmpleadoGastosPage from '../app/empleado/gastos/page'
import {
  DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_GRANTS, DRAXTON_PAGE_SURFACES, DRAXTON_OWN_PAGES,
  DRAXTON_PRODUCTION_BINDING_HASH, draxtonExactAcl, draxtonApiCapability,
  draxtonActingReadAllows, hasDraxtonPageMarker, draxtonPageAllows,
} from '../lib/area4/draxton-page-contract'
import {
  draxtonIdentityHash, draxtonBindingHash, draxtonBindingValid, draxtonParseReceipt,
  readDraxtonPageScope, type DraxtonPageScope,
} from '../lib/area4/draxton-page-server'
import * as Contract from '../lib/area4/draxton-page-contract'

// Synthetic records only; no SQL, PrismaClient construction, private files, OAuth,
// browser or live-person assertions. Service tests inject session/scope reads at
// the IO boundary; core predicates and invalid-marker readers are tested separately.
const requireLocal = createRequire(import.meta.url)
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const id = '00000000-0000-4000-8000-000000000001'
const origin = 'https://www.internetoperadores.com'
const scope: DraxtonPageScope = { userId: 41, valid: true, email: 'synthetic@example.invalid', revision: 'a'.repeat(64), grants: DRAXTON_PAGE_GRANTS }
const session = { expires: '2099-01-01T00:00:00Z', user: { id: '41', name: 'Cuenta sintética', email: 'stale@example.invalid', userType: 'admin', role: 'VISOR' } }
const request = (path: string, method = 'GET', body?: unknown) => new NextRequest(origin + path, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})
function load(path: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {}
  const output = ts.transpileModule(source(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  // Use Node's real realm: object-rest must share the JSON request prototype.
  // Keep exactly the same IO resolver and isolated process.env; no fixture changes.
  runInThisContext(`(function(exports, require, process) {\n${output}\n})`, { filename: path })(exports, (name: string) => {
    if (name in modules) return modules[name]
    if (['node:crypto', 'next/server', '@prisma/client'].includes(name)) return requireLocal(name)
    throw new Error(`Unexpected test dependency: ${name}`)
  }, { env: {} })
  return exports
}
function serviceRig(options: { scopes?: Array<DraxtonPageScope | null>; acting?: boolean; failAuthAt?: number } = {}) {
  const events: string[] = []
  let scopeReads = 0, authReads = 0, inTx = false, transactions = 0, writes = 0, bodyReads = 0
  const live = () => {
    scopeReads++
    events.push(inTx ? 'scope:tx' : 'scope:outside')
    return options.scopes?.[Math.min(scopeReads - 1, options.scopes.length - 1)] ?? (options.scopes ? null : scope)
  }
  const auth = async () => {
    authReads++
    events.push(inTx ? 'auth:tx' : 'auth:outside')
    if (authReads === options.failAuthAt) return { ok: false, response: NextResponse.json({ error: 'Denied' }, { status: 403 }) }
    return { ok: true, scope, session: options.acting ? { ...session, impersonation: { sessionId: 'synthetic' } } : session }
  }
  const selected = (row: Record<string, any>, select: Record<string, any>): Record<string, any> => Object.fromEntries(Object.entries(select).filter(([, value]) => value).map(([key, value]) => [key, value === true ? row[key] : Array.isArray(row[key]) ? row[key].map((child: any) => selected(child, value.select)) : selected(row[key], value.select)]))
  const ownRow = { id: 101, tipo: 'mejora', seccion: 'portal_empleado', titulo: 'Prueba', descripcion: 'Sintética', captura: null, estado: 'pendiente', prioridad: 'media', createdAt: new Date('2026-12-21'), updatedAt: new Date('2026-12-21'), fechaResolucion: null, feedbackSatisfecho: null, fechaFeedback: null, fechaCierre: null, usuarioEmail: scope.email, notasAdmin: 'DO_NOT_RETURN', resueltaPor: 'DO_NOT_RETURN', mensajes: [] }
  let owned = true, pending = true, ambiguous = false
  let ownLookups = 0, ownLookupHook: ((count: number) => void) | undefined
  const business = (kind: string) => { assert.ok(inTx, `Reader/effect outside transaction: ${kind}`); events.push(kind) }
  const checkOwnWhere = (args: any) => { assert.equal(args.where.usuarioEmail.equals, scope.email); assert.equal(args.where.usuarioEmail.mode, 'insensitive') }
  const db: any = {
    actualizacionPlanificada: {
      findMany: async (args: any) => { business('planning:read'); assert.equal(args.select.ejecuciones, undefined); return [] },
      create: async (args: any) => { business('planning:write'); writes++; assert.equal(args.data.horasDedicadas, undefined); return { id, ...args.data } },
      findUnique: async () => { business('planning:lookup'); return { id } },
      update: async (args: any) => { business('planning:write'); writes++; return { id, ...args.data } },
    },
    actualizacionEjecucion: new Proxy({}, { get() { throw new Error('Execution model must never be read') } }),
    empleado: { findMany: async (args: any) => { business('employee:self'); assert.deepEqual(JSON.parse(JSON.stringify(args.select)), { id: true, email: true, estado: true }); assert.equal(args.where.email.equals, scope.email); return ambiguous ? [{ id, email: scope.email, estado: 'ACTIVO' }, { id: 'second', email: scope.email, estado: 'ACTIVO' }] : [{ id, email: scope.email, estado: 'ACTIVO' }] } },
    gasto: {
      findMany: async (args: any) => { business('gastos:self'); assert.equal(args.where.empleadoId.equals, scope.email); assert.equal(args.select.oneDriveItemId, undefined); assert.equal(args.select.datosOcrRaw, undefined); return [] },
      count: async (args: any) => { business('gastos:count'); assert.equal(args.where.empleadoId.equals, scope.email); return 0 },
      create: async () => { writes++; throw new Error('Gastos E0') },
    },
    peticionInterna: {
      findMany: async (args: any) => { business('own:list'); checkOwnWhere(args); return [selected(ownRow, args.select)] },
      findFirst: async (args: any) => { business('own:lookup'); checkOwnWhere(args); ownLookupHook?.(++ownLookups); return owned && (!args.where.estado || args.where.estado === (pending ? 'pendiente' : 'resuelta')) && (!args.where.tipo || args.where.tipo === ownRow.tipo) && (!args.where.seccion || args.where.seccion === ownRow.seccion) ? selected({ ...ownRow, estado: pending ? 'pendiente' : 'resuelta' }, args.select) : null },
      create: async (args: any) => { business('own:create'); assert.equal(args.data.usuarioEmail, scope.email); writes++; return selected({ ...ownRow, ...args.data }, args.select) },
      updateMany: async (args: any) => { business('own:update'); checkOwnWhere(args); assert.equal(args.where.estado, 'pendiente'); assert.equal(args.data.id, undefined); assert.equal(args.data.tipo, undefined); assert.equal(args.data.seccion, undefined); writes++; return { count: owned && pending ? 1 : 0 } },
      deleteMany: async (args: any) => { business('own:delete'); checkOwnWhere(args); assert.equal(args.where.estado, 'pendiente'); writes++; return { count: owned && pending ? 1 : 0 } },
    },
    peticionMensaje: { create: async (args: any) => { business('own:comment'); assert.equal(args.data.autorEmail, scope.email); writes++; return { id: 1 } } },
    $transaction: async (fn: (tx: any) => Promise<unknown>, opts: any) => {
      assert.deepEqual(JSON.parse(JSON.stringify(opts)), { isolationLevel: 'Serializable' }); transactions++; inTx = true
      try { return await fn(db) } finally { inTx = false }
    },
  }
  const op = load('lib/area4/draxton-operational.ts', {
    './draxton-page-server': { authorizeDraxtonOperationalRequest: auth, readDraxtonPageScope: async () => live(), draxtonScopeCapability: (s: DraxtonPageScope, code: string, cap: 'lectura' | 'escritura') => s.valid && s.grants.some(g => g.codigo === code && g.lectura && g[cap]) },
    './draxton-page-contract': { ...Contract, draxtonProductionEnvironment: () => true },
    'next-auth': { getServerSession: async () => options.acting ? { ...session, impersonation: { sessionId: 'synthetic' } } : session },
    '@/lib/auth': { authOptions: {} },
  })
  const route = (path: string) => load(path, {
    '@/lib/area4/draxton-operational': op, '@/lib/prisma': { default: db, prisma: db, __esModule: true },
    'next-auth': { getServerSession: async () => { throw new Error('MAIN session reader reached') } }, '@/lib/auth': { authOptions: {} },
    '@/lib/peticiones-flujo': { normalizarEmail: (v: string) => v.toLowerCase() }, '@/lib/empleado-impersonation': {},
    '@/lib/finanzas/onedrive-tickets': { uploadTicketToOneDrive: async () => { throw new Error('Forbidden upload') } },
    '@/lib/area4/live-admin': {}, '@/lib/area4/section-registry': {}, '@/lib/draxton-actualizaciones-privacy': {},
    '@/lib/api-admin-area-read': {}, '@/lib/draxton-guardias-validation': {},
  })
  return { op, db, route, events, counts: () => ({ transactions, writes, scopeReads, bodyReads }), ownership: (value: boolean) => { owned = value }, pending: (value: boolean) => { pending = value }, ambiguous: () => { ambiguous = true }, metadata: (tipo: string, seccion: string) => { ownRow.tipo = tipo; ownRow.seccion = seccion }, onOwnLookup: (hook: (count: number) => void) => { ownLookupHook = hook } }
}

test('Production binding is canonical, exact-two, owner-bound and not synthetic IDs as authority', () => {
  const binding = { ownerId: 31, targets: [{ id: 41, identityHash: draxtonIdentityHash('Prueba Uno', 'one@example.invalid') }, { id: 42, identityHash: draxtonIdentityHash('Prueba Dos', 'two@example.invalid') }] }
  const expected = draxtonBindingHash(binding)
  assert.equal(draxtonBindingHash({ ...binding, targets: [...binding.targets].reverse() }), expected)
  assert.equal(draxtonBindingValid(binding, 31, expected), true)
  assert.equal(draxtonBindingValid(binding, 32, expected), false)
  assert.equal(draxtonBindingValid(binding, 31), false, 'runtime approved digest is not replaceable by fixture IDs')
  assert.notEqual(expected, DRAXTON_PRODUCTION_BINDING_HASH)
  assert.equal(draxtonBindingValid({ ...binding, targets: [binding.targets[0], binding.targets[0]] }, 31, expected), false)
  assert.equal(draxtonBindingValid({ ...binding, targets: [...binding.targets, { id: 43, identityHash: 'a'.repeat(64) }] }, 31, expected), false)
  assert.equal(draxtonIdentityHash('  PRUÉBA ', 'A@EXAMPLE.INVALID'), draxtonIdentityHash('prueba', 'a@example.invalid'))
  assert.equal(draxtonParseReceipt({ schema: 'area4.production.draxton-pages.receipt.v1', binding, bindingHash: expected }, 31), null)
})

test('Identifiable invalid marker/removed marker with receipt never returns null, including Own', async () => {
  for (const marker of [DRAXTON_PAGE_PROFILE, 'area4:production:draxton-pages:unknown', null]) {
    const db: any = { usuarioAdmin: { findUnique: async () => ({ id: 41, perfilAsignado: marker, email: scope.email }) }, auditoriaPermisosArea4: {
      findFirst: async () => marker === null ? { despues: { invalid: true } } : null,
      findMany: async ({ take, skip }: any) => (marker === null ? [{ id: 'removed-marker-bad', actorId: 31, objetivoUsuarioId: 41,
        operacion: 'PERMISO_CAMBIO', origen: 'area4/production/draxton-pages/v1', antes: null, despues: { invalid: true }, createdAt: new Date('2026-12-21') }] : []).slice(skip, skip + take),
    } }
    const result = await readDraxtonPageScope(db, 41)
    assert.notEqual(result, null); assert.equal(result?.valid, false)
  }
  const noScope: any = { usuarioAdmin: { findUnique: async () => ({ id: 41, perfilAsignado: null }) }, auditoriaPermisosArea4: { findFirst: async () => null, findMany: async () => [] } }
  assert.equal(await readDraxtonPageScope(noScope, 41), null)
  assert.equal(hasDraxtonPageMarker('area4:draxton-pages:v1'), true)
})

test('Sparse six positives, no parent grant, no method promotion or acting writes', () => {
  assert.equal(draxtonExactAcl(DRAXTON_PAGE_GRANTS), true)
  assert.equal(draxtonExactAcl([...DRAXTON_PAGE_GRANTS, { codigo: 'synthetic.extra', lectura: false, escritura: false, confirmar: false, exportar: false }]), true)
  assert.equal(draxtonExactAcl([...DRAXTON_PAGE_GRANTS, { ...DRAXTON_PAGE_GRANTS[0] }]), false)
  assert.equal(draxtonExactAcl([...DRAXTON_PAGE_GRANTS, { codigo: 'admin', lectura: true, escritura: false, confirmar: false, exportar: false }]), false)
  for (const surface of DRAXTON_PAGE_SURFACES) {
    assert.ok(draxtonApiCapability(surface.api, 'GET'))
    for (const method of ['PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal(draxtonApiCapability(surface.api, method), null)
    assert.equal(Boolean(draxtonApiCapability(surface.api, 'POST')), surface.editable)
    assert.equal(draxtonActingReadAllows(surface.api, 'POST', new URLSearchParams()), false)
    assert.equal(draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams('anio=2026')), false)
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal(draxtonApiCapability('/api/empleado/gastos', method), null)
  assert.equal(draxtonApiCapability('/api/peticiones', 'PATCH'), null)
  for (const path of ['/admin', '/admin/clientes', '/empleado/nominas', '/empleado/imputaciones', '/empleado/gastos/aprobar', '/empleado/mis-gastos']) assert.equal(draxtonPageAllows(path), false)
})

test('Positive deep selectors/projections never spread payroll, tariffs or execution objects', async () => {
  const rig = serviceRig(), op = rig.op
  for (const select of [op.guardiaConfigOperationalSelect, op.guardiaAsignacionOperationalSelect, op.guardiaIncidenciaOperationalSelect, op.actualizacionPlanOperationalSelect, op.personalOperationalSelect, op.organigramaOperationalSelect])
    assert.doesNotMatch(JSON.stringify(select), /coste|importe|tarifa|nomina|horasDedicadas|imputacion|modalidadContrato/i)
  const dto = op.projectDraxtonPersonal({ id, contratoDraxtonId: id, empleadoId: id, empleado: { id, nombreCompleto: 'Prueba', nominas: ['DO_NOT_RETURN'], costeHoraActual: 99 }, contratoDraxton: { id, titulo: 'Prueba', tipo: 'Prueba', importeMensual: 999, modalidadContrato: 'DO_NOT_RETURN' }, tareas: [{ id, descripcion: 'Prueba', coste: 99 }], salario: 99 })
  assert.doesNotMatch(JSON.stringify(dto), /DO_NOT_RETURN|coste|importe|salario|nomina|modalidad/i)
  const response = await rig.route('app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts').GET(request(DRAXTON_PAGE_SURFACES[0].api))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { operational: true, planificaciones: [] })
  assert.ok(rig.events.includes('auth:tx'))
})

test('Closed operational payload before config/transaction; no execution or economic write', async () => {
  for (const body of [{ action: 'actualizarEjecucion', ejecucionId: id, descripcion: 'Prueba' }, { action: 'crearPlanificacion', titulo: 'Prueba', costeTotal: 9 }, { action: 'crearPlanificacion', titulo: 'Prueba', estado: 'ejecutada' }]) {
    const rig = serviceRig()
    const response = await rig.route('app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts').POST(request(DRAXTON_PAGE_SURFACES[0].api, 'POST', body))
    assert.equal(response.status, 400); assert.equal(rig.counts().transactions, 0); assert.equal(rig.counts().writes, 0)
  }
  const op = serviceRig().op
  for (const body of [{ action: 'addTarifa', importeSemana: 10 }, { action: 'crearIncidencia', fechaHora: '2026-12-21T09:00:00Z', resumen: 'Prueba', avisadoPor: 'Sintético', horasDesplazamiento: 1 }, { action: 'asignarSemana', tecnicoId: id, semanaInicio: '2026-02-30', semanaFin: '2026-03-08' }]) assert.throws(() => op.validateDraxtonGuardiaMutation(body))
})

test('TOCTOU authorization revalidated inside transaction before planning effect', async () => {
  for (const failAuthAt of [2, 3, 4]) {
    const rig = serviceRig({ failAuthAt })
    const response = await rig.route('app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts').POST(request(DRAXTON_PAGE_SURFACES[0].api, 'POST', { action: 'crearPlanificacion', titulo: 'Prueba' }))
    assert.equal(response.status, 403); assert.equal(rig.counts().writes, 0)
  }
  const rig = serviceRig()
  const response = await rig.route('app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts').POST(request(DRAXTON_PAGE_SURFACES[0].api, 'POST', { action: 'crearPlanificacion', titulo: 'Prueba' }))
  assert.equal(response.status, 200); assert.equal(rig.counts().writes, 1)
  assert.equal(rig.events[rig.events.indexOf('planning:write') - 1], 'auth:tx')
})

test('Real wrappers reject acting writes, nonempty operational queries and readonly writes before MAIN', async () => {
  for (const [method, kind, path] of [['POST', 'actualizaciones', DRAXTON_PAGE_SURFACES[0].api], ['POST', 'guardias', DRAXTON_PAGE_SURFACES[1].api]] as const) {
    const rig = serviceRig({ acting: true })
    assert.equal((await rig.op.handleDraxtonOperationalRequest(rig.db, request(path, method, { action: 'invalid' }), kind, id)).status, 403)
    assert.equal(rig.counts().transactions, 0)
  }
  const rig = serviceRig()
  assert.equal((await rig.op.handleDraxtonOperationalRequest(rig.db, request(DRAXTON_PAGE_SURFACES[0].api + '?anio=2026'), 'actualizaciones')).status, 403)
  const org = rig.route('app/api/admin/clientes/ggcc/draxton/organigrama/route.ts')
  assert.equal((await org.POST(request(DRAXTON_PAGE_SURFACES[2].api, 'POST', { nombre: 'Prueba' }))).status, 403)
  assert.equal(rig.counts().writes, 0)
})

test('Own queries are exact, duplicates/selectors/censo/confirmación denied', () => {
  const op = serviceRig().op
  assert.equal(op.draxtonOwnQueryAllowed('peticiones', 'GET', new URLSearchParams()), true)
  assert.equal(op.draxtonOwnQueryAllowed('peticiones', 'GET', new URLSearchParams('resumen=validacion')), true)
  for (const query of ['as=synthetic@example.invalid', 'resumen=validacion&resumen=validacion', 'usuarioId=41', 'revisor=true', 'censo=1', 'resumen=otra', 'id=1']) assert.equal(op.draxtonOwnQueryAllowed('peticiones', 'GET', new URLSearchParams(query)), false)
  for (const query of ['id=0', 'id=1&id=1', 'id=1&as=x', 'id=1&confirmar=1']) assert.equal(op.draxtonOwnQueryAllowed('peticiones', 'DELETE', new URLSearchParams(query)), false)
  assert.equal(op.draxtonOwnQueryAllowed('peticiones', 'DELETE', new URLSearchParams('id=101')), true)
  for (const query of ['empleado=x', 'as=x', 'limit=101', 'page=0', 'page=1&page=2']) assert.equal(op.draxtonOwnQueryAllowed('gastos', 'GET', new URLSearchParams(query)), false)
  for (const payload of [{ titulo: 'Prueba', descripcion: 'Prueba', usuarioEmail: 'other@example.invalid' }, { titulo: 'Prueba', descripcion: 'Prueba', estado: 'aprobada' }, { action: 'confirmar', id: 101 }, { action: 'comentario', id: 101, mensaje: 'Prueba', revisor: true }]) assert.throws(() => op.validateDraxtonOwnPeticionMutation('POST', payload))
  assert.throws(() => op.validateDraxtonOwnPeticionMutation('PUT', { id: 101, titulo: 'Prueba', tipo: 'mejora' }))
  assert.throws(() => op.validateDraxtonOwnPeticionMutation('PATCH', { id: 101 }))
})

test('Gastos E0 before upload/readers; native GET is minimal live-self and ambiguous identity denies', async () => {
  const rig = serviceRig(), route = rig.route('app/api/empleado/gastos/route.ts')
  assert.equal((await route.POST(request('/api/empleado/gastos', 'POST', { file: 'synthetic' }))).status, 403)
  assert.equal(rig.counts().transactions, 0); assert.equal(rig.counts().writes, 0)
  const response = await route.GET(request('/api/empleado/gastos'))
  assert.equal(response.status, 200); assert.equal((await response.json()).verTodos, false)
  assert.ok(rig.events.includes('employee:self')); assert.ok(rig.events.includes('scope:tx'))
  rig.ambiguous()
  assert.equal((await route.GET(request('/api/empleado/gastos'))).status, 403)
  const acting = serviceRig({ acting: true })
  assert.equal((await acting.op.handleDraxtonOwnRequest(acting.db, request('/api/empleado/gastos'), 'gastos')).status, 403)
})

test('Peticiones permitted native effects are owned, pending and tx-live-email; no reviewer/confirmation', async () => {
  for (const [method, path, body] of [['POST', '/api/peticiones', { titulo: 'Prueba', descripcion: 'Prueba' }], ['POST', '/api/peticiones', { action: 'comentario', id: 101, mensaje: 'Prueba' }], ['PUT', '/api/peticiones', { id: 101, titulo: 'Prueba' }], ['DELETE', '/api/peticiones?id=101', undefined]] as const) {
    const rig = serviceRig(), route = rig.route('app/api/peticiones/route.ts')
    const response = await route[method](request(path, method, body))
    assert.equal(response.status, 200); assert.ok(rig.counts().writes > 0); assert.ok(rig.events.includes('scope:tx'))
    assert.doesNotMatch(JSON.stringify(await response.json()), /DO_NOT_RETURN|notasAdmin|resueltaPor|autorEmail/)
  }
  for (const method of ['PUT', 'DELETE', 'POST']) {
    const rig = serviceRig(); rig.ownership(false)
    const body = method === 'PUT' ? { id: 101, titulo: 'Prueba' } : { action: 'comentario', id: 101, mensaje: 'Prueba' }
    const response = await rig.route('app/api/peticiones/route.ts')[method](request(method === 'DELETE' ? '/api/peticiones?id=101' : '/api/peticiones', method, method === 'DELETE' ? undefined : body))
    assert.equal(response.status, 403); assert.equal(rig.counts().writes, 0)
  }
  const rig = serviceRig(); rig.pending(false)
  assert.equal((await rig.route('app/api/peticiones/route.ts').DELETE(request('/api/peticiones?id=101', 'DELETE'))).status, 403)
  assert.equal((await rig.route('app/api/peticiones/route.ts').PATCH(request('/api/peticiones', 'PATCH', { id: 101, satisfecho: true }))).status, 403)
})

test('Real MAIN editor metadata is compare-only: identical values allowed, unknown/different values denied', async () => {
  const ui = { id: 101, tipo: 'mejora', seccion: 'portal_empleado', titulo: 'Prueba', descripcion: 'Sintética', captura: '' }
  const rig = serviceRig()
  const response = await rig.route('app/api/peticiones/route.ts').PUT(request('/api/peticiones', 'PUT', ui))
  assert.equal(response.status, 200); assert.equal(rig.counts().writes, 1)
  for (const [extra, expected] of [[{ tipo: 'error' }, 403], [{ seccion: 'web_publica' }, 403], [{ tipo: 'unknown' }, 400], [{ seccion: 'unknown' }, 400], [{ tipo: null }, 400], [{ seccion: 1 }, 400], [{ revisor: true }, 400], [{ estado: 'aprobada' }, 400], [{ usuarioEmail: 'other@example.invalid' }, 400]] as const) {
    const denied = serviceRig()
    assert.equal((await denied.route('app/api/peticiones/route.ts').PUT(request('/api/peticiones', 'PUT', { ...ui, ...extra }))).status, expected)
    assert.equal(denied.counts().writes, 0)
  }
})

test('Editor metadata, ownership and pending state are revalidated in the SAME tx before UPDATE', async () => {
  const ui = { id: 101, tipo: 'mejora', seccion: 'portal_empleado', titulo: 'Prueba', descripcion: 'Sintética', captura: '' }
  for (const drift of ['tipo', 'seccion', 'ownership', 'estado']) {
    const rig = serviceRig()
    rig.onOwnLookup(count => {
      if (count !== 2) return
      if (drift === 'tipo') rig.metadata('error', 'portal_empleado')
      if (drift === 'seccion') rig.metadata('mejora', 'web_publica')
      if (drift === 'ownership') rig.ownership(false)
      if (drift === 'estado') rig.pending(false)
    })
    assert.equal((await rig.route('app/api/peticiones/route.ts').PUT(request('/api/peticiones', 'PUT', ui))).status, 403, drift)
    assert.equal(rig.counts().writes, 0, drift)
    assert.equal(rig.events.includes('own:update'), false, drift)
    assert.ok(rig.events.includes('scope:tx'), drift)
  }
})

test('Own invalid/removed marker, E0, revision/email drift fail closed before each effect', async () => {
  for (const drift of [{ ...scope, valid: false }, { ...scope, revision: 'b'.repeat(64) }, { ...scope, email: 'changed@example.invalid' }, null, { ...scope, grants: DRAXTON_PAGE_GRANTS.map(g => ({ ...g, escritura: false })) }]) {
    const rig = serviceRig({ scopes: [scope, scope, drift] })
    const response = await rig.route('app/api/peticiones/route.ts').POST(request('/api/peticiones', 'POST', { titulo: 'Prueba', descripcion: 'Prueba' }))
    assert.equal(response.status, 403); assert.equal(rig.counts().writes, 0)
  }
  const invalid = serviceRig({ scopes: [{ ...scope, valid: false }] })
  assert.equal((await invalid.route('app/api/empleado/gastos/route.ts').GET(request('/api/empleado/gastos'))).status, 403)
  assert.equal(invalid.counts().transactions, 0)
})

test('Actual SSR Own portal/sidebar are seven exact leaves, no general readers and Gastos no active form', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('SSR must not fetch') })
  const render = (children: React.ReactNode) => renderToStaticMarkup(<SessionProvider session={session as any} refetchInterval={0}><DraxtonPageScopeProvider restricted><PathnameContext.Provider value="/empleado">{children}</PathnameContext.Provider></DraxtonPageScopeProvider></SessionProvider>)
  const expected = [...DRAXTON_PAGE_SURFACES, ...DRAXTON_OWN_PAGES].map(p => p.path).sort()
  for (const html of [render(<EmpleadoPage />), render(<EmpleadoSidebar user={session.user} canAccessAdmin={false} />)]) {
    assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]).sort(), expected)
    assert.doesNotMatch(html, /href="(?:\/admin|\/empleado\/(?:nominas|imputaciones)|\/empleado\/gastos\/aprobar)"/)
  }
  const gastos = render(<EmpleadoGastosPage />)
  assert.doesNotMatch(gastos, /<form|type="file"|Subir Ticket|Buscar cliente|Filtrar por empleado/)
  assert.match(gastos, /no tiene permiso para subir/)
  assert.equal(calls, 0, 'SSR does not run effects; not a live API/OAuth assertion')
})

const apiMainHashes: Record<string, string> = {
  'app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts': 'e7a78e9e1883102a5bd5c8aa750287273b81717ef5e21f40490bf257dbe39df8',
  'app/api/admin/clientes/ggcc/draxton/guardias/route.ts': '10bcfe615382bbca9ad261ee326c6426e1cb1f8621ca1d86247b9c861c1d92b7',
  'app/api/admin/clientes/ggcc/draxton/organigrama/route.ts': 'ce8a3dfc44936778b2ece548717ce1c0ad8ddb4b0a4c642e36356c743cdc2b06',
  'app/api/admin/clientes/ggcc/draxton/personal-contrato/route.ts': 'e4ab61a486f31da31547f338925c393ce012968a6ab5eed6128cc7423e0b7989',
  'app/api/empleado/gastos/route.ts': '15686eb736eee4b74151080ea37f393c3f4d634985a02515baf394979cdb4d74',
  'app/api/peticiones/route.ts': '1672af19b0ccf0a02eff6c0596360113d11577a62a992800d3b7a8f3fb613587',
}
const pageMainHashes: Record<string, string> = {
  'app/admin/clientes/ggcc/draxton/actualizaciones/page.tsx': '8cb92565ac3fb793a01bf1e7711c08b4eb03885a940203458388efef0b0d21a9',
  'app/admin/clientes/ggcc/draxton/contrato-guardias/page.tsx': '568f7c69b1751a9b5a4ffddbea37a90f9977d9ca4352d4860d7c1fbec731e09c',
  'app/admin/clientes/ggcc/draxton/personal/page.tsx': 'ed87d51dbbef799172174446031858fd9d86ae1f73b9a140c1677376ea66ffc3',
  'app/admin/clientes/ggcc/draxton/organigrama/page.tsx': '3ae158cb3808f2bf77b0bc29808f09b92e977d6c5c4834750a44fd2930ff0680',
  'app/empleado/page.tsx': 'a4c3139602d78bb814d7c127e0caafdb714ce1cfbd7d5e66085fa108517f8596',
  'app/empleado/gastos/page.tsx': 'f0f63c01c9ad1ca9e8bbf2055e3dd3ec2550947e623416220b26a57b422742c5',
}
test('MAIN9f33 byte invariants: remove only explicit additive wrappers, never Stage legacy changes', () => {
  for (const [path, expected] of Object.entries(apiMainHashes)) {
    const main = source(path).replace(/^import \{ handleDraxton(?:Operational|Own)Request \} from '@\/lib\/area4\/draxton-operational'\n/, '')
      .replace(/\n  \/\/ Area4 Production selective:[^\n]+\n  const operational = await handleDraxton(?:Operational|Own)Request\([^\n]+\n  if \(operational !== null\) return operational\n/g, '')
    assert.equal(hash(main), expected, path)
  }
  for (const [path, expected] of Object.entries(pageMainHashes)) {
    let main = source(path).replace(/^import \{ useDraxtonPageScope \} from '@\/components\/admin\/DraxtonPageScope'\n/gm, '')
      .replace(/^import Draxton(?:Actualizaciones|Guardias)Operational from '[^']+'\n/gm, '')
      .replace(/^import \{ readOperationalList, readOperationalObject, readOperationalText, requestOperational \} from '[^']+'\n/gm, '')
      .replace(/^import \{ DRAXTON_PAGE_SURFACES, DRAXTON_OWN_PAGES \} from '[^']+'\n/gm, '')
      .replace(/export default function (\w+)\(\) \{\n  return useDraxtonPageScope\(\) \? [^\n]+\n\}\n\nfunction Legacy\1\(\) \{/, 'export default function $1() {')
    const appended = main.search(/\nfunction (?:ReadonlyPersonal|ReadonlyOrganigrama|DraxtonOwnPortal|DraxtonOwnGastosReadonly)\(/)
    if (appended >= 0) main = main.slice(0, appended)
    assert.equal(hash(main), expected, path)
  }
})

test('MAIN employee sidebar/layout remain byte-identical outside the limited branch', () => {
  const sidebar = source('components/empleado/EmpleadoSidebar.tsx')
    .replace(/^import \{ useDraxtonPageScope \} from '[^']+'\n/gm, '')
    .replace(/^import \{ DRAXTON_PAGE_SURFACES, DRAXTON_OWN_PAGES \} from '[^']+'\n/gm, '')
    .replace(/export default function EmpleadoSidebar\(props: EmpleadoSidebarProps\) \{\n  return [^\n]+\n\}\n\nfunction LegacyEmpleadoSidebar\(\{ user, canAccessAdmin \}: EmpleadoSidebarProps\) \{/, 'export default function EmpleadoSidebar({ user, canAccessAdmin }: EmpleadoSidebarProps) {')
    .split('\nfunction DraxtonOwnSidebar(')[0]
  assert.equal(hash(sidebar), '7c7e51b3b3205c48ded9467746e0a7169d65be4deefa9c771fc4ee7e18441f6c')
  const layout = source('app/empleado/layout.tsx')
    .replace(/^import \{ DraxtonPageScopeProvider \} from '[^']+'\n/gm, '')
    .replace(/^import \{ readDraxtonPageScope, draxtonScopeCapability \} from '[^']+'\n/gm, '')
    .replace(/^import \{ DRAXTON_PAGE_DENIED \} from '[^']+'\n/gm, '')
    .replace(/  \/\/ Live scope\/identity before any general portal reader or impersonation provider\.[\s\S]*?  const canAccessAdmin =/, '  const canAccessAdmin =')
  assert.equal(hash(layout), '59c2b27ac322e7cf534f1da408069cddc9aa8d1cb9033cfa77518e96f324d413')
})

test('Actual Own wrappers reject selectors, duplicate queries, acting context and genericize failures', async () => {
  for (const query of ['as=synthetic@example.invalid', 'resumen=validacion&resumen=validacion', 'revisor=true', 'censo=1']) {
    const rig = serviceRig()
    const response = await rig.route('app/api/peticiones/route.ts').GET(request('/api/peticiones?' + query))
    assert.equal(response.status, 403); assert.equal(rig.counts().transactions, 0)
  }
  const rig = serviceRig(), signed = request('/api/peticiones')
  signed.headers.set('x-io-impersonation-context', 'synthetic-invalid-mac')
  assert.equal((await rig.route('app/api/peticiones/route.ts').GET(signed)).status, 403)
  rig.db.peticionInterna.findMany = async () => { throw new Error('SYNTHETIC_PRIVATE_GRAPH_DATABASE_ERROR') }
  const failure = await rig.route('app/api/peticiones/route.ts').GET(request('/api/peticiones'))
  assert.equal(failure.status, 500)
  assert.doesNotMatch(JSON.stringify(await failure.json()), /SYNTHETIC_PRIVATE|GRAPH|DATABASE_ERROR/)
  assert.match(failure.headers.get('cache-control') || '', /no-store/)
})

// Real reader/authorization/wrappers; replace only database, session and configuration IO.
// Source target IDs are used as DENY hints with synthetic identities, never live-person assertions.
function scopeHistoryRig(userId: number, marker: string | null, adopted: boolean, history: any[] = []) {
  let legacy = 0, transactions = 0, businessReads = 0, destinationReads = 0
  const pages: Array<{ skip: number; take: number; ids: number[] }> = []
  const nativeSession = { ...session, user: { ...session.user, id: String(userId) } }
  const forbiddenBusiness = new Proxy({}, { get() { businessReads++; throw new Error('Unexpected business IO') } })
  const db: any = {
    usuarioAdmin: { findUnique: async ({ where }: any) => {
      assert.equal(where.id, userId)
      return { id: userId, nombre: 'Cuenta sintética', email: scope.email, activo: true, rol: 'VISOR', roles: [],
        perfilAsignado: marker, permisosArea4Vivos: adopted }
    } },
    auditoriaPermisosArea4: {
      findFirst: async () => { throw new Error('Discovery must not use latest-only queries') },
      findMany: async ({ where, orderBy, select, take, skip }: any) => {
        assert.deepEqual(Object.keys(where), ['objetivoUsuarioId'])
        assert.deepEqual(JSON.parse(JSON.stringify(orderBy)), [{ createdAt: 'desc' }, { id: 'desc' }])
        assert.equal(select.antes, true); assert.equal(select.despues, true); assert.equal(select.origen, true)
        assert.equal(take, 100); assert.equal(skip % take, 0)
        const ids: number[] = where.objetivoUsuarioId.in
        pages.push({ skip, take, ids: [...ids] })
        return history.filter(a => ids.includes(a.objetivoUsuarioId)).sort((a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).slice(skip, skip + take)
      },
    },
    $queryRaw: async () => { destinationReads++; return [{ database_name: 'railway', database_user: 'postgres' }] },
    $transaction: async () => { transactions++; throw new Error('Unexpected transaction') },
    peticionInterna: forbiddenBusiness, actualizacionPlanificada: forbiddenBusiness,
    permisoUsuario: forbiddenBusiness, permisoArea: forbiddenBusiness,
  }
  const reader = load('lib/area4/draxton-page-server.ts', {
    './policy': { configuredArea4OwnerId: () => 31 },
    './draxton-page-contract': { ...Contract, draxtonProductionEnvironment: () => true },
    'next-auth': { getServerSession: async () => nativeSession }, '@/lib/auth': { authOptions: {} },
  })
  const op = load('lib/area4/draxton-operational.ts', {
    './draxton-page-server': reader,
    './draxton-page-contract': { ...Contract, draxtonProductionEnvironment: () => true },
    'next-auth': { getServerSession: async () => nativeSession }, '@/lib/auth': { authOptions: {} },
  })
  const route = (path: string) => load(path, {
    '@/lib/area4/draxton-operational': op, '@/lib/prisma': { default: db, prisma: db, __esModule: true },
    'next-auth': { getServerSession: async () => { legacy++; throw new Error('Legacy session IO reached') } },
    '@/lib/auth': { authOptions: {} }, '@/lib/peticiones-flujo': { normalizarEmail: (v: string) => v.toLowerCase() },
    '@/lib/empleado-impersonation': {}, '@/lib/area4/live-admin': {}, '@/lib/area4/section-registry': {},
    '@/lib/draxton-actualizaciones-privacy': {}, '@/lib/api-admin-area-read': {}, '@/lib/draxton-guardias-validation': {},
  })
  return { db, reader, route, pages, counts: () => ({ legacy, transactions, businessReads, destinationReads }) }
}
function scopeAudit(userId: number, id: string, patch: Record<string, unknown> = {}) {
  return { id, actorId: 31, objetivoUsuarioId: userId, operacion: 'PERMISO_CAMBIO', origen: 'other/audit',
    antes: null, despues: {}, createdAt: new Date('2026-12-22'), ...patch }
}
async function assertReaderWrappersDeny(rig: ReturnType<typeof scopeHistoryRig>) {
  const own = await rig.route('app/api/peticiones/route.ts').GET(request('/api/peticiones'))
  const operational = await rig.route('app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts').GET(request(DRAXTON_PAGE_SURFACES[0].api))
  assert.equal(own.status, 403); assert.equal(operational.status, 403)
  assert.equal(rig.counts().legacy, 0); assert.equal(rig.counts().transactions, 0); assert.equal(rig.counts().businessReads, 0)
}

test('Historical namespace with altered origin after more than 100 own other audits is INVALID, never legacy', async () => {
  const history = Array.from({ length: 206 }, (_, index) => scopeAudit(41, `other-${String(index).padStart(4, '0')}`))
  history.push(scopeAudit(41, 'historical-namespace', { origen: 'altered-origin', createdAt: new Date('2026-12-21'),
    despues: { schema: 'area4.production.draxton-pages.receipt.v1', invalid: true } }))
  history.push(scopeAudit(42, 'alien-newest', { origen: 'area4/production/draxton-pages/v1' }))
  const rig = scopeHistoryRig(41, null, false, history)
  const scopeRead = await rig.reader.readDraxtonPageScope(rig.db, 41)
  assert.notEqual(scopeRead, null); assert.equal(scopeRead.valid, false)
  assert.equal(scopeRead.reason, 'INVALID_BINDING_OR_RECEIPT')
  assert.deepEqual(rig.pages.map(p => p.skip), [0, 100, 200])
  assert.ok(rig.pages.every(p => p.ids.length === 1 && p.ids[0] === 41))
  const direct = await readDraxtonPageScope(rig.db, 41)
  assert.notEqual(direct, null); assert.equal(direct?.valid, false)
  assert.notEqual(direct?.reason, 'SCOPE_UNAVAILABLE', 'historical namespace remains identifiable even when production IO denies')
  await assertReaderWrappersDeny(rig)
})

test('Removed marker and BAD receipt remain INVALID for origin, schema and nested before2 namespace evidence', async () => {
  for (const patch of [
    { origen: 'area4/production/draxton-pages/altered', despues: { invalid: true } },
    { origen: 'altered-origin', despues: { schema: 'area4.production.draxton-pages.receipt.v1', invalid: true } },
    { origen: 'altered-origin', despues: { before2: { schema: 'area4.production.draxton-pages.before2.v1' } } },
    { origen: 'altered-origin', antes: { schema: 'area4.production.draxton-pages.before2.v1' }, despues: { invalid: true } },
    { origen: 'altered-origin', antes: { before2: { schema: 'area4.production.draxton-pages.before2.v1' } }, despues: {} },
  ]) {
    const rig = scopeHistoryRig(41, null, false, [scopeAudit(41, 'bad-receipt', patch)])
    const result = await rig.reader.readDraxtonPageScope(rig.db, 41)
    assert.notEqual(result, null); assert.equal(result.valid, false); assert.equal(result.reason, 'INVALID_BINDING_OR_RECEIPT')
    await assertReaderWrappersDeny(rig)
  }
})

test('Both Source-bound adopted target hints without marker or receipt are INVALID and wrappers reach zero legacy', async () => {
  assert.equal(Contract.DRAXTON_PRODUCTION_TARGET_BINDING_HINTS.length, 2)
  for (const target of Contract.DRAXTON_PRODUCTION_TARGET_BINDING_HINTS) {
    for (const marker of [null, 'main:existing-profile']) {
      const rig = scopeHistoryRig(target.id, marker, true)
      const direct = await readDraxtonPageScope(rig.db, target.id)
      assert.notEqual(direct, null); assert.equal(direct?.valid, false)
      const result = await rig.reader.readDraxtonPageScope(rig.db, target.id)
      assert.notEqual(result, null); assert.equal(result.valid, false)
      assert.equal(result.reason, 'MARKER_OR_RECEIPT_MISSING', 'adoption plus a Source target hint cannot fall back to legacy without receipts')
      assert.equal(rig.counts().destinationReads, 0)
      await assertReaderWrappersDeny(rig)
    }
  }
})

test('Another adopted MAIN profile remains NULL; alien namespace audits cannot adopt this user', async () => {
  for (const marker of [null, 'main:existing-profile']) {
    const rig = scopeHistoryRig(41, marker, true, [scopeAudit(42, 'alien', {
      origen: 'area4/production/draxton-pages/v1', despues: { schema: 'area4.production.draxton-pages.receipt.v1' },
    })])
    assert.equal(await rig.reader.readDraxtonPageScope(rig.db, 41), null)
    assert.equal(await readDraxtonPageScope(rig.db, 41), null)
    assert.equal(rig.counts().destinationReads, 0); assert.equal(rig.counts().businessReads, 0)
  }
})

test('Source hints do not grant or globally adopt an unmarked, unadopted user', async () => {
  for (const target of Contract.DRAXTON_PRODUCTION_TARGET_BINDING_HINTS) {
    const rig = scopeHistoryRig(target.id, null, false)
    assert.equal(await rig.reader.readDraxtonPageScope(rig.db, target.id), null)
    assert.equal(rig.counts().destinationReads, 0)
  }
  assert.equal(draxtonBindingValid({ ownerId: 31, targets: Contract.DRAXTON_PRODUCTION_TARGET_BINDING_HINTS }, 31), false)
})

test('Identifiable Source target with configured owner drift is INVALID before destination or business IO', async () => {
  for (const target of Contract.DRAXTON_PRODUCTION_TARGET_BINDING_HINTS) {
    const rig = scopeHistoryRig(target.id, DRAXTON_PAGE_PROFILE, true, [scopeAudit(target.id, 'source-config-drift', {
      origen: 'area4/production/draxton-pages/v1', despues: { schema: 'area4.production.draxton-pages.receipt.v1' },
    })])
    const result = await rig.reader.readDraxtonPageScope(rig.db, target.id)
    assert.notEqual(result, null); assert.equal(result.valid, false)
    assert.equal(result.reason, 'CONFIGURED_SOURCE_BINDING_INVALID')
    assert.equal(rig.counts().destinationReads, 0)
    await assertReaderWrappersDeny(rig)
  }
})
