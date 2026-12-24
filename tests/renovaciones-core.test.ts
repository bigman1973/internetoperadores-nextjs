import assert from 'node:assert/strict'
import test from 'node:test'
import {
  centimos,
  construirAvisos,
  diasEntre,
  evaluarFactura,
  fechaMadrid,
  fechaValida,
  sumarDias,
  sumarMeses,
  ventana,
  type EvidenciaFactura,
  type ServicioRenovacion,
} from '../lib/renovaciones/core'

// Fuentes sintéticas: estos tests no importan store, DB, rutas ni clientes de red.
function servicio(overrides: Partial<ServicioRenovacion> = {}): ServicioRenovacion {
  return {
    id: 'contrato:2553', contrato: '2553', cliente: 'Ajuntament de les Borges Blanques',
    clienteClave: 'cliente-borges', nif: 'P2507000D', producto: 'Google Workspace',
    cantidad: 56, proveedor: 'Google', inicio: '2027-01-01', fin: null,
    renovacionProveedor: null, periodicidadOrigen: 'TRIMESTRAL', periodicidad: 'TRIMESTRAL',
    cambioDesde: null, ventaCentimos: 123456, costeCentimos: null,
    importePrevistoCentimos: 136080, primeraFactura: '2027-01-01',
    fuente: 'ISP sintético', notas: ['No modificar la fuente'], ...overrides,
  }
}
function evidencia(overrides: Partial<EvidenciaFactura> = {}): EvidenciaFactura {
  return {
    id: 'linea-2553-enero', numero: 'F-2027-001', contrato: '2553',
    clienteClave: 'cliente-borges', nif: 'P2507000D', mesServicio: '2027-01',
    fecha: '2027-01-15', importeCentimos: 136080, origen: 'línea ISP sintética',
    periodoInicio: '2027-01-01', periodoFin: '2027-03-31', periodoValidado: true, ...overrides,
  }
}
function congelar<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) congelar(child)
    Object.freeze(value)
  }
  return value
}
function compuesto(): ServicioRenovacion {
  return servicio({
    importePrevistoCentimos: 150660,
    componentes: [
      { nombre: 'Google Workspace', contrato: '2553', cantidad: 56, precioMensualCentimos: 810, importeCentimos: 136080 },
      { nombre: 'Fira de l’Oli', contrato: '4271', cantidad: 6, precioMensualCentimos: 810, importeCentimos: 14580 },
    ],
  })
}

for (const [instant, expected] of [
  ['2026-12-24T22:59:59Z', '2026-12-24'],
  ['2026-12-24T23:00:00Z', '2026-12-25'],
  ['2026-06-30T22:00:00Z', '2026-07-01'],
  ['2026-12-31T22:59:59Z', '2026-12-31'],
  ['2026-12-31T23:00:00Z', '2027-01-01'],
  ['2026-03-28T23:30:00Z', '2026-03-29'],
  ['2026-03-29T00:30:00Z', '2026-03-29'],
  ['2026-03-29T01:30:00Z', '2026-03-29'],
  ['2026-03-29T22:30:00Z', '2026-03-30'],
  ['2026-10-24T22:30:00Z', '2026-10-25'],
  ['2026-10-25T00:30:00Z', '2026-10-25'],
  ['2026-10-25T01:30:00Z', '2026-10-25'],
  ['2026-10-25T23:30:00Z', '2026-10-26'],
] as const) {
  test(`calendario Madrid: ${instant} corresponde a ${expected}`, () => {
    assert.equal(fechaMadrid(new Date(instant)), expected)
  })
}

test('fechas estrictas: admite fechas reales y rechaza nulos, formatos y días inexistentes', () => {
  for (const valid of ['2027-01-01', '2026-12-31', '2028-02-29', '2000-02-29']) {
    assert.equal(fechaValida(valid), valid)
  }
  assert.equal(fechaValida(new Date('2027-01-01T12:00:00Z')), '2027-01-01')
  for (const invalid of [null, undefined, '', 0, {}, '2027-02-29', '2026-02-30',
    '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-01-32',
    '2027-1-1', '01/01/2027', '2027-01-01T00:00:00Z', ' 2027-01-01', new Date(NaN)]) {
    assert.equal(fechaValida(invalid), null, String(invalid))
  }
})

test('las operaciones de calendario rechazan fechas inválidas e incrementos no enteros', () => {
  for (const invalid of ['2027-02-29', '', '2027-13-01']) {
    assert.throws(() => sumarMeses(invalid, 1), /FECHA_INVALIDA/)
    assert.throws(() => sumarDias(invalid, 1), /FECHA_INVALIDA/)
    assert.throws(() => diasEntre(invalid, '2027-01-01'), /FECHA_INVALIDA/)
    assert.throws(() => diasEntre('2027-01-01', invalid), /FECHA_INVALIDA/)
    assert.throws(() => construirAvisos([], [], invalid, true), /FECHA_INVALIDA/)
  }
  for (const invalid of [0.5, NaN, Infinity]) {
    assert.throws(() => sumarMeses('2027-01-01', invalid), /FECHA_INVALIDA/)
    assert.throws(() => sumarDias('2027-01-01', invalid), /FECHA_INVALIDA/)
  }
})

test('sumarMeses conserva ancla 31/enero: 28/febrero y 31/marzo, incluido año bisiesto', () => {
  assert.equal(sumarMeses('2027-01-31', 1), '2027-02-28')
  assert.equal(sumarMeses('2027-01-31', 2), '2027-03-31')
  assert.equal(sumarMeses('2028-01-31', 1), '2028-02-29')
  assert.equal(sumarMeses('2028-01-31', 2), '2028-03-31')
  assert.equal(sumarMeses('2027-01-31', -1), '2026-12-31')
  assert.equal(sumarMeses('2027-01-31', 0), '2027-01-31')
})

test('los avisos mensuales no acumulan el recorte de febrero y delimitan los periodos', () => {
  const s = servicio({ periodicidad: 'MENSUAL', inicio: '2027-01-31', primeraFactura: '2027-01-31' })
  const rows = construirAvisos([s], [], '2027-01-31', true)
  assert.deepEqual(rows.map(a => [a.fecha, a.periodoInicio, a.periodoFin]), [
    ['2027-01-31', '2027-01-31', '2027-02-27'],
    ['2027-02-28', '2027-02-28', '2027-03-30'],
    ['2027-03-31', '2027-03-31', '2027-04-29'],
  ])
})

test('los días son de calendario: DST no añade ni quita días y 31/diciembre pasa a 1/enero', () => {
  assert.equal(diasEntre('2026-03-28', '2026-03-30'), 2)
  assert.equal(diasEntre('2026-10-24', '2026-10-26'), 2)
  assert.equal(diasEntre('2026-12-31', '2027-01-01'), 1)
  assert.equal(diasEntre('2027-01-01', '2026-12-31'), -1)
  assert.equal(sumarDias('2026-12-31', 1), '2027-01-01')
})

for (const [days, due, expectedWindow, expectedState] of [
  [-1, '2026-12-23', 'VENCIDO', 'SIN_FACTURAR'],
  [0, '2026-12-24', '30_DIAS', 'PENDIENTE'],
  [30, '2027-01-23', '30_DIAS', 'PENDIENTE'],
  [31, '2027-01-24', '60_DIAS', 'PENDIENTE'],
  [60, '2027-02-22', '60_DIAS', 'PENDIENTE'],
] as const) {
  test(`ventana y estado exactamente ${days} días, sin factura`, () => {
    assert.equal(ventana(days), expectedWindow)
    const s = servicio({ inicio: due, primeraFactura: due })
    const row = construirAvisos([s], [], '2026-12-24', true).find(a => a.fecha === due)
    assert.ok(row)
    assert.equal(row.dias, days)
    assert.equal(row.ventana, expectedWindow)
    assert.equal(row.estado, expectedState)
    assert.deepEqual(row.facturas, [])
  })
}

test('61 días queda fuera del horizonte de factura; ventana MAS_ADELANTE', () => {
  assert.equal(ventana(61), 'MAS_ADELANTE')
  assert.deepEqual(construirAvisos([servicio({ inicio: '2027-02-23', primeraFactura: '2027-02-23' })], [], '2026-12-24', true), [])
})

test('null no se convierte en cero: importes desconocidos frente a cero documentado', () => {
  for (const value of [null, undefined, '', 'no es importe', NaN, Infinity]) assert.equal(centimos(value), null)
  assert.equal(centimos(0), 0)
  assert.equal(centimos('0'), 0)
  assert.equal(centimos('8.10'), 810)
  assert.equal(centimos('1834.58'), 183458)
  const row = construirAvisos([servicio({ importePrevistoCentimos: null, ventaCentimos: null })], [], '2026-12-24', true)[0]
  assert.ok(row)
  assert.equal(row.importeCentimos, null)
})

test('FACTURADO exige línea del contrato, identidad y mes de servicio correctos, no la fecha de emisión', () => {
  const result = evaluarFactura(servicio(), '2027-01-01', [evidencia({ fecha: '2027-02-15' })], true)
  assert.equal(result.estado, 'FACTURADO')
  assert.deepEqual(result.facturas, [{ id: 'linea-2553-enero', numero: 'F-2027-001', origen: 'línea ISP sintética' }])
})

test('identidad documental exacta también puede acreditarse con NIF normalizado', () => {
  assert.equal(evaluarFactura(servicio({ clienteClave: null }), '2027-01-01', [evidencia({ clienteClave: null, nif: 'p-2507000-d' })], true).estado, 'FACTURADO')
  assert.equal(evaluarFactura(servicio({ nif: null }), '2027-01-01', [evidencia({ nif: null })], true).estado, 'FACTURADO')
})

for (const [label, changes] of [
  ['solo mesServicio, periodo desconocido', { periodoInicio: null, periodoFin: null, periodoValidado: false }],
  ['periodo sin fecha final', { periodoFin: null }],
  ['periodo sin fecha inicial', { periodoInicio: null }],
  ['periodo no validado', { periodoValidado: false }],
  ['validación desconocida', { periodoValidado: undefined }],
  ['solo enero para factura trimestral', { periodoFin: '2027-01-31' }],
  ['periodo parcial hasta 30/marzo', { periodoFin: '2027-03-30' }],
  ['periodo excesivo hasta 1/abril', { periodoFin: '2027-04-01' }],
] satisfies [string, Partial<EvidenciaFactura>][]) {
  test(`una línea del contrato con ${label} requiere REVISAR`, () => {
    const result = evaluarFactura(servicio(), '2027-01-01', [evidencia(changes)], true)
    assert.equal(result.estado, 'REVISAR', 'El mes derivado de importación no demuestra la vigencia completa')
    assert.equal(result.facturas.length, 1)
  })
}

test('periodo mensual de febrero conserva el ancla 31/enero al confirmar FACTURADO', () => {
  const s = servicio({ periodicidad: 'MENSUAL', inicio: '2027-01-31', primeraFactura: '2027-01-31' })
  const row = evidencia({ mesServicio: '2027-02', periodoInicio: '2027-02-28', periodoFin: '2027-03-30', periodoValidado: true })
  const aviso = construirAvisos([s], [row], '2027-02-28', true).find(a => a.fecha === '2027-02-28')
  assert.ok(aviso)
  assert.equal(aviso.periodoFin, '2027-03-30')
  assert.equal(aviso.estado, 'FACTURADO', 'La validación debe usar el mismo periodo que el aviso, sin desplazar el ancla a día 28')
})

test('cabecera no acredita contrato ni periodo y no se suma a una línea de factura correcta', () => {
  const header = evidencia({ id: 'cabecera', contrato: '', importeCentimos: 150660 })
  assert.notEqual(evaluarFactura(servicio(), '2027-01-01', [header], true).estado, 'FACTURADO')
  const result = evaluarFactura(servicio(), '2027-01-01', [header, evidencia()], true)
  assert.equal(result.estado, 'FACTURADO')
  assert.deepEqual(result.facturas.map(f => f.id), ['linea-2553-enero'], 'La cabecera no cuenta como línea del contrato')
})

for (const [label, change] of [
  ['otro contrato', { contrato: '4271' }],
  ['otro cliente', { clienteClave: 'cliente-ajeno', nif: 'B99999999' }],
  ['identidad ausente', { clienteClave: null, nif: null }],
  ['mes anterior', { mesServicio: '2026-12', periodoInicio: '2026-12-01', periodoFin: '2027-02-28' }],
  ['mismo mes de otro año', { mesServicio: '2028-01', periodoInicio: '2028-01-01', periodoFin: '2028-03-31' }],
  ['mes no canónico', { mesServicio: '2027-1', periodoInicio: null, periodoFin: null, periodoValidado: false }],
] satisfies [string, Partial<EvidenciaFactura>][]) {
  test(`no da por facturado ni adjunta evidencia: ${label}`, () => {
    const result = evaluarFactura(servicio(), '2027-01-01', [evidencia(change)], true)
    assert.equal(result.estado, 'PENDIENTE')
    assert.deepEqual(result.facturas, [])
  })
}

for (const amount of [null, 0, 100, 136081]) {
  test(`importe ${amount === null ? 'desconocido' : amount} requiere REVISAR, no FACTURADO`, () => {
    const result = evaluarFactura(servicio(), '2027-01-01', [evidencia({ importeCentimos: amount })], true)
    assert.equal(result.estado, 'REVISAR')
    assert.equal(result.facturas.length, 1)
  })
}

test('Google y Fira completos se comprueban por contratos separados y no por total de cabecera', () => {
  const rows = [evidencia(), evidencia({ id: 'linea-fira', contrato: '4271', importeCentimos: 14580 })]
  const result = evaluarFactura(compuesto(), '2027-01-01', rows, true)
  assert.equal(result.estado, 'FACTURADO')
  assert.equal(result.facturas.length, 2)
  assert.equal(evaluarFactura(compuesto(), '2027-01-01', [evidencia({ importeCentimos: 150660 })], true).estado, 'REVISAR')
})

test('facturación parcial Google sin Fira requiere REVISAR', () => {
  assert.equal(evaluarFactura(compuesto(), '2027-01-01', [evidencia()], true).estado, 'REVISAR')
})

test('Fira del cliente o periodo incorrecto no completa la factura de Google', () => {
  for (const change of [{ clienteClave: 'ajeno', nif: 'B99999999' }, { mesServicio: '2027-02', periodoInicio: '2027-02-01', periodoFin: '2027-04-30' }]) {
    const result = evaluarFactura(compuesto(), '2027-01-01', [evidencia(), evidencia({ id: 'fira-ajena', contrato: '4271', importeCentimos: 14580, ...change })], true)
    assert.equal(result.estado, 'REVISAR')
    assert.deepEqual(result.facturas.map(f => f.id), ['linea-2553-enero'])
  }
})

test('cobertura completa=false sin evidencia requiere REVISAR', () => {
  assert.equal(evaluarFactura(servicio(), '2027-01-01', [], false).estado, 'REVISAR')
})

test('cobertura completa=false con importe coincidente también requiere REVISAR', () => {
  assert.equal(evaluarFactura(servicio(), '2027-01-01', [evidencia()], false).estado, 'REVISAR',
    'No se debe confirmar FACTURADO cuando no se ha podido comprobar toda Facturación')
})

test('cobertura completa=false con todos los componentes encontrados sigue siendo REVISAR', () => {
  assert.equal(evaluarFactura(compuesto(), '2027-01-01', [evidencia(), evidencia({ id: 'fira', contrato: '4271', importeCentimos: 14580 })], false).estado, 'REVISAR')
})

test('misma id de evidencia se deduplica antes de sumar y en las facturas mostradas', () => {
  const e = evidencia()
  const result = evaluarFactura(servicio(), '2027-01-01', [e, { ...e }], true)
  assert.equal(result.estado, 'FACTURADO')
  assert.equal(result.facturas.length, 1)
})

test('ids diferentes se suman una vez cada una, incluso si se repite una fila', () => {
  const a = evidencia({ id: 'linea-a', importeCentimos: 68040 })
  const b = evidencia({ id: 'linea-b', importeCentimos: 68040 })
  const result = evaluarFactura(servicio(), '2027-01-01', [a, b, { ...a }], true)
  assert.equal(result.estado, 'FACTURADO')
  assert.deepEqual(result.facturas.map(f => f.id), ['linea-a', 'linea-b'])
})

test('avisos sin evidencia: futuro pendiente, pasado sin facturar y cobertura incompleta revisar', () => {
  const s = servicio()
  assert.equal(construirAvisos([s], [], '2026-12-24', true)[0].estado, 'PENDIENTE')
  assert.equal(construirAvisos([s], [], '2027-01-02', true)[0].estado, 'SIN_FACTURAR')
  assert.equal(construirAvisos([s], [], '2027-01-02', false)[0].estado, 'REVISAR')
})

for (const [expected, date, rows, complete] of [
  ['FACTURADO', '2026-12-24', [evidencia()], true],
  ['REVISAR', '2026-12-24', [evidencia({ importeCentimos: 1 })], true],
  ['PENDIENTE', '2026-12-24', [], true],
  ['SIN_FACTURAR', '2027-01-02', [], true],
  ['REVISAR', '2027-01-02', [], false],
] as const) {
  test(`core no muta entradas congeladas al calcular estado ${expected} (${date}, completa=${complete})`, () => {
    const services = congelar([servicio()])
    const evidence = congelar([...rows])
    const beforeServices = structuredClone(services)
    const beforeEvidence = structuredClone(evidence)
    evaluarFactura(services[0], '2027-01-01', evidence, complete)
    const result = construirAvisos(services, evidence, date, complete)
    assert.equal(result[0].estado, expected)
    assert.deepEqual(services, beforeServices)
    assert.deepEqual(evidence, beforeEvidence)
  })
}

test('core preserva componentes, notas y evidencias profundamente inmutables y ordena solo su salida', () => {
  const services = congelar([compuesto(), servicio({ id: 'antes', contrato: '9000', inicio: '2026-12-25', primeraFactura: '2026-12-25', importePrevistoCentimos: null })])
  const rows = congelar([evidencia({ id: 'fira', contrato: '4271', importeCentimos: 14580 }), evidencia()])
  const before = structuredClone({ services, rows })
  const result = construirAvisos(services, rows, '2026-12-24', true)
  assert.deepEqual(result.map(a => a.fecha), ['2026-12-25', '2027-01-01'])
  assert.deepEqual({ services, rows }, before)
})
