'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

/** Sólo se monta para escritores CRM con notas autorizadas, fuera de actuación. */
export default function NoteComposer({ empresaId, onSaved }: { empresaId: string; onSaved: () => void }) {
  const id = useId()
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const alive = useRef(false)
  const draft = useRef<{ description: string; requestId: string } | null>(null)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; pending.current?.abort(); draft.current = null }
  }, [])
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !alive.current) return
    const value = description.trim()
    if (value.length < 2 || value.length > 20_000) { setError('Escribe una nota de entre 2 y 20.000 caracteres.'); return }
    if (!draft.current || draft.current.description !== value) draft.current = { description: value, requestId: crypto.randomUUID() }
    const controller = new AbortController()
    pending.current = controller
    setSaving(true); setError(null); setSuccess(false)
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, 15_000)
    try {
      const response = await fetch(`/api/admin/crm/empresas/${encodeURIComponent(empresaId)}`, {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'registrar_actividad', type: 'NOTA', description: value, clientRequestId: draft.current.requestId }),
      })
      const result = await response.json().catch(() => null)
      if (!alive.current || controller.signal.aborted) return
      if (!response.ok || result?.success !== true) throw new Error(response.status === 401 || response.status === 403
        ? 'No tienes permiso para guardar notas con esta identidad.'
        : 'No se ha podido guardar la nota en el CRM. Puedes reintentar con el mismo identificador de operación.')
      draft.current = null
      setDescription(''); setSuccess(true)
      onSaved()
    } catch (caught) {
      if (alive.current) setError(timedOut
        ? 'La consulta ha tardado demasiado. Comprueba la actividad antes de reintentar; se conserva el identificador para evitar duplicados.'
        : caught instanceof Error && caught.message.startsWith('No ')
          ? caught.message : 'No se ha podido guardar la nota. Revisa tus permisos o reintenta.')
    } finally {
      clearTimeout(timer)
      pending.current = null
      if (alive.current) setSaving(false)
    }
  }
  return <form onSubmit={save} className="mt-4 space-y-3 border-t border-slate-200 pt-4" aria-busy={saving}>
    <label htmlFor={id} className="block text-sm font-semibold text-slate-900">Nueva nota interna</label>
    <textarea id={id} value={description} maxLength={20_000} minLength={2} required rows={4} disabled={saving} aria-describedby={`${id}-help`} onChange={event => { setDescription(event.target.value); setSuccess(false) }} className="block w-full min-w-0 rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-100 disabled:bg-slate-100" />
    <p id={`${id}-help`} className="text-xs text-slate-500">Se guarda únicamente en el CRM. No se envía correo y nunca se incluye en la versión cliente del informe.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {success && <p role="status" className="text-sm text-emerald-700">Nota guardada. Actualizando sólo el bloque de actividad.</p>}
    <button type="submit" disabled={saving || description.trim().length < 2} className="inline-flex min-h-11 items-center rounded-xl bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-600">{saving ? 'Guardando nota…' : 'Guardar nota interna'}</button>
  </form>
}
