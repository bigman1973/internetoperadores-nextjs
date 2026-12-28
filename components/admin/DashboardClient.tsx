'use client'
import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useRole } from './RoleContext'
import { DashboardView } from './dashboard/DashboardView'
import { APPROVED_ROLES, ROLE_ENUM } from '@/lib/area4/approved-roles'
import { dashboardPreview } from '@/lib/area4/dashboard-model'
import { area4RegisteredSurface } from '@/lib/area4/section-registry'
import type { ApprovedRoleKey } from '@/lib/area4/users-contract'
import type { DashboardModel } from '@/lib/area4/dashboard-contract'

function summaryTime(updatedAt: string | null | undefined): string | null {
  if (!updatedAt) return null
  const date = new Date(updatedAt)
  if (!Number.isFinite(date.getTime())) return null
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

export default function DashboardClient({ model }: { model: DashboardModel }) {
  const role = useRole()
  const router = useRouter()
  const [selectedRole, setSelectedRole] = useState<ApprovedRoleKey>(model.role)
  const [pending, startTransition] = useTransition()
  const [recalculating, setRecalculating] = useState(false)
  const [summaryStatus, setSummaryStatus] = useState<{ message: string; error: boolean } | null>(null)
  const recalculationInFlight = useRef(false)
  const recalculationEligible = useRef(false)
  useEffect(() => { setSelectedRole(model.role) }, [model])
  const canViewAs = model.owner && role.isArea4Owner && role.realRole === 'SUPER_ADMIN' && !role.isViewingAs
  const sourceChanged = role.effectiveUserId !== (model.viewerId ?? model.actorId) || (role.isViewingAs && !model.acting)
  const canRecalculate = Boolean(model.summaryMode && model.canRecalculateSummary && canViewAs && model.role === 'superadmin'
    && selectedRole === model.role && !sourceChanged && !model.previewingPerson && !model.acting)
  recalculationEligible.current = canRecalculate && !pending
  const updatedTime = summaryTime(!sourceChanged && selectedRole === model.role ? model.summaryUpdatedAt : null)
  const recalculate = async () => {
    if (!recalculationEligible.current || recalculationInFlight.current) return
    recalculationInFlight.current = true
    setRecalculating(true)
    setSummaryStatus({ message: 'Recalculando resumen…', error: false })
    try {
      // An explicit click is the only client entry point; never import the engine on mount.
      const { recalculateM2DashboardAction } = await import('@/app/admin/m2-dashboard-actions')
      if (!recalculationEligible.current) return
      const result = await recalculateM2DashboardAction()
      if (!recalculationEligible.current) return
      if (result.state === 'ready') {
        const equivalent = result.equivalence.checked > 0 && result.equivalence.checked === result.equivalence.matched
          && result.equivalence.differences.length === 0 && Object.values(result.counts).every(count => count.error === 0)
        setSummaryStatus(equivalent
          ? { message: 'Resumen recalculado y comprobado.', error: false }
          : { message: 'No se pudo comprobar la equivalencia del resumen. No se confirma como actualizado.', error: true })
      } else if (result.state === 'busy') {
        setSummaryStatus({ message: 'Ya hay un recálculo en curso. No se ha iniciado otro.', error: false })
      } else if (result.state === 'pending') {
        setSummaryStatus({ message: 'Resumen pendiente: las fuentes cambiaron durante el cálculo. Vuelve a intentarlo.', error: false })
      } else if (result.state === 'forbidden') {
        setSummaryStatus({ message: 'No tienes permiso para recalcular este resumen.', error: true })
      } else {
        setSummaryStatus({ message: 'No se pudo recalcular el resumen: hay fuentes no disponibles.', error: true })
      }
    } catch {
      if (recalculationEligible.current) setSummaryStatus({ message: 'No se pudo recalcular el resumen. Las fuentes o el servicio no están disponibles.', error: true })
    } finally {
      recalculationInFlight.current = false
      setRecalculating(false)
      router.refresh()
    }
  }
  const inferredPreview = APPROVED_ROLES.find(r => r.key !== 'superadmin' && ROLE_ENUM[r.key] === role.effectiveRole)?.key || 'empleado'
  let visible = sourceChanged ? dashboardPreview(model, inferredPreview) : selectedRole !== model.role ? { ...dashboardPreview(model, selectedRole), notice: 'Elige una persona activa de este rol para ver sus datos reales. Esta selección no cambia el menú ni la sesión.' } : model
  if (!model.previewingPerson || sourceChanged) visible = { ...visible,
    kpis: visible.kpis.filter(k => role.hasAccess(k.sectionKey) && (!k.href || role.hasSurfaceAccess(k.href))),
    columns: visible.columns.map(c => c.filter(b => role.hasAccess(b.sectionKey) && (!b.href || role.hasSurfaceAccess(b.href))).map(b => ({ ...b,
      rows: b.rows?.filter(r => {
        if (!r.href) return true
        const m = area4RegisteredSurface(r.href, 'page')
        return Boolean(m && role.hasAccess(m.section.key) && role.hasSurfaceAccess(r.href))
      }),
    }))),
  }
  const navigate = (id?: number) => startTransition(() => { router.replace(id ? `/admin?dashboardPersona=${id}` : '/admin', { scroll: false }) })
  const people = (model.people || []).filter(p => p.role === selectedRole)
  const controls = canViewAs ? <>
    {APPROVED_ROLES.map(r => <button key={r.key} type="button" disabled={pending} aria-pressed={selectedRole === r.key} onClick={() => {
      setSelectedRole(r.key)
      if (r.key === 'superadmin') navigate()
      else {
        const first = (model.people || []).find(p => p.role === r.key)
        if (first) navigate(first.id)
      }
    }}>{r.key === 'superadmin' ? 'Dirección' : r.key === 'draxton' ? 'Draxton' : r.name}</button>)}
    {selectedRole !== 'superadmin' && <label className="small">Persona <select aria-label="Persona del rol" disabled={pending || !people.length} value={people.some(p => p.id === model.actorId) ? model.actorId : ''} onChange={event => navigate(Number(event.target.value))}>
      <option value="" disabled>{people.length ? 'Selecciona una persona' : 'No hay personas activas con este rol'}</option>
      {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>}
    {pending && <span className="small" role="status">Cargando datos de la persona…</span>}
  </> : undefined
  return <>
    {model.summaryMode && <section aria-label="Resumen precalculado" className="mb-4 flex flex-wrap items-center gap-3 text-sm">
      <p>{updatedTime ? `Actualizado a las ${updatedTime}` : 'Resumen pendiente de calcular'}</p>
      {canRecalculate && <button type="button" disabled={pending || recalculating} onClick={recalculate}
        className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600">
        Recalcular ahora
      </button>}
      {canRecalculate && summaryStatus && <p role={summaryStatus.error ? 'alert' : 'status'} aria-live="polite">{summaryStatus.message}</p>}
    </section>}
    <DashboardView model={visible} controls={controls} />
  </>
}
