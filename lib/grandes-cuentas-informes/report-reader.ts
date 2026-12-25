import { Prisma, type PrismaClient } from '@prisma/client'
import { ReportsError } from './core'
import { buildHoursReport, createHoursReportPeriod, type HoursReportDTO, type HoursReportPeriod, type ReportActionInput } from './report-core'

export const REPORT_SOURCE_LIMITS = { contratos: 100, asignaciones: 2000, actualizaciones: 5000, imputaciones: 10000, conversiones: 1000, guardias: 5000, planificaciones: 2000, tareas: 5000, actuaciones: 10000, paginaActuaciones: 250 } as const
export const REPORT_GUARD_CONTRACT_ID = '8d5e4790-cf71-4047-a286-9b0d6e6e8cef'

export const hoursReportContractSelect = {
  id: true, codigoContrato: true, titulo: true, estado: true, modalidadContrato: true,
  horasContratadas: true, nivelContratado: true, fechaInicio: true, fechaInicioServicio: true, fechaFin: true,
} as const satisfies Prisma.ContratoDraxtonSelect
export const hoursReportAssignmentSelect = {
  id: true, contratoDraxtonId: true, porcentajeDedicacion: true, nivelTecnico: true,
  fechaInicio: true, fechaFin: true, activo: true,
  empleado: { select: { nombreCompleto: true, fechaBaja: true } },
} as const satisfies Prisma.PersonalContratoDraxtonSelect
export const hoursReportUpdateSelect = {
  id: true, fecha: true, horasDedicadas: true, nivelTecnico: true, tipo: true, descripcion: true, plantasAfectadas: true,
} as const satisfies Prisma.ActualizacionEjecucionSelect
export const hoursReportImputationSelect = { id: true, ejecucionId: true, contratoId: true, horas: true } as const satisfies Prisma.ActualizacionImputacionSelect
export const hoursReportConversionSelect = { concepto: true, factorConversion: true, fechaDesde: true, fechaHasta: true } as const satisfies Prisma.ActualizacionTarifaConversionSelect
export const hoursReportGuardSelect = { id: true, fechaHora: true, duracionMinutos: true, resumen: true, descripcion: true, estado: true, planta: true } as const satisfies Prisma.GuardiaIncidenciaSelect
export const hoursReportPlanSelect = { id: true, titulo: true, descripcion: true, estado: true, fechaPropuesta: true } as const satisfies Prisma.ActualizacionPlanificadaSelect
export const hoursReportTaskSelect = { id: true, descripcion: true, personalContrato: { select: { contratoDraxtonId: true } } } as const satisfies Prisma.PersonalContratoTareaSelect

export function assertCompleteReportSource<T>(rows: T[], limit: number, source: string): T[] {
  if (!Array.isArray(rows) || rows.length > limit) throw new ReportsError(`La fuente ${source} supera el límite de lectura; reduce el periodo. No se emite un informe parcial.`, 409)
  return rows
}

/**
 * Never use latestActuaciones here: it reads entire payloads, including internal
 * rates and payroll fields. This SQL projects the allowlist inside PostgreSQL
 * BEFORE returning any data to the application. Latest head is selected before
 * filtering the period, so an older version cannot reappear after a date edit.
 * Reading all bounded heads also detects invalid or absent dates, instead of
 * silently hiding them and reporting a fabricated empty period.
 */
export async function readPublicReportActions(tx: Prisma.TransactionClient): Promise<ReportActionInput[]> {
  const result: ReportActionInput[] = []
  const pageSize = REPORT_SOURCE_LIMITS.paginaActuaciones
  for (let offset = 0; offset <= REPORT_SOURCE_LIMITS.actuaciones; offset += pageSize) {
    const page = await tx.$queryRaw<{ publicRow: ReportActionInput }[]>(Prisma.sql`
      SELECT public_row AS "publicRow"
      FROM (
        SELECT DISTINCT ON (entity_key) entity_key,
          jsonb_build_object(
            'id', entity_key,
            'fecha', payload->>'fecha',
            'minutos', payload->'minutos',
            'tipo', payload->>'tipo',
            'descripcion', payload->>'descripcion',
            'estado', payload->>'estado',
            'actualizacionId', payload->>'actualizacionId',
            'incidenciaId', payload->>'incidenciaId'
          ) AS public_row
        FROM draxton_actuaciones_eventos
        WHERE kind = 'actuacion'
        ORDER BY entity_key, version DESC, created_at DESC, id DESC
      ) heads
      ORDER BY entity_key
      LIMIT ${pageSize + 1} OFFSET ${offset}
    `)
    if (!Array.isArray(page)) throw new ReportsError('La fuente de actuaciones no es verificable.', 409)
    result.push(...page.slice(0, pageSize).map(row => row.publicRow))
    assertCompleteReportSource(result, REPORT_SOURCE_LIMITS.actuaciones, 'actuaciones')
    if (page.length <= pageSize) return result
    if (result.length >= REPORT_SOURCE_LIMITS.actuaciones) throw new ReportsError('Demasiadas actuaciones: no se emite una lectura parcial.', 409)
  }
  throw new ReportsError('La lectura de actuaciones está incompleta.', 409)
}

/**
 * Call only AFTER requireReportsRequest. No Graph, uploads, billing tables or
 * mutations. A real REPEATABLE READ snapshot is additionally SET READ ONLY.
 * An absent custom source or DB failure fails closed, never produces false 0.
 */
export async function readHoursReport(database: Pick<PrismaClient, '$transaction'>, requested: HoursReportPeriod, generadoEn = new Date()): Promise<HoursReportDTO> {
  const period = createHoursReportPeriod(requested.desde, requested.hasta)
  try {
    return await database.$transaction(async tx => {
      await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`)
      const ready = await tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT to_regclass('draxton_actuaciones_eventos') IS NOT NULL AS ok LIMIT 1`)
      if (ready.length !== 1 || ready[0].ok !== true) throw new ReportsError('La fuente de actuaciones no está disponible; no se puede emitir el informe completo.', 409)
      const contracts = assertCompleteReportSource(await tx.contratoDraxton.findMany({
        where: { AND: [{ OR: [{ fechaInicio: null }, { fechaInicio: { lt: period.finExclusivo } }] }, { OR: [{ fechaFin: null }, { fechaFin: { gte: period.inicio } }] }] },
        select: hoursReportContractSelect, orderBy: { id: 'asc' }, take: REPORT_SOURCE_LIMITS.contratos + 1,
      }), REPORT_SOURCE_LIMITS.contratos, 'contratos')
      const contractIds = contracts.map(c => c.id)
      const assignments = assertCompleteReportSource(await tx.personalContratoDraxton.findMany({
        where: { contratoDraxtonId: { in: contractIds }, AND: [{ OR: [{ fechaInicio: null }, { fechaInicio: { lt: period.finExclusivo } }] }, { OR: [{ fechaFin: null }, { fechaFin: { gte: period.inicio } }] }] },
        select: hoursReportAssignmentSelect, orderBy: { id: 'asc' }, take: REPORT_SOURCE_LIMITS.asignaciones + 1,
      }), REPORT_SOURCE_LIMITS.asignaciones, 'asignaciones')
      const updates = assertCompleteReportSource(await tx.actualizacionEjecucion.findMany({
        where: { fecha: { gte: period.inicio, lt: period.finExclusivo } }, select: hoursReportUpdateSelect,
        orderBy: [{ fecha: 'asc' }, { id: 'asc' }], take: REPORT_SOURCE_LIMITS.actualizaciones + 1,
      }), REPORT_SOURCE_LIMITS.actualizaciones, 'actualizaciones')
      const imputations = assertCompleteReportSource(await tx.actualizacionImputacion.findMany({
        where: { ejecucionId: { in: updates.map(u => u.id) } }, select: hoursReportImputationSelect,
        orderBy: { id: 'asc' }, take: REPORT_SOURCE_LIMITS.imputaciones + 1,
      }), REPORT_SOURCE_LIMITS.imputaciones, 'imputaciones')
      const conversions = assertCompleteReportSource(await tx.actualizacionTarifaConversion.findMany({
        where: { fechaDesde: { lt: period.finExclusivo }, OR: [{ fechaHasta: null }, { fechaHasta: { gte: period.inicio } }] },
        select: hoursReportConversionSelect, orderBy: [{ concepto: 'asc' }, { fechaDesde: 'asc' }, { id: 'asc' }], take: REPORT_SOURCE_LIMITS.conversiones + 1,
      }), REPORT_SOURCE_LIMITS.conversiones, 'conversión histórica')
      // A missing configuration is not a verified absence of interventions.
      const guardConfigs = await tx.guardiaConfig.findMany({ where: { contratoId: REPORT_GUARD_CONTRACT_ID }, select: { id: true }, orderBy: { id: 'asc' }, take: 2 })
      if (guardConfigs.length !== 1) throw new ReportsError('La configuración de guardias no está disponible; no se puede verificar la fuente.', 409)
      const guards = assertCompleteReportSource(await tx.guardiaIncidencia.findMany({
        where: { configId: guardConfigs[0].id, fechaHora: { gte: period.inicio, lt: period.finExclusivo } },
        select: hoursReportGuardSelect, orderBy: [{ fechaHora: 'asc' }, { id: 'asc' }], take: REPORT_SOURCE_LIMITS.guardias + 1,
      }), REPORT_SOURCE_LIMITS.guardias, 'guardias')
      const plans = assertCompleteReportSource(await tx.actualizacionPlanificada.findMany({
        where: { estado: { in: ['pendiente', 'programada'] }, OR: [{ fechaPropuesta: null }, { fechaPropuesta: { gte: period.inicio, lt: period.finExclusivo } }] },
        select: hoursReportPlanSelect, orderBy: [{ fechaPropuesta: 'asc' }, { id: 'asc' }], take: REPORT_SOURCE_LIMITS.planificaciones + 1,
      }), REPORT_SOURCE_LIMITS.planificaciones, 'pendientes de actualización')
      const tasks = assertCompleteReportSource(await tx.personalContratoTarea.findMany({
        where: { completada: false, personalContratoId: { in: assignments.map(a => a.id) } }, select: hoursReportTaskSelect,
        orderBy: { id: 'asc' }, take: REPORT_SOURCE_LIMITS.tareas + 1,
      }), REPORT_SOURCE_LIMITS.tareas, 'tareas pendientes')
      const actions = await readPublicReportActions(tx)
      return buildHoursReport({ periodo: period, generadoEn, contratos: contracts, asignaciones: assignments, actualizaciones: updates, imputaciones: imputations, conversiones: conversions, guardias: guards, actuaciones: actions, planificaciones: plans, tareas: tasks.map(t => ({ id: t.id, descripcion: t.descripcion, contratoId: t.personalContrato.contratoDraxtonId })) })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 15000, timeout: 60000 })
  } catch (error: unknown) {
    if (error instanceof ReportsError) throw error
    // Do not reveal source payloads, driver errors, SQL, credentials or records.
    throw new ReportsError('No se pudieron verificar todas las fuentes del informe. No se ha generado un PDF parcial.', 503)
  }
}
