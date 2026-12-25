import type { M12Block, M12BlockData, M12Header, M12Response } from '@/lib/m12/types'
import { BLOCK_LABELS, BLOCK_ORDER, blockAllowed, filterInternalEvents, parseBlock } from './contract'
import { createPanelReport, type CustomerPanelReportData } from './panel-data'

export type { CustomerPanelReportData } from './panel-data'

/** Sólo responses exitosas del cliente y de la identidad efectiva actuales. */
export type CustomerReportBlocks = { [K in M12Block]?: M12Response<K> }
export type CustomerReportVersion = 'interna' | 'cliente'
export type ClientReportData = {
  datos?: { campos: [string, string | null][]; completa?: boolean; aviso?: string }
  contratos?: { contratos: Pick<M12BlockData['contratos']['contratos'][number], 'codigo' | 'servicio' | 'estado' | 'cantidad' | 'precioUnitario' | 'venta' | 'periodicidad' | 'alta' | 'fin'>[]; completa: boolean }
  facturas?: { facturas: Pick<M12BlockData['facturas']['facturas'][number], 'numero' | 'fecha' | 'vencimiento' | 'total' | 'pendiente' | 'estado'>[]; deuda: M12BlockData['facturas']['deuda']; completa: boolean }
  renovaciones?: { renovaciones: M12BlockData['renovaciones']['renovaciones']; periodos: Pick<M12BlockData['renovaciones']['periodos'][number], 'mes' | 'estado'>[]; completa?: boolean; aviso?: string }
}
export type InternalReportData = Partial<M12BlockData>
export type CustomerReport<V extends CustomerReportVersion = CustomerReportVersion> = {
  version: V
  completo: boolean
  puedeExportar: boolean
  faltan: M12Block[]
  parciales: M12Block[]
  avisos: string[]
  cabecera: Pick<M12Header, 'nombre' | 'codigo' | 'nif' | 'activo' | 'actualizado'>
  bloques: V extends 'cliente' ? ClientReportData : InternalReportData
  actualizadoPorBloque: Partial<Record<M12Block, string>>
  /** M11: nunca se entrega un payload parcial como informe exportable. */
  data: CustomerPanelReportData | null
}

const CLIENT_BLOCKS = new Set<M12Block>(['datos', 'contratos', 'facturas', 'renovaciones'])
// Nada de campos descriptivos libres, notas, contactos/personas, identificadores
// de terceros, metadatos o campos financieros internos en la versión cliente.
const CLIENT_FIELDS = new Set([
  'nombre', 'razon social', 'nombre comercial', 'codigo', 'codigo cliente', 'nif', 'cif', 'nif/cif',
  'direccion', 'direccion fiscal', 'domicilio', 'domicilio fiscal', 'codigo postal', 'cp',
  'localidad', 'municipio', 'provincia', 'pais', 'telefono', 'telefono empresa', 'email',
  'email empresa', 'correo electronico', 'web', 'sitio web', 'estado',
])
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

export function requiredReportBlocks(header: M12Header, version: CustomerReportVersion): M12Block[] {
  return BLOCK_ORDER.filter(block => blockAllowed(header, block) && (version === 'interna' || CLIENT_BLOCKS.has(block)))
}

function partial(block: M12Block, data: M12BlockData[M12Block]): boolean {
  if (block === 'datos') return (data as M12BlockData['datos']).completa === false
  if (block === 'renovaciones') return (data as M12BlockData['renovaciones']).completa === false
  if (block === 'contratos') return !(data as M12BlockData['contratos']).completa
  if (block === 'facturas') {
    const invoices = data as M12BlockData['facturas']
    return !invoices.completa || !invoices.deuda.completa
  }
  if (block === 'actividad') return !(data as M12BlockData['actividad']).completa
  return false
}

export function buildCustomerReport(header: M12Header, blocks: CustomerReportBlocks, version: 'cliente'): CustomerReport<'cliente'>
export function buildCustomerReport(header: M12Header, blocks: CustomerReportBlocks, version: 'interna'): CustomerReport<'interna'>
export function buildCustomerReport(header: M12Header, blocks: CustomerReportBlocks, version: CustomerReportVersion): CustomerReport
export function buildCustomerReport(header: M12Header, blocks: CustomerReportBlocks, version: CustomerReportVersion): CustomerReport {
  const required = requiredReportBlocks(header, version)
  const faltan: M12Block[] = [], parciales: M12Block[] = []
  const verified: CustomerReportBlocks = {}
  const actualizadoPorBloque: Partial<Record<M12Block, string>> = {}
  for (const block of required) {
    if (!blocks[block]) { faltan.push(block); continue }
    try {
      const response = parseBlock(block, blocks[block])
      Object.assign(verified, { [block]: response })
      actualizadoPorBloque[block] = response.actualizado
      if (partial(block, response.datos)) parciales.push(block)
    } catch { faltan.push(block) }
  }

  const client: ClientReportData = {}
  const internal: InternalReportData = {}
  if (version === 'cliente') {
    if (verified.datos) client.datos = { completa: verified.datos.datos.completa, ...(verified.datos.datos.completa === false ? { aviso: 'Datos parciales: carga recortada por la fuente.' } : {}), campos: verified.datos.datos.campos.filter(([name]) => CLIENT_FIELDS.has(normalize(name))).map(([name, value]) => [name, value]) }
    if (verified.contratos) {
      const data = verified.contratos.datos
      client.contratos = { completa: data.completa, contratos: data.contratos.map(c => ({ codigo: c.codigo, servicio: c.servicio, estado: c.estado, cantidad: c.cantidad, precioUnitario: c.precioUnitario, venta: c.venta, periodicidad: c.periodicidad, alta: c.alta, fin: c.fin })) }
    }
    if (verified.facturas) {
      const data = verified.facturas.datos
      client.facturas = { completa: data.completa, facturas: data.facturas.map(f => ({ numero: f.numero, fecha: f.fecha, vencimiento: f.vencimiento, total: f.total, pendiente: f.pendiente, estado: f.estado })), deuda: { total: data.deuda.total, completa: data.deuda.completa, criterio: data.deuda.criterio, tramos: data.deuda.tramos.map(t => ({ etiqueta: t.etiqueta, importe: t.importe })) } }
    }
    if (verified.renovaciones) {
      const data = verified.renovaciones.datos
      client.renovaciones = { completa: data.completa, ...(data.completa === false ? { aviso: 'Renovaciones y periodos parciales: carga recortada por la fuente.' } : {}), renovaciones: data.renovaciones.map(r => ({ contrato: r.contrato, servicio: r.servicio, fecha: r.fecha, tipo: r.tipo })), periodos: data.periodos.map(p => ({ mes: p.mes, estado: p.estado })) }
    }
  } else {
    // parseBlock elimina claves desconocidas; cada bloque sigue su puerta propia.
    for (const block of required) {
      const response = verified[block]
      if (!response) continue
      if (block === 'datos') {
        const data = (response as M12Response<'datos'>).datos
        internal.datos = { ...data, contactos: header.permissions.contactos ? data.contactos : [] }
      } else if (block === 'actividad') {
        internal.actividad = filterInternalEvents(header, (response as M12Response<'actividad'>).datos)
      } else if (block === 'correos') {
        const data = (response as M12Response<'correos'>).datos
        // visible:false nunca exporta contenido Outlook, aunque se recibiera.
        if (data.visible) internal.correos = data
      } else Object.assign(internal, { [block]: response.datos })
    }
  }
  const completo = faltan.length === 0 && parciales.length === 0
  const avisos: string[] = []
  if (!header.permissions.exportar) avisos.push('No tienes permiso para exportar esta ficha.')
  if (faltan.length) avisos.push(`Informe incompleto. Faltan bloques autorizados: ${faltan.map(b => BLOCK_LABELS[b]).join(', ')}.`)
  if (parciales.length) avisos.push(`Informe incompleto. La fuente devuelve datos parciales: ${parciales.map(b => BLOCK_LABELS[b]).join(', ')}.`)
  if (verified.renovaciones?.datos.periodos.length) avisos.push('Los periodos señalados requieren revisión; no acreditan impago.')
  const publicProjection = version === 'cliente' ? client : buildCustomerReport(header, verified, 'cliente').bloques
  const data = header.permissions.exportar && completo
    ? createPanelReport(header, publicProjection, version === 'interna' ? internal : null)
    : null
  return {
    version, completo, puedeExportar: header.permissions.exportar && completo, faltan, parciales, avisos,
    cabecera: { nombre: header.nombre, codigo: header.codigo, nif: header.nif, activo: header.activo, actualizado: header.actualizado },
    bloques: version === 'cliente' ? client : internal, actualizadoPorBloque, data,
  }
}
