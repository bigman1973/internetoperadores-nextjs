'use client'

import { cloneElement, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react'
import {
  ACTUACIONES_API,
  centsLabel,
  minutesLabel,
  type ActuacionDelivery,
  type ActuacionDraft,
  type ActuacionRateDTO as ActuacionRate,
  type ActuacionRowDTO as ActuacionRow,
  type ActuacionesData,
  type ActuacionState,
  type ActuacionType,
  type TravelMode,
} from '@/lib/draxton-actuaciones-contract'

const inputClass = 'mt-1 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-gray-50'
const primaryClass = 'rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50'
const secondaryClass = 'rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50'
const stateLabels: Record<ActuacionState, string> = { pendiente: 'Pendiente', en_albaran: 'En albarán', facturado: 'Facturado', informativo: 'Informativo · fuera de reclamación' }
const typeLabels: Record<ActuacionType, string> = { presencial: 'Presencial', remoto: 'Remoto', desplazamiento: 'Desplazamiento', gasto: 'Gasto', actualizacion: 'Actualización' }
const travelLabels: Record<TravelMode, string> = {
  pendiente: 'Pendiente de acreditar',
  fijo_km: 'Fijo',
  horas_km: 'Horas',
  fijo_horas_km: 'Fijo + horas',
}

type Tab = 'actuaciones' | 'tarifas' | 'albaranes'
type MutationKind = 'guardar' | 'tarifa' | 'albaran' | 'facturar'
type DeliverySummary = Pick<ActuacionDelivery, 'id' | 'numero'>
type MutationBody = Record<string, unknown> & { action: MutationKind; requestId: string }
type Retry = { body: MutationBody; label: string }
type RateForm = { from: string; hour: string; fixed: string; travelMode: TravelMode; notes: string }
const initialRate: RateForm = { from: '2026-12-02', hour: '51.66', fixed: '47.37', travelMode: 'fijo_horas_km', notes: '' }
const actualizacionHour = '106.52'

function isInformative(row: ActuacionRow) {
  return row.estado === 'informativo' || row.fecha.slice(0, 4) < '2026'
}

function albaranBlockReason(row: ActuacionRow): string | null {
  if (isInformative(row)) return 'Histórico / informativo: fuera de la reclamación actual y del albarán.'
  if (row.estado !== 'pendiente') return 'La actuación ya no está pendiente.'
  if ((row.tipo === 'gasto' || row.gastoCents > 0) && !row.expenseReceiptRef?.trim()) return row.gastoCents === 980 ? 'Gasto pendiente de justificante. El parking de 9,80 € no está listo para albarán.' : 'Gasto pendiente de justificante: no está listo para albarán.'
  if (row.tipo === 'actualizacion' && (!row.actualizacionId?.trim() || row.hourRateCents !== 10652)) return 'Actualización pendiente de vinculación o tarifa confirmada de 106,52 €/h.'
  if (row.pendingReasons.length) return row.pendingReasons.join(' · ')
  if (row.amountCents === null) return 'Importe pendiente de calcular.'
  if (!Number.isSafeInteger(row.amountCents) || row.amountCents < 0) return 'Importe no válido para albarán.'
  if (row.tipo === 'desplazamiento' && row.rate.travelMode === 'pendiente') return 'Desplazamiento pendiente de tarifa acreditada.'
  const requiresHours = ['presencial', 'remoto', 'actualizacion'].includes(row.tipo)
    || (row.tipo === 'desplazamiento' && ['horas_km', 'fijo_horas_km'].includes(row.rate.travelMode))
  if (requiresHours && row.minutos === null) return 'Horas pendientes de completar.'
  return null
}

function today() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// Sin parseFloat, exponentes, separadores de miles ni redondeo silencioso.
function decimalHundredths(value: string, label: string): number {
  const clean = value.trim()
  if (clean.length > 32 || !/^\d+(?:[.,]\d{1,2})?$/.test(clean)) throw new Error(`${label}: escribe un número positivo o cero, con un máximo de dos decimales (sin separador de miles).`)
  const [whole, fraction = ''] = clean.replace(',', '.').split('.')
  const result = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'))
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${label}: importe fuera de rango.`)
  return Number(result)
}

function decimalString(value: number) {
  const exact = BigInt(value)
  return `${exact / BigInt(100)}.${String(exact % BigInt(100)).padStart(2, '0')}`
}

function applicableRate(rates: ActuacionRate[], fecha: string) {
  return [...rates].filter(rate => rate.from.slice(0, 10) <= fecha)
    .sort((a, b) => b.from.localeCompare(a.from) || b.version - a.version)[0]
}

function emptyDraft(rates: ActuacionRate[] = []): ActuacionDraft {
  const fecha = today()
  const rate = applicableRate(rates, fecha)
  return {
    tecnicoId: null, tecnicoNombre: '', fecha, horas: '', tipo: 'remoto', km: '0.00', gasto: '0.00',
    tarifaHora: rate ? decimalString(rate.hourCents) : '', descripcion: '', solicitadoPor: '', incidenciaId: null,
    pagadoNomina: false, mesNomina: null, observaciones: '',
  }
}

function rowDraft(row: ActuacionRow): ActuacionDraft {
  return {
    tecnicoId: row.tecnicoId, tecnicoNombre: row.tecnicoNombre, fecha: row.fecha.slice(0, 10),
    horas: row.minutos === null ? '' : minutesLabel(row.minutos), tipo: row.tipo,
    km: row.kmHundredths === undefined ? '0.00' : decimalString(row.kmHundredths), gasto: decimalString(row.gastoCents), tarifaHora: row.tipo === 'actualizacion' ? actualizacionHour : decimalString(row.hourRateCents),
    descripcion: row.descripcion, solicitadoPor: row.solicitadoPor, incidenciaId: row.incidenciaId,
    pagadoNomina: row.pagadoNomina ?? false, mesNomina: row.mesNomina ?? null, observaciones: row.observaciones ?? '',
    ...(row.expenseReceiptRef !== undefined ? { expenseReceiptRef: row.expenseReceiptRef } : {}),
    ...(row.actualizacionId !== undefined ? { actualizacionId: row.actualizacionId } : {}),
    aplicarTarifaVigente: false,
  }
}

function dateLabel(value: string) {
  const date = value.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split('-').reverse().join('/') : value
}

function Field({ label, children, hint, wide = false }: { label: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string }>; hint?: string; wide?: boolean }) {
  const id = useId()
  return <div className={wide ? 'min-w-0 md:col-span-2' : 'min-w-0'}>
    <label htmlFor={id} className="block text-sm font-medium text-gray-700">{label}</label>
    {cloneElement(children, { id, ...(hint ? { 'aria-describedby': `${id}-hint` } : {}) })}
    {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-gray-500">{hint}</p>}
  </div>
}

function ExportLinks({ delivery }: { delivery: DeliverySummary }) {
  const base = `${ACTUACIONES_API}/albaranes/${encodeURIComponent(delivery.id)}/exportar`
  return <div className="flex flex-wrap gap-3 text-sm">
    <a className="font-medium text-indigo-700 underline underline-offset-2" href={`${base}?formato=pdf`} aria-label={`Exportar ${delivery.numero} en PDF`}>PDF</a>
    <a className="font-medium text-indigo-700 underline underline-offset-2" href={`${base}?formato=xlsx`} aria-label={`Exportar ${delivery.numero} en Excel`}>Excel (XLSX)</a>
  </div>
}

function isData(value: unknown): value is ActuacionesData {
  if (!value || typeof value !== 'object') return false
  const data = value as ActuacionesData
  return Array.isArray(data.rows) && Array.isArray(data.rates) && Array.isArray(data.deliveries)
    && Array.isArray(data.tecnicos) && Array.isArray(data.incidencias) && !!data.permissions && !!data.totals
}

function deliverySummary(value: unknown): DeliverySummary | null {
  if (!value || typeof value !== 'object') return null
  const delivery = value as DeliverySummary
  return typeof delivery.id === 'string' && typeof delivery.numero === 'string' ? { id: delivery.id, numero: delivery.numero } : null
}

export default function DraxtonActuacionesPanel() {
  const [data, setData] = useState<ActuacionesData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [tab, setTab] = useState<Tab>('actuaciones')
  const [estado, setEstado] = useState<ActuacionState | ''>('')
  const [tecnico, setTecnico] = useState('')
  const [anio, setAnio] = useState('2026')
  const [selected, setSelected] = useState<string[]>([])
  const [confirmDelivery, setConfirmDelivery] = useState(false)
  const [lastDelivery, setLastDelivery] = useState<DeliverySummary | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<ActuacionRow | null>(null)
  const [draft, setDraft] = useState<ActuacionDraft>(() => emptyDraft())
  const [rateForm, setRateForm] = useState<RateForm>(initialRate)
  const [showRateForm, setShowRateForm] = useState(false)
  const [invoiceRow, setInvoiceRow] = useState<ActuacionRow | null>(null)
  const [facturaNumero, setFacturaNumero] = useState('')
  const [retry, setRetry] = useState<Retry | null>(null)
  const mounted = useRef(false)
  const busyRef = useRef(false)
  const generation = useRef(0)
  const getController = useRef<AbortController | null>(null)
  const postController = useRef<AbortController | null>(null)
  const retryRef = useRef<Retry | null>(null)
  const customHour = useRef(false)
  const formHeading = useRef<HTMLHeadingElement | null>(null)
  const invoiceHeading = useRef<HTMLHeadingElement | null>(null)

  const invalidateGet = useCallback(() => {
    getController.current?.abort()
    ++generation.current
  }, [])

  const clearPrivate = useCallback(() => {
    setData(null); setSelected([]); setEditing(null); setDraft(emptyDraft()); setShowForm(false)
    setInvoiceRow(null); setFacturaNumero(''); setLastDelivery(null); setConfirmDelivery(false)
    setRateForm(initialRate); setShowRateForm(false); setMessage(''); setRetry(null); retryRef.current = null
  }, [])

  const loadData = useCallback(async (): Promise<ActuacionesData | null> => {
    getController.current?.abort()
    const controller = new AbortController()
    getController.current = controller
    const current = ++generation.current
    if (!mounted.current) return null
    setLoading(true); setData(null); setSelected([]); setConfirmDelivery(false)
    const query = new URLSearchParams()
    if (estado) query.set('estado', estado)
    if (tecnico) query.set('tecnico', tecnico)
    if (anio) query.set('anio', anio)
    try {
      const response = await fetch(`${ACTUACIONES_API}${query.size ? `?${query}` : ''}`, {
        credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      })
      if (!mounted.current || current !== generation.current) return null
      if ([401, 403, 404].includes(response.status)) {
        clearPrivate()
        setError(response.status === 401 ? 'La sesión no está disponible. Accede de nuevo para consultar el módulo.'
          : response.status === 403 ? 'No tienes permiso para acceder a estas actuaciones.' : 'El módulo no está disponible.')
        return null
      }
      const payload = await response.json()
      if (!mounted.current || current !== generation.current) return null
      if (!response.ok || payload.success === false) throw new Error(typeof payload.error === 'string' ? payload.error : 'No se pudieron cargar las actuaciones.')
      const next = isData(payload.data) ? payload.data : isData(payload) ? payload : null
      if (!next) throw new Error('La API devolvió datos incompletos. Vuelve a cargar el módulo.')
      if (!next.permissions.read) {
        clearPrivate(); setError('No tienes permiso de lectura.'); return null
      }
      setData(next)
      if (next.readOnly || !next.permissions.write) {
        setEditing(null); setShowForm(false); setDraft(emptyDraft()); setShowRateForm(false)
        setInvoiceRow(null); setFacturaNumero('')
      }
      if (!next.permissions.confirm) { setInvoiceRow(null); setFacturaNumero('') }
      if (!next.permissions.export) setLastDelivery(null)
      return next
    } catch (cause) {
      if (!mounted.current || current !== generation.current || controller.signal.aborted) return null
      setData(null)
      setError(cause instanceof Error ? cause.message : 'Error de red al cargar las actuaciones.')
      return null
    } finally {
      if (mounted.current && current === generation.current) setLoading(false)
    }
  }, [estado, tecnico, anio, clearPrivate])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false; invalidateGet()
      postController.current?.abort()
    }
  }, [invalidateGet])

  useEffect(() => {
    if (!busyRef.current && !retryRef.current) {
      setError(''); setMessage(''); setLastDelivery(null)
      setShowForm(false); setEditing(null); setDraft(emptyDraft()); setInvoiceRow(null); setFacturaNumero('')
      void loadData()
    }
    return invalidateGet
  }, [loadData, invalidateGet])

  useEffect(() => {
    if (showForm) formHeading.current?.focus()
  }, [showForm, editing?.id])

  useEffect(() => {
    if (invoiceRow) invoiceHeading.current?.focus()
  }, [invoiceRow])

  const canWrite = !!data?.permissions.write && !data.readOnly
  const canConfirm = canWrite && !!data?.permissions.confirm
  const canExport = !!data?.permissions.export
  const canGenerate = canConfirm && canExport
  // Optional for old fixtures/responses: missing is always fail-closed.
  const canManagePrivateData = data?.canManagePrivateData === true
  const locked = busy || !!retry
  const linkedUpdate = !!editing?.actualizacionId
  const currentRows = useMemo(() => data?.rows.filter(row => !isInformative(row)) ?? [], [data])
  const historicalRows = useMemo(() => data?.rows.filter(isInformative) ?? [], [data])
  const eligible = useMemo(() => currentRows.filter(row => albaranBlockReason(row) === null), [currentRows])
  const selectedRows = useMemo(() => eligible.filter(row => selected.includes(row.id)), [eligible, selected])
  const selectedTotal = selectedRows.reduce((sum, row) => sum + (row.amountCents as number), 0)
  const years = useMemo(() => {
    const last = Math.max(2026, new Date().getFullYear() + 1, ...(data?.rows.map(row => Number(row.fecha.slice(0, 4))).filter(Number.isFinite) ?? []))
    return Array.from({ length: last - 2023 + 1 }, (_, index) => String(2023 + index)).reverse()
  }, [data])

  async function mutate(body: MutationBody, label: string) {
    if (busyRef.current || !mounted.current) return
    // Un resultado de red incierto solo puede reintentarse con el mismo cuerpo e ID.
    if (retryRef.current && JSON.stringify(retryRef.current.body) !== JSON.stringify(body)) return
    busyRef.current = true; setBusy(true); setError(''); setMessage('')
    getController.current?.abort(); ++generation.current; setLoading(false)
    const controller = new AbortController()
    postController.current = controller
    let confirmed = false
    try {
      const response = await fetch(ACTUACIONES_API, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: controller.signal,
      })
      if (!mounted.current) return
      if ([401, 403, 404].includes(response.status)) {
        clearPrivate()
        setError(response.status === 401 ? 'La sesión no está disponible. No se muestran datos privados.'
          : response.status === 403 ? 'No tienes permiso para realizar esta operación.' : 'El módulo no está disponible.')
        return
      }
      // Los errores HTTP definitivos no requieren conservar el reintento.
      if (response.status >= 400 && response.status < 500) {
        const payload = await response.json().catch(() => ({}))
        setRetry(null); retryRef.current = null
        setError(typeof payload.error === 'string' ? payload.error : 'La operación fue rechazada. Revisa los datos y permisos.')
        if (response.status === 409) {
          setShowForm(false); setEditing(null); setInvoiceRow(null); setConfirmDelivery(false)
          await loadData()
          setError('Los datos han cambiado. Se ha actualizado la lista; revisa la versión y vuelve a intentarlo.')
        }
        return
      }
      if (!response.ok) throw new Error('No se ha podido confirmar la respuesta del servidor.')
      const payload = await response.json()
      if (!mounted.current) return
      const result = payload.result && typeof payload.result === 'object' ? payload.result : payload
      if (payload.success === false || result.success === false) {
        setRetry(null); retryRef.current = null
        setError(typeof result.error === 'string' ? result.error : 'La operación no se ha guardado.')
        return
      }
      if (payload.success !== true && result.success !== true) throw new Error('Respuesta sin confirmación de guardado.')
      confirmed = true; setRetry(null); retryRef.current = null
      const returnedData = isData(payload.data) ? payload.data : null
      let delivery = body.action === 'albaran'
        ? deliverySummary(result.delivery) ?? deliverySummary(result.albaran)
          ?? deliverySummary(returnedData?.deliveries.find(item => item.requestId === body.requestId))
        : null
      if (body.action === 'guardar') { setShowForm(false); setEditing(null); setDraft(emptyDraft()) }
      if (body.action === 'tarifa') { setShowRateForm(false); setRateForm(initialRate) }
      if (body.action === 'facturar') { setInvoiceRow(null); setFacturaNumero('') }
      if (body.action === 'albaran') { setSelected([]); setConfirmDelivery(false) }
      setMessage(body.action === 'albaran' ? 'Borrador de albarán guardado. No se ha enviado ni facturado.'
        : body.action === 'facturar' ? 'Referencia de factura registrada manualmente. No se ha emitido ni enviado ninguna factura.'
          : body.action === 'tarifa' ? 'Nueva versión de tarifa guardada. El histórico y las tarifas congeladas no se modifican.' : 'Actuación guardada.')
      const refreshed = await loadData()
      if (!mounted.current) return
      if (body.action === 'albaran' && refreshed?.permissions.export) {
        delivery ??= deliverySummary(refreshed.deliveries.find(item => item.requestId === body.requestId))
        setLastDelivery(delivery)
      }
    } catch (cause) {
      if (!mounted.current || controller.signal.aborted) return
      if (!confirmed) {
        const pending = { body, label }
        retryRef.current = pending; setRetry(pending)
        setError('No hay confirmación de la operación. Puede haberse guardado: reintenta la misma solicitud, sin cambiar datos, para evitar duplicados.')
      } else {
        setError('La operación se guardó, pero no se pudo actualizar la lista. Recarga antes de continuar.')
        setData(null)
      }
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }

  function send(action: MutationKind, fields: Record<string, unknown>, label: string) {
    if (busyRef.current || retryRef.current) return
    if (!canWrite || ((action === 'albaran' || action === 'facturar') && !canConfirm) || (action === 'albaran' && !canExport)) return
    try {
      void mutate({ action, requestId: crypto.randomUUID(), ...fields }, label)
    } catch {
      setError('No se puede generar un identificador seguro para la solicitud. Usa una conexión HTTPS y un navegador actualizado.')
    }
  }

  function saveActuacion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data || (editing && editing.estado !== 'pendiente')) return
    try {
      const horas = draft.horas.trim()
      if (horas && !/^\d{2}:[0-5]\d$/.test(horas)) throw new Error('Horas: usa HH:MM entre 00:00 y 99:59 (por ejemplo, 02:30), nunca horas decimales. Déjalo vacío si están pendientes.')
      if (!draft.tecnicoId || !data.tecnicos.some(item => item.id === draft.tecnicoId)) throw new Error('Selecciona un técnico disponible de la lista real.')
      if (draft.incidenciaId && !data.incidencias.some(item => item.id === draft.incidenciaId)) throw new Error('La incidencia ya no está disponible. Selecciona otra o deja el campo sin vincular.')
      if (canManagePrivateData && draft.pagadoNomina && !draft.mesNomina) throw new Error('Indica el mes de nómina si está pagado.')
      const next: ActuacionDraft = {
        ...draft, horas, km: canManagePrivateData ? decimalString(decimalHundredths(draft.km, 'Kilómetros')) : draft.km,
        gasto: decimalString(decimalHundredths(draft.gasto, 'Gasto')),
        tarifaHora: draft.tipo === 'actualizacion' ? actualizacionHour : draft.tarifaHora.trim() ? decimalString(decimalHundredths(draft.tarifaHora, 'Tarifa por hora')) : '',
        mesNomina: draft.pagadoNomina ? draft.mesNomina : null,
      }
      if (next.tipo === 'gasto' && ((horas !== '' && horas !== '00:00') || (canManagePrivateData && decimalHundredths(next.km, 'Kilómetros') !== 0))) {
        throw new Error('Una actuación de tipo Gasto no admite horas ni kilómetros. Deja la duración vacía o en 00:00 y los kilómetros en cero; no se ignorarán valores ocultos.')
      }
      setError('')
      const { pagadoNomina, mesNomina, observaciones, km, ...publicDraft } = next
      send('guardar', { ...(editing ? { id: editing.id, expectedVersion: editing.version } : {}), draft: canManagePrivateData ? next : publicDraft }, editing ? 'Actualizar actuación' : 'Guardar actuación')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Revisa los datos de la actuación.') }
  }

  function saveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const next = {
        from: rateForm.from, hourCents: decimalHundredths(rateForm.hour, 'Precio por hora'),
        kmCents: 0, fixedCents: decimalHundredths(rateForm.fixed, 'Importe fijo'),
        travelMode: rateForm.travelMode, ...(canManagePrivateData ? { notes: rateForm.notes } : {}),
      }
      setError(''); send('tarifa', { draft: next }, 'Guardar nueva versión de tarifa')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Revisa los importes de la tarifa.') }
  }

  function openNew() {
    if (!canWrite || locked) return
    customHour.current = false; setDraft(emptyDraft(data?.rates)); setEditing(null); setShowForm(true); setTab('actuaciones')
    setInvoiceRow(null); setError(''); setMessage(''); setConfirmDelivery(false)
  }

  function openEdit(row: ActuacionRow) {
    if (!canWrite || locked || row.estado !== 'pendiente' || isInformative(row)) return
    customHour.current = true; setDraft(rowDraft(row)); setEditing(row); setShowForm(true)
    setInvoiceRow(null); setError(''); setMessage(''); setConfirmDelivery(false)
  }

  function changeDate(fecha: string) {
    const rate = applicableRate(data?.rates ?? [], fecha)
    setDraft(previous => ({ ...previous, fecha, ...(previous.tipo === 'actualizacion' ? { tarifaHora: actualizacionHour } : !editing && !customHour.current ? { tarifaHora: rate ? decimalString(rate.hourCents) : '' } : {}) }))
  }

  function toggleSelection(id: string) {
    if (!canGenerate || locked || !eligible.some(row => row.id === id)) return
    setSelected(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id])
    setConfirmDelivery(false)
  }

  function saveInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!invoiceRow || invoiceRow.estado !== 'en_albaran' || !facturaNumero.trim()) return
    send('facturar', { id: invoiceRow.id, expectedVersion: invoiceRow.version, facturaNumero: facturaNumero.trim() }, 'Registrar referencia de factura')
  }

  const orderedRates = [...(data?.rates ?? [])].sort((a, b) => b.version - a.version)

  return <div className="mx-auto w-full min-w-0 max-w-7xl space-y-5 p-4 text-gray-900 sm:p-6" aria-busy={busy || loading}>
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
      <div className="min-w-0">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-indigo-600">Draxton · Administración</p>
        <h1 className="text-2xl font-bold text-gray-900">Actuaciones facturables</h1>
        <p className="mt-1 max-w-2xl text-sm text-gray-500">Actuaciones, tarifas versionadas y borradores de albarán. Sin envío ni facturación real.</p>
      </div>
      {canWrite && <button type="button" disabled={locked || loading} onClick={openNew} className={`${primaryClass} shrink-0`}>Nueva actuación</button>}
    </header>

    <div className="space-y-3" aria-live="polite">
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</p>}
      {retry && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">Resultado pendiente de confirmar</p>
        <p className="mt-1">Los datos y filtros permanecen bloqueados. Se reutilizará el mismo identificador y el mismo contenido; no generes otro albarán ni recargues mientras resuelves esta solicitud.</p>
        <button type="button" disabled={busy} className={`${secondaryClass} mt-3`} onClick={() => void mutate(retry.body, retry.label)}>{busy ? 'Confirmando…' : `Reintentar: ${retry.label}`}</button>
      </div>}
      {lastDelivery && canExport && <div className="flex flex-col justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-4 sm:flex-row sm:items-center">
        <p className="text-sm text-indigo-900">Borrador guardado: <strong>{lastDelivery.numero}</strong></p>
        <ExportLinks delivery={lastDelivery} />
      </div>}
    </div>

    <fieldset disabled={locked} className="min-w-0 space-y-5">
      <legend className="sr-only">Consulta y gestión de actuaciones Draxton</legend>
      {data && <>
        <section className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm" aria-label="Permisos del módulo">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <strong className={data.readOnly || !canWrite ? 'text-amber-800' : 'text-gray-700'}>{data.readOnly || !canWrite ? 'Solo lectura' : 'Edición habilitada'}</strong>
            {(['read', 'write', 'confirm', 'export'] as const).map(permission => <span key={permission} className="text-xs text-gray-600">
              {{ read: 'Lectura', write: 'Escritura', confirm: 'Confirmación', export: 'Exportación' }[permission]}: <strong>{data.permissions[permission] ? 'Sí' : 'No'}</strong>
            </span>)}
          </div>
          {data.readOnly && <p className="mt-2 text-xs text-gray-600">El almacenamiento está en modo de solo lectura. No se pueden guardar actuaciones, tarifas ni cambios de estado.</p>}
          {data.importStatus && <p className="mt-2 break-words text-xs text-gray-500">Estado de importación: {data.importStatus}</p>}
        </section>

        <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" aria-label="Alcance de la reclamación">
          <h2 className="font-semibold">Reclamación actual: 2026 · históricos fuera de pendientes</h2>
          <p className="mt-1">Los datos de 2023–2025 son informativos: se muestran separados y no se incluyen en la reclamación actual ni se pueden seleccionar para albarán. Fonolleres es un importe declarado por Víctor, aparte; no implica actuaciones listas para facturar.</p>
          <p className="mt-2">El parking declarado de 9,80 € requiere justificante: mientras esté pendiente, no es elegible para albarán. Las horas PENDIENTES y cualquier otro requisito sin acreditar también lo bloquean. No se genera ni envía automáticamente ningún documento.</p>
        </section>

        {data.initialImport && <section className="rounded-lg border border-indigo-200 bg-indigo-50 p-4" aria-label="Resumen declarado de la carga inicial">
          <h2 className="text-sm font-semibold text-indigo-900">Carga inicial {data.initialImport.year} · importes declarados antes de IVA</h2>
          <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-indigo-800">Subtotal declarado de actuaciones</dt><dd className="mt-1 text-lg font-semibold">{centsLabel(data.initialImport.subtotalCents)}</dd></div>
            <div><dt className="text-xs text-indigo-800">Fonolleres · declarado por Víctor, aparte</dt><dd className="mt-1 text-lg font-semibold">{centsLabel(data.initialImport.fonolleresCents)}</dd></div>
            <div><dt className="text-xs text-indigo-800">Total declarado, incluido Fonolleres</dt><dd className="mt-1 text-lg font-semibold">{centsLabel(data.initialImport.totalDeclaredCents)}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-indigo-800">Resumen del archivo inicial, no suma actual de las filas ni importe íntegramente elegible para albarán. Los cambios posteriores se consultan en las actuaciones y sus pendientes. Estado: {data.initialImport.status}.</p>
          <p className="mt-1 text-xs text-indigo-800">{data.initialImport.rowsCount} filas iniciales · {data.initialImport.linkedUpdates} Actualizaciones vinculadas · {data.initialImport.newUpdates} nuevas. {data.initialImport.parkingReceiptPending ? 'Parking pendiente de justificante en la carga inicial.' : 'Revisa los justificantes actuales por actuación.'}</p>
        </section>}

        <section className="rounded-lg border border-gray-200 bg-white p-4 text-sm" aria-label="Facturación confirmada">
          <h2 className="font-semibold">Tarifas de facturación confirmadas</h2>
          <p className="mt-1">Actuaciones: <strong>51,66 €/h</strong>. Desplazamientos: <strong>47,37 € de fijo + horas</strong>, aplicado explícitamente a los 3 desplazamientos confirmados.</p>
          <p className="mt-1">Actualización Alejandro (N2 × 4 / N1): <strong>106,52 €/h</strong>. Cada fila conserva su tarifa histórica acreditada; no se extrapola esta tarifa a 2023–2025.</p>
        </section>

        <section aria-label="Totales pendientes" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-medium uppercase text-gray-500">Actuaciones pendientes</p><p className="mt-1 text-2xl font-bold">{data.totals.pendingCount}</p></div>
          <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-medium uppercase text-gray-500">Importe pendiente conocido</p><p className="mt-1 text-2xl font-bold text-indigo-700">{centsLabel(data.totals.pendingKnownCents)}</p><p className="mt-1 text-xs text-gray-500">Subtotal conocido, sin importes por determinar. Puede incluir gastos sin justificante: no equivale al importe listo para albarán.</p></div>
          <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-medium uppercase text-gray-500">Pendientes de calcular</p><p className={`mt-1 text-2xl font-bold ${data.totals.pendingUnknownCount ? 'text-amber-700' : 'text-gray-900'}`}>{data.totals.pendingUnknownCount}</p><p className="mt-1 text-xs text-gray-500">Un importe desconocido nunca se considera cero.</p></div>
        </section>
      </>}

      <nav className="flex gap-1 overflow-x-auto border-b border-gray-200" aria-label="Vistas del módulo">
        {([{ key: 'actuaciones', label: 'Actuaciones' }, { key: 'tarifas', label: 'Tarifas' }, { key: 'albaranes', label: 'Albaranes' }] as { key: Tab; label: string }[]).map(item =>
          <button type="button" key={item.key} aria-current={tab === item.key ? 'page' : undefined} onClick={() => { setTab(item.key); setConfirmDelivery(false) }} className={`shrink-0 border-b-2 px-4 py-3 text-sm font-medium ${tab === item.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>{item.label}</button>)}
      </nav>

      {tab === 'actuaciones' && <section className="rounded-lg border border-gray-200 bg-white p-4" aria-label="Filtros de actuaciones">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Estado"><select className={inputClass} value={estado} disabled={loading} onChange={event => setEstado(event.target.value as ActuacionState | '')}><option value="">Todos los estados</option>{Object.entries(stateLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          <Field label="Técnico"><select className={inputClass} value={tecnico} disabled={loading} onChange={event => setTecnico(event.target.value)}><option value="">Todos los técnicos</option>{data?.tecnicos.map(item => <option key={item.id} value={item.id}>{item.nombre}</option>)}{tecnico && !data?.tecnicos.some(item => item.id === tecnico) && <option value={tecnico}>Técnico seleccionado</option>}</select></Field>
          <Field label="Año"><select className={inputClass} value={anio} disabled={loading} onChange={event => setAnio(event.target.value)}><option value="">Todos los años (desde 2023)</option>{years.map(year => <option key={year} value={year}>{year}</option>)}</select></Field>
        </div>
        <p className="mt-3 text-xs text-gray-500">Por defecto: 2026. La selección se limita a pendientes visibles con importe conocido y requisitos acreditados. Históricos e informativos siempre separados. Cambiar filtros elimina la selección.</p>
      </section>}

      {loading && <p role="status" className="rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-500">Cargando actuaciones y permisos…</p>}
      {!loading && !data && !retry && <div className="rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-600"><p>No se muestran datos privados sin una respuesta autorizada de la API.</p><button type="button" className={`${secondaryClass} mt-3`} onClick={() => { setError(''); void loadData() }}>Volver a cargar</button></div>}

      {data && !loading && tab === 'actuaciones' && <>
        {showForm && canWrite && <form onSubmit={saveActuacion} className="rounded-lg border-2 border-indigo-200 bg-white p-4 sm:p-5">
          <h2 ref={formHeading} tabIndex={-1} className="mb-1 text-lg font-semibold outline-none">{editing ? 'Editar actuación pendiente' : 'Nueva actuación'}</h2>
          <p className="mb-4 text-xs text-gray-500">Los campos marcados con * son obligatorios. La duración vacía se guarda como PENDIENTES.</p>
          {editing && <p className="mb-4 rounded-md bg-indigo-50 p-3 text-xs text-indigo-900">Versión {editing.version}. Se conserva la tarifa congelada v{editing.rate.version} desde {dateLabel(editing.rate.from)}. Las Actualizaciones mantienen 106,52 €/h, sin edición arbitraria.</p>}
          {editing && draft.tipo !== 'actualizacion' && <div className="mb-4 rounded-md border border-gray-200 bg-gray-50 p-3">
            <label className="flex min-h-11 items-start gap-2 text-sm font-medium text-gray-700"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-indigo-600" checked={draft.aplicarTarifaVigente === true} onChange={event => { const apply = event.target.checked; customHour.current = true; setDraft({ ...draft, aplicarTarifaVigente: apply, tarifaHora: apply ? '' : decimalString(editing.hourRateCents) }) }} /><span>Aplicar explícitamente la tarifa vigente en esta fecha</span></label>
            <p className="mt-1 text-xs text-gray-500">Sin marcar, se conserva el histórico. Al marcar, el precio por hora queda vacío para adoptar el de la tarifa seleccionada; puedes escribir otro precio de forma explícita.</p>
            {draft.aplicarTarifaVigente && <p className="mt-2 text-xs text-indigo-800">{applicableRate(data.rates, draft.fecha) ? `Tarifa prevista: v${applicableRate(data.rates, draft.fecha)!.version} · ${centsLabel(applicableRate(data.rates, draft.fecha)!.hourCents)}/h · ${travelLabels[applicableRate(data.rates, draft.fecha)!.travelMode]}. El servidor verifica la versión vigente al guardar.` : 'No hay tarifa vigente para esta fecha. Configura primero una vigencia acreditada.'}</p>}
            {editing.tipo === 'desplazamiento' && editing.rate.travelMode === 'pendiente' && <p className="mt-2 text-xs text-amber-800">Para resolver este desplazamiento pendiente, configura una nueva tarifa con fecha acreditada y combinación confirmada, y después aplica aquí explícitamente la tarifa vigente.</p>}
          </div>}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Técnico *" hint="Selecciona un ID de la lista real de Personal."><select required className={inputClass} value={draft.tecnicoId ?? ''} onChange={event => { const id = event.target.value; setDraft({ ...draft, tecnicoId: id || null, tecnicoNombre: data.tecnicos.find(item => item.id === id)?.nombre ?? '' }) }}><option value="">Seleccionar técnico…</option>{data.tecnicos.map(item => <option key={item.id} value={item.id}>{item.nombre}</option>)}{draft.tecnicoId && !data.tecnicos.some(item => item.id === draft.tecnicoId) && <option disabled value={draft.tecnicoId}>Técnico no disponible: {draft.tecnicoNombre}</option>}</select></Field>
            <Field label="Fecha *"><input required type="date" min="2026-01-01" readOnly={linkedUpdate} className={inputClass} value={draft.fecha} onChange={event => { if (!linkedUpdate) changeDate(event.target.value) }} /></Field>
            <Field label="Duración (HH:MM)" hint={linkedUpdate ? 'Ejecución vinculada: la duración se conserva desde Actualizaciones.' : 'De 00:00 a 99:59. No uses horas decimales; vacío = PENDIENTES.'}><input type="text" readOnly={linkedUpdate} className={inputClass} inputMode="text" placeholder="HH:MM o vacío" pattern="[0-9]{2}:[0-5][0-9]" maxLength={5} value={draft.horas} onChange={event => { if (!linkedUpdate) setDraft({ ...draft, horas: event.target.value }) }} /></Field>
            <Field label="Tipo *"><select className={inputClass} disabled={linkedUpdate} value={draft.tipo} onChange={event => { if (linkedUpdate) return; const tipo = event.target.value as ActuacionType; const rate = applicableRate(data.rates, draft.fecha); setDraft({ ...draft, tipo, tarifaHora: tipo === 'actualizacion' ? actualizacionHour : draft.tipo === 'actualizacion' ? rate ? decimalString(rate.hourCents) : '' : draft.tarifaHora }) }}>{Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            {canManagePrivateData && <Field label="Kilómetros internos *" hint="Sólo gestión privada; no se facturan ni aparecen en documentos Draxton."><input required type="text" inputMode="decimal" className={inputClass} value={draft.km} onChange={event => setDraft({ ...draft, km: event.target.value })} /></Field>}
            <Field label="Gasto (€) *"><input required type="text" inputMode="decimal" className={inputClass} value={draft.gasto} onChange={event => setDraft({ ...draft, gasto: event.target.value })} /></Field>
            <Field label="Tarifa por hora aplicada (€/h)" hint={draft.tipo === 'actualizacion' ? 'Actualización: 106,52 €/h confirmados, no editable.' : 'Vacío: se resolverá en servidor según la tarifa aplicable.'}><input type="text" inputMode="decimal" readOnly={draft.tipo === 'actualizacion'} className={inputClass} value={draft.tipo === 'actualizacion' ? actualizacionHour : draft.tarifaHora} onChange={event => { if (draft.tipo !== 'actualizacion') { customHour.current = true; setDraft({ ...draft, tarifaHora: event.target.value }) } }} /></Field>
            <Field label="Referencia del justificante de gasto" hint="Obligatorio para incluir un gasto en albarán. Sin justificante, permanece pendiente."><input maxLength={4000} className={inputClass} value={draft.expenseReceiptRef ?? ''} onChange={event => setDraft({ ...draft, expenseReceiptRef: event.target.value || null })} /></Field>
            {draft.tipo === 'actualizacion' && <Field label="Actualización vinculada" hint="La vinculación la acredita el módulo de Actualizaciones. No se introduce un ID manual arbitrario."><input readOnly className={inputClass} value={draft.actualizacionId ?? ''} placeholder="Pendiente de vinculación acreditada" /></Field>}
            <Field label="Solicitado por"><input className={inputClass} value={draft.solicitadoPor} onChange={event => setDraft({ ...draft, solicitadoPor: event.target.value })} /></Field>
            <Field label="Descripción" wide><textarea rows={3} className={inputClass} value={draft.descripcion} onChange={event => setDraft({ ...draft, descripcion: event.target.value })} /></Field>
            <Field label="Incidencia vinculada (opcional)" wide hint="Se vincula únicamente el ID; no se modifica la incidencia."><select className={inputClass} value={draft.incidenciaId ?? ''} onChange={event => setDraft({ ...draft, incidenciaId: event.target.value || null })}><option value="">Sin vincular</option>{data.incidencias.map(item => <option key={item.id} value={item.id}>{dateLabel(item.fecha)} · {item.resumen} · {item.id}</option>)}{draft.incidenciaId && !data.incidencias.some(item => item.id === draft.incidenciaId) && <option disabled value={draft.incidenciaId}>Incidencia no disponible: {draft.incidenciaId}</option>}</select></Field>
            {canManagePrivateData && <div className="flex items-center"><label className="flex min-h-11 items-center gap-2 text-sm font-medium text-gray-700"><input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={draft.pagadoNomina} onChange={event => setDraft({ ...draft, pagadoNomina: event.target.checked, mesNomina: event.target.checked ? draft.mesNomina : null })} />Pagado en nómina</label></div>}
            {canManagePrivateData && draft.pagadoNomina && <Field label="Mes de nómina *"><input required type="month" className={inputClass} value={draft.mesNomina ?? ''} onChange={event => setDraft({ ...draft, mesNomina: event.target.value || null })} /></Field>}
            {canManagePrivateData && <Field label="Observaciones" wide><textarea rows={2} className={inputClass} value={draft.observaciones} onChange={event => setDraft({ ...draft, observaciones: event.target.value })} /></Field>}
          </div>
          <p className="mt-4 text-xs text-amber-800">El importe definitivo lo calcula el servidor. No se asume una combinación de desplazamiento no acreditada; los importes incompletos quedan pendientes.</p>
          {draft.tipo === 'gasto' && <p className="mt-2 text-xs text-amber-800">Tipo Gasto: duración vacía o 00:00 y kilómetros cero. No se omite ningún valor del formulario.</p>}
          {!editing && !applicableRate(data.rates, draft.fecha) && <p className="mt-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900">No existe tarifa vigente en esta fecha. Configura una vigencia acreditada en «Tarifas»; no se inventa una tarifa histórica para 2025 y el servidor rechazará el guardado hasta configurarla.</p>}
          <div className="mt-4 flex flex-wrap gap-2"><button className={primaryClass} type="submit">{busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Guardar actuación'}</button><button className={secondaryClass} type="button" onClick={() => { setShowForm(false); setEditing(null); setDraft(emptyDraft()) }}>Cancelar</button></div>
        </form>}

        {invoiceRow && canConfirm && <form onSubmit={saveInvoice} className="rounded-lg border border-indigo-200 bg-white p-4">
          <h2 ref={invoiceHeading} tabIndex={-1} className="text-lg font-semibold outline-none">Registrar factura manualmente</h2>
          <p className="mt-1 text-sm text-gray-600">Actuación del {dateLabel(invoiceRow.fecha)} en {invoiceRow.albaranNumero || 'albarán'}. Solo se registra una referencia existente; no se emite ni envía una factura.</p>
          <div className="mt-3 max-w-md"><Field label="Número de factura *"><input required maxLength={80} className={inputClass} value={facturaNumero} onChange={event => setFacturaNumero(event.target.value)} /></Field></div>
          <div className="mt-4 flex flex-wrap gap-2"><button type="submit" disabled={!facturaNumero.trim()} className={primaryClass}>Confirmar referencia de factura</button><button type="button" className={secondaryClass} onClick={() => { setInvoiceRow(null); setFacturaNumero('') }}>Cancelar</button></div>
        </form>}

        <section aria-label="Lista de actuaciones" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Actuaciones de la reclamación actual <span className="text-sm font-normal text-gray-500">({currentRows.length})</span></h2>{canGenerate && eligible.length > 0 && <label className="flex min-h-11 items-center gap-2 text-sm text-gray-700"><input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={selectedRows.length === eligible.length} onChange={event => { setSelected(event.target.checked ? eligible.map(row => row.id) : []); setConfirmDelivery(false) }} />Seleccionar pendientes acreditadas</label>}</div>
          {currentRows.length === 0 && <p className="rounded-lg border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">No hay actuaciones de la reclamación actual con estos filtros.</p>}
          {currentRows.map(row => {
            const blockReason = albaranBlockReason(row)
            const selectable = canGenerate && blockReason === null
            const incidence = data.incidencias.find(item => item.id === row.incidenciaId)
            return <article key={row.id} className="min-w-0 rounded-lg border border-gray-200 bg-white p-4">
              <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[1.1fr_1.8fr_1fr_1fr]">
                <div className="min-w-0"><div className="flex items-start gap-3">{selectable && <input type="checkbox" checked={selected.includes(row.id)} className="mt-1 h-4 w-4 shrink-0 accent-indigo-600" aria-label={`Seleccionar actuación de ${row.tecnicoNombre || 'técnico pendiente'} del ${dateLabel(row.fecha)}: ${row.descripcion || row.id}`} onChange={() => toggleSelection(row.id)} />}<div className="min-w-0"><p className="text-sm font-semibold">{dateLabel(row.fecha)}</p><p className="mt-1 break-words text-sm text-gray-600">{row.tecnicoNombre || 'Técnico pendiente'}</p><p className="mt-1 text-xs text-gray-500">{typeLabels[row.tipo]}</p></div></div></div>
                <div className="min-w-0"><p className="whitespace-pre-wrap break-words text-sm text-gray-800">{row.descripcion || 'Sin descripción'}</p>{row.solicitadoPor && <p className="mt-1 break-words text-xs text-gray-500">Solicitado por: {row.solicitadoPor}</p>}{row.estado === 'pendiente' && blockReason && <div className="mt-2 text-xs text-amber-800"><strong>{row.amountCents === null ? 'Pendiente de calcular' : 'Pendiente de acreditar'}</strong><p className="mt-1 break-words">{blockReason}</p><p className="mt-1">No seleccionable para albarán.</p></div>}</div>
                <div><p className="text-xs text-gray-500">Duración (HH:MM)</p><p className={`mt-1 font-mono text-sm font-semibold ${row.minutos === null ? 'text-amber-700' : 'text-gray-800'}`}>{minutesLabel(row.minutos)}</p><p className="mt-2 text-xs text-gray-500">Tarifa aplicada: {centsLabel(row.hourRateCents)}/h</p>{row.tipo === 'desplazamiento' && <p className="mt-1 text-xs text-gray-500">{travelLabels[row.rate.travelMode]} · Fijo {centsLabel(row.rate.fixedCents)}</p>}<p className="mt-1 text-xs text-gray-500">Gasto {centsLabel(row.gastoCents)}</p>{canManagePrivateData && row.kmHundredths !== undefined && <p className="mt-1 text-xs text-gray-500">{decimalString(row.kmHundredths).replace('.', ',')} km internos · no facturables</p>}{row.roundingAdjustmentCents !== undefined && row.roundingAdjustmentCents !== 0 && <p className="mt-1 text-xs text-gray-500">Ajuste facturable de redondeo: {centsLabel(row.roundingAdjustmentCents)} (incluido)</p>}</div>
                <div><p className={`text-lg font-semibold ${row.amountCents === null ? 'text-amber-700' : 'text-gray-900'}`}>{centsLabel(row.amountCents)}</p><span className={`mt-1 inline-block rounded-full px-2 py-1 text-xs font-medium ${row.estado === 'pendiente' ? 'bg-amber-50 text-amber-800' : row.estado === 'en_albaran' ? 'bg-indigo-50 text-indigo-700' : 'bg-green-50 text-green-700'}`}>{stateLabels[row.estado]}</span><div className="mt-3 flex flex-wrap gap-2">{canWrite && row.estado === 'pendiente' && <button type="button" className={secondaryClass} onClick={() => openEdit(row)} aria-label={`Editar actuación del ${dateLabel(row.fecha)} de ${row.tecnicoNombre || 'técnico pendiente'}`}>Editar</button>}{canConfirm && row.estado === 'en_albaran' && <button type="button" className={secondaryClass} onClick={() => { setInvoiceRow(row); setFacturaNumero(''); setShowForm(false); setConfirmDelivery(false); setError('') }}>Registrar factura</button>}</div></div>
              </div>
              {canManagePrivateData && row.privateCost && <div className="mt-3 rounded-md bg-gray-50 p-3 text-xs text-gray-600"><strong>Coste interno del empleado · sólo SUPER_ADMIN</strong><p className="mt-1">{centsLabel(row.privateCost.hourCents)}/h + {centsLabel(row.privateCost.kmCents)}/km · Total {centsLabel(row.privateCost.totalCents)}</p><p className="mt-1">No forma parte del importe facturable ni de documentos Draxton.</p></div>}
              {row.expenseReceiptRef && <p className="mt-2 break-words text-xs text-gray-500">Justificante de gasto: {row.expenseReceiptRef}</p>}
              {row.actualizacionId && <p className="mt-2 break-words text-xs text-gray-500">Actualización vinculada: {row.actualizacionId}</p>}
              <details className="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-600"><summary className="cursor-pointer font-medium text-gray-600">Detalle y trazabilidad</summary><dl className="mt-3 grid grid-cols-1 gap-3 break-words sm:grid-cols-2"><div><dt className="font-medium">Tarifa congelada</dt><dd>v{row.rate.version} · desde {dateLabel(row.rate.from)} · {travelLabels[row.rate.travelMode]}</dd></div>{canManagePrivateData && <div><dt className="font-medium">Nómina</dt><dd>{row.pagadoNomina ? `Pagado · ${row.mesNomina || 'Mes pendiente'}` : 'No pagado en nómina'}</dd></div>}{row.incidenciaId && <div><dt className="font-medium">Incidencia vinculada</dt><dd>{incidence ? `${dateLabel(incidence.fecha)} · ${incidence.resumen}` : row.incidenciaId}</dd></div>}{row.albaranNumero && <div><dt className="font-medium">Albarán</dt><dd>{row.albaranNumero}</dd></div>}{row.facturaNumero && <div><dt className="font-medium">Referencia de factura</dt><dd>{row.facturaNumero}</dd></div>}{canManagePrivateData && row.observaciones && <div className="sm:col-span-2"><dt className="font-medium">Observaciones</dt><dd className="whitespace-pre-wrap">{row.observaciones}</dd></div>}<div><dt className="font-medium">Versión de actuación</dt><dd>{row.version}</dd></div></dl></details>
            </article>
          })}
        </section>

        <section aria-label="Histórico informativo separado" className="space-y-3 rounded-lg border border-gray-300 bg-gray-50 p-4">
          <h2 className="text-lg font-semibold">Histórico e informativos · fuera de la reclamación actual ({historicalRows.length})</h2>
          <p className="text-xs text-gray-600">2023–2025: información histórica, no estado pendiente y no seleccionable para albarán. Se respeta el filtro de año.</p>
          {data.initialImport && <p className="text-xs text-gray-600">Referencia declarada de la carga inicial: {minutesLabel(data.initialImport.historical.minutes)} de duración · {minutesLabel(data.initialImport.historical.contractMinutes)} contractuales · {centsLabel(data.initialImport.historical.valueCents)}. No es una suma de las filas actuales ni importe reclamable.</p>}
          {historicalRows.length === 0 && <p className="text-sm text-gray-500">No hay líneas informativas con estos filtros. Consulta 2023–2025 o todos los años para ver el histórico.</p>}
          {historicalRows.map(row => <article key={row.id} className="min-w-0 rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap justify-between gap-3"><h3 className="text-sm font-semibold">{dateLabel(row.fecha)} · {row.tecnicoNombre || 'Técnico pendiente'} · {typeLabels[row.tipo]}</h3><span className="rounded-full bg-gray-100 px-2 py-1 text-xs font-medium text-gray-700">Informativo · no reclamable</span></div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">{row.descripcion || 'Sin descripción'}</p>
            <p className="mt-2 text-xs text-gray-600">Duración {minutesLabel(row.minutos)} · Tarifa histórica {centsLabel(row.hourRateCents)}/h · Valor informativo {centsLabel(row.amountCents)}</p>
            {row.declaredBy && <p className="mt-1 text-xs text-gray-500">Declarado por: {row.declaredBy}</p>}
            {canManagePrivateData && row.kmHundredths !== undefined && <p className="mt-1 text-xs text-gray-500">{decimalString(row.kmHundredths).replace('.', ',')} km internos · no facturables</p>}
            {canManagePrivateData && row.privateCost && <p className="mt-1 text-xs text-gray-500">Coste interno del empleado: {centsLabel(row.privateCost.totalCents)} · no exportable</p>}
            {canManagePrivateData && row.observaciones && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-500">Observaciones: {row.observaciones}</p>}
          </article>)}
        </section>

        {canGenerate && <section className="rounded-lg border border-indigo-200 bg-indigo-50 p-4" aria-label="Generación de albarán">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><p className="text-sm font-semibold text-indigo-900">{selectedRows.length} seleccionadas · {centsLabel(selectedTotal)}</p><p className="mt-1 text-xs text-indigo-800">Solo pendientes calculadas. Se guardará un borrador duradero con sus líneas congeladas.</p></div><button type="button" className={primaryClass} disabled={!selectedRows.length || showForm || !!invoiceRow} onClick={() => setConfirmDelivery(true)}>Generar albarán</button></div>
          {confirmDelivery && selectedRows.length > 0 && <div className="mt-4 border-t border-indigo-200 pt-4"><p className="text-sm text-indigo-900">Confirma el borrador de {selectedRows.length} líneas por {centsLabel(selectedTotal)}. Las actuaciones pasarán a «En albarán» y dejarán de ser editables. No se enviará ningún documento ni se emitirá una factura.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" className={primaryClass} onClick={() => send('albaran', { selection: selectedRows.map(row => ({ id: row.id, version: row.version })) }, 'Generar albarán')}>Confirmar borrador</button><button type="button" className={secondaryClass} onClick={() => setConfirmDelivery(false)}>Cancelar</button></div></div>}
        </section>}
      </>}

      {data && !loading && tab === 'tarifas' && <section className="space-y-4" aria-label="Tarifas versionadas">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Tarifas e histórico</h2>{canWrite && <button type="button" className={primaryClass} onClick={() => { setRateForm(initialRate); setShowRateForm(true); setError('') }}>Nueva versión de tarifa</button>}</div>
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900"><p className="font-semibold">Facturación confirmada: horas + fijo</p><p className="mt-1">51,66 €/h y 47,37 € de fijo para los 3 desplazamientos confirmados. Actualización: 106,52 €/h, tarifa específica no editable arbitrariamente. Los modos heredados representan sólo fijo, horas o ambos; no hay suplemento kilométrico facturable.</p><p className="mt-2 text-xs">Cada nueva versión requiere guardado y validación del servidor; las actuaciones existentes conservan su tarifa aplicada. No se modifica el histórico automáticamente.</p></div>
        {showRateForm && canWrite && <form onSubmit={saveRate} className="rounded-lg border-2 border-indigo-200 bg-white p-4"><h3 className="mb-4 text-base font-semibold">Guardar nueva versión (sin modificar histórico)</h3><div className="grid grid-cols-1 gap-4 md:grid-cols-2"><Field label="Válida desde *"><input required type="date" className={inputClass} value={rateForm.from} onChange={event => setRateForm({ ...rateForm, from: event.target.value })} /></Field><Field label="Precio por hora (€/h) *"><input required type="text" inputMode="decimal" className={inputClass} value={rateForm.hour} onChange={event => setRateForm({ ...rateForm, hour: event.target.value })} /></Field><Field label="Importe fijo (€) *"><input required type="text" inputMode="decimal" className={inputClass} value={rateForm.fixed} onChange={event => setRateForm({ ...rateForm, fixed: event.target.value })} /></Field><Field label="Modo de desplazamiento *"><select className={inputClass} value={rateForm.travelMode} onChange={event => setRateForm({ ...rateForm, travelMode: event.target.value as TravelMode })}>{Object.entries(travelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>{canManagePrivateData && <Field label="Notas y justificación" wide><textarea rows={3} className={inputClass} value={rateForm.notes} onChange={event => setRateForm({ ...rateForm, notes: event.target.value })} /></Field>}</div><p className="mt-3 text-xs text-gray-500">Importes con un máximo de dos decimales. Se envían céntimos enteros y el servidor valida la nueva versión. Las actuaciones existentes mantienen su tarifa congelada.</p><div className="mt-4 flex flex-wrap gap-2"><button type="submit" className={primaryClass}>Guardar nueva versión</button><button type="button" className={secondaryClass} onClick={() => setShowRateForm(false)}>Cancelar</button></div></form>}
        {orderedRates.length === 0 && <p className="rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-500">No hay versiones de tarifa disponibles.</p>}
        {orderedRates.map(rate => <article key={rate.id} className="rounded-lg border border-gray-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Versión {rate.version} · Desde {dateLabel(rate.from)}</h3><span className={`rounded-full px-2 py-1 text-xs ${rate.travelMode === 'pendiente' ? 'bg-amber-50 text-amber-800' : 'bg-indigo-50 text-indigo-700'}`}>{travelLabels[rate.travelMode]}</span></div><dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-gray-500">Hora facturable</dt><dd className="font-medium">{centsLabel(rate.hourCents)}/h</dd></div><div><dt className="text-xs text-gray-500">Fijo facturable</dt><dd className="font-medium">{centsLabel(rate.fixedCents)}</dd></div></dl>{canManagePrivateData && rate.notes && <p className="mt-3 whitespace-pre-wrap break-words text-xs text-gray-600">{rate.notes}</p>}{canWrite && <button type="button" className={`${secondaryClass} mt-3`} onClick={() => { setRateForm({ from: today(), hour: decimalString(rate.hourCents), fixed: decimalString(rate.fixedCents), travelMode: 'fijo_horas_km', notes: '' }); setShowRateForm(true); setError('') }}>Usar como base de nueva versión</button>}</article>)}
      </section>}

      {data && !loading && tab === 'albaranes' && <section className="space-y-3" aria-label="Histórico de albaranes"><h2 className="text-lg font-semibold">Borradores de albarán</h2><p className="text-sm text-gray-500">Documentos guardados con instantánea de líneas y tarifas. Exportar no envía ni factura.</p>{!canExport && <p className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-600">No tienes permiso de exportación; las descargas no están disponibles.</p>}{data.deliveries.length === 0 && <p className="rounded-lg border border-gray-200 bg-white p-5 text-sm text-gray-500">Todavía no hay albaranes guardados.</p>}{[...data.deliveries].sort((a, b) => b.fecha.localeCompare(a.fecha)).map(delivery => <article key={delivery.id} className="flex flex-col justify-between gap-3 rounded-lg border border-gray-200 bg-white p-4 sm:flex-row sm:items-center"><div><h3 className="break-words text-sm font-semibold">{delivery.numero}</h3><p className="mt-1 text-xs text-gray-500">{dateLabel(delivery.fecha)} · Borrador · v{delivery.version}</p><p className="mt-2 text-base font-semibold">{centsLabel(delivery.totalCents)}</p></div>{canExport && <ExportLinks delivery={delivery} />}</article>)}</section>}
    </fieldset>
    {busy && <p role="status" className="text-sm font-medium text-indigo-700">Guardando y actualizando datos… No cambies los filtros hasta finalizar.</p>}
  </div>
}
