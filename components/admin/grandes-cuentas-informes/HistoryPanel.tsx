'use client'

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { downloadReportPdf, fetchReportPdf, reportResponseError, reportsButton, reportsField, reportsFocus, reportsPrimary, type ReportsPanelProps } from './ReportsPanel'

export type HistoryReportType = 'horas-actuaciones' | 'servicios' | 'seguimiento' | 'otro'
export interface HistoryReport {
  id: string
  titulo: string
  fecha: string
  tipo: HistoryReportType
  version: number
  nombreArchivo: string
  size: number
  createdAt: string
}

const types: Record<HistoryReportType, string> = {
  'horas-actuaciones': 'Horas y actuaciones', servicios: 'Servicios', seguimiento: 'Seguimiento', otro: 'Otro',
}
const MAX_PDF_SIZE = 8 * 1024 * 1024
interface UploadValues { titulo: string; fecha: string; tipo: HistoryReportType; version: string }
interface UploadError { field: keyof UploadValues | 'file'; message: string }
const emptyUpload: UploadValues = { titulo: '', fecha: '', tipo: 'otro', version: '1' }

export function validateHistoryUpload(values: UploadValues, file: Pick<File, 'name' | 'size' | 'type'> | null): UploadError | null {
  if (!values.titulo.trim()) return { field: 'titulo', message: 'Indica un título para el informe.' }
  if (values.titulo.trim().length > 120) return { field: 'titulo', message: 'El título puede tener un máximo de 120 caracteres.' }
  const date = new Date(`${values.fecha}T12:00:00Z`)
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(values.fecha) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== values.fecha) return { field: 'fecha', message: 'Selecciona una fecha válida entre 2000 y 2099 para el informe.' }
  if (!Object.prototype.hasOwnProperty.call(types, values.tipo)) return { field: 'tipo', message: 'Selecciona un tipo de informe válido.' }
  if (!/^\d+$/.test(values.version) || Number(values.version) < 1 || Number(values.version) > 999) return { field: 'version', message: 'La versión debe ser un número entero entre 1 y 999.' }
  if (!file) return { field: 'file', message: 'Selecciona un archivo PDF.' }
  if (!file.size) return { field: 'file', message: 'El PDF seleccionado está vacío.' }
  if (file.size > MAX_PDF_SIZE) return { field: 'file', message: 'El PDF no puede superar los 8 MiB.' }
  if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf')) return { field: 'file', message: 'Solo se permiten archivos PDF.' }
  return null
}

export function parseHistoryPage(value: unknown): { items: HistoryReport[]; hasMore: boolean } {
  if (!value || typeof value !== 'object') throw new Error('No se ha recibido un histórico válido. Inténtalo de nuevo.')
  const data = value as Record<string, unknown>
  if (!Array.isArray(data.items) || typeof data.hasMore !== 'boolean') throw new Error('No se ha recibido un histórico válido. Inténtalo de nuevo.')
  const items = data.items.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('Se ha recibido un informe no válido en el histórico.')
    const item = raw as Record<string, unknown>
    if (['id', 'titulo', 'fecha', 'nombreArchivo', 'createdAt'].some(key => typeof item[key] !== 'string') || !item.id || !Object.prototype.hasOwnProperty.call(types, String(item.tipo)) || !Number.isInteger(item.version) || Number(item.version) < 1 || Number(item.version) > 999 || typeof item.size !== 'number' || !Number.isFinite(item.size) || item.size < 0) throw new Error('Se ha recibido un informe no válido en el histórico.')
    return { id: item.id as string, titulo: item.titulo as string, fecha: item.fecha as string, tipo: item.tipo as HistoryReportType, version: item.version as number, nombreArchivo: item.nombreArchivo as string, size: item.size as number, createdAt: item.createdAt as string }
  })
  return { items, hasMore: data.hasMore }
}

function readableDate(value: string) {
  const date = new Date(value.length === 10 ? `${value}T12:00:00Z` : value)
  return Number.isNaN(date.getTime()) ? 'Fecha no disponible' : date.toLocaleDateString('es-ES', { timeZone: 'UTC' })
}
function readableSize(size: number) {
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KiB` : `${(size / (1024 * 1024)).toLocaleString('es-ES', { maximumFractionDigits: 1 })} MiB`
}
function uiError(cause: unknown, fallback: string) {
  return cause instanceof TypeError ? 'No se pudo conectar con el servidor. Comprueba la conexión e inténtalo de nuevo.' : cause instanceof SyntaxError ? 'La respuesta del servidor no es válida. Inténtalo de nuevo.' : cause instanceof Error ? cause.message : fallback
}

export default function HistoryPanel({ account, accountName }: ReportsPanelProps) {
  const id = useId()
  const endpoint = `/api/admin/clientes/ggcc/draxton/informes?modo=historico&cuenta=${encodeURIComponent(account)}`
  const [items, setItems] = useState<HistoryReport[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [showUpload, setShowUpload] = useState(false)
  const [values, setValues] = useState<UploadValues>(emptyUpload)
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<UploadError | null>(null)
  const [uploadFailure, setUploadFailure] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [fileAction, setFileAction] = useState<{ item: HistoryReport; download: boolean } | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ url: string; title: string } | null>(null)
  const listController = useRef<AbortController | null>(null)
  const uploadController = useRef<AbortController | null>(null)
  const fileController = useRef<AbortController | null>(null)
  const lastAction = useRef<{ item: HistoryReport; download: boolean } | null>(null)
  const requestId = useRef<string | null>(null)
  const nextOffset = useRef(0)
  const lastOffset = useRef(0)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const uploadButton = useRef<HTMLButtonElement | null>(null)
  const previewHeading = useRef<HTMLHeadingElement | null>(null)
  const formHeading = useRef<HTMLHeadingElement | null>(null)

  const loadHistory = useCallback(async (offset = 0) => {
    listController.current?.abort()
    const request = new AbortController()
    listController.current = request
    lastOffset.current = offset
    setLoading(true)
    setListError(null)
    try {
      const response = await fetch(`${endpoint}&limit=20&offset=${offset}`, { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
      if (!response.ok) throw await reportResponseError(response, 'No se pudo cargar el histórico. Inténtalo de nuevo.')
      const data = parseHistoryPage(await response.json())
      if (request.signal.aborted) return
      setItems(previous => offset === 0 ? data.items : [...previous, ...data.items.filter(item => !previous.some(existing => existing.id === item.id))])
      nextOffset.current = offset + data.items.length
      setHasMore(data.hasMore)
      setLoaded(true)
    } catch (cause) {
      if (!request.signal.aborted) setListError(uiError(cause, 'No se pudo cargar el histórico. Inténtalo de nuevo.'))
    } finally {
      if (listController.current === request) { listController.current = null; setLoading(false) }
    }
  }, [endpoint])

  useEffect(() => {
    setItems([]); setHasMore(false); setLoaded(false); setShowUpload(false); setValues(emptyUpload); setFile(null)
    setUploading(false); setFileAction(null); setFileError(null); setUploadError(null); setUploadFailure(null); setNotice(''); setPreview(null)
    requestId.current = null; nextOffset.current = 0; lastAction.current = null
    void loadHistory()
    return () => {
      listController.current?.abort(); listController.current = null
      uploadController.current?.abort(); uploadController.current = null
      fileController.current?.abort(); fileController.current = null
    }
  }, [loadHistory])

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])
  useEffect(() => { if (preview) previewHeading.current?.focus() }, [preview])
  useEffect(() => { if (showUpload) formHeading.current?.focus() }, [showUpload])

  function changeValue<K extends keyof UploadValues>(key: K, value: UploadValues[K]) {
    setValues(previous => ({ ...previous, [key]: value }))
    requestId.current = null; setUploadError(null); setUploadFailure(null); setNotice('')
  }

  async function upload(event: FormEvent) {
    event.preventDefault()
    if (uploadController.current) return
    setUploadError(null); setUploadFailure(null); setNotice('')
    const validation = validateHistoryUpload(values, file)
    if (validation) { setUploadError(validation); return }
    const request = new AbortController()
    uploadController.current = request
    setUploading(true)
    try {
      if (await file!.slice(0, 5).text() !== '%PDF-') { setUploadError({ field: 'file', message: 'El archivo seleccionado no contiene un PDF válido.' }); return }
      if (request.signal.aborted) return
      // The same requestId is retained after a failed/cancelled request until the form changes.
      requestId.current ||= crypto.randomUUID()
      // Only an absent MIME is normalised after the PDF header check; the original bytes are retained.
      const pdfFile = file!.type ? file! : new File([file!], file!.name, { type: 'application/pdf', lastModified: file!.lastModified })
      const body = new FormData()
      body.set('titulo', values.titulo.trim()); body.set('fecha', values.fecha); body.set('tipo', values.tipo)
      body.set('version', String(Number(values.version))); body.set('file', pdfFile); body.set('requestId', requestId.current)
      const response = await fetch(endpoint, { method: 'POST', body, cache: 'no-store', credentials: 'same-origin', signal: request.signal })
      if (!response.ok) throw await reportResponseError(response, 'No se pudo guardar el PDF. Inténtalo de nuevo.')
      const data: unknown = await response.json()
      if (!data || typeof data !== 'object' || !('item' in data)) throw new Error('No se ha confirmado la subida. Reintenta con la misma solicitud.')
      parseHistoryPage({ items: [(data as { item: unknown }).item], hasMore: false })
      if (request.signal.aborted) return
      setValues(emptyUpload); setFile(null); requestId.current = null
      if (fileInput.current) fileInput.current.value = ''
      setShowUpload(false); uploadButton.current?.focus()
      setNotice('PDF guardado. Se conservan las versiones anteriores.')
      await loadHistory(0)
    } catch (cause) {
      if (!request.signal.aborted) setUploadFailure(uiError(cause, 'No se pudo subir el PDF. Inténtalo de nuevo.'))
    } finally {
      if (uploadController.current === request) { uploadController.current = null; setUploading(false) }
    }
  }

  async function openFile(item: HistoryReport, download: boolean) {
    if (fileController.current) return
    const request = new AbortController()
    fileController.current = request
    lastAction.current = { item, download }
    setFileAction({ item, download }); setFileError(null); setNotice('')
    try {
      const result = await fetchReportPdf(`${endpoint}&informeId=${encodeURIComponent(item.id)}${download ? '&download=1' : ''}`, request.signal)
      if (request.signal.aborted) return
      if (download) {
        downloadReportPdf(result.blob, result.filename || item.nombreArchivo)
        setNotice(`Se ha iniciado la descarga de «${item.titulo}».`)
      } else {
        setPreview({ url: URL.createObjectURL(result.blob), title: item.titulo })
        setNotice('PDF preparado para visualizar.')
      }
    } catch (cause) {
      if (!request.signal.aborted) setFileError(uiError(cause, 'No se pudo obtener el PDF. Inténtalo de nuevo.'))
    } finally {
      if (fileController.current === request) { fileController.current = null; setFileAction(null) }
    }
  }

  function cancelList() {
    listController.current?.abort(); listController.current = null; setLoading(false)
    setNotice('Carga cancelada. Puedes volver a cargar el histórico.')
  }
  function cancelUpload() {
    uploadController.current?.abort(); uploadController.current = null; setUploading(false)
    setNotice('Subida cancelada. Actualiza el histórico antes de reintentar; se conservará la misma solicitud si no cambias los datos.')
  }
  function cancelFile() {
    fileController.current?.abort(); fileController.current = null; setFileAction(null)
    setNotice('Solicitud del PDF cancelada. Puedes reintentarlo.')
  }
  function closeUpload() {
    setShowUpload(false); uploadButton.current?.focus()
  }

  const uploadMessage = uploadError?.message || uploadFailure
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-2xl border border-gray-200 bg-white p-4 text-gray-900 sm:p-6" style={{ colorScheme: 'light' }}>
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-xl font-bold">Histórico de informes</h2>
          <p className="mt-2 text-sm leading-6 text-gray-600">PDFs de {accountName}, organizados por fecha y versión. Acceso protegido para verlos y descargarlos.</p>
        </div>
        <button ref={uploadButton} type="button" onClick={() => setShowUpload(previous => !previous)} disabled={uploading} aria-expanded={showUpload} aria-controls={`${id}-upload`} className={`${reportsPrimary} shrink-0`}>Subir PDF</button>
      </div>

      {showUpload && (
        <div id={`${id}-upload`} className="mt-5 min-w-0 rounded-xl border border-gray-200 bg-gray-50 p-4">
          <h3 ref={formHeading} tabIndex={-1} className={`text-base font-semibold ${reportsFocus}`}>Añadir un informe</h3>
          <p id={`${id}-upload-help`} className="mt-2 text-sm leading-6 text-gray-600">Se guardará en OneDrive sin reemplazar versiones anteriores.</p>
          <p id={`${id}-privacy-help`} className="mt-2 text-sm leading-6 text-gray-700">Antes de subirlo, comprueba que el PDF no contiene datos internos.</p>
          <form onSubmit={upload} noValidate aria-describedby={`${id}-upload-help ${id}-privacy-help`} aria-busy={uploading} className="mt-4 space-y-4">
            <fieldset disabled={uploading} className="min-w-0 space-y-4">
              <legend className="sr-only">Datos del PDF</legend>
              <div>
                <label htmlFor={`${id}-file`} className="mb-1.5 block text-sm font-medium">Archivo PDF <span className="font-normal text-gray-600">(máximo 8 MiB)</span></label>
                <input ref={fileInput} id={`${id}-file`} name="file" type="file" accept=".pdf,application/pdf" required onChange={event => { setFile(event.target.files?.[0] || null); requestId.current = null; setUploadError(null); setUploadFailure(null); setNotice('') }} aria-invalid={uploadError?.field === 'file'} aria-describedby={uploadMessage ? `${id}-upload-error` : `${id}-upload-help`} className={`${reportsField} overflow-hidden text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-orange-100 file:px-3 file:text-sm file:font-semibold file:text-gray-900`} />
                {file && <p className="mt-2 break-all text-xs text-gray-600">{file.name} · {readableSize(file.size)}</p>}
              </div>
              <div>
                <label htmlFor={`${id}-titulo`} className="mb-1.5 block text-sm font-medium">Título</label>
                <input id={`${id}-titulo`} name="titulo" type="text" required maxLength={120} value={values.titulo} onChange={event => changeValue('titulo', event.target.value)} aria-invalid={uploadError?.field === 'titulo'} aria-describedby={uploadMessage ? `${id}-upload-error` : undefined} className={reportsField} />
                <p className="mt-1 text-xs text-gray-600">Máximo 120 caracteres.</p>
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="min-w-0">
                  <label htmlFor={`${id}-fecha`} className="mb-1.5 block text-sm font-medium">Fecha del informe</label>
                  <input id={`${id}-fecha`} name="fecha" type="date" required value={values.fecha} onChange={event => changeValue('fecha', event.target.value)} aria-invalid={uploadError?.field === 'fecha'} aria-describedby={uploadMessage ? `${id}-upload-error` : undefined} className={reportsField} />
                </div>
                <div className="min-w-0">
                  <label htmlFor={`${id}-tipo`} className="mb-1.5 block text-sm font-medium">Tipo</label>
                  <select id={`${id}-tipo`} name="tipo" required value={values.tipo} onChange={event => changeValue('tipo', event.target.value as HistoryReportType)} aria-invalid={uploadError?.field === 'tipo'} aria-describedby={uploadMessage ? `${id}-upload-error` : undefined} className={reportsField}>
                    {Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                <div className="min-w-0">
                  <label htmlFor={`${id}-version`} className="mb-1.5 block text-sm font-medium">Versión</label>
                  <input id={`${id}-version`} name="version" type="number" inputMode="numeric" min={1} max={999} step={1} required value={values.version} onChange={event => changeValue('version', event.target.value)} aria-invalid={uploadError?.field === 'version'} aria-describedby={uploadMessage ? `${id}-upload-error` : `${id}-version-help`} className={reportsField} />
                  <p id={`${id}-version-help`} className="mt-1 text-xs text-gray-600">De 1 a 999.</p>
                </div>
              </div>
            </fieldset>
            {uploadMessage && <p id={`${id}-upload-error`} role="alert" className="break-words rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{uploadMessage}</p>}
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <button type="submit" disabled={uploading} className={reportsPrimary}>{uploading ? 'Guardando PDF…' : uploadFailure ? 'Reintentar subida' : 'Guardar PDF'}</button>
              {uploading ? <button type="button" onClick={cancelUpload} className={reportsButton}>Cancelar subida</button> : <button type="button" onClick={closeUpload} className={reportsButton}>Cerrar formulario</button>}
            </div>
          </form>
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" disabled={loading || uploading} onClick={() => void loadHistory(0)} className={reportsButton}>Actualizar histórico</button>
        {loading && <button type="button" onClick={cancelList} className={reportsButton}>Cancelar carga</button>}
      </div>
      <div role="status" aria-live="polite" aria-atomic="true" className="mt-3 text-sm leading-6 text-gray-600">{uploading ? 'Guardando el PDF en el archivo protegido…' : fileAction ? `${fileAction.download ? 'Preparando descarga' : 'Preparando vista'}: ${fileAction.item.titulo}…` : loading ? items.length ? 'Cargando más informes…' : 'Cargando histórico…' : notice}</div>
      {listError && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3"><p role="alert" className="break-words text-sm text-red-800">{listError}</p><button type="button" onClick={() => void loadHistory(lastOffset.current)} disabled={loading} className={`${reportsButton} mt-3`}>Reintentar histórico</button></div>}
      {fileError && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3"><p role="alert" className="break-words text-sm text-red-800">{fileError}</p><button type="button" onClick={() => { if (lastAction.current) void openFile(lastAction.current.item, lastAction.current.download) }} disabled={Boolean(fileAction)} className={`${reportsButton} mt-3`}>Reintentar PDF</button></div>}
      {fileAction && <button type="button" onClick={cancelFile} className={`${reportsButton} mt-3`}>Cancelar solicitud del PDF</button>}

      {!loading && loaded && !items.length && !listError && <p className="mt-5 rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-8 text-center text-sm leading-6 text-gray-600">Todavía no hay informes en el histórico de {accountName}. Usa «Subir PDF» para añadir el primero.</p>}
      {!loading && !loaded && !listError && <button type="button" onClick={() => void loadHistory(0)} className={`${reportsButton} mt-4`}>Cargar histórico</button>}
      <ul className="mt-4 min-w-0 space-y-3" aria-label={`Informes históricos de ${accountName}`} aria-busy={loading}>
        {items.map(item => <li key={item.id} className="min-w-0 rounded-xl border border-gray-200 p-4">
          <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <h3 className="break-words text-base font-semibold [overflow-wrap:anywhere]">{item.titulo}</h3>
              <p className="mt-1 text-sm leading-6 text-gray-600"><time dateTime={item.fecha}>{readableDate(item.fecha)}</time> · {types[item.tipo]} · Versión {item.version}</p>
              <p className="mt-1 break-all text-xs leading-5 text-gray-500">{item.nombreArchivo} · {readableSize(item.size)}</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button type="button" onClick={() => void openFile(item, false)} disabled={Boolean(fileAction)} aria-label={`Ver PDF: ${item.titulo}, versión ${item.version}`} className={reportsButton}>Ver PDF</button>
              <button type="button" onClick={() => void openFile(item, true)} disabled={Boolean(fileAction)} aria-label={`Descargar PDF: ${item.titulo}, versión ${item.version}`} className={reportsButton}>Descargar</button>
            </div>
          </div>
        </li>)}
      </ul>
      {hasMore && <button type="button" disabled={loading} onClick={() => void loadHistory(nextOffset.current)} className={`${reportsButton} mt-4`}>{loading ? 'Cargando…' : 'Cargar más informes'}</button>}

      {preview && <section aria-labelledby={`${id}-preview-title`} className="mt-6 min-w-0 rounded-xl border border-gray-200 p-3 sm:p-4">
        <h3 ref={previewHeading} tabIndex={-1} id={`${id}-preview-title`} className={`break-words text-base font-semibold ${reportsFocus}`}>{preview.title}</h3>
        <div className="my-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <a href={preview.url} target="_blank" rel="noopener noreferrer" className={reportsButton}>Abrir PDF en otra pestaña<span className="sr-only"> (abre una pestaña nueva)</span></a>
          <button type="button" onClick={() => { setPreview(null); uploadButton.current?.focus() }} className={reportsButton}>Cerrar vista</button>
        </div>
        <p className="mb-3 text-xs leading-5 text-gray-600">Si tu navegador no muestra el documento aquí, ábrelo en otra pestaña.</p>
        <iframe src={preview.url} title={`Vista del PDF: ${preview.title}`} className="h-[65vh] min-h-80 w-full min-w-0 rounded-lg border border-gray-200 bg-gray-50" />
      </section>}
    </section>
  )
}
