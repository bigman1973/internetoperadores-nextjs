/** Pruebas ISP manda: fixture exclusivamente en memoria; ninguna BD, red ni credencial real. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import * as crypto from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import * as policy from '../lib/isp-origen-policy'
import * as ownerPolicy from '../lib/area4/policy'
import * as staging from '../lib/area4/crm-staging-import'
import * as audit from '../lib/area4/audit'
import * as importCore from '../lib/crm-isp-import-core'
import type { IspMandaAuthorization } from '../lib/area1-isp-manda'

const baselineEnv = {
  NODE_ENV: 'test', AREA4_OWNER_USER_ID: '7', DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@127.0.0.1:1/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  IO_PRODUCTION_READ_ONLY: '0', FINANCE_DEPLOYMENT_READ_ONLY: '0',
}
const env: Record<string, string> = { ...baselineEnv }
const forbiddenIo = () => { throw new Error('BD_RED_CREDENCIALES_PROHIBIDAS') }
let session: any = { user: { id: '7', userType: 'admin', email: 'owner@synthetic.invalid' } }
const authorize: IspMandaAuthorization = async db => {
  const principal = await db.usuarioAdmin.findUnique({ where: { id: Number(session?.user?.id) }, select: { id: true, activo: true, rol: true, roles: true } })
  return principal ? { ok: true, principal, session } : { ok: false, response: { status: 401 } as any }
}
const dependencies: Record<string, any> = {
  'node:crypto': crypto, 'node:async_hooks': { AsyncLocalStorage },
  './isp-origen-policy': policy, './crm-isp-import-core': importCore,
  './area4/policy': { isArea4Owner: (principal: any) => ownerPolicy.isArea4Owner(principal, env) },
  './area4/crm-staging-import': { area4CrmStagingImportEnabled: () => staging.area4CrmStagingImportEnabled(env) },
  './area4/audit': audit, './area4/live-admin': { requireArea4Owner: authorize },
}
function load(path: string): any {
  const module: any = { exports: {} }
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, require(name: string) {
    if (!(name in dependencies)) throw new Error(`DEPENDENCIA_NO_PERMITIDA:${name}`)
    return dependencies[name]
  }, process: { env }, Date, Buffer, Map, Set, console, fetch: forbiddenIo }, { filename: path })
  return module.exports
}
const source = dependencies['./isp-origen-server'] = load('lib/isp-origen-server.ts')
const core = dependencies['./area1-isp-manda-core'] = load('lib/area1-isp-manda-core.ts')
const service = load('lib/area1-isp-manda.ts') as typeof import('../lib/area1-isp-manda')

const stamp = () => new Date('2026-11-30T10:00:00.000Z')
function cliente(id: string, overrides: any = {}) {
  return { id, ispClienteId: id.slice(1), codigo: `C${id.slice(1)}`, nombre: `Cuenta ISP ${id} SL`, nombreComercial: null,
    cif: 'B12345678', nif: null, docNormalizado: 'B12345678', segmentoCrm: 'EMPRESA', personaFisica: false,
    clienteWebId: null, crmEmpresaId: null, crmContactoId: null, presenteEnUltimoFichero: true, fechaFin: null,
    baneado: false, huella: `source-${id}`, updatedAt: stamp(), email: `${id}@synthetic.invalid`, emails: [],
    telefono: '900000000', movil: null, domicilio: 'Calle Ficticia', numero: '1', piso: null, puerta: null,
    codigoPostal: '00000', municipio: 'Ciudad Ficticia', provincia: 'Provincia', pais: 'ES',
    estadoMarketing: 'BAJA', bajaMarketingMotivo: 'BAJA_LOCAL_ACREDITADA', bajaMarketingAt: stamp(), ...overrides }
}
function empresa(id: string, overrides: any = {}) {
  return { id, nombre: 'Empresa Histórica SL', nombreComercial: null, nif: 'B22222222', nifNormalizado: 'B22222222',
    segmentoCrm: 'EMPRESA', activo: true, updatedAt: stamp(), email: 'historico@synthetic.invalid',
    descripcion: 'NO TOCAR HISTÓRICO', propiedadesHubspot: { legal: 'memoria histórica' }, ...overrides }
}
function propuesta(id: string, row: string, tipo: string, destino: string, overrides: any = {}) {
  return { id, ispClienteRowId: row, tipo, destinoId: destino, motivo: tipo.startsWith('CREAR') ? 'SIN_CANDIDATO' : 'NIF',
    confianza: 'ALTA', estado: 'PENDIENTE', updatedAt: stamp(), ...overrides }
}
type State = { clientes: any[]; empresas: any[]; contactos: any[]; web: any[]; propuestas: any[]; empresaWeb: any[]; titulares: any[]; audit: any[]; users: any[] }
function semilla(): State {
  return {
    clientes: [cliente('r1'), cliente('r2', { nombre: 'Fiscal Exacta SL', cif: 'B22222222', docNormalizado: 'B22222222' }),
      cliente('r3', { nombre: 'Titular Autónomo', personaFisica: true, cif: null, nif: '12345678Z', docNormalizado: '12345678Z' }),
      cliente('r4', { nombre: 'Particular ISP', personaFisica: true, segmentoCrm: 'PARTICULAR', cif: null, nif: '23456789D', docNormalizado: '23456789D' })],
    empresas: [empresa('e2', { nombre: 'Fiscal Exacta SL' }), empresa('eOld', { activo: false, nif: 'B99999999', nifNormalizado: 'B99999999' })],
    contactos: [{ id: 'hOld', objectTypeId: '0-1', hubspotId: 'historical', nombre: 'Contacto Histórico', email: 'viejo@synthetic.invalid',
      clienteWebId: null, segmentoCrm: 'PARTICULAR', updatedAt: stamp(), propiedades: { cif_empresa: 'B12345678' },
      propiedadesLocales: { noCambiar: 'histórico' }, notasInternas: 'Conservar todo' }],
    web: [], propuestas: [propuesta('v1', 'r1', 'CREAR_EMPRESA', 'nuevo'), propuesta('v1s', 'r1', 'CRM_EMPRESA', 'eOld', { confianza: 'BAJA', motivo: 'EMAIL' }),
      propuesta('v2', 'r2', 'CRM_EMPRESA', 'e2'), propuesta('v3', 'r3', 'CREAR_EMPRESA', 'nuevo'),
      propuesta('v3c', 'r3', 'CREAR_CONTACTO', 'nuevo'), propuesta('v4', 'r4', 'CREAR_CONTACTO', 'nuevo'),
      propuesta('vHistory', 'r2', 'CRM_EMPRESA', 'eOld', { estado: 'DESCARTADO' })],
    empresaWeb: [], titulares: [], audit: [], users: [{ id: 7, activo: true, rol: 'SUPER_ADMIN', roles: [] }],
  }
}
function match(row: any, where: any = {}): boolean {
  return Object.entries(where).every(([k, v]: any) => {
    if (k === 'AND') return v.every((w: any) => match(row, w))
    if (k === 'OR') return v.some((w: any) => match(row, w))
    if (k === 'empresaId_contactoId') return match(row, v)
    if (v && typeof v === 'object' && 'path' in v) return v.path.reduce((r: any, p: string) => r?.[p], row[k]) === v.equals
    if (v && typeof v === 'object' && 'in' in v) return v.in.includes(row[k])
    if (v && typeof v === 'object' && 'not' in v) return row[k] !== v.not
    return row[k] === v
  })
}
const selectRow = (row: any, select: any) => select ? Object.fromEntries(Object.keys(select).filter(k => select[k]).map(k => [k, row[k]])) : { ...row }
function memDb(options: { failAt?: string; failCode?: string; zeroAt?: string; beforeTx?: (s: State) => void; authBeforeTx?: () => void } = {}) {
  let state = semilla(), sequence = 0
  let simulating = false, simulations = 0
  const events: string[] = []
  const mapping = { ispClienteArea1: 'clientes', crmEmpresa: 'empresas', crmRegistroHubspot: 'contactos', clienteWeb: 'web',
    ispVinculoArea1: 'propuestas', crmEmpresaCliente: 'empresaWeb', crmEmpresaContacto: 'titulares', auditoriaPermisosArea4: 'audit', usuarioAdmin: 'users' } as const
  function api(inTx: boolean) {
    const result: any = {}
    for (const [model, table] of Object.entries(mapping)) {
      const read = async (args: any = {}) => {
        if (inTx && !simulating) events.push(`${model}.read`)
        let rows = state[table as keyof State].filter(r => match(r, args.where))
        const order = Array.isArray(args.orderBy) ? args.orderBy : args.orderBy ? [args.orderBy] : []
        rows = [...rows].sort((a, b) => {
          for (const o of order) for (const [k, direction] of Object.entries(o)) {
            if (a[k] !== b[k]) return (a[k] < b[k] ? -1 : 1) * (direction === 'desc' ? -1 : 1)
          }
          return 0
        })
        return rows.slice(args.skip || 0, (args.skip || 0) + (args.take ?? rows.length)).map(r => selectRow(r, args.select))
      }
      result[model] = {
        findMany: async (args: any = {}) => {
          if (['ispClienteArea1', 'crmEmpresa', 'crmRegistroHubspot', 'clienteWeb', 'ispVinculoArea1', 'crmEmpresaCliente'].includes(model) && args.take === service.ISP_MANDA_TAKE) {
            assert.ok(Number.isInteger(args.skip)); assert.ok(args.orderBy); assert.ok(args.select)
          }
          return read(args)
        },
        findUnique: async (args: any) => (await read(args))[0] || null,
        findFirst: async (args: any) => (await read(args))[0] || null,
      }
      for (const action of ['create', 'updateMany']) {
        const write = async (args: any) => {
          assert.equal(simulating, false, 'simulación nunca escribe')
          assert.ok(inTx, 'nunca escrituras fuera de TX')
          events.push(`${model}.${action}`)
          if (options.failAt === `${model}.${action}`) throw Object.assign(new Error('fallo ficticio sin PII'), { code: options.failCode || 'P2034' })
          if (options.zeroAt === `${model}.${action}`) return { count: 0 }
          if (action === 'create') {
            const row = { id: `created-${++sequence}`, updatedAt: stamp(), ...structuredClone(args.data) }
            if (model === 'crmEmpresaContacto') assert.ok(!state.titulares.some(r => r.empresaId === row.empresaId && r.contactoId === row.contactoId))
            if (model === 'crmEmpresaCliente') assert.ok(!state.empresaWeb.some(r => r.clienteId === row.clienteId))
            state[table as keyof State].push(row)
            return selectRow(row, args.select)
          }
          assert.ok(['ispClienteArea1', 'ispVinculoArea1'].includes(model), 'no se modifica payload histórico CRM/WEB')
          const rows = state[table as keyof State].filter(r => match(r, args.where))
          if (model === 'ispClienteArea1') assert.ok(Object.keys(args.data).every(k => ['crmEmpresaId', 'crmContactoId', 'clienteWebId'].includes(k)))
          if (model === 'ispVinculoArea1') {
            assert.equal(args.where.estado, 'PENDIENTE'); assert.ok(['CONFIRMADO', 'DESCARTADO'].includes(args.data.estado)); assert.ok(args.where.id)
          }
          for (const r of rows) Object.assign(r, structuredClone(args.data), { updatedAt: stamp() })
          return { count: rows.length }
        }
        result[model][action] = inTx ? (args: any) => source.guardPrismaIspOrigenMutation({
          model: model[0].toUpperCase() + model.slice(1), action, args, runInTransaction: true,
        }, () => write(args), { db: result }) : forbiddenIo
      }
    }
    result.$queryRaw = async (strings: TemplateStringsArray, ...values: any[]) => {
      assert.equal(simulating, false, 'simulación no adquiere fence escritura')
      assert.ok(inTx); assert.equal(strings.join('?'), 'SELECT pg_advisory_xact_lock(hashtextextended(?, 0))::text AS locked')
      assert.equal(values[0], 'isp-origen:ownership:v1'); events.push('FENCE'); return [{ locked: '' }]
    }
    return result
  }
  const db: any = api(false)
  db.$transaction = async (callback: any, opts: any) => {
    if (opts.isolationLevel === 'RepeatableRead') {
      simulating = true; simulations++
      try { return await callback(api(true)) } finally { simulating = false }
    }
    assert.equal(opts.isolationLevel, 'Serializable'); events.push('TX')
    options.beforeTx?.(state); options.authBeforeTx?.()
    const backup = structuredClone(state), tx = api(true)
    try { const r = await source.runWithIspPrismaTransaction(tx, () => callback(tx)); events.push('COMMIT'); return r }
    catch (e) { state = backup; events.push('ROLLBACK'); throw e }
  }
  db.state = () => state; db.events = events
  db.simulations = () => simulations
  return db
}
const input = (hash: string) => ({ actorId: 7, actor: 'owner@synthetic.invalid', hashEsperado: hash })
const onlyWrites = (db: any) => db.events.filter((e: string) => /\.(create|updateMany)$/.test(e))
const clone = (v: any) => structuredClone(v)
let passed = 0
async function test(name: string, fn: () => any) {
  Object.keys(env).forEach(k => delete env[k]); Object.assign(env, baselineEnv)
  session = { user: { id: '7', userType: 'admin', email: 'owner@synthetic.invalid' } }
  await fn(); passed++; console.log(`ok ${name}`)
}

async function main() {
  await test('simulación pura/read-only + snapshot ISO completo; CIF HubSpot nunca documento personal', async () => {
    const db = memDb(), before = JSON.stringify(db.state()), plan = await service.simularReglaIspManda(db)
    assert.equal(JSON.stringify(db.state()), before); assert.equal(db.events.length, 0)
    assert.equal(db.simulations(), 1, 'snapshot bajo RepeatableRead sin fence')
    assert.match(plan.hash, /^[a-f0-9]{64}$/)
    const snap = await service.cargarSnapshotIspManda(db)
    assert.equal(snap.contactos[0].documentoPersonal, null); assert.equal(snap.contactos[0].nif, null)
    assert.equal(snap.propuestas.length, db.state().propuestas.length); assert.equal(snap.empresas.length, 2)
    assert.equal(snap.clientes[0].updatedAt, stamp().toISOString()); assert.equal((snap.clientes[0] as any).bajaMarketingAt, stamp().toISOString())
    assert.equal(snap.clientes[0].estadoMarketing, 'BAJA')
    assert.notEqual(core.planificarReglaIspManda({ ...snap, fechaReferencia: '2099-01-01' }).hash, plan.hash)
  })
  await test('éxito atómico: nombres ISP, conteos reales, titular autónomo explícito y recibo sin PII', async () => {
    const db = memDb(), history = clone({ empresas: db.state().empresas, contactos: db.state().contactos, p: db.state().propuestas.at(-1) })
    const plan = await service.simularReglaIspManda(db), r = await service.confirmarReglaIspManda(db, input(plan.hash))
    const s = db.state()
    assert.equal(r.duplicado, false)
    assert.equal(r.conteos.empresasCreadas, 2); assert.equal(r.conteos.contactosCreados, 2); assert.equal(r.conteos.fichasCreadas, 4)
    assert.equal(r.conteos.enlacesEmpresa, 3); assert.equal(r.conteos.enlacesContacto, 2); assert.equal(r.conteos.titularesAutonomosCreados, 1)
    assert.equal(r.conteos.propuestasConfirmadas, plan.resumen.propuestasConfirmar); assert.equal(r.conteos.propuestasDescartadas, plan.resumen.propuestasDescartar)
    assert.deepEqual(s.empresas.slice(0, 2), history.empresas); assert.deepEqual(s.contactos.slice(0, 1), history.contactos)
    assert.deepEqual(s.propuestas.find((p: any) => p.id === 'vHistory'), history.p)
    for (const c of s.clientes) {
      for (const p of s.propuestas.filter((p: any) => p.ispClienteRowId === c.id && p.estado === 'CONFIRMADO')) {
        if (p.tipo === 'CREAR_EMPRESA') assert.equal(p.destinoId, c.crmEmpresaId, 'creación apunta a empresa real')
        if (p.tipo === 'CREAR_CONTACTO') assert.equal(p.destinoId, c.crmContactoId, 'creación apunta a contacto real')
      }
      const e = s.empresas.find((e: any) => e.id === c.crmEmpresaId), h = s.contactos.find((h: any) => h.id === c.crmContactoId)
      if (e) assert.equal(e.nombre, c.nombre)
      if (h) { assert.equal(h.nombre, c.nombre); assert.equal(h.propiedadesLocales.origen, 'ISP_GESTION'); assert.equal(h.propiedadesLocales.estadoMarketing, 'BAJA'); assert.equal(h.propiedadesLocales.bajaMarketingAt, stamp().toISOString()); assert.ok(!('consentimientoNewsletter' in h)) }
    }
    assert.equal(s.titulares[0].papel, 'TITULAR'); assert.equal(s.audit.length, 1)
    const a = s.audit[0]
    assert.equal(a.origen, service.ORIGEN_REGLA_ISP_MANDA); assert.equal(a.areaCodigo, 'admin.crm'); assert.equal(a.operacion, 'CRM_IMPORTACION_ISP')
    assert.deepEqual(a.despues.conteos, clone(r.conteos)); assert.equal(a.despues.hash, plan.hash); assert.equal(a.despues.resultado, 'EXITO')
    assert.ok(!/synthetic\.invalid|Cuenta ISP|Titular Autónomo|B12345678/.test(JSON.stringify(a.despues)))
    assert.equal(db.events[1], 'FENCE'); assert.equal(db.events.at(-1), 'COMMIT')
  })
  await test('repetición mismo actor+hash: cero negocio, cero recibos incluso cohorte cambiada', async () => {
    const db = memDb(), plan = await service.simularReglaIspManda(db)
    await service.confirmarReglaIspManda(db, input(plan.hash))
    db.state().clientes[0].nombre = 'Cohorte modificada tras EXITO'
    const before = JSON.stringify(db.state()), writes = onlyWrites(db).length
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(r.duplicado, true); assert.ok(Object.values(r.conteos).every(n => n === 0))
    assert.equal(JSON.stringify(db.state()), before); assert.equal(onlyWrites(db).length, writes)
  })
  for (const [name, change] of [
    ['propuesta', (s: State) => { s.propuestas[0].motivo = 'CAMBIO' }],
    ['destino', (s: State) => { s.empresas[0].nombre = 'Razón fiscal distinta' }],
    ['destino timestamp', (s: State) => { s.empresas[1].updatedAt = new Date('2026-12-01') }],
    ['fuente nombre', (s: State) => { s.clientes[0].nombre = 'ISP cambió' }],
    ['fuente marketing', (s: State) => { s.clientes[0].estadoMarketing = 'SIN_CONSENTIMIENTO' }],
    ['fuente baja metadata', (s: State) => { s.clientes[0].bajaMarketingAt = new Date('2026-12-01') }],
    ['propuesta histórica', (s: State) => { s.propuestas.at(-1)!.estado = 'CONFIRMADO' }],
  ] as const) await test(`cambia ${name} tras simular: 409 HASH_DISTINTO sin negocio/recibo`, async () => {
    const db = memDb({ beforeTx: change }), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.codigo === 'HASH_DISTINTO' && e.status === 409)
    assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
  })
  for (const failAt of ['crmRegistroHubspot.create', 'ispVinculoArea1.updateMany', 'auditoriaPermisosArea4.create']) await test(`fallo ${failAt}: rollback completo, sin retry automático`, async () => {
    const db = memDb({ failAt }), before = JSON.stringify(db.state()), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.codigo === 'CONFLICTO_SERIALIZACION' && e.status === 409)
    assert.equal(JSON.stringify(db.state()), before); assert.equal(db.events.filter((e: string) => e === 'TX').length, 1); assert.equal(db.events.at(-1), 'ROLLBACK')
  })
  for (const [name, overrides] of [
    ['producción', { VERCEL_ENV: 'production' }], ['readonly financiero', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
    ['readonly IO', { IO_PRODUCTION_READ_ONLY: '1' }], ['rama no staging', { VERCEL_GIT_COMMIT_REF: 'staging8f543e07' }],
    ['DSN producción aunque preview', { DATABASE_URL: 'postgresql://postgres:synthetic@127.0.0.1:1/railway' }],
    ['sandbox deshabilitado', { FINANCE_STAGING_SANDBOX: '0' }],
  ] as const) await test(`guard servicio rechaza ${name} sin TX ni negocio`, async () => {
    Object.assign(env, overrides); const db = memDb()
    await assert.rejects(service.confirmarReglaIspManda(db, input('0'.repeat(64))), (e: any) => e.status === 403)
    await assert.rejects(service.simularReglaIspManda(db), (e: any) => e.status === 403)
    assert.equal(db.events.length, 0)
  })
  for (const claim of [{}, { actorId: '7', targetId: '7' }, false, 0, '']) await test(`claim actuación presente ${JSON.stringify(claim)} se rechaza explícitamente`, async () => {
    session.impersonation = claim; const db = memDb()
    await assert.rejects(service.confirmarReglaIspManda(db, input('0'.repeat(64))), (e: any) => e.status === 403)
    await assert.rejects(service.simularReglaIspManda(db), (e: any) => e.status === 403)
    assert.equal(db.events.length, 0)
  })
  for (const [name, change] of [
    ['gerente', (s: State) => { s.users[0].rol = 'GERENTE' }],
    ['SA no canónico', (_: State) => { env.AREA4_OWNER_USER_ID = '8' }],
    ['owner inactivo', (s: State) => { s.users[0].activo = false }],
    ['sesión cliente', (_: State) => { session.user.userType = 'cliente' }],
  ] as const) await test(`rechazo ${name}`, async () => {
    const db = memDb(); change(db.state())
    await assert.rejects(service.confirmarReglaIspManda(db, input('0'.repeat(64))), (e: any) => e.status === 403)
    assert.equal(onlyWrites(db).length, 0)
  })
  await test('actorId o email de input no son la autoridad servidor', async () => {
    const db = memDb()
    await assert.rejects(service.confirmarReglaIspManda(db, { ...input('0'.repeat(64)), actorId: 8 }), (e: any) => e.codigo === 'ACTOR_DISTINTO')
    await assert.rejects(service.confirmarReglaIspManda(db, { ...input('0'.repeat(64)), actor: 'inventado' }), (e: any) => e.codigo === 'ACTOR_DISTINTO')
    assert.equal(db.events.length, 0)
  })
  await test('revalidación vivo dentro TX detecta revocación antes de escribir', async () => {
    const db = memDb({ beforeTx: s => { s.users[0].activo = false } }), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.status === 403)
    assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
  })
  await test('revalidación claim actuación dentro TX detecta cambio de sesión', async () => {
    const db = memDb({ authBeforeTx: () => { session.impersonation = {} } }), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.status === 403)
    assert.equal(onlyWrites(db).length, 0)
  })
  await test('injection de sesión no abre staging ni bypass producción', async () => {
    const db = memDb(), plan = await service.simularReglaIspManda(db)
    env.NODE_ENV = 'production'
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash), authorize), (e: any) => e.codigo === 'INYECCION_NO_PERMITIDA')
    assert.equal(db.events.length, 0)
  })
  await test('paginación 500+skip incluye filas posteriores al primer bloque', async () => {
    const db = memDb()
    db.state().clientes = Array.from({ length: 1001 }, (_, i) => cliente(`r${String(i).padStart(5, '0')}`))
    const snapshot = await service.cargarSnapshotIspManda(db)
    assert.equal(snapshot.clientes.length, 1001); assert.equal(snapshot.clientes.at(-1)!.id, 'r01000')
  })
  await test('overflow fail closed, nunca cohorte parcial', async () => {
    const db = memDb()
    const row = cliente('r1')
    db.ispClienteArea1.findMany = async () => Array.from({ length: 500 }, () => row)
    await assert.rejects(service.cargarSnapshotIspManda(db), (e: any) => e.codigo === 'SNAPSHOT_LIMITE_EXCEDIDO')
  })
  await test('WEB enlace sólo en fuente; dueño histórico empresa-WEB se preserva', async () => {
    const db = memDb(), c = db.state().clientes[0]
    c.clienteWebId = 11
    db.state().web.push({ id: 11, ispGestionId: c.ispClienteId, clienteIdIsp: c.ispClienteId, codigo: c.codigo, nombre: c.nombre,
      nombreComercial: null, nif: null, cif: c.cif, personaFisica: false, segmentoCrm: 'EMPRESA', activo: true, updatedAt: stamp() })
    db.state().empresaWeb.push({ empresaId: 'eOld', clienteId: 11, origen: 'HISTORICO' })
    const old = clone({ web: db.state().web, empresaWeb: db.state().empresaWeb }), plan = await service.simularReglaIspManda(db)
    await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.deepEqual(db.state().web, old.web); assert.deepEqual(db.state().empresaWeb, old.empresaWeb)
    assert.notEqual(db.state().clientes[0].crmEmpresaId, 'eOld')
  })
  await test('WEB histórico se conserva pero no se propaga a empresa/contacto nuevo sin identidad exacta simulada', async () => {
    const db = memDb()
    db.state().clientes[0].clienteWebId = 11
    db.state().clientes[3].clienteWebId = 12
    const plan = await service.simularReglaIspManda(db)
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(db.state().clientes[0].clienteWebId, 11); assert.equal(db.state().clientes[3].clienteWebId, 12)
    assert.equal(r.conteos.enlacesEmpresaWeb, 0); assert.equal(db.state().empresaWeb.length, 0)
    const contact = db.state().contactos.find((h: any) => h.id === db.state().clientes[3].crmContactoId)
    assert.equal(contact.clienteWebId, null); assert.equal(contact.vinculoClienteOrigen, null)
  })
  await test('WEB nuevo compatible se enlaza en fuente, no cambia IDs/códigos WEB', async () => {
    const db = memDb(), c = db.state().clientes[1]
    db.state().web.push({ id: 12, ispGestionId: c.ispClienteId, clienteIdIsp: c.ispClienteId, codigo: c.codigo, nombre: c.nombre,
      nombreComercial: null, nif: null, cif: c.cif, personaFisica: false, segmentoCrm: 'EMPRESA', activo: true, updatedAt: stamp() })
    db.state().propuestas.push(propuesta('v2w', c.id, 'CLIENTE_WEB', '12', { motivo: 'ID_ISP' }))
    const old = clone(db.state().web), plan = await service.simularReglaIspManda(db)
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(db.state().clientes[1].clienteWebId, 12); assert.equal(r.conteos.enlacesWeb, 1)
    assert.equal(r.conteos.enlacesEmpresaWeb, 1); assert.deepEqual(db.state().web, old)
  })
  await test('clienteIdIsp no suplanta ispGestionId ni fuerza enlace WEB en otro espacio de claves', async () => {
    const db = memDb(), c = db.state().clientes[1]
    db.state().web.push({ id: 12, ispGestionId: '999999', clienteIdIsp: c.ispClienteId, codigo: c.codigo, nombre: c.nombre,
      nombreComercial: null, nif: null, cif: null, segmentoCrm: 'EMPRESA', activo: true, updatedAt: stamp() })
    db.state().propuestas.push(propuesta('v2w', c.id, 'CLIENTE_WEB', '12', { motivo: 'ID_ISP' }))
    const snapshot = await service.cargarSnapshotIspManda(db)
    assert.equal(snapshot.web[0].ispClienteId, '999999')
    const plan = await service.simularReglaIspManda(db), old = clone(db.state().web)
    assert.ok(!plan.acciones.some(a => a.categoria === 'WEB' && a.accion === 'ENLAZAR'))
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(db.state().clientes[1].clienteWebId, null); assert.equal(r.conteos.enlacesWeb, 0)
    assert.deepEqual(db.state().web, old); assert.equal(db.state().propuestas.at(-1)!.estado, 'DESCARTADO')
  })
  await test('ID WEB correcto funciona aunque clienteIdIsp sea otro: no mezcla claves', async () => {
    const db = memDb(), c = db.state().clientes[1]
    db.state().web.push({ id: 12, ispGestionId: c.ispClienteId, clienteIdIsp: '777777', codigo: c.codigo, nombre: c.nombre,
      nombreComercial: null, nif: null, cif: null, segmentoCrm: 'EMPRESA', activo: true, updatedAt: stamp() })
    db.state().propuestas.push(propuesta('v2w', c.id, 'CLIENTE_WEB', '12', { motivo: 'ID_ISP' }))
    const plan = await service.simularReglaIspManda(db)
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(db.state().clientes[1].clienteWebId, 12); assert.equal(r.conteos.enlacesWeb, 1)
  })
  await test('documentos WEB contradictorios no desaparecen del snapshot ni autorizan enlace ID', async () => {
    const db = memDb(), c = db.state().clientes[1]
    db.state().web.push({ id: 12, ispGestionId: c.ispClienteId, codigo: c.codigo, nombre: c.nombre,
      nombreComercial: null, nif: 'B33333333', cif: c.cif, segmentoCrm: 'EMPRESA', activo: true, updatedAt: stamp() })
    db.state().propuestas.push(propuesta('v2w', c.id, 'CLIENTE_WEB', '12', { motivo: 'ID_ISP' }))
    const snapshot = await service.cargarSnapshotIspManda(db)
    assert.equal(snapshot.web[0].nif, 'B33333333'); assert.equal(snapshot.web[0].docNormalizado, c.cif)
    const plan = await service.simularReglaIspManda(db)
    assert.ok(!plan.acciones.some(a => a.categoria === 'WEB' && a.accion === 'ENLAZAR'))
  })
  await test('sin propuesta CREAR: crea ficha por acción explícita sin inventar propuesta ni campos', async () => {
    const db = memDb()
    db.state().propuestas = [propuesta('vSinCrear', 'r1', 'CRM_EMPRESA', 'eOld', { motivo: 'EMAIL', confianza: 'BAJA' })]
    const plan = await service.simularReglaIspManda(db)
    assert.equal(plan.acciones.find(a => a.categoria === 'EMPRESA')!.propuestaId, null)
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(r.conteos.empresasCreadas, 1); assert.equal(r.conteos.propuestasConfirmadas, 0); assert.equal(r.conteos.propuestasDescartadas, 1)
    assert.equal(db.state().propuestas.length, 1); assert.equal(db.state().propuestas[0].destinoId, 'eOld')
    assert.equal(db.state().empresas.at(-1)!.nombre, db.state().clientes[0].nombre)
  })
  for (const zeroAt of ['ispClienteArea1.updateMany', 'ispVinculoArea1.updateMany']) await test(`update condicional count0 ${zeroAt}: rollback sin EXITO`, async () => {
    const db = memDb({ zeroAt }), before = JSON.stringify(db.state()), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.status === 409)
    assert.equal(JSON.stringify(db.state()), before); assert.equal(db.events.at(-1), 'ROLLBACK')
  })
  await test('auditoría falla por error normal: rollback negocio y recibo, no EXITO falso', async () => {
    const db = memDb({ failAt: 'auditoriaPermisosArea4.create', failCode: 'AUDIT_SYNTHETIC' })
    const before = JSON.stringify(db.state()), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.code === 'AUDIT_SYNTHETIC')
    assert.equal(JSON.stringify(db.state()), before); assert.equal(db.state().audit.length, 0)
  })
  console.log(`\n${passed} pruebas OK; BD/red/credenciales/commits/build/push: 0`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
