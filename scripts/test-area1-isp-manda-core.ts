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
  clientes: [cliente()], empresas: [], contactos: [], web: [], propuestas: [], empresaWeb: [], empresaContacto: [], fechaReferencia: FECHA, ...overrides,
})
const relacionContacto = (overrides: Partial<IspMandaSnapshot['empresaContacto'][number]> = {}): IspMandaSnapshot['empresaContacto'][number] => ({
  empresaId: 'e1', contactoId: 'ct1', principal: false, papel: 'ASESOR', origen: 'LOCAL', activo: true,
  etiquetas: null, createdAt: FECHA, updatedAt: FECHA, ...overrides,
})
const particular = (id = 'r1', overrides: Partial<IspMandaCliente> = {}) => cliente(id, {
  nombre: `Persona Ficticia ${id}`, segmentoCrm: 'PARTICULAR', personaFisica: true, cif: null, nif: '12345678Z', docNormalizado: '12345678Z', ...overrides,
})
const contacto = (id = 'ct1', overrides: Partial<IspMandaDestino> = {}) => destino(id, {
  nombre: 'Persona Ficticia r1', segmentoCrm: 'PARTICULAR', nif: '12345678Z', docNormalizado: '12345678Z', documentoPersonal: '12345678Z', ...overrides,
})
// Regresión 01/12: los positivos de autónomo deben usar DNI personal, no un CIF B + nombre SL.
// No se rebaja ninguna guarda: las sociedades con personaFisica=true se prueban como negativas aparte.
const autonomo = (id = 'r1', overrides: Partial<IspMandaCliente> = {}) => cliente(id, {
  nombre: `Persona Ficticia ${id}`, cif: null, nif: '12345678Z', docNormalizado: '12345678Z', personaFisica: true, ...overrides,
})
const destinoAutonomo = () => destino('e1', { nombre: autonomo().nombre, nif: '12345678Z', docNormalizado: '12345678Z' })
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
  assert.equal(p.resumen.cuentasExcluidas, p.excluidas.length)
  assert.equal(new Set(p.relaciones.map(r => r.key)).size, p.relaciones.length, 'relaciones no duplicadas')
  assert.deepEqual(p.relaciones.map(r => r.key), p.relaciones.map(r => r.key).sort(), 'relaciones ordenadas')
  assert.equal(p.resumen.relacionesTitularCrear, p.relaciones.filter(r => r.tipo === 'TITULAR').length)
  assert.equal(p.resumen.relacionesEmpresaWebCrear, p.relaciones.filter(r => r.tipo === 'EMPRESA_WEB').length)
  for (const r of p.relaciones) {
    const empresa = p.acciones.find(a => a.key === r.empresaAccionKey)
    const dest = p.acciones.find(a => a.key === r.destinoAccionKey)
    const source = s.clientes.find(c => c.id === r.ispClienteRowId)!
    assert.ok(source && empresa && dest, 'relación resuelve ambas refs del plan')
    assert.equal(r.accion, 'CREAR')
    assert.equal(empresa.categoria, 'EMPRESA')
    assert.equal(empresa.ispClienteRowId, source.id)
    assert.equal(dest.ispClienteRowId, source.id)
    assert.notEqual(empresa.accion, 'CONSERVAR')
    assert.notEqual(dest.accion, 'CONSERVAR')
    assert.equal(r.codigoIsp, source.codigo)
    assert.equal(r.nombreIsp, source.nombre)
    assert.ok(!p.excluidas.some(c => c.ispClienteRowId === source.id))
    if (r.tipo === 'TITULAR') {
      assert.ok(source.personaFisica && source.segmentoCrm === 'EMPRESA')
      assert.equal(dest.categoria, 'CONTACTO')
      assert.equal(dest.accion, 'CREAR')
      assert.ok(!s.empresaContacto.some(l => l.empresaId === empresa.destinoId && l.contactoId === dest.destinoId))
    } else {
      assert.equal(dest.categoria, 'WEB')
      assert.equal(dest.accion, 'ENLAZAR')
      assert.ok(!s.empresaWeb.some(l => l.clienteId === Number(dest.destinoId)))
    }
  }
  assert.equal(new Set(p.excluidas.map(c => c.ispClienteRowId)).size, p.excluidas.length, 'exclusiones no duplicadas')
  assert.deepEqual(p.excluidas.map(c => c.ispClienteRowId), p.excluidas.map(c => c.ispClienteRowId).sort(), 'exclusiones ordenadas por ID')
  for (const c of p.excluidas) {
    const source = s.clientes.find(v => v.id === c.ispClienteRowId)!
    assert.ok(source, 'exclusión identifica una cuenta del snapshot')
    assert.deepEqual({ ispClienteRowId: c.ispClienteRowId, codigoIsp: c.codigoIsp, nombreIsp: c.nombreIsp },
      { ispClienteRowId: source.id, codigoIsp: source.codigo, nombreIsp: source.nombre })
    assert.ok(p.acciones.filter(a => a.ispClienteRowId === c.ispClienteRowId).every(a => a.accion === 'CONSERVAR'), 'excluida nunca crea ni enlaza')
    const propuestas = s.propuestas.filter(v => v.ispClienteRowId === c.ispClienteRowId && v.estado === 'PENDIENTE')
    assert.ok(propuestas.length > 0, 'exclusión pertenece a cohorte pendiente')
    assert.ok(propuestas.every(v => decision(p, v.id)?.accion === 'DESCARTAR' && decision(p, v.id)?.motivo === c.motivo))
  }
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

test('000000 y CLIENTE GENERAL excluidos por separado: sin ficha ni nuevo enlace exacto, todas pendientes descartadas', () => {
  for (const [overrides, motivo] of [
    [{ codigo: '000000' }, 'CODIGO_ISP_COMODIN_000000'],
    [{ nombre: 'CLIENTE GENERAL' }, 'NOMBRE_FISCAL_COMODIN_CLIENTE_GENERAL'],
    [{ codigo: '000000', nombre: 'CLIENTE GENERAL' }, 'CODIGO_ISP_COMODIN_000000'],
  ] as const) {
    const c = cliente('r1', overrides)
    const p = plan(snapshot({ clientes: [c], empresas: [destino('e1', { nombre: c.nombre })],
      web: [destino('11', { nombre: c.nombre, ispClienteId: c.ispClienteId })], propuestas: [
        propuesta(), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO'), propuesta('web', 'CLIENTE_WEB', '11'),
      ] }))
    assert.deepEqual(p.excluidas, [{ ispClienteRowId: c.id, codigoIsp: c.codigo, nombreIsp: c.nombre, motivo }])
    assert.deepEqual(p.acciones, [])
    assert.equal(p.resumen.cuentasIsp, 1)
    assert.equal(p.resumen.cuentasExcluidas, 1)
    assert.equal(p.resumen.propuestasDescartar, 3)
    assert.equal(p.resumen.propuestasConfirmar, 0)
  }
})

test('DEMO DEMO y lista cerrada demo/prueba: no CREAR explícito ni implícito, tampoco titular autónomo', () => {
  for (const nombre of ['DEMO DEMO', 'PRUEBA PRUEBA', 'TEST TEST', 'CLIENTE DEMO', 'CLIENTE PRUEBA', 'CLIENTE DE PRUEBA',
    'CLIENTE TEST', 'CUENTA DEMO', 'CUENTA PRUEBA', 'CUENTA DE PRUEBA', 'CUENTA TEST', '  demo   demo  ', ' cliente general ']) {
    for (const segmento of ['PARTICULAR', 'EMPRESA']) {
      const c = particular('r1', { nombre, segmentoCrm: segmento })
      const p = plan(snapshot({ clientes: [c], contactos: [contacto('ct1', { nombre, segmentoCrm: segmento })],
        web: [destino('11', { nombre, segmentoCrm: segmento, ispClienteId: c.ispClienteId })], propuestas: [
          propuesta('ct', 'CRM_CONTACTO', 'ct1'), propuesta('web', 'CLIENTE_WEB', '11'),
          propuesta('crear-ct', 'CREAR_CONTACTO', 'NUEVO'), propuesta('crear-e', 'CREAR_EMPRESA', 'NUEVO'),
        ] }))
      assert.equal(p.resumen.cuentasExcluidas, 1)
      assert.equal(p.resumen.fichasCrear, 0)
      assert.equal(p.resumen.enlaces, 0)
      assert.equal(p.resumen.titularesAutonomosCrear, 0)
      assert.equal(p.resumen.propuestasDescartar, 4)
    }
  }
  const implicita = plan(snapshot({ clientes: [particular('r1', { nombre: 'DEMO DEMO' })],
    propuestas: [propuesta('web', 'CLIENTE_WEB', '11')] }))
  assert.deepEqual(implicita.acciones, [], 'sólo WEB no origina ficha implícita en una excluida')
})

test('nombres reales parecidos, sufijos fiscales y alias comerciales demo/test no son exclusiones', () => {
  for (const nombre of ['Demófilo Testa', 'Testa Servicios, S.L.', 'Demo Soluciones, S.L.', 'Juan Demo Test',
    'CLIENTE GENERAL SERVICIOS SL', 'DEMO DEMO SL', 'TEST TEST SA', 'PRUEBA PRUEBA SL', 'CLIENTE DEMO SL',
    'DEMO-DEMO', 'PRUEBA, PRUEBA', 'Sociedad Test Tecnología']) {
    const c = cliente('r1', { nombre, nombreComercial: 'DEMO DEMO', codigo: '0000001' })
    const p = plan(snapshot({ clientes: [c], empresas: [destino('e1', { nombre })],
      web: [destino('11', { nombre, ispClienteId: c.ispClienteId })], propuestas: [
        propuesta(), propuesta('web', 'CLIENTE_WEB', '11'), propuesta('crear', 'CREAR_EMPRESA', 'NUEVO'),
      ] }))
    assert.deepEqual(p.excluidas, [])
    assert.equal(p.resumen.cuentasExcluidas, 0)
    assert.equal(p.resumen.enlaces, 2, 'identidad exacta se mantiene para nombres no excluidos')
  }
  for (const codigo of ['00000', '0000000', ' 000000 ', 'C000000']) {
    const p = plan(snapshot({ clientes: [cliente('r1', { codigo })], propuestas: [propuesta('crear', 'CREAR_EMPRESA', 'NUEVO')] }))
    assert.equal(p.resumen.cuentasExcluidas, 0, 'el código comodín también es exacto')
    assert.equal(p.resumen.crearEmpresas, 1)
  }
})

test('exclusión conserva todas las FK previas sin proponer relaciones nuevas ni tocar propuestas resueltas', () => {
  const c = cliente('r1', { nombre: 'DEMO DEMO', personaFisica: true, crmEmpresaId: 'old-company', crmContactoId: 'old-person', clienteWebId: 99 })
  const p = plan(snapshot({ clientes: [c], empresaWeb: [{ empresaId: 'otra-company', clienteId: 99 }], propuestas: [
    propuesta(), propuesta('ct', 'CRM_CONTACTO', 'ct1'), propuesta('web', 'CLIENTE_WEB', '11'),
    propuesta('crear-e', 'CREAR_EMPRESA', 'NUEVO'), propuesta('crear-ct', 'CREAR_CONTACTO', 'NUEVO'),
    propuesta('old-confirmado', 'CRM_EMPRESA', 'old-company', 'r1', { estado: 'CONFIRMADO' }),
    propuesta('old-descartado', 'CLIENTE_WEB', '99', 'r1', { estado: 'DESCARTADO' }),
  ] }))
  assert.equal(p.resumen.conservarEnlaces, 3)
  assert.equal(p.resumen.fichasCrear, 0)
  assert.equal(p.resumen.enlaces, 0)
  assert.equal(p.resumen.propuestasDescartar, 5)
  assert.deepEqual(p.acciones.map(a => [a.categoria, a.destinoId, a.propuestaId, a.motivos]), [
    ['CONTACTO', 'old-person', null, ['ENLACE_PREVIO_INALTERADO']],
    ['EMPRESA', 'old-company', null, ['ENLACE_PREVIO_INALTERADO']],
    ['WEB', '99', null, ['ENLACE_PREVIO_INALTERADO']],
  ])
  assert.equal(decision(p, 'old-confirmado'), undefined)
  assert.equal(decision(p, 'old-descartado'), undefined)
  const parcial = plan(snapshot({ clientes: [{ ...c, crmContactoId: null, clienteWebId: null }],
    propuestas: [propuesta('crear-ct', 'CREAR_CONTACTO', 'NUEVO'), propuesta('web', 'CLIENTE_WEB', '11')] }))
  assert.equal(parcial.acciones.length, 1)
  assert.equal(accion(parcial, 'EMPRESA')?.accion, 'CONSERVAR')
})

test('cuenta demo con sólo propuestas resueltas fuera de cohorte: no acciones, decisiones ni exclusiones', () => {
  const p = plan(snapshot({ clientes: [cliente('r1', { nombre: 'DEMO DEMO', crmEmpresaId: 'historica' })],
    propuestas: [propuesta('old', 'CRM_EMPRESA', 'historica', 'r1', { estado: 'CONFIRMADO' })] }))
  assert.deepEqual(p.acciones, [])
  assert.deepEqual(p.decisiones, [])
  assert.deepEqual(p.excluidas, [])
  assert.equal(p.resumen.cuentasExcluidas, 0)
})

test('excluidas siguen en índices de unicidad y ocupación; no liberan destinos históricos', () => {
  const c = cliente('demo', { nombre: 'DEMO DEMO', crmEmpresaId: 'e1' })
  const p = plan(snapshot({ clientes: [cliente(), c], empresas: [destino()], propuestas: [
    propuesta(), propuesta('demo-crear', 'CREAR_EMPRESA', 'NUEVO', c.id),
  ] }))
  assert.equal(p.resumen.cuentasExcluidas, 1)
  assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
  assert.equal(decision(p, 'p1')?.motivo, 'DESTINO_OCUPADO_OTRA_SOURCE')
  const noUnico = plan(snapshot({ clientes: [cliente(), { ...c, crmEmpresaId: null }], empresas: [destino()], propuestas: [propuesta()] }))
  assert.equal(decision(noUnico, 'p1')?.motivo, 'DOCUMENTO_NO_UNICO')
  assert.equal(noUnico.resumen.cuentasExcluidas, 0, 'demo fuera de cohorte permanece en índice pero no cuenta como excluida del plan')
})

test('86 bajas sintéticas no son exclusión: copia histórica sin enlaces nuevos; demo baja sí se excluye por nombre', () => {
  const clientes = Array.from({ length: 86 }, (_, i) => cliente(`baja${i}`, { fechaFin: '2020-01-01' }))
  const empresas = clientes.map((c, i) => destino(`e${i}`, { nombre: c.nombre }))
  const propuestas = clientes.flatMap((c, i) => [
    propuesta(`p${i}`, 'CRM_EMPRESA', `e${i}`, c.id), propuesta(`crear${i}`, 'CREAR_EMPRESA', 'NUEVO', c.id),
  ])
  const p = plan(snapshot({ clientes, empresas, propuestas }))
  assert.equal(p.resumen.cuentasIsp, 86)
  assert.equal(p.resumen.cuentasExcluidas, 0)
  assert.equal(p.resumen.crearEmpresas, 86)
  assert.equal(p.resumen.enlaces, 0)
  assert.ok(p.acciones.every(a => a.motivos.includes('COPIA_HISTORICA_ISP')))
  const demoBaja = plan(snapshot({ clientes: [cliente('r1', { nombre: 'DEMO DEMO', fechaFin: '2020-01-01' })],
    propuestas: [propuesta('crear', 'CREAR_EMPRESA', 'NUEVO')] }))
  assert.equal(demoBaja.resumen.cuentasExcluidas, 1)
  assert.equal(demoBaja.resumen.fichasCrear, 0)
  assert.equal(demoBaja.excluidas[0].motivo, 'NOMBRE_FISCAL_DEMO_PRUEBA_EXACTO')
  assert.ok(!demoBaja.avisos.some(a => a.startsWith('BAJA_ISP:')), 'no anuncia copia histórica que no realizará')
})

test('exclusiones ordenadas y firmadas; política cambia huella aunque no cambien acciones del snapshot', () => {
  const s = snapshot({ clientes: [cliente('z', { nombre: 'DEMO DEMO' }), cliente('a', { codigo: '000000' })], propuestas: [
    propuesta('z-crear', 'CREAR_EMPRESA', 'NUEVO', 'z'), propuesta('a-crear', 'CREAR_EMPRESA', 'NUEVO', 'a'),
  ] })
  const p = plan(s)
  assert.deepEqual(p.excluidas.map(c => c.ispClienteRowId), ['a', 'z'])
  assert.deepEqual(p, plan({ ...s, clientes: [...s.clientes].reverse(), propuestas: [...s.propuestas].reverse() }))
  const source = readFileSync('lib/area1-isp-manda-core.ts', 'utf8')
  function conFuente(text: string, v: IspMandaSnapshot): IspMandaPlan {
    const m: { exports: Record<string, (v: IspMandaSnapshot) => IspMandaPlan> } = { exports: {} }
    vm.runInNewContext(ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
      module: m, exports: m.exports, require: (name: string) => { assert.equal(name, 'node:crypto'); return { createHash } },
    })
    return m.exports.planificarReglaIspManda(v)
  }
  const normal = snapshot({ propuestas: [propuesta('crear', 'CREAR_EMPRESA', 'NUEVO')] })
  const base = plan(normal)
  const politicaDistinta = conFuente(source.replace("'CUENTA TEST',", "'CUENTA TEST', 'DEMO PARA QA',"), normal)
  assert.notEqual(politicaDistinta.hash, base.hash, 'firma incluso política sin exclusiones presentes')
  assert.equal(JSON.stringify(politicaDistinta.acciones), JSON.stringify(base.acciones))
  const sinExclusionesEnHuella = conFuente(source.replace('politicaExclusiones: POLITICA_EXCLUSIONES, excluidas,', 'politicaExclusiones: POLITICA_EXCLUSIONES,'), s)
  assert.notEqual(sinExclusionesEnHuella.hash, p.hash, 'lista explícita también está en la huella')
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
  const p = plan(snapshot({ clientes: [autonomo('r1', { })], propuestas: [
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
  const c = autonomo('r1', { })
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
    assert.equal(p.resumen.cuentasExcluidas, 0)
    assert.deepEqual(p.excluidas, [])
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

test('autónomo activo y baja con ambos CONSERVAR sin par: cero relaciones, decisiones pendientes independientes', () => {
  for (const fechaFin of [null, '2020-01-01']) {
    const s = snapshot({ clientes: [autonomo('r1', { fechaFin,
      crmEmpresaId: 'empresa-historica', crmContactoId: 'contacto-historico', clienteWebId: 99 })], propuestas: [
      propuesta('e', 'CREAR_EMPRESA', 'NUEVO'), propuesta('ct', 'CREAR_CONTACTO', 'NUEVO'), propuesta('w', 'CLIENTE_WEB', '11'),
    ] })
    const p = plan(s)
    assert.equal(p.resumen.conservarEnlaces, 3)
    assert.equal(p.resumen.fichasCrear, 0)
    assert.equal(p.resumen.titularesAutonomosCrear, 0)
    assert.deepEqual(p.relaciones, [])
    assert.equal(p.resumen.propuestasDescartar, 3, 'DESCARTAR es operación explícita separada de CONSERVAR')
  }
})

test('titular: un extremo CONSERVAR y otro CREAR o ENLAZAR nunca genera relación', () => {
  for (const fechaFin of [null, '2020-01-01']) {
    for (const previos of [{ crmEmpresaId: 'empresa-historica' }, { crmContactoId: 'contacto-historico' }]) {
      const p = plan(snapshot({ clientes: [autonomo('r1', { fechaFin, ...previos })], propuestas: [
        propuesta('e', 'CREAR_EMPRESA', 'NUEVO'), propuesta('ct', 'CREAR_CONTACTO', 'NUEVO'),
      ] }))
      assert.equal(p.resumen.fichasCrear, 1)
      assert.equal(p.resumen.titularesAutonomosCrear, 'crmEmpresaId' in previos ? 1 : 0, 'contador previo sigue contando contactos creados')
      assert.deepEqual(p.relaciones, [])
    }
  }
  const enlazada = plan(snapshot({ clientes: [autonomo('r1', { crmContactoId: 'contacto-historico' })],
    empresas: [destinoAutonomo()], propuestas: [propuesta()] }))
  assert.equal(accion(enlazada, 'EMPRESA')?.accion, 'ENLAZAR')
  assert.deepEqual(enlazada.relaciones, [])
})

test('empresa/WEB: un extremo CONSERVAR impide crear relación, aunque el otro enlace sea seguro o CREAR', () => {
  const empresaConservada = plan(snapshot({ clientes: [cliente('r1', { crmEmpresaId: 'empresa-historica' })],
    web: [destino('11', { ispClienteId: 'isp-r1' })], propuestas: [propuesta('w', 'CLIENTE_WEB', '11')] }))
  assert.equal(accion(empresaConservada, 'WEB')?.accion, 'ENLAZAR')
  assert.deepEqual(empresaConservada.relaciones, [])
  for (const empresas of [[], [destino()]]) {
    const webConservada = plan(snapshot({ clientes: [cliente('r1', { clienteWebId: 11 })], empresas,
      propuestas: [propuesta(), propuesta('e', 'CREAR_EMPRESA', 'NUEVO')] }))
    assert.equal(accion(webConservada, 'WEB')?.accion, 'CONSERVAR')
    assert.ok(['CREAR', 'ENLAZAR'].includes(accion(webConservada, 'EMPRESA')!.accion))
    assert.deepEqual(webConservada.relaciones, [])
  }
})

test('titular nuevo figura explícito con ambas refs CREAR o empresa ENLAZAR y contacto CREAR', () => {
  for (const empresas of [[], [destinoAutonomo()]]) {
    const p = plan(snapshot({ clientes: [autonomo('r1', { })], empresas,
      propuestas: [propuesta(), propuesta('ct', 'CREAR_CONTACTO', 'NUEVO')] }))
    assert.equal(p.version, 'isp-manda-v1')
    assert.equal(p.resumen.titularesAutonomosCrear, 1)
    assert.equal(p.resumen.relacionesTitularCrear, 1)
    assert.equal(p.resumen.relacionesEmpresaWebCrear, 0)
    assert.deepEqual(p.relaciones, [{ key: 'r1:RELACION:TITULAR', ispClienteRowId: 'r1', codigoIsp: 'C-r1',
      nombreIsp: autonomo().nombre, tipo: 'TITULAR', accion: 'CREAR', empresaAccionKey: 'r1:EMPRESA', destinoAccionKey: 'r1:CONTACTO',
      motivos: ['TITULAR_AUTONOMO_EXPLICITO', 'AMBOS_EXTREMOS_NO_CONSERVAR'] }])
    assert.equal(accion(p, 'CONTACTO')?.destinoId, null, 'ref permite ID futuro sin inventarlo')
  }
})

test('autónomo baja, baneado o ausente conserva copia histórica con titular sólo si ambos extremos CREAR', () => {
  for (const o of [{ fechaFin: '2020-01-01' }, { baneado: true }, { presenteEnUltimoFichero: false }]) {
    const p = plan(snapshot({ clientes: [autonomo('r1', { ...o })], empresas: [destinoAutonomo()],
      propuestas: [propuesta(), propuesta('ct', 'CREAR_CONTACTO', 'NUEVO')] }))
    assert.equal(accion(p, 'EMPRESA')?.accion, 'CREAR')
    assert.equal(accion(p, 'CONTACTO')?.accion, 'CREAR')
    assert.equal(p.relaciones.length, 1)
    assert.equal(p.relaciones[0].tipo, 'TITULAR')
    assert.ok(p.relaciones[0].motivos.includes('COPIA_HISTORICA_ISP_AMBOS_EXTREMOS_CREAR'))
  }
})

test('sociedad y particular no generan titular aunque tengan acciones explícitas', () => {
  for (const c of [cliente(), particular()]) {
    const p = plan(snapshot({ clientes: [c], propuestas: [propuesta('e', 'CREAR_EMPRESA', 'NUEVO'), propuesta('ct', 'CREAR_CONTACTO', 'NUEVO')] }))
    assert.equal(p.resumen.relacionesTitularCrear, 0)
    assert.deepEqual(p.relaciones, [])
  }
})

test('empresa/WEB explícita con empresa CREAR o ENLAZAR, WEB ENLAZAR y sin owner previo', () => {
  for (const empresas of [[], [destino()]]) {
    const p = plan(snapshot({ empresas, web: [destino('11', { ispClienteId: 'isp-r1' })], propuestas: [
      propuesta(), propuesta('w', 'CLIENTE_WEB', '11'), propuesta('e', 'CREAR_EMPRESA', 'NUEVO'),
    ] }))
    assert.equal(p.resumen.relacionesEmpresaWebCrear, 1)
    assert.equal(p.relaciones[0].tipo, 'EMPRESA_WEB')
    assert.equal(p.relaciones[0].empresaAccionKey, 'r1:EMPRESA')
    assert.equal(p.relaciones[0].destinoAccionKey, 'r1:WEB')
  }
})

test('pares existentes y owner WEB histórico nunca se planifican ni modifican aunque payload difiera', () => {
  for (const empresaId of ['e1', 'empresa-historica']) {
    const s = snapshot({ empresas: [destino()], web: [destino('11', { ispClienteId: 'isp-r1' })],
      empresaWeb: [{ empresaId, clienteId: 11 }], propuestas: [propuesta(), propuesta('w', 'CLIENTE_WEB', '11')] })
    const p = plan(s)
    assert.equal(accion(p, 'EMPRESA')?.accion, 'ENLAZAR')
    assert.equal(accion(p, 'WEB')?.accion, 'ENLAZAR')
    assert.deepEqual(p.relaciones, [])
  }
  const s = snapshot({ clientes: [autonomo('r1', { crmEmpresaId: 'e1', crmContactoId: 'ct1' })],
    empresaContacto: [relacionContacto({ principal: false, papel: 'ASESOR', origen: 'MANUAL', activo: false, etiquetas: { historial: true } })],
    propuestas: [propuesta('ct', 'CREAR_CONTACTO', 'NUEVO')] })
  assert.deepEqual(plan(s).relaciones, [], 'par existente no se convierte en TITULAR/principal ni se reactiva')
})

test('hash caduca al cambiar, quitar o añadir par y cualquier payload histórico empresaContacto', () => {
  const s = snapshot({ empresaContacto: [relacionContacto({ etiquetas: { nota: 'histórica' } })], propuestas: [propuesta('e', 'CREAR_EMPRESA', 'NUEVO')] })
  const base = plan(s)
  const modificaciones: Array<(v: IspMandaSnapshot) => void> = [
    v => { v.empresaContacto[0].empresaId = 'otra-empresa' }, v => { v.empresaContacto[0].contactoId = 'otro-contacto' },
    v => { v.empresaContacto[0].principal = true }, v => { v.empresaContacto[0].papel = 'TITULAR' },
    v => { v.empresaContacto[0].papel = null }, v => { v.empresaContacto[0].origen = 'ISP' },
    v => { v.empresaContacto[0].activo = false }, v => { v.empresaContacto[0].etiquetas = { nota: 'nueva' } },
    v => { v.empresaContacto[0].etiquetas = null }, v => { v.empresaContacto[0].createdAt = '2026-01-01' },
    v => { v.empresaContacto[0].updatedAt = '2026-12-01' }, v => { v.empresaContacto = [] },
    v => { v.empresaContacto.push(relacionContacto({ contactoId: 'ct2' })) },
  ]
  for (const modificar of modificaciones) {
    const copy = structuredClone(s); modificar(copy)
    const cambiado = plan(copy)
    assert.notEqual(cambiado.hash, base.hash)
    assert.deepEqual(cambiado.acciones, base.acciones, 'caduca aun sin cambiar las acciones')
    assert.deepEqual(cambiado.relaciones, base.relaciones)
  }
})

test('relaciones y política de toda elegibilidad son campos explícitos firmados', () => {
  const source = readFileSync('lib/area1-isp-manda-core.ts', 'utf8')
  const s = snapshot({ clientes: [autonomo('r1', { })], propuestas: [propuesta('e', 'CREAR_EMPRESA', 'NUEVO')] })
  const base = plan(s)
  assert.equal(base.relaciones.length, 1)
  function conFuente(text: string, value: IspMandaSnapshot): IspMandaPlan {
    const m: { exports: Record<string, (v: IspMandaSnapshot) => IspMandaPlan> } = { exports: {} }
    vm.runInNewContext(ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
      module: m, exports: m.exports, require: (name: string) => { assert.equal(name, 'node:crypto'); return { createHash } },
    })
    return m.exports.planificarReglaIspManda(value)
  }
  const firmaSinRelaciones = source.replace('politicaRelaciones: POLITICA_RELACIONES, relaciones,', 'politicaRelaciones: POLITICA_RELACIONES,')
  assert.notEqual(firmaSinRelaciones, source, 'el test encuentra el campo de hash explícito')
  const sinLista = conFuente(firmaSinRelaciones, s)
  assert.equal(JSON.stringify(sinLista.relaciones), JSON.stringify(base.relaciones))
  assert.notEqual(sinLista.hash, base.hash, 'lista explícita en hash, no sólo resumen/snapshot')
  const sinPolitica = conFuente(source.replace('politicaRelaciones: POLITICA_RELACIONES, relaciones,', 'relaciones,'), s)
  assert.notEqual(sinPolitica.hash, base.hash)
  const vacio = snapshot()
  const politicaDistinta = source.replace('WEB_ENLAZAR_SIN_NINGUN_OWNER_PREVIO', 'WEB_POLITICA_DISTINTA_PARA_QA')
  assert.notEqual(conFuente(politicaDistinta, vacio).hash, plan(vacio).hash, 'política firmada incluso sin candidatas')
})

test('snapshot empresaContacto obligatorio y completo: ausente, no array y payload incompleto fallan cerrado', () => {
  for (const value of [undefined, null, {}]) cerrado({ ...snapshot(), empresaContacto: value } as unknown as IspMandaSnapshot, 'SNAPSHOT_INVALIDO')
  for (const campo of ['principal', 'papel', 'origen', 'activo', 'etiquetas', 'createdAt', 'updatedAt'] as const) {
    const s = snapshot({ empresaContacto: [relacionContacto()] })
    delete (s.empresaContacto[0] as unknown as Record<string, unknown>)[campo]
    cerrado(s, 'SNAPSHOT_INVALIDO')
  }
  for (const o of [{ principal: 'true' }, { activo: null }, { papel: 12 }, { origen: null }, { createdAt: 'inválida' }, { updatedAt: 'inválida' }]) {
    cerrado(snapshot({ empresaContacto: [relacionContacto(o as never)] }), 'SNAPSHOT_INVALIDO')
  }
})

test('empresaContacto valida ambos IDs y rechaza pares duplicados incluso con metadata distinta', () => {
  for (const campo of ['empresaId', 'contactoId'] as const) {
    for (const value of ['', ' ', ' id ', null, 7]) {
      cerrado(snapshot({ empresaContacto: [relacionContacto({ [campo]: value } as never)] }), 'ID_INVALIDO')
    }
  }
  cerrado(snapshot({ empresaContacto: [relacionContacto(), relacionContacto({ principal: true, papel: 'TITULAR' })] }), 'ID_DUPLICADO')
})

test('orden compuesto de todas las tablas y claves JSON de metadata no cambia plan ni hash', () => {
  const s = snapshot({ clientes: [cliente(), cliente('r2', { cif: 'B87654321', docNormalizado: 'B87654321' })],
    empresas: [destino(), destino('e2')], contactos: [contacto(), contacto('ct2')], web: [destino('11'), destino('12')],
    propuestas: [propuesta(), propuesta('e2', 'CREAR_EMPRESA', 'NUEVO', 'r2')],
    empresaWeb: [{ empresaId: 'old', clienteId: 12 }, { empresaId: 'old', clienteId: 11 }],
    empresaContacto: [relacionContacto({ empresaId: 'z', contactoId: 'a' }), relacionContacto({ empresaId: 'a', contactoId: 'z' }),
      relacionContacto({ empresaId: 'a', contactoId: 'a', etiquetas: { z: 1, a: { z: true, a: null } } })],
  })
  const inverso = structuredClone(s)
  for (const k of ['clientes', 'empresas', 'contactos', 'web', 'empresaWeb', 'empresaContacto', 'propuestas'] as const) inverso[k].reverse()
  const clavesInversas = JSON.parse(JSON.stringify(inverso, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).reverse()) : value)) as IspMandaSnapshot
  assert.deepEqual(plan(clavesInversas), plan(s))
})

console.log(`\n${casos} casos sintéticos OK; 0 BD/red/proveedores, sin datos privados.`)
