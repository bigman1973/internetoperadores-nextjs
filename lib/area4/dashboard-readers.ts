import { dashboardMarginOwnerAllowed, type DashboardContext } from './dashboard-model'
import type { DashboardPoint } from './dashboard-contract'
import { isArea4Owner } from './policy'
import type { FastSummary } from '../rentabilidad/fast-summary'
import type { DerivedPublicationStatus } from '../rentabilidad/derived-publication-status'
export { dashboardMarginOwnerAllowed } from './dashboard-model'

export type DashboardMarginTotal = Pick<FastSummary['selected']['total'], 'income' | 'cost' | 'knownCost' | 'estimatedCost' | 'margin' | 'marginPct' | 'afterPersonal' | 'status' | 'provisional'>
export type DashboardRentabilidad = {
  state: 'ready' | 'unavailable'
  points: DashboardPoint[]
  message: string
  total: DashboardMarginTotal | null
  ytd: DashboardMarginTotal | null
}
export type DashboardDurablePresentation = { payload: unknown; publicationStatus: DerivedPublicationStatus } | null
const pendingMessage = 'Pendiente de actualizar. Sin dato de margen consolidado vigente.'
const unavailable = (period: string, message = 'Sin dato. No hay un resumen durable mensual comprobado.'): DashboardRentabilidad => ({
  state: 'unavailable', points: [{ month: period, value: null }], message, total: null, ytd: null,
})
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
function totalOf(value: any): DashboardMarginTotal | null {
  if (!value || value.id !== 'TOTAL' || !['REAL', 'ESTIMADO', 'PENDIENTE', 'OBSERVADO_NO_CONSOLIDABLE'].includes(value.status)) return null
  const fields = ['income', 'cost', 'knownCost', 'estimatedCost', 'margin', 'marginPct', 'afterPersonal'] as const
  if (fields.some(field => value[field] !== null && !finite(value[field]))) return null
  if (value.provisional !== undefined && typeof value.provisional !== 'boolean') return null
  return { ...Object.fromEntries(fields.map(field => [field, value[field]])), status: value.status,
    ...(value.provisional === undefined ? {} : { provisional: value.provisional }) } as DashboardMarginTotal
}
function knownTotal(total: DashboardMarginTotal | null): total is DashboardMarginTotal {
  return Boolean(total && ['REAL', 'ESTIMADO'].includes(total.status)
    && finite(total.income) && finite(total.cost) && finite(total.margin) && finite(total.marginPct))
}

/** Presentation only: copy the published consolidated percentage, never product totals or a new formula. */
export function projectDashboardDurableMargin(presentation: DashboardDurablePresentation, period: string): DashboardRentabilidad {
  if (!presentation) return unavailable(period)
  const { publicationStatus: publication, payload } = presentation
  if (!publication || publication.pending !== false || typeof publication.servedRevision !== 'string'
    || !/^\d+$/.test(publication.servedRevision) || publication.servedRevision !== publication.currentRevision) return unavailable(period, pendingMessage)
  const summary = payload as FastSummary
  if (!summary || summary.period !== period || summary.selected?.month !== period || summary.revision !== publication.servedRevision) return unavailable(period, pendingMessage)
  const total = totalOf(summary.selected.total)
  if (!total) return unavailable(period)
  if (summary.selected.periodState?.state === 'ABIERTO' || total.status === 'PENDIENTE' || total.status === 'OBSERVADO_NO_CONSOLIDABLE') return unavailable(period, pendingMessage)
  if (!knownTotal(total)) return unavailable(period)
  const ytd = totalOf(summary.ytd?.total)
  return { state: 'ready', points: [{ month: period, value: total.marginPct,
    ...(total.provisional === undefined ? {} : { provisional: total.provisional }) }],
    total, ytd: knownTotal(ytd) ? ytd : null,
    message: 'Fuente: resumen durable mensual de Rentabilidad, total consolidado publicado. Sin recálculos.' }
}

/** Native live-session/owner guard, also required before every M2 summary read. */
export async function authorizeDashboardRentabilidad(context: DashboardContext): Promise<void> {
  if (!dashboardMarginOwnerAllowed(context)) throw new Error('DASHBOARD_OWNER_REQUIRED')
  // Preserve the native live-session guard before EVERY durable read.
  const { requireRentabilidadAdmin } = await import('../rentabilidad/auth')
  const auth = await requireRentabilidadAdmin()
  if ('error' in auth || auth.userId !== 3 || auth.userId !== context.principal.id || auth.session?.impersonation
    || auth.principal?.id !== 3 || !isArea4Owner(auth.principal)) throw new Error('DASHBOARD_SOURCE_DENIED')
}

/** Server adapter only. No cache, HTTP, Graph, writes, snapshot scan or twelve-report year reader. */
export async function readDashboardRentabilidad(context: DashboardContext): Promise<DashboardRentabilidad> {
  const period = new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', timeZone: 'Europe/Madrid' })
    .formatToParts(context.now)
  const month = `${period.find(p => p.type === 'year')!.value}-${period.find(p => p.type === 'month')!.value}`
  await authorizeDashboardRentabilidad(context)
  if (!/^2026-(0[1-9]|1[0-2])$/.test(month)) return unavailable(month, pendingMessage)
  // The native reader owns and proves its RepeatableRead / READ ONLY transaction.
  const { readDurableRuntimePresentation } = await import('../rentabilidad/durable-runtime-read')
  return projectDashboardDurableMargin(await readDurableRuntimePresentation(month, 'summary'), month)
}
