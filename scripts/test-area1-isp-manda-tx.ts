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
import { ispMandaEnabled } from '../lib/area4/crm-isp-manda'
import * as audit from '../lib/area4/audit'
import * as importCore from '../lib/crm-isp-import-core'
import type { IspMandaAuthorization } from '../lib/area1-isp-manda'

const baselineEnv = {
  NODE_ENV: 'test', AREA4_OWNER_USER_ID: '7', DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@127.0.0.1:1/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  AREA1_ISP_MANDA_PRODUCCION: '0', AREA1_IMPORTACIONES_PRODUCCION: '0', AREA1_VINCULOS_BLOQUE_PRODUCCION: '0',
  IO_PRODUCTION_READ_ONLY: '0', FINANCE_DEPLOYMENT_READ_ONLY: '0',
}
// Sólo texto ficticio: la forma exacta del DSN es política, nunca se abre conexión.
const productionEnv = { ...baselineEnv, NODE_ENV: 'production', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  FINANCE_STAGING_SANDBOX: '0', AREA1_ISP_MANDA_PRODUCCION: '1',
  DATABASE_URL: 'postgresql://postgres:synthetic-never-connect@yamanote.proxy.rlwy.net:34880/railway' }
const env: Record<string, string> = { ...baselineEnv }
const forbiddenIo = () => { throw new Error('BD_RED_CREDENCIALES_PROHIBIDAS') }
let now = '2026-12-01T10:00:00.000Z'
class FixtureDate extends Date {
  constructor(value?: string | number | Date) { super(value === undefined ? now : value instanceof Date ? value.getTime() : value) }
  static now() { return Date.parse(now) }
  static [Symbol.hasInstance](value: unknown) { return value instanceof Date }
}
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
  './area4/crm-isp-manda': { ispMandaEnabled: () => ispMandaEnabled(env) },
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
  }, process: { env }, Date: FixtureDate, Buffer, Map, Set, console, fetch: forbiddenIo }, { filename: path })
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
// Positivo fiscal sintético: DNI válido y nombre personal; CIF/nombre SL ya no acreditan autónomo.
function autonomo(id: string, overrides: any = {}) {
  return cliente(id, { nombre: `Persona Ficticia ${id}`, personaFisica: true, cif: null,
    nif: '12345678Z', docNormalizado: '12345678Z', ...overrides })
}
function empresa(id: string, overrides: any = {}) {
  return { id, nombre: 'Empresa Histórica SL', nombreComercial: null, nif: 'B22222222', nifNormalizado: 'B22222222',
    segmentoCrm: 'EMPRESA', activo: true, updatedAt: stamp(), email: 'historico@synthetic.invalid',
    actualizadoPor: 'HISTORICO', descripcion: 'NO TOCAR HISTÓRICO', propiedadesHubspot: { legal: 'memoria histórica' }, ...overrides }
}
function propuesta(id: string, row: string, tipo: string, destino: string, overrides: any = {}) {
  return { id, ispClienteRowId: row, tipo, destinoId: destino, motivo: tipo.startsWith('CREAR') ? 'SIN_CANDIDATO' : 'NIF',
    confianza: 'ALTA', estado: 'PENDIENTE', revisadoPor: null, revisadoAt: null, updatedAt: stamp(), ...overrides }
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
  const reads: Array<{ model: string; inTx: boolean; simulating: boolean; args: any }> = []
  const mapping = { ispClienteArea1: 'clientes', crmEmpresa: 'empresas', crmRegistroHubspot: 'contactos', clienteWeb: 'web',
    ispVinculoArea1: 'propuestas', crmEmpresaCliente: 'empresaWeb', crmEmpresaContacto: 'titulares', auditoriaPermisosArea4: 'audit', usuarioAdmin: 'users' } as const
  function api(inTx: boolean) {
    const result: any = {}
    for (const [model, table] of Object.entries(mapping)) {
      const read = async (args: any = {}) => {
        if (inTx && !simulating) events.push(`${model}.read`)
        let rows = state[table as keyof State].filter(r => match(r, args.where))
        const order = Array.isArray(args.orderBy) ? args.orderBy : args.orderBy ? [args.orderBy] : []
        if (model === 'crmEmpresaContacto') rows = rows.map(r => ({ principal: false, activo: true, papel: null,
          origen: 'LOCAL', etiquetas: null, createdAt: stamp(), updatedAt: stamp(), ...r }))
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
          if (!args.select) {
            assert.equal(args.take, service.ISP_MANDA_TAKE, 'sin select sólo paginación privada acotada')
            assert.ok(['ispClienteArea1', 'ispVinculoArea1'].includes(model), 'sólo fuentes/propuestas privadas')
          }
          if (['ispClienteArea1', 'crmEmpresa', 'crmRegistroHubspot', 'clienteWeb', 'ispVinculoArea1', 'crmEmpresaCliente', 'crmEmpresaContacto'].includes(model) && args.take === service.ISP_MANDA_TAKE) {
            assert.ok(Number.isInteger(args.skip) && args.skip >= 0); assert.ok(args.orderBy)
            if (!args.select) {
              assert.ok(inTx && !simulating, 'sin select sólo postimágenes privadas dentro de TX de escritura')
              assert.ok(['ispClienteArea1', 'ispVinculoArea1'].includes(model), 'sólo fuentes/propuestas privadas')
              assert.deepEqual(Object.keys(args.where || {}), ['id'], 'nunca lectura global sin select')
              assert.deepEqual(Object.keys(args.where.id || {}), ['in'])
              const ids = args.where.id.in
              assert.ok(Array.isArray(ids) && ids.length <= service.ISP_MANDA_MAX_FILAS)
              assert.ok(ids.every((id: any) => typeof id === 'string' && id.length > 0))
              assert.equal(new Set(ids).size, ids.length)
              assert.equal(args.orderBy.id, 'asc')
            }
          }
          reads.push({ model, inTx, simulating, args: clone(args) })
          return read(args)
        },
        findUnique: async (args: any) => {
          assert.notEqual(model, 'crmEmpresaContacto', 'titulares se deciden en plan/huella, no findUnique tras validar hash')
          return (await read(args))[0] || null
        },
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
            const row = { id: `created-${++sequence}`, updatedAt: new Date(now), ...(model === 'crmEmpresa' ? { activo: true } : {}), ...structuredClone(args.data) }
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
          for (const r of rows) Object.assign(r, structuredClone(args.data), { updatedAt: new Date(now) })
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
      try {
        const plan = await callback(api(true)); db.lastPlan = clone(plan); return plan
      } finally { simulating = false }
    }
    assert.equal(opts.isolationLevel, 'Serializable'); events.push('TX')
    options.beforeTx?.(state); options.authBeforeTx?.()
    const backup = structuredClone(state), tx = api(true)
    try {
      const r = await source.runWithIspPrismaTransaction(tx, () => callback(tx))
      if (r?.ok && !r.duplicado) assertManifest(backup, state, r, db.lastPlan)
      events.push('COMMIT'); return r
    }
    catch (e) { state = backup; events.push('ROLLBACK'); throw e }
  }
  db.state = () => state; db.events = events; db.reads = reads
  db.simulations = () => simulations
  return db
}
const input = (hash: string) => ({ actorId: 7, actor: 'owner@synthetic.invalid', hashEsperado: hash })
const onlyWrites = (db: any) => db.events.filter((e: string) => /\.(create|updateMany)$/.test(e))
const clone = (v: any) => structuredClone(v)
function huella(row: any): string {
  const canonical = (v: any): any => v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.map(canonical)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v
  return crypto.createHash('sha256').update(JSON.stringify(canonical(row))).digest('hex')
}
const sorted = (rows: any[]) => rows.map(r => JSON.stringify(r)).sort()
function assertManifest(before: State, after: State, result: any, plan: any) {
  assert.equal(after.audit.length, before.audit.length + 1, 'un único recibo EXITO')
  const receipt = after.audit.at(-1)!.despues, manifest = receipt.manifest
  assert.equal(receipt.resultado, 'EXITO'); assert.equal(receipt.lote, result.hash)
  assert.equal(manifest.version, 1); assert.equal(manifest.lote, result.hash)
  assert.deepEqual(Object.keys(manifest).sort(), ['enlaces', 'fichas', 'fuentesPost', 'lote', 'propuestas', 'relaciones', 'version'])
  assert.deepEqual(receipt.conteos, clone(result.conteos))
  const fichas: any[] = []
  for (const [table, modelo] of [['empresas', 'CrmEmpresa'], ['contactos', 'CrmRegistroHubspot']] as const) {
    for (const old of before[table]) assert.deepEqual(after[table].find(r => r.id === old.id), old, 'ficha previa intacta, sin marcador nuevo')
    const nuevas = after[table].filter(r => !before[table].some(old => old.id === r.id))
    assert.equal(nuevas.length, table === 'empresas' ? result.conteos.empresasCreadas : result.conteos.contactosCreados)
    for (const row of nuevas) {
      if (table === 'empresas') assert.equal(row.actualizadoPor, `${service.ORIGEN_REGLA_ISP_MANDA}:lote:${result.hash}`)
      else assert.deepEqual(row.propiedadesLocales.ispManda, { lote: result.hash, version: result.version, estado: 'APLICADO' })
      fichas.push({ modelo, id: row.id, huellaPost: huella(row) })
    }
  }
  assert.deepEqual(sorted(manifest.fichas), sorted(fichas)); assert.equal(fichas.length, result.conteos.fichasCreadas)
  assert.deepEqual(after.web, before.web, 'WEB histórico jamás recibe payload ni marcador')
  const enlaces: any[] = [], fuentesPost: any[] = []
  for (const old of before.clientes) {
    const row = after.clientes.find(r => r.id === old.id)!, expected = clone(old)
    for (const campo of ['crmEmpresaId', 'crmContactoId', 'clienteWebId']) {
      if (row[campo] !== old[campo]) {
        assert.equal(old[campo], null, 'delta aditivo desde null, sin reemplazo de FK')
        assert.ok(row[campo] != null)
        enlaces.push({ ispClienteRowId: row.id, campo, antes: null, despues: row[campo] }); expected[campo] = row[campo]
      }
    }
    if (enlaces.some(e => e.ispClienteRowId === row.id)) {
      expected.updatedAt = row.updatedAt; fuentesPost.push({ id: row.id, huellaPost: huella(row) })
    }
    assert.deepEqual(row, expected, 'fuente sólo recibe las FK declaradas y timestamp')
  }
  assert.deepEqual(sorted(manifest.enlaces), sorted(enlaces)); assert.deepEqual(sorted(manifest.fuentesPost), sorted(fuentesPost))
  for (const [campo, count] of [['crmEmpresaId', 'enlacesEmpresa'], ['crmContactoId', 'enlacesContacto'], ['clienteWebId', 'enlacesWeb']]) {
    assert.equal(enlaces.filter(e => e.campo === campo).length, result.conteos[count])
  }
  const relaciones: any[] = []
  for (const [table, modelo, key, count] of [
    ['empresaWeb', 'CrmEmpresaCliente', 'clienteId', 'enlacesEmpresaWeb'],
    ['titulares', 'CrmEmpresaContacto', 'contactoId', 'titularesAutonomosCreados'],
  ] as const) {
    for (const old of before[table]) assert.deepEqual(after[table].find(r => r.empresaId === old.empresaId && r[key] === old[key]), old)
    const nuevas = after[table].filter(r => !before[table].some(old => old.empresaId === r.empresaId && old[key] === r[key]))
    assert.equal(nuevas.length, result.conteos[count])
    for (const row of nuevas) relaciones.push({ modelo, empresaId: row.empresaId, [key]: row[key], huellaPost: huella(row) })
  }
  assert.deepEqual(sorted(manifest.relaciones), sorted(relaciones), 'no incluir relaciones preexistentes en el manifiesto')
  assert.ok(plan && plan.hash === result.hash, 'recibo corresponde al plan revisado')
  assert.equal(plan.relaciones.length, relaciones.length, 'ninguna relación fuera del plan')
  for (const planned of plan.relaciones) {
    const empresa = plan.acciones.find((a: any) => a.key === planned.empresaAccionKey)
    const destino = plan.acciones.find((a: any) => a.key === planned.destinoAccionKey)
    assert.ok(empresa && destino && empresa.accion !== 'CONSERVAR' && destino.accion !== 'CONSERVAR', 'CONSERVAR no desencadena relaciones')
    const c = after.clientes.find(r => r.id === planned.ispClienteRowId)!
    const key = planned.tipo === 'TITULAR' ? 'contactoId' : 'clienteId'
    const modelo = planned.tipo === 'TITULAR' ? 'CrmEmpresaContacto' : 'CrmEmpresaCliente'
    assert.equal(relaciones.filter(r => r.modelo === modelo && r.empresaId === c.crmEmpresaId
      && r[key] === (key === 'contactoId' ? c.crmContactoId : c.clienteWebId)).length, 1, 'efecto exacto de cada relación planificada')
  }
  const propuestas: any[] = []
  for (const old of before.propuestas) {
    const row = after.propuestas.find(r => r.id === old.id)!
    if (old.estado !== row.estado) {
      assert.equal(old.estado, 'PENDIENTE')
      assert.deepEqual(row, { ...old, estado: row.estado, destinoId: row.destinoId, revisadoPor: row.revisadoPor,
        revisadoAt: row.revisadoAt, updatedAt: row.updatedAt }, 'sólo los campos de revisión/destino pueden cambiar')
      propuestas.push({ id: row.id, antes: { estado: old.estado, destinoId: old.destinoId,
        revisadoPor: old.revisadoPor ?? null, revisadoAt: old.revisadoAt?.toISOString() ?? null }, huellaPost: huella(row) })
    } else assert.deepEqual(row, old, 'propuesta resuelta o no modificada intacta')
  }
  assert.equal(after.propuestas.length, before.propuestas.length, 'nunca inventa propuestas')
  assert.equal(propuestas.length, result.conteos.propuestasConfirmadas + result.conteos.propuestasDescartadas)
  assert.deepEqual(sorted(manifest.propuestas), sorted(propuestas), 'preimagen de revisión original y huella de postimagen real')
}
function assertSinMarcadores(state: State) {
  assert.ok(state.empresas.every(e => !String(e.actualizadoPor).startsWith(`${service.ORIGEN_REGLA_ISP_MANDA}:lote:`)))
  assert.ok(state.contactos.every(c => c.propiedadesLocales?.ispManda == null))
}
let passed = 0
async function test(name: string, fn: () => any) {
  Object.keys(env).forEach(k => delete env[k]); Object.assign(env, baselineEnv)
  session = { user: { id: '7', userType: 'admin', email: 'owner@synthetic.invalid' } }
  now = '2026-12-01T10:00:00.000Z'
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
    const loaders = db.reads.filter((r: any) => r.args.take === service.ISP_MANDA_TAKE)
    assert.ok(loaders.length >= 6); assert.ok(loaders.every((r: any) => r.args.select))
    const companySelect = loaders.find((r: any) => r.model === 'crmEmpresa').args.select
    assert.ok(!companySelect.propiedadesHubspot && !companySelect.email && !companySelect.actualizadoPor)
    const contactSelect = loaders.find((r: any) => r.model === 'crmRegistroHubspot').args.select
    assert.ok(!contactSelect.propiedades && !contactSelect.propiedadesLocales && !contactSelect.email)
    for (const args of [{ take: service.ISP_MANDA_TAKE, skip: 0, orderBy: { id: 'asc' } },
      { where: { id: { in: ['r1'] } }, take: service.ISP_MANDA_TAKE, skip: 0, orderBy: { id: 'asc' } }]) {
      await assert.rejects(db.ispClienteArea1.findMany(args), /postimágenes privadas/)
    }
    Object.assign(env, productionEnv)
    assert.equal(ispMandaEnabled(env), true); assert.equal(staging.area4CrmStagingImportEnabled(env), false)
    assert.equal(env.AREA1_IMPORTACIONES_PRODUCCION, '0'); assert.equal(env.AREA1_VINCULOS_BLOQUE_PRODUCCION, '0')
    const prod = memDb(), productionBefore = JSON.stringify(prod.state()), productionConfig = clone(env)
    const productionPlan = await service.simularReglaIspManda(prod)
    assert.equal(JSON.stringify(prod.state()), productionBefore); assert.equal(prod.events.length, 0)
    const productionResult = await service.confirmarReglaIspManda(prod, input(productionPlan.hash))
    assert.equal(productionResult.duplicado, false); assert.equal(productionResult.conteos.fichasCreadas, 4)
    assert.deepEqual(env, productionConfig, 'el helper y servicio no cambian ningún flag')
  })
  await test('éxito atómico: nombres ISP, conteos reales, titular autónomo explícito y recibo sin PII', async () => {
    const db = memDb()
    Object.assign(db.state().propuestas[0], { revisadoPor: 'revisor-historico', revisadoAt: stamp() })
    const history = clone({ empresas: db.state().empresas, contactos: db.state().contactos, p: db.state().propuestas.at(-1) })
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
    assert.deepEqual(a.despues.manifest.propuestas.find((p: any) => p.id === 'v1').antes,
      { estado: 'PENDIENTE', destinoId: 'nuevo', revisadoPor: 'revisor-historico', revisadoAt: stamp().toISOString() })
    const privados = db.reads.filter((read: any) => !read.args.select)
    assert.equal(privados.length, 2)
    assert.ok(privados.every((read: any) => read.inTx && !read.simulating && Array.isArray(read.args.where.id.in)))
  })
  await test('repetición mismo actor+hash: cero negocio, cero recibos incluso cohorte cambiada', async () => {
    const db = memDb(), plan = await service.simularReglaIspManda(db)
    await service.confirmarReglaIspManda(db, input(plan.hash))
    db.state().clientes[0].nombre = 'Cohorte modificada tras EXITO'
    const before = JSON.stringify(db.state()), writes = onlyWrites(db).length
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(r.duplicado, true); assert.ok(Object.values(r.conteos).every(n => n === 0))
    assert.equal(JSON.stringify(db.state()), before); assert.equal(onlyWrites(db).length, writes)
    assert.equal(db.state().audit.length, 1)
    for (const resultado of ['INTENTO', 'ERROR']) {
      const retry = memDb(), retryPlan = await service.simularReglaIspManda(retry)
      retry.state().audit.push({ id: `previous-${resultado}`, actorId: 7, operacion: 'CRM_IMPORTACION_ISP', areaCodigo: 'admin.crm',
        origen: service.ORIGEN_REGLA_ISP_MANDA, despues: { hash: retryPlan.hash, resultado } })
      const applied = await service.confirmarReglaIspManda(retry, input(retryPlan.hash))
      assert.equal(applied.duplicado, false); assert.equal(applied.conteos.fichasCreadas, 4)
      assert.equal(retry.state().audit.length, 2, 'ERROR/INTENTO previo no equivale a EXITO')
    }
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
    if (name === 'propuesta') {
      const stale = memDb(), original = await service.simularReglaIspManda(stale)
      now = '2026-12-02T10:00:00.000Z'
      await assert.rejects(service.confirmarReglaIspManda(stale, input(original.hash)), (e: any) => e.codigo === 'HASH_DISTINTO' && e.status === 409)
      assert.equal(onlyWrites(stale).length, 0); assert.equal(stale.state().audit.length, 0)
    }
  })
  for (const failAt of ['crmRegistroHubspot.create', 'ispVinculoArea1.updateMany', 'auditoriaPermisosArea4.create']) await test(`fallo ${failAt}: rollback completo, sin retry automático`, async () => {
    const db = memDb({ failAt }), before = JSON.stringify(db.state()), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.codigo === 'CONFLICTO_SERIALIZACION' && e.status === 409)
    assert.equal(JSON.stringify(db.state()), before); assert.equal(db.events.filter((e: string) => e === 'TX').length, 1); assert.equal(db.events.at(-1), 'ROLLBACK')
    assertSinMarcadores(db.state())
  })
  for (const [name, overrides] of [
    ['producción', { VERCEL_ENV: 'production' }], ['readonly financiero', { FINANCE_DEPLOYMENT_READ_ONLY: '1' }],
    ['readonly IO', { IO_PRODUCTION_READ_ONLY: '1' }], ['rama no staging', { VERCEL_GIT_COMMIT_REF: 'staging8f543e07' }],
    ['DSN producción aunque preview', { DATABASE_URL: 'postgresql://postgres:synthetic@127.0.0.1:1/railway' }],
    ['sandbox deshabilitado', { FINANCE_STAGING_SANDBOX: '0' }],
  ] as const) await test(`guard servicio rechaza ${name} sin TX ni negocio`, async () => {
    Object.assign(env, overrides); const db = memDb()
    const denied = (e: any) => e.status === 403 && e.codigo === 'ENTORNO_ISP_MANDA_REQUERIDO'
    await assert.rejects(service.confirmarReglaIspManda(db, input('0'.repeat(64))), denied)
    await assert.rejects(service.simularReglaIspManda(db), denied)
    assert.equal(db.events.length, 0); assert.equal(db.reads.length, 0)
    if (name === 'producción') {
      for (const changes of [
        { AREA1_ISP_MANDA_PRODUCCION: '0' }, { AREA1_ISP_MANDA_PRODUCCION: '' },
        { AREA1_ISP_MANDA_PRODUCCION: 'true' }, { AREA1_ISP_MANDA_PRODUCCION: '01' },
        { AREA1_ISP_MANDA_PRODUCCION: ' 1' }, { AREA1_ISP_MANDA_PRODUCCION: '1 ' },
        { AREA1_ISP_MANDA_PRODUCCION: '0', AREA1_IMPORTACIONES_PRODUCCION: '1', AREA1_VINCULOS_BLOQUE_PRODUCCION: '1' },
        { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { IO_PRODUCTION_READ_ONLY: '1' }, { FINANCE_STAGING_SANDBOX: '1' },
        { VERCEL_ENV: 'preview' }, { DATABASE_URL: 'no-es-dsn' },
        { DATABASE_URL: productionEnv.DATABASE_URL.replace('yamanote.proxy.rlwy.net', 'falso.synthetic.invalid') },
        { DATABASE_URL: productionEnv.DATABASE_URL.replace(':34880/', ':34881/') },
        { DATABASE_URL: productionEnv.DATABASE_URL.replace('postgres:', 'otro:') },
        { DATABASE_URL: productionEnv.DATABASE_URL.replace('/railway', '/otra') },
      ]) {
        Object.assign(env, productionEnv, changes)
        const production = memDb(), before = JSON.stringify(production.state())
        assert.equal(ispMandaEnabled(env), false)
        await assert.rejects(service.simularReglaIspManda(production), denied)
        await assert.rejects(service.confirmarReglaIspManda(production, input('0'.repeat(64))), denied)
        assert.equal(production.events.length, 0); assert.equal(production.reads.length, 0)
        assert.equal(JSON.stringify(production.state()), before)
      }
    }
  })
  for (const claim of [{}, { actorId: '7', targetId: '7' }, false, 0, '']) await test(`claim actuación presente ${JSON.stringify(claim)} se rechaza explícitamente`, async () => {
    for (const config of [baselineEnv, productionEnv]) {
      Object.assign(env, config); session.impersonation = claim; const db = memDb()
      await assert.rejects(service.confirmarReglaIspManda(db, input('0'.repeat(64))), (e: any) => e.status === 403 && e.codigo === 'OWNER_REQUERIDO')
      await assert.rejects(service.simularReglaIspManda(db), (e: any) => e.status === 403 && e.codigo === 'OWNER_REQUERIDO')
      assert.equal(db.events.length, 0); assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
    }
  })
  for (const [name, change] of [
    ['gerente', (s: State) => { s.users[0].rol = 'GERENTE' }],
    ['SA no canónico', (_: State) => { env.AREA4_OWNER_USER_ID = '8' }],
    ['owner inactivo', (s: State) => { s.users[0].activo = false }],
    ['sesión cliente', (_: State) => { session.user.userType = 'cliente' }],
  ] as const) await test(`rechazo ${name}`, async () => {
    for (const config of [baselineEnv, productionEnv]) {
      Object.assign(env, config); const db = memDb(); change(db.state())
      await assert.rejects(service.confirmarReglaIspManda(db, input('0'.repeat(64))), (e: any) => e.status === 403 && e.codigo === 'OWNER_REQUERIDO')
      await assert.rejects(service.simularReglaIspManda(db), (e: any) => e.status === 403 && e.codigo === 'OWNER_REQUERIDO')
      assert.equal(db.events.length, 0); assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
    }
  })
  await test('actorId o email de input no son la autoridad servidor', async () => {
    const db = memDb()
    await assert.rejects(service.confirmarReglaIspManda(db, { ...input('0'.repeat(64)), actorId: 8 }), (e: any) => e.codigo === 'ACTOR_DISTINTO')
    await assert.rejects(service.confirmarReglaIspManda(db, { ...input('0'.repeat(64)), actor: 'inventado' }), (e: any) => e.codigo === 'ACTOR_DISTINTO')
    assert.equal(db.events.length, 0)
  })
  await test('revalidación vivo dentro TX detecta revocación antes de escribir', async () => {
    for (const config of [baselineEnv, productionEnv]) {
      Object.assign(env, config)
      const db = memDb({ beforeTx: s => { s.users[0].activo = false } }), plan = await service.simularReglaIspManda(db)
      await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.status === 403 && e.codigo === 'OWNER_REQUERIDO')
      assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
    }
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
    const paginated = memDb()
    paginated.state().clientes = [cliente('r1')]
    paginated.state().propuestas = Array.from({ length: 501 }, (_, i) => propuesta(`p${String(i).padStart(4, '0')}`, 'r1', 'CREAR_EMPRESA', 'nuevo'))
    const plan = await service.simularReglaIspManda(paginated)
    const result = await service.confirmarReglaIspManda(paginated, input(plan.hash))
    assert.equal(result.conteos.empresasCreadas, 1); assert.equal(result.conteos.propuestasConfirmadas, 1)
    assert.equal(result.conteos.propuestasDescartadas, 500)
    assert.equal(paginated.state().audit[0].despues.manifest.propuestas.length, 501)
    const proposalPages = paginated.reads.filter((r: any) => r.model === 'ispVinculoArea1' && !r.args.select)
    assert.deepEqual(proposalPages.map((r: any) => r.args.skip), [0, 500])
    assert.ok(proposalPages.every((r: any) => r.args.where.id.in.length === 501))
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
    assert.ok(!db.state().audit[0].despues.manifest.relaciones.some((r: any) => r.clienteId === 11))
    // Titular preexistente tampoco forma parte del lote; CONSERVAR no lo recrea.
    const previous = memDb()
    previous.state().clientes = [autonomo('r3', { crmEmpresaId: 'e2', crmContactoId: 'hOld', clienteWebId: 17 })]
    previous.state().propuestas = [propuesta('prev-e', 'r3', 'CREAR_EMPRESA', 'nuevo'), propuesta('prev-h', 'r3', 'CREAR_CONTACTO', 'nuevo')]
    previous.state().empresaWeb.push({ empresaId: 'e2', clienteId: 17, origen: 'HISTORICO' })
    previous.state().titulares.push({ empresaId: 'e2', contactoId: 'hOld', papel: 'TITULAR', origen: 'HISTORICO' })
    const previousPlan = await service.simularReglaIspManda(previous)
    const previousResult = await service.confirmarReglaIspManda(previous, input(previousPlan.hash))
    assert.equal(previousResult.conteos.fichasCreadas, 0); assert.equal(previousResult.conteos.titularesAutonomosCreados, 0)
    assert.deepEqual(previous.state().audit[0].despues.manifest.relaciones, [])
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
    assert.equal(db.state().audit[0].despues.manifest.fichas.length, 1)
    assert.deepEqual(db.state().audit[0].despues.manifest.propuestas.map((p: any) => p.id), ['vSinCrear'])
    // Comodines inequívocos: ni fichas, ni FK, ni relaciones implícitas, incluso autónomo con las tres FK previas.
    for (const exclusion of [{ codigo: '000000' }, { nombre: '  cliente   general  ' }, { nombre: 'CUENTA DE PRUEBA' }]) {
      for (const previas of [false, true]) {
        const excluded = memDb(), c = autonomo('r3', { ...exclusion,
          ...(previas ? { crmEmpresaId: 'e2', crmContactoId: 'hOld', clienteWebId: 17 } : {}) })
        excluded.state().clientes = [c]
        excluded.state().propuestas = [propuesta('ex-e', c.id, 'CREAR_EMPRESA', 'nuevo'), propuesta('ex-h', c.id, 'CREAR_CONTACTO', 'nuevo'),
          propuesta('ex-w', c.id, 'CLIENTE_WEB', '17'), propuesta('ex-old', c.id, 'CRM_EMPRESA', 'eOld', { estado: 'DESCARTADO' })]
        if (previas) excluded.state().empresaWeb.push({ empresaId: 'e2', clienteId: 17, origen: 'HISTORICO' })
        const original = clone(excluded.state()), excludedPlan = await service.simularReglaIspManda(excluded)
        assert.equal(excludedPlan.resumen.cuentasExcluidas, 1)
        assert.equal(excludedPlan.excluidas[0].ispClienteRowId, c.id)
        assert.ok(excludedPlan.acciones.every(a => a.accion === 'CONSERVAR'))
        const excludedResult = await service.confirmarReglaIspManda(excluded, input(excludedPlan.hash))
        assert.equal(excludedResult.conteos.fichasCreadas, 0); assert.equal(excludedResult.conteos.propuestasConfirmadas, 0)
        assert.equal(excludedResult.conteos.propuestasDescartadas, 3)
        assert.ok(Object.entries(excludedResult.conteos).filter(([k]) => k !== 'propuestasDescartadas').every(([, n]) => n === 0))
        assert.deepEqual(excluded.state().clientes, original.clientes)
        assert.deepEqual(excluded.state().empresas, original.empresas); assert.deepEqual(excluded.state().contactos, original.contactos)
        assert.deepEqual(excluded.state().empresaWeb, original.empresaWeb); assert.deepEqual(excluded.state().titulares, [])
        const manifest = excluded.state().audit[0].despues.manifest
        for (const key of ['fichas', 'enlaces', 'relaciones', 'fuentesPost']) assert.deepEqual(manifest[key], [])
        assertSinMarcadores(excluded.state())
      }
    }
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
    assertSinMarcadores(db.state()); assert.equal(db.events.at(-1), 'ROLLBACK')
  })
  assert.equal(passed, 44, 'se conservan las 44 pruebas originales antes de añadir regresiones')
  await test('regresión CONSERVAR activo/baja: cero altas, FK o relaciones aunque falte titular histórico', async () => {
    for (const fechaFin of [null, new Date('2020-01-01')]) {
      const db = memDb(), c = autonomo('r3', { crmEmpresaId: 'e2', crmContactoId: 'hOld', clienteWebId: 17, fechaFin })
      db.state().clientes = [c]; db.state().propuestas = [propuesta('conservar-e', c.id, 'CREAR_EMPRESA', 'nuevo'), propuesta('conservar-h', c.id, 'CREAR_CONTACTO', 'nuevo')]
      const before = clone(db.state()), plan = await service.simularReglaIspManda(db)
      assert.ok(plan.acciones.every(a => a.accion === 'CONSERVAR')); assert.equal(plan.relaciones.length, 0)
      const result = await service.confirmarReglaIspManda(db, input(plan.hash))
      for (const table of ['clientes', 'empresas', 'contactos', 'web', 'titulares', 'empresaWeb']) assert.deepEqual(db.state()[table], before[table])
      assert.equal(result.conteos.titularesAutonomosCreados, 0)
      assert.deepEqual(onlyWrites(db), ['ispVinculoArea1.updateMany', 'ispVinculoArea1.updateMany', 'auditoriaPermisosArea4.create'], 'sólo decisiones DESCARTAR explícitas y recibo; ninguna escritura desde CONSERVAR')
    }
  })
  await test('regresión extremos mixtos: CREAR no reinterpreta extremo CONSERVAR para generar relación', async () => {
    for (const [field, id] of [['crmEmpresaId', 'e2'], ['crmContactoId', 'hOld']] as const) {
      const db = memDb(), c = autonomo('r3', { [field]: id })
      db.state().clientes = [c]; db.state().propuestas = [propuesta('mix-e', c.id, 'CREAR_EMPRESA', 'nuevo'), propuesta('mix-h', c.id, 'CREAR_CONTACTO', 'nuevo')]
      const plan = await service.simularReglaIspManda(db)
      assert.equal(plan.acciones.filter(a => a.accion === 'CONSERVAR').length, 1); assert.equal(plan.relaciones.length, 0)
      const r = await service.confirmarReglaIspManda(db, input(plan.hash))
      assert.equal(db.state().clientes[0][field], id); assert.equal(r.conteos.titularesAutonomosCreados, 0)
      assert.equal(db.state().titulares.length, 0)
    }
  })
  await test('regresión titular creado exactamente como plan/huella; repetición sin cambios cero escrituras', async () => {
    const db = memDb(), plan = await service.simularReglaIspManda(db)
    assert.equal(plan.relaciones.filter(r => r.tipo === 'TITULAR').length, 1)
    const r = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(r.conteos.titularesAutonomosCreados, plan.resumen.relacionesTitularCrear)
    const before = JSON.stringify(db.state()), writes = onlyWrites(db).length
    const repeat = await service.confirmarReglaIspManda(db, input(plan.hash))
    assert.equal(repeat.duplicado, true); assert.ok(Object.values(repeat.conteos).every(n => n === 0))
    assert.equal(JSON.stringify(db.state()), before); assert.equal(onlyWrites(db).length, writes)
    for (const escenario of ['EMPRESA_ENLAZAR', 'HISTORICO_CREAR_AMBOS']) {
      const fixture = memDb(), c = autonomo('r3', { cif: null, nif: '12345678Z', docNormalizado: '12345678Z',
        ...(escenario === 'HISTORICO_CREAR_AMBOS' ? { fechaFin: new Date('2020-01-01') } : {}) })
      fixture.state().clientes = [c]
      fixture.state().empresas = [empresa('e2', { nombre: c.nombre, nif: c.nif, nifNormalizado: c.docNormalizado })]
      fixture.state().propuestas = [propuesta('titular-e', c.id, escenario === 'EMPRESA_ENLAZAR' ? 'CRM_EMPRESA' : 'CREAR_EMPRESA', escenario === 'EMPRESA_ENLAZAR' ? 'e2' : 'nuevo'),
        propuesta('titular-c', c.id, 'CREAR_CONTACTO', 'nuevo')]
      const planned = await service.simularReglaIspManda(fixture)
      assert.equal(planned.acciones.find(a => a.categoria === 'EMPRESA')!.accion, escenario === 'EMPRESA_ENLAZAR' ? 'ENLAZAR' : 'CREAR')
      assert.equal(planned.relaciones.length, 1); assert.equal(planned.relaciones[0].tipo, 'TITULAR')
      const result = await service.confirmarReglaIspManda(fixture, input(planned.hash))
      assert.equal(result.conteos.titularesAutonomosCreados, 1)
      const old = JSON.stringify(fixture.state()), writeCount = onlyWrites(fixture).length
      const repeated = await service.confirmarReglaIspManda(fixture, input(planned.hash))
      assert.equal(repeated.duplicado, true); assert.ok(Object.values(repeated.conteos).every(n => n === 0))
      assert.equal(JSON.stringify(fixture.state()), old); assert.equal(onlyWrites(fixture).length, writeCount)
    }
  })
  for (const [name, change] of [
    ['añadir', (s: State) => { s.titulares.push({ empresaId: 'e2', contactoId: 'hOld', principal: true, papel: 'TITULAR', origen: 'HISTORICO' }) }],
    ['eliminar', (s: State) => { s.titulares = [] }],
    ['principal', (s: State) => { s.titulares[0].principal = false }],
    ['papel', (s: State) => { s.titulares[0].papel = 'OTRO' }],
    ['origen', (s: State) => { s.titulares[0].origen = 'OTRO' }],
    ['activo', (s: State) => { s.titulares[0].activo = false }],
    ['etiquetas', (s: State) => { s.titulares[0].etiquetas = { revision: 'nueva' } }],
    ['fecha', (s: State) => { s.titulares[0].updatedAt = new Date('2026-12-01') }],
  ] as const) await test(`regresión huella titular ${name} entre GET/POST: HASH_DISTINTO, cero escrituras`, async () => {
    const db = memDb({ beforeTx: change })
    if (name !== 'añadir') db.state().titulares.push({ empresaId: 'e2', contactoId: 'hOld', principal: true, papel: 'TITULAR', origen: 'HISTORICO' })
    const plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.codigo === 'HASH_DISTINTO' && e.status === 409)
    assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
  })
  await test('fallo crear relación titular: rollback exacto y sin recibo/marcadores', async () => {
    const db = memDb({ failAt: 'crmEmpresaContacto.create', failCode: 'TITULAR_SYNTHETIC' })
    const before = JSON.stringify(db.state()), plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.code === 'TITULAR_SYNTHETIC')
    assert.equal(JSON.stringify(db.state()), before); assert.equal(db.state().audit.length, 0); assertSinMarcadores(db.state())
  })
  await test('snapshot titulares paginado 1001 filas: incluye metadata completa y caduca si cambia última página', async () => {
    const db = memDb({ beforeTx: s => { s.titulares[1000].activo = false } })
    db.state().titulares = Array.from({ length: 1001 }, (_, i) => ({ empresaId: 'e2', contactoId: `h-${String(i).padStart(5, '0')}`,
      principal: false, activo: true, papel: 'OTRO', origen: 'HISTORICO', etiquetas: null, createdAt: stamp(), updatedAt: stamp() }))
    const snapshot = await service.cargarSnapshotIspManda(db)
    assert.equal(snapshot.empresaContacto.length, 1001)
    assert.equal(snapshot.empresaContacto.at(-1)!.contactoId, 'h-01000')
    assert.equal(snapshot.empresaContacto.at(-1)!.updatedAt, stamp().toISOString())
    const pages = db.reads.filter((r: any) => r.model === 'crmEmpresaContacto')
    assert.deepEqual(pages.map((r: any) => r.args.skip), [0, 500, 1000])
    const plan = await service.simularReglaIspManda(db)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.codigo === 'HASH_DISTINTO')
    assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
  })
  assert.equal(passed, 57, '44 originales y 13 regresiones de relaciones')
  // Casos comunicados por Víctor/Claude; documentos y resto de la fixture son sintéticos.
  for (const [codigo, nombre, prefijo] of [
    ['000060', 'RINGSTED PV XII SLU', 'B'], ['010760', 'BOTH PEOPLE & COMMS S.L.', 'B'],
    ['000073', 'ENERGES GAMMA BLANCO SL', 'B'], ['005004', 'FEDERACIÓ DE COOPERATIVES AGRÀRIES DE CATALUNYA', 'G'],
    ['010032', 'EOI GARRAF', 'Q'], ['010012', 'CARGOLH CAMPER SL', 'B'],
    ['005002', 'CRITERIA CAIXA', 'A'], ['010932', 'EL RESTAURANT DE LA FORASTERA', 'B'],
    ['000093', 'LABORUM SERVICIOS PROFESIONALES SL', 'B'], ['011050', '4LLAUNES S.C.P.', 'J'],
    ['005001', 'PARTIT DELS SOCIALISTES DE CATALUNYA', 'G'], ['005005', 'FRUITS DE PONENT SCCL', 'F'],
  ]) await test(`regresión jurídica ${codigo}: confirmación sin contacto ni titular; repetición cero escrituras`, async () => {
    for (const previo of [false, true]) {
      const db = memDb(), c = cliente('rLegal', { codigo, nombre, personaFisica: true,
        cif: null, nif: `${prefijo}12345678`, docNormalizado: `${prefijo}12345678`, crmContactoId: previo ? 'hOld' : null })
      db.state().clientes = [c]
      db.state().propuestas = [propuesta('legal-e', c.id, 'CREAR_EMPRESA', 'nuevo'), propuesta('legal-c', c.id, 'CREAR_CONTACTO', 'nuevo')]
      const historicos = clone(db.state().contactos), plan = await service.simularReglaIspManda(db)
      assert.equal(plan.resumen.crearEmpresas, 1); assert.equal(plan.resumen.crearContactos, 0)
      assert.equal(plan.resumen.relacionesTitularCrear, 0); assert.equal(plan.resumen.titularesAutonomosCrear, 0)
      const result = await service.confirmarReglaIspManda(db, input(plan.hash))
      assert.equal(result.conteos.fichasCreadas, 1); assert.equal(result.conteos.contactosCreados, 0)
      assert.equal(result.conteos.titularesAutonomosCreados, 0)
      assert.equal(db.state().empresas.at(-1).tipo, 'SOCIEDAD', 'el indicador erróneo no marca autónoma la empresa nueva')
      assert.deepEqual(db.state().contactos, historicos); assert.deepEqual(db.state().titulares, [])
      assert.equal(db.state().clientes[0].crmContactoId, previo ? 'hOld' : null)
      assert.ok(!onlyWrites(db).some(model => model.startsWith('crmRegistroHubspot.') || model.startsWith('crmEmpresaContacto.')))
      const after = JSON.stringify(db.state()), writes = onlyWrites(db).length
      const repeat = await service.confirmarReglaIspManda(db, input(plan.hash))
      assert.equal(repeat.duplicado, true); assert.ok(Object.values(repeat.conteos).every(n => n === 0))
      assert.equal(JSON.stringify(db.state()), after); assert.equal(onlyWrites(db).length, writes)
    }
  })
  for (const [name, change] of [
    ['nif jurídico', (c: any) => { c.nif = 'B12345678' }],
    ['cif contradictorio', (c: any) => { c.cif = 'A12345678' }],
    ['documento normalizado', (c: any) => { c.docNormalizado = 'J12345678' }],
    ['nombre sociedad', (c: any) => { c.nombre = 'Sociedad Ficticia S.L.U.' }],
    ['nombre organismo', (c: any) => { c.nombre = 'Fundació Fictícia' }],
    ['indicador ISP', (c: any) => { c.personaFisica = false }],
  ] as const) await test(`regresión fiscal ${name} entre Simular/Confirmar: huella caducada, cero escrituras`, async () => {
    const db = memDb({ beforeTx: s => { change(s.clientes.find(c => c.id === 'r3')) } })
    const plan = await service.simularReglaIspManda(db)
    assert.equal(plan.resumen.relacionesTitularCrear, 1)
    await assert.rejects(service.confirmarReglaIspManda(db, input(plan.hash)), (e: any) => e.codigo === 'HASH_DISTINTO')
    assert.equal(onlyWrites(db).length, 0); assert.equal(db.state().audit.length, 0)
  })
  assert.equal(passed, 75, '57 anteriores, 12 entidades jurídicas y 6 conflictos fiscales')
  console.log(`\n${passed} pruebas OK; BD/red/credenciales/commits/build/push: 0`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
