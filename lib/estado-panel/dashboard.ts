import type { DashboardModel, DashboardRow } from '@/lib/area4/dashboard-contract'
import type { PanelStatus, AlertGroup } from './types'
import { PANEL_STATUS_PATH } from './types'

function row(group: AlertGroup): DashboardRow {
  return { badge: group.count === null ? `≥ ${group.items.length.toLocaleString('es-ES')}` : group.count.toLocaleString('es-ES'), tone: group.key === 'returned-payment' ? 'a' : 'w',
    title: group.label, detail: group.detail, href: PANEL_STATUS_PATH, action: 'Revisar avisos' }
}

/** Pure projection. Never reuse the owner's summary in a role/person/acting preview. */
export function withPanelStatusSummary(model: DashboardModel, status: PanelStatus): DashboardModel {
  if (!model.owner || model.acting || model.previewingPerson || model.role !== 'superadmin'
    || (model.viewerId !== undefined && model.viewerId !== model.actorId)) return model
  const decisions = status.alerts.filter(group => (group.count ?? group.items.length) > 0
    && ['wrong-customer', 'pending-confirming'].includes(group.key)).map(row)
  const notices = status.alerts.filter(group => (group.count ?? group.items.length) > 0
    && !['wrong-customer', 'pending-confirming'].includes(group.key)).map(row)
  const attention = status.processes.filter(process => process.light !== 'green')
  if (attention.length) notices.push({ badge: String(attention.length), tone: attention.some(process => process.light === 'red') ? 'a' : 'w',
    title: 'Procesos por revisar', detail: attention.map(process => `${process.name}: ${process.result.toLocaleLowerCase('es-ES')}`).join(' · '),
    href: PANEL_STATUS_PATH, action: 'Ver estado del panel' })
  const unknown = status.alerts.filter(group => group.state === 'unavailable')
  if (unknown.length) notices.push({ badge: 'Sin dato', tone: 'w', title: `${unknown.length} ${unknown.length === 1 ? 'comprobación sin datos fiables' : 'comprobaciones sin datos fiables'}`,
    detail: 'No se puede asegurar que no haya incidencias. Abre Estado del panel para ver qué falta comprobar.', href: PANEL_STATUS_PATH, action: 'Ver qué falta' })
  return { ...model, columns: model.columns.map(column => column.map(block => {
    const additions = block.id === 'decisiones' ? decisions : block.id === 'avisos' ? notices : []
    return additions.length ? { ...block, state: 'ready' as const, message: undefined,
      rows: [...(block.rows || []), ...additions] } : block
  })) }
}

/** A failed monitor must not turn the existing Dashboard into an error page. */
export function withPanelStatusUnavailable(model: DashboardModel): DashboardModel {
  if (!model.owner || model.acting || model.previewingPerson || model.role !== 'superadmin'
    || (model.viewerId !== undefined && model.viewerId !== model.actorId)) return model
  const notice: DashboardRow = { badge: 'Sin dato', tone: 'w', title: 'No se ha podido comprobar el estado del panel',
    detail: 'Vuelve a abrir Estado del panel dentro de unos minutos. No sabemos si hay nuevos avisos.',
    href: PANEL_STATUS_PATH, action: 'Ver estado del panel' }
  return { ...model, columns: model.columns.map(column => column.map(block => block.id === 'avisos'
    ? { ...block, state: 'ready' as const, message: undefined, rows: [...(block.rows || []), notice] } : block)) }
}
