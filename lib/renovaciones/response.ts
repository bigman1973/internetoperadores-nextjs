import { z } from 'zod'
import { fechaValida, diasEntre, ventana } from './core'
import type { RenovacionesDTO } from './core'
const fecha = z.string().refine(v => fechaValida(v) !== null)
const dinero = z.number().finite().safe().int().nullable()
const periodicidad = z.enum(['MENSUAL','TRIMESTRAL','SEMESTRAL','ANUAL','OTRA','SIN_DATO'])
const servicio = z.object({ id:z.string(), contrato:z.string().nullable(), cliente:z.string(), clienteClave:z.string().nullable(), nif:z.string().nullable(), producto:z.string(), cantidad:z.number().finite().positive().nullable(), proveedor:z.string().nullable(), inicio:fecha.nullable(), fin:fecha.nullable(), renovacionProveedor:fecha.nullable(), periodicidadOrigen:periodicidad, periodicidad, cambioDesde:fecha.nullable(), ventaCentimos:dinero, costeCentimos:dinero, importePrevistoCentimos:dinero, primeraFactura:fecha.nullable(), fuente:z.string(), notas:z.array(z.string()), calendarioConfirmado:z.boolean().optional(), componentes:z.array(z.object({ nombre:z.string(), contrato:z.string().nullable(), cantidad:z.number().finite().positive(), precioMensualCentimos:dinero, importeCentimos:dinero })).optional() })
const aviso = z.object({ id:z.string(), servicioId:z.string(), cliente:z.string(), producto:z.string(), contrato:z.string().nullable(), tipo:z.enum(['FACTURA','RENOVACION']), fecha, periodoInicio:fecha.nullable(), periodoFin:fecha.nullable(), dias:z.number().int(), ventana:z.enum(['VENCIDO','30_DIAS','60_DIAS','MAS_ADELANTE']), estado:z.enum(['SIN_FACTURAR','REVISAR','PENDIENTE','FACTURADO']), importeCentimos:dinero, facturas:z.array(z.object({ id:z.string(), numero:z.string(), origen:z.string() })), mensaje:z.string() })
const generado = z.string().datetime({ offset: true }).refine(v => fechaValida(v.slice(0, 10)) !== null)
const schema = z.object({ version:z.literal('M5_V1'), fecha, generado, servicios:z.array(servicio), avisos:z.array(aviso), cobertura:z.object({ completa:z.boolean(), fuentes:z.array(z.string()), notas:z.array(z.string()) }), soloLectura:z.literal(true) })
export function parseRenovaciones(raw: unknown): RenovacionesDTO | null {
  const p = schema.safeParse(raw)
  if (!p.success) return null
  const dto = p.data
  const ids = new Set(dto.servicios.map(s => s.id)), avisos = new Set(dto.avisos.map(a => a.id))
  if (ids.size !== dto.servicios.length || avisos.size !== dto.avisos.length || !Number.isFinite(Date.parse(dto.generado))) return null
  if (dto.avisos.some(a => !ids.has(a.servicioId) || a.dias !== diasEntre(dto.fecha, a.fecha) || a.ventana !== ventana(a.dias) || (a.periodoInicio && a.periodoFin && a.periodoInicio > a.periodoFin) || (!dto.cobertura.completa && ['FACTURADO', 'SIN_FACTURAR'].includes(a.estado)))) return null
  return dto as RenovacionesDTO
}
