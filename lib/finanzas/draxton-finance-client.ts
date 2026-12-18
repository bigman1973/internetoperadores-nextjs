import type { DraxtonFinanceResult } from './draxton-finance-report'

export const DRAXTON_READ_ERROR = 'No se pudo comprobar Finanzas Draxton. No se muestran ceros como si fueran datos verificados.'
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const finite = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
const strings = (x: unknown) => Array.isArray(x) && x.every(v => typeof v === 'string')
const bucket = (x: unknown) => object(x) && ['facturas', 'base', 'total', 'cobrado', 'pendiente'].every(key => finite(x[key]))
/** Respuesta inválida o no autorizada nunca se convierte en un resumen vacío. */
export function isDraxtonFinanceResult(x: unknown, year: number): x is DraxtonFinanceResult {
  if (!object(x) || x.year !== year || x.criterio !== 'MISMO_INFORME_FACTURAS_COBRADAS' || !object(x.resumen) || !object(x.confirming)) return false
  const summary = x.resumen
  if (!['totalFacturas', 'totalBase', 'totalTotal', 'totalCobrado', 'totalPendiente', 'cobradas', 'pendientes', 'revision', 'devueltas'].every(key => finite(summary[key]))) return false
  if (!Array.isArray(x.porMes) || x.porMes.length !== 12 || !x.porMes.every((row, index) => bucket(row) && row.mes === `${year}-${String(index + 1).padStart(2, '0')}`)) return false
  if (!Array.isArray(x.porSociedad) || !x.porSociedad.every(row => bucket(row) && typeof row.nombre === 'string' && typeof row.codigo === 'string')) return false
  if (!Array.isArray(x.detalle) || x.detalle.length !== summary.totalFacturas || !x.detalle.every(row => object(row) && ['id', 'numero', 'fecha', 'sociedad', 'situacion', 'estadoFiscal'].every(key => typeof row[key] === 'string') && ['base', 'iva', 'total', 'cobrado', 'pendiente'].every(key => finite(row[key])) && (row.fechaCobro === null || typeof row.fechaCobro === 'string') && strings(row.origenes) && strings(row.liquidaciones) && strings(row.contractReferences) && typeof row.faltaLiquidacion === 'boolean' && Array.isArray(row.liquidacionReferencias) && row.liquidacionReferencias.every(ref => object(ref) && typeof ref.id === 'string' && typeof ref.confirmingId === 'string' && finite(ref.version)))) return false
  const confirming = x.confirming
  return confirming.cobertura === 'AVAILABLE' && ['facturas', 'nominal', 'faltan', 'composicionRepetida'].every(key => finite(confirming[key])) && (confirming.aviso === null || typeof confirming.aviso === 'string') && Array.isArray(confirming.porFechaLiquidacion) && confirming.porFechaLiquidacion.every(row => object(row) && typeof row.fechaLiquidacionISO === 'string' && finite(row.nominal) && finite(row.facturas))
}
export async function loadDraxtonFinance(year: number, signal: AbortSignal, read: typeof fetch = fetch): Promise<DraxtonFinanceResult> {
  const response = await read(`/api/admin/clientes/ggcc/draxton/finanzas?year=${year}`, { signal, cache: 'no-store', credentials: 'same-origin' })
  if (!response.ok) throw new Error(DRAXTON_READ_ERROR)
  const data: unknown = await response.json()
  if (!isDraxtonFinanceResult(data, year)) throw new Error(DRAXTON_READ_ERROR)
  return data
}
