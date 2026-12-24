'use client'

import { useState, useEffect, useRef } from 'react'
import { reportResponseError } from '@/components/admin/grandes-cuentas-informes/ReportsPanel'
import { DocumentChartBarIcon, PlusIcon, EyeIcon, PencilIcon, TrashIcon, CheckCircleIcon, ArrowPathIcon } from '@heroicons/react/24/outline'

interface Informe {
  id: string
  mes: number
  anio: number
  planta: string
  titulo: string
  resumenEjecutivo: string | null
  recomendaciones: string | null
  estado: string
  entregado: boolean
  fechaEntrega: string | null
  creadoPor: string | null
  createdAt: string
}

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']

export default function LegacyMonthlyReports() {
  const [informes, setInformes] = useState<Informe[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingInforme, setEditingInforme] = useState<Informe | null>(null)
  const [anioFiltro, setAnioFiltro] = useState(new Date().getFullYear())

  // Form state
  const [formMes, setFormMes] = useState(new Date().getMonth() + 1)
  const [formAnio, setFormAnio] = useState(new Date().getFullYear())
  const [formPlanta, setFormPlanta] = useState('TODAS')
  const [formTitulo, setFormTitulo] = useState('')
  const [formResumen, setFormResumen] = useState('')
  const [formRecomendaciones, setFormRecomendaciones] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listRequest = useRef<AbortController | null>(null)
  const modalRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => () => { listRequest.current?.abort(); listRequest.current = null }, [])
  useEffect(() => {
    if (!showModal) return
    const previous = document.activeElement as HTMLElement | null
    const modal = modalRef.current
    const focusable = () => Array.from(modal?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') || [])
    focusable()[0]?.focus()
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !saving) setShowModal(false)
      if (event.key !== 'Tab') return
      const elements = focusable()
      const first = elements[0], last = elements[elements.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    modal?.addEventListener('keydown', onKey)
    return () => { modal?.removeEventListener('keydown', onKey); previous?.focus() }
  }, [showModal, saving])

  useEffect(() => {
    fetchInformes()
  }, [anioFiltro])

  async function fetchInformes() {
    listRequest.current?.abort()
    const request = new AbortController()
    listRequest.current = request
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/clientes/ggcc/draxton/informes?anio=${anioFiltro}`, { cache: 'no-store', signal: request.signal })
      if (!res.ok) throw await reportResponseError(res, 'No se pudieron cargar los informes mensuales.')
      const data = await res.json()
      if (!Array.isArray(data)) throw new Error('La respuesta de informes mensuales no es válida.')
      if (!request.signal.aborted) setInformes(data)
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof TypeError ? 'No se pudo conectar con el servidor.' : e instanceof Error ? e.message : 'No se pudieron cargar los informes mensuales.')
    } finally {
      if (listRequest.current === request) { listRequest.current = null; setLoading(false) }
    }
  }

  function openNewModal() {
    setError(null)
    setEditingInforme(null)
    setFormMes(new Date().getMonth() + 1)
    setFormAnio(new Date().getFullYear())
    setFormPlanta('TODAS')
    setFormTitulo(`Informe de Servicios IT - ${MESES[new Date().getMonth()]} ${new Date().getFullYear()}`)
    setFormResumen('')
    setFormRecomendaciones('')
    setShowModal(true)
  }

  function openEditModal(inf: Informe) {
    setError(null)
    setEditingInforme(inf)
    setFormMes(inf.mes)
    setFormAnio(inf.anio)
    setFormPlanta(inf.planta)
    setFormTitulo(inf.titulo)
    setFormResumen(inf.resumenEjecutivo || '')
    setFormRecomendaciones(inf.recomendaciones || '')
    setShowModal(true)
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/clientes/ggcc/draxton/informes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mes: formMes,
          anio: formAnio,
          planta: formPlanta,
          titulo: formTitulo,
          resumenEjecutivo: formResumen || null,
          recomendaciones: formRecomendaciones || null,
        }),
      })
      if (!res.ok) throw await reportResponseError(res, 'No se pudo guardar el informe mensual.')
      if (res.ok) {
        setShowModal(false)
        fetchInformes()
      }
    } catch (e) { setError(e instanceof TypeError ? 'No se pudo conectar con el servidor. Inténtalo de nuevo.' : e instanceof Error ? e.message : 'No se pudo completar la operación. Inténtalo de nuevo.') }
    setSaving(false)
  }

  async function handleToggleEntregado(inf: Informe) {
    try {
      const res = await fetch('/api/admin/clientes/ggcc/draxton/informes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: inf.id, entregado: !inf.entregado }),
      })
      if (!res.ok) throw await reportResponseError(res, 'No se pudo actualizar el informe mensual.')
      fetchInformes()
    } catch (e) { setError(e instanceof TypeError ? 'No se pudo conectar con el servidor. Inténtalo de nuevo.' : e instanceof Error ? e.message : 'No se pudo completar la operación. Inténtalo de nuevo.') }
  }

  async function handleChangeEstado(inf: Informe, nuevoEstado: string) {
    try {
      const res = await fetch('/api/admin/clientes/ggcc/draxton/informes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: inf.id, estado: nuevoEstado }),
      })
      if (!res.ok) throw await reportResponseError(res, 'No se pudo actualizar el informe mensual.')
      fetchInformes()
    } catch (e) { setError(e instanceof TypeError ? 'No se pudo conectar con el servidor. Inténtalo de nuevo.' : e instanceof Error ? e.message : 'No se pudo completar la operación. Inténtalo de nuevo.') }
  }

  async function handleDelete(id: string) {
    if (!confirm('¿Eliminar este informe?')) return
    try {
      const res = await fetch(`/api/admin/clientes/ggcc/draxton/informes?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res.ok) throw await reportResponseError(res, 'No se pudo actualizar el informe mensual.')
      fetchInformes()
    } catch (e) { setError(e instanceof TypeError ? 'No se pudo conectar con el servidor. Inténtalo de nuevo.' : e instanceof Error ? e.message : 'No se pudo completar la operación. Inténtalo de nuevo.') }
  }

  function openInformeHTML(inf: Informe) {
    window.open(`/api/admin/clientes/ggcc/draxton/informes/generar?mes=${inf.mes}&anio=${inf.anio}&planta=${encodeURIComponent(inf.planta)}`, '_blank', 'noopener,noreferrer')
  }

  function previewInforme() {
    window.open(`/api/admin/clientes/ggcc/draxton/informes/generar?mes=${formMes}&anio=${formAnio}&planta=${encodeURIComponent(formPlanta)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="min-w-0 space-y-6 [&_button]:min-h-11 [&_button]:min-w-11 [&_select]:min-h-11 [&_input]:min-h-11 [&_button]:focus-visible:outline-none [&_button]:focus-visible:ring-2 [&_button]:focus-visible:ring-[#FF5300] [&_select]:focus-visible:ring-2 [&_select]:focus-visible:ring-[#FF5300] [&_input]:focus-visible:ring-2 [&_input]:focus-visible:ring-[#FF5300] [&_textarea]:focus-visible:ring-2 [&_textarea]:focus-visible:ring-[#FF5300]">
      {error && !showModal && <div className="rounded-lg border border-red-200 bg-red-50 p-3"><p role="alert" className="text-sm text-red-800">{error}</p><button type="button" onClick={() => void fetchInformes()} className="mt-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-900">Reintentar carga</button></div>}
      {/* Header */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <DocumentChartBarIcon aria-hidden="true" className="w-6 h-6 shrink-0 text-[#ad3800]" />
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Informes Mensuales para Cliente</h2>
              <p className="text-sm text-gray-500">Informes de valor presentados mensualmente a Draxton con resumen de actividad y resultados</p>
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <select
              aria-label="Año de los informes mensuales"
              value={anioFiltro}
              onChange={(e) => setAnioFiltro(parseInt(e.target.value))}
              className="border min-w-0 max-w-full border-gray-300 rounded-lg px-3 py-2 text-base bg-white text-gray-900"
              style={{ colorScheme: 'light' }}
            >
              <option value={2026}>2026</option>
              <option value={2025}>2025</option>
            </select>
            <button
              onClick={openNewModal}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#FF5300] text-gray-950 text-sm font-medium rounded-lg hover:bg-[#ed4d00] transition-colors"
            >
              <PlusIcon className="w-4 h-4" />
              Generar Informe
            </button>
          </div>
        </div>
      </div>

      {/* Tabla de informes */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700">Informes Generados — {anioFiltro}</h3>
        </div>
        <div className="min-w-0">
          <table className="block w-full text-sm md:table md:table-fixed">
            <thead className="hidden bg-gray-50 border-b md:table-header-group">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Período</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Título</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Planta</th>
                <th className="text-center px-4 py-3 font-medium text-gray-600">Estado</th>
                <th className="text-center px-4 py-3 font-medium text-gray-600">Entregado</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Fecha Generación</th>
                <th className="text-center px-4 py-3 font-medium text-gray-600">Acciones</th>
              </tr>
            </thead>
            <tbody className="block divide-y md:table-row-group">
              {loading ? (
                <tr><td colSpan={7} className="block md:table-cell px-4 py-8 text-center text-gray-400"><ArrowPathIcon className="w-5 h-5 animate-spin inline mr-2" />Cargando...</td></tr>
              ) : informes.length === 0 ? (
                <tr><td colSpan={7} className="block md:table-cell px-4 py-12 text-center text-gray-400">No hay informes generados para {anioFiltro}. Haz clic en &quot;Generar Informe&quot; para crear el primero.</td></tr>
              ) : informes.map(inf => (
                <tr key={inf.id} className="block py-3 hover:bg-gray-50 md:table-row md:py-0">
                  <td className="block break-words [overflow-wrap:anywhere] md:table-cell px-4 py-3 font-medium text-gray-900"><span className="mr-2 font-medium text-gray-600 md:hidden">Periodo:</span>{MESES[inf.mes - 1]} {inf.anio}</td>
                  <td className="block break-words [overflow-wrap:anywhere] md:table-cell px-4 py-3 text-gray-700">{inf.titulo}</td>
                  <td className="block break-words [overflow-wrap:anywhere] md:table-cell px-4 py-3 text-gray-600 text-xs"><span className="mr-2 font-medium text-gray-600 md:hidden">Planta:</span>{inf.planta}</td>
                  <td className="block break-words [overflow-wrap:anywhere] md:table-cell px-4 py-3 text-center">
                    <select
                      aria-label={`Estado de ${inf.titulo}`}
                      value={inf.estado}
                      onChange={(e) => handleChangeEstado(inf, e.target.value)}
                      className={`text-xs font-medium rounded-full px-3 py-1 border-0 cursor-pointer ${
                        inf.estado === 'borrador' ? 'bg-gray-100 text-gray-600' :
                        inf.estado === 'revisado' ? 'bg-blue-100 text-blue-700' :
                        'bg-green-100 text-green-700'
                      }`}
                    >
                      <option value="borrador">Borrador</option>
                      <option value="revisado">Revisado</option>
                      <option value="entregado">Entregado</option>
                    </select>
                  </td>
                  <td className="block break-words [overflow-wrap:anywhere] md:table-cell px-4 py-3 text-center">
                    <button
                      onClick={() => handleToggleEntregado(inf)}
                      aria-label={`Marcar ${inf.titulo} como ${inf.entregado ? "no entregado" : "entregado"}`}
                      className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-full ${
                        inf.entregado ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500 hover:bg-green-50'
                      }`}
                    >
                      <CheckCircleIcon className="w-4 h-4" />
                      {inf.entregado ? (inf.fechaEntrega ? new Date(inf.fechaEntrega).toLocaleDateString('es-ES') : 'Sí') : 'No'}
                    </button>
                  </td>
                  <td className="block break-words [overflow-wrap:anywhere] md:table-cell px-4 py-3 text-gray-500 text-xs">{new Date(inf.createdAt).toLocaleDateString('es-ES')}</td>
                  <td className="block break-words [overflow-wrap:anywhere] md:table-cell px-4 py-3 text-center">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button onClick={() => openInformeHTML(inf)} title="Ver informe" aria-label={`Ver informe ${inf.titulo}`} className="p-1.5 text-[#ad3800] hover:bg-orange-50 rounded-lg">
                        <EyeIcon className="w-4 h-4" />
                      </button>
                      <button onClick={() => openEditModal(inf)} title="Editar" aria-label={`Editar informe ${inf.titulo}`} className="p-1.5 text-gray-600 hover:bg-gray-100 rounded-lg">
                        <PencilIcon className="w-4 h-4" />
                      </button>
                      <button onClick={() => handleDelete(inf.id)} title="Eliminar" aria-label={`Eliminar informe ${inf.titulo}`} className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg">
                        <TrashIcon className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Info box */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <h3 className="text-sm font-semibold text-gray-700 mb-4">Contenido Automático del Informe</h3>
        <p className="text-xs text-gray-500 mb-4">El informe se genera automáticamente con datos del sistema. Solo necesitas escribir el resumen ejecutivo y las recomendaciones.</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-600">
          <ul className="space-y-2">
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              <span className="text-xs">KPIs del periodo (tickets, MTTR, SLA) <span className="text-green-600 font-medium">— automático</span></span>
            </li>
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              <span className="text-xs">Incidencias por categoría <span className="text-green-600 font-medium">— automático</span></span>
            </li>
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              <span className="text-xs">Horas consumidas vs contratadas <span className="text-green-600 font-medium">— automático</span></span>
            </li>
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              <span className="text-xs">Facturación del periodo <span className="text-green-600 font-medium">— automático</span></span>
            </li>
          </ul>
          <ul className="space-y-2">
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              <span className="text-xs">Proyectos en curso y mejoras <span className="text-green-600 font-medium">— automático</span></span>
            </li>
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              <span className="text-xs">Semáforo de KPIs vs objetivos <span className="text-green-600 font-medium">— automático</span></span>
            </li>
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF5300]"></span>
              <span className="text-xs">Resumen ejecutivo <span className="text-[#ad3800] font-medium">— manual</span></span>
            </li>
            <li className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF5300]"></span>
              <span className="text-xs">Recomendaciones y próximos pasos <span className="text-[#ad3800] font-medium">— manual</span></span>
            </li>
          </ul>
        </div>
      </div>

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="legacy-report-modal-title" className="bg-white text-gray-900 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl" style={{ colorScheme: 'light' }}>
            <div className="p-6 border-b border-gray-100">
              <h3 id="legacy-report-modal-title" className="text-lg font-semibold text-gray-900">
                {editingInforme ? 'Editar Informe' : 'Generar Nuevo Informe'}
              </h3>
              <p className="text-sm text-gray-500 mt-1">Los datos de tickets, proyectos y facturación se incluyen automáticamente.</p>
            </div>
            <div className="p-4 sm:p-6 space-y-4">
              {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
              {/* Periodo */}
              <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="legacy-report-mes" className="block text-xs font-medium text-gray-700 mb-1">Mes</label>
                  <select id="legacy-report-mes" value={formMes} onChange={(e) => setFormMes(parseInt(e.target.value))} className="w-full border min-w-0 max-w-full border-gray-300 rounded-lg px-3 py-2 text-base">
                    {MESES.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="legacy-report-anio" className="block text-xs font-medium text-gray-700 mb-1">Año</label>
                  <select id="legacy-report-anio" value={formAnio} onChange={(e) => setFormAnio(parseInt(e.target.value))} className="w-full border min-w-0 max-w-full border-gray-300 rounded-lg px-3 py-2 text-base">
                    <option value={2026}>2026</option>
                    <option value={2025}>2025</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="legacy-report-planta" className="block text-xs font-medium text-gray-700 mb-1">Planta</label>
                  <select id="legacy-report-planta" value={formPlanta} onChange={(e) => setFormPlanta(e.target.value)} className="w-full border min-w-0 max-w-full border-gray-300 rounded-lg px-3 py-2 text-base">
                    <option value="TODAS">Todas</option>
                    <option value="LLEIDA">Lleida</option>
                    <option value="BCN">Barcelona</option>
                  </select>
                </div>
              </div>

              {/* Título */}
              <div>
                <label htmlFor="legacy-report-title" className="block text-xs font-medium text-gray-700 mb-1">Título del informe</label>
                <input
                  id="legacy-report-title"
                  type="text"
                  value={formTitulo}
                  onChange={(e) => setFormTitulo(e.target.value)}
                  className="w-full border min-w-0 max-w-full border-gray-300 rounded-lg px-3 py-2 text-base"
                  placeholder="Informe de Servicios IT - Junio 2026"
                />
              </div>

              {/* Resumen ejecutivo */}
              <div>
                <label htmlFor="legacy-report-summary" className="block text-xs font-medium text-gray-700 mb-1">
                  Resumen Ejecutivo <span className="text-gray-400">(aparece en la primera página del informe)</span>
                </label>
                <textarea
                  id="legacy-report-summary"
                  value={formResumen}
                  onChange={(e) => setFormResumen(e.target.value)}
                  rows={5}
                  className="w-full border min-w-0 max-w-full border-gray-300 rounded-lg px-3 py-2 text-base"
                  placeholder="Durante el mes de junio se ha mantenido un alto nivel de servicio con una resolución del 98% de los tickets dentro de SLA. Se ha avanzado en el proyecto de migración..."
                />
              </div>

              {/* Recomendaciones */}
              <div>
                <label htmlFor="legacy-report-recommendations" className="block text-xs font-medium text-gray-700 mb-1">
                  Recomendaciones y Próximos Pasos <span className="text-gray-400">(aparece en la última página)</span>
                </label>
                <textarea
                  id="legacy-report-recommendations"
                  value={formRecomendaciones}
                  onChange={(e) => setFormRecomendaciones(e.target.value)}
                  rows={4}
                  className="w-full border min-w-0 max-w-full border-gray-300 rounded-lg px-3 py-2 text-base"
                  placeholder="1. Planificar actualización de firmware en switches de planta.&#10;2. Revisar política de backups con el nuevo volumen de datos.&#10;3. Programar formación EDI para nuevos usuarios."
                />
              </div>
            </div>
            <div className="p-4 sm:p-6 border-t border-gray-100 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                onClick={previewInforme}
                className="text-sm text-[#ad3800] hover:text-[#7d2800] font-medium flex items-center gap-1"
              >
                <EyeIcon className="w-4 h-4" />
                Vista previa
              </button>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <button onClick={() => setShowModal(false)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">
                  Cancelar
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving || !formTitulo}
                  className="px-5 py-2 bg-[#FF5300] text-gray-950 text-sm font-medium rounded-lg hover:bg-[#ed4d00] disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : (editingInforme ? 'Actualizar' : 'Guardar y Generar')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
