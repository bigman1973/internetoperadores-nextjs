import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  inspectMaterialShape, ISP_MATERIAL_FIELDS, ISP_MATERIAL_SHAPE_LIMITS,
  projectMaterialBookInspection, type MaterialShapeEntry,
} from '../lib/area1/isp-material-probe'

// Sólo fixtures en memoria. Sin cliente, Prisma, env, HTTP ni transportes reales.
const hashKey = (key: string) => `key_sha256_${createHash('sha256').update(key).digest('hex')}`
const has = (catalogo: readonly MaterialShapeEntry[], ruta: readonly string[], tipo: string) =>
  catalogo.some(entry => JSON.stringify(entry.ruta) === JSON.stringify(ruta) && entry.tipo === tipo)
const line = () => ({ product_name: 'Producto sintético', id_articulo: '0007', cantidad: 2,
  precio_producto: '100.00', total_linea: '121.00', precio_costo: '30.00', iva: '21' })
const rowShape = (row: Record<string, unknown>) => projectMaterialBookInspection([row]).shapes.filas[0]

function notDefinitive(result: ReturnType<typeof projectMaterialBookInspection>) {
  assert.equal(result.shapes.ausenciaDetalleAcreditada, false)
  assert.equal(result.shapes.interpretacionABSENT, 'SIN_CONTENEDOR_RECONOCIDO_NO_ACREDITA_AUSENCIA_UPSTREAM')
  result.shapes.filas.forEach(row => assert.equal(row.ausenciaDetalleAcreditada, false))
}

test('siete campos planos: tipos propios sin valores ni conversión a líneas o importes', () => {
  const secret = 'VALOR_PII_NO_PUBLICAR_ABC123'
  const input = [{ product_name: secret, id_articulo: 987654321, cantidad: false,
    precio_producto: [secret], total_linea: { product_name: secret }, precio_costo: null }]
  const before = JSON.stringify(input)
  const result = projectMaterialBookInspection(input), shapes = result.shapes, row = shapes.filas[0]
  assert.deepEqual(row.planos, { product_name: 'STRING', id_articulo: 'NUMBER', cantidad: 'BOOLEAN',
    precio_producto: 'ARRAY', total_linea: 'OBJECT', precio_costo: 'NULL', iva: 'ABSENT' })
  assert.equal(shapes.sinValores, true)
  assert.equal(shapes.soloDiagnostico, true)
  assert.equal(shapes.version, 'MATERIAL_SHAPE_V2')
  assert.equal(shapes.criterioCatalogo, 'RAIZ_RUTAS_ARRAY_OBJECT_Y_SIETE_CAMPOS_MATERIAL')
  assert.equal(result.material[0].estadoDetalle, 'ABSENT')
  assert.equal(result.material[0].lineasRecibidas, null)
  assert.deepEqual(result.material[0].lineas, [])
  assert.equal(result.material[0].conciliacion.base.sumaLineas, null)
  assert.equal(result.material[0].conciliacion.total.sumaLineas, null)
  assert.deepEqual(result.registros, [{}])
  assert.deepEqual(result.campos, [])
  assert.deepEqual(result.estructuras, [{ index: 0, fields: [] }])
  assert.equal(JSON.stringify(shapes).includes(secret), false)
  assert.equal(JSON.stringify(shapes).includes('987654321'), false)
  assert.equal(JSON.stringify(shapes).includes(createHash('sha256').update(secret).digest('hex')), false)
  assert.equal(JSON.stringify(input), before)
  notDefinitive(result)
})

test('el diagnóstico depende sólo de claves/tipos, no de valores, longitudes o hashes de contenido', () => {
  const first = [{ product_name: 'A', cantidad: 0, otro: [{ precio_costo: '0.00', iva: false }] }]
  const second = [{ product_name: 'PII_'.repeat(1000), cantidad: -987654321, otro: [{ precio_costo: 'TEXTO_NO_NUMERICO', iva: true }] }]
  assert.deepEqual(projectMaterialBookInspection(first).shapes, projectMaterialBookInspection(second).shapes)
  let calls = 0
  const array = Object.defineProperty([null], '0', { get() { calls++; throw Error('ARRAY_GETTER_NO_EJECUTAR') } })
  const shape = inspectMaterialShape(array)
  assert.ok(shape.motivosIncompleto.includes('ACCESSOR'))
  assert.equal(has(shape.catalogo, ['[]'], 'ACCESSOR'), false)
  assert.equal(shape.completo, false)
  assert.equal(calls, 0)
})

test('cada uno de los siete campos planos está catalogado y no se parsea por conjetura', () => {
  const result = projectMaterialBookInspection([line()])
  for (const field of ISP_MATERIAL_FIELDS) assert.ok(has(result.shapes.filas[0].catalogo, [field], field === 'cantidad' ? 'NUMBER' : 'STRING'))
  assert.equal(result.material[0].estadoDetalle, 'ABSENT')
  assert.equal(result.material[0].lineasDevueltas, 0)
  assert.equal(result.material[0].conciliacion.base.estado, 'INCOMPLETE_LINES')
  assert.equal(JSON.stringify(result.shapes).includes('Producto sintético'), false)
  notDefinitive(result)
})

for (const key of ['Detalle', 'DETALLE', 'Product_Name', 'contenedor_desconocido']) {
  test(`sólo allowlist EXACTA: ${key} se identifica por SHA-256+tipo, sin ampliar el parser`, () => {
    const result = projectMaterialBookInspection([{ [key]: [line()] }]), row = result.shapes.filas[0]
    assert.ok(has(row.catalogo, [hashKey(key)], 'ARRAY'))
    assert.ok(has(row.catalogo, [hashKey(key), '[]'], 'OBJECT'))
    assert.ok(has(row.catalogo, [hashKey(key), '[]', 'precio_costo'], 'STRING'))
    assert.equal(JSON.stringify(result).includes(JSON.stringify(key)), false)
    assert.equal(result.material[0].estadoDetalle, 'ABSENT')
    assert.equal(row.contenedores.detalle, 'ABSENT')
    assert.equal(result.material[0].lineasDevueltas, 0)
    notDefinitive(result)
  })
}

test('wrapper desconocido y cadenas de arrays/objetos conservan rutas/tipos sin índices ni IDs', () => {
  const input = [{ data: { wrapper: { items: [line()] } } }]
  const result = projectMaterialBookInspection(input), row = result.shapes.filas[0]
  assert.ok(has(row.catalogo, ['data'], 'OBJECT'))
  assert.ok(has(row.catalogo, ['data', hashKey('wrapper'), 'items', '[]', 'product_name'], 'STRING'))
  assert.equal(result.material[0].estadoDetalle, 'ABSENT')
  assert.equal(row.completo, true)
  const chain = inspectMaterialShape([[{ datos: [{ iva: null }] }]])
  assert.equal(chain.tipoRaiz, 'ARRAY')
  assert.ok(has(chain.catalogo, [], 'ARRAY'))
  assert.ok(has(chain.catalogo, ['[]', '[]', 'datos', '[]', 'iva'], 'NULL'))
  assert.equal(chain.completo, true)
  const numeric = inspectMaterialShape({ '000014': { cantidad: 2 } })
  assert.ok(has(numeric.catalogo, [hashKey('000014'), 'cantidad'], 'NUMBER'))
  assert.equal(JSON.stringify(numeric).includes('000014'), false)
  chain.catalogo.forEach(entry => entry.ruta.forEach(segment => assert.equal(/^\d+$/.test(segment), false)))
  notDefinitive(result)
})

test('helper de raíz describe formas sin cambiar el extractor ni aceptar nuevas respuestas', () => {
  for (const [input, type] of [[[], 'ARRAY'], [{}, 'OBJECT'], [null, 'NULL'], ['[{"cantidad":42}]', 'STRING'], [42, 'NUMBER'], [false, 'BOOLEAN']] as const) {
    const shape = inspectMaterialShape(input)
    assert.equal(shape.tipoRaiz, type)
    assert.ok(has(shape.catalogo, [], type))
    assert.equal(shape.ausenciaDetalleAcreditada, false)
  }
  const serialized = inspectMaterialShape('{"product_name":"PII_DENTRO_DE_STRING"}')
  assert.deepEqual(serialized.catalogo, [{ ruta: [], tipo: 'STRING' }])
  assert.equal(JSON.stringify(serialized).includes('PII_DENTRO_DE_STRING'), false)
  assert.equal(projectMaterialBookInspection([]).shapes.raizInspeccionada, 'ARRAY_DE_REGISTROS_EXTRAIDOS')
  assert.equal(projectMaterialBookInspection([]).shapes.alcance, 'FILAS_ORIGINALES_ANTES_PROYECCION_NO_ENVELOPE_HTTP')
})

test('PII en claves/valores: sólo hashes DE CLAVES, sin muestras ni hashes de contenido', () => {
  const secret = 'PII_VALUE_ANA_12345678Z_ES9121000418450200051332'
  const keys = ['ANA_PEREZ', 'ana.perez@example.invalid', '12345678Z', 'ES9121000418450200051332',
    'password', 'email', 'banco', 'nombre_cliente', 'salario', 'observaciones', '<script>PII</script>', '[]', '__proto__']
  const input = Object.fromEntries(keys.map(key => [key, { cantidad: secret }]))
  const shape = rowShape(input), text = JSON.stringify(shape)
  for (const key of keys) {
    assert.equal(text.includes(JSON.stringify(key)), false, `clave no acreditada expuesta: ${key}`)
    assert.ok(has(shape.catalogo, [hashKey(key)], 'OBJECT'))
  }
  assert.equal(text.includes(secret), false)
  assert.equal(text.includes(createHash('sha256').update(secret).digest('hex')), false)
  shape.catalogo.forEach(entry => assert.deepEqual(Object.keys(entry).sort(), ['ruta', 'tipo']))
})

test('ramas sensibles se podan con hash+tipo y marca de incompletitud; no publican hijos', () => {
  for (const key of ['banco', 'email', 'nombre_cliente', 'observaciones', 'ana.perez@example.invalid']) {
    const shape = inspectMaterialShape({ [key]: { product_name: 'NO_PUBLICAR', ID_PERSONAL_PRIVADO: 'NO_PUBLICAR' } })
    assert.ok(has(shape.catalogo, [hashKey(key)], 'OBJECT'))
    assert.equal(shape.catalogo.some(entry => entry.ruta.length > 1), false)
    assert.equal(shape.completo, false)
    assert.equal(shape.estado, 'INCOMPLETE')
    assert.ok(shape.motivosIncompleto.includes('SENSITIVE_BRANCH'))
    assert.equal(shape.ausenciaDetalleAcreditada, false)
    assert.equal(JSON.stringify(shape).includes('NO_PUBLICAR'), false)
    assert.equal(JSON.stringify(shape).includes(hashKey('ID_PERSONAL_PRIVADO')), false)
  }
})

test('tipos de contenedores reconocidos conservan null/vacío/objeto/string sin valores', () => {
  const cases = [{}, { detalle: null }, { detalle: [] }, { detalle: { cantidad: 3 } },
    { detalle: 'JSON_O_TEXTO_NO_ACREDITADO' }, { detalle: [], lineas: [] }]
  const states = ['ABSENT', 'null', 'EMPTY', 'UNSUPPORTED_SHAPE', 'UNSUPPORTED_SHAPE', 'AMBIGUOUS']
  const types = ['ABSENT', 'NULL', 'ARRAY', 'OBJECT', 'STRING', 'ARRAY']
  cases.forEach((row, index) => {
    const result = projectMaterialBookInspection([row])
    assert.equal(result.material[0].estadoDetalle, states[index])
    assert.equal(result.shapes.filas[0].contenedores.detalle, types[index])
    assert.equal(result.material[0].lineasDevueltas, 0)
    assert.equal(result.material[0].conciliacion.base.estado, 'INCOMPLETE_LINES')
    assert.equal(JSON.stringify(result).includes('JSON_O_TEXTO_NO_ACREDITADO'), false)
    notDefinitive(result)
  })
})

test('no muestra de cinco elementos: descubre campo en el último elemento/fila y une tipos', () => {
  const entries = Array.from({ length: 15 }, (_, index) => index === 14 ? { precio_costo: 'PII_LATE' } : { cantidad: index })
  const result = projectMaterialBookInspection(Array.from({ length: 15 }, (_, index) => index === 14
    ? { otro: entries } : { iva: index % 2 ? 'PII_IVA' : null }))
  assert.equal(result.shapes.filas.length, 15)
  assert.ok(has(result.shapes.filas[14].catalogo, [hashKey('otro'), '[]', 'precio_costo'], 'STRING'))
  const union = inspectMaterialShape({ otro: [null, 1, 'PII', false, {}, [], { iva: 2 }, { iva: 'PII' }, { iva: 2 }] })
  for (const type of ['OBJECT', 'ARRAY']) assert.ok(has(union.catalogo, [hashKey('otro'), '[]'], type))
  for (const type of ['NULL', 'NUMBER', 'STRING', 'BOOLEAN']) assert.equal(has(union.catalogo, [hashKey('otro'), '[]'], type), false)
  for (const type of ['NUMBER', 'STRING']) assert.ok(has(union.catalogo, [hashKey('otro'), '[]', 'iva'], type))
  assert.equal(union.catalogo.filter(entry => JSON.stringify(entry.ruta) === JSON.stringify([hashKey('otro'), '[]', 'iva']) && entry.tipo === 'NUMBER').length, 1)
  assert.equal(JSON.stringify(result.shapes).includes('PII_LATE'), false)
  assert.equal(union.completo, true)
})

test('descriptores propios: no ejecuta getters ni toJSON ni sigue herencia', () => {
  let calls = 0
  const row = Object.defineProperties({}, {
    cantidad: { enumerable: true, get() { calls++; throw Error('GETTER_NO_EJECUTAR') } },
    detalle: { enumerable: true, get() { calls++; throw Error('GETTER_NO_EJECUTAR') } },
    toJSON: { enumerable: true, value() { calls++; throw Error('TO_JSON_NO_EJECUTAR') } },
  })
  const result = projectMaterialBookInspection([row]), shape = result.shapes.filas[0]
  assert.equal(shape.planos.cantidad, 'ACCESSOR')
  assert.equal(shape.contenedores.detalle, 'ACCESSOR')
  assert.ok(has(shape.catalogo, ['cantidad'], 'ACCESSOR'))
  assert.ok(shape.motivosIncompleto.includes('ACCESSOR'))
  assert.ok(shape.motivosIncompleto.includes('NON_JSON'))
  JSON.stringify(result)
  assert.equal(calls, 0)
  const inherited = Object.create({ precio_costo: 'HEREDADO_NO_DATOS' })
  assert.equal(rowShape(inherited).planos.precio_costo, 'ABSENT')
  assert.equal(inspectMaterialShape(inherited).tipoRaiz, 'NON_JSON')
  const nullProto = Object.assign(Object.create(null), { cantidad: 2 })
  assert.equal(rowShape(nullProto).planos.cantidad, 'NUMBER')
})

test('límite de profundidad explícito en cadenas, sin ausencia definitiva ni hijos omitidos fingidos', () => {
  let value: Record<string, unknown> = { precio_costo: 'VALOR_NO_PUBLICAR' }
  for (let index = 0; index < ISP_MATERIAL_SHAPE_LIMITS.maxDepth + 2; index++) value = { datos: value }
  const result = projectMaterialBookInspection([value]), shape = result.shapes.filas[0]
  assert.equal(shape.completo, false)
  assert.equal(shape.estado, 'INCOMPLETE')
  assert.ok(shape.motivosIncompleto.includes('DEPTH_LIMIT'))
  assert.ok(shape.catalogo.every(entry => entry.ruta.length <= ISP_MATERIAL_SHAPE_LIMITS.maxDepth))
  assert.equal(shape.catalogo.some(entry => entry.ruta.includes('precio_costo')), false)
  assert.equal(result.material[0].estadoDetalle, 'ABSENT')
  notDefinitive(result)
})

test('budgets de nodos, claves y catálogo por fila: acotados, explícitos y sin truncamiento silencioso', () => {
  const limits = ISP_MATERIAL_SHAPE_LIMITS
  const cases = [
    { row: { otro: Array.from({ length: limits.maxNodesPerRow + 2 }, () => null) }, reason: 'NODE_BUDGET' },
    { row: { otro: Array.from({ length: limits.maxKeysPerRow + 2 }, () => ({ cantidad: 1 })) }, reason: 'KEY_BUDGET' },
    { row: Object.fromEntries(Array.from({ length: limits.maxEntriesPerRow + 2 }, (_, index) => [`campo_${index}`, {}])), reason: 'CATALOG_BUDGET' },
  ]
  for (const { row, reason } of cases) {
    const result = projectMaterialBookInspection([row]), shape = result.shapes.filas[0]
    assert.equal(shape.completo, false)
    assert.equal(shape.estado, 'INCOMPLETE')
    assert.ok(shape.motivosIncompleto.includes(reason as typeof shape.motivosIncompleto[number]))
    assert.ok(shape.catalogo.length <= limits.maxEntriesPerRow)
    assert.equal(result.shapes.completo, false)
    assert.equal(result.material[0].truncado, false) // Sólo se acotan metadatos nuevos.
    notDefinitive(result)
  }
})

test('reservas de página: ninguna fila temprana agota el catálogo ni las visitas de las finales', () => {
  const cases = [
    { rows: Array.from({ length: 100 }, () => ({ otro: Array.from({ length: 800 }, () => null), precio_costo: null })), reason: 'PAGE_NODE_RESERVATION' },
    { rows: Array.from({ length: 100 }, () => Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`campo_${index}`, {}]))), reason: 'PAGE_CATALOG_RESERVATION' },
  ]
  for (const { rows, reason } of cases) {
    const result = projectMaterialBookInspection(rows)
    assert.equal(result.shapes.filas.length, 100)
    assert.equal(result.shapes.completo, false)
    assert.ok(result.shapes.filas.some(shape => shape.motivosIncompleto.includes(reason as typeof shape.motivosIncompleto[number])))
    assert.ok(result.shapes.filas.every(shape => shape.catalogo.length > 0))
    assert.ok(result.shapes.filas.reduce((sum, shape) => sum + shape.catalogo.length, 0) <= ISP_MATERIAL_SHAPE_LIMITS.maxEntriesPerPage)
    const page = result.shapes.coberturaPagina
    assert.ok(page.consumido.nodes <= ISP_MATERIAL_SHAPE_LIMITS.maxNodesPerPage)
    assert.ok(page.consumido.keys <= ISP_MATERIAL_SHAPE_LIMITS.maxKeysPerPage)
    assert.equal(page.consumido.entries, result.shapes.filas.reduce((sum, shape) => sum + shape.catalogo.length, 0))
    assert.equal(page.registrosCompletos + page.registrosIncompletos, 100)
    assert.ok(page.motivosIncompleto.includes(reason as typeof page.motivosIncompleto[number]))
    assert.ok(Object.hasOwn(result.shapes.filas[99].planos, 'precio_costo'))
    notDefinitive(result)
  }
})

test('100 cabeceras anchas: 15 slots incluyendo la última fila completos sin gastar catálogo en hojas irrelevantes', () => {
  const headers = Object.fromEntries(Array.from({ length: 320 }, (_, index) => [`cabecera_${index}`, 'VALOR_NO_PUBLICAR']))
  const rows = Array.from({ length: 100 }, () => ({ ...headers, iva: 'IVA_CABECERA_NO_LINEA' }))
  const result = projectMaterialBookInspection(rows), page = result.shapes.coberturaPagina
  assert.equal(page.registrosCompletos, 100)
  assert.equal(page.registrosIncompletos, 0)
  assert.equal(result.shapes.completo, true)
  assert.equal(page.consumido.entries, 200)
  for (const index of [0, ...Array.from({ length: 14 }, (_, index) => index + 86)]) {
    const shape = result.shapes.filas[index]
    assert.equal(shape.completo, true)
    assert.equal(shape.cobertura.hojasEscalaresNoMaterialOmitidas, 320)
    assert.equal(shape.cobertura.consumido.keys, 321)
    assert.equal(shape.cobertura.consumido.nodes, 322)
    assert.equal(shape.catalogo.length, 2)
    assert.ok(has(shape.catalogo, ['iva'], 'STRING'))
    assert.equal(shape.planos.precio_costo, 'ABSENT')
    assert.equal(result.material[index].lineasDevueltas, 0)
    assert.equal(result.material[index].conciliacion.base.sumaLineas, null)
  }
  assert.equal(JSON.stringify(result.shapes).includes('VALOR_NO_PUBLICAR'), false)
  assert.equal(JSON.stringify(result.shapes).includes('IVA_CABECERA_NO_LINEA'), false)
  assert.equal(JSON.stringify(result.shapes).includes(hashKey('cabecera_319')), false)
  notDefinitive(result)
})

test('quince registros conservan 256 entradas cada uno sin agotar la página; página vacía informa cero', () => {
  const headers = Object.fromEntries(Array.from({ length: ISP_MATERIAL_SHAPE_LIMITS.maxEntriesPerRow - 1 },
    (_, index) => [`wrapper_${index}`, {}]))
  const result = projectMaterialBookInspection(Array.from({ length: 15 }, () => ({ ...headers })))
  assert.equal(result.shapes.completo, true)
  assert.equal(result.shapes.coberturaPagina.registrosCompletos, 15)
  assert.equal(result.shapes.coberturaPagina.consumido.entries, 15 * 256)
  assert.ok(result.shapes.filas.every(shape => shape.catalogo.length === 256 && shape.completo))
  assert.deepEqual(result.shapes.coberturaPagina.motivosIncompleto, [])
  const empty = projectMaterialBookInspection([]).shapes
  assert.equal(empty.completo, true)
  assert.equal(empty.coberturaPagina.registros, 0)
  assert.equal(empty.coberturaPagina.registrosCompletos, 0)
  assert.equal(empty.coberturaPagina.registrosIncompletos, 0)
  assert.deepEqual(empty.coberturaPagina.consumido, { nodes: 0, keys: 0, entries: 0 })
  notDefinitive(result)
})

test('hojas omitidas siguen consumiendo claves y visitas; wrapper tardío conserva rutas y los siete campos', () => {
  const headers = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`cabecera_${index}`, null]))
  const shape = rowShape({ ...headers, wrapper: { otro: [line()] } })
  assert.equal(shape.completo, true)
  assert.equal(shape.cobertura.hojasEscalaresNoMaterialOmitidas, 300)
  assert.ok(shape.cobertura.consumido.keys > 300)
  for (const field of ISP_MATERIAL_FIELDS) {
    assert.ok(has(shape.catalogo, [hashKey('wrapper'), hashKey('otro'), '[]', field], field === 'cantidad' ? 'NUMBER' : 'STRING'))
  }
  const wide = rowShape(Object.fromEntries(Array.from({ length: 513 }, (_, index) => [`cabecera_${index}`, null])))
  assert.equal(wide.completo, false)
  assert.ok(wide.motivosIncompleto.includes('KEY_BUDGET'))
  assert.equal(wide.catalogo.length, 1)
  assert.equal(wide.cobertura.consumido.keys, 512)
})

test('una primera fila patológica no oculta precio_costo en la última; siete null planos no son una línea', () => {
  const rows = [{ otro: Array.from({ length: 100_000 }, () => null) },
    ...Array.from({ length: 98 }, () => ({})), { otro: [{ precio_costo: null }] }]
  const result = projectMaterialBookInspection(rows)
  assert.equal(result.shapes.filas[0].completo, false)
  assert.ok(result.shapes.filas[0].motivosIncompleto.includes('PAGE_NODE_RESERVATION'))
  assert.equal(result.shapes.filas[99].completo, true)
  assert.ok(has(result.shapes.filas[99].catalogo, [hashKey('otro'), '[]', 'precio_costo'], 'NULL'))
  const flat = projectMaterialBookInspection([Object.fromEntries(ISP_MATERIAL_FIELDS.map(field => [field, null]))])
  assert.ok(ISP_MATERIAL_FIELDS.every(field => flat.shapes.filas[0].planos[field] === 'NULL'))
  assert.equal(flat.material[0].lineasDevueltas, 0)
  assert.equal(flat.material[0].conciliacion.base.sumaLineas, null)
  assert.equal(flat.material[0].conciliacion.total.sumaLineas, null)
  notDefinitive(flat)
})

test('ciclos/accesores/no JSON se marcan incompletos, nunca ejecutan valores ni se serializan', () => {
  const loop: Record<string, unknown> = {}; loop.data = loop
  const cycle = inspectMaterialShape(loop)
  assert.ok(cycle.motivosIncompleto.includes('CYCLE'))
  assert.equal(cycle.completo, false)
  for (const value of [undefined, NaN, Infinity, BigInt(3), () => 'NO_PUBLICAR', Symbol('NO_PUBLICAR'), new Date('2026-01-01')]) {
    const shape = inspectMaterialShape({ iva: value })
    assert.ok(has(shape.catalogo, ['iva'], 'NON_JSON'))
    assert.equal(shape.completo, false)
    assert.equal(JSON.stringify(shape).includes('NO_PUBLICAR'), false)
  }
})

test('compatibilidad: sólo extensión shapes; mismos HEADER, ocho contenedores, estados y conciliación', () => {
  const input = { factura: 'SYNTH26/1', base_imponible: '100.00', total: '121.00', iva_operacion: '21.00', detalle: [line()] }
  const before = JSON.stringify(input), result = projectMaterialBookInspection([input])
  assert.deepEqual(Object.keys(result).sort(), ['registros', 'campos', 'estructuras', 'material', 'shapes'].sort())
  assert.deepEqual(result.registros, [{ factura: 'SYNTH26/1', base_imponible: '100.00', iva_operacion: '21.00', total: '121.00' }])
  assert.deepEqual(result.campos, ['factura', 'base_imponible', 'iva_operacion', 'total', 'detalle'])
  assert.deepEqual(result.estructuras, [{ index: 0, fields: [{ campo: 'detalle', estado: 'value' }] }])
  assert.deepEqual(Object.keys(result.shapes.filas[0].contenedores), ['detalle', 'detalles', 'detalles_pedido', 'lineas', 'items', 'articulos', 'productos', 'servicios'])
  const material = result.material[0]
  assert.equal(material.estadoDetalle, 'value')
  assert.equal(material.lineasDevueltas, 1)
  assert.equal(material.conciliacion.base.estado, 'MATCH')
  assert.equal(material.conciliacion.total.estado, 'MATCH')
  assert.equal(material.conciliacion.ivaImplicito.estado, 'MATCH')
  assert.equal(material.conciliacion.multiplicadoPorCantidad, false)
  assert.equal(material.conciliacion.semanticaPrecioCosto, 'NO_ACREDITADA_UNITARIO_O_LINEA')
  assert.equal(material.lineas[0].campos.precio_costo.value, '30.00')
  assert.equal(JSON.stringify(result.shapes).includes('Producto sintético'), false)
  assert.equal(JSON.stringify(result.shapes).includes('100.00'), false)
  assert.equal(JSON.stringify(input), before)
  assert.throws(() => projectMaterialBookInspection(Array.from({ length: 101 }, () => ({}))), /MATERIAL_PAGE_TOO_LARGE/)
  assert.throws(() => projectMaterialBookInspection([{ detalle: Array.from({ length: 10001 }, line) }]), /MATERIAL_DETAILS_TOO_LARGE/)
})

test('shape no reconocido o STRING/NULL no afirma ausencia upstream aunque el catálogo termine', () => {
  for (const row of [{}, { otro: 'SERIALIZACION_NO_ACREDITADA' }, { otro: null }, { otro: [] }, { otro: {} }, { cantidad: [1, 2] }]) {
    const result = projectMaterialBookInspection([row])
    assert.equal(result.material[0].estadoDetalle, 'ABSENT')
    assert.equal(result.shapes.filas[0].estado, 'COMPLETE_TYPES_ONLY')
    assert.equal(result.material[0].lineasRecibidas, null)
    assert.equal(result.material[0].conciliacion.base.estado, 'INCOMPLETE_LINES')
    notDefinitive(result)
  }
})
