import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as policy from './policy'
import * as finance from './finance'
import * as outlook from './outlook'
import type { M12Context } from './auth'
import type { M12Block, M12Permissions } from './types'

type Query = { table: string; method: string; args: any }
type Results = Record<string, unknown | ((args: any) => unknown)>
const stamp = new Date('2026-12-24T12:00:00Z')
const denied: M12Permissions = { clientes: false, crm: false, contactos: false, finanzas: false, margen: false, exportar: false, notas: false, correos: false }
const source = { id: 'isp-row-12', ispClienteId: '712', clienteWebId: 12, crmEmpresaId: 'company_12', codigo: 'ISP712', nombre: 'Nombre ISP', nombreComercial: null, nif: 'ISP-NIF', cif: null, fechaInicio: stamp, fechaFin: null, presenteEnUltimoFichero: true, updatedAt: stamp }
const web = { id: 12, nombre: 'Web', codigo: 'WEB12', nif: 'WEB-NIF', cif: null, activo: true, ispGestionId: '712', clienteIdIsp: 'legacy-712', updatedAt: stamp }
const companyData = { direccion: 'Dirección CRM', codigoPostal: '28000', localidad: 'Madrid', provincia: null, pais: 'España', sector: 'Local', web: null, email: 'crm@example.invalid', telefono: '123' }
const sourceData = { domicilio: 'Dirección ISP', codigoPostal: null, municipio: null, provincia: null, pais: null, email: 'isp@example.invalid', telefono: '456', movil: null }
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const contacts = (length: number) => Array.from({ length }, (_, i) => ({ id: `contact-${i}`, nombre: `Contacto ${i}`, email: null, telefono: null }))
const contracts = (length: number) => Array.from({ length }, (_, i) => ({ id: `contract-${i}`, codigoContratoIsp: `C${i}`, tarifa: 'Mensual', fechaAlta: new Date('2026-10-01T00:00:00Z'), permanenciaHasta: new Date('2027-01-01T00:00:00Z'), periodicidad: 'mensual' }))

function context(permissions: Partial<M12Permissions> = { clientes: true }, patch: Partial<M12Context> = {}): M12Context {
  const effective = { ...denied, ...permissions }
  return { header: { id: '12', nombre: 'Cabecera permitida', codigo: null, nif: null, activo: true, empresaId: null, clienteIds: [12], permissions: effective, actualizado: stamp.toISOString() },
    userId: 7, impersonating: false, empresaId: null, clienteIds: [12], clients: [], sources: [], sourcesComplete: true, permissions: effective, ...patch }
}

function fixture(results: Results = {}) {
  const queries: Query[] = [], providerCalls: string[] = []
  const prisma = new Proxy({}, { get: (_, table: string) => new Proxy({}, { get: (_, method: string) => async (args: any) => {
    queries.push({ table, method, args })
    const key = `${table}.${method}`
    if (!Object.prototype.hasOwnProperty.call(results, key)) throw new Error(`Consulta no autorizada/no simulada: ${key}`)
    const result = results[key]
    return typeof result === 'function' ? result(args) : result
  } }) })
  const imports: Record<string, unknown> = {
    '@/lib/prisma': { __esModule: true, default: prisma }, './policy': { ...policy, m12StageEnabled: () => true, m12DeploymentEnabled: () => true }, './finance': finance,
    '@/lib/outlook-user-connection': {
      getOutlookConnectionStatus: async () => { providerCalls.push('status'); return { enabled: false, connected: false } },
      getOutlookUserAccessToken: async () => { throw new Error('No se permite token real') },
    },
    '@/lib/area1-m365-graph': {
      direccionesRecibidos: () => { throw new Error('No se permiten direcciones Graph') },
      leerCorreosRecibidos: async () => { throw new Error('No se permite Graph real') },
    },
    '@/lib/area1-ficha-rentabilidad': {
      mesesCompletosFicha: () => ['2026-10', '2026-11', '2026-12'], normalizarCodigoFicha: (code: string) => code,
      leerRentabilidadFicha: async () => { throw new Error('Snapshot fuera de estas pruebas') },
    },
    '@/app/admin/rentabilidad/io-model': { rowTotals: () => { throw new Error('Margen fuera de estas pruebas') } },
    '@/app/admin/rentabilidad/view-model': { noKnownCost: () => { throw new Error('Margen fuera de estas pruebas') } },
    './outlook': { readM12Mailbox: (...args: Parameters<typeof outlook.readM12Mailbox>) => { providerCalls.push('readM12Mailbox'); return outlook.readM12Mailbox(...args) } },
  }
  const module = { exports: {} }
  const code = ts.transpileModule(readFileSync('lib/m12/reader.ts', 'utf8'), { fileName: 'reader.ts', compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, Date,
    require: (name: string) => {
      if (!Object.prototype.hasOwnProperty.call(imports, name)) throw new Error(`Import no simulado: ${name}`)
      return imports[name]
    },
  }, { filename: 'lib/m12/reader.ts', timeout: 5000 })
  return { api: module.exports as typeof import('./reader'), queries, providerCalls }
}

test('datos CRM sin Clientes sólo consulta empresa: no direcciones ISP, Web, enlaces ni contactos no permitidos', async () => {
  const h = fixture({ 'crmEmpresa.findUnique': companyData })
  const result = await h.api.readM12Block(context({ crm: true }, { empresaId: 'company_12', clienteIds: [], clients: [], sources: [] }), 'datos')
  assert.equal(result.completa, true)
  assert.deepEqual(plain(result.contactos), [])
  assert.ok(result.campos.some(([key, value]) => key === 'Dirección CRM' && value!.includes('Dirección CRM')))
  assert.ok(!result.campos.some(([key]) => /Correo|Teléfono/.test(key)))
  assert.doesNotMatch(JSON.stringify(result), /Dirección ISP|isp-row-12|legacy-712/)
  assert.deepEqual(h.queries.map(q => q.table), ['crmEmpresa'])
  assert.equal(h.queries[0].args.select.email, undefined)
  assert.equal(h.queries[0].args.select.telefono, undefined)
})

test('defensa de datos no lee fuentes/clientes residuales cuando su dueño está denegado', async () => {
  const h = fixture({ 'crmEmpresa.findUnique': companyData })
  await h.api.readM12Block(context({ crm: true }, { empresaId: 'company_12', clienteIds: [], sources: [source], clients: [web] }), 'datos')
  assert.deepEqual(h.queries.map(q => q.table), ['crmEmpresa'])
})

test('numeric con Contactos sin CRM sólo usa Hubspot por clienteWebId propio, no empresa interna ISP', async () => {
  const h = fixture({ 'ispClienteArea1.findUnique': sourceData, 'crmRegistroHubspot.findMany': contacts(1) })
  const result = await h.api.readM12Block(context({ clientes: true, contactos: true }, { sources: [source], clients: [web] }), 'datos')
  assert.equal(result.completa, true)
  assert.equal(result.contactos[0].id, 'contact-0')
  assert.deepEqual(h.queries.map(q => q.table), ['ispClienteArea1', 'crmRegistroHubspot'])
  const query = h.queries.find(q => q.table === 'crmRegistroHubspot')!
  assert.deepEqual(plain(query.args.where), { clienteWebId: { in: [12] } })
  assert.equal(query.args.take, policy.M12_LIMIT + 1)
})

test('empresa residual sin CRM tampoco abre contactos empresariales; sin Contactos no consulta ni selecciona contactos', async () => {
  const h = fixture({ 'crmRegistroHubspot.findMany': contacts(1) })
  await h.api.readM12Block(context({ clientes: true, contactos: true }, { empresaId: 'company_12' }), 'datos')
  assert.deepEqual(h.queries.map(q => q.table), ['crmRegistroHubspot'])
  const hidden = fixture({ 'ispClienteArea1.findUnique': sourceData })
  const result = await hidden.api.readM12Block(context({ clientes: true, crm: true }, { empresaId: 'company_12', sources: [source] }), 'datos')
  assert.deepEqual(plain(result.contactos), [])
  assert.deepEqual(hidden.queries.map(q => q.table), ['ispClienteArea1'])
  assert.equal(hidden.queries[0].args.select.email, undefined)
  assert.equal(hidden.queries[0].args.select.telefono, undefined)
  assert.equal(hidden.queries[0].args.select.movil, undefined)
})

test('contactos por empresa exige CRM y Contactos y conserva scope empresa exacta', async () => {
  const h = fixture({ 'crmEmpresa.findUnique': companyData, 'crmEmpresaContacto.findMany': [{ papel: 'Principal', contacto: contacts(1)[0] }] })
  const result = await h.api.readM12Block(context({ crm: true, contactos: true }, { empresaId: 'company_12', clienteIds: [] }), 'datos')
  assert.equal(result.completa, true)
  assert.equal(result.contactos[0].papel, 'Principal')
  assert.deepEqual(h.queries.map(q => q.table), ['crmEmpresa', 'crmEmpresaContacto'])
  assert.deepEqual(plain(h.queries[1].args.where), { empresaId: 'company_12', activo: true })
})

test('datos completa es false sólo por contactos o fuentes truncadas, true al límite local exacto', async () => {
  for (const length of [0, policy.M12_LIMIT, policy.M12_LIMIT + 1]) {
    for (const crm of [false, true]) {
      const rows = contacts(length)
      const h = fixture(crm ? { 'crmEmpresa.findUnique': companyData, 'crmEmpresaContacto.findMany': rows.map(contacto => ({ papel: null, contacto })) } : { 'crmRegistroHubspot.findMany': rows })
      const result = await h.api.readM12Block(context({ clientes: !crm, crm, contactos: true }, { empresaId: crm ? 'company_12' : null }), 'datos')
      assert.equal(result.completa, length <= policy.M12_LIMIT, `${crm ? 'CRM' : 'Hubspot'} ${length}`)
      assert.equal(result.contactos.length, Math.min(length, policy.M12_LIMIT))
    }
  }
  const h = fixture()
  const incomplete = await h.api.readM12Block(context({ clientes: true }, { sourcesComplete: false }), 'datos')
  assert.equal(incomplete.completa, false)
  assert.match(incomplete.aviso!, /truncados/)
  const multiple = await h.api.readM12Block(context({ clientes: true }, { sources: [source, { ...source, id: 'isp-row-other' }] }), 'datos')
  assert.equal(multiple.completa, true)
  assert.match(multiple.aviso!, /Varias cuentas ISP/)
  assert.match(multiple.aviso!, /Contactos ocultos/)
})

test('renovaciones completa cubre contratos, fechas de factura y fuentes truncadas sin inferir del aviso', async () => {
  for (const [contractCount, invoiceCount, sourcesComplete, expected] of [
    [1, 0, true, true], [policy.M12_LIMIT, policy.M12_LIMIT, true, true],
    [policy.M12_LIMIT + 1, 0, true, false], [1, policy.M12_LIMIT + 1, true, false], [1, 0, false, false],
  ] as const) {
    const h = fixture({ 'ispContratoArea1.findMany': contracts(contractCount), 'factura.findMany': Array.from({ length: invoiceCount }, () => ({ fecha: stamp })) })
    const result = await h.api.readM12Block(context({ clientes: true, finanzas: true }, { sources: [source], sourcesComplete }), 'renovaciones')
    assert.equal(result.completa, expected, `${contractCount}/${invoiceCount}/${sourcesComplete}`)
    assert.equal(result.renovaciones.length, Math.min(contractCount, policy.M12_LIMIT))
    assert.match(result.aviso, /no hay fecha de renovación contractual verificable/)
    assert.ok(result.renovaciones.every(row => row.tipo === 'Fin de permanencia (no fecha de renovación)'))
    assert.ok(result.periodos.every(row => row.estado === 'REVISAR'))
    const query = h.queries.find(q => q.table === 'factura')!
    assert.deepEqual(plain(query.args.select), { fecha: true })
    assert.equal(query.args.take, policy.M12_LIMIT + 1)
  }
})

test('renovaciones sin finanzas no consulta facturas y true sólo describe lectura local, no cobertura ISP', async () => {
  const h = fixture({ 'ispContratoArea1.findMany': contracts(1) })
  const result = await h.api.readM12Block(context({ clientes: true }, { sources: [source] }), 'renovaciones')
  assert.equal(result.completa, true)
  assert.deepEqual(plain(result.periodos), [])
  assert.deepEqual(h.queries.map(q => q.table), ['ispContratoArea1'])
  assert.match(result.aviso, /Sin permiso financiero/)
  assert.match(result.aviso, /cobertura de importación/)
})

test('sin fuente o sin permanencia no inventa renovación y mantiene aviso; completitud local independiente', async () => {
  const empty = fixture()
  const result = await empty.api.readM12Block(context(), 'renovaciones')
  assert.equal(result.completa, true)
  assert.deepEqual(plain(result.renovaciones), [])
  assert.deepEqual(empty.queries, [])
  assert.match(result.aviso, /Sin fuente ISP local/)
  assert.match(result.aviso, /no hay fecha de renovación contractual verificable/)
  const partial = await empty.api.readM12Block(context({ clientes: true }, { sourcesComplete: false }), 'renovaciones')
  assert.equal(partial.completa, false)
  const h = fixture({ 'ispContratoArea1.findMany': [{ ...contracts(1)[0], permanenciaHasta: null }] })
  const noDate = await h.api.readM12Block(context({ clientes: true }, { sources: [source] }), 'renovaciones')
  assert.equal(noDate.completa, true)
  assert.deepEqual(plain(noDate.renovaciones), [])
  assert.match(noDate.aviso, /fin de permanencia, no compromisos de renovación/)
})

test('puertas de bloques devuelven 403 antes de cualquier tabla de negocio o proveedor', async () => {
  const blocks: M12Block[] = ['datos', 'contratos', 'facturas', 'margen', 'renovaciones', 'actividad', 'correos']
  for (const block of blocks) {
    const h = fixture()
    await assert.rejects(h.api.readM12Block(context({}), block), { status: 403 })
    assert.deepEqual(h.queries, [])
    assert.deepEqual(h.providerCalls, [])
  }
  for (const block of ['contratos', 'facturas', 'margen', 'renovaciones'] as const) {
    const h = fixture()
    await assert.rejects(h.api.readM12Block(context({ crm: true, finanzas: true, margen: true }, { empresaId: 'company_12' }), block), { status: 403 })
    assert.deepEqual(h.queries, [])
  }
})

test('fallback de contratos usa clienteIdIsp persistido, no id web ni ispGestionId', async () => {
  const h = fixture({ 'contratoServicio.findMany': [] })
  const result = await h.api.readM12Block(context({ clientes: true }, { clients: [web] }), 'contratos')
  assert.equal(result.completa, true)
  assert.deepEqual(h.queries.map(q => q.table), ['contratoServicio'])
  assert.deepEqual(plain(h.queries[0].args.where), { clienteId: { in: ['legacy-712'] } })
})

test('correos mantiene helper readonly Outlook; sin conexión no obtiene token ni usa Graph', async () => {
  const h = fixture({ 'usuarioAdmin.findUnique': { id: 7, activo: true, email: 'own@example.invalid' } })
  const result = await h.api.readM12Block(context({ crm: true, contactos: true, correos: true }, { empresaId: 'company_12' }), 'correos')
  assert.equal(result.visible, false)
  assert.deepEqual(plain(result.eventos), [])
  assert.deepEqual(h.queries.map(q => q.table), ['usuarioAdmin'])
  assert.deepEqual(h.providerCalls, ['readM12Mailbox', 'status'])
})

test('facturas usan vencimiento sólo por FK y no sustituyen estado/saldo ISP ni tramos por vencimiento', async () => {
  const due = new Date('2027-01-31T00:00:00Z')
  const row = { id: 1, numeroDocumento: 'TEST/1', fecha: stamp, total: 121, totalPendiente: 21, situacion: 'PENDIENTE', facturaEmitidaB4: { fechaVencimiento: due } }
  const h = fixture({ 'factura.findMany': [row, { ...row, id: 2, facturaEmitidaB4: null }], 'factura.aggregate': { _sum: { totalPendiente: 42 } } })
  const result = await h.api.readM12Block(context({ clientes: true, finanzas: true }, { sources: [source], clients: [web] }), 'facturas')
  assert.equal(result.facturas[0].vencimiento, due.toISOString())
  assert.equal(result.facturas[1].vencimiento, null)
  assert.equal(result.facturas[0].pendiente, 21)
  assert.equal(result.facturas[0].estado, 'PENDIENTE')
  assert.equal(result.deuda.total, 42)
  assert.deepEqual(plain(h.queries[0].args.select.facturaEmitidaB4), { select: { fechaVencimiento: true } })
  assert.equal(h.queries[0].args.take, policy.M12_LIMIT + 1)
  assert.deepEqual(plain(h.queries[0].args.where.idCliente), { in: [712] })
  assert.ok(h.queries.every(q => q.table === 'factura'))
  assert.match(result.aviso!, /estado y saldo permanecen ISP local/)
  assert.match(result.deuda.criterio, /fecha de factura/)
})
