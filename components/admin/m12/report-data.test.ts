import assert from 'node:assert/strict'
import test from 'node:test'
import type { M12Block, M12BlockData, M12Header } from '@/lib/m12/types'
import { blockAllowed, filterInternalEvents, parseBlock, parseHeader } from './contract'
import { buildCustomerReport, requiredReportBlocks, type CustomerReportBlocks } from './report-data'
import { mergeCustomerTimeline, relatedCustomerEvents } from './timeline'

const header: M12Header = {
  id: 'cliente/1', nombre: 'Empresa propia', codigo: 'C1', nif: 'B123', activo: true, empresaId: 'CRM_PRIVATE_ID', clienteIds: [999], actualizado: '2026-12-25T00:00:00Z',
  permissions: { clientes: true, contactos: true, crm: true, finanzas: true, margen: true, exportar: true, notas: true, correos: true },
}
const event = { id: 'event1', fecha: '2026-12-24', tipo: 'NOTA', titulo: 'PRIVATE_NOTE', texto: 'PRIVATE_CONTENT', autor: 'THIRD_PARTY_AUTHOR', fuente: 'CRM' }
const fixtures: M12BlockData = {
  datos: { campos: [['Nombre', 'Empresa propia'], ['Dirección', 'Calle de la empresa'], ['Notas internas', 'PRIVATE_NOTE'], ['Margen', 'PRIVATE_MARGIN'], ['Coste', 'PRIVATE_COST'], ['Responsable tercero', 'THIRD_PARTY_PERSON']], contactos: [{ id: 'contact1', nombre: 'THIRD_PARTY_PERSON', email: 'THIRD_PARTY_EMAIL', telefono: null, papel: null }] },
  contratos: { completa: true, contratos: [{ id: 'PRIVATE_CONTRACT_ID', codigo: 'CON1', servicio: 'Fibra', estado: 'Activo', cantidad: null, precioUnitario: null, venta: 25, periodicidad: 'Mensual', alta: '2026-01-01', fin: null, fuente: 'ISP Gestión', actualizado: null }] },
  facturas: { completa: true, facturas: [{ id: 'PRIVATE_INVOICE_ID', numero: 'F1', fecha: '2026-12-01', vencimiento: null, total: 25, pendiente: null, estado: 'Emitida', fuente: 'ISP Gestión' }], deuda: { total: null, completa: true, criterio: 'Según vencimiento', tramos: [] } },
  margen: { mes: '2026-12', servicios: [{ contrato: 'CON1', servicio: 'Fibra', venta: 25, coste: 9, costeEstimado: null, margen: 16, porcentaje: 64 }], total: null },
  renovaciones: { renovaciones: [{ contrato: 'CON1', servicio: 'Fibra', fecha: '2027-01-01', tipo: 'Renovación' }], periodos: [{ mes: '2026-10', estado: 'REVISAR', descripcion: 'PRIVATE_GAP_DESCRIPTION' }], aviso: 'Revisar con la fuente' },
  actividad: { completa: true, notas: [event], eventos: [event], actuaciones: [{ ...event, id: 'event2', tipo: 'LLAMADA', titulo: 'PRIVATE_ACTIVITY' }] },
  correos: { visible: true, eventos: [{ ...event, id: 'mail', tipo: 'CORREO', titulo: 'PRIVATE_OUTLOOK', fuente: 'Outlook' }] },
}
function blocks(): CustomerReportBlocks {
  const result: CustomerReportBlocks = {}
  for (const [block, data] of Object.entries(fixtures)) Object.assign(result, { [block]: { bloque: block, datos: structuredClone(data), actualizado: '2026-12-25T00:00:00Z' } })
  return result
}
function withPermissions(patch: Partial<M12Header['permissions']>): M12Header {
  return { ...header, permissions: { ...header.permissions, ...patch } }
}

test('principal valida el envelope, la cabecera directa y rechaza otro id', () => {
  assert.equal(parseHeader({ bloque: 'principal', datos: header }, header.id).nombre, header.nombre)
  assert.equal(parseHeader(header, header.id).nombre, header.nombre)
  assert.throws(() => parseHeader(header, 'otro'))
  assert.throws(() => parseHeader({ ...header, permissions: {} }, header.id))
})
test('puertas por bloque coinciden con el backend, sin elevar permisos', () => {
  const noClients = withPermissions({ clientes: false })
  for (const block of ['contratos', 'renovaciones', 'facturas', 'margen'] as M12Block[]) assert.equal(blockAllowed(noClients, block), false)
  assert.equal(blockAllowed(withPermissions({ crm: false }), 'actividad'), false)
  assert.equal(blockAllowed(withPermissions({ crm: false }), 'correos'), false)
  assert.equal(blockAllowed(withPermissions({ contactos: false }), 'correos'), false)
  assert.equal(blockAllowed(withPermissions({ correos: false }), 'correos'), false)
  assert.equal(blockAllowed(withPermissions({ clientes: false, crm: false }), 'datos'), false)
})
test('informe incompleto no entrega payload M11 ni se presenta exportable', () => {
  const result = buildCustomerReport(header, {}, 'interna')
  assert.equal(result.completo, false)
  assert.equal(result.puedeExportar, false)
  assert.equal(result.data, null)
  assert.deepEqual(result.faltan, requiredReportBlocks(header, 'interna'))
  assert.match(result.avisos.join(' '), /incompleto/)
})
test('cliente no contiene notas, margen, costes, contactos, cronología, Outlook ni metadatos internos', () => {
  const result = buildCustomerReport(header, blocks(), 'cliente')
  assert.equal(result.completo, true)
  assert.equal(result.puedeExportar, true)
  const serialized = JSON.stringify(result)
  for (const secret of ['PRIVATE_NOTE', 'PRIVATE_CONTENT', 'PRIVATE_MARGIN', 'PRIVATE_COST', 'THIRD_PARTY_', 'PRIVATE_ACTIVITY', 'PRIVATE_OUTLOOK', 'CRM_PRIVATE_ID', 'PRIVATE_CONTRACT_ID', 'PRIVATE_INVOICE_ID', 'PRIVATE_GAP_DESCRIPTION']) assert.equal(serialized.includes(secret), false, secret)
  assert.equal('permissions' in result.cabecera, false)
  assert.deepEqual(result.bloques.datos?.campos, [['Nombre', 'Empresa propia'], ['Dirección', 'Calle de la empresa']])
  assert.equal(result.data?.kind, 'client-file')
  assert.equal(result.data?.sections.every(section => section.sensitivity === 'public'), true)
  assert.equal(result.data?.tables.every(table => table.columns.every(column => column.sensitivity === 'public')), true)
})
test('versiones independientes: cliente no necesita cargar los bloques internos', () => {
  const loaded = blocks()
  delete loaded.margen; delete loaded.actividad; delete loaded.correos
  assert.equal(buildCustomerReport(header, loaded, 'cliente').completo, true)
  assert.equal(buildCustomerReport(header, loaded, 'interna').completo, false)
})
test('null se conserva como sin dato, nunca se convierte en cero', () => {
  const result = buildCustomerReport(header, blocks(), 'cliente')
  assert.equal(result.bloques.contratos?.contratos[0].cantidad, null)
  assert.equal(result.bloques.contratos?.contratos[0].precioUnitario, null)
  assert.equal(result.bloques.facturas?.facturas[0].pendiente, null)
  assert.equal(result.bloques.facturas?.deuda.total, null)
})
test('un contrato/listado/deuda parcial bloquea el informe completo', () => {
  const loaded = blocks()
  loaded.facturas!.datos.deuda.completa = false
  const result = buildCustomerReport(header, loaded, 'cliente')
  assert.equal(result.completo, false)
  assert.equal(result.data, null)
  assert.deepEqual(result.parciales, ['facturas'])
  assert.match(result.avisos.join(' '), /parciales/)
})
test('ignora bloques no autorizados incluso si el llamador conserva respuestas antiguas', () => {
  const reduced = withPermissions({ notas: false, margen: false, correos: false, contactos: false })
  const result = buildCustomerReport(reduced, blocks(), 'interna')
  assert.equal(result.completo, true)
  assert.equal(result.bloques.margen, undefined)
  assert.equal(result.bloques.correos, undefined)
  assert.deepEqual(result.bloques.datos?.contactos, [])
  assert.deepEqual(result.bloques.actividad?.notas, [])
  assert.deepEqual(result.bloques.actividad?.eventos, [])
})
test('Outlook visible false nunca proyecta eventos aunque el servidor los devuelva', () => {
  const loaded = blocks()
  loaded.correos!.datos.visible = false
  const result = buildCustomerReport(header, loaded, 'interna')
  assert.equal(result.completo, true)
  assert.equal(result.bloques.correos, undefined)
  assert.equal(JSON.stringify(result.data).includes('PRIVATE_OUTLOOK'), false)
})
test('nota duplicada en timeline no elude permisos de notas', () => {
  const filtered = filterInternalEvents(withPermissions({ notas: false }), fixtures.actividad)
  assert.deepEqual(filtered.notas, [])
  assert.deepEqual(filtered.eventos, [])
  assert.equal(filtered.actuaciones.length, 1)
})
test('M11 marca cada dato sensible interno y no trunca listas cargadas', () => {
  const loaded = blocks()
  loaded.actividad!.datos.notas = Array.from({ length: 160 }, (_, i) => ({ ...event, id: `note-${i}` }))
  const result = buildCustomerReport(header, loaded, 'interna')
  assert.equal(result.data?.sections.find(section => section.title === 'Notas internas')?.text.length, 160)
  for (const section of result.data!.sections) if (JSON.stringify(section).includes('PRIVATE_') || JSON.stringify(section).includes('THIRD_PARTY_')) assert.equal(section.sensitivity, 'internal')
  for (const table of result.data!.tables) if (/Margen|Contactos/.test(table.title)) assert.equal(table.columns.every(column => column.sensitivity === 'internal'), true)
  assert.equal(result.data?.allowClientVersion, true)
})
test('respuesta malformed/correspondiente a otro bloque se trata como faltante', () => {
  const loaded = blocks()
  Object.assign(loaded, { contratos: { bloque: 'facturas', datos: fixtures.contratos, actualizado: '2026-12-25' } })
  const result = buildCustomerReport(header, loaded, 'cliente')
  assert.equal(result.data, null)
  assert.deepEqual(result.faltan, ['contratos'])
  assert.throws(() => parseBlock('facturas', { bloque: 'facturas', datos: {}, actualizado: '' }))
})
test('sin permiso de exportación no hay payload aunque todos los bloques estén cargados', () => {
  const result = buildCustomerReport(withPermissions({ exportar: false }), blocks(), 'interna')
  assert.equal(result.completo, true)
  assert.equal(result.puedeExportar, false)
  assert.equal(result.data, null)
})
test('builder es puro y no muta ni comparte arrays con la entrada', () => {
  const loaded = blocks(), original = JSON.stringify(loaded)
  const result = buildCustomerReport(header, loaded, 'cliente')
  result.bloques.contratos!.contratos[0].codigo = 'CHANGED'
  result.bloques.datos!.campos[0][1] = 'CHANGED'
  assert.equal(JSON.stringify(loaded), original)
  assert.equal(result.avisos.some(message => /no acreditan impago/.test(message)), true)
})

for (const block of ['datos', 'renovaciones'] as const) {
  test(`${block} completa:false bloquea exportación y conserva sólo un aviso seguro cliente`, () => {
    const loaded = blocks()
    loaded[block]!.datos.completa = false
    loaded[block]!.datos.aviso = 'PRIVATE_SOURCE_WARNING'
    const result = buildCustomerReport(header, loaded, 'cliente')
    assert.equal(result.completo, false)
    assert.equal(result.puedeExportar, false)
    assert.equal(result.data, null)
    assert.deepEqual(result.parciales, [block])
    assert.equal(result.bloques[block]?.completa, false)
    assert.match(result.bloques[block]?.aviso ?? '', /parciales/)
    assert.equal(JSON.stringify(result).includes('PRIVATE_SOURCE_WARNING'), false)
  })
}
test('el aviso de texto no decide cobertura; completa opcional conserva fixtures anteriores', () => {
  const loaded = blocks()
  loaded.datos!.datos.aviso = 'Carga parcial según un texto no estructurado'
  loaded.renovaciones!.datos.aviso = 'Recortado según texto no estructurado'
  assert.equal(buildCustomerReport(header, loaded, 'cliente').completo, true)
})

test('timeline sólo deriva eventos de bloques ya cargados y autorizados, sin margen', () => {
  const loaded = blocks()
  loaded.contratos!.datos.contratos[0].actualizado = '2026-12-22'
  const related = relatedCustomerEvents(header, loaded)
  assert.deepEqual(related.map(entry => entry.tipo), ['FACTURA', 'CONTRATO'])
  assert.deepEqual(relatedCustomerEvents(withPermissions({ clientes: false }), loaded), [])
  assert.equal(relatedCustomerEvents(withPermissions({ finanzas: false }), loaded).some(entry => entry.tipo === 'FACTURA'), false)
  assert.deepEqual(relatedCustomerEvents(header, {}), [])
  const merged = mergeCustomerTimeline([event], related, [event])
  assert.equal(merged.length, 3)
  assert.equal(merged[0].id, event.id)
})
