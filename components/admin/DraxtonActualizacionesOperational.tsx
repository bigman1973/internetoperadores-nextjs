'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useSession } from 'next-auth/react'
import { useRole } from '@/components/admin/RoleContext'
import { readOperationalList, readOperationalObject, readOperationalText, requestOperational } from '@/components/admin/DraxtonGuardiasOperational'

interface Planificacion {
  id: string; titulo: string; descripcion: string | null; prioridad: string; estado: string; fechaPropuesta: string | null
  servidoresAfectados: string | null; plantasAfectadas: string | null; solicitadoPor: string | null; notas: string | null
}
interface Ejecucion { id: string; planificacionId: string | null; fecha: string; tecnicoNombre: string | null; descripcion: string | null; tipo: string; plantasAfectadas: string | null }
interface ActualizacionesData { planificaciones: Planificacion[]; ejecuciones: Ejecucion[] }
const ENDPOINT = '/api/admin/clientes/ggcc/draxton/actualizaciones'
const field = 'mt-1 w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-[#2D2A26] disabled:bg-stone-100 disabled:text-stone-500'
const button = 'rounded-lg bg-[#FF5300] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50'
const secondary = 'rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-[#2D2A26] disabled:cursor-not-allowed disabled:opacity-50'
const emptyPlan = { titulo: '', descripcion: '', prioridad: 'normal', estado: 'pendiente', fechaPropuesta: '', servidoresAfectados: '', plantasAfectadas: '', solicitadoPor: '', notas: '' }
const emptyMetadata = { descripcion: '', tipo: 'remoto', plantasAfectadas: '' }
const stateLabels: Record<string, string> = { pendiente: 'Pendiente', programada: 'Programada', ejecutada: 'Ejecutada', cancelada: 'Cancelada' }
const priorityLabels: Record<string, string> = { baja: 'Baja', normal: 'Normal', alta: 'Alta', urgente: 'Urgente' }

function parseActualizaciones(data: Record<string, unknown>): ActualizacionesData {
  if (data.operational !== true) throw new Error('El servicio no ha confirmado la vista operacional. No se han mostrado los datos.')
  return {
    planificaciones: readOperationalList(data.planificaciones).map(raw => {
      const p = readOperationalObject(raw)
      return { id: readOperationalText(p.id, true)!, titulo: readOperationalText(p.titulo, true)!, descripcion: readOperationalText(p.descripcion), prioridad: readOperationalText(p.prioridad, true)!, estado: readOperationalText(p.estado, true)!, fechaPropuesta: readOperationalText(p.fechaPropuesta), servidoresAfectados: readOperationalText(p.servidoresAfectados), plantasAfectadas: readOperationalText(p.plantasAfectadas), solicitadoPor: readOperationalText(p.solicitadoPor), notas: readOperationalText(p.notas) }
    }),
    ejecuciones: readOperationalList(data.ejecuciones).map(raw => {
      const e = readOperationalObject(raw)
      return { id: readOperationalText(e.id, true)!, planificacionId: readOperationalText(e.planificacionId), fecha: readOperationalText(e.fecha, true)!, tecnicoNombre: readOperationalText(e.tecnicoNombre), descripcion: readOperationalText(e.descripcion), tipo: readOperationalText(e.tipo, true)!, plantasAfectadas: readOperationalText(e.plantasAfectadas) }
    }),
  }
}
function dateLabel(value: string | null): string {
  if (!value) return 'Sin fecha propuesta'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Fecha no válida' : date.toLocaleDateString('es-ES')
}

export default function DraxtonActualizacionesOperational() {
  const { data: session, status } = useSession()
  const { isViewingAs } = useRole()
  const acting = Boolean(session?.impersonation) || isViewingAs
  const readOnly = acting || status !== 'authenticated'
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  const [data, setData] = useState<ActualizacionesData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tab, setTab] = useState<'planificaciones' | 'actuaciones'>('planificaciones')
  const [plan, setPlan] = useState(emptyPlan)
  const [editingPlan, setEditingPlan] = useState<string | null>(null)
  const [showPlan, setShowPlan] = useState(false)
  const [metadata, setMetadata] = useState(emptyMetadata)
  const [editingExecution, setEditingExecution] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [state, setState] = useState('')
  const generation = useRef(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    const current = ++generation.current
    setLoading(true); setError(null); setData(null)
    try {
      // GET without query parameters is also the only request permitted while acting.
      const result = parseActualizaciones(await requestOperational(ENDPOINT, undefined, signal))
      if (!signal?.aborted && current === generation.current) setData(result)
    } catch (e) {
      if (!signal?.aborted && current === generation.current) setError(e instanceof Error ? e.message : 'No se pudieron cargar las actualizaciones.')
    } finally { if (!signal?.aborted && current === generation.current) setLoading(false) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setShowPlan(false); setEditingPlan(null); setEditingExecution(null); setPlan(emptyPlan); setMetadata(emptyMetadata); setNotice(null)
    void load(controller.signal)
    return () => { controller.abort(); generation.current++ }
  }, [load, acting])

  const mutationDisabled = readOnly || loading || saving || !data || Boolean(error)
  async function savePlan(event: FormEvent) {
    event.preventDefault()
    if (readOnlyRef.current || mutationDisabled) return
    setError(null); setNotice(null); setSaving(true)
    try {
      if (!plan.titulo.trim()) throw new Error('Indica un título para la planificación.')
      if (plan.fechaPropuesta && Number.isNaN(new Date(`${plan.fechaPropuesta}T12:00:00Z`).getTime())) throw new Error('Indica una fecha propuesta válida.')
      if (readOnlyRef.current) return
      // Explicit native keys only; no API object or form spread enters a request body.
      if (editingPlan) {
        await requestOperational(ENDPOINT, { action: 'actualizarPlanificacion', planificacionId: editingPlan, titulo: plan.titulo.trim(), descripcion: plan.descripcion.trim() || null, prioridad: plan.prioridad, estado: plan.estado, fechaPropuesta: plan.fechaPropuesta || null, servidoresAfectados: plan.servidoresAfectados.trim() || null, plantasAfectadas: plan.plantasAfectadas.trim() || null, solicitadoPor: plan.solicitadoPor.trim() || null, notas: plan.notas.trim() || null })
      } else {
        await requestOperational(ENDPOINT, { action: 'crearPlanificacion', titulo: plan.titulo.trim(), descripcion: plan.descripcion.trim() || null, prioridad: plan.prioridad, estado: plan.estado, fechaPropuesta: plan.fechaPropuesta || null, servidoresAfectados: plan.servidoresAfectados.trim() || null, plantasAfectadas: plan.plantasAfectadas.trim() || null, solicitadoPor: plan.solicitadoPor.trim() || null, notas: plan.notas.trim() || null })
      }
      setShowPlan(false); setEditingPlan(null); setPlan(emptyPlan)
      await load(); setNotice('Planificación guardada.')
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar la planificación.') }
    finally { setSaving(false) }
  }
  async function saveMetadata(event: FormEvent) {
    event.preventDefault()
    if (readOnlyRef.current || mutationDisabled || !editingExecution) return
    setError(null); setNotice(null); setSaving(true)
    try {
      if (!['remoto', 'presencial'].includes(metadata.tipo)) throw new Error('Selecciona un tipo de atención válido.')
      if (readOnlyRef.current) return
      // The server preserves all existing quantitative fields: none are read or sent here.
      await requestOperational(ENDPOINT, { action: 'actualizarEjecucion', ejecucionId: editingExecution, descripcion: metadata.descripcion.trim() || null, tipo: metadata.tipo, plantasAfectadas: metadata.plantasAfectadas.trim() || null })
      setEditingExecution(null); setMetadata(emptyMetadata)
      await load(); setNotice('Datos de la actuación guardados.')
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron guardar los datos de la actuación.') }
    finally { setSaving(false) }
  }
  function editPlan(p: Planificacion) {
    if (mutationDisabled) return
    setEditingPlan(p.id)
    setPlan({ titulo: p.titulo, descripcion: p.descripcion || '', prioridad: p.prioridad, estado: p.estado, fechaPropuesta: p.fechaPropuesta?.slice(0, 10) || '', servidoresAfectados: p.servidoresAfectados || '', plantasAfectadas: p.plantasAfectadas || '', solicitadoPor: p.solicitadoPor || '', notas: p.notas || '' })
    setShowPlan(true)
  }
  const plans = data?.planificaciones.filter(p => (!state || p.estado === state) && `${p.titulo} ${p.descripcion || ''}`.toLocaleLowerCase('es').includes(search.toLocaleLowerCase('es'))) || []

  return <main className="mx-auto w-full min-w-0 max-w-6xl space-y-5 p-3 text-[#2D2A26] sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-stone-200 border-t-4 border-t-[#FF5300] bg-white p-5">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-[#FF5300]">Draxton · Actualizaciones</p><h1 className="mt-1 text-2xl font-bold">Planificación y seguimiento</h1><p className="mt-2 text-sm text-stone-600">Organiza las actualizaciones y consulta las actuaciones registradas.</p></div>
      <button type="button" className={secondary} disabled={loading || saving} onClick={() => { setNotice(null); void load() }}>Actualizar lista</button>
    </header>
    {acting && <p role="note" className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm">Estás viendo como otra persona. Solo puedes consultar; no se permite guardar cambios.</p>}
    {!acting && status !== 'authenticated' && <p role="note" className="text-sm text-stone-600">La edición no está disponible hasta verificar la sesión.</p>}
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error} <button type="button" className="ml-2 underline" disabled={loading || saving} onClick={() => void load()}>Volver a cargar</button></div>}
    {notice && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    <nav aria-label="Contenido de actualizaciones" className="flex flex-wrap gap-2"><button type="button" aria-pressed={tab === 'planificaciones'} className={tab === 'planificaciones' ? button : secondary} onClick={() => setTab('planificaciones')}>Planificaciones</button><button type="button" aria-pressed={tab === 'actuaciones'} className={tab === 'actuaciones' ? button : secondary} onClick={() => setTab('actuaciones')}>Actuaciones registradas</button></nav>
    {loading && <p role="status" className="p-5 text-sm">Cargando actualizaciones…</p>}
    {!loading && data && <>
      {tab === 'planificaciones' && <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Planificaciones</h2><button type="button" className={button} disabled={mutationDisabled} onClick={() => { setEditingPlan(null); setPlan(emptyPlan); setShowPlan(true) }}>Nueva planificación</button></div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="text-sm">Buscar planificación<input type="search" className={field} value={search} onChange={e => setSearch(e.target.value)} /></label><label className="text-sm">Estado<select className={field} value={state} onChange={e => setState(e.target.value)}><option value="">Todos</option>{Object.entries(stateLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
        {showPlan && <form onSubmit={savePlan} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4"><h3 className="font-semibold">{editingPlan ? 'Editar planificación' : 'Crear planificación'}</h3>
          <fieldset disabled={mutationDisabled} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm sm:col-span-2">Título<input required maxLength={300} className={field} value={plan.titulo} onChange={e => setPlan({ ...plan, titulo: e.target.value })} /></label>
            <label className="text-sm sm:col-span-2">Descripción<textarea rows={3} maxLength={8000} className={field} value={plan.descripcion} onChange={e => setPlan({ ...plan, descripcion: e.target.value })} /></label>
            <label className="text-sm">Prioridad<select className={field} value={plan.prioridad} onChange={e => setPlan({ ...plan, prioridad: e.target.value })}>{Object.entries(priorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="text-sm">Estado de planificación<select className={field} value={plan.estado} onChange={e => setPlan({ ...plan, estado: e.target.value })}><option value="pendiente">Pendiente</option><option value="programada">Programada</option><option value="cancelada">Cancelada</option>{plan.estado === 'ejecutada' && <option value="ejecutada">Ejecutada (estado actual)</option>}</select></label>
            <label className="text-sm">Fecha propuesta<input type="date" className={field} value={plan.fechaPropuesta} onChange={e => setPlan({ ...plan, fechaPropuesta: e.target.value })} /></label>
            <label className="text-sm">Plantas afectadas<input maxLength={500} className={field} value={plan.plantasAfectadas} onChange={e => setPlan({ ...plan, plantasAfectadas: e.target.value })} /></label>
            <label className="text-sm sm:col-span-2">Servidores afectados<textarea rows={2} maxLength={4000} className={field} value={plan.servidoresAfectados} onChange={e => setPlan({ ...plan, servidoresAfectados: e.target.value })} /></label>
            <label className="text-sm sm:col-span-2">Solicitada por<input maxLength={200} className={field} value={plan.solicitadoPor} onChange={e => setPlan({ ...plan, solicitadoPor: e.target.value })} /></label>
            <label className="text-sm sm:col-span-2">Notas<textarea rows={2} maxLength={8000} className={field} value={plan.notas} onChange={e => setPlan({ ...plan, notas: e.target.value })} /></label>
          </fieldset><div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={mutationDisabled}>{saving ? 'Guardando…' : 'Guardar planificación'}</button><button type="button" className={secondary} disabled={readOnly || saving} onClick={() => setShowPlan(false)}>Cancelar</button></div>
        </form>}
        {plans.length === 0 ? <p className="rounded-xl border bg-white p-5 text-sm">No hay planificaciones para esta selección.</p> : <ul className="space-y-3">{plans.map(p => <li key={p.id} className="min-w-0 rounded-xl border border-stone-200 bg-white p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="break-words font-semibold">{p.titulo}</h3><span className="rounded-full bg-stone-100 px-2 py-1 text-xs">{stateLabels[p.estado] || p.estado}</span></div><p className="mt-2 text-xs text-stone-600">{dateLabel(p.fechaPropuesta)} · Prioridad {priorityLabels[p.prioridad]?.toLowerCase() || p.prioridad}{p.plantasAfectadas ? ` · ${p.plantasAfectadas}` : ''}</p>{p.descripcion && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{p.descripcion}</p>}{p.servidoresAfectados && <p className="mt-2 whitespace-pre-wrap break-words text-xs text-stone-600">Servidores: {p.servidoresAfectados}</p>}{p.solicitadoPor && <p className="mt-2 text-xs text-stone-600">Solicitada por: {p.solicitadoPor}</p>}{p.notas && <p className="mt-2 whitespace-pre-wrap break-words text-xs text-stone-600">{p.notas}</p>}<button type="button" className={`${secondary} mt-3`} disabled={mutationDisabled} onClick={() => editPlan(p)}>Editar planificación</button></li>)}</ul>}
      </section>}
      {tab === 'actuaciones' && <section className="space-y-4"><h2 className="text-lg font-bold">Actuaciones registradas</h2><p className="text-sm text-stone-600">Puedes consultar las actuaciones existentes y actualizar únicamente su descripción, tipo de atención y plantas afectadas.</p>
        {editingExecution && <form onSubmit={saveMetadata} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4"><h3 className="font-semibold">Editar datos de la actuación</h3><fieldset disabled={mutationDisabled} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-sm sm:col-span-2">Descripción<textarea rows={3} maxLength={8000} className={field} value={metadata.descripcion} onChange={e => setMetadata({ ...metadata, descripcion: e.target.value })} /></label><label className="text-sm">Tipo de atención<select className={field} value={metadata.tipo} onChange={e => setMetadata({ ...metadata, tipo: e.target.value })}><option value="remoto">Remota</option><option value="presencial">Presencial</option></select></label><label className="text-sm">Plantas afectadas<input maxLength={500} className={field} value={metadata.plantasAfectadas} onChange={e => setMetadata({ ...metadata, plantasAfectadas: e.target.value })} /></label>
        </fieldset><div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={mutationDisabled}>{saving ? 'Guardando…' : 'Guardar datos'}</button><button type="button" className={secondary} disabled={readOnly || saving} onClick={() => setEditingExecution(null)}>Cancelar</button></div></form>}
        {data.ejecuciones.length === 0 ? <p className="rounded-xl border bg-white p-5 text-sm">No hay actuaciones en el periodo devuelto por el servicio.</p> : <ul className="space-y-3">{data.ejecuciones.map(e => <li key={e.id} className="min-w-0 rounded-xl border border-stone-200 bg-white p-4"><h3 className="font-semibold">Actuación del {dateLabel(e.fecha)}</h3><p className="mt-2 text-xs text-stone-600">{e.tecnicoNombre || 'Técnico no informado'} · {e.tipo === 'remoto' ? 'Atención remota' : e.tipo === 'presencial' ? 'Atención presencial' : e.tipo}{e.plantasAfectadas ? ` · ${e.plantasAfectadas}` : ''}</p>{e.planificacionId && <p className="mt-2 text-xs text-stone-600">Planificación: {data.planificaciones.find(p => p.id === e.planificacionId)?.titulo || 'Vinculada, no incluida en esta lista'}</p>}{e.descripcion && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{e.descripcion}</p>}<button type="button" className={`${secondary} mt-3`} disabled={mutationDisabled} onClick={() => { if (mutationDisabled) return; setEditingExecution(e.id); setMetadata({ descripcion: e.descripcion || '', tipo: e.tipo, plantasAfectadas: e.plantasAfectadas || '' }) }}>Editar datos de la actuación</button></li>)}</ul>}
      </section>}
    </>}
  </main>
}
