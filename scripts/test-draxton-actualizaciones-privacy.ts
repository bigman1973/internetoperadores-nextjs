import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import Module from 'node:module'
import net from 'node:net'
import tls from 'node:tls'
import ts from 'typescript'
import { area4RegisteredSurface } from '../lib/area4/section-registry'
import * as privacy from '../lib/draxton-actualizaciones-privacy'

/** Pure fixtures + module-local doubles. No .env, DB, users or session provider. */
const ROOT = resolve(__dirname, '..')
const CHILD = '--synthetic-actualizaciones-privacy'
const API = '/api/admin/clientes/ggcc/draxton/actualizaciones'
const AREA = 'admin.clientes.ggcc.draxton.actualizaciones'
const date = new Date('2026-12-01T12:00:00Z')
const execution = {
  id: 'synthetic-execution', planificacionId: 'synthetic-plan', fecha: date,
  tecnicoId: 'synthetic-tech', tecnicoNombre: 'Técnico sintético', nivelTecnico: 2,
  horasDedicadas: 3, tipo: 'remoto', plantasAfectadas: 'Planta sintética', descripcion: 'Trabajo sintético',
  costeHora: 98765.43, costeTotal: 296296.29, totalImputado: 1, pendienteImputar: 2,
  createdAt: date, updatedAt: date,
  imputaciones: [{ id: 'synthetic-imputation', ejecucionId: 'synthetic-execution', contratoId: 'synthetic-contract', horas: 1, notas: null, createdAt: date }],
  planificacion: { titulo: 'Plan sintético' },
}
const plan = { id: 'synthetic-plan', titulo: 'Plan sintético', descripcion: null, prioridad: 'normal', estado: 'pendiente', fechaPropuesta: date, servidoresAfectados: null, plantasAfectadas: null, solicitadoPor: null, tecnicoAsignado: null, notas: null, createdAt: date, updatedAt: date, ejecuciones: [{ id: execution.id, fecha: date, horasDedicadas: 3 }] }
const rate = { id: 'synthetic-rate', concepto: 'n2_remoto', factorConversion: 4, costeHora: 98765.43, precioFacturacion: 42, fechaDesde: date, fechaHasta: null, notas: null, createdAt: date }
const contract = { id: 'synthetic-contract', titulo: 'Contrato sintético', codigoContrato: 'SYNTHETIC', tipo: 'Mantenimiento', horasContratadas: 10, precioHoraContrato: 42, importeMensual: 420, fechaInicio: date, fechaFin: null, nivelContratado: 1, personalAsignado: [] }
const privateFuture = { privateCost: { hourCents: 1800 }, pagadoNomina: true, mesNomina: '2026-12', nomina: 'PRIVATE_FUTURE', unreviewed: 'PRIVATE_FUTURE' }
function noPrivate(value: unknown) {
  const json = JSON.stringify(value)
  for (const token of ['costeHora', 'costeTotal', 'totalCoste', 'privateCost', 'pagadoNomina', 'mesNomina', 'nomina', 'unreviewed', 'PRIVATE_FUTURE', '98765.43', '296296.29', 'SQL']) assert.ok(!json.includes(token), token)
}
class ResponseDouble extends Response {
  static json(value: unknown, init: ResponseInit = {}) {
    return new ResponseDouble(JSON.stringify(value), { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } })
  }
}

async function run() {
  assert.equal(process.env.DATABASE_URL, undefined)
  let networkAttempts = 0
  const noNetwork = () => { networkAttempts++; throw new Error('Synthetic test forbids network') }
  globalThis.fetch = noNetwork as any
  net.connect = noNetwork as any; net.createConnection = noNetwork as any; tls.connect = noNetwork as any
  let groups = 0
  async function check(name: string, fn: () => unknown | Promise<unknown>) {
    await fn(); groups++; console.log(`PASS ${name}`)
  }
  await check('only active canonical primary SUPER_ADMIN, never secondary claims or impersonation', () => {
    assert.equal(privacy.actualizacionesPrivateDataAllowed({ activo: true, rol: 'SUPER_ADMIN' }), true)
    for (const principal of [null, undefined, {}, { activo: false, rol: 'SUPER_ADMIN' }, { activo: true, rol: 'ADMIN', roles: ['SUPER_ADMIN'] }, { activo: true, rol: 'GERENTE' }, { activo: true, rol: 'super_admin' }]) assert.equal(privacy.actualizacionesPrivateDataAllowed(principal), false)
    assert.equal(privacy.actualizacionesPrivateDataAllowed({ activo: true, rol: 'SUPER_ADMIN' }, true), false)
  })
  await check('allowlists omit costs and unknown/payroll fields at every nested boundary without mutating fixtures', () => {
    const secret = { privateCost: { hourCents: 1800, kmCents: 28 }, pagadoNomina: true, mesNomina: '2026-12', nomina: 'PRIVATE_FUTURE', unreviewed: 'PRIVATE_FUTURE' }
    const broad = { ...execution, ...secret, imputaciones: execution.imputaciones.map(i => ({ ...i, ...secret, costeTotal: 1, ejecucion: execution })), planificacion: { titulo: 'Plan sintético', ...secret, ejecuciones: [execution] } }
    const original = structuredClone(broad)
    const projected = privacy.projectActualizacionEjecucion(broad)
    noPrivate(projected)
    noPrivate(privacy.projectActualizacionPlanificacion({ ...plan, ...secret, ejecuciones: [broad] }))
    noPrivate(privacy.projectActualizacionTarifa({ ...rate, ...secret }))
    assert.equal('costeHora' in projected, false); assert.equal('costeTotal' in projected, false)
    assert.equal(projected.horasDedicadas, execution.horasDedicadas)
    assert.equal(privacy.projectActualizacionTarifa(rate).factorConversion, 4)
    assert.equal(privacy.projectActualizacionTarifa(rate).precioFacturacion, 42)
    assert.deepEqual(broad, original)
    assert.deepEqual(privacy.projectActualizacionEjecucion(broad, true), execution)
    assert.deepEqual(privacy.projectActualizacionTarifa({ ...rate, ...secret }, true), rate)
    assert.deepEqual(privacy.projectActualizacionPlanificacion(plan, true), plan)
    assert.equal(privacy.projectActualizacionEjecucion({ ...execution, costeHora: null, costeTotal: 0 }, true).costeHora, null)
    assert.equal(privacy.projectActualizacionEjecucion({ ...execution, costeHora: null, costeTotal: 0 }, true).costeTotal, 0)
  })

  let active = true, role = 'ADMIN', impersonating = false, allowedRead = true, allowedWrite = true, allowedExport = true
  let exportActor = 7, exportRole: string | null = null, writeActor = 7, writeRole: string | null = null
  let writeActive = true, writeActing = false, throwData = false, throwWrite = false, throwBody = false, throwAcl: string | null = null
  let dataQueries = 0, dataWrites = 0, bodyReads = 0, injectedFailures = 0
  let currentMethod = 'GET', currentPath = API, registryMissingAction: string | null = null
  let getRequests = 0, postRequests = 0, deleteRequests = 0
  const calls: string[] = []
  const trace: string[] = []
  const writes: { operation: string; args: any }[] = []
  const reset = () => {
    active = true; role = 'ADMIN'; impersonating = false; allowedRead = true; allowedWrite = true; allowedExport = true
    exportActor = 7; exportRole = null; writeActor = 7; writeRole = null; writeActive = true; writeActing = false
    throwData = false; throwWrite = false; throwBody = false; throwAcl = null; registryMissingAction = null
    dataQueries = 0; dataWrites = 0; bodyReads = 0; injectedFailures = 0; calls.length = 0; trace.length = 0; writes.length = 0
  }
  const aclDouble = async (db: unknown, area: string, capability: string, path: string) => {
    assert.equal(db, prismaDouble); assert.equal(area, AREA)
    assert.ok(path === API || path === `${API}/informe`)
    assert.ok(['lectura', 'escritura', 'exportar'].includes(capability))
    calls.push(capability); trace.push(`acl:${capability}`)
    if (throwAcl === capability) { injectedFailures++; throw new Error('PRIVATE_FUTURE SQL costeHora 98765.43') }
    if (!active) return { ok: false, response: ResponseDouble.json({ error: 'Unauthenticated double' }, { status: 401 }) }
    if (capability === 'escritura' && !writeActive) return { ok: false, response: ResponseDouble.json({ error: 'Unauthenticated double' }, { status: 401 }) }
    if ((capability === 'lectura' && !allowedRead) || (capability === 'escritura' && !allowedWrite) || (capability === 'exportar' && !allowedExport)) return { ok: false, response: ResponseDouble.json({ error: 'Forbidden double' }, { status: 403 }) }
    return { ok: true, principal: { id: capability === 'exportar' ? exportActor : capability === 'escritura' ? writeActor : 7, activo: active, rol: capability === 'exportar' ? exportRole ?? role : capability === 'escritura' ? writeRole ?? role : role, roles: ['SUPER_ADMIN'] }, session: { user: { role: 'SUPER_ADMIN' }, ...(impersonating || (capability === 'escritura' && writeActing) ? { impersonation: { synthetic: true } } : {}) } }
  }
  const beforeData = () => {
    if (currentMethod === 'GET') assert.deepEqual(calls, currentPath === `${API}/informe` ? ['lectura', 'exportar'] : ['lectura'])
    else {
      assert.deepEqual(calls, ['lectura', 'escritura'], 'Mutation queried/wrote before both live capabilities')
      if (currentMethod === 'POST') assert.equal(bodyReads, 1)
    }
  }
  const query = (rows: unknown, operation = 'read') => async (_args?: any) => {
    dataQueries++
    beforeData(); trace.push(`query:${operation}`)
    if (throwData) { injectedFailures++; throw new Error('PRIVATE_FUTURE SQL costeHora 98765.43') }
    return structuredClone(rows)
  }
  // Adversarial ORM-shaped results: projections must reject unknown fields even after a successful write.
  // These doubles record attempted operations, not durable state, transactions or database semantics.
  const write = (operation: string, fixture: Record<string, any>) => async (args: any) => {
    dataWrites++; beforeData(); trace.push(`write:${operation}`); writes.push({ operation, args: structuredClone(args) })
    if (throwWrite) { injectedFailures++; throw new Error('PRIVATE_FUTURE SQL costeTotal 296296.29') }
    return structuredClone({ ...fixture, ...Object.fromEntries(Object.entries(args.data ?? {}).filter(([, value]) => value !== undefined)) })
  }
  const broadExecution = { ...execution, ...privateFuture, imputaciones: execution.imputaciones.map(i => ({ ...i, ...privateFuture, costeTotal: 296296.29, ejecucion: execution })), planificacion: { ...execution.planificacion, ...privateFuture } }
  const broadRate = { ...rate, ...privateFuture }
  const prismaDouble = {
    actualizacionPlanificada: { findMany: query([plan]), create: write('plan.create', plan), update: write('plan.update', plan), delete: write('plan.delete', plan) },
    actualizacionEjecucion: { findMany: query([execution]), findUnique: query(broadExecution, 'execution.findUnique'), create: write('execution.create', broadExecution), update: write('execution.update', broadExecution), delete: write('execution.delete', broadExecution) },
    personalContratoDraxton: { findMany: query([{ empleado: { id: 'synthetic-tech', nombreCompleto: 'Técnico sintético' }, nivelTecnico: 2, rol: 'tecnico' }]) },
    contratoDraxton: { findMany: query([contract]), findUnique: query(contract, 'contract.findUnique') },
    actualizacionImputacion: { findMany: query(execution.imputaciones), findUnique: query(execution.imputaciones[0], 'imputation.findUnique'), create: write('imputation.create', execution.imputaciones[0]), delete: write('imputation.delete', execution.imputaciones[0]) },
    actualizacionTarifaConversion: { findMany: query([rate]), findFirst: query(rate, 'rate.findFirst'), create: write('rate.create', broadRate), update: write('rate.update', broadRate), delete: write('rate.delete', broadRate) },
  }
  function loadRoute(relative: string) {
    const filename = resolve(ROOT, relative)
    const source = readFileSync(filename, 'utf8')
    const compiled = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: filename })
    assert.deepEqual(compiled.diagnostics, [])
    const mod = new Module(filename, module)
    mod.require = (id: string) => {
      if (id === 'next/server') return { NextResponse: ResponseDouble }
      if (id === '@/lib/prisma') return { prisma: prismaDouble }
      if (id === '@/lib/area4/live-admin') return { requireArea4Capability: aclDouble }
      if (id === '@/lib/area4/section-registry') return { area4RegisteredSurface: (...args: Parameters<typeof area4RegisteredSurface>) => {
        const match = area4RegisteredSurface(...args)
        return match && registryMissingAction ? { ...match, surface: { ...match.surface, actions: match.surface.actions.filter(action => action !== registryMissingAction) } } : match
      } }
      if (id === '@/lib/draxton-actualizaciones-privacy') return privacy
      throw new Error(`Unreviewed native import forbidden: ${id}`)
    }
    ;(mod as any)._compile(compiled.outputText, filename)
    return (mod as any).exports as Record<'GET' | 'POST' | 'DELETE', (req: any) => Promise<Response>>
  }
  const list = loadRoute('app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts')
  const report = loadRoute('app/api/admin/clientes/ggcc/draxton/actualizaciones/informe/route.ts')
  const request = (path: string, headers: Record<string, string> = {}, method = 'GET', body: unknown = {}) => ({
    url: `https://synthetic.invalid${path}`, nextUrl: new URL(`https://synthetic.invalid${path}`), method, headers: new Headers(headers),
    json: async () => {
      bodyReads++; trace.push('body')
      assert.deepEqual(calls, ['lectura', 'escritura'], 'POST body read before V+E')
      if (throwBody) { injectedFailures++; throw new Error('PRIVATE_FUTURE SQL costeHora 98765.43') }
      return structuredClone(body)
    },
  })
  function assertResponse(result: Response, status: number) {
    assert.equal(result.status, status)
    assert.equal(result.headers.get('cache-control'), 'private, no-store')
    assert.equal(result.headers.get('x-content-type-options'), 'nosniff')
  }
  async function response(route: typeof list, path: string, status = 200, headers: Record<string, string> = {}) {
    currentMethod = 'GET'; currentPath = new URL(`https://synthetic.invalid${path}`).pathname; getRequests++
    const result = await route.GET(request(path, headers))
    assertResponse(result, status)
    return result
  }
  async function mutation(method: 'POST' | 'DELETE', body: unknown = {}, status = 200, headers: Record<string, string> = {}, path = method === 'POST' ? API : `${API}?type=ejecucion&id=${execution.id}`) {
    currentMethod = method; currentPath = new URL(`https://synthetic.invalid${path}`).pathname
    if (method === 'POST') postRequests++; else deleteRequests++
    const result = await list[method](request(path, headers, method, body))
    assertResponse(result, status)
    return result
  }
  function noBusiness(expectedCalls: string[], expectedBodyReads = 0) {
    assert.equal(dataQueries, 0); assert.equal(dataWrites, 0); assert.deepEqual(writes, [])
    assert.deepEqual(calls, expectedCalls); assert.equal(bodyReads, expectedBodyReads)
  }
  const postBodies = [
    { action: 'crearPlanificacion', titulo: plan.titulo },
    { action: 'actualizarPlanificacion', planificacionId: plan.id, titulo: plan.titulo },
    { action: 'crearEjecucion', fecha: '2026-12-01', horasDedicadas: '3', tecnicoNombre: execution.tecnicoNombre, descripcion: execution.descripcion, planificacionId: plan.id, marcarEjecutada: true },
    { action: 'actualizarEjecucion', ejecucionId: execution.id, horasDedicadas: '3', descripcion: execution.descripcion },
    { action: 'imputarHoras', ejecucionId: execution.id, imputaciones: [{ contratoId: contract.id, horas: 1 }] },
    { action: 'eliminarImputacion', imputacionId: execution.imputaciones[0].id },
    { action: 'previewImputacion', ejecucionId: execution.id, contratoId: contract.id, horas: '1' },
    { action: 'addTarifaConversion', concepto: rate.concepto, factorConversion: '4', precioFacturacion: '42', fechaDesde: '2026-12-01' },
    { action: 'updateTarifaConversion', tarifaId: rate.id, factorConversion: '4', precioFacturacion: '42' },
    { action: 'deleteTarifaConversion', tarifaId: rate.id },
  ]
  const postBody = (action: string) => {
    const body = postBodies.find(item => item.action === action)
    assert.ok(body, `Missing synthetic POST fixture: ${action}`)
    return body
  }
  await check('every POST action and both DELETE types require live V+E even for primary SA', async () => {
    for (const primary of ['ADMIN', 'SUPER_ADMIN']) {
      for (const body of postBodies) {
        reset(); role = primary; allowedRead = false
        noPrivate(await (await mutation('POST', body, 403)).json()); noBusiness(['lectura'])
        reset(); role = primary; allowedWrite = false
        noPrivate(await (await mutation('POST', body, 403)).json()); noBusiness(['lectura', 'escritura'])
      }
      for (const type of ['planificacion', 'ejecucion']) {
        const path = `${API}?type=${type}&id=synthetic-id`
        reset(); role = primary; allowedRead = false
        noPrivate(await (await mutation('DELETE', {}, 403, {}, path)).json()); noBusiness(['lectura'])
        reset(); role = primary; allowedWrite = false
        noPrivate(await (await mutation('DELETE', {}, 403, {}, path)).json()); noBusiness(['lectura', 'escritura'])
      }
    }
  })
  await check('POST/DELETE reject missing registry V/E and a different area before ACL/body/data', async () => {
    const registered = area4RegisteredSurface(API, 'api')
    assert.ok(registered); assert.equal(registered.section.key, 'draxton-actualizaciones'); assert.equal(registered.section.areaCode, AREA)
    for (const action of ['V', 'E']) assert.ok(registered.surface.actions.includes(action as any))
    for (const method of ['POST', 'DELETE'] as const) {
      for (const action of ['V', 'E']) {
        reset(); registryMissingAction = action
        noPrivate(await (await mutation(method, postBody('crearEjecucion'), 403)).json()); noBusiness([])
      }
      for (const path of ['/api/admin/clientes/ggcc/draxton/actuaciones-facturables', `${API}/not-registered`]) {
        reset(); noPrivate(await (await mutation(method, postBody('crearEjecucion'), 403, {}, path)).json()); noBusiness([])
      }
    }
  })
  await check('POST/DELETE deny acting headers, either acting session, inactive and changed actors before body/data', async () => {
    for (const method of ['POST', 'DELETE'] as const) {
      for (const header of ['x-io-acting-session', 'next-action']) {
        for (const value of ['', 'synthetic']) {
          reset(); role = 'SUPER_ADMIN'
          noPrivate(await (await mutation(method, postBody('crearEjecucion'), 403, { [header]: value })).json()); noBusiness([])
        }
      }
      reset(); active = false
      noPrivate(await (await mutation(method, postBody('crearEjecucion'), 401)).json()); noBusiness(['lectura'])
      reset(); writeActive = false
      noPrivate(await (await mutation(method, postBody('crearEjecucion'), 401)).json()); noBusiness(['lectura', 'escritura'])
      reset(); role = 'SUPER_ADMIN'; impersonating = true
      noPrivate(await (await mutation(method, postBody('crearEjecucion'), 403)).json()); noBusiness(['lectura'])
      reset(); role = 'SUPER_ADMIN'; writeActing = true
      noPrivate(await (await mutation(method, postBody('crearEjecucion'), 403)).json()); noBusiness(['lectura', 'escritura'])
      reset(); writeActor = 8
      noPrivate(await (await mutation(method, postBody('crearEjecucion'), 403)).json()); noBusiness(['lectura', 'escritura'])
    }
  })
  await check('non-SA costeHora presence rejects all POST actions before queries/writes, including null/zero/empty', async () => {
    for (const primary of ['ADMIN', 'GERENTE', 'super_admin']) {
      for (const body of postBodies) {
        for (const costeHora of [null, 0, '', execution.costeHora, '98765.43']) {
          reset(); role = primary
          const result = await (await mutation('POST', { ...body, costeHora }, 403)).json()
          assert.deepEqual(result, { error: 'No puedes modificar costes.' }); noPrivate(result)
          noBusiness(['lectura', 'escritura'], 1); assert.deepEqual(trace, ['acl:lectura', 'acl:escritura', 'body'])
        }
      }
    }
    reset(); role = 'SUPER_ADMIN'; writeRole = 'ADMIN'
    await mutation('POST', { ...postBody('actualizarEjecucion'), costeHora: 0 }, 403); noBusiness(['lectura', 'escritura'], 1)
  })
  await check('non-SA create/update execution responses are projected after recorded authorized writes', async () => {
    for (const primary of ['ADMIN', 'GERENTE']) {
      for (const action of ['crearEjecucion', 'actualizarEjecucion']) {
        reset(); role = primary
        const result = await (await mutation('POST', postBody(action))).json()
        assert.equal(result.success, true); noPrivate(result)
        assert.equal(result.ejecucion.id, execution.id); assert.equal(result.ejecucion.horasDedicadas, 3)
        assert.equal(result.ejecucion.descripcion, execution.descripcion)
        assert.equal(result.ejecucion.planificacion.titulo, plan.titulo)
        assert.equal(result.ejecucion.imputaciones[0].contratoId, contract.id)
        assert.deepEqual(calls, ['lectura', 'escritura']); assert.equal(bodyReads, 1)
        assert.deepEqual(trace.slice(0, 3), ['acl:lectura', 'acl:escritura', 'body'])
        if (action === 'crearEjecucion') {
          assert.equal(dataQueries, 0); assert.equal(dataWrites, 2)
          assert.deepEqual(writes.map(item => item.operation), ['execution.create', 'plan.update'])
          assert.equal(writes[0].args.data.costeHora, null); assert.equal(writes[0].args.data.costeTotal, null)
          assert.deepEqual(writes[1].args, { where: { id: plan.id }, data: { estado: 'ejecutada' } })
        } else {
          assert.equal(dataQueries, 1); assert.equal(dataWrites, 1)
          assert.deepEqual(trace.slice(3), ['query:execution.findUnique', 'write:execution.update'])
          assert.equal(writes[0].args.data.costeHora, undefined); assert.equal(writes[0].args.data.costeTotal, undefined)
          assert.equal(writes[0].args.data.pendienteImputar, 2)
        }
      }
    }
  })
  await check('non-SA add/update rate responses retain public billing but never ORM costs/payroll/unknown fields', async () => {
    for (const primary of ['ADMIN', 'GERENTE']) {
      for (const action of ['addTarifaConversion', 'updateTarifaConversion']) {
        reset(); role = primary
        const result = await (await mutation('POST', postBody(action))).json()
        assert.equal(result.success, true); noPrivate(result)
        assert.equal(result.tarifa.id, rate.id); assert.equal(result.tarifa.concepto, rate.concepto)
        assert.equal(result.tarifa.factorConversion, 4); assert.equal(result.tarifa.precioFacturacion, 42)
        assert.deepEqual(calls, ['lectura', 'escritura']); assert.equal(bodyReads, 1)
        if (action === 'addTarifaConversion') {
          assert.equal(dataQueries, 1); assert.equal(dataWrites, 2)
          assert.deepEqual(trace, ['acl:lectura', 'acl:escritura', 'body', 'query:rate.findFirst', 'write:rate.update', 'write:rate.create'])
          assert.deepEqual(writes[0].args, { where: { id: rate.id }, data: { fechaHasta: new Date('2026-11-30T00:00:00Z') } })
          assert.equal(writes[1].args.data.costeHora, null)
        } else {
          assert.equal(dataQueries, 0); assert.equal(dataWrites, 1); assert.equal(writes[0].operation, 'rate.update')
          assert.equal('costeHora' in writes[0].args.data, false)
        }
      }
    }
  })
  await check('POST cost visibility uses second live primary role, not SA claims, and keeps exact authorized costs', async () => {
    for (const action of ['crearEjecucion', 'actualizarEjecucion', 'addTarifaConversion', 'updateTarifaConversion']) {
      reset(); role = 'SUPER_ADMIN'
      const result = await (await mutation('POST', { ...postBody(action), costeHora: '98765.43' })).json()
      const projected = result.ejecucion ?? result.tarifa
      assert.equal(projected.costeHora, execution.costeHora)
      if (result.ejecucion) assert.equal(projected.costeTotal, execution.costeTotal)
      for (const field of Object.keys(privateFuture)) assert.equal(field in projected, false, field)
      assert.deepEqual(calls, ['lectura', 'escritura']); assert.ok(dataWrites > 0)
      const operation = action === 'crearEjecucion' ? 'execution.create' : action === 'actualizarEjecucion' ? 'execution.update' : action === 'addTarifaConversion' ? 'rate.create' : 'rate.update'
      assert.equal(writes.find(item => item.operation === operation)!.args.data.costeHora, execution.costeHora)
      reset(); role = 'SUPER_ADMIN'; writeRole = 'ADMIN'
      noPrivate(await (await mutation('POST', postBody(action))).json()); assert.ok(dataWrites > 0)
    }
  })
  await check('DELETE succeeds only after V+E for both types and never returns deleted private records', async () => {
    for (const primary of ['ADMIN', 'SUPER_ADMIN']) {
      for (const type of ['planificacion', 'ejecucion']) {
        reset(); role = primary
        const result = await (await mutation('DELETE', {}, 200, {}, `${API}?type=${type}&id=synthetic-id`)).json()
        assert.deepEqual(result, { success: true }); noPrivate(result)
        assert.equal(dataQueries, 0); assert.equal(dataWrites, 1); assert.equal(bodyReads, 0)
        assert.deepEqual(calls, ['lectura', 'escritura'])
        assert.deepEqual(writes, [{ operation: type === 'planificacion' ? 'plan.delete' : 'execution.delete', args: { where: { id: 'synthetic-id' } } }])
        assert.deepEqual(trace, ['acl:lectura', 'acl:escritura', `write:${writes[0].operation}`])
      }
    }
  })
  await check('POST/DELETE generic catches hide injected ACL/body/query/write errors with proven failure paths', async () => {
    const oldError = console.error; console.error = () => undefined
    try {
      for (const method of ['POST', 'DELETE'] as const) {
        for (const capability of ['lectura', 'escritura']) {
          reset(); throwAcl = capability
          const result = await (await mutation(method, postBody('crearEjecucion'), 500)).json()
          assert.deepEqual(result, { error: 'No se pudo completar la operación de Actualizaciones.' }); noPrivate(result)
          assert.equal(injectedFailures, 1); noBusiness(capability === 'lectura' ? ['lectura'] : ['lectura', 'escritura'])
        }
      }
      reset(); throwBody = true
      const malformed = await (await mutation('POST', postBody('crearEjecucion'), 500)).json()
      assert.deepEqual(malformed, { error: 'No se pudo completar la operación de Actualizaciones.' }); noPrivate(malformed)
      assert.equal(injectedFailures, 1); noBusiness(['lectura', 'escritura'], 1)
      for (const action of ['actualizarEjecucion', 'addTarifaConversion']) {
        reset(); throwData = true
        const result = await (await mutation('POST', postBody(action), 500)).json()
        assert.deepEqual(result, { error: 'No se pudo completar la operación de Actualizaciones.' }); noPrivate(result)
        assert.equal(injectedFailures, 1); assert.equal(dataQueries, 1); assert.equal(dataWrites, 0)
      }
      for (const action of ['crearEjecucion', 'actualizarEjecucion', 'addTarifaConversion', 'updateTarifaConversion']) {
        reset(); throwWrite = true
        const result = await (await mutation('POST', postBody(action), 500)).json()
        assert.deepEqual(result, { error: 'No se pudo completar la operación de Actualizaciones.' }); noPrivate(result)
        assert.equal(injectedFailures, 1); assert.equal(dataWrites, 1)
      }
      for (const type of ['planificacion', 'ejecucion']) {
        reset(); throwWrite = true
        const result = await (await mutation('DELETE', {}, 500, {}, `${API}?type=${type}&id=synthetic-id`)).json()
        assert.deepEqual(result, { error: 'No se pudo completar la operación de Actualizaciones.' }); noPrivate(result)
        assert.equal(injectedFailures, 1); assert.equal(dataQueries, 0); assert.equal(dataWrites, 1); assert.equal(bodyReads, 0)
      }
    } finally { console.error = oldError }
  })
  await check('static mutation boundaries keep registry V+E, acting and cost guards before body/query/write', () => {
    const source = readFileSync(resolve(ROOT, 'app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts'), 'utf8')
    const helper = source.slice(source.indexOf('async function requireMutationAccess'), source.indexOf('// GET:'))
    const post = source.slice(source.indexOf('export async function POST'), source.indexOf('// DELETE'))
    const deletion = source.slice(source.indexOf('export async function DELETE'))
    function before(text: string, guard: string, operation: string) {
      const guardIndex = text.indexOf(guard), operationIndex = text.indexOf(operation)
      assert.ok(guardIndex >= 0, `Missing guard: ${guard}`)
      assert.ok(operationIndex > guardIndex, `Missing/misordered operation: ${operation}`)
    }
    before(helper, "req.headers.has('x-io-acting-session')", 'await requireArea4Capability')
    for (const guard of ["match.section.key !== 'draxton-actualizaciones'", "!match.surface.actions.includes('V')", "!match.surface.actions.includes('E')"]) before(helper, guard, 'await requireArea4Capability')
    before(helper, "'lectura', path", 'if (lectura.session.impersonation)')
    before(helper, 'if (lectura.session.impersonation)', "'escritura', path")
    assert.ok(helper.includes('escritura.session.impersonation || escritura.principal.id !== lectura.principal.id'))
    before(post, 'await requireMutationAccess(req)', 'await req.json()')
    before(post, "if ('response' in access)", 'await req.json()')
    before(post, '!canSeeCosts && body.costeHora !== undefined', 'switch (action)')
    const operations = [...post.matchAll(/await prisma\.[\w]+\.[\w]+/g)]
    assert.ok(operations.length > 0)
    for (const operation of operations) before(post, '!canSeeCosts && body.costeHora !== undefined', operation[0])
    for (const projection of ['projectActualizacionEjecucion(ejec, canSeeCosts)', 'projectActualizacionTarifa(tarifa, canSeeCosts)', 'projectActualizacionTarifa(updated, canSeeCosts)']) assert.ok(post.includes(projection), projection)
    before(deletion, 'await requireMutationAccess(req)', 'const { searchParams }')
    before(deletion, "if ('response' in access)", 'await prisma.actualizacionPlanificada.delete')
    before(deletion, "if ('response' in access)", 'await prisma.actualizacionEjecucion.delete')
    for (const method of [post, deletion]) {
      const caught = method.slice(method.lastIndexOf('} catch (error: any)'))
      assert.ok(caught.includes("error: 'No se pudo completar la operación de Actualizaciones.'"))
      assert.ok(!/error\.(message|stack)|JSON\.stringify\(error\)/.test(caught))
    }
  })
  await check('GET uses existing registry V and omits execution/rate/KPI costs for primary non-SA', async () => {
    reset()
    const result = await (await response(list, `${API}?anio=2026`)).json()
    noPrivate(result)
    assert.equal(result.kpis.totalHoras, 3); assert.equal(result.kpis.totalHorasContrato, 12)
    assert.equal(result.kpis.horasImputadasContrato, 4); assert.equal(result.kpis.horasPendientesContrato, 8)
    assert.equal(result.tarifasConversion[0].factorConversion, 4)
    assert.deepEqual(calls, ['lectura']); assert.ok(dataQueries > 0)
  })
  await check('GET preserves exact stored costs for live primary SA but not claims/secondary roles', async () => {
    reset(); role = 'SUPER_ADMIN'
    const result = await (await response(list, `${API}?anio=2026`)).json()
    assert.equal(result.ejecuciones[0].costeHora, execution.costeHora)
    assert.equal(result.ejecuciones[0].costeTotal, execution.costeTotal)
    assert.equal(result.tarifasConversion[0].costeHora, rate.costeHora)
    assert.equal(result.kpis.totalCoste, execution.costeTotal)
  })
  await check('both GETs reject inactive/denied/acting sessions and headers before data queries', async () => {
    for (const [route, path] of [[list, API], [report, `${API}/informe?tipo=cliente`]] as const) {
      for (const header of ['x-io-acting-session', 'next-action']) {
        reset(); await response(route, path, 403, { [header]: 'synthetic' }); assert.equal(dataQueries, 0); assert.deepEqual(calls, [])
      }
      reset(); active = false; await response(route, path, 401); assert.equal(dataQueries, 0)
      reset(); allowedRead = false; await response(route, path, 403); assert.equal(dataQueries, 0)
      reset(); role = 'SUPER_ADMIN'; impersonating = true; await response(route, path, 403); assert.equal(dataQueries, 0)
    }
    reset(); await response(list, '/api/admin/clientes/ggcc/draxton/actuaciones-facturables', 403); assert.equal(dataQueries, 0); assert.deepEqual(calls, [])
  })
  await check('internal/default/unknown report is denied to non-SA before business queries', async () => {
    for (const suffix of ['', '?tipo=interno', '?tipo=unknown', '?tipo=CLIENTE']) {
      reset(); const denied = await (await response(report, `${API}/informe${suffix}`, 403)).json()
      noPrivate(denied); assert.equal(dataQueries, 0); assert.deepEqual(calls, ['lectura'])
    }
  })
  await check('all authorized client reports require V+X and never contain internal costs/payroll even for SA', async () => {
    let publicHtml = ''
    for (const primary of ['ADMIN', 'GERENTE', 'SUPER_ADMIN']) {
      reset(); role = primary
      const html = await (await response(report, `${API}/informe?anio=2026&tipo=cliente`)).text()
      for (const secret of ['98765', '296296', 'Coste neto', 'Coste bruto', 'Coste total', 'nomina', 'nómina', 'CONFIDENCIAL']) assert.ok(!html.includes(secret), secret)
      assert.ok(html.includes('Trabajo sintético')); assert.ok(html.includes('Informe de Actualizaciones Programadas'))
      assert.deepEqual(calls, ['lectura', 'exportar']); assert.ok(dataQueries > 0)
      if (publicHtml) assert.equal(html, publicHtml)
      publicHtml = html
    }
    reset(); allowedExport = false; await response(report, `${API}/informe?tipo=cliente`, 403); assert.equal(dataQueries, 0)
    reset(); exportActor = 8; await response(report, `${API}/informe?tipo=cliente`, 403); assert.equal(dataQueries, 0)
  })
  await check('SA internal report remains intact with V+X and denies primary-role change between checks', async () => {
    reset(); role = 'SUPER_ADMIN'
    const html = await (await response(report, `${API}/informe?anio=2026&tipo=interno`)).text()
    assert.ok(html.includes('Coste neto tecnico: 98765.43')); assert.ok(html.includes('Coste total empresa'))
    assert.deepEqual(calls, ['lectura', 'exportar']); assert.ok(dataQueries > 0)
    reset(); role = 'SUPER_ADMIN'; exportRole = 'ADMIN'
    await response(report, `${API}/informe?tipo=interno`, 403); assert.equal(dataQueries, 0)
  })
  await check('controlled errors never echo SQL/cost payload; source guards keep auth before business queries', async () => {
    for (const [route, path] of [[list, API], [report, `${API}/informe?tipo=cliente`]] as const) {
      reset(); throwData = true
      const oldError = console.error; console.error = () => undefined
      try { noPrivate(await (await response(route, path, 500)).json()) } finally { console.error = oldError }
      assert.equal(injectedFailures, 1); assert.equal(dataQueries, 1); assert.equal(dataWrites, 0)
    }
    for (const path of ['app/api/admin/clientes/ggcc/draxton/actualizaciones/route.ts', 'app/api/admin/clientes/ggcc/draxton/actualizaciones/informe/route.ts']) {
      const source = readFileSync(resolve(ROOT, path), 'utf8')
      const firstQuery = source.indexOf('await prisma.actualizacion')
      assert.ok(source.indexOf('await requireArea4Capability') >= 0)
      assert.ok(source.indexOf('if (auth.session.impersonation)') >= 0)
      assert.ok(firstQuery > source.indexOf('await requireArea4Capability'))
      assert.ok(firstQuery > source.indexOf('if (auth.session.impersonation)'))
      assert.ok(source.includes("match.section.key !== 'draxton-actualizaciones'"))
      assert.ok(!source.includes('ACTUACIONES_AREA'))
      assert.ok(!source.includes('nomina:')); assert.ok(!source.includes('pagadoNomina:'))
      if (path.includes('/informe/')) {
        assert.ok(source.indexOf("'exportar', path") >= 0)
        assert.ok(source.indexOf("tipoInforme !== 'cliente' && !actualizacionesPrivateDataAllowed(auth.principal)") >= 0)
        assert.ok(firstQuery > source.indexOf("'exportar', path"))
        assert.ok(firstQuery > source.indexOf("tipoInforme !== 'cliente' && !actualizacionesPrivateDataAllowed(auth.principal)"))
        const clientTemplate = source.slice(source.indexOf('function generarInformeCliente'))
        assert.ok(!/coste|nomina|nómina|JSON\.stringify/i.test(clientTemplate))
        assert.ok(source.includes('ejecuciones: ejecucionesCliente'))
        assert.ok(source.includes('porMes: porMesCliente'))
      }
    }
    assert.equal(networkAttempts, 0)
  })
  console.log(`OK privacidad legacy Actualizaciones: ${groups} grupos; requests sintéticas GET=${getRequests}, POST=${postRequests}, DELETE=${deleteRequests}; red/BD/usuarios/sesiones reales: 0. No verifica proveedor real, PostgreSQL, persistencia/atomicidad ni navegador.`)
}

if (!process.argv.includes(CHILD)) {
  const child = spawnSync(process.execPath, [...process.execArgv, resolve(__dirname, 'test-draxton-actualizaciones-privacy.ts'), CHILD], {
    cwd: ROOT, env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home/ubuntu', TZ: 'UTC', NODE_ENV: 'test' }, stdio: 'inherit', timeout: 120_000,
  })
  if (child.error) throw child.error
  if (child.signal || child.status === null) throw new Error('Synthetic child did not finish normally')
  process.exitCode = child.status
} else run().catch(error => { console.error(error); process.exitCode = 1 })
