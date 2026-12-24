import assert from 'node:assert/strict'
import test from 'node:test'
import { construirAvisos, evaluarFactura, type ServicioRenovacion } from '../lib/renovaciones/core'
import { construirInventario, type ContratoOrigen, type ContratoProyeccion } from '../lib/renovaciones/inventario'

// Inventario sintético en memoria; no importa store, DB, rutas ni utiliza red.
function contrato(overrides: Partial<ContratoOrigen> = {}): ContratoOrigen {
  return {
    id: 'origen-2553', contrato: '2553', cliente: 'Ajuntament de les Borges Blanques',
    clienteClave: 'cliente-borges', nif: 'P2507000D', producto: 'GOOGLE WORKSPACE',
    proveedor: 'Google', inicio: '2026-01-01', fin: null, periodicidad: 'Trimestral',
    concepto: 'Cuota trimestral ISP', cantidad: '56', venta: '999.99', fuente: 'ISP sintético',
    ...overrides,
  }
}
function fira(overrides: Partial<ContratoOrigen> = {}): ContratoOrigen {
  return contrato({ id: 'origen-4271', contrato: '4271', producto: 'GOOGLE Fira de l’Oli', cantidad: '6', venta: '321.09', ...overrides })
}
function proyeccion(overrides: Partial<ContratoProyeccion> = {}): ContratoProyeccion {
  return {
    contrato: '2553', clienteClave: 'cliente-borges', nif: 'P2507000D', producto: 'Google Workspace',
    cantidad: 99, coste: '654.32', venta: '9876.54', periodicidad: 'Mensual',
    inicio: '2025-01-01', fin: null, ...overrides,
  }
}
function obtener(services: ServicioRenovacion[], id: string): ServicioRenovacion {
  const found = services.find(s => s.id === id)
  assert.ok(found, `No aparece el servicio ${id}`)
  return found
}
function congelar<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) congelar(child)
    Object.freeze(value)
  }
  return value
}
function transiciones(): ContratoOrigen[] {
  return [
    contrato({ id: 'origen-5829', contrato: '5829', cliente: 'Vallcompany', clienteClave: 'cliente-vall', nif: 'A11111111', producto: 'Licencia Vallcompany', inicio: '2026-07-01', cantidad: '3', venta: '450.00' }),
    contrato({ id: 'origen-5277', contrato: '5277', cliente: 'Santber', clienteClave: 'cliente-santber', nif: 'B22222222', producto: 'Licencia Santber', inicio: '2026-07-01', cantidad: '2', venta: '780.00' }),
  ]
}
function dacast(overrides: Partial<ContratoOrigen> = {}): ContratoOrigen {
  return contrato({ id: 'origen-4922', contrato: '4922', producto: 'DACAST', proveedor: 'Dacast', periodicidad: 'Anual', concepto: 'Licencia anual', cantidad: null, inicio: null, venta: '2000.00', ...overrides })
}
function generico(overrides: Partial<ContratoOrigen> = {}): ContratoOrigen {
  return contrato({ id: 'origen-9000', contrato: '9000', cliente: 'Cliente sintético independiente', clienteClave: 'cliente-independiente', nif: 'B33333333', producto: 'ZOOM', proveedor: 'West Telco', periodicidad: 'Anual', concepto: null, cantidad: null, venta: null, inicio: null, ...overrides })
}

test('Borges 2553 + Fira 4271 del cliente exacto: aviso único, cantidades 56/6 e importes enero–marzo', () => {
  const services = construirInventario([contrato(), fira()], [proyeccion()])
  const google = obtener(services, 'contrato:2553')
  assert.equal(google.clienteClave, 'cliente-borges')
  assert.equal(google.nif, 'P2507000D')
  assert.equal(google.producto, 'Google Workspace')
  assert.equal(google.cantidad, 56)
  assert.equal(google.periodicidad, 'TRIMESTRAL')
  assert.equal(google.primeraFactura, '2027-01-01')
  assert.equal(google.importePrevistoCentimos, 150660)
  assert.deepEqual(google.componentes, [
    { nombre: 'Google Workspace', contrato: '2553', cantidad: 56, precioMensualCentimos: 810, importeCentimos: 136080 },
    { nombre: 'Fira de l’Oli', contrato: '4271', cantidad: 6, precioMensualCentimos: 810, importeCentimos: 14580 },
  ])
  assert.equal(services.some(s => s.contrato === '4271'), false, 'Fira no debe generar otro aviso de la misma factura')
  const rows = construirAvisos(services, [], '2026-12-24', true).filter(a => a.servicioId === google.id)
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0].tipo, rows[0].fecha, rows[0].periodoInicio, rows[0].periodoFin], ['FACTURA', '2027-01-01', '2027-01-01', '2027-03-31'])
  assert.equal(rows[0].dias, 8)
  assert.equal(rows[0].ventana, '30_DIAS')
  assert.equal(rows[0].estado, 'PENDIENTE')
  assert.equal(rows[0].importeCentimos, 150660)
})

test('la previsión Google no altera venta ISP, periodicidad de origen, fecha de inicio ni fuente', () => {
  const original = contrato({ periodicidad: 'Anual', venta: '4321.09' })
  const before = structuredClone(original)
  const google = obtener(construirInventario([original, fira()], [proyeccion()]), 'contrato:2553')
  assert.equal(google.ventaCentimos, 432109)
  assert.equal(google.periodicidadOrigen, 'ANUAL')
  assert.equal(google.periodicidad, 'TRIMESTRAL')
  assert.equal(google.inicio, '2026-01-01')
  assert.equal(google.fuente, 'ISP sintético')
  assert.equal(google.costeCentimos, 65432)
  assert.equal(google.importePrevistoCentimos, 150660)
  assert.deepEqual(original, before)
})

test('el concepto trimestral se conserva como origen cuando falta periodicidad ISP', () => {
  const google = obtener(construirInventario([contrato({ periodicidad: null }), fira()], [proyeccion()]), 'contrato:2553')
  assert.equal(google.periodicidadOrigen, 'TRIMESTRAL')
  assert.equal(google.periodicidad, 'TRIMESTRAL')
})

test('Fira 4271 de cliente incorrecto no se asocia ni desaparece del inventario', () => {
  const wrongFira = fira({ cliente: 'Cliente ajeno', clienteClave: 'cliente-ajeno', nif: 'B99999999' })
  const services = construirInventario([contrato(), wrongFira], [])
  const google = obtener(services, 'contrato:2553')
  assert.equal(google.componentes?.[1].contrato, null)
  assert.equal(obtener(services, 'contrato:4271').clienteClave, 'cliente-ajeno')
  const mainLine = {
    id: 'linea-google', numero: 'F-2027-1', contrato: '2553', clienteClave: 'cliente-borges',
    nif: 'P2507000D', mesServicio: '2027-01', fecha: '2027-01-01', importeCentimos: 136080, origen: 'ISP sintético',
    periodoInicio: '2027-01-01', periodoFin: '2027-03-31', periodoValidado: true,
  }
  assert.equal(evaluarFactura(google, '2027-01-01', [mainLine], true).estado, 'REVISAR', 'No confirmar la factura conjunta si falta identidad de Fira')
})

test('otro contrato del mismo cliente no sustituye a Fira 4271', () => {
  const services = construirInventario([contrato(), fira({ contrato: '4272', id: 'origen-4272' })], [])
  assert.equal(obtener(services, 'contrato:2553').componentes?.[1].contrato, null)
  assert.ok(services.some(s => s.contrato === '4272'))
})

test('sin Fira localizada se mantiene cantidad planificada 6 pero no se inventa su contrato', () => {
  const google = obtener(construirInventario([contrato()], []), 'contrato:2553')
  assert.equal(google.componentes?.[1].cantidad, 6)
  assert.equal(google.componentes?.[1].contrato, null)
})

test('el nombre parecido a Borges no permite asociar 2553 de otro cliente', () => {
  const wrong = contrato({ cliente: 'Ajuntament de les Borges Blanques — cliente ajeno', clienteClave: 'cliente-ajeno', nif: 'B99999999', cantidad: 7, venta: '19.00' })
  const services = construirInventario([wrong], [])
  const plan = obtener(services, 'plan:borges-google-2553')
  assert.equal(plan.clienteClave, null)
  assert.equal(plan.nif, 'P2507000D')
  const unrelated = obtener(services, 'contrato:2553')
  assert.equal(unrelated.clienteClave, 'cliente-ajeno')
  assert.equal(unrelated.cantidad, 7)
  assert.equal(unrelated.primeraFactura, null)
  assert.equal(unrelated.ventaCentimos, 1900)
})

test('2553 inequívocamente ajeno no se confunde con la planificación de Borges', () => {
  const wrong = contrato({ cliente: 'Cliente completamente distinto', clienteClave: 'cliente-ajeno', nif: 'B99999999', cantidad: 7 })
  const services = construirInventario([wrong], [])
  assert.equal(obtener(services, 'plan:borges-google-2553').clienteClave, null)
  assert.equal(obtener(services, 'contrato:2553').cantidad, 7)
  assert.equal(obtener(services, 'contrato:2553').primeraFactura, null)
})

test('proyección exacta por contrato e identidad aporta coste/cantidad sin sustituir venta ISP', () => {
  const c = generico({ venta: '75.25' })
  const p = proyeccion({ contrato: '9000', clienteClave: 'cliente-independiente', nif: 'B33333333', producto: 'ZOOM', cantidad: '4', coste: '10.25', venta: '9999.99' })
  const s = obtener(construirInventario([c], [p]), 'contrato:9000')
  assert.equal(s.cantidad, 4)
  assert.equal(s.costeCentimos, 1025)
  assert.equal(s.ventaCentimos, 7525)
})

for (const [label, changes] of [
  ['cliente incorrecto', { contrato: '9000', clienteClave: 'cliente-ajeno', nif: 'B99999999' }],
  ['contrato incorrecto', { contrato: '9001', clienteClave: 'cliente-independiente', nif: 'B33333333' }],
  ['identidad ausente', { contrato: '9000', clienteClave: null, nif: null }],
] satisfies [string, Partial<ContratoProyeccion>][]) {
  test(`no asociar proyección: ${label}`, () => {
    const s = obtener(construirInventario([generico()], [proyeccion(changes)]), 'contrato:9000')
    assert.equal(s.cantidad, null)
    assert.equal(s.costeCentimos, null)
    assert.equal(s.inicio, null)
    assert.equal(s.ventaCentimos, null)
    assert.equal(s.producto, 'Zoom')
  })
}

test('varias proyecciones exactas son ambiguas: no elegir arbitrariamente la primera o la última', () => {
  const p = proyeccion({ contrato: '9000', clienteClave: 'cliente-independiente', nif: 'B33333333' })
  const s = obtener(construirInventario([generico()], [p, { ...p, coste: '123.45', cantidad: 200 }]), 'contrato:9000')
  assert.equal(s.costeCentimos, null)
  assert.equal(s.cantidad, null)
  assert.equal(s.inicio, null)
})

for (const sameClient of [true, false]) {
  test(`contratos de origen duplicados (${sameClient ? 'mismo cliente' : 'clientes diferentes'}) se rechazan como ambiguos`, () => {
    const second = contrato({ id: 'duplicado', ...(sameClient ? {} : { cliente: 'Cliente ajeno', clienteClave: 'ajeno', nif: 'B99999999' }) })
    assert.throws(() => construirInventario([contrato(), second], []), /CONTRATOS_AMBIGUOS/)
  })
}

test('Vall 5829 y Santber 5277 pasan a mensual el 01/01/2027 sin dividir cuota ni perder origen', () => {
  const services = construirInventario(transiciones(), [])
  for (const [id, sale] of [['contrato:5829', 45000], ['contrato:5277', 78000]] as const) {
    const s = obtener(services, id)
    assert.equal(s.periodicidad, 'MENSUAL')
    assert.equal(s.periodicidadOrigen, 'TRIMESTRAL')
    assert.equal(s.cambioDesde, '2027-01-01')
    assert.equal(s.primeraFactura, '2027-01-01')
    assert.equal(s.inicio, '2026-07-01')
    assert.equal(s.ventaCentimos, sale)
    assert.equal(s.importePrevistoCentimos, null, 'La cuota trimestral no confirma un importe mensual')
  }
})

test('la transición mensual no crea alertas trimestrales retroactivas de 2026', () => {
  const services = construirInventario(transiciones(), [])
  const rows = construirAvisos(services, [], '2026-12-24', true).filter(a => ['contrato:5829', 'contrato:5277'].includes(a.servicioId))
  assert.equal(rows.length, 4)
  for (const id of ['contrato:5829', 'contrato:5277']) {
    const own = rows.filter(a => a.servicioId === id)
    assert.deepEqual(own.map(a => [a.fecha, a.periodoFin]), [['2027-01-01', '2027-01-31'], ['2027-02-01', '2027-02-28']])
    assert.ok(own.every(a => a.estado === 'PENDIENTE' && a.importeCentimos === null))
  }
  assert.equal(rows.some(a => a.fecha.startsWith('2026')), false)
})

test('tras enero la transición solo marca los nuevos meses pendientes o vencidos, nunca 2026', () => {
  const services = construirInventario(transiciones(), [])
  const rows = construirAvisos(services, [], '2027-02-02', true).filter(a => ['contrato:5829', 'contrato:5277'].includes(a.servicioId))
  assert.equal(rows.some(a => a.fecha.startsWith('2026')), false)
  for (const id of ['contrato:5829', 'contrato:5277']) {
    assert.equal(rows.find(a => a.servicioId === id && a.fecha === '2027-01-01')?.estado, 'SIN_FACTURAR')
    assert.equal(rows.find(a => a.servicioId === id && a.fecha === '2027-02-01')?.estado, 'SIN_FACTURAR')
    assert.equal(rows.find(a => a.servicioId === id && a.fecha === '2027-03-01')?.estado, 'PENDIENTE')
  }
})

for (const [number, similarName] of [
  ['5829', 'Cliente ajeno con referencia a Vallcompany'],
  ['5277', 'Cliente ajeno con referencia a Santber'],
] as const) {
  test(`no aplicar transición ${number} a cliente incorrecto aunque su nombre contenga la referencia`, () => {
    const c = contrato({ contrato: number, id: `ajeno-${number}`, cliente: similarName, clienteClave: 'ajeno', nif: 'B99999999', producto: 'Licencia ajena' })
    const s = obtener(construirInventario([c], []), `contrato:${number}`)
    assert.equal(s.cambioDesde, null, 'La coincidencia parcial del nombre no acredita al cliente exacto')
    assert.equal(s.primeraFactura, null)
    assert.equal(s.periodicidad, 'TRIMESTRAL')
  })
}

test('Dacast tiene renovación de proveedor 26/10/2027, no una factura confirmada', () => {
  const services = construirInventario([dacast()], [])
  const d = obtener(services, 'contrato:4922')
  assert.equal(d.producto, 'Dacast')
  assert.equal(d.proveedor, 'Dacast')
  assert.equal(d.renovacionProveedor, '2027-10-26')
  assert.equal(d.primeraFactura, null)
  assert.equal(d.importePrevistoCentimos, null)
  const renewal = construirAvisos(services, [], '2027-09-01', true).find(a => a.servicioId === d.id && a.tipo === 'RENOVACION')
  assert.ok(renewal)
  assert.equal(renewal.fecha, '2027-10-26')
  assert.equal(renewal.dias, 55)
  assert.equal(renewal.ventana, '60_DIAS')
  assert.equal(renewal.estado, 'PENDIENTE')
  assert.equal(renewal.importeCentimos, null)
  assert.equal(renewal.periodoInicio, null)
  assert.equal(renewal.periodoFin, null)
})

for (const now of ['2026-12-24', '2027-09-01']) {
  test(`Dacast sin fecha exacta de factura cliente no inventa FACTURA a partir del proveedor (${now})`, () => {
    const services = construirInventario([dacast({ inicio: null })], [])
    const rows = construirAvisos(services, [], now, true).filter(a => a.servicioId === 'contrato:4922' && a.tipo === 'FACTURA')
    assert.deepEqual(rows, [], 'Conocer octubre de 2027 y la vigencia del proveedor no acredita el día 26 de factura cliente')
  })
}

test('Dacast sin cantidad en ninguna fuente mantiene null, no inventa una unidad', () => {
  assert.equal(obtener(construirInventario([dacast({ cantidad: null })], []), 'contrato:4922').cantidad, null)
})

test('Dacast de planificación sin contrato localizado no inventa cantidad', () => {
  const d = obtener(construirInventario([], []), 'plan:borges-dacast-4922')
  assert.equal(d.cantidad, null)
  assert.equal(d.renovacionProveedor, '2027-10-26')
})

test('Dacast respeta la cantidad documentada por el origen en lugar de fijar una constante', () => {
  assert.equal(obtener(construirInventario([dacast({ cantidad: '2' })], []), 'contrato:4922').cantidad, 2)
})

test('Dacast 4922 no se asocia a otro cliente solo por contener Borges en el nombre', () => {
  const wrong = dacast({ cliente: 'Ajuntament de les Borges Blanques — cliente ajeno', clienteClave: 'ajeno', nif: 'B99999999', cantidad: 7 })
  const services = construirInventario([wrong], [])
  assert.ok(services.some(s => s.id === 'plan:borges-dacast-4922'), 'Debe mantenerse la planificación separada del contrato del cliente ajeno')
  const other = obtener(services, 'contrato:4922')
  assert.equal(other.renovacionProveedor, null)
  assert.equal(other.cantidad, 7)
})

test('null no se convierte en cero ni en mensual cuando faltan cantidades, venta o periodicidad', () => {
  const s = obtener(construirInventario([generico({ producto: 'Licencia sin calendario', periodicidad: null, concepto: null, cantidad: null, venta: null })], []), 'contrato:9000')
  assert.equal(s.cantidad, null)
  assert.equal(s.ventaCentimos, null)
  assert.equal(s.costeCentimos, null)
  assert.equal(s.importePrevistoCentimos, null)
  assert.equal(s.periodicidadOrigen, 'SIN_DATO')
  assert.equal(s.periodicidad, 'SIN_DATO')
  assert.equal(s.inicio, null)
  assert.equal(s.primeraFactura, null)
})

test('cero documentado en venta sigue siendo cero, cantidad inválida no se inventa', () => {
  const s = obtener(construirInventario([generico({ venta: 0, cantidad: 0 })], []), 'contrato:9000')
  assert.equal(s.ventaCentimos, 0)
  assert.equal(s.cantidad, null)
})

test('las fechas inválidas del origen y de proyección no producen fechas de cliente', () => {
  const c = generico({ inicio: '2027-02-29', fin: '2026-04-31' })
  const p = proyeccion({ contrato: '9000', clienteClave: 'cliente-independiente', nif: 'B33333333', inicio: '2027-13-01' })
  const s = obtener(construirInventario([c], [p]), 'contrato:9000')
  assert.equal(s.inicio, null)
  assert.equal(s.fin, null)
  assert.equal(s.primeraFactura, null)
})

test('inventario no muta contratos/proyecciones congelados, incluidos los contratos de transición', () => {
  const sources = congelar([contrato(), fira(), ...transiciones(), dacast()])
  const projections = congelar([proyeccion()])
  const before = structuredClone({ sources, projections })
  const result = construirInventario(sources, projections)
  assert.deepEqual({ sources, projections }, before)
  assert.equal(obtener(result, 'contrato:2553').ventaCentimos, 99999)
  assert.equal(obtener(result, 'contrato:5829').periodicidad, 'MENSUAL')
  // Mutar exclusivamente el resultado tampoco debe modificar las fuentes.
  obtener(result, 'contrato:2553').notas.push('nota de salida')
  obtener(result, 'contrato:2553').cantidad = 1000
  assert.deepEqual({ sources, projections }, before)
})
