'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useSession } from 'next-auth/react'
import { useRole } from '@/components/admin/RoleContext'

// Presentation-only parsing: neither these checks nor the scope seed authorize an API.
export function readOperationalObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('La respuesta del servicio no tiene el formato esperado.')
  return value as Record<string, unknown>
}

export function readOperationalText(value: unknown, required = false): string | null {
  if (value == null && !required) return null
  if (typeof value !== 'string' || (required && !value.trim())) throw new Error('El servicio ha devuelto un campo no válido.')
  return value
}

export function readOperationalList(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('El servicio no ha devuelto la lista esperada.')
  return value
}

export function assertNoFinancialFields(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(assertNoFinancialFields); return }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[_-]/g, '')
    if (/(cost|precio|price|tarifa|importe|salari|salary|nomina|payroll|devengado|margen|saldo|balance|factura|billing|billable|imputa|horas|factorconversion|basecotizacion)/.test(normalized) || /^rate/.test(normalized)) {
      throw new Error('El servicio ha devuelto información no permitida en esta vista. No se han mostrado los datos.')
    }
    assertNoFinancialFields(child)
  }
}

export async function requestOperational(endpoint: string, payload?: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const controller = new AbortController()
  let rejectStopped!: (error: Error) => void
  const stopped = new Promise<never>((_, reject) => { rejectStopped = reject })
  const cancel = () => {
    rejectStopped(new Error('La solicitud se ha cancelado.'))
    controller.abort()
  }
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  const timer = setTimeout(() => {
    rejectStopped(new Error('El servicio no respondió a tiempo. Vuelve a cargar la página.'))
    controller.abort()
  }, 15_000)
  try {
    const pending = (async () => {
      if (controller.signal.aborted) throw new Error('La solicitud se ha cancelado.')
      const res = await fetch(endpoint, payload ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store', signal: controller.signal,
      } : { cache: 'no-store', signal: controller.signal }).catch(() => {
        throw new Error('No se pudo conectar con el servicio. Vuelve a cargar la página.')
      })
      // Never consume or display the body of a denied response.
      if (!res.ok) throw new Error(res.status === 401 || res.status === 403
        ? 'No se pudo autorizar esta consulta. Vuelve a cargar la página.'
        : `No se pudo completar la solicitud (${res.status}).`)
      const raw: unknown = await res.json().catch(() => null)
      const data = readOperationalObject(raw)
      assertNoFinancialFields(data)
      if (data.success === false) throw new Error('El servicio no ha confirmado los cambios.')
      if (payload && (data.operational !== true || data.success !== true)) throw new Error('El servicio no ha confirmado que los cambios se hayan guardado.')
      return data
    })()
    return await Promise.race([pending, stopped])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    controller.abort()
  }
}

interface Tecnico { id: string; nombre: string }
interface Asignacion { id: string; tecnicoId: string; semanaInicio: string; semanaFin: string; notas: string | null; tecnico: Tecnico }
interface Incidencia {
  id: string; configId: string; asignacionId: string | null; fechaHora: string; resumen: string; descripcion: string | null
  avisadoPor: string | null; estado: string; urgencia: string; planta: string | null; categoria: string | null
}
interface GuardiasData { config: { id: string; contratoId: string } | null; tecnicos: Tecnico[]; asignaciones: Asignacion[]; incidencias: Incidencia[] }
const ENDPOINT = '/api/admin/clientes/ggcc/draxton/guardias'
const field = 'mt-1 w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-[#2D2A26] disabled:bg-stone-100 disabled:text-stone-500'
const button = 'rounded-lg bg-[#FF5300] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50'
const secondary = 'rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-[#2D2A26] disabled:cursor-not-allowed disabled:opacity-50'

function parseTecnico(raw: unknown): Tecnico {
  const t = readOperationalObject(raw)
  return { id: readOperationalText(t.id, true)!, nombre: readOperationalText(t.nombre, true)! }
}
function parseGuardias(data: Record<string, unknown>): GuardiasData {
  if (data.operational !== true) throw new Error('El servicio no ha confirmado la vista operacional. No se han mostrado los datos.')
  const config = data.config === null ? null : readOperationalObject(data.config)
  return {
    config: config ? { id: readOperationalText(config.id, true)!, contratoId: readOperationalText(config.contratoId, true)! } : null,
    tecnicos: readOperationalList(data.tecnicos).map(parseTecnico),
    asignaciones: readOperationalList(data.asignaciones).map(raw => {
      const a = readOperationalObject(raw)
      return { id: readOperationalText(a.id, true)!, tecnicoId: readOperationalText(a.tecnicoId, true)!, semanaInicio: readOperationalText(a.semanaInicio, true)!, semanaFin: readOperationalText(a.semanaFin, true)!, notas: readOperationalText(a.notas), tecnico: parseTecnico(a.tecnico) }
    }),
    incidencias: readOperationalList(data.incidencias).map(raw => {
      const i = readOperationalObject(raw)
      return { id: readOperationalText(i.id, true)!, configId: readOperationalText(i.configId, true)!, asignacionId: readOperationalText(i.asignacionId), fechaHora: readOperationalText(i.fechaHora, true)!, resumen: readOperationalText(i.resumen, true)!, descripcion: readOperationalText(i.descripcion), avisadoPor: readOperationalText(i.avisadoPor), estado: readOperationalText(i.estado, true)!, urgencia: readOperationalText(i.urgencia, true)!, planta: readOperationalText(i.planta), categoria: readOperationalText(i.categoria) }
    }),
  }
}
function dateLabel(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Fecha no válida' : date.toLocaleDateString('es-ES')
}
function localDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
function weekEnd(start: string): string {
  const date = new Date(`${start}T12:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.getUTCDay() !== 1) throw new Error('Selecciona un lunes para el inicio de la semana.')
  date.setUTCDate(date.getUTCDate() + 6)
  return date.toISOString().slice(0, 10)
}
const emptyAssignment = { tecnicoId: '', semanaInicio: '', notas: '' }
const emptyIncident = { fechaHora: '', resumen: '', descripcion: '', avisadoPor: '', estado: 'abierta', urgencia: 'inmediata', asignacionId: '' }

export default function DraxtonGuardiasOperational() {
  const { data: session, status } = useSession()
  const { isViewingAs } = useRole()
  const acting = Boolean(session?.impersonation) || isViewingAs
  const readOnly = acting || status !== 'authenticated'
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  const [data, setData] = useState<GuardiasData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tab, setTab] = useState<'semanas' | 'incidencias'>('semanas')
  const [assignment, setAssignment] = useState(emptyAssignment)
  const [showAssignment, setShowAssignment] = useState(false)
  const [incident, setIncident] = useState(emptyIncident)
  const [editingIncident, setEditingIncident] = useState<string | null>(null)
  const [showIncident, setShowIncident] = useState(false)
  const [search, setSearch] = useState('')
  const [incidentState, setIncidentState] = useState('')
  const generation = useRef(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    const current = ++generation.current
    setLoading(true); setError(null); setData(null)
    try {
      // Exact native GET, with no identity selectors or query parameters, also in acting mode.
      const result = parseGuardias(await requestOperational(ENDPOINT, undefined, signal))
      if (!signal?.aborted && current === generation.current) setData(result)
    } catch (e) {
      if (!signal?.aborted && current === generation.current) setError(e instanceof Error ? e.message : 'No se pudieron cargar las guardias.')
    } finally { if (!signal?.aborted && current === generation.current) setLoading(false) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setShowAssignment(false); setShowIncident(false); setAssignment(emptyAssignment); setIncident(emptyIncident); setNotice(null)
    void load(controller.signal)
    return () => { controller.abort(); generation.current++ }
  }, [load, acting])

  const mutationDisabled = readOnly || loading || saving || !data?.config || Boolean(error)
  async function saveAssignment(event: FormEvent) {
    event.preventDefault()
    if (readOnlyRef.current || mutationDisabled || !data) return
    setError(null); setNotice(null)
    try {
      if (!data.tecnicos.some(t => t.id === assignment.tecnicoId)) throw new Error('Selecciona un técnico ya asignado a este servicio.')
      const end = weekEnd(assignment.semanaInicio)
      setSaving(true)
      if (readOnlyRef.current) return
      await requestOperational(ENDPOINT, { action: 'asignarSemana', tecnicoId: assignment.tecnicoId, semanaInicio: assignment.semanaInicio, semanaFin: end, notas: assignment.notas.trim() || null })
      setShowAssignment(false); setAssignment(emptyAssignment)
      await load(); setNotice('Asignación guardada.')
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar la asignación.') }
    finally { setSaving(false) }
  }
  async function saveIncident(event: FormEvent) {
    event.preventDefault()
    if (readOnlyRef.current || mutationDisabled || !data) return
    setError(null); setNotice(null); setSaving(true)
    try {
      if (!incident.resumen.trim() || !incident.avisadoPor.trim()) throw new Error('Indica el resumen y la persona que comunica la incidencia.')
      const date = new Date(incident.fechaHora)
      if (Number.isNaN(date.getTime())) throw new Error('Indica una fecha y hora válidas.')
      if (incident.asignacionId && !data.asignaciones.some(a => a.id === incident.asignacionId)) throw new Error('La asignación seleccionada no está disponible.')
      if (readOnlyRef.current) return
      if (editingIncident) {
        await requestOperational(ENDPOINT, { action: 'actualizarIncidencia', incidenciaId: editingIncident, fechaHora: date.toISOString(), resumen: incident.resumen.trim(), descripcion: incident.descripcion.trim() || null, avisadoPor: incident.avisadoPor.trim(), estado: incident.estado, urgencia: incident.urgencia, asignacionId: incident.asignacionId || null })
      } else {
        await requestOperational(ENDPOINT, { action: 'crearIncidencia', fechaHora: date.toISOString(), resumen: incident.resumen.trim(), descripcion: incident.descripcion.trim() || null, avisadoPor: incident.avisadoPor.trim(), estado: incident.estado, urgencia: incident.urgencia, asignacionId: incident.asignacionId || null })
      }
      setShowIncident(false); setEditingIncident(null); setIncident(emptyIncident)
      await load(); setNotice('Incidencia guardada.')
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar la incidencia.') }
    finally { setSaving(false) }
  }
  function editIncident(i: Incidencia) {
    if (mutationDisabled) return
    setEditingIncident(i.id)
    setIncident({ fechaHora: localDateTime(i.fechaHora), resumen: i.resumen, descripcion: i.descripcion || '', avisadoPor: i.avisadoPor || '', estado: i.estado, urgencia: i.urgencia, asignacionId: i.asignacionId || '' })
    setShowIncident(true)
  }
  const assignments = data?.asignaciones.slice().sort((a, b) => a.semanaInicio.localeCompare(b.semanaInicio)) || []
  const incidents = data?.incidencias.filter(i => (!incidentState || i.estado === incidentState) && `${i.resumen} ${i.descripcion || ''}`.toLocaleLowerCase('es').includes(search.toLocaleLowerCase('es'))) || []

  return <main className="mx-auto w-full min-w-0 max-w-6xl space-y-5 p-3 text-[#2D2A26] sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-stone-200 border-t-4 border-t-[#FF5300] bg-white p-5">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-[#FF5300]">Draxton · Servicio de guardias</p><h1 className="mt-1 text-2xl font-bold">Semanas e incidencias</h1><p className="mt-2 text-sm text-stone-600">Consulta la cobertura y organiza la atención del servicio.</p></div>
      <button type="button" className={secondary} disabled={loading || saving} onClick={() => { setNotice(null); void load() }}>Actualizar lista</button>
    </header>
    {acting && <p role="note" className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm">Estás viendo como otra persona. Solo puedes consultar; no se permite guardar cambios.</p>}
    {!acting && status !== 'authenticated' && <p role="note" className="text-sm text-stone-600">La edición no está disponible hasta verificar la sesión.</p>}
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error} <button type="button" className="ml-2 underline" disabled={loading || saving} onClick={() => void load()}>Volver a cargar</button></div>}
    {notice && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    <nav aria-label="Contenido de guardias" className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={tab === 'semanas'} className={tab === 'semanas' ? button : secondary} onClick={() => setTab('semanas')}>Calendario por semanas</button>
      <button type="button" aria-pressed={tab === 'incidencias'} className={tab === 'incidencias' ? button : secondary} onClick={() => setTab('incidencias')}>Incidencias</button>
    </nav>
    {loading && <p role="status" className="p-5 text-sm">Cargando guardias…</p>}
    {!loading && data && <>
      {!data.config && <p className="rounded-lg border bg-white p-4 text-sm">El servicio no tiene configuración disponible. No se pueden crear asignaciones ni incidencias.</p>}
      {tab === 'semanas' && <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Asignaciones semanales</h2><button type="button" className={button} disabled={mutationDisabled || !data.tecnicos.length} onClick={() => { setAssignment(emptyAssignment); setShowAssignment(true) }}>Asignar semana</button></div>
        {!data.tecnicos.length && <p className="text-sm text-stone-600">No hay técnicos asignados a la configuración del servicio.</p>}
        {showAssignment && <form onSubmit={saveAssignment} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4">
          <h3 className="font-semibold">Crear o actualizar una asignación</h3><p className="text-xs text-stone-600">Guardar una semana ya existente actualiza su técnico y sus notas. El periodo va de lunes a domingo.</p>
          <fieldset disabled={mutationDisabled} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm">Inicio de semana (lunes)<input required type="date" className={field} value={assignment.semanaInicio} onChange={e => setAssignment({ ...assignment, semanaInicio: e.target.value })} /></label>
            <label className="text-sm">Técnico del servicio<select required className={field} value={assignment.tecnicoId} onChange={e => setAssignment({ ...assignment, tecnicoId: e.target.value })}><option value="">Selecciona un técnico</option>{data.tecnicos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></label>
            <label className="text-sm sm:col-span-2">Notas de cobertura<textarea maxLength={4000} rows={2} className={field} value={assignment.notas} onChange={e => setAssignment({ ...assignment, notas: e.target.value })} /></label>
          </fieldset><div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={mutationDisabled}>{saving ? 'Guardando…' : 'Guardar asignación'}</button><button type="button" className={secondary} disabled={readOnly || saving} onClick={() => setShowAssignment(false)}>Cancelar</button></div>
        </form>}
        {assignments.length === 0 ? <p className="rounded-xl border bg-white p-5 text-sm">No hay semanas asignadas en el periodo devuelto por el servicio.</p> : <ul className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">{assignments.map(a => <li key={a.id} className="min-w-0 rounded-xl border border-stone-200 bg-white p-4">
          <p className="text-xs text-stone-600">{dateLabel(a.semanaInicio)} – {dateLabel(a.semanaFin)}</p><h3 className="mt-1 break-words font-semibold">{a.tecnico.nombre}</h3>{a.notas && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{a.notas}</p>}
          <button type="button" className={`${secondary} mt-3`} disabled={mutationDisabled} onClick={() => { if (mutationDisabled) return; setAssignment({ tecnicoId: a.tecnicoId, semanaInicio: a.semanaInicio.slice(0, 10), notas: a.notas || '' }); setShowAssignment(true) }}>Editar asignación</button>
        </li>)}</ul>}
      </section>}
      {tab === 'incidencias' && <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Registro de incidencias</h2><button type="button" className={button} disabled={mutationDisabled} onClick={() => { setEditingIncident(null); setIncident({ ...emptyIncident, fechaHora: localDateTime(new Date().toISOString()) }); setShowIncident(true) }}>Nueva incidencia</button></div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="text-sm">Buscar incidencia<input type="search" className={field} value={search} onChange={e => setSearch(e.target.value)} /></label><label className="text-sm">Estado<select className={field} value={incidentState} onChange={e => setIncidentState(e.target.value)}><option value="">Todos</option><option value="abierta">Abierta</option><option value="en_curso">En curso</option><option value="resuelta">Resuelta</option></select></label></div>
        {showIncident && <form onSubmit={saveIncident} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4"><h3 className="font-semibold">{editingIncident ? 'Editar incidencia' : 'Crear incidencia'}</h3>
          <fieldset disabled={mutationDisabled} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm sm:col-span-2">Resumen<input required maxLength={1000} className={field} value={incident.resumen} onChange={e => setIncident({ ...incident, resumen: e.target.value })} /></label>
            <label className="text-sm sm:col-span-2">Descripción<textarea rows={3} maxLength={8000} className={field} value={incident.descripcion} onChange={e => setIncident({ ...incident, descripcion: e.target.value })} /></label>
            <label className="text-sm">Fecha y hora<input required type="datetime-local" className={field} value={incident.fechaHora} onChange={e => setIncident({ ...incident, fechaHora: e.target.value })} /></label>
            <label className="text-sm">Comunicada por<input required maxLength={200} className={field} value={incident.avisadoPor} onChange={e => setIncident({ ...incident, avisadoPor: e.target.value })} /></label>
            <label className="text-sm">Estado<select className={field} value={incident.estado} onChange={e => setIncident({ ...incident, estado: e.target.value })}><option value="abierta">Abierta</option><option value="en_curso">En curso</option><option value="resuelta">Resuelta</option></select></label>
            <label className="text-sm">Urgencia<select className={field} value={incident.urgencia} onChange={e => setIncident({ ...incident, urgencia: e.target.value })}><option value="inmediata">Atención inmediata</option><option value="puede_esperar">Puede esperar</option></select></label>
            <label className="text-sm sm:col-span-2">Semana asignada<select className={field} value={incident.asignacionId} onChange={e => setIncident({ ...incident, asignacionId: e.target.value })}><option value="">Sin vincular</option>{assignments.map(a => <option key={a.id} value={a.id}>{dateLabel(a.semanaInicio)} · {a.tecnico.nombre}</option>)}</select></label>
          </fieldset><div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={mutationDisabled}>{saving ? 'Guardando…' : 'Guardar incidencia'}</button><button type="button" className={secondary} disabled={readOnly || saving} onClick={() => setShowIncident(false)}>Cancelar</button></div>
        </form>}
        {incidents.length === 0 ? <p className="rounded-xl border bg-white p-5 text-sm">No hay incidencias para esta selección.</p> : <ul className="space-y-3">{incidents.map(i => <li key={i.id} className="min-w-0 rounded-xl border border-stone-200 bg-white p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="break-words font-semibold">{i.resumen}</h3><span className="rounded-full bg-stone-100 px-2 py-1 text-xs">{i.estado === 'en_curso' ? 'En curso' : i.estado === 'resuelta' ? 'Resuelta' : 'Abierta'}</span></div><p className="mt-2 text-xs text-stone-600">{dateLabel(i.fechaHora)} · {i.urgencia === 'inmediata' ? 'Atención inmediata' : 'Puede esperar'}{i.planta ? ` · ${i.planta}` : ''}</p>{i.descripcion && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{i.descripcion}</p>}{i.avisadoPor && <p className="mt-2 text-xs text-stone-600">Comunicada por: {i.avisadoPor}</p>}<button type="button" className={`${secondary} mt-3`} disabled={mutationDisabled} onClick={() => editIncident(i)}>Editar incidencia</button></li>)}</ul>}
      </section>}
    </>}
  </main>
}
