import { actuacionesPrivateDataAllowed } from './draxton-actuaciones-privacy'

export const actualizacionesPrivateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
}

/** Only the live canonical primary role qualifies, never secondary roles/claims. */
export function actualizacionesPrivateDataAllowed(
  principal: { activo?: boolean; rol?: string } | null | undefined,
  impersonating = false,
): boolean {
  return !impersonating && actuacionesPrivateDataAllowed(principal)
}

function pickFields(row: object, fields: readonly string[]): Record<string, unknown> {
  const source = row as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(source, field)) result[field] = source[field]
  }
  return result
}

const EXECUTION_FIELDS = [
  'id', 'planificacionId', 'fecha', 'tecnicoId', 'tecnicoNombre', 'nivelTecnico',
  'horasDedicadas', 'tipo', 'plantasAfectadas', 'descripcion', 'totalImputado',
  'pendienteImputar', 'createdAt', 'updatedAt',
] as const
const IMPUTATION_FIELDS = ['id', 'ejecucionId', 'contratoId', 'horas', 'notas', 'createdAt'] as const
const PLAN_FIELDS = [
  'id', 'titulo', 'descripcion', 'prioridad', 'estado', 'fechaPropuesta',
  'servidoresAfectados', 'plantasAfectadas', 'solicitadoPor', 'tecnicoAsignado',
  'notas', 'createdAt', 'updatedAt',
] as const
const RATE_FIELDS = [
  'id', 'concepto', 'factorConversion', 'precioFacturacion', 'fechaDesde',
  'fechaHasta', 'notas', 'createdAt', 'vigente',
] as const

/** Reviewed fields only, including each nested relation; costs are omitted, not zeroed. */
export function projectActualizacionEjecucion(row: object, canSeeCosts = false): Record<string, unknown> {
  const source = row as Record<string, unknown>
  const result = pickFields(row, EXECUTION_FIELDS)
  if (canSeeCosts) Object.assign(result, pickFields(row, ['costeHora', 'costeTotal']))
  if (Array.isArray(source.imputaciones)) {
    result.imputaciones = source.imputaciones.map(imputacion => pickFields(imputacion, IMPUTATION_FIELDS))
  }
  if (Object.prototype.hasOwnProperty.call(source, 'planificacion')) {
    result.planificacion = source.planificacion === null ? null : pickFields(source.planificacion as object, ['titulo'])
  }
  return result
}

export function projectActualizacionPlanificacion(row: object, canSeeCosts = false): Record<string, unknown> {
  const source = row as Record<string, unknown>
  const result = pickFields(row, PLAN_FIELDS)
  if (Array.isArray(source.ejecuciones)) {
    result.ejecuciones = source.ejecuciones.map(ejecucion => projectActualizacionEjecucion(ejecucion, canSeeCosts))
  }
  return result
}

export function projectActualizacionTarifa(row: object, canSeeCosts = false): Record<string, unknown> {
  const result = pickFields(row, RATE_FIELDS)
  if (canSeeCosts) Object.assign(result, pickFields(row, ['costeHora']))
  return result
}
