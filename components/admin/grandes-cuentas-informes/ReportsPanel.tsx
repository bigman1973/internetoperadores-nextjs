'use client'

import Image from 'next/image'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

export interface ReportsPanelProps {
  account: string
  accountName: string
}

export const reportsFocus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5300] focus-visible:ring-offset-2'
export const reportsButton = `inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-900 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60 ${reportsFocus}`
export const reportsPrimary = `inline-flex min-h-11 items-center justify-center rounded-lg bg-[#FF5300] px-4 py-2 text-sm font-semibold text-gray-950 hover:bg-[#ed4d00] disabled:cursor-not-allowed disabled:opacity-60 ${reportsFocus}`
export const reportsField = `block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 disabled:bg-gray-100 ${reportsFocus}`

export function validateReportMonths(desde: string, hasta: string): string | null {
  const monthPattern = /^(\d{4})-(0[1-9]|1[0-2])$/
  if (!monthPattern.test(desde) || !monthPattern.test(hasta)) return 'Selecciona un mes válido en Desde y Hasta.'
  const [startYear, startMonth] = desde.split('-').map(Number)
  const [endYear, endMonth] = hasta.split('-').map(Number)
  if (startYear < 2000 || startYear > 2099 || endYear < 2000 || endYear > 2099) return 'Selecciona meses entre enero de 2000 y diciembre de 2099.'
  const difference = (endYear - startYear) * 12 + endMonth - startMonth
  if (difference < 0) return 'El mes Desde debe ser anterior o igual al mes Hasta.'
  if (difference >= 24) return 'El periodo puede incluir un máximo de 24 meses.'
  return null
}

export async function reportResponseError(response: Response, fallback: string): Promise<Error> {
  const data: unknown = await response.json().catch(() => null)
  if (data && typeof data === 'object') {
    const body = data as Record<string, unknown>
    const nested = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : null
    const code = typeof body.code === 'string' ? body.code : typeof nested?.code === 'string' ? nested.code : ''
    if (/not.?configured|missing.?config|onedrive.*unavailable|history.*unavailable/i.test(code)) {
      return new Error('El archivo de OneDrive no está disponible. Contacta con administración para revisar la configuración.')
    }
    const message = typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : typeof nested?.message === 'string' ? nested.message : ''
    // Never expose storage URLs or diagnostics from infrastructure to the user.
    if (message && !/https?:\/\/|stack trace|client_secret|access_token/i.test(message)) return new Error(message)
  }
  if (response.status === 401) return new Error('Tu sesión ha caducado. Vuelve a iniciar sesión para continuar.')
  if (response.status === 403) return new Error('No tienes permiso para realizar esta operación.')
  if (response.status === 404) return new Error('El archivo no está disponible o ya no existe.')
  if (response.status === 503) return new Error('El archivo de OneDrive no está disponible. Inténtalo de nuevo más tarde.')
  return new Error(fallback)
}

export async function fetchReportPdf(url: string, signal: AbortSignal): Promise<{ blob: Blob; filename: string | null }> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal, headers: { Accept: 'application/pdf' } })
  if (!response.ok) throw await reportResponseError(response, 'No se pudo obtener el PDF. Inténtalo de nuevo.')
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/pdf')) {
    throw await reportResponseError(response, 'El servidor no ha devuelto un PDF válido. Inténtalo de nuevo.')
  }
  const blob = await response.blob()
  if (!blob.size || await blob.slice(0, 5).text() !== '%PDF-') throw new Error('El archivo recibido no es un PDF válido.')
  const disposition = response.headers.get('content-disposition') || ''
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  let filename = disposition.match(/filename="([^"]+)"/i)?.[1] || null
  if (encoded) {
    try { filename = decodeURIComponent(encoded) } catch { /* Keep the plain filename when encoding is invalid. */ }
  }
  return { blob, filename }
}

export function downloadReportPdf(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename.replace(/[\\/\u0000-\u001f\u007f]/g, '_')
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Allow the browser to finish consuming the blob before releasing it.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function currentMonth() {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
}

export default function ReportsPanel({ account, accountName }: ReportsPanelProps) {
  const id = useId()
  const [desde, setDesde] = useState(currentMonth)
  const [hasta, setHasta] = useState(currentMonth)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const controller = useRef<AbortController | null>(null)

  useEffect(() => {
    setError(null)
    setNotice('')
    setLoading(false)
    return () => { controller.current?.abort(); controller.current = null }
  }, [account])

  async function generate(event?: FormEvent) {
    event?.preventDefault()
    if (controller.current) return
    setError(null)
    setNotice('')
    const validation = validateReportMonths(desde, hasta)
    if (validation) { setError(validation); return }
    const request = new AbortController()
    controller.current = request
    setLoading(true)
    try {
      const params = new URLSearchParams({ formato: 'horas', desde, hasta })
      const result = await fetchReportPdf(`/api/admin/clientes/ggcc/draxton/informes/generar?${params}`, request.signal)
      if (request.signal.aborted) return
      downloadReportPdf(result.blob, result.filename || `informe-horas-actuaciones-${account}-${desde}-${hasta}.pdf`)
      setNotice('El PDF está preparado y se ha iniciado la descarga.')
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof TypeError ? 'No se pudo conectar con el servidor. Comprueba la conexión e inténtalo de nuevo.' : cause instanceof SyntaxError ? 'La respuesta del servidor no es válida. Inténtalo de nuevo.' : cause instanceof Error ? cause.message : 'No se pudo generar el informe. Comprueba la conexión e inténtalo de nuevo.')
    } finally {
      if (controller.current === request) { controller.current = null; setLoading(false) }
    }
  }

  function cancel() {
    controller.current?.abort()
    controller.current = null
    setLoading(false)
    setNotice('Solicitud cancelada. Puedes volver a generar el informe.')
  }

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-2xl border border-gray-200 bg-white p-4 text-gray-900 sm:p-6" style={{ colorScheme: 'light' }}>
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-600">{accountName}</p>
          <h2 id={`${id}-title`} className="text-2xl font-bold tracking-tight">Informes</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-600">Preparados para compartir con el cliente, sin datos internos.</p>
        </div>
        <Image src="/images/logo-internetoperadores.webp" alt="Internet Operadores" width={160} height={48} className="h-auto max-w-full self-start object-contain" />
      </div>

      <div className="mt-6 rounded-xl border border-orange-100 bg-orange-50/50 p-4">
        <h3 className="text-base font-semibold">Horas y actuaciones</h3>
        <p id={`${id}-help`} className="mt-2 text-sm leading-6 text-gray-700">Incluye horas contratadas y consumidas, balances y detalle de actuaciones del periodo seleccionado. Selecciona hasta 24 meses, incluidos el inicio y el final.</p>
        <form onSubmit={generate} noValidate className="mt-4 space-y-4" aria-describedby={`${id}-help`} aria-busy={loading}>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor={`${id}-desde`} className="mb-1.5 block text-sm font-medium">Desde</label>
              <input id={`${id}-desde`} name="desde" type="month" required value={desde} onChange={event => { setDesde(event.target.value); setError(null); setNotice('') }} disabled={loading} className={reportsField} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : `${id}-help`} />
            </div>
            <div className="min-w-0">
              <label htmlFor={`${id}-hasta`} className="mb-1.5 block text-sm font-medium">Hasta</label>
              <input id={`${id}-hasta`} name="hasta" type="month" required value={hasta} onChange={event => { setHasta(event.target.value); setError(null); setNotice('') }} disabled={loading} className={reportsField} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : `${id}-help`} />
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button type="submit" disabled={loading} className={reportsPrimary}>Informe de horas y actuaciones</button>
            {loading && <button type="button" onClick={cancel} className={reportsButton}>Cancelar generación</button>}
            {error && <button type="button" onClick={() => void generate()} className={reportsButton}>Reintentar</button>}
          </div>
          <div role="status" aria-live="polite" aria-atomic="true" className="text-sm text-gray-600">{loading ? 'Preparando el PDF…' : notice}</div>
          {error && <p id={`${id}-error`} role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        </form>
      </div>
    </section>
  )
}
