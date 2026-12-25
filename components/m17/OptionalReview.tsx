'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { PRIVACY_PATH } from './PublicParts'

export type PublicDiagnosticKind = 'ahorro' | 'ciberseguridad' | 'diagnostico'
export type ReviewPayload = {
  kind: PublicDiagnosticKind
  answers: unknown
  contact: { name: string; email: string; company: string; phone?: string }
  consent: true
  consentVersion: 'm17-2026-12-25'
  website: string
  startedAt: number
  requestId: string
}

export function retryDelay(value: string | null, now = Date.now()): number {
  if (!value) return 60
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(1, Math.ceil(seconds))
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(1, Math.ceil((date - now) / 1000)) : 60
}

export async function sendReview(payload: ReviewPayload, signal?: AbortSignal): Promise<{ ok: true; repeated: boolean }> {
  const response = await fetch('/api/public/diagnosticos', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal,
  })
  const data = await response.json().catch(() => ({}))
  if (response.status === 429) {
    const delay = retryDelay(response.headers.get('Retry-After'))
    throw Object.assign(new Error(`Demasiadas solicitudes. Espera ${delay} segundos antes de reintentar.`), { retryAfter: delay })
  }
  if (!response.ok || data.ok !== true) throw new Error(typeof data.error === 'string' ? data.error.slice(0, 600) : 'No se ha podido guardar la solicitud. Puedes reintentar; tu PDF sigue disponible.')
  return { ok: true, repeated: data.repeated === true }
}

export default function OptionalReview({ kind, answers, startedAt, detailed = false }: { kind: PublicDiagnosticKind; answers: unknown; startedAt: number; detailed?: boolean }) {
  const [contact, setContact] = useState({ name: '', email: '', company: '', phone: '' })
  const [consent, setConsent] = useState(false)
  const [website, setWebsite] = useState('')
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState('')
  const [wait, setWait] = useState(0)
  const requestId = useRef<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (wait <= 0) return
    const timeout = window.setTimeout(() => setWait(value => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timeout)
  }, [wait])

  function changed() { requestId.current = null; setStatus('idle'); setError('') }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!consent || status === 'sending' || wait > 0) return
    setError(''); setStatus('sending')
    try {
      requestId.current ??= crypto.randomUUID()
      controller.current = new AbortController()
      await sendReview({
        kind, answers,
        contact: { name: contact.name.trim(), email: contact.email.trim(), company: contact.company.trim(), ...(contact.phone.trim() ? { phone: contact.phone.trim() } : {}) },
        consent: true, consentVersion: 'm17-2026-12-25', website, startedAt, requestId: requestId.current,
      }, controller.current.signal)
      setStatus('sent')
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') return
      setError(cause instanceof Error ? cause.message : 'No se ha podido guardar la solicitud. Puedes reintentar.')
      if (cause && typeof cause === 'object' && 'retryAfter' in cause) setWait(Number(cause.retryAfter) || 60)
      setStatus('idle')
    }
  }

  return <section className="m17-card" aria-labelledby="m17-contact-title">
    <p className="m17-eyebrow">Opcional · separado de tu resultado y PDF</p>
    <h2 id="m17-contact-title">{detailed ? 'Solicitar diagnóstico y revisión con David' : '¿Quieres que David revise tu caso?'}</h2>
    {kind === 'ciberseguridad' && <p className="m17-muted">Un consultor de Internet Operadores revisa tu caso antes de la sesión.</p>}
    <p className="m17-muted">El diagnóstico cuesta 100 € + IVA, descontables de la implantación si contratas en 60 días. Esta solicitud no es una compra ni autoriza ningún cobro. No te suscribe a una newsletter.</p>
    {status === 'sent' ? <div className="m17-success" role="status"><strong>Solicitud registrada.</strong> IO puede revisar tus respuestas y contactar contigo para concretar el diagnóstico. No se ha realizado ningún cobro ni enviado correo automático.</div> : <form onSubmit={submit} className="m17-form">
      <fieldset className="m17-fieldset m17-stack" disabled={status === 'sending'}>
        <legend>Datos para contactar contigo</legend>
        <p className="m17-small m17-muted">Nombre, correo y empresa son obligatorios solo si quieres enviar esta solicitud.</p>
        <div className="m17-grid">
          <div className="m17-field"><label htmlFor="m17-contact-name">Nombre</label><input className="m17-input" id="m17-contact-name" name="name" autoComplete="name" required maxLength={100} value={contact.name} onChange={event => { changed(); setContact({ ...contact, name: event.target.value }) }} /></div>
          <div className="m17-field"><label htmlFor="m17-contact-email">Correo electrónico</label><input className="m17-input" id="m17-contact-email" name="email" type="email" autoComplete="email" required maxLength={254} value={contact.email} onChange={event => { changed(); setContact({ ...contact, email: event.target.value }) }} /></div>
          <div className="m17-field"><label htmlFor="m17-contact-company">Empresa</label><input className="m17-input" id="m17-contact-company" name="company" autoComplete="organization" required maxLength={160} value={contact.company} onChange={event => { changed(); setContact({ ...contact, company: event.target.value }) }} /></div>
          <div className="m17-field"><label htmlFor="m17-contact-phone">Teléfono (opcional)</label><input className="m17-input" id="m17-contact-phone" name="phone" type="tel" autoComplete="tel" maxLength={30} value={contact.phone} onChange={event => { changed(); setContact({ ...contact, phone: event.target.value }) }} /></div>
        </div>
        <div className="m17-honeypot" hidden aria-hidden="true"><label htmlFor="m17-website">Deja este campo vacío</label><input id="m17-website" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={event => setWebsite(event.target.value)} /></div>
        <label className="m17-consent" htmlFor="m17-consent"><input id="m17-consent" name="consent" type="checkbox" required checked={consent} onChange={event => { changed(); setConsent(event.target.checked) }} /><span>Acepto expresamente que Internet Operadores trate mis datos de contacto y las respuestas de este cuestionario para contactar conmigo y revisar este diagnóstico. He leído la <Link href={PRIVACY_PATH} className="m17-link">política de privacidad</Link>. No autorizo comunicaciones comerciales ajenas a esta solicitud.</span></label>
      </fieldset>
      {error && <p className="m17-error" role="alert">{error}</p>}
      <div className="m17-actions"><button className="m17-button" type="submit" disabled={!consent || status === 'sending' || wait > 0}>{status === 'sending' ? 'Guardando solicitud…' : wait > 0 ? `Reintentar en ${wait} s` : detailed ? 'Solicitar diagnóstico con David' : 'Solicitar revisión con David'}</button></div>
      <p className="m17-help">No guardamos tus respuestas ni datos de contacto en el almacenamiento local o en cookies de esta herramienta. Si sales de la página, se pierde el avance.</p>
    </form>}
  </section>
}
