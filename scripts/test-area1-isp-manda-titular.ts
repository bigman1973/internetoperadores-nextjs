/**
 * Regresión de titulares ISP manda: fixtures en memoria, documentos exclusivamente sintéticos.
 * No carga snapshots privados, credenciales, entorno, servicios, BD ni proveedores.
 * Ejecutar: pnpm exec tsx --test scripts/test-area1-isp-manda-titular.ts
 * Los doce códigos/nombres son los casos de regresión autorizados; todos los IDs son ficticios.
 */
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { planificarReglaIspManda, titularAutonomoElegible } from '../lib/area1-isp-manda-core'
import type { IspMandaCliente, IspMandaPlan, IspMandaPropuesta, IspMandaSnapshot } from '../lib/area1-isp-manda-types'

const FECHA = '2026-12-01T12:00:00.000Z'
const LETRAS = 'TRWAGMYFPDXBNJZSQVHLCKE'
const DOCUMENTOS_VALIDOS = ['12345678Z', 'X1234567L', 'Y1234567X', 'Z1234567R'] as const
const PREFIJOS_JURIDICOS = [...'ABCDEFGHJNPQRSUVW']
// Solo prefijo y tipo conocidos: ningún documento/ID/contacto del snapshot privado.
const CASOS_DETECTADOS = [
  { codigo: '000060', nombre: 'RINGSTED PV XII SLU', prefijo: 'B' },
  { codigo: '010760', nombre: 'BOTH PEOPLE & COMMS S.L.', prefijo: 'B' },
  { codigo: '000073', nombre: 'ENERGES GAMMA BLANCO SL', prefijo: 'B' },
  { codigo: '005004', nombre: 'FEDERACIÓ DE COOPERATIVES AGRÀRIES DE CATALUNYA', prefijo: 'G' },
  { codigo: '010032', nombre: 'EOI GARRAF', prefijo: 'Q' },
  { codigo: '010012', nombre: 'CARGOLH CAMPER SL', prefijo: 'B' },
  { codigo: '005002', nombre: 'CRITERIA CAIXA', prefijo: 'A' },
  { codigo: '010932', nombre: 'EL RESTAURANT DE LA FORASTERA', prefijo: 'B' },
  { codigo: '000093', nombre: 'LABORUM SERVICIOS PROFESIONALES SL', prefijo: 'B' },
  { codigo: '011050', nombre: '4LLAUNES S.C.P.', prefijo: 'J' },
  { codigo: '005001', nombre: 'PARTIT DELS SOCIALISTES DE CATALUNYA', prefijo: 'G' },
  { codigo: '005005', nombre: 'FRUITS DE PONENT SCCL', prefijo: 'F' },
] as const

function cliente(overrides: Partial<IspMandaCliente> = {}): IspMandaCliente {
  return {
    id: 'fixture-row', ispClienteId: 'fixture-isp', codigo: 'SINTETICO', nombre: 'María Elena García Soler',
    nombreComercial: null, cif: null, nif: '12345678Z', docNormalizado: '12345678Z',
    segmentoCrm: 'EMPRESA', personaFisica: true, clienteWebId: null, crmEmpresaId: null,
    crmContactoId: null, presenteEnUltimoFichero: true, fechaFin: null, baneado: false,
    huella: 'fixture-huella', updatedAt: FECHA, ...overrides,
  }
}
function propuesta(tipo: 'CREAR_EMPRESA' | 'CREAR_CONTACTO', c: IspMandaCliente): IspMandaPropuesta {
  return {
    id: `${c.id}:${tipo}`, ispClienteRowId: c.id, tipo, destinoId: 'NUEVO-SINTETICO',
    motivo: 'SIN_CANDIDATO', confianza: 'ALTA', estado: 'PENDIENTE', updatedAt: FECHA,
  }
}
function snapshot(c: IspMandaCliente): IspMandaSnapshot {
  return {
    fechaReferencia: FECHA, clientes: [c], empresas: [], contactos: [], web: [],
    propuestas: [propuesta('CREAR_EMPRESA', c), propuesta('CREAR_CONTACTO', c)],
    empresaWeb: [], empresaContacto: [],
  }
}
function plan(s: IspMandaSnapshot): IspMandaPlan {
  const antes = structuredClone(s)
  const p = planificarReglaIspManda(s)
  assert.deepEqual(s, antes, 'planificador puro: ninguna mutación de datos o enlaces')
  assert.match(p.hash, /^[a-f0-9]{64}$/)
  assert.equal(new Set(p.acciones.map(a => a.key)).size, p.acciones.length)
  assert.equal(new Set(p.decisiones.map(d => d.id)).size, p.decisiones.length)
  assert.deepEqual(p.decisiones.map(d => d.id).sort(), s.propuestas.filter(v => v.estado === 'PENDIENTE').map(v => v.id).sort())
  assert.equal(p.resumen.propuestasConfirmar + p.resumen.propuestasDescartar, p.resumen.propuestasPendientes)
  assert.equal(p.resumen.relacionesTitularCrear, p.relaciones.filter(r => r.tipo === 'TITULAR').length)
  return p
}
function elegible(c: IspMandaCliente, esperado: boolean): void {
  assert.equal(typeof titularAutonomoElegible, 'function', 'el motor debe exportar titularAutonomoElegible')
  const antes = structuredClone(c)
  const resultado = titularAutonomoElegible(c)
  assert.equal(typeof resultado, 'boolean', 'helper booleano, no truthy/falsy')
  assert.equal(resultado, esperado)
  assert.deepEqual(c, antes, 'el helper no muta el dato fiscal')
}
function sinTitular(c: IspMandaCliente): IspMandaPlan {
  elegible(c, false)
  const s = snapshot(c), p = plan(s)
  assert.deepEqual(p.acciones.map(a => [a.categoria, a.accion, a.destinoId, a.propuestaId]), [
    ['EMPRESA', 'CREAR', null, propuesta('CREAR_EMPRESA', c).id],
  ], 'solo ficha empresa: no CONTACTO/WEB ni enlace nuevo')
  assert.deepEqual(p.relaciones, [], 'no crear relaciones, incluido TITULAR')
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.crearContactos, 0)
  assert.equal(p.resumen.fichasCrear, 1)
  assert.equal(p.resumen.titularesAutonomosCrear, 0)
  assert.equal(p.resumen.relacionesTitularCrear, 0)
  assert.equal(p.resumen.enlazarContactos, 0)
  assert.equal(p.resumen.enlaces, 0)
  assert.equal(p.resumen.propuestasConfirmar, 1)
  assert.equal(p.resumen.propuestasDescartar, 1)
  assert.equal(p.decisiones.find(d => d.id === propuesta('CREAR_EMPRESA', c).id)?.accion, 'CONFIRMAR')
  assert.equal(p.decisiones.find(d => d.id === propuesta('CREAR_CONTACTO', c).id)?.accion, 'DESCARTAR')
  assert.deepEqual(s.contactos, [])
  assert.deepEqual(s.empresaContacto, [])
  assert.deepEqual(s.empresaWeb, [])
  return p
}
function conTitular(c: IspMandaCliente): IspMandaPlan {
  elegible(c, true)
  const p = plan(snapshot(c))
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.crearContactos, 1)
  assert.equal(p.resumen.titularesAutonomosCrear, 1)
  assert.equal(p.resumen.relacionesTitularCrear, 1)
  assert.equal(p.resumen.propuestasConfirmar, 2)
  assert.equal(p.resumen.propuestasDescartar, 0)
  assert.ok(p.decisiones.every(d => d.accion === 'CONFIRMAR'))
  const empresa = p.acciones.find(a => a.categoria === 'EMPRESA')!
  const contacto = p.acciones.find(a => a.categoria === 'CONTACTO')!
  assert.equal(empresa.accion, 'CREAR')
  assert.equal(contacto.accion, 'CREAR')
  assert.equal(contacto.propuestaId, propuesta('CREAR_CONTACTO', c).id)
  assert.equal(p.relaciones.length, 1)
  assert.equal(p.relaciones[0].tipo, 'TITULAR')
  assert.equal(p.relaciones[0].empresaAccionKey, empresa.key)
  assert.equal(p.relaciones[0].destinoAccionKey, contacto.key)
  assert.equal(p.relaciones[0].ispClienteRowId, c.id)
  return p
}
/** Oráculo independiente: convierte X/Y/Z a 0/1/2 y aplica módulo 23. */
function letraControl(documento: string): string {
  assert.match(documento, /^(?:\d{8}|[XYZ]\d{7})[A-Z]$/)
  const cuerpo = documento.slice(0, -1).replace(/^[XYZ]/, prefijo => String('XYZ'.indexOf(prefijo)))
  return LETRAS[Number(cuerpo) % LETRAS.length]
}
function checksumIncorrecto(documento: string): string {
  const buena = letraControl(documento)
  const mala = LETRAS[(LETRAS.indexOf(buena) + 1) % LETRAS.length]
  assert.notEqual(mala, buena)
  return documento.slice(0, -1) + mala
}
let registrados = 0
function caso(nombre: string, fn: () => void): void {
  registrados++
  test(nombre, fn)
}
after(() => console.log(`Batería titular ISP manda: ${registrados} pruebas registradas; documentos sintéticos; cero BD/red/entorno.`))

caso('contrato: helper titularAutonomoElegible exportado y booleano', () => elegible(cliente(), true))
for (const detectado of CASOS_DETECTADOS) {
  caso(`${detectado.codigo} ${detectado.nombre}: flag erróneo + B12345678 => empresa 1/contacto 0/titular 0`, () => {
    sinTitular(cliente({ codigo: detectado.codigo, nombre: detectado.nombre, cif: null, nif: 'B12345678', docNormalizado: 'B12345678', personaFisica: true }))
  })
  caso(`${detectado.codigo}: prefijo jurídico ${detectado.prefijo} de evidencia, resto sintético`, () => {
    const documento = `${detectado.prefijo}12345678`
    sinTitular(cliente({ codigo: detectado.codigo, nombre: detectado.nombre, cif: null, nif: documento, docNormalizado: documento, personaFisica: true }))
  })
}
caso('cohorte de los doce casos: 12 empresas, ningún contacto/titular/relación, 12 confirmar + 12 descartar', () => {
  const clientes = CASOS_DETECTADOS.map(d => cliente({
    id: `fixture-${d.codigo}`, ispClienteId: `fixture-isp-${d.codigo}`, codigo: d.codigo, nombre: d.nombre,
    cif: null, nif: 'B12345678', docNormalizado: 'B12345678', personaFisica: true,
  }))
  const s = snapshot(clientes[0])
  s.clientes = clientes
  s.propuestas = clientes.flatMap(c => [propuesta('CREAR_EMPRESA', c), propuesta('CREAR_CONTACTO', c)])
  const p = plan(s)
  assert.equal(p.resumen.crearEmpresas, CASOS_DETECTADOS.length)
  assert.equal(p.resumen.crearContactos, 0)
  assert.equal(p.resumen.titularesAutonomosCrear, 0)
  assert.equal(p.resumen.relacionesTitularCrear, 0)
  assert.equal(p.resumen.propuestasConfirmar, CASOS_DETECTADOS.length)
  assert.equal(p.resumen.propuestasDescartar, CASOS_DETECTADOS.length)
  assert.deepEqual(p.relaciones, [])
  assert.ok(p.acciones.every(a => a.categoria === 'EMPRESA' && a.accion === 'CREAR'))
  for (const c of clientes) {
    assert.equal(p.decisiones.find(d => d.id === propuesta('CREAR_EMPRESA', c).id)?.accion, 'CONFIRMAR')
    assert.equal(p.decisiones.find(d => d.id === propuesta('CREAR_CONTACTO', c).id)?.accion, 'DESCARTAR')
  }
})

for (const prefijo of PREFIJOS_JURIDICOS) {
  caso(`veto NIF jurídico ${prefijo}: nombre personal y personaFisica=true no vencen el documento`, () => {
    const documento = `${prefijo}12345678`
    sinTitular(cliente({ cif: documento, nif: documento, docNormalizado: documento }))
  })
}
for (const sufijo of ['SL', 'SLU', 'SA', 'SAU', 'SCP', 'SCCL', 'SC', 'CB', 'COOP']) {
  for (const forma of [sufijo, `${[...sufijo].join('.')}.`]) {
    caso(`veto nombre jurídico ${forma} con DNI válido (mayúsculas y minúsculas)`, () => {
      for (const nombre of [`María Elena García Soler ${forma}`, `maría elena garcía soler, ${forma.toLowerCase()}`]) {
        sinTitular(cliente({ nombre }))
      }
    })
  }
}
for (const nombre of [
  'Organismo Público de Pruebas', 'Organisme Públic de Proves',
  'Institución Pública de Pruebas', 'Institució Pública de Proves',
  'Ayuntamiento de Villa Sintética', 'Ajuntament de Vila Sintètica',
  'Diputación de Provincia Sintética', 'Diputació de Província Sintètica',
  'Generalitat de Catalunya', 'Ministerio de Pruebas',
  'Asociación Cultural Sintética', 'Associació Cultural Sintètica',
  'Partido de Pruebas', 'Partit de Proves',
  'Fundación Cultural Sintética', 'Fundació Cultural Sintètica',
  'Federación Cultural Sintética', 'Federació Cultural Sintètica',
]) {
  caso(`veto organismo/entidad: ${nombre}, aun con DNI válido`, () => sinTitular(cliente({ nombre })))
}

for (const documento of DOCUMENTOS_VALIDOS) {
  caso(`DNI/NIE válido ${documento}: control calculado independientemente y titular propio`, () => {
    assert.equal(letraControl(documento), documento.at(-1), 'no asumir la letra del fixture')
    conTitular(cliente({ nif: documento, docNormalizado: documento }))
  })
  caso(`DNI/NIE checksum incorrecto derivado de ${documento}: no contacto ni titular`, () => {
    const malo = checksumIncorrecto(documento)
    assert.notEqual(malo.at(-1), letraControl(malo))
    sinTitular(cliente({ nif: malo, docNormalizado: malo }))
  })
}
for (const nombre of [
  'María Elena García Soler', 'José Antonio Muñoz Pérez', 'Marta Riera Puig',
  'Óscar Bosch Salas', 'Salvador Pascual Iglesias', 'Dorothy Cooper Martín',
  'João Sá Pereira', 'Marta Escola Puig',
]) {
  caso(`nombre personal normal sin veto por substring casual: ${nombre}`, () => conTitular(cliente({ nombre })))
}
for (const campo of ['cif', 'nif', 'docNormalizado'] as const) {
  caso(`documento personal único solo en ${campo}: elegible tras normalización`, () => {
    conTitular(cliente({ cif: null, nif: null, docNormalizado: null, [campo]: '12345678Z' }))
  })
}
caso('los tres campos normalizan al mismo DNI: sin conflicto por espacios, ES o guiones', () => {
  conTitular(cliente({ cif: 'ES 12345678Z', nif: '12.345.678-z', docNormalizado: '12345678Z' }))
})
caso('los tres campos normalizan al mismo NIE: sin conflicto de presentación', () => {
  conTitular(cliente({ cif: 'ES X1234567L', nif: 'x-1234567-l', docNormalizado: 'X1234567L' }))
})
for (const documento of [null, '', '   ', '---', '000000000', '999999999',
  'XXXXXXXXX', 'SIN NIF', 'PENDIENTE', '12345678', '1234567Z', '123456789Z',
  '12345678ZZ', '12345678I', 'X123456L', 'X12345678L', 'X1234567LL',
  '123456789', 'PASAPORTE1234', 'DK123456789']) {
  caso(`sin documento personal acreditado/relleno/formato inválido: ${JSON.stringify(documento)}`, () => {
    sinTitular(cliente({ cif: null, nif: documento, docNormalizado: documento }))
  })
}
for (const [campoA, campoB] of [['cif', 'nif'], ['cif', 'docNormalizado'], ['nif', 'docNormalizado']] as const) {
  caso(`conflicto de documentos válidos ${campoA}/${campoB}: veto, no elegir el favorable`, () => {
    sinTitular(cliente({ cif: null, nif: null, docNormalizado: null, [campoA]: '12345678Z', [campoB]: 'X1234567L' }))
  })
  caso(`conflicto jurídico/personal ${campoA}/${campoB}: veto aunque haya DNI válido`, () => {
    sinTitular(cliente({ cif: null, nif: null, docNormalizado: null, [campoA]: '12345678Z', [campoB]: 'B12345678' }))
  })
}
caso('documento bruto inválido no desaparece al coexistir con normalizado válido', () => {
  sinTitular(cliente({ cif: null, nif: 'SIN NIF', docNormalizado: '12345678Z' }))
})
caso('personaFisica=false bloquea aunque nombre y DNI sean personales válidos', () => {
  sinTitular(cliente({ personaFisica: false }))
})
for (const flag of [undefined, null, 'true', 1]) {
  caso(`personaFisica debe ser exactamente true, no ${String(flag)}`, () => {
    sinTitular(cliente({ personaFisica: flag as unknown as boolean }))
  })
}
caso('PARTICULAR con DNI válido crea su contacto ordinario, nunca empresa/titular', () => {
  const c = cliente({ segmentoCrm: 'PARTICULAR' })
  elegible(c, false)
  const p = plan(snapshot(c))
  assert.equal(p.resumen.crearEmpresas, 0)
  assert.equal(p.resumen.crearContactos, 1)
  assert.equal(p.resumen.titularesAutonomosCrear, 0)
  assert.equal(p.resumen.relacionesTitularCrear, 0)
  assert.deepEqual(p.relaciones, [])
  assert.equal(p.decisiones.find(d => d.id === propuesta('CREAR_EMPRESA', c).id)?.accion, 'DESCARTAR')
  assert.equal(p.decisiones.find(d => d.id === propuesta('CREAR_CONTACTO', c).id)?.accion, 'CONFIRMAR')
})
for (const overrides of [{}, { nombre: 'Empresa Histórica SL', nif: 'B12345678', docNormalizado: 'B12345678' }]) {
  caso(`titular previo ${overrides.nombre ? 'ahora fiscalmente inelegible' : 'elegible'}: CONSERVAR sin escrituras ni relaciones derivadas`, () => {
    const c = cliente({ ...overrides, crmEmpresaId: 'fixture-empresa-previa', crmContactoId: 'fixture-titular-previo' })
    const s = snapshot(c)
    s.empresaContacto = [{
      empresaId: c.crmEmpresaId!, contactoId: c.crmContactoId!, principal: true, papel: 'TITULAR',
      origen: 'HISTORICO', activo: true, etiquetas: { fixture: 'no modificar' }, createdAt: FECHA, updatedAt: FECHA,
    }]
    const p = plan(s)
    assert.equal(p.resumen.fichasCrear, 0)
    assert.equal(p.resumen.titularesAutonomosCrear, 0)
    assert.equal(p.resumen.relacionesTitularCrear, 0)
    assert.equal(p.resumen.conservarEnlaces, 2)
    assert.equal(p.resumen.propuestasConfirmar, 0)
    assert.equal(p.resumen.propuestasDescartar, 2)
    assert.deepEqual(p.relaciones, [])
    assert.deepEqual(p.acciones.map(a => [a.categoria, a.accion, a.destinoId, a.propuestaId]), [
      ['CONTACTO', 'CONSERVAR', c.crmContactoId, null], ['EMPRESA', 'CONSERVAR', c.crmEmpresaId, null],
    ])
  })
}
caso('contacto previo inelegible se conserva aunque la empresa sea nueva; no nueva relación TITULAR', () => {
  const c = cliente({ nombre: 'Sociedad Histórica SL', nif: 'B12345678', docNormalizado: 'B12345678', crmContactoId: 'fixture-titular-previo' })
  const p = plan(snapshot(c))
  assert.equal(p.resumen.crearEmpresas, 1)
  assert.equal(p.resumen.crearContactos, 0)
  assert.equal(p.resumen.titularesAutonomosCrear, 0)
  assert.deepEqual(p.relaciones, [])
  assert.equal(p.acciones.find(a => a.categoria === 'CONTACTO')?.accion, 'CONSERVAR')
  assert.equal(p.acciones.find(a => a.categoria === 'CONTACTO')?.destinoId, c.crmContactoId)
  assert.equal(p.decisiones.find(d => d.id === propuesta('CREAR_CONTACTO', c).id)?.accion, 'DESCARTAR')
})

for (const campo of ['cif', 'nif', 'docNormalizado', 'nombre', 'personaFisica', 'segmentoCrm'] as const) {
  caso(`huella cambia al cambiar dato fiscal/elegibilidad ${campo} sin actualizar huella ni timestamp`, () => {
    const s = snapshot(cliente()), base = plan(s), cambiado = structuredClone(s)
    const cambios = {
      cif: 'B12345678', nif: 'X1234567L', docNormalizado: 'Y1234567X',
      nombre: 'María Elena García Soler SL', personaFisica: false, segmentoCrm: 'PARTICULAR',
    }
    Object.assign(cambiado.clientes[0], { [campo]: cambios[campo] })
    assert.equal(cambiado.clientes[0].huella, s.clientes[0].huella)
    assert.equal(cambiado.clientes[0].updatedAt, s.clientes[0].updatedAt)
    assert.notEqual(plan(cambiado).hash, base.hash)
  })
}
caso('cambiar un DNI válido por otro NIE válido cambia huella aunque las mismas acciones sigan siendo elegibles', () => {
  const s = snapshot(cliente()), base = plan(s), cambiado = structuredClone(s)
  Object.assign(cambiado.clientes[0], { nif: 'X1234567L', docNormalizado: 'X1234567L' })
  const siguiente = plan(cambiado)
  assert.deepEqual(siguiente.acciones, base.acciones)
  assert.deepEqual(siguiente.relaciones, base.relaciones)
  assert.notEqual(siguiente.hash, base.hash)
})
caso('política de titular/autónomo firmada incluso sin titulares en el snapshot', () => {
  const fuente = readFileSync('lib/area1-isp-manda-core.ts', 'utf8')
  const ast = ts.createSourceFile('area1-isp-manda-core.ts', fuente, ts.ScriptTarget.ES2022, true)
  // Instrumentación solo en VM: no escribe ni modifica el motor. No fija nombre de una nueva constante.
  const inserciones: Array<{ fin: number; texto: string }> = []
  for (const sentencia of ast.statements) {
    if (!ts.isVariableStatement(sentencia)) continue
    for (const declaracion of sentencia.declarationList.declarations) {
      if (!ts.isIdentifier(declaracion.name) || !declaracion.initializer) continue
      if (!/POLITICA/i.test(declaracion.name.text) || !/TITULAR|AUTONOM/i.test(declaracion.initializer.getText(ast))) continue
      inserciones.push({ fin: sentencia.end, texto: `\nObject.assign(${declaracion.name.text}, { pruebaPoliticaTitularSintetica: 'CAMBIO_SOLO_MEMORIA' });\n` })
    }
  }
  assert.ok(inserciones.length > 0, 'debe haber política explícita del titular/autónomo')
  let alterada = fuente
  for (const insercion of inserciones.sort((a, b) => b.fin - a.fin)) {
    alterada = alterada.slice(0, insercion.fin) + insercion.texto + alterada.slice(insercion.fin)
  }
  const modulo: { exports: Record<string, unknown> } = { exports: {} }
  const codigo = ts.transpileModule(alterada, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(codigo, {
    module: modulo, exports: modulo.exports,
    require(nombre: string) { assert.equal(nombre, 'node:crypto', 'solo crypto, ninguna dependencia con I/O'); return { createHash } },
  })
  const s = snapshot(cliente({ personaFisica: false, nombre: 'Empresa Sintética SL', nif: 'B12345678', docNormalizado: 'B12345678' }))
  const base = plan(s)
  const otroPlanificador = modulo.exports.planificarReglaIspManda as typeof planificarReglaIspManda
  const diferente = otroPlanificador(structuredClone(s))
  assert.equal(JSON.stringify(diferente.acciones), JSON.stringify(base.acciones))
  assert.equal(JSON.stringify(diferente.relaciones), JSON.stringify(base.relaciones))
  assert.equal(JSON.stringify(diferente.decisiones), JSON.stringify(base.decisiones))
  assert.notEqual(diferente.hash, base.hash, 'cambiar política firmada invalida revisión aunque no cambien acciones')
})

for (const detectado of CASOS_DETECTADOS) {
  caso(`${detectado.codigo}: contacto jurídico previo CONSERVAR, no eliminar ni reescribir ni relacionar`, () => {
    const c = cliente({
      codigo: detectado.codigo, nombre: detectado.nombre, nif: 'B12345678', docNormalizado: 'B12345678',
      crmEmpresaId: `fixture-empresa-previa-${detectado.codigo}`, crmContactoId: `fixture-contacto-previo-${detectado.codigo}`,
    })
    elegible(c, false)
    const s = snapshot(c)
    s.contactos = [{
      id: c.crmContactoId!, nombre: detectado.nombre, nombreComercial: null, nif: 'B12345678',
      docNormalizado: 'B12345678', documentoPersonal: null, segmentoCrm: 'EMPRESA', activo: true, updatedAt: FECHA,
    }]
    s.empresaContacto = [{
      empresaId: c.crmEmpresaId!, contactoId: c.crmContactoId!, principal: true, papel: 'TITULAR',
      origen: 'HISTORICO', activo: true, etiquetas: { fixture: 'payload-previo-intacto' }, createdAt: FECHA, updatedAt: FECHA,
    }]
    const antes = structuredClone(s), p = plan(s)
    assert.deepEqual(p.acciones.map(a => [a.categoria, a.accion, a.destinoId, a.propuestaId]), [
      ['CONTACTO', 'CONSERVAR', c.crmContactoId, null], ['EMPRESA', 'CONSERVAR', c.crmEmpresaId, null],
    ])
    assert.equal(p.resumen.fichasCrear, 0)
    assert.equal(p.resumen.crearContactos, 0)
    assert.equal(p.resumen.titularesAutonomosCrear, 0)
    assert.equal(p.resumen.propuestasConfirmar, 0)
    assert.equal(p.resumen.propuestasDescartar, 2)
    assert.deepEqual(p.relaciones, [])
    assert.deepEqual(s.contactos, antes.contactos, 'no elimina ni modifica la ficha jurídica previa')
    assert.deepEqual(s.empresaContacto, antes.empresaContacto, 'payload previo íntegro, no saneamiento implícito')
    assert.equal(s.clientes[0].crmContactoId, antes.clientes[0].crmContactoId, 'no borra FK histórica')
  })
}

for (const forma of ['S. L.', 'S. L. U.', 'S. A.', 'S. C. P.', 'S. C. C. L.', 'C. B.']) {
  caso(`sufijo jurídico con iniciales separadas ${forma}: sin titular con DNI válido`, () => sinTitular(cliente({ nombre: `Empresa Ficticia ${forma}` })))
}
caso('documento de relleno con checksum válido 00000000T: duda, no crear titular', () => sinTitular(cliente({ nif: '00000000T', docNormalizado: '00000000T' })))
