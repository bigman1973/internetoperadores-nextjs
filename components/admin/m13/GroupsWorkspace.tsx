'use client'

import * as React from 'react'
import { useEffect, useId, useRef, useState, type ComponentType, type FormEvent } from 'react'
import type { Company, Group, GroupCommand, GroupDetail, Proposal, Summary, Workspace } from '../../../lib/m13/types'

// Styles are scoped to .m13-workspace; the page can import m13.css without affecting other modules.
const endpoint = '/api/admin/finanzas/grupos'
const button = 'm13-button inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50'
const primary = `${button} m13-primary border-orange-600 bg-orange-600 text-white hover:bg-orange-700`
const field = 'm13-field block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900'
const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/

export function formatM13Money(cents: number | null): string {
  return cents === null ? 'Sin datos' : money.format(cents / 100)
}

export function currentM13Month(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function availableM13Companies(workspace: Workspace, groupId: string | null = null): Company[] {
  const occupied = new Set(workspace.groups.filter(group => group.id !== groupId).flatMap(group => group.companyIds))
  return workspace.companies.filter(company => !occupied.has(company.id) && (!company.groupId || company.groupId === groupId))
}

export function validateM13Group(name: string, companyIds: number[], available: Company[]): string | null {
  if (!name.trim()) return 'Escribe un nombre para el grupo.'
  if (companyIds.length < 2) return 'Selecciona al menos 2 empresas.'
  if (companyIds.length > 50) return 'Un grupo puede tener un máximo de 50 empresas.'
  if (new Set(companyIds).size !== companyIds.length) return 'La selección contiene empresas repetidas.'
  if (companyIds.some(id => !available.some(company => company.id === id))) return 'Una empresa ya pertenece a otro grupo o no está disponible. Recarga y revisa la selección.'
  return null
}

function backendMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (typeof record.error === 'string' && record.error.trim()) return record.error
  if (typeof record.message === 'string' && record.message.trim()) return record.message
  if (record.error && typeof record.error === 'object') {
    const nested = record.error as Record<string, unknown>
    if (typeof nested.message === 'string') return nested.message
  }
  return null
}

async function requestM13(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...init, headers: { Accept: 'application/json', ...init.headers } })
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new Error(backendMessage(data) || (response.status === 401 ? 'Tu sesión ha caducado. Vuelve a iniciar sesión.' : response.status === 403 ? 'No tienes permiso para realizar esta operación.' : `No se pudo completar la operación (${response.status}). Inténtalo de nuevo.`))
  if (!data || typeof data !== 'object') throw new Error('El servidor no ha devuelto datos válidos.')
  return data
}

// Validate the collections and permission flags before mounting any editable UI.
export async function fetchM13Workspace(signal?: AbortSignal): Promise<Workspace> {
  const data = await requestM13(endpoint, { signal }) as Workspace
  if (!Array.isArray(data.groups) || !Array.isArray(data.companies) || !Array.isArray(data.proposals) || !Array.isArray(data.warnings) || ['canManage', 'canConfirm', 'canExport', 'schemaReady'].some(key => typeof data[key as keyof Workspace] !== 'boolean')) throw new Error('La respuesta del espacio de grupos no es válida.')
  return data
}

export async function fetchM13Detail(id: string, month: string, signal?: AbortSignal): Promise<GroupDetail> {
  if (!monthPattern.test(month)) throw new Error('Selecciona un mes válido.')
  const data = await requestM13(`${endpoint}?${new URLSearchParams({ id, month })}`, { signal }) as GroupDetail
  if (!data.group || data.group.id !== id || data.month !== month || !data.total || !Array.isArray(data.companies) || !Array.isArray(data.summaries) || !Array.isArray(data.alerts) || !Array.isArray(data.services) || !Array.isArray(data.warnings)) throw new Error('La respuesta del detalle del grupo no es válida.')
  return data
}

export async function sendM13Command(command: GroupCommand, signal?: AbortSignal): Promise<void> {
  const data = await requestM13(endpoint, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) }) as { ok?: boolean }
  if (data.ok !== true) throw new Error(backendMessage(data) || 'El servidor no ha confirmado los cambios.')
}

export type M13ReportData = {
  title: string
  kind: 'client-profitability'
  filters: string[]
  sections: { title: string; text: string; sensitivity: 'internal' }[]
  tables: { title: string; columns: { key: string; label: string; sensitivity: 'internal' }[]; rows: Record<string, string | number | null>[] }[]
  allowClientVersion: false
}

export function buildM13PanelReport(detail: GroupDetail): M13ReportData {
  const euros = (cents: number | null) => cents === null ? null : cents / 100
  const columns = (items: [string, string][]) => items.map(([key, label]) => ({ key, label, sensitivity: 'internal' as const }))
  const summaryRow = (item: Summary): Record<string, string | number | null> => ({
    company: item.companyId === null ? 'Total del grupo' : item.name,
    invoices: item.invoiceCount, net: euros(item.billedNetCents), gross: euros(item.billedGrossCents),
    collected: euros(item.collectedCents), debt: euros(item.debtCents), contracts: item.activeContracts,
    margin: euros(item.marginCents), marginStatus: item.marginPending || item.marginCents === null ? 'Provisional' : 'Disponible',
  })
  const companyName = (id: number | null) => id === null ? 'Sin destino' : detail.companies.find(company => company.id === id)?.name || `Empresa ${id}`
  return {
    title: `Grupo ${detail.group.name} · ${detail.month}`,
    kind: 'client-profitability',
    filters: [`Grupo: ${detail.group.name}`, `Mes: ${detail.month}`, `Mes anterior de referencia: ${detail.previousMonth}`],
    sections: [
      { title: 'Alcance interno', text: 'Informe de grupo para uso interno. No admite versión cliente. Importes expresados en EUR; los valores nulos significan Sin datos, nunca cero.', sensitivity: 'internal' },
      { title: 'Criterio de importes', text: 'Facturación neta y margen: sin IVA. Facturación total, cobrado y deuda: con IVA. Cobrado es total menos saldo pendiente de las facturas emitidas en el mes; no son movimientos bancarios recibidos en el mes. Deuda es el saldo actual de las facturas emitidas hasta el mes elegido, no una foto histórica.', sensitivity: 'internal' },
      { title: 'Foto de rentabilidad', text: detail.sourceAt ? `Fecha de la foto de rentabilidad: ${detail.sourceAt}. No indica la actualización de facturas ni contratos.` : 'Sin fecha de foto de rentabilidad disponible.', sensitivity: 'internal' },
      { title: 'Margen', text: detail.total.marginCents === null ? 'Sin datos. Margen provisional: faltan datos para calcularlo.' : detail.total.marginPending ? 'Margen provisional; hay datos pendientes.' : 'Margen disponible según los datos de origen.', sensitivity: 'internal' },
      { title: 'Notas del grupo', text: detail.group.notes || 'Sin notas.', sensitivity: 'internal' },
      { title: 'Advertencias de datos', text: detail.warnings.length ? detail.warnings.join('\n') : 'Sin advertencias de datos.', sensitivity: 'internal' },
    ],
    tables: [
      { title: 'Resumen por empresa y total', columns: columns([['company', 'Empresa'], ['invoices', 'Facturas del mes'], ['net', 'Facturado neto · sin IVA (EUR)'], ['gross', 'Facturado total · con IVA (EUR)'], ['collected', 'Cobrado de facturas del mes · con IVA (EUR)'], ['debt', 'Deuda acumulada · con IVA (EUR)'], ['contracts', 'Contratos activos'], ['margin', 'Margen · sin IVA (EUR)'], ['marginStatus', 'Estado del margen']]), rows: [...detail.summaries.map(summaryRow), summaryRow(detail.total)] },
      { title: 'Empresas del grupo', columns: columns([['company', 'Empresa'], ['nif', 'NIF'], ['code', 'Código']]), rows: detail.companies.map(company => ({ company: company.name, nif: company.nif, code: company.code })) },
      { title: 'Avisos', columns: columns([['type', 'Tipo'], ['severity', 'Gravedad'], ['title', 'Aviso'], ['detail', 'Detalle'], ['from', 'Empresa origen'], ['to', 'Empresa destino'], ['service', 'Servicio'], ['evidence', 'Evidencias']]), rows: detail.alerts.map(alert => ({ type: alert.type, severity: alert.severity === 'danger' ? 'Alta' : 'Advertencia', title: alert.title, detail: alert.detail, from: companyName(alert.fromCompanyId), to: companyName(alert.toCompanyId), service: alert.serviceKey, evidence: alert.evidence.join('\n') })) },
      { title: 'Contratos y servicios', columns: columns([['company', 'Empresa'], ['service', 'Servicio'], ['key', 'Referencia'], ['status', 'Estado'], ['start', 'Inicio'], ['end', 'Fin'], ['quantity', 'Cantidad'], ['price', 'Precio · sin IVA (EUR)']]), rows: detail.services.map(service => ({ company: companyName(service.companyId), service: service.label, key: service.key, status: service.active ? 'Activo' : 'Inactivo', start: service.start, end: service.end, quantity: service.quantity, price: euros(service.priceCents) })) },
    ],
    allowClientVersion: false,
  }
}

// The owner can pass a client component adapter to M11; no M11 dependency or export implementation here.
export type M13ReportBridgeComponent = ComponentType<{ report: M13ReportData }>
export function M13ReportData({ detail, Bridge }: { detail: GroupDetail; Bridge?: M13ReportBridgeComponent }) {
  if (Bridge) return <Bridge report={buildM13PanelReport(detail)} />
  return <p className="m13-report-note rounded-lg bg-slate-100 p-3 text-sm text-slate-600">Informe interno disponible para este detalle. La exportación se realiza desde la barra M11; no se ofrece versión cliente.</p>
}

export function M13Warnings({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null
  return <aside className="m13-warning rounded-xl border border-amber-300 bg-amber-50 p-4" aria-label="Advertencias de datos"><h3 className="font-semibold text-amber-950">Advertencias de datos</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-950">{warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul></aside>
}

export function M13SummaryCards({ summary }: { summary: Summary }) {
  const items = [
    ['Facturado neto · sin IVA', formatM13Money(summary.billedNetCents)],
    ['Facturado total · con IVA', formatM13Money(summary.billedGrossCents)],
    ['Cobrado de facturas del mes · con IVA', formatM13Money(summary.collectedCents)],
    ['Deuda acumulada · con IVA', formatM13Money(summary.debtCents)],
    ['Margen · sin IVA', formatM13Money(summary.marginCents)],
    ['Contratos activos', String(summary.activeContracts)],
  ]
  return <dl className="m13-metrics grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{items.map(([label, value], index) => <div key={label} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4"><dt className="text-sm text-slate-600">{label}</dt><dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</dd>{index === 4 && (summary.marginPending || summary.marginCents === null) && <p className="mt-1 text-xs font-medium text-amber-800">Provisional · {summary.marginCents === null ? 'faltan datos' : 'datos pendientes'}</p>}</div>)}</dl>
}

export function M13GroupDetail({ detail }: { detail: GroupDetail }) {
  const name = (id: number | null) => id === null ? 'Sin destino' : detail.companies.find(company => company.id === id)?.name || `Empresa ${id}`
  return <div className="space-y-5">
    <M13Warnings warnings={detail.warnings} />
    <section aria-label="Total del grupo" className="space-y-3"><h3 className="text-lg font-semibold">Total del grupo · {detail.month}</h3><M13SummaryCards summary={detail.total} /><p className="text-sm text-slate-600">Facturación emitida en el mes seleccionado. Cobrado: total menos saldo pendiente de esas facturas; no son los movimientos bancarios del mes. Deuda: saldo actual de facturas emitidas hasta este mes, con IVA. {detail.total.invoiceCount} facturas del mes.</p></section>
    <section aria-label="Resumen por empresa"><h3 className="mb-3 text-lg font-semibold">Resumen por empresa</h3>{detail.summaries.length === 0 ? <p className="m13-empty">Sin datos de resumen por empresa para este mes.</p> : <div className="space-y-3">{detail.summaries.map(summary => <article key={summary.companyId ?? summary.name} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><h4 className="mb-3 font-semibold">{summary.name}</h4><M13SummaryCards summary={summary} /><p className="mt-2 text-sm text-slate-600">{summary.invoiceCount} facturas del mes</p></article>)}</div>}</section>
    <section aria-label="Avisos del grupo"><h3 className="mb-3 text-lg font-semibold">Avisos <span className="text-sm font-normal text-slate-500">({detail.alerts.length})</span></h3>{detail.alerts.length === 0 ? <p className="m13-empty">No hay avisos para este mes.</p> : <ul className="space-y-3">{detail.alerts.map(alert => <li key={alert.id} className={`rounded-xl border p-4 ${alert.severity === 'danger' ? 'border-red-300 bg-red-50' : 'border-amber-300 bg-amber-50'}`}><h4 className="font-semibold">{alert.title}</h4><p className="mt-1 text-sm">{alert.detail}</p><p className="mt-2 text-sm text-slate-700">Origen: {name(alert.fromCompanyId)}{alert.toCompanyId !== null && ` · Destino: ${name(alert.toCompanyId)}`}</p><p className="text-xs text-slate-600">Servicio: {alert.serviceKey} · {alert.severity === 'danger' ? 'Prioridad alta' : 'Advertencia'}</p>{alert.evidence.length > 0 && <details className="mt-2 text-sm"><summary className="cursor-pointer">Ver evidencias ({alert.evidence.length})</summary><ul className="mt-2 list-disc space-y-1 pl-5">{alert.evidence.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}</li>)}</ul>}</section>
    <section aria-label="Contratos y servicios"><h3 className="mb-3 text-lg font-semibold">Contratos y servicios</h3>{detail.services.length === 0 ? <p className="m13-empty">Sin contratos o servicios disponibles.</p> : <ul className="grid gap-3 sm:grid-cols-2">{detail.services.map(service => <li key={service.id} className="min-w-0 rounded-xl border border-slate-200 p-4"><h4 className="font-semibold">{service.label}</h4><p className="text-sm text-slate-600">{name(service.companyId)}</p><dl className="m13-service-data mt-3 grid grid-cols-2 gap-2 text-sm"><div><dt className="text-slate-500">Estado</dt><dd>{service.active ? 'Activo' : 'Inactivo'}</dd></div><div><dt className="text-slate-500">Cantidad</dt><dd>{service.quantity ?? 'Sin datos'}</dd></div><div><dt className="text-slate-500">Precio · sin IVA</dt><dd>{formatM13Money(service.priceCents)}</dd></div><div><dt className="text-slate-500">Inicio / fin</dt><dd>{service.start ?? 'Sin datos'} / {service.end ?? 'Sin datos'}</dd></div></dl><p className="mt-2 text-xs text-slate-500">Referencia: {service.key}</p></li>)}</ul>}</section>
    <section aria-label="Empresas del grupo"><h3 className="mb-3 text-lg font-semibold">Empresas del grupo</h3><ul className="space-y-2 text-sm">{detail.companies.map(company => <li key={company.id}><strong>{company.name}</strong> · NIF: {company.nif ?? 'Sin datos'}{company.code ? ` · Código: ${company.code}` : ''}</li>)}</ul>{detail.group.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">Notas: {detail.group.notes}</p>}</section>
    <p className="text-xs text-slate-500">Mes anterior de referencia: {detail.previousMonth}. {detail.sourceAt ? `Foto de rentabilidad: ${detail.sourceAt}` : 'Sin fecha de foto de rentabilidad.'}</p>
  </div>
}

export function M13GroupEditor({ workspace, group, busy = false, onSave, onCancel }: { workspace: Workspace; group: Group | null; busy?: boolean; onSave: (command: GroupCommand) => Promise<boolean>; onCancel: () => void }) {
  const id = useId()
  const [name, setName] = useState(group?.name ?? '')
  const [notes, setNotes] = useState(group?.notes ?? '')
  const [companyIds, setCompanyIds] = useState<number[]>(group?.companyIds ?? [])
  const [search, setSearch] = useState('')
  const [error, setError] = useState<string | null>(null)
  const available = availableM13Companies(workspace, group?.id ?? null)
  const normalized = search.trim().toLocaleLowerCase('es')
  const visible = available.filter(company => `${company.name} ${company.nif ?? ''} ${company.code ?? ''}`.toLocaleLowerCase('es').includes(normalized))
  const selected = new Set(companyIds)
  const locked = busy || !workspace.canManage || !workspace.schemaReady

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked) return
    const validation = validateM13Group(name, companyIds, available)
    setError(validation)
    if (validation) return
    const common = { name: name.trim(), notes, companyIds }
    await onSave(group ? { action: 'update', id: group.id, version: group.version, ...common } : { action: 'create', ...common })
  }

  return <section className="rounded-xl border border-orange-200 bg-white p-4" aria-labelledby={`${id}-title`}><h3 id={`${id}-title`} className="mb-3 text-lg font-semibold">{group ? 'Editar grupo' : 'Crear grupo'}</h3><form onSubmit={submit} className="space-y-4"><fieldset disabled={locked} className="min-w-0 space-y-4"><div><label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium">Nombre del grupo</label><input id={`${id}-name`} className={field} required value={name} onChange={event => setName(event.target.value)} /></div><div><label htmlFor={`${id}-notes`} className="mb-1 block text-sm font-medium">Notas</label><textarea id={`${id}-notes`} className={field} rows={3} value={notes} onChange={event => setNotes(event.target.value)} /></div><fieldset className="min-w-0"><legend className="mb-1 text-sm font-medium">Empresas del grupo · {companyIds.length}/50 seleccionadas</legend><p id={`${id}-help`} className="mb-3 text-sm text-slate-600">Selecciona entre 2 y 50 empresas. No se muestran las que pertenecen a otros grupos.</p><label htmlFor={`${id}-search`} className="mb-1 block text-sm font-medium">Buscar empresas por nombre, NIF o código</label><input type="search" id={`${id}-search`} className={field} value={search} onChange={event => setSearch(event.target.value)} /><p className="my-2 text-sm text-slate-600" aria-live="polite">{companyIds.length} seleccionadas; {visible.length} disponibles en esta búsqueda.</p>{companyIds.length > 0 && <div className="m13-selected mb-3 flex flex-wrap gap-2" aria-label="Empresas seleccionadas">{companyIds.map(companyId => <button type="button" key={companyId} className={`${button} px-3 text-xs`} aria-label={`Quitar ${workspace.companies.find(company => company.id === companyId)?.name ?? `empresa ${companyId}`}`} onClick={() => setCompanyIds(previous => previous.filter(value => value !== companyId))}>{workspace.companies.find(company => company.id === companyId)?.name ?? `Empresa ${companyId}`} · Quitar</button>)}</div>}<ul className="m13-company-picker max-h-72 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2" aria-describedby={`${id}-help`}>{visible.map(company => <li key={company.id}><label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-slate-50"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-orange-600" checked={selected.has(company.id)} disabled={locked || (!selected.has(company.id) && companyIds.length >= 50)} onChange={event => setCompanyIds(previous => event.target.checked ? [...previous, company.id] : previous.filter(value => value !== company.id))} /><span className="min-w-0 text-sm"><span className="block font-medium">{company.name}</span><span className="text-slate-500">{company.nif ?? 'Sin NIF'}{company.code ? ` · ${company.code}` : ''}</span></span></label></li>)}{visible.length === 0 && <li className="p-3 text-sm text-slate-600">No hay empresas disponibles para esta búsqueda.</li>}</ul></fieldset></fieldset>{error && <p role="alert" className="m13-error">{error}</p>}<div className="m13-actions flex flex-wrap gap-2"><button type="submit" disabled={locked} className={primary}>{busy ? 'Guardando…' : group ? 'Guardar cambios' : 'Crear grupo'}</button><button type="button" disabled={busy} className={button} onClick={onCancel}>Cancelar</button></div></form></section>
}

export function M13ProposalCard({ proposal, workspace, busy = false, onCommand }: { proposal: Proposal; workspace: Workspace; busy?: boolean; onCommand: (command: GroupCommand) => Promise<boolean> }) {
  const id = useId()
  const existing = workspace.groups.find(group => group.id === proposal.existingGroupId)
  const [name, setName] = useState(existing?.name ?? proposal.suggestedName)
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const combinedIds = [...new Set([...(existing?.companyIds ?? []), ...proposal.companyIds])]
  const allowed = workspace.schemaReady && workspace.canConfirm
  const unavailable = Boolean(proposal.existingGroupId && !existing)
  async function confirm(event: FormEvent) {
    event.preventDefault()
    if (!allowed || busy) return
    const validation = unavailable ? 'El grupo sugerido ya no está disponible. Recarga los datos.' : validateM13Group(name, combinedIds, availableM13Companies(workspace, proposal.existingGroupId))
    setError(validation)
    if (!validation) await onCommand({ action: 'confirm', proposalKey: proposal.key, name: name.trim(), notes })
  }
  return <article className="min-w-0 rounded-xl border border-slate-200 bg-white p-4"><h4 className="font-semibold">{proposal.suggestedName}</h4><p className="mt-1 text-sm text-slate-600">{existing ? `Ampliar el grupo «${existing.name}» conservando sus empresas actuales.` : 'Propuesta de nuevo grupo.'} Confianza {proposal.confidence === 'high' ? 'alta' : 'media'} · {combinedIds.length} empresas.</p><ul className="my-3 list-disc space-y-1 pl-5 text-sm">{proposal.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul><p className="mb-3 text-sm">Empresas: {combinedIds.map(companyId => workspace.companies.find(company => company.id === companyId)?.name ?? `Empresa ${companyId}`).join(', ')}</p>{allowed ? <form onSubmit={confirm} className="space-y-3"><fieldset disabled={busy} className="min-w-0 space-y-3"><div><label className="mb-1 block text-sm font-medium" htmlFor={`${id}-name`}>Nombre al confirmar</label><input id={`${id}-name`} className={field} value={name} onChange={event => setName(event.target.value)} required /></div><div><label className="mb-1 block text-sm font-medium" htmlFor={`${id}-notes`}>Notas de la propuesta</label><textarea id={`${id}-notes`} className={field} rows={2} value={notes} onChange={event => setNotes(event.target.value)} /></div><div className="m13-actions flex flex-wrap gap-2"><button className={primary} type="submit">Confirmar propuesta</button><button className={button} type="button" onClick={() => { if (!busy) void onCommand({ action: 'dismiss', proposalKey: proposal.key }) }}>Descartar propuesta</button></div></fieldset>{error && <p role="alert" className="m13-error">{error}</p>}</form> : <p className="text-sm text-slate-600">{workspace.schemaReady ? 'Solo Víctor, con permiso de confirmación, puede confirmar o descartar propuestas.' : 'Las propuestas no se pueden modificar hasta que el esquema esté listo.'}</p>}</article>
}

export function M13DeleteDialog({ group, busy = false, onDelete, onCancel }: { group: Group; busy?: boolean; onDelete: () => void; onCancel: () => void }) {
  const id = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancel.current?.focus() }, [])
  return <section role="dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} className="m13-delete-dialog rounded-xl border-2 border-red-300 bg-red-50 p-4" onKeyDown={event => { if (event.key === 'Escape' && !busy) onCancel() }}><h3 id={`${id}-title`} className="text-lg font-semibold text-red-950">¿Eliminar el grupo «{group.name}»?</h3><p id={`${id}-description`} className="mt-2 text-sm text-red-950">Se borrará la agrupación y las empresas dejarán de pertenecer a este grupo. No se eliminarán empresas, facturas ni contratos. Esta acción no se puede deshacer.</p><div className="m13-actions mt-4 flex flex-wrap gap-2"><button ref={cancel} type="button" className={button} disabled={busy} onClick={onCancel}>Cancelar eliminación</button><button type="button" className={`${button} border-red-700 bg-red-700 text-white hover:bg-red-800`} disabled={busy} onClick={onDelete}>{busy ? 'Eliminando…' : 'Sí, eliminar grupo'}</button></div></section>
}

export type GroupsWorkspaceProps = {
  initialWorkspace?: Workspace
  initialDetail?: GroupDetail
  initialMonth?: string
  ReportBridge?: M13ReportBridgeComponent
}

export default function GroupsWorkspace({ initialWorkspace, initialDetail, initialMonth, ReportBridge }: GroupsWorkspaceProps = {}) {
  const id = useId()
  const [workspace, setWorkspace] = useState<Workspace | null>(initialWorkspace ?? null)
  const [detail, setDetail] = useState<GroupDetail | null>(initialDetail ?? null)
  const [selectedId, setSelectedId] = useState(initialDetail?.group.id ?? '')
  const [month, setMonth] = useState(initialMonth ?? initialDetail?.month ?? currentM13Month)
  const [search, setSearch] = useState('')
  const [workspaceLoading, setWorkspaceLoading] = useState(!initialWorkspace)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [workspaceError, setWorkspaceError] = useState<string | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<'create' | Group | null>(null)
  const [deleteGroup, setDeleteGroup] = useState<Group | null>(null)
  const [refresh, setRefresh] = useState(0)
  const lock = useRef(false)
  const mounted = useRef(true)
  const workspaceRequest = useRef<AbortController | null>(null)
  const detailRequest = useRef<AbortController | null>(null)
  const mutationRequest = useRef<AbortController | null>(null)
  const loadedDetailKey = useRef(initialDetail ? `${initialDetail.group.id}:${initialDetail.month}` : '')
  const detailTarget = `${selectedId}:${month}`

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; workspaceRequest.current?.abort(); detailRequest.current?.abort(); mutationRequest.current?.abort() }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    workspaceRequest.current = controller
    setWorkspaceLoading(true)
    setWorkspaceError(null)
    void fetchM13Workspace(controller.signal).then(data => {
      if (controller.signal.aborted) return
      setWorkspace(data)
      setSelectedId(previous => data.schemaReady && data.groups.some(group => group.id === previous) ? previous : '')
      if (!data.schemaReady) { setDetail(null); setEditor(null); setDeleteGroup(null) }
    }).catch(error => { if (!controller.signal.aborted) setWorkspaceError(error instanceof Error ? error.message : 'No se pudieron cargar los grupos.') }).finally(() => { if (!controller.signal.aborted) setWorkspaceLoading(false) })
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    if (lock.current || workspaceLoading) return
    if (!selectedId || !workspace?.schemaReady) { setDetail(null); setDetailLoading(false); return }
    if (loadedDetailKey.current === detailTarget && detail) return
    const controller = new AbortController()
    detailRequest.current = controller
    setDetailLoading(true)
    setDetail(null)
    setDetailError(null)
    void fetchM13Detail(selectedId, month, controller.signal).then(data => {
      if (!controller.signal.aborted) { loadedDetailKey.current = detailTarget; setDetail(data) }
    }).catch(error => { if (!controller.signal.aborted) setDetailError(error instanceof Error ? error.message : 'No se pudo cargar el detalle.') }).finally(() => { if (!controller.signal.aborted) setDetailLoading(false) })
    return () => controller.abort()
    // detail is intentionally not a dependency: completion of a read must not abort/restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, month, workspace?.schemaReady, workspaceLoading, refresh])

  async function mutate(command: GroupCommand): Promise<boolean> {
    if (lock.current || workspaceLoading || !workspace?.schemaReady) return false
    const allowed = command.action === 'confirm' || command.action === 'dismiss' ? workspace.canConfirm : workspace.canManage
    if (!allowed) { setMutationError('No tienes permiso para realizar esta operación.'); return false }
    lock.current = true
    setBusy(true)
    setMutationError(null)
    setNotice('')
    workspaceRequest.current?.abort()
    detailRequest.current?.abort()
    const controller = new AbortController()
    mutationRequest.current = controller
    let saved = false
    try {
      await sendM13Command(command, controller.signal)
      saved = true
      if (!mounted.current) return true
      setEditor(null)
      setDeleteGroup(null)
      loadedDetailKey.current = ''
      setDetail(null)
      setWorkspaceLoading(true)
      const updated = await fetchM13Workspace(controller.signal)
      if (!mounted.current) return true
      setWorkspace(updated)
      setWorkspaceError(null)
      const targetProposal = command.action === 'confirm' ? workspace.proposals.find(proposal => proposal.key === command.proposalKey) : null
      const newGroup = updated.groups.find(group => !workspace.groups.some(previous => previous.id === group.id))
      const desiredId = command.action === 'delete' && command.id === selectedId ? '' : command.action === 'create' ? newGroup?.id ?? selectedId : command.action === 'confirm' ? targetProposal?.existingGroupId ?? newGroup?.id ?? selectedId : selectedId
      const nextId = updated.schemaReady && updated.groups.some(group => group.id === desiredId) ? desiredId : ''
      setSelectedId(nextId)
      setDetailError(null)
      if (nextId) {
        setDetailLoading(true)
        const updatedDetail = await fetchM13Detail(nextId, month, controller.signal)
        if (!mounted.current) return true
        loadedDetailKey.current = `${nextId}:${month}`
        setDetail(updatedDetail)
      }
      setNotice('Cambios guardados. Datos recargados.')
      return true
    } catch (error) {
      if (mounted.current && !controller.signal.aborted) {
        const message = error instanceof Error ? error.message : 'No se pudo completar la operación.'
        setMutationError(saved ? `Los cambios se guardaron, pero no se pudieron recargar los datos. No repitas la operación. ${message}` : message)
      }
      return saved
    } finally {
      lock.current = false
      if (mounted.current) { setBusy(false); setWorkspaceLoading(false); setDetailLoading(false) }
    }
  }

  function retry() {
    if (lock.current) return
    loadedDetailKey.current = ''
    setMutationError(null)
    setDetailError(null)
    setRefresh(previous => previous + 1)
  }

  const locked = busy || workspaceLoading
  const normalized = search.trim().toLocaleLowerCase('es')
  const groups = workspace?.groups.filter(group => `${group.name} ${group.notes} ${group.companyIds.map(companyId => workspace.companies.find(company => company.id === companyId)?.name ?? '').join(' ')}`.toLocaleLowerCase('es').includes(normalized)) ?? []
  const shownDetail = detail && detail.group.id === selectedId && detail.month === month && workspace?.schemaReady ? detail : null

  return <div className="m13-workspace min-w-0 space-y-5 text-slate-900">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-orange-700">Finanzas · M13</p><h2 className="text-2xl font-semibold">Grupos de empresas</h2><p className="mt-1 text-sm text-slate-600">Facturación, cobrado, deuda, contratos y margen de las empresas del grupo.</p></div><button className={button} type="button" disabled={locked} onClick={retry}>Recargar datos</button></header>
    <div className="m13-toolbar flex flex-wrap items-end gap-3"><div className="min-w-0 flex-1"><label htmlFor={`${id}-month`} className="mb-1 block text-sm font-medium">Mes del informe</label><input id={`${id}-month`} className={field} type="month" value={month} disabled={locked} onChange={event => { if (monthPattern.test(event.target.value)) { setMonth(event.target.value); setNotice('') } }} /></div>{workspace?.schemaReady && workspace.canManage && <button className={primary} type="button" disabled={locked || Boolean(editor) || Boolean(deleteGroup)} onClick={() => { setMutationError(null); setEditor('create') }}>Crear grupo</button>}</div>
    <div aria-live="polite" aria-atomic="true">{workspaceLoading && <p role="status" className="text-sm text-slate-600">{busy ? 'Recargando datos…' : 'Cargando grupos…'}</p>}{busy && !workspaceLoading && <p role="status" className="text-sm text-slate-600">Guardando cambios…</p>}{notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}</div>
    {(workspaceError || mutationError) && <div role="alert" className="m13-error space-y-2">{workspaceError && <p>{workspaceError}</p>}{mutationError && <p>{mutationError}</p>}<button className={button} disabled={locked} type="button" onClick={retry}>Reintentar carga</button></div>}
    {workspace && <>
      <M13Warnings warnings={workspace.warnings} />
      {!workspace.schemaReady ? <section className="m13-warning rounded-xl border border-amber-300 bg-amber-50 p-4" role="status"><h3 className="font-semibold">El esquema de grupos no está preparado</h3><p className="mt-2 text-sm">Los datos no están disponibles y la edición está desactivada. Administración debe preparar el esquema antes de crear grupos o confirmar propuestas.</p></section> : <>
        {!workspace.canManage && <p className="text-sm text-slate-600">Vista de consulta. Solo Superadmin, con permiso de gestión, puede crear, editar o eliminar grupos.</p>}
        {editor && workspace.canManage && <M13GroupEditor key={editor === 'create' ? 'create' : `${editor.id}:${editor.version}`} workspace={workspace} group={editor === 'create' ? null : editor} busy={locked} onSave={mutate} onCancel={() => { setEditor(null); setMutationError(null) }} />}
        {deleteGroup && workspace.canManage && <M13DeleteDialog group={deleteGroup} busy={locked} onCancel={() => { setDeleteGroup(null); setMutationError(null) }} onDelete={() => { void mutate({ action: 'delete', id: deleteGroup.id, version: deleteGroup.version }) }} />}
        <div className="m13-layout grid min-w-0 gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="min-w-0 rounded-xl border border-slate-200 bg-white p-4" aria-label="Lista de grupos"><label htmlFor={`${id}-search`} className="mb-2 block text-sm font-medium">Buscar grupos o empresas</label><input id={`${id}-search`} type="search" className={field} value={search} onChange={event => setSearch(event.target.value)} /><p className="my-3 text-sm text-slate-500" aria-live="polite">{groups.length} de {workspace.groups.length} grupos</p>{groups.length === 0 ? <p className="m13-empty">{workspace.groups.length === 0 ? 'Todavía no hay grupos de empresas.' : 'No hay grupos para esta búsqueda.'}</p> : <ul className="space-y-2">{groups.map(group => <li key={group.id}><button type="button" disabled={locked || Boolean(editor) || Boolean(deleteGroup)} aria-pressed={selectedId === group.id} className={`m13-group-option min-h-11 w-full rounded-lg border p-3 text-left ${selectedId === group.id ? 'border-orange-400 bg-orange-50' : 'border-slate-200 hover:bg-slate-50'}`} onClick={() => { setSelectedId(group.id); setDetailError(null); setMutationError(null); setNotice('') }}><span className="block font-semibold">{group.name}</span><span className="text-sm text-slate-600">{group.companyIds.length} empresas</span></button></li>)}</ul>}</aside>
          <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4" aria-label="Detalle del grupo" aria-busy={detailLoading}>
            {detailLoading && <p role="status" className="text-sm text-slate-600">Cargando detalle del grupo…</p>}
            {detailError && <div role="alert" className="m13-error"><p>{detailError}</p><button className={`${button} mt-2`} type="button" disabled={locked} onClick={retry}>Reintentar detalle</button></div>}
            {!selectedId && !detailLoading && <p className="m13-empty">Selecciona un grupo para consultar su detalle y su informe mensual.</p>}
            {shownDetail && !detailLoading && <><div className="mb-5 flex flex-wrap items-start justify-between gap-3"><h3 className="min-w-0 text-xl font-semibold">{shownDetail.group.name}</h3>{workspace.canManage && <div className="m13-actions flex flex-wrap gap-2"><button type="button" className={button} disabled={locked || Boolean(editor) || Boolean(deleteGroup)} onClick={() => { setMutationError(null); setEditor(shownDetail.group) }}>Editar grupo</button><button type="button" className={`${button} text-red-700`} disabled={locked || Boolean(editor) || Boolean(deleteGroup)} onClick={() => { setMutationError(null); setDeleteGroup(shownDetail.group) }}>Eliminar grupo</button></div>}</div><M13GroupDetail detail={shownDetail} />{workspace.canExport ? <div className="mt-5"><M13ReportData detail={shownDetail} Bridge={ReportBridge} /></div> : <p className="mt-5 text-sm text-slate-500">No tienes permiso para exportar informes.</p>}</>}
          </section>
        </div>
        <section aria-label="Propuestas de agrupación"><h3 className="mb-3 text-lg font-semibold">Propuestas de agrupación</h3>{workspace.proposals.length === 0 ? <p className="m13-empty">No hay propuestas pendientes.</p> : <div className="grid min-w-0 gap-3 xl:grid-cols-2">{workspace.proposals.map(proposal => <M13ProposalCard key={proposal.key} proposal={proposal} workspace={workspace} busy={locked || Boolean(editor) || Boolean(deleteGroup)} onCommand={mutate} />)}</div>}</section>
      </>}
    </>}
  </div>
}
