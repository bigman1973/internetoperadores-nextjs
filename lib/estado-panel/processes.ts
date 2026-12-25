import type { ProcessStatus, TrafficLight } from './types'
import { withReadDeadline, SOURCE_READ_DEADLINE_MS } from './read-deadline'

/** Only durable execution receipts belong here. Business-row timestamps are not runs. */
export type ExecutionReceipt = {
  executedAt: Date | string | null
  state: unknown
  rows?: unknown
  errorCode?: unknown
  month?: unknown
}
export type OneDriveExecutionReceipt = {
  status: unknown
  processed: unknown
  errores: unknown
  lastError: unknown
  startedAt: Date | string | null
  finishedAt: Date | string | null
}
export type ProcessStatusSources = {
  ispDaily(): Promise<ExecutionReceipt | null>
  monthlyClose(): Promise<ExecutionReceipt | null>
  oneDrive(): Promise<OneDriveExecutionReceipt | null>
}
type ProcessId = 'isp-read' | 'isp-daily-import' | 'confirming-reader' | 'payroll-sync' | 'onedrive-invoice-reader' | 'monthly-close'
type Definition = Pick<ProcessStatus, 'id' | 'name' | 'href' | 'evidence'> & { detail: string }

const DEFINITIONS: Record<ProcessId, Definition> = {
  'isp-read': {
    id: 'isp-read', name: 'Lectura ISP', href: '/admin/rentabilidad',
    evidence: 'Sin registro independiente de ejecución del lector ISP. La configuración y el último sync no acreditan una conexión actual.',
    detail: 'Sin datos: no se guarda el resultado de cada lectura ISP. No podemos comprobar cuándo terminó ni si la conexión funciona ahora.',
  },
  'isp-daily-import': {
    id: 'isp-daily-import', name: 'Importación diaria ISP', href: '/admin/rentabilidad',
    evidence: 'rentabilidad_ejecuciones · ISP_DAILY · created_at, estado, rows, reason. Cron rentabilidad-daily: 03:00 UTC (vercel.json); no finance-sync-daily. No constan fallos anteriores al registro.',
    detail: 'Se espera una importación ISP al día en Rentabilidad. Se muestra el último resultado guardado; no demuestra que la conexión funcione ahora.',
  },
  'confirming-reader': {
    id: 'confirming-reader', name: 'Lector confirming', href: '/admin/finanzas/clientes/ggcc-draxton',
    evidence: 'Sin registro global fiable de ejecución del lector confirming. Las auditorías C11 son por documento, no por ejecución. Ruta sync-confirmings bloqueada.',
    detail: 'Sin datos: no se guarda el resultado completo de este proceso. Tener documentos guardados no permite comprobar cuándo terminó ni cuántos leyó.',
  },
  'payroll-sync': {
    id: 'payroll-sync', name: 'Sincronización nóminas', href: '/admin/empleados/nominas',
    evidence: 'Sin recibo persistido de syncPayrollMonth / nominas/sync.',
    detail: 'Sin datos: no se guarda el resultado de este proceso. No podemos comprobar cuándo terminó ni cuántas nóminas leyó.',
  },
  'onedrive-invoice-reader': {
    id: 'onedrive-invoice-reader', name: 'Lector facturas OneDrive', href: '/admin/finanzas/facturas',
    evidence: 'finance_sync_jobs_p2 · source=ONEDRIVE, started_at no nulo · última ejecución iniciada, sin filtrar por resultado. Excluye solicitudes no iniciadas. Cron finance-sync-daily: 01:00 UTC; worker: cada 5 minutos (vercel.json).',
    detail: 'Se espera una lectura de facturas OneDrive al día. Se muestra la última que llegó a empezar; una petición todavía en espera no sustituye su resultado. No incluye nóminas ni confirming.',
  },
  'monthly-close': {
    id: 'monthly-close', name: 'Cierre mes', href: '/admin/rentabilidad',
    evidence: 'rentabilidad_ejecuciones · MONTHLY_CLOSE · created_at, estado, month. Día 5 Europe/Madrid (automation.ts). No es area5_cierres. No constan fallos anteriores al registro.',
    detail: 'Debe estar cerrado el mes anterior a partir del día 5, según la hora de Madrid. Es el cierre de Rentabilidad, no el cierre de gastos de personal.',
  },
}

const SAFE_ERRORS: Readonly<Record<string, string>> = {
  PANEL_SOURCE_TIMEOUT: 'La información ha tardado demasiado en responder. Vuelve a comprobarla dentro de unos minutos.',
  ISP_SOURCE_READ_FAILED: 'No se pudo leer la información de ISP.',
  ISP_READ_FAILED: 'No se pudo completar la lectura ISP.',
  ISP_ACCESS_FORBIDDEN: 'ISP ha denegado el acceso.',
  ISP_ADVANCED_API_NOT_CONTRACTED: 'La conexión con ISP está pendiente de revisión.',
  ISP_CREDENTIALS_MISSING: 'Faltan los datos de acceso ISP.',
  SYNC_EXPLICIT_APPROVAL_REQUIRED: 'La importación ISP no tiene aprobación explícita.',
  LISTADO299_EXPORT_NOT_CONFIGURED: 'La exportación de líneas ISP no está configurada.',
  LISTADO299_EXPORT_AUTH_REQUIRED: 'Falta la autorización para la exportación de líneas ISP.',
  LISTADO299_EXPORT_READ_FAILED: 'No se pudo leer la exportación de líneas ISP.',
  ISP_CONTRACT_CODE_UNVERIFIED: 'No se ha comprobado la correspondencia de contratos ISP.',
  ISP_CONTRACT_IDENTITY_CONFLICT: 'Hay un conflicto en la identidad de contratos ISP.',
  RENTABILIDAD_DAILY_FAILED: 'No se pudo completar el proceso diario de Rentabilidad.',
  RENTABILIDAD_STAGING_REQUIRED: 'No se permite consultar Rentabilidad desde esta instalación.',
  STAGING_ISOLATION_REQUIRED: 'No se pudo comprobar que la consulta financiera sea segura.',
  FINANCE_RUNTIME_NOT_APPROVED: 'No se permite consultar los resultados financieros desde esta instalación.',
  FINANCE_RUNTIME_DATABASE_MISMATCH: 'No se pudo comprobar que la conexión financiera sea la correcta.',
  PROVIDER_PREPARE_FAILED: 'No se pudo preparar la lectura del proveedor.',
  RETRY_EXHAUSTED: 'Se agotaron los reintentos del proceso.',
  LEASE_RECOVERY_EXHAUSTED: 'No se pudo recuperar la ejecución interrumpida.',
  P1001: 'No se puede conectar para consultar los resultados.',
  P1002: 'Se agotó el tiempo de espera al consultar los resultados.',
  P2021: 'El registro de resultados no está disponible en esta instalación.',
  P2022: 'El registro de resultados no contiene la información necesaria.',
}

/** Closed translations only: never return messages, DSNs, URLs, traces or unknown codes. */
export function safeProcessError(error: unknown): string {
  let code: unknown = error
  if (error && typeof error === 'object') {
    const candidate = error as { code?: unknown; message?: unknown }
    code = typeof candidate.code === 'string' ? candidate.code : candidate.message
  }
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(SAFE_ERRORS, code)
    ? SAFE_ERRORS[code]
    : 'No se pudo completar la operación. Pide a una persona autorizada que revise el detalle del error.'
}

function timestamp(value: unknown): string | null {
  if (!(value instanceof Date) && typeof value !== 'string') return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}
function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}
function noData(id: ProcessId, detail?: string): ProcessStatus {
  const def = DEFINITIONS[id]
  return { ...def, lastRunAt: null, result: 'Sin datos', processedRows: null, error: null, light: 'amber', detail: detail ?? def.detail }
}
function missingReceipt(id: ProcessId): ProcessStatus {
  return noData(id, `Sin datos: no hay registro de que este proceso se haya completado. ${DEFINITIONS[id].detail}`)
}
function unavailable(id: ProcessId, error: unknown): ProcessStatus {
  return { ...noData(id), result: 'No se pudo consultar', error: safeProcessError(error),
    detail: `No se pudo consultar el último resultado. Esto no significa que el proceso haya fallado ni que haya terminado bien. ${DEFINITIONS[id].detail}` }
}

/** Daily cadence + 6h tolerance; a second missing daily window is red. */
function dailyFreshness(at: string, now: Date): { light: TrafficLight; detail: string } {
  const age = now.getTime() - new Date(at).getTime()
  if (!Number.isFinite(age) || age < -5 * 60_000) return { light: 'amber', detail: 'La fecha guardada está en el futuro o no se puede comprobar. Revisa el reloj del sistema.' }
  if (age > 54 * 3_600_000) return { light: 'red', detail: 'Resultado antiguo: han pasado más de 54 horas desde la última ejecución registrada.' }
  if (age > 30 * 3_600_000) return { light: 'amber', detail: 'Resultado antiguo: han pasado más de 30 horas desde la última ejecución registrada.' }
  return { light: 'green', detail: 'Hay un resultado correcto reciente para un proceso diario.' }
}

function madridCalendar(now: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day') }
}
function monthlyFreshness(month: unknown, now: Date): { light: TrafficLight; detail: string } {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { light: 'amber', detail: 'No se puede comprobar a qué mes corresponde el cierre.' }
  const calendar = madridCalendar(now)
  const current = calendar.year * 12 + calendar.month - 1
  const expected = current - (calendar.day >= 5 ? 1 : 2)
  const actual = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1
  if (actual >= current) return { light: 'amber', detail: 'El resultado guardado corresponde a un mes que aún no debe estar cerrado.' }
  if (actual < expected) return { light: expected - actual > 1 ? 'red' : 'amber', detail: 'Cierre antiguo: no consta el cierre del mes que debe estar terminado desde el día 5.' }
  return { light: 'green', detail: 'Consta el cierre del mes que ya debe estar terminado.' }
}

/** Pure projection of execution metadata, never of business rows. */
export function statusFromExecution(id: 'isp-daily-import' | 'monthly-close', receipt: ExecutionReceipt | null, now: Date): ProcessStatus {
  if (!receipt) return missingReceipt(id)
  const at = timestamp(receipt.executedAt)
  const state = receipt.state
  const base = { ...DEFINITIONS[id], lastRunAt: at, processedRows: count(receipt.rows), error: null as string | null }
  if (state === 'ERROR' || state === 'FAILED') return { ...base, result: 'Error', error: safeProcessError(receipt.errorCode), light: 'red' }
  if (state === 'BLOQUEADO') return { ...base, result: 'Bloqueado', error: safeProcessError(receipt.errorCode), light: 'amber' }
  if (state === 'PARCIAL' || state === 'PROVISIONAL' || state === 'REVISION') return { ...base, result: state === 'PARCIAL' ? 'Parcial' : state === 'PROVISIONAL' ? 'Provisional' : 'Revisión necesaria', light: 'amber', error: receipt.errorCode == null ? null : safeProcessError(receipt.errorCode) }
  if (state !== 'COMPLETADO') return { ...base, result: 'No se puede comprobar', light: 'amber' }
  if (!at) return { ...base, result: 'No se puede comprobar', light: 'amber', detail: `No consta una fecha válida de ejecución. ${base.detail}` }
  if (receipt.errorCode != null) return { ...base, result: 'Revisión necesaria', error: safeProcessError(receipt.errorCode), light: 'amber' }
  const clock = dailyFreshness(at, now)
  const age = now.getTime() - new Date(at).getTime()
  const validClock = Number.isFinite(age) && age >= -5 * 60_000
  const freshness = id === 'monthly-close' && validClock ? monthlyFreshness(receipt.month, now) : clock
  return { ...base, result: 'Correcto', light: freshness.light, detail: `${freshness.detail} ${base.detail}` }
}

export function statusFromOneDrive(receipt: OneDriveExecutionReceipt | null, now: Date): ProcessStatus {
  const id = 'onedrive-invoice-reader'
  if (!receipt) return missingReceipt(id)
  const terminal = ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELLED'].includes(String(receipt.status))
  // createdAt is a request, not an execution. A queued job has no lastRunAt.
  const at = timestamp(terminal ? receipt.finishedAt : receipt.startedAt) ?? timestamp(receipt.startedAt)
  const base = { ...DEFINITIONS[id], lastRunAt: at, processedRows: count(receipt.processed), error: null as string | null }
  if (receipt.status === 'FAILED' || receipt.status === 'COMPLETED_WITH_ERRORS') return { ...base, result: receipt.status === 'FAILED' ? 'Error' : 'Terminado con errores', error: safeProcessError(receipt.lastError), light: 'red' }
  if (receipt.status === 'QUEUED' || receipt.status === 'RUNNING' || receipt.status === 'CANCEL_REQUESTED') return { ...base, result: receipt.status === 'QUEUED' ? 'En cola' : receipt.status === 'RUNNING' ? 'En curso' : 'Cancelación solicitada', light: 'amber', error: receipt.lastError == null ? null : safeProcessError(receipt.lastError) }
  if (receipt.status === 'CANCELLED') return { ...base, result: 'Cancelado', light: 'amber' }
  if (receipt.status !== 'COMPLETED' || !timestamp(receipt.finishedAt)) return { ...base, result: 'No se puede comprobar', light: 'amber' }
  if (count(receipt.errores) !== 0 || receipt.lastError != null) return { ...base, result: 'Revisión necesaria', error: safeProcessError(receipt.lastError), light: 'amber' }
  const freshness = dailyFreshness(at!, now)
  return { ...base, result: 'Correcto', light: freshness.light, detail: `${freshness.detail} ${base.detail}` }
}

/** Injectable, offline-testable orchestration. One unavailable source cannot hide the rest. */
export async function readProcessStatusesFromSources(sources: ProcessStatusSources, now = new Date(), timeoutMs = SOURCE_READ_DEADLINE_MS): Promise<ProcessStatus[]> {
  async function read<T>(id: ProcessId, source: () => Promise<T>, project: (value: T) => ProcessStatus): Promise<ProcessStatus> {
    try { return project(await withReadDeadline(source, timeoutMs)) } catch (error) { return unavailable(id, error) }
  }
  const [ispDaily, oneDrive, monthlyClose] = await Promise.all([
    read('isp-daily-import', () => sources.ispDaily(), value => statusFromExecution('isp-daily-import', value, now)),
    read('onedrive-invoice-reader', () => sources.oneDrive(), value => statusFromOneDrive(value, now)),
    read('monthly-close', () => sources.monthlyClose(), value => statusFromExecution('monthly-close', value, now)),
  ])
  return [noData('isp-read'), ispDaily, noData('confirming-reader'), noData('payroll-sync'), oneDrive, monthlyClose]
}

/** Lazy imports keep the pure helpers offline and contain runtime/connection failures per source. */
export async function readProcessStatuses(now = new Date()): Promise<ProcessStatus[]> {
  return readProcessStatusesFromSources({
    async ispDaily() {
      const [{ prisma }, { assertRentabilidadReadIdentity }, { assertFinanceRuntimeReady }] = await Promise.all([
        import('@/lib/prisma'), import('@/lib/rentabilidad/store'), import('@/lib/finanzas/finance-runtime-safety'),
      ])
      await assertRentabilidadReadIdentity(prisma)
      await assertFinanceRuntimeReady(prisma)
      const rows = await prisma.$queryRaw<ExecutionReceipt[]>`
        SELECT created_at AS "executedAt", payload->>'estado' AS state,
               payload->'rows' AS rows, payload->>'reason' AS "errorCode"
        FROM rentabilidad_ejecuciones WHERE process='ISP_DAILY'
        ORDER BY created_at DESC, id DESC LIMIT 1
      `
      return rows[0] ?? null
    },
    async monthlyClose() {
      const [{ prisma }, { assertRentabilidadReadIdentity }, { assertFinanceRuntimeReady }] = await Promise.all([
        import('@/lib/prisma'), import('@/lib/rentabilidad/store'), import('@/lib/finanzas/finance-runtime-safety'),
      ])
      await assertRentabilidadReadIdentity(prisma)
      await assertFinanceRuntimeReady(prisma)
      const rows = await prisma.$queryRaw<ExecutionReceipt[]>`
        SELECT created_at AS "executedAt", payload->>'estado' AS state,
               payload->>'month' AS month, payload->>'reason' AS "errorCode"
        FROM rentabilidad_ejecuciones WHERE process='MONTHLY_CLOSE'
        ORDER BY created_at DESC, id DESC LIMIT 1
      `
      return rows[0] ?? null
    },
    async oneDrive() {
      const [{ prisma }, { assertFinanceRuntimeReady }] = await Promise.all([
        import('@/lib/prisma'), import('@/lib/finanzas/finance-runtime-safety'),
      ])
      await assertFinanceRuntimeReady(prisma)
      const jobs = await prisma.financeSyncJobP2.findMany({
        where: { source: 'ONEDRIVE', startedAt: { not: null } },
        orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], take: 1,
        select: { status: true, processed: true, errores: true, lastError: true, startedAt: true, finishedAt: true },
      })
      return jobs[0] ?? null
    },
  }, now)
}
