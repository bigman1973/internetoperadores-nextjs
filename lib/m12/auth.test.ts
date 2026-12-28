import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { NextResponse } from 'next/server'
import * as policy from './policy'
import type { M12Permissions } from './types'

type Query = { table: string; method: string; args: any }
type Results = Record<string, unknown | ((args: any) => unknown)>
const stamp = new Date('2026-12-24T12:00:00Z')
const company = { nombre: 'Cabecera CRM', nif: 'CRM-NIF', activo: true, updatedAt: stamp }
const client = { id: 12, nombre: 'Cliente Web', codigo: 'WEB12', nif: 'WEB-NIF', cif: null, activo: true, ispGestionId: '712', clienteIdIsp: 'legacy-712', updatedAt: stamp }
const source = { id: 'isp-row-12', ispClienteId: '712', clienteWebId: 12, crmEmpresaId: 'company_12', codigo: 'ISP712', nombre: 'Nombre ISP', nombreComercial: null, nif: 'ISP-NIF', cif: null, fechaInicio: stamp, fechaFin: null, presenteEnUltimoFichero: true, updatedAt: stamp }
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function load<T>(path: string, imports: Record<string, unknown>): T {
  const module = { exports: {} }
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { fileName: path, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, Date, URL, Request, Response,
    require: (name: string) => {
      if (!Object.prototype.hasOwnProperty.call(imports, name)) throw new Error(`Import no simulado: ${name}`)
      return imports[name]
    },
  }, { filename: path, timeout: 5000 })
  return module.exports as T
}

function fixture(permissions: Partial<M12Permissions>, results: Results = {}) {
  const queries: Query[] = []
  const permissionCalls: { userId: number; code: string }[] = []
  const authOptions = { fixture: 'authOptions existente' }
  let session: any = { user: { id: '7', userType: 'admin' } }
  let sessionReads = 0, blockReads = 0, stage = true
  const replies: Results = { 'usuarioAdmin.findUnique': { id: 7, activo: true, email: 'own@example.invalid' }, ...results }
  const prisma = new Proxy({}, { get: (_, table: string) => new Proxy({}, { get: (_, method: string) => async (args: any) => {
    queries.push({ table, method, args })
    const key = `${table}.${method}`
    if (!Object.prototype.hasOwnProperty.call(replies, key)) throw new Error(`Consulta no autorizada/no simulada: ${key}`)
    const result = replies[key]
    return typeof result === 'function' ? result(args) : result
  } }) })
  const codes: Record<string, boolean> = {
    'admin.clientes': permissions.clientes === true,
    'admin.crm.empresas': permissions.crm === true,
    'admin.crm.contactos': permissions.contactos === true,
    'admin.finanzas.facturas_emitidas': permissions.finanzas === true,
    'admin.rentabilidad': permissions.margen === true,
    'admin.clientes.ficha': true,
  }
  const policyMock = { ...policy, m12StageEnabled: () => stage, isM12Staging: () => stage, m12DeploymentEnabled: () => stage }
  const api = load<typeof import('./auth')>('lib/m12/auth.ts', {
    'next-auth': { getServerSession: async (options: unknown) => { assert.equal(options, authOptions); sessionReads++; return session } },
    '@/lib/auth': { authOptions }, '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/permisos': { verificarPermisoServer: async (userId: number, code: string) => {
      permissionCalls.push({ userId, code }); return { lectura: codes[code] === true, exportar: false }
    } },
    '@/lib/outlook-user-connection': { getOutlookConnectionStatus: async () => ({ enabled: false, connected: false }) },
    '@/lib/area1-ficha-rentabilidad': { normalizarCodigoFicha: (code: string) => code },
    './policy': policyMock,
  })
  const route = load<typeof import('../../app/api/admin/clientes/[id]/ficha/route')>('app/api/admin/clientes/[id]/ficha/route.ts', {
    'next/server': { NextResponse }, '@/lib/m12/auth': api, '@/lib/m12/policy': policyMock,
    '@/lib/m12/reader': { readM12Block: async () => { blockReads++; throw new Error('No debe invocarse el lector en esta prueba') } },
  })
  return { api, route, queries, codes, permissionCalls, setSession: (value: any) => { session = value },
    setStage: (value: boolean) => { stage = value }, sessionReads: () => sessionReads, blockReads: () => blockReads }
}
const business = (queries: Query[]) => queries.filter(q => q.table !== 'usuarioAdmin')
const request = (id: string, block?: string) => new Request(`https://m12.example.invalid/api/admin/clientes/${id}/ficha${block ? `?bloque=${block}` : ''}`)

test('CRM sin Clientes: sólo CrmEmpresa, contexto sin clientes/fuentes y cabecera sin IDs ni datos ISP', async () => {
  for (const contactos of [false, true]) {
    const h = fixture({ crm: true, clientes: false, contactos }, { 'crmEmpresa.findUnique': company })
    const result = await h.api.authorizeM12('crm-company_12', 'datos')
    assert.equal(result.status, 200)
    assert.deepEqual(plain(result.context!.sources), [])
    assert.deepEqual(plain(result.context!.clients), [])
    assert.deepEqual(plain(result.context!.clienteIds), [])
    assert.equal(result.context!.sourcesComplete, true)
    assert.deepEqual(plain(result.header!.clienteIds), [])
    assert.equal(result.header!.id, 'crm-company_12')
    assert.equal(result.header!.empresaId, 'company_12')
    assert.equal(result.header!.nombre, 'Cabecera CRM')
    assert.equal(result.header!.nif, 'CRM-NIF')
    assert.equal(result.header!.codigo, null)
    assert.deepEqual(business(h.queries).map(q => q.table), ['crmEmpresa'])
    assert.doesNotMatch(JSON.stringify(result.header), /ISP712|ISP-NIF|Nombre ISP|WEB12/)
  }
})

test('numérico sin CRM no consulta enlaces ni deriva empresaId de crmEmpresaId interno ISP', async () => {
  for (const sources of [[source], []]) {
    const h = fixture({ clientes: true, crm: false, contactos: true }, {
      'clienteWeb.findUnique': client, 'ispClienteArea1.findMany': sources,
    })
    const result = await h.api.authorizeM12('12', 'datos')
    assert.equal(result.status, 200)
    assert.equal(result.header!.id, '12')
    assert.equal(result.header!.empresaId, null)
    assert.equal(result.context!.empresaId, null)
    assert.deepEqual(plain(result.header!.clienteIds), [12])
    assert.deepEqual(business(h.queries).map(q => q.table), ['clienteWeb', 'ispClienteArea1'])
    assert.doesNotMatch(JSON.stringify(result.header), /company_12|CRM-NIF|Cabecera CRM/)
    if (sources.length) assert.equal(result.context!.sources[0].crmEmpresaId, 'company_12')
  }
})

test('ambos permisos mantienen vínculo numérico y cabecera CRM con id solicitado, sin recursión', async () => {
  const numeric = fixture({ clientes: true, crm: true }, {
    'clienteWeb.findUnique': client, 'ispClienteArea1.findMany': [source],
    'crmEmpresaCliente.findUnique': { empresaId: 'company_12' }, 'crmEmpresa.findUnique': company,
  })
  const n = await numeric.api.authorizeM12('12')
  assert.equal(n.status, 200)
  assert.equal(n.header!.id, '12')
  assert.equal(n.header!.empresaId, 'company_12')
  const crm = fixture({ clientes: true, crm: true }, {
    'crmEmpresa.findUnique': company, 'crmEmpresaCliente.findMany': [{ clienteId: 12 }],
    'ispClienteArea1.findMany': [source], 'clienteWeb.findMany': [client],
  })
  const result = await crm.api.authorizeM12('crm-company_12')
  assert.equal(result.status, 200)
  assert.equal(result.header!.id, 'crm-company_12')
  assert.deepEqual(plain(result.header!.clienteIds), [12])
  assert.equal(result.header!.nombre, 'Nombre ISP')
  assert.equal(crm.sessionReads(), 1)
  assert.equal(crm.queries.filter(q => q.table === 'crmEmpresa').length, 1)
})

test('API bloques denegados devuelve 403 no-store antes de cualquier tabla de negocio o lector', async () => {
  const cases: [string, string, Partial<M12Permissions>][] = [
    ['crm-company_12', 'contratos', { crm: true }], ['crm-company_12', 'renovaciones', { crm: true }],
    ['crm-company_12', 'facturas', { crm: true, finanzas: true }], ['12', 'actividad', { clientes: true }],
    ['12', 'correos', { clientes: true, contactos: true }], ['12', 'facturas', { clientes: true }],
  ]
  for (const [id, block, permissions] of cases) {
    const h = fixture(permissions)
    const response = await h.route.GET(request(id, block), { params: Promise.resolve({ id }) })
    assert.equal(response.status, 403, `${id}/${block}`)
    assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
    assert.equal(response.headers.get('vary'), 'Cookie')
    assert.deepEqual(business(h.queries), [])
    assert.equal(h.blockReads(), 0)
  }
})

test('API principal CRM mantiene ID exacto y no revela clienteIds sin permiso Clientes', async () => {
  const h = fixture({ crm: true }, { 'crmEmpresa.findUnique': company })
  const response = await h.route.GET(request('crm-company_12'), { params: Promise.resolve({ id: 'crm-company_12' }) })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.id, 'crm-company_12')
  assert.deepEqual(body.clienteIds, [])
  assert.equal(body.codigo, null)
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
  assert.equal(h.sessionReads(), 1)
  assert.equal(h.blockReads(), 0)
  assert.deepEqual(business(h.queries).map(q => q.table), ['crmEmpresa'])
})

test('principal vivo existente: permisos del usuario actual, sesión expirada/inactiva sin fuentes', async () => {
  const h = fixture({ clientes: true }, { 'clienteWeb.findUnique': client, 'ispClienteArea1.findMany': [] })
  h.setSession({ user: { id: '9', userType: 'admin' } })
  assert.equal((await h.api.authorizeM12('12')).status, 200)
  assert.ok(h.permissionCalls.every(call => call.userId === 9))
  assert.equal(h.queries[0].args.where.id, 9)
  const expired = fixture({ clientes: true })
  expired.setSession({ user: { id: '7', userType: 'admin' }, impersonation: { targetId: 7, expiresAt: '2000-01-01T00:00:00Z' } })
  assert.equal((await expired.api.authorizeM12('12')).status, 403)
  assert.deepEqual(expired.queries, [])
  const inactive = fixture({ clientes: true }, { 'usuarioAdmin.findUnique': { id: 7, activo: false } })
  assert.equal((await inactive.api.authorizeM12('12')).status, 401)
  assert.deepEqual(business(inactive.queries), [])
})

test('API rechaza permiso de raíz/ficha y métodos no GET antes de fuentes; sólo exporta GET', async () => {
  for (const code of ['admin.crm.empresas', 'admin.clientes.ficha']) {
    const h = fixture({ crm: true })
    h.codes[code] = false
    const response = await h.route.GET(request('crm-company_12'), { params: Promise.resolve({ id: 'crm-company_12' }) })
    assert.equal(response.status, 403)
    assert.deepEqual(business(h.queries), [])
  }
  const h = fixture({ crm: true })
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const response = await h.route.GET(new Request(request('crm-company_12'), { method }), { params: Promise.resolve({ id: 'crm-company_12' }) })
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
  }
  assert.deepEqual(h.queries, [])
  assert.equal(h.sessionReads(), 0)
  assert.deepEqual(Object.keys(h.route).filter(key => /^[A-Z]+$/.test(key)), ['GET'])
})
