'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { M12Block, M12Event, M12Header, M12Response } from '@/lib/m12/types'
import { useRole } from '../RoleContext'
import { useActuation } from '@/components/impersonation/ActuationProvider'
import { BLOCK_LABELS, BLOCK_ORDER, blockAllowed } from './contract'
import { useCustomerRecord, type BlockState } from './useCustomerRecord'
import BlockContent, { date, money, Notice } from './BlockContent'
import ReportActions, { CustomerRecordReportProvider } from './ReportActions'
import { buildCustomerReport, requiredReportBlocks, type CustomerPanelReportData } from './report-data'
import { relatedCustomerEvents } from './timeline'

export type CustomerRecordProps = {
  id: string
  /** Semilla SSR informativa: nunca autoriza ni evita verificar principal. */
  initialHeader?: M12Header
  /** Insertar aquí el ReportBridge M11 del padre; no se importa M11 en este módulo. */
  reportActions?: ReactNode
  /** Payload M11 memoizado, null hasta disponer de todos los bloques autorizados. */
  onReportData?: (data: CustomerPanelReportData | null) => void
}

function Skeleton({ label }: { label: string }) {
  return <div role="status" aria-label={label} className="min-w-0 space-y-3 py-2"><span className="text-sm text-slate-500">{label}</span><div aria-hidden="true" className="space-y-3 motion-safe:animate-pulse"><div className="h-3 w-2/3 rounded bg-slate-100" /><div className="h-3 w-full rounded bg-slate-100" /><div className="h-3 w-1/2 rounded bg-slate-100" /></div></div>
}
const buttonClass = 'inline-flex min-h-11 items-center rounded-xl border border-orange-200 px-4 py-2 text-sm font-semibold text-orange-800 hover:bg-orange-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-600'

function DeferredSection({ block, state, header, load, canRegisterActivity, relatedEvents, onNoteSaved }: { block: M12Block; state: BlockState; header: M12Header; load: (block: M12Block) => void; canRegisterActivity: boolean; relatedEvents: M12Event[]; onNoteSaved: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (typeof IntersectionObserver === 'undefined') { load(block); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { load(block); observer.disconnect() }
    }, { rootMargin: '150px 0px', threshold: 0 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [block, load])

  const outlookVisible = block !== 'correos' || (state.status === 'ready' && (state.response as M12Response<'correos'> | undefined)?.datos.visible === true)
  if (!outlookVisible) return <div ref={ref} className="min-w-0" data-m12-deferred="correos">
    {state.status === 'error' && <div role="alert" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600"><p>No se ha podido cargar una consulta opcional.</p><button type="button" className={`${buttonClass} mt-3`} onClick={() => load(block)}>Reintentar consulta</button></div>}
  </div>
  return <section ref={ref} id={`m12-${block}`} aria-labelledby={`m12-title-${block}`} aria-busy={state.status === 'loading' || state.status === 'queued'} className="min-w-0 scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
    <div className="mb-4 flex min-w-0 flex-wrap items-baseline justify-between gap-2"><h2 id={`m12-title-${block}`} className="text-lg font-semibold text-slate-900">{BLOCK_LABELS[block]}</h2>{state.status === 'ready' && <p className="text-xs text-slate-500">Actualizado: {date(state.response?.actualizado)}</p>}</div>
    {(state.status === 'idle' || state.status === 'queued' || state.status === 'loading') && <Skeleton label={state.status === 'idle' ? 'Se cargará al acercarte a este bloque.' : state.status === 'queued' ? 'En cola de carga…' : 'Cargando datos…'} />}
    {state.status === 'error' && <div role="alert" className="space-y-3"><Notice>{state.error || 'No se han podido cargar estos datos.'}</Notice><button type="button" className={buttonClass} onClick={() => load(block)}>Reintentar {BLOCK_LABELS[block].toLowerCase()}</button></div>}
    {state.status === 'ready' && state.response && <BlockContent header={header} response={state.response} canRegisterActivity={canRegisterActivity} relatedEvents={relatedEvents} onNoteSaved={onNoteSaved} />}
  </section>
}

/** La clave remonta todo el estado antes de pintar otra identidad, incluso A→B→A. */
export default function CustomerRecord(props: CustomerRecordProps) {
  const role = useRole()
  const actuation = useActuation()
  const localPreview = role.isViewingAs && !role.hasVerifiedActingSeed
    && !(actuation.active && actuation.active.targetId === role.effectiveUserId)
  const blocked = role.permissionsSnapshotPending === true || !role.permisosLoaded || Boolean(role.permisosError)
    || role.effectiveUserId == null || actuation.loading || localPreview
  const scope = JSON.stringify([
    props.id, role.effectiveUserId, role.effectiveRole, role.activeRole, role.isViewingAs, role.isViewingAsUser,
    role.viewingUser?.id, role.permissionsSnapshotPending, role.permisosLoaded, role.permisosError,
    role.hasVerifiedActingSeed, role.tienePermisosGranulares,
    role.permisosGranulares, role.surfacePermissions,
    actuation.active?.sessionId, actuation.active?.targetId, actuation.isActing, actuation.loading,
  ])
  // También retira del wrapper/barra cualquier informe anterior mientras se verifica.
  useEffect(() => { if (blocked) props.onReportData?.(null) }, [blocked, props.onReportData, scope])
  if (blocked) return <div className="w-full min-w-0 max-w-full rounded-2xl border border-slate-200 bg-white p-5" role="status"><h1 className="text-xl font-semibold text-slate-900">Ficha de cliente</h1><p className="mt-3 text-sm text-slate-600">{localPreview ? 'La previsualización local no permite consultar esta ficha. Sal de la previsualización para continuar.' : role.permisosError ? 'No se ha podido verificar el acceso. Revisa tu sesión antes de consultar la ficha.' : 'Verificando la identidad efectiva y sus permisos…'}</p></div>
  return <ScopedRecord key={scope} {...props} impersonating={role.isViewingAs || actuation.isActing} canWriteCrm={role.hasAreaAccess('admin.crm.empresas', 'escritura')} />
}

function ScopedRecord({ id, initialHeader, reportActions, onReportData, impersonating, canWriteCrm }: CustomerRecordProps & { impersonating: boolean; canWriteCrm: boolean }) {
  const { header, headerError, blocks, loaded, loadBlock, refreshBlock, retryHeader } = useCustomerRecord(id, impersonating)
  const [reportRequested, setReportRequested] = useState(false)
  // La semilla sólo se coteja después de validar la cabecera viva; jamás se pinta
  // ni se reaprovecha la ACL de initialHeader en una nueva identidad.
  const seedMismatch = header && initialHeader && initialHeader.id !== id
  const report = useMemo(() => header ? buildCustomerReport(header, loaded, 'interna') : null, [header, loaded])
  const clientReport = useMemo(() => header ? buildCustomerReport(header, loaded, 'cliente') : null, [header, loaded])
  const relatedEvents = useMemo(() => header ? relatedCustomerEvents(header, loaded) : [], [header, loaded])
  const onNoteSaved = useCallback(() => refreshBlock('actividad'), [refreshBlock])
  const reportData = report?.data ?? null
  useEffect(() => {
    onReportData?.(reportData)
    return () => onReportData?.(null)
  }, [onReportData, reportData])
  const prepare = useCallback(() => {
    if (!header?.permissions.exportar) return
    setReportRequested(true)
    requiredReportBlocks(header, 'interna').forEach(loadBlock)
  }, [header, loadBlock])
  const preparing = Boolean(reportRequested && report?.faltan.some(block => ['queued', 'loading'].includes(blocks[block].status)))
  const context = useMemo(() => ({ prepare, preparing, requested: reportRequested, report, clientReport }), [prepare, preparing, reportRequested, report, clientReport])
  if (!header) return <div className="w-full min-w-0 max-w-full rounded-2xl border border-slate-200 bg-white p-5"><h1 className="mb-4 text-xl font-semibold text-slate-900">Ficha de cliente</h1>{headerError ? <div role="alert"><Notice>{headerError}</Notice><button type="button" onClick={retryHeader} className={`${buttonClass} mt-4`}>Reintentar cabecera</button></div> : <Skeleton label="Verificando la cabecera y los permisos de esta ficha…" />}</div>

  const allowed = BLOCK_ORDER.filter(block => blockAllowed(header, block))
  const visibleIndex = allowed.filter(block => block !== 'correos' || (blocks.correos.status === 'ready' && (blocks.correos.response as M12Response<'correos'> | undefined)?.datos.visible === true))
  const invoiceData = blocks.facturas.status === 'ready' ? (blocks.facturas.response as M12Response<'facturas'>).datos : null
  const contractData = blocks.contratos.status === 'ready' ? (blocks.contratos.response as M12Response<'contratos'>).datos : null
  const permissionLabels = [header.permissions.clientes && 'Clientes', header.permissions.contactos && 'Contactos', header.permissions.crm && 'CRM', header.permissions.finanzas && 'Finanzas', header.permissions.margen && 'Margen interno', header.permissions.notas && 'Notas internas', header.permissions.exportar && 'Informes'].filter(Boolean)
  return <CustomerRecordReportProvider.Provider value={context}><div className="w-full min-w-0 max-w-full space-y-5 text-slate-900 [overflow-wrap:anywhere]">
    {/* Mantener el registro null de M11 aunque falte exportación agregada: nunca fallback DOM. */}
    {!header.permissions.exportar && reportActions}
    <header id="m12-principal" className="min-w-0 scroll-mt-24 rounded-2xl border border-slate-200 border-t-4 border-t-orange-500 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4"><div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-wide text-orange-700">Ficha de cliente</p><h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{header.nombre}</h1><p className="mt-2 text-sm text-slate-500">Código: {header.codigo ?? 'Sin dato'} · NIF: {header.nif ?? 'Sin dato'}</p></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${header.activo ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{header.activo ? 'Activo' : 'Inactivo'}</span></div>
      <p className="mt-4 text-xs text-slate-500">Cabecera actualizada: {date(header.actualizado)}. Se muestran únicamente los datos autorizados por el servidor.</p>
      <div aria-label="Acceso autorizado a esta ficha" className="mt-3 flex flex-wrap gap-2">{permissionLabels.length ? permissionLabels.map(label => <span key={String(label)} className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-600">{label}</span>) : <p className="text-sm text-slate-500">No hay bloques autorizados para esta identidad.</p>}</div>
      {seedMismatch && <p className="mt-2 text-xs text-slate-500">Se ha descartado la cabecera inicial porque no corresponde a este cliente.</p>}
      <dl aria-label="Datos rápidos" className="mt-5 grid min-w-0 gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">Identificación</dt><dd className="mt-1 text-sm font-semibold">{header.codigo ?? 'Sin dato'}</dd></div>{header.permissions.clientes && <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">Contratos cargados</dt><dd className="mt-1 text-sm font-semibold">{contractData ? `${contractData.contratos.length}${contractData.completa ? '' : ' · listado parcial'}` : 'Aún no consultados'}</dd></div>}{header.permissions.finanzas && <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">Saldo pendiente según la fuente</dt><dd className="mt-1 text-sm font-semibold">{invoiceData ? `${money(invoiceData.deuda.total)}${invoiceData.deuda.completa ? '' : ' · parcial'}` : 'Aún no consultado'}</dd></div>}</dl>
      {header.permissions.exportar && <div className="mt-5 border-t border-slate-100 pt-4"><ReportActions>{reportActions}</ReportActions>{reportRequested && <div className="mt-3 space-y-2 text-sm text-slate-600" role="status">{preparing ? <p>Cargando todos los bloques autorizados para el informe. La ficha sigue disponible.</p> : report?.completo ? <p>Informe preparado.{!reportActions && ' La exportación se integra con el panel M11; esta ficha no genera ni envía documentos por su cuenta.'}</p> : report?.avisos.map((warning, index) => <p key={index}>{warning}</p>)}</div>}</div>}
    </header>
    {visibleIndex.length > 0 && <nav aria-label="Índice de la ficha" className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4"><p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Ir a un bloque</p><ul className="flex min-w-0 flex-wrap gap-2"><li><a href="#m12-principal" className="inline-flex min-h-11 items-center rounded-xl bg-slate-50 px-3 text-sm text-slate-700 hover:bg-orange-50">Resumen</a></li>{visibleIndex.map(block => <li key={block} className="min-w-0"><a href={`#m12-${block}`} onClick={() => loadBlock(block)} className="inline-flex min-h-11 items-center rounded-xl bg-slate-50 px-3 text-sm text-slate-700 hover:bg-orange-50 hover:text-orange-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-600">{BLOCK_LABELS[block]}</a></li>)}</ul></nav>}
    {allowed.map(block => <DeferredSection key={block} block={block} state={blocks[block]} header={header} load={loadBlock} canRegisterActivity={header.permissions.crm && canWriteCrm && !impersonating} relatedEvents={relatedEvents} onNoteSaved={onNoteSaved} />)}
  </div></CustomerRecordReportProvider.Provider>
}
