import type { Prisma, PrismaClient } from '@prisma/client'
import { NextResponse, type NextRequest } from 'next/server'
import { authorizeDraxtonOperationalRequest, readDraxtonPageScope, draxtonScopeCapability, type DraxtonPageScope, type DraxtonOperationalAuthorization } from './draxton-page-server'
import { draxtonProductionEnvironment, DRAXTON_PRODUCTION_ORIGIN, draxtonOwnQueryAllowed, draxtonActingReadAllows } from './draxton-page-contract'
import { runDraxtonPerformanceRoot, withDraxtonPerformancePhase, withDraxtonPerformancePhaseSync } from './draxton-performance-telemetry'
export { draxtonOwnQueryAllowed } from './draxton-page-contract'

/** Only call this service after authorizeDraxtonOperationalRequest succeeds. */
export type DraxtonOperationalDatabase = PrismaClient | Prisma.TransactionClient
export type DraxtonOperationalKind = 'guardias' | 'actualizaciones' | 'personal' | 'organigrama'
export const draxtonOperationalHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }

export class DraxtonOperationalError extends Error {
  constructor(readonly status: 400 | 403 | 404) {
    super('Draxton operational request rejected')
    this.name = 'DraxtonOperationalError'
  }
}

/** Never serialize exception messages or database details. */
export function draxtonOperationalErrorResponse(error: unknown): NextResponse {
  const status = error instanceof DraxtonOperationalError ? error.status : 500
  const message = status === 400 ? 'Solicitud operacional no válida.'
    : status === 403 ? 'Operación no permitida.'
      : status === 404 ? 'Registro operacional no disponible.' : 'No se pudo completar la operación.'
  return NextResponse.json({ error: message }, { status, headers: draxtonOperationalHeaders })
}

export const guardiaConfigOperationalSelect = {
  id: true, contratoId: true, observaciones: true,
} as const satisfies Prisma.GuardiaConfigSelect

export const guardiaTecnicoOperationalSelect = {
  id: true, empleado: { select: { nombreCompleto: true } },
} as const satisfies Prisma.GuardiaTecnicoSelect

export const guardiaAsignacionOperationalSelect = {
  id: true, tecnicoId: true, semanaInicio: true, semanaFin: true, notas: true,
  tecnico: { select: guardiaTecnicoOperationalSelect },
} as const satisfies Prisma.GuardiaAsignacionSelect

export const guardiaIncidenciaOperationalSelect = {
  id: true, configId: true, asignacionId: true, fechaHora: true, resumen: true,
  descripcion: true, avisadoPor: true, departamento: true, zonaAfectada: true,
  urgencia: true, estado: true, tipoResolucion: true, fechaResolucion: true,
  detalleResolucion: true, escaladoInterno: true, escaladoCliente: true,
  detalleEscalado: true, categoria: true, planta: true, horaInicio: true, horaFin: true,
} as const satisfies Prisma.GuardiaIncidenciaSelect

export const actualizacionPlanOperationalSelect = {
  id: true, titulo: true, descripcion: true, prioridad: true, estado: true,
  fechaPropuesta: true, servidoresAfectados: true, plantasAfectadas: true,
  solicitadoPor: true, tecnicoAsignado: true, notas: true,
} as const satisfies Prisma.ActualizacionPlanificadaSelect

export const personalOperationalSelect = {
  id: true, contratoDraxtonId: true, empleadoId: true, porcentajeDedicacion: true,
  nivelTecnico: true, rol: true, funciones: true, fechaInicio: true, fechaFin: true,
  activo: true, notas: true,
  empleado: { select: { id: true, nombreCompleto: true, categoria: true, departamento: true, estado: true } },
  contratoDraxton: { select: { id: true, titulo: true, tipo: true } },
  tareas: { select: { id: true, personalContratoId: true, descripcion: true, completada: true, orden: true }, orderBy: { orden: 'asc' } },
} as const satisfies Prisma.PersonalContratoDraxtonSelect

export const organigramaOperationalSelect = {
  id: true, nombre: true, rol: true, tipoEntidad: true, empresa: true,
  ubicacion: true, departamento: true, esColaborador: true, especialidad: true,
  reportaAId: true, orden: true,
} as const satisfies Prisma.OrganigramaDraxtonSelect

type ConfigRow = Prisma.GuardiaConfigGetPayload<{ select: typeof guardiaConfigOperationalSelect }>
type TecnicoRow = Prisma.GuardiaTecnicoGetPayload<{ select: typeof guardiaTecnicoOperationalSelect }>
type AsignacionRow = Prisma.GuardiaAsignacionGetPayload<{ select: typeof guardiaAsignacionOperationalSelect }>
type IncidenciaRow = Prisma.GuardiaIncidenciaGetPayload<{ select: typeof guardiaIncidenciaOperationalSelect }>
type PlanRow = Prisma.ActualizacionPlanificadaGetPayload<{ select: typeof actualizacionPlanOperationalSelect }>
type PersonalRow = Prisma.PersonalContratoDraxtonGetPayload<{ select: typeof personalOperationalSelect }>
type OrganigramaRow = Prisma.OrganigramaDraxtonGetPayload<{ select: typeof organigramaOperationalSelect }>

export function projectGuardiaConfig(row: ConfigRow) {
  return { id: row.id, contratoId: row.contratoId, observaciones: row.observaciones }
}
export function projectGuardiaTecnico(row: TecnicoRow) {
  return { id: row.id, nombre: row.empleado.nombreCompleto }
}
export function projectGuardiaAsignacion(row: AsignacionRow) {
  return {
    id: row.id, tecnicoId: row.tecnicoId, semanaInicio: row.semanaInicio,
    semanaFin: row.semanaFin, notas: row.notas, tecnico: projectGuardiaTecnico(row.tecnico),
  }
}
export function projectGuardiaIncidencia(row: IncidenciaRow) {
  return {
    id: row.id, configId: row.configId, asignacionId: row.asignacionId,
    fechaHora: row.fechaHora, resumen: row.resumen, descripcion: row.descripcion,
    avisadoPor: row.avisadoPor, departamento: row.departamento, zonaAfectada: row.zonaAfectada,
    estado: row.estado, urgencia: row.urgencia, tipoResolucion: row.tipoResolucion,
    fechaResolucion: row.fechaResolucion, detalleResolucion: row.detalleResolucion,
    escaladoInterno: row.escaladoInterno, escaladoCliente: row.escaladoCliente,
    detalleEscalado: row.detalleEscalado, categoria: row.categoria, planta: row.planta,
    horaInicio: row.horaInicio, horaFin: row.horaFin,
  }
}
export function projectActualizacionPlan(row: PlanRow) {
  return {
    id: row.id, titulo: row.titulo, descripcion: row.descripcion, prioridad: row.prioridad,
    estado: row.estado, fechaPropuesta: row.fechaPropuesta, servidoresAfectados: row.servidoresAfectados,
    plantasAfectadas: row.plantasAfectadas, solicitadoPor: row.solicitadoPor,
    tecnicoAsignado: row.tecnicoAsignado, notas: row.notas,
  }
}
export function projectDraxtonPersonal(row: PersonalRow) {
  return {
    id: row.id, contratoDraxtonId: row.contratoDraxtonId,
    contrato: {
      id: row.contratoDraxton.id, titulo: row.contratoDraxton.titulo,
      tipo: row.contratoDraxton.tipo,
    },
    empleadoId: row.empleadoId,
    empleado: {
      id: row.empleado.id, nombreCompleto: row.empleado.nombreCompleto,
      categoria: row.empleado.categoria, departamento: row.empleado.departamento, estado: row.empleado.estado,
    },
    porcentajeDedicacion: row.porcentajeDedicacion, nivelTecnico: row.nivelTecnico,
    rol: row.rol, funciones: row.funciones, fechaInicio: row.fechaInicio,
    fechaFin: row.fechaFin, activo: row.activo, notas: row.notas,
    tareas: row.tareas.map(tarea => ({
      id: tarea.id, personalContratoId: tarea.personalContratoId,
      descripcion: tarea.descripcion, completada: tarea.completada, orden: tarea.orden,
    })),
  }
}
export function projectDraxtonOrganigrama(row: OrganigramaRow) {
  return {
    id: row.id, nombre: row.nombre, rol: row.rol, tipoEntidad: row.tipoEntidad,
    empresa: row.empresa, ubicacion: row.ubicacion, departamento: row.departamento,
    esColaborador: row.esColaborador, especialidad: row.especialidad,
    reportaAId: row.reportaAId, orden: row.orden,
  }
}

/** GuardiaConfig has no schema-level FK: verify the actual fixed contract too. */
async function existingGuardiaConfig(database: DraxtonOperationalDatabase, contractId?: string) {
  if (!contractId || !uuid(contractId)) throw new DraxtonOperationalError(403)
  const contrato = await database.contratoDraxton.findUnique({
    where: { id: contractId }, select: { id: true },
  })
  if (!contrato) return null
  return database.guardiaConfig.findUnique({
    where: { contratoId: contractId }, select: guardiaConfigOperationalSelect,
  })
}

export async function readDraxtonOperational(database: DraxtonOperationalDatabase, kind: DraxtonOperationalKind, contractId?: string) {
  switch (kind) {
    case 'guardias': {
      const config = await existingGuardiaConfig(database, contractId)
      if (!config) return { operational: true as const, config: null, tecnicos: [], asignaciones: [], incidencias: [] }
      const tecnicos = await database.guardiaTecnico.findMany({
        where: { configId: config.id }, select: guardiaTecnicoOperationalSelect, orderBy: { fechaAlta: 'asc' },
      })
      const asignaciones = await database.guardiaAsignacion.findMany({
        where: { configId: config.id, tecnico: { configId: config.id } },
        select: guardiaAsignacionOperationalSelect, orderBy: { semanaInicio: 'asc' },
      })
      const incidencias = await database.guardiaIncidencia.findMany({
        where: {
          configId: config.id,
          OR: [{ asignacionId: null }, { asignacion: { configId: config.id, tecnico: { configId: config.id } } }],
        },
        select: guardiaIncidenciaOperationalSelect, orderBy: { fechaHora: 'desc' },
      })
      return {
        operational: true as const, config: projectGuardiaConfig(config),
        tecnicos: tecnicos.map(projectGuardiaTecnico),
        asignaciones: asignaciones.map(projectGuardiaAsignacion), incidencias: incidencias.map(projectGuardiaIncidencia),
      }
    }
    case 'actualizaciones': {
      // These models belong exclusively to Draxton; neither has a contract FK.
      const planificaciones = await database.actualizacionPlanificada.findMany({
        select: actualizacionPlanOperationalSelect, orderBy: [{ fechaPropuesta: 'asc' }, { id: 'asc' }],
      })
      return { operational: true as const, planificaciones: planificaciones.map(projectActualizacionPlan) }
    }
    case 'personal': {
      const asignaciones = await database.personalContratoDraxton.findMany({
        select: personalOperationalSelect, orderBy: { createdAt: 'asc' },
      })
      return { operational: true as const, asignaciones: asignaciones.map(projectDraxtonPersonal) }
    }
    case 'organigrama': {
      const nodos = await database.organigramaDraxton.findMany({
        where: { activo: true }, select: organigramaOperationalSelect, orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
      })
      return { operational: true as const, nodos: nodos.map(projectDraxtonOrganigrama) }
    }
    default: throw new DraxtonOperationalError(400)
  }
}

type Validator = (value: unknown) => boolean
const uuid: Validator = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const nullable = (validator: Validator): Validator => value => value === null || validator(value)
const text: Validator = value => typeof value === 'string' && value.length <= 12000
const shortText: Validator = value => typeof value === 'string' && value.length <= 500
const requiredText: Validator = value => shortText(value) && (value as string).trim().length > 0
const requiredSummary: Validator = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000
const bool: Validator = value => typeof value === 'boolean'
const member = (values: readonly string[]): Validator => value => typeof value === 'string' && values.includes(value)
const time: Validator = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)

function validDate(value: unknown, timestampOnly = false): boolean {
  if (typeof value !== 'string') return false
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)
  if ((!dateOnly && !timestamp) || (timestampOnly && !timestamp)) return false
  // Check the calendar component independently, avoiding JS date normalization.
  const calendar = new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
  return Number.isFinite(calendar.getTime()) && calendar.toISOString().slice(0, 10) === value.slice(0, 10)
    && Number.isFinite(new Date(value).getTime())
}
const date: Validator = value => validDate(value)
const timestamp: Validator = value => validDate(value, true)
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)

function strictBody(body: unknown, action: string, required: readonly string[], fields: Record<string, Validator>): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(body))) throw new DraxtonOperationalError(400)
  const record = body as Record<string, unknown>
  if (!own(record, 'action') || record.action !== action
    || Object.keys(record).some(key => key !== 'action' && !own(fields, key))
    || required.some(key => !own(record, key))
    || Object.keys(record).some(key => key !== 'action' && !fields[key](record[key]))) throw new DraxtonOperationalError(400)
  return record
}
function actionOf(body: unknown): string {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !own(body, 'action')) throw new DraxtonOperationalError(400)
  const action = (body as Record<string, unknown>).action
  if (typeof action !== 'string') throw new DraxtonOperationalError(400)
  return action
}
function patchRequired(body: Record<string, unknown>, id: string) {
  if (!Object.keys(body).some(key => key !== 'action' && key !== id)) throw new DraxtonOperationalError(400)
}
function optionalDate(value: string | null | undefined): Date | null | undefined {
  return value === undefined ? undefined : value === null ? null : new Date(value)
}
function calendarDate(value: string): Date { return new Date(`${value.slice(0, 10)}T00:00:00.000Z`) }
function optionalCalendarDate(value: string | null | undefined): Date | null | undefined {
  return value === undefined ? undefined : value === null ? null : calendarDate(value)
}

interface IncidenciaMetadata {
  asignacionId?: string | null
  fechaHora?: string
  resumen?: string
  descripcion?: string | null
  avisadoPor?: string
  departamento?: string | null
  zonaAfectada?: string | null
  urgencia?: 'inmediata' | 'puede_esperar'
  estado?: 'abierta' | 'en_curso' | 'resuelta'
  categoria?: string | null
  planta?: string | null
  horaInicio?: string | null
  horaFin?: string | null
  tipoResolucion?: 'remoto' | 'desplazamiento' | null
  fechaResolucion?: string | null
  detalleResolucion?: string | null
  escaladoInterno?: boolean
  escaladoCliente?: boolean
  detalleEscalado?: string | null
}
type GuardiaCommand = { action: 'asignarSemana'; tecnicoId: string; semanaInicio: string; semanaFin: string; notas?: string | null }
  | ({ action: 'crearIncidencia'; fechaHora: string; resumen: string; avisadoPor: string } & IncidenciaMetadata)
  | ({ action: 'actualizarIncidencia'; incidenciaId: string } & IncidenciaMetadata)

const incidenciaFields: Record<string, Validator> = {
  asignacionId: nullable(uuid), fechaHora: timestamp, resumen: requiredSummary, descripcion: nullable(text),
  avisadoPor: requiredText, departamento: nullable(shortText), zonaAfectada: nullable(shortText),
  urgencia: member(['inmediata', 'puede_esperar']), estado: member(['abierta', 'en_curso', 'resuelta']),
  categoria: nullable(shortText), planta: nullable(shortText), horaInicio: nullable(time), horaFin: nullable(time),
  tipoResolucion: nullable(member(['remoto', 'desplazamiento'])), fechaResolucion: nullable(timestamp),
  detalleResolucion: nullable(text), escaladoInterno: bool, escaladoCliente: bool, detalleEscalado: nullable(text),
}

/** All keys/types/action/date checks run before even reading the config. */
export function validateDraxtonGuardiaMutation(body: unknown): GuardiaCommand {
  const action = actionOf(body)
  if (action === 'asignarSemana') {
    const record = strictBody(body, action, ['tecnicoId', 'semanaInicio', 'semanaFin'], {
      tecnicoId: uuid, semanaInicio: date, semanaFin: date, notas: nullable(text),
    })
    const start = calendarDate(record.semanaInicio as string)
    const end = calendarDate(record.semanaFin as string)
    if (start.getUTCDay() !== 1 || end.getUTCDay() !== 0 || end.getTime() - start.getTime() !== 6 * 86400000) throw new DraxtonOperationalError(400)
    return record as unknown as GuardiaCommand
  }
  if (action === 'crearIncidencia') {
    return strictBody(body, action, ['fechaHora', 'resumen', 'avisadoPor'], incidenciaFields) as unknown as GuardiaCommand
  }
  if (action === 'actualizarIncidencia') {
    const record = strictBody(body, action, ['incidenciaId'], { incidenciaId: uuid, ...incidenciaFields })
    patchRequired(record, 'incidenciaId')
    return record as unknown as GuardiaCommand
  }
  throw new DraxtonOperationalError(400)
}

interface PlanMetadata {
  titulo?: string
  descripcion?: string | null
  prioridad?: 'urgente' | 'alta' | 'normal' | 'baja'
  estado?: 'pendiente' | 'programada' | 'ejecutada' | 'cancelada'
  fechaPropuesta?: string | null
  servidoresAfectados?: string | null
  plantasAfectadas?: string | null
  solicitadoPor?: string | null
  tecnicoAsignado?: string | null
  notas?: string | null
}
type ActualizacionCommand = ({ action: 'crearPlanificacion'; titulo: string } & PlanMetadata)
  | ({ action: 'actualizarPlanificacion'; planificacionId: string } & PlanMetadata)
const planFields: Record<string, Validator> = {
  titulo: requiredText, descripcion: nullable(text), prioridad: member(['urgente', 'alta', 'normal', 'baja']),
  estado: member(['pendiente', 'programada', 'cancelada']), fechaPropuesta: nullable(date),
  servidoresAfectados: nullable(text), plantasAfectadas: nullable(shortText), solicitadoPor: nullable(shortText),
  tecnicoAsignado: nullable(uuid), notas: nullable(text),
}
export function validateDraxtonActualizacionMutation(body: unknown): ActualizacionCommand {
  const action = actionOf(body)
  if (action === 'crearPlanificacion') return strictBody(body, action, ['titulo'], planFields) as unknown as ActualizacionCommand
  if (action === 'actualizarPlanificacion') {
    const record = strictBody(body, action, ['planificacionId'], { planificacionId: uuid, ...planFields })
    patchRequired(record, 'planificacionId')
    return record as unknown as ActualizacionCommand
  }
  throw new DraxtonOperationalError(400)
}

function incidenceData(command: IncidenciaMetadata): Prisma.GuardiaIncidenciaUncheckedUpdateInput {
  return {
    asignacionId: command.asignacionId, fechaHora: optionalDate(command.fechaHora), resumen: command.resumen,
    descripcion: command.descripcion, avisadoPor: command.avisadoPor, departamento: command.departamento,
    zonaAfectada: command.zonaAfectada, urgencia: command.urgencia, estado: command.estado,
    categoria: command.categoria, planta: command.planta, horaInicio: command.horaInicio, horaFin: command.horaFin,
    tipoResolucion: command.tipoResolucion, fechaResolucion: optionalDate(command.fechaResolucion),
    detalleResolucion: command.detalleResolucion, escaladoInterno: command.escaladoInterno,
    escaladoCliente: command.escaladoCliente, detalleEscalado: command.detalleEscalado,
  }
}
function planData(command: PlanMetadata): Prisma.ActualizacionPlanificadaUpdateInput {
  return {
    titulo: command.titulo, descripcion: command.descripcion, prioridad: command.prioridad,
    estado: command.estado, fechaPropuesta: optionalCalendarDate(command.fechaPropuesta),
    servidoresAfectados: command.servidoresAfectados, plantasAfectadas: command.plantasAfectadas,
    solicitadoPor: command.solicitadoPor, tecnicoAsignado: command.tecnicoAsignado, notas: command.notas,
  }
}
async function requireDraxtonTechnician(database: DraxtonOperationalDatabase, id: string | null | undefined) {
  if (id === undefined || id === null) return
  const personal = await database.personalContratoDraxton.findFirst({
    where: { empleadoId: id, activo: true }, select: { empleadoId: true },
  })
  if (!personal) throw new DraxtonOperationalError(404)
}

export async function mutateDraxtonOperational(database: DraxtonOperationalDatabase, kind: 'guardias' | 'actualizaciones', body: unknown, contractId: string | undefined, revalidate: () => Promise<void>) {
  if (kind === 'guardias') {
    const command = validateDraxtonGuardiaMutation(body)
    await revalidate()
    const config = await existingGuardiaConfig(database, contractId)
    if (!config) throw new DraxtonOperationalError(404)
    if (command.action === 'asignarSemana') {
      const tecnico = await database.guardiaTecnico.findFirst({
        where: { id: command.tecnicoId, configId: config.id, activo: true }, select: { id: true },
      })
      if (!tecnico) throw new DraxtonOperationalError(404)
      // No tariff/snapshot reads; the nullable snapshot is omitted on create and preserved on update.
      await revalidate()
      const asignacion = await database.guardiaAsignacion.upsert({
        where: { configId_semanaInicio: { configId: config.id, semanaInicio: calendarDate(command.semanaInicio) } },
        create: {
          configId: config.id, tecnicoId: command.tecnicoId, semanaInicio: calendarDate(command.semanaInicio),
          semanaFin: calendarDate(command.semanaFin), notas: command.notas,
        },
        update: { tecnicoId: command.tecnicoId, semanaFin: calendarDate(command.semanaFin), notas: command.notas },
        select: guardiaAsignacionOperationalSelect,
      })
      return { operational: true as const, success: true as const, asignacion: projectGuardiaAsignacion(asignacion) }
    }
    if (command.action === 'actualizarIncidencia') {
      const incidencia = await database.guardiaIncidencia.findFirst({
        where: {
          id: command.incidenciaId, configId: config.id,
          OR: [{ asignacionId: null }, { asignacion: { configId: config.id, tecnico: { configId: config.id } } }],
        },
        select: { id: true },
      })
      if (!incidencia) throw new DraxtonOperationalError(404)
    }
    if (command.asignacionId !== undefined && command.asignacionId !== null) {
      const asignacion = await database.guardiaAsignacion.findFirst({
        where: { id: command.asignacionId, configId: config.id, tecnico: { configId: config.id } }, select: { id: true },
      })
      if (!asignacion) throw new DraxtonOperationalError(404)
    }
    if (command.action === 'crearIncidencia') {
      await revalidate()
      const incidencia = await database.guardiaIncidencia.create({
        data: {
          configId: config.id, asignacionId: command.asignacionId, fechaHora: new Date(command.fechaHora),
          resumen: command.resumen, descripcion: command.descripcion, avisadoPor: command.avisadoPor,
          departamento: command.departamento, zonaAfectada: command.zonaAfectada,
          urgencia: command.urgencia, estado: command.estado, categoria: command.categoria,
          planta: command.planta, horaInicio: command.horaInicio, horaFin: command.horaFin,
          tipoResolucion: command.tipoResolucion, fechaResolucion: optionalDate(command.fechaResolucion),
          detalleResolucion: command.detalleResolucion, escaladoInterno: command.escaladoInterno,
          escaladoCliente: command.escaladoCliente, detalleEscalado: command.detalleEscalado,
        },
        select: guardiaIncidenciaOperationalSelect,
      })
      return { operational: true as const, success: true as const, incidencia: projectGuardiaIncidencia(incidencia) }
    }
    await revalidate()
    const incidencia = await database.guardiaIncidencia.update({
      where: { id: command.incidenciaId, configId: config.id }, data: incidenceData(command),
      select: guardiaIncidenciaOperationalSelect,
    })
    return { operational: true as const, success: true as const, incidencia: projectGuardiaIncidencia(incidencia) }
  }
  if (kind === 'actualizaciones') {
    const command = validateDraxtonActualizacionMutation(body)
    await revalidate()
    if (command.action === 'actualizarPlanificacion') {
      const existente = await database.actualizacionPlanificada.findUnique({
        where: { id: command.planificacionId }, select: { id: true },
      })
      if (!existente) throw new DraxtonOperationalError(404)
    }
    await requireDraxtonTechnician(database, command.tecnicoAsignado)
    if (command.action === 'crearPlanificacion') {
      await revalidate()
      const planificacion = await database.actualizacionPlanificada.create({
        data: {
          titulo: command.titulo, descripcion: command.descripcion, prioridad: command.prioridad,
          estado: command.estado, fechaPropuesta: optionalCalendarDate(command.fechaPropuesta),
          servidoresAfectados: command.servidoresAfectados, plantasAfectadas: command.plantasAfectadas,
          solicitadoPor: command.solicitadoPor, tecnicoAsignado: command.tecnicoAsignado, notas: command.notas,
        },
        select: actualizacionPlanOperationalSelect,
      })
      return { operational: true as const, success: true as const, planificacion: projectActualizacionPlan(planificacion) }
    }
    await revalidate()
    const planificacion = await database.actualizacionPlanificada.update({
      where: { id: command.planificacionId }, data: planData(command), select: actualizacionPlanOperationalSelect,
    })
    return { operational: true as const, success: true as const, planificacion: projectActualizacionPlan(planificacion) }
  }
  throw new DraxtonOperationalError(403)
}

/** A removed marker/receipt or stale live email can never fall back to MAIN. */
export async function revalidateDraxtonOperationalScope(database: DraxtonOperationalDatabase, request: NextRequest, expected: DraxtonPageScope, capability: 'lectura' | 'escritura'): Promise<DraxtonPageScope> {
  const ownKind = request.nextUrl.pathname === '/api/peticiones' ? 'peticiones' : request.nextUrl.pathname === '/api/empleado/gastos' ? 'gastos' : null
  const current = ownKind ? await authorizeDraxtonOwnRequest(database, request, ownKind) : await authorizeDraxtonOperationalRequest(database, request, capability)
  if (!current || current.ok === false || !current.scope.valid || current.scope.userId !== expected.userId
    || current.scope.revision !== expected.revision || current.scope.email !== expected.email
    || capability === 'escritura' && current.session.impersonation) throw new DraxtonOperationalError(403)
  return current.scope
}
export async function handleDraxtonOperationalRequest(database: PrismaClient, request: NextRequest, kind: DraxtonOperationalKind, contractId?: string): Promise<NextResponse | null> {
  return runDraxtonPerformanceRoot(request, 'handler', async () => {
  try {
    const capability = request.method === 'GET' ? 'lectura' : 'escritura'
    const initial = await withDraxtonPerformancePhase('authorize_initial', () => authorizeDraxtonOperationalRequest(database, request, capability))
    if (initial === null) return null
    if (initial.ok === false) return initial.response
    if (request.nextUrl.searchParams.size || request.method !== 'GET' && !(request.method === 'POST' && ['guardias', 'actualizaciones'].includes(kind))
      || request.method !== 'GET' && initial.session.impersonation) throw new DraxtonOperationalError(403)
    let body: unknown
    if (request.method === 'POST') {
      body = await request.json().catch(() => { throw new DraxtonOperationalError(400) })
      if (kind === 'guardias') validateDraxtonGuardiaMutation(body)
      else validateDraxtonActualizacionMutation(body)
    }
    const result = await withDraxtonPerformancePhase('transaction', () => database.$transaction(async tx => {
      const guard = async () => { await withDraxtonPerformancePhase('revalidate', () => revalidateDraxtonOperationalScope(tx, request, initial.scope, capability)) }
      await guard()
      return request.method === 'GET' ? withDraxtonPerformancePhase('business', () => readDraxtonOperational(tx, kind, contractId))
        : mutateDraxtonOperational(tx, kind as 'guardias' | 'actualizaciones', body, contractId, guard)
    }, { isolationLevel: 'Serializable' }))
    return withDraxtonPerformancePhaseSync('response', () => NextResponse.json(result, { headers: draxtonOperationalHeaders }))
  } catch (error) { return draxtonOperationalErrorResponse(error) }
  })
}
export function draxtonCanonicalOwnEmail(value: unknown): string {
  if (typeof value !== 'string') throw new DraxtonOperationalError(403)
  const email = value.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new DraxtonOperationalError(403)
  return email
}
const positiveId: Validator = value => Number.isSafeInteger(value) && Number(value) > 0
const capture: Validator = value => value === null || value === '' || typeof value === 'string'
  && value.length <= 4000000 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
export type DraxtonOwnPeticionCommand = Record<string, unknown> & { id?: number }
export function validateDraxtonOwnPeticionMutation(method: string, body: unknown): DraxtonOwnPeticionCommand {
  if (!body || typeof body !== 'object' || Array.isArray(body) || ![Object.prototype, null].includes(Object.getPrototypeOf(body))) throw new DraxtonOperationalError(400)
  const record = body as Record<string, unknown>
  let fields: Record<string, Validator>; let required: string[]
  if (method === 'POST' && record.action === 'comentario') {
    fields = { action: member(['comentario']), id: positiveId, mensaje: requiredSummary }; required = ['action', 'id', 'mensaje']
  } else if (method === 'POST') {
    fields = { tipo: member(['error', 'mejora', 'sugerencia']), seccion: member(['panel_admin', 'web_publica', 'portal_empleado']), titulo: requiredText, descripcion: v => text(v) && Boolean((v as string).trim()), captura: capture }; required = ['titulo', 'descripcion']
  } else if (method === 'PUT') {
    fields = { id: positiveId, titulo: requiredText, descripcion: v => text(v) && Boolean((v as string).trim()), captura: capture }; required = ['id']
    if (Object.keys(record).length < 2) throw new DraxtonOperationalError(400)
  } else throw new DraxtonOperationalError(403)
  if (required.some(key => !own(record, key)) || Object.keys(record).some(key => !own(fields, key) || !fields[key](record[key]))) throw new DraxtonOperationalError(400)
  return record as DraxtonOwnPeticionCommand
}

/** MAIN's editor sends these two metadata values even when they are unchanged.
 * They are compare-only, never update data or permission/ownership authority. */
export function validateDraxtonOwnPeticionEditRequest(body: unknown): DraxtonOwnPeticionCommand {
  if (!body || typeof body !== 'object' || Array.isArray(body) || ![Object.prototype, null].includes(Object.getPrototypeOf(body))) throw new DraxtonOperationalError(400)
  const record = body as Record<string, unknown>
  const { tipo, seccion, ...editable } = record
  const command = validateDraxtonOwnPeticionMutation('PUT', editable)
  if (own(record, 'tipo')) {
    if (!member(['error', 'mejora', 'sugerencia'])(tipo)) throw new DraxtonOperationalError(400)
    command.tipo = tipo
  }
  if (own(record, 'seccion')) {
    if (!member(['panel_admin', 'web_publica', 'portal_empleado'])(seccion)) throw new DraxtonOperationalError(400)
    command.seccion = seccion
  }
  return command
}

export const draxtonOwnGastoSelect = {
  id: true, concepto: true, importe: true, fecha: true, estado: true, motivoRechazo: true,
  clienteNombre: true, proyecto: true, metodoPago: true,
} as const satisfies Prisma.GastoSelect
export const draxtonOwnPeticionSelect = {
  id: true, tipo: true, seccion: true, titulo: true, descripcion: true, captura: true, estado: true, prioridad: true,
  createdAt: true, updatedAt: true, fechaResolucion: true, feedbackSatisfecho: true, fechaFeedback: true, fechaCierre: true,
  mensajes: { select: { id: true, autorNombre: true, autorTipo: true, tipo: true, mensaje: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
} as const satisfies Prisma.PeticionInternaSelect
/** Own acting GETs require the proxy MAC and native ledger; writes stay denied. */
export async function authorizeDraxtonOwnRequest(database: DraxtonOperationalDatabase, request: NextRequest, kind: 'gastos' | 'peticiones'): Promise<DraxtonOperationalAuthorization> {
  const deny = (): Exclude<DraxtonOperationalAuthorization, null | { ok: true }> => ({ ok: false, response: draxtonOperationalErrorResponse(new DraxtonOperationalError(403)) })
  try {
  // Resolve the signed context before any ordinary/legacy fallback.
  const { resolveSignedImpersonationContext } = await import('@/lib/impersonation-context')
  const context = resolveSignedImpersonationContext(request.headers.get('x-io-impersonation-context'))
  if (context.status === 'invalid' || request.headers.has('x-io-acting-session')) return deny()
  const [{ getToken }, { resolveLiveImpersonation, nextAuthSessionCookieName }] = await Promise.all([
    import('next-auth/jwt'), import('@/lib/impersonation'),
  ])
  const cookieName = nextAuthSessionCookieName()
  const decodedToken = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName })
  const nativeCredential = request.cookies.getAll().some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`))
    || /^Bearer\s/i.test(request.headers.get('authorization') || '')
  if (!decodedToken && nativeCredential) return deny()
  const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('@/lib/auth')])
  const session = await getServerSession(authOptions)
  const identifiableActing = Boolean(decodedToken?.impersonation) || Boolean(session?.impersonation) || context.status !== 'absent'
  if (!session?.user || session.user.userType !== 'admin') return identifiableActing ? deny() : null
  const scope = await readDraxtonPageScope(database, Number(session.user.id))
  if (scope === null) return identifiableActing ? deny() : null
  const path = kind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones'
  const capability = request.method === 'GET' ? 'lectura' : 'escritura'
  if (!scope.valid || scope.userId !== Number(session.user.id) || request.nextUrl.pathname !== path || request.nextUrl.origin !== DRAXTON_PRODUCTION_ORIGIN
    || !draxtonProductionEnvironment() || request.headers.has('next-action')
    || !draxtonOwnQueryAllowed(kind, request.method, request.nextUrl.searchParams)
    || !draxtonScopeCapability(scope, kind === 'gastos' ? 'empleado.portal' : 'empleado.peticiones', capability))
    return deny()
  if (identifiableActing) {
    const { configuredArea4OwnerId } = await import('@/lib/area4/policy')
    if (!decodedToken?.impersonation || decodedToken.userType !== 'admin' || Number(decodedToken.id) !== scope.userId
      || !session.impersonation || context.status !== 'valid' || !draxtonActingReadAllows(path, request.method, request.nextUrl.searchParams)
      || context.context.path !== path || context.context.method !== request.method || context.context.action !== null
      || context.context.targetId !== scope.userId || context.context.actorId !== configuredArea4OwnerId()
      || context.context.actorId !== Number(session.impersonation.actorId) || context.context.targetId !== Number(session.impersonation.targetId)
      || context.context.sessionId !== session.impersonation.sessionId) return deny()
    // The native verifier uses the current global ledger, not the caller's tx snapshot.
    const live = await resolveLiveImpersonation(decodedToken)
    if (Number(live.target.id) !== scope.userId || Number(live.actor.id) !== context.context.actorId
      || live.active.sessionId !== context.context.sessionId) return deny()
  }
  return { ok: true, scope, session }
  } catch { return deny() }
}
/** Own uses freshly read canonical email, never role/supervisor/reviewer/selector logic. */
export async function handleDraxtonOwnRequest(database: PrismaClient, request: NextRequest, kind: 'gastos' | 'peticiones'): Promise<NextResponse | null> {
  try {
    const capability = request.method === 'GET' ? 'lectura' : 'escritura'
    const initial = await authorizeDraxtonOwnRequest(database, request, kind)
    if (initial === null) return null
    if (initial.ok === false) return initial.response
    if (initial.session.impersonation && request.method !== 'GET' || request.headers.has('x-io-acting-session') || !draxtonOwnQueryAllowed(kind, request.method, request.nextUrl.searchParams)) throw new DraxtonOperationalError(403)
    // E0 before formData, uploads, Graph/OCR or any business reader.
    if (kind === 'gastos' && request.method !== 'GET') throw new DraxtonOperationalError(403)
    let body: DraxtonOwnPeticionCommand | undefined
    if (kind === 'peticiones' && ['POST', 'PUT'].includes(request.method)) {
      const raw = await request.json().catch(() => { throw new DraxtonOperationalError(400) })
      body = request.method === 'PUT' ? validateDraxtonOwnPeticionEditRequest(raw) : validateDraxtonOwnPeticionMutation(request.method, raw)
    }
    const result = await database.$transaction(async tx => {
      const guard = async () => draxtonCanonicalOwnEmail((await revalidateDraxtonOperationalScope(tx, request, initial.scope, capability)).email)
      const email = await guard()
      const ownerWhere = { usuarioEmail: { equals: email, mode: 'insensitive' as const } }
      if (kind === 'gastos') {
        const matches = await tx.empleado.findMany({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, email: true, estado: true }, take: 2 })
        if (matches.length !== 1 || matches[0].estado !== 'ACTIVO' || draxtonCanonicalOwnEmail(matches[0].email) !== email) throw new DraxtonOperationalError(403)
        await guard()
        const page = Number(request.nextUrl.searchParams.get('page') || 1), limit = Number(request.nextUrl.searchParams.get('limit') || 50)
        const where = { empleadoId: { equals: email, mode: 'insensitive' as const } }
        const gastos = await tx.gasto.findMany({ where, select: draxtonOwnGastoSelect, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: limit, skip: (page - 1) * limit })
        const total = await tx.gasto.count({ where })
        return { gastos, total, page, totalPages: Math.ceil(total / limit), verTodos: false, readonly: true }
      }
      if (request.method === 'GET') {
        if (request.nextUrl.searchParams.get('resumen') === 'validacion') {
          const peticiones = await tx.peticionInterna.findMany({ where: { ...ownerWhere, estado: 'pendiente_validacion' }, select: { id: true, titulo: true, fechaResolucion: true }, orderBy: { fechaResolucion: 'asc' } })
          return { peticiones, total: peticiones.length, isImpersonating: Boolean(initial.session.impersonation), usuarioEmail: email }
        }
        const peticiones = await tx.peticionInterna.findMany({ where: ownerWhere, select: draxtonOwnPeticionSelect, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] })
        return { peticiones, isImpersonating: Boolean(initial.session.impersonation), usuarioEmail: email }
      }
      const id = request.method === 'DELETE' ? Number(request.nextUrl.searchParams.get('id')) : body?.id
      if (request.method === 'POST' && body?.action !== 'comentario') {
        await guard()
        const peticion = await tx.peticionInterna.create({ data: {
          tipo: body?.tipo as string || 'mejora', seccion: body?.seccion as string || 'panel_admin', titulo: (body!.titulo as string).trim(), descripcion: (body!.descripcion as string).trim(),
          captura: body?.captura as string || null, usuarioEmail: email, usuarioNombre: email.split('@')[0], prioridad: body?.tipo === 'error' ? 'alta' : 'media',
        }, select: draxtonOwnPeticionSelect })
        return { success: true, peticion }
      }
      if (!positiveId(id)) throw new DraxtonOperationalError(400)
      const existing = await tx.peticionInterna.findFirst({ where: { id, ...ownerWhere }, select: { id: true, estado: true, ...(request.method === 'PUT' ? { tipo: true, seccion: true } : {}) } })
      if (!existing || ['PUT', 'DELETE'].includes(request.method) && existing.estado !== 'pendiente'
        || request.method === 'POST' && ['resuelta', 'descartada'].includes(existing.estado)) throw new DraxtonOperationalError(403)
      if (request.method === 'PUT' && (own(body!, 'tipo') && body!.tipo !== existing.tipo || own(body!, 'seccion') && body!.seccion !== existing.seccion)) throw new DraxtonOperationalError(403)
      const ownPending = { id, ...ownerWhere, estado: existing.estado,
        ...(request.method === 'PUT' && own(body!, 'tipo') ? { tipo: existing.tipo } : {}),
        ...(request.method === 'PUT' && own(body!, 'seccion') ? { seccion: existing.seccion } : {}) }
      const checkOwned = async () => {
        await guard()
        if (!await tx.peticionInterna.findFirst({ where: ownPending, select: { id: true } })) throw new DraxtonOperationalError(403)
      }
      if (request.method === 'DELETE') {
        await checkOwned()
        const change = await tx.peticionInterna.deleteMany({ where: ownPending })
        if (change.count !== 1) throw new DraxtonOperationalError(403)
        return { success: true }
      }
      if (request.method === 'PUT') {
        await checkOwned()
        const change = await tx.peticionInterna.updateMany({ where: ownPending, data: {
          titulo: body?.titulo === undefined ? undefined : (body.titulo as string).trim(), descripcion: body?.descripcion === undefined ? undefined : (body.descripcion as string).trim(),
          captura: body?.captura === undefined ? undefined : body.captura as string || null,
        } })
        if (change.count !== 1) throw new DraxtonOperationalError(403)
      } else if (request.method === 'POST' && body?.action === 'comentario') {
        await checkOwned()
        await tx.peticionMensaje.create({ data: { peticionId: id!, autorEmail: email, autorNombre: email.split('@')[0], autorTipo: 'solicitante', tipo: 'comentario', mensaje: (body.mensaje as string).trim() }, select: { id: true } })
        await checkOwned()
        const change = await tx.peticionInterna.updateMany({ where: ownPending, data: { updatedAt: new Date() } })
        if (change.count !== 1) throw new DraxtonOperationalError(403)
      } else throw new DraxtonOperationalError(403)
      await guard()
      const peticion = await tx.peticionInterna.findFirst({ where: { id, ...ownerWhere }, select: draxtonOwnPeticionSelect })
      if (!peticion) throw new DraxtonOperationalError(403)
      return { success: true, peticion }
    }, { isolationLevel: 'Serializable' })
    return NextResponse.json(result, { headers: draxtonOperationalHeaders })
  } catch (error) { return draxtonOperationalErrorResponse(error) }
}
