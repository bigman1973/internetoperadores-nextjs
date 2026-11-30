/** Datos exclusivamente ficticios, sin BD/red/proveedores ni carga del dataset privado. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
import { ErrorIspManda, normalizarDocumento, normalizarNombre, planificarReglaIspManda } from '../lib/area1-isp-manda-core'
import type { IspMandaCliente, IspMandaDestino, IspMandaPlan, IspMandaPropuesta, IspMandaSnapshot } from '../lib/area1-isp-manda-types'

const FECHA = '2026-11-30T12:00:00.000Z'
const cliente = (id = 'r1', overrides: Partial<IspMandaCliente> = {}): IspMandaCliente => ({
  id, ispClienteId: `isp-${id}`, codigo: `C-${id}`, nombre: `Sociedad Ficticia ${id}, S.L.`, nombreComercial: null,
  cif: 'B12345678', nif: null, docNormalizado: 'B12345678', segmentoCrm: 'EMPRESA', personaFisica: false,
  clienteWebId: null, crmEmpresaId: null, crmContactoId: null, presenteEnUltimoFichero: true,
  fechaFin: null, baneado: false, huella: `huella-${id}`, updatedAt: FECHA, ...overrides,
})
const destino = (id = 'e1', overrides: Partial<IspMandaDestino> = {}): IspMandaDestino => ({
  id, nombre: 'Sociedad Ficticia r1 SL', nombreComercial: null, nif: 'B12345678', docNormalizado: 'B12345678',
  segmentoCrm: 'EMPRESA', activo: true, updatedAt: FECHA, ...overrides,
})
const propuesta = (id = 'p1', tipo = 'CRM_EMPRESA', destinoId = 'e1', row = 'r1', overrides: Partial<IspMandaPropuesta> = {}): IspMandaPropuesta => ({
  id, ispClienteRowId: row, tipo, destinoId, motivo: 'NIF', confianza: 'ALTA', estado: 'PENDIENTE', updatedAt: FECHA, ...overrides,
})
const snapshot = (overrides: Partial<IspMandaSnapshot> = {}): IspMandaSnapshot => ({
  clientes: [cliente()], empresas: [], contactos: [], web: [], propuestas: [], empresaWeb: [], fechaReferencia: FECHA, ...overrides,
})
const particular = (id = 'r1', overrides: Partial<IspMandaCliente> = {}) => cliente(id, {
  nombre: `Persona Ficticia ${id}`, segmentoCrm: 'PARTICULAR', personaFisica: true, cif: null, nif: '12345678Z', docNormalizado: '12345678Z', ...overrides,
})
const contacto = (id = 'ct1', overrides: Partial<IspMandaDestino> = {}) => destino(id, {
  nombre: 'Persona Ficticia r1', segmentoCrm: 'PARTICULAR', nif: '12345678Z', docNormalizado: '12345678Z', documentoPersonal: '12345678Z', ...overrides,
})
const accion = (p: IspMandaPlan, categoria: string, row = 'r1') => p.acciones.find(a => a.ispClienteRowId === row && a.categoria === categoria)
const decision = (p: IspMandaPlan, id: string) => p.decisiones.find(d => d.id === id)
function plan(s: IspMandaSnapshot): IspMandaPlan {
  const antes = JSON.stringify(s)
  const p = planificarReglaIspManda(s)
  assert.equal(JSON.stringify(s), antes, 'no muta el snapshot')
  const pendingIds = s.propuestas.filter(v => v.estado === 'PENDIENTE').map(v => v.id).sort()
  assert.deepEqual(p.decisiones.map(d => d.id).sort(), pendingIds, 'exactamente una decisión para todos los pendientes')
  assert.equal(new Set(p.acciones.map(a => a.key)).size, p.acciones.length, 'una acción por cuenta/categoría')
  assert.equal(new Set(p.decisiones.map(d => d.id)).size, p.decisiones.length, 'no decisiones duplicadas')
  assert.ok(p.decisiones.every(d => d.accion === 'CONFIRMAR' || d.accion === 'DESCARTAR'))
  assert.equal(p.resumen.propuestasPendientes, pendingIds.length)
  assert.equal(p.resumen.propuestasConfirmar + p.resumen.propuestasDescartar, pendingIds.length)
  assert.equal(p.resumen.fichasCrear, p.resumen.crearEmpresas + p.resumen.crearContactos)
  assert.equal(p.resumen.enlaces, p.resumen.enlazarEmpresas + p.resumen.enlazarContactos + p.resumen.enlazarWeb)
  for (const d of p.decisiones.filter(d => d.accion === 'CONFIRMAR')) {
    const a = p.acciones.find(a => a.propuestaId === d.id)
    assert.ok(a && (a.accion === 'CREAR' || a.accion === 'ENLAZAR'), 'confirmación respaldada por acción explícita')
    const prop = s.propuestas.find(v => v.id === d.id)!
    if (prop.tipo.startsWith('CREAR_')) assert.equal(a.accion, 'CREAR', 'CREAR sólo se confirma si se crea')
  }
  return p
}
let casos = 0
function test(nombre: string, f: () => void) { f(); casos++; console.log(`ok ${casos} - ${nombre}`) }
function cerrado(s: IspMandaSnapshot, code: string) {
  assert.throws(() => planificarReglaIspManda(s), e => e instanceof ErrorIspManda && e.code === code && e.codigo === code)
}

test('normalizadores fiscales idénticos al importador; NFKD, SL/SA/SCP/SCOOP, sin alias', () => {
  const source = readFileSync('lib/crm-isp-import-core.ts', 'utf8')
  const fragment = source.slice(source.indexOf('export function normalizarNombre'), source.indexOf('function entero'))
  const m: { exports: Record<string, (v: unknown) => string | null> } = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fragment, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module: m, exports: m.exports })
  for (const nombre of ['Ácme, S.L.', 'Ácme S.A.U.', 'Acme S.C.P.', 'Acme S.COOP', 'Acme SLL', 'Acme SLP', '', null, 'José Muñoz']) {
    assert.equal(normalizarNombre(nombre), m.exports.normalizarNombre(nombre))
  }
  assert.equal(normalizarNombre('Ácme, S.L.'), 'ACME')
  assert.equal(normalizarDocumento('ES B-12345678'), 'B12345678')
  assert.equal(normalizarDocumento(null), null)
})

test('36 casos sintéticos estilo ID ISP + fiscal: código distinto no impide enlace WEB; crea ficha sin CREAR propuesta', () => {
  const clientes: IspMandaCliente[] = [], web: IspMandaDestino[] = [], propuestas: IspMandaPropuesta[] = []
  for (let i = 1; i <= 36; i++) {
    const c = cliente(`r${i}`, { cif: null, docNormalizado: null })
    clientes.push(c)
    web.push(destino(String(i), { nombre: c.nombre, nif: null, docNormalizado: null, ispClienteId: c.ispClienteId, codigo: 'CODIGO-DIFERENTE' }))
    propuestas.push(propuesta(`p${i}`, 'CLIENTE_WEB', String(i), c.id, { motivo: 'ID_ISP_CODIGO_DISTINTO' }))
  }
  const p = plan(snapshot({ clientes, web, propuestas }))
  assert.equal(p.resumen.enlazarWeb, 36)
  assert.equal(p.resumen.crearEmpresas, 36)
  assert.equal(p.resumen.propuestasConfirmar, 36)
  assert.ok(p.acciones.filter(a => a.categoria === 'EMPRESA').every(a => a.propuestaId === null))
})

test('CODIGO de otra identidad se descarta, sin penalizar el candidato ID válido', () => {
  const s = snapshot({ web: [
    destino('11', { nombre: 'Identidad Equivocada', ispClienteId: 'otro-isp', codigo: 'C-r1' }),
    destino('12', { ispClienteId: 'isp-r1', codigo: 'otro-codigo' }),
  ], propuestas: [propuesta('codigo', 'CLIENTE_WEB', '11', 'r1', { motivo: 'CODIGO' }), propuesta('id', 'CLIENTE_WEB', '12', 'r1', { motivo: 'ID_ISP_CODIGO_DISTINTO' })] })
  const p = plan(s)
  assert.equal(accion(p, 'WEB')?.destinoId, '12')
  assert.equal(decision(p, 'codigo')?.accion, 'DESCARTAR')
  assert.equal(decision(p, 'id')?.accion, 'CONFIRMAR')
})

test('código solo nunca prueba identidad y la regla no crea WEB', () => {
  const p = plan(snapshot({ web: [destino('11', { nif: null, docNormalizado: null, codigo: 'C-r1' })],
    propuestas: [propuesta('codigo', 'CLIENTE_WEB', '11', 'r1', { motivo: 'CODIGO' })] }))
  assert.equal(accion(p, 'WEB'), undefined)
  assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
  assert.equal(decision(p, 'codigo')?.accion, 'DESCARTAR')
})

test('empresa NIF único + fiscal idéntico: prefiere CRM propuesto al CREAR redundante', () => {
  const p = plan(snapshot({ empresas: [destino()], propuestas: [propuesta(), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO')] }))
  assert.equal(accion(p, 'EMPRESA')?.accion, 'ENLAZAR')
  assert.equal(p.resumen.crearEmpresas, 0)
  assert.equal(decision(p, 'p1')?.accion, 'CONFIRMAR')
  assert.equal(decision(p, 'crear')?.accion, 'DESCARTAR')
})

test('destinos CRM exactos no propuestos no se reutilizan', () => {
  const p = plan(snapshot({ empresas: [destino()], propuestas: [propuesta('crear', 'CREAR_EMPRESA', 'NUEVO')] }))
  assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
  assert.equal(decision(p, 'crear')?.accion, 'CONFIRMAR')
})

test('NIF compartido en ISP aunque fiscal distinto: crea una ficha separada por ID ISP', () => {
  const p = plan(snapshot({ clientes: [cliente(), cliente('r2')], empresas: [destino()], propuestas: [
    propuesta(), propuesta('p2', 'CRM_EMPRESA', 'e1', 'r2'),
  ] }))
  assert.equal(p.resumen.enlazarEmpresas, 0)
  assert.equal(p.resumen.crearEmpresas, 2)
  assert.equal(p.resumen.propuestasDescartar, 2)
})

test('NIF compartido en destinos, incluso destino no propuesto o inactivo: no elegir uno', () => {
  for (const otro of [destino('e2'), destino('e2', { nombre: 'Otra Identidad', activo: false })]) {
    const p = plan(snapshot({ empresas: [destino(), otro], propuestas: [propuesta()] }))
    assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
    assert.equal(decision(p, 'p1')?.motivo, 'DOCUMENTO_NO_UNICO')
  }
})

test('nombre comercial/alias iguales con fiscal distinto no enlazan empresa ni WEB', () => {
  const s = snapshot({ clientes: [cliente('r1', { nombreComercial: 'Alias Compartido' })],
    empresas: [destino('e1', { nombre: 'Razón Fiscal Diferente', nombreComercial: 'Alias Compartido' })],
    web: [destino('11', { nombre: 'Alias Compartido', ispClienteId: 'isp-r1' })],
    propuestas: [propuesta(), propuesta('web', 'CLIENTE_WEB', '11')] })
  const p = plan(s)
  assert.equal(p.resumen.enlaces, 0)
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.propuestasDescartar, 2)
})

test('particular: documento personal local acreditado + fiscal único permite enlace aun si motivo EMAIL', () => {
  const p = plan(snapshot({ clientes: [particular()], contactos: [contacto()], propuestas: [
    propuesta('ct', 'CRM_CONTACTO', 'ct1', 'r1', { motivo: 'EMAIL' }), propuesta('crear', 'CREAR_CONTACTO', 'NUEVO'),
  ] }))
  assert.equal(accion(p, 'CONTACTO')?.accion, 'ENLAZAR')
  assert.equal(decision(p, 'ct')?.accion, 'CONFIRMAR')
  assert.equal(decision(p, 'crear')?.accion, 'DESCARTAR')
})

test('EMAIL solo/shared sin documento local nunca prueba contacto; una ficha propia por particular', () => {
  const p = plan(snapshot({ clientes: [particular('r1', { email: 'compartido@example.invalid' }), particular('r2', { email: 'compartido@example.invalid', nif: '87654321X', docNormalizado: '87654321X' })],
    contactos: [contacto('ct1', { documentoPersonal: null, nif: null, docNormalizado: null })], propuestas: [
      propuesta('ct1', 'CRM_CONTACTO', 'ct1', 'r1', { motivo: 'EMAIL' }), propuesta('ct2', 'CRM_CONTACTO', 'ct1', 'r2', { motivo: 'EMAIL' }),
    ] }))
  assert.equal(p.resumen.crearContactos, 2)
  assert.equal(p.resumen.enlazarContactos, 0)
  assert.equal(p.resumen.propuestasDescartar, 2)
})

test('contacto nombre-email inválido no es nombre fiscal exacto; ni CIF empresarial como documento personal', () => {
  for (const ct of [contacto('ct1', { nombre: 'persona@example.invalid' }), contacto('ct1', { documentoPersonal: 'B12345678', nif: 'B12345678', docNormalizado: 'B12345678' })]) {
    const p = plan(snapshot({ clientes: [particular()], contactos: [ct], propuestas: [propuesta('ct', 'CRM_CONTACTO', 'ct1')] }))
    assert.equal(accion(p, 'CONTACTO')?.accion, 'CREAR')
    assert.equal(decision(p, 'ct')?.accion, 'DESCARTAR')
  }
})

test('contacto con nombre fiscal repetido o documento personal compartido no se reutiliza', () => {
  for (const extra of [contacto('ct2', { nif: '87654321X', docNormalizado: '87654321X', documentoPersonal: '87654321X' }), contacto('ct2', { nombre: 'Otra Persona' })]) {
    const p = plan(snapshot({ clientes: [particular()], contactos: [contacto(), extra], propuestas: [propuesta('ct', 'CRM_CONTACTO', 'ct1')] }))
    assert.equal(accion(p, 'CONTACTO')?.accion, 'CREAR')
  }
})

test('empresa sociedad descarta CRM_CONTACTO sin crear persona genérica', () => {
  const p = plan(snapshot({ contactos: [contacto()], propuestas: [propuesta('ct', 'CRM_CONTACTO', 'ct1')] }))
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.crearContactos, 0)
  assert.equal(accion(p, 'CONTACTO'), undefined)
  assert.equal(decision(p, 'ct')?.motivo, 'EMPRESA_NO_REQUIERE_CONTACTO_GENERICO')
})

test('autónomo: titular extra explícito y deduplicado entre múltiples propuestas; nunca implícito', () => {
  const p = plan(snapshot({ clientes: [cliente('r1', { personaFisica: true })], propuestas: [
    propuesta('e1', 'CREAR_EMPRESA', 'NUEVO'), propuesta('e2', 'CREAR_EMPRESA', 'NUEVO'),
    propuesta('ct1', 'CREAR_CONTACTO', 'NUEVO'), propuesta('ct2', 'CREAR_CONTACTO', 'NUEVO'),
  ] }))
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.crearContactos, 1)
  assert.equal(p.resumen.titularesAutonomosCrear, 1)
  assert.equal(p.resumen.propuestasConfirmar, 2)
  assert.equal(p.resumen.propuestasDescartar, 2)
  assert.ok(accion(p, 'CONTACTO')?.motivos.includes('TITULAR_AUTONOMO_EXPLICITO'))
})

test('autónomo sin CREAR_CONTACTO: titular nuevo explícito con propuestaId null; contacto anterior preservado', () => {
  const c = cliente('r1', { personaFisica: true })
  const s = snapshot({ clientes: [c], contactos: [contacto('ct1', { segmentoCrm: 'EMPRESA' })], propuestas: [
    propuesta('e', 'CREAR_EMPRESA', 'NUEVO'), propuesta('ct', 'CRM_CONTACTO', 'ct1'),
  ] })
  const p = plan(s)
  assert.equal(accion(p, 'CONTACTO')?.accion, 'CREAR')
  assert.equal(accion(p, 'CONTACTO')?.propuestaId, null)
  assert.equal(p.resumen.titularesAutonomosCrear, 1)
  const preservado = plan({ ...s, clientes: [{ ...c, crmContactoId: 'titular-previo' }] })
  assert.equal(accion(preservado, 'CONTACTO')?.accion, 'CONSERVAR')
  assert.equal(accion(preservado, 'CONTACTO')?.destinoId, 'titular-previo')
  assert.equal(preservado.resumen.crearContactos, 0)
  assert.equal(preservado.resumen.titularesAutonomosCrear, 0)
})

test('múltiples propuestas de una cuenta: crea una ficha y descarta alternativas/CREAR duplicados', () => {
  const p = plan(snapshot({ empresas: [destino('e1', { nombre: 'Otro Fiscal' }), destino('e2', { nif: 'B87654321', docNormalizado: 'B87654321' })], propuestas: [
    propuesta('a', 'CRM_EMPRESA', 'e1'), propuesta('b', 'CRM_EMPRESA', 'e2'), propuesta('c', 'CREAR_EMPRESA', 'NUEVO'), propuesta('d', 'CREAR_EMPRESA', 'NUEVO'),
  ] }))
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.propuestasConfirmar, 1)
  assert.equal(decision(p, 'c')?.accion, 'CONFIRMAR')
  assert.equal(p.resumen.propuestasDescartar, 3)
})

test('propuestas duplicadas al mismo destino seguro: una confirmación y una acción', () => {
  const p = plan(snapshot({ empresas: [destino()], propuestas: [propuesta('b'), propuesta('a')] }))
  assert.equal(p.resumen.enlazarEmpresas, 1)
  assert.equal(decision(p, 'a')?.accion, 'CONFIRMAR')
  assert.equal(decision(p, 'b')?.accion, 'DESCARTAR')
})

test('preserva todas las categorías previas, incluso destino inactivo/faltante y cuenta baja', () => {
  const p = plan(snapshot({ clientes: [cliente('r1', { crmEmpresaId: 'old-company', crmContactoId: 'old-person', clienteWebId: 99, fechaFin: '2020-01-01' })],
    propuestas: [propuesta(), propuesta('ct', 'CRM_CONTACTO', 'ct1'), propuesta('web', 'CLIENTE_WEB', '11'), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO')] }))
  assert.equal(p.resumen.conservarEnlaces, 3)
  assert.equal(p.resumen.fichasCrear, 0)
  assert.equal(p.resumen.enlaces, 0)
  assert.equal(p.resumen.propuestasDescartar, 4)
  assert.equal(accion(p, 'EMPRESA')?.destinoId, 'old-company')
})

test('48 confirmados sintéticos intactos: no cohort, no acciones/decisiones, aun incluidos en firma', () => {
  const clientes = Array.from({ length: 48 }, (_, i) => cliente(`old${i}`, { crmEmpresaId: `e${i}` }))
  const propuestas = clientes.map((c, i) => propuesta(`oldp${i}`, 'CRM_EMPRESA', `e${i}`, c.id, { estado: 'CONFIRMADO' }))
  const p = plan(snapshot({ clientes, propuestas }))
  assert.deepEqual(p.acciones, [])
  assert.deepEqual(p.decisiones, [])
  assert.equal(p.resumen.cuentasIsp, 0)
})

test('CREAR_EMPRESA + safeWEB coexisten en misma cuenta como acciones independientes', () => {
  const p = plan(snapshot({ web: [destino('11', { ispClienteId: 'isp-r1' })], propuestas: [
    propuesta('crear', 'CREAR_EMPRESA', 'NUEVO'), propuesta('web', 'CLIENTE_WEB', '11'),
  ] }))
  assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
  assert.equal(accion(p, 'WEB')?.accion, 'ENLAZAR')
  assert.equal(p.resumen.propuestasConfirmar, 2)
})

test('particular con sólo WEB errónea crea contacto sin inventar propuesta/decisión CREAR', () => {
  const p = plan(snapshot({ clientes: [particular()], web: [destino('11')], propuestas: [propuesta('web', 'CLIENTE_WEB', '11')] }))
  assert.equal(p.resumen.crearContactos, 1)
  assert.equal(accion(p, 'CONTACTO')?.propuestaId, null)
  assert.equal(p.decisiones.length, 1)
  assert.equal(decision(p, 'web')?.accion, 'DESCARTAR')
})

test('WEB alternativa NIF/fiscal únicos permite enlace, NIF compartido no', () => {
  const s = snapshot({ web: [destino('11')], propuestas: [propuesta('web', 'CLIENTE_WEB', '11')] })
  assert.equal(accion(plan(s), 'WEB')?.accion, 'ENLAZAR')
  assert.equal(accion(plan({ ...s, clientes: [cliente(), cliente('r2')] }), 'WEB'), undefined)
  assert.equal(accion(plan({ ...s, web: [destino('11'), destino('12')] }), 'WEB'), undefined)
})

test('WEB ID único permite enlace sin NIF aun con NIF compartido; varios destinos ID no', () => {
  const s = snapshot({ clientes: [cliente(), cliente('r2')], web: [destino('11', { ispClienteId: 'isp-r1' })], propuestas: [propuesta('web', 'CLIENTE_WEB', '11')] })
  assert.equal(accion(plan(s), 'WEB')?.accion, 'ENLAZAR')
  assert.equal(accion(plan({ ...s, web: [...s.web, destino('12', { ispClienteId: 'isp-r1', activo: false })] }), 'WEB'), undefined)
})

test('WEB ocupada por otra source no se reasigna; un destino con otro ID ISP no se usa por NIF', () => {
  const s = snapshot({ clientes: [cliente(), cliente('r2', { clienteWebId: 11 })], web: [destino('11', { ispClienteId: 'isp-r1' })], propuestas: [propuesta('web', 'CLIENTE_WEB', '11')] })
  assert.equal(accion(plan(s), 'WEB'), undefined)
  const p = plan(snapshot({ web: [destino('11', { ispClienteId: 'otro-isp' })], propuestas: s.propuestas }))
  assert.equal(accion(p, 'WEB'), undefined)
  assert.equal(decision(p, 'web')?.motivo, 'DESTINO_OCUPADO_OTRA_SOURCE')
})

test('CRM ocupado directamente por otra source no se reasigna', () => {
  const p = plan(snapshot({ clientes: [cliente(), cliente('r2', { cif: 'B87654321', docNormalizado: 'B87654321', crmEmpresaId: 'e1' })],
    empresas: [destino()], propuestas: [propuesta()] }))
  assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
  assert.equal(decision(p, 'p1')?.motivo, 'DESTINO_OCUPADO_OTRA_SOURCE')
})

test('empresa/WEB en otra empresa: aviso genérico, crea nueva sin desmontar el enlace histórico', () => {
  const p = plan(snapshot({ web: [destino('11', { ispClienteId: 'isp-r1' })], empresaWeb: [{ empresaId: 'empresa-historica', clienteId: 11 }], propuestas: [
    propuesta('web', 'CLIENTE_WEB', '11'), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO'),
  ] }))
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.enlazarWeb, 1)
  assert.ok(p.avisos.some(a => a.startsWith('EMPRESA_WEB_YA_EN_OTRA_EMPRESA')))
  assert.ok(!p.avisos.join(' ').includes('empresa-historica'), 'aviso genérico no revela otra identidad')
})

test('baja, baneado y ausente: aviso y creación histórica, nunca se omite cuenta ni se enlaza nuevo', () => {
  for (const o of [{ fechaFin: '2020-01-01' }, { baneado: true }, { presenteEnUltimoFichero: false }]) {
    const p = plan(snapshot({ clientes: [cliente('r1', o)], empresas: [destino()], web: [destino('11', { ispClienteId: 'isp-r1' })], propuestas: [
      propuesta(), propuesta('web', 'CLIENTE_WEB', '11'), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO'),
    ] }))
    assert.equal(p.resumen.cuentasIsp, 1)
    assert.equal(p.resumen.crearEmpresas, 1)
    assert.equal(p.resumen.enlaces, 0)
    assert.ok(p.avisos.length > 0)
    assert.ok(accion(p, 'EMPRESA')?.motivos.includes('COPIA_HISTORICA_ISP'))
    assert.equal(decision(p, 'crear')?.accion, 'CONFIRMAR')
  }
})

test('fechaReferencia determina baja, sin Date.now/randomness', () => {
  const s = snapshot({ clientes: [cliente('r1', { fechaFin: '2026-12-02' })], empresas: [destino()], propuestas: [propuesta()] })
  assert.equal(accion(plan(s), 'EMPRESA')?.accion, 'ENLAZAR')
  const p = plan({ ...s, fechaReferencia: '2026-12-03T12:00:00.000Z' })
  assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
  assert.notEqual(p.hash, plan(s).hash)
})

test('destino inactivo o segmento null/incompatible: crea ficha en lugar de enlazar', () => {
  for (const o of [{ activo: false }, { segmentoCrm: 'PARTICULAR' }, { segmentoCrm: null }]) {
    const p = plan(snapshot({ empresas: [destino('e1', o)], propuestas: [propuesta()] }))
    assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
    assert.equal(decision(p, 'p1')?.accion, 'DESCARTAR')
  }
})

test('documentos brutos/normalizados contradictorios bloquean CRM y WEB incluso por mismo ID', () => {
  for (const o of [{ cif: 'B87654321' }, { nif: 'B87654321' }, { docNormalizado: 'B87654321' }]) {
    const p = plan(snapshot({ clientes: [cliente('r1', o)], empresas: [destino()], web: [destino('11', { ispClienteId: 'isp-r1' })], propuestas: [propuesta(), propuesta('web', 'CLIENTE_WEB', '11')] }))
    assert.equal(p.resumen.enlaces, 0)
    assert.equal(p.resumen.crearEmpresas, 1)
    assert.ok(p.avisos.some(a => a.startsWith('DOCUMENTOS_CONTRADICTORIOS')))
  }
  const p = plan(snapshot({ empresas: [destino('e1', { nif: 'B87654321' })], propuestas: [propuesta()] }))
  assert.equal(decision(p, 'p1')?.motivo, 'DOCUMENTOS_CONTRADICTORIOS')
  const ct = plan(snapshot({ clientes: [particular()], contactos: [contacto('ct1', { documentoPersonal: '87654321X' })], propuestas: [propuesta('ct', 'CRM_CONTACTO', 'ct1')] }))
  assert.equal(decision(ct, 'ct')?.motivo, 'DOCUMENTOS_CONTRADICTORIOS')
})

test('no cohorte parcial ante ID duplicados en cualquier tabla o ID ISP duplicado', () => {
  cerrado(snapshot({ clientes: [cliente(), cliente()] }), 'ID_DUPLICADO')
  cerrado(snapshot({ clientes: [cliente(), cliente('r2', { ispClienteId: 'isp-r1' })] }), 'ID_DUPLICADO')
  cerrado(snapshot({ empresas: [destino(), destino()] }), 'ID_DUPLICADO')
  cerrado(snapshot({ contactos: [contacto(), contacto()] }), 'ID_DUPLICADO')
  cerrado(snapshot({ web: [destino('11'), destino('11')] }), 'ID_DUPLICADO')
  cerrado(snapshot({ propuestas: [propuesta(), propuesta()] }), 'ID_DUPLICADO')
  cerrado(snapshot({ empresaWeb: [{ empresaId: 'e1', clienteId: 11 }, { empresaId: 'e1', clienteId: 11 }] }), 'ID_DUPLICADO')
})

test('source faltante, segmento/tipo desconocido, ID o fecha inválidos arrojan code cerrado', () => {
  cerrado(snapshot({ propuestas: [propuesta('p', 'CRM_EMPRESA', 'e1', 'missing')] }), 'SOURCE_FALTA')
  cerrado(snapshot({ clientes: [cliente('r1', { segmentoCrm: 'PARTNER' })] }), 'SEGMENTO_DESCONOCIDO')
  cerrado(snapshot({ propuestas: [propuesta('p', 'CREAR_WEB')] }), 'TIPO_PROPUESTA_DESCONOCIDO')
  cerrado(snapshot({ clientes: [cliente('', { ispClienteId: '' })] }), 'ID_INVALIDO')
  cerrado(snapshot({ fechaReferencia: 'fecha inválida' }), 'FECHA_REFERENCIA_INVALIDA')
  cerrado(snapshot({ clientes: [cliente('r1', { fechaFin: 'fecha inválida' })] }), 'FECHA_FIN_INVALIDA')
  cerrado(snapshot({ web: [destino('no-numérico')] }), 'ID_INVALIDO')
  cerrado(snapshot({ clientes: [cliente('r1', { clienteWebId: 0 })] }), 'ID_INVALIDO')
})

test('hash snapshot completo: cambia propuesta no elegida, contacto, empresa, source, web, link, fecha', () => {
  const s = snapshot({ clientes: [cliente(), cliente('r2', { cif: 'B87654321', docNormalizado: 'B87654321' })], empresas: [destino(), destino('e2', { nif: 'B22222222', docNormalizado: 'B22222222' })],
    contactos: [contacto()], web: [destino('11')], empresaWeb: [{ empresaId: 'e2', clienteId: 11 }], propuestas: [
      propuesta(), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO'), propuesta('old', 'CRM_EMPRESA', 'e2', 'r2', { estado: 'CONFIRMADO' }),
    ] })
  const base = plan(s)
  assert.match(base.hash, /^[a-f0-9]{64}$/)
  const modificaciones: Array<(v: IspMandaSnapshot) => void> = [
    v => { v.propuestas[1].confianza = 'BAJA' }, v => { v.propuestas[2].updatedAt = '2026-12-01' },
    v => { v.contactos[0].nombreComercial = 'Cambio no seleccionado' }, v => { v.empresas[1].updatedAt = '2026-12-01' },
    v => { v.clientes[1].telefono = '000000000' }, v => { v.clientes[0].email = 'nuevo@example.invalid' },
    v => { v.web[0].codigo = 'nuevo' }, v => { v.empresaWeb[0].empresaId = 'e-distinto' },
    v => { v.fechaReferencia = '2026-12-01T12:00:00.000Z' }, v => { v.clientes[0].huella = 'otra' },
    v => { v.empresas[0].nombreComercial = 'Alias sin efecto identidad' },
  ]
  for (const modificar of modificaciones) {
    const copy = structuredClone(s); modificar(copy)
    assert.notEqual(plan(copy).hash, base.hash)
  }
})

test('firma/acciones/decisiones estables con orden de tablas y claves de objetos, sin aleatoriedad', () => {
  const s = snapshot({ clientes: [cliente(), cliente('r2', { cif: 'B87654321', docNormalizado: 'B87654321' })], empresas: [destino(), destino('e2', { nif: 'B22222222', docNormalizado: 'B22222222' })],
    contactos: [contacto('ct1'), contacto('ct2')], web: [destino('11'), destino('12')],
    empresaWeb: [{ empresaId: 'old1', clienteId: 11 }, { empresaId: 'old2', clienteId: 12 }], propuestas: [
      propuesta(), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO'), propuesta('r2crear', 'CREAR_EMPRESA', 'NUEVO', 'r2'),
    ] })
  const inverso = structuredClone(s)
  for (const k of ['clientes', 'empresas', 'contactos', 'web', 'empresaWeb', 'propuestas'] as const) inverso[k].reverse()
  const clavesInversas = JSON.parse(JSON.stringify(inverso, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).reverse()) : value)) as IspMandaSnapshot
  assert.deepEqual(plan(clavesInversas), plan(s))
  assert.deepEqual(plan(s), plan(s))
  assert.equal(createHash('sha256').update('control').digest('hex').length, 64)
})

test('puro aislado: sólo permite dependencia crypto; bloquea Prisma, I/O, proveedores, tiempo real y randomness', () => {
  const source = readFileSync('lib/area1-isp-manda-core.ts', 'utf8')
  const m: { exports: Record<string, (v: IspMandaSnapshot) => IspMandaPlan> } = { exports: {} }
  const forbidden = () => { throw new Error('IO_RANDOM_CLOCK_FORBIDDEN') }
  const math = Object.create(Math) as Math
  math.random = forbidden
  class SinReloj extends Date { static now = forbidden }
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: m, exports: m.exports, require: (name: string) => { assert.equal(name, 'node:crypto'); return { createHash } },
    Date: SinReloj, Math: math, fetch: forbidden, process: new Proxy({}, { get: forbidden }), console: new Proxy({}, { get: forbidden }),
  })
  const s = snapshot({ propuestas: [propuesta('crear', 'CREAR_EMPRESA', 'NUEVO')] })
  assert.equal(JSON.stringify(m.exports.planificarReglaIspManda(s)), JSON.stringify(plan(s)))
})

console.log(`\n${casos} casos sintéticos OK; 0 BD/red/proveedores, sin datos privados.`)
